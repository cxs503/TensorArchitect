import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readBCFArchive} from '../dist/core/bim-exchange.js';
import {createProductionSheets,productionSheetFiles} from '../dist/core/production-drawings.js';
import {createProductionCadBatches,PRODUCTION_CAD_BATCH_LIMITS} from '../dist/core/production-cad-batches.js';

const enc=new TextEncoder(),dec=new TextDecoder();
const hash=b=>createHash('sha256').update(typeof b==='string'?enc.encode(b):b).digest('hex');
const bytes=b=>typeof b==='string'?enc.encode(b):b;
function fixture(count=1){
  const sheets=[];
  for(let i=0;i<count;i++)sheets.push(...createProductionSheets({tables:[{id:'schedule',title:'Actual generated CAD batch sheet '+(i+1),columns:[{key:'id',label:'ID'},{key:'value',label:'Synthetic value',unit:'m'}],rows:[{id:'ROW',value:i+1}]}]},{projectName:'Synthetic CAD batch verification',discipline:'architecture',taskId:'batch-sheet-'+String(i+1).padStart(3,'0'),revision:1,inputSHA256:'a'.repeat(64)}));
  const files=productionSheetFiles(sheets,'drawings/architecture'),drawingIndex=sheets.map(s=>{const {primitives,...metadata}=s;return {...metadata,dxf:'drawings/architecture/'+s.id+'.dxf',svg:'drawings/architecture/'+s.id+'.svg',primitiveCount:primitives.length};});
  files.push({name:'drawing-index.json',mime:'application/json',content:JSON.stringify(drawingIndex)},
    {name:'tasks/source/resolved-input.json',content:'{"privateCalculation":"must not enter CAD batch"}'},
    {name:'tasks/source/calculation-book.html',content:'<p>not part of the conversion batch</p>'},
    {name:'bim-and-coordination/building.ifc',content:'ISO-10303-21; synthetic omitted BIM'});
  return {files,drawingIndex,workspaceSHA256:'b'.repeat(64),projectKey:'synthetic-project-key',createdAt:'2026-12-08T16:00:00.000Z'};
}
function setDxfSize(input,index,size){
  const file=input.files.find(f=>f.name===input.drawingIndex[index].dxf),base=file.content,extra=size-enc.encode(base).length;
  assert.ok(extra>=5);file.content=base.replace('0\nEOF\n','999\n'+'x'.repeat(extra-5)+'\n0\nEOF\n');assert.equal(enc.encode(file.content).length,size);
}
async function verifyBatch(file,record,metadata){
  // This independent MIT reader validates the ZIP CRC and directory, in addition
  // to Node crypto checking each manifest SHA. The tested batches are <32 MiB.
  const members=await readBCFArchive(file.content),manifest=JSON.parse(dec.decode(members.get('manifest.json'))),index=JSON.parse(dec.decode(members.get('drawing-index.json')));
  assert.equal(manifest.format,'tensorarchitect-cad-conversion-batch');assert.equal(manifest.schemaVersion,1);assert.equal(manifest.sourceWorkspaceSHA256,metadata.workspaceSHA256);assert.equal(manifest.completeProductionDelivery,false);assert.equal(manifest.conversionPerformed,false);assert.equal(manifest.nativeInspectionPerformed,false);assert.equal(manifest.engineeringApproved,false);
  assert.equal(manifest.batchNumber,record.batchNumber);assert.equal(manifest.batchTotal,record.batchTotal);assert.equal(manifest.drawingCount,index.length);assert.equal(record.drawingCount,index.length);assert.equal(record.sha256,hash(file.content));assert.equal(record.bytes,file.content.length);assert.equal(record.manifestSHA256,hash(members.get('manifest.json')));assert.equal(record.drawingIndexSHA256,hash(members.get('drawing-index.json')));
  assert.equal(manifest.files.length,members.size-1);assert.equal(members.size,index.length*2+2);
  for(const m of manifest.files){assert.equal(m.bytes,members.get(m.name).length);assert.equal(m.sha256,hash(members.get(m.name)));}
  assert.deepEqual([...members.keys()].sort(),[...index.flatMap(s=>[s.dxf,s.svg]),'drawing-index.json','manifest.json'].sort());
  let dxfBytes=0;for(const sheet of index){const original=metadata.files.find(f=>f.name===sheet.dxf),svg=metadata.files.find(f=>f.name===sheet.svg);assert.deepEqual(members.get(sheet.dxf),bytes(original.content));assert.deepEqual(members.get(sheet.svg),bytes(svg.content));dxfBytes+=members.get(sheet.dxf).length;}
  assert.equal(manifest.dxfBytes,dxfBytes);assert.equal(record.dxfBytes,dxfBytes);assert.ok(index.length<=100);assert.ok(dxfBytes<=16*1024*1024);assert.ok(file.content.length<=64*1024*1024);
  return {manifest,index,members};
}

test('101 actually generated production sheets become 100 + 1 conversion batches with complete SHA membership',async()=>{
  const source=fixture(101),before=structuredClone(source),r=await createProductionCadBatches(source);
  assert.deepEqual(source,before);assert.equal(r.files.length,2);assert.deepEqual(r.index.batches.map(b=>b.drawingCount),[100,1]);assert.equal(r.index.sourceDrawingCount,101);assert.equal(r.index.packagedDrawingCount,101);assert.equal(r.index.unconvertibleDrawingCount,0);assert.equal(r.index.allSourceDrawingsAccountedFor,true);assert.equal(r.index.allSourceDrawingsPackaged,true);assert.equal(r.index.completeProductionDelivery,false);assert.deepEqual(r.issues,[]);
  assert.deepEqual(r.files.map(f=>f.name),['cad-batches/cad-batch-001.zip','cad-batches/cad-batch-002.zip']);
  const recovered=[];for(let i=0;i<r.files.length;i++){const batch=await verifyBatch(r.files[i],r.index.batches[i],source);recovered.push(...batch.index.map(s=>s.id));}
  assert.deepEqual(recovered,source.drawingIndex.map(s=>s.id));
});

test('real DXF data sizes drive grouping at exactly 16 MiB without reducing the 2 MiB file limit',async()=>{
  const source=fixture(9);for(let i=0;i<9;i++)setDxfSize(source,i,2*1024*1024);
  const r=await createProductionCadBatches(source);assert.deepEqual(r.index.batches.map(b=>b.drawingCount),[8,1]);assert.deepEqual(r.index.batches.map(b=>b.dxfBytes),[16*1024*1024,2*1024*1024]);assert.deepEqual(r.issues,[]);
  for(let i=0;i<r.files.length;i++)await verifyBatch(r.files[i],r.index.batches[i],source);
});

test('one oversize DXF produces an explicit accounted-for issue and preserves the original delivery',async()=>{
  const source=fixture(3);setDxfSize(source,1,2*1024*1024+1);const originals=source.files.map(f=>({name:f.name,sha256:hash(bytes(f.content))}));const r=await createProductionCadBatches(source);
  assert.equal(r.files.length,1);assert.equal(r.index.packagedDrawingCount,2);assert.equal(r.index.unconvertibleDrawingCount,1);assert.equal(r.index.allSourceDrawingsAccountedFor,true);assert.equal(r.index.allSourceDrawingsPackaged,false);assert.equal(r.issues[0].drawingId,source.drawingIndex[1].id);assert.equal(r.issues[0].code,'dxf-file-size');assert.equal(r.issues[0].sourceFilesPreserved,true);assert.equal(r.index.unconvertible[0].dxfBytes,2*1024*1024+1);assert.equal(r.index.unconvertible[0].dxfSHA256,hash(source.files.find(f=>f.name===source.drawingIndex[1].dxf).content));
  assert.deepEqual(source.files.map(f=>({name:f.name,sha256:hash(bytes(f.content))})),originals);const b=await verifyBatch(r.files[0],r.index.batches[0],source);assert.deepEqual(b.index.map(s=>s.id),[source.drawingIndex[0].id,source.drawingIndex[2].id]);
});

test('all oversized drawings return no fake convertible package and retain every issue',async()=>{
  const source=fixture(2);for(let i=0;i<2;i++)setDxfSize(source,i,2*1024*1024+1);const r=await createProductionCadBatches(source);assert.equal(r.files.length,0);assert.equal(r.index.batchCount,0);assert.equal(r.index.packagedDrawingCount,0);assert.equal(r.index.unconvertibleDrawingCount,2);assert.equal(r.issues.length,2);assert.equal(r.index.allSourceDrawingsAccountedFor,true);
});

test('large SVG previews also split packages at the unchanged 64 MiB native archive limit',async()=>{
  const source=fixture(2);
  for(const sheet of source.drawingIndex){const file=source.files.find(f=>f.name===sheet.svg),prefix=enc.encode(file.content.replace('</svg>\n','<!--')),suffix=enc.encode('--></svg>\n'),large=new Uint8Array(33*1024*1024);large.fill(120);large.set(prefix);large.set(suffix,large.length-suffix.length);file.content=large;}
  const r=await createProductionCadBatches(source);assert.equal(r.files.length,2);assert.deepEqual(r.index.batches.map(b=>b.drawingCount),[1,1]);assert.deepEqual(r.issues,[]);assert.ok(r.files.every(f=>f.content.length>33*1024*1024&&f.content.length<=64*1024*1024));for(let i=0;i<r.files.length;i++)assert.equal(r.index.batches[i].sha256,hash(r.files[i].content));
});

test('a single preview exceeding the archive bound is explicitly unconvertible without affecting other sheets',async()=>{
  const source=fixture(2),file=source.files.find(f=>f.name===source.drawingIndex[0].svg);file.content=new Uint8Array(64*1024*1024);
  const r=await createProductionCadBatches(source);assert.equal(r.files.length,1);assert.equal(r.index.packagedDrawingCount,1);assert.equal(r.index.unconvertibleDrawingCount,1);assert.equal(r.issues[0].code,'archive-bytes');assert.equal(r.index.unconvertible[0].svgBytes,64*1024*1024);assert.equal(file.content.length,64*1024*1024);
});

test('missing DXF, missing SVG, duplicate file paths and duplicate sheet IDs are rejected',async()=>{
  for(const mutate of [s=>s.files.splice(s.files.findIndex(f=>f.name===s.drawingIndex[0].dxf),1),s=>s.files.splice(s.files.findIndex(f=>f.name===s.drawingIndex[0].svg),1),s=>s.files.push({...s.files[0]}),s=>s.files.push({...s.files[0],name:s.files[0].name.toUpperCase()}),s=>s.drawingIndex[1].id=s.drawingIndex[0].id,s=>s.drawingIndex[1].dxf=s.drawingIndex[0].dxf]){
    const source=fixture(2);mutate(source);await assert.rejects(createProductionCadBatches(source));
  }
});

test('unindexed production drawings cannot silently disappear into omitted input files',async()=>{
  const source=fixture();source.files.push({name:'drawings/architecture/unindexed.dxf',content:source.files[0].content});await assert.rejects(createProductionCadBatches(source),/逐文件对应/);
});

test('a stale passed drawing index is rejected against the original production index member',async()=>{
  const source=fixture();source.drawingIndex[0].title='Stale index title';await assert.rejects(createProductionCadBatches(source),/不一致/);
});

test('partial CAD packages contain no task input, calculation-book or BIM file',async()=>{
  const source=fixture(),r=await createProductionCadBatches(source),{members}=await verifyBatch(r.files[0],r.index.batches[0],source);
  assert.ok(![...members.keys()].some(n=>n.startsWith('tasks/')||n.startsWith('bim-and-coordination/')));assert.equal(members.size,4);
  const changed=fixture();changed.drawingIndex[0].resolvedCalculation={secret:true};await assert.rejects(createProductionCadBatches(changed),/非图纸元数据/);
});

test('selected source bytes are snapshotted before asynchronous hashing',async()=>{
  const source=fixture();source.files[0].content=enc.encode(source.files[0].content);const original=source.files[0].content.slice(),pending=createProductionCadBatches(source);source.files[0].content.fill(0);
  const r=await pending,members=await readBCFArchive(r.files[0].content);assert.deepEqual(members.get(source.drawingIndex[0].dxf),original);assert.equal(JSON.parse(dec.decode(members.get('manifest.json'))).files.find(f=>f.name===source.drawingIndex[0].dxf).sha256,hash(original));
});

test('stored packages are deterministic for the same explicit metadata and bytes',async()=>{
  const source=fixture(2),a=await createProductionCadBatches(source),b=await createProductionCadBatches(source);assert.deepEqual(a.index,b.index);assert.deepEqual(a.files,b.files);
});

test('byte bounds are fixed and no caller can override native restrictions',async()=>{
  assert.equal(PRODUCTION_CAD_BATCH_LIMITS.drawingCount,100);assert.equal(PRODUCTION_CAD_BATCH_LIMITS.dxfBytes,16*1024*1024);assert.equal(PRODUCTION_CAD_BATCH_LIMITS.dxfFileBytes,2*1024*1024);assert.equal(PRODUCTION_CAD_BATCH_LIMITS.zipBytes,64*1024*1024);assert.equal(Object.isFrozen(PRODUCTION_CAD_BATCH_LIMITS),true);
  await assert.rejects(createProductionCadBatches({...fixture(),limits:{drawingCount:1000}}),/未知字段/);
});

test('empty drawing delivery has an explicit zero-batch index instead of a misleading empty ZIP',async()=>{
  const source=fixture(0),r=await createProductionCadBatches(source);assert.deepEqual(r.files,[]);assert.deepEqual(r.issues,[]);assert.equal(r.index.sourceDrawingCount,0);assert.equal(r.index.batchCount,0);assert.equal(r.index.allSourceDrawingsAccountedFor,true);assert.equal(r.index.completeProductionDelivery,false);
});

test('path traversal, unsafe archive paths, malformed hashes and getters are rejected',async()=>{
  const cases=[s=>s.drawingIndex[0].dxf='drawings/../x.dxf',s=>s.files[0].name='../x.dxf',s=>s.workspaceSHA256='bad',s=>s.projectKey=undefined,s=>s.createdAt='2026-02-30T12:00:00Z',s=>Object.defineProperty(s.files[0],'content',{get(){throw new Error('must not run');},enumerable:true})];
  for(const mutate of cases){const s=fixture();mutate(s);await assert.rejects(createProductionCadBatches(s));}
});
