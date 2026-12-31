import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture} from '../../../tests/energy/dynamic-partition-fixture.mjs';
import {accountStreamedObjectBoundDynamicPartitions as baseline,accountStreamedObjectBoundDynamicPartitionsWithProgress as run,verifyStreamedObjectBoundPartitionProgress as verify} from '../../../dist/core/energy/room-dynamic-coil-energy-account.js';
import {hashJSON} from '../../../dist/core/production-data.js';
const results=[];
for(const levels of [2,4]){
 const {partitions,...manifest}=await fixture(levels),project=partitions[0].coilInput.moistureInput.jointInput.dynamicInput.project;
 manifest.partitionSHA256s=await Promise.all(partitions.map(hashJSON));
 const shared=project.bim.elements.filter(e=>e.category==='equipment'&&!e.id.startsWith('partition-'));
 assert.ok(shared.length>=2);
 const raw={partitionInput:manifest,sharedDevices:[{objectId:shared[0].id,use:'fans',source:'synthetic declared fan',hourly:manifest.accounting.steps.map(s=>({hourUTC:s.start,powerKW:s.electricLoadsKW.fans}))},{objectId:shared[1].id,use:'lighting',source:'synthetic declared lighting',hourly:manifest.accounting.steps.map(s=>({hourUTC:s.start,powerKW:s.electricLoadsKW.lighting}))}]};
 const loader=async(i,digest)=>{assert.equal(digest,manifest.partitionSHA256s[i]);return partitions[i];};
 const directory=await mkdtemp(join(tmpdir(),'partition-progress-'));
 try{
  const reference=await baseline(raw,loader),seen=[];
  const actual=await run(raw,loader,async p=>{
   assert.equal(p.index,seen.length);assert.equal(p.partitionInputSHA256,manifest.partitionSHA256s[p.index]);
   assert.equal(p.manifestInputSHA256,await hashJSON(raw));assert.equal(p.partitionReceiptSHA256,await hashJSON(p.partitionReceipt));
   await writeFile(join(directory,`${p.index}.json`),JSON.stringify(p),{flag:'wx'});seen.push(p.index);
   p.partitionReceipt.summary.selectedRooms=-100; // callback cannot mutate the production result
  });
  assert.equal(await hashJSON(reference),await hashJSON(actual));
  const stored=JSON.parse(await readFile(join(directory,'0.json'),'utf8'));
  assert.equal(await hashJSON(await verify(raw,0,partitions[0],stored)),stored.partitionReceiptSHA256);
  const modified=structuredClone(raw);modified.sharedDevices[0].hourly[0].powerKW+=1;modified.partitionInput.accounting.steps[0].electricLoadsKW.fans+=1;
  await assert.rejects(verify(modified,0,partitions[0],stored),/stale/);
  const forged=structuredClone(stored);forged.partitionReceipt.summary.selectedRooms=999;forged.partitionReceiptSHA256=await hashJSON(forged.partitionReceipt);
  await assert.rejects(verify(raw,0,partitions[0],forged),/stale or altered/);
  let loaded=0;await assert.rejects(run(raw,async(i,d)=>{loaded++;return loader(i,d);},async()=>{throw new Error('storage failure');}),/storage failure/);assert.equal(loaded,1);
  let emitted=0;await assert.rejects(run(raw,async(i,d)=>{const p=structuredClone(await loader(i,d));p.source+=' altered';return p;},async()=>{emitted++;}),/digest differs/);assert.equal(emitted,0);
  results.push({levels,rooms:actual.partition.summary.boundRooms,hours:actual.partition.summary.expectedHours,partitions:seen.length,receiptSHA256:await hashJSON(actual),knownDirectKWh:actual.partition.directElectricity.knownDirectKWh,balances:actual.partition.ledger.results.balances,checks:['persisted receipt readback replay','old manifest rejected','coherently rehashed forged result rejected','callback mutation isolated','storage failure aborts before next partition','wrong raw digest emits nothing'],engineeringApproved:false});
 }finally{await rm(directory,{recursive:true,force:true});}
}
console.log(JSON.stringify({schema:'synthetic-partition-progress-replay/1',results},null,2));
