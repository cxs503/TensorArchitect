import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {segmentBoxDistance,segmentSegmentDistance,checkPipeClearances} from '../../dist/core/mep-layout/pipe-clearance.js';
import {hashJSON} from '../../dist/core/production-data.js';
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8,`${a} != ${b}`);
const vec=(a,b)=>a.forEach((x,i)=>close(x,b[i]));
const minus=(a,b)=>a.map((x,i)=>x-b[i]),len=a=>Math.hypot(...a),dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
const lerp=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t);
const cap=(x,l,h)=>Math.max(l,Math.min(h,x));
// Independent convex minimization by ternary search; no production breakpoints.
function reference(f){let l=0,h=1;for(let i=0;i<150;i++){const a=(2*l+h)/3,b=(l+2*h)/3;if(f(a)<f(b))h=b;else l=a;}return Math.min(f(0),f(1),f((l+h)/2));}
const boxRef=(a,b,l,h)=>reference(t=>{const p=lerp(a,b,t);return len(p.map((x,i)=>x-cap(x,l[i],h[i])));});
const pairRef=(a,b,c,d)=>reference(t=>{const p=lerp(a,b,t),v=minus(d,c),s=cap(dot(minus(p,c),v)/dot(v,v),0,1);return len(minus(p,lerp(c,d,s)));});
function witnesses(r,a,b,c,d){vec(r.aPointM,lerp(a,b,r.aParameter));vec(r.bPointM,lerp(c,d,r.bParameter));close(len(minus(r.aPointM,r.bPointM)),r.distanceM);}
const source='public synthetic specification';
function fixture(){
  const pipe=(id,start,end)=>({id,category:'pipe',phase:'new',systemId:'SYS',levelId:'L',geometry:{kind:'segment',section:'circle',start,end,diameter:.2,wallThickness:.01}});
  return {format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'P',revision:1,buildings:[{id:'B',x:12,y:30,width:20,depth:20}],levels:[{id:'L',buildingId:'B',elevation:7,height:4}],spaces:[{id:'R',levelId:'L',x:0,y:0,width:20,depth:20}],bim:{systems:[{id:'SYS',discipline:'plumbing'}],assignments:[],elements:[pipe('A',[0,0,2],[4,4,2]),pipe('B2',[0,0,2.5],[4,4,2.5]),{id:'EQ',category:'equipment',phase:'new',levelId:'L',geometry:{kind:'box',x:6,y:6,z:0,width:1,depth:1,height:1,rotation:0}}]}};
}
async function input(project=fixture()){
  return {project,expectedProjectSHA256:await hashJSON(project),pipes:['A','B2'].map(objectId=>({objectId,geometrySource:source,insulationM:.05,insulationSource:source})),zones:[{id:'ZONE',kind:'maintenance',hostId:'EQ',levelId:'L',minLocalM:[0,3,1.9],maxLocalM:[1,4,2.1],requiredClearanceM:.2,source},{id:'ROOM',kind:'headroom',hostId:'R',levelId:'L',minLocalM:[0,0,0],maxLocalM:[4,4,1.8],requiredClearanceM:.1,source}],pipePairs:[{aId:'A',bId:'B2',requiredClearanceM:.1,source}]};
}
const check=(r,kind,id)=>r.checks.find(x=>x.kind===kind&&(x.zoneId===id||kind==='pipe-pipe')&&x.objectIds[0]==='A');
test('box distance: diagonal AABB false positive, crossing, parallel, corner and endpoint',()=>{
  const a=[0,0,0],b=[4,4,0],lo=[0,3,-1],hi=[1,4,1],r=segmentBoxDistance(a,b,lo,hi);
  close(r.distanceM,Math.sqrt(2));vec(r.pipePointM,[2,2,0]);vec(r.boxPointM,[1,3,0]);
  close(segmentBoxDistance(a,b,[1,1,-1],[2,2,1]).distanceM,0);
  close(segmentBoxDistance([0,0,2],[4,0,2],[1,-1,0],[2,1,1]).distanceM,1);
  close(segmentBoxDistance([3,3,3],[4,4,4],[0,0,0],[1,1,1]).distanceM,Math.sqrt(12));
  close(segmentBoxDistance([4,4,0],[0,0,0],lo,hi).distanceM,r.distanceM);
});
test('finite segment pair: skew, crossing, collinear, parallel and endpoint witnesses',()=>{
  const a=[0,0,0],b=[4,0,0],c=[2,-1,3],d=[2,1,3],r=segmentSegmentDistance(a,b,c,d);
  close(r.distanceM,3);vec(r.aPointM,[2,0,0]);vec(r.bPointM,[2,0,3]);witnesses(r,a,b,c,d);
  close(segmentSegmentDistance(a,b,[2,-1,0],[2,1,0]).distanceM,0);
  close(segmentSegmentDistance(a,b,[1,0,0],[5,0,0]).distanceM,0);
  close(segmentSegmentDistance(a,b,[1,1,0],[5,1,0]).distanceM,1);
  close(segmentSegmentDistance(a,b,[5,1,0],[6,1,0]).distanceM,Math.sqrt(2));
  const near=segmentSegmentDistance(a,b,[0,1,0],[4,1-1e-10,0]);close(near.distanceM,1-1e-10);
});
test('240 deterministic independent references, symmetry and witness geometry',()=>{
  let seed=1234567;const rnd=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32),v=()=>Array.from({length:3},()=>20*rnd()-10);
  for(let i=0;i<120;i++){
    const a=v(),b=v(),c=v(),d=v(),l=v(),h=l.map(x=>x+.1+5*rnd());
    const r=segmentBoxDistance(a,b,l,h);close(r.distanceM,boxRef(a,b,l,h));vec(r.pipePointM,lerp(a,b,r.pipeParameter));close(len(minus(r.pipePointM,r.boxPointM)),r.distanceM);r.boxPointM.forEach((x,j)=>assert.ok(x>=l[j]-1e-8&&x<=h[j]+1e-8));
    const s=segmentSegmentDistance(a,b,c,d);close(s.distanceM,pairRef(a,b,c,d));close(s.distanceM,segmentSegmentDistance(c,d,a,b).distanceM);witnesses(s,a,b,c,d);
  }
});
test('current model world offsets, physical insulation, headroom and reserved space',async()=>{
  const o=await input(),before=JSON.stringify(o),r=await checkPipeClearances(o);vec(r.pipes[0].startM,[12,30,9]);vec(r.pipes[0].endM,[16,34,9]);vec(r.zones[0].minM,[12,33,8.9]);close(r.pipes[0].radiusM,.15);
  const z=check(r,'pipe-zone','ZONE'),room=check(r,'pipe-zone','ROOM'),pair=check(r,'pipe-pipe');close(z.distanceM,Math.sqrt(2));assert.equal(z.status,'clear-for-declared-envelope');close(room.envelopeGapM,.05);assert.equal(room.status,'insufficient-clearance');close(pair.envelopeGapM,.2);assert.equal(pair.status,'clear-for-declared-envelope');assert.equal(r.scopeClear,false);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);assert.equal(r.checks.length,5);assert.equal(JSON.stringify(o),before);assert.equal(r.projectSHA256,o.expectedProjectSHA256);assert.equal(r.inputsSHA256,await hashJSON(o));
});
test('contact, true envelope conflict, exact required clearance, positive margin',async()=>{
  const o=await input();o.zones=[o.zones[1]];o.zones[0].requiredClearanceM=0;
  for(const [height,required,status] of [[1.85,0,'contact-review'],[1.86,0,'envelope-conflict'],[1.8,.05,'boundary-review'],[1.8,.04,'clear-for-declared-envelope']]){
    o.zones[0].maxLocalM[2]=height;o.zones[0].requiredClearanceM=required;assert.equal(check(await checkPipeClearances(o),'pipe-zone','ROOM').status,status);
  }
});
test('actual save/edit/reopen, same-revision content change still rejected by hash',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'ta-pipe-'));try{const path=join(dir,'project.json'),o=await input();writeFileSync(path,JSON.stringify(o.project));const first=await checkPipeClearances(o);const p=JSON.parse(readFileSync(path,'utf8'));p.bim.elements[0].geometry.start[2]=p.bim.elements[0].geometry.end[2]=2.4;writeFileSync(path,JSON.stringify(p));const current=JSON.parse(readFileSync(path,'utf8'));await assert.rejects(checkPipeClearances({...o,project:current}),/SHA256/);const second=await checkPipeClearances(await input(current));assert.notEqual(first.projectSHA256,second.projectSHA256);assert.equal(check(second,'pipe-zone','ROOM').status,'clear-for-declared-envelope');assert.equal(check(second,'pipe-pipe').status,'envelope-conflict');}finally{rmSync(dir,{recursive:true,force:true});}
});
test('fail closed on missing sources, invalid geometry or host, duplicate pairs and bounded domain',async()=>{
  for(const mutate of [o=>delete o.pipes[0].insulationSource,o=>delete o.pipes[0].insulationM,o=>o.pipes[0].insulationM=-.1,o=>o.pipes[0].objectId='missing',o=>o.zones[0].hostId='R',o=>o.zones[1].maxLocalM[0]=21,o=>o.zones[0].minLocalM[2]=3,o=>delete o.zones[0].source,o=>o.pipePairs.push({...o.pipePairs[0],aId:'B2',bId:'A'}),o=>o.pipePairs[0].bId='A',o=>{o.zones=[];o.pipePairs=[];},o=>o.pipes=Array(201).fill(o.pipes[0])]){const o=await input();mutate(o);await assert.rejects(checkPipeClearances(o));}
  for(const mutate of [p=>p.bim.elements[0].geometry.section='rectangle',p=>p.bim.elements[0].phase='demolished',p=>p.bim.elements[0].systemId='unknown',p=>p.bim.elements[0].geometry.wallThickness=.2,p=>p.bim.elements[0].geometry.end=[0,0,2],p=>p.units='mm']){const p=fixture();mutate(p);await assert.rejects(checkPipeClearances(await input(p)));}
  assert.throws(()=>segmentBoxDistance([0,0,0],[0,0,0],[0,0,0],[1,1,1]),/degenerate/);assert.throws(()=>segmentSegmentDistance([0,0,0],[1e6,0,0],[1,1,1],[2,2,2]));
});
