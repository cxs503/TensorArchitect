import test from 'node:test';
import assert from 'node:assert/strict';
import {createRcULinkGeometry as make} from '../../dist/core/structural-detailing/rc-u-link-geometry.js';
const p=()=>({diameterMm:10,outerWidthMm:300,outerHeightMm:400,innerRadiusMm:20,tailLengthMm:60,densityKgM3:7850,chordToleranceMm:0.05,geometrySource:'public synthetic geometry',densitySource:'public synthetic density'});
const near=(a,b,t=1e-10)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const tangent=(s,end)=>s.kind==='line'?s.end.map((v,i)=>(v-s.start[i])/s.lengthMm):[-Math.sin(s.startAngleRad+(end?s.sweepRad:0)),Math.cos(s.startAngleRad+(end?s.sweepRad:0))];
test('exact cut length, volume, mass and tangent continuity',()=>{
 const g=make(p());assert.equal(g.segments.length,9);assert.equal(g.segments.filter(s=>s.kind==='arc').length,4);near(g.cutLengthMm,1040+62.5*Math.PI);near(g.massKg,Math.PI*25*g.cutLengthMm*7850/1e9);
 for(let i=1;i<g.segments.length;i++){const a=g.segments[i-1],b=g.segments[i];for(let k=0;k<2;k++){near(a.end[k],b.start[k]);near(tangent(a,true)[k],tangent(b,false)[k]);}}
 assert.equal(g.closedHoop,false);assert.equal(g.engineeringApproved,false);
});
test('independent fine chord integration and envelope across 100 scaled shapes',()=>{
 for(let j=1;j<=100;j++){
  const f=0.5+j/100,x=p();for(const k of ['diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','tailLengthMm','chordToleranceMm'])x[k]*=f;
  const g=make(x);let sum=0;for(const s of g.segments){if(s.kind==='line'){sum+=Math.hypot(...s.end.map((v,i)=>v-s.start[i]));continue;}let prev=s.start;for(let k=1;k<=4096;k++){const t=s.startAngleRad+s.sweepRad*k/4096;const cur=[s.center[0]+s.radiusMm*Math.cos(t),s.center[1]+s.radiusMm*Math.sin(t)];sum+=Math.hypot(cur[0]-prev[0],cur[1]-prev[1]);prev=cur;}}
  near(sum,g.cutLengthMm,2e-8);for(const pt of g.polylineMm){assert.ok(Math.abs(pt[0])+x.diameterMm/2<=x.outerWidthMm/2+1e-10);assert.ok(Math.abs(pt[1])+x.diameterMm/2<=x.outerHeightMm/2+1e-10);}assert.ok(g.minimumOppositeHookClearanceMm>=0);assert.ok(g.maxChordErrorMm<=x.chordToleranceMm);
 }
});
test('sampling refinement changes only approximation; cut length and mass scale correctly',()=>{
 const x=p(),a=make(x),b=make({...x,chordToleranceMm:0.005});assert.ok(b.polylineMm.length>a.polylineMm.length);assert.equal(b.cutLengthMm,a.cutLengthMm);assert.equal(b.massKg,a.massKg);
 for(const k of ['diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','tailLengthMm','chordToleranceMm'])x[k]*=2;
 const c=make(x);near(c.cutLengthMm,2*a.cutLengthMm);near(c.massKg,8*a.massKg);
});
test('rejects missing sources, impossible hooks and invalid dimensional or numerical inputs',()=>{
 for(const patch of [{geometrySource:''},{densitySource:''},{diameterMm:0},{innerRadiusMm:4},{outerWidthMm:100},{outerHeightMm:70},{tailLengthMm:200},{tailLengthMm:5},{densityKgM3:0},{chordToleranceMm:0},{outerWidthMm:NaN},{outerHeightMm:Infinity},{outerWidthMm:'300'}])assert.throws(()=>make({...p(),...patch}),RangeError);
});
import './rc-closed-hoop-geometry.test.mjs';
