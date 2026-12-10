import test from 'node:test';
import assert from 'node:assert/strict';
import {solveITSecondMetallicFault as solve} from '../../dist/core/electrical/it-second-metallic-fault.js';
const keys=['lineFrom','faultFrom','protectiveConductor','faultTo','lineTo'];
const phases=['A','B','C'];
const base=()=>({earthingSystem:'IT',sourceModel:'ideal-floating-abc-series-only',phaseVoltageV:230,voltageSource:'synthetic',phaseFrom:'B',phaseTo:'C',loop:Object.fromEntries(keys.map((k,i)=>[k,{resistanceOhm:i===2?1:0,reactanceOhm:0,source:'synthetic'}]))});
let maxError=0;
function near(a,b){const e=Math.abs(a-b)/Math.max(1,Math.abs(a),Math.abs(b));maxError=Math.max(e,maxError);assert.ok(e<=1e-10,`${a} versus ${b}: ${e}`);}
// Independent rectangular modified nodal equations: four interior node voltages,
// five oriented branch currents, with fixed endpoint phasors; no series reduction.
function reference(v){
  const n=18,A=Array.from({length:n},()=>Array(n+1).fill(0));
  const E=k=>{const t=-2*Math.PI*phases.indexOf(k)/3;return [v.phaseVoltageV*Math.cos(t),v.phaseVoltageV*Math.sin(t)];};
  const endpoints=[E(v.phaseFrom),E(v.phaseTo)];
  function node(row,j,c,sign){if(j===0||j===5)A[row][n]-=sign*endpoints[j===0?0:1][c];else A[row][2*(j-1)+c]+=sign;}
  for(let j=1;j<=4;j++)for(let c=0;c<2;c++){const row=2*(j-1)+c;A[row][8+2*(j-1)+c]=1;A[row][8+2*j+c]=-1;}
  for(let j=0;j<5;j++){
    const {resistanceOhm:r,reactanceOhm:x}=v.loop[keys[j]],row=8+2*j;
    for(let c=0;c<2;c++){node(row+c,j,c,1);node(row+c,j+1,c,-1);}
    A[row][row]=-r;A[row][row+1]=x;A[row+1][row]=-x;A[row+1][row+1]=-r;
  }
  for(let k=0;k<n;k++){
    let p=k;for(let i=k+1;i<n;i++)if(Math.abs(A[i][k])>Math.abs(A[p][k]))p=i;
    [A[k],A[p]]=[A[p],A[k]];const d=A[k][k];assert.ok(Math.abs(d)>1e-12);
    for(let j=k;j<=n;j++)A[k][j]/=d;
    for(let i=0;i<n;i++)if(i!==k){const f=A[i][k];for(let j=k;j<=n;j++)A[i][j]-=f*A[k][j];}
  }
  const s=A.map(row=>row[n]);return {currents:keys.map((_,j)=>s.slice(8+2*j,10+2*j)),nodes:[endpoints[0],...Array.from({length:4},(_,j)=>s.slice(2*j,2*j+2)),endpoints[1]]};
}
test('analytic B-C resistive, zero segments and reversed direction',()=>{
  const v=base(),o=solve(v),i=230*Math.sqrt(3);near(o.loopCurrentA.magnitude,i);near(o.enclosureDifferenceV.magnitude,i);near(o.balance.sourceActiveW,i*i);near(o.balance.sourceReactiveVar,0);
  assert.equal(o.earthVoltageEstablished,false);assert.equal(o.protectiveClearingEstablished,false);assert.equal(o.regulatoryComplianceEstablished,false);
  const reversed=solve({...v,phaseFrom:'C',phaseTo:'B'});near(reversed.loopCurrentA.imag,-o.loopCurrentA.imag);
});
test('250 independent MNA references and conservation',()=>{
  let seed=713;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let t=0;t<250;t++){
    const v=base();v.phaseVoltageV=100+400*random();v.phaseFrom=phases[t%3];v.phaseTo=phases[(t%3+1+Math.floor(t/3)%2)%3];
    for(let j=0;j<5;j++){v.loop[keys[j]].resistanceOhm=(t+j)%7===0?0:0.02+4*random();v.loop[keys[j]].reactanceOhm=(t+j)%5===0?0:0.02+3*random();}
    const o=solve(v),ref=reference(v),p=o.balance;
    for(let j=0;j<5;j++){near(o.loopCurrentA.real,ref.currents[j][0]);near(o.loopCurrentA.imag,ref.currents[j][1]);near(o.elementDrops[j].voltageV.real,ref.nodes[j][0]-ref.nodes[j+1][0]);near(o.elementDrops[j].voltageV.imag,ref.nodes[j][1]-ref.nodes[j+1][1]);}
    near(p.kclResidualA,0);near(p.kvlResidualV/Math.max(1,o.drivingVoltageV.magnitude),0);near(p.activeResidualW/Math.max(1,Math.abs(p.sourceActiveW)),0);near(p.reactiveResidualVar/Math.max(1,Math.abs(p.sourceReactiveVar)),0);
  }
  console.log('max normalized error',maxError);
});
test('unsupported topology, same-phase, missing sources and singular loop rejected',()=>{
  const changes=[v=>v.earthingSystem='TN-S',v=>v.sourceModel='earth-return',v=>v.phaseTo=v.phaseFrom,v=>v.phaseTo='N',v=>v.phaseVoltageV=0,v=>v.phaseVoltageV=Infinity,v=>v.voltageSource=' ',v=>delete v.loop.lineTo,v=>v.loop.extra={},v=>v.loop.faultTo.resistanceOhm=-1,v=>v.loop.faultTo.reactanceOhm=NaN,v=>v.loop.lineFrom.source='',v=>v.loop.protectiveConductor.resistanceOhm=0,v=>v.loop.protectiveConductor.resistanceOhm=1e-10,v=>v.loop.faultFrom.extra=1,v=>Object.defineProperty(v.loop,'lineFrom',{get:()=>({}),enumerable:true})];
  for(const change of changes){const v=base();change(v);assert.throws(()=>solve(v));}
});
