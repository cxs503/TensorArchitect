// Ideal floating three-phase source, lumped phase-earth G/C, sinusoidal RMS SI.
const add=([a,b],[c,d])=>[a+c,b+d];
const sub=([a,b],[c,d])=>[a-c,b-d];
const mul=([a,b],[c,d])=>[a*c-b*d,a*d+b*c];
const scale=([a,b],k)=>[a*k,b*k];
const abs=z=>Math.hypot(...z);
const sum=a=>a.reduce(add,[0,0]);
const div=(a,[c,d])=>scale(mul(a,[c,-d]),1/(c*c+d*d));
const ph=z=>({real:z[0],imag:z[1],magnitude:abs(z)});
const phases=['A','B','C'];
function record(v,n){if(!v||typeof v!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(n);return v;}
function num(v,n,min,max){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(n);return v;}
function src(v,n){if(typeof v!=='string'||!v.trim())throw new TypeError(n+' source');return v;}
/** First resistive phase-earth fault only. Common ideal earth reference; no series impedance,
 * electrode potential, IMD dynamics or second fault. Provided limits are numerical screens only. */
export function solveITFirstEarthFault(raw){
  record(raw,'input');if(raw.earthingSystem!=='IT'||raw.sourceModel!=='ideal-floating-balanced-abc')throw new TypeError('unsupported IT source');
  const phaseVoltageV=num(raw.phaseVoltageV,'phase RMS voltage',1,1000),frequencyHz=num(raw.frequencyHz,'frequency',1,1000),voltageSource=src(raw.voltageSource,'source voltage and frequency');
  const sh=record(raw.phaseEarth,'phaseEarth');if(Object.keys(sh).length!==3||phases.some(k=>!Object.hasOwn(sh,k)))throw new TypeError('three phase earth branches required');
  const phaseEarth=Object.fromEntries(phases.map(k=>{const v=record(sh[k],k);return [k,{conductanceS:num(v.conductanceS,k+' G',0,1),capacitanceF:num(v.capacitanceF,k+' C',0,0.01),source:src(v.source,k)}];}));
  const fault=record(raw.fault,'fault'),f=phases.indexOf(fault.phase);if(f<0)throw new TypeError('fault phase');
  const resistanceOhm=num(fault.resistanceOhm,'fault resistance',0,1e9),faultSource=src(fault.source,'fault');
  const limits=record(raw.limits,'limits'),maximumFaultCurrentA=num(limits.maximumFaultCurrentA,'current limit',0,1e9),maximumHealthyVoltageV=num(limits.maximumHealthyVoltageV,'healthy voltage limit',0,1e6),limitSource=src(limits.source,'limits');
  const E=[[1,0],[-0.5,-Math.sqrt(3)/2],[-0.5,Math.sqrt(3)/2]].map(z=>scale(z,phaseVoltageV));
  const Y=phases.map(k=>[phaseEarth[k].conductanceS,2*Math.PI*frequencyHz*phaseEarth[k].capacitanceF]);
  const total=sum(Y);if(abs(total)<1e-12)throw new RangeError('prefault earth reference undefined or outside supported admittance range');
  const prefaultNeutral=scale(div(sum(Y.map((y,i)=>mul(y,E[i]))),total),-1);
  // KCL using Vfault=Rf*If; avoids division by zero and cancellation at small Rf.
  const delta=E.map(e=>sub(e,E[f]));
  const If=div(scale(sum(Y.map((y,i)=>mul(y,delta[i]))),-1),add([1,0],scale(total,resistanceOhm)));
  const Vf=scale(If,resistanceOhm),neutral=sub(Vf,E[f]),V=delta.map(d=>add(d,Vf)),leak=Y.map((y,i)=>mul(y,V[i]));
  const I=leak.map((z,i)=>i===f?add(z,If):z);
  const sourcePowerW=E.reduce((s,e,i)=>s+e[0]*I[i][0]+e[1]*I[i][1],0);
  const leakagePowerW=V.reduce((s,v,i)=>s+Y[i][0]*abs(v)**2,0),faultPowerW=resistanceOhm*abs(If)**2;
  const faultCurrentA=abs(If),healthyVoltageV=Math.max(...V.filter((_,i)=>i!==f).map(abs));
  return {model:'ideal-it-first-earth-fault-rms',input:{earthingSystem:'IT',sourceModel:raw.sourceModel,phaseVoltageV,frequencyHz,voltageSource,phaseEarth,fault:{phase:fault.phase,resistanceOhm,source:faultSource},limits:{maximumFaultCurrentA,maximumHealthyVoltageV,source:limitSource}},prefaultNeutralV:ph(prefaultNeutral),neutralV:ph(neutral),phaseEarthVoltageV:V.map(ph),phaseLeakageCurrentA:leak.map(ph),phaseSourceCurrentA:I.map(ph),faultCurrentPhasorA:ph(If),faultCurrentA,maximumHealthyPhaseEarthVoltageV:healthyVoltageV,balance:{kclResidualA:abs(sum(I)),faultBoundaryResidualV:abs(sub(V[f],scale(If,resistanceOhm))),sourcePowerW,leakagePowerW,faultPowerW,powerResidualW:sourcePowerW-leakagePowerW-faultPowerW},checks:{faultCurrent:faultCurrentA<=maximumFaultCurrentA?'pass':'fail',healthyVoltage:healthyVoltageV<=maximumHealthyVoltageV?'pass':'fail'},regulatoryComplianceEstablished:false,localTouchVoltageEstablished:false};
}
