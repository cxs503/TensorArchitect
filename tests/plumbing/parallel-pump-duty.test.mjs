import test from 'node:test';
import assert from 'node:assert/strict';
import {solveParallelPumpDuty as solve} from '../../dist/core/plumbing/parallel-pump-duty.js';
const src='public synthetic input';
const pump=(id,extra={})=>({id,enabled:true,shutoffHeadM:30,pumpCoefficient:1000,branchCoefficient:100,minimumFlowM3S:0,maximumFlowM3S:.15,curveSource:src,branchSource:src,stateSource:src,...extra});
const input=(pumps,extra={})=>({basis:'fixed-speed-parallel-quadratic-ideal-check-valves',pumps,system:{staticHeadM:5,coefficient:200,source:src},minimumFlowM3S:.01,minimumHeaderHeadM:0,dutySource:src,...extra});
const close=(a,b,t=1e-10)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(a),Math.abs(b)),`${a} != ${b}`);
test('one and identical parallel pumps match closed form; disabled pump contributes zero',()=>{
  for(let n=1;n<=8;n++){
    const r=solve(input([...Array.from({length:n},(_,i)=>pump('p'+i)),pump('off',{enabled:false})]));
    const q=Math.sqrt(25/(1100+200*n*n));assert.equal(r.status,'pass-given-inputs');close(r.operatingPoint.totalFlowM3S,n*q);close(r.operatingPoint.headerHeadM,5+200*n*n*q*q);assert.equal(r.operatingPoint.pumps.at(-1).flowM3S,0);assert.equal(r.readyForConstruction,false);
  }
});
test('independent flow-domain bisection across heterogeneous pumps',()=>{
  let maxError=0,maxResidual=0;
  for(let i=0;i<160;i++){
    const ps=Array.from({length:2+i%5},(_,j)=>pump('p'+j,{shutoffHeadM:20+(i*7+j*11)%18,pumpCoefficient:700+(i*13+j*19)%500,branchCoefficient:40+(i*3+j*5)%100,maximumFlowM3S:.12}));
    const x=input(ps,{system:{staticHeadM:5+i%3,coefficient:500+i*5,source:src}}),r=solve(x);
    // Independent total-flow domain: implied system head, branch flows and mass closure.
    let lo=0,hi=ps.reduce((q,p)=>q+p.maximumFlowM3S,0);
    const branch=(p,Q)=>Math.sqrt(Math.max(0,p.shutoffHeadM-x.system.staticHeadM-x.system.coefficient*Q*Q)/(p.pumpCoefficient+p.branchCoefficient));
    for(let j=0;j<100;j++){const q=(lo+hi)/2;if(ps.reduce((s,p)=>s+branch(p,q),0)>q)lo=q;else hi=q;}
    const Q=(lo+hi)/2;
    if(ps.some(p=>branch(p,Q)>p.maximumFlowM3S)){assert.equal(r.status,'outside-upper-flow-coverage');assert.equal(r.operatingPoint,null);continue;}
    assert.ok(r.operatingPoint);const o=r.operatingPoint;close(o.totalFlowM3S,Q);close(o.headerHeadM,x.system.staticHeadM+x.system.coefficient*Q*Q);
    for(let j=0;j<ps.length;j++)close(o.pumps[j].flowM3S,branch(ps[j],Q));
    maxError=Math.max(maxError,Math.abs(o.totalFlowM3S-Q),Math.abs(o.headerHeadM-x.system.staticHeadM-x.system.coefficient*Q*Q)/Math.max(1,o.headerHeadM));maxResidual=Math.max(maxResidual,o.normalizedResidual);
    assert.ok(o.checks.balanced);assert.equal(r.status,o.pumps.every(p=>p.state==='conducting')?'pass-given-inputs':'fail');
  }
  console.log(JSON.stringify({heterogeneousCases:160,maxError,maxResidual}));
});
test('weak enabled pump closes and must not pass; inadequate duty and lower flow reject',()=>{
  const r=solve(input([pump('strong'),pump('weak',{shutoffHeadM:4,pumpCoefficient:100,maximumFlowM3S:.1})]));assert.equal(r.status,'fail');assert.equal(r.operatingPoint.pumps[1].state,'check-valve-closed');assert.equal(r.operatingPoint.pumps[1].pumpHeadM,null);
  assert.equal(solve(input([pump('p')],{minimumFlowM3S:.3})).status,'fail');assert.equal(solve(input([pump('p',{minimumFlowM3S:.145})])).status,'fail');assert.equal(solve(input([pump('p')],{minimumHeaderHeadM:30})).status,'fail');
});
test('no extrapolation, no enabled pumps, no driving head',()=>{
  for(const [x,status] of [[input([pump('p',{maximumFlowM3S:.05})]),'outside-upper-flow-coverage'],[input([pump('p',{enabled:false})]),'no-enabled-pumps'],[input([pump('p')],{system:{staticHeadM:30,coefficient:200,source:src}}),'no-positive-flow']]){const r=solve(x);assert.equal(r.status,status);assert.equal(r.operatingPoint,null);}
});
test('invalid fields, curve limits, provenance and identities reject',()=>{
  const invalid=[{basis:'unknown'},{pumps:[]},{pumps:[pump('a'),pump('a')]},{pumps:[pump('a',{enabled:1})]},{pumps:[pump('a',{maximumFlowM3S:.3})]},{pumps:[pump('a',{minimumFlowM3S:.15})]},{pumps:[pump('a',{curveSource:''})]},{pumps:[pump('a',{branchCoefficient:-1})]},{pumps:[pump('a',{pumpCoefficient:NaN})]},{pumps:[pump('a',{extra:0})]},{minimumFlowM3S:0},{dutySource:''},{system:{staticHeadM:5,coefficient:0,source:src}},{minimumHeaderHeadM:Infinity}];
  for(const x of invalid)assert.throws(()=>solve(input([pump('p')],x)));assert.throws(()=>solve(input(Array(2))));
});
