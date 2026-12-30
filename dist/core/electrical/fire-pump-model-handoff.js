/** WP-014: declared native equipment association, not installed connection proof. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,hashJSON,csv} from '../production-data.js';
import {runFirePumpPowerHandoff} from './fire-pump-power-handoff.js';

export function mapFirePumpSceneEquipment(project,scenes,bindings){
 const equipment=new Map(project.bim.elements.map(e=>[e.id,e])),levels=new Map(project.levels.map(l=>[l.id,l]));
 const sceneMap=new Map(scenes.map(s=>[s.id,s])),by=new Map();
 for(const b of rows(bindings,'scene bindings',24)){
  plain(b,['sceneId','pumpObjectId','controllerObjectId','sourceObjectId','circuitId','loadId','outputId','sourceId','confirmed','source'],'scene binding');
  if(!sceneMap.has(b.sceneId)||by.has(b.sceneId))throw new RangeError('foreign or duplicate scene binding');
  by.set(b.sceneId,b);
 }
 return scenes.map(s=>{
  const b=by.get(s.id),issues=[];
  if(!b)return {sceneId:s.id,status:'blocked',issues:['missing-scene-binding'],objects:[],binding:null};
  if(b.confirmed!==true||typeof b.source!=='string'||!b.source.trim())issues.push('unconfirmed-mapping');
  const objects=[];
  for(const key of ['pumpObjectId','controllerObjectId','sourceObjectId']){
   const o=equipment.get(b[key]);
   if(!o||o.category!=='equipment'||o.phase==='demolished'||!levels.has(o.levelId))issues.push('invalid-'+key);
   else objects.push({role:key,objectId:o.id,levelId:o.levelId,buildingId:levels.get(o.levelId).buildingId});
  }
  if(new Set(objects.map(o=>o.objectId)).size!==objects.length)issues.push('duplicate-equipment-role');
  if(new Set(objects.map(o=>o.buildingId)).size>1)issues.push('cross-building-unsupported');
  if(!b.circuitId||!b.loadId||!b.outputId||!b.sourceId||b.circuitId!==s.mapping?.circuitId||b.loadId!==s.mapping?.loadId||b.outputId!==s.mapping?.outputId||b.sourceId!==s.electrical?.source?.id)issues.push('solver-identity-mismatch');
  return {sceneId:s.id,status:issues.length?'blocked':'declared-mapped',issues,objects,binding:b};
 });
}
/** Numeric source budget is diagnostic until the native scene equipment is mapped.
 * Not requested is not a passed or complete emergency-source check. */
export function firePumpEmergencySceneRegister(mapping,row){
 const requested=Object.hasOwn(row.statuses,'emergencySource');
 const calculationStatus=requested?row.statuses.emergencySource:'not-requested';
 const b=row.emergencySupply??null;
 const status=!requested?'not-requested':mapping.status==='blocked'?'blocked-model-binding':calculationStatus==='unknown'||calculationStatus==='blocked'?'blocked-calculation':calculationStatus;
 return {requested,status,calculationStatus,sourceId:b?.sourceId??null,sourceObjectId:mapping.binding?.sourceObjectId??null,
  lowerW:b?.lowerW??null,upperW:b?.upperW??null,lowerWh:b?.lowerWh??null,upperWh:b?.upperWh??null,
  availableContinuousW:b?.availableContinuousW??null,availableEnergyWh:b?.availableEnergyWh??null,
  continuousPower:b?.continuousPower??null,eventEnergy:b?.eventEnergy??null,
  installedSourceVerified:false,startTransferChecked:false};
}
/** Declared room-to-scene association, not sprinkler placement or physical fire coverage. */
export function mapFirePumpRoomSceneCoverage(project,sceneRows,roomServices=[]){
 const assignments=new Map((project.bim?.assignments??[]).map(a=>[a.objectId,a]));
 const active=s=>(assignments.get(s.id)?.phase??s.phase)!=='demolished';
 const base=project.spaces.filter(active),authored=(project.bim?.authoring?.rooms??[]).filter(active);
 const spaces=new Map(base.map(s=>[s.id,s])),levels=new Map(project.levels.map(l=>[l.id,l]));
 const sceneById=new Map(sceneRows.map(s=>[s.sceneId,s])),declared=new Map(),used=new Set();
 for(const d of rows(roomServices,'fire room declarations',500)){
  plain(d,['spaceId','applicability','sceneIds','source','confirmed'],'fire room declaration');
  const k=id(d.spaceId,'space ID');
  if(k!==d.spaceId||!spaces.has(k)||declared.has(k)||!['required','not-applicable'].includes(d.applicability))throw new RangeError('invalid or duplicate fire room declaration');
  const refs=rows(d.sceneIds,'room scene IDs',24);
  if(d.applicability==='not-applicable'&&refs.length)throw new RangeError('non-applicable room cannot reference scenes');
  if(new Set(refs).size!==refs.length||refs.some(s=>!sceneById.has(s)))throw new RangeError('unknown or duplicate fire scene reference');
  for(const s of refs)used.add(s);
  declared.set(k,d);
 }
 const roomRows=base.map(s=>{
  const d=declared.get(s.id),buildingId=levels.get(s.levelId)?.buildingId??null;
  const row={spaceId:s.id,levelId:s.levelId,buildingId,applicability:d?.applicability??'unknown',source:typeof d?.source==='string'?d.source:null,confirmed:d?.confirmed===true,sceneIds:d?.sceneIds??[],sceneStatuses:[],status:'blocked',issues:[]};
  if(!d){row.issues.push('missing-applicability');return row;}
  try{if(d.confirmed!==true)throw new Error('unconfirmed');text(d.source,'room applicability source');}catch{row.issues.push('unconfirmed-applicability');return row;}
  if(d.applicability==='not-applicable'){row.status='declared-not-applicable';return row;}
  if(!d.sceneIds.length){row.issues.push('missing-required-scene');return row;}
  for(const k of d.sceneIds){
   const sc=sceneById.get(k),sameBuilding=!!buildingId&&sc.objects.length>0&&sc.objects.every(o=>o.buildingId===buildingId);
   const status=!sameBuilding||sc.status==='blocked'?'blocked':sc.status;
   row.sceneStatuses.push({sceneId:k,status});
   if(!sameBuilding)row.issues.push('scene-building-or-binding-mismatch:'+k);
   if(sc.status==='blocked')row.issues.push('scene-blocked:'+k);
  }
  const states=row.sceneStatuses.map(v=>v.status);
  row.status=states.includes('blocked')?'blocked':states.includes('fail')?'fail':states.every(v=>v==='pass-given-inputs')?'linked-scene-conditional':'requires-review';
  return row;
 });
 const unsupportedSpaceIds=authored.map(s=>s.id);
 for(const s of authored)roomRows.push({spaceId:s.id,levelId:s.levelId,buildingId:levels.get(s.levelId)?.buildingId??null,applicability:'unknown',source:null,confirmed:false,sceneIds:[],sceneStatuses:[],status:'blocked',issues:['unsupported-authored-room']});
 const excludedDemolishedSpaceIds=[...project.spaces,...(project.bim?.authoring?.rooms??[])].filter(s=>!active(s)).map(s=>s.id);
 const coverage={totalRooms:roomRows.length,requiredRooms:roomRows.filter(s=>s.applicability==='required').length,
  conditionalRooms:roomRows.filter(s=>s.status==='linked-scene-conditional').length,notApplicableRooms:roomRows.filter(s=>s.status==='declared-not-applicable').length,
  failedRooms:roomRows.filter(s=>s.status==='fail').length,reviewRooms:roomRows.filter(s=>s.status==='requires-review').length,
  blockedRooms:roomRows.filter(s=>s.status==='blocked').length,unsupportedSpaceIds,excludedDemolishedSpaceIds,unassignedSceneIds:[...sceneById.keys()].filter(k=>!used.has(k))};
 return {roomRows,coverage,declaredRoomSceneChecksComplete:coverage.requiredRooms>0&&coverage.conditionalRooms===coverage.requiredRooms&&coverage.blockedRooms===0&&coverage.failedRooms===0&&coverage.reviewRooms===0,physicalRoomFireCoverageVerified:false};
}
export async function buildFirePumpModelHandoff(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','sourceRevision','dutyInput','bindings','roomServices'],'fire pump model handoff');
 raw=structuredClone(raw);
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==raw.expectedProjectSHA256)throw new RangeError('stale project digest');
 const sourceRevision=text(raw.sourceRevision,'source revision',500);
 const result=runFirePumpPowerHandoff(raw.dutyInput);
 const mapping=mapFirePumpSceneEquipment(project,raw.dutyInput.scenes,raw.bindings);
 const association={projectId:project.id,projectSHA256,sourceRevision,inputSHA256:await hashJSON(raw)};
 const sceneRows=mapping.map((m,i)=>({...m,calculationStatus:result.rows[i].status,status:m.status==='blocked'?'blocked':result.rows[i].status,peakRunningW:result.rows[i].peakRunningW,runningEnergyWh:result.rows[i].runningEnergyWh,emergencyBudget:firePumpEmergencySceneRegister(m,result.rows[i])}));
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]/.test(v)?"'"+v:v;
 const roomSceneCoverage=mapFirePumpRoomSceneCoverage(project,sceneRows,Object.hasOwn(raw,'roomServices')?raw.roomServices:[]);
 const roomSceneCSV=csv([['projectSHA256','inputSHA256','spaceId','levelId','buildingId','applicability','source','confirmed','sceneIds','sceneStatuses','status','issues'],...roomSceneCoverage.roomRows.map(s=>[projectSHA256,association.inputSHA256,s.spaceId,s.levelId,s.buildingId,s.applicability,s.source,s.confirmed,s.sceneIds.join(';'),s.sceneStatuses.map(v=>v.sceneId+':'+v.status).join(';'),s.status,s.issues.join(';')].map(safe))]);
 const emergencyCoverage={declaredScenes:sceneRows.length,requestedScenes:sceneRows.filter(s=>s.emergencyBudget.requested).length,notRequestedScenes:sceneRows.filter(s=>!s.emergencyBudget.requested).length,passedScenes:sceneRows.filter(s=>s.emergencyBudget.status==='pass-given-inputs').length,failedScenes:sceneRows.filter(s=>s.emergencyBudget.status==='fail').length,reviewScenes:sceneRows.filter(s=>s.emergencyBudget.status==='requires-review').length,blockedScenes:sceneRows.filter(s=>s.emergencyBudget.status.startsWith('blocked-')).length};
 const sceneCSV=csv([['projectSHA256','inputSHA256','sceneId','status','calculationStatus','pumpObjectId','controllerObjectId','sourceObjectId','peakRunningW','runningEnergyWh','issues','emergencyBudgetStatus','emergencyCalculationStatus','emergencySourceId','sourcePeakLowerW','sourcePeakUpperW','eventEnergyLowerWh','eventEnergyUpperWh','availableContinuousW','availableEnergyWh','continuousPowerStatus','eventEnergyStatus'],...sceneRows.map(s=>[projectSHA256,association.inputSHA256,s.sceneId,s.status,s.calculationStatus,s.binding?.pumpObjectId??null,s.binding?.controllerObjectId??null,s.binding?.sourceObjectId??null,s.peakRunningW,s.runningEnergyWh,s.issues.join(';'),s.emergencyBudget.status,s.emergencyBudget.calculationStatus,s.emergencyBudget.sourceId,s.emergencyBudget.lowerW,s.emergencyBudget.upperW,s.emergencyBudget.lowerWh,s.emergencyBudget.upperWh,s.emergencyBudget.availableContinuousW,s.emergencyBudget.availableEnergyWh,s.emergencyBudget.continuousPower,s.emergencyBudget.eventEnergy].map(safe))]);
 return {schema:'tensorarchitect.fire-pump-model-handoff/1',association,sceneRows,sceneCSV,emergencyCoverage,roomSceneCoverage,roomSceneCSV,result,allDeclaredScenesMapped:mapping.every(m=>m.status==='declared-mapped'),wholeBuildingFireCoverageVerified:false,physicalConnectionsVerified:false,engineeringApproved:false,readyForConstruction:false};
}
export async function verifyFirePumpModelHandoff(raw,receipt){
 checkJSON(receipt);const current=await buildFirePumpModelHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered fire pump model receipt');
 return current;
}
