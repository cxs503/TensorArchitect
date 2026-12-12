import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPumpSuctionEnvelope as solve} from '../../dist/core/plumbing/pump-suction-envelope.js';
const basis='steady-single-pump-total-suction-head', source='public synthetic input';
const fixture=()=>({basis,densityKgM3:1000,gravityMS2:10,fluidSource:source,curveSource:source,curve:[{flowM3S:.01,requiredNpshM:2},{flowM3S:.03,requiredNpshM:4}],extraMarginM:1,marginSource:source,cases:[{flowM3S:.02,flowSource:source,liquidLevelM:2,pumpDatumM:3,elevationSource:source,surfaceAbsolutePressurePa:102000,vapourPressurePa:2000,pressureSource:source,suctionLossM:2,lossSource:source}]});
const near=(a,b)=>assert.ok(Math.abs(a-b)/Math.max(1,Math.abs(b))<=1e-10,`${a} != ${b}`);
test('hand case: suction total head, required curve, falling liquid level and source retention',()=>{
  const x=fixture();x.cases.push({...x.cases[0],liquidLevelM:-1},{...x.cases[0],liquidLevelM:-2});
  const r=solve(x);assert.deepEqual(r.rows.map(a=>a.status),['pass-given-inputs','indeterminate-numerical-boundary','fail-margin']);
  const a=r.rows[0];near(a.availableNpshM,7);near(a.requiredNpshM,3);near(a.marginM,3);assert.equal(a.input.flowSource,source);assert.equal(r.status,'fail');assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
});
test('curve endpoints, descending requirement segment, coverage and no extrapolation',()=>{
  const x=fixture();x.curve.push({flowM3S:.04,requiredNpshM:3});x.cases=[.009,.01,.03,.035,.04,.041].map(flowM3S=>({...x.cases[0],flowM3S}));
  const r=solve(x);assert.deepEqual(r.rows.map(a=>a.requiredNpshM===null?null:Math.round(a.requiredNpshM*10)),[null,20,40,35,30,null]);near(r.rows[3].requiredNpshM,3.5);assert.equal(r.rows[0].status,'outside-curve-coverage');assert.equal(r.rows.at(-1).marginM,null);assert.equal(r.status,'requires-review');
});
test('surface absolute pressure and available head failures cannot be hidden by missing curve',()=>{
  const x=fixture();x.cases=[{...x.cases[0],flowM3S:.05,surfaceAbsolutePressurePa:2000},{...x.cases[0],flowM3S:.05,liquidLevelM:-10}];
  assert.deepEqual(solve(x).rows.map(r=>r.status),['fail-surface-pressure','fail-nonpositive-available-head']);
});
test('guard rejects apparent near equality, preserves definite positive and negative margins',()=>{
  const x=fixture();x.cases=[-1e-8,0,1e-8].map(d=>({...x.cases[0],liquidLevelM:99991+d,pumpDatumM:99995}));
  assert.deepEqual(solve(x).rows.map(r=>r.status),['fail-margin','indeterminate-numerical-boundary','pass-given-inputs']);
});
test('300 independent pressure-domain cases using integer energy terms and analytic linear curve',()=>{
  let state=20261211, max=0, passed=0,failed=0;const rand=n=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state%n;};
  const x=fixture();x.cases=[];const refs=[];
  for(let i=0;i<300;i++){
    const q=10+rand(21),z=rand(15001)-7500,p=rand(150001)+10000,v=rand(5000),loss=rand(8001);
    x.cases.push({...fixture().cases[0],flowM3S:q/1000,liquidLevelM:z/1000,pumpDatumM:0,surfaceAbsolutePressurePa:p,vapourPressurePa:v,suctionLossM:loss/1000});
    const pressure=p-v+10*z-10*loss; // curve H=q/10+1, plus 1 => q/10+2
    const threshold=q*1000+20000;refs.push({available:pressure/10000,required:q/10+1,margin:(pressure-threshold)/10000});
  }
  const r=solve(x);r.rows.forEach((a,i)=>{const b=refs[i];for(const [v,ref] of [[a.availableNpshM,b.available],[a.requiredNpshM,b.required],[a.marginM,b.margin]]){near(v,ref);max=Math.max(max,Math.abs(v-ref)/Math.max(1,Math.abs(ref)));}if(b.available<=0){assert.equal(a.status,'fail-nonpositive-available-head');failed++;}else if(b.margin<0){assert.equal(a.status,'fail-margin');failed++;}else if(b.margin>0){assert.equal(a.status,'pass-given-inputs');passed++;}else assert.equal(a.status,'indeterminate-numerical-boundary');});
  assert.ok(passed>0&&failed>0);console.log(JSON.stringify({independentCases:300,passed,failed,maxNormalizedError:max}));
});
test('invalid inputs: missing sources, gauge basis, zero flow, invalid curve, NaN and sparse cases',()=>{
  const changes=[x=>delete x.fluidSource,x=>x.basis='gauge',x=>x.densityKgM3=0,x=>x.gravityMS2=NaN,x=>x.curveSource='',x=>x.extraMarginM=-1,x=>x.marginSource=' ',x=>x.curve[1].flowM3S=.01,x=>x.curve[1].requiredNpshM=0,x=>x.curve.pop(),x=>x.cases[0].flowM3S=0,x=>x.cases[0].surfaceAbsolutePressurePa=-1,x=>x.cases[0].vapourPressurePa=-1,x=>x.cases[0].suctionLossM=-1,x=>delete x.cases[0].lossSource,x=>x.cases[0].flowSource='',x=>x.cases[0].liquidLevelM=Infinity,x=>x.cases[0].pumpDatumM=NaN,x=>x.cases[0].elevationSource='',x=>x.cases[0].pressureSource='',x=>x.cases[0].gaugePressurePa=0,x=>delete x.cases[0],x=>x.cases=[],x=>Object.defineProperty(x.cases[0],'flowM3S',{get(){return .02}})];
  changes.forEach(change=>{const x=fixture();change(x);assert.throws(()=>solve(x));});console.log(JSON.stringify({invalidCases:changes.length}));
});
