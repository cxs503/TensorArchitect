// RMS series metallic second-fault loop, not an earth-current envelope.
const keys=['lineFrom','faultFrom','protectiveConductor','faultTo','lineTo'];
const phases=['A','B','C'];
const ph=(real,imag)=>({real,imag,magnitude:Math.hypot(real,imag)});
function record(v,ks,name){
  if(!v||typeof v!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==ks.length||ks.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!Object.hasOwn(d,'value')||!d.enumerable;}))throw new TypeError(name);
  return v;
}
function num(v,min,max,name){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(name);return v;}
function source(v){if(typeof v!=='string'||!v.trim())throw new TypeError('source required');return v;}
/** Ideal balanced floating ABC source, no loads, earth shunts or parallel paths.
 * Orient the loop from phaseFrom to phaseTo through the two exposed parts and PE.
 * Line elements include their explicitly supplied source-side series impedance. */
export function solveITSecondMetallicFault(raw){
  record(raw,['earthingSystem','sourceModel','phaseVoltageV','voltageSource','phaseFrom','phaseTo','loop'],'input');
  if(raw.earthingSystem!=='IT'||raw.sourceModel!=='ideal-floating-abc-series-only')throw new TypeError('unsupported topology');
  const from=phases.indexOf(raw.phaseFrom),to=phases.indexOf(raw.phaseTo);
  if(from<0||to<0||from===to)throw new TypeError('two distinct phases required');
  const u=num(raw.phaseVoltageV,1,1000,'phase voltage'),voltageSource=source(raw.voltageSource);
  record(raw.loop,keys,'loop');
  const loop=Object.fromEntries(keys.map(k=>{const z=record(raw.loop[k],['resistanceOhm','reactanceOhm','source'],k);return [k,{resistanceOhm:num(z.resistanceOhm,0,1e6,k+' R'),reactanceOhm:num(z.reactanceOhm,0,1e6,k+' X'),source:source(z.source)}];}));
  const e=[[u,0],[-u/2,-Math.sqrt(3)*u/2],[-u/2,Math.sqrt(3)*u/2]];
  const vr=e[from][0]-e[to][0],vi=e[from][1]-e[to][1];
  const r=keys.reduce((s,k)=>s+loop[k].resistanceOhm,0),x=keys.reduce((s,k)=>s+loop[k].reactanceOhm,0),z=Math.hypot(r,x);
  if(z<1e-9)throw new RangeError('singular or unsupported loop impedance');
  const ir=(vr*(r/z)+vi*(x/z))/z,ii=(vi*(r/z)-vr*(x/z))/z,mag2=ir*ir+ii*ii;
  const drops=keys.map(k=>{const a=loop[k].resistanceOhm,b=loop[k].reactanceOhm;return {element:k,voltageV:ph(ir*a-ii*b,ir*b+ii*a),activeW:mag2*a,reactiveVar:mag2*b};});
  const currents=phases.map((_,i)=>i===from?ph(ir,ii):i===to?ph(-ir,-ii):ph(0,0));
  const p=vr*ir+vi*ii,q=vi*ir-vr*ii;
  return {model:'it-second-metallic-series-rms',input:{earthingSystem:'IT',sourceModel:raw.sourceModel,phaseVoltageV:u,voltageSource,phaseFrom:raw.phaseFrom,phaseTo:raw.phaseTo,loop},drivingVoltageV:ph(vr,vi),loopImpedanceOhm:ph(r,x),loopCurrentA:ph(ir,ii),phaseCurrentsA:currents,elementDrops:drops,enclosureDifferenceV:drops[2].voltageV,balance:{kclResidualA:Math.hypot(currents.reduce((s,c)=>s+c.real,0),currents.reduce((s,c)=>s+c.imag,0)),kvlResidualV:Math.hypot(vr-drops.reduce((s,d)=>s+d.voltageV.real,0),vi-drops.reduce((s,d)=>s+d.voltageV.imag,0)),sourceActiveW:p,sourceReactiveVar:q,activeResidualW:p-drops.reduce((s,d)=>s+d.activeW,0),reactiveResidualVar:q-drops.reduce((s,d)=>s+d.reactiveVar,0)},earthVoltageEstablished:false,localTouchVoltageEstablished:false,protectiveClearingEstablished:false,regulatoryComplianceEstablished:false};
}
