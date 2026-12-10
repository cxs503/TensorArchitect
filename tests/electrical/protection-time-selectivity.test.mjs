import test from 'node:test';
import assert from 'node:assert/strict';
import {screenTimeSelectivity as solve} from '../../dist/core/electrical/protection-time-selectivity.js';
const curve = (id, rows) => ({id, source:'synthetic bounds', points:rows.map(([currentMA,timeUS])=>({currentMA,timeUS}))});
const fixture = () => ({basis:'same-current-non-current-limiting-monotone-time-bounds',faultRange:{minMA:100,maxMA:300,source:'synthetic same current'},downstream:curve('D',[[100,100],[200,20],[300,10]]),upstream:curve('U',[[100,150],[200,120],[300,60]]),marginUS:20,marginSource:'synthetic margin'});
test('inclusive margin, point and interior bounds, unknown coverage',()=>{
  const x=fixture(), a=solve(x);assert.equal(a.status,'pass-given-bounds');assert.equal(a.governing.gapUS,20);assert.equal(a.checks.length,5);assert.equal(a.installationSafetyEstablished,false);
  x.marginUS=21;assert.equal(solve(x).status,'not-demonstrated');
  x.faultRange.minMA=99;assert.equal(solve(x).status,'unknown-curve-coverage');assert.equal(solve(x).governing,null);
  x.faultRange.minMA=200;x.faultRange.maxMA=200;assert.equal(solve(x).governing.gapUS,100);
});
test('anchors alone can falsely pass: interior conservatively not demonstrated',()=>{
  const x=fixture();x.downstream=curve('D',[[100,100],[300,10]]);x.upstream=curve('U',[[100,150],[300,30]]);x.marginUS=10;
  const a=solve(x);assert.ok(a.checks.filter(c=>c.kind==='point').every(c=>c.passes));assert.equal(a.status,'not-demonstrated');assert.equal(a.governing.gapUS,-70);
});
test('250 independently enumerated continuous half-grid cases, exact integer gap',()=>{
  let state=181;const rng=n=>(state=(Math.imul(state,1664525)+1013904223)>>>0)%n;
  for(let n=0;n<250;n++){
    const x=fixture();const make=id=>{let t=200+rng(150);return curve(id,[1,3+rng(5),10+rng(6),20].map(i=>[i,t-=rng(40)]));};
    x.downstream=make('D');x.upstream=make('U');x.faultRange.minMA=1+rng(15);x.faultRange.maxMA=x.faultRange.minMA+rng(21-x.faultRange.minMA);x.marginUS=1+rng(40);
    let g=Infinity;for(let k=2*x.faultRange.minMA;k<=2*x.faultRange.maxMA;k++){
      const d=Math.min(...x.downstream.points.filter(p=>2*p.currentMA<=k).map(p=>p.timeUS));
      const u=Math.max(...x.upstream.points.filter(p=>2*p.currentMA>=k).map(p=>p.timeUS));g=Math.min(g,u-d);
    }
    const a=solve(x);assert.equal(a.governing.gapUS,g);assert.equal(a.status,g>=x.marginUS?'pass-given-bounds':'not-demonstrated');
  }
});
test('reject invalid or unsupported inputs',()=>{
  const mutations=[x=>x.basis='current-limiting',x=>x.marginUS=0,x=>x.marginUS=.5,x=>x.marginUS=Infinity,x=>x.marginSource='',x=>x.faultRange.minMA=0,x=>x.faultRange.maxMA=99,x=>x.faultRange.source='',x=>x.upstream.id='D',x=>x.upstream.source='',x=>x.upstream.points=[],x=>delete x.upstream.points[1],x=>x.upstream.points[1].currentMA=100,x=>x.upstream.points[1].timeUS=151,x=>x.downstream.points[0].timeUS=NaN,x=>x.downstream.points[0].currentMA=1.1,x=>x.extra=1,x=>Object.defineProperty(x.downstream.points[0],'timeUS',{get(){throw new Error('getter called');},enumerable:true})];
  for(const mutate of mutations){const x=fixture();mutate(x);assert.throws(()=>solve(x),e=>e instanceof TypeError||e instanceof RangeError);}
});
