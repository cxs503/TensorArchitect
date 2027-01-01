/** WP-013: same-project room HVAC demand and drainage path coverage, not MEP approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,csv,clone,id,text,rows} from '../production-data.js';
import {buildRoomConditionBatch} from '../hvac/room-condition-batch.js';
import {buildRoomOpeningDelivery} from '../hvac/room-opening-delivery.js';
import {buildRoomDrainageDemandHandoff} from './room-drainage-demand-handoff.js';
import {buildRoomMepServiceFiles} from './room-mep-service-files.js';
import {buildNativeMepQuantityBudget} from './room-mep-quantity-budget.js';
import {buildFireWaterRoomCoverage} from '../fire/fire-water-room-coverage.js';
import {buildRoomNetworkCoverage} from '../intelligent/room-network-coverage.js';
import {buildRoomPowerCoverage} from '../electrical/room-power-coverage.js';
import {buildRoomNetworkUpsCircuitHandoff} from '../electrical/room-network-ups-circuit-handoff.js';

export async function buildRoomMepCoverage(raw){
 checkJSON(raw);const x=clone(raw);plain(x,['project','expectedProjectSHA256','hvacConditions','drainage','fireConditions','networkConditions','powerConditions','openingConditions','nativeBudgetConditions'],'room MEP coverage');
 const p=normalizeBuildingProject(x.project),projectSHA256=await hashJSON(p);
 if(projectSHA256!==x.expectedProjectSHA256)throw new RangeError('stale project');
 const active=r=>(p.bim.assignments.find(a=>a.objectId===r.id)?.phase??r.phase)!=='demolished';
 const levels=new Map(p.levels.map(l=>[l.id,l])),inventory=[...p.spaces,...(p.bim.authoring?.rooms??[])].filter(active).map(r=>({spaceId:r.id,levelId:r.levelId,buildingId:levels.get(r.levelId).buildingId}));
 if(!inventory.length||new Set(inventory.map(r=>r.spaceId)).size!==inventory.length)throw new RangeError('invalid active room inventory');
 const base={project:x.project,expectedProjectSHA256:projectSHA256};
 // Native opening delivery owns the actual geometry, envelope and terminal checks.
 // Explicit room conditions may supplement, but never override an opening-derived room.
 const openingSubmitted=x.openingConditions!=null,opening=new Map();
 let hvacConditions=x.hvacConditions;
 if(openingSubmitted){
  const merged=new Map();
  for(const c of rows(hvacConditions??[],'explicit HVAC conditions',50)){
   plain(c,['conditionId','conditionSource','supply','rooms'],'explicit HVAC condition');
   const k=id(c.conditionId);
   if(merged.has(k))throw new RangeError('duplicate HVAC condition');
   merged.set(k,c);
  }
  const requested=rows(x.openingConditions,'opening conditions',50);
  if(!requested.length)throw new RangeError('at least one opening condition required');
  for(const item of requested){
   plain(item,['condition','rooms'],'opening condition');
   const conditionId=id(item.condition?.conditionId);
   if(opening.has(conditionId))throw new RangeError('duplicate opening condition');
   const receipt=await buildRoomOpeningDelivery({...base,sourceRevision:String(p.revision),...item});
   const derived=receipt.batchFields?.conditions[0];
   if(!derived||derived.conditionId!==conditionId)throw new RangeError('unconfirmed opening condition identity');
   const previous=merged.get(conditionId);
   if(previous){
    if(previous.supply==null||derived.supply==null||await hashJSON(previous.supply)!==await hashJSON(derived.supply))throw new RangeError('different HVAC supply conditions');
    const declared=rows(previous.rooms,'explicit HVAC rooms',300),ids=new Set(declared.map(r=>id(r.spaceId)));
    if(derived.rooms.some(r=>ids.has(r.spaceId)))throw new RangeError('duplicate HVAC room ownership');
    merged.set(conditionId,{...previous,conditionSource:text(previous.conditionSource,'explicit HVAC condition source',1500)+' | opening '+receipt.association.inputSHA256,rooms:[...declared,...derived.rooms]});
   }else merged.set(conditionId,derived);
   opening.set(conditionId,{receipt,bySpace:new Map(receipt.rooms.map(r=>[r.spaceId,r]))});
  }
  hvacConditions=[...merged.values()];
 }
 const hvac=hvacConditions==null?null:await buildRoomConditionBatch({...base,conditions:hvacConditions});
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
 const networkSubmitted=x.networkConditions!=null,network=new Map();
 if(networkSubmitted)for(const n of rows(x.networkConditions,'network comparison conditions',100)){
  plain(n,['conditionId','conditionSource','systemId','systemSource','roomServices','networkInput','ups'],'network comparison condition');
  const conditionId=id(n.conditionId),conditionSource=text(n.conditionSource,'network comparison source');
  if(network.has(conditionId))throw new RangeError('duplicate network condition');
  const networkInput={...base,systemId:n.systemId,systemSource:n.systemSource,roomServices:n.roomServices,networkInput:n.networkInput};
  const receipt=await buildRoomNetworkCoverage(networkInput);
  const bySpace=new Map(receipt.roomRows.map(r=>[r.spaceId,r]));
  if(bySpace.size!==inventory.length||receipt.roomRows.length!==inventory.length||inventory.some(r=>bySpace.get(r.spaceId)?.levelId!==r.levelId||bySpace.get(r.spaceId)?.buildingId!==r.buildingId))throw new RangeError('network room inventory mismatch');
  let ups=null;
  if(n.ups!=null){
   plain(n.ups,['distributionInput','backgroundSource','binding'],'network UPS comparison input');
   ups=await buildRoomNetworkUpsCircuitHandoff({networkInput,networkReceipt:receipt,distributionProjectSHA256:projectSHA256,...n.ups});
  }
  network.set(conditionId,{conditionId,conditionSource,receipt,ups,bySpace});
 }
 const powerSubmitted=x.powerConditions!=null,power=new Map();
 if(powerSubmitted)for(const v of rows(x.powerConditions,'power comparison conditions',100)){
  plain(v,['conditionId','conditionSource','systemId','systemSource','roomServices','distributionInput','backgroundLoads'],'power comparison condition');
  const {conditionId:rawId,conditionSource:rawSource,...input}=v;
  const conditionId=id(rawId),conditionSource=text(rawSource,'power comparison source');
  if(power.has(conditionId))throw new RangeError('duplicate power condition');
  const receipt=await buildRoomPowerCoverage({...base,...input});
  const bySpace=new Map(receipt.roomRows.map(r=>[r.spaceId,r]));
  if(bySpace.size!==inventory.length||receipt.roomRows.length!==inventory.length||inventory.some(r=>bySpace.get(r.spaceId)?.levelId!==r.levelId||bySpace.get(r.spaceId)?.buildingId!==r.buildingId))throw new RangeError('power room inventory mismatch');
  power.set(conditionId,{conditionId,conditionSource,receipt,bySpace});
 }
 const ids=[...new Set([...(hvac?.conditions??[]).map(c=>c.conditionId),...(drainage?.allocations??[]).map(c=>c.conditionId),...fire.keys(),...network.keys(),...power.keys()])];
 if(!ids.length)throw new RangeError('at least one service condition required');
 // Budget is a separate native-object review, not an additional charge or an inferred service mapping.
 const budgetSubmitted=x.nativeBudgetConditions!=null;
 let nativeBudget=null,budgetConditionIds=[];
 if(budgetSubmitted){
  const conditions=rows(x.nativeBudgetConditions,'native MEP budget conditions',100);
  if(!conditions.length)throw new RangeError('at least one native MEP budget condition required');
  budgetConditionIds=conditions.map(c=>id(c.conditionId));
  if(budgetConditionIds.some(k=>!ids.includes(k)))throw new RangeError('native MEP budget condition not in service matrix');
  nativeBudget=await buildNativeMepQuantityBudget({...base,conditions});
 }
 const conditions=ids.map(conditionId=>{
  const h=hvac?.conditions.find(c=>c.conditionId===conditionId),d=drainage?.allocations.find(c=>c.conditionId===conditionId);
  const f=fire.get(conditionId),n=network.get(conditionId),w=power.get(conditionId),o=opening.get(conditionId);
  const ledger=drainage?.continuity.ledgers.find(c=>c.conditionId===conditionId),batch=drainage?.continuity.batch.conditions.find(c=>c.conditionId===conditionId);
  const edges=new Map((ledger?.pipes??[]).map(e=>[e.from,e])),pipes=new Map((batch?.rows??[]).map(e=>[e.objectId,e]));
  const hm=new Map((h?.roomRows??[]).map(r=>[r.spaceId,r])),dm=new Map((d?.roomRows??[]).map(r=>[r.spaceId,r]));
  const roomRows=inventory.map(r=>{
   const a=hm.get(r.spaceId),b=dm.get(r.spaceId),g=o?.bySpace.get(r.spaceId),t=g?.terminal??g?.thermalTerminal?.placement,path=[];let drainageStatus=b?.status??'not-submitted';
   if(b?.status==='mapped-design-demand'){
    for(let k=b.nodeId;edges.has(k);){const e=edges.get(k),s=pipes.get(e.objectId);path.push({objectId:e.objectId,status:s?.status??'missing',demandM3s:e.designDemandM3s,capacityM3s:s?.capacityM3s??null});k=e.to;}
    drainageStatus=path.length&&path.every(v=>['solved','dry'].includes(v.status))?'path-calculated':path.some(v=>v.status==='capacity-exceeded')?'path-capacity-exceeded':'path-blocked';
   }
   return {...r,hvacStatus:a?(a.handoffReady?'demand-candidate':'blocked'):'not-submitted',sensibleW:a?.sensibleW??null,requiredFlowM3S:a?.requiredFlowM3S??null,hvacIssues:a?.issues??[],...(openingSubmitted?{openingStatus:g?.status??'not-selected',openingDependencySHA256:g?.dependencySHA256??null,openingKnownWindowAreaM2:g?g.windows.reduce((n,v)=>n+v.areaM2,0):null,openingSolarW:g?.solarW??null,openingConductionW:g?.conductionW??null,openingMinimumOutdoorM3S:g?.minimumOutdoorM3S??null,openingTerminalId:t?.objectId??null,openingMountingLoadN:t?.mountingLoadN??null,openingServiceClearanceM:t?.serviceClearanceM??null,openingReservationWallId:t?.penetration?.wallId??null,openingCoordinationStatus:g?(t?(t.coordinationIssues.length?'unresolved':'declared-candidate'):'not-evaluated'):'not-selected',openingCoordinationIssues:t?.coordinationIssues??[],openingIssues:g?.issues??[]}:{}),drainageStatus,drainageFlowM3s:b?.flowM3s??null,drainageSource:b?.source??null,drainagePath:path,fireStatus:f?.bySpace.get(r.spaceId)?.status??(fireSubmitted?'not-submitted':'not-evaluated'),...(fireSubmitted?{fireSource:f?.bySpace.get(r.spaceId)?.source??null,fireOutletIds:f?.bySpace.get(r.spaceId)?.outletIds??[],fireChecks:f?.bySpace.get(r.spaceId)?.checks??[],fireIssues:f?.bySpace.get(r.spaceId)?.issues??['missing-fire-condition']}:{}),powerStatus:w?.bySpace.get(r.spaceId)?.status??(powerSubmitted?'not-submitted':'not-evaluated'),...(powerSubmitted?{powerSource:w?.bySpace.get(r.spaceId)?.source??null,powerRealW:w?.bySpace.get(r.spaceId)?.realPowerW??null,powerCircuitIds:w?.bySpace.get(r.spaceId)?.circuitIds??[],powerBindings:w?.bySpace.get(r.spaceId)?.bindings??[],powerIssue:w?.bySpace.get(r.spaceId)?.issue??(w?null:'missing-power-condition')}:{}),networkStatus:n?.bySpace.get(r.spaceId)?.status??(networkSubmitted?'not-submitted':'not-evaluated'),...(networkSubmitted?{networkSource:n?.bySpace.get(r.spaceId)?.source??null,networkEndpointIds:n?.bySpace.get(r.spaceId)?.endpointIds??[],networkPortCount:n?.bySpace.get(r.spaceId)?.portCount??null,networkPoeAllocatedW:n?.bySpace.get(r.spaceId)?.poeAllocatedW??null,networkUpstreamMbps:n?.bySpace.get(r.spaceId)?.upstreamMbps??null,networkIssue:n?.bySpace.get(r.spaceId)?.issue??(n?null:'missing-network-condition')}:{}),energyStatus:'not-evaluated'};
  });
  const fireResolved=r=>['checked-given-inputs','declared-not-applicable'].includes(r.fireStatus);
  const networkResolved=r=>['mapped-given-inputs','declared-not-applicable'].includes(r.networkStatus);
  const powerResolved=r=>['mapped-given-inputs','declared-not-applicable'].includes(r.powerStatus);
  const summary=rs=>({expectedRooms:rs.length,hvacCandidates:rs.filter(r=>r.hvacStatus==='demand-candidate').length,drainagePathsCalculated:rs.filter(r=>r.drainageStatus==='path-calculated').length,drainageNotApplicable:rs.filter(r=>r.drainageStatus==='declared-not-applicable').length,...(openingSubmitted?{openingSelectedRooms:rs.filter(r=>r.openingStatus!=='not-selected').length,openingCandidates:rs.filter(r=>r.openingStatus==='candidate').length,openingIncompleteSpaceIds:rs.filter(r=>r.openingStatus==='incomplete').map(r=>r.spaceId),openingCoordinationUnresolvedSpaceIds:rs.filter(r=>r.openingStatus!=='not-selected'&&r.openingCoordinationStatus!=='declared-candidate').map(r=>r.spaceId)}:{}),...(fireSubmitted?{fireCheckedRooms:rs.filter(r=>r.fireStatus==='checked-given-inputs').length,fireNotApplicable:rs.filter(r=>r.fireStatus==='declared-not-applicable').length,fireUnresolvedSpaceIds:rs.filter(r=>!fireResolved(r)).map(r=>r.spaceId)}:{}),...(networkSubmitted?{networkMappedRooms:rs.filter(r=>r.networkStatus==='mapped-given-inputs').length,networkNotApplicable:rs.filter(r=>r.networkStatus==='declared-not-applicable').length,networkUnresolvedSpaceIds:rs.filter(r=>!networkResolved(r)).map(r=>r.spaceId)}:{}),...(powerSubmitted?{powerMappedRooms:rs.filter(r=>r.powerStatus==='mapped-given-inputs').length,powerNotApplicable:rs.filter(r=>r.powerStatus==='declared-not-applicable').length,powerUnresolvedSpaceIds:rs.filter(r=>!powerResolved(r)).map(r=>r.spaceId)}:{}),unresolvedSpaceIds:rs.filter(r=>r.hvacStatus!=='demand-candidate'||r.openingStatus==='incomplete'||(openingSubmitted&&r.openingStatus!=='not-selected'&&r.openingCoordinationStatus!=='declared-candidate')||!['path-calculated','declared-not-applicable'].includes(r.drainageStatus)||(fireSubmitted&&!fireResolved(r))||(networkSubmitted&&!networkResolved(r))||(powerSubmitted&&!powerResolved(r))).map(r=>r.spaceId)});
  return {conditionId,...(powerSubmitted?{powerConditionSource:w?.conditionSource??null,powerSystemStatus:w?.receipt.distribution.status??'not-submitted',powerSystemCoverage:w?.receipt.coverage??null,powerDeclaredCoverageComplete:w?.receipt.declaredCoverageComplete??false,powerConditionalChecksPassed:w?.receipt.conditionalChecksPassed??false,powerCalculationScope:w?.receipt.calculationScope??null}:{}),...(fireSubmitted?{fireConditionSource:f?.conditionSource??null,fireSystemStatus:f?.receipt.status??'not-submitted',fireSystemCoverage:f?.receipt.coverage??null,fireDeclaredCoverageComplete:f?.receipt.declaredCoverageComplete??false}:{}),...(networkSubmitted?{networkConditionSource:n?.conditionSource??null,networkSystemStatus:n?.receipt.network.status??'not-submitted',networkDeclaredCoverageComplete:n?.receipt.declaredCoverageComplete??false,networkConditionalChecksPassed:n?.receipt.conditionalChecksPassed??false,networkSystemCoverage:n?.receipt.coverage??null,upsSystemStatus:n?.ups?.status??'not-submitted',upsDuty:n?.ups?.duty??null,upsDistributionCalculationScope:n?.ups?.distributionCalculationScope??null}:{}),hvacConditionSource:h?.conditionSource??null,drainageConditionSource:ledger?.conditionSource??null,roomRows,coverage:summary(roomRows),levels:p.levels.map(l=>({levelId:l.id,buildingId:l.buildingId,...summary(roomRows.filter(r=>r.levelId===l.id))})),drainageSystemCoverage:batch?.coverage??null,drainageBalanceResidualM3s:ledger?.globalDemandResidualM3s??null};
 });
 const association={projectId:p.id,sourceRevision:p.revision,projectSHA256,inputSHA256:await hashJSON(x),hvacInputSHA256:hvac?.association.inputSHA256??null,drainageInputSHA256:drainage?.association.inputSHA256??null};
 const fields=['spaceId','levelId','buildingId','hvacStatus','sensibleW','requiredFlowM3S','hvacIssues',...(openingSubmitted?['openingStatus','openingDependencySHA256','openingKnownWindowAreaM2','openingSolarW','openingConductionW','openingMinimumOutdoorM3S','openingTerminalId','openingMountingLoadN','openingServiceClearanceM','openingReservationWallId','openingCoordinationStatus','openingCoordinationIssues','openingIssues']:[]),'drainageStatus','drainageFlowM3s','drainageSource','drainagePath','fireStatus',...(fireSubmitted?['fireSource','fireOutletIds','fireChecks','fireIssues']:[]),'powerStatus',...(powerSubmitted?['powerSource','powerRealW','powerCircuitIds','powerBindings','powerIssue']:[]),'networkStatus',...(networkSubmitted?['networkSource','networkEndpointIds','networkPortCount','networkPoeAllocatedW','networkUpstreamMbps','networkIssue']:[]),'energyStatus'];
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const content=csv([['projectSHA256','inputSHA256','conditionId',...fields],...conditions.flatMap(c=>c.roomRows.map(r=>[projectSHA256,association.inputSHA256,c.conditionId,...fields.map(k=>safe(Array.isArray(r[k])?JSON.stringify(r[k]):r[k]))]))]);
 const serviceFiles=await buildRoomMepServiceFiles(association,{opening:[...opening.entries()].map(([conditionId,{receipt}])=>({conditionId,receipt})),drainage,fire:[...fire.values()],network:[...network.values()],power:[...power.values()],nativeBudget,budgetConditionIds});
 return {schema:'tensorarchitect.room-mep-coverage/1',association,conditions,hvac,drainage,...(budgetSubmitted?{nativeBudget}:{}),...(openingSubmitted?{opening:[...opening.entries()].map(([conditionId,{receipt}])=>({conditionId,receipt}))}:{}),...(powerSubmitted?{power:[...power.values()].map(({conditionId,conditionSource,receipt})=>({conditionId,conditionSource,receipt}))}:{}),...(fireSubmitted?{fire:[...fire.values()].map(({conditionId,conditionSource,receipt})=>({conditionId,conditionSource,receipt}))}:{}),...(networkSubmitted?{network:[...network.values()].map(({conditionId,conditionSource,receipt,ups})=>({conditionId,conditionSource,receipt,ups}))}:{}),files:[{name:'room-mep-coverage.csv',mime:'text/csv',content},...serviceFiles],wholeBuildingMEPVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Condition IDs are caller-declared comparison labels, not proof of simultaneous operation. HVAC is steady sourced demand only; drainage is declared gravity demand and per-pipe capacity, not installed connection or hydraulic network approval. Fire, power, network and energy not evaluated. No full-building acceptance.'].map(v=>!networkSubmitted?(fireSubmitted?v.replace('Fire, power, network and energy not evaluated.','Fire service is limited to explicitly mapped room outlets and declared scenario checks; system status is separate from room status. Power, network and energy not evaluated.'):v):v.replace('Fire, power, network and energy not evaluated.',(fireSubmitted?'Fire service is limited to explicitly mapped room outlets and declared scenario checks; system status is separate from room status. ':'Fire not evaluated. ')+(networkSubmitted?'Network service is limited to explicitly mapped live endpoints and declared capacity. Optional UPS normal AC calculation is a separate system diagnostic, not room power coverage. ':'Network not evaluated. ')+'General room power and energy not evaluated.')).map(v=>powerSubmitted?v.replace('General room power and energy not evaluated.','General room power uses separately declared distribution conditions; no combination with UPS/fire is inferred. Energy not evaluated.').replace('Power, network and energy not evaluated.','Power uses separately declared distribution conditions. Network and energy not evaluated.').replace('Fire, power, network and energy not evaluated.','Power uses separately declared distribution conditions. Fire, network and energy not evaluated.'):v)};
}
export async function verifyRoomMepCoverage(raw,receipt){
 checkJSON(receipt);const saved=clone(receipt),current=await buildRoomMepCoverage(raw);
 if(await hashJSON(saved)!==await hashJSON(current))throw new RangeError('stale or altered MEP coverage receipt');return current;
}
