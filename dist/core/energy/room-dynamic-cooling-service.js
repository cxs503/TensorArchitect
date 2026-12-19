/** WP-012: bounded dedicated sensible-only terminal capacity -> RC response -> mean-duty electricity.
 * Not a total/latent cooling rating, common plant, airflow or whole-building energy model. */
import {buildRoomDynamicWeatherHandoff} from '../hvac/room-dynamic-weather-handoff.js';
import {normalizeBuildingProject} from '../building-project.js';
import {evaluateCoolingPerformancePoint} from './cooling-performance.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
const exact=(v,k,l)=>{plain(v,k,l);if(k.some(s=>!Object.hasOwn(v,s)))throw new TypeError(l+' missing fields');};
const boundary='dedicated-room-sensible-only-running-input-no-latent-no-shared-plant';
// Internal composition helpers: only the build/verify entry points establish a checked receipt.
export async function prepareDynamicRoomCoolingService(raw){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['dynamicInput','terminals'],'dynamic cooling input');
 const inputSHA256=await hashJSON(x);const d=x.dynamicInput,project=normalizeBuildingProject(d.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==d.expectedProjectSHA256)throw new RangeError('stale project digest');
 const zones=new Map(d.roomBindings.map(b=>[b.zoneId,b.spaceId])),inventory=new Map([...project.spaces,...(project.bim?.authoring?.rooms??[])].map(r=>[r.id,r]));
 const terminals=new Map(),objects=new Set();
 for(const b of rows(x.terminals,'terminals',32)){
  exact(b,['zoneId','spaceId','systemId','equipment','boundary','offKW','runningAuxiliaryKW','source'],'terminal binding');
  const z=id(b.zoneId),s=id(b.spaceId),e=id(b.equipment?.id),sys=id(b.systemId),room=inventory.get(s),obj=project.bim?.elements.find(v=>v.id===e);
  if(zones.get(z)!==s||!room||terminals.has(z)||objects.has(e)||b.boundary!==boundary)throw new RangeError('unique dedicated sensible room binding required');
  if(!obj||obj.category!=='equipment'||obj.phase==='demolished'||obj.levelId!==room.levelId||obj.systemId!==sys||!project.bim.systems.some(v=>v.id===sys&&v.discipline==='mechanical'))throw new RangeError('current same-level mechanical equipment required');
  text(b.source,'terminal source');finite(b.offKW,'explicit off power',0,1e6);finite(b.runningAuxiliaryKW,'explicit running auxiliary power',0,1e6);
  evaluateCoolingPerformancePoint({equipment:b.equipment,demandKW:0,ambientC:0});terminals.set(z,b);objects.add(e);
 }
 if(terminals.size!==zones.size)throw new RangeError('every selected zone needs a dedicated terminal');
 // Apply real available sensible capacity before solving the coupled thermal network, not after.
 // Uncovered enabled temperature cannot establish the subsequent coupled state.
 // Preserve only its valid prefix, without relabeling a known weather record as missing.
 let gap=false,capacityBlock=null;
 for(let i=0;i<d.thermalInput.steps.length;i++){
  const w=d.weather.records[i];if(w?.temperatureC===null)gap=true;
  if(gap||capacityBlock)continue;
  const unavailable=[];
  for(const c of d.thermalInput.steps[i].zoneControls){
   const b=terminals.get(c.zoneId);if(!b)throw new RangeError('unknown control zone');
   exact(c.cooling,['setpointC','capacityW'],'cooling control');
   const cap=c.cooling.capacityW===null?Infinity:finite(c.cooling.capacityW,'declared control capacity',0,1e10);
   if(c.cooling.setpointC===null||cap===0)continue;
   const ambientC=finite(w?.temperatureC,'outdoor temperature',-100,200);
   const p=ambientC>100?null:evaluateCoolingPerformancePoint({equipment:b.equipment,demandKW:0,ambientC});
   if(p?.capacityKW==null){unavailable.push(c.zoneId);continue;}
   c.cooling.capacityW=Math.min(cap,p.capacityKW*1000);
  }
  if(unavailable.length)capacityBlock={hourUTC:w.hourUTC,zoneIds:unavailable,reason:'enabled-terminal-temperature-not-covered'};
 }
 return {d,terminals,inputSHA256,projectSHA256,capacityBlock};
}
export async function accountPreparedDynamicRoomCoolingService(prepared,thermal){
 const {terminals,inputSHA256,projectSHA256,capacityBlock}=prepared,hourly=[];
 for(const h of thermal.hourly){
  const b=terminals.get(h.zoneId),base={spaceId:h.spaceId,levelId:h.levelId,zoneId:h.zoneId,objectId:b.equipment.id,hourUTC:h.hourUTC,ambientC:h.weatherTemperatureC,endTemperatureC:h.endTemperatureC,deliveredCoolingKWh:h.coolingKWh,coolingUnmetHours:h.coolingUnmetHours};
  if(!h.numericallyUsable){hourly.push({...base,status:'thermal-not-converged',effectiveCOP:null,electricKWh:null});continue;}
  if(h.coolingKWh===0){hourly.push({...base,status:'off',effectiveCOP:null,electricKWh:b.offKW});continue;}
  const p=evaluateCoolingPerformancePoint({equipment:b.equipment,demandKW:h.coolingKWh,ambientC:h.weatherTemperatureC});
  const served=p.status==='served'||(p.status==='capacity-limited'&&Math.abs(p.deliveredCoolingKW-h.coolingKWh)<=1e-9*Math.max(1,h.coolingKWh));
  hourly.push({...base,status:served?'mean-duty-calculated':p.status,effectiveCOP:served?p.effectiveCOP:null,electricKWh:served?p.electricInputKW+b.runningAuxiliaryKW:null});
 }
 const known=hourly.filter(h=>h.electricKWh!==null),knownElectricKWh=known.reduce((s,h)=>s+h.electricKWh,0),expectedSelectedRoomHours=thermal.coverage.boundRooms*thermal.coverage.expectedHours;
 const completeSelectedElectric=known.length===expectedSelectedRoomHours;
 return {schema:'tensorarchitect.dynamic-room-cooling-service/1',association:{projectSHA256,inputSHA256,capacityLimitedThermalSHA256:await hashJSON(thermal)},period:thermal.period,thermalCoverage:thermal.coverage,...(capacityBlock?{capacityBlock}:{}),rooms:thermal.rooms,hourly,summary:{expectedSelectedRoomHours,knownElectricRoomHours:known.length,unknownElectricRoomHours:expectedSelectedRoomHours-known.length,knownElectricKWh:known.length?knownElectricKWh:null,completeSelectedElectricKWh:completeSelectedElectric?knownElectricKWh:null,coolingUnmetRoomHours:thermal.numerical?.converged?hourly.reduce((s,h)=>s+h.coolingUnmetHours,0):null,allSelectedCoolingServiceMet:thermal.coverage.completeSelectedPeriod&&hourly.every(h=>h.coolingUnmetHours===0)},engineeringApproved:false,buildingEnergyVerified:false,limitations:['Dedicated sensible-only capacity tables; no latent, ventilation, heating electricity, distribution or shared plant performance. Binding is not port or placement acceptance.','Electricity is interval-mean COP with explicitly supplied off and running auxiliary input, not substep cycling or standby within active intervals. Unknown part load does not erase known thermal service.','Capacity feedback changes RC temperature before electricity accounting. Unmet service is not an equal-service saving. No extrapolation or restart after missing weather or unavailable enabled terminal capacity.']};
}
export async function buildDynamicRoomCoolingService(raw){
 const p=await prepareDynamicRoomCoolingService(raw);
 const thermal=await buildRoomDynamicWeatherHandoff(p.d,p.capacityBlock?.hourUTC??null);
 return accountPreparedDynamicRoomCoolingService(p,thermal);
}
export async function verifyDynamicRoomCoolingService(raw,receipt){
 checkJSON(receipt);const expected=structuredClone(receipt),r=await buildDynamicRoomCoolingService(raw);if(await hashJSON(r)!==await hashJSON(expected))throw new RangeError('stale or altered dynamic cooling receipt');return r;
}
export async function buildDynamicRoomCoolingSchedule(raw,receipt){
 const r=await verifyDynamicRoomCoolingService(raw,receipt),fields=['spaceId','levelId','zoneId','objectId','hourUTC','ambientC','endTemperatureC','deliveredCoolingKWh','coolingUnmetHours','status','effectiveCOP','electricKWh'];
 return {association:r.association,summary:r.summary,...(r.capacityBlock?{capacityBlock:r.capacityBlock,thermalCoverage:r.thermalCoverage}:{}),hourlyCSV:csv([['projectSHA256','inputSHA256',...fields],...r.hourly.map(h=>[r.association.projectSHA256,r.association.inputSHA256,...fields.map(k=>h[k])])]),engineeringApproved:false};
}
