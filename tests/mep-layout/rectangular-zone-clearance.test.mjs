import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON} from '../../dist/core/production-data.js';
import {rectangularZoneRelation as relation,checkRectangularZoneClearances as check} from '../../dist/core/mep-layout/rectangular-zone-clearance.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8,`${a} != ${b}`);
function fixture(){return {project:{format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'P',revision:2,buildings:[{id:'B',x:10,y:20,width:10,depth:10}],levels:[{id:'L',buildingId:'B',elevation:4,height:4},{id:'U',buildingId:'B',elevation:8,height:4}],spaces:[{id:'R',levelId:'L',x:0,y:0,width:8,depth:8}],bim:{systems:[{id:'AIR',discipline:'mechanical'},{id:'POWER',discipline:'electrical'}],elements:[{id:'D',levelId:'L',phase:'new',category:'duct',systemId:'AIR',geometry:{kind:'segment',section:'rectangle',start:[1,2,3.3],end:[5,2,3.3],width:.4,height:.4,wallThickness:.01}},{id:'E',levelId:'L',phase:'existing',category:'equipment'}]}},checks:[{segmentId:'D',geometrySource:'synthetic modeled geometry',wrappingM:.05,wrappingSource:'synthetic wrapping',zone:{id:'Z',kind:'headroom',hostId:'R',levelId:'L',minLocalM:[2,1,0],maxLocalM:[4,3,3],requiredClearanceM:.02,source:'synthetic reservation'}}]};}
const run=async f=>check({...f,expectedProjectSHA256:await hashJSON(f.project)});
// Independent corner enumeration with closed-form transverse axes; compare
// explicit projection intervals rather than centre/half-extent formula.
function reference(a,b,w,h,lo,hi){const d=b.map((q,i)=>q-a[i]),len=Math.hypot(...d),[l,m,n]=d.map(x=>x/len);let x,y;
  if(Math.abs(n)>.99){const t=Math.hypot(l,n);x=[n/t,0,-l/t];y=[-m*l/t,t,-m*n/t];}else{const t=Math.hypot(l,m);x=[-m/t,l/t,0];y=[-n*l/t,-n*m/t,t];}
  const p=[a,b].flatMap(v=>[-1,1].flatMap(i=>[-1,1].map(j=>v.map((q,k)=>q+i*w*x[k]/2+j*h*y[k]/2))));
  const q=[lo[0],hi[0]].flatMap(i=>[lo[1],hi[1]].flatMap(j=>[lo[2],hi[2]].map(k=>[i,j,k])));
  const unitAxes=[[1,0,0],[0,1,0],[0,0,1]],rot=[x,y,[l,m,n]],normals=[...unitAxes,...rot,...rot.flatMap(v=>[[0,-v[2],v[1]],[v[2],0,-v[0]],[-v[1],v[0],0]])];
  let gap=-Infinity;
  for(const axis of normals){const t=Math.hypot(...axis);if(t<=1e-14)continue;const proj=v=>v.reduce((s,z,k)=>s+z*axis[k]/t,0),P=p.map(proj),Q=q.map(proj);gap=Math.max(gap,Math.min(...P)-Math.max(...Q),Math.min(...Q)-Math.max(...P));}
  return gap;
}
test('analytic finite ends, overlap, contact, separation and diagonal envelope',()=>{
  for(const [lo,hi,expected,gap] of [[[1,-1,-1],[3,1,1],'overlap',-1.5],[[4,-1,-1],[5,1,1],'boundary-review',0],[[4.1,-1,-1],[5,1,1],'separated',.1],[[1,.6,-1],[3,1,1],'separated',.1]]){const r=relation([0,0,0],[4,0,0],1,1,lo,hi);assert.equal(r.relation,expected);near(r.maxSignedProjectionGapM,gap);}
  assert.equal(relation([0,0,0],[4,4,0],.1,.1,[0,3,0],[.1,3.1,1]).relation,'separated');
});
test('240 independent vertex projection cases including near-vertical section switch and reversed endpoints',()=>{let seed=20711,max=0;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);for(let i=0;i<240;i++){const a=[10,20,1],angle=rand()*2*Math.PI,s=i<8?[.141,.143,.145,.147][i%4]:rand()*3;let b=[10+4*s*Math.cos(angle),20+4*s*Math.sin(angle),5];const A=i%2?b:a,B=i%2?a:b,w=.1+rand(),h=.1+rand(),lo=[8+rand()*5,18+rand()*5,rand()*5],hi=lo.map(x=>x+.1+rand()*2);const r=relation(A,B,w,h,lo,hi),g=reference(A,B,w,h,lo,hi);max=Math.max(max,Math.abs(g-r.maxSignedProjectionGapM));near(g,r.maxSignedProjectionGapM);assert.equal(r.relation,g>1e-8?'separated':g< -1e-8?'overlap':'boundary-review');}console.log('240 vertex-reference cases; max gap error',max);});
test('bare, wrapping, conservative clearance and cross-level local geometry',async()=>{
  for(const [z,status] of [[3.15,'bare-envelope-conflict'],[3.2,'bare-boundary-review'],[3.23,'wrapping-envelope-conflict'],[3.25,'wrapping-boundary-review'],[3.26,'clearance-review'],[3.3,'clear-for-declared-envelope']]){const f=fixture();for(const k of ['start','end'])f.project.bim.elements[0].geometry[k][2]=z;const c=(await run(f)).checks[0];assert.equal(c.status,status);}
  const f=fixture(),g=f.project.bim.elements[0].geometry;f.project.bim.elements[0].levelId='U';g.start[2]-=4;g.end[2]-=4;f.project.buildings[0].x=10000;const r=await run(f);assert.equal(r.scopeClear,true);near(r.checks[0].segmentWorldStartM[2],7.3);near(r.checks[0].zoneWorldMinM[0],10002);near(r.checks[0].wrappedRelation.maxSignedProjectionGapM,.05);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
  const t=fixture();t.project.bim.elements[0].category='cabletray';t.project.bim.elements[0].systemId='POWER';Object.assign(t.checks[0].zone,{kind:'maintenance',hostId:'E'});assert.equal((await run(t)).scopeClear,true);
});
test('invalid bounds, duplicate checks, stale or conflicting zone and wrong host/system reject',async()=>{
  for(const mutate of [f=>f.checks[0].zone.maxLocalM[0]=9,f=>f.checks[0].zone.minLocalM[0]=-1,f=>f.checks[0].zone.maxLocalM[2]=0,f=>delete f.checks[0].wrappingSource,f=>f.checks[0].zone.requiredClearanceM=-1,f=>f.project.bim.elements[0].systemId='POWER',f=>f.project.bim.elements[0].phase='demolished',f=>f.project.bim.elements[0].geometry.end=f.project.bim.elements[0].geometry.start,f=>f.project.bim.elements[0].geometry.wallThickness=.2,f=>f.checks.push(structuredClone(f.checks[0])),f=>f.checks[0].zone.hostId='E',f=>f.project.bim.assignments=[{objectId:'R',phase:'demolished'}],f=>{f.project.bim.elements.push({...structuredClone(f.project.bim.elements[0]),id:'D2'});const c=structuredClone(f.checks[0]);c.segmentId='D2';c.zone.requiredClearanceM=.3;f.checks.push(c);}]){const f=fixture();mutate(f);await assert.rejects(run(f));}
});
test('actual edit/save/reopen changes headroom result and rejects stale SHA',async()=>{const f=fixture(),old=await hashJSON(f.project),dir=await mkdtemp(join(tmpdir(),'rect-zone-'));try{const file=join(dir,'project.json');await writeFile(file,JSON.stringify(f.project));const before=await run(f);assert.equal(before.scopeClear,true);const p=JSON.parse(await readFile(file,'utf8'));p.bim.elements[0].geometry.height=.8;p.revision++;await writeFile(file,JSON.stringify(p));f.project=JSON.parse(await readFile(file,'utf8'));await assert.rejects(check({...f,expectedProjectSHA256:old}),/stale/);const after=await run(f);assert.equal(after.checks[0].status,'bare-envelope-conflict');assert.equal(after.scopeClear,false);assert.notEqual(after.projectSHA256,old);}finally{await rm(dir,{recursive:true,force:true});}});

import './finished-room-rectangular-clearance.test.mjs';

import './ceiling-opening-equipment.test.mjs';

import "./equipment-service-envelope.test.mjs";
