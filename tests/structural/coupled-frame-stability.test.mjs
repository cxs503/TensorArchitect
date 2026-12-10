import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleCoupledFrameInitialStress,solveCoupledFrameStability} from '../../dist/core/structural/coupled-frame-stability.js';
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
