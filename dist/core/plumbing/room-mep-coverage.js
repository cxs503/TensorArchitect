/** WP-013: same-project room HVAC demand and drainage path coverage, not MEP approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,csv,clone,id,text,rows} from '../production-data.js';
import {buildRoomConditionBatch} from '../hvac/room-condition-batch.js';
import {buildRoomDrainageDemandHandoff} from './room-drainage-demand-handoff.js';
import {buildFireWaterRoomCoverage} from '../fire/fire-water-room-coverage.js';

export async function buildRoomMepCoverage(raw){
 checkJSON(raw);const x=clone(raw);plain(x,['project','expectedProjectSHA256','hvacConditions','drainage','fireConditions'],'room MEP coverage');
 const p=normalizeBuildingProject(x.project),projectSHA256=await hashJSON(p);
 if(projectSHA256!==x.expectedProjectSHA256)throw new RangeError('stale project');
 const active=r=>(p.bim.assignments.find(a=>a.objectId===r.id)?.phase??r.phase)!=='demolished';
 const levels=new Map(p.levels.map(l=>[l.id,l])),inventory=[...p.spaces,...(p.bim.authoring?.rooms??[])].filter(active).map(r=>({spaceId:r.id,levelId:r.levelId,buildingId:levels.get(r.levelId).buildingId}));
 if(!inventory.length||new Set(inventory.map(r=>r.spaceId)).size!==inventory.length)throw new RangeError('invalid active room inventory');
 const base={project:x.project,expectedProjectSHA256:projectSHA256};
 const hvac=x.hvacConditions==null?null:await buildRoomConditionBatch({...base,conditions:x.hvacConditions});
 if(x.drainage!=null)plain(x.drainage,['topology','conditions'],'drainage service');
 const drainage=x.drainage==null?null:await buildRoomDrainageDemandHandoff({...base,sourceRevision:String(p.revision),...x.drainage});
 const fireSubmitted=x.fireConditions!=null,fire=new Map();
 if(fireSubmitted)for(const f of rows(x.fireConditions,'fire comparison conditions',100)){
  plain(f,['conditionId','conditionSource','routes','roomServices'],'fire comparison condition');
  const conditionId=id(f.conditionId),conditionSource=text(f.conditionSource,'fire comparison source');
  if(fire.has(conditionId))throw new RangeError('duplicate fire condition');
  const receipt=await buildFireWaterRoomCoverage({...base,routes:f.routes,roomServices:f.roomServices});
  const bySpace=new Map(receipt.roomRows.map(r=>[r.spaceId,r]));
  if(bySpace.size!==inventory.length||receipt.roomRows.length!==inventory.length||inventory.some(r=>bySpace.get(r.spaceId)?.levelId!==r.levelId||bySpace.get(r.spaceId)?.buildingId!==r.buildingId))throw new RangeError('fire room inventory mismatch');
  fire.set(conditionId,{conditionId,conditionSource,receipt,bySpace});
 }
 const ids=[...new Set([...(hvac?.conditions??[]).map(c=>c.conditionId),...(drainage?.allocations??[]).map(c=>c.conditionId),...fire.keys()])];
 if(!ids.length)throw new RangeError('at least one service condition required');
 const conditions=ids.map(conditionId=>{
  const h=hvac?.conditions.find(c=>c.conditionId===conditionId),d=drainage?.allocations.find(c=>c.conditionId===conditionId);
  const f=fire.get(conditionId);
  const ledger=drainage?.continuity.ledgers.find(c=>c.conditionId===conditionId),batch=drainage?.continuity.batch.conditions.find(c=>c.conditionId===conditionId);
  const edges=new Map((ledger?.pipes??[]).map(e=>[e.from,e])),pipes=new Map((batch?.rows??[]).map(e=>[e.objectId,e]));
  const hm=new Map((h?.roomRows??[]).map(r=>[r.spaceId,r])),dm=new Map((d?.roomRows??[]).map(r=>[r.spaceId,r]));
  const roomRows=inventory.map(r=>{
   const a=hm.get(r.spaceId),b=dm.get(r.spaceId),path=[];let drainageStatus=b?.status??'not-submitted';
   if(b?.status==='mapped-design-demand'){
    for(let k=b.nodeId;edges.has(k);){const e=edges.get(k),s=pipes.get(e.objectId);path.push({objectId:e.objectId,status:s?.status??'missing',demandM3s:e.designDemandM3s,capacityM3s:s?.capacityM3s??null});k=e.to;}
    drainageStatus=path.length&&path.every(v=>['solved','dry'].includes(v.status))?'path-calculated':path.some(v=>v.status==='capacity-exceeded')?'path-capacity-exceeded':'path-blocked';
   }
   return {...r,hvacStatus:a?(a.handoffReady?'demand-candidate':'blocked'):'not-submitted',sensibleW:a?.sensibleW??null,requiredFlowM3S:a?.requiredFlowM3S??null,hvacIssues:a?.issues??[],drainageStatus,drainageFlowM3s:b?.flowM3s??null,drainageSource:b?.source??null,drainagePath:path,fireStatus:f?.bySpace.get(r.spaceId)?.status??(fireSubmitted?'not-submitted':'not-evaluated'),...(fireSubmitted?{fireSource:f?.bySpace.get(r.spaceId)?.source??null,fireOutletIds:f?.bySpace.get(r.spaceId)?.outletIds??[],fireChecks:f?.bySpace.get(r.spaceId)?.checks??[],fireIssues:f?.bySpace.get(r.spaceId)?.issues??['missing-fire-condition']}:{}),powerStatus:'not-evaluated',networkStatus:'not-evaluated',energyStatus:'not-evaluated'};
  });
  const fireResolved=r=>['checked-given-inputs','declared-not-applicable'].includes(r.fireStatus);
  const summary=rs=>({expectedRooms:rs.length,hvacCandidates:rs.filter(r=>r.hvacStatus==='demand-candidate').length,drainagePathsCalculated:rs.filter(r=>r.drainageStatus==='path-calculated').length,drainageNotApplicable:rs.filter(r=>r.drainageStatus==='declared-not-applicable').length,...(fireSubmitted?{fireCheckedRooms:rs.filter(r=>r.fireStatus==='checked-given-inputs').length,fireNotApplicable:rs.filter(r=>r.fireStatus==='declared-not-applicable').length,fireUnresolvedSpaceIds:rs.filter(r=>!fireResolved(r)).map(r=>r.spaceId)}:{}),unresolvedSpaceIds:rs.filter(r=>r.hvacStatus!=='demand-candidate'||!['path-calculated','declared-not-applicable'].includes(r.drainageStatus)||(fireSubmitted&&!fireResolved(r))).map(r=>r.spaceId)});
  return {conditionId,...(fireSubmitted?{fireConditionSource:f?.conditionSource??null,fireSystemStatus:f?.receipt.status??'not-submitted',fireSystemCoverage:f?.receipt.coverage??null,fireDeclaredCoverageComplete:f?.receipt.declaredCoverageComplete??false}:{}),hvacConditionSource:h?.conditionSource??null,drainageConditionSource:ledger?.conditionSource??null,roomRows,coverage:summary(roomRows),levels:p.levels.map(l=>({levelId:l.id,buildingId:l.buildingId,...summary(roomRows.filter(r=>r.levelId===l.id))})),drainageSystemCoverage:batch?.coverage??null,drainageBalanceResidualM3s:ledger?.globalDemandResidualM3s??null};
 });
 const association={projectId:p.id,sourceRevision:p.revision,projectSHA256,inputSHA256:await hashJSON(x),hvacInputSHA256:hvac?.association.inputSHA256??null,drainageInputSHA256:drainage?.association.inputSHA256??null};
 const fields=['spaceId','levelId','buildingId','hvacStatus','sensibleW','requiredFlowM3S','hvacIssues','drainageStatus','drainageFlowM3s','drainageSource','drainagePath','fireStatus',...(fireSubmitted?['fireSource','fireOutletIds','fireChecks','fireIssues']:[]),'powerStatus','networkStatus','energyStatus'];
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const content=csv([['projectSHA256','inputSHA256','conditionId',...fields],...conditions.flatMap(c=>c.roomRows.map(r=>[projectSHA256,association.inputSHA256,c.conditionId,...fields.map(k=>safe(Array.isArray(r[k])?JSON.stringify(r[k]):r[k]))]))]);
 return {schema:'tensorarchitect.room-mep-coverage/1',association,conditions,hvac,drainage,...(fireSubmitted?{fire:[...fire.values()].map(({conditionId,conditionSource,receipt})=>({conditionId,conditionSource,receipt}))}:{}),files:[{name:'room-mep-coverage.csv',mime:'text/csv',content}],wholeBuildingMEPVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Condition IDs are caller-declared comparison labels, not proof of simultaneous operation. HVAC is steady sourced demand only; drainage is declared gravity demand and per-pipe capacity, not installed connection or hydraulic network approval. Fire, power, network and energy not evaluated. No full-building acceptance.'].map(v=>fireSubmitted?v.replace('Fire, power, network and energy not evaluated.','Fire service is limited to explicitly mapped room outlets and declared scenario checks; system status is separate from room status. Power, network and energy not evaluated.'):v)};
}
export async function verifyRoomMepCoverage(raw,receipt){
 checkJSON(receipt);const saved=clone(receipt),current=await buildRoomMepCoverage(raw);
 if(await hashJSON(saved)!==await hashJSON(current))throw new RangeError('stale or altered MEP coverage receipt');return current;
}
