/** WP-012: bind verified room demand to the actual coupled pressure operating point.
 * Prescribed room/supply states, no geometric installation or coil approval. */
import {checkJSON,plain,id,rows,hashJSON,csv,text} from '../production-data.js';
import {verifyRoomConditionBatch} from './room-condition-batch.js';
import {buildSingleFanAirLoop} from './single-fan-air-loop.js';
import {psychrometricState} from './psychrometrics.js';
import {normalizeBuildingProject} from '../building-project.js';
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
 if(!result.allProjectRoomObjectsMapped)throw new RangeError('pressure or coverage not demonstrated');
 return evaluateScopedPressureService(c,result);
}
function evaluateScopedPressureService(c,result){
 if(!result.conserved)throw new RangeError('pressure or coverage not demonstrated');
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

import {buildAirLoopThermalDuty} from './air-loop-thermal-duty.js';
/** Reuse the verified fixed-state pressure solution for ideal coil duty. */
export async function buildRoomConditionPressureThermalHandoff(raw){
 checkJSON(raw);exact(raw,['pressureInput','pressureReceipt','thermalConditions'],'pressure thermal handoff');
 const p=raw.pressureInput,pressure=await verifyRoomConditionPressureHandoff(p,raw.pressureReceipt),extensions=new Map();
 for(const e of rows(raw.thermalConditions,'thermal conditions',50)){
  exact(e,['conditionId','outdoor','coil'],'thermal condition');const k=id(e.conditionId);
  if(extensions.has(k)||!pressure.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown thermal condition');extensions.set(k,e);
 }
 const association={...pressure.association,pressureThermalInputSHA256:await hashJSON(raw)},conditions=[];
 for(const c of pressure.conditions){
  const base={conditionId:c.conditionId,pressureStatus:c.status,coverage:c.coverage,servicePassedRooms:c.servicePassedRooms,actualFlowM3S:c.actualFlowM3S,thermalDelivery:null};
  if(!c.delivery?.results?.conserved||c.actualFlowM3S===null){conditions.push({...base,status:'blocked-pressure',reason:'No verified positive pressure duty with complete room coverage'});continue;}
  const e=extensions.get(c.conditionId);
  if(!e){conditions.push({...base,status:'blocked-thermal-input',reason:'Explicit outdoor state and coil capacity missing'});continue;}
  try{
   const b=p.batchReceipt.conditions.find(v=>v.conditionId===c.conditionId),s=b.supply,first=b.candidateRows[0];
   if(!first||b.candidateRows.some(v=>v.temperatureC!==first.temperatureC||v.relativeHumidity!==first.relativeHumidity))throw new RangeError('uniform prescribed return air state required');
   const x=p.loopConditions.find(v=>v.conditionId===c.conditionId).loopInput;
   const thermalInput={loopInput:x,pressurePa:s.pressurePa,pressureSource:s.sources.pressurePa,supply:{temperatureC:s.temperatureC,relativeHumidity:s.relativeHumidity,source:s.sources.temperatureC+' / '+s.sources.relativeHumidity},returnAir:{temperatureC:first.temperatureC,relativeHumidity:first.relativeHumidity,source:[...new Set(b.candidateRows.map(v=>v.stateSource))].join(' / ')},outdoor:e.outdoor,coil:e.coil};
   const thermalDelivery=await buildAirLoopThermalDuty(thermalInput),r=thermalDelivery.results,pr=c.delivery.results;
   if(r.association.projectSHA256!==association.projectSHA256||r.association.loopInputSHA256!==c.loopInputSHA256||r.association.inputSHA256!==await hashJSON(thermalInput)||await hashJSON(r.roomRows)!==await hashJSON(pr.roomRows)||await hashJSON(r.components)!==await hashJSON(pr.components)||!close(r.totalDryAirKgS,pr.totalDryAirKgS)||!close(r.outdoorDryAirKgS,pr.outdoorDryAirKgS))throw new RangeError('thermal result differs from verified pressure duty');
   conditions.push({...base,thermalDelivery,status:c.status==='calculated'&&thermalDelivery.status==='calculated'?'calculated':'requires-correction',reason:null});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-thermal-input',reason:e.message});}
 }
 return {schema:'tensorarchitect.room-condition-pressure-thermal-handoff/1',association,conditions,engineeringApproved:false,readyForConstruction:false,limitations:['Fixed-state pressure and ideal coil duty, uniform prescribed room return state; no room equilibrium, fan heat, control, physical connector validation or manufacturer approval.']};
}
export async function verifyRoomConditionPressureThermalHandoff(raw,receipt){
 checkJSON(receipt);const current=await buildRoomConditionPressureThermalHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered pressure thermal handoff');return current;
}
export async function buildRoomConditionPressureThermalSchedules(raw,receipt){
 const y=await verifyRoomConditionPressureThermalHandoff(raw,receipt),a=y.association;
 const table=[['projectSHA256','pressureThermalInputSHA256','conditionId','status','pressureStatus','servicePassedRooms','totalDryAirKgS','outdoorDryAirKgS','coolingW','reheatW','condensateKgS','capacityPassed','reason']];
 for(const c of y.conditions){const d=c.thermalDelivery?.results?.thermalDuty;table.push([a.projectSHA256,a.pressureThermalInputSHA256,c.conditionId,c.status,c.pressureStatus,c.servicePassedRooms,d?.totalDryAirKgS,d?.outdoorDryAirKgS,d?.thermal?.coolingW,d?.thermal?.reheatW,d?.thermal?.condensateKgS,d?.capacityPassed,c.reason]);}
 return {schema:'tensorarchitect.room-condition-pressure-thermal-schedules/1',association:a,thermalCSV:csv(table),engineeringApproved:false,readyForConstruction:false};
}

/** WP-012: simultaneous independent mechanical systems on one verified room batch.
 * Explicit exclusive room scopes only. Never interpret a zone solve as whole-building coverage. */
export async function buildRoomConditionZonedPressureHandoff(raw){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['batchInput','batchReceipt','systemConditions'],'zoned room pressure handoff');
 const batch=await verifyRoomConditionBatch(raw.batchInput,raw.batchReceipt),project=normalizeBuildingProject(raw.batchInput.project),projectSHA256=batch.association.projectSHA256;
 if(await hashJSON(project)!==projectSHA256)throw new RangeError('zoned project mismatch');
 const mechanical=new Set(project.bim.systems.filter(s=>s.discipline==='mechanical').map(s=>s.id)),elements=new Map(project.bim.elements.map(e=>[e.id,e])),byCondition=new Map();
 for(const v of rows(raw.systemConditions,'system conditions',50)){
  exact(v,['conditionId','systems'],'system condition');const k=id(v.conditionId);
  if(byCondition.has(k)||!batch.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown system condition');byCondition.set(k,v.systems);
 }
 const association={...batch.association,zonedPressureInputSHA256:await hashJSON(raw)},conditions=[];
 for(const c of batch.conditions){
  const inventory=new Map(c.roomRows.map(v=>[v.spaceId,v])),assigned=new Set(),systemIds=new Set(),systems=[];
  const declarations=rows(byCondition.get(c.conditionId)??[],'independent mechanical systems',50).map(z=>{
   exact(z,['systemId','spaceIds','source','loopInput'],'independent system');const systemId=id(z.systemId),source=text(z.source,'scope source');
   if(!mechanical.has(systemId)||systemIds.has(systemId))throw new RangeError('unknown or duplicate mechanical system');systemIds.add(systemId);
   const spaceIds=rows(z.spaceIds,'scope space IDs',100).map(v=>{const k=id(v);if(!inventory.has(k)||assigned.has(k))throw new RangeError('duplicate or unknown scoped room');assigned.add(k);return k;});
   if(!spaceIds.length)throw new RangeError('empty room scope');return {...z,systemId,source,spaceIds};
  });
  for(const z of declarations){
   const scope=new Set(z.spaceIds),roomRows=c.roomRows.filter(v=>scope.has(v.spaceId)),candidateRows=c.candidateRows.filter(v=>scope.has(v.spaceId)),missingSpaceIds=roomRows.filter(v=>!v.handoffReady).map(v=>v.spaceId);
   const base={systemId:z.systemId,spaceIds:z.spaceIds,source:z.source,roomRows,missingSpaceIds,loopInputSHA256:null,delivery:null,actualFlowM3S:null,servicePassedRooms:null};
   if(missingSpaceIds.length||!c.supply){systems.push({...base,status:'blocked-room-coverage',reason:'Incomplete scoped room demand or terminal mapping'});continue;}
   if(z.loopInput===null){systems.push({...base,status:'blocked-loop-input',reason:'Explicit scoped loop input missing'});continue;}
   try{
    const loop=z.loopInput,scoped={...c,roomRows,candidateRows,completeRoomServiceFields:{rooms:candidateRows}};
    bindRoomPressureCondition(scoped,loop,projectSHA256);
    const groups=['commonSupply','commonReturn','internal','recirculation','outdoor','exhaust'];
    const objects=[loop.fan,...groups.flatMap(k=>rows(loop[k],k,300)),...loop.rooms.flatMap(v=>[...rows(v.supply,'room supply',300),...rows(v.return,'room return',300)])];
    if(objects.some(v=>elements.get(v?.objectId)?.systemId!==z.systemId))throw new RangeError('component system membership differs from declared scope');
    const loopInputSHA256=await hashJSON(loop),delivery=await buildSingleFanAirLoop(loop),r=delivery.results;
    if(r.association.projectSHA256!==projectSHA256||r.association.inputSHA256!==loopInputSHA256)throw new RangeError('scoped pressure result version mismatch');
    if(!r.roomRows||!r.conserved){systems.push({...base,loopInputSHA256,delivery,status:'requires-correction',reason:'No conserved positive scoped pressure duty'});continue;}
    const solvedRows=evaluateScopedPressureService(scoped,r),servicePassedRooms=solvedRows.filter(v=>v.servicePassed).length,actualFlowM3S=solvedRows.reduce((s,v)=>s+v.actualFlowM3S,0);
    if(!close(actualFlowM3S,r.fan.operatingPoint.flowM3S))throw new RangeError('scoped room flow sum differs from fan duty');
    systems.push({...base,loopInputSHA256,delivery,roomRows:solvedRows,actualFlowM3S,servicePassedRooms,status:delivery.status==='calculated'&&servicePassedRooms===roomRows.length?'calculated':'requires-correction',reason:null});
   }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;systems.push({...base,status:'blocked-loop-input',reason:e.message});}
  }
  const calculated=systems.filter(z=>z.actualFlowM3S!==null),calculatedRooms=calculated.reduce((s,z)=>s+z.roomRows.length,0),servicePassedRooms=calculated.reduce((s,z)=>s+z.servicePassedRooms,0),unassignedSpaceIds=[...inventory.keys()].filter(k=>!assigned.has(k)),blockedSpaceIds=systems.filter(z=>z.actualFlowM3S===null).flatMap(z=>z.spaceIds);
  const knownSupplyM3S=calculated.length?calculated.reduce((s,z)=>s+z.actualFlowM3S,0):null,completeRoomPressureCoverage=calculatedRooms===inventory.size;
  conditions.push({conditionId:c.conditionId,systems,coverage:{expectedRooms:inventory.size,assignedRooms:assigned.size,calculatedRooms,servicePassedRooms,unassignedSpaceIds,blockedSpaceIds},knownSupplyM3S,completeSupplyM3S:completeRoomPressureCoverage?knownSupplyM3S:null,completeRoomPressureCoverage,completeRoomService:completeRoomPressureCoverage&&systems.every(z=>z.status==='calculated')});
 }
 return {schema:'tensorarchitect.room-condition-zoned-pressure-handoff/1',association,conditions,engineeringApproved:false,readyForConstruction:false,limitations:['Independent disjoint fixed-state mechanical systems only; no shared ducts or interacting pressure zones, leakage, common return, cross-zone thermal coupling or fan control. Explicit common supply state from verified batch. Scoped room service is not connector, installation, coil, manufacturer, energy or whole-building engineering approval. Missing scope is not zero airflow.']};
}
export async function verifyRoomConditionZonedPressureHandoff(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildRoomConditionZonedPressureHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered zoned pressure handoff');return current;
}

/** Same-version schedules for the independently solved system and room scopes.
 * Empty numeric cells mean unavailable, not zero. Replay before exporting. */
export async function buildRoomConditionZonedPressureSchedules(raw,receipt){
 checkJSON(raw);raw=structuredClone(raw);
 const y=await verifyRoomConditionZonedPressureHandoff(raw,receipt),a=y.association;
 const prefix=['projectSHA256','zonedPressureInputSHA256','conditionId'];
 const roomKeys=['spaceId','levelId','sensibleW','moistureKgS','requiredFlowM3S','actualFlowM3S','actualDryAirKgS','outdoorDryAirKgS','sensibleCapacityW','moistureCapacityKgS','servicePassed'];
 const roomTable=[[...prefix,'systemId','loopInputSHA256','status','candidateTerminalId',...roomKeys,'issues','reason']];
 const systemTable=[[...prefix,'systemId','source','loopInputSHA256','status','expectedRooms','calculatedRooms','servicePassedRooms','actualFlowM3S','totalDryAirKgS','outdoorDryAirKgS','fanTotalPressurePa','shaftPowerW','massResidualKgS','maxPressureResidualPa','missingSpaceIds','reason']];
 const conditionTable=[[...prefix,'expectedRooms','assignedRooms','calculatedRooms','servicePassedRooms','knownSupplyM3S','completeSupplyM3S','completeRoomPressureCoverage','completeRoomService','unassignedSpaceIds','blockedSpaceIds']];
 for(const c of y.conditions){
  const p=[a.projectSHA256,a.zonedPressureInputSHA256,c.conditionId],b=raw.batchReceipt.conditions.find(v=>v.conditionId===c.conditionId),terminals=new Map(b.candidateRows.map(v=>[v.spaceId,v.terminalId])),scoped=new Map();
  for(const z of c.systems){
   const solved=z.actualFlowM3S!==null,r=solved?z.delivery.results:null,op=r?.fan?.operatingPoint;
   systemTable.push([...p,z.systemId,z.source,z.loopInputSHA256,z.status,z.spaceIds.length,solved?z.roomRows.length:0,z.servicePassedRooms,z.actualFlowM3S,r?.totalDryAirKgS,r?.outdoorDryAirKgS,op?.fanTotalPressurePa,op?.shaftPowerW,r?.massResidualKgS,r?.maxPressureResidualPa,z.missingSpaceIds.join('; '),z.reason]);
   for(const row of z.roomRows)scoped.set(row.spaceId,{z,row});
  }
  for(const room of b.roomRows){
   const match=scoped.get(room.spaceId),z=match?.z,row=match?.row??room;
   roomTable.push([...p,z?.systemId,z?.loopInputSHA256,z?.status??'unassigned-system',terminals.get(room.spaceId),...roomKeys.map(k=>row[k]),row.issues.join('; '),z?z.reason:'No explicit system scope']);
  }
  const v=c.coverage;conditionTable.push([...p,v.expectedRooms,v.assignedRooms,v.calculatedRooms,v.servicePassedRooms,c.knownSupplyM3S,c.completeSupplyM3S,c.completeRoomPressureCoverage,c.completeRoomService,v.unassignedSpaceIds.join('; '),v.blockedSpaceIds.join('; ')]);
 }
 return {schema:'tensorarchitect.room-condition-zoned-pressure-schedules/1',association:a,roomCSV:csv(roomTable),systemCSV:csv(systemTable),conditionCSV:csv(conditionTable),engineeringApproved:false,readyForConstruction:false,limitations:y.limitations};
}

/** Independent fixed-state coil duties on the same verified zoned pressure model.
 * Missing or invalid coil data blocks only that system; no shared plant or feedback. */
export async function buildRoomConditionZonedPressureThermalHandoff(raw){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['pressureInput','pressureReceipt','thermalConditions'],'zoned pressure thermal handoff');
 const p=raw.pressureInput,pressure=await verifyRoomConditionZonedPressureHandoff(p,raw.pressureReceipt),extensions=new Map();
 for(const e of rows(raw.thermalConditions,'zoned thermal conditions',50)){
  exact(e,['conditionId','systems'],'zoned thermal condition');const k=id(e.conditionId),c=pressure.conditions.find(v=>v.conditionId===k);
  if(!c||extensions.has(k))throw new RangeError('duplicate or unknown zoned thermal condition');
  const bySystem=new Map();for(const z of rows(e.systems,'zoned thermal systems',50)){
   exact(z,['systemId','outdoor','coil'],'zoned thermal system');const systemId=id(z.systemId);
   if(bySystem.has(systemId)||!c.systems.some(v=>v.systemId===systemId))throw new RangeError('duplicate or unknown zoned thermal system');bySystem.set(systemId,z);
  }extensions.set(k,bySystem);
 }
 const association={...pressure.association,zonedPressureThermalInputSHA256:await hashJSON(raw)},conditions=[];
 for(const c of pressure.conditions){
  const b=p.batchReceipt.conditions.find(v=>v.conditionId===c.conditionId),s=b.supply,systems=[];
  for(const z of c.systems){
   const base={systemId:z.systemId,spaceIds:z.spaceIds,pressureStatus:z.status,loopInputSHA256:z.loopInputSHA256,actualFlowM3S:z.actualFlowM3S,thermalInputSHA256:null,thermalDelivery:null,dutyCalculated:false};
   if(z.actualFlowM3S===null||!z.delivery?.results?.conserved){systems.push({...base,status:'blocked-pressure',reason:z.reason??'No conserved positive scoped pressure duty'});continue;}
   const e=extensions.get(c.conditionId)?.get(z.systemId);
   if(!e){systems.push({...base,status:'blocked-thermal-input',reason:'Explicit scoped outdoor state and coil capacity missing'});continue;}
   let thermalInputSHA256=null;
   try{
    const scope=new Set(z.spaceIds),candidates=b.candidateRows.filter(v=>scope.has(v.spaceId)),first=candidates[0];
    if(candidates.length!==scope.size||!first||candidates.some(v=>v.temperatureC!==first.temperatureC||v.relativeHumidity!==first.relativeHumidity))throw new RangeError('uniform prescribed return air state required within system');
    const x=p.systemConditions.find(v=>v.conditionId===c.conditionId).systems.find(v=>v.systemId===z.systemId).loopInput;
    const thermalInput={loopInput:x,pressurePa:s.pressurePa,pressureSource:s.sources.pressurePa,supply:{temperatureC:s.temperatureC,relativeHumidity:s.relativeHumidity,source:s.sources.temperatureC+' / '+s.sources.relativeHumidity},returnAir:{temperatureC:first.temperatureC,relativeHumidity:first.relativeHumidity,source:[...new Set(candidates.map(v=>v.stateSource))].join(' / ')},outdoor:e.outdoor,coil:e.coil};
    thermalInputSHA256=await hashJSON(thermalInput);
    const thermalDelivery=await buildAirLoopThermalDuty(thermalInput),r=thermalDelivery.results,pr=z.delivery.results;
    if(r.association.projectSHA256!==association.projectSHA256||r.association.loopInputSHA256!==z.loopInputSHA256||r.association.inputSHA256!==thermalInputSHA256||await hashJSON(r.roomRows)!==await hashJSON(pr.roomRows)||await hashJSON(r.components)!==await hashJSON(pr.components)||!close(r.totalDryAirKgS,pr.totalDryAirKgS)||!close(r.outdoorDryAirKgS,pr.outdoorDryAirKgS))throw new RangeError('thermal result differs from verified scoped pressure duty');
    const d=r.thermalDuty,t=d?.thermal,dutyCalculated=d?.balanced===true&&d.matches===true&&[t.coolingW,t.reheatW,t.condensateKgS].every(v=>Number.isFinite(v)&&v>=0);
    systems.push({...base,thermalInputSHA256,thermalDelivery,dutyCalculated,status:z.status==='calculated'&&thermalDelivery.status==='calculated'&&dutyCalculated?'calculated':'requires-correction',reason:null});
   }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;systems.push({...base,thermalInputSHA256,status:'blocked-thermal-input',reason:e.message});}
  }
  const known=systems.filter(z=>z.dutyCalculated),calculatedRooms=known.reduce((n,z)=>n+z.spaceIds.length,0),completeRoomThermalCoverage=calculatedRooms===c.coverage.expectedRooms&&known.length>0;
  const knownDuty=known.length?Object.fromEntries(['coolingW','reheatW','condensateKgS'].map(k=>[k,known.reduce((n,z)=>n+z.thermalDelivery.results.thermalDuty.thermal[k],0)])):null;
  conditions.push({conditionId:c.conditionId,systems,coverage:{expectedRooms:c.coverage.expectedRooms,pressureCalculatedRooms:c.coverage.calculatedRooms,thermalCalculatedRooms:calculatedRooms,unassignedSpaceIds:c.coverage.unassignedSpaceIds,blockedThermalSpaceIds:systems.filter(z=>!z.dutyCalculated).flatMap(z=>z.spaceIds)},knownDuty,completeDuty:completeRoomThermalCoverage?knownDuty:null,completeRoomThermalCoverage,completeRoomService:completeRoomThermalCoverage&&systems.every(z=>z.status==='calculated')});
 }
 return {schema:'tensorarchitect.room-condition-zoned-pressure-thermal-handoff/1',association,conditions,engineeringApproved:false,readyForConstruction:false,limitations:['Independent fixed-state systems, uniform return state per system; no connector geometry, shared plant, thermal feedback or annual energy. Complete duty denotes calculated ideal-coil duty, not installed capacity or engineering approval. Missing duty is not zero.']};
}
export async function verifyRoomConditionZonedPressureThermalHandoff(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildRoomConditionZonedPressureThermalHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered zoned pressure thermal handoff');return current;
}
