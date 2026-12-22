/** WP-012: current room geometry + explicit hourly weather -> existing dynamic sensible solver.
 * No inferred room thermal parameters, weather interpolation, humidity or plant service. */
import {normalizeBuildingProject} from '../building-project.js';
import {simulateBuildingThermal} from '../building-thermal-tools.js';
import {polygonArea} from '../geometry.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
const exact=(v,keys,label)=>{plain(v,keys,label);if(keys.some(k=>!Object.hasOwn(v,k)))throw new TypeError(label+' missing fields');};
const hour=3600000;
const stamp=t=>new Date(t).toISOString();
function utcHour(v){const t=Date.parse(v);if(typeof v!=='string'||!Number.isFinite(t)||t%hour!==0||stamp(t)!==v)throw new RangeError('canonical UTC hour required');return t;}
export async function buildRoomDynamicWeatherHandoff(raw,firstUnavailableServiceHour=null,includeCheckpoint=false){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['project','expectedProjectSHA256','thermalInput','roomBindings','weather'],'dynamic room input');
 const project=normalizeBuildingProject(x.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==x.expectedProjectSHA256)throw new RangeError('stale project digest');
 const inventory=[...project.spaces,...(project.bim?.authoring?.rooms??[])].filter(r=>(project.bim?.assignments?.find(a=>a.objectId===r.id)?.phase??r.phase??'new')!=='demolished').map(r=>({spaceId:id(r.id),levelId:id(r.levelId),areaM2:r.profile?polygonArea(r.profile)-(r.holes??[]).reduce((s,h)=>s+polygonArea(h),0):r.width*r.depth}));
 const roomMap=new Map(inventory.map(r=>[r.spaceId,r]));if(!inventory.length||roomMap.size!==inventory.length)throw new RangeError('invalid room inventory');
 const t=x.thermalInput,weather=x.weather;exact(weather,['boundaryId','source','records'],'weather');
 const boundaryId=id(weather.boundaryId),weatherSource=text(weather.source,'weather source');
 if(t.basis?.weatherSource!==weatherSource||!t.boundaries?.some(b=>b.id===boundaryId))throw new RangeError('weather boundary or source differs');
 const nodes=rows(t.nodes,'thermal nodes',64),zones=nodes.filter(n=>n.kind==='zone'),zoneMap=new Map(zones.map(z=>[z.id,z]));
 if(!zones.length||zoneMap.size!==zones.length)throw new RangeError('invalid thermal zone inventory');
 const bindings=new Map(),used=new Set();
 for(const b of rows(x.roomBindings,'room bindings',32)){
  exact(b,['spaceId','zoneId','source'],'room binding');const spaceId=id(b.spaceId),zoneId=id(b.zoneId),r=roomMap.get(spaceId),z=zoneMap.get(zoneId);
  if(!r||!z||used.has(spaceId)||bindings.has(zoneId))throw new RangeError('unknown, inactive or duplicate room/zone binding');
  const area=finite(z.floorAreaM2,'zone area',0,1e8);
  if(Math.abs(area-r.areaM2)>1e-8*Math.max(1,r.areaM2))throw new RangeError('zone area differs from current room geometry');
  bindings.set(zoneId,{...r,zoneId,source:text(b.source,'room mapping source')});used.add(spaceId);
 }
 if(bindings.size!==zones.length)throw new RangeError('every thermal zone requires a current room binding');
 const start=utcHour(t.period?.start),end=utcHour(t.period?.end),n=(end-start)/hour;
 if(n<1||n>8784||!Array.isArray(t.steps)||!Array.isArray(weather.records)||t.steps.length!==n||weather.records.length!==n)throw new RangeError('exact hourly weather and thermal schedule coverage required');
 const blockIndex=firstUnavailableServiceHour===null?n:(utcHour(firstUnavailableServiceHour)-start)/hour;
 if(blockIndex<0||blockIndex>=n&&firstUnavailableServiceHour!==null)throw new RangeError('service block must fall inside thermal period');
 const steps=[];let gap=null;
 for(let i=0;i<n;i++){
  const s=t.steps[i],w=weather.records[i],at=stamp(start+i*hour),next=stamp(start+(i+1)*hour);
  exact(w,['hourUTC','temperatureC'],'weather hour');if(w.hourUTC!==at||s.start!==at||s.end!==next)throw new RangeError('weather/thermal hour alignment differs');
  if(!Array.isArray(s.boundaryTemperatures)||s.boundaryTemperatures.some(b=>b.boundaryId===boundaryId))throw new RangeError('weather boundary must be supplied only by weather records');
  const temperatureC=w.temperatureC===null?null:finite(w.temperatureC,'outdoor temperature',-100,200);
  if(temperatureC===null&&gap===null)gap=i;
  // Once the state history is unknown, later weather alone cannot restart the transient model.
  if(gap===null&&i<blockIndex)steps.push({...s,boundaryTemperatures:[...s.boundaryTemperatures,{boundaryId,temperatureC}]});
 }
 const result=steps.length?simulateBuildingThermal({...t,period:{start:t.period.start,end:steps.at(-1).end},steps}):null;
 const converged=result?.numerical.converged===true,calculated=result?.results.steps??[],usableHours=converged?calculated.length:0;
 const hourly=[];
 for(const s of calculated)for(const z of s.zones){const b=bindings.get(z.zoneId);hourly.push({spaceId:b.spaceId,levelId:b.levelId,zoneId:z.zoneId,hourUTC:s.start,weatherTemperatureC:weather.records[(Date.parse(s.start)-start)/hour].temperatureC,endTemperatureC:s.nodeTemperaturesC[result.nodeOrder.indexOf(z.zoneId)],heatingKWh:z.deliveredHeatingKWh,coolingKWh:z.deliveredCoolingKWh,heatingUnmetHours:z.heatingUnmetHours,coolingUnmetHours:z.coolingUnmetHours,numericallyUsable:converged});}
 const rooms=inventory.map(r=>{const b=[...bindings.values()].find(b=>b.spaceId===r.spaceId),z=b?result?.results.zones.find(z=>z.zoneId===b.zoneId):null;return {...r,zoneId:b?.zoneId??null,mappingSource:b?.source??null,knownHours:b?usableHours:0,uncomputedHours:b?n-usableHours:n,knownHeatingKWh:converged&&z?z.deliveredHeatingKWh:null,knownCoolingKWh:converged&&z?z.deliveredCoolingKWh:null,reason:!b?'room-not-bound':!converged?'no-converged-thermal-result':usableHours<n?'state-history-incomplete':null};});
 const completeSelectedPeriod=usableHours===n,allRoomsCovered=used.size===inventory.length;
 return {schema:'tensorarchitect.room-dynamic-weather-handoff/1',association:{projectSHA256,inputSHA256:await hashJSON(firstUnavailableServiceHour===null?x:{input:x,firstUnavailableServiceHour}),weatherSHA256:await hashJSON(weather),thermalInputSHA256:result?await hashJSON(result.input):null},weatherSource,period:{...t.period},...(includeCheckpoint?{checkpoint:completeSelectedPeriod?{endUTC:t.period.end,acceptedMaximumStepSeconds:result.numerical.acceptedMaximumStepSeconds,nodes:result.nodeOrder.map((nodeId,i)=>({nodeId,temperatureC:result.results.finalNodeTemperaturesC[i]}))}:null}:{}),coverage:{expectedRooms:inventory.length,boundRooms:used.size,expectedHours:n,weatherKnownHours:weather.records.filter(w=>w.temperatureC!==null).length,contiguousWeatherHours:gap===null?n:gap,...(firstUnavailableServiceHour===null?{}:{firstUnavailableServiceHour}),calculatedHours:calculated.length,usableHours,firstMissingWeatherHour:gap===null?null:stamp(start+gap*hour),expectedRoomHours:n*inventory.length,usableRoomHours:usableHours*used.size,completeSelectedPeriod,allRoomsCovered},rooms,hourly,numerical:result?.numerical??null,knownSelectedTotals:converged?result.results.totals:null,completeSelectedTotals:completeSelectedPeriod?result.results.totals:null,buildingEnergyVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit selected room thermal network and supplied parameters only; omitted rooms and any omitted inter-room coupling are unverified. Room geometry binding does not derive envelope, capacitance or loads.','Outdoor temperature records drive a declared boundary; no interpolation, solar/weather derivation, moisture or plant operation. A missing hour blocks subsequent state history until a separately established initial condition.','Delivered sensible service is not equipment electricity. No whole-building energy or engineering approval inferred.']};
}
export async function verifyRoomDynamicWeatherHandoff(raw,receipt){
 checkJSON(receipt);const expected=structuredClone(receipt),current=await buildRoomDynamicWeatherHandoff(raw);if(await hashJSON(current)!==await hashJSON(expected))throw new RangeError('stale or altered dynamic room receipt');return current;
}
export async function buildRoomDynamicWeatherSchedules(raw,receipt){
 const r=await verifyRoomDynamicWeatherHandoff(raw,receipt),a=r.association,fields=['spaceId','levelId','zoneId','hourUTC','weatherTemperatureC','endTemperatureC','heatingKWh','coolingKWh','heatingUnmetHours','coolingUnmetHours','numericallyUsable'];
 return {association:a,hourlyCSV:csv([['projectSHA256','inputSHA256','weatherSHA256',...fields],...r.hourly.map(v=>[a.projectSHA256,a.inputSHA256,a.weatherSHA256,...fields.map(k=>v[k])])]),roomCSV:csv([['projectSHA256','inputSHA256','spaceId','levelId','zoneId','areaM2','mappingSource','knownHours','uncomputedHours','knownHeatingKWh','knownCoolingKWh','reason'],...r.rooms.map(v=>[a.projectSHA256,a.inputSHA256,v.spaceId,v.levelId,v.zoneId,v.areaM2,v.mappingSource,v.knownHours,v.uncomputedHours,v.knownHeatingKWh,v.knownCoolingKWh,v.reason])]),engineeringApproved:false};
}
