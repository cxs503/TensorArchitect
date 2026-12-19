import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildRoomConditionBatch as solve,verifyRoomConditionBatch as verify} from '../../dist/core/hvac/room-condition-batch.js';
const S='Public synthetic assumptions only';
async function fixture(){
 const project=normalizeBuildingProject(createBuildingProject({floorCount:4}));
 const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
 const rooms=project.spaces.map((r,i)=>({spaceId:r.id,terminalId:'synthetic-'+i,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'outside',conductanceWK:40+i,temperatureC:34,source:S},{id:'adjacent',conductanceWK:10,temperatureC:24,source:S}],internalSensibleW:400,moistureKgS:.0003,loadSource:S,minimumSupplyM3S:.04,minimumSupplySource:S,mappingSource:S}));
 return {project,expectedProjectSHA256:await hashJSON(project),conditions:[{conditionId:'base',conditionSource:S,supply,rooms},{conditionId:'peak',conditionSource:S,supply,rooms:rooms.map(r=>({...structuredClone(r),internalSensibleW:800}))}]};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const w=(t,rh)=>{const pv=rh*610.94*Math.exp(17.625*t/(243.04+t));return .621945*pv/(101325-pv);};
test('four floors, two conditions: independent load, dry-air demand, and coverage',async()=>{
 const x=await fixture(),y=await solve(x);assert.equal(y.conditions[0].levels.length,4);
 const ws=w(14,.65),wr=w(26,.55),v=287.055*(14+273.15)/(101325-.65*610.94*Math.exp(17.625*14/(243.04+14)));
 for(const [j,c] of y.conditions.entries()){
  let total=0;for(const [i,r] of c.roomRows.entries()){const sensible=(40+i)*8-20+400*(j+1),q=Math.max(.04,sensible*v/((1006+1860*ws)*12),.0003*v/(wr-ws));near(r.sensibleW,sensible);near(r.requiredFlowM3S,q);total+=q;}
  near(c.coverage.totalRequiredFlowM3S,total);assert.equal(c.coverage.expectedRooms,c.coverage.handoffReady);assert.equal(c.completeRoomServiceFields.rooms.length,x.project.spaces.length);
  console.log(JSON.stringify({condition:c.conditionId,coverage:c.coverage,levels:c.levels.length}));
 }
 assert.equal(y.engineeringApproved,false);await verify(x,y);
});
test('missing room, missing load, and missing mapping isolate failures without filling zeros',async()=>{
 const x=await fixture(),c=x.conditions[0],missing=c.rooms.pop().spaceId,load=c.rooms[0].spaceId,mapped=c.rooms[1].spaceId;delete c.rooms[0].boundaries;c.rooms[1].terminalId=null;
 const y=await solve(x),a=y.conditions[0],b=y.conditions[1];assert.equal(a.coverage.loadCalculated,x.project.spaces.length-2);assert.equal(a.coverage.airflowCalculated,x.project.spaces.length-2);assert.equal(a.coverage.handoffReady,x.project.spaces.length-3);assert.equal(a.coverage.totalRequiredFlowM3S,null);assert.equal(a.completeRoomServiceFields,null);assert.ok(a.roomRows.find(r=>r.spaceId===missing).issues.includes('missing:temperatureC'));assert.ok(a.roomRows.find(r=>r.spaceId===load).issues.includes('missing:boundaries'));assert.notEqual(a.roomRows.find(r=>r.spaceId===mapped).sensibleW,null);assert.equal(b.coverage.handoffReady,x.project.spaces.length);console.log(JSON.stringify({partial:a.coverage}));
});
test('invalid room values, heating case, duplicate and foreign room or terminal are rejected or isolated',async()=>{
 const x=await fixture();x.conditions[0].rooms[0].relativeHumidity=1.5;x.conditions[0].rooms[1].boundaries[0].temperatureC=-20;const a=(await solve(x)).conditions[0];assert.ok(a.roomRows[0].issues.includes('invalid:relativeHumidity'));assert.ok(a.roomRows[1].issues.includes('unsupported:cooling-drying-boundary'));assert.equal(a.roomRows[1].requiredFlowM3S,null);
 for(const m of [c=>c.rooms.push(c.rooms[0]),c=>c.rooms[0].spaceId='foreign',c=>c.rooms[0].terminalId=c.rooms[1].terminalId]){const y=await fixture();m(y.conditions[0]);await assert.rejects(()=>solve(y));}
});
test('load change, forged receipt and model revision invalidate old result',async()=>{
 const x=await fixture(),y=await solve(x);x.conditions[0].rooms[0].internalSensibleW+=100;await assert.rejects(()=>verify(x,y),/stale/);const z=await solve(x);near(z.conditions[0].roomRows[0].sensibleW-y.conditions[0].roomRows[0].sensibleW,100);const forged=structuredClone(z);forged.conditions[0].coverage.totalRequiredFlowM3S=0;await assert.rejects(()=>verify(x,forged),/altered/);x.project.name+=' changed';await assert.rejects(()=>solve(x),/stale project/);
});
import {buildRoomConditionSchedules as schedules} from '../../dist/core/hvac/room-condition-batch.js';
test('missing or invalid common supply preserves loads and independent conditions',async()=>{
 for(const mutate of [c=>delete c.supply,c=>c.supply={...c.supply,relativeHumidity:2},c=>delete c.supply.sources.pressurePa]){
  const x=await fixture();x.conditions[0].supply=structuredClone(x.conditions[0].supply);mutate(x.conditions[0]);const y=await solve(x),a=y.conditions[0],b=y.conditions[1];
  assert.equal(a.supply,null);assert.ok(a.conditionIssues.length);assert.equal(a.coverage.loadCalculated,44);near(a.coverage.knownSensibleSubtotalW,38368);assert.equal(a.coverage.airflowCalculated,0);assert.equal(a.coverage.knownFlowSubtotalM3S,null);assert.equal(a.coverage.totalRequiredFlowM3S,null);assert.equal(a.completeRoomServiceFields,null);assert.ok(a.roomRows.every(r=>r.requiredFlowM3S===null&&r.issues.includes(a.conditionIssues[0])));assert.equal(b.coverage.handoffReady,44);near(b.coverage.knownSensibleSubtotalW,55968);await verify(x,y);
 }
});
test('editable room and floor schedules keep unknown values blank and invalidate on revision',async()=>{
 const x=await fixture();delete x.conditions[0].supply;const y=await solve(x),s=await schedules(x,y);
 const parse=csv=>csv.trimStart().trimEnd().split('\r\n').map(line=>line.slice(1,-1).split('","'));
 const r=parse(s.roomCSV),l=parse(s.levelCSV);assert.equal(r.length,89);assert.equal(l.length,11);assert.equal(r[1][9],'');assert.equal(r[1][10],'false');assert.ok(r[1][11].includes('missing:supply'));assert.equal(l[5][10],'');assert.equal(l[5][11],'');assert.ok(l[5][13].includes('missing:supply'));assert.ok(r.slice(1).every(row=>row[0]===s.association.projectSHA256&&row[1]===s.association.inputSHA256));assert.equal(s.readyForConstruction,false);
 x.conditions[1].rooms[0].internalSensibleW+=100;await assert.rejects(()=>schedules(x,y),/stale/);const revised=await schedules(x,await solve(x));assert.notEqual(revised.association.inputSHA256,s.association.inputSHA256);const rr=parse(revised.roomCSV);near(Number(rr[45][7])-Number(r[45][7]),100);
 if(process.env.ROOM_CONDITION_SCHEDULE_OUTPUT_DIR){const {writeFile}=await import('node:fs/promises'),{join}=await import('node:path');await writeFile(join(process.env.ROOM_CONDITION_SCHEDULE_OUTPUT_DIR,'rooms.csv'),s.roomCSV);await writeFile(join(process.env.ROOM_CONDITION_SCHEDULE_OUTPUT_DIR,'levels.csv'),s.levelCSV);}
 console.log(JSON.stringify({roomRows:r.length-1,levelAndBuildingRows:l.length-1,blockedSupplyLoads:y.conditions[0].coverage.loadCalculated,blockedSupplyAirflow:y.conditions[0].coverage.airflowCalculated,independentPeakReady:y.conditions[1].coverage.handoffReady}));
});

test('room batch and receipt are frozen before asynchronous digest: caller edits cannot relabel results',async()=>{
 const x=await fixture(),original=structuredClone(x),expected=await solve(original),pending=solve(x);
 x.conditions[0].rooms[0].internalSensibleW+=500;
 x.conditions[1].rooms.pop();
 x.project.name+=' changed during calculation';
 const actual=await pending;assert.deepEqual(actual,expected);
 assert.equal(actual.association.inputSHA256,await hashJSON(original));
 await assert.rejects(verify(x,actual),/stale/);
 const receipt=structuredClone(expected),checking=verify(original,receipt);
 receipt.conditions[0].roomRows[0].sensibleW+=500;assert.deepEqual(await checking,expected);
 const forged=structuredClone(receipt),rejecting=verify(original,forged);
 forged.conditions[0].roomRows[0].sensibleW=expected.conditions[0].roomRows[0].sensibleW;
 await assert.rejects(rejecting,/stale or altered/);
});
