import test from 'node:test';
import assert from 'node:assert/strict';
import {solveRainwaterDetention as solve} from '../../dist/core/plumbing/rainwater-detention.js';
const make=(capacityM3,initialM3,outletLimitM3s,series)=>({capacityM3,initialM3,outletLimitM3s,sources:{capacityM3:'synthetic capacity',initialM3:'synthetic initial storage',outletLimitM3s:'synthetic control'},intervals:series.map(([durationS,inflowM3s])=>({durationS,inflowM3s,source:'synthetic hydrograph'}))});
const err=(a,b)=>Math.abs(a-b)/Math.max(1,Math.abs(b));
const near=(a,b)=>assert.ok(err(a,b)<=1e-10,`${a} != ${b}`);
test('fill, overflow, drain and dry pass-through; exact event durations',()=>{
  const x=solve(make(10,2,1,[[5,3],[12,0],[4,0.5]]));
  assert.equal(x.status,'overflow');near(x.peakStorageM3,10);near(x.finalStorageM3,0);
  near(x.totalInflowM3,17);near(x.totalOutflowM3,17);near(x.totalSpillM3,2);
  near(x.rows[0].spillDurationS,1);near(x.rows[0].peakSpillM3s,2);near(x.rows[1].outflowM3,10);near(x.rows[2].outflowM3,2);
  near(x.residualM3,0);assert.equal(x.engineeringApproved,false);
});
test('fractional event, exact full boundary, zero outlet and empty tank',()=>{
  const a=solve(make(1,0.25,0.25,[[2,0.75]]));near(a.totalSpillM3,0.25);near(a.rows[0].spillDurationS,0.5);near(a.finalStorageM3,1);
  const b=solve(make(1,0,0,[[2,0.5],[2,0]]));assert.equal(b.status,'no-overflow-in-supplied-series');near(b.peakStorageM3,1);near(b.totalOutflowM3,0);
  const c=solve(make(1,0,1,[[2,0.5]]));near(c.totalOutflowM3,1);near(c.finalStorageM3,0);
});
test('250 independent integer one-second mass-ledger references',()=>{
  let seed=231,maxError=0;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
  for(let j=0;j<250;j++){
    const cap=1+rand(100),initial=rand(cap+1),limit=rand(15),series=Array.from({length:10},()=>[1+rand(20),rand(20)]);
    const x=solve(make(cap,initial,limit,series));let s=initial,peak=s,ins=0,outs=0,spills=0;
    for(let i=0;i<series.length;i++){
      const [dt,q]=series[i];let o=0,w=0;
      for(let t=0;t<dt;t++){s+=q;const discharge=Math.min(s,limit);s-=discharge;o+=discharge;const overflow=Math.max(0,s-cap);s-=overflow;w+=overflow;peak=Math.max(peak,s);}
      ins+=dt*q;outs+=o;spills+=w;
      for(const [a,b] of [[x.rows[i].endM3,s],[x.rows[i].outflowM3,o],[x.rows[i].spillM3,w]]){maxError=Math.max(maxError,err(a,b));near(a,b);}
    }
    for(const [a,b] of [[x.finalStorageM3,s],[x.peakStorageM3,peak],[x.totalInflowM3,ins],[x.totalOutflowM3,outs],[x.totalSpillM3,spills]]){maxError=Math.max(maxError,err(a,b));near(a,b);}
    assert.equal(x.status,spills?'overflow':'no-overflow-in-supplied-series');assert.ok(x.maxNormalizedResidual<=1e-10);
  }
  console.log('independent references=250 max normalized error='+maxError);
});
test('reject invalid capacity, source, interval and unsupported fields',()=>{
  const fresh=()=>make(10,0,1,[[5,2]]);
  const edits=[x=>x.capacityM3=0,x=>x.capacityM3=Infinity,x=>x.initialM3=11,x=>x.initialM3=-1,x=>x.outletLimitM3s=-1,x=>x.outletLimitM3s=NaN,x=>x.sources.capacityM3='',x=>delete x.sources.initialM3,x=>x.intervals=[],x=>x.intervals[0].durationS=0,x=>x.intervals[0].durationS=86401,x=>x.intervals[0].inflowM3s=-1,x=>x.intervals[0].inflowM3s=NaN,x=>x.intervals[0].source=' ',x=>x.intervals[0].headM=1,x=>x.tailwaterM=1,x=>delete x.intervals[0],x=>Object.defineProperty(x,'capacityM3',{get:()=>10})];
  for(const edit of edits){const x=fresh();edit(x);assert.throws(()=>solve(x));}
  console.log('invalid inputs rejected='+edits.length);
});
