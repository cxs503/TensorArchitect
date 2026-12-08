import test from 'node:test';
import assert from 'node:assert/strict';
import {NATIVE_DWG_LIMITS,inspectNativeDwgDXF,compareNativeDwgDXF,createNativeDwgExample,nativeDwgName,nativeDwgSHA256} from '../dist/core/native-dwg.js';
import {convertNativeDwgFile} from '../dist/native-dwg-client.js';
import {createNativeDwgArchive} from '../dist/core/native-dwg-archive.js';
const decode=b=>new TextDecoder().decode(b);
test('independent DXF inspection covers four actual entity types and Unicode text',()=>{
 const r=inspectNativeDwgDXF(createNativeDwgExample().bytes);
 assert.equal(r.entityCount,4);assert.deepEqual(r.entityCounts,{CIRCLE:1,LINE:1,LWPOLYLINE:1,TEXT:1});
 assert.equal(r.texts[0],'DWG 合成验证 0123');assert.equal(r.records.find(e=>e.type==='CIRCLE').radius,12.5);
 assert.deepEqual(r.records.find(e=>e.type==='LWPOLYLINE').points,[[10,80,0,0,0],[60,80,0,0,0],[60,110,0,0,0],[10,110,0,0,0]]);
});
test('different coordinates fail semantic comparison even when entity counts match',()=>{
 const d=decode(createNativeDwgExample().bytes),a=inspectNativeDwgDXF(d),b=inspectNativeDwgDXF(d.replace('40\n12.5\n','40\n12.75\n'));
 const r=compareNativeDwgDXF(a,b);assert.equal(r.passed,false);assert.equal(r.checks.find(x=>x.name==='records').passed,false);
});
test('units, finite coordinates, extension sections and unsupported entities fail closed',()=>{
 const d=decode(createNativeDwgExample().bytes);
 for(const changed of [d.replace('$INSUNITS\n70\n4','$INSUNITS\n70\n6'),d.replace('40\n12.5\n','40\nNaN\n'),d.replace('0\nCIRCLE\n','0\nARC\n'),d.replace('0\nEOF\n','0\nSECTION\n2\nOBJECTS\n0\nDICTIONARY\n0\nENDSEC\n0\nEOF\n')])assert.throws(()=>inspectNativeDwgDXF(changed));
});
test('duplicate single-valued attributes and unexpected entity data are rejected',()=>{
 const d=decode(createNativeDwgExample().bytes);
 assert.throws(()=>inspectNativeDwgDXF(d.replace('40\n12.5\n','40\n12.5\n40\n12.5\n')));
 assert.throws(()=>inspectNativeDwgDXF(d.replace('40\n12.5\n','40\n12.5\n1001\nPRIVATE\n')));
});
test('unsafe names and excessive file bytes are rejected',()=>{
 for(const name of ['../bad.dxf','CON.dxf',' bad.dxf','a.dwg','a/b.dxf'])assert.throws(()=>nativeDwgName(name));
 assert.throws(()=>inspectNativeDwgDXF(new Uint8Array(NATIVE_DWG_LIMITS.fileBytes+1)));
});
test('independent hash uses actual bytes',async()=>assert.equal(await nativeDwgSHA256('abc'),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
test('an already cancelled operation creates no worker',async()=>{
 const controller=new AbortController();controller.abort();let created=0;
 await assert.rejects(convertNativeDwgFile(createNativeDwgExample(),{signal:controller.signal,WorkerClass:class{constructor(){created++;}}}),{name:'AbortError'});assert.equal(created,0);
});
test('a timeout terminates the worker and rejects instead of returning a result',async()=>{
 let terminated=0;
 await assert.rejects(convertNativeDwgFile(createNativeDwgExample(),{timeoutMs:1,WorkerClass:class{postMessage(){}terminate(){terminated++;}}}),/已终止/);
 assert.equal(terminated,1);
});
test('unverified native outputs cannot enter the ZIP',async()=>{
 await assert.rejects(createNativeDwgArchive([{name:'a.dxf',dwg:new TextEncoder().encode('AC1032'),report:{comparison:{passed:false}}}]));
});
