import test from 'node:test';
import assert from 'node:assert/strict';
import {runSmokeAirflowScenario} from '../../dist/core/hvac/smoke-airflow.js';
const s='PUBLIC SYNTHETIC: explicit input, not a normative limit';
const fan=(id,direction='supply',extra={})=>({id,direction,boundaryPressurePa:0,shutoffPa:400,fanK:15,ductK:25,minFlowM3S:0,maxFlowM3S:5,requiredFlowM3S:1,source:s,limitSource:s,...extra});
const opening=(id,extra={})=>({id,boundaryPressurePa:0,areaM2:.5,dischargeCoefficient:.6,minInwardFlowM3S:-1000,maxInwardFlowM3S:1000,source:s,limitSource:s,...extra});
const fixture=(fans=[fan('S')],openings=[opening('D')])=>({scenarioId:'FIRE-1',zoneId:'ZONE-A',pressureReference:'common synthetic zero gauge',source:s,densityKgM3:1.2,densitySource:s,pressureLimits:{minPa:-5000,maxPa:5000,source:s},fans,openings});
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(b)),`${a} != ${b}`);
function balanced(r){assert.equal(r.converged,true);assert.ok(Math.abs(r.diagnostics.flowResidualM3S)<=1e-8);assert.ok(r.diagnostics.maxPressureResidualPa<=1e-7);assert.ok(r.diagnostics.normalizedEnergyResidual<=1e-8);assert.equal(r.regulatoryComplianceChecked,false);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);}
function log(label,r,ref){console.log(label,JSON.stringify({pressurePa:r.operatingPoint?.pressurePa,flows:r.operatingPoint?.fans.map(f=>f.flowM3S),openingFlows:r.operatingPoint?.openings.map(o=>o.inwardFlowM3S),diagnostics:r.diagnostics,status:r.status,reference:ref}));}
test('single supply/exhaust and shifted boundary: independent closed-form reference',()=>{
  for(const direction of ['supply','exhaust'])for(const shifted of [false,true]){
    const fb=shifted?17:0,ob=shifted?-8:0,sign=direction==='supply'?1:-1;
    const x=fixture([fan('F',direction,{boundaryPressurePa:fb})],[opening('D',{boundaryPressurePa:ob})]);
    const c2=2*(.6*.5)**2/1.2,k=40;
    // Eliminate Q^2 from the fan pressure equation and the orifice equation.
    const p=(fb+sign*400+k*c2*ob)/(1+k*c2),q=Math.sqrt(c2*Math.abs(p-ob));
    const r=runSmokeAirflowScenario(x);balanced(r);assert.equal(r.status,'pass-given-inputs');close(r.operatingPoint.pressurePa,p);close(r.operatingPoint.fans[0].flowM3S,q);close(r.operatingPoint.openings[0].inwardFlowM3S,-sign*q);log(direction+(shifted?'-shifted':'-zero'),r,{pressurePa:p,flowM3S:q});
  }
});
test('mixed supply/exhaust and different boundary pressures: independently solve raw constitutive equations',()=>{
  const x=fixture([fan('S','supply',{boundaryPressurePa:10,shutoffPa:350,fanK:12,ductK:20,maxFlowM3S:5}),fan('E','exhaust',{boundaryPressurePa:-7,shutoffPa:260,fanK:10,ductK:30,maxFlowM3S:5})],[opening('D1',{boundaryPressurePa:25,areaM2:.4}),opening('D2',{boundaryPressurePa:-20,areaM2:.7,dischargeCoefficient:.65})]);
  // Direct equations in pressure (independent of solver fan-domain interpolation).
  const qs=p=>Math.sqrt((360-p)/32),qe=p=>Math.sqrt((267+p)/40);
  const qo=(p,b,a,c)=>c*a*Math.sign(b-p)*Math.sqrt(2*Math.abs(b-p)/1.2);
  const f=p=>qs(p)-qe(p)+qo(p,25,.4,.6)+qo(p,-20,.7,.65);
  let p=0;for(let i=0;i<30;i++){const h=1e-4;p-=f(p)/((f(p+h)-f(p-h))/(2*h));}
  assert.ok(Math.abs(f(p))<1e-10);
  const r=runSmokeAirflowScenario(x);balanced(r);close(r.operatingPoint.pressurePa,p);close(r.operatingPoint.fans[0].flowM3S,qs(p));close(r.operatingPoint.fans[1].flowM3S,qe(p));close(r.operatingPoint.openings[0].inwardFlowM3S,qo(p,25,.4,.6));close(r.operatingPoint.openings[1].inwardFlowM3S,qo(p,-20,.7,.65));assert.ok(r.operatingPoint.openings[0].inwardFlowM3S>0);assert.ok(r.operatingPoint.openings[1].inwardFlowM3S<0);log('mixed',r,{pressurePa:p,flows:[qs(p),qe(p)]});
});
test('open door sensitivity and explicit service limits do not change physical operating point',()=>{
  const a=fixture(),b=fixture([fan('S')],[opening('D',{areaM2:1.5})]);
  const small=runSmokeAirflowScenario(a),large=runSmokeAirflowScenario(b);balanced(small);balanced(large);assert.ok(large.operatingPoint.pressurePa<small.operatingPoint.pressurePa);assert.ok(large.operatingPoint.totalSupplyM3S>small.operatingPoint.totalSupplyM3S);
  b.pressureLimits={minPa:30,maxPa:70,source:s};b.fans[0].requiredFlowM3S=4;b.openings[0].minInwardFlowM3S=0;
  const fail=runSmokeAirflowScenario(b);balanced(fail);assert.equal(fail.status,'fail');assert.equal(fail.operatingPoint.pressureCheck.status,'fail');assert.equal(fail.operatingPoint.fans[0].flowCheck.status,'fail');assert.equal(fail.operatingPoint.openings[0].flowCheck.status,'fail');close(fail.operatingPoint.pressurePa,large.operatingPoint.pressurePa);log('open-door',fail,null);
});
test('curve intersection, no balanced point, and exact curve endpoint are distinguished',()=>{
  const noCommon=runSmokeAirflowScenario(fixture([fan('S','supply',{maxFlowM3S:.5}),fan('E','exhaust',{maxFlowM3S:.5})]));assert.equal(noCommon.reason,'no-common-fan-curve-domain');assert.equal(noCommon.operatingPoint,null);assert.equal(noCommon.status,'fail');
  const noRoot=runSmokeAirflowScenario(fixture([fan('S','supply',{maxFlowM3S:1})]));assert.equal(noRoot.reason,'no-balanced-point-within-fan-curves');assert.equal(noRoot.operatingPoint,null);assert.equal(noRoot.converged,false);
  const x=fixture([fan('S','supply',{shutoffPa:200,fanK:10,ductK:15,maxFlowM3S:2})],[opening('D',{areaM2:.2,dischargeCoefficient:1})]);x.densityKgM3=2;
  const endpoint=runSmokeAirflowScenario(x);balanced(endpoint);close(endpoint.operatingPoint.pressurePa,100);close(endpoint.operatingPoint.fans[0].flowM3S,2);assert.equal(endpoint.status,'pass-given-inputs');log('endpoint',endpoint,{pressurePa:100,flowM3S:2});
});
test('reject invalid input and preserve input immutability',()=>{
  const changes=[x=>x.source='',x=>x.densitySource='',x=>x.pressureReference='',x=>x.zoneId='',x=>x.densityKgM3=NaN,x=>x.fans=[],x=>x.openings=[],x=>x.fans[0].direction='reverse',x=>x.fans[0].source='',x=>x.fans[0].limitSource='',x=>x.fans[0].minFlowM3S=5,x=>x.fans[0].fanK=100,x=>{x.fans[0].fanK=0;x.fans[0].ductK=0;},x=>x.openings[0].areaM2=0,x=>x.openings[0].dischargeCoefficient=1.2,x=>x.openings[0].source='',x=>x.openings[0].id='S',x=>x.openings[0].minInwardFlowM3S=2000,x=>x.pressureLimits.minPa=5001,x=>x.fans[0].boundaryPressurePa=Infinity,x=>x.extra=1];
  for(const change of changes){const x=fixture();change(x);assert.throws(()=>runSmokeAirflowScenario(x));}
  const x=fixture(),before=JSON.stringify(x);runSmokeAirflowScenario(x);assert.equal(JSON.stringify(x),before);
});
