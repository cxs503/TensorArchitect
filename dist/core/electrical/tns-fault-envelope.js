// TN-S, one source, one metallic PE return, sinusoidal prospective RMS.
// Independent nonnegative R/X intervals; no parallel returns or current limiting.
const parts=['supply','line','fault','protectiveConductor'];
function record(v,keys,n){
  if(!v||typeof v!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(n);
  const own=Reflect.ownKeys(v);
  if(own.length!==keys.length||keys.some(k=>!own.includes(k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value')||!Object.getOwnPropertyDescriptor(v,k).enumerable))throw new TypeError(n+' fields');
  return v;
}
function num(v,min,max,n){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(n);return v;}
function src(v,n){if(typeof v!=='string'||!v.trim())throw new TypeError(n+' source');return v;}
function interval(v,min,max,n){record(v,['min','max','source'],n);const lo=num(v.min,min,max,n),hi=num(v.max,lo,max,n);return {min:lo,max:hi,source:src(v.source,n)};}
function curvePoints(v){
  if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length<2||v.length>1000||Reflect.ownKeys(v).length!==v.length+1)throw new TypeError('curve array');
  const out=[];
  for(let i=0;i<v.length;i++){
    const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!Object.hasOwn(d,'value')||!d.enumerable)throw new TypeError('curve point');
    const p=record(d.value,['currentA','maximumClearingTimeS'],'curve point');
    const currentA=num(p.currentA,1e-9,1e12,'curve current'),maximumClearingTimeS=num(p.maximumClearingTimeS,1e-9,1e6,'curve time');
    if(i&&(currentA<=out[i-1].currentA||maximumClearingTimeS>out[i-1].maximumClearingTimeS))throw new RangeError('curve order');
    out.push({currentA,maximumClearingTimeS});
  }
  return out;
}
function corner(loop,voltage,side){
  const r=parts.reduce((s,k)=>s+loop[k].resistanceOhm[side],0),x=parts.reduce((s,k)=>s+loop[k].reactanceOhm[side],0),z=Math.hypot(r,x);
  if(z<1e-9)throw new RangeError('singular fault loop');
  const a=voltage/z,ir=a*(r/z),ii=-a*(x/z);
  const drops=parts.map(k=>{const re=loop[k].resistanceOhm[side],im=loop[k].reactanceOhm[side];return {element:k,realV:ir*re-ii*im,imagV:ir*im+ii*re};});
  return {phaseVoltageV:voltage,loopImpedanceOhm:{real:r,imag:x,magnitude:z},faultCurrentA:a,currentPhasorA:{real:ir,imag:ii},elementDropsV:drops,kvlResidualV:Math.hypot(drops.reduce((s,p)=>s+p.realV,0)-voltage,drops.reduce((s,p)=>s+p.imagV,0))};
}
/** Given monotone full-clearing upper-envelope samples, use the lower-current
 * anchor conservatively, never interpolating or extrapolating device data. */
export function solveTNSFaultEnvelope(raw){
  record(raw,['earthingSystem','phaseVoltageV','loop','device','limits'],'input');if(raw.earthingSystem!=='TN-S')throw new TypeError('TN-S only');
  const voltage=interval(raw.phaseVoltageV,1e-6,1e6,'phase voltage');record(raw.loop,parts,'loop');
  const loop=Object.fromEntries(parts.map(k=>{const p=record(raw.loop[k],['resistanceOhm','reactanceOhm'],k);return [k,{resistanceOhm:interval(p.resistanceOhm,0,1e6,k+' R'),reactanceOhm:interval(p.reactanceOhm,0,1e6,k+' X')}];}));
  const device=record(raw.device,['basis','curve','curveSource','breakingCapacityA','breakingCapacitySource'],'device');
  if(device.basis!=='non-current-limiting-monotone-upper-envelope')throw new TypeError('device basis');
  const curve=curvePoints(device.curve),curveSource=src(device.curveSource,'curve'),breakingCapacityA=num(device.breakingCapacityA,1e-9,1e12,'breaking capacity'),breakingCapacitySource=src(device.breakingCapacitySource,'breaking capacity');
  const limits=record(raw.limits,['maximumClearingTimeS','source'],'limits'),maximumClearingTimeS=num(limits.maximumClearingTimeS,1e-9,1e6,'clearing limit'),limitSource=src(limits.source,'limits');
  const minimum=corner(loop,voltage.min,'max'),maximum=corner(loop,voltage.max,'min');
  let clearing={status:'unknown-curve-coverage',upperBoundS:null,anchorCurrentA:null};
  if(minimum.faultCurrentA>=curve[0].currentA&&maximum.faultCurrentA<=curve.at(-1).currentA){
    const anchor=curve.findLast(p=>p.currentA<=minimum.faultCurrentA);
    clearing={status:anchor.maximumClearingTimeS<=maximumClearingTimeS?'pass':'fail-upper-bound',upperBoundS:anchor.maximumClearingTimeS,anchorCurrentA:anchor.currentA};
  }
  const breakingStatus=maximum.faultCurrentA<=breakingCapacityA?'pass':'fail';
  return {model:'explicit-tns-series-fault-envelope-rms',input:{earthingSystem:'TN-S',phaseVoltageV:voltage,loop,device:{basis:device.basis,curve,curveSource,breakingCapacityA,breakingCapacitySource},limits:{maximumClearingTimeS,source:limitSource}},minimum,maximum,clearing,breakingStatus,allProvidedNumericChecksPassed:clearing.status==='pass'&&breakingStatus==='pass',regulatoryComplianceEstablished:false,installationSafetyEstablished:false};
}
