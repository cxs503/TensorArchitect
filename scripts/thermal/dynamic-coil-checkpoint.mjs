import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import * as service from '../../dist/core/hvac/room-dynamic-moisture-service.js';
const source='Independent synthetic thermal mass and moisture checkpoint';
const at=i=>new Date(Date.UTC(2027,0,1)+i*3600000).toISOString();
let project=createBimDemoProject({id:'synthetic-checkpoint',floorCount:1});
const s=project.spaces[0],e=project.bim.elements.find(v=>v.category==='equipment'&&v.levelId===s.levelId);
for(const k of ['h','c','l'])project.bim.elements.push({...structuredClone(e),id:'checkpoint-'+k,name:'checkpoint-'+k});
project=normalizeBuildingProject(project);
const expectedProjectSHA256=await hashJSON(project);
const zoneId='zone',spaceId=s.id,systemId=e.systemId;
const equipment={source,powerBoundary:'running-unit-electric-excludes-external-auxiliary',ambientC:[0,40],waterC:[35,45],fractions:[.1,1],grid:Array.from({length:2},()=>Array.from({length:2},()=>({capacityKW:3,cop:[3,3]}))),offKW:.01,auxiliaryKW:.02,auxiliarySource:source};
const cooling=id=>({id,source,powerBoundary:'unit-running-electric-input',partLoadFractions:[.01,1],temperatureRows:[{ambientC:0,availableCoolingKW:4,cop:[3,3]},{ambientC:40,availableCoolingKW:4,cop:[3,3]}]});
function fixture(start,end,checkpoint=null){
 const intervals=fn=>Array.from({length:end-start},(_,i)=>fn(start+i));
 const nodes=[{id:zoneId,name:'Room',kind:'zone',floorAreaM2:s.width*s.depth,heatCapacityJPerK:3600000,initialTemperatureC:20,source},{id:'mass',name:'Thermal mass',kind:'mass',heatCapacityJPerK:7200000,initialTemperatureC:22,source}];
 if(checkpoint)for(const n of nodes)n.initialTemperatureC=checkpoint.nodes.find(v=>v.nodeId===n.id).temperatureC;
 const steps=intervals(i=>({id:'hour-'+i,start:at(i),end:at(i+1),source,boundaryTemperatures:[],nodeGains:[{nodeId:zoneId,internalSensibleW:50,absorbedSolarW:0,source},{nodeId:'mass',internalSensibleW:0,absorbedSolarW:0,source}],airflowConditions:[{airflowId:'vent',volumeFlowM3S:100/3600/1.2,sensibleRecoveryEffectiveness:0,source}],solarConditions:[],zoneControls:[{zoneId,heating:{setpointC:null,capacityW:0},cooling:{setpointC:null,capacityW:0},source}]}));
 const dynamicInput={project,expectedProjectSHA256,thermalInput:{format:'tensorarchitect-building-thermal',schemaVersion:1,id:'checkpoint-rc',name:'Independent zone and mass',basis:{source,geometrySource:source,weatherSource:source,useProfileSource:source,envelopeSource:source,initialConditionsSource:source},period:{start:at(start),end:at(end)},air:{densityKgM3:1.2,specificHeatJPerKgK:1006,source},solver:{maximumStepSeconds:3600,controlTemperatureToleranceC:1e-6,controlPowerToleranceW:1e-5,maxControlIterations:100,maxRefinements:3,temperatureToleranceC:.04,energyAbsoluteToleranceKWh:.001,energyRelativeTolerance:.001},nodes,boundaries:[{id:'outside',name:'Outside',source}],conductances:[{id:'ua',fromNodeId:zoneId,toNodeId:null,boundaryId:'outside',conductanceWPerK:100,source},{id:'wall',fromNodeId:zoneId,toNodeId:'mass',boundaryId:null,conductanceWPerK:80,source}],airflows:[{id:'vent',zoneId,boundaryId:'outside',source}],solarApertures:[],steps},roomBindings:[{spaceId,zoneId,source}],weather:{boundaryId:'outside',source,records:intervals(i=>({hourUTC:at(i),temperatureC:20+(i%2)*.2}))}};
 const heatingTerminals=[{zoneId,spaceId,systemId,objectId:'checkpoint-h',boundary:'dedicated-room-net-sensible-heat-pump-all-auxiliary-input',source,waterC:40,equipment}];
 const coolingTerminals=[{zoneId,spaceId,systemId,boundary:'dedicated-room-sensible-only-running-input-no-latent-no-shared-plant',source,offKW:.01,runningAuxiliaryKW:.02,equipment:cooling('checkpoint-c')}];
 const rooms=[{zoneId,spaceId,objectId:'checkpoint-l',dryAirMassKg:100,initialHumidityRatio:checkpoint?checkpoint.moisture[0].humidityRatio:.008,source,schedule:intervals(i=>({hourUTC:at(i),generationKgH:.2,maxRemovalKgH:1,maxRH:.6,source}))}];
 return {moistureInput:{jointInput:{dynamicInput,heatingTerminals,coolingTerminals},basis:'independent-latent-removal-zero-net-sensible-no-latent-recovery',source,dryAirDensityKgM3:1.2,weather:intervals(i=>({hourUTC:at(i),pressurePa:101325,relativeHumidity:.8,source})),rooms},basis:'hour-mean-neutral-coil-capacity-feedback-no-cycling',source,devices:[{objectId:'checkpoint-l',source,dryAirKgS:.1,minimumCoilTemperatureC:0,maximumReheatKW:4,reheatEfficiency:.95,runningAuxiliaryKW:.02,offKW:.01,equipment:cooling('checkpoint-l')}]};
}
const whole=fixture(0,4),first=fixture(0,2);
const full=await service.buildDynamicRoomCoilFeedbackWithJoint(whole,true),part=await service.buildDynamicRoomCoilFeedbackWithJoint(first,true);
assert.ok(part.checkpoint,'missing checkpoint export');
assert.equal(part.checkpoint.endUTC,at(2));assert.equal(part.checkpoint.nodes.length,2);assert.equal(part.checkpoint.moisture.length,1);
const second=fixture(2,4,part.checkpoint),tail=await service.buildDynamicRoomCoilFeedbackWithJoint(second,true);
assert.equal(full.checkpoint.acceptedMaximumStepSeconds,part.checkpoint.acceptedMaximumStepSeconds);assert.equal(full.checkpoint.acceptedMaximumStepSeconds,tail.checkpoint.acceptedMaximumStepSeconds);
const maxDiff=(a,b,f)=>Math.max(...a.map((v,i)=>Math.abs(v[f]-b[i][f])));
const temperatureError=maxDiff(full.checkpoint.nodes,tail.checkpoint.nodes,'temperatureC'),humidityError=maxDiff(full.checkpoint.moisture,tail.checkpoint.moisture,'humidityRatio');
const electricError=Math.abs(full.coil.summary.combinedElectricKWh-part.coil.summary.combinedElectricKWh-tail.coil.summary.combinedElectricKWh);
assert.ok(temperatureError<1e-10);assert.ok(humidityError<1e-12);assert.ok(electricError<1e-10);
const reset=await service.buildDynamicRoomCoilFeedbackWithJoint(fixture(2,4),true);assert.ok(maxDiff(full.checkpoint.nodes,reset.checkpoint.nodes,'temperatureC')>1e-3);
const gap=fixture(0,4);gap.moistureInput.weather[1].relativeHumidity=null;assert.equal((await service.buildDynamicRoomCoilCheckpoint(gap)).checkpoint,null);
const weatherGap=fixture(0,4);weatherGap.moistureInput.jointInput.dynamicInput.weather.records[1].temperatureC=null;assert.equal((await service.buildDynamicRoomCoilCheckpoint(weatherGap)).checkpoint,null);
const receipt=await service.buildDynamicRoomCoilCheckpoint(first);await service.verifyDynamicRoomCoilCheckpoint(first,receipt);
const altered=structuredClone(receipt);altered.checkpoint.nodes[1].temperatureC+=1;await assert.rejects(service.verifyDynamicRoomCoilCheckpoint(first,altered),/stale or altered/);
await assert.rejects(service.verifyDynamicRoomCoilCheckpoint(whole,receipt),/stale or altered/);
assert.equal(Object.hasOwn(await service.buildDynamicRoomCoilFeedbackWithJoint(first),'checkpoint'),false);
console.log(JSON.stringify({endUTC:full.checkpoint.endUTC,stepSeconds:full.checkpoint.acceptedMaximumStepSeconds,first:part.checkpoint,full:full.checkpoint,tail:tail.checkpoint,temperatureError,humidityError,electricError,fullElectricKWh:full.coil.summary.combinedElectricKWh,resetTemperatureError:maxDiff(full.checkpoint.nodes,reset.checkpoint.nodes,'temperatureC'),missingHumidityBlocked:true,missingWeatherBlocked:true,alteredRejected:true,staleRejected:true,defaultShapeUnchanged:true},null,2));
// Verified automatic restart; the caller supplies the next bounded interval, not initial states.
const next=fixture(2,4),originalNext=await hashJSON(next);
const resumed=await service.resumeDynamicRoomCoilSegment(first,receipt,next);
assert.equal(await hashJSON(next),originalNext);
assert.equal(await hashJSON(resumed.input),await hashJSON(second));
assert.equal(await hashJSON(resumed.receipt.checkpoint),await hashJSON(full.checkpoint));
await service.verifyDynamicRoomCoilCheckpoint(resumed.input,resumed.receipt);
const changed=fixture(2,4);changed.moistureInput.jointInput.dynamicInput.thermalInput.conductances[0].conductanceWPerK+=1;
await assert.rejects(service.resumeDynamicRoomCoilSegment(first,receipt,changed),/static configuration differs/);
await assert.rejects(service.resumeDynamicRoomCoilSegment(first,receipt,fixture(3,5)),/UTC discontinuity/);
await assert.rejects(service.resumeDynamicRoomCoilSegment(first,altered,next),/stale or altered/);
const active=fixture(2,4);active.moistureInput.jointInput.dynamicInput.thermalInput.steps[0].zoneControls[0].heating={setpointC:21,capacityW:1000};
await assert.rejects(service.resumeDynamicRoomCoilSegment(first,receipt,active),/active thermostat/);
const unknown=fixture(2,4);unknown.moistureInput.weather[0].relativeHumidity=null;
const incomplete=await service.resumeDynamicRoomCoilSegment(first,receipt,unknown);assert.equal(incomplete.receipt.checkpoint,null);assert.equal(incomplete.stateComplete,false);
await assert.rejects(service.resumeDynamicRoomCoilSegment(incomplete.input,incomplete.receipt,fixture(4,6)),/previous dynamic checkpoint incomplete/);
const resumedElectricError=Math.abs(full.coil.summary.combinedElectricKWh-part.coil.summary.combinedElectricKWh-resumed.coil.summary.combinedElectricKWh);
assert.ok(resumedElectricError<1e-10);
console.log(JSON.stringify({automaticContinuation:true,temperatureError:maxDiff(full.checkpoint.nodes,resumed.receipt.checkpoint.nodes,'temperatureC'),humidityError:maxDiff(full.checkpoint.moisture,resumed.receipt.checkpoint.moisture,'humidityRatio'),resumedElectricError,stepSeconds:resumed.receipt.checkpoint.acceptedMaximumStepSeconds,sourceUnchanged:true,staticRevisionRejected:true,utcGapRejected:true,alteredCheckpointRejected:true,activeControlRejected:true,missingStatePreventsResume:true},null,2));
const refined=fixture(2,4);refined.moistureInput.jointInput.dynamicInput.thermalInput.steps[0].nodeGains[0].internalSensibleW=2000;
const refinedManual=fixture(2,4,part.checkpoint);refinedManual.moistureInput.jointInput.dynamicInput.thermalInput.steps[0].nodeGains[0].internalSensibleW=2000;
assert.equal((await service.buildDynamicRoomCoilFeedbackWithJoint(refinedManual,true)).checkpoint.acceptedMaximumStepSeconds,900);
await assert.rejects(service.resumeDynamicRoomCoilSegment(first,receipt,refined),/accepted refinement step differs/);
console.log(JSON.stringify({differentRefinementRejected:true,previousSeconds:1800,nextSeconds:900}));

// Exercise independent use profiles and uneven intervals; not a calendar-year claim.
for(const profile of [0,1]){
 const make=(a,b)=>{const x=fixture(a,b);if(profile){const m=x.moistureInput,t=m.jointInput.dynamicInput.thermalInput;t.nodes[1].heatCapacityJPerK*=2;for(let i=0;i<t.steps.length;i++){t.steps[i].nodeGains[0].internalSensibleW=60+10*((a+i)%3);m.rooms[0].schedule[i].generationKgH=.1+.03*((a+i)%2);}}return x;};
 const period={start:at(0),end:at(6)},full=await service.buildDynamicRoomCoilFeedbackWithJoint(make(0,6),true),saved=[];
 const run=await service.runPassiveDynamicRoomCoilSegments(period,(async function*(){yield make(0,1);yield make(1,4);yield make(4,6);})(),async (r,i)=>{assert.equal(i,saved.length);await service.verifyDynamicRoomCoilCheckpoint(r.input,r.receipt);saved.push(structuredClone(r));r.input.moistureInput.rooms[0].initialHumidityRatio=.1;});
 assert.equal(run.completeStateHours,6);assert.equal(run.segmentsEmitted,3);assert.equal(run.stateComplete,true);assert.deepEqual(saved.at(-1).receipt.checkpoint,full.checkpoint);
 assert.ok(Math.abs(run.completePeriodElectricKWh-full.coil.summary.combinedElectricKWh)<1e-10);
 for(let i=1;i<saved.length;i++)assert.equal(saved[i].previousReceiptSHA256,await hashJSON(saved[i-1].receipt));
 console.log(JSON.stringify({profile,run,referenceElectricKWh:full.coil.summary.combinedElectricKWh,finalCheckpointEqual:true,receiptChainVerified:true}));
}
{
const period={start:at(0),end:at(4)},noop=()=>{};
const short=await service.runPassiveDynamicRoomCoilSegments(period,[fixture(0,2)],noop);assert.equal(short.stateComplete,false);assert.equal(short.completePeriodElectricKWh,null);
await assert.rejects(service.runPassiveDynamicRoomCoilSegments(period,[fixture(0,2),fixture(3,4)],noop),/contiguous requested period/);
await assert.rejects(service.runPassiveDynamicRoomCoilSegments(period,[fixture(0,2),fixture(1,4)],noop),/contiguous requested period/);
await assert.rejects(service.runPassiveDynamicRoomCoilSegments(period,[fixture(0,4),fixture(4,5)],noop),/contiguous requested period/);
const missing=fixture(2,4);missing.moistureInput.weather[0].relativeHumidity=null;
const blocked=await service.runPassiveDynamicRoomCoilSegments(period,[fixture(0,2),missing],noop);assert.equal(blocked.blocked,true);assert.equal(blocked.completeStateHours,2);assert.equal(blocked.completePeriodElectricKWh,null);
console.log(JSON.stringify({short,blocked,gapRejected:true,overlapRejected:true,extraRejected:true}));
const activeInput=fixture(0,2);activeInput.moistureInput.jointInput.dynamicInput.thermalInput.steps[0].zoneControls[0].heating={setpointC:21,capacityW:1000};
await assert.rejects(service.runPassiveDynamicRoomCoilSegments(period,[activeInput,fixture(2,4)],noop),/active thermostat/);
const changedSegment=fixture(2,4);changedSegment.moistureInput.jointInput.dynamicInput.thermalInput.conductances[0].conductanceWPerK+=1;
await assert.rejects(service.runPassiveDynamicRoomCoilSegments(period,[fixture(0,2),changedSegment],noop),/static configuration differs/);
const unknownEnergy=(a,b)=>{const x=fixture(a,b);x.devices[0].reheatEfficiency=null;return x;};
const unknownRun=await service.runPassiveDynamicRoomCoilSegments(period,[unknownEnergy(0,2),unknownEnergy(2,4)],noop);assert.equal(unknownRun.stateComplete,true);assert.equal(unknownRun.completePeriodElectricKWh,null);
console.log(JSON.stringify({activeRejected:true,changedRevisionRejected:true,unknownRun}));
}

// Receiving replays original requested inputs, not the initial states claimed by the archive.
{
 const period={start:at(0),end:at(4)},make=()=>[fixture(0,1),fixture(1,4)],saved=[];
 const result=await service.runPassiveDynamicRoomCoilSegments(period,make(),r=>saved.push(r));
 const verify=(records=saved,summary=result,inputs=make())=>service.verifyPassiveDynamicRoomCoilSegments(period,inputs,records,summary);
 assert.deepEqual(await verify(),result);
 const bad=structuredClone(saved);bad[1].input.moistureInput.rooms[0].initialHumidityRatio+=.001;
 await assert.rejects(verify(bad),/receipt differs/);
 await assert.rejects(verify([saved[1],saved[0]]),/receipt differs/);
 await assert.rejects(verify(saved.slice(0,1)),/missing stored segment/);
 await assert.rejects(verify([...saved,saved[1]]),/extra stored segment/);
 await assert.rejects(verify(saved,{...result,completePeriodElectricKWh:0}),/summary differs/);
 const changed=make();changed[0].moistureInput.rooms[0].schedule[0].generationKgH+=.01;
 await assert.rejects(verify(saved,result,changed),/receipt differs/);
 const unknown=make();unknown[1].moistureInput.weather[0].relativeHumidity=null;
 const partial=[];const partialResult=await service.runPassiveDynamicRoomCoilSegments(period,unknown,r=>partial.push(r));
 assert.equal(partialResult.completePeriodElectricKWh,null);
 assert.deepEqual(await verify(partial,partialResult,unknown),partialResult);
 console.log(JSON.stringify({receiver:true,completeHours:result.completeStateHours,completeElectricKWh:result.completePeriodElectricKWh,partialHours:partialResult.completeStateHours,partialElectricKWh:null,rejected:['tampered state','reordered','missing','extra','altered summary','changed source']}));
}
