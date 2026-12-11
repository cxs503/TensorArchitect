import test from 'node:test';
import assert from 'node:assert/strict';
import {solveRigidFootingContact} from '../../dist/core/structural/rigid-footing-contact.js';
const keys=['lengthM','widthM','subgradeModulusNPerM3','verticalLoadN','eccentricityXM','eccentricityYM'];
const fixture={lengthM:4,widthM:3,subgradeModulusNPerM3:20e6,verticalLoadN:1.2e6,eccentricityXM:0,eccentricityYM:0,sources:Object.fromEntries(keys.map(k=>[k,'public synthetic analytical '+k]))};
const run=(v={})=>solveRigidFootingContact({...fixture,...v});
const near=(a,b,t=1e-8,scale=Math.abs(b))=>assert.ok(Math.abs(a-b)<=t*Math.max(1e-15,scale),a+' != '+b);
function check(r){
  assert.ok(r.resultants.normalizedResidual<=1e-10);
  assert.ok(r.execution.relativeEnergyResidual<=1e-10);
  assert.ok(r.pressure.cornerPressuresPa.every(p=>p>=0));
  assert.equal(r.engineeringApproved,false);
}
test('concentric and full biaxial analytical pressure and settlement',()=>{
  const c=run();near(c.contactAreaM2,12);near(c.pressure.maxPa,1e5);near(c.settlement.centerM,.005);check(c);
  const e=run({eccentricityXM:.2,eccentricityYM:-.2});
  assert.equal(e.contactStatus,'full-contact');
  const q=[1,6*.2/4,6*(-.2)/3];
  e.pressure.affineNormalized.forEach((v,i)=>near(v,q[i]));
  near(e.pressure.maxPa,170000);near(e.settlement.slopeX,.005*q[1]/2);near(e.settlement.slopeY,.005*q[2]/1.5);check(e);
  console.log('full biaxial',e.pressure.cornerPressuresPa,e.resultants);
});
test('uniaxial partial contact matches exact triangular pressure and settlement',()=>{
  const e=1.2,r=run({eccentricityXM:e}),contactLength=3*(2-e),pmax=2*fixture.verticalLoadN/(3*contactLength);
  assert.equal(r.contactStatus,'partial-contact');
  near(r.contactAreaM2,3*contactLength);near(r.pressure.maxPa,pmax);near(r.settlement.slopeX,pmax/(fixture.subgradeModulusNPerM3*contactLength));
  near(r.settlement.centerM,pmax/fixture.subgradeModulusNPerM3*(1-2/contactLength));check(r);
  console.log('uniaxial partial',r.contactAreaM2,r.pressure.maxPa,r.settlement);
});
function midpoint(q,N){
  const m=[0,0,0];let count=0;
  for(let i=0;i<N;i++){const x=-1+2*(i+.5)/N;for(let j=0;j<N;j++){
    const y=-1+2*(j+.5)/N,p=Math.max(0,q[0]+q[1]*x+q[2]*y);
    if(p>0)count++;m[0]+=p;m[1]+=x*p;m[2]+=y*p;
  }}
  return {moments:m.map(v=>v/N**2),area:count/N**2};
}
test('biaxial partial contact independent midpoint quadrature and refinement',()=>{
  for(const [x,y] of [[.9,.6],[1.5,1.1],[-1.2,.9]]){
    const r=run({eccentricityXM:x,eccentricityYM:y}),ref=[1,2*x/4,2*y/3];
    assert.equal(r.contactStatus,'partial-contact');
    const errors=[200,400,800].map(N=>Math.max(...midpoint(r.pressure.affineNormalized,N).moments.map((v,i)=>Math.abs(v-ref[i]))));
    assert.ok(errors[2]<=5e-5);assert.ok(errors[2]<errors[0]);
    check(r);
    console.log('biaxial midpoint errors N=200/400/800',x,y,errors,'area',r.contactAreaFraction,'balance',r.resultants.normalizedResidual,'maxPa',r.pressure.maxPa);
  }
});
test('reflection and axis exchange preserve results',()=>{
  const r=run({eccentricityXM:.9,eccentricityYM:.6}),s=run({eccentricityXM:-.9,eccentricityYM:.6});
  near(s.pressure.maxPa,r.pressure.maxPa);near(s.contactAreaFraction,r.contactAreaFraction);near(s.settlement.slopeX,-r.settlement.slopeX);near(s.settlement.slopeY,r.settlement.slopeY);
  const t=run({lengthM:3,widthM:4,eccentricityXM:.6,eccentricityYM:.9});
  near(t.pressure.maxPa,r.pressure.maxPa);near(t.contactAreaFraction,r.contactAreaFraction);near(t.settlement.slopeX,r.settlement.slopeY);near(t.settlement.slopeY,r.settlement.slopeX);
});
test('reject absent provenance, unsupported resultants and invalid loads; elastic scaling',()=>{
  for(const v of [{verticalLoadN:0},{verticalLoadN:-1},{eccentricityXM:1.7},{eccentricityYM:1.21},{subgradeModulusNPerM3:0},{lengthM:0},{widthM:NaN},{verticalLoadN:'1200000'},{sources:{}},{sources:{...fixture.sources,verticalLoadN:''}},{extra:1}])assert.throws(()=>run(v));
  const accessor={...fixture};Object.defineProperty(accessor,'verticalLoadN',{get(){throw Error('must not execute')}});assert.throws(()=>solveRigidFootingContact(accessor),/exact data/);
  const r=run({eccentricityXM:.9,eccentricityYM:.6}),s=run({eccentricityXM:.9,eccentricityYM:.6,subgradeModulusNPerM3:40e6});
  near(r.pressure.maxPa,s.pressure.maxPa);near(s.settlement.centerM,r.settlement.centerM/2);near(s.settlement.slopeX,r.settlement.slopeX/2);check(s);
});

import './coupled-footing-replay.test.mjs';

import "./coupled-footing-feedback.test.mjs";
