// Bounded, interval-mean cooling equipment performance. No extrapolation or service substitution.
import {calculateOperationalEnergy, normalizeOperationalEnergyInput} from '../operational-energy.js';

export const COOLING_PERFORMANCE_VERSION = '1.0.0';
function fail(path, message) { throw Object.assign(new TypeError(path + ': ' + message), {code:'invalid_input', path}); }
function object(x,path,keys) {
  if (!x || ![Object.prototype,null].includes(Object.getPrototypeOf(x))) fail(path,'expected a plain object');
  for (const k of Object.keys(x)) if (!keys.includes(k)) fail(path+'.'+k,'unknown field');
}
function text(x,path) { if(typeof x!=='string'||!x.trim()||x.length>500||/[\x00-\x1f]/.test(x)) fail(path,'explicit nonempty provenance or identifier required'); return x.trim(); }
function num(x,path,min,max) { if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max) fail(path,'outside finite supported range'); return x; }
function array(x,path,min,max) { if(!Array.isArray(x)||x.length<min||x.length>max||Array.from(x).some(y=>y===undefined)) fail(path,'invalid array length or missing entry'); return x; }
function ascending(x,path) { for(let i=1;i<x.length;i++) if(x[i]<=x[i-1]) fail(path,'strictly increasing values required'); }
function normalizeEquipment(e) {
  object(e,'equipment',['id','source','powerBoundary','partLoadFractions','temperatureRows']);
  const id=text(e.id,'equipment.id'),source=text(e.source,'equipment.source');
  if(e.powerBoundary!=='unit-running-electric-input') fail('equipment.powerBoundary','explicit running input boundary required');
  const fractions=array(e.partLoadFractions,'equipment.partLoadFractions',2,100).map((x,i)=>num(x,'fraction.'+i,1e-6,1));
  ascending(fractions,'equipment.partLoadFractions');
  if(fractions.at(-1)!==1) fail('equipment.partLoadFractions','last fraction must be 1');
  const rows=array(e.temperatureRows,'equipment.temperatureRows',2,100).map((v,i)=>{
    const p='temperatureRows.'+i; object(v,p,['ambientC','availableCoolingKW','cop']);
    return {ambientC:num(v.ambientC,p+'.ambientC',-100,100),availableCoolingKW:num(v.availableCoolingKW,p+'.availableCoolingKW',1e-6,1e9),
      cop:array(v.cop,p+'.cop',fractions.length,fractions.length).map((x,j)=>num(x,p+'.cop.'+j,1e-6,100))};
  });
  ascending(rows.map(v=>v.ambientC),'temperatureRows.ambientC');
  return {id,source,powerBoundary:e.powerBoundary,partLoadFractions:fractions,temperatureRows:rows};
}
function bracket(xs,x) {
  if(x<xs[0]||x>xs.at(-1)) return null;
  let i=xs.findIndex(v=>v>=x); if(i===0)return [0,0,0];
  return [i-1,i,(x-xs[i-1])/(xs[i]-xs[i-1])];
}
const lerp=(a,b,f)=>a+(b-a)*f;
function performance(e,demand,ambient) {
  const rows=e.temperatureRows,fs=e.partLoadFractions,b=bracket(rows.map(x=>x.ambientC),ambient);
  const unknown=(status,capacityKW=null,partLoadFraction=null)=>({status,capacityKW,partLoadFraction,effectiveCOP:null,deliveredCoolingKW:null,unmetCoolingKW:null,electricInputKW:null,rejectedHeatKW:null});
  if(!b) return unknown('temperature-not-covered');
  const [i,j,f]=b,capacityKW=lerp(rows[i].availableCoolingKW,rows[j].availableCoolingKW,f);
  const delivered=Math.min(demand,capacityKW),plr=delivered/capacityKW;
  const at=k=>lerp(rows[i].cop[k],rows[j].cop[k],f);
  if(demand===0) return {status:'off',capacityKW,partLoadFraction:0,effectiveCOP:null,deliveredCoolingKW:0,unmetCoolingKW:0,electricInputKW:0,rejectedHeatKW:0,accountingRatio:at(0)};
  const p=bracket(fs,plr);
  if(!p) return unknown('part-load-not-covered',capacityKW,plr);
  const [u,v,g]=p,cop=lerp(at(u),at(v),g),electricInputKW=delivered/cop;
  return {status:demand>capacityKW?'capacity-limited':'served',capacityKW,partLoadFraction:plr,effectiveCOP:cop,deliveredCoolingKW:delivered,unmetCoolingKW:demand-delivered,electricInputKW,rejectedHeatKW:delivered+electricInputKW,accountingRatio:cop};
}

/**
 * accounting is the existing operational-energy input, with coolingPerformanceRatio:null
 * on EVERY step as an explicit uncomputed placeholder. performanceSource describes the
 * existing heating/auxiliary assumptions, not an alternative cooling COP. conditions
 * match the exact ordered service intervals. The ledger is never called on unserved
 * or uncharacterized cooling; no annual savings can be obtained by dropping demand.
 */
export function accountCoolingPerformance({equipment, accounting, conditions, ...extra} = {}) {
  if(Object.keys(extra).length) fail('input','unknown fields');
  const e=normalizeEquipment(equipment);
  if(accounting?.systems?.cooling?.carrier!=='electricity') fail('accounting.systems.cooling','electric cooling only');
  const rawSteps=array(accounting.steps,'accounting.steps',1,20000);
  for(const [i,s] of rawSteps.entries()) if(s?.coolingPerformanceRatio!==null) fail('accounting.steps.'+i+'.coolingPerformanceRatio','explicit null placeholder required');
  // A strictly positive temporary ratio permits existing validation without changing
  // the common schema; never compute an energy result with this placeholder.
  const normalized=normalizeOperationalEnergyInput({...accounting,steps:rawSteps.map(s=>({...s,coolingPerformanceRatio:1}))});
  const cs=array(conditions,'conditions',normalized.steps.length,normalized.steps.length);
  const steps=normalized.steps.map((s,i)=>{
    const c=cs[i],path='conditions.'+i;
    object(c,path,['id','start','end','ambientC','source']);
    if(c.id!==s.id||c.start!==s.start||c.end!==s.end) fail(path,'exact service interval identity/order required');
    const ambientC=num(c.ambientC,path+'.ambientC',-100,100),source=text(c.source,path+'.source');
    const result=performance(e,s.coolingDemandKW,ambientC);
    return {id:s.id,start:s.start,end:s.end,ambientC,weatherSource:source,demandSource:s.source,requestedCoolingKW:s.coolingDemandKW,...result};
  });
  const allCoolingServed=steps.every(s=>s.status==='served'||s.status==='off');
  let ledger=null;
  if(allCoolingServed) {
    const input={...normalized,steps:normalized.steps.map((s,i)=>({...s,coolingPerformanceRatio:steps[i].accountingRatio,
      performanceSource:s.performanceSource+'; cooling equipment '+e.id+': '+e.source+'; ambient: '+steps[i].weatherSource+(steps[i].status==='off'?'; off: ratio is validation placeholder, zero cooling input':'')}))};
    ledger=calculateOperationalEnergy(input);
  }
  return {format:'tensorarchitect-cooling-performance-result',version:COOLING_PERFORMANCE_VERSION,
    scope:'single-electric-cooling-unit-explicit-interval-performance',equipment:e,
    allCoolingServed,status:allCoolingServed?'calculated':'requires-correction',steps,ledger,
    engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,
    limitations:['Explicit temperature and part-load effective COP table, linear/bilinear interpolation only; no extrapolation or cycling inference.',
      'Only running unit electric input is included. Standby and separately metered auxiliaries must be explicitly included in other ledger loads without double counting.',
      'Interval means, not substep control, humidity/comfort, equipment sizing, startup, defrost or actual manufacturer acceptance.',
      'Unserved or uncovered steps block the entire equal-service ledger; partial time coverage remains governed by the existing ledger.']};
}

/** Reuse exactly the same bounded interpolation without creating a second energy ledger. */
export function evaluateCoolingPerformancePoint({equipment, demandKW, ambientC, ...extra} = {}) {
  if(Object.keys(extra).length) fail('input','unknown fields');
  return performance(normalizeEquipment(equipment),num(demandKW,'demandKW',0,1e9),num(ambientC,'ambientC',-100,100));
}
