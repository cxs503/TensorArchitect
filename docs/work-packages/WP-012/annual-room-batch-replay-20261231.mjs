import assert from 'node:assert/strict';
import {mkdir,writeFile,rename} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fixture} from '../../../tests/energy/dynamic-partition-fixture.mjs';
import {accountRoomDynamicCoilEnergy} from '../../../dist/core/energy/room-dynamic-coil-energy-account.js';
import {checkJSON,hashJSON} from '../../../dist/core/production-data.js';
// Synthetic independent rooms only. Persisted results are evidence, not trusted ledger input.
const source='Synthetic test conditions';
const [floors,level,room,year]=process.argv.slice(2,6).map(Number),outputArg=process.argv[6];
assert.ok([floors,level,room,year].every(Number.isInteger)&&floors>0&&level>=0&&room>=0&&year>=2000&&year<=2099&&outputArg);
const at=i=>new Date(Date.UTC(year,0,1)+i*3600000).toISOString(),hours=(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/3600000;
const f=await fixture(floors),part=f.partitions[level];assert.ok(part);
const m=part.coilInput.moistureInput,j=m.jointInput,d=j.dynamicInput,t=d.thermalInput;
assert.ok(t.nodes[room]);const ids=new Set([t.nodes[room].id]);
t.nodes=t.nodes.filter(v=>ids.has(v.id));t.conductances=t.conductances.filter(v=>ids.has(v.fromNodeId));t.airflows=t.airflows.filter(v=>ids.has(v.zoneId));d.roomBindings=d.roomBindings.filter(v=>ids.has(v.zoneId));j.heatingTerminals=j.heatingTerminals.filter(v=>ids.has(v.zoneId));j.coolingTerminals=j.coolingTerminals.filter(v=>ids.has(v.zoneId));m.rooms=m.rooms.filter(v=>ids.has(v.zoneId));part.coilInput.devices=part.coilInput.devices.filter(v=>m.rooms.some(r=>r.objectId===v.objectId));part.accounting.boundary.floorAreaM2=t.nodes[0].floorAreaM2;
const flows=new Set(t.airflows.map(v=>v.id)),s=t.steps[0];for(const h of j.heatingTerminals){h.equipment.ambientC=[10,30];h.equipment.fractions=[.001,1];}for(const c of j.coolingTerminals){c.equipment.partLoadFractions=[.001,1];c.equipment.temperatureRows=[10,30].map(ambientC=>({ambientC,availableCoolingKW:3,cop:[4,4]}));}
t.period={start:at(0),end:at(hours)};
t.steps=Array.from({length:hours},(_,i)=>({...s,id:'h-'+i,start:at(i),end:at(i+1),source,nodeGains:s.nodeGains.filter(v=>ids.has(v.nodeId)).map(v=>({...v,source})),airflowConditions:s.airflowConditions.filter(v=>flows.has(v.airflowId)).map(v=>({...v,source})),zoneControls:t.nodes.map(v=>({zoneId:v.id,heating:{setpointC:20,capacityW:null},cooling:{setpointC:20,capacityW:null},source}))}));
d.weather.records=t.steps.map((v,i)=>({hourUTC:v.start,temperatureC:i%24<12?15:25}));m.weather=t.steps.map(v=>({hourUTC:v.start,pressurePa:101325,relativeHumidity:.6,source}));for(const r of m.rooms)r.schedule=t.steps.map(v=>({hourUTC:v.start,generationKgH:.1,maxRemovalKgH:1,maxRH:.6,source}));
const a=part.accounting,base=a.steps[0];a.period={...t.period};a.steps=Array.from({length:hours},(_,i)=>({...base,id:'h-'+i,start:at(i),end:at(i+1),source,performanceSource:source,carbonFactorSource:source,electricLoadsKW:{fans:0,pumps:0,lighting:0,equipment:0,other:0},pvGenerationKW:0}));
checkJSON(part);const inputBytes=Buffer.byteLength(JSON.stringify(part)),inputSHA256=await hashJSON(part);const started=performance.now();const r=await accountRoomDynamicCoilEnergy(part);
assert.equal(r.association.inputSHA256,inputSHA256);assert.equal(r.summary.selectedRooms,1);assert.equal(r.summary.knownDeviceRoomHours,hours);assert.equal(r.summary.accountedHours,hours);
const q=(100+100*1006/3600)*5/1000,refH=hours/2*(q/3+.03),refC=hours/2*(q/4+.03),actualH=r.summary.knownComponentElectricKWh.heatingElectricKWh,actualC=r.summary.knownComponentElectricKWh.coolingElectricKWh;
assert.ok(Math.abs(actualH-refH)<1e-5&&Math.abs(actualC-refC)<1e-5);
const report={schema:'synthetic-annual-room-replay/1',floors,level,room,year,spaceId:d.roomBindings[0].spaceId,deviceIds:[j.heatingTerminals[0].objectId,j.coolingTerminals[0].equipment.id,m.rooms[0].objectId],hours,inputBytes,association:r.association,receiptSHA256:await hashJSON(r),reference:{refH,refC,actualH,actualC},summary:r.summary,balances:r.ledger?.results.balances??null,seconds:(performance.now()-started)/1000,engineeringApproved:false,buildingEnergyVerified:false};
const output=resolve(outputArg);await mkdir(output,{recursive:true});const path=resolve(output,`${floors}-${level}-${room}-${year}.json`),temp=path+`.${process.pid}.tmp`;await writeFile(temp,JSON.stringify(report,null,2)+'\n',{flag:'wx'});await rename(temp,path);console.log(JSON.stringify({spaceId:report.spaceId,hours,electricKWh:r.summary.completeSelectedDeviceElectricKWh,seconds:report.seconds}));
