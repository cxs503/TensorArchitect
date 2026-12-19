/** WP-012 dedicated net sensible room heat-pump feedback; no shared loop or latent service. */
import {buildRoomDynamicWeatherHandoff} from '../hvac/room-dynamic-weather-handoff.js';
import {normalizeBuildingProject} from '../building-project.js';
import {accountHeatingPerformance} from './heating-performance.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
const exact=(v,k,l)=>{plain(v,k,l);if(k.some(s=>!Object.hasOwn(v,s)))throw new TypeError(l+' missing fields');};
const boundary='dedicated-room-net-sensible-heat-pump-all-auxiliary-input';
const point=(b,ambientC,demandKW)=>accountHeatingPerformance({basis:'electric-heat-pump-explicit-interval-duty',equipment:b.equipment,intervals:[{startS:0,durationS:3600,ambientC,waterC:b.waterC,demandKW,source:b.source}]}).rows[0];
// Internal composition helpers: only the build/verify entry points establish a checked receipt.
export async function prepareDynamicRoomHeatingService(raw){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['dynamicInput','terminals'],'dynamic heating input');
 const inputSHA256=await hashJSON(x),d=x.dynamicInput,project=normalizeBuildingProject(d.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==d.expectedProjectSHA256)throw new RangeError('stale project digest');
 const zones=new Map(d.roomBindings.map(b=>[b.zoneId,b.spaceId])),inventory=new Map([...project.spaces,...(project.bim?.authoring?.rooms??[])].map(r=>[r.id,r]));
 const terminals=new Map(),objects=new Set();
 for(const b of rows(x.terminals,'terminals',32)){
  exact(b,['zoneId','spaceId','systemId','objectId','equipment','waterC','boundary','source'],'terminal binding');
  const z=id(b.zoneId),s=id(b.spaceId),e=id(b.objectId),sys=id(b.systemId),room=inventory.get(s),obj=project.bim?.elements.find(v=>v.id===e);
  if(zones.get(z)!==s||!room||terminals.has(z)||objects.has(e)||b.boundary!==boundary)throw new RangeError('unique dedicated net sensible heating binding required');
  if(!obj||obj.category!=='equipment'||obj.phase==='demolished'||obj.levelId!==room.levelId||obj.systemId!==sys||!project.bim.systems.some(v=>v.id===sys&&v.discipline==='mechanical'))throw new RangeError('current same-level mechanical equipment required');
  text(b.source,'terminal source');finite(b.waterC,'explicit supply water temperature',1,95);point(b,0,0);terminals.set(z,b);objects.add(e);
 }
 if(terminals.size!==zones.size)throw new RangeError('every selected zone needs a dedicated terminal');
 let gap=false,capacityBlock=null;
 for(let i=0;i<d.thermalInput.steps.length;i++){
  const w=d.weather.records[i];if(w?.temperatureC===null)gap=true;
  if(gap||capacityBlock)continue;
  const unavailable=[];
  for(const c of d.thermalInput.steps[i].zoneControls){
   const b=terminals.get(c.zoneId);if(!b)throw new RangeError('unknown control zone');
   exact(c.heating,['setpointC','capacityW'],'heating control');
   const cap=c.heating.capacityW===null?Infinity:finite(c.heating.capacityW,'declared control capacity',0,1e10);
   if(c.heating.setpointC===null||cap===0)continue;
   const ambientC=finite(w?.temperatureC,'outdoor temperature',-100,200);
   // Maximum legal demand queries the existing bounded capacity interpolation, not an energy result.
   const p=ambientC < -60||ambientC > 60?null:point(b,ambientC,1e6);
   if(p?.capacityKW==null){unavailable.push(c.zoneId);continue;}
   c.heating.capacityW=Math.min(cap,p.capacityKW*1000);
  }
  if(unavailable.length)capacityBlock={hourUTC:w.hourUTC,zoneIds:unavailable,reason:'enabled-heating-temperature-not-covered'};
 }
 return {d,terminals,inputSHA256,projectSHA256,capacityBlock};
}
export async function accountPreparedDynamicRoomHeatingService(prepared,thermal){
 const {terminals,inputSHA256,projectSHA256,capacityBlock}=prepared,hourly=[];
 for(const h of thermal.hourly){
  const b=terminals.get(h.zoneId),base={spaceId:h.spaceId,levelId:h.levelId,zoneId:h.zoneId,objectId:b.objectId,hourUTC:h.hourUTC,ambientC:h.weatherTemperatureC,waterC:b.waterC,endTemperatureC:h.endTemperatureC,deliveredHeatingKWh:h.heatingKWh,heatingUnmetHours:h.heatingUnmetHours};
  if(!h.numericallyUsable){hourly.push({...base,status:'thermal-not-converged',effectiveCOP:null,electricKWh:null});continue;}
  if(h.heatingKWh===0){hourly.push({...base,status:'off',effectiveCOP:null,electricKWh:b.equipment.offKW});continue;}
  if(h.weatherTemperatureC < -60||h.weatherTemperatureC > 60){hourly.push({...base,status:'temperature-not-covered',effectiveCOP:null,electricKWh:null});continue;}
  let p=point(b,h.weatherTemperatureC,h.heatingKWh);
  if(p.status==='capacity-limited'&&Math.abs(p.capacityKW-h.heatingKWh)<=1e-9*Math.max(1,h.heatingKWh))p=point(b,h.weatherTemperatureC,p.capacityKW);
  hourly.push({...base,status:p.status==='served'?'mean-duty-calculated':p.status,effectiveCOP:p.cop,electricKWh:p.electricKWh});
 }
 const known=hourly.filter(h=>h.electricKWh!==null),knownElectricKWh=known.reduce((s,h)=>s+h.electricKWh,0),expectedSelectedRoomHours=thermal.coverage.boundRooms*thermal.coverage.expectedHours;
 return {schema:'tensorarchitect.dynamic-room-heating-service/1',association:{projectSHA256,inputSHA256,capacityLimitedThermalSHA256:await hashJSON(thermal)},period:thermal.period,thermalCoverage:thermal.coverage,...(capacityBlock?{capacityBlock}:{}),rooms:thermal.rooms,hourly,summary:{expectedSelectedRoomHours,knownElectricRoomHours:known.length,unknownElectricRoomHours:expectedSelectedRoomHours-known.length,knownElectricKWh:known.length?knownElectricKWh:null,completeSelectedElectricKWh:known.length===expectedSelectedRoomHours?knownElectricKWh:null,heatingUnmetRoomHours:thermal.numerical?.converged?hourly.reduce((s,h)=>s+h.heatingUnmetHours,0):null,allSelectedHeatingServiceMet:thermal.coverage.completeSelectedPeriod&&hourly.every(h=>h.heatingUnmetHours===0)},engineeringApproved:false,buildingEnergyVerified:false,limitations:['Explicit dedicated net room sensible heating capacity at supplied fixed water temperature; no shared plant, distribution losses, latent or cooling electricity. All separately supplied auxiliary input must cover the dedicated system boundary.','Mean-duty COP, no cycling or defrost inference. Unknown part load retains known thermal service. No extrapolation or restart after missing weather or unavailable enabled capacity.','Binding does not verify installation or port geometry; unmet service is not equal-service savings.']};
}
export async function buildDynamicRoomHeatingService(raw){
 const p=await prepareDynamicRoomHeatingService(raw);
 const thermal=await buildRoomDynamicWeatherHandoff(p.d,p.capacityBlock?.hourUTC??null);
 return accountPreparedDynamicRoomHeatingService(p,thermal);
}
export async function verifyDynamicRoomHeatingService(raw,receipt){
 checkJSON(receipt);const expected=structuredClone(receipt),r=await buildDynamicRoomHeatingService(raw);if(await hashJSON(r)!==await hashJSON(expected))throw new RangeError('stale or altered dynamic heating receipt');return r;
}
export async function buildDynamicRoomHeatingSchedule(raw,receipt){
 const r=await verifyDynamicRoomHeatingService(raw,receipt),fields=['spaceId','levelId','zoneId','objectId','hourUTC','ambientC','waterC','endTemperatureC','deliveredHeatingKWh','heatingUnmetHours','status','effectiveCOP','electricKWh'];
 return {association:r.association,summary:r.summary,thermalCoverage:r.thermalCoverage,...(r.capacityBlock?{capacityBlock:r.capacityBlock}:{}),hourlyCSV:csv([['projectSHA256','inputSHA256',...fields],...r.hourly.map(h=>[r.association.projectSHA256,r.association.inputSHA256,...fields.map(k=>h[k])])]),engineeringApproved:false};
}
