import test from 'node:test';
import assert from 'node:assert/strict';
import {createSketchCandidate,normalizeSketchCandidate,parseSketchDXF,calibrateSketchCandidate,createBuildingFromSketch,sketchSHA256} from '../dist/core/sketch-intake.js';
import {listBimObjects,bimQuantities} from '../dist/core/bim-model.js';
import {exportBIMIFC,importBIMIFC} from '../dist/core/bim-exchange.js';
const source={name:'reviewed-plan.png',mime:'image/png',sha256:'a'.repeat(64),width:100,height:100,units:'px'};
const wall=(id,start,end)=>({id,start,end,kind:'external',selected:true});
function candidate(){const c=createSketchCandidate(source);c.walls=[wall('w1',[10,10],[90,10]),wall('w2',[90,10],[70,90]),wall('w3',[70,90],[10,90]),wall('w4',[10,90],[10,10])];return c;}
const options={name:'Verified geometry only',calibration:{start:[10,10],end:[90,10],metres:8,confirmed:true},levelHeight:3.6,wallThickness:.2,slabThickness:.2,geometryConfirmed:true};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const dxf=(entities,units=4)=>`0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${units}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${entities}0\nENDSEC\n0\nEOF\n`;
const line=(layer,a,b)=>`0\nLINE\n8\n${layer}\n10\n${a[0]}\n20\n${a[1]}\n11\n${b[0]}\n21\n${b[1]}\n`;

test('source preview remains empty and source bytes use actual SHA-256',async()=>{
  assert.equal(await sketchSHA256('abc'),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const c=createSketchCandidate(source);assert.deepEqual(c.walls,[]);assert.equal(c.recognition.executed,false);
  assert.throws(()=>createBuildingFromSketch(c,options),/至少选择/);
  assert.throws(()=>createSketchCandidate({...source,sha256:'not-a-hash'}),/SHA-256/);
});

test('strict candidates reject source mismatch, unknown fields, invalid geometry and hosted openings',()=>{
  const c=candidate();assert.throws(()=>normalizeSketchCandidate({...c,approved:true}),/未知字段/);
  c.walls[0].end=[101,10];assert.throws(()=>normalizeSketchCandidate(c),/图像范围/);
  c.walls[0].end=[NaN,10];assert.throws(()=>normalizeSketchCandidate(c),/有限范围/);
  const d=candidate();d.recognition={status:'candidate',executed:true,sourceSHA256:'b'.repeat(64)};assert.throws(()=>normalizeSketchCandidate(d),/摘要不匹配/);
  const e=candidate();e.openings=[{id:'o1',wallId:'missing',kind:'door',offset:1,width:10}];assert.throws(()=>normalizeSketchCandidate(e),/宿主墙不存在/);
});

test('scale, wall roles, thickness and height cannot be silently assumed',()=>{
  const c=candidate();assert.throws(()=>createBuildingFromSketch(c,{...options,geometryConfirmed:false}),/确认几何/);
  assert.throws(()=>createBuildingFromSketch(c,{...options,wallThickness:undefined}),/确认墙厚/);
  assert.throws(()=>createBuildingFromSketch(c,{...options,levelHeight:undefined}),/确认层高/);
  assert.throws(()=>createBuildingFromSketch(c,{...options,calibration:{...options.calibration,confirmed:false}}),/确认比例/);
  assert.throws(()=>calibrateSketchCandidate(c,{unit:'m',confirmed:true}),/两点/);
  assert.throws(()=>calibrateSketchCandidate(c,{start:[1,1],end:[1,1],metres:8,confirmed:true}),/重合/);
  c.walls[0].kind='unknown';assert.throws(()=>createBuildingFromSketch(c,options),/类别尚未确认/);
});

test('source diagonal, scale, Y inversion and modified candidates determine actual BIM geometry',()=>{
  const c=candidate(),snapshot=structuredClone(c),p=createBuildingFromSketch(c,options),objects=listBimObjects(p);
  assert.deepEqual(c,snapshot);assert.equal(objects.length,4);assert.ok(objects.every(o=>o.category==='wall'));
  near(objects[0].quantities.grossVolume,8*.2*3.4);near(objects[1].quantities.grossVolume,Math.hypot(2,8)*.2*3.4);
  const [a,b,z]=p.bim.authoring.nodes;near(a.y,b.y);assert.ok(z.y<a.y);assert.ok(z.x<b.x);
  assert.equal(p.designRuns[0].source.sha256,source.sha256);assert.equal(p.designRuns[0].engineeringApproved,false);
  assert.match(p.provenance.note,/非测绘红线/);assert.ok(p.bim.suppressedDerivedIds.includes('slab-sketch-level'));
  const changed=candidate();changed.walls[1].end=[60,90];changed.walls[2].start=[60,90];const q=createBuildingFromSketch(changed,options);assert.notDeepEqual(q.bim.authoring.nodes,p.bim.authoring.nodes);
  const doubled=createBuildingFromSketch(c,{...options,calibration:{...options.calibration,metres:16}});near(listBimObjects(doubled)[0].quantities.grossVolume,16*.2*3.4);
});

test('openings require explicit vertical dimensions and remove real host volume',()=>{
  const c=candidate();c.openings=[{id:'door1',wallId:'w1',kind:'door',offset:10,width:10,selected:true}];
  assert.throws(()=>createBuildingFromSketch(c,options),/高度和窗台/);
  const p=createBuildingFromSketch(c,{...options,openingHeights:{door1:{height:2.1,sill:0}}}),objects=listBimObjects(p),w=objects.find(o=>o.id==='sketch-wall-1');
  near(w.quantities.netVolume,8*.2*3.4-1*2.1*.2);assert.equal(objects.filter(o=>o.category==='door').length,1);
  assert.throws(()=>createBuildingFromSketch(c,{...options,openingHeights:{door1:{height:5,sill:0}}}),/超出宿主墙/);
  assert.throws(()=>createBuildingFromSketch(c,{...options,openingHeights:{door1:{height:2,sill:.2}}}),/门底/);
});

test('confirmed concave floor outline retains area and native editable IFC round trip',()=>{
  const c=candidate();c.outline=[[10,10],[90,10],[90,40],[40,40],[40,90],[10,90]];
  c.spaces=[{id:'room1',name:'L-shaped space',kind:'other',polygon:[[12,12],[88,12],[88,38],[38,38],[38,88],[12,88]],selected:true}];
  const p=createBuildingFromSketch(c,options),slab=listBimObjects(p).find(o=>o.id==='sketch-slab');near(slab.quantities.area,39);near(slab.bounds.max[2],0);near(slab.bounds.min[2],-.2);
  assert.equal(p.bim.authoring.slabs[0].profile.length,6);assert.equal(p.bim.authoring.rooms.length,1);
  const restored=importBIMIFC(exportBIMIFC(p,{createdAt:'2026-12-07T00:00:00Z'}));assert.deepEqual(restored.project,p);
  const quantities=bimQuantities(p);assert.equal(quantities.totals.unpricedCount,quantities.totals.physicalCount);assert.ok(quantities.rows.filter(r=>r.physical).every(r=>r.cost===null));
});

test('ASCII DXF keeps supported coordinates and layers, reports excluded entities, and demands semantic selection',()=>{
  const raw=dxf(line('WALLS',[1000,2000],[9000,2000])+line('DIMENSIONS',[0,0],[10000,0])+'0\nARC\n8\nCURVED\n10\n0\n20\n0\n40\n10\n');
  const c=parseSketchDXF(raw,{name:'source.dxf',sha256:'b'.repeat(64)});
  assert.equal(c.source.units,'mm');assert.equal(c.walls.length,2);assert.ok(c.walls.every(w=>w.selected===false));assert.ok(c.diagnostics.some(d=>d.message.includes('ARC')));assert.deepEqual(c.walls[0].start,[1000,2000]);
  assert.throws(()=>createBuildingFromSketch(c,{...options,calibration:{unit:'mm',confirmed:true}}),/至少选择/);
  c.walls[0].selected=true;c.walls[0].kind='external';const p=createBuildingFromSketch(c,{...options,calibration:{unit:'mm',confirmed:true}});near(listBimObjects(p)[0].quantities.grossVolume,8*.2*3.4);assert.equal(p.bim.authoring.walls.length,1);
});

test('closed DXF polylines retain slants while unsupported bulges and OCS stay explicit',()=>{
  const poly='0\nLWPOLYLINE\n8\nWALLS\n90\n3\n70\n1\n10\n0\n20\n0\n10\n6000\n20\n0\n10\n3000\n20\n4000\n';
  const c=parseSketchDXF(dxf(poly),{sha256:'c'.repeat(64)});assert.equal(c.walls.length,3);assert.deepEqual(c.walls[1].end,[3000,4000]);
  const curved=poly.replace('70\n1','42\n0.5\n70\n1');assert.throws(()=>parseSketchDXF(dxf(curved),{sha256:'d'.repeat(64)}),/没有可转换/);
  const mixed=parseSketchDXF(dxf(curved+line('GOOD',[0,0],[1000,0])),{sha256:'d'.repeat(64)});assert.equal(mixed.walls.length,1);assert.ok(mixed.diagnostics.some(x=>x.message.includes('curved')));
  assert.throws(()=>parseSketchDXF(dxf(poly.replace('70\n1','42\nno\n70\n1')),{sha256:'d'.repeat(64)}),/bulge/);
  assert.throws(()=>parseSketchDXF('0\nSECTION\n2\nENTITIES',{sha256:'d'.repeat(64)}),/EOF/);
});

test('duplicate selected centre lines are rejected instead of double-counted geometry',()=>{
  const c=candidate();c.walls.push(wall('duplicate',c.walls[0].end,c.walls[0].start));assert.throws(()=>createBuildingFromSketch(c,options),/墙线重复/);
});
import {pairCADWallFaces} from '../dist/core/source-adapters/cad-parallel-wall-faces.js';
const h='a'.repeat(64),f=(id,start,end,levelId='L1',frameId='local')=>({id,start,end,levelId,frameId});
test('strict source-bound CAD face pair creates candidate, not approved physical wall',()=>{
 const r=pairCADWallFaces([f('a',[0,0],[4,0]),f('b',[4,.2],[0,.2])],{sourceSHA256:h});assert.equal(r.candidates.length,1);const w=r.candidates[0];assert.deepEqual(w.centerlineM,[[0,.1],[4,.1]]);assert.equal(w.thicknessM,.2);assert.deepEqual(w.sourceFaceIds,['a','b']);assert.equal(w.physicalHeightM,null);assert.equal(w.approval,null);assert.equal(w.solverEligible,false);assert.equal(w.quantityEligible,false);assert.equal(r.coverageDenominator,null);
});
test('ambiguous or mismatched floor/frame/length faces never silently pair',()=>{
 const a=f('a',[0,0],[4,0]),b=f('b',[0,.2],[4,.2]),c=f('c',[0,.4],[4,.4]);assert.equal(pairCADWallFaces([a,b,c],{sourceSHA256:h}).candidates.length,0);
 for(const x of [f('x',[0,.2],[4,.2],'L2'),f('x',[0,.2],[4,.2],'L1','different'),f('x',[.01,.2],[4,.2]),f('x',[0,.2],[4,.21])])assert.equal(pairCADWallFaces([a,x],{sourceSHA256:h}).candidates.length,0);
});
test('reject duplicate, missing source digest, invalid coordinate and relaxed tolerance',()=>{
 const a=f('a',[0,0],[4,0]);assert.throws(()=>pairCADWallFaces([a,a],{sourceSHA256:h}));assert.throws(()=>pairCADWallFaces([a],{}));assert.throws(()=>pairCADWallFaces([f('x',[NaN,0],[1,0])],{sourceSHA256:h}));assert.throws(()=>pairCADWallFaces([a],{sourceSHA256:h,toleranceM:.003}));
});
