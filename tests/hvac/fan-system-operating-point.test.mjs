import {test} from 'node:test';
import assert from 'node:assert/strict';
import {solveFanSystemOperatingPoint as solve} from '../../dist/core/hvac/fan-system-operating-point.js';
const point=(flowM3S,totalPressurePa,totalEfficiency=.5)=>({flowM3S,totalPressurePa,totalEfficiency});
const base=()=>({basis:'fixed-speed-common-total-pressure',densityKgM3:1.2,densitySource:'synthetic same-density curve',curveSource:'synthetic curve',curve:[point(0,100,0),point(2,60),point(4,0,.6)],system:{offsetPa:0,resistancePaPerM6S2:15,source:'synthetic system'}});
let maxError=0;
function near(a,b){const e=Math.abs(a-b)/Math.max(1,Math.abs(b));maxError=Math.max(maxError,e);assert.ok(e<=1e-10,`${a} versus ${b}: ${e}`);}
test('analytic internal anchor, pressure and shaft power',()=>{const o=solve(base());assert.equal(o.status,'solved-given-inputs');const p=o.operatingPoint;near(p.flowM3S,2);near(p.fanTotalPressurePa,60);near(p.systemTotalPressurePa,60);near(p.airPowerW,120);near(p.shaftPowerW,240);assert.equal(o.readyForConstruction,false);});
test('250 independent segment quadratic roots and energy',()=>{
  let seed=42719;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let i=0;i<250;i++){
    const x=base(),q1=.5+rand(),q2=q1+1+rand(),q3=q2+1+rand();
    x.curve=[point(0,250,.1),point(q1,180,.45),point(q2,90,.7),point(q3,0,.5)];
    x.system.offsetPa=rand()*50;x.system.resistancePaPerM6S2=3+rand()*400;
    const k=x.system.resistancePaPerM6S2,h=x.system.offsetPa;
    let ref;
    for(let j=0;j<x.curve.length-1;j++){
      const a=x.curve[j],b=x.curve[j+1],m=(a.totalPressurePa-b.totalPressurePa)/(b.flowM3S-a.flowM3S),c=a.totalPressurePa+m*a.flowM3S-h;
      if(c<0)continue;
      const q=2*c/(m+Math.sqrt(m*m+4*k*c));
      if(q>=a.flowM3S&&q<=b.flowM3S){ref={q,e:a.totalEfficiency+(b.totalEfficiency-a.totalEfficiency)*(q-a.flowM3S)/(b.flowM3S-a.flowM3S)};break;}
    }
    assert.ok(ref);const o=solve(x);assert.equal(o.status,'solved-given-inputs');const p=o.operatingPoint;const dp=h+k*ref.q**2;near(p.flowM3S,ref.q);near(p.fanTotalPressurePa,dp);near(p.totalEfficiency,ref.e);near(p.airPowerW,ref.q*dp);near(p.shaftPowerW,ref.q*dp/ref.e);near(p.normalizedResidual,0);
  }
  console.log('250 reference cases; max normalized error',maxError);
});
test('coverage, zero-flow, exact endpoint and plateau',()=>{
  let x=base();x.system.offsetPa=101;assert.equal(solve(x).direction,'below-minimum-flow');x=base();x.curve=[point(0,100),point(1,80)];assert.equal(solve(x).direction,'above-maximum-flow');x.system.resistancePaPerM6S2=80;near(solve(x).operatingPoint.flowM3S,1);x=base();x.system.offsetPa=100;const zero=solve(x);assert.equal(zero.status,'zero-flow-intersection');assert.equal(zero.operatingPoint.shaftPowerW,null);x=base();x.curve=[point(0,60),point(4,60)];near(solve(x).operatingPoint.flowM3S,2);x=base();x.system.offsetPa=99.999999999;assert.equal(solve(x).status,'efficiency-outside-supported-domain');
});
test('invalid curve, unsupported basis, sources and ranges rejected',()=>{
  const mutations=[x=>x.basis='static-pressure',x=>x.densityKgM3=NaN,x=>x.densitySource='',x=>x.curveSource=' ',x=>x.system.source='',x=>x.system.offsetPa=-1,x=>x.system.resistancePaPerM6S2=0,x=>x.curve.pop()&&x.curve.pop(),x=>x.curve[1].flowM3S=0,x=>x.curve[1].totalPressurePa=101,x=>x.curve[1].totalPressurePa=-1,x=>x.curve[1].totalEfficiency=0,x=>x.curve[1].totalEfficiency=1.1,x=>x.curve[1].extra=1,x=>delete x.curve[1],x=>Object.defineProperty(x.curve[1],'totalPressurePa',{get:()=>60}),x=>x.curve[2].flowM3S=Infinity,x=>x.system.extra=1];for(const mutate of mutations){const x=base();mutate(x);assert.throws(()=>solve(x));}
});
