import test from 'node:test';
import assert from 'node:assert/strict';
import {routeRainwaterOrificeStorage as route} from '../../dist/core/plumbing/rainwater-orifice-storage.js';
const src='public synthetic analytical fixture';
const step=(durationS,inflowM3S)=>({durationS,inflowM3S,source:src});
// A=10, H=1, Cd Ao sqrt(2gH)=1 (g=2 only to simplify synthetic arithmetic).
const fixture=(h=.25, intervals=[step(5,0)])=>({basis:'constant-area-free-orifice-ideal-overflow',surfaceAreaM2:10,maxHeadM:1,initialHeadM:h,orificeAreaM2:1,dischargeCoefficient:.5,gravityMps2:2,geometrySource:src,outletSource:src,gravitySource:src,intervals});
let max=0;
function close(a,b){const e=Math.abs(a-b)/Math.max(1,Math.abs(b));max=Math.max(max,e);assert.ok(e<=1e-10,`${a} vs ${b}: ${e}`);}
// Independent integration in x: dt/dx=2V*x/(Qin-Qcap*x),
// integral of outlet volume Qcap*x*dt/dx. Composite Simpson quadrature.
function simpson(f,a,b){const n=4096,h=(b-a)/n;let sum=f(a)+f(b);for(let i=1;i<n;i++)sum+=(i%2?4:2)*f(a+i*h);return h*sum/3;}
test('analytic emptying, equilibrium, overflow and transition',()=>{
  let r=route(fixture(.25,[step(5,0),step(5,0),step(5,0)]));
  close(r.intervals[0].finalHeadM,.0625);close(r.intervals[0].outletM3,1.875);close(r.intervals[1].finalHeadM,0);close(r.totalOutletM3,2.5);close(r.intervals[2].outletM3,0);
  r=route(fixture(.25,[step(60,.5)]));close(r.finalStorageM3,2.5);close(r.totalOutletM3,30);
  const t=simpson(x=>20*x/(2-x),.5,1);
  r=route(fixture(.25,[step(t+3,2),step(10,0)]));close(r.intervals[0].finalStorageM3,10);close(r.totalOverflowM3,3);close(r.overflowDurationS,3);close(r.finalStorageM3,2.5);assert.equal(r.status,'overflow');assert.equal(r.conserved,true);assert.equal(r.engineeringApproved,false);
  console.log('fill to crest then spill 3 s: '+JSON.stringify({toFullS:t,spillM3:r.totalOverflowM3,endM3:r.finalStorageM3,residual:r.massResidualM3}));
});
test('250 independently manufactured filling/draining endpoints and outlet quadrature',()=>{
  for(let i=0;i<250;i++){
    const x0=.15+(i%21)*.025, filling=i%2===0, u=filling?1.1+(i%13)*.07:.03+(i%5)*.012;
    const x1=x0+(filling?(.9-x0):(u+.03-x0))*(.15+(i%17)*.035);
    const A=5+(i%17)*.8,H=.5+(i%19)*.11,cd=.55+(i%7)*.035,g=9.80665,ao=.05+(i%11)*.009;
    const Q=cd*ao*Math.sqrt(2*g*H),V=A*H,dt=simpson(x=>2*V*x/(Q*(u-x)),x0,x1),out=simpson(x=>2*V*x*x/(u-x),x0,x1);
    const f={...fixture(H*x0*x0,[step(dt,u*Q)]),surfaceAreaM2:A,maxHeadM:H,orificeAreaM2:ao,dischargeCoefficient:cd,gravityMps2:g};
    const r=route(f);close(r.finalStorageM3,V*x1*x1);close(r.totalOutletM3,out);close(r.totalOverflowM3,0);assert.equal(r.conserved,true);
  }
  console.log(`250 independent quadrature references; max normalized error ${max}`);
});
test('zero initial head, asymptotic approach, full initial storage and subdivision invariance',()=>{
  let r=route(fixture(0,[step(100000,.25)]));close(r.finalStorageM3,.625);assert.equal(r.status,'no-overflow-given-inputs');
  r=route(fixture(1,[step(2,3)]));close(r.totalOverflowM3,4);close(r.totalOutletM3,2);close(r.overflowDurationS,2);
  const a=route(fixture(.12,[step(40,2)])),b=route(fixture(.12,Array.from({length:40},()=>step(1,2))));
  close(a.finalStorageM3,b.finalStorageM3);close(a.totalOutletM3,b.totalOutletM3);close(a.totalOverflowM3,b.totalOverflowM3);close(a.overflowDurationS,b.overflowDurationS);
  r=route(fixture(.5,[step(1e7,1)]));close(r.finalStorageM3,10);assert.equal(r.totalOverflowM3,0);
});
test('invalid geometry, provenance, intervals and unsupported boundary rejected',()=>{
  const bad=[x=>x.basis='tailwater',x=>x.surfaceAreaM2=0,x=>x.maxHeadM=0,x=>x.initialHeadM=2,x=>x.orificeAreaM2=11,x=>x.dischargeCoefficient=1.1,x=>x.gravityMps2=0,x=>x.geometrySource='',x=>x.outletSource='',x=>x.gravitySource='',x=>x.intervals=[],x=>x.intervals[0].durationS=0,x=>x.intervals[0].inflowM3S=-1,x=>x.intervals[0].source='',x=>x.intervals[0].inflowM3S=Infinity,x=>delete x.intervals[0],x=>x.extra=true,x=>x.intervals[0].extra=true,x=>Object.defineProperty(x,'geometrySource',{enumerable:true,get(){throw Error('getter invoked');}}),x=>{x.orificeAreaM2=1e-8;x.intervals[0].inflowM3S=1e6;}];
  for(const m of bad){const x=fixture();m(x);assert.throws(()=>route(x),e=>e instanceof TypeError||e instanceof RangeError);}
  console.log(`${bad.length} invalid cases rejected`);
});
test('short interval over large stored volume must preserve outlet precision',()=>{
  const A=1e6,H=100,dt=.001,ao=.1,cd=.5,g=9.80665,h=50;
  const f={...fixture(h,[step(dt,0)]),surfaceAreaM2:A,maxHeadM:H,orificeAreaM2:ao,dischargeCoefficient:cd,gravityMps2:g};
  const k=cd*ao*Math.sqrt(2*g),q0=k*Math.sqrt(h),expected=q0*dt-k*k*dt*dt/(4*A);
  const r=route(f);close(r.totalOutletM3,expected);assert.equal(r.conserved,true);
  console.log(`short interval: calculated ${r.totalOutletM3}, independent ${expected}, max normalized error ${max}`);
});
