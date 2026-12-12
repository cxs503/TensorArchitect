import {solveClosedExpansionVessel} from './closed-expansion-vessel.js';
import {solveClosedLoopPressureEnvelope} from './closed-loop-pressure-envelope.js';

// Fixed selected vessel, same closed liquid inventory, same physical datum.
// The tank connection is assumed lossless, at the same elevation and with
// no branch flow at each steady state. No transient or pump curve prediction.
function fields(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function number(v,lo,hi){if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)throw new RangeError('outside supported domain');return v;}
function source(v){if(typeof v!=='string'||!v.trim()||v.length>2000||/[\x00-\x1f]/.test(v))throw new TypeError('source required');}
const combinations=['cold:specified-flow','cold:pump-off','hot:specified-flow','hot:pump-off'];
export function solveVesselLoopCoupling(x){
  fields(x,['basis','vesselInput','loop','connection','gravityMS2','cases']);
  if(x.basis!=='uniform-liquid-vessel-at-loop-reference')throw new TypeError('unsupported basis');
  fields(x.loop,['basis','nodes','edges']);
  fields(x.connection,['nodeId','basis','source']);
  if(x.connection.basis!=='same-elevation-lossless-zero-branch-flow')throw new TypeError('unsupported vessel connection');
  source(x.connection.source);
  const g=number(x.gravityMS2,5,15);
  const vessel=solveClosedExpansionVessel(x.vesselInput);
  const density={cold:number(vessel.input.liquid.coldDensityKgM3,500,1500),hot:number(vessel.input.liquid.hotDensityKgM3,500,1500)};
  const pressure={cold:vessel.input.gas.coldAbsPa,hot:vessel.hotAbsPa};
  if(!Array.isArray(x.cases)||Object.getPrototypeOf(x.cases)!==Array.prototype||x.cases.length!==4||Reflect.ownKeys(x.cases).length!==5)throw new TypeError('exactly four dense cases required');
  const seen=new Set(),vapourByState=new Map();
  const cases=Array.from({length:4},(_,i)=>{
    const d=Object.getOwnPropertyDescriptor(x.cases,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('dense data required');
    const c=d.value;fields(c,['thermalState','mode','massFlowKgS','vapourPressurePa','vapourMarginPa','pumpAvailableHeadM','source']);
    if(!['cold','hot'].includes(c.thermalState)||!['specified-flow','pump-off'].includes(c.mode))throw new TypeError('unsupported case');
    const key=c.thermalState+':'+c.mode;if(seen.has(key))throw new TypeError('duplicate case');seen.add(key);source(c.source);
    const m=number(c.massFlowKgS,0,100),head=number(c.pumpAvailableHeadM,0,2000);number(c.vapourPressurePa,0,1e8);number(c.vapourMarginPa,0,1e8);
    if(vapourByState.has(c.thermalState)&&vapourByState.get(c.thermalState)!==c.vapourPressurePa)throw new RangeError('conflicting vapour pressure within thermal state');
    vapourByState.set(c.thermalState,c.vapourPressurePa);
    if(c.mode==='pump-off'?(m!==0||head!==0):!(m>0&&(m/density[c.thermalState])**2>0))throw new RangeError('inconsistent flow mode');
    return {key,c};
  });
  // Even if the hot pressure is physically unavailable, validate the cold
  // topology and retain cold diagnostics. Never invent a hot pressure.
  const evaluated=cases.filter(({c})=>Number.isFinite(pressure[c.thermalState])&&pressure[c.thermalState]>=1&&pressure[c.thermalState]<=1e8);
  const loop=solveClosedLoopPressureEnvelope({...x.loop,referenceNodeId:x.connection.nodeId,cases:evaluated.map(({key,c})=>({id:key,mode:c.mode,massFlowKgS:c.massFlowKgS,densityKgM3:density[c.thermalState],gravityMS2:g,referenceAbsolutePressurePa:pressure[c.thermalState],vapourPressurePa:c.vapourPressurePa,vapourMarginPa:c.vapourMarginPa,pumpAvailableHeadM:c.pumpAvailableHeadM,source:c.source}))});
  const byId=new Map(loop.cases.map(c=>[c.caseId,c]));
  const results=combinations.map(key=>{
    const {c}=cases.find(row=>row.key===key);const result=byId.get(key);
    return {caseId:key,thermalState:c.thermalState,mode:c.mode,densityKgM3:density[c.thermalState],referenceAbsolutePressurePa:pressure[c.thermalState],status:result?.status??'blocked-unavailable-reference-pressure',pressureResult:result??null};
  });
  const statuses=[vessel.status,...results.map(r=>r.status)];
  const status=statuses.includes('numerical-failure')?'numerical-failure':statuses.includes('fail')||statuses.includes('blocked-unavailable-reference-pressure')?'fail':statuses.includes('requires-review')?'requires-review':'pass-given-inputs';
  return {model:x.basis,input:structuredClone(x),vessel,loop,cases:results,status,serviceComplete:status==='pass-given-inputs',sourceEvidenceVerified:false,operatingPointVerified:false,npshChecked:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
