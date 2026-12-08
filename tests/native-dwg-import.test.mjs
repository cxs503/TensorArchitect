import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createDesignArchive} from '../dist/core/bim-exchange.js';
import {createProductionDelivery} from '../dist/core/design-production.js';
import {createProductionSheets,productionSheetFiles} from '../dist/core/production-drawings.js';
import {createProductionCadBatches} from '../dist/core/production-cad-batches.js';
import {createNativeDwgExample,nativeDwgSHA256,NATIVE_DWG_LIMITS} from '../dist/core/native-dwg.js';
import {readNativeDwgStoredZip,importNativeDwgProductionZip,NATIVE_DWG_ZIP_MAX_BYTES} from '../dist/core/native-dwg-import.js';
import {createNativeDwgArchive} from '../dist/core/native-dwg-archive.js';
const enc=new TextEncoder();
async function fixture({name='drawings/general/example.dxf',mutateManifest=x=>x,extra=[]}={}){
 const files=[{name,content:createNativeDwgExample().bytes},{name:'drawing-index.json',content:JSON.stringify([{dxf:name}])},...extra];
 const records=[];for(const f of files){const b=typeof f.content==='string'?enc.encode(f.content):f.content;records.push({name:f.name,bytes:b.length,sha256:await nativeDwgSHA256(b)});}
 const manifest=mutateManifest({format:'tensorarchitect-production-delivery',schemaVersion:1,drawingCount:1,files:records});
 return createDesignArchive([...files,{name:'manifest.json',content:JSON.stringify(manifest)}]);
}
const central=bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(bytes.length-6,true);
function batchSource(count=2){
 const sheets=[];
 for(let i=0;i<count;i++)sheets.push(...createProductionSheets({tables:[{id:'schedule',title:'Synthetic importer verification',columns:[{key:'value',label:'Value',unit:'m'}],rows:[{value:i+1}]}]},{projectName:'Synthetic batch verification',discipline:'architecture',taskId:'import-'+String(i+1).padStart(3,'0'),revision:1,inputSHA256:'a'.repeat(64)}));
 const files=productionSheetFiles(sheets,'drawings/architecture'),drawingIndex=sheets.map(s=>{const {primitives,...metadata}=s;return {...metadata,dxf:'drawings/architecture/'+s.id+'.dxf',svg:'drawings/architecture/'+s.id+'.svg',primitiveCount:primitives.length};});
 files.push({name:'drawing-index.json',content:JSON.stringify(drawingIndex)});
 return {files,drawingIndex,workspaceSHA256:'b'.repeat(64),projectKey:'synthetic-project',createdAt:'2026-12-08T16:00:00.000Z'};
}
function padDXF(content,size){const base=typeof content==='string'?content:new TextDecoder().decode(content),extra=size-enc.encode(base).length;assert.ok(extra>=5);const padded=base.replace('0\nEOF\n','999\n'+'x'.repeat(extra-5)+'\n0\nEOF\n');assert.equal(enc.encode(padded).length,size);return enc.encode(padded);}
async function repackageBatch(bytes,{edit=()=>{},mutateManifest=()=>{}}={}){
 const records=readNativeDwgStoredZip(bytes),manifest=JSON.parse(new TextDecoder().decode(records.get('manifest.json').bytes)),members=new Map([...records].filter(([name])=>name!=='manifest.json').map(([name,record])=>[name,record.bytes]));
 edit(members,manifest);manifest.files=[];
 for(const [name,content]of members)manifest.files.push({name,mime:name.endsWith('.dxf')?'application/dxf':name.endsWith('.svg')?'image/svg+xml':'application/json',bytes:content.length,sha256:await nativeDwgSHA256(content)});
 mutateManifest(manifest);return createDesignArchive([...members].map(([name,content])=>({name,content})).concat({name:'manifest.json',content:JSON.stringify(manifest)}));
}
function editBatchIndex(members,change){const index=JSON.parse(new TextDecoder().decode(members.get('drawing-index.json')));change(index);members.set('drawing-index.json',enc.encode(JSON.stringify(index)));}
test('production ZIP intake selects indexed drawing and preserves original path and hash',async()=>{
 const bytes=await fixture(),value=await importNativeDwgProductionZip(bytes,{name:'sample.zip'});
 assert.equal(value.files.length,1);assert.equal(value.files[0].originalPath,'drawings/general/example.dxf');
 assert.equal(value.files[0].sourceSHA256,await nativeDwgSHA256(createNativeDwgExample().bytes));
 assert.equal(value.sourceArchive.sha256,await nativeDwgSHA256(bytes));assert.equal(value.sourceArchive.verifiedManifestFiles,2);
});
test('current public production delivery imports every indexed drawing through its actual CAD batches',async t=>{
 const workspace=JSON.parse(fs.readFileSync(new URL('../examples/design-production-workspace.json',import.meta.url),'utf8'));
 const delivery=await createProductionDelivery(workspace,{createdAt:'2026-12-08T00:00:00Z'});
 const expected=delivery.sheets.map(s=>s.dxf),selected=[];assert.ok(expected.length>NATIVE_DWG_LIMITS.batchFiles,'the public fixture must exercise the multi-batch route');
 const batchIndex=JSON.parse(delivery.files.find(f=>f.name==='cad-batches/index.json').content);
 assert.equal(batchIndex.sourceDrawingCount,expected.length);assert.equal(batchIndex.packagedDrawingCount,expected.length);assert.equal(batchIndex.unconvertibleDrawingCount,0);
 for(const batch of batchIndex.batches){
  const file=delivery.files.find(f=>f.name===batch.name);assert.ok(file);assert.equal(await nativeDwgSHA256(file.content),batch.sha256);
  const value=await importNativeDwgProductionZip(file.content,{name:batch.name});
  assert.equal(value.files.length,batch.drawingCount);assert.equal(value.sourceArchive.selectedProductionDrawings,batch.drawingCount);assert.equal(value.sourceArchive.batchNumber,batch.batchNumber);assert.equal(value.sourceArchive.batchTotal,batchIndex.batchCount);assert.equal(value.sourceArchive.completeProductionDelivery,false);
  assert.deepEqual(value.files.map(f=>f.originalPath),batch.dxfPaths);for(const f of value.files){assert.ok(f.inspection.entityCount>0);assert.equal(f.sourceSHA256,await nativeDwgSHA256(f.bytes));}selected.push(...value.files.map(f=>f.originalPath));
 }
 assert.deepEqual(selected,expected);assert.equal(new Set(selected).size,expected.length);
 await assert.rejects(importNativeDwgProductionZip(delivery.bytes),/100 张/);
 t.diagnostic('Actual public sheets '+expected.length+'; accepted batches '+batchIndex.batches.map(b=>b.drawingCount).join(' + '));
});
test('101 generated sheets pass the real importer as 100 + 1 while their unsplit full archive is rejected',async()=>{
 const source=batchSource(101),batches=await createProductionCadBatches(source),selected=[];assert.deepEqual(batches.index.batches.map(b=>b.drawingCount),[100,1]);
 for(const [i,batch]of batches.files.entries()){
  const result=await importNativeDwgProductionZip(batch.content),record=batches.index.batches[i];
  assert.equal(result.sourceArchive.sha256,record.sha256);assert.equal(result.sourceArchive.manifestSHA256,record.manifestSHA256);assert.equal(result.sourceArchive.selectedDrawingIndexSHA256,record.drawingIndexSHA256);assert.equal(result.sourceArchive.verifiedManifestFiles,record.drawingCount*2+1);assert.equal(result.sourceArchive.selectedDxfBytes,record.dxfBytes);
  assert.equal(result.sourceArchive.workspaceSHA256,source.workspaceSHA256);assert.equal(result.sourceArchive.sourceWorkspaceSHA256,source.workspaceSHA256);assert.equal(result.sourceArchive.sourceWorkspaceSHA256Verified,false);assert.equal(result.sourceArchive.sourceDrawingIndexSHA256,batches.index.sourceDrawingIndexSHA256);assert.equal(result.sourceArchive.sourceDrawingIndexSHA256Verified,false);assert.equal(result.sourceArchive.verifiedScope,'selected-cad-batch-members');assert.equal(result.sourceArchive.sourceDrawingCount,101);assert.equal(result.sourceArchive.excludedBimReferenceDxf,0);selected.push(...result.files.map(f=>f.originalPath));
 }
 assert.deepEqual(selected,source.drawingIndex.map(s=>s.dxf));
 const full=await repackageBatch(batches.files[0].content,{edit(members){for(const file of source.files)members.set(file.name,typeof file.content==='string'?enc.encode(file.content):file.content);},mutateManifest(m){m.format='tensorarchitect-production-delivery';m.drawingCount=101;}});
 await assert.rejects(importNativeDwgProductionZip(full),/100 张/);
});
test('batch origin declarations and false execution flags are required and do not certify the full source',async()=>{
 const source=batchSource(1),batch=(await createProductionCadBatches(source)).files[0].content;
 const edits=[...['completeProductionDelivery','nativeInspectionPerformed','conversionPerformed','engineeringApproved','readyForConstruction'].flatMap(key=>[m=>m[key]=true,m=>delete m[key]]),...['sourceWorkspaceSHA256','sourceDrawingIndexSHA256'].flatMap(key=>[m=>m[key]='bad',m=>delete m[key]]),m=>m.batchNumber=0,m=>m.batchNumber=2,m=>m.batchTotal='1',m=>m.batchTotal=601,m=>m.sourceDrawingCount=0,m=>m.sourceDrawingCount=601,m=>m.sourceDrawingCount=1.5,m=>{m.batchTotal=2;m.sourceDrawingCount=1;},m=>m.projectKey=undefined,m=>m.projectKey={},m=>m.createdAt='2026-12-08T00:00:00',m=>m.createdAt='2026-02-30T00:00:00Z',m=>m.extraModel={nodes:[1]}];
 for(const edit of edits)await assert.rejects(importNativeDwgProductionZip(await repackageBatch(batch,{mutateManifest:edit})),/CAD 分包/);
 // A syntactically valid, changed source digest is only declared: the complete
 // source is deliberately absent, so the importer must not claim to verify it.
 const changed=await repackageBatch(batch,{mutateManifest:m=>{m.sourceDrawingIndexSHA256='c'.repeat(64);m.sourceWorkspaceSHA256='d'.repeat(64);}}),r=await importNativeDwgProductionZip(changed);
 assert.equal(r.sourceArchive.sourceDrawingIndexSHA256,'c'.repeat(64));assert.equal(r.sourceArchive.sourceDrawingIndexSHA256Verified,false);assert.equal(r.sourceArchive.sourceWorkspaceSHA256Verified,false);assert.equal(r.sourceArchive.completeProductionDelivery,false);
});
test('batch selected counts and actual DXF byte sum must match the verified members',async()=>{
 const batch=(await createProductionCadBatches(batchSource(2))).files[0].content;
 for(const edit of [m=>m.drawingCount=1,m=>m.drawingCount=3,m=>m.dxfBytes++,m=>m.dxfBytes='1',m=>m.sourceDrawingCount=1])await assert.rejects(importNativeDwgProductionZip(await repackageBatch(batch,{mutateManifest:edit})),/图纸|DXF|分包/);
});
test('batch SVG membership, unique IDs, source-only files and minimal drawing metadata are enforced',async()=>{
 const source=batchSource(2),batch=(await createProductionCadBatches(source)).files[0].content;
 const mutations=[members=>members.delete(source.drawingIndex[0].svg),members=>members.set(source.drawingIndex[0].svg,new Uint8Array()),members=>members.delete(source.drawingIndex[0].dxf),members=>editBatchIndex(members,i=>i[1].id=i[0].id.toUpperCase()),members=>editBatchIndex(members,i=>i[1].dxf=i[0].dxf),members=>editBatchIndex(members,i=>i[0].svg=i[1].svg),members=>editBatchIndex(members,i=>i[0].resolvedCalculation={private:true}),members=>members.set('tasks/private-input.json',enc.encode('{}')),members=>members.set('bim-and-coordination/reference.dxf',createNativeDwgExample().bytes),members=>members.set('drawings/architecture/hidden.svg',enc.encode('<svg/>'))];
 for(const edit of mutations)await assert.rejects(importNativeDwgProductionZip(await repackageBatch(batch,{edit})),/CAD 分包|缺失|重复/);
});
test('batch CRC, SHA, duplicate manifest member and indexed DXF semantics remain strict',async()=>{
 const source=batchSource(1),batch=(await createProductionCadBatches(source)).files[0].content,changed=batch.slice(),view=new DataView(changed.buffer),start=30+view.getUint16(26,true)+view.getUint16(28,true);changed[start]^=1;
 await assert.rejects(importNativeDwgProductionZip(changed),/CRC/);
 await assert.rejects(importNativeDwgProductionZip(await repackageBatch(batch,{mutateManifest:m=>m.files[0].sha256='0'.repeat(64)})),/摘要/);
 await assert.rejects(importNativeDwgProductionZip(await repackageBatch(batch,{mutateManifest:m=>m.files[1]=m.files[0]})),/重复/);
 await assert.rejects(importNativeDwgProductionZip(await repackageBatch(batch,{edit(members,m){members.set(source.drawingIndex[0].dxf,enc.encode('invalid DXF'));m.dxfBytes=11;}})),/DXF/);
});
test('exact 2 MiB DXFs and 16 MiB batches import while larger file, total and archive boundaries fail',async()=>{
 const source=batchSource(9);for(const sheet of source.drawingIndex){const f=source.files.find(f=>f.name===sheet.dxf);f.content=padDXF(f.content,NATIVE_DWG_LIMITS.fileBytes);}
 const batches=await createProductionCadBatches(source);assert.deepEqual(batches.index.batches.map(b=>b.drawingCount),[8,1]);
 for(const [i,file]of batches.files.entries()){const r=await importNativeDwgProductionZip(file.content);assert.equal(r.sourceArchive.selectedDxfBytes,batches.index.batches[i].dxfBytes);assert.ok(r.files.every(f=>f.bytes.length===NATIVE_DWG_LIMITS.fileBytes));}
 const extra=source.files.find(f=>f.name===source.drawingIndex[8].dxf);
 await assert.rejects(importNativeDwgProductionZip(await repackageBatch(batches.files[1].content,{edit(members,m){members.set(extra.name,padDXF(extra.content,NATIVE_DWG_LIMITS.fileBytes+5));m.dxfBytes=NATIVE_DWG_LIMITS.fileBytes+5;}})),/大小限制/);
 await assert.rejects(importNativeDwgProductionZip(await repackageBatch(batches.files[0].content,{mutateManifest:m=>m.dxfBytes=NATIVE_DWG_LIMITS.batchBytes+1})),/16 MiB/);
 await assert.rejects(importNativeDwgProductionZip(await repackageBatch(batches.files[0].content,{edit(members,m){const row=source.drawingIndex[8];for(const path of [row.dxf,row.svg]){const file=source.files.find(f=>f.name===path);members.set(path,typeof file.content==='string'?enc.encode(file.content):file.content);}editBatchIndex(members,index=>index.push(row));m.drawingCount=9;m.batchTotal=1;m.dxfBytes=NATIVE_DWG_LIMITS.batchBytes;}})),/16 MiB/);
 await assert.rejects(importNativeDwgProductionZip(new Uint8Array(NATIVE_DWG_ZIP_MAX_BYTES+1)),/64 MiB/);
});
test('imported archive and selected DXFs are snapshotted before asynchronous digest validation',async()=>{
 const source=batchSource(1),batch=(await createProductionCadBatches(source)).files[0].content,original=batch.slice(),pending=importNativeDwgProductionZip(batch);batch.fill(0);
 const value=await pending,expected=source.files.find(f=>f.name===source.drawingIndex[0].dxf);assert.equal(value.sourceArchive.sha256,await nativeDwgSHA256(original));assert.equal(value.files[0].sourceSHA256,await nativeDwgSHA256(expected.content));assert.deepEqual(value.files[0].bytes,enc.encode(expected.content));
});
test('central encryption, descriptor and disk-start conflicts are rejected',async()=>{
 const source=await fixture();
 for(const [offset,value]of [[8,1],[8,8],[34,1]]){const changed=source.slice(),v=new DataView(changed.buffer);v.setUint16(central(changed)+offset,value,true);assert.throws(()=>readNativeDwgStoredZip(changed),/中央目录/);}
});
test('truncated ZIP and changed CRC fail before manifest is trusted',async()=>{
 const source=await fixture();assert.throws(()=>readNativeDwgStoredZip(source.slice(0,-1)));
 const changed=source.slice(),v=new DataView(changed.buffer),start=30+v.getUint16(26,true)+v.getUint16(28,true);changed[start]^=1;assert.throws(()=>readNativeDwgStoredZip(changed),/CRC/);
});
test('a duplicate manifest member cannot hide an omitted member',async()=>{
 const bytes=await fixture({mutateManifest:m=>({...m,files:[m.files[0],m.files[0]]})});
 await assert.rejects(importNativeDwgProductionZip(bytes),/重复/);
});
test('a corrupt manifest digest is rejected even when ZIP CRC remains correct',async()=>{
 const bytes=await fixture({mutateManifest:m=>({...m,files:m.files.map((x,i)=>i?x:{...x,sha256:'0'.repeat(64)})})});
 await assert.rejects(importNativeDwgProductionZip(bytes),/摘要/);
});
test('unindexed production drawings are not silently excluded',async()=>{
 const bytes=await fixture({extra:[{name:'drawings/hidden.dxf',content:createNativeDwgExample().bytes}]});
 await assert.rejects(importNativeDwgProductionZip(bytes),/完整对应/);
});
test('path traversal and case-fold duplicate members are rejected',async()=>{
 const bytes=await fixture({name:'drawings/xx/example.dxf'}),needle=enc.encode('drawings/xx/example.dxf'),replacement=enc.encode('drawings/../example.dxf');
 for(let i=0;i<=bytes.length-needle.length;i++)if(needle.every((b,j)=>bytes[i+j]===b))bytes.set(replacement,i);
 await assert.rejects(importNativeDwgProductionZip(bytes),/不安全路径/);
 const duplicate=createDesignArchive([{name:'A.txt',content:'one'},{name:'a.txt',content:'two'}]);assert.throws(()=>readNativeDwgStoredZip(duplicate),/重复/);
});
test('import validates the final prefixed filename before accepting a batch',async()=>{
 const bytes=await fixture({name:'drawings/'+('a'.repeat(176))+'.dxf'});
 await assert.rejects(importNativeDwgProductionZip(bytes),/文件名/);
});
test('a fully failed or cancelled batch can export its complete report without a DWG',async()=>{
 const failures=[{name:'a.dxf',originalPath:'drawings/a.dxf',status:'failed',message:'readback rejected'},{name:'b.dxf',originalPath:'drawings/b.dxf',status:'not-executed',message:'cancelled'}];
 const archive=await createNativeDwgArchive([],{failures,cancelled:true,sourceArchive:{selectedProductionDrawings:2},createdAt:'2026-12-08T00:00:00Z'});
 const members=readNativeDwgStoredZip(archive.bytes);assert.deepEqual([...members.keys()],['manifest.json']);
 const manifest=JSON.parse(new TextDecoder().decode(members.get('manifest.json').bytes));
 assert.equal(manifest.converted,0);assert.equal(manifest.failed.length,2);assert.equal(manifest.files.length,0);assert.equal(manifest.cancelled,true);
});
test('result manifest refuses omission of any indexed production drawing',async()=>{
 await assert.rejects(createNativeDwgArchive([],{failures:[{name:'a.dxf',message:'failed'}],sourceArchive:{selectedProductionDrawings:2}}),/缺少/);
});
