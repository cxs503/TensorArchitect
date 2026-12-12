// Constant-area storage and ideal point-orifice law with free atmospheric discharge.
// Orifice centre is the storage datum; no dead storage, tailwater or real spillway.
function record(x, keys) {
  if (!x || ![Object.prototype, null].includes(Object.getPrototypeOf(x)) || Reflect.ownKeys(x).length !== keys.length || keys.some(k => {
    const d = Object.getOwnPropertyDescriptor(x, k);
    return !d || !d.enumerable || !Object.hasOwn(d, 'value');
  })) throw new TypeError('invalid record');
}
function num(x, lo, hi) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < lo || x > hi) throw new RangeError('outside supported numeric domain');
  return x;
}
function source(x) {
  if (typeof x !== 'string' || !x.trim() || x.length > 2000 || /[\x00-\x1f]/.test(x)) throw new TypeError('explicit source required');
  return x;
}
// Stable -log(1-z)-z when z is near zero; all terms nonnegative.
function logRemainder(z) {
  if (z < .01) {
    let t = z*z, s = t/2;
    for (let n=3; n<=12; n++) { t *= z; s += t/n; }
    return s;
  }
  return -Math.log1p(-z)-z;
}
// Stable -log(1-z)-z-z²/2 for the small-z integrated outlet.
function logThird(z) {
  if (z < .01) {
    let t=z*z*z, s=t/3;
    for (let n=4; n<=12; n++) { t*=z; s+=t/n; }
    return s;
  }
  return logRemainder(z)-z*z/2;
}
// x=sqrt(h/hmax), u=Qin/Qcap, tau=Qcap*t/(2*Vmax).
// x=x0+(u-x0)*z; integrated tau=x0*z+u*(-log(1-z)-z).
// Integrate the outlet independently as ∫x dτ; avoid subtracting two
// large nearly equal storage volumes to obtain a small discharge.
function advance(x0, u, tau) {
  if (u === 0) {
    const active=Math.min(tau,x0);
    return {x:x0-active, dx:-active, integral:active*(x0-active/2), spillTau:0};
  }
  if (u === x0) return {x:x0, dx:0, integral:x0*tau, spillTau:0};
  const elapsed = z => x0*z + u*logRemainder(z);
  let lo=0, hi=1, active=tau, spillTau=0, full=false;
  if (u > 1) {
    hi = (1-x0)/(u-x0);
    const toFull = elapsed(hi);
    if (tau >= toFull) { active=toFull; spillTau=tau-toFull; full=true; }
  }
  if (!full) for (let i=0; i<80; i++) {
    const mid=(lo+hi)/2;
    if (elapsed(mid) < active) lo=mid; else hi=mid;
  }
  const z=full?hi:(lo+hi)/2, d=u-x0, dx=full?1-x0:d*z;
  let integral;
  if (d < 0) {
    // x=u+(x0-u)(1-z), all terms nonnegative.
    integral=u*active-u*d*z+d*d*z*(1-z/2);
  } else if (z < .99) {
    const r=logRemainder(z);
    integral=x0*x0*(z+r)+2*x0*d*r+d*d*logThird(z);
  } else {
    // Near equilibrium log(1-z) may be singular in floating point;
    // use the integrated elapsed time instead, with no small-z cancellation.
    integral=u*active-dx*(x0+dx/2);
  }
  return {x:full?1:Math.min(1,Math.max(0,x0+dx)),dx,integral:integral+spillTau,spillTau};
}
export function routeRainwaterOrificeStorage(raw) {
  record(raw, ['basis','surfaceAreaM2','maxHeadM','initialHeadM','orificeAreaM2','dischargeCoefficient','gravityMps2','geometrySource','outletSource','gravitySource','intervals']);
  if (raw.basis !== 'constant-area-free-orifice-ideal-overflow') throw new TypeError('unsupported boundary');
  const A=num(raw.surfaceAreaM2,.01,1e6), H=num(raw.maxHeadM,.01,100), h0=num(raw.initialHeadM,0,H), ao=num(raw.orificeAreaM2,1e-8,A), cd=num(raw.dischargeCoefficient,.001,1), g=num(raw.gravityMps2,1,30);
  const geometrySource=source(raw.geometrySource), outletSource=source(raw.outletSource), gravitySource=source(raw.gravitySource);
  const V=A*H, Q=cd*ao*Math.sqrt(2*g*H), scale=Q/(2*V);
  // These are numerical support bounds, not design or regulatory limits.
  if (Q<1e-9 || Q>1e6) throw new RangeError('unsupported full-head discharge');
  const a=raw.intervals;
  if (!Array.isArray(a)||Object.getPrototypeOf(a)!==Array.prototype||a.length<1||a.length>10000||Reflect.ownKeys(a).length!==a.length+1) throw new TypeError('invalid intervals');
  let x=Math.sqrt(h0/H), storage=A*h0, timeS=0, totalIn=0,totalOut=0,totalSpill=0,peakStorage=storage,overflowDurationS=0,maxNormalizedResidual=0;
  const intervals=Array.from({length:a.length},(_,i)=>{
    const d=Object.getOwnPropertyDescriptor(a,String(i));
    if (!d||!d.enumerable||!Object.hasOwn(d,'value')) throw new TypeError('invalid interval');
    const p=d.value; record(p,['durationS','inflowM3S','source']);
    const dt=num(p.durationS,.001,1e7), qi=num(p.inflowM3S,0,1e6), src=source(p.source), u=qi/Q, tau=scale*dt;
    if (u>1e6||tau<1e-15||tau>1e9) throw new RangeError('outside dimensionless support bounds');
    const next=advance(x,u,tau), endStorage=V*next.x**2;
    const spillS=next.spillTau/scale, spill=Math.max(0,(qi-Q)*spillS), input=qi*dt;
    const out=2*V*next.integral, deltaV=V*next.dx*(2*x+next.dx);
    const reference=Math.max(1,storage,endStorage,input,spill);
    const transportReference=Math.max(1,input,out,spill,Math.abs(deltaV));
    if (!Number.isFinite(out)||out < 0 || out > Q*dt+1e-10*transportReference) throw new RangeError('numerical outlet balance failure');
    const residual=storage+input-endStorage-out-spill;
    const transportResidual=input-deltaV-out-spill;
    maxNormalizedResidual=Math.max(maxNormalizedResidual,Math.abs(residual)/reference,Math.abs(transportResidual)/transportReference);
    const result={index:i,startS:timeS,endS:timeS+dt,source:src,inflowM3S:qi,initialHeadM:H*x*x,finalHeadM:H*next.x**2,initialStorageM3:storage,finalStorageM3:endStorage,inflowM3:input,outletM3:out,overflowM3:spill,overflowDurationS:spillS,initialOutletM3S:Q*x,finalOutletM3S:Q*next.x,massResidualM3:residual,transportResidualM3:transportResidual};
    x=next.x;storage=endStorage;timeS+=dt;totalIn+=input;totalOut+=out;totalSpill+=spill;overflowDurationS+=spillS;peakStorage=Math.max(peakStorage,storage);
    return result;
  });
  const residual=A*h0+totalIn-storage-totalOut-totalSpill;
  maxNormalizedResidual=Math.max(maxNormalizedResidual,Math.abs(residual)/Math.max(1,A*h0,totalIn,totalOut,totalSpill,storage));
  const conserved=maxNormalizedResidual<=1e-10;
  return {model:'constant-area-free-orifice-ideal-overflow',geometrySource,outletSource,gravitySource,capacityM3:V,fullHeadOutletM3S:Q,initialStorageM3:A*h0,finalStorageM3:storage,peakStorageM3:peakStorage,totalInflowM3:totalIn,totalOutletM3:totalOut,totalOverflowM3:totalSpill,overflowDurationS,massResidualM3:residual,maxNormalizedResidual,conserved,intervals,status:!conserved?'numerical-failure':totalSpill>0?'overflow':'no-overflow-given-inputs',engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
