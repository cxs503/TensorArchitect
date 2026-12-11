import {test} from 'node:test';
import assert from 'node:assert/strict';
import {optimizeFanMinimumRunDispatch as solve} from '../../dist/core/energy/fan-minimum-run-dispatch.js';
const fixture=(n=8)=>({basis:'single-fixed-speed-hourly-on-off',fanId:'synthetic-fan',onPowerW:1000,offPowerW:10,startupKWh:.2,shutdownKWh:.1,minOnHours:2,minOffHours:2,parameterSource:'synthetic measured-equivalent inputs',initial:{state:'off',remainingLockedHours:0,source:'synthetic preceding state'},hours:Array.from({length:n},(_,hourIndex)=>({hourIndex,offService:hourIndex%4===0?'unmet':'met',onService:'met',source:'synthetic per-terminal service assessment'}))});
// Independent enumerate all binary schedules; check lengths of runs directly,
// including the pre-horizon remaining obligation and open final run.
function brute(x){let best=Infinity;for(let bits=0;bits<2**x.hours.length;bits++){
  const s=x.hours.map((_,i)=>(bits>>i)&1),prior=Number(x.initial.state==='on');
  if(s.slice(0,x.initial.remainingLockedHours).some(v=>v!==prior))continue;
  let valid=true,cost=0;for(let i=0;i<s.length;i++){
    const m=s[i],p=i?s[i-1]:prior;if(x.hours[i][m?'onService':'offService']!=='met'){valid=false;break;}
    if(m!==p){const min=m?x.minOnHours:x.minOffHours;if(s.slice(i,i+min).some(v=>v!==m)){valid=false;break;}cost+=m?x.startupKWh:x.shutdownKWh;}
    cost+=(m?x.onPowerW:x.offPowerW)/1000;
  }if(valid)best=Math.min(best,cost);
}return best;}
let maxError=0;function near(a,b){const e=Math.abs(a-b)/Math.max(1,Math.abs(b));maxError=Math.max(maxError,e);assert.ok(e<=1e-10,`${a} != ${b}`);}
test('250 independently enumerated short schedules including infeasible and locked initial states',()=>{
  let seed=8301;const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);let feasible=0,infeasible=0;
  for(let i=0;i<250;i++){
    const x=fixture(1+Math.floor(rnd()*9));x.minOnHours=1+Math.floor(rnd()*4);x.minOffHours=1+Math.floor(rnd()*4);x.initial.state=rnd()<.5?'on':'off';x.initial.remainingLockedHours=Math.floor(rnd()*(x.initial.state==='on'?x.minOnHours:x.minOffHours));x.onPowerW=10+2000*rnd();x.offPowerW=20*rnd();x.startupKWh=rnd();x.shutdownKWh=rnd();x.hours.forEach(h=>{h.onService=rnd()<.8?'met':'unmet';h.offService=rnd()<.6?'met':'unmet';});
    const expected=brute(x),r=solve(x);if(!Number.isFinite(expected)){infeasible++;assert.equal(r.status,'no-feasible-schedule');assert.equal(r.energyKWh,null);}else{feasible++;assert.equal(r.optimalityCertified,true);near(r.energyKWh,expected);near(r.residualKWh,0);const replay={...x,hours:x.hours.map((h,j)=>({...h,onService:r.rows[j].state==='on'?h.onService:'unmet',offService:r.rows[j].state==='off'?h.offService:'unmet'}))};near(brute(replay),expected);}
  }assert.ok(feasible>0&&infeasible>0);console.log({feasible,infeasible,maxError});
});
test('full 8760/8784-hour closed-form cycles and energy ledger',()=>{
  for(const n of [8760,8784]){const r=solve(fixture(n));assert.equal(r.optimalityCertified,true);assert.equal(r.rows.length,n);assert.equal(r.starts,n/4);assert.equal(r.stops,n/4);near(r.energyKWh,n/4*2.32);near(r.steadyKWh,n/4*2.02);near(r.transitionKWh,n/4*.3);assert.deepEqual(r.finalState,{state:'off',remainingLockedHours:0});console.log({n,energyKWh:r.energyKWh,starts:r.starts,stops:r.stops,maxError});}
});
test('switching penalty changes optimum, initial lock and final obligations preserved',()=>{
  const x=fixture(8);x.startupKWh=3;let r=solve(x);near(r.energyKWh,brute(x));assert.equal(r.starts,1);const y=fixture(1);y.minOnHours=4;r=solve(y);assert.deepEqual(r.finalState,{state:'on',remainingLockedHours:3});y.initial.remainingLockedHours=1;r=solve(y);assert.equal(r.status,'no-feasible-schedule');
});
test('unknown candidates prohibit all-candidate optimality; known schedule separate from indeterminate',()=>{
  const x=fixture(1);x.hours[0].offService='unknown';let r=solve(x);assert.equal(r.status,'known-feasible-optimum-only');assert.equal(r.serviceComplete,true);assert.equal(r.optimalityCertified,false);x.hours[0].onService='unmet';r=solve(x);assert.equal(r.status,'indeterminate-no-known-feasible-schedule');assert.equal(r.rows,null);
});
test('invalid provenance, bounds and schedule shapes rejected',()=>{
  const mutations=[x=>x.basis='other',x=>x.fanId='',x=>x.parameterSource='',x=>x.onPowerW=Infinity,x=>x.offPowerW=-1,x=>x.startupKWh=-1,x=>x.shutdownKWh=NaN,x=>x.minOnHours=0,x=>x.minOffHours=169,x=>x.minOnHours=1.1,x=>x.initial.state='idle',x=>x.initial.remainingLockedHours=2,x=>x.initial.source='',x=>x.hours[0].source='',x=>x.hours[0].onService='maybe',x=>x.hours[1].hourIndex=0,x=>delete x.hours[0],x=>x.hours=[]];for(const mutate of mutations){const x=fixture();mutate(x);assert.throws(()=>solve(x));}console.log('18 invalid inputs rejected');
});
