import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fullCylinderSlabSweep,checkSlabPenetrations} from '../../dist/core/mep-layout/slab-penetration.js';
import {hashJSON} from '../../dist/core/production-data.js';
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8,`${a} != ${b}`),vec=(a,b)=>{assert.equal(a.length,b.length);a.forEach((x,i)=>close(x,b[i]));};
const ring=(x,y,X,Y)=>[[x,y],[X,y],[X,Y],[x,Y]],src='public synthetic drawing and installation conditions';
function fixture(){return {format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'P',revision:7,buildings:[{id:'B',x:12,y:30}],levels:[{id:'L1',buildingId:'B',elevation:7},{id:'L2',buildingId:'B',elevation:10}],bim:{systems:[{id:'SYS',discipline:'plumbing'}],elements:[{id:'P1',category:'pipe',phase:'new',levelId:'L1',systemId:'SYS',geometry:{kind:'segment',section:'circle',start:[4,5,1],end:[6,5,5],diameter:.2,wallThickness:.01}},{id:'S1',category:'slab',phase:'existing',levelId:'L2',geometry:{kind:'extrusion',profile:ring(0,0,10,10),holes:[ring(4.6,4.7,5.5,5.3)],z:0,height:.3}}]}};}
async function input(project=fixture()){return {project,expectedProjectSHA256:await hashJSON(project),crossings:[{pipeId:'P1',slabId:'S1',geometrySource:src,insulationM:.025,insulationSource:src,radialAllowanceM:.025,allowanceSource:src}]};}
const check=async p=>(await checkSlabPenetrations(await input(p))).checks[0];

test('vertical pipe, full slab, exact flat-ended cylinder support',()=>{
 const q=fullCylinderSlabSweep([2,3,-1],[2,3,2],0,.5,.2);vec(q.axisAtBottomM,[2,3,0]);vec(q.axisAtTopM,[2,3,.5]);vec(q.sweptXY.min,[1.8,2.8]);vec(q.sweptXY.max,[2.2,3.2]);close(q.endInsetM,0);assert.deepEqual(q,fullCylinderSlabSweep([2,3,2],[2,3,-1],0,.5,.2));
});
test('inclined pipe has larger aperture than diameter and centre shifts across slab',()=>{
 const q=fullCylinderSlabSweep([0,0,-2],[4,2,2],0,.3,.15);vec(q.axisAtBottomM,[2,1,0]);vec(q.axisAtTopM,[2.3,1.15,.3]);vec(q.halfWidthsM,[.15*Math.sqrt(2),.15*Math.sqrt(1.25)]);vec(q.sweptXY.min,[2-.15*Math.sqrt(2),1-.15*Math.sqrt(1.25)]);vec(q.sweptXY.max,[2.3+.15*Math.sqrt(2),1.15+.15*Math.sqrt(1.25)]);
});
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);};
// Independent parametrization: construct the physical perpendicular circular
// cross section, intersect each axial generator with horizontal planes.
// Extrema derived in the independent radial basis and sampled for enclosure.
test('100 deterministic independent 3D radial-basis references and sampled surfaces',()=>{
 let seed=32661;const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
 for(let i=0;i<100;i++){
  const a=[rnd()*20-10,rnd()*20-10,-3],b=[rnd()*20-10,rnd()*20-10,4],r=.02+.18*rnd(),z0=-.2,z1=.2+.3*rnd(),d=b.map((x,j)=>x-a[j]),u=unit(d),v=unit(cross(u,[1,0,0])),w=cross(u,v),s=fullCylinderSlabSweep(a,b,z0,z1,r);
  const centre=z=>a.slice(0,2).map((x,k)=>x+(z-a[2])/u[2]*u[k]);
  const coeff=axis=>[v,w].map(t=>r*(t[axis]-u[axis]*t[2]/u[2]));
  for(let k=0;k<2;k++){const ext=Math.hypot(...coeff(k));close(s.halfWidthsM[k],ext);close(s.sweptXY.min[k],Math.min(centre(z0)[k],centre(z1)[k])-ext);close(s.sweptXY.max[k],Math.max(centre(z0)[k],centre(z1)[k])+ext);}
  for(const z of [z0,(z0+z1)/2,z1])for(let j=0;j<128;j++){const th=2*Math.PI*j/128,rad=v.map((x,k)=>r*(x*Math.cos(th)+w[k]*Math.sin(th))),t=(z-a[2]-rad[2])/u[2],pt=a.map((x,k)=>x+rad[k]+t*u[k]);close(pt[2],z);close(dot(rad,u),0);for(let k=0;k<2;k++)assert.ok(pt[k]>=s.sweptXY.min[k]-1e-8&&pt[k]<=s.sweptXY.max[k]+1e-8);}
 }
});
test('world BIM host/pipe on distinct storeys, geometry candidate and actual aperture fit',async()=>{
 const o=await input(),before=JSON.stringify(o),r=await checkSlabPenetrations(o),q=r.checks[0];vec(q.bare.axisAtBottomM,[17,35,10]);vec(q.bare.axisAtTopM,[17.15,35,10.3]);const hw=.15*Math.sqrt(1.25);vec(q.candidateOpening.minM,[17-hw,34.85]);vec(q.candidateOpening.maxM,[17.15+hw,35.15]);close(q.candidateOpening.widthM,.15+2*hw);close(q.candidateOpening.depthM,.3);close(q.bestInstallationMarginM,.3-.15);assert.equal(q.status,'clear-for-declared-crossing');assert.equal(r.scopeClear,true);assert.equal(r.readyForConstruction,false);assert.equal(q.candidateOpening.structuralApproval,false);assert.equal(r.inputsSHA256,await hashJSON(o));assert.equal(JSON.stringify(o),before);q.candidateOpening.bottomCornersM.forEach(v=>close(v[2],10));q.candidateOpening.topCornersM.forEach(v=>close(v[2],10.3));
});
test('no opening, bare conflict, bare contact, insulation conflict, installation conflict and tolerance review',async()=>{
 const cases=[ [null,'no-modeled-opening'],[.09,'bare-pipe-not-contained'],[.1,'bare-boundary-review'],[.11,'insulation-not-contained'],[.125,'insulation-boundary-review'],[.14,'installation-allowance-insufficient'],[.15,'installation-boundary-review'],[.16,'clear-for-declared-crossing'] ];
 for(const [half,status] of cases){const p=fixture();p.bim.elements[1].geometry.holes=half===null?[]:[ring(4.6,5-half,5.5,5+half)];assert.equal((await check(p)).status,status);}
});
test('actual save/edit/reopen rejects stale hash even if revision unchanged, picks current hole',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'ta-slab-'));try{const path=join(dir,'project.json'),o=await input();writeFileSync(path,JSON.stringify(o.project));const first=await checkSlabPenetrations(o),p=JSON.parse(readFileSync(path,'utf8'));p.bim.elements[1].geometry.holes=[ring(1,1,2,2),ring(4.95,4.96,5.1,5.04)];writeFileSync(path,JSON.stringify(p));const reopened=JSON.parse(readFileSync(path,'utf8'));await assert.rejects(checkSlabPenetrations({...o,project:reopened}),/SHA256/);const next=await checkSlabPenetrations(await input(reopened));assert.notEqual(first.projectSHA256,next.projectSHA256);assert.equal(next.checks[0].status,'bare-pipe-not-contained');assert.equal(next.checks[0].bestInstallationHoleIndex,1);assert.equal(next.scopeClear,false);}finally{rmSync(dir,{recursive:true,force:true});}
});
test('reject partial, near-horizontal or boundary crossings, unsupported or invalid inputs',async()=>{
 for(const [a,b,r] of [[[0,0,-.05],[2,0,1],.1],[[0,0,0],[2,0,0],.1],[[0,0,-1],[1000,0,-.9],.1]])assert.throws(()=>fullCylinderSlabSweep(a,b,0,.2,r));
 for(const mutate of [p=>{p.bim.elements[0].geometry.start=[.05,5,1];p.bim.elements[0].geometry.end=[.05,5,5];},p=>p.bim.elements[0].geometry.end=[6,5,3.1],p=>p.bim.elements[1].geometry.profile=[[0,0],[10,0],[9,9],[0,10]],p=>p.bim.elements[1].geometry.holes=[ring(0,1,2,2)],p=>p.bim.elements[1].geometry.holes=[ring(1,1,2,2),ring(2,1,3,2)],p=>p.bim.elements[0].phase='demolished',p=>p.bim.elements[0].geometry.section='rectangle',p=>p.bim.elements[1].geometry.kind='box',p=>p.bim.elements[0].geometry.wallThickness=.2,p=>p.bim.elements[0].systemId='unknown',p=>p.units='mm']){const p=fixture();mutate(p);await assert.rejects(check(p));}
 for(const mutate of [o=>delete o.crossings[0].allowanceSource,o=>delete o.crossings[0].insulationM,o=>o.crossings[0].radialAllowanceM=-.1,o=>o.crossings.push({...o.crossings[0]}),o=>o.crossings=[],o=>o.crossings[0].pipeId='unknown']){const o=await input();mutate(o);await assert.rejects(checkSlabPenetrations(o));}
});

// Equipment suspension geometry, same registered slab-specialist chain.
import "./equipment-suspension-geometry.test.mjs";
