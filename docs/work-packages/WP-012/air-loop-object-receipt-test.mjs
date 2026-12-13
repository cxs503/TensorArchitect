import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {receiveAirLoop} from '../../../scripts/thermal/air-loop-object-receipt.mjs';
import {buildAirLoopConnectorThermal} from '../../../dist/core/hvac/air-loop-connector-pressure.js';
const dir=process.env.TA_RECEIPT_FIXTURE;
const read=async n=>JSON.parse(await readFile(join(dir,n+'.json'),'utf8'));
const sample=async()=>Promise.all(['source-bim','input','calculation'].map(read));
test('current replay binds every reference to the current model and leaves unknown coverage explicit',async()=>{
 const [m,x,y]=await sample(),r=await receiveAirLoop(m,x,y);assert.equal(r.coverage.mappedRooms,2);assert.equal(r.coverage.totalActiveModelRooms,22);assert.equal(r.coverage.liveMechanicalDuctEquipmentObjects,29);assert.equal(r.coverage.pressureComponents,24);assert.equal(r.coverage.geometryReferenceOnlyObjects,4);assert.equal(r.coverage.centerlinePlaneCrossings,3);assert.equal(r.numericServiceWithinDeclaredSlice,true);assert.equal(r.fullModelServiceVerified,false);assert.equal(r.engineeringApproved,false);assert.equal(r.coverage.realProjectDenominator,null);assert.equal(r.roomRows.filter(a=>a.serviceStatus==='unmapped'&&a.actualSupplyM3S===null).length,20);assert.equal(r.objectRows.find(a=>a.objectId==='fan').fanShaftPowerW,y.results.fan.operatingPoint.shaftPowerW);assert.equal(r.objectRows.find(a=>a.objectId==='coil').coolingW,y.results.thermalDuty.thermal.coolingW);
});
test('stale BIM, altered stored result and mismatched condition do not emit receipt',async()=>{
 for(const mutate of [(m)=>m.revision++,m=>m.bim.elements[0].geometry.width+=.01]){const [m,x,y]=await sample();mutate(m);await assert.rejects(()=>receiveAirLoop(m,x,y),/stale source model/);}
 const [m,x,y]=await sample();y.results.roomRows[0].supplyFlowM3S+=.001;await assert.rejects(()=>receiveAirLoop(m,x,y),/stored calculation differs/);
 const [m2,x2,y2]=await sample();x2.coil.maximumCoolingW=0;await assert.rejects(()=>receiveAirLoop(m2,x2,y2),/stored calculation differs/);
});
test('capacity and coefficient-range failure survive replay; not converted to approved status',async()=>{
 for(const mutate of [x=>x.coil.maximumCoolingW=0,x=>x.connectorPressureInput.ductConditions[0].maximumVelocityMS=.001]){const [m,x]=await sample();mutate(x);const y=await buildAirLoopConnectorThermal(x),r=await receiveAirLoop(m,x,y);assert.equal(r.numericServiceWithinDeclaredSlice,false);assert.equal(r.readyForConstruction,false);assert.equal(r.calculationStatus,'requires-correction');assert.ok(r.issues.some(i=>i.severity==='error'));}
});
