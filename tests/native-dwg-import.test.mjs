import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createDesignArchive} from '../dist/core/bim-exchange.js';
import {createProductionDelivery} from '../dist/core/design-production.js';
import {createNativeDwgExample,nativeDwgSHA256} from '../dist/core/native-dwg.js';
import {readNativeDwgStoredZip,importNativeDwgProductionZip} from '../dist/core/native-dwg-import.js';
import {createNativeDwgArchive} from '../dist/core/native-dwg-archive.js';
const enc=new TextEncoder();
async function fixture({name='drawings/general/example.dxf',mutateManifest=x=>x,extra=[]}={}){
 const files=[{name,content:createNativeDwgExample().bytes},{name:'drawing-index.json',content:JSON.stringify([{dxf:name}])},...extra];
 const records=[];for(const f of files){const b=typeof f.content==='string'?enc.encode(f.content):f.content;records.push({name:f.name,bytes:b.length,sha256:await nativeDwgSHA256(b)});}
 const manifest=mutateManifest({format:'tensorarchitect-production-delivery',schemaVersion:1,drawingCount:1,files:records});
 return createDesignArchive([...files,{name:'manifest.json',content:JSON.stringify(manifest)}]);
}
const central=bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(bytes.length-6,true);
test('production ZIP intake selects indexed drawing and preserves original path and hash',async()=>{
 const bytes=await fixture(),value=await importNativeDwgProductionZip(bytes,{name:'sample.zip'});
 assert.equal(value.files.length,1);assert.equal(value.files[0].originalPath,'drawings/general/example.dxf');
 assert.equal(value.files[0].sourceSHA256,await nativeDwgSHA256(createNativeDwgExample().bytes));
 assert.equal(value.sourceArchive.sha256,await nativeDwgSHA256(bytes));assert.equal(value.sourceArchive.verifiedManifestFiles,2);
});
test('current public production ZIP imports every one of its 58 indexed drawings',async()=>{
 const workspace=JSON.parse(fs.readFileSync(new URL('../examples/design-production-workspace.json',import.meta.url),'utf8'));
 const delivery=await createProductionDelivery(workspace,{createdAt:'2026-12-08T00:00:00Z'});
 const value=await importNativeDwgProductionZip(delivery.bytes);
 assert.equal(value.files.length,58);assert.equal(value.sourceArchive.selectedProductionDrawings,58);
 assert.equal(new Set(value.files.map(x=>x.originalPath)).size,58);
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
