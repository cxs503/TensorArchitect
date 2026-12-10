/** Circular gravity pipe, steady uniform free-surface Manning flow (SI). */
export const GRAVITY_DRAINAGE_VERSION = '1.0.0';
const limits = Object.freeze({diameterM:[0.001,100], slope:[1e-8,1], manningN:[0.001,1], maxFillRatio:[1e-4,0.9], demandM3s:[0,1e6]});
const keys = Object.keys(limits);
function record(value, allowed, label) {
  if (!value || ![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw new TypeError(`${label}: plain object required`);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== allowed.length || allowed.some(k => !Object.hasOwn(descriptors,k) || !Object.hasOwn(descriptors[k],'value'))) throw new TypeError(`${label}: exact data fields required`);
  return Object.fromEntries(allowed.map(k => [k,descriptors[k].value]));
}
function normalize(raw) {
  const v = record(raw,[...keys,'sources'],'input');
  const sources = record(v.sources,keys,'sources');
  for (const k of keys) {
    const [lo,hi] = limits[k];
    if (!Number.isFinite(v[k]) || v[k]<lo || v[k]>hi) throw new RangeError(`${k}: supported numerical range [${lo}, ${hi}]`);
    if (typeof sources[k]!=='string' || !sources[k].trim() || sources[k].length>2000) throw new TypeError(`${k}: explicit source required`);
  }
  return {...v,sources};
}
function segment(theta) {
  // Avoid cancellation in theta-sin(theta) at very shallow depths.
  if (theta<0.1) { const t2=theta*theta; return theta*t2*(1/6-t2/120+t2*t2/5040-t2*t2*t2/362880); }
  return theta-Math.sin(theta);
}
function section(input, fillRatio) {
  const {diameterM:d,slope,manningN:n}=input;
  if (fillRatio===0) return {fillRatio,depthM:0,areaM2:0,wettedPerimeterM:0,hydraulicRadiusM:0,velocityMs:0,flowM3s:0};
  const theta=4*Math.asin(Math.sqrt(fillRatio));
  const areaM2=d*d/8*segment(theta), wettedPerimeterM=d*theta/2;
  const hydraulicRadiusM=areaM2/wettedPerimeterM;
  const velocityMs=hydraulicRadiusM**(2/3)*Math.sqrt(slope)/n;
  return {fillRatio,depthM:d*fillRatio,areaM2,wettedPerimeterM,hydraulicRadiusM,velocityMs,flowM3s:areaM2*velocityMs};
}
/** Solve only the increasing-discharge branch, never pressurized or backwater flow. */
export function solveGravityDrainage(raw) {
  const input=normalize(raw), {demandM3s:q,maxFillRatio}=input;
  const capacity=section(input,maxFillRatio);
  const base={version:GRAVITY_DRAINAGE_VERSION,method:'steady-uniform-circular-manning',input,capacity,engineeringApproval:false,limitations:['No backwater, surcharge, transient, air/vent, junction losses, minimum velocity or regulatory compliance checks.','Caller supplies source-bound demand, slope, roughness and allowable fill; numerical limits are not code criteria.']};
  if (q>capacity.flowM3s) return {...base,status:'capacity-exceeded',operating:null,flowResidualM3s:null};
  if (q===0) return {...base,status:'dry',operating:section(input,0),flowResidualM3s:0};
  if (q<capacity.flowM3s*1e-12) throw new RangeError('demandM3s: positive demand below supported relative resolution');
  let lo=0,hi=maxFillRatio, operating=capacity;
  if (q!==capacity.flowM3s) {
    for (let i=0;i<100;i++) {
      operating=section(input,(lo+hi)/2);
      if (Math.abs(operating.flowM3s-q)<=q*1e-11) break;
      if (operating.flowM3s<q) lo=operating.fillRatio; else hi=operating.fillRatio;
    }
  }
  const flowResidualM3s=operating.flowM3s-q;
  const status=Math.abs(flowResidualM3s)<=q*1e-8?'solved':'not-converged';
  return {...base,status,operating,flowResidualM3s};
}
