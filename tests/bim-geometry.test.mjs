import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBimGeometry,elementGeometry,boxPart,geometryBounds,geometryClashes,geometrySection,BIM_CIRCLE_SEGMENTS} from '../dist/core/bim-geometry.js';

const project={levels:[{id:'L01',buildingId:'B01',elevation:10}],buildings:[{id:'B01',x:20,y:30}]};
const zeroProject={levels:[{id:'L01',buildingId:'B01',elevation:0}],buildings:[{id:'B01',x:0,y:0}]};
const box=(x=0,y=0,z=0,width=1,depth=1,height=1,rotation=0)=>({kind:'box',x,y,z,width,depth,height,rotation});
const mesh=(geometry,p=zeroProject)=>elementGeometry({levelId:'L01',geometry},p);
const object=(id,geometry)=>({id,...mesh(geometry)});
const near=(actual,expected,tolerance=1e-8)=>assert.ok(Math.abs(actual-expected)<=tolerance,`${actual} expected ${expected}`);
const vsub=(a,b)=>a.map((v,i)=>v-b[i]);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
function volume(m){let n=0;for(const f of m.faces)for(let i=1;i<f.length-1;i++)n+=dot(m.vertices[f[0]],cross(m.vertices[f[i]],m.vertices[f[i+1]]))/6;return n;}
function area(m){let n=0;for(const f of m.faces)for(let i=1;i<f.length-1;i++)n+=Math.hypot(...cross(vsub(m.vertices[f[i]],m.vertices[f[0]]),vsub(m.vertices[f[i+1]],m.vertices[f[0]])))/2;return n;}
function assertClosed(m){
  const edges=new Map();for(const face of m.faces)for(let i=0;i<face.length;i++){const a=face[i],b=face[(i+1)%face.length],key=[a,b].sort((a,b)=>a-b).join(':');const count=edges.get(key)??{count:0,direction:0};count.count++;count.direction+=a<b?1:-1;edges.set(key,count);}
  for(const value of edges.values()){assert.equal(value.count,2,'every edge occurs twice');assert.equal(value.direction,0,'two faces have opposite shared-edge orientation');}
  assert.ok(volume(m)>0,'closed solid has outward winding and positive signed volume');
}

test('BIM geometry: strict defaults and bounded finite inputs, no silent unknown properties',()=>{
  assert.deepEqual(normalizeBimGeometry({kind:'box',x:0,y:0,z:0,width:2,depth:3,height:4}),box(0,0,0,2,3,4));
  const g=normalizeBimGeometry({kind:'segment',start:[0,0,0],end:[0,0,2],section:'rectangle',width:1,height:2});assert.equal(g.wallThickness,0);
  for(const invalid of [{...box(),foo:3},{...box(),x:Infinity},{...box(),width:0},{...box(),rotation:361},{kind:'sphere',radius:1},{kind:'segment',start:[0,0,0],end:[0,0,0],section:'circle',diameter:1},{kind:'segment',start:[0,0,0],end:[0,0,1],section:'circle',diameter:1,width:3},{kind:'segment',start:[0,0,0],end:[0,0,1],section:'circle',diameter:1,wallThickness:.5}])assert.throws(()=>normalizeBimGeometry(invalid));
});

test('BIM geometry: rejects self-intersection, touching/outside/nested holes and repeated endpoints',()=>{
  const valid={kind:'extrusion',profile:[[0,0],[5,0],[5,5],[0,5]],holes:[],z:0,height:1};
  for(const geometry of [
    {...valid,profile:[[0,0],[5,5],[0,5],[5,0]]},
    {...valid,profile:[[0,0],[5,0],[5,5],[0,0]]},
    {...valid,holes:[[[0,1],[1,1],[1,2],[0,2]]]},
    {...valid,holes:[[[4,4],[6,4],[6,6],[4,6]]]},
    {...valid,holes:[[[1,1],[4,1],[4,4],[1,4]],[[2,2],[3,2],[3,3],[2,3]]]},
    {...valid,holes:[[[1,1],[3,1],[3,3],[1,3]],[[2,2],[4,2],[4,4],[2,4]]]},
  ])assert.throws(()=>normalizeBimGeometry(geometry));
  const clockwise=normalizeBimGeometry({...valid,profile:[...valid.profile].reverse(),holes:[[[1,1],[2,1],[2,2],[1,2]]]});assert.deepEqual(clockwise.profile,valid.profile);
});

test('BIM geometry: rotated box retains analytic volume and world/building/storey offsets',()=>{
  const m=mesh(box(2,3,-1,2,3,4,90),project);
  near(m.bounds.min[0],19);near(m.bounds.max[0],22);near(m.bounds.min[1],33);near(m.bounds.max[1],35);near(m.bounds.min[2],9);near(m.bounds.max[2],13);
  assert.deepEqual(m.quantities,{length:4,area:6,grossVolume:24,netVolume:24,surfaceArea:52});assertClosed(m);near(volume(m),24);near(area(m),52);
  assert.equal(m.parts.length,1);assertClosed(m.parts[0]);
  const reused=boxPart(m.vertices);near(volume(reused),24);assert.deepEqual(geometryBounds(reused.vertices),m.bounds);
});

test('BIM geometry: concave extrusion and holes are closed, subtract material, convex cells exactly partition',()=>{
  const geometry={kind:'extrusion',profile:[[0,0],[6,0],[6,2],[3,2],[3,5],[0,5]],holes:[[[.5,.5],[2.5,.5],[2.5,1.5],[.5,1.5]]],z:-1,height:3};
  const m=mesh(geometry);assertClosed(m);for(const part of m.parts)assertClosed(part);
  near(m.quantities.area,19);near(m.quantities.grossVolume,63);near(m.quantities.netVolume,57);near(m.quantities.surfaceArea,122);
  near(volume(m),57);near(area(m),122);near(m.parts.reduce((s,p)=>s+volume(p),0),57);
  const checks=geometryClashes([{id:'slab',...m},object('hole',box(1,.7,0,1,.5,1)),object('notch',box(4,3,0,1,1,1))],{tolerance:0});assert.equal(checks.clashes.length,0);
});

test('BIM geometry: arbitrary three dimensional rectangular sweep follows deterministic orthogonal frame',()=>{
  const g={kind:'segment',start:[1,2,3],end:[4,6,15],section:'rectangle',width:2,height:3,wallThickness:0},m=mesh(g,project);
  near(m.quantities.length,13);near(m.quantities.area,6);near(m.quantities.netVolume,78);near(m.quantities.surfaceArea,142);assertClosed(m);near(volume(m),78);near(area(m),142);
  const center=m.vertices.slice(0,4).reduce((s,p)=>s.map((v,i)=>v+p[i]/4),[0,0,0]);center.forEach((v,i)=>near(v,[21,32,13][i]));
  near(m.parts.reduce((s,p)=>s+volume(p),0),78);
});

test('BIM geometry: hollow circular and rectangular sweeps preserve true empty interiors',()=>{
  const pipe=object('pipe',{kind:'segment',start:[0,0,0],end:[0,0,5],section:'circle',diameter:2,wallThickness:.2});
  near(pipe.quantities.area,Math.PI*(1-.8*.8));near(pipe.quantities.netVolume,Math.PI*(1-.8*.8)*5);near(pipe.quantities.surfaceArea,2*Math.PI*(1-.8*.8)+2*Math.PI*(1+.8)*5);
  assert.equal(pipe.tessellation.segments,BIM_CIRCLE_SEGMENTS);assert.equal(pipe.tessellation.quantities,'analytic-circle');assertClosed(pipe);
  const expectedMeshVolume=pipe.quantities.netVolume*Math.sin(2*Math.PI/BIM_CIRCLE_SEGMENTS)/(2*Math.PI/BIM_CIRCLE_SEGMENTS);near(volume(pipe),expectedMeshVolume);near(pipe.parts.reduce((s,p)=>s+volume(p),0),expectedMeshVolume);
  for(const part of pipe.parts)assertClosed(part);
  const rod=object('rod',box(-.2,-.2,1,.4,.4,2));assert.deepEqual(geometryClashes([pipe,rod],{tolerance:0}).clashes,[]);
  const crossing=object('crossing',box(.7,-.1,1,.5,.2,1));assert.equal(geometryClashes([pipe,crossing],{tolerance:.001}).clashes[0]?.kind,'hard');
  const duct=object('duct',{kind:'segment',start:[0,0,0],end:[0,0,4],section:'rectangle',width:2,height:2,wallThickness:.1});
  assertClosed(duct);near(duct.quantities.netVolume,(4-1.8*1.8)*4);near(volume(duct),duct.quantities.netVolume);near(area(duct),duct.quantities.surfaceArea);assert.equal(geometryClashes([duct,rod]).clashes.length,0);
});

test('BIM geometry: convex SAT separates rotated objects with overlapping AABBs, touching is not a hard clash',()=>{
  const a=object('A',box(0,0,0,4,.2,1,45)),offset=.3/Math.sqrt(2),b=object('B',box(-offset,offset,0,4,.2,1,45));
  assert.ok(a.bounds.min.every((v,i)=>Math.min(a.bounds.max[i],b.bounds.max[i])-Math.max(v,b.bounds.min[i])>0));
  const hard=geometryClashes([a,b]);assert.equal(hard.testedPairs,1);assert.equal(hard.clashes.length,0);assert.equal(hard.truncated,false);
  const candidate=geometryClashes([a,b],{clearance:.05}).clashes[0];assert.equal(candidate.kind,'clearance');assert.equal(candidate.distance,0);assert.equal(candidate.method,'aabb-distance-lower-bound-candidate');assert.equal(candidate.penetration,null);
  const touching=geometryClashes([object('X',box()),object('Y',box(1))],{tolerance:0});assert.equal(touching.clashes.length,0);
  const overlap=geometryClashes([object('X',box()),object('Y',box(.9))]);assert.equal(overlap.clashes.length,1);near(overlap.clashes[0].penetration,.1);assert.equal(overlap.clashes[0].method,'convex-sat-faceted');
  const reordered=geometryClashes([object('Y',box(.9)),object('X',box())]);assert.equal(reordered.clashes[0].id,overlap.clashes[0].id);
});

test('BIM geometry: collision tolerance and explicit computation/result truncation',()=>{
  assert.equal(geometryClashes([object('A',box()),object('B',box(.9995))],{tolerance:.001}).clashes.length,0);
  assert.equal(geometryClashes([object('A',box()),object('B',box(.9995))],{tolerance:.0001}).clashes.length,1);
  const objects=Array.from({length:5},(_,i)=>object('B'+i,box(i*.1)));
  const pairLimit=geometryClashes(objects,{maxPairs:1});assert.equal(pairLimit.testedPairs,1);assert.equal(pairLimit.truncated,true);
  const resultLimit=geometryClashes(objects,{maxResults:1});assert.equal(resultLimit.clashes.length,1);assert.equal(resultLimit.truncated,true);
  assert.throws(()=>geometryClashes([objects[0],objects[0]]),/唯一/);
  assert.throws(()=>geometryClashes(objects,{maxPairs:1.5}),/整数/);
  const sparse=Array.from({length:1000},(_,i)=>object('S'+i,box(i*3)));const efficient=geometryClashes(sparse);assert.equal(efficient.testedPairs,0);assert.equal(efficient.truncated,false);
});

test('BIM geometry: exact mesh plane sections preserve holes and do not expose convex partition seams',()=>{
  const slab=object('slab',{kind:'extrusion',profile:[[0,0],[4,0],[4,4],[0,4]],holes:[[[1,1],[3,1],[3,3],[1,3]]],z:0,height:2});
  for(const source of [slab,{id:slab.id,parts:slab.parts},{id:slab.id,faces:slab.faces.map(f=>({points:f.map(i=>slab.vertices[i])}))}]){
    const cut=geometrySection([source],{axis:'z',position:1});assert.equal(cut.length,1);assert.equal(cut[0].segments.length,8);for(const segment of cut[0].segments)for(const p of segment)near(p[2],1);
    near(cut[0].segments.reduce((s,[a,b])=>s+Math.hypot(...vsub(a,b)),0),24);
  }
  assert.equal(geometrySection([slab],{axis:'z',position:3}).length,0);
  assert.equal(geometrySection([slab],{axis:'z',position:2})[0].segments.length,8);
  const vertical=geometrySection([slab],{axis:'x',position:2})[0];near(vertical.segments.reduce((s,[a,b])=>s+Math.hypot(...vsub(a,b)),0),12);
  assert.throws(()=>geometrySection([slab],{axis:'w',position:0}));
});

test('BIM geometry: no stale SAT state after callers replace or mutate their mesh vertices',()=>{
  const a=object('A',box()),b=object('B',box(.5));assert.equal(geometryClashes([a,b]).clashes.length,1);
  for(const v of b.parts[0].vertices)v[0]+=10;b.bounds=geometryBounds(b.parts[0].vertices);
  assert.equal(geometryClashes([a,b]).clashes.length,0);
});
