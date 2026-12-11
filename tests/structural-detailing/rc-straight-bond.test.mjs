import test from 'node:test';
import assert from 'node:assert/strict';
import {checkRcStraightBond as check} from '../../dist/core/structural-detailing/rc-straight-bond.js';
const source='Public synthetic geometry and reviewed hypothetical limits, not a standard';
const bar={id:'A',rangeMm:[0,1000],diameterMm:20,axisMm:[0,0],source};
const limits={bondMPa:2,steelMPa:400,minimumLengthMm:200,source};
const anchor=()=>({mode:'anchorage',forceKN:50,concreteRangeMm:[100,900],basis:source,bar:structuredClone(bar),limits:structuredClone(limits),loadedStationMm:300,direction:1});
const lap=()=>({...anchor(),mode:'lap',otherBar:{...structuredClone(bar),id:'B',rangeMm:[500,1500],axisMm:[60,0]},otherLimits:{...limits,bondMPa:1},minimumClearSpacingMm:20,maximumClearSpacingMm:60,spacingSource:source});
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(b)),`${a} != ${b}`);
test('anchorage uses contiguous embedment in either direction and exact perimeter resistance',()=>{
 const p=anchor(),r=check(p);assert.deepEqual(r.effectiveRangeMm,[300,900]);assert.equal(r.pass,true);near(r.checks[0].bondCapacityKN,24*Math.PI);near(r.checks[0].requiredLengthMm,1250/Math.PI);near(r.checks[0].steelCapacityKN,40*Math.PI);
 p.direction=-1;const z=check(p);assert.deepEqual(z.effectiveRangeMm,[100,300]);assert.equal(z.pass,false);near(z.checks[0].bondCapacityKN,8*Math.PI);
});
test('lap uses intersection and both unequal resistances; no spurious capacity for separated ends',()=>{
 const p=lap(),r=check(p);assert.deepEqual(r.effectiveRangeMm,[500,900]);assert.equal(r.clearSpacingMm,40);assert.equal(r.checks[0].pass,true);assert.equal(r.checks[1].pass,false);assert.equal(r.pass,false);near(r.checks[1].bondCapacityKN,8*Math.PI);
 p.forceKN=20;assert.equal(check(p).pass,true);p.otherBar.rangeMm=[1000,1500];const z=check(p);assert.equal(z.effectiveRangeMm,null);assert.equal(z.pass,false);assert.equal(z.checks[0].bondCapacityKN,0);
});
test('steel, minimum length and explicit spacing remain independent gates',()=>{
 const p=anchor();p.limits.steelMPa=100;assert.equal(check(p).checks[0].steelPass,false);p.limits.steelMPa=400;p.limits.minimumLengthMm=601;assert.equal(check(p).checks[0].lengthPass,false);
 const z=lap();z.forceKN=20;z.maximumClearSpacingMm=39;assert.equal(check(z).spacingPass,false);assert.equal(check(z).pass,false);assert.equal(check(z).regulatoryComplianceChecked,false);
});
test('independent perimeter and axial midpoint quadrature, and invalid data rejection',()=>{
 for(let i=1;i<=100;i++){const p=anchor();p.bar.diameterMm=5+i/3;p.loadedStationMm=100+i*5;p.limits.bondMPa=0.5+i/20;const r=check(p).checks[0];let sum=0;const dl=(900-p.loadedStationMm)/80;for(let j=0;j<80;j++)for(let k=0;k<64;k++)sum+=dl*(Math.PI*p.bar.diameterMm/64)*p.limits.bondMPa/1000;near(r.bondCapacityKN,sum);}
 const mutations=[p=>p.forceKN=-1,p=>p.forceKN=NaN,p=>p.basis='',p=>p.bar.source='',p=>p.bar.rangeMm=[1,0],p=>p.bar.diameterMm=0,p=>p.bar.axisMm=[],p=>p.limits.bondMPa=0,p=>p.limits.source='',p=>p.loadedStationMm=99,p=>p.direction=0];for(const mutate of mutations){const p=anchor();mutate(p);assert.throws(()=>check(p));}
 for(const mutate of [p=>p.otherBar.id='A',p=>p.otherBar.axisMm=[1,0],p=>p.spacingSource='',p=>p.minimumClearSpacingMm=70]){const p=lap();mutate(p);assert.throws(()=>check(p));}
});
import "./rc-u-link-geometry.test.mjs";
