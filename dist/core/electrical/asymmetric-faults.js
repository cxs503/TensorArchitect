// Bounded steady-state symmetrical-component Thevenin fault model; SI RMS phasors.
// No normative limits, earthing inference, current-limiting or manufacturer certification.
const add = (a,b) => [a[0]+b[0],a[1]+b[1]];
const sub = (a,b) => [a[0]-b[0],a[1]-b[1]];
const mul = (a,b) => [a[0]*b[0]-a[1]*b[1],a[0]*b[1]+a[1]*b[0]];
const scale = (a,k) => [a[0]*k,a[1]*k];
const abs = a => Math.hypot(...a);
const div = (a,b) => {const d=abs(b);if(d<1e-9)throw new RangeError('singular fault loop (<1e-9 ohm)');return scale(mul(a,[b[0],-b[1]]),1/(d*d));};
const sum = a => a.reduce(add,[0,0]);
const rot = [-0.5,Math.sqrt(3)/2], rot2 = [-0.5,-Math.sqrt(3)/2];
const phases = ([z,p,n]) => [sum([z,p,n]),sum([z,mul(rot2,p),mul(rot,n)]),sum([z,mul(rot,p),mul(rot2,n)])];
const phasor = a => ({real:a[0],imag:a[1],magnitude:abs(a)});
function number(v,min,max,name){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(name+' out of range');return v;}
function source(v,name){if(typeof v!=='string'||!v.trim()||v.length>2000)throw new TypeError(name+' source required');return v.trim();}
function object(v,name){if(!v||typeof v!=='object'||Array.isArray(v))throw new TypeError(name+' object required');return v;}
function impedance(v,name){object(v,name);return {r:number(v.r,0,1e6,name+'.r'),x:number(v.x,0,1e6,name+'.x'),source:source(v.source,name)};}
const pair = z => [z.r,z.x];
function protection(v){
  object(v,'protection');
  if(v.basis!=='non-current-limiting-time-delay')throw new TypeError('unsupported protection basis');
  if(!['max-phase','residual'].includes(v.measurement))throw new TypeError('unsupported protection measurement');
  if(!Array.isArray(v.points)||v.points.length<2||v.points.length>100)throw new RangeError('protection curve requires 2–100 points');
  const points=v.points.map((p,i)=>{object(p,'curve point');const currentA=number(p.currentA,1e-6,1e9,'curve current');const minimumOperatingTimeS=number(p.minimumOperatingTimeS,1e-6,1e6,'minimum time');const maximumClearingTimeS=number(p.maximumClearingTimeS,minimumOperatingTimeS,1e6,'maximum time');if(i&&(currentA<=v.points[i-1].currentA||minimumOperatingTimeS>v.points[i-1].minimumOperatingTimeS||maximumClearingTimeS>v.points[i-1].maximumClearingTimeS))throw new RangeError('curve currents must increase and times not increase');return {currentA,minimumOperatingTimeS,maximumClearingTimeS};});
  return {basis:v.basis,measurement:v.measurement,points,maximumAllowedClearingTimeS:number(v.maximumAllowedClearingTimeS,1e-6,1e6,'allowed clearing time'),source:source(v.source,'protection curve'),limitSource:source(v.limitSource,'clearing limit')};
}
function checkClearing(p,currentA){
  const base={measurement:p.measurement,currentA,allowedClearingTimeS:p.maximumAllowedClearingTimeS};
  if(currentA<p.points[0].currentA||currentA>p.points.at(-1).currentA)return {...base,status:'not-covered',minimumOperatingTimeS:null,maximumClearingTimeS:null};
  const hi=p.points.findIndex(q=>q.currentA>=currentA), b=p.points[hi],a=p.points[Math.max(0,hi-1)];
  const t=hi===0||currentA===b.currentA?1:Math.log(currentA/a.currentA)/Math.log(b.currentA/a.currentA);
  const interpolate=k=>t===1?b[k]:Math.exp((1-t)*Math.log(a[k])+t*Math.log(b[k]));
  const minimumOperatingTimeS=interpolate('minimumOperatingTimeS'),maximumClearingTimeS=interpolate('maximumClearingTimeS');
  return {...base,minimumOperatingTimeS,maximumClearingTimeS,status:maximumClearingTimeS<=p.maximumAllowedClearingTimeS?'pass':'fail'};
}
/** One same-voltage-side Thevenin equivalent, positive-sequence ABC source, no prefault load.
 * A-ground fault uses Z0 including the reviewed return path. B-C fault needs no Z0.
 * Fault impedance is the physical impedance from A to ground or between B and C.
 * All complex impedances are ohms; line voltage is RMS. An optional explicitly sourced
 * non-current-limiting device curve checks only its measured current in this scenario.
 */
export function solveAsymmetricFault(raw){
  object(raw,'input');const faultType=raw.faultType;
  if(!['A-ground','B-C'].includes(faultType))throw new TypeError('unsupported fault type');
  const lineVoltageV=number(raw.lineVoltageV,1,1000,'line voltage'),voltageFactor=number(raw.voltageFactor,0.5,1.5,'voltage factor');
  const input={faultType,lineVoltageV,voltageFactor,voltageSource:source(raw.voltageSource,'voltage'),positiveSequence:impedance(raw.positiveSequence,'positive sequence'),negativeSequence:impedance(raw.negativeSequence,'negative sequence'),zeroSequence:raw.zeroSequence==null&&faultType==='B-C'?null:impedance(raw.zeroSequence,'zero sequence'),faultImpedance:impedance(raw.faultImpedance,'fault impedance'),protection:raw.protection==null?null:protection(raw.protection)};
  const z1=pair(input.positiveSequence),z2=pair(input.negativeSequence),z0=input.zeroSequence?pair(input.zeroSequence):[0,0],zf=pair(input.faultImpedance),e=[lineVoltageV*voltageFactor/Math.sqrt(3),0];
  const ground=faultType==='A-ground';
  const denominator=ground?sum([z1,z2,z0,scale(zf,3)]):sum([z1,z2,zf]);
  const i1=div(e,denominator),i2=ground?i1:scale(i1,-1),i0=ground?i1:[0,0];
  const sequenceI=[i0,i1,i2],sequenceV=[scale(mul(z0,i0),-1),sub(e,mul(z1,i1)),scale(mul(z2,i2),-1)];
  const current=phases(sequenceI),voltage=phases(sequenceV),residual=scale(i0,3);
  const boundaryA=ground?Math.max(abs(current[1]),abs(current[2])):Math.max(abs(current[0]),abs(add(current[1],current[2])));
  const boundaryV=ground?abs(sub(voltage[0],mul(zf,current[0]))):abs(sub(sub(voltage[1],voltage[2]),mul(zf,current[1])));
  const residualKcl=abs(sub(sum(current),residual));
  const maxPhaseCurrentA=Math.max(...current.map(abs)),residualCurrentA=abs(residual);
  const clearing=input.protection?checkClearing(input.protection,input.protection.measurement==='residual'?residualCurrentA:maxPhaseCurrentA):{status:'not-provided'};
  return {input,model:'single-node-asymmetric-thevenin-rms-abc',phaseCurrentA:current.map(phasor),phaseVoltageV:voltage.map(phasor),sequenceCurrentA:sequenceI.map(phasor),sequenceVoltageV:sequenceV.map(phasor),maxPhaseCurrentA,residualCurrentA,loopImpedanceOhm:phasor(denominator),balance:{faultBoundaryCurrentA:boundaryA,faultBoundaryVoltageV:boundaryV,residualKclA:residualKcl},clearing,selectivityCertified:false,regulatoryComplianceEstablished:false};
}
