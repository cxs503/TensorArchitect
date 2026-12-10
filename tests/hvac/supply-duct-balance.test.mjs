import {test} from 'node:test';
import assert from 'node:assert/strict';
import {solveSupplyDuctBalance as solve} from '../../dist/core/hvac/supply-duct-balance.js';
const duct=(id,parentId,section={shape:'rectangular',widthM:1,heightM:1})=>({id,parentId,section,lengthM:10,darcyFactor:.02,localK:1,maxVelocityMS:10,source:'synthetic geometry and K',limitSource:'synthetic velocity'});
const terminal=(id,ductId,flowM3S,requiredTotalPressurePa)=>({id,ductId,flowM3S,requiredTotalPressurePa,maxBalancingLossPa:1000,source:'synthetic terminal',limitSource:'synthetic balance limit'});
const fixture=()=>({rootId:'fan',densityKgM3:1.2,densitySource:'synthetic density',fan:{availableTotalPressurePa:1000,availableFlowM3S:10,efficiency:.5,basis:'coincident-guaranteed-envelope',source:'synthetic jointly guaranteed pressure/flow envelope'},ducts:[duct('main','fan'),duct('a','main'),duct('b','main')],terminals:[terminal('ta','a',1,20),terminal('tb','b',2,30)]});
let maxError=0;
function near(a,b){const err=Math.abs(a-b)/Math.max(1,Math.abs(b));maxError=Math.max(maxError,err);assert.ok(err<=1e-10,`${a} != ${b}`);}
test('analytic branched total pressure, balancing and power',()=>{
  const r=solve(fixture());assert.equal(r.status,'pass-given-inputs');near(r.totalFlowM3S,3);near(r.requiredTotalPressurePa,39.36);near(r.terminals[0].balancingLossPa,12.16);near(r.airPowerW,118.08);near(r.shaftPowerW,236.16);near(r.powerResidualW,0);near(r.massResidualKgS,0);assert.deepEqual(r.criticalTerminalIds,['tb']);assert.equal(r.operatingPointSolved,false);assert.equal(r.regulatoryComplianceChecked,false);
});
test('250 independent terminal-path enumerations, shuffled tree and mixed sections',()=>{
  let seed=28471;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let i=0;i<250;i++){
    const x=fixture();x.ducts=[duct('a','trunk'),duct('c','branch'),duct('branch','trunk'),duct('b','branch'),duct('trunk','fan')];x.terminals=['a','b','c'].map((k,j)=>terminal('t'+k,k,.1+rand(),10+rand()*50));
    for(const d of x.ducts){d.section=rand()<.5?{shape:'round',diameterM:.5+rand()}:{shape:'rectangular',widthM:.5+rand(),heightM:.5+rand()};d.lengthM=rand()*50;d.darcyFactor=.01+rand()*.04;d.localK=rand()*5;}
    const refs=x.terminals.map(t=>{const path=[];let k=t.ductId;while(k!==x.rootId){const d=x.ducts.find(z=>z.id===k);path.push(d);k=d.parentId;}return {t,path};});
    const losses=new Map(x.ducts.map(d=>{const q=refs.filter(z=>z.path.includes(d)).reduce((s,z)=>s+z.t.flowM3S,0),s=d.section;const a=s.shape==='round'?Math.PI*(s.diameterM/2)**2:s.widthM*s.heightM,p=s.shape==='round'?Math.PI*s.diameterM:2*(s.widthM+s.heightM);return [d.id,{q,loss:x.densityKgM3/2*(q/a)**2*(d.localK+d.darcyFactor*d.lengthM*p/(4*a))}];}));
    const expected=refs.map(z=>z.t.requiredTotalPressurePa+z.path.reduce((s,d)=>s+losses.get(d.id).loss,0)), pressure=Math.max(...expected),q=x.terminals.reduce((s,t)=>s+t.flowM3S,0);const r=solve(x);near(r.requiredTotalPressurePa,pressure);near(r.totalFlowM3S,q);near(r.airPowerW,q*pressure);near(r.powerResidualW,0);near(r.massResidualKgS,0);assert.ok(r.conserved);r.ducts.forEach(d=>{near(d.flowM3S,losses.get(d.id).q);near(d.totalPressureLossPa,losses.get(d.id).loss);});r.terminals.forEach((t,j)=>near(t.balancingLossPa,pressure-expected[j]));
  }
  console.log('250 reference cases; max normalized error',maxError);
});
test('capacity, balancing, velocity failures and exact zero loss',()=>{
  const x=fixture();x.fan.availableTotalPressurePa=39;x.terminals[0].maxBalancingLossPa=12;x.ducts[0].maxVelocityMS=2;x.fan.availableFlowM3S=2;
  const r=solve(x);assert.equal(r.status,'fail');assert.equal(r.fanPassed,false);assert.equal(r.terminals[0].balancingPassed,false);assert.equal(r.ducts[0].velocityPassed,false);
  const y=fixture();y.ducts.forEach(d=>{d.localK=0;d.lengthM=0;});y.terminals.forEach(t=>{t.requiredTotalPressurePa=0;t.maxBalancingLossPa=0;});const z=solve(y);assert.equal(z.requiredTotalPressurePa,0);assert.equal(z.airPowerW,0);assert.equal(z.status,'pass-given-inputs');
});
test('invalid topology, missing evidence, invalid ranges and object shape rejected',()=>{
  const mutations=[x=>x.ducts[0].parentId='missing',x=>x.ducts[0].parentId='a',x=>x.ducts[1].id='main',x=>x.terminals.pop(),x=>x.terminals[0].ductId='main',x=>x.terminals[1].ductId='a',x=>x.terminals[1].id='ta',x=>x.densityKgM3=NaN,x=>delete x.densitySource,x=>x.ducts[0].source='',x=>x.ducts[0].section.widthM=0,x=>x.ducts[0].darcyFactor=0,x=>x.fan.efficiency=0,x=>x.fan.basis='independent-maxima',x=>x.terminals[0].flowM3S=0,x=>x.ducts[0].section.widthM=.02,x=>x.ducts[0].extra=1,x=>delete x.ducts[1],x=>Object.defineProperty(x.ducts[0],'source',{get:()=> 'fake'})];
  for(const mutate of mutations){const x=fixture();mutate(x);assert.throws(()=>solve(x));}
});
