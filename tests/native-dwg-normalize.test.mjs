import test from 'node:test';
import assert from 'node:assert/strict';
import {compareNativeDwgDXF,createNativeDwgExample,inspectNativeDwgDXF,nativeDwgDXFSections,nativeDwgGroupedRecords} from '../dist/core/native-dwg.js';
import {normalizeNativeDwgDXF,checkNativeDwgPreparedView} from '../dist/core/native-dwg-normalize.js';
import {createBimDemoProject} from '../dist/core/bim-model.js';
import {exportBimDrawingDXF} from '../dist/core/bim-drawings.js';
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

test('ALIGNED text is rejected before an unaccounted height scaling can occur',()=>{
 const source=decoder.decode(createNativeDwgExample().bytes).replace('7\nSTANDARD\n','7\nSTANDARD\n72\n3\n11\n1000\n21\n0\n31\n0\n');
 assert.throws(()=>normalizeNativeDwgDXF(source),/ALIGNED/);
});
test('a tapered polyline end is covered at both segment endpoints',()=>{
 const source=decoder.decode(createNativeDwgExample().bytes).replace('90\n4\n70\n1\n10\n10\n20\n80\n10\n60\n20\n80\n10\n60\n20\n110\n10\n10\n20\n110\n','90\n2\n70\n0\n10\n0\n20\n0\n40\n0\n41\n100\n10\n1000\n20\n1000\n');
 const r=normalizeNativeDwgDXF(source);assert.ok(r.preparation.bounds.max[0]>=1050);assert.ok(r.preparation.bounds.max[1]>=1050);
});

test('paper-space opening and stale HEADER object handles are rejected',()=>{
 const source=decoder.decode(createNativeDwgExample().bytes);
 for(const header of ['9\n$TILEMODE\n70\n0\n','9\n$CEPSNTYPE\n380\n3\n9\n$CPSNID\n390\nABCD\n','9\n$CMATERIAL\n347\nABCD\n']){
  assert.throws(()=>normalizeNativeDwgDXF(source.replace('0\nENDSEC\n',header+'0\nENDSEC\n')),/HEADER|TILEMODE/);
 }
});
test('saved-view inspection rejects a prepared file that opens empty paper space',()=>{
 const r=normalizeNativeDwgDXF(createNativeDwgExample().bytes),changed=decoder.decode(r.bytes).replace('$TILEMODE\n70\n1','$TILEMODE\n70\n0');
 assert.equal(checkNativeDwgPreparedView(changed,r.preparation).find(c=>c.name==='opensModelSpace').passed,false);
});

test('the normal BIM drawing export retains per-entity references, linetype and decimal precision',()=>{
 const project=createBimDemoProject();
 const drawing=exportBimDrawingDXF(project,{kind:'section',levelId:project.levels[0].id,axis:'x'});
 const original=inspectNativeDwgDXF(drawing),normalized=normalizeNativeDwgDXF(drawing);
 assert.ok(original.records.length>10&&original.records.every(r=>r.bimProperties.some(v=>v.startsWith('objectId='))));
 assert.ok(original.linetypes.find(l=>l.name==='DASHED').pattern.some(([code,v])=>code===49&&v<0));
 assert.equal(original.lengthPrecision,3);assert.ok(normalized.comparison.passed);
 assert.ok(checkNativeDwgPreparedView(normalized.bytes,normalized.preparation).every(c=>c.passed));
 const modified=decoder.decode(normalized.bytes).replace(/1000\nobjectId=[^\n]+/,'1000\nobjectId=different-object');
 assert.equal(compareNativeDwgDXF(original,inspectNativeDwgDXF(modified,{readback:true})).passed,false);
});
test('BIM layout templates only remap empty spaces and reject unknown extension data',()=>{
 const project=createBimDemoProject(),drawing=exportBimDrawingDXF(project,{kind:'plan',levelId:project.levels[0].id});
 const variants=[
  drawing.replace('0\nENDBLK\n','0\nLINE\n8\n0\n0\nENDBLK\n'),
  drawing.replace('2\n*Model_Space\n70\n0\n10','2\n*Model_Space\n70\n4\n10'),
  drawing.replace('330\n10\n100\nAcDbEntity\n8\nTA_','330\n11\n100\nAcDbEntity\n8\nTA_'),
  drawing.replace('1001\nTA_BIM\n','1001\nOTHER_APP\n'),
  drawing.replace('1000\nobjectId=','1040\n4\n1000\nobjectId='),
  drawing.replace('49\n150\n74\n0','49\n150\n74\n2'),
 ];
 for(const v of variants){assert.notEqual(v,drawing);assert.throws(()=>normalizeNativeDwgDXF(v));}
});
