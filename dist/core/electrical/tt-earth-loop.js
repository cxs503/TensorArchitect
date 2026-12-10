// Explicit TT single-phase series fault loop, steady sinusoidal RMS, SI units.
// Remote-earth potential is not a local touch/step voltage prediction.
function record(v,n){if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(n);return v;}
function number(v,n,min,max){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(n);return v;}
function source(v,n){if(typeof v!=='string'||!v.trim())throw new TypeError(n+' source');return v;}
const parts=['supply','line','fault','protectiveConductor','installationElectrode','supplyElectrode'];
function impedance(v,n){record(v,n);return {resistanceOhm:number(v.resistanceOhm,n+' R',n.endsWith('Electrode')?1e-9:0,1e6),reactanceOhm:number(v.reactanceOhm,n+' X',0,1e6),source:source(v.source,n)};}
/** Each explicit scenario uses a single series return through separate electrodes.
 * Curve interpolation is a declared log-log model of the supplied maximum full clearing times,
 * not a generic RCD curve. No extrapolation; no regulatory or device certification.
 */
export function solveTTEarthLoop(raw){
  record(raw,'input');if(raw.earthingSystem!=='TT')throw new TypeError('TT only');
  const voltageV=number(raw.phaseVoltageV,'phase RMS voltage',1e-6,1e6),voltageSource=source(raw.voltageSource,'voltage');
  const loop=record(raw.loop,'loop');if(Object.keys(loop).length!==parts.length||parts.some(k=>!Object.hasOwn(loop,k)))throw new TypeError('explicit six series elements required');
  const elements=Object.fromEntries(parts.map(k=>[k,impedance(loop[k],k)]));
  const device=record(raw.device,'device'),ratedResidualCurrentA=number(device.ratedResidualCurrentA,'rated residual current',1e-9,1e6),deviceSource=source(device.source,'device');
  const limits=record(raw.limits,'limits'),maximumClearingTimeS=number(limits.maximumClearingTimeS,'clearing limit',1e-9,1e6),maximumResistanceProductV=number(limits.maximumResistanceProductV,'resistance product limit',1e-9,1e6),limitSource=source(limits.source,'limits');
  if(!Array.isArray(device.curve)||device.curve.length<2||device.curve.length>10000)throw new TypeError('clearing curve requires 2..10000 points');
  const curveSource=source(device.curveSource,'curve');
  const curve=Array.from(device.curve,(p,i)=>{record(p,'curve point');const currentA=number(p.currentA,'curve current',ratedResidualCurrentA,1e12),maximumClearingTimeS=number(p.maximumClearingTimeS,'curve time',1e-9,1e6);return {currentA,maximumClearingTimeS};});
  for(let i=1;i<curve.length;i++)if(curve[i].currentA<=curve[i-1].currentA||curve[i].maximumClearingTimeS>curve[i-1].maximumClearingTimeS)throw new RangeError('curve must have increasing current and nonincreasing maximum time');
  const R=parts.reduce((s,k)=>s+elements[k].resistanceOhm,0),X=parts.reduce((s,k)=>s+elements[k].reactanceOhm,0),Z=Math.hypot(R,X);
  const faultCurrentA=voltageV/Z,phase=Math.atan2(X,R),ir=faultCurrentA*Math.cos(phase),ii=-faultCurrentA*Math.sin(phase);
  const drops=parts.map(k=>{const {resistanceOhm:r,reactanceOhm:x}=elements[k];const realV=ir*r-ii*x,imagV=ir*x+ii*r;return {element:k,realV,imagV,magnitudeV:Math.hypot(realV,imagV)};});
  const earthSideR=elements.protectiveConductor.resistanceOhm+elements.installationElectrode.resistanceOhm,earthSideX=elements.protectiveConductor.reactanceOhm+elements.installationElectrode.reactanceOhm;
  const remoteEarthPotentialV=faultCurrentA*Math.hypot(earthSideR,earthSideX),resistanceProductV=earthSideR*ratedResidualCurrentA;
  const residualCurrentA=faultCurrentA;let clearingTimeS=null,clearingStatus='unknown-curve-coverage';
  if(residualCurrentA<ratedResidualCurrentA)clearingStatus='fail-rated-current';
  else if(residualCurrentA>=curve[0].currentA&&residualCurrentA<=curve.at(-1).currentA){
    const j=curve.findIndex(p=>p.currentA>=residualCurrentA);const hi=curve[j];
    if(hi.currentA===residualCurrentA)clearingTimeS=hi.maximumClearingTimeS;
    else{const lo=curve[j-1],f=Math.log(residualCurrentA/lo.currentA)/Math.log(hi.currentA/lo.currentA);clearingTimeS=Math.exp(Math.log(lo.maximumClearingTimeS)+f*Math.log(hi.maximumClearingTimeS/lo.maximumClearingTimeS));}
    clearingStatus=clearingTimeS<=maximumClearingTimeS?'pass':'fail-time';
  }
  const resistanceProductStatus=resistanceProductV<=maximumResistanceProductV?'pass':'fail';
  return {model:'explicit-tt-series-earth-fault-rms',input:{earthingSystem:'TT',phaseVoltageV:voltageV,voltageSource,loop:elements,device:{ratedResidualCurrentA,source:deviceSource,curveSource,curve},limits:{maximumClearingTimeS,maximumResistanceProductV,source:limitSource}},loopImpedanceOhm:{real:R,imag:X,magnitude:Z},faultCurrentA,residualCurrentA,currentPhasorA:{real:ir,imag:ii},elementDropsV:drops,remoteEarthPotentialV,resistanceProductV,clearingTimeS,clearingStatus,resistanceProductStatus,allProvidedNumericChecksPassed:clearingStatus==='pass'&&resistanceProductStatus==='pass',kvlResidualV:Math.hypot(drops.reduce((s,p)=>s+p.realV,0)-voltageV,drops.reduce((s,p)=>s+p.imagV,0)),regulatoryComplianceEstablished:false,localTouchVoltageEstablished:false};
}
