import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeDwgExample,inspectNativeDwgDXF,nativeDwgDXFSections,nativeDwgGroupedRecords} from '../dist/core/native-dwg.js';
import {normalizeNativeDwgDXF,checkNativeDwgPreparedView} from '../dist/core/native-dwg-normalize.js';
const decoder=new TextDecoder();
test('normalization preserves all four entity semantics and creates finite saved views',()=>{
 const source=createNativeDwgExample(),before=source.bytes.slice(),r=normalizeNativeDwgDXF(source.bytes);
 assert.deepEqual(source.bytes,before);assert.equal(r.comparison.checks.length,13);assert.ok(r.comparison.checks.every(c=>c.passed));
 assert.ok(checkNativeDwgPreparedView(r.bytes,r.preparation).every(c=>c.passed));
 assert.equal(inspectNativeDwgDXF(r.bytes,{readback:true}).texts[0],'DWG 合成验证 0123');
 assert.ok(decoder.decode(r.bytes).includes('AC1021'));
});
test('normalization bytes are deterministic and source handles never collide in prepared data',()=>{
 const source=createNativeDwgExample().bytes,a=normalizeNativeDwgDXF(source),b=normalizeNativeDwgDXF(source);
 assert.deepEqual(a.bytes,b.bytes);const sections=nativeDwgDXFSections(a.bytes,{readback:true});
 const handles=[...sections.values()].flat().filter(([c])=>c===5||c===105).map(([,v])=>v.toUpperCase());
 assert.equal(new Set(handles).size,handles.length);
});
test('new layer defaults are explicit rather than becoming zero DWG lineweight',()=>{
 const r=normalizeNativeDwgDXF(createNativeDwgExample().bytes),sections=nativeDwgDXFSections(r.bytes,{readback:true});
 const layer=nativeDwgGroupedRecords(sections.get('TABLES')).find(r=>r.type==='LAYER'&&r.pairs.some(([c,v])=>c===2&&v==='TA_EXAMPLE'));
 assert.equal(layer.pairs.find(([c])=>c===370)[1],'-3');assert.equal(layer.pairs.find(([c])=>c===290)[1],'1');
});
test('unsupported 3D, extrusion, custom table and extended style are rejected before conversion',()=>{
 const source=decoder.decode(createNativeDwgExample().bytes);
 const variants=[source.replace('30\n0\n11\n100','30\n1\n11\n100'),source.replace('40\n12.5\n','40\n12.5\n210\n1\n220\n0\n230\n0\n'),source.replace('2\nLTYPE\n','2\nCUSTOM\n'),source.replace('3\nArial.ttf\n','3\nArial.ttf\n1001\nPRIVATE\n')];
 for(const data of variants)assert.throws(()=>normalizeNativeDwgDXF(data));
});
test('a damaged table count is rejected instead of dropping records',()=>{
 const source=decoder.decode(createNativeDwgExample().bytes).replace('5\nA0\n70\n1','5\nA0\n70\n2');assert.throws(()=>normalizeNativeDwgDXF(source),/数量/);
});
test('valid DXF comments do not become geometry or cause a false malformed-file rejection',()=>{
 const source=createNativeDwgExample(),r=normalizeNativeDwgDXF('999\nA legal DXF comment\n'+decoder.decode(source.bytes));assert.equal(r.comparison.passed,true);
});
test('corrupt extents and saved viewport are rejected by actual-view checks',()=>{
 const r=normalizeNativeDwgDXF(createNativeDwgExample().bytes),text=decoder.decode(r.bytes);
 const corrupt=text.replace(/\$EXTMAX\n10\n[^\n]+/, '$EXTMAX\n10\n-1000');
 assert.equal(checkNativeDwgPreparedView(corrupt,r.preparation).find(c=>c.name==='headerExtentsCoverPreparedBounds').passed,false);
});
