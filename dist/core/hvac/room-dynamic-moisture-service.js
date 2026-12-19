/** WP-012: hourly well-mixed moisture storage on one verified sensible history. */
import {buildDynamicRoomJointService} from '../energy/room-dynamic-joint-service.js';
import {psychrometricState,saturationPressurePa} from './psychrometrics.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
const exact=(x,keys,label)=>{plain(x,keys,label);if(keys.some(k=>!Object.hasOwn(x,k)))throw new TypeError(label+' missing fields');};
const basis='independent-latent-removal-zero-net-sensible-no-latent-recovery';
const ratio=(t,rh,p,source)=>psychrometricState({temperatureC:t,relativeHumidity:rh,pressurePa:p,sources:{temperatureC:source,relativeHumidity:source,pressurePa:source}}).humidityRatio;
// Exact integral for constant outdoor exchange, generation and removal over one hour.
function factors(m,M){const a=m/M;if(a<1e-5)return {gain:(1-a/2+a*a/6-a*a*a/24)/M};return {gain:-Math.expm1(-a)/m};}
export async function buildDynamicRoomMoistureService(raw){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['jointInput','basis','source','dryAirDensityKgM3','weather','rooms'],'moisture input');
 if(x.basis!==basis)throw new RangeError('explicit isolated latent boundary required');
 const source=text(x.source,'moisture basis source'),density=finite(x.dryAirDensityKgM3,'dry-air density',0.1,3),joint=await buildDynamicRoomJointService(x.jointInput),d=x.jointInput.dynamicInput,t=d.thermalInput,n=t.steps.length;
 const selected=new Map(d.roomBindings.map(b=>[b.zoneId,b.spaceId])),initial=new Map(t.nodes.map(v=>[v.id,v.initialTemperatureC])),moist=new Map(),devices=new Set([...x.jointInput.heatingTerminals.map(v=>v.objectId),...x.jointInput.coolingTerminals.map(v=>v.equipment.id)]),hourly=[],blocked=[];
 const flow=new Map(t.airflows.map(a=>[a.id,a]));
 if(t.airflows.some(a=>a.boundaryId!==d.weather.boundaryId))throw new RangeError('only explicit outdoor exchange supported');
 if(rows(x.weather,'moisture weather',8784).length!==n)throw new RangeError('exact moisture weather coverage required');
 for(let i=0;i<n;i++){const w=x.weather[i];exact(w,['hourUTC','pressurePa','relativeHumidity','source'],'moisture weather');if(w.hourUTC!==d.weather.records[i].hourUTC)throw new RangeError('moisture weather hour differs');text(w.source,'weather source');if(w.pressurePa!==null)finite(w.pressurePa,'pressure',60000,110000);if(w.relativeHumidity!==null)finite(w.relativeHumidity,'outdoor RH',0,1);}
 for(const b of rows(x.rooms,'moisture room bindings',32)){
  exact(b,['zoneId','spaceId','objectId','dryAirMassKg','initialHumidityRatio','source','schedule'],'moisture binding');
  const z=id(b.zoneId),s=id(b.spaceId),e=id(b.objectId),room=joint.rooms.find(v=>v.spaceId===s),obj=d.project.bim?.elements.find(v=>v.id===e);
  if(selected.get(z)!==s||moist.has(z)||devices.has(e)||!room||!obj||obj.category!=='equipment'||obj.phase==='demolished'||obj.levelId!==room.levelId||!d.project.bim.systems.some(v=>v.id===obj.systemId&&v.discipline==='mechanical'))throw new RangeError('unique same-level dedicated moisture equipment required');
  text(b.source,'room moisture source');finite(b.dryAirMassKg,'dry-air storage kg',1e-3,1e8);finite(b.initialHumidityRatio,'initial humidity ratio',0,0.2);
  if(rows(b.schedule,'room moisture schedule',8784).length!==n)throw new RangeError('exact room moisture schedule required');
  for(let i=0;i<n;i++){const v=b.schedule[i];exact(v,['hourUTC','generationKgH','maxRemovalKgH','maxRH','source'],'room moisture hour');if(v.hourUTC!==x.weather[i].hourUTC)throw new RangeError('moisture room hour differs');text(v.source,'latent condition source');for(const k of ['generationKgH','maxRemovalKgH'])if(v[k]!==null)finite(v[k],k,0,1e5);if(v.maxRH!==null)finite(v.maxRH,'end-hour RH target',0,1);}
  moist.set(z,{b,w:b.initialHumidityRatio,temp:initial.get(z),stopped:false});devices.add(e);
 }
 if(!moist.size)throw new RangeError('at least one room moisture binding required');
 const thermal=new Map(joint.hourly.map(v=>[v.hourUTC+'|'+v.zoneId,v]));
 for(let i=0;i<n;i++){
  const weather=x.weather[i],outT=d.weather.records[i].temperatureC,flows=new Map();
  for(const a of t.steps[i].airflowConditions){const z=flow.get(a.airflowId).zoneId;flows.set(z,(flows.get(z)??0)+a.volumeFlowM3S*density*3600);}
  for(const [z,state] of moist){
   if(state.stopped)continue;
   const {b,w,temp}=state,v=b.schedule[i],h=thermal.get(weather.hourUTC+'|'+z),m=flows.get(z)??0,M=b.dryAirMassKg,p=weather.pressurePa;
   const stop=reason=>{state.stopped=true;blocked.push({zoneId:z,spaceId:b.spaceId,hourUTC:weather.hourUTC,reason});};
   if(!h?.numericallyUsable){stop('sensible-state-unavailable');continue;}
   if(p===null||v.generationKgH===null||v.maxRemovalKgH===null||v.maxRH===null||(m>0&&(weather.relativeHumidity===null||outT===null))){stop('missing-moisture-condition');continue;}
   if(temp<0||temp>60||h.endTemperatureC<0||h.endTemperatureC>60||(m>0&&(outT<0||outT>60))){stop('psychrometric-temperature-outside-domain');continue;}
   if(w>ratio(temp,1,p,source)+1e-12){stop('initial-state-supersaturated');continue;}
   const wo=m>0?ratio(outT,weather.relativeHumidity,p,weather.source):0,target=ratio(h.endTemperatureC,v.maxRH,p,v.source),sat=ratio(h.endTemperatureC,1,p,source),{gain}=factors(m,M);
   const free=w+(m*(wo-w)+v.generationKgH)*gain,required=Math.max(0,(free-target)/gain),removed=Math.min(required,v.maxRemovalKgH),end=free-removed*gain;
   if(end<0||end>sat+1e-12){stop('endpoint-condensation-not-modelled');continue;}
   // Integral of w(t): stable independent series for tiny exchange. Mass balance is checked, not assigned zero.
   const a=m/M,j=a<1e-5?(0.5-a/6+a*a/24)/M:(1-M*gain)/m;
   const average=w+(m*(wo-w)+v.generationKgH-removed)*j,exchange=m*(wo-average),residual=M*(end-w)-exchange-v.generationKgH+removed;
   if(Math.abs(residual)>1e-8*Math.max(1,M*w,Math.abs(exchange),v.generationKgH,removed)){stop('moisture-balance-failed');continue;}
   const rh=p*end/(0.621945+end)/saturationPressurePa(h.endTemperatureC);
   hourly.push({spaceId:b.spaceId,levelId:h.levelId,zoneId:z,objectId:b.objectId,hourUTC:weather.hourUTC,endTemperatureC:h.endTemperatureC,startHumidityRatio:w,endHumidityRatio:end,endRH:rh,targetRH:v.maxRH,outdoorDryAirKgH:m,generationKg:v.generationKgH,requiredRemovalKg:required,condensateKg:removed,exchangeKg:exchange,storedChangeKg:M*(end-w),balanceResidualKg:residual,endpointServiceMet:rh<=v.maxRH+1e-10});
   state.w=end;state.temp=h.endTemperatureC;
  }
 }
 const sum=key=>hourly.reduce((a,h)=>a+h[key],0),expected=moist.size*n,complete=hourly.length===expected;
 return {schema:'tensorarchitect.dynamic-room-moisture-service/1',association:{projectSHA256:joint.association.projectSHA256,inputSHA256:await hashJSON(x),jointSHA256:await hashJSON(joint)},period:joint.period,coverage:{expectedBuildingRooms:joint.thermalCoverage.expectedRooms,boundSensibleRooms:selected.size,boundMoistureRooms:moist.size,expectedSelectedRoomHours:expected,knownRoomHours:hourly.length,unknownRoomHours:expected-hourly.length},rooms:joint.rooms.map(r=>({...r,moistureBound:moist.has(r.zoneId),knownMoistureHours:hourly.filter(h=>h.spaceId===r.spaceId).length})),blocked,hourly,summary:{knownCondensateKg:hourly.length?sum('condensateKg'):null,completeSelectedCondensateKg:complete?sum('condensateKg'):null,knownUnmetEndpoints:hourly.filter(h=>!h.endpointServiceMet).length,allSelectedEndpointsMet:complete&&hourly.every(h=>h.endpointServiceMet),maxAbsResidualKg:hourly.length?hourly.reduce((a,h)=>Math.max(a,Math.abs(h.balanceResidualKg)),0):null,sensibleElectricKWh:joint.summary.completeSelectedElectricKWh,latentElectricKWh:null,combinedElectricKWh:null},engineeringApproved:false,buildingEnergyVerified:false,limitations:['Explicit constant dry-air storage and outdoor exchange; no material sorption, interzone moisture transport, humidification or latent recovery.','Separate latent removal with declared zero net sensible impact; not a real cooling coil or integrated compressor. Condensate and end-hour RH only, not intrahour condensation/comfort or electricity.','Unknown state stops only the affected independent moisture history. Full sensible state remains independent. No installed geometry or project approval.']};
}
export async function verifyDynamicRoomMoistureService(raw,receipt){checkJSON(receipt);const expected=structuredClone(receipt),r=await buildDynamicRoomMoistureService(raw);if(await hashJSON(r)!==await hashJSON(expected))throw new RangeError('stale or altered dynamic moisture receipt');return r;}
export async function buildDynamicRoomMoistureSchedule(raw,receipt){const r=await verifyDynamicRoomMoistureService(raw,receipt),fields=['spaceId','levelId','zoneId','objectId','hourUTC','endTemperatureC','startHumidityRatio','endHumidityRatio','endRH','targetRH','outdoorDryAirKgH','generationKg','requiredRemovalKg','condensateKg','exchangeKg','storedChangeKg','balanceResidualKg','endpointServiceMet'];return {association:r.association,coverage:r.coverage,blocked:r.blocked,summary:r.summary,hourlyCSV:csv([['projectSHA256','inputSHA256','jointSHA256',...fields],...r.hourly.map(h=>[r.association.projectSHA256,r.association.inputSHA256,r.association.jointSHA256,...fields.map(k=>h[k])])]),engineeringApproved:false};}
