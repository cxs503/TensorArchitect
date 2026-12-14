import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON} from '../../dist/core/production-data.js';
import {createBuildingProject, normalizeBuildingProject, analyzeBuildingProject} from '../../dist/core/building-project.js';
import {measureWallFinishBudget as budget} from '../../dist/core/cost/wall-finish-budget.js';
const source='public synthetic fixture';
const quote=value=>({value,source,region:'synthetic',date:'2026-12-10'});
const close=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<=tol,`${a} != ${b}`);
function fixture(){return {format:'tensorarchitect-building',schemaVersion:1,units:'m',id:'P',revision:4,buildings:[{id:'B',x:12,y:30}],levels:[{id:'L',buildingId:'B',elevation:7}],walls:[{id:'W',levelId:'L',x1:2,y1:3,x2:8,y2:3,height:3,thickness:.2},{id:'V',levelId:'L',x1:2,y1:8,x2:8,y2:8,height:3,thickness:.2}],openings:[{id:'D',wallId:'W',kind:'door',offset:1,width:1,sill:0,height:2}]};}
function selection(side,depth=.08){return {wallId:'W',side,bottomM:0,topM:3,skirtingHeightM:.1,measurementSource:source,revealDetails:[{openingId:'D',depthM:{start:depth,end:depth,head:depth,sill:0},source}],rates:{wall:quote(50),skirting:quote(100),reveal:quote(200)}};}
async function options(p,selections=[selection('left'),selection('right',.12)]){return {expectedRevision:p.revision,expectedProjectSHA256:await hashJSON(p),currency:'CNY',selections};}
test('two sides with independently measured full-depth shared reveals and source-bound quantities',async()=>{const p=fixture(),before=JSON.stringify(p),o=await options(p),r=await budget(p,o);const role=x=>r.quantities.find(q=>q.role===x).areaM2;
  // Per face 18 - 2 = 16; skirt 5*.1; shared reveal 5*.2 = 1.
  close(role('wall'),31);close(role('skirting'),1);close(role('reveal'),1);close(r.selectedScopeTotal,1850,1e-8);assert.equal(r.wholeProjectBudget,null);assert.deepEqual(r.unselectedWallSides,[{wallId:'V',levelId:'L',side:'left'},{wallId:'V',levelId:'L',side:'right'}]);assert.equal(r.lines.length,6);assert.equal(r.projectSHA256,o.expectedProjectSHA256);assert.equal(JSON.stringify(p),before);assert.ok(r.details.every(d=>d.sourceProjectKey===r.projectSHA256));});
test('unknown rates remain unresolved; explicit zero price stays known',async()=>{const p=fixture(),a=selection('left'),b=selection('right',.12);a.rates.wall=null;b.rates.reveal=quote(0);const r=await budget(p,await options(p,[a,b]));assert.equal(r.selectedScopeTotal,null);close(r.knownSubtotal,955,1e-8);assert.deepEqual(r.unpriced,[{wallId:'W',side:'left',role:'wall',unit:'m2',areaM2:15.5}]);assert.equal(r.lines.find(q=>q.side==='right'&&q.role==='reveal').amount,0);});
test('reject duplicate side, opposing depth overlap, absent rate, mixed currency, empty input',async()=>{const p=fixture();for(const s of [[selection('left'),selection('left')],[selection('left',.12),selection('right',.12)],[],[{...selection('left'),currency:'USD'}],[{...selection('left'),rates:{wall:null,skirting:null}}]])await assert.rejects(budget(p,await options(p,s)));});
test('actual edit/save/reopen at unchanged revision invalidates digest and updates selected cost',async()=>{const p=fixture(),o=await options(p),dir=mkdtempSync(join(tmpdir(),'ta-budget-'));try{const f=join(dir,'p.json');writeFileSync(f,JSON.stringify(p));const old=await budget(JSON.parse(readFileSync(f,'utf8')),o);p.openings[0].width=1.5;writeFileSync(f,JSON.stringify(p));const current=JSON.parse(readFileSync(f,'utf8'));await assert.rejects(budget(current,o),/stale/);const next=await budget(current,await options(current));close(old.selectedScopeTotal-next.selectedScopeTotal,85,1e-8);assert.notEqual(old.projectSHA256,next.projectSHA256);}finally{rmSync(dir,{recursive:true,force:true});}});
test('async input mutation cannot change hashed measured geometry',async()=>{const p=fixture(),o=await options(p),pending=budget(p,o);p.openings[0].width=1.5;o.selections[0].rates.wall.value=0;const r=await pending;close(r.selectedScopeTotal,1850,1e-8);});
test('independent formula for 40 door sizes and complementary reveal depths',async()=>{for(let i=1;i<=40;i++){const p=fixture(),w=.5+i*.025,h=1.2+i*.025,d=i*.004;p.openings[0].width=w;p.openings[0].height=h;const r=await budget(p,await options(p,[selection('left',d),selection('right',.2-d)]));const skirt=2*(6-w)*.1,face=2*(18-w*h),reveal=(2*h+w)*.2;close(r.quantities.find(q=>q.role==='reveal').areaM2,reveal);close(r.selectedScopeTotal,(face-skirt)*50+skirt*100+reveal*200,1e-8);}});

function baseWall(id, overrides = {}) {
  return {id, name:id, levelId:'L01', x1:10, y1:9, x2:16, y2:9, height:3,
    thickness:.25, kind:'internal', locked:false, ...overrides};
}
function nativeProject(walls, openings = []) {
  const project = createBuildingProject({floorCount:2});
  return normalizeBuildingProject({...project, spaces:[], walls, openings});
}
function face(wallId, side = 'left', overrides = {}) {
  return {wallId, side, bottomM:0, topM:3, skirtingHeightM:0, measurementSource:source,
    revealDetails:[], rates:{wall:quote(2), skirting:quote(2), reveal:quote(2)}, ...overrides};
}
async function selectedBudget(project, ...selections) {
  return budget(project, await options(project, selections));
}
test('native coincident, reversed and partial faces retain raw lines and only uncontested prices', async () => {
  for (const [wallB, side, sharedM2] of [
    [baseWall('B'), 'left', 18],
    [baseWall('B', {x1:16,x2:10}), 'right', 18],
    [baseWall('B', {x1:13,x2:19}), 'left', 9],
  ]) {
    const p = nativeProject([baseWall('A'), wallB, baseWall('C',{y1:12,y2:12,x2:15})]);
    assert.ok(analyzeBuildingProject(p).checks.some(c => c.id.includes('wall-overlap')));
    for (const ordered of [[face('A'),face('B',side)],[face('B',side),face('A')]]) {
      const r = await selectedBudget(p, ...ordered, face('C'));
      assert.equal(r.conflicts.length, 1);
      const c = r.conflicts[0];
      assert.equal(c.code, 'overlapping-selected-finish');
      close(c.witnessAreaM2, sharedM2);
      assert.deepEqual([c.first,c.second].map(s => [s.wallId,s.side,s.role]),
        ordered.map(s => [s.wallId,s.side,'wall']));
      assert.deepEqual(r.lines.filter(l => l.role === 'wall').map(l => [l.amount,l.heldForGeometryReview]),
        [[36,true],[36,true],[30,false]]);
      assert.equal(r.quantities.find(q => q.role === 'wall').areaM2, null);
      assert.equal(r.quantities.find(q => q.role === 'reveal').areaM2, 0);
      assert.equal(r.selectedScopeTotal, null);
      assert.equal(r.knownSubtotal, 30);
    }
    const clear = await selectedBudget(p, face('A'), face('C'));
    assert.deepEqual(clear.conflicts, []);
    close(clear.selectedScopeTotal, 66);
  }
});
test('selected world surfaces govern parallel offsets, wall thickness, rotation and touching extents', async () => {
  const a = baseWall('A');
  for (const [aWall, bWall, bSide, commonArea] of [
    [a,baseWall('B',{y1:9.5,y2:9.5}),'left',0],
    [a,baseWall('B',{x1:16,x2:22}),'left',0],
    [a,baseWall('B',{levelId:'L02'}),'left',0],
    [a,baseWall('B'),'right',0],
    [a,baseWall('B',{thickness:.5}),'left',0],
    [a,baseWall('B',{thickness:.5,y1:8.875,y2:8.875}),'left',18],
    [a,baseWall('B',{y1:9.25,y2:9.25}),'right',18],
    [baseWall('A',{x1:10,x2:10,y1:3,y2:9}),baseWall('B',{x1:10,x2:10,y1:9,y2:3}),'right',18],
  ]) {
    const p = nativeProject([aWall,bWall]);
    const r = await selectedBudget(p, face('A'), face('B',bSide));
    if (commonArea) {
      close(r.conflicts[0].witnessAreaM2, commonArea);
      assert.equal(r.selectedScopeTotal, null);
      assert.equal(r.knownSubtotal, 0);
    } else {
      assert.deepEqual(r.conflicts, []);
      close(r.selectedScopeTotal, 72);
    }
  }
  const p = nativeProject([a,baseWall('B')]);
  const touch = await selectedBudget(p,face('A','left',{topM:1.5}),face('B','left',{bottomM:1.5}));
  assert.deepEqual(touch.conflicts, []);
  close(touch.selectedScopeTotal, 36);
  const split = await selectedBudget(p,face('A','left',{skirtingHeightM:1.5}),face('B','left',{topM:1}));
  assert.deepEqual([split.conflicts[0].first.role,split.conflicts[0].second.role], ['skirting','wall']);
  assert.equal(split.selectedScopeTotal, null);
});
test('distinct opposite sides can share only an opening jamb; complementary depths meet at a line', async () => {
  const openings = ['A','B'].map(wallId => ({id:'D'+wallId, name:'Test door', kind:'door', wallId,
    offset:2, width:1, sill:0, height:2, locked:false}));
  const p = nativeProject([baseWall('A'),baseWall('B')], openings);
  const withJamb = (id, side, depth) => face(id,side,{revealDetails:[
    {openingId:'D'+id, source, depthM:{start:depth,end:0,head:0,sill:0}}
  ]});
  const clear = await selectedBudget(p,withJamb('A','left',.125),withJamb('B','right',.125));
  assert.deepEqual(clear.conflicts, []);
  close(clear.selectedScopeTotal, 65);
  const overlap = await selectedBudget(p,withJamb('A','left',.125),withJamb('B','right',.13));
  const c = overlap.conflicts[0];
  assert.deepEqual([c.first,c.second].map(s => [s.role,s.openingId,s.edge]),
    [['reveal','DA','start'],['reveal','DB','start']]);
  close(c.witnessAreaM2, .01); // Two metre jamb times five millimetres.
  assert.equal(overlap.selectedScopeTotal, null);
});
test('a selected overlap entirely inside an opening has no common material', async () => {
  const opening = {id:'WIN',name:'Test window',kind:'window',wallId:'A',offset:5,
    width:1,sill:1,height:1,locked:false};
  const p = nativeProject([baseWall('A'),baseWall('B',{x1:15,x2:21})], [opening]);
  const band = {bottomM:1.1,topM:1.9};
  const a = face('A','left',{...band,revealDetails:[{openingId:'WIN',source,depthM:{start:0,end:0,head:0,sill:0}}]});
  const r = await selectedBudget(p,a,face('B','left',band));
  assert.deepEqual(r.conflicts, []);
  close(r.selectedScopeTotal, (5+6)*.8*2);
});
test('independent building origins and level elevations are reconciled in world metres', async () => {
  const p = nativeProject([baseWall('A'),baseWall('B',{x1:8,x2:14,y1:8,y2:8})]);
  p.buildings.push({...p.buildings[0],id:'B02',x:p.buildings[0].x+2,y:p.buildings[0].y+1});
  p.levels.push({...p.levels[0],id:'B02-L01',buildingId:'B02',elevation:.5});
  p.walls[1].levelId = 'B02-L01';
  const overlapping = await selectedBudget(normalizeBuildingProject(p),face('A'),face('B'));
  close(overlapping.conflicts[0].witnessAreaM2, 6*2.5);
  assert.equal(overlapping.selectedScopeTotal, null);
  p.buildings[1].y += .01;
  const apart = await selectedBudget(normalizeBuildingProject(p),face('A'),face('B'));
  assert.deepEqual(apart.conflicts, []);
  close(apart.selectedScopeTotal, 72);
});
