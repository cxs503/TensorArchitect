import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleCoupledFrameInitialStress,solveCoupledFrameStability,solveMultiSurfaceFrameStability,solveMultiSurfaceCombinationStability} from '../../dist/core/structural/coupled-frame-stability.js';
const src='Public synthetic stability reference',E=30e9;
export function fixture(scale=1,axis='+X',mixed=false){
 const xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[],H=3,other=axis==='+X'?1:3;
 xy.forEach(([x,y],i)=>{nodes.push({id:'B'+i,position:[x,y,0],restraints:Array(6).fill(true)},{id:'T'+i,position:[x,y,H],restraints:Array(6).fill(false)});members.push({id:'C'+i,from:'B'+i,to:'T'+i,materialId:'M',sectionId:'S',localY:[1,0,0]});});
 const model={format:'tensorarchitect-wall-plate-frame-coupling',schemaVersion:1,elevationM:H,elevationSource:src,frame:{id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A:.1,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'L',source:src,nodalLoads:xy.map((_,i)=>({nodeId:'T'+i,forces:[0,0,-scale*1e5*(mixed&&i===2?-2:1)],moments:[0,0,0]}))}]},plate:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:0,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({plateNodeId:'P'+i,frameNodeId:'T'+i,source:src})),wall:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM:[0,0,0],lengthM:2,heightM:H,subdivisionsU:1,subdivisionsV:1,EPa:E,nu:0,thicknessM:.1,sources:{geometry:src,material:src,mesh:src},nodes:[0,1,2,3].map(i=>({id:'W'+(i%2)+':'+Math.floor(i/2),fixed:[i<2,i<2],force:[0,0],supportSource:src,loadSource:src}))},wallConnections:[[0,'B0'],[1,'B'+other],[2,'T0'],[3,'T'+other]].map(([i,frameNodeId])=>({wallNodeId:'W'+(i%2)+':'+Math.floor(i/2),frameNodeId,source:src}))};
 return {format:'tensorarchitect-coupled-frame-stability',schemaVersion:1,referenceSource:src,maxLoadFactor:1e5,model};
}
const rel=(a,b)=>Math.abs(a-b)/Math.max(1e-30,Math.abs(b));
function verify(r){assert.ok(r.bracket.relativeWidth<=1e-8);assert.ok(r.criticalLoadFactorEstimate>0);assert.equal(r.engineeringApproved,false);assert.equal(r.regulatoryComplianceChecked,false);assert.equal(r.readyForConstruction,false);}
test('coupled initial stress scales inversely with proportional compression and swaps sign in tension',()=>{
 for(const axis of ['+X','+Y']){
  const a=solveCoupledFrameStability(fixture(1,axis)),b=solveCoupledFrameStability(fixture(2,axis)),t=solveCoupledFrameStability(fixture(-1,axis));verify(a);verify(b);
  assert.ok(rel(a.criticalLoadFactorEstimate,2*b.criticalLoadFactorEstimate)<1e-7);assert.ok(a.referenceAxialForces.every(x=>x.compressionN>0));assert.ok(t.referenceAxialForces.every(x=>x.compressionN<0));assert.equal(t.status,'not-detected-within-search');assert.equal(t.criticalLoadFactorEstimate,null);
  const high=solveCoupledFrameStability(fixture(a.criticalLoadFactorEstimate*1.1,axis));assert.equal(high.status,'requires-correction');assert.equal(high.stableAtReference,false);verify(high);
  console.log('stability',axis,JSON.stringify({factor:a.criticalLoadFactorEstimate,double:b.criticalLoadFactorEstimate,above:high.criticalLoadFactorEstimate,bracket:a.bracket,axial:a.referenceAxialForces.map(x=>x.compressionN)}));
 }
});
test('mixed signed forces, zero and explicit finite search cap',()=>{
 const p=fixture(1,'+X',true),r=solveCoupledFrameStability(p);verify(r);assert.ok(r.referenceAxialForces.some(x=>x.compressionN<0));assert.ok(r.referenceAxialForces.some(x=>x.compressionN>0));
 p.maxLoadFactor=1;const capped=solveCoupledFrameStability(p);assert.equal(capped.status,'not-detected-within-search');assert.equal(capped.bracket,null);assert.equal(capped.searchLimit,1);
 const zero=solveCoupledFrameStability(fixture(0));assert.equal(zero.criticalLoadFactorEstimate,null);assert.equal(zero.status,'not-detected-within-search');
 console.log('mixed stability',r.criticalLoadFactorEstimate,r.referenceAxialForces.map(x=>x.compressionN));
});
test('closed form local geometric stiffness is symmetric and translations have zero energy',()=>{
 const a=assembleCoupledFrameInitialStress(fixture().model);let err=0,scale=0;for(let i=0;i<a.nd;i++)for(let j=0;j<a.nd;j++){err=Math.max(err,Math.abs(a.G[i][j]-a.G[j][i]));scale=Math.max(scale,Math.abs(a.G[i][j]));}assert.ok(err/scale<=1e-10);
 for(let d=0;d<3;d++){const v=Array.from({length:a.nd},(_,i)=>i<a.f.ndof&&i%6===d?1:0),res=Math.max(...a.G.map(row=>Math.abs(row.reduce((s,k,j)=>s+k*v[j],0))));assert.ok(res/scale<=1e-10);}
});
test('reject invalid limits, omitted source, unsupported load and missing connections',()=>{
 for(const change of [p=>p.maxLoadFactor=.5,p=>p.maxLoadFactor=1e10,p=>p.referenceSource='',p=>delete p.referenceSource,p=>p.format='wrong',p=>p.model.frame.loadCases[0].memberLoads=[{memberId:'C0',forcePerLength:[1,0,0]}],p=>p.model.wallConnections.pop(),p=>p.model.plate.foundationModulusNPerM3=1]){const p=fixture();change(p);assert.throws(()=>solveCoupledFrameStability(p));}
});

import './coupled-residual-mass.test.mjs';

import {assembleMultiSurfaceFrameSystem,solveMultiSurfaceFrame} from '../../dist/core/structural/multi-surface-frame.js';
import {hashJSON} from '../../dist/core/production-data.js';
async function multiStabilityFixture(scale=1,soil=false){
 const seed=fixture(scale).model,frame=structuredClone(seed.frame),sha='c'.repeat(64),n=4;
 frame.sourceModelHash=sha;frame.sourceRevision=1;frame.nodes=[];frame.members=[];frame.loadCases[0].nodalLoads=[];
 const plates=[],walls=[],xy=[[0,0],[2,0],[2,2],[0,2]];
 for(let j=0;j<=n;j++)for(let i=0;i<4;i++)frame.nodes.push({id:'N'+j+'_'+i,position:[...xy[i],3*j],restraints:Array(6).fill(j===0)});
 for(let j=1;j<=n;j++){
  for(let i=0;i<4;i++){
   const id='C'+j+'_'+i;
   frame.members.push({...seed.frame.members[i],id,objectId:'OBJ'+id,from:'N'+(j-1)+'_'+i,to:'N'+j+'_'+i});
   frame.loadCases[0].nodalLoads.push({nodeId:'N'+j+'_'+i,forces:[0,0,-scale*1e5],moments:[0,0,0]});
  }
  const plate=structuredClone(seed.plate),wall=structuredClone(seed.wall);
  wall.originM[2]=3*(j-1);wall.nodes.forEach((v,i)=>v.fixed=[j===1&&i<2,j===1&&i<2]);
  plates.push({id:'P'+j,objectId:'SLAB'+j,model:plate,elevationM:3*j,elevationSource:src,connections:xy.map((_,i)=>({surfaceNodeId:'P'+i,frameNodeId:'N'+j+'_'+i,source:src}))});
  walls.push({id:'W'+j,objectId:'WALL'+j,model:wall,connections:[[0,0],[0,1],[1,0],[1,1]].map(([h,i])=>({surfaceNodeId:'W'+i+':'+h,frameNodeId:'N'+(j-1+h)+'_'+i,source:src}))});
 }
 const footings=soil?xy.map(([x,y],i)=>({id:'F'+i,objectId:'BASE'+i,nodeId:'N0_'+i,centerM:[x,y,0],lengthM:1,widthM:1,subgradeModulusNPerM3:i<2?2e9:1e9,source:src})):[];
 const model={frame,plates,walls,footings},staticRequest={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceRevision:1,expectedSourceModelSHA256:sha,expectedModelSHA256:await hashJSON(model)};
 return {format:'tensorarchitect-multi-surface-frame-stability',schemaVersion:1,staticRequest,referenceSource:src,maxLoadFactor:1e5};
}
// Independent 3-point Gauss slope integration, followed by diagonally scaled LDL pivots.
function independentGeometric(a,reference){
 const G=Array.from({length:a.nd},()=>Array(a.nd).fill(0));
 for(let k=0;k<a.f.prepared.length;k++){
  const e=a.f.prepared[k],L=e.L,P=reference.frameMembers[k].localEndForces[0];
  for(const [x,w] of [[.5-Math.sqrt(3/5)/2,5/18],[.5,4/9],[.5+Math.sqrt(3/5)/2,5/18]]){
   const slope=[6*(x*x-x)/L,1-4*x+3*x*x,6*(x-x*x)/L,3*x*x-2*x];
   for(const [d,sign] of [[[1,5,7,11],[1,1,1,1]],[[2,4,8,10],[1,-1,1,-1]]]){
    const v=Array.from({length:12},(_,i)=>d.reduce((sum,j,h)=>sum+slope[h]*sign[h]*e.T[j][i],0));
    for(let i=0;i<12;i++)for(let j=0;j<12;j++)G[e.dofs[i]][e.dofs[j]]+=P*L*w*v[i]*v[j];
   }
  }
 }
 return G;
}
function independentFactor(a,G,max){
 const free=a.free,sc=a.A.map((r,i)=>1/Math.sqrt(r[i]));
 function stable(l){
  const M=a.A.map((r,i)=>r.map((v,j)=>(v-l*G[free[i]][free[j]])*sc[i]*sc[j]));
  for(let k=0;k<M.length;k++){if(!(M[k][k]>0))return false;for(let i=k+1;i<M.length;i++)for(let j=i;j<M.length;j++){M[j][i]-=M[i][k]*M[j][k]/M[k][k];M[i][j]=M[j][i];}}
  return true;
 }
 let lo=0,hi=max;assert.ok(stable(lo)&&!stable(hi));
 for(let i=0;i<70;i++){const m=(lo+hi)/2;if(stable(m))lo=m;else hi=m;}
 return (lo+hi)/2;
}
test('four-storey initial-stress stability reuses bound coupled static reference and matches independent LDL/Gauss',async()=>{
 for(const soil of [false,true]){
  const p=await multiStabilityFixture(1,soil),r=await solveMultiSurfaceFrameStability(p),a=await assembleMultiSurfaceFrameSystem(p.staticRequest),staticResult=await solveMultiSurfaceFrame(p.staticRequest);
  verify(r);assert.equal(r.referenceScope.plateComponents,4);assert.equal(r.referenceScope.wallComponents,4);assert.equal(r.referenceAxialForces.length,16);
  assert.equal(r.modelSHA256,p.staticRequest.expectedModelSHA256);assert.equal(r.sourceRevision,1);assert.ok(r.stableAtReference);
  const ref=independentFactor(a,independentGeometric(a,staticResult),p.maxLoadFactor);
  assert.ok(rel(r.criticalLoadFactorEstimate,ref)<1e-6);
  assert.ok(r.referenceAxialForces.every(v=>v.compressionN>0));
  const double=await solveMultiSurfaceFrameStability(await multiStabilityFixture(2,soil));
  assert.ok(rel(r.criticalLoadFactorEstimate,2*double.criticalLoadFactorEstimate)<1e-7);
  assert.notEqual(double.modelSHA256,r.modelSHA256);
  assert.ok(Math.max(r.referenceStaticExecution.forceResidual,r.referenceStaticExecution.momentResidual,r.referenceStaticExecution.energyResidual)<=1e-8);
  if(soil)assert.ok(r.referenceFootingContact.every(f=>f.minPressurePa>0));
  const capped=await solveMultiSurfaceFrameStability({...p,maxLoadFactor:1});assert.equal(capped.status,'not-detected-within-search');assert.equal(capped.bracket,null);
  console.log('MULTI_STABILITY '+JSON.stringify({soil,freeDofs:r.execution.freeDofs,factor:r.criticalLoadFactorEstimate,independent:ref,double:double.criticalLoadFactorEstimate,bracket:r.bracket,staticExecution:r.referenceStaticExecution,contact:r.referenceFootingContact}));
 }
});
test('multi-storey stability rejects missing source, stale geometry or invalid support and noncompressive contact',async()=>{
 const p=await multiStabilityFixture();
 await assert.rejects(()=>solveMultiSurfaceFrameStability({...p,referenceSource:''}));
 const q=structuredClone(p);q.staticRequest.model.frame.sections[0].Iy*=2;
 await assert.rejects(()=>solveMultiSurfaceFrameStability(q),/binding/);
 const missing=structuredClone(p);missing.staticRequest.model.plates[1].connections.pop();missing.staticRequest.expectedModelSHA256=await hashJSON(missing.staticRequest.model);
 await assert.rejects(()=>solveMultiSurfaceFrameStability(missing));
 const zero=await multiStabilityFixture(0,true);await assert.rejects(()=>solveMultiSurfaceFrameStability(zero),/contact/);
});

async function combinationStabilityFixture(soil=false){
 const a=(await multiStabilityFixture(1,soil)).staticRequest,b=(await multiStabilityFixture(.5,soil)).staticRequest;
 b.model.frame.loadCases[0].nodalLoads[0].forces[2]*=1.5;
 b.expectedModelSHA256=await hashJSON(b.model);
 const combination=(id,x,y)=>({id,source:src,factors:[{caseId:'A',factor:x},{caseId:'B',factor:y}]});
 return {format:'tensorarchitect-multi-surface-combination-stability',schemaVersion:1,maxLoadFactor:100,
  combinationRequest:{format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,
   cases:[{id:'A',source:src,request:a},{id:'B',source:src,request:b}],
   combinations:[combination('base',1,0),combination('double',2,0),combination('signed',1,-1)]}};
}
test('explicit signed combinations each receive independent source-bound four-storey stability solves',async()=>{
 for(const soil of [false,true]){
  const p=await combinationStabilityFixture(soil),r=await solveMultiSurfaceCombinationStability(p);
  assert.equal(r.stabilityReviews.length,3);assert.equal(r.stableAtAllReferences,true);
  assert.equal(r.minimumDetectedFactor.combinationId,'double');assert.deepEqual(r.undetectedCombinationIds,[]);
  assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
  const factors=[];
  for(let i=0;i<3;i++){
   const c=r.combinationResult.results[i],s=r.stabilityReviews[i].stability;
   const a=await assembleMultiSurfaceFrameSystem(c.request),direct=await solveMultiSurfaceFrame(c.request);
   const independent=independentFactor(a,independentGeometric(a,direct),p.maxLoadFactor);
   verify(s);assert.equal(s.caseId,c.id);assert.equal(s.modelSHA256,c.request.expectedModelSHA256);
   assert.ok(rel(s.criticalLoadFactorEstimate,independent)<1e-6);
   for(const m of s.referenceAxialForces){assert.ok(rel(m.compressionN,direct.frameMembers.find(x=>x.id===m.id).localEndForces[0])<1e-10);}
   const loads=c.request.model.frame.loadCases[0].nodalLoads;
   for(const l of loads){
    const expected=p.combinationRequest.cases.reduce((sum,v,j)=>sum+c.factors[j].factor*(v.request.model.frame.loadCases[0].nodalLoads.find(x=>x.nodeId===l.nodeId)?.forces[2]??0),0);
    assert.equal(l.forces[2],expected);
   }
   factors.push({id:c.id,computed:s.criticalLoadFactorEstimate,independent,freeDofs:s.execution.freeDofs});
  }
  assert.ok(rel(factors[0].computed,2*factors[1].computed)<1e-7);
  assert.notEqual(r.stabilityReviews[0].modelSHA256,r.stabilityReviews[2].modelSHA256);
  const capped=await solveMultiSurfaceCombinationStability({...p,maxLoadFactor:1});
  assert.equal(capped.minimumDetectedFactor,null);assert.equal(capped.status,'candidate-finite-search');
  assert.equal(capped.undetectedCombinationIds.length,3);
  console.log('COMBINATION_STABILITY '+JSON.stringify({soil,factors,minimum:r.minimumDetectedFactor,capped:capped.undetectedCombinationIds}));
 }
});
test('combination stability rejects stale and mixed inputs and preserves instability as a candidate failure',async()=>{
 const p=await combinationStabilityFixture();
 for(const edit of [
  q=>q.combinationRequest.cases[0].request.model.frame.sections[0].Iy*=2,
  q=>q.combinationRequest.cases[1].request.expectedSourceRevision=2,
  q=>q.combinationRequest.combinations[0].factors.pop(),
  q=>q.combinationRequest.combinations[0].source='',
  q=>q.combinationRequest.combinations[0].factors.forEach(f=>f.factor=0),
  q=>q.maxLoadFactor=.5
 ]){const q=structuredClone(p);edit(q);await assert.rejects(()=>solveMultiSurfaceCombinationStability(q));}
 const high=structuredClone(p);high.combinationRequest.combinations[0].factors[0].factor=40;
 const r=await solveMultiSurfaceCombinationStability(high);
 assert.equal(r.status,'requires-correction');assert.deepEqual(r.unstableCombinationIds,['base']);
 assert.equal(r.stableAtAllReferences,false);assert.ok(r.minimumDetectedFactor.value<1);
 const soil=await combinationStabilityFixture(true);
 soil.combinationRequest.combinations[0].factors[0].factor=-1;
 await assert.rejects(()=>solveMultiSurfaceCombinationStability(soil),/contact/i);
 console.log('COMBINATION_NEGATIVES '+JSON.stringify({unstable:r.unstableCombinationIds,minimum:r.minimumDetectedFactor}));
});
