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
export async function buildFirePumpModelHandoff(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','sourceRevision','dutyInput','bindings'],'fire pump model handoff');
 raw=structuredClone(raw);
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==raw.expectedProjectSHA256)throw new RangeError('stale project digest');
 const sourceRevision=text(raw.sourceRevision,'source revision',500);
 const result=runFirePumpPowerHandoff(raw.dutyInput);
 const mapping=mapFirePumpSceneEquipment(project,raw.dutyInput.scenes,raw.bindings);
 const association={projectId:project.id,projectSHA256,sourceRevision,inputSHA256:await hashJSON(raw)};
 const sceneRows=mapping.map((m,i)=>({...m,calculationStatus:result.rows[i].status,status:m.status==='blocked'?'blocked':result.rows[i].status,peakRunningW:result.rows[i].peakRunningW,runningEnergyWh:result.rows[i].runningEnergyWh}));
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]/.test(v)?"'"+v:v;
 const sceneCSV=csv([['projectSHA256','inputSHA256','sceneId','status','calculationStatus','pumpObjectId','controllerObjectId','sourceObjectId','peakRunningW','runningEnergyWh','issues'],...sceneRows.map(s=>[projectSHA256,association.inputSHA256,s.sceneId,s.status,s.calculationStatus,s.binding?.pumpObjectId??null,s.binding?.controllerObjectId??null,s.binding?.sourceObjectId??null,s.peakRunningW,s.runningEnergyWh,s.issues.join(';')].map(safe))]);
 return {schema:'tensorarchitect.fire-pump-model-handoff/1',association,sceneRows,sceneCSV,result,allDeclaredScenesMapped:mapping.every(m=>m.status==='declared-mapped'),wholeBuildingFireCoverageVerified:false,physicalConnectionsVerified:false,engineeringApproved:false,readyForConstruction:false};
}
export async function verifyFirePumpModelHandoff(raw,receipt){
 checkJSON(receipt);const current=await buildFirePumpModelHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered fire pump model receipt');
 return current;
}
