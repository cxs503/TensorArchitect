/** WP-012: actual six-connector operating point to current room demand. */
import {checkJSON,plain,id,rows,hashJSON,csv} from '../production-data.js';
import {verifyRoomConditionBatch} from './room-condition-batch.js';
import {bindRoomPressureCondition,evaluateRoomPressureService} from './room-condition-pressure-handoff.js';
import {buildSharedTreeConnectorThermal} from './air-loop-connector-pressure.js';
const exact=(o,k,l)=>{plain(o,k,l);if(k.some(x=>!Object.hasOwn(o,x)))throw new TypeError(l+' missing fields');};
const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
export async function buildRoomConditionConnectorHandoff(raw){
 checkJSON(raw);exact(raw,['batchInput','batchReceipt','connectorConditions'],'connector room handoff');
 const batch=await verifyRoomConditionBatch(raw.batchInput,raw.batchReceipt),byId=new Map();
 for(const e of rows(raw.connectorConditions,'connector conditions',50)){
  exact(e,['conditionId','request'],'connector condition');const k=id(e.conditionId);
  if(byId.has(k)||!batch.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown connector condition');byId.set(k,e.request);
 }
 const association={...batch.association,connectorHandoffInputSHA256:await hashJSON(raw)},conditions=[];
 for(const c of batch.conditions){
  const base={conditionId:c.conditionId,coverage:c.coverage,roomRows:c.roomRows,requestSHA256:null,delivery:null,actualFlowM3S:null,servicePassedRooms:null};
  if(!c.completeRoomServiceFields){conditions.push({...base,status:'blocked-room-coverage',reason:'Incomplete room demand or terminal mapping'});continue;}
  const q=byId.get(c.conditionId);
  if(q==null){conditions.push({...base,status:'blocked-connector-input',reason:'Explicit connector thermal input missing'});continue;}
  try{
   const loop=q.interfaceInput?.loopInput,s=c.supply;
   if(!loop)throw new RangeError('connector loop missing');
   bindRoomPressureCondition(c,loop,association.projectSHA256);
   if(!close(q.pressurePa,s.pressurePa)||!close(q.supply?.temperatureC,s.temperatureC)||!close(q.supply?.relativeHumidity,s.relativeHumidity)||c.candidateRows.some(v=>!close(v.temperatureC,q.returnAir?.temperatureC)||!close(v.relativeHumidity,q.returnAir?.relativeHumidity)))throw new RangeError('connector air states differ from room demand');
   const requestSHA256=await hashJSON(q),delivery=await buildSharedTreeConnectorThermal(q),r=delivery.results;
   if(r.association.projectSHA256!==association.projectSHA256||r.association.inputSHA256!==requestSHA256||r.association.interfaceInputSHA256!==q.interfaceInputSHA256)throw new RangeError('connector result version mismatch');
   if(!r.conserved||!r.roomRows||!r.connectorPressure?.pressureBudgetCalculated){conditions.push({...base,requestSHA256,delivery,status:'requires-correction',reason:'No conserved complete connector duty'});continue;}
   const roomRows=evaluateRoomPressureService(c,r),servicePassedRooms=roomRows.filter(v=>v.servicePassed).length,actualFlowM3S=roomRows.reduce((a,v)=>a+v.actualFlowM3S,0);
   if(!close(actualFlowM3S,r.fan.operatingPoint.flowM3S))throw new RangeError('room airflow sum differs from connector fan duty');
   conditions.push({...base,requestSHA256,delivery,roomRows,actualFlowM3S,servicePassedRooms,status:'requires-correction',reason:'Physical installation unverified; check room service, connector range and coil capacity separately'});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-connector-input',reason:e.message});}
 }
 return {schema:'tensorarchitect.room-condition-connector-handoff/1',association,conditions,engineeringApproved:false,readyForConstruction:false,limitations:['Prescribed room/air states and ideal coil at six-connector operating point; no physical port, installation, control or manufacturer approval.']};
}
export async function verifyRoomConditionConnectorHandoff(raw,receipt){
 checkJSON(receipt);const current=await buildRoomConditionConnectorHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered connector room handoff');return current;
}
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
const serialize=rs=>csv(rs.map(r=>r.map(safe)));
export async function buildRoomConditionConnectorSchedules(raw,receipt){
 const y=await verifyRoomConditionConnectorHandoff(raw,receipt),a=y.association;
 const prefix=['projectSHA256','connectorHandoffInputSHA256','requestSHA256','conditionId','status'];
 const summary=[[...prefix,'expectedRooms','loadCalculated','servicePassedRooms','actualFlowM3S','totalDryAirKgS','outdoorDryAirKgS','fanPressurePa','shaftPowerW','coolingW','reheatW','condensateKgS','capacityPassed','connectorRangesCovered','reason']];
 const roomKeys=['spaceId','levelId','terminalId','sensibleW','moistureKgS','requiredFlowM3S','actualFlowM3S','actualDryAirKgS','outdoorDryAirKgS','sensibleCapacityW','moistureCapacityKgS','servicePassed'];
 const rooms=[[...prefix,...roomKeys,'issues']],connectorKeys=['interfaceId','objectId','objectSHA256','contextSHA256','conditionSHA256','lengthM','innerAreaM2','dryAirKgS','flowM3S','lossK','lossPa','withinRange','source'],connectors=[[...prefix,...connectorKeys]];
 for(const c of y.conditions){
  const p=[a.projectSHA256,a.connectorHandoffInputSHA256,c.requestSHA256,c.conditionId,c.status],r=c.actualFlowM3S!==null?c.delivery.results:null,d=r?.thermalDuty,op=r?.fan?.operatingPoint;
  summary.push([...p,c.coverage.expectedRooms,c.coverage.loadCalculated,c.servicePassedRooms,c.actualFlowM3S,r?.totalDryAirKgS,r?.outdoorDryAirKgS,op?.fanTotalPressurePa,op?.shaftPowerW,d?.thermal?.coolingW,d?.thermal?.reheatW,d?.thermal?.condensateKgS,d?.capacityPassed,r?.connectorPressure?.allRangesCovered,c.reason]);
  for(const v of c.roomRows)rooms.push([...p,...roomKeys.map(k=>v[k]),v.issues.join('; ')]);
  for(const v of r?.connectorPressure?.rows??[])connectors.push([...p,...connectorKeys.map(k=>v[k])]);
 }
 return {schema:'tensorarchitect.room-condition-connector-schedules/1',association:a,tables:Object.fromEntries(Object.entries({summary,rooms,connectors}).map(([k,v])=>[k,{rowCount:v.length-1,csv:serialize(v)}])),engineeringApproved:false,readyForConstruction:false};
}
