import test from 'node:test';
import assert from 'node:assert/strict';
import {screenRadialBackupProtection as solve} from '../../dist/core/electrical/radial-backup-protection.js';
const S='public synthetic assumptions',rng=(min,max=min)=>({min,max}),loop=(r,R=r,x=0,X=x)=>({resistanceMOhm:rng(r,R),reactanceMOhm:rng(x,X),source:S});
const dev=(id,t)=>({id,basis:'non-current-limiting-monotone-time-bounds',source:S,breakingCapacityMA:10000000,points:[{currentMA:100000,minimumOperationUS:t,maximumClearingUS:t+10000},{currentMA:10000000,minimumOperationUS:t-10000,maximumClearingUS:t}]});
const edge=(id,from,to,r,t)=>({id,from,to,phaseLoop:loop(r,r+5,2,3),peLoop:loop(r,r+5,1,2),device:dev('d'+id,t)});
const fault=nodeId=>({nodeId,faultLoop:loop(0,10),maximumClearingUS:500000,source:S});
const sample=()=>({basis:'single-primary-stuck-closed-independent-upstream',network:{basis:'radial-tns-a-pe-unloaded',sending:{id:'s',voltageMV:rng(220000,240000),loop:loop(20,30,10,15),source:S},branches:[edge('1','s','a',20,300000),edge('2','a','b',40,180000),edge('3','b','c',60,60000),edge('4','a','d',50,120000)],scenarios:['a','b','c','d'].map(fault),marginUS:30000,marginSource:S},sourceDevice:dev('main',600000),backupScenarios:['a','b','c','d'].map(nodeId=>({nodeId,maximumClearingUS:700000,source:S}))});
const at=(y,id)=>y.results.find(r=>r.nodeId===id);
test('128 independent constant-time envelopes: integer timing and exact path bindings',()=>{
  let maxErrorUS=0;for(let i=0;i<128;i++){
    const x=sample(),times=[600000+i*91,300000+i*53,180000+i*29,60000+i*11,120000+i*13];
    [x.sourceDevice,...x.network.branches.map(b=>b.device)].forEach((d,j)=>d.points.forEach(p=>{p.minimumOperationUS=times[j];p.maximumClearingUS=times[j]+1000;}));
    const y=solve(x);assert.equal(y.status,'pass-given-bounds');
    for(const [id,path,primary,backup,backIndex,ups] of [['a',['1'],'d1','main',0,[]],['b',['1','2'],'d2','d1',1,[0]],['c',['1','2','3'],'d3','d2',2,[0,1]],['d',['1','4'],'d4','d1',1,[0]]]){
      const r=at(y,id);assert.deepEqual(r.faultPathIds,path);assert.equal(r.failedPrimaryDeviceId,primary);assert.equal(r.backupDeviceId,backup);
      const expected=times[backIndex]+1000;maxErrorUS=Math.max(maxErrorUS,Math.abs(r.backupClearing.maximumClearingUS-expected));assert.equal(r.backupClearing.maximumClearingUS,expected);
      assert.equal(r.backupCoordination.length,ups.length);ups.forEach((u,j)=>assert.equal(r.backupCoordination[j].governing.gapUS,times[u]-expected));
    }
  }console.log('independent',JSON.stringify({cases:128,scenarios:512,maxErrorUS}));
});
test('nominal root backup, remaining ancestors and lateral isolation',()=>{
  const y=solve(sample());assert.equal(y.status,'pass-given-bounds');const a=at(y,'a'),c=at(y,'c');assert.equal(a.backupDeviceId,'main');assert.equal(a.backupEdgeId,null);assert.equal(a.backupClearing.maximumClearingUS,610000);assert.equal(c.backupDeviceId,'d2');assert.equal(c.backupClearing.maximumClearingUS,190000);assert.deepEqual(c.backupCoordination.map(r=>r.upstreamDeviceId),['main','d1']);assert.equal(c.backupCoordination[1].governing.gapUS,100000);assert.equal(y.backupThermalDutyChecked,false);assert.equal(y.readyForConstruction,false);
  console.log('nominal',JSON.stringify(y.results.map(r=>({node:r.nodeId,backup:r.backupDeviceId,clearingUS:r.backupClearing.maximumClearingUS,gapsUS:r.backupCoordination.map(c=>c.governing.gapUS)}))));
});
test('normal source selectivity can pass while backup clearing is too slow or nonadjacent backup coordination fails',()=>{
  const a=sample();a.backupScenarios[2].maximumClearingUS=189999;let r=at(solve(a),'c');assert.equal(r.normalSourceCoordination.status,'pass-given-bounds');assert.equal(r.backupClearing.status,'not-demonstrated');assert.equal(r.status,'not-demonstrated');
  const b=sample();b.sourceDevice=dev('main',120000);r=at(solve(b),'c');assert.equal(r.normalPathStatus,'pass-given-bounds');assert.equal(r.normalSourceCoordination.status,'pass-given-bounds');assert.equal(r.backupCoordination[0].status,'not-demonstrated');assert.equal(r.backupCoordination[1].status,'pass-given-bounds');assert.equal(r.status,'not-demonstrated');
});
test('source capacity, missing curve coverage, missing backup/primary scenario and outside current domain block pass',()=>{
  const a=sample();a.sourceDevice.breakingCapacityMA=1;assert.equal(at(solve(a),'a').sourceBreaking.status,'fail');assert.equal(solve(a).allDeclaredPrimaryAndBackupTimeChecksPassed,false);
  const b=sample();b.sourceDevice.points[0].currentMA=4000000;assert.equal(at(solve(b),'a').backupClearing.status,'unknown-curve-coverage');
  const c=sample();c.backupScenarios.pop();assert.deepEqual(solve(c).missingBackupNodes,['d']);assert.equal(at(solve(c),'d').status,'missing-backup-limit');
  const d=sample();d.network.scenarios.pop();assert.equal(solve(d).status,'incomplete-or-not-demonstrated');
  const e=sample();e.network.sending.voltageMV=rng(1);e.network.sending.loop=loop(1000000);assert.equal(at(solve(e),'a').status,'unresolved-fault-current');
});
test('current-dependent time bounds, exact limit and no interpolation',()=>{
  const x=sample();x.network.branches[0].device.points=[{currentMA:100000,minimumOperationUS:300000,maximumClearingUS:310000},{currentMA:1100000,minimumOperationUS:250000,maximumClearingUS:260000},{currentMA:10000000,minimumOperationUS:240000,maximumClearingUS:250000}];
  // For B, min current is above 1.1 MA; for D it is below the knot.
  x.backupScenarios[1].maximumClearingUS=260000;const y=solve(x),b=at(y,'b'),d=at(y,'d');assert.equal(b.backupClearing.anchorMA,1100000);assert.equal(b.backupClearing.maximumClearingUS,260000);assert.equal(b.backupClearing.status,'pass');assert.equal(d.backupClearing.maximumClearingUS,310000);
  x.network.branches.reverse();assert.deepEqual(solve(x).results,y.results);
});
test('invalid failure model, source device or scenario bindings rejected',()=>{
  const bad=[x=>x.basis='delayed-failure-detection',x=>x.sourceDevice.id='d1',x=>x.sourceDevice.source='',x=>x.sourceDevice.breakingCapacityMA=0,x=>x.sourceDevice.basis='current-limiting',x=>x.sourceDevice.points[1].minimumOperationUS=1e6,x=>x.sourceDevice.points[1].maximumClearingUS=1,x=>x.backupScenarios[0].source='',x=>x.backupScenarios[0].nodeId='s',x=>x.backupScenarios[0].nodeId='b',x=>x.backupScenarios[0].maximumClearingUS=0,x=>x.backupScenarios[0].maximumClearingUS=1.5,x=>x.sourceDevice.extra=true,x=>delete x.backupScenarios[0],x=>Object.defineProperty(x.sourceDevice.points,'0',{get:()=>({})})];for(const m of bad){const x=sample();m(x);assert.throws(()=>solve(x));}console.log('invalid',bad.length);
});
