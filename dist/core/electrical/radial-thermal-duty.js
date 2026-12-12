import {screenRadialTNSProtection} from './radial-tns-protection.js';
// Conservative piecewise-constant time envelope; never assume log interpolation.
const rec=(o,ks)=>{if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o))||Reflect.ownKeys(o).length!==ks.length||ks.some(k=>{const d=Object.getOwnPropertyDescriptor(o,k);return !d?.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit record required');};
const integer=(x,lo,hi)=>{if(!Number.isSafeInteger(x)||x<lo||x>hi)throw new RangeError('integer outside domain');return x;};
const source=s=>{if(typeof s!=='string'||!s.trim()||s.length>2000||/[\x00-\x1f]/.test(s))throw new TypeError('source required');};
function list(a,n){if(!Array.isArray(a)||Object.getPrototypeOf(a)!==Array.prototype||a.length!==n||Reflect.ownKeys(a).length!==n+1)throw new TypeError('complete array required');return Array.from({length:n},(_,i)=>{const d=Object.getOwnPropertyDescriptor(a,String(i));if(!d?.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('explicit array element required');return d.value;});}
function conductor(c){rec(c,['sectionMilliMM2','kMilli','maximumAdiabaticUS','source']);integer(c.sectionMilliMM2,1,1e8);integer(c.kMilli,1,1e8);integer(c.maximumAdiabaticUS,1,1e7);source(c.source);return c;}
export function screenRadialThermalDuty(raw){
  rec(raw,['network','conductors','rmsFactorPermille','rmsFactorSource']);integer(raw.rmsFactorPermille,1000,100000);source(raw.rmsFactorSource);
  const protection=screenRadialTNSProtection(raw.network),edges=new Map(raw.network.branches.map(b=>[b.id,b])),data=new Map();
  for(const x of list(raw.conductors,edges.size)){rec(x,['branchId','phase','pe']);if(!edges.has(x.branchId)||data.has(x.branchId))throw new TypeError('invalid conductor branch binding');data.set(x.branchId,{phase:conductor(x.phase),pe:conductor(x.pe)});}
  const byBranch=new Map([...edges.keys()].map(k=>[k,[]])),scenarios=[];
  for(const r of protection.results){
    if(!r.faultRange||r.clearing.status==='unknown-curve-coverage'){scenarios.push({nodeId:r.nodeId,status:'unresolved',governing:null});for(const k of r.pathIds)byBranch.get(k).push({nodeId:r.nodeId,status:'unresolved'});continue;}
    const {minMA,maxMA}=r.faultRange,points=edges.get(r.pathIds.at(-1)).device.points;
    const cuts=[...new Set([minMA,...points.map(p=>p.currentMA).filter(i=>i>minMA&&i<maxMA),maxMA])];
    let best=null,maxUS=0;
    function candidate(lo,hi){const anchor=points.findLast(p=>p.currentMA<=lo),t=anchor.maximumClearingUS,n=BigInt(hi)**2n*BigInt(t)*BigInt(raw.rmsFactorPermille)**2n;maxUS=Math.max(maxUS,t);if(!best||n>best.n)best={n,loMA:lo,hiMA:hi,anchorMA:anchor.currentMA,upperUS:t};}
    for(let i=0;i<cuts.length;i++){candidate(cuts[i],cuts[i]);if(i+1<cuts.length)candidate(cuts[i],cuts[i+1]);}
    const {n,...witness}=best,upperI2tA2S=Number(n)/1e18,governing={...witness,upperI2tA2S,exactNumerator:n.toString(),denominator:'1000000000000000000'};
    scenarios.push({nodeId:r.nodeId,status:r.status==='pass-given-bounds'?'bounded':'protection-not-demonstrated',governing,maximumClearingUS:maxUS});
    for(const k of r.pathIds){const pair=data.get(k),checks={};for(const role of ['phase','pe']){const c=pair[role],capacity=BigInt(c.sectionMilliMM2)**2n*BigInt(c.kMilli)**2n*1000000n,valid=maxUS<=c.maximumAdiabaticUS;checks[role]={status:!valid?'outside-adiabatic-duration':n<=capacity?'pass-given-bounds':'not-demonstrated',allowableI2tA2S:Number(capacity)/1e18,requiredSectionMM2:valid?Math.sqrt(upperI2tA2S)/(c.kMilli/1000):null,utilization:valid?Number(n)/Number(capacity):null};}byBranch.get(k).push({nodeId:r.nodeId,status:r.status,governing,checks});}
  }
  // A missing descendant fault blocks every conductor on its untested path.
  const incoming=new Map(raw.network.branches.map(b=>[b.to,b]));
  for(const nodeId of protection.missingNodes){for(let k=nodeId;incoming.has(k);){const e=incoming.get(k);byBranch.get(e.id).push({nodeId,status:'missing-scenario'});k=e.from;}}
  const branches=[...byBranch].map(([branchId,events])=>{const governing={};for(const role of ['phase','pe']){const valid=events.filter(e=>e.checks?.[role].utilization!=null);governing[role]=valid.reduce((a,b)=>!a||BigInt(b.governing.exactNumerator)>BigInt(a.governing.exactNumerator)?b:a,null)?.nodeId??null;}return {branchId,events,governingNodeByConductor:governing,status:events.length&&events.every(e=>e.status==='pass-given-bounds'&&['phase','pe'].every(k=>e.checks[k].status==='pass-given-bounds'))?'pass-given-bounds':'incomplete-or-not-demonstrated'};});
  const all=protection.allDeclaredNodeScenariosPassed&&branches.every(b=>b.status==='pass-given-bounds');
  return {model:'radial-tns-monotone-adiabatic-duty',input:structuredClone(raw),protection,scenarios,branches,status:all?'pass-given-bounds':'incomplete-or-not-demonstrated',allDeclaredChecksPassed:all,backupProtectionChecked:false,regulatoryComplianceEstablished:false,readyForConstruction:false};
}
