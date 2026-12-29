import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PHOTO_STAIR_PARAMETER_DEFS,normalizePhotoStairProject,buildPhotoStairModel,exportPhotoStairOBJ} from '../../dist/core/photo-reconstruction.js';
import {buildPhotoDrawingSet,exportPhotoDrawingDXF} from '../../dist/core/photo-drawing-set.js';
import {stairStoneTakeoff} from '../../dist/core/interiors/stair-stone-takeoff.js';

const cases=[
 {id:'synthetic-residential-stair',totalRise:3000,riserCount1:9,riserCount2:9,flightWidth:1100,treadDepth:260,landingDepth:1200,centralWallThickness:160},
 {id:'synthetic-office-stair',totalRise:4200,riserCount1:13,riserCount2:11,flightWidth:1800,treadDepth:320,landingDepth:1800,centralWallThickness:240},
];
function project(c){
 const {id,...values}=c;
 return normalizePhotoStairProject({format:'tensorarchitect-photo-stair',version:1,id,name:id,units:'mm',topology:'half-turn',evidence:[],parameters:Object.fromEntries(Object.entries(PHOTO_STAIR_PARAMETER_DEFS).map(([key,d])=>[key,{value:values[key]??d.default,status:'assumed',source:'Explicit synthetic regression parameter, not field evidence',evidenceIds:[]}]))});
}
const area=c=>((c.riserCount1+c.riserCount2-2)*c.flightWidth*c.treadDepth+(2*c.flightWidth+c.centralWallThickness)*c.landingDepth)/1e6;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
// Independent OBJ reader: compare actual exported scoped object IDs, closed oriented
// edge incidence and signed volume against the source quantities and thickness.
function checkStoneOBJ(content,takeoff,thickness){
 const vertices=[],objects=new Map();let current;
 for(const line of content.split('\n')){
  const [tag,...args]=line.trim().split(/\s+/);
  if(tag==='o'){assert.ok(!objects.has(args[0]));current={indices:[],faces:[]};objects.set(args[0],current);}
  if(tag==='v'){vertices.push(args.map(Number));current.indices.push(vertices.length-1);}
  if(tag==='f')current.faces.push(args.map(x=>Number(x)-1));
 }
 for(const row of takeoff.groups.flatMap(g=>g.objects)){
  const o=objects.get(row.id);assert.ok(o);assert.equal(o.indices.length,8);assert.equal(o.faces.length,12);
  const edges=new Map(),origin=vertices[o.indices[0]];let volume6=0;
  for(const f of o.faces){
   assert.equal(f.length,3);assert.equal(new Set(f).size,3);assert.ok(f.every(i=>o.indices.includes(i)));
   for(let j=0;j<3;j++){const a=f[j],b=f[(j+1)%3],key=[Math.min(a,b),Math.max(a,b)].join(':');const e=edges.get(key)??[0,0];e[0]++;e[1]+=a<b?1:-1;edges.set(key,e);}
   const [a,b,c]=f.map(i=>vertices[i].map((x,j)=>x-origin[j]));
   volume6+=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);
  }
  assert.ok([...edges.values()].every(([count,balance])=>count===2&&balance===0));
  near(volume6/6/1e9,row.areaM2*thickness/1000);
 }
}
for(const c of cases)test(c.id+' production drawings and stone source consistency',()=>{
 const p=project(c),next=project({...c,treadDepth:c.treadDepth+20}),m=buildPhotoStairModel(p),nm=buildPhotoStairModel(next),before=JSON.stringify(p),after=JSON.stringify(next);
 const s=buildPhotoDrawingSet(p),t=buildPhotoDrawingSet(next,{revision:'B'});
 near(s.stoneTakeoff.totalAreaM2,area(c));near(t.stoneTakeoff.totalAreaM2,area({...c,treadDepth:c.treadDepth+20}));
 near(t.stoneTakeoff.totalAreaM2-s.stoneTakeoff.totalAreaM2,(c.riserCount1+c.riserCount2-2)*c.flightWidth*20/1e6);
 assert.deepEqual(s.stoneTakeoff.groups[2].objects,t.stoneTakeoff.groups[2].objects);
 assert.equal(s.stoneTakeoff.groups.flatMap(g=>g.objects).length,c.riserCount1+c.riserCount2-1);
 assert.notEqual(s.modelFingerprint,t.modelFingerprint);assert.notEqual(s.drawingFingerprint,t.drawingFingerprint);
 for(const q of [s,t]){assert.equal(q.constructionReady,false);assert.equal(q.stoneTakeoff.engineeringApproved,false);assert.equal(q.sheets.length,6);}
 const dir=mkdtempSync(join(tmpdir(),'ta-stair-source-'));
 try{for(const [side,q,input] of [['before',s,p],['after',t,next]]){const dxf=exportPhotoDrawingDXF(input,q.settings);writeFileSync(join(dir,side+'.dxf'),dxf);assert.match(readFileSync(join(dir,side+'.dxf'),'utf8'),/ENTITIES/);for(const sheet of q.sheets){writeFileSync(join(dir,side+'-'+sheet.id+'.svg'),sheet.svg);assert.match(readFileSync(join(dir,side+'-'+sheet.id+'.svg'),'utf8'),/<svg/);}writeFileSync(join(dir,side+'.json'),JSON.stringify(q.stoneTakeoff));near(JSON.parse(readFileSync(join(dir,side+'.json'),'utf8')).totalAreaM2,q.stoneTakeoff.totalAreaM2);writeFileSync(join(dir,side+'.obj'),exportPhotoStairOBJ(input));checkStoneOBJ(readFileSync(join(dir,side+'.obj'),'utf8'),q.stoneTakeoff,input.parameters.stoneThickness.value);}}finally{rmSync(dir,{recursive:true,force:true});}
 const receive=mod=>stairStoneTakeoff(p,mod,s.settings,s.drawingFingerprint);
 const variants=[
 ['stale model',()=>nm],
 ['count missing',()=>{const q=structuredClone(m);delete q.metrics.treadCount1;return q;}],
 ['count smaller',()=>{const q=structuredClone(m);q.metrics.treadCount1--;return q;}],
 ['duplicate object',()=>{const q=structuredClone(m);q.objects.push(structuredClone(q.objects.find(o=>o.kind==='stone-tread')));return q;}],
 ['extra tread',()=>{const q=structuredClone(m);q.objects.push({...structuredClone(q.objects.find(o=>o.kind==='stone-tread')),id:'unexpected-stone-tread'});return q;}],
 ['missing tread',()=>{const q=structuredClone(m);q.objects=q.objects.filter(o=>o.id!=='flight-1-tread-1');return q;}],
 ['wrong units',()=>({...m,units:'m'})],
 ['altered footprint',()=>{const q=structuredClone(m);q.objects.find(o=>o.id==='flight-1-tread-1').solid.profile[0][0]+=50;return q;}],
 ];
 const alter=(id,fn)=>()=>{const q=structuredClone(m);fn(q.objects.find(o=>o.id===id));return q;};
 const tread='flight-1-tread-1';
 const move=(o,axis,delta)=>{for(const p of [...o.solid.profile,...o.vertices])p[axis]+=delta;};
 variants.push(
  ['equal-area translation',alter(tread,o=>move(o,0,20))],
  ['equal-area wrong elevation',alter(tread,o=>move(o,2,20))],
  ['equal-area landing translation',alter('landing-middle-stone',o=>move(o,1,20))],
  ['wrong stone thickness',alter(tread,o=>{o.solid.vector[2]+=5;for(const p of o.vertices.slice(4))p[2]+=5;})],
  ['mesh-only translation',alter(tread,o=>{for(const p of o.vertices)p[0]+=20;})],
  ['swapped equal-area treads',()=>{const q=structuredClone(m),a=q.objects.find(o=>o.id===tread),b=q.objects.find(o=>o.id==='flight-2-tread-1');[a.solid,b.solid]=[b.solid,a.solid];[a.vertices,b.vertices]=[b.vertices,a.vertices];return q;}],
 );
 variants.push(
  ['missing faces',alter(tread,o=>{delete o.faces;})],
  ['open mesh',alter(tread,o=>o.faces.pop())],
  ['duplicate face',alter(tread,o=>{o.faces[1]=o.faces[0].slice();})],
  ['inward face',alter(tread,o=>o.faces[0].reverse())],
  ['degenerate face',alter(tread,o=>{o.faces[0]=[4,4,5];})],
  ['invalid face index',alter(tread,o=>{o.faces[0][0]=99;})],
  ['interior triangle',alter('landing-middle-stone',o=>{o.faces[0]=[0,2,7];})],
  ['overlapping cap triangles',alter(tread,o=>{o.faces[0]=[4,5,6];o.faces[2]=[4,5,7];})],
 );
 const reindexed=structuredClone(m),mesh=reindexed.objects.find(o=>o.id===tread);
 mesh.faces[0]=[4,5,7];mesh.faces[2]=[5,6,7]; // other valid top-cap diagonal
 mesh.vertices.reverse();mesh.faces=mesh.faces.map(f=>f.map(i=>7-i)).reverse();
 near(receive(reindexed).totalAreaM2,s.stoneTakeoff.totalAreaM2);
 const reordered=structuredClone(m),o=reordered.objects.find(o=>o.id===tread);
 o.solid.profile.push(o.solid.profile.shift());
 near(receive(reordered).totalAreaM2,s.stoneTakeoff.totalAreaM2);
 const accepted=[];for(const [label,mutate] of variants){try{receive(mutate());accepted.push(label);}catch(e){assert.ok(e instanceof Error);}}
 assert.deepEqual(accepted,[],`incorrectly accepted: ${accepted.join(', ')}`);
 assert.equal(JSON.stringify(p),before);assert.equal(JSON.stringify(next),after);
 console.log(c.id,JSON.stringify({before:s.stoneTakeoff.totalAreaM2,after:t.stoneTakeoff.totalAreaM2,objects:s.stoneTakeoff.groups.flatMap(g=>g.objects).length,rejected:variants.length}));
});
