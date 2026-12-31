
import {prepareRcBiaxialCircularBars} from '../../dist/core/structural-detailing/rc-biaxial-circular-bars.js';
import {evaluateRcBiaxialStrain,prepareRcBiaxialCircularEvaluator} from '../../dist/core/structural-detailing/rc-biaxial-strain.js';
import {solveRcBiaxialDemand} from '../../dist/core/structural-detailing/rc-biaxial-demand.js';
test('prepared circular RC section preserves trial limits, direct strain witnesses and private snapshot',async()=>{
 for(const [widthMm,depthMm,d] of [[400,500,20],[1000,400,16]]){
  const circularBars=[[-1,-1],[1,-1],[-1,1],[1,1]].map(([x,y],i)=>({id:'B'+i,xMm:x*(widthMm/2-50),depthMm:depthMm/2+y*(depthMm/2-50),diameterMm:d}));
  const section={widthMm,depthMm,patches:prepareRcBiaxialCircularBars(widthMm,depthMm,circularBars,src).patches,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0033,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:src},source:src};
  const direct=strain=>evaluateRcBiaxialStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,circularBars,strain});
  const prepared=prepareRcBiaxialCircularEvaluator(section,circularBars),demands=[];
  for(const [center,gradientXPerMm,gradientYPerMm] of [[0,0,0],[.0004,2e-6,-3e-6],[-.0003,1.5e-6,2e-6],[-1e-9,1e-11,-1e-11],[.001,1e-6,1e-6]]){
   const strain={center,gradientXPerMm,gradientYPerMm,source:src},a=direct(strain);
   assert.deepEqual(prepared(strain),a);
   demands.push({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'M',objectId:'O',sourceResultSHA256:'1'.repeat(64),section,circularBars,demand:{axialKN:a.axialKN,momentXKNm:a.momentXKNm,momentYKNm:a.momentYKNm,source:src}});
  }
  demands.push({...demands[0],demand:{axialKN:1e8,momentXKNm:1e8,momentYKNm:1e8,source:src}});
  for(const [i,input] of demands.entries()){
   const hash=await hashJSON(input),result=await solveRcBiaxialDemand(input);
   assert.equal(await hashJSON(input),hash);assert.equal(result.converged,i<5);assert.equal(result.engineeringApproved,false);
   assert.deepEqual(result.bestAdmissibleTrial,direct(result.bestAdmissibleTrial.strain));
   if(result.converged)assert.ok(result.maxScaledResidual<=1e-8);else assert.equal(result.witness,null);
  }
  const zero={center:0,gradientXPerMm:0,gradientYPerMm:0,source:src},mutable=structuredClone(section),mutableBars=structuredClone(circularBars),owned=prepareRcBiaxialCircularEvaluator(mutable,mutableBars);
  mutable.concrete.strengthMPa=2;mutableBars[0].diameterMm=80;assert.deepEqual(owned(zero),direct(zero));
  for(const strain of [{...zero,center:.1},{...zero,gradientXPerMm:.01},{...zero,center:NaN}]){assert.throws(()=>prepared(strain));assert.throws(()=>direct(strain));}
  for(const bad of [circularBars.map((x,i)=>i===1?{...x,xMm:circularBars[0].xMm,depthMm:circularBars[0].depthMm}:x),circularBars.map((x,i)=>i===0?{...x,xMm:widthMm/2}:x),circularBars.map((x,i)=>i===0?{...x,diameterMm:30}:x)]){
   assert.throws(()=>prepareRcBiaxialCircularEvaluator(section,bad));await assert.rejects(()=>solveRcBiaxialDemand({...demands[0],circularBars:bad}));
  }
 }
});
