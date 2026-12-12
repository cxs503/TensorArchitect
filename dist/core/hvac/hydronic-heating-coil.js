// Fixed-UA, single-phase counterflow sensible heating; not a manufacturer curve.
function fields(x, keys) {
  if (!x || ![Object.prototype,null].includes(Object.getPrototypeOf(x)) || Reflect.ownKeys(x).length !== keys.length || keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');})) throw new TypeError('explicit fields required');
}
function num(x,lo,hi) {if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi) throw new RangeError('outside supported domain');return x;}
function source(x) {if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x)) throw new TypeError('source required');}
export function solveHydronicHeatingCoil(raw) {
  fields(raw,['basis','air','water','uaWK','uaSource','targetAirC','targetSource']);
  if(raw.basis!=='counterflow-fixed-ua-sensible-heating') throw new TypeError('unsupported basis');
  const a=raw.air,w=raw.water;
  fields(a,['massFlowKgS','cpJKgK','inletC','source']);fields(w,['maxMassFlowKgS','cpJKgK','inletC','source']);
  const ca=num(a.massFlowKgS,1e-6,1000)*num(a.cpJKgK,500,2000),cp=num(w.cpJKgK,3000,5000),max=num(w.maxMassFlowKgS,0,1000);
  const ti=num(a.inletC,-40,60),tw=num(w.inletC,1,95),ua=num(raw.uaWK,0,1e8),target=num(raw.targetAirC,ti,95);
  if(tw<ti) throw new RangeError('heating inlet order required');[a.source,w.source,raw.uaSource,raw.targetSource].forEach(source);
  const demandW=ca*(target-ti),dt=tw-ti;
  function at(m){if(m===0||ua===0||dt===0)return {waterMassFlowKgS:m,heatW:0,airOutletC:ti,waterOutletC:m===0?null:tw};
    const cw=m*cp,cmin=Math.min(ca,cw),r=cmin/Math.max(ca,cw),ntu=ua/cmin;
    const f=ntu*(1-r),e=r===1?ntu/(1+ntu):(-Math.expm1(-f))/(1-r+r*(-Math.expm1(-f)));
    const q=e*cmin*dt;return {waterMassFlowKgS:m,heatW:q,airOutletC:ti+q/ca,waterOutletC:tw-q/cw};}
  const capacity=at(max),base={model:raw.basis,input:structuredClone(raw),demandW,capacity,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  if(demandW===0)return {...base,status:'off',solution:at(0),energyResidualW:0};
  if(capacity.heatW<demandW)return {...base,status:'capacity-insufficient',solution:null,energyResidualW:null};
  const tolerance=64*Number.EPSILON*Math.max(1,demandW,capacity.heatW);
  if(capacity.heatW-demandW<=tolerance)return {...base,status:'requires-review',solution:null,energyResidualW:null};
  let lo=0,hi=max;for(let i=0;i<100;i++){const m=lo+(hi-lo)/2;if(at(m).heatW>=demandW)hi=m;else lo=m;}
  const s=at(hi),airW=ca*(s.airOutletC-ti),waterW=hi*cp*(tw-s.waterOutletC),residual=airW-waterW;
  const balanced=[s.heatW,airW,waterW,residual].every(Number.isFinite)&&s.airOutletC>=ti&&s.airOutletC<=tw&&s.waterOutletC>=ti&&s.waterOutletC<=tw&&Math.abs(s.heatW-demandW)<=1e-10*Math.max(1,demandW)&&Math.abs(airW-s.heatW)<=1e-10*Math.max(1,s.heatW)&&Math.abs(waterW-s.heatW)<=1e-10*Math.max(1,s.heatW);
  if(balanced&&s.waterOutletC<1)return {...base,status:'water-temperature-outside-supported-domain',solution:null,energyResidualW:null};
  return {...base,status:balanced?'pass-given-inputs':'numerical-failure',solution:balanced?s:null,energyResidualW:balanced?residual:null};
}
