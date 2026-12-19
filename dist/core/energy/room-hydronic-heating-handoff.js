/** WP-012: verified signed sensible room loads to the existing single-coil heating solver.
 * Explicit steady recirculation-only group; not ventilation, humidity or installation design. */
import {normalizeBuildingProject} from '../building-project.js';
import {verifyRoomConditionBatch} from '../hvac/room-condition-batch.js';
import {accountHydronicHeatingSystemDuty} from './hydronic-heating-system-duty.js';
import {checkJSON,plain,rows,id,text,finite,hashJSON,csv} from '../production-data.js';
const exact=(o,k,label)=>{plain(o,k,label);if(k.some(x=>!Object.hasOwn(o,x)))throw new TypeError(label+' missing field');};
const close=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));
export async function buildRoomHydronicHeatingHandoff(raw){
 checkJSON(raw);const x=structuredClone(raw);
 exact(x,['batchInput','batchReceipt','binding','plant','conditions'],'room heating handoff');
 const batch=await verifyRoomConditionBatch(x.batchInput,x.batchReceipt),project=normalizeBuildingProject(x.batchInput.project);
 const b=x.binding;exact(b,['systemId','coilId','pumpId','heatPumpId','source','airBoundary'],'heating binding');
 if(b.airBoundary!=='steady-recirculation-only-no-air-side-loss')throw new RangeError('unsupported air boundary');
 text(b.source,'binding source');const systemId=id(b.systemId),deviceIds=[b.coilId,b.pumpId,b.heatPumpId].map(v=>id(v));
 if(new Set(deviceIds).size!==3||!project.bim?.systems?.some(s=>s.id===systemId&&s.discipline==='mechanical'))throw new RangeError('distinct devices and mechanical system required');
 for(const key of deviceIds){const e=project.bim.elements.find(e=>e.id===key);if(!e||e.category!=='equipment'||e.phase==='demolished'||e.systemId!==systemId)throw new RangeError('current BIM equipment binding required: '+key);}
 const plant=x.plant;exact(plant,['basis','coil','fluid','pump','heatPump','boundary'],'plant');
 const cp=finite(plant.coil.airCpJKgK,'air cp',500,3000),byId=new Map();
 for(const c of rows(x.conditions,'heating conditions',50)){
  exact(c,['conditionId','durationS','supplyWaterC','ambientC','netAdditionalHeatW','source','additionalHeatSource','roomFlows'],'heating condition');
  const k=id(c.conditionId);if(byId.has(k)||!batch.conditions.some(v=>v.conditionId===k))throw new RangeError('duplicate or unknown condition');byId.set(k,c);
 }
 const conditions=[];
 for(const c of batch.conditions){
  const d=byId.get(c.conditionId),sourceRooms=new Map(x.batchInput.conditions.find(v=>v.conditionId===c.conditionId).rooms.map(r=>[r.spaceId,r])),flows=new Map();
  if(d)for(const f of rows(d.roomFlows,'room flows',300)){
   exact(f,['spaceId','massFlowKgS','source'],'room flow');const k=id(f.spaceId);if(flows.has(k)||!c.roomRows.some(r=>r.spaceId===k))throw new RangeError('duplicate or unknown room flow');
   flows.set(k,{massFlowKgS:finite(f.massFlowKgS,'room mass flow',1e-6,1000),source:text(f.source,'flow source')});
  }
  const roomRows=c.roomRows.map(r=>{
   const f=flows.get(r.spaceId),temperatureC=sourceRooms.get(r.spaceId)?.temperatureC??null;
   const heatW=r.sensibleW===null?null:Math.max(0,-r.sensibleW);
   const issues=[];if(r.sensibleW===null)issues.push('unknown-sensible-load');else if(r.sensibleW>0)issues.push('cooling-demand-outside-scope');if(!f)issues.push('missing-air-flow');
   return {spaceId:r.spaceId,levelId:r.levelId,sensibleW:r.sensibleW,heatW,temperatureC,massFlowKgS:f?.massFlowKgS??null,flowSource:f?.source??null,requiredSupplyC:issues.length?null:temperatureC+heatW/(cp*f.massFlowKgS),issues};
  });
  const known=roomRows.filter(r=>r.heatW!==null),ready=roomRows.filter(r=>!r.issues.length);
  const base={conditionId:c.conditionId,roomRows,coverage:{expectedRooms:roomRows.length,knownLoads:known.length,readyRooms:ready.length},knownHeatW:known.length?known.reduce((s,r)=>s+r.heatW,0):null};
  if(!d||ready.length!==roomRows.length){conditions.push({...base,status:'blocked-room-input',duty:null});continue;}
  const mass=ready.reduce((s,r)=>s+r.massFlowKgS,0),inlet=ready.reduce((s,r)=>s+r.massFlowKgS*r.temperatureC,0)/mass,target=inlet+base.knownHeatW/(cp*mass);
  if(ready.some(r=>!close(r.requiredSupplyC,target)||!close(cp*r.massFlowKgS*(target-r.temperatureC),r.heatW))){conditions.push({...base,status:'blocked-common-supply',airMassFlowKgS:mass,airInletC:inlet,targetAirC:target,duty:null});continue;}
  try{
   const duty=accountHydronicHeatingSystemDuty({...plant,intervals:[{id:c.conditionId,startS:0,durationS:d.durationS,airMassFlowKgS:mass,airInletC:inlet,targetAirC:target,supplyWaterC:d.supplyWaterC,ambientC:d.ambientC,netAdditionalHeatW:d.netAdditionalHeatW,source:d.source,additionalHeatSource:d.additionalHeatSource}]});
   if(duty.serviceComplete&&!close(duty.ledger.airHeatKWh,base.knownHeatW*d.durationS/3600000))throw new RangeError('room/coil heat mismatch');
   conditions.push({...base,status:duty.serviceComplete?'calculated':'blocked-plant',airMassFlowKgS:mass,airInletC:inlet,targetAirC:target,duty});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-plant-input',reason:e.message,duty:null});}
 }
 return {schema:'tensorarchitect.room-hydronic-heating-handoff/1',association:{...batch.association,handoffInputSHA256:await hashJSON(x),systemId,deviceIds},conditions,engineeringApproved:false,readyForConstruction:false,limitations:['All active rooms, one explicitly declared recirculation-only coil group, signed steady sensible loads; no cooling, humidity, outside air, distribution loss on air side or dynamic storage.','Explicit air flows and BIM identity only; no physical routing, port, actual equipment curve, pressure safety or installation confirmation.','Conditions are independent, not a calendar or whole-building energy total.']};
}
export async function verifyRoomHydronicHeatingHandoff(raw,receipt){checkJSON(receipt);const expected=structuredClone(receipt),current=await buildRoomHydronicHeatingHandoff(raw);if(await hashJSON(current)!==await hashJSON(expected))throw new RangeError('stale or altered room heating handoff');return current;}
export async function buildRoomHydronicHeatingSchedules(raw,receipt){
 const r=await verifyRoomHydronicHeatingHandoff(raw,receipt),a=r.association,p=[a.projectSHA256,a.handoffInputSHA256];
 return {association:a,roomCSV:csv([['projectSHA256','handoffInputSHA256','conditionId','levelId','spaceId','heatW','massFlowKgS','requiredSupplyC','issues'],...r.conditions.flatMap(c=>c.roomRows.map(v=>[...p,c.conditionId,v.levelId,v.spaceId,v.heatW,v.massFlowKgS,v.requiredSupplyC,v.issues.join('; ')]))]),conditionCSV:csv([['projectSHA256','handoffInputSHA256','conditionId','status','expectedRooms','knownLoads','readyRooms','knownHeatW','airMassFlowKgS','targetAirC','pumpElectricKWh','heatPumpElectricKWh'],...r.conditions.map(c=>[...p,c.conditionId,c.status,c.coverage.expectedRooms,c.coverage.knownLoads,c.coverage.readyRooms,c.knownHeatW,c.airMassFlowKgS,c.targetAirC,c.duty?.ledger?.pumpElectricKWh,c.duty?.ledger?.heatPumpElectricKWh])]),engineeringApproved:false};
}
