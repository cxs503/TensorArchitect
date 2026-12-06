import test from 'node:test';
import assert from 'node:assert/strict';
import { createBuildingProject, generateBuildingLayout, analyzeBuildingProject } from '../dist/core/building-project.js';
import { createFacadeFromBuilding } from '../dist/core/building-facade.js';
import { toWorld } from '../dist/core/facade-scene.js';
import { serializeFacadeProject, parseFacadeProject } from '../dist/core/facade-io.js';

const physical={location:{latitude:30,longitude:120,timezone:8},scenario:{year:2026,month:7,day:21,startHour:8,endHour:18,stepMinutes:30,dni:700},glassSHGC:.4};
test('facade extraction requires explicit physical inputs and retains source and unreviewed state',()=>{
  const p=createBuildingProject();assert.throws(()=>createFacadeFromBuilding(p,{buildingId:'B01',side:'south'}),/明确输入/);
  const f=createFacadeFromBuilding(p,{...physical,buildingId:'B01',side:'south'}),restored=parseFacadeProject(serializeFacadeProject(f));
  assert.deepEqual(restored.current,f.current);assert.equal(f.current.provenance.geometryReviewed,false);assert.match(f.current.provenance.reference,/building-project-example/);
  assert.equal(f.current.facade.width,28);assert.equal(f.current.facade.height,7.2);assert.equal(f.current.facade.azimuth,180);
  assert.ok(f.current.windows.length>0);assert.ok(f.current.windows.every(w=>w.glassSHGC===.4&&w.overhang===0));
});
test('north and south extraction preserve opening widths and absolute storey elevations under true-north rotation',()=>{
  const p=createBuildingProject();p.site.northDegrees=30;
  for(const side of ['south','north']){
    const f=createFacadeFromBuilding(p,{...physical,buildingId:'B01',side}),s=f.current;
    assert.equal(s.facade.azimuth,side==='south'?150:330);
    for(const w of s.windows){const opening=p.openings.find(o=>o.id===w.id),wall=p.walls.find(q=>q.id===opening.wallId),level=p.levels.find(l=>l.id===wall.levelId);assert.equal(w.width,opening.width);assert.equal(w.height,opening.height);assert.ok(Math.abs(toWorld(s,w.u,w.v).y-(level.elevation+opening.sill))<1e-8);}
    const origin=toWorld(s,0,0),x=side==='south'?12:40,y=side==='south'?12:30,a=Math.PI/6;
    assert.ok(Math.abs(origin.x-(x*Math.cos(a)-y*Math.sin(a)))<1e-8);assert.ok(Math.abs(origin.z-(x*Math.sin(a)+y*Math.cos(a)))<1e-8);
  }
});
test('facade extraction rejects an empty face and transfers front context without duplicating floor elevation',()=>{
  const p=createBuildingProject();assert.throws(()=>createFacadeFromBuilding(p,{...physical,buildingId:'B01',side:'east'}),/没有窗洞/);
  p.site.depth=80;p.buildings.push({id:'B02',name:'北侧建筑',x:14,y:45,width:12,depth:12,locked:false});p.levels.push({id:'B02-L01',name:'邻楼1层',buildingId:'B02',elevation:2,height:4,slabThickness:.25,locked:false});
  const f=createFacadeFromBuilding(p,{...physical,buildingId:'B01',side:'north'});assert.equal(f.current.obstacles.length,1);const b=f.current.obstacles[0];assert.equal(b.n,15);assert.equal(b.v,2);assert.equal(b.height,4);assert.equal(b.width,12);assert.equal(b.depth,12);
});
test('vertical whole-building layouts map their actual east and west windows',()=>{
  const p=generateBuildingLayout(createBuildingProject(),{strategy:'vertical',corridorWidth:2.4});
  for(const side of ['east','west']){const f=createFacadeFromBuilding(p,{...physical,buildingId:'B01',side});assert.equal(f.current.facade.width,18);assert.ok(f.current.windows.length>0);assert.ok(f.current.windows.every(w=>w.u>=0&&w.u+w.width<=18));}
});
test('same-side extraction from separate complete buildings keeps distinct scene identities and source references',()=>{
  const p=createBuildingProject();p.site.width=100;
  p.buildings.push({...p.buildings[0],id:'B02',name:'第二栋办公楼',x:56});
  const remap=id=>'B02-'+id;
  p.levels.push(...p.levels.map(l=>({...l,id:remap(l.id),buildingId:'B02'})));
  p.spaces.push(...p.spaces.map(s=>({...s,id:remap(s.id),levelId:remap(s.levelId)})));
  p.walls.push(...p.walls.map(w=>({...w,id:remap(w.id),levelId:remap(w.levelId)})));
  p.openings.push(...p.openings.map(o=>({...o,id:remap(o.id),wallId:remap(o.wallId)})));
  for(const requirement of p.program)requirement.count*=2;
  assert.equal(analyzeBuildingProject(p).summary.geometryValid,true);
  const first=createFacadeFromBuilding(p,{...physical,buildingId:'B01',side:'south'}).current;
  const second=createFacadeFromBuilding(p,{...physical,buildingId:'B02',side:'south'}).current;
  assert.notEqual(first.id,second.id);assert.notEqual(first.facade.id,second.facade.id);
  assert.match(first.provenance.reference,/ \/ B01 \/ revision /);assert.match(second.provenance.reference,/ \/ B02 \/ revision /);
  assert.equal(first.windows.length,second.windows.length);assert.ok(second.windows.every(w=>w.id.startsWith('B02-')));
  assert.equal(toWorld(first,0,0).x,12);assert.equal(toWorld(second,0,0).x,56);
});
