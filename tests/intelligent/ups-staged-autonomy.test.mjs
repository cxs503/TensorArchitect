import test from 'node:test';
import assert from 'node:assert/strict';
import {accountStagedUpsAutonomy as solve} from '../../dist/core/intelligent/ups-staged-autonomy.js';
const stage=(durationH,loadW,loadVA=loadW,eff=1,aux=0)=>({durationH,loadW,loadVA,inverterEfficiency:eff,auxiliaryDcW:aux,source:'synthetic stage'});
const fixture=(stages,cap=1000)=>({basis:'specified-usable-dc-energy-no-recharge',usableBatteryWh:cap,batterySource:'synthetic duty-qualified energy',ratedPowerW:1000,ratedVA:1200,ratingSource:'synthetic simultaneous ratings',stages});
let maxError=0;
function near(a,b){const e=Math.abs(a-b)/Math.max(1,Math.abs(b));maxError=Math.max(maxError,e);assert.ok(e<=1e-10,a+" vs "+b+": "+e);}
test('staged depletion, explicit losses and energy balance',()=>{
  const r=solve(fixture([stage(1,400,500,.8,20),stage(2,200,300,.8,10)]));
  near(r.rows[0].requiredDcWh,520);near(r.rows[1].requiredDcWh,520);near(r.firstEnergyShortfallH,1+480/260);near(r.energyOnlyUncoveredAcWh,40*200/260);near(r.remainingWh,0);near(r.energyBalanceResidualWh,0);assert.equal(r.serviceComplete,false);assert.equal(r.engineeringApproved,false);
  console.log('synthetic staged reference',JSON.stringify({firstEnergyShortfallH:r.firstEnergyShortfallH,requiredDcWh:r.requiredDcWh,energyOnlyUncoveredAcWh:r.energyOnlyUncoveredAcWh,energyBalanceResidualWh:r.energyBalanceResidualWh}));
});
test('power and apparent power gates are independent of energy coverage',()=>{
  for(const s of [stage(1,1001,1100),stage(1,800,1201)]){const r=solve(fixture([s],10000));assert.equal(r.firstEnergyShortfallH,null);assert.equal(r.firstRatingViolationH,0);assert.equal(r.serviceComplete,false);}
  assert.equal(solve(fixture([stage(1,1000,1200)],1000)).serviceComplete,true);
});
test('exact depletion at end, idle, zero-energy and later restart',()=>{
  const r=solve(fixture([stage(1,100),stage(1,0),stage(1,50)],100));near(r.firstEnergyShortfallH,2);near(r.energyOnlyUncoveredAcWh,50);assert.equal(r.rows[1].energyPass,true);
  assert.equal(solve(fixture([stage(1,0)],0)).serviceComplete,true);
  const aux=solve(fixture([stage(1,0,0,1,20)],10));near(aux.firstEnergyShortfallH,.5);near(aux.energyOnlyUncoveredAcWh,0);assert.equal(aux.serviceComplete,false);
});
test('250 independent cumulative integral references',()=>{
  let seed=48371;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};let complete=0;
  for(let k=0;k<250;k++){
    const s=Array.from({length:1+rand(8)},()=>stage(1+rand(5),25*rand(41),0));for(const x of s){x.loadVA=x.loadW+rand(300);x.inverterEfficiency=[.5,.8,1][rand(3)];x.auxiliaryDcW=rand(50);}
    const cap=rand(16000),r=solve(fixture(s,cap));
    // Independent prefix-integral intersection, no recursive storage update.
    let t=0,prefix=0,first=null,ac=0,firstRating=null;
    for(let j=0;j<s.length;j++){
      const x=s[j],p=x.loadW/x.inverterEfficiency+x.auxiliaryDcW,ending=prefix+p*x.durationH;
      const covered=p===0?x.durationH:Math.max(0,Math.min(x.durationH,(cap-prefix)/p));
      if(ending>cap&&p>0&&covered<x.durationH&&first===null)first=t+covered;
      if((x.loadW>1000||x.loadVA>1200)&&firstRating===null)firstRating=t;
      ac+=(x.durationH-covered)*x.loadW;near(r.rows[j].endBatteryWh,Math.max(0,cap-ending));near(r.rows[j].energyCoveredH,covered);prefix=ending;t+=x.durationH;
    }
    near(r.requiredDcWh,prefix);near(r.coveredDcWh,Math.min(cap,prefix));near(r.energyOnlyUncoveredAcWh,ac);near(r.energyBalanceResidualWh,0);
    if(first===null)assert.equal(r.firstEnergyShortfallH,null);else near(r.firstEnergyShortfallH,first);
    assert.equal(r.firstRatingViolationH,firstRating);assert.equal(r.serviceComplete,first===null&&firstRating===null);if(r.serviceComplete)complete++;
  }
  console.log('independent references=250 complete='+complete+' maxNormalizedError='+maxError);
});
test('reject unsupported, incomplete and nonphysical inputs',()=>{
  const mutations=[r=>r.basis='nominal',r=>r.usableBatteryWh=-1,r=>r.usableBatteryWh=NaN,r=>r.batterySource='',r=>r.ratingSource='\n',r=>r.ratedVA=500,r=>r.ratedPowerW=0,r=>r.stages=[],r=>r.stages[0].durationH=0,r=>r.stages[0].durationH=Infinity,r=>r.stages[0].loadVA=1,r=>r.stages[0].loadW=-1,r=>r.stages[0].inverterEfficiency=0,r=>r.stages[0].inverterEfficiency=1.1,r=>r.stages[0].auxiliaryDcW=-1,r=>delete r.stages[0].source,r=>r.stages[0].extra=1,r=>delete r.stages[0],r=>Object.defineProperty(r.stages[0],'loadW',{get:()=>50}),r=>r.extra=1];
  for(const mutate of mutations){const r=fixture([stage(1,100)]);mutate(r);assert.throws(()=>solve(r));}console.log('invalid inputs='+mutations.length);
});
test('decimal equality: ten thousand 0.1 Wh stages exactly exhaust 1000 Wh',()=>{
  const r=solve(fixture(Array.from({length:10000},()=>stage(1,.1)),1000));
  assert.equal(r.serviceComplete,true);assert.equal(r.firstEnergyShortfallH,null);near(r.requiredDcWh,1000);assert.equal(r.remainingWh,0);assert.equal(r.energyBalanceResidualWh,0);
});
test('small debit must not disappear against a large battery at the capacity boundary',()=>{
  const f=fixture([stage(1,.00001),stage(1000,1e9)],1e12);f.ratedPowerW=1e9;f.ratedVA=1e9;
  const r=solve(f);assert.equal(r.serviceComplete,false);assert.equal(r.rows[1].energyPass,false);near(r.rows[1].uncoveredDcWh,.00001);assert.ok(r.rows[1].uncoveredDcWh>0);assert.ok(r.firstEnergyShortfallH!==null);near(r.energyBalanceResidualWh,0);
});
test('recurring rational efficiencies and nonrepresentable positive energy remain exact gates',()=>{
  const exact=solve(fixture(Array.from({length:3},()=>stage(1,.1,.1,.3)),1));assert.equal(exact.serviceComplete,true);assert.equal(exact.remainingWh,0);
  const below=solve(fixture([stage(1e-6,Number.MIN_VALUE)],0));assert.equal(below.serviceComplete,false);assert.equal(below.rows[0].energyPass,false);assert.equal(below.firstEnergyShortfallH,0);
});
test('250 independent integer-tick ledgers around fractional efficiency capacity boundaries',()=>{
  let seed=29531;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
  let complete=0,failed=0;const ticksPerWh=25200,ticksPerCent=252;
  for(let k=0;k<250;k++){
    const items=Array.from({length:1+rand(12)},()=>{const p=1+rand(10),w=1+rand(120),h=1+rand(50),a=rand(40);return {s:stage(h/10,w/10,w/10,p/10,a/10),ticks:w*h*(2520/p)+a*h*252};});
    const total=items.reduce((a,x)=>a+x.ticks,0),cents=Math.max(0,Math.floor(total/ticksPerCent)+(k%2===0?0:1)),capacityTicks=cents*ticksPerCent;
    const r=solve(fixture(items.map(x=>x.s),cents/100));let prefix=0;
    for(let j=0;j<items.length;j++){const x=items[j],used=Math.max(0,Math.min(x.ticks,capacityTicks-prefix));prefix+=x.ticks;assert.equal(r.rows[j].energyPass,used===x.ticks);near(r.rows[j].uncoveredDcWh,(x.ticks-used)/ticksPerWh);near(r.rows[j].endBatteryWh,Math.max(0,capacityTicks-prefix)/ticksPerWh);}
    const expected=capacityTicks>=total;assert.equal(r.serviceComplete,expected);near(r.requiredDcWh,total/ticksPerWh);near(r.coveredDcWh,Math.min(total,capacityTicks)/ticksPerWh);assert.equal(r.energyBalanceResidualWh,0);if(expected)complete++;else failed++;
  }
  console.log('independent exact integer ledgers=250 complete='+complete+' incomplete='+failed+' maxNormalizedError='+maxError);
});
