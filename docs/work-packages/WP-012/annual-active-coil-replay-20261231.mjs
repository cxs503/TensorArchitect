import assert from 'node:assert/strict';
import {fixture} from '../../../tests/energy/dynamic-partition-fixture.mjs';
import {buildDynamicRoomCoilFeedbackWithJoint as solve,runPassiveDynamicRoomCoilSegments,buildDynamicRoomCoilCheckpoint,verifyDynamicRoomCoilCheckpoint} from '../../../dist/core/hvac/room-dynamic-moisture-service.js';
// Existing public BIM fixture; selected rooms only, not independent building designs.
const source='Independent synthetic active HVAC capacity and moisture test';
const close=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}`);
async function input({floors,roomIndex,year,capacity,ua,humidity,generation},hours){
 const p=await fixture(floors),x=p.partitions[0].coilInput,m=x.moistureInput,j=m.jointInput,d=j.dynamicInput,t=d.thermalInput;
 const zone=t.nodes[roomIndex].id,one=a=>a.filter(v=>v.zoneId===zone||v.id===zone||v.fromNodeId===zone),start=Date.UTC(year,0,1),stamp=i=>new Date(start+3600000*i).toISOString();
 t.nodes=one(t.nodes);t.conductances=one(t.conductances);t.conductances[0].conductanceWPerK=ua;t.airflows=one(t.airflows);d.roomBindings=one(d.roomBindings);j.heatingTerminals=one(j.heatingTerminals);j.coolingTerminals=one(j.coolingTerminals);m.rooms=one(m.rooms);x.devices=x.devices.filter(v=>v.objectId===m.rooms[0].objectId);
 const h=j.heatingTerminals[0].equipment;h.ambientC=[10,30];h.fractions=[.001,1];h.grid=h.grid.map(a=>a.map(()=>({capacityKW:capacity,cop:[3,3]})));const c=j.coolingTerminals[0].equipment;c.partLoadFractions=[.001,1];c.temperatureRows=[10,30].map(ambientC=>({ambientC,availableCoolingKW:capacity,cop:[4,4]}));
 t.period={start:stamp(0),end:stamp(hours)};const template=t.steps[0];
 t.steps=Array.from({length:hours},(_,i)=>({...structuredClone(template),id:'hour-'+i,start:stamp(i),end:stamp(i+1),nodeGains:one(template.nodeGains.map(v=>({...v,zoneId:v.nodeId}))).map(({zoneId,...v})=>v),airflowConditions:template.airflowConditions.filter(v=>v.airflowId===t.airflows[0].id),zoneControls:[{zoneId:zone,heating:{setpointC:20,capacityW:null},cooling:{setpointC:20,capacityW:null},source}]}));
 d.weather.records=t.steps.map((v,i)=>({hourUTC:v.start,temperatureC:i%24<12?15:25}));m.weather=t.steps.map(v=>({hourUTC:v.start,pressurePa:101325,relativeHumidity:humidity,source}));m.rooms[0].schedule=t.steps.map(v=>({hourUTC:v.start,generationKgH:generation,maxRemovalKgH:1,maxRH:.6,source}));return x;
}
const specs=[{floors:1,roomIndex:0,year:2027,capacity:2,ua:80,humidity:.6,generation:.1},{floors:2,roomIndex:1,year:2028,capacity:2.5,ua:120,humidity:.65,generation:.15}];
async function replay(spec,hours){const x=await input(spec,hours),{joint,coil}=await solve(x);const expected=hours;assert.equal(joint.hourly.length,expected);assert.equal(coil.hourly.length,expected,JSON.stringify(coil.blocked));const ua=spec.ua+100*1006/3600;let heating=0,cooling=0,condensate=0,maxWaterResidual=0,maxElectricResidual=0;
 for(let i=0;i<hours;i++){const j=joint.hourly[i],c=coil.hourly[i],q=ua*(20-(i%24<12?15:25))/1000;close(j.endTemperatureC,20,1e-5);close(j.heatingKWh,Math.max(q,0),1e-5);close(j.coolingKWh,Math.max(-q,0),1e-5);heating+=j.heatingKWh;cooling+=j.coolingKWh;const residual=100*(c.endHumidityRatio-c.startHumidityRatio)-c.exchangeKg-c.generationKg+c.condensateKg;maxWaterResidual=Math.max(maxWaterResidual,Math.abs(residual));close(residual,0,1e-7);condensate+=c.condensateKg;assert.ok(c.coil.totalElectricKWh!==null);maxElectricResidual=Math.max(maxElectricResidual,Math.abs(c.coil.totalElectricKWh-c.coil.unitElectricKWh-c.coil.reheatElectricKWh-c.coil.auxiliaryElectricKWh));}close(maxElectricResidual,0,1e-8);return {x,evidence:{hours,roomId:joint.rooms.find(r=>r.zoneId!==null).spaceId,buildingRooms:joint.thermalCoverage.expectedRooms,heating,cooling,condensate,maxWaterResidual,maxElectricResidual,electric:coil.summary.combinedElectricKWh,unmetHumidity:coil.summary.knownUnmetEndpoints}};}
for(const spec of specs){
 const n=(Date.UTC(spec.year+1,0,1)-Date.UTC(spec.year,0,1))/3600000;
 const short=await replay(spec,4),x=short.x,t=x.moistureInput.jointInput.dynamicInput.thermalInput;
 await assert.rejects(runPassiveDynamicRoomCoilSegments(t.period,[x],()=>{}),/active thermostat continuation not verified/);
 const receipt=await buildDynamicRoomCoilCheckpoint(x);assert.ok(receipt.checkpoint);
 const revised=structuredClone(x);revised.moistureInput.jointInput.dynamicInput.thermalInput.conductances[0].conductanceWPerK+=10;
 await assert.rejects(verifyDynamicRoomCoilCheckpoint(revised,receipt),/stale or altered/);
 const changed=await solve(revised);assert.ok(changed.joint.hourly[0].heatingKWh>0);close(changed.joint.hourly.reduce((a,v)=>a+v.heatingKWh,0)-short.evidence.heating,.2,1e-5);
 const missing=structuredClone(x);missing.moistureInput.rooms[0].schedule[1].generationKgH=null;
 const partial=await solve(missing);assert.equal(partial.joint.hourly.length,4);assert.equal(partial.coil.hourly.length,1);assert.equal(partial.coil.summary.combinedElectricKWh,null);
 const a=await replay(spec,n);
 console.log(JSON.stringify({case:spec,short:short.evidence,annual:a.evidence,activeSegmentRejected:true,staleCheckpointRejected:true,missingMoistureKnownHours:1,conductanceChangeHeatingDeltaKWh:.2}));
}
