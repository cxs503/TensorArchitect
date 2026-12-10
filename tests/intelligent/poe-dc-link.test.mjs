import test from 'node:test';
import assert from 'node:assert/strict';
import {calculatePoeDcLink as solve} from '../../dist/core/intelligent/poe-dc-link.js';
const source='SYNTHETIC-TEST';
const fixture=()=>({pse:{id:'PSE',minVoltageMv:48000,maxVoltageMv:52000,maxCurrentMa:600,allocatedPowerMw:31200,source},pd:{id:'PD',designCurrentMa:600,minVoltageMv:47000,maxVoltageMv:52000,minPowerMw:28000,maxPowerMw:31200,source},maxLengthMm:100000,lengthLimitSource:source,segments:[{id:'A',lengthMm:60000,minLoopMilliOhmPerKm:10000,maxLoopMilliOhmPerKm:12000,minContactMilliOhm:50,maxContactMilliOhm:100,maxCurrentMa:600,source},{id:'B',lengthMm:40000,minLoopMilliOhmPerKm:10000,maxLoopMilliOhmPerKm:12000,minContactMilliOhm:50,maxContactMilliOhm:100,maxCurrentMa:600,source}]});
const check=(r,id)=>r.checks.find(x=>x.id===id).passed;
const close=(a,b)=>assert.ok(Math.abs(a-b)/Math.max(1,Math.abs(b))<=1e-10,`${a} != ${b}`);
test('hand calculation and power conservation',()=>{
  const r=solve(fixture());
  assert.equal(r.status,'within-declared-limits');
  assert.equal(r.minLoopMilliOhm,1100); assert.equal(r.maxLoopMilliOhm,1400);
  assert.equal(r.worstPd.pdVoltageMv,47160); assert.equal(r.bestPd.pdVoltageMv,51340);
  assert.equal(r.worstPd.pdPowerMw,28296); assert.equal(r.bestPd.pdPowerMw,30804);
  assert.equal(r.maxLineLossMw,504); assert.equal(r.requiredPseAllocationMw,31200);
  assert.equal(r.worstPd.balanceResidualMw,0); assert.equal(r.bestPd.balanceResidualMw,0);
  assert.equal(r.engineeringApproved,false);
});
test('exact inclusive boundaries and one-unit strict violations',()=>{
  const f=fixture(); Object.assign(f.pd,{minVoltageMv:47160,maxVoltageMv:51340,minPowerMw:28296,maxPowerMw:30804});
  assert.equal(solve(f).status,'within-declared-limits');
  const cases=[['length',x=>x.maxLengthMm--],['pse-current',x=>x.pse.maxCurrentMa--],['pse-power',x=>x.pse.allocatedPowerMw--],['pd-min-voltage',x=>x.pd.minVoltageMv++],['pd-max-voltage',x=>x.pd.maxVoltageMv--],['pd-min-power',x=>x.pd.minPowerMw++],['pd-max-power',x=>x.pd.maxPowerMw--],['segment-current:A',x=>x.segments[0].maxCurrentMa--]];
  for(const [id,mutate] of cases){const x=structuredClone(f);mutate(x);const r=solve(x);assert.equal(check(r,id),false,id);assert.equal(r.status,'requires-correction');}
  // Fractional millivolt violation must not disappear on display rounding.
  const x=structuredClone(f);x.segments[0].maxLoopMilliOhmPerKm++;
  assert.equal(check(solve(x),'pd-min-voltage'),false);
});
test('nonphysical fixed current is not a successful operating point',()=>{
  const f=fixture(); f.segments[0].maxLoopMilliOhmPerKm=1000000000;
  const r=solve(f); assert.equal(r.status,'requires-correction');
  assert.equal(r.worstPd.status,'infeasible-fixed-current');assert.equal(r.worstPd.pdPowerMw,null);
  assert.equal(r.requiredPseAllocationMw,null);assert.equal(r.maxLineLossMw,null);
  assert.equal(check(r,'positive-pd-voltage'),false);
});
test('independent SI sequential voltage and power reference, 250 synthetic cases',()=>{
  let seed=451;const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
  let maxError=0;
  for(let k=0;k<250;k++){
    const f=fixture();f.pd.designCurrentMa=1+rnd(700);
    for(const s of f.segments){s.lengthMm=1+rnd(70000);s.minLoopMilliOhmPerKm=1+rnd(20000);s.maxLoopMilliOhmPerKm=s.minLoopMilliOhmPerKm+rnd(5000);s.minContactMilliOhm=rnd(200);s.maxContactMilliOhm=s.minContactMilliOhm+rnd(200);}
    const r=solve(f);const current=f.pd.designCurrentMa/1000;
    for(const [side,voltage,key] of [['max',f.pse.minVoltageMv,'worstPd'],['min',f.pse.maxVoltageMv,'bestPd']]){
      let v=voltage/1000,loss=0;
      for(const s of f.segments){const before=v;const ohms=(s.lengthMm/1e6)*(s[side+'LoopMilliOhmPerKm']/1000)+s[side+'ContactMilliOhm']/1000;v-=current*ohms;loss+=(before-v)*current;}
      const values=[[r[key].pdVoltageMv,v*1000],[r[key].pdPowerMw,v*current*1000],[r[key].lineLossMw,loss*1000],[r[key].sourcePowerMw,voltage*current]];
      for(const [a,b] of values){close(a,b);maxError=Math.max(maxError,Math.abs(a-b)/Math.max(1,Math.abs(b)));}
      close(r[key].sourcePowerMw-r[key].pdPowerMw,r[key].lineLossMw);
    }
  }
  console.log('max normalized independent error:',maxError);
});
test('reject missing, unknown, duplicate, noninteger, nonfinite and reversed input',()=>{
  const invalid=[x=>delete x.pse.source,x=>x.pd.source='',x=>x.pd.id=x.pse.id,x=>x.extra=1,x=>x.pse.minVoltageMv=NaN,x=>x.pse.maxVoltageMv=Infinity,x=>x.pse.minVoltageMv=53000,x=>x.pd.designCurrentMa=0,x=>x.pd.designCurrentMa=0.1,x=>x.pd.minVoltageMv=60000,x=>x.pd.minPowerMw=40000,x=>x.segments=[],x=>x.segments[1].id=x.segments[0].id,x=>x.segments[0].lengthMm=-1,x=>x.segments[0].minLoopMilliOhmPerKm=0,x=>x.segments[0].maxLoopMilliOhmPerKm=1,x=>x.segments[0].minContactMilliOhm=200,x=>x.segments[0].maxCurrentMa='600',x=>delete x.lengthLimitSource,x=>x.segments[0].unknown=true];
  for(const mutate of invalid){const x=fixture();mutate(x);assert.throws(()=>solve(x));}
});

// Non-JSON in-memory objects must not substitute different physical inputs or sources.
for (const [name, mutate] of [
  ['root accessor', (x, hit) => Object.defineProperty(x,'pse',{enumerable:true,get(){hit();return {id:'PSE'};}})],
  ['endpoint accessor', (x, hit) => Object.defineProperty(x.pd,'source',{enumerable:true,get(){hit();return source;}})],
  ['segment accessor', (x, hit) => Object.defineProperty(x.segments[0],'lengthMm',{enumerable:true,get(){hit();return 60000;}})],
  ['hidden record field', x => Object.defineProperty(x.pse,'extra',{value:1})],
  ['symbol record field', x => {x.pd[Symbol('extra')]=1;}],
  ['hidden required field', x => Object.defineProperty(x.pd,'source',{enumerable:false})],
  ['sparse array', x => {delete x.segments[0];}],
  ['array index accessor', (x,hit) => {const row=x.segments[0];Object.defineProperty(x.segments,'0',{enumerable:true,get(){hit();return row;}});}],
  ['custom iterator', (x,hit) => {x.segments[Symbol.iterator]=function*(){hit();yield this[0];};}],
  ['extra array field', x => {x.segments.extra=true;}],
  ['array subclass', x => {x.segments=Object.assign(new (class extends Array {})(),x.segments);}],
]) test(`reject ${name} without calling accessor or iterator`,()=>{
  const x=fixture();let calls=0;mutate(x,()=>calls++);
  assert.throws(()=>solve(x),TypeError);
  assert.equal(calls,0);
});
test('ordinary JSON and frozen data preserve the same physical outputs',()=>{
  const x=fixture(), expected=solve(x);
  assert.deepEqual(solve(JSON.parse(JSON.stringify(x))),expected);
  for(const s of x.segments)Object.freeze(s);
  Object.freeze(x.segments);Object.freeze(x.pse);Object.freeze(x.pd);Object.freeze(x);
  assert.deepEqual(solve(x),expected);
});
