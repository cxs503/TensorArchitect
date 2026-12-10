/** Usage: node verify.mjs REPOSITORY PINNED_RUNTIME_ZIP OUTPUT BEFORE_ZIP AFTER_ZIP */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const [repo,pinned,out,...packages]=process.argv.slice(2).map(p=>path.resolve(p));
assert.equal(packages.length,2);fs.mkdirSync(out,{recursive:true});
const digest=b=>createHash('sha256').update(b).digest('hex');
const pin=JSON.parse(fs.readFileSync(path.join(repo,'native/native-dwg-runtime.json')));
assert.equal(digest(fs.readFileSync(pinned)),pin.sha256);
const python=process.env.CODEX_PRIMARY_RUNTIME_PYTHON||'python3';
const py=(s,...args)=>execFileSync(python,['-c',s,...args],{encoding:'utf8',maxBuffer:16*1024*1024});
py(`
import json, sys, pathlib, zipfile, hashlib
from xml.etree import ElementTree as ET
pinned,repo,out,*packages=map(pathlib.Path,sys.argv[1:]);pin=json.loads((repo/'native/native-dwg-runtime.json').read_text())
with zipfile.ZipFile(pinned) as z:
  assert len(z.namelist())==len(pin['files'])
  for r in pin['files']:
    b=z.read(r['name']);assert len(b)==r['bytes'] and hashlib.sha256(b).hexdigest()==r['sha256']
    if r['name'].endswith(('.js','.wasm')):(out/r['name']).write_bytes(b)
(out/'package.json').write_text('{"type":"module"}')
for i,p in enumerate(packages):
  with zipfile.ZipFile(p) as z:
    assert z.testzip() is None
    index=json.loads(z.read('cad-batches/index.json'));drawings=json.loads(z.read('drawing-index.json'))
    assert index['batchCount']==1 and index['unconvertibleDrawingCount']==0
    batch,=index['batches'];raw=z.read(batch['name']);assert hashlib.sha256(raw).hexdigest()==batch['sha256']
    (out/f'{i}.batch.zip').write_bytes(raw)
    rows=[]
    for j,n in enumerate(batch['dxfPaths']):
      d=next(x for x in drawings if x['dxf']==n)
      svg=ET.fromstring(z.read(d['svg']))
      texts=[el.text or '' for el in svg.iter('{http://www.w3.org/2000/svg}text')]
      assert any(any('一'<=c<='鿿' for c in t) for t in texts)
      b=z.read(n);(out/f'{i}-{j}.src.dxf').write_bytes(b)
      rows.append({'path':n,'texts':texts,'sha256':hashlib.sha256(b).hexdigest()})
    (out/f'{i}.sources.json').write_text(json.dumps(rows,ensure_ascii=False))
`,pinned,repo,out,...packages);
const load=s=>import(pathToFileURL(path.join(repo,'dist/core',s)).href);
const {importNativeDwgProductionZip}=await load('native-dwg-import.js');
const {normalizeNativeDwgDXF,checkNativeDwgPreparedView}=await load('native-dwg-normalize.js');
const {inspectNativeDwgDXF,compareNativeDwgDXF}=await load('native-dwg.js');
const create=(await import(pathToFileURL(path.join(out,'native-dwg-engine.js')).href)).default;
const module=await create({wasmBinary:fs.readFileSync(path.join(out,'native-dwg-engine.wasm')),print:()=>{},printErr:()=>{}});
assert.equal(module._ta_engine_version(),15);assert.equal(module._ta_critical_error(),128);
const report={status:'running',scope:'public synthetic gravity drainage variant; actual model and task stage outputs, no receiving sign-off',engine:'LibreDWG 0.15 WASM',enginePackageSHA256:pin.sha256,engineSourceCommit:pin.sourceCommit,packages:[]};
for(const [i,p] of packages.entries()){
 const sourceZipSHA=digest(fs.readFileSync(p));const batch=fs.readFileSync(path.join(out,i+'.batch.zip'));
 const pack={stage:i?'after-change':'before-change',sourceZipSHA256:sourceZipSHA,sourceBatchSHA256:digest(batch),drawings:[]};
 const names=JSON.parse(fs.readFileSync(path.join(out,i+'.sources.json'))),imported=await importNativeDwgProductionZip(batch,{name:'cad-batch-001.zip'});
 assert.equal(imported.files.length,names.length);
 for(const [j,file] of imported.files.entries()){
  const expected=names[j];assert.equal(expected.path,file.originalPath);assert.equal(digest(file.bytes),expected.sha256);const normalized=normalizeNativeDwgDXF(file.bytes);
  assert.ok(normalized.comparison.passed);assert.ok(checkNativeDwgPreparedView(normalized.bytes,normalized.preparation).every(c=>c.passed));
  for(const name of ['/input.dxf','/output.dwg','/readback.dxf'])try{module.FS.unlink(name);}catch{}
  module.FS.writeFile('/input.dxf',normalized.bytes);assert.equal(module._ta_convert(),0);
  const dwg=Buffer.from(module.FS.readFile('/output.dwg'));assert.equal(dwg.subarray(0,6).toString(),'AC1032');fs.writeFileSync(path.join(out,i+'-'+j+'.dwg'),dwg);
  assert.equal(module._ta_readback(),0);const back=Buffer.from(module.FS.readFile('/readback.dxf'));fs.writeFileSync(path.join(out,i+'-'+j+'.back.dxf'),back);
  const source=inspectNativeDwgDXF(file.bytes),readback=inspectNativeDwgDXF(back,{readback:true});
  assert.ok(compareNativeDwgDXF(source,readback).passed);assert.deepEqual([...source.texts].sort(),[...expected.texts].sort());assert.ok(checkNativeDwgPreparedView(back,normalized.preparation).every(c=>c.passed));
  pack.drawings.push({sheet:j+1,sourceSHA256:digest(file.bytes),dwgSHA256:digest(dwg),readbackSHA256:digest(back),entities:source.entityCount,texts:source.texts.length});
  console.log(pack.stage,j+1,'native conversion and readback passed');
 }
 assert.equal(digest(fs.readFileSync(p)),sourceZipSHA);report.packages.push(pack);
}
const independent=JSON.parse(py(`
import sys,pathlib,json,importlib.util,hashlib,ezdxf,collections
repo,out=map(pathlib.Path,sys.argv[1:]);spec=importlib.util.spec_from_file_location('cad',repo/'scripts/cad-libredwg.py');cad=importlib.util.module_from_spec(spec);spec.loader.exec_module(cad)
rows=[];weights=None;stats=collections.Counter()
for i in range(2):
  names=json.loads((out/f'{i}.sources.json').read_text()); geometry=[]
  for j,item in enumerate(names):
    src=ezdxf.readfile(out/f'{i}-{j}.src.dxf');back=ezdxf.readfile(out/f'{i}-{j}.back.dxf')
    assert src.dxfversion==back.dxfversion=='AC1021' and src.units==back.units==4
    assert src.header['$MEASUREMENT']==back.header['$MEASUREMENT']==1
    assert src.header['$DWGCODEPAGE']==back.header['$DWGCODEPAGE']=='ANSI_1252'
    a=back.audit();assert not a.errors and not a.fixes
    comp=cad.compare(cad.inspect_document(src),cad.inspect_document(back));assert all(c['passed'] for c in comp)
    view,c=cad.check_view(back);assert all(x['passed'] for x in c)
    lines=back.modelspace().query('LINE[layer=="TA_GEOMETRY"]')
    if lines:geometry.append([[list(e.dxf.start)[:2],list(e.dxf.end)[:2]] for e in lines])
    src_ta={l.dxf.name:l.dxf.lineweight for l in src.layers if l.dxf.name.startswith('TA_')}
    dst_ta={l.dxf.name:l.dxf.lineweight for l in back.layers if l.dxf.name.startswith('TA_')}
    assert src_ta==dst_ta and len(src_ta)>1 and all(w>0 for w in src_ta.values())
    if weights is None:weights=src_ta
    assert src_ta==weights
    for d in (src,back):assert d.styles.get('noto-sans-sc').dxf.font=='NotoSansCJKsc-Regular.otf'
    texts=list(back.modelspace().query('TEXT'))
    assert sorted(e.dxf.text for e in texts)==sorted(item['texts'])
    assert all(e.dxf.style.lower()=='noto-sans-sc' for e in texts)
    stats['entities']+=len(back.modelspace());stats['textEntities']+=len(texts);stats['chineseTextEntities']+=sum(any('一'<=c<='鿿' for c in e.dxf.text) for e in texts)
  rows.append(geometry)
assert len(rows[0])==len(rows[1])==2 and rows[0][0]==rows[1][0]
drops=[r[1][0][0][1]-r[1][0][1][1] for r in rows]
assert all(abs(x-y)<1e-7 for x,y in zip(drops,[2,8]))
print(json.dumps({'library':'ezdxf '+ezdxf.__version__,'sourceAndReadback':'AC1021 / UTF-8, INSUNITS=4 (mm), MEASUREMENT=1, DWGCODEPAGE=ANSI_1252','nativeDWG':'AC1032 (R2018), all converter and readback exit codes zero','fontReference':'noto-sans-sc / NotoSansCJKsc-Regular.otf (all TEXT entities)','layerWeightsHundredthMm':weights,'profileSheetDropMmBeforeAfter':drops,'drawingAuditErrorsAndFixes':[0,0],**stats}))
`,repo,out));
report.status='passed';report.independent=independent;
report.boundary='DWG read using the pinned LibreDWG engine. Ezdxf independently checks its DXF readback. Receiver font availability, plotting and signing are separate; supplementary-plane Unicode and literal DXF Unicode escape spellings are outside validated DWG text scope.';
fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2)+'\n');
console.log(independent);
