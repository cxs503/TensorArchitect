import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON} from '../../dist/core/production-data.js';
import {measureHorizontalFinishMaterialTakeoff as takeoff} from '../../dist/core/cost/horizontal-finish-material-takeoff.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<=Math.max(1e-8,Math.abs(b)*1e-12),a+' != '+b);
const rate=valuePerM3=>({valuePerM3,source:'synthetic supplier quote',region:'synthetic region',date:'2026-12-10'});
const layer=(id,materialId,thicknessM,wasteFraction,value)=>({id,materialId,thicknessM,wasteFraction,source:'synthetic build-up',rate:value===null?null:rate(value)});
function fixture(){
  const project={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'P',revision:1,buildings:[{id:'B',x:10,y:20,width:20,depth:20}],levels:[{id:'L',buildingId:'B',elevation:5,height:4}],spaces:[{id:'R',levelId:'L',x:2,y:3,width:6,depth:4},{id:'OTHER',levelId:'L',x:10,y:3,width:2,depth:2}]};
  const face=(offsetM,exclusions,layers)=>({offsetM,elevationSource:'synthetic elevation',exclusions,measurementSource:'synthetic quantity basis',finishSource:'synthetic finish',layers});
  const options={expectedRevision:1,currency:'CNY',selections:[{spaceId:'R',requiredClearHeightM:3,clearHeightSource:'synthetic target',floor:face(.1,[{id:'H',x:1,y:1,width:2,depth:1,source:'synthetic exclusion'}],[layer('F1','TILE',.02,.1,1000),layer('F2','SCREED',.05,0,200)]),ceiling:face(3.5,[],[layer('C1','BOARD',.025,.2,800)])}]};
  return {project,options};
}
const run=async f=>takeoff(f.project,{...f.options,expectedProjectSHA256:await hashJSON(f.project)});
test('deduction, uniform layers, independent procurement and material-only costs',async()=>{
  const r=await run(fixture()),[a,b,c]=r.lines;
  near(a.areaM2,22);near(a.installedVolumeM3,.44);near(a.procurementVolumeM3,.484);near(a.amount,484);
  near(b.installedVolumeM3,1.1);near(b.amount,220);near(c.areaM2,24);near(c.installedVolumeM3,.6);near(c.procurementVolumeM3,.72);near(c.amount,576);
  near(r.selectedMaterialTotal,1280);near(r.assemblies[0].totalThicknessM,.07);near(r.geometry[0].floor.netAreaM2,22);
  assert.deepEqual(r.unselectedBaseSpaces,['OTHER']);assert.equal(r.wholeProjectBudget,null);assert.equal(r.geometry[0].floor.amount,null);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
});
test('layer intervals in building level and world frame share actual finish face',async()=>{
  const r=await run(fixture()),[a,b,c]=r.lines;
  for(const [actual,expected] of [[a.worldZMinM,5.08],[a.worldZMaxM,5.1],[b.worldZMinM,5.03],[b.worldZMaxM,5.08],[c.worldZMinM,8.5],[c.worldZMaxM,8.525]])near(actual,expected);
  assert.deepEqual(r.geometry[0].floor.outerVertices[0],[12,23,5.1]);
  assert.equal(r.geometry[0].heightStatus,'above-target');
});
test('100 independent area-thickness-waste cases and price completeness',async()=>{
  let seed=4517,max=0;const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let i=0;i<100;i++){
    const f=fixture(),s=f.options.selections[0],room=f.project.spaces[0],hole=s.floor.exclusions[0],l=s.floor.layers[0];
    room.width=4+rnd()*3;room.depth=3+rnd()*3;hole.width=.1+rnd();hole.depth=.1+rnd();l.thicknessM=.001+rnd()*.04;l.wasteFraction=rnd();l.rate.valuePerM3=100+rnd()*2000;
    const r=await run(f),a=r.lines[0],expected=(room.width*room.depth-hole.width*hole.depth)*l.thicknessM*(1+l.wasteFraction);
    max=Math.max(max,Math.abs(a.procurementVolumeM3-expected));near(a.procurementVolumeM3,expected);near(a.amount,expected*l.rate.valuePerM3);
  }
  console.log('100 independent procurement-volume cases; max absolute error m3',max);
  const f=fixture();f.options.selections[0].floor.layers[1].rate=null;const r=await run(f);near(r.knownSubtotal,1060);assert.equal(r.selectedMaterialTotal,null);assert.equal(r.unpriced.length,1);assert.equal(r.unpriced[0].layerId,'F2');
});
test('invalid or ambiguous layer and measurement input rejected, no area-price double count',async()=>{
  for(const mutate of [s=>s.floor.layers=[],s=>s.floor.layers[0].thicknessM=0,s=>s.floor.layers[0].wasteFraction=-.1,s=>s.floor.layers[0].wasteFraction=1.1,s=>s.floor.layers[0].source='',s=>s.floor.layers[0].rate.date='2026-02-30',s=>s.floor.layers[0].rate.valuePerM3=-1,s=>s.floor.layers.push(structuredClone(s.floor.layers[0])),s=>s.floor.rate=rate(100),s=>s.floor.layers[0].thicknessM=.11,s=>s.ceiling.layers[0].thicknessM=.6,s=>s.floor.exclusions[0].x=0,s=>delete s.ceiling.layers[0].rate]){
    const f=fixture();mutate(f.options.selections[0]);await assert.rejects(run(f));
  }
});
test('actual edit/save/reopen and stale digest/revision rejection',async()=>{
  const f=fixture(),old=await hashJSON(f.project),dir=await mkdtemp(join(tmpdir(),'finish-material-'));
  try{
    const file=join(dir,'project.json'),opts=join(dir,'assembly.json');await writeFile(file,JSON.stringify(f.project));await writeFile(opts,JSON.stringify({...f.options,expectedProjectSHA256:old}));
    const before=await takeoff(JSON.parse(await readFile(file)),JSON.parse(await readFile(opts)));near(before.selectedMaterialTotal,1280);
    const p=JSON.parse(await readFile(file));p.spaces[0].width=7;p.revision++;await writeFile(file,JSON.stringify(p));f.project=JSON.parse(await readFile(file));
    await assert.rejects(takeoff(f.project,JSON.parse(await readFile(opts))),/stale/);
    f.options.expectedRevision=2;f.options.expectedProjectSHA256=await hashJSON(f.project);await writeFile(opts,JSON.stringify(f.options));
    const after=await takeoff(f.project,JSON.parse(await readFile(opts)));near(after.lines[0].areaM2,26);near(after.lines[0].procurementVolumeM3,.572);near(after.selectedMaterialTotal,1504);assert.notEqual(after.projectSHA256,before.projectSHA256);assert.notEqual(after.optionsSHA256,before.optionsSHA256);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('known installed ceiling volume survives missing floor construction and procurement basis',async()=>{
  const f=fixture(), room=f.options.selections[0];
  room.floor.layers=null;room.ceiling.layers[0].wasteFraction=null;
  const partial=await run(f);
  assert.deepEqual(partial.missingAssemblies,[{spaceId:'R',levelId:'L',surface:'floor'}]);
  assert.equal(partial.lines.length,1);
  const [ceiling]=partial.lines;
  near(ceiling.installedVolumeM3,.6);assert.equal(ceiling.procurementVolumeM3,null);
  assert.equal(ceiling.amount,null);assert.equal(partial.selectedMaterialTotal,null);
  assert.equal(partial.unpriced.length,1);
  room.ceiling.layers[0].wasteFraction=0;
  const priced=await run(f);
  near(priced.knownSubtotal,480);assert.equal(priced.unpriced.length,0);
  assert.equal(priced.selectedMaterialTotal,null);
});

// Same-scope material variation regression.
import "./finish-material-variation.test.mjs";
