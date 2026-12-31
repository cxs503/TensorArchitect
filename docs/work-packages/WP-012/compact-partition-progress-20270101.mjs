import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture} from '../../../tests/energy/dynamic-partition-fixture.mjs';
import {accountStreamedObjectBoundDynamicPartitionsWithProgress as full,accountStreamedObjectBoundDynamicPartitionsWithCompactProgress as run,verifyStreamedObjectBoundCompactPartitionProgress as verify} from '../../../dist/core/energy/room-dynamic-coil-energy-account.js';
import {hashJSON} from '../../../dist/core/production-data.js';
const results=[];
for(const levels of [2,4]){
 const {partitions,...manifest}=await fixture(levels),project=partitions[0].coilInput.moistureInput.jointInput.dynamicInput.project;
 manifest.partitionSHA256s=await Promise.all(partitions.map(hashJSON));
 const shared=project.bim.elements.filter(e=>e.category==='equipment'&&!e.id.startsWith('partition-'));
 const raw={partitionInput:manifest,sharedDevices:[{objectId:shared[0].id,use:'fans',source:'synthetic declared fan',hourly:manifest.accounting.steps.map(s=>({hourUTC:s.start,powerKW:s.electricLoadsKW.fans}))},{objectId:shared[1].id,use:'lighting',source:'synthetic declared lighting',hourly:manifest.accounting.steps.map(s=>({hourUTC:s.start,powerKW:s.electricLoadsKW.lighting}))}]};
 const loader=async(i,digest)=>{assert.equal(digest,manifest.partitionSHA256s[i]);return partitions[i];};
 const directory=await mkdtemp(join(tmpdir(),'compact-partition-progress-'));
 try{
  let fullBytes=0,compactBytes=0,seen=0;const t0=performance.now();
  const reference=await full(raw,loader,async p=>{fullBytes+=Buffer.byteLength(JSON.stringify(p));});const fullSeconds=(performance.now()-t0)/1000;
  const t1=performance.now();const actual=await run(raw,loader,async p=>{
   assert.equal(p.index,seen++);assert.equal(p.partitionInputSHA256,manifest.partitionSHA256s[p.index]);
   assert.equal(p.manifestInputSHA256,await hashJSON(raw));assert.equal(p.projectionSHA256,await hashJSON(p.projection));
   const bytes=JSON.stringify(p);compactBytes+=Buffer.byteLength(bytes);await writeFile(join(directory,`${p.index}.json`),bytes,{flag:'wx'});
   p.projection.summary.selectedRooms=-100;
  });const compactSeconds=(performance.now()-t1)/1000;
  assert.equal(seen,levels);assert.equal(await hashJSON(reference),await hashJSON(actual));assert.ok(compactBytes<fullBytes);
  for(let i=0;i<seen;i++){const saved=JSON.parse(await readFile(join(directory,`${i}.json`),'utf8'));assert.equal(await hashJSON(await verify(raw,i,partitions[i],saved)),saved.projectionSHA256);assert.deepEqual(saved.projection,actual.partition.partitions[i]);}
  const saved=JSON.parse(await readFile(join(directory,'0.json'),'utf8'));
  const modified=structuredClone(raw);modified.sharedDevices[0].hourly[0].powerKW+=1;modified.partitionInput.accounting.steps[0].electricLoadsKW.fans+=1;
  await assert.rejects(verify(modified,0,partitions[0],saved),/stale/);
  const forged=structuredClone(saved);forged.projection.hourly[0].knownDeviceElectricKWh+=1;forged.projectionSHA256=await hashJSON(forged.projection);
  await assert.rejects(verify(raw,0,partitions[0],forged),/stale or altered/);
  let loaded=0;await assert.rejects(run(raw,async(i,d)=>{loaded++;return loader(i,d);},async()=>{throw new Error('storage failure');}),/storage failure/);assert.equal(loaded,1);
  let emitted=0;await assert.rejects(run(raw,async(i,d)=>{const p=structuredClone(await loader(i,d));p.source+=' altered';return p;},async()=>{emitted++;}),/digest differs/);assert.equal(emitted,0);
  results.push({levels,rooms:actual.partition.summary.boundRooms,hours:actual.partition.summary.expectedHours,partitions:seen,fullBytes,compactBytes,fullSeconds,compactSeconds,receiptSHA256:await hashJSON(actual),knownDirectKWh:actual.partition.directElectricity.knownDirectKWh,balances:actual.partition.ledger.results.balances,checks:['all compact receipts independently replayed','full aggregate exact digest parity','old manifest rejected','coherently rehashed forged hourly result rejected','callback mutation isolated','storage failure aborts before next partition','wrong raw digest emits nothing'],engineeringApproved:false});
 }finally{await rm(directory,{recursive:true,force:true});}
}
console.log(JSON.stringify({schema:'synthetic-compact-partition-progress-replay/1',results},null,2));
