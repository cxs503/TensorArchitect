import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {accountIndependentDynamicPartitions as account,buildIndependentDynamicPartitionEnergySchedule as schedule} from '../../dist/core/energy/room-dynamic-coil-energy-account.js';
const source='Independent public synthetic zones; no interzone conduction or shared thermal plant';
const at=i=>new Date(Date.UTC(2027,0,1)+i*3600000).toISOString();
const period={start:at(0),end:at(4)};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7*Math.max(1,Math.abs(b)),`${a} != ${b}`);
import {fixture} from './dynamic-partition-fixture.mjs';
const ratio=rh=>{const pv=rh*610.94*Math.exp(17.625*20/(243.04+20));return .621945*pv/(101325-pv);};
function reference(i){const a=Math.exp(-1),out=ratio(.8),target=ratio(.6),start=i?target:.008,q=i?100*(out+.002-target):100*(out+.002+(.008-out-.002)*a-target)/(1-a),wi=start+(target-start)*(1/(1-a)-1),wo=wi-q/360,pv=101325*wo/(.621945+wo),l=Math.log(pv/610.94),tc=243.04*l/(17.625-l),h=(t,w)=>1006*t+w*(2501000+1860*t);return (.1*(h(20,wi)-h(tc,wo))-q/3600*4180*tc)/3000+.1*(1006+1860*wo)*(20-tc)/950+.04;}
test('44 independent rooms share electricity and PV once; missing/duplicate/stale/overlap rejected or isolated',async()=>{const x=await fixture(),r=await account(x);assert.equal(r.summary.expectedRooms,44);assert.equal(r.summary.boundRooms,44);assert.equal(r.summary.accountedHours,4);assert.equal(r.summary.completeCalendarYear,false);assert.equal(r.summary.thermalCouplingVerified,false);assert.equal(r.summary.buildingEnergyVerified,false);
 for(const [i,h] of r.hourly.entries()){const demand=44*reference(i)+3,pv=i%2?100:2;near(h.deviceElectricKWh,44*reference(i));near(h.gridImportKWh,Math.max(0,demand-pv));near(h.operationalKgCO2e,.6*Math.max(0,demand-pv));}
 near(r.ledger.results.balances.electricityResidualKWh,0);near(r.ledger.results.balances.photovoltaicResidualKWh,0);
 const missing=structuredClone(x);missing.partitions.pop();const m=await account(missing);assert.equal(m.summary.boundRooms,33);assert.equal(m.summary.accountedHours,0);assert.equal(m.summary.completeTotals,null);assert.ok(m.hourly.every(h=>h.knownDeviceElectricKWh>0));
 const duplicate=structuredClone(x);duplicate.partitions.push(duplicate.partitions[0]);await assert.rejects(account(duplicate),/duplicate partition room/);
 const stale=structuredClone(x);stale.partitions[0].expectedProjectSHA256='0'.repeat(64);await assert.rejects(account(stale),/project revision/);
 const overlap=structuredClone(x);overlap.partitions[0].accounting.steps[0].electricLoadsKW.fans=1;await assert.rejects(account(overlap),/shared loads or PV/);
 const changed=structuredClone(x);changed.accounting.steps[0].carbonFactorSource="independent revised source";await assert.rejects(schedule(changed,r),/stale or altered/);const files=await schedule(x,r);assert.equal(files.hourlyCSV.trim().split("\n").length,5);assert.equal(files.partitionCSV.trim().split("\n").length,17);assert.ok(files.hourlyCSV.includes(r.association.inputSHA256));
 const missingBase=structuredClone(x);missingBase.accounting.steps.splice(1,1);const b=await account(missingBase);assert.equal(b.summary.accountedHours,3);assert.equal(b.summary.completeTotals,null);assert.equal(b.hourly[1].gridImportKWh,null);near(b.hourly[1].deviceElectricKWh,r.hourly[1].deviceElectricKWh);
 const gap=structuredClone(x);gap.partitions[0].coilInput.devices[0].reheatEfficiency=null;const g=await account(gap);assert.equal(g.summary.accountedHours,0);assert.equal(g.summary.completeTotals,null);assert.ok(g.hourly.every(h=>h.knownDeviceElectricKWh>0));
 console.log(JSON.stringify({summary:r.summary,rows:r.hourly,balances:r.ledger.results.balances,missing:m.summary,gap:g.summary,reference:[0,1,2,3].map(reference)}));});

test('segmented coil candidate storage rejects exact-byte and inventory defects',async()=>{
 await import('../../scripts/thermal/dynamic-coil-storage-check.mjs');
});
test('segmented coil candidate persists and replays real multi-zone production outputs',async()=>{
 await import('../../scripts/thermal/dynamic-coil-checkpoint.mjs');
});
for(const floors of [2,4])test('partition partial direct electricity '+floors+' floors',async()=>{
 const x=await fixture(floors),r=await account(x),n=r.summary.expectedRooms,d=r.directElectricity;
 const expectedDevice=[0,1,2,3].reduce((s,i)=>s+n*reference(i),0);
 near(d.knownSharedByUseKWh.fans,8);near(d.knownSharedByUseKWh.lighting,4);near(d.knownDirectKWh,expectedDevice+12);near(d.completeDirectKWh,expectedDevice+12);near(d.completeDirectKWh,r.ledger.results.totals.electricDemandKWh);
 assert.equal(d.completeDirectHours,4);assert.equal(r.schema,'tensorarchitect.independent-dynamic-partition-energy/2');
 const missing=structuredClone(x);missing.partitions.pop();const m=await account(missing),dm=m.directElectricity;
 assert.equal(m.ledger,null);assert.equal(dm.completeDirectKWh,null);assert.equal(dm.completeDirectHours,0);near(dm.knownSharedKWh,12);near(dm.knownDirectKWh,(n-n/floors)*[0,1,2,3].reduce((s,i)=>s+reference(i),0)+12);
 const changed=structuredClone(missing);changed.accounting.steps[0].electricLoadsKW.lighting=2.5;const c=await account(changed);near(c.directElectricity.knownDirectKWh,dm.knownDirectKWh+1.5);assert.deepEqual(c.hourly.slice(1),m.hourly.slice(1));await assert.rejects(schedule(changed,m),/stale or altered/);
 const gap=structuredClone(x);gap.accounting.steps.splice(1,1);const g=await account(gap);near(g.directElectricity.knownSharedKWh,9);near(g.directElectricity.knownDirectKWh,expectedDevice+9);assert.equal(g.directElectricity.completeDirectKWh,null);assert.equal(g.directElectricity.missingSharedHours,1);assert.equal(g.hourly[1].knownSharedElectricKWh,null);assert.equal(g.hourly[1].completeDirectElectricKWh,null);near(g.hourly[1].knownDirectElectricKWh,n*reference(1));
 const invalidDevice=structuredClone(x);invalidDevice.partitions[0].coilInput.devices[0].reheatEfficiency=null;const u=await account(invalidDevice);near(u.directElectricity.knownSharedKWh,12);assert.equal(u.directElectricity.completeDirectKWh,null);assert.equal(u.ledger,null);
 const old=structuredClone(r);old.schema='tensorarchitect.independent-dynamic-partition-energy/1';delete old.directElectricity;await assert.rejects(schedule(x,old),/stale or altered/);const files=await schedule(x,r);assert.deepEqual(files.directElectricity,d);assert.ok(files.hourlyCSV.includes('knownDirectElectricKWh'));assert.ok(files.hourlyCSV.includes('sharedElectricitySource'));
 console.log(JSON.stringify({partitionPartial:{floors,rooms:n,complete:d,missing:dm,gap:g.directElectricity,deviceGap:u.directElectricity,changed:c.directElectricity.knownDirectKWh}}));
});

for(const floors of [2,4])test('object-bound shared electricity '+floors+' floors',async()=>{
 const {accountObjectBoundDynamicPartitions:run,verifyObjectBoundDynamicPartitions:verify}=await import('../../dist/core/energy/room-dynamic-coil-energy-account.js');
 const p=await fixture(floors),project=p.partitions[0].coilInput.moistureInput.jointInput.dynamicInput.project;
 const ids=project.bim.elements.filter(e=>e.category==='equipment'&&!e.id.startsWith('partition-')).map(e=>e.id);assert.ok(ids.length>=2);
 const x={partitionInput:p,sharedDevices:[{objectId:ids[0],use:'fans',source,hourly:p.accounting.steps.map(s=>({hourUTC:s.start,powerKW:2}))},{objectId:ids[1],use:'lighting',source,hourly:p.accounting.steps.map(s=>({hourUTC:s.start,powerKW:1}))}]};
 const r=await run(x);assert.equal(r.sharedDeviceCount,2);assert.equal(r.reconciledSharedHours,4);near(r.partition.directElectricity.knownSharedKWh,12);near(r.partition.directElectricity.completeDirectKWh,floors*11*[0,1,2,3].reduce((s,i)=>s+reference(i),0)+12);
 const changed=structuredClone(x);changed.sharedDevices[1].hourly[0].powerKW=2.5;changed.partitionInput.accounting.steps[0].electricLoadsKW.lighting=2.5;const c=await run(changed);near(c.partition.directElectricity.knownDirectKWh,r.partition.directElectricity.knownDirectKWh+1.5);assert.deepEqual(c.partition.hourly.slice(1),r.partition.hourly.slice(1));await assert.rejects(verify(changed,r),/stale or altered/);
 const bad=structuredClone(x);bad.sharedDevices[1].objectId=bad.sharedDevices[0].objectId;await assert.rejects(run(bad),/duplicate shared device/);
 bad.sharedDevices[1].objectId=p.partitions[0].coilInput.moistureInput.rooms[0].objectId;await assert.rejects(run(bad),/dedicated/);
 bad.sharedDevices[1].objectId='unknown-object';await assert.rejects(run(bad),/unknown/);
 bad.sharedDevices[1].objectId=project.bim.elements.find(e=>e.category==='beam').id;await assert.rejects(run(bad),/shared device must be active BIM equipment/);
 const demolished=structuredClone(x);const revised=structuredClone(project);revised.bim.elements.find(e=>e.id===ids[0]).phase='demolished';const normalized=normalizeBuildingProject(revised),digest=await hashJSON(normalized);demolished.partitionInput.expectedProjectSHA256=digest;for(const part of demolished.partitionInput.partitions){part.expectedProjectSHA256=digest;const dynamic=part.coilInput.moistureInput.jointInput.dynamicInput;dynamic.project=normalized;dynamic.expectedProjectSHA256=digest;}await assert.rejects(run(demolished),/shared device must be active BIM equipment/);
 const missing=structuredClone(x);missing.sharedDevices[0].hourly.pop();await assert.rejects(run(missing),/missing shared device hour/);
 const mismatch=structuredClone(x);mismatch.sharedDevices[0].hourly[0].powerKW=0;await assert.rejects(run(mismatch),/does not reconcile/);
 const gap=structuredClone(x);gap.partitionInput.accounting.steps.splice(1,1);for(const d of gap.sharedDevices)d.hourly.splice(1,1);const g=await run(gap);assert.equal(g.missingSharedHours,1);assert.equal(g.partition.directElectricity.completeDirectKWh,null);near(g.partition.directElectricity.knownSharedKWh,9);
 console.log(JSON.stringify({objectBound:{floors,devices:r.sharedDeviceCount,complete:r.partition.directElectricity.completeDirectKWh,changed:c.partition.directElectricity.knownDirectKWh,missingShared:g.partition.directElectricity.knownSharedKWh}}));
});

import './dynamic-partition-inventory.test.mjs';
