/** WP-012: extend the verified room/fan handoff with the existing return/coil task. */
import {checkJSON,plain,id,rows,hashJSON} from '../production-data.js';
import {buildRoomConditionFanHandoff,prepareConditionFan} from './room-condition-fan-handoff.js';
import {ROOM_AIR_SYSTEM_TOOL,runRoomAirSystemProductionTool} from '../project-tasks/room-air-system-production.js';
const fields=['returnRoute','outdoor','outdoorFraction','outdoorFractionSource','roomOutdoorLimits','minimumCoilTemperatureC','minimumCoilTemperatureSource','capacityCandidates'];
const exact=(o,keys,label)=>{plain(o,keys,label);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(label+' missing fields');};
export async function buildRoomConditionAirHandoff(raw){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['fanHandoffInput','airConditions'],'room air handoff');
 const x=raw.fanHandoffInput,fan=await buildRoomConditionFanHandoff(x),extensions=new Map();
 for(const e of rows(raw.airConditions,'air conditions',50)){
  exact(e,['conditionId','airInput'],'air condition');const k=id(e.conditionId);
  if(extensions.has(k)||!fan.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown air condition');extensions.set(k,e.airInput);
 }
 const conditions=[];
 for(const c of fan.conditions){
  const base={conditionId:c.conditionId,coverage:c.coverage,roomRows:c.roomRows,fanStatus:c.status,fanDelivery:c.delivery,serviceInputSHA256:c.serviceInputSHA256,airInputSHA256:null,airDelivery:null};
  if(!c.delivery){conditions.push({...base,status:c.status,reason:c.reason});continue;}
  const extra=extensions.get(c.conditionId);
  if(extra==null){conditions.push({...base,status:'blocked-air-input',reason:'Explicit return and outdoor/coil input missing'});continue;}
  try{
   exact(extra,fields,'air extension');
   const {fanInput:f}=prepareConditionFan(x.fanConditions.find(v=>v.conditionId===c.conditionId));
   const room=x.batchReceipt.conditions.find(v=>v.conditionId===c.conditionId).completeRoomServiceFields;
   const input={...f,...room,...extra},airInputSHA256=await hashJSON(input);
   const airDelivery=await runRoomAirSystemProductionTool(ROOM_AIR_SYSTEM_TOOL,input),r=airDelivery.results;
   if(r.association.productionInputSHA256!==airInputSHA256||r.association.roomServiceInputSHA256!==c.serviceInputSHA256||r.association.projectSHA256!==fan.association.projectSHA256||!r.allProjectRoomObjectsMapped||await hashJSON(r.service)!==await hashJSON(c.delivery.results))throw new RangeError('air task differs from verified room/fan service');
   conditions.push({...base,status:airDelivery.status,reason:null,airInputSHA256,airDelivery});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;conditions.push({...base,status:'blocked-air-input',reason:e.message});}
 }
 return {schema:'tensorarchitect.room-condition-air-handoff/1',association:{...fan.association,airHandoffInputSHA256:await hashJSON(raw)},conditions,engineeringApproved:false,readyForConstruction:false,limitations:['Prescribed balanced dry-air return and outdoor fraction; return geometry and velocity checks only, ideal coil and supplied capacity envelope. No return pressure, outdoor/exhaust geometry, equipment connector pressure, equilibrium, manufacturer selection or construction approval.']};
}
export async function verifyRoomConditionAirHandoff(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildRoomConditionAirHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered room air handoff');return current;
}
