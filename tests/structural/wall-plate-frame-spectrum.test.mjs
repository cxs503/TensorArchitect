import test from 'node:test';
import assert from 'node:assert/strict';
import {modalFixture} from './wall-plate-frame-modal.test.mjs';
import {assembleWallPlateFrameDynamics} from '../../dist/core/structural/wall-plate-frame-modal.js';
import {solveWallPlateFrameSpectrum} from '../../dist/core/structural/wall-plate-frame-spectrum.js';
import {solvePositiveDefinite} from '../../dist/core/bim-engineering-math.js';
const source='Public synthetic constant pseudo-acceleration benchmark';
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),mul=(A,v)=>A.map(r=>dot(r,v));
const rel=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]))/Math.max(1e-30,Math.hypot(...b));
const close=(a,b,t=1e-10)=>assert.ok(Math.abs(a-b)<=t*Math.max(1e-30,Math.abs(a),Math.abs(b)),`${a} != ${b}`);
function fixture(axis='+X',direction='X',combination='CQC'){
 const {model,mass}=modalFixture(axis);return {format:'tensorarchitect-wall-plate-frame-spectrum',schemaVersion:1,model,mass,direction,combination,minimumEffectiveMassRatio:.01,spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source,dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:2,acceleration:2}]}};
}
test('constant Sa complete modal signed displacement and force sum reproduce independent static solution',()=>{
 for(const axis of ['+X','+Y'])for(const direction of ['X','Y','Z']){
  const p=fixture(axis,direction),r=solveWallPlateFrameSpectrum(p),a=assembleWallPlateFrameDynamics({model:p.model,mass:p.mass}),d=['X','Y','Z'].indexOf(direction),load=a.free.map(i=>2*dot(a.M[i],a.influence[d])),K=a.free.map(i=>a.free.map(j=>a.K[i][j])),expected=solvePositiveDefinite(K,load);
  const u=a.free.map(i=>r.modalResponses.reduce((s,m)=>s+m.sharedDisplacement[i],0)),f=a.free.map((_,i)=>r.modalResponses.reduce((s,m)=>s+m.modalInertiaOnFreeDofs[i],0));
  assert.ok(rel(u,expected)<=1e-7);assert.ok(rel(f,load)<=1e-7);assert.ok(r.execution.maxRelativeResidual<=1e-7);assert.equal(r.engineeringApproved,false);assert.equal(r.regulatoryComplianceChecked,false);assert.equal(r.readyForConstruction,false);
  const staticU=new Float64Array(a.nd);a.free.forEach((i,j)=>staticU[i]=expected[j]);const e=a.f.prepared[0],end=mul(e.k,mul(e.T,e.dofs.map(i=>staticU[i]))),sum=end.map((_,j)=>r.modalResponses.reduce((s,m)=>s+m.frameMembers[0].localEndForces[j],0));assert.ok(rel(sum,end)<=1e-7);
  const w=a.wall.elements[0],stress=mul(w.D,mul(w.B,w.dof.map(i=>staticU[a.wm[i]]))),sumW=stress.map((_,j)=>r.modalResponses.reduce((s,m)=>s+m.wallElements[0].stressPa[j],0));assert.ok(rel(sumW,stress)<=1e-7||Math.hypot(...stress)<1e-8&&Math.hypot(...sumW)<1e-8);
  const b=a.b.elements[0],{B,g}=a.b.matrix(b,0,0),ue=b.dof.map(i=>a.sign[i]*staticU[a.map[i]]),mom=mul(a.b.Db,mul(B,ue)),shear=mul(g,ue).map(x=>a.b.S*x);
  for(const [key,ref] of [['bendingMomentPerWidthNmPerM',mom],['transverseShearPerWidthNPerM',shear]]){const sum=ref.map((_,j)=>r.modalResponses.reduce((s,m)=>s+m.plateElements[0][key][j],0));assert.ok(rel(sum,ref)<=1e-7||Math.hypot(...ref)<1e-8&&Math.hypot(...sum)<1e-8);}
  for(const l of p.model.connections){const b=r.plateNodes.find(x=>x.id===l.plateNodeId),f=r.frameNodes.find(x=>x.id===l.frameNodeId);close(b.verticalDisplacementPeakM,f.displacementPeakM[2]);close(b.rotationXYPeakRad[0],f.rotationPeakRad[0]);close(b.rotationXYPeakRad[1],f.rotationPeakRad[1]);}
  console.log('static closure',axis,direction,JSON.stringify({displacement:rel(u,expected),force:rel(f,load),residual:r.execution.maxRelativeResidual,ratio:r.massCheck.ratio,member:rel(sum,end)}));
 }
});
test('SRSS and equal-damping CQC peak estimates match independent quadratic hand calculation and interpolation',()=>{
 for(const combination of ['SRSS','CQC']){
  const p=fixture('+X','X',combination);p.spectrum.points=[{period:0,acceleration:1},{period:2,acceleration:5}];const r=solveWallPlateFrameSpectrum(p),z=p.spectrum.dampingRatio;
  const v=r.modalResponses.map(m=>m.frameMembers[0].localEndForces[4]);let q=0;for(let i=0;i<v.length;i++){const T=r.modalResponses[i].periodS;close(r.modalResponses[i].spectralAccelerationMPerS2,1+2*T);for(let j=0;j<v.length;j++){const x=r.modalResponses[j].periodS/T,rho=combination==='SRSS'?+(i===j):8*z*z*(1+x)*Math.pow(x,1.5)/(Math.pow(1-x*x,2)+4*z*z*x*Math.pow(1+x,2));q+=v[i]*rho*v[j];}}
  close(r.frameMembers[0].localEndForcePeak[4],Math.sqrt(q));console.log('combination',combination,r.frameMembers[0].localEndForcePeak[4],Math.sqrt(q));
 }
 const p=fixture();p.minimumEffectiveMassRatio=1;const r=solveWallPlateFrameSpectrum(p);assert.equal(r.status,'requires-correction');assert.equal(r.massCheck.passed,false);assert.ok(r.massCheck.ratio<1);
 const zero=fixture();zero.spectrum.points.forEach(x=>x.acceleration=0);assert.ok(solveWallPlateFrameSpectrum(zero).frameMembers.every(e=>e.localEndForcePeak.every(x=>x===0)));
});
test('reject incomplete modal basis, wrong spectrum semantics and invalid sources/conditions',()=>{
 for(const change of [p=>p.direction='XY',p=>p.combination='ABS',p=>p.spectrum.source='',p=>p.spectrum.kind='absolute-acceleration',p=>p.spectrum.units.acceleration='g',p=>p.spectrum.dampingRatio=0,p=>p.spectrum.points[1].period=0,p=>p.spectrum.points[1].period=1e-6,p=>p.spectrum.points[0].acceleration=-1,p=>p.spectrum.outOfRange='clamp',p=>p.minimumEffectiveMassRatio=0,p=>p.model.plate.elements[0].pressurePa=1,p=>{p.model=modalFixture('+X',true).model;}]){const p=fixture();change(p);assert.throws(()=>solveWallPlateFrameSpectrum(p));}
});
