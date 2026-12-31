import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateRcBiaxialStrain,prepareRcBiaxialCircularEvaluator} from './core/structural-detailing/rc-biaxial-strain.js';
import {evaluateRcBiaxialStrain as original} from './core/structural-detailing/rc-biaxial-strain-old.js';
import {solveRcBiaxialDemand} from './core/structural-detailing/rc-biaxial-demand.js';
import {solveRcBiaxialDemand as oldDemand} from './core/structural-detailing/rc-biaxial-demand-old.js';
import {prepareRcBiaxialCircularBars} from './core/structural-detailing/rc-biaxial-circular-bars.js';
const source='independent synthetic RC section';
for(const [b,h,d] of [[300,450,18],[500,650,25],[250,350,14]])test(`prepared RC snapshot ${b}x${h}`,async()=>{
 const circularBars=[[-1,-1],[-1,1],[1,-1],[1,1]].map(([x,y],i)=>({id:`bar-${i}`,xMm:x*(b/2-45),depthMm:h/2+y*(h/2-45),diameterMm:d}));
 const section={widthMm:b,depthMm:h,source,patches:prepareRcBiaxialCircularBars(b,h,circularBars,source).patches,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source}};
 const snap=structuredClone({section,circularBars});const prepared=prepareRcBiaxialCircularEvaluator(section,circularBars);
 const raw={format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,...snap};
 let maxError=0,converged=0;
 for(const [center,gx,gy] of [[.001,0,0],[.0005,.000001,-.000002],[-.0005,.000002,.000003],[.002,-.000001,.000002]]){
  const strain={center,gradientXPerMm:gx,gradientYPerMm:gy,source};
  const expected=original({...raw,strain});assert.deepEqual(prepared(strain),expected);assert.deepEqual(evaluateRcBiaxialStrain({...raw,strain}),expected);
  if(gx===0&&gy===0){const As=4*Math.PI*d*d/4;const N=((b*h-As)*30*(2*center/.002-(center/.002)**2)+As*200000*center)/1000;const err=Math.abs(N-expected.axialKN);maxError=Math.max(maxError,err);assert.ok(err<1e-9);assert.ok(Math.abs(expected.momentXKNm)<1e-9);assert.ok(Math.abs(expected.momentYKNm)<1e-9);}
  const input={format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'member-1',objectId:'object-1',sourceResultSHA256:'a'.repeat(64),...snap,demand:{axialKN:expected.axialKN,momentXKNm:expected.momentXKNm,momentYKNm:expected.momentYKNm,source}};
  const [a,z]=await Promise.all([oldDemand(input),solveRcBiaxialDemand(input)]);assert.deepEqual(a,z);if(z.converged)converged++;
 }
 const strain={center:.001,gradientXPerMm:0,gradientYPerMm:0,source};const baseline=prepared(strain);section.widthMm=999;circularBars[0].diameterMm=100;baseline.physicalCircularStrain.maximumAbsoluteStrain=100;baseline.strain.center=100;assert.deepEqual(prepared(strain),original({...raw,strain}));
 assert.throws(()=>prepared({...strain,center:.004}),/strain limit exceeded/);assert.throws(()=>prepared({...strain,center:-.03}),/strain limit exceeded/);
 assert.throws(()=>prepareRcBiaxialCircularEvaluator(snap.section,[...snap.circularBars,snap.circularBars[0]]));
 console.log(JSON.stringify({b,h,d,fields:4,demands:4,converged,uniformAxialErrorKN:maxError,negativeChecks:3,immutableSnapshot:true}));
});
