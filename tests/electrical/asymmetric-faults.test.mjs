import test from 'node:test';
import assert from 'node:assert/strict';
import {solveAsymmetricFault} from '../../dist/core/electrical/asymmetric-faults.js';
const s='PUBLIC SYNTHETIC TEST — explicit parameters';
const z=(r,x)=>({r,x,source:s});
const base={faultType:'A-ground',lineVoltageV:400,voltageFactor:1,voltageSource:s,positiveSequence:z(.035,.08),negativeSequence:z(.04,.09),zeroSequence:z(.11,.19),faultImpedance:z(0,0)};
const close=(a,b,t=1e-10)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} vs ${b}`);
// Independent phase-domain calculation: construct the circulant Zabc directly,
// then solve E_a/(Zaa+Zf) or (Eb-Ec)/(Zbb+Zcc-Zbc-Zcb+Zf).
// No sequence-current fault formula or implementation helper used here.
const C=(r=0,i=0)=>({r,i});
const plus=(a,b)=>C(a.r+b.r,a.i+b.i),minus=(a,b)=>C(a.r-b.r,a.i-b.i);
const times=(a,b)=>C(a.r*b.r-a.i*b.i,a.r*b.i+a.i*b.r);
const scalar=(a,k)=>C(a.r*k,a.i*k);
const quotient=(a,b)=>{const d=b.r*b.r+b.i*b.i;return C((a.r*b.r+a.i*b.i)/d,(a.i*b.r-a.r*b.i)/d);};
const zi=v=>v?C(v.r,v.x):C();
function reference(p){
  const z0=zi(p.zeroSequence),z1=zi(p.positiveSequence),z2=zi(p.negativeSequence),zf=zi(p.faultImpedance);
  const a=C(-.5,Math.sqrt(3)/2),b=C(-.5,-Math.sqrt(3)/2);
  const diag=scalar(plus(plus(z0,z1),z2),1/3),off1=scalar(plus(plus(z0,times(a,z1)),times(b,z2)),1/3),off2=scalar(plus(plus(z0,times(b,z1)),times(a,z2)),1/3);
  const Z=[[diag,off1,off2],[off2,diag,off1],[off1,off2,diag]];
  const e=Array.from({length:3},(_,k)=>C(p.lineVoltageV*p.voltageFactor/Math.sqrt(3)*Math.cos(-2*Math.PI*k/3),p.lineVoltageV*p.voltageFactor/Math.sqrt(3)*Math.sin(-2*Math.PI*k/3)));
  let currents;
  if(p.faultType==='A-ground')currents=[quotient(e[0],plus(Z[0][0],zf)),C(),C()];
  else {const loop=plus(minus(plus(Z[1][1],Z[2][2]),plus(Z[1][2],Z[2][1])),zf),i=quotient(minus(e[1],e[2]),loop);currents=[C(),i,scalar(i,-1)];}
  const volts=e.map((v,i)=>Z[i].reduce((a,zij,j)=>minus(a,times(zij,currents[j])),v));return {currents,volts};
}
const cases=[base,{...base,faultImpedance:z(.25,.03)},{...base,zeroSequence:z(.8,.2),voltageFactor:.95},{...base,faultType:'B-C',faultImpedance:z(.1,.05)},{...base,faultType:'B-C',zeroSequence:null,voltageFactor:1.05},{...base,positiveSequence:z(.002,.4),negativeSequence:z(.15,.01),zeroSequence:z(.5,.03)}];
test('six independent phase-domain complex references and boundary/KCL residuals',()=>{
  let max=0;for(const p of cases){const got=solveAsymmetricFault(p),ref=reference(p);
    for(const [actual,expected] of [[got.phaseCurrentA,ref.currents],[got.phaseVoltageV,ref.volts]])for(let k=0;k<3;k++)for(const [g,r] of [[actual[k].real,expected[k].r],[actual[k].imag,expected[k].i]]){close(g,r);max=Math.max(max,Math.abs(g-r)/Math.max(1,Math.abs(r)));}
    close(got.balance.faultBoundaryCurrentA/Math.max(1,got.maxPhaseCurrentA),0);close(got.balance.residualKclA/Math.max(1,got.maxPhaseCurrentA),0);close(got.balance.faultBoundaryVoltageV/p.lineVoltageV,0);
    if(p.faultType==='A-ground')close(got.residualCurrentA,got.phaseCurrentA[0].magnitude);else close(got.residualCurrentA,0);
  } console.log('max component normalized error',max);
});
test('fault impedance and zero sequence sensitivity; B-C independent of Z0',()=>{
  const bolted=solveAsymmetricFault(base),resistive=solveAsymmetricFault({...base,faultImpedance:z(.25,.03)}),largeZ0=solveAsymmetricFault({...base,zeroSequence:z(.8,.2)});
  assert.ok(resistive.maxPhaseCurrentA<bolted.maxPhaseCurrentA);assert.ok(largeZ0.maxPhaseCurrentA<bolted.maxPhaseCurrentA);
  const ll=solveAsymmetricFault({...base,faultType:'B-C',zeroSequence:null}),ll2=solveAsymmetricFault({...base,faultType:'B-C',zeroSequence:z(200,300)});close(ll.maxPhaseCurrentA,ll2.maxPhaseCurrentA);close(ll.residualCurrentA,0);
  console.log('synthetic currents A',bolted.maxPhaseCurrentA,resistive.maxPhaseCurrentA,largeZ0.maxPhaseCurrentA,ll.maxPhaseCurrentA);
});
const curve={basis:'non-current-limiting-time-delay',measurement:'max-phase',source:s,limitSource:s,maximumAllowedClearingTimeS:.2,points:[{currentA:100,minimumOperatingTimeS:1,maximumClearingTimeS:2},{currentA:10000,minimumOperatingTimeS:.01,maximumClearingTimeS:.02}]};
test('independent inverse-current clearing time and explicit pass/fail/not-covered',()=>{
  const g=solveAsymmetricFault({...base,protection:curve});close(g.clearing.maximumClearingTimeS,200/g.maxPhaseCurrentA);close(g.clearing.minimumOperatingTimeS,100/g.maxPhaseCurrentA);assert.equal(g.clearing.status,'pass');
  assert.equal(solveAsymmetricFault({...base,protection:{...curve,maximumAllowedClearingTimeS:.01}}).clearing.status,'fail');
  const r=solveAsymmetricFault({...base,protection:{...curve,measurement:'residual'}});close(r.clearing.currentA,r.residualCurrentA);close(r.clearing.maximumClearingTimeS,g.clearing.maximumClearingTimeS);
  const ll=solveAsymmetricFault({...base,faultType:'B-C',protection:{...curve,measurement:'residual'}});assert.equal(ll.clearing.status,'not-covered');assert.equal(ll.clearing.maximumClearingTimeS,null);
  const tiny=solveAsymmetricFault({...base,positiveSequence:z(.0001,0),negativeSequence:z(.0001,0),zeroSequence:z(.0001,0),protection:curve});assert.equal(tiny.clearing.status,'not-covered');assert.equal(tiny.clearing.maximumClearingTimeS,null);
  assert.equal(g.selectivityCertified,false);assert.equal(g.regulatoryComplianceEstablished,false);assert.equal(solveAsymmetricFault(base).clearing.status,'not-provided');console.log('synthetic clearing s',g.clearing.maximumClearingTimeS);
});
test('reject unsupported, unsourced, singular, non-finite or malformed cases',()=>{
  const bad=[{faultType:'B-C-ground'},{zeroSequence:null},{voltageSource:' '},{faultImpedance:{r:0,x:0}},{lineVoltageV:Infinity},{voltageFactor:0},{positiveSequence:z(-1,0)},{positiveSequence:z(0,0),negativeSequence:z(0,0),zeroSequence:z(0,0)},{protection:{...curve,source:''}},{protection:{...curve,limitSource:''}},{protection:{...curve,basis:'current-limiting'}},{protection:{...curve,measurement:'unknown'}},{protection:{...curve,points:[curve.points[1],curve.points[0]]}},{protection:{...curve,points:[curve.points[0],{...curve.points[1],maximumClearingTimeS:3}]}}];
  for(const overrides of bad)assert.throws(()=>solveAsymmetricFault({...base,...overrides}));
});
