/** WP-012: same-condition return pressure budget at the verified supply duty.
 * Prescribed flow only, not a coupled four-path pressure equilibrium. */
import {checkJSON,plain,id,rows,hashJSON,csv} from '../production-data.js';
import {buildRoomConditionAirHandoff} from './room-condition-air-handoff.js';
import {prepareConditionFan} from './room-condition-fan-handoff.js';
import {buildRoomReturnPressure} from './room-return-pressure.js';
const exact=(o,keys,label)=>{plain(o,keys,label);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(label+' missing fields');};
export async function buildRoomConditionReturnPressure(raw){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['airHandoffInput','pressureConditions'],'room return pressure batch');
 const x=raw.airHandoffInput,air=await buildRoomConditionAirHandoff(x),byId=new Map();
 for(const e of rows(raw.pressureConditions,'pressure conditions',50)){
  exact(e,['conditionId','pressureInput'],'pressure condition');const k=id(e.conditionId);
  if(byId.has(k)||!air.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown pressure condition');byId.set(k,e.pressureInput);
 }
 const conditions=[];
 for(const c of air.conditions){
  const base={conditionId:c.conditionId,coverage:c.coverage,roomRows:c.roomRows,airStatus:c.status,airDelivery:c.airDelivery,pressureDelivery:null};
  if(!c.airDelivery){conditions.push({...base,status:c.status,reason:c.reason});continue;}
  const extra=byId.get(c.conditionId);
  if(extra==null){conditions.push({...base,status:'blocked-pressure-input',reason:'Explicit return pressure conditions missing'});continue;}
  try{
   exact(extra,['returnInputSHA256','ductConditions','terminalConditions','availablePressurePa','pressureSource'],'pressure extension');
   const a=x.airConditions.find(v=>v.conditionId===c.conditionId).airInput,{fanInput:f}=prepareConditionFan(x.fanHandoffInput.fanConditions.find(v=>v.conditionId===c.conditionId));
   const room=x.fanHandoffInput.batchReceipt.conditions.find(v=>v.conditionId===c.conditionId).completeRoomServiceFields;
   const returnInput={roomServiceInput:{fanInput:f,...room},...a.returnRoute,outdoorFraction:a.outdoorFraction,fractionSource:a.outdoorFractionSource},r=c.airDelivery.results;
   if(await hashJSON(returnInput)!==r.association.returnInputSHA256||extra.returnInputSHA256!==r.association.returnInputSHA256)throw new RangeError('stale or mismatched return input');
   const input={returnInput,...extra},delivery=await buildRoomReturnPressure(input),p=delivery.results;
   if(p.association.inputSHA256!==await hashJSON(input)||p.association.projectSHA256!==air.association.projectSHA256||p.association.roomServiceInputSHA256!==c.serviceInputSHA256||await hashJSON(p.service)!==await hashJSON(r.service)||await hashJSON(p.boundary)!==await hashJSON(r.returnBoundary)||await hashJSON(p.roomRows)!==await hashJSON(r.returnRooms)||await hashJSON(p.segments)!==await hashJSON(r.returnSegments))throw new RangeError('pressure task differs from verified air duty');
   conditions.push({...base,status:c.status==='calculated'&&delivery.status==='calculated'?'calculated':'requires-correction',reason:null,pressureDelivery:delivery});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-pressure-input',reason:e.message});}
 }
 return {schema:'tensorarchitect.room-condition-return-pressure/1',association:{...air.association,pressureHandoffInputSHA256:await hashJSON(raw)},conditions,engineeringApproved:false,readyForConstruction:false,limitations:['Pressure budget at prescribed verified supply flow; no coupled fan equilibrium, four-path pressure closure, port installation, or construction approval.']};
}
export async function verifyRoomConditionReturnPressure(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildRoomConditionReturnPressure(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered pressure receipt');return current;
}
/** Same-version editable schedules: missing pressure rows stay explicitly uncalculated. */
export async function buildRoomConditionReturnPressureSchedules(raw,receipt){
 const current=await verifyRoomConditionReturnPressure(raw,receipt),a=current.association;
 const prefix=['projectSHA256','pressureHandoffInputSHA256','conditionId'];
 const summary=[[...prefix,'status','reason','expectedRooms','loadCalculated','pressurePathsCalculated','pressurePathsPassed','criticalRequiredPressurePa','availablePressurePa']];
 const paths=[[...prefix,'levelId','spaceId','status','returnFlowM3S','terminalLossPa','ductLossPa','requiredPressurePa','availablePressurePa','additionalBalancePressurePa']];
 const ducts=[[...prefix,'id','levelId','flowM3S','designLossPa','coefficientRangeCovered','coefficientSource']];
 for(const c of current.conditions){
  const key=[a.projectSHA256,a.pressureHandoffInputSHA256,c.conditionId],p=c.pressureDelivery?.results,byRoom=new Map((p?.pressurePaths??[]).map(t=>[t.spaceId,t]));
  summary.push([...key,c.status,c.reason,c.coverage.expectedRooms,c.coverage.loadCalculated,(p?.pressurePaths??[]).filter(t=>t.requiredPressurePa!==null).length,(p?.pressurePaths??[]).filter(t=>t.status==='pass-given-inputs').length,p?.pressureBudget.criticalRequiredPressurePa??null,p?.pressureBudget.availablePressurePa??null]);
  for(const r of c.roomRows){const t=byRoom.get(r.spaceId);paths.push([...key,r.levelId,r.spaceId,t?.status??'not-calculated',t?.returnFlowM3S??null,t?.terminalLossPa??null,t?.ductLossPa??null,t?.requiredPressurePa??null,t?.availablePressurePa??null,t?.additionalBalancePressurePa??null]);}
  for(const d of p?.pressureSegments??[])ducts.push([...key,d.id,d.levelId,d.flowM3S,d.designLossPa,d.coefficientRangeCovered,d.coefficientSource]);
 }
 return {schema:'tensorarchitect.room-condition-return-pressure-schedules/1',association:a,summaryCSV:csv(summary),pathsCSV:csv(paths),ductsCSV:csv(ducts),engineeringApproved:false,readyForConstruction:false};
}
