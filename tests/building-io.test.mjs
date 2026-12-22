import './source-adapters/multilevel-cad-evidence-index.test.mjs';
import './source-adapters/uncertain-area-label.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createBuildingProject, normalizeBuildingProject } from '../dist/core/building-project.js';
import { serializeBuildingProject, parseBuildingProject, exportBuildingPlanSVG, exportBuildingElevationSVG, exportBuildingSectionSVG, exportBuildingOBJ, exportBuildingIFC, exportBuildingSpacesCSV, exportBuildingOpeningsCSV, buildingMesh, createBuildingDelivery } from '../dist/core/building-io.js';
import {deriveStairGeometry} from '../dist/core/building-stairs.js';
import {stairFixture,multibuildingStairFixture} from './stair-fixtures.mjs';

const clone = structuredClone;
const project = () => createBuildingProject();
const hash = value => createHash('sha256').update(value).digest('hex');
const root = path.resolve(import.meta.dirname, '..');

test('building project roundtrip preserves editable geometry, programme and design provenance', () => {
  const p=project();p.name='研发楼 · A & B';p.designRuns=[{role:'designer',provider:'test-fixture',brief:'例证，不是真实模型请求',completedAt:'2026-01-01T00:00:00Z'}];
  assert.deepEqual(parseBuildingProject(serializeBuildingProject(p)),normalizeBuildingProject(p));
  assert.throws(()=>parseBuildingProject('{broken'),/JSON/);
  assert.throws(()=>parseBuildingProject(JSON.stringify({...p,apiKey:'must-not-persist'})),/未知/);
  assert.throws(()=>parseBuildingProject(JSON.stringify({...p,format:'facade'})),/格式/);
});

test('large projects omit indentation only when needed to fit the portable UTF-8 limit', () => {
  const p=project(), limit=32*1024*1024;
  assert.equal(serializeBuildingProject(p),JSON.stringify(normalizeBuildingProject(p),null,2)+'\n');
  const notes=Array(1000).fill('界'.repeat(370));
  p.designRuns=Array.from({length:30},()=>({notes}));
  assert.ok(Buffer.byteLength(JSON.stringify(p,null,2))>limit);
  const saved=serializeBuildingProject(p);
  assert.ok(Buffer.byteLength(saved)<=limit);
  assert.deepEqual(parseBuildingProject(saved).designRuns,p.designRuns);
});

test('plan and elevation drawings retain actual opening and space dimensions and escape narrative', () => {
  const p=project();p.name='<script>alert(1)</script>';p.spaces[0].name='A < B & C';
  const before=clone(p),plan=exportBuildingPlanSVG(p,p.levels[0].id);
  assert.match(plan,/&lt;script&gt;/);assert.doesNotMatch(plan,/<script>/);assert.match(plan,/A &lt; B &amp; C/);
  const visible=p.spaces.filter(s=>s.levelId===p.levels[0].id);
  assert.equal([...plan.matchAll(/data-space-id=/g)].length,visible.length);
  for(const s of visible){const m=plan.match(new RegExp('data-space-id="'+s.id+'" data-x="([^"]+)" data-y="([^"]+)" data-width="([^"]+)" data-depth="([^"]+)"'));assert.ok(m);for(const [i,key] of ['x','y','width','depth'].entries())assert.ok(Math.abs(Number(m[i+1])-s[key])<1e-7,key+' must preserve metric geometry within SVG precision');}
  const elevations=['south','north','east','west'].map(side=>exportBuildingElevationSVG(p,{side}));
  const shownIds=elevations.flatMap(svg=>[...svg.matchAll(/data-opening-id="([^"]+)"/g)].map(match=>match[1]));
  const external=new Set(p.walls.filter(w=>w.kind==='external').map(w=>w.id));
  assert.deepEqual(new Set(shownIds),new Set(p.openings.filter(o=>external.has(o.wallId)).map(o=>o.id)));
  assert.equal(new Set(shownIds).size,shownIds.length);
  assert.deepEqual(p,before);
  assert.throws(()=>exportBuildingPlanSVG(p,'missing'),/楼层/);
  assert.throws(()=>exportBuildingElevationSVG(p,{side:'diagonal'}),/方向/);
});

test('section intersects only actual geometry and retains a real door void in a cut wall', () => {
  const p=project(),level=p.levels[0],b=p.buildings[0];p.spaces=[];p.openings=[];
  p.walls=[{id:'CUT-WALL',levelId:level.id,name:'剖切墙',x1:1,y1:2,x2:8,y2:2,thickness:.2,height:level.height-level.slabThickness,kind:'internal',locked:false}];
  p.openings=[{id:'CUT-DOOR',wallId:'CUT-WALL',name:'门洞',kind:'door',offset:1,width:1.2,height:2.1,sill:0,locked:false}];
  const section=exportBuildingSectionSVG(p,{axis:'y',position:2});
  assert.match(section,/data-section-axis="y" data-section-position="2"/);
  const rectangles=[...section.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"[^>]*data-wall-id="CUT-WALL"/g)].map(m=>m.slice(1).map(Number));
  assert.ok(rectangles.length>=3);
  const top=Math.max(...p.levels.map(l=>l.elevation+l.height)),z0=Math.min(0,...p.levels.map(l=>l.elevation)),scale=Math.min(900/b.width,490/(top-z0)),left=(1120-b.width*scale)/2;
  const hole=[left+2.6*scale,620-(1-z0)*scale];
  assert.equal(rectangles.some(([x,y,w,h])=>hole[0]>x&&hole[0]<x+w&&hole[1]>y&&hole[1]<y+h),false,'door opening must remain empty in the cut wall');
  assert.doesNotMatch(exportBuildingSectionSVG(p,{axis:'y',position:3}),/data-wall-id="CUT-WALL"/);
  assert.throws(()=>exportBuildingSectionSVG(p,{axis:'y',position:999}),/剖切位置/);
});

test('OBJ uses true world offsets and floor-top slabs without duplicating floor elevations', () => {
  const p=project(),mesh=buildingMesh(p),before=clone(p);
  assert.equal(mesh.units,'m');assert.ok(mesh.faces.length>0);
  for(const level of p.levels){const slabs=mesh.objects.filter(o=>o.id==='slab-'+level.id);assert.ok(slabs.length);const vs=slabs.flatMap(slab=>mesh.vertices.slice(slab.vertexStart,slab.vertexStart+slab.vertexCount));assert.ok(Math.abs(Math.min(...vs.map(v=>v[2]))-(level.elevation+level.height-level.slabThickness))<1e-8);assert.ok(Math.abs(Math.max(...vs.map(v=>v[2]))-(level.elevation+level.height))<1e-8);const b=p.buildings.find(b=>b.id===level.buildingId);assert.equal(Math.min(...vs.map(v=>v[0])),b.x);assert.equal(Math.min(...vs.map(v=>v[1])),b.y);}
  assert.match(exportBuildingOBJ(p),/Wall cells contain actual rectangular voids/);assert.deepEqual(p,before);
});

test('IFC keeps deterministic identifiers, Unicode names and explicit opening/filling relationships', () => {
  const p=project();p.name='建筑甲 · O\'Brien';
  const options={createdAt:'2026-01-01T00:00:00.000Z'},text=exportBuildingIFC(p,options);assert.equal(text,exportBuildingIFC(p,options));
  assert.match(text,/FILE_SCHEMA\(\('IFC4'\)\)/);assert.match(text,/\\X2\\/);
  const stairs=deriveStairGeometry(p);
  for(const [type,count] of [['IFCWALL',p.walls.length],['IFCSPACE',p.spaces.length],['IFCOPENINGELEMENT',p.openings.length+stairs.openings.length],['IFCRELVOIDSELEMENT',p.openings.length+stairs.openings.length],['IFCRELFILLSELEMENT',p.openings.length],['IFCSTAIR',stairs.stairs.length],['IFCSTAIRFLIGHT',stairs.summary.flightCount]])assert.equal([...text.matchAll(new RegExp('='+type+'\\(','g'))].length,count);
  assert.equal([...text.matchAll(/=IFCSLAB\(/g)].length,p.levels.length+stairs.summary.landingCount);
  assert.match(text,/Coordination draft/);assert.match(text,/Pset_StairFlightCommon/);assert.match(text,/Stair-zone envelope/);
});

test('room and opening CSV are explicit about area and placement and guard spreadsheet formulas', () => {
  const p=project();p.spaces[0].name='=HYPERLINK("https://example.invalid")';
  const rooms=exportBuildingSpacesCSV(p),openings=exportBuildingOpeningsCSV(p);
  assert.match(rooms,/geometric_net_area_m2/);assert.match(rooms,/'=HYPERLINK/);
  assert.match(openings,/bottom_world_z_m/);assert.equal(rooms.split('\r\n').length,p.spaces.length+2);
});

test('building delivery is always a coordination draft and all generated bytes are linked to its project', async () => {
  const p=project();p.constraints.maxHeight=2;const delivery=await createBuildingDelivery(p,{sourceRevision:'unit-test-fixture'});
  assert.equal(delivery.manifest.engineeringApproved,false);assert.equal(delivery.manifest.stage,'coordination-draft');
  assert.ok(delivery.manifest.checks.some(c=>c.status==='fail'));
  assert.equal(delivery.bytes,delivery.zip);assert.equal(delivery.zipSHA256,hash(delivery.bytes));
  assert.equal(delivery.manifest.projectSHA256,hash(delivery.files.find(f=>f.name==='project.tensorarchitect-building.json').content));
  for(const entry of delivery.manifest.files){const f=delivery.files.find(f=>f.name===entry.name);assert.ok(f);assert.equal(hash(f.content),entry.sha256);assert.equal(Buffer.byteLength(f.content),entry.sizeBytes);}
  assert.match(delivery.files.find(f=>f.name==='README.txt').content,/不宣称已通过 Revit/);
});

async function independentCheck(p,folder,prefix){
  const delivery=await createBuildingDelivery(p,{sourceRevision:'independent-test-fixture'}),zip=path.join(folder,prefix+'.zip'),report=path.join(folder,prefix+'.json');fs.writeFileSync(zip,delivery.bytes);
  const result=spawnSync('python',['scripts/validate-building-files.py','--zip',zip,'--output',report],{cwd:root,encoding:'utf8',maxBuffer:2_000_000});
  assert.equal(result.status,0,result.stderr||result.stdout);const data=JSON.parse(fs.readFileSync(report,'utf8'));
  assert.equal(data.zipCRC,'passed');assert.equal(data.obj.status,'passed');assert.equal(data.svg.status,'passed');
  if(process.env.TENSORARCHITECT_REQUIRE_IFC==='1')assert.equal(data.ifc.status,'passed');
  if(data.ifc.status==='passed'){assert.equal(data.ifc.schemaErrors,0);assert.equal(data.ifc.counts.IfcWall,p.walls.length);assert.equal(data.ifc.wallBooleanVolumeChecks.length,p.walls.length);}
  return {zip,report,data};
}

test('independent Python readers verify actual ZIP/CSV/SVG/OBJ and IFC schema plus Boolean wall geometry', {timeout:120000}, async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ta-building-io-'));
  try{const p=project();await independentCheck(p,folder,'default');
    const changed=clone(p);for(const level of changed.levels)level.elevation+=2.3;
    changed.buildings[0].x+=1.1;changed.buildings[0].y+=2.2;
    for(const wall of changed.walls){const length=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1);for(const o of changed.openings.filter(o=>o.wallId===wall.id))o.offset=length-o.offset-o.width;[wall.x1,wall.x2]=[wall.x2,wall.x1];[wall.y1,wall.y2]=[wall.y2,wall.y1];}
    await independentCheck(changed,folder,'offset-reversed');
  }finally{fs.rmSync(folder,{recursive:true,force:true});}
});

test('independent delivery reader rejects a modified file even when the ZIP CRC has been recalculated', {timeout:120000}, async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ta-building-tamper-'));
  try{const delivery=await createBuildingDelivery(project()),original=path.join(folder,'original.zip'),tampered=path.join(folder,'tampered.zip');fs.writeFileSync(original,delivery.bytes);
    const mutate=spawnSync('python',['-c','import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as source,zipfile.ZipFile(sys.argv[2],"w") as target:\n for name in source.namelist():\n  data=source.read(name)\n  if name=="space-schedule.csv": data+=b"tampered"\n  target.writestr(name,data)\n',original,tampered],{encoding:'utf8'});assert.equal(mutate.status,0,mutate.stderr);
    const read=spawnSync('python',['scripts/validate-building-files.py','--zip',tampered],{cwd:root,encoding:'utf8'});assert.notEqual(read.status,0);assert.match(read.stderr,/"status": "failed"/);
  }finally{fs.rmSync(folder,{recursive:true,force:true});}
});

test('draft with overlapping openings retains failed checks and exports the union of actual voids', {timeout:120000}, async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ta-building-overlap-'));
  try{const p=project(),opening=p.openings.find(o=>o.kind==='window');p.openings.push({...opening,id:'OVERLAPPING-WINDOW',name:'待解决的重叠窗',offset:opening.offset+.1});
    const delivery=await createBuildingDelivery(p);assert.ok(delivery.manifest.checks.some(c=>c.code==='opening-overlap'&&c.status==='fail'));assert.equal(delivery.manifest.engineeringApproved,false);
    await independentCheck(p,folder,'overlapping-voids');
  }finally{fs.rmSync(folder,{recursive:true,force:true});}
});

test('independent readers verify U and straight stair parts plus real slab voids across separate buildings', {timeout:120000},async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ta-building-stairs-'));
  try{const p=multibuildingStairFixture(),r=await independentCheck(p,folder,'separate-buildings');assert.equal(r.data.stairs.modeledConnections,2);assert.equal(r.data.obj.stairVoidChecks,2);assert.equal(r.data.obj.stairPartChecks.length,4);
    if(r.data.ifc.status==='passed'){assert.equal(r.data.ifc.counts.IfcBuilding,2);assert.equal(r.data.ifc.counts.IfcStair,2);assert.equal(r.data.ifc.counts.IfcStairFlight,3);assert.equal(r.data.ifc.stairVoidChecks,2);assert.equal(r.data.ifc.stairPartChecks.length,4);assert.ok(r.data.ifc.stairPartChecks.every(c=>c.treadSurfaceChecks>0));}
  }finally{fs.rmSync(folder,{recursive:true,force:true});}
});

test('unbuildable stair reservations export explicit failure records and no invented IFC stairs or floor holes',async()=>{
  const p=stairFixture({width:2,depth:4}),d=await createBuildingDelivery(p),record=JSON.parse(d.files.find(f=>f.name==='stair-geometry.json').content),ifc=d.files.find(f=>f.name==='building.ifc').content;
  assert.equal(record.summary.geometryComplete,false);assert.equal(record.stairs.length,0);assert.equal(record.openings.length,0);assert.ok(record.checks.some(c=>c.status==='fail'));assert.doesNotMatch(ifc,/=IFCSTAIR\(/);assert.equal([...ifc.matchAll(/=IFCOPENINGELEMENT\(/g)].length,p.openings.length);assert.equal(d.manifest.engineeringApproved,false);
});

test('independent stair verifier rejects self-consistent vertical translations and wrong platform heights against unchanged source floors',()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ta-stair-source-check-'));
  try{const p=stairFixture(),data=path.join(folder,'source.json');fs.writeFileSync(data,JSON.stringify({project:p,record:deriveStairGeometry(p)}));
    const code=`import copy,importlib.util,json,sys\nspec=importlib.util.spec_from_file_location('reader','scripts/validate-building-files.py')\nm=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)\nd=json.load(open(sys.argv[1]));m.validate_stair_record(d['project'],d['record'])\nfor mode in ('translated-flight','wrong-landing'):\n r=copy.deepcopy(d['record'])\n for s in r['stairs']:\n  if mode=='translated-flight':\n   for f in s['flights']:\n    f['startElevation']+=1;f['endElevation']+=1\n    for b in f['boxes']:b['z']+=1;b['topElevation']+=1\n   for b in s['landings']:b['z']+=1;b['topElevation']+=1\n  else:\n   s['landings'][0]['z']+=.2;s['landings'][0]['topElevation']+=.2\n try:m.validate_stair_record(d['project'],r)\n except AssertionError:pass\n else:raise AssertionError(mode+' escaped source-floor validation')\nprint('both source-boundary mutations rejected')\n`;
    const result=spawnSync('python',['-c',code,data],{cwd:root,encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/both source-boundary mutations rejected/);
  }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
