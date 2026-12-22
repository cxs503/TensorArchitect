/** WP-012: distinct dedicated heating/cooling terminals, one sensible state history. */
import {prepareDynamicRoomHeatingService,accountPreparedDynamicRoomHeatingService} from './room-dynamic-heating-service.js';
import {prepareDynamicRoomCoolingService,accountPreparedDynamicRoomCoolingService} from './room-dynamic-cooling-service.js';
import {buildRoomDynamicWeatherHandoff} from '../hvac/room-dynamic-weather-handoff.js';
import {checkJSON,plain,hashJSON,csv} from '../production-data.js';
export async function buildDynamicRoomJointService(raw,includeCheckpoint=false){
 checkJSON(raw);const x=structuredClone(raw),keys=['dynamicInput','heatingTerminals','coolingTerminals'];plain(x,keys,'joint sensible input');
 if(keys.some(k=>!Object.hasOwn(x,k)))throw new TypeError('joint sensible input missing fields');
 const inputSHA256=await hashJSON(x);
 const [h,c]=await Promise.all([prepareDynamicRoomHeatingService({dynamicInput:x.dynamicInput,terminals:x.heatingTerminals}),prepareDynamicRoomCoolingService({dynamicInput:x.dynamicInput,terminals:x.coolingTerminals})]);
 const heatingIds=new Set([...h.terminals.values()].map(v=>v.objectId));
 if([...c.terminals.values()].some(v=>heatingIds.has(v.equipment.id)))throw new RangeError('distinct heating and cooling equipment required; shared/reversible unit accounting unsupported');
 // Both preparations clone the same source schedule. Copy only the validated cooling constraints into the heating schedule.
 for(let i=0;i<h.d.thermalInput.steps.length;i++){
  const cc=new Map(c.d.thermalInput.steps[i].zoneControls.map(v=>[v.zoneId,v.cooling]));
  for(const v of h.d.thermalInput.steps[i].zoneControls)v.cooling=cc.get(v.zoneId);
 }
 const capacityBlocks=[h.capacityBlock,c.capacityBlock].filter(Boolean).sort((a,b)=>a.hourUTC.localeCompare(b.hourUTC));
 const thermal=await buildRoomDynamicWeatherHandoff(h.d,capacityBlocks[0]?.hourUTC??null,includeCheckpoint);
 const [heating,cooling]=await Promise.all([accountPreparedDynamicRoomHeatingService(h,thermal),accountPreparedDynamicRoomCoolingService(c,thermal)]);
 const hourly=thermal.hourly.map((t,i)=>{
  const a=heating.hourly[i],b=cooling.hourly[i];
  return {...t,heatingObjectId:a.objectId,coolingObjectId:b.objectId,heatingStatus:a.status,coolingStatus:b.status,heatingCOP:a.effectiveCOP,coolingCOP:b.effectiveCOP,heatingElectricKWh:a.electricKWh,coolingElectricKWh:b.electricKWh,jointElectricKWh:a.electricKWh===null||b.electricKWh===null?null:a.electricKWh+b.electricKWh};
 });
 const known=hourly.filter(v=>v.jointElectricKWh!==null),expected=thermal.coverage.boundRooms*thermal.coverage.expectedHours,total=known.reduce((s,v)=>s+v.jointElectricKWh,0);
 return {schema:'tensorarchitect.dynamic-room-joint-service/1',association:{projectSHA256:h.projectSHA256,inputSHA256,thermalSHA256:await hashJSON(thermal)},period:thermal.period,...(includeCheckpoint?{checkpoint:thermal.checkpoint}:{}),thermalCoverage:thermal.coverage,capacityBlocks,rooms:thermal.rooms,hourly,summary:{heating:heating.summary,cooling:cooling.summary,expectedSelectedRoomHours:expected,knownJointElectricRoomHours:known.length,unknownJointElectricRoomHours:expected-known.length,knownJointElectricKWh:known.length?total:null,completeSelectedElectricKWh:known.length===expected?total:null,allSelectedSensibleServiceMet:heating.summary.allSelectedHeatingServiceMet&&cooling.summary.allSelectedCoolingServiceMet},engineeringApproved:false,buildingEnergyVerified:false,limitations:['One sensible RC state history, distinct dedicated net room devices with nonoverlapping electrical boundaries, fixed heating water temperature; no shared/reversible equipment, latent, ventilation or plant coupling.','Mean-duty COP and explicit auxiliary/off input; no substep cycling. Unknown capacity blocks subsequent coupled states; unknown electricity does not erase usable thermal states.','Selected room service and electricity only, not installed geometry, whole-building energy or professional acceptance.']};
}
export async function verifyDynamicRoomJointService(raw,receipt){
 checkJSON(receipt);const expected=structuredClone(receipt),r=await buildDynamicRoomJointService(raw);if(await hashJSON(r)!==await hashJSON(expected))throw new RangeError('stale or altered dynamic joint receipt');return r;
}
export async function buildDynamicRoomJointSchedule(raw,receipt){
 const r=await verifyDynamicRoomJointService(raw,receipt),fields=['spaceId','levelId','zoneId','hourUTC','weatherTemperatureC','endTemperatureC','heatingKWh','coolingKWh','heatingUnmetHours','coolingUnmetHours','numericallyUsable','heatingObjectId','coolingObjectId','heatingStatus','coolingStatus','heatingCOP','coolingCOP','heatingElectricKWh','coolingElectricKWh','jointElectricKWh'];
 return {association:r.association,thermalCoverage:r.thermalCoverage,capacityBlocks:r.capacityBlocks,summary:r.summary,hourlyCSV:csv([['projectSHA256','inputSHA256','thermalSHA256',...fields],...r.hourly.map(v=>[r.association.projectSHA256,r.association.inputSHA256,r.association.thermalSHA256,...fields.map(k=>v[k])])]),engineeringApproved:false};
}
