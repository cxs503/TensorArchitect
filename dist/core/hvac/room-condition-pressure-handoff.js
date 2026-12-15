/** WP-012: bind verified room demand to the actual coupled pressure operating point.
 * Prescribed room/supply states, no geometric installation or coil approval. */
import {checkJSON,plain,id,rows,hashJSON,csv} from '../production-data.js';
import {verifyRoomConditionBatch} from './room-condition-batch.js';
import {buildSingleFanAirLoop} from './single-fan-air-loop.js';
import {psychrometricState} from './psychrometrics.js';
const exact=(o,ks,l)=>{plain(o,ks,l);if(ks.some(k=>!Object.hasOwn(o,k)))throw new TypeError(l+' missing fields');};
const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
/** Call only with a recomputed batch condition; the production entry verifies it. */
export function bindRoomPressureCondition(c,loop,projectSHA256){
 if(!c.completeRoomServiceFields||!c.supply)throw new RangeError('incomplete room demand');
 if(loop.expectedProjectSHA256!==projectSHA256)throw new RangeError('loop project differs from room model');
 if(!close(loop.fan?.specificVolumeM3PerKgDryAir,c.supply.specificVolumeM3PerKgDryAir)||!close(loop.fan?.humidityRatio,c.supply.humidityRatio))throw new RangeError('loop supply air state differs from room demand');
 const candidates=new Map(c.candidateRows.map(v=>[v.spaceId,v])),seen=new Set();
 for(const v of rows(loop.rooms,'loop rooms',100)){
  const candidate=candidates.get(v.spaceId);
  if(!candidate||seen.has(v.spaceId)||v.supply?.at(-1)?.objectId!==candidate.terminalId)throw new RangeError('unknown, duplicate or different room terminal in pressure topology');
  seen.add(v.spaceId);
 }
 if(seen.size!==candidates.size||seen.size!==c.roomRows.length)throw new RangeError('pressure topology does not cover every current room');
}
/** Explicit room demand versus the solved mass, not the requested airflow. */
export function evaluateRoomPressureService(c,result){
 if(!result.conserved||!result.allProjectRoomObjectsMapped)throw new RangeError('pressure or coverage not demonstrated');
 const solved=new Map(result.roomRows.map(v=>[v.spaceId,v]));
 if(solved.size!==result.roomRows.length||solved.size!==c.roomRows.length)throw new RangeError('invalid solved room coverage');
 const candidates=new Map(c.candidateRows.map(v=>[v.spaceId,v])),s=c.supply;
 return c.roomRows.map(v=>{
  const a=solved.get(v.spaceId),b=candidates.get(v.spaceId);
  if(!a||!b||!Number.isFinite(a.dryAirKgS)||a.dryAirKgS<=0||!close(a.supplyFlowM3S,a.dryAirKgS*s.specificVolumeM3PerKgDryAir)||!Number.isFinite(a.outdoorDryAirKgS)||a.outdoorDryAirKgS<0||a.outdoorDryAirKgS>a.dryAirKgS)throw new RangeError('invalid solved room flow');
  const air=psychrometricState({temperatureC:b.temperatureC,relativeHumidity:b.relativeHumidity,pressurePa:s.pressurePa,sources:{temperatureC:b.stateSource,relativeHumidity:b.stateSource,pressurePa:s.sources.pressurePa}});
  const sensibleCapacityW=a.dryAirKgS*(1006+1860*s.humidityRatio)*(air.temperatureC-s.temperatureC),moistureCapacityKgS=a.dryAirKgS*(air.humidityRatio-s.humidityRatio);
  const demandPassed=(a.supplyFlowM3S>=v.requiredFlowM3S||close(a.supplyFlowM3S,v.requiredFlowM3S))&&(sensibleCapacityW>=v.sensibleW||close(sensibleCapacityW,v.sensibleW))&&(moistureCapacityKgS>=v.moistureKgS||close(moistureCapacityKgS,v.moistureKgS));
  return {...v,terminalId:b.terminalId,actualFlowM3S:a.supplyFlowM3S,actualDryAirKgS:a.dryAirKgS,outdoorDryAirKgS:a.outdoorDryAirKgS,sensibleCapacityW,moistureCapacityKgS,demandPassed,pressureServicePassed:a.servicePassed===true,servicePassed:demandPassed&&a.servicePassed===true};
 });
}
export async function buildRoomConditionPressureHandoff(raw){
 checkJSON(raw);exact(raw,['batchInput','batchReceipt','loopConditions'],'room pressure handoff');
 const batch=await verifyRoomConditionBatch(raw.batchInput,raw.batchReceipt),byId=new Map();
 for(const v of rows(raw.loopConditions,'loop conditions',50)){
  exact(v,['conditionId','loopInput'],'loop condition');const k=id(v.conditionId);
  if(byId.has(k)||!batch.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown loop condition');byId.set(k,v.loopInput);
 }
 const association={...batch.association,pressureHandoffInputSHA256:await hashJSON(raw)},conditions=[];
 for(const c of batch.conditions){
  const base={conditionId:c.conditionId,coverage:c.coverage,roomRows:c.roomRows,loopInputSHA256:null,delivery:null,actualFlowM3S:null,servicePassedRooms:null};
  if(!c.completeRoomServiceFields){conditions.push({...base,status:'blocked-room-coverage',reason:'Incomplete room demand or terminal mapping'});continue;}
  const loop=byId.get(c.conditionId);
  if(loop==null){conditions.push({...base,status:'blocked-loop-input',reason:'Explicit coupled pressure input missing'});continue;}
  let delivery=null,loopInputSHA256=null;
  try{
   bindRoomPressureCondition(c,loop,association.projectSHA256);loopInputSHA256=await hashJSON(loop);
   delivery=await buildSingleFanAirLoop(loop);
   const r=delivery.results;
   if(r.association.projectSHA256!==association.projectSHA256||r.association.inputSHA256!==loopInputSHA256)throw new RangeError('pressure result version differs from current input');
   if(!r.roomRows){conditions.push({...base,loopInputSHA256,delivery,status:'requires-correction',reason:'No positive pressure operating point demonstrated'});continue;}
   const roomRows=evaluateRoomPressureService(c,r),servicePassedRooms=roomRows.filter(v=>v.servicePassed).length;
   const actualFlowM3S=roomRows.reduce((a,v)=>a+v.actualFlowM3S,0);
   if(!close(actualFlowM3S,r.fan.operatingPoint.flowM3S))throw new RangeError('room airflow sum differs from fan duty');
   conditions.push({...base,loopInputSHA256,delivery,roomRows,actualFlowM3S,servicePassedRooms,status:delivery.status==='calculated'&&servicePassedRooms===roomRows.length?'calculated':'requires-correction',reason:null});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;conditions.push({...base,loopInputSHA256,delivery,status:'blocked-loop-input',reason:e.message});}
 }
 return {schema:'tensorarchitect.room-condition-pressure-handoff/1',association,conditions,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit current model and terminal identities, prescribed room and supply states, fixed quadratic air-loop pressure model. Room capacity screen uses solved mass; no room equilibrium, actual port geometry, coil feedback, equipment selection or installation approval.']};
}
export async function verifyRoomConditionPressureHandoff(raw,receipt){
 checkJSON(receipt);const current=await buildRoomConditionPressureHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered room pressure handoff');return current;
}
export async function buildRoomConditionPressureSchedules(raw,receipt){
 const y=await verifyRoomConditionPressureHandoff(raw,receipt),a=y.association;
 const keys=['spaceId','levelId','terminalId','sensibleW','moistureKgS','requiredFlowM3S','actualFlowM3S','actualDryAirKgS','outdoorDryAirKgS','sensibleCapacityW','moistureCapacityKgS','demandPassed','pressureServicePassed','servicePassed'];
 const table=[['projectSHA256','pressureHandoffInputSHA256','conditionId','conditionStatus',...keys,'issues']];
 for(const c of y.conditions)for(const v of c.roomRows)table.push([a.projectSHA256,a.pressureHandoffInputSHA256,c.conditionId,c.status,...keys.map(k=>v[k]),v.issues.join('; ')]);
 return {schema:'tensorarchitect.room-condition-pressure-schedules/1',association:a,roomCSV:csv(table),engineeringApproved:false,readyForConstruction:false};
}
