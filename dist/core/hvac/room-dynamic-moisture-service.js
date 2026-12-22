/** WP-012: hourly well-mixed moisture storage on one verified sensible history. */
import {buildDynamicRoomJointService} from '../energy/room-dynamic-joint-service.js';
import {neutralCoilDevices,selectNeutralCoilRemoval} from './room-moisture-coil-feedback.js';
import {psychrometricState,saturationPressurePa} from './psychrometrics.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv,sha256} from '../production-data.js';
import {assertDynamicCoilStoredFile,assertDynamicCoilStoredInventory} from './room-dynamic-coil-delivery-storage.js';
const exact=(x,keys,label)=>{plain(x,keys,label);if(keys.some(k=>!Object.hasOwn(x,k)))throw new TypeError(label+' missing fields');};
const basis='independent-latent-removal-zero-net-sensible-no-latent-recovery';
const ratio=(t,rh,p,source)=>psychrometricState({temperatureC:t,relativeHumidity:rh,pressurePa:p,sources:{temperatureC:source,relativeHumidity:source,pressurePa:source}}).humidityRatio;
// Exact integral for constant outdoor exchange, generation and removal over one hour.
function factors(m,M){const a=m/M;if(a<1e-5)return {gain:(1-a/2+a*a/6-a*a*a/24)/M};return {gain:-Math.expm1(-a)/m};}
export async function buildDynamicRoomMoistureService(raw){return (await build(raw,null)).moisture;}
async function build(raw,feedback,includeCheckpoint=false){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['jointInput','basis','source','dryAirDensityKgM3','weather','rooms'],'moisture input');
 if(x.basis!==basis)throw new RangeError('explicit isolated latent boundary required');
 const source=text(x.source,'moisture basis source'),density=finite(x.dryAirDensityKgM3,'dry-air density',0.1,3),joint=await buildDynamicRoomJointService(x.jointInput,includeCheckpoint),d=x.jointInput.dynamicInput,t=d.thermalInput,n=t.steps.length;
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
 const coilDevices=feedback?neutralCoilDevices(feedback.devices,x.rooms):null;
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
   const free=w+(m*(wo-w)+v.generationKgH)*gain,required=Math.max(0,(free-target)/gain);
   const a=m/M,j=a<1e-5?(0.5-a/6+a*a/24)/M:(1-M*gain)/m;
   let removed=Math.min(required,v.maxRemovalKgH),coil=null;
   if(coilDevices){coil=selectNeutralCoilRemoval({device:coilDevices.get(b.objectId),requestedKg:removed,mean:q=>w+(m*(wo-w)+v.generationKgH-q)*j,temperatureC:h.endTemperatureC,pressurePa:p,ambientC:outT,source:feedback.source,weatherSource:weather.source});if(coil.blocked){stop(coil.blocked);continue;}removed=coil.removedKg;}
   const end=free-removed*gain;
   if(end<0||end>sat+1e-12){stop('endpoint-condensation-not-modelled');continue;}
   // Integral of w(t): stable independent series for tiny exchange. Mass balance is checked, not assigned zero.
   const average=w+(m*(wo-w)+v.generationKgH-removed)*j,exchange=m*(wo-average),residual=M*(end-w)-exchange-v.generationKgH+removed;
   if(Math.abs(residual)>1e-8*Math.max(1,M*w,Math.abs(exchange),v.generationKgH,removed)){stop('moisture-balance-failed');continue;}
   const rh=p*end/(0.621945+end)/saturationPressurePa(h.endTemperatureC);
   hourly.push({spaceId:b.spaceId,levelId:h.levelId,zoneId:z,objectId:b.objectId,hourUTC:weather.hourUTC,endTemperatureC:h.endTemperatureC,startHumidityRatio:w,endHumidityRatio:end,endRH:rh,targetRH:v.maxRH,outdoorDryAirKgH:m,generationKg:v.generationKgH,requiredRemovalKg:required,condensateKg:removed,exchangeKg:exchange,storedChangeKg:M*(end-w),balanceResidualKg:residual,endpointServiceMet:rh<=v.maxRH+1e-10,...(coil?{coil}:{})});
   state.w=end;state.temp=h.endTemperatureC;
  }
 }
 const sum=key=>hourly.reduce((a,h)=>a+h[key],0),expected=moist.size*n,complete=hourly.length===expected;
 return {joint,...(includeCheckpoint?{checkpoint:complete&&moist.size===selected.size&&joint.checkpoint?{...joint.checkpoint,moisture:[...moist].map(([zoneId,s])=>({zoneId,spaceId:s.b.spaceId,humidityRatio:s.w}))}:null}:{}),moisture:{schema:'tensorarchitect.dynamic-room-moisture-service/1',association:{projectSHA256:joint.association.projectSHA256,inputSHA256:await hashJSON(x),jointSHA256:await hashJSON(joint)},period:joint.period,coverage:{expectedBuildingRooms:joint.thermalCoverage.expectedRooms,boundSensibleRooms:selected.size,boundMoistureRooms:moist.size,expectedSelectedRoomHours:expected,knownRoomHours:hourly.length,unknownRoomHours:expected-hourly.length},rooms:joint.rooms.map(r=>({...r,moistureBound:moist.has(r.zoneId),knownMoistureHours:hourly.filter(h=>h.spaceId===r.spaceId).length})),blocked,hourly,summary:{knownCondensateKg:hourly.length?sum('condensateKg'):null,completeSelectedCondensateKg:complete?sum('condensateKg'):null,knownUnmetEndpoints:hourly.filter(h=>!h.endpointServiceMet).length,allSelectedEndpointsMet:complete&&hourly.every(h=>h.endpointServiceMet),maxAbsResidualKg:hourly.length?hourly.reduce((a,h)=>Math.max(a,Math.abs(h.balanceResidualKg)),0):null,sensibleElectricKWh:joint.summary.completeSelectedElectricKWh,latentElectricKWh:null,combinedElectricKWh:null},engineeringApproved:false,buildingEnergyVerified:false,limitations:['Explicit constant dry-air storage and outdoor exchange; no material sorption, interzone moisture transport, humidification or latent recovery.','Separate latent removal with declared zero net sensible impact; not a real cooling coil or integrated compressor. Condensate and end-hour RH only, not intrahour condensation/comfort or electricity.','Unknown state stops only the affected independent moisture history. Full sensible state remains independent. No installed geometry or project approval.']}};
}
export async function verifyDynamicRoomMoistureService(raw,receipt){checkJSON(receipt);const expected=structuredClone(receipt),r=await buildDynamicRoomMoistureService(raw);if(await hashJSON(r)!==await hashJSON(expected))throw new RangeError('stale or altered dynamic moisture receipt');return r;}
export async function buildDynamicRoomMoistureSchedule(raw,receipt){const r=await verifyDynamicRoomMoistureService(raw,receipt),fields=['spaceId','levelId','zoneId','objectId','hourUTC','endTemperatureC','startHumidityRatio','endHumidityRatio','endRH','targetRH','outdoorDryAirKgH','generationKg','requiredRemovalKg','condensateKg','exchangeKg','storedChangeKg','balanceResidualKg','endpointServiceMet'];return {association:r.association,coverage:r.coverage,blocked:r.blocked,summary:r.summary,hourlyCSV:csv([['projectSHA256','inputSHA256','jointSHA256',...fields],...r.hourly.map(h=>[r.association.projectSHA256,r.association.inputSHA256,r.association.jointSHA256,...fields.map(k=>h[k])])]),engineeringApproved:false};}

// A separate explicit receipt; never reuse the ideal isolated-removal receipt as actual coil delivery.
export async function buildDynamicRoomCoilFeedback(raw){return (await buildDynamicRoomCoilFeedbackWithJoint(raw)).coil;}
// Produce both receipts from one internally computed sensible history. No caller-supplied state.
export async function buildDynamicRoomCoilFeedbackWithJoint(raw,includeCheckpoint=false){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['moistureInput','basis','source','devices'],'coil feedback input');
 if(x.basis!=='hour-mean-neutral-coil-capacity-feedback-no-cycling')throw new RangeError('explicit equivalent feedback basis required');text(x.source,'feedback source');
 const {joint,moisture:r,checkpoint}=await build(x.moistureInput,x,includeCheckpoint),valid=r.hourly.filter(h=>h.coil.totalElectricKWh!==null),complete=valid.length===r.coverage.expectedSelectedRoomHours,known=valid.length?valid.reduce((s,h)=>s+h.coil.totalElectricKWh,0):null;
 const latent=complete?known:null,sensible=r.summary.sensibleElectricKWh;
 return {joint,...(includeCheckpoint?{checkpoint}:{}),coil:{...r,schema:'tensorarchitect.dynamic-room-coil-feedback/1',association:{...r.association,moistureInputSHA256:r.association.inputSHA256,inputSHA256:await hashJSON(x)},coverage:{...r.coverage,knownLatentElectricRoomHours:valid.length,unknownLatentElectricRoomHours:r.coverage.expectedSelectedRoomHours-valid.length},summary:{...r.summary,knownLatentElectricKWh:known,latentElectricKWh:latent,combinedElectricKWh:latent!==null&&sensible!==null&&r.coverage.boundMoistureRooms===r.coverage.boundSensibleRooms?latent+sensible:null},limitations:['Equivalent interval-mean neutral recirculation at end-room temperature; actual removal constrained by full-hour ideal coil and reheat capacity before state propagation. No cycling, fan heat, shared plant, within-hour temperature/humidity control or surface condensation model.','Feasible bounded trial retained, not an optimal dispatch guarantee. Unknown capacity blocks dependent room state; unknown COP or auxiliary power does not invent electricity. No installation, full-building or professional acceptance.']}};
}
export async function buildDynamicRoomCoilFeedbackSchedule(raw,receipt){
 checkJSON(receipt);const saved=structuredClone(receipt),r=await buildDynamicRoomCoilFeedback(raw);if(await hashJSON(saved)!==await hashJSON(r))throw new RangeError('stale or altered coil feedback receipt');
 const fields=['spaceId','levelId','zoneId','objectId','hourUTC','endTemperatureC','startHumidityRatio','endHumidityRatio','endRH','targetRH','requiredRemovalKg','condensateKg','balanceResidualKg','endpointServiceMet'],coil=['status','coilTemperatureC','coolingKW','reheatKW','waterResidualKg','energyResidualW','unitElectricKWh','reheatElectricKWh','auxiliaryElectricKWh','totalElectricKWh'];
 return {association:r.association,coverage:r.coverage,blocked:r.blocked,summary:r.summary,hourlyCSV:csv([['projectSHA256','inputSHA256','jointSHA256',...fields,...coil],...r.hourly.map(h=>[r.association.projectSHA256,r.association.inputSHA256,r.association.jointSHA256,...fields.map(k=>h[k]),...coil.map(k=>h.coil[k])])]),engineeringApproved:false};
}

/** Diagnostic restart export from a fully computed selected partition. Not a trusted imported state. */
export async function buildDynamicRoomCoilCheckpoint(raw){
 const {joint,coil,checkpoint}=await buildDynamicRoomCoilFeedbackWithJoint(raw,true);
 return {schema:'tensorarchitect.dynamic-room-coil-checkpoint/1',association:{projectSHA256:joint.association.projectSHA256,inputSHA256:await hashJSON(raw),jointSHA256:await hashJSON(joint),coilSHA256:await hashJSON(coil)},checkpoint,engineeringApproved:false};
}
export async function verifyDynamicRoomCoilCheckpoint(raw,receipt){
 checkJSON(receipt);const expected=structuredClone(receipt),r=await buildDynamicRoomCoilCheckpoint(raw);
 if(await hashJSON(r)!==await hashJSON(expected))throw new RangeError('stale or altered dynamic checkpoint');return r;
}

/** Verified bounded continuation of a passive sensible history. The thermostat
 * solver's numerical warm start is not yet exported; active controls are excluded.
 * No arbitrary checkpoint import, model changes or mixed refinement steps. */
export async function resumeDynamicRoomCoilSegment(previousRaw,previousReceipt,nextRaw){
 checkJSON(previousRaw);checkJSON(nextRaw);checkJSON(previousReceipt);
 const previous=structuredClone(previousRaw),next=structuredClone(nextRaw),saved=structuredClone(previousReceipt);
 const thermal=x=>x.moistureInput.jointInput.dynamicInput.thermalInput;
 const signature=x=>{
  const y=structuredClone(x),m=y.moistureInput,d=m.jointInput.dynamicInput,t=d.thermalInput;
  delete t.period;delete t.steps;delete d.weather.records;delete m.weather;
  for(const n of t.nodes)delete n.initialTemperatureC;
  for(const r of m.rooms){delete r.initialHumidityRatio;delete r.schedule;}
  return hashJSON(y);
 };
 const verified=await verifyDynamicRoomCoilCheckpoint(previous,saved),cp=verified.checkpoint;
 if(!cp)throw new RangeError('previous dynamic checkpoint incomplete');
 if(cp.endUTC!==thermal(next).period.start)throw new RangeError('dynamic segment UTC discontinuity');
 if(await signature(previous)!==await signature(next))throw new RangeError('dynamic segment static configuration differs');
 if(!passiveCoilSegment(previous)||!passiveCoilSegment(next))throw new RangeError('active thermostat continuation not verified');
 const nodes=new Map(cp.nodes.map(n=>[n.nodeId,n.temperatureC])),moisture=new Map(cp.moisture.map(r=>[r.zoneId,r]));
 for(const n of thermal(next).nodes){if(!nodes.has(n.id))throw new RangeError('missing checkpoint thermal node');n.initialTemperatureC=nodes.get(n.id);}
 for(const r of next.moistureInput.rooms){const m=moisture.get(r.zoneId);if(!m||m.spaceId!==r.spaceId)throw new RangeError('missing checkpoint moisture room');r.initialHumidityRatio=m.humidityRatio;}
 const {joint,coil,checkpoint}=await buildDynamicRoomCoilFeedbackWithJoint(next,true);
 if(joint.checkpoint&&joint.checkpoint.acceptedMaximumStepSeconds!==cp.acceptedMaximumStepSeconds)throw new RangeError('dynamic segment accepted refinement step differs');
 const receipt={schema:'tensorarchitect.dynamic-room-coil-checkpoint/1',association:{projectSHA256:joint.association.projectSHA256,inputSHA256:await hashJSON(next),jointSHA256:await hashJSON(joint),coilSHA256:await hashJSON(coil)},checkpoint,engineeringApproved:false};
 return {schema:'tensorarchitect.dynamic-room-coil-continuation/1',previousReceiptSHA256:await hashJSON(verified),input:next,receipt,joint,coil,stateComplete:checkpoint!==null,engineeringApproved:false};
}

const passiveCoilSegment=x=>x.moistureInput.jointInput.dynamicInput.thermalInput.steps.every(s=>s.zoneControls.every(c=>c.heating.setpointC===null&&c.cooling.setpointC===null&&c.heating.capacityW===0&&c.cooling.capacityW===0));

/** Bounded sequential production run. Caller persists each emitted receipt;
 * no unbounded input/result array, no reset or inferred calendar coverage. */
export async function runPassiveDynamicRoomCoilSegments(period,segments,onSegment){
 exact(period,['start','end'],'segmented period');period=structuredClone(period);
 const utc=v=>{if(typeof v!=='string'||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v||Date.parse(v)%3600000!==0)throw new RangeError('canonical UTC hour required');return Date.parse(v);};
 const start=utc(period.start),end=utc(period.end);
 if(end<=start||end-start>8784*3600000||typeof onSegment!=='function')throw new RangeError('bounded period and receipt consumer required');
 if(!segments||!(typeof segments[Symbol.iterator]==='function'||typeof segments[Symbol.asyncIterator]==='function'))throw new TypeError('ordered segment iterable required');
 let cursor=start,previous=null,receipt=null,count=0,knownSegmentElectricKWh=0,knownElectricSegments=0,blocked=false;
 for await(const raw of segments){
  checkJSON(raw);const next=structuredClone(raw),t=next.moistureInput.jointInput.dynamicInput.thermalInput;
  const a=utc(t.period.start),b=utc(t.period.end);
  if(a!==cursor||b<=a||b>end)throw new RangeError('segment outside contiguous requested period');
  if(!passiveCoilSegment(next))throw new RangeError('active thermostat continuation not verified');
  let r;
  if(previous)r=await resumeDynamicRoomCoilSegment(previous,receipt,next);
  else {const {joint,coil,checkpoint}=await buildDynamicRoomCoilFeedbackWithJoint(next,true);
   r={schema:'tensorarchitect.dynamic-room-coil-continuation/1',previousReceiptSHA256:null,input:next,receipt:{schema:'tensorarchitect.dynamic-room-coil-checkpoint/1',association:{projectSHA256:joint.association.projectSHA256,inputSHA256:await hashJSON(next),jointSHA256:await hashJSON(joint),coilSHA256:await hashJSON(coil)},checkpoint,engineeringApproved:false},joint,coil,stateComplete:checkpoint!==null,engineeringApproved:false};}
  count++;const electric=r.coil.summary.combinedElectricKWh;
  if(electric!==null){knownSegmentElectricKWh+=electric;knownElectricSegments++;}
  previous=r.input;receipt=r.receipt;
  // A consumer cannot mutate the state that drives the next segment.
  await onSegment(structuredClone(r),count-1);
  if(!r.stateComplete){blocked=true;break;}
  cursor=b;
 }
 const periodComplete=!blocked&&cursor===end&&count>0;
 return {schema:'tensorarchitect.dynamic-room-coil-segmented-run/1',period:{...period},completedThroughUTC:new Date(cursor).toISOString(),requestedHours:(end-start)/3600000,completeStateHours:(cursor-start)/3600000,segmentsEmitted:count,stateComplete:periodComplete,blocked,knownElectricSegments,completeSegmentElectricSubtotalKWh:knownElectricSegments?knownSegmentElectricKWh:null,completePeriodElectricKWh:periodComplete&&knownElectricSegments===count?knownSegmentElectricKWh:null,engineeringApproved:false,buildingEnergyVerified:false};
}

/** Review persisted candidate results against the original bounded request.
 * Replay the production solver; never accept caller-provided continuation states.
 * A valid incomplete run remains incomplete. Not an engineering approval. */
export async function verifyPassiveDynamicRoomCoilSegments(period,segments,stored,summary,onVerifiedSegment=null){
 if(onVerifiedSegment!==null&&typeof onVerifiedSegment!=='function')throw new TypeError('verified segment consumer required');
 checkJSON(summary);const expected=structuredClone(summary);
 if(!stored||!(typeof stored[Symbol.iterator]==='function'||typeof stored[Symbol.asyncIterator]==='function'))throw new TypeError('ordered stored segment iterable required');
 const iterator=typeof stored[Symbol.asyncIterator]==='function'?stored[Symbol.asyncIterator]():stored[Symbol.iterator]();
 try{
  const actual=await runPassiveDynamicRoomCoilSegments(period,segments,async (r,i)=>{
   const entry=await iterator.next();if(entry.done)throw new RangeError('missing stored segment '+i);
   checkJSON(entry.value);
   if(await hashJSON(entry.value)!==await hashJSON(r))throw new RangeError('stored segment receipt differs '+i);
   if(onVerifiedSegment)await onVerifiedSegment(r,i);
  });
  if(!(await iterator.next()).done)throw new RangeError('extra stored segment');
  if(await hashJSON(actual)!==await hashJSON(expected))throw new RangeError('stored run summary differs');
  return actual;
 }finally{if(typeof iterator.return==='function')await iterator.return();}
}

/** Stage editable, source-bound hourly tables from verified continuation receipts.
 * The consumer must not publish staged files until the returned manifest exists.
 * Partial but valid histories retain nulls and coverage; not a building approval. */
export async function buildPassiveDynamicRoomCoilSegmentedDelivery(period,segments,stored,summary,onStagedFile){
 if(typeof onStagedFile!=='function')throw new TypeError('staged file consumer required');
 const files=[];
 const verified=await verifyPassiveDynamicRoomCoilSegments(period,segments,stored,summary,async (r,i)=>{
  const key=h=>h.zoneId+'|'+h.hourUTC,latent=new Map(r.coil.hourly.map(h=>[key(h),h]));
  const stopped=new Map(r.coil.blocked.map(h=>[h.zoneId,h.reason]));
  const fields=['spaceId','levelId','zoneId','hourUTC','heatingObjectId','coolingObjectId','endTemperatureC','heatingKWh','coolingKWh','numericallyUsable','heatingElectricKWh','coolingElectricKWh','jointElectricKWh'];
  const a=r.receipt.association;
  const content=csv([['projectSHA256','segmentInputSHA256','jointSHA256','coilSHA256',...fields,'moistureObjectId','endHumidityRatioKgKg','condensateKg','latentElectricKWh','combinedElectricKWh','moistureStatus'],...r.joint.hourly.map(h=>{
   const m=latent.get(key(h)),s=h.jointElectricKWh,l=m?.coil.totalElectricKWh??null;
   return [a.projectSHA256,a.inputSHA256,a.jointSHA256,a.coilSHA256,...fields.map(k=>h[k]),m?.objectId,m?.endHumidityRatio,m?.condensateKg,l,typeof s==='number'&&typeof l==='number'?s+l:null,m?'computed':stopped.get(h.zoneId)??'moisture-not-bound'];
  })]);
  const name='dynamic-coil-segment-'+String(i+1).padStart(4,'0')+'.csv',digest=await sha256(content);
  const entry={name,sha256:digest,segmentIndex:i,startUTC:r.joint.period.start,endUTC:r.joint.period.end,association:a,rows:r.joint.hourly.length,coverage:r.coil.coverage,stateComplete:r.stateComplete,blocked:r.coil.blocked};
  files.push(entry);
  await onStagedFile({name,content,sha256:digest});
 });
 return {schema:'tensorarchitect.dynamic-room-coil-segmented-delivery/1',runSummary:verified,files,engineeringApproved:false,buildingEnergyVerified:false};
}

/** Receive a persisted candidate only by exact production replay and byte readback.
 * Storage must identify one dedicated immutable snapshot, listing only CSV files.
 * Read names are derived from replay, never from an untrusted stored manifest.
 * Caller must separately commit against the current model/task revision atomically. */
export async function verifyPassiveDynamicRoomCoilSegmentedDelivery(period,segments,stored,summary,manifest,storage){
 checkJSON(manifest);const expected=structuredClone(manifest);
 if(typeof storage?.readBytes!=='function'||typeof storage?.listNames!=='function')throw new TypeError('immutable stored delivery reader required');
 const actual=await buildPassiveDynamicRoomCoilSegmentedDelivery(period,segments,stored,summary,f=>assertDynamicCoilStoredFile(storage,f));
 if(await hashJSON(expected)!==await hashJSON(actual))throw new RangeError('stored delivery manifest differs');
 await assertDynamicCoilStoredInventory(storage,actual.files);
 return actual;
}
