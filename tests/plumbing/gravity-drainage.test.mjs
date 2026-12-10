import test from 'node:test';
import assert from 'node:assert/strict';
import {solveGravityDrainage} from '../../dist/core/plumbing/gravity-drainage.js';
const fixture={diameterM:0.2,slope:0.01,manningN:0.013,maxFillRatio:0.8,demandM3s:0.005,sources:{diameterM:'synthetic geometry',slope:'synthetic invert difference',manningN:'synthetic roughness',maxFillRatio:'synthetic design limit',demandM3s:'synthetic demand'}};
const solve=(v={})=>solveGravityDrainage({...fixture,...v});
function near(a,b,tol=1e-10){assert.ok(Math.abs(a-b)<=Math.abs(b)*tol,`${a} vs ${b}`);}
// Independent integration of horizontal strip widths and both side arc lengths.
// Substitution y=h*t^2 removes the invert square-root singularity.
function independent(d,fill,s,n){
  const h=d*fill, count=8192;
  let area=0,perimeter=0;
  for(let i=0;i<=count;i++){
    const t=i/count,y=h*t*t,weight=i===0||i===count?1:i%2?4:2;
    area+=weight*4*h*t*Math.sqrt(y*(d-y));
    perimeter+=weight*2*d*Math.sqrt(h)/Math.sqrt(d-y);
  }
  area/=3*count;perimeter/=3*count;
  return {area,perimeter,q:area*(area/perimeter)**(2/3)*Math.sqrt(s)/n};
}
test('half-full exact geometry and Manning discharge, then inverse',()=>{
  const {diameterM:d,slope:s,manningN:n}=fixture;
  const area=Math.PI*d*d/8, perimeter=Math.PI*d/2, q=area*(d/4)**(2/3)*Math.sqrt(s)/n;
  const r=solve({maxFillRatio:0.5,demandM3s:q*(1-1e-12)});
  assert.equal(r.status,'solved');near(r.capacity.areaM2,area);near(r.capacity.wettedPerimeterM,perimeter);near(r.capacity.flowM3s,q);near(r.operating.fillRatio,0.5,1e-8);near(r.operating.flowM3s,q,1e-8);
  assert.equal(r.engineeringApproval,false);assert.deepEqual(r.input.sources,fixture.sources);
});
test('independent strip integration at shallow and deep sections',()=>{
  for(const fill of [0.0001,0.01,0.18,0.62,0.9]){
    const ref=independent(fixture.diameterM,fill,fixture.slope,fixture.manningN);
    const r=solve({maxFillRatio:fill,demandM3s:ref.q*0.55});
    assert.equal(r.status,'solved');near(r.capacity.areaM2,ref.area,1e-5);near(r.capacity.wettedPerimeterM,ref.perimeter,1e-5);near(r.capacity.flowM3s,ref.q,1e-5);
    near(r.operating.flowM3s,ref.q*0.55,1e-8);near(r.operating.areaM2*r.operating.velocityMs,r.operating.flowM3s);
    near(independent(fixture.diameterM,r.operating.fillRatio,fixture.slope,fixture.manningN).q,ref.q*0.55,1e-5);
  }
});
test('capacity exceedance and dry pipe are explicit; never invent a depth',()=>{
  const cap=solve({demandM3s:0});assert.equal(cap.status,'dry');assert.equal(cap.operating.depthM,0);assert.equal(cap.operating.velocityMs,0);
  const q=cap.capacity.flowM3s;
  assert.equal(solve({demandM3s:q}).operating.fillRatio,fixture.maxFillRatio);
  const exceeded=solve({demandM3s:q*(1+1e-9)});assert.equal(exceeded.status,'capacity-exceeded');assert.equal(exceeded.operating,null);assert.equal(exceeded.flowResidualM3s,null);assert.equal(exceeded.engineeringApproval,false);
});
test('monotone branch and dimensional scaling',()=>{
  let prev=0;for(let i=1;i<=90;i++){const r=solve({maxFillRatio:i/100,demandM3s:0});assert.ok(r.capacity.flowM3s>prev);prev=r.capacity.flowM3s;}
  const q=solve({demandM3s:0}).capacity.flowM3s;
  near(solve({diameterM:0.4,demandM3s:0}).capacity.flowM3s/q,2**(8/3));
  near(solve({slope:0.04,demandM3s:0}).capacity.flowM3s/q,2);
  near(solve({manningN:0.026,demandM3s:0}).capacity.flowM3s/q,0.5);
});
test('unsupported boundaries, absent provenance and unsafe values reject',()=>{
  for(const v of [{maxFillRatio:1},{maxFillRatio:0.91},{maxFillRatio:0},{slope:0},{slope:-0.01},{diameterM:0},{manningN:0},{demandM3s:-1},{demandM3s:Infinity},{diameterM:NaN},{demandM3s:'0.005'},{demandM3s:1e-30},{sources:null},{sources:{...fixture.sources,slope:''}},{sources:{...fixture.sources,extra:'unknown'}},{extra:'unknown'}]) assert.throws(()=>solve(v));
  const accessor={...fixture};Object.defineProperty(accessor,'slope',{get(){throw new Error('must not execute');}});
  assert.throws(()=>solveGravityDrainage(accessor),/exact data fields/);
});
