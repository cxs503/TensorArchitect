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
