import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './dynamic-partition-fixture.mjs';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {accountObjectBoundDynamicPartitions as run,verifyObjectBoundDynamicPartitions as verify} from '../../dist/core/energy/room-dynamic-coil-energy-account.js';
const source='Synthetic independently declared shared electricity';
for(const floors of [2,4])test('active energy equipment inventory '+floors+' floors',async()=>{
 const p=await fixture(floors),project=p.partitions[0].coilInput.moistureInput.jointInput.dynamicInput.project;
 const ids=project.bim.elements.filter(e=>e.category==='equipment'&&!e.id.startsWith('partition-')).map(e=>e.id);
 const x={partitionInput:p,sharedDevices:[{objectId:ids[0],use:'fans',source,hourly:p.accounting.steps.map(s=>({hourUTC:s.start,powerKW:2}))},{objectId:ids[1],use:'lighting',source,hourly:p.accounting.steps.map(s=>({hourUTC:s.start,powerKW:1}))}]};
 const before=await run(x);assert.equal(before.reconciledSharedHours,4);assert.equal(before.partition.directElectricity.knownSharedKWh,12);assert.deepEqual(before.equipmentCoverage.unboundActiveEquipmentIds,ids.slice(2).sort());assert.equal(before.equipmentCoverage.activeEquipmentCount,project.bim.elements.filter(e=>e.category==='equipment'&&e.phase!=='demolished').length);assert.equal(before.equipmentCoverage.dedicatedEquipmentIds.length,floors*11*3);assert.equal(before.equipmentCoverage.allActiveEquipmentBound,ids.length===2);
 const revised=structuredClone(project);revised.bim.elements.find(e=>e.id===ids[0]).phase='demolished';
 const normalized=normalizeBuildingProject(revised),digest=await hashJSON(normalized);assert.equal(normalized.bim.elements.find(e=>e.id===ids[0]).phase,'demolished');
 const changed=structuredClone(x);changed.partitionInput.expectedProjectSHA256=digest;for(const part of changed.partitionInput.partitions){part.expectedProjectSHA256=digest;const dynamic=part.coilInput.moistureInput.jointInput.dynamicInput;dynamic.project=normalized;dynamic.expectedProjectSHA256=digest;}
 await assert.rejects(run(changed),/shared device must be active BIM equipment/);
 changed.sharedDevices.shift();for(const s of changed.partitionInput.accounting.steps)s.electricLoadsKW.fans=0;
 const after=await run(changed);assert.equal(after.partition.directElectricity.knownSharedKWh,4);assert.equal(after.reconciledSharedHours,4);assert.equal(after.equipmentCoverage.activeEquipmentCount,before.equipmentCoverage.activeEquipmentCount-1);assert.deepEqual(after.equipmentCoverage.sharedEquipmentIds,[ids[1]]);assert.deepEqual(after.equipmentCoverage.unboundActiveEquipmentIds,before.equipmentCoverage.unboundActiveEquipmentIds);assert.equal(after.equipmentCoverage.completeCalendarYear,false);assert.equal(before.partition.directElectricity.knownDeviceKWh,after.partition.directElectricity.knownDeviceKWh);assert.ok(Math.abs(before.partition.directElectricity.completeDirectKWh-after.partition.directElectricity.completeDirectKWh-8)<1e-9);await assert.rejects(verify(changed,before),/stale or altered/);
 console.log(JSON.stringify({floors,rooms:before.partition.summary.boundRooms,activeBefore:before.equipmentCoverage.activeEquipmentCount,activeAfter:after.equipmentCoverage.activeEquipmentCount,unbound:before.equipmentCoverage.unboundActiveEquipmentIds,dedicatedKWh:before.partition.directElectricity.knownDeviceKWh,sharedBeforeKWh:before.partition.directElectricity.knownSharedKWh,sharedAfterKWh:after.partition.directElectricity.knownSharedKWh,balance:after.partition.ledger.results.balances}));
});
