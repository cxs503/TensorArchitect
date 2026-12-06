import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SCENE, normalizeScene, sceneSurfaces, alignBaseline, sceneKey } from '../dist/core/facade-scene.js';
import { evaluateScene } from '../dist/core/facade-solver.js';
import { createProject, serializeProject } from '../dist/core/project.js';
import { createFacadeProject, parseFacadeProject, serializeFacadeProject, validateFacadeProject, migrateLegacyProject, windowCsvTemplate, importWindowCSV, exportFacadeDXF, exportFacadeOBJ, exportFacadeSVG, exportFacadeCSV, createRunManifest, exportFacadeReport, createDelivery } from '../dist/core/facade-io.js';

const clone=value=>JSON.parse(JSON.stringify(value));
const scene=normalizeScene(DEFAULT_SCENE);
const project=createFacadeProject(scene);
const result=evaluateScene(scene,{quality:'draft'});
const hash=value=>createHash('sha256').update(value).digest('hex');
const near=(a,b,tolerance=1e-9)=>assert.ok(Math.abs(a-b)<=tolerance, a+' != '+b);

test('v0.2 project roundtrip keeps explicit geometry, stable IDs and user review; no result cache',()=>{
  const p=createFacadeProject(scene);p.current.provenance.geometryReviewed=true;
  p.saved=[{id:'revision-1',name:'Initial',scene:clone(scene),createdAt:p.updatedAt}];p.result={unsafeCache:true};
  const read=parseFacadeProject(serializeFacadeProject(p));
  assert.deepEqual(read.current,p.current);assert.deepEqual(read.saved.map(({design,...saved})=>saved),p.saved);assert.equal(read.id,p.id);
  assert.equal(read.saved[0].design.provenance,null);assert.deepEqual(read.saved[0].design.appearance,read.currentDesign.appearance);
  assert.equal(read.current.provenance.geometryReviewed,true);assert.equal(read.result,undefined);
  assert.throws(()=>parseFacadeProject(serializeProject(createProject())),/v0.1/);
  for(const mutate of [
    x=>delete x.current.windows[0].width,
    x=>x.current.windows[0].width='2.2',
    x=>x.current.windows[0].width=Infinity,
    x=>x.saved=[...p.saved,...p.saved],
    x=>x.updatedAt='yesterday'
  ]){const bad=clone(p);mutate(bad);assert.throws(()=>validateFacadeProject(bad));}
  assert.throws(()=>parseFacadeProject('{"__proto__":{"polluted":true}}'),/不允许/);
  assert.throws(()=>parseFacadeProject(' '.repeat(8*1024*1024+1)),/超过/);
});

test('CSV handles BOM, quoted newlines/commas, explicit millimetres and resets inherited review/hash',()=>{
  const s=clone(scene);s.provenance.geometryReviewed=true;s.provenance.inputSha256='a'.repeat(64);s.provenance.inputFileName='old.csv';
  const csv='\uFEFFid,name,u,v,width,height,glassSHGC,overhang,leftFin,rightFin,locked\r\nW-A,"A, ""quoted""\nwindow",1000,1000,2000,2000,0.42,600,150,300,true\r\n';
  const imported=importWindowCSV(csv,s,{units:'mm'});
  const w=imported.scene.windows[0];
  assert.equal(w.name,'A, "quoted"\nwindow');assert.equal(w.id,'W-A');
  assert.deepEqual([w.u,w.v,w.width,w.height,w.overhang,w.leftFin,w.rightFin,w.glassSHGC,w.locked],[1,1,2,2,.6,.15,.3,.42,true]);
  assert.deepEqual(imported.scene.obstacles,s.obstacles);assert.deepEqual(imported.scene.scenario,s.scenario);
  assert.equal(imported.scene.provenance.geometryReviewed,false);assert.equal(imported.scene.provenance.inputSha256,undefined);
  assert.deepEqual(importWindowCSV(windowCsvTemplate(imported.scene),imported.scene).scene.windows,imported.scene.windows);
  assert.ok(imported.warnings.length>0);
});

test('CSV rejects missing dimensions, bad cells, duplicate/overlapping/outside objects and malformed quoting',()=>{
  const header='id,name,u,v,width,height,glassSHGC,overhang,leftFin,rightFin,locked\n';
  for(const rows of [
    'W1,A,1,1,,2,.45,.6,0,0,false\n',
    'W1,A,1,1,NaN,2,.45,.6,0,0,false\n',
    'W1,A,1,1,2,2,.45,.6,0,0,yes\n',
    'W1,A,11,1,2,2,.45,.6,0,0,false\n',
    'W1,A,1,1,2,2,.45,.6,0,0,false\nW1,B,5,1,2,2,.45,.6,0,0,false\n',
    'W1,A,1,1,2,2,.45,.6,0,0,false\nW2,B,2,1,2,2,.45,.6,0,0,false\n',
    'W1,"unclosed,1,1,2,2,.45,.6,0,0,false\n',
    'W1,"name"oops,1,1,2,2,.45,.6,0,0,false\n'
  ])assert.throws(()=>importWindowCSV(header+rows,scene));
  assert.throws(()=>importWindowCSV(header.replace('height,','')+'W1,A,1,1,2,.45,.6,0,0,false',scene),/表头/);
  assert.throws(()=>importWindowCSV(windowCsvTemplate(scene),scene,{units:'cm'}),/单位/);
});

test('explicit v0.1 migration preserves target facade aperture area and shade dimensions, discloses losses',()=>{
  const old=createProject(),{project:p,warnings}=migrateLegacyProject(serializeProject(old));
  const m=old.current,f=m.targetFacade,width=['N','S'].includes(f)?m.width:m.depth;
  near(p.current.windows.reduce((sum,w)=>sum+w.width*w.height,0),width*m.floorHeight*m.floors*m.wwr[f]);
  near(p.current.facade.width,width);near(p.current.facade.height,m.floorHeight*m.floors);
  for(const w of p.current.windows){near(w.overhang,m.overhang[f]);near(w.leftFin,m.fin[f]);near(w.rightFin,m.fin[f]);}
  assert.equal(p.current.provenance.geometryReviewed,false);assert.equal(p.current.obstacles.length,0);assert.ok(warnings.length>=5);
  old.current.floors=20;old.current.depth=80;assert.throws(()=>migrateLegacyProject(serializeProject(old)),/48/);
});

test('OBJ uses exact shared world surface vertices, face membership and open-aperture wall area',()=>{
  const s=clone(scene);s.facade.azimuth=123.45;s.facade.origin={x:415000.125,y:15.2,z:-26000.75};
  s.windows[0].leftFin=.35;s.windows[0].rightFin=.8;
  const surfaces=sceneSurfaces(s),obj=exportFacadeOBJ(s),vertices=[],faces=[],groups=[];
  for(const line of obj.split('\n')){
    const [kind,...values]=line.split(' ');
    if(kind==='v'){const xyz=values.map(Number);assert.ok(xyz.every(Number.isFinite));vertices.push(xyz);}
    if(kind==='f')faces.push(values.map(v=>Number(v)-1));
    if(kind==='g')groups.push(values.join(' '));
  }
  assert.equal(faces.length,surfaces.length);assert.equal(new Set(groups).size,groups.length);
  let wallArea=0,glassArea=0;
  faces.forEach((face,i)=>{
    const expected=surfaces[i].points;
    assert.equal(face.length,expected.length);
    face.forEach((idx,j)=>assert.deepEqual(vertices[idx],[expected[j].x,expected[j].y,expected[j].z]));
    const [a,b,c]=face.map(idx=>vertices[idx]),ab=b.map((v,k)=>v-a[k]),ac=c.map((v,k)=>v-a[k]);
    const area=Math.hypot(ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]);
    if(surfaces[i].kind==='wall')wallArea+=area;if(surfaces[i].kind==='glazing')glassArea+=area;
  });
  near(glassArea,s.windows.reduce((sum,w)=>sum+w.width*w.height,0),1e-7);
  near(wallArea+glassArea,s.facade.width*s.facade.height,1e-7);
  assert.match(obj,/# units: metres/);assert.match(obj,/# axes: x east, y up, z north/);
});

test('DXF declares metre units, closed explicit apertures, dimensions and true shared-mesh section',()=>{
  const text=exportFacadeDXF(scene),tokens=text.trim().split('\n'),pairs=[];
  for(let i=0;i<tokens.length;i+=2)pairs.push([Number(tokens[i]),tokens[i+1]]);
  const units=pairs.findIndex(([code,v])=>code===9&&v==='$INSUNITS');assert.deepEqual(pairs[units+1],[70,'6']);
  const entities=[];let current;
  for(const pair of pairs){if(pair[0]===0){current={type:pair[1],data:[]};entities.push(current);}else if(current)current.data.push(pair);}
  const windows=entities.filter(e=>e.type==='LWPOLYLINE'&&e.data.some(([code,v])=>code===8&&v==='TA_WINDOW'));
  assert.equal(windows.length,scene.windows.length);
  windows.forEach((w,i)=>{
    assert.ok(w.data.some(([code,v])=>code===70&&v==='1'));
    const xs=w.data.filter(([code])=>code===10).map(([,v])=>+v),ys=w.data.filter(([code])=>code===20).map(([,v])=>+v);
    near(Math.max(...xs)-Math.min(...xs),scene.windows[i].width);near(Math.max(...ys)-Math.min(...ys),scene.windows[i].height);
  });
  assert.match(text,/SECTION A-A/);assert.match(text,/n\/v; n outward/);assert.match(text,/not associative/);
  assert.ok(entities.some(e=>e.type==='LWPOLYLINE'&&e.data.some(([code,v])=>code===8&&v==='TA_SECTION')));
});

test('manifest rejects stale scene, stale material, missing rows, nonfinite/tampered denominator and mixed quality',async()=>{
  for(const mutate of [
    p=>p.current.windows[0].overhang+=.1,
    p=>p.current.windows[0].glassSHGC=.2,
    p=>p.current.scenario.dni=650,
    p=>p.current.obstacles[0].n+=1
  ]){const p=clone(project);mutate(p);await assert.rejects(()=>createRunManifest(p,result),/过期|其他场景/);}
  for(const mutate of [
    r=>r.windows.pop(),
    r=>r.windows[0].area+=1,
    r=>r.summary.heatGainKWh+=1,
    r=>r.windows[0].skyView=NaN,
    r=>r.windows[0].grid[0].value+=1
  ]){const r=clone(result);mutate(r);await assert.rejects(()=>createRunManifest(project,r));}
  const other=clone(result);other.quality='standard';
  await assert.rejects(()=>createRunManifest(project,result,{baselineResult:other}),/采样设置/);
});

test('baseline comparison requires current geometry, materials, context and scenario and exact current IDs',async()=>{
  const p=clone(project);p.current.windows[0].overhang=1.2;p.current.scenario.dni=600;
  const current=evaluateScene(p.current,{quality:'draft'});
  await assert.rejects(()=>createRunManifest(p,current,{baselineResult:result}),/过期|其他场景/);
  const aligned=alignBaseline(p.baseline,p.current).scene,before=evaluateScene(aligned,{quality:'draft'});
  const manifest=await createRunManifest(p,current,{baselineResult:before});
  assert.equal(manifest.comparison.status,'comparable');assert.equal(manifest.comparison.changes[0].windowId,p.current.windows[0].id);
  near(manifest.comparison.delta.heatGainKWh,current.summary.heatGainKWh-before.summary.heatGainKWh);
  p.baseline.windows[0].id='Former-ID';
  const incomplete=await createRunManifest(p,current,{baselineResult:current});
  assert.equal(incomplete.comparison.status,'incomplete-baseline');assert.equal(incomplete.comparison.delta,undefined);
  assert.deepEqual(incomplete.comparison.missingIds,['W01']);
  const report=exportFacadeReport(p,current,incomplete,current);
  assert.match(report,/不提供整体或逐窗改善结论/);assert.doesNotMatch(report,/本设计工况的 SHGC 直射得热指标下降比例/);
});

test('SVG/report escape source text; report rejects a manifest with changed inputs, results or comparison evidence',async()=>{
  const p=clone(project);p.name='<img src=x onerror=alert(1)>';p.current.name='A < B & "C"';
  p.current.provenance.note='</pre><script>alert("x")</script>';p.current.windows[0].name='窗 <script>';
  const r=evaluateScene(p.current,{quality:'draft'}),manifest=await createRunManifest(p,r,{sourceRevision:'test-revision'});
  const svg=exportFacadeSVG(p.current),report=exportFacadeReport(p,r,manifest);
  assert.match(svg,/A &lt; B &amp; &quot;C&quot;/);assert.doesNotMatch(report,/<script|<img/i);assert.match(report,/&lt;script&gt;/);
  assert.match(report,/default-src &#39;none&#39;|default-src 'none'/);assert.match(report,/不是全年节能/);
  const changed=clone(manifest);changed.result.evidence.summary.heatGainKWh+=1;
  assert.throws(()=>exportFacadeReport(p,r,changed),/不一致/);
  p.current.windows[0].name='Changed source';
  assert.throws(()=>exportFacadeReport(p,r,manifest),/不一致/);
});

test('actual metrics CSV states denominators and contains actual per-window values',()=>{
  const csv=exportFacadeCSV(result),lines=csv.trim().split(/\r?\n/);
  assert.equal(lines.length,result.windows.length+1);assert.match(lines[0],/SHGC_direct_heat_gain_proxy_kWh_per_m2_glazing/);
  assert.match(lines[0],/exterior_sky_visible_fraction/);assert.doesNotMatch(lines[0],/daylight|annual|saving/i);
  const values=lines[1].split(',');
  near(Number(values[2]),result.windows[0].area);near(Number(values[6]),result.windows[0].heatGainKWhM2);
  near(Number(values[8]),result.windows[0].area*result.windows[0].heatGainKWhM2);
});

test('delivery uses current nonphysical labels, preserves solver snapshot and captures bytes before awaiting',async()=>{
  const p=clone(project),r=clone(result);
  p.current.windows[0].name='改名后的窗';p.current.revision++;p.current.provenance.note='后补来源说明';
  assert.equal(sceneKey(p.current),r.sceneKey);
  const deliveryPromise=createDelivery(p,r,{sourceRevision:'metadata-regression'});
  // An edit during Web Crypto must not enter a half-captured delivery.
  p.current.windows[0].name='下载途中又改名';r.windows[0].incidentKWhM2=999;
  const delivery=await deliveryPromise,files=new Map(delivery.files.map(f=>[f.name,f.content]));
  assert.match(files.get('window-metrics.csv'),/改名后的窗/);assert.doesNotMatch(files.get('window-metrics.csv'),/下载途中又改名/);
  const savedResult=JSON.parse(files.get('result.json'));
  assert.equal(savedResult.scene.windows[0].name,result.scene.windows[0].name);
  near(savedResult.windows[0].incidentKWhM2,result.windows[0].incidentKWhM2);
  assert.equal(delivery.manifest.result.sceneMetadataDiffers,true);
  assert.equal(delivery.manifest.result.sha256,hash(files.get('result.json')));
  assert.equal(delivery.manifest.input.sceneSHA256,hash(files.get('scene.json')));
});

test('delivery binds exact input/result/file bytes with SHA256 and passes independent Python ZIP+CRC reader',async()=>{
  const delivery=await createDelivery(project,result,{sourceRevision:'independent-test',baselineResult:result});
  assert.ok(delivery.zip instanceof Uint8Array);assert.equal(delivery.zipSHA256,hash(delivery.zip));
  const files=new Map(delivery.files.map(f=>[f.name,f]));
  assert.equal(delivery.manifestSHA256,hash(files.get('manifest.json').content));
  assert.equal(delivery.manifest.input.sceneSHA256,hash(files.get('scene.json').content));
  assert.equal(delivery.manifest.input.projectSHA256,hash(files.get('project.tensorarchitect.json').content));
  assert.equal(delivery.manifest.result.sha256,hash(files.get('result.json').content));
  assert.equal(delivery.manifest.comparison.baselineResultSHA256,hash(files.get('baseline-result.json').content));
  for(const f of delivery.manifest.files){assert.equal(f.sha256,hash(files.get(f.name).content));assert.equal(f.sizeBytes,Buffer.byteLength(files.get(f.name).content));}
  assert.equal(delivery.manifest.files.length,files.size-1);assert.equal(delivery.manifest.assurance.professionalSoftwareAcceptance,'not-performed');
  assert.equal(delivery.manifest.input.scene.provenance.geometryReviewed,false);
  const dir=mkdtempSync(join(tmpdir(),'ta-facade-zip-')),path=join(dir,'test.zip');
  try{
    writeFileSync(path,delivery.zip);
    const verify=spawnSync('python3',['-c',
      'import sys,zipfile,json,hashlib\nwith zipfile.ZipFile(sys.argv[1]) as z:\n assert z.testzip() is None\n m=json.loads(z.read("manifest.json"))\n assert len(z.namelist())==len(set(z.namelist()))\n for f in m["files"]:\n  b=z.read(f["name"])\n  assert len(b)==f["sizeBytes"]\n  assert hashlib.sha256(b).hexdigest()==f["sha256"]\n assert json.loads(z.read("scene.json"))["units"]=="m"\n print("independent zipfile CRC and SHA-256 passed")',path],{encoding:'utf8'});
    assert.equal(verify.status,0,verify.stderr||verify.error?.message);assert.match(verify.stdout,/passed/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
