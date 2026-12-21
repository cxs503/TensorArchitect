/** Same-scene conditional running pump duty, dedicated electrical load and explicit alarm command.
 * Alternative scenarios are independent; no start, standby, motor feedback or statutory approval. */
import {solveTankPumpElectricDuty} from '../fire/tank-pump-electric-duty.js';
import {runMepSystemDesignTool} from '../mep-system-design.js';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const nonempty=v=>typeof v==='string'&&v.trim().length>0&&v.length<=2000;
function safeJSON(v,depth=0){
 if(depth>40)throw new TypeError('input nesting');
 if(v===null||typeof v==='boolean'||typeof v==='string'||typeof v==='number'&&Number.isFinite(v))return;
 if(!v||typeof v!=='object'||![Object.prototype,null,Array.prototype].includes(Object.getPrototypeOf(v)))throw new TypeError('plain JSON required');
 for(const k of Reflect.ownKeys(v)){if(Array.isArray(v)&&k==='length')continue;
  const d=Object.getOwnPropertyDescriptor(v,k);if(typeof k!=='string'||['__proto__','constructor','prototype'].includes(k)||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('unsafe input property');
  if(Array.isArray(v)&&(!/^(0|[1-9]\d*)$/.test(k)||Number(k)>=v.length))throw new TypeError('invalid array property');
  safeJSON(d.value,depth+1);
 }
 if(Array.isArray(v)&&Object.keys(v).length!==v.length)throw new TypeError('sparse input');
}
// A declared source-side bound is not a generator/UPS selection or installed-source proof.
// Keep the known load-only lower bound distinct from the supplied loss/auxiliary upper bound.
function emergencySourceBudget(s,duty,electrical){
 const b=s.emergencySupply,keys=['basis','sourceId','availableContinuousW','availableEnergyWh','additionalLossUpperBoundW','source','backgroundSource','lossSource'];
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==keys.length||keys.some(k=>!Object.hasOwn(b,k))||
    b.basis!=='full-event-constant-background-source-budget'||!id(b.sourceId)||
    ![b.availableContinuousW,b.availableEnergyWh,b.additionalLossUpperBoundW].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e18)||
    ![b.source,b.backgroundSource,b.lossSource].every(nonempty))throw new TypeError('explicit emergency source, constant background and additional loss bound required');
 if(!electrical||electrical.input.source.id!==b.sourceId||!duty?.peak||!duty.energy)throw new TypeError('same-scene electrical source and numeric pump duty required');
 const loads=electrical.input.circuits.flatMap(c=>c.loads);
 if(loads.some(l=>l.coincidentFactor!==1))throw new TypeError('emergency budget requires explicit simultaneous constant loads, no coincidence discount');
 const backgroundW=loads.filter(l=>l.id!==s.mapping.loadId).reduce((a,l)=>a+l.installedRealPowerW,0);
 const pumpW=duty.peak.totalRunningW,pumpWh=duty.energy.totalRunningWh,durationS=duty.drawdown.input.durationS;
 const lowerW=pumpW+backgroundW,upperW=lowerW+b.additionalLossUpperBoundW;
 if(Math.abs(lowerW-electrical.results.source.realPowerW)>1e-9*Math.max(1,lowerW))throw new RangeError('distribution real-power boundary mismatch');
 const fullDuration=duty.activeDurationS===durationS,lowerWh=fullDuration?pumpWh+backgroundW*durationS/3600:null,
  upperWh=lowerWh===null?null:lowerWh+b.additionalLossUpperBoundW*durationS/3600;
 const gate=(lo,hi,limit)=>lo===null?'unknown':lo>limit?'fail':hi<limit?'pass-given-inputs':'requires-review';
 const continuousPower=gate(lowerW,upperW,b.availableContinuousW),eventEnergy=gate(lowerWh,upperWh,b.availableEnergyWh);
 const status=[continuousPower,eventEnergy].includes('fail')?'fail':eventEnergy==='unknown'?'blocked':
  [continuousPower,eventEnergy].includes('requires-review')?'requires-review':'pass-given-inputs';
 return {basis:b.basis,sourceId:b.sourceId,source:b.source,backgroundSource:b.backgroundSource,lossSource:b.lossSource,durationS,activePumpDurationS:duty.activeDurationS,
  backgroundW,pumpW,pumpWh,additionalLossUpperBoundW:b.additionalLossUpperBoundW,lowerW,upperW,lowerWh,upperWh,
  availableContinuousW:b.availableContinuousW,availableEnergyWh:b.availableEnergyWh,continuousPower,eventEnergy,status,installedSourceVerified:false,startTransferChecked:false};
}
export function runFirePumpPowerHandoff(raw){
 safeJSON(raw);
 if(!raw||!id(raw.revisionId)||!Array.isArray(raw.scenes)||raw.scenes.length<1||raw.scenes.length>24)throw new TypeError('explicit revision and 1-24 scenes required');
 if(raw.scenes.some(s=>!s||!id(s.id))||new Set(raw.scenes.map(s=>s.id)).size!==raw.scenes.length)throw new TypeError('unique scene IDs required');
 const rows=raw.scenes.map(s=>{
  const issues=[];let duty=null,control=null,electrical=null,command=null,circuit=null;
  const mark=(component,reason)=>issues.push({component,reason});
  try{duty=solveTankPumpElectricDuty(s.duty);}catch(e){mark('pump-duty',String(e.message));}
  try{if(s.control?.scenarios?.length!==1||s.control.scenarios[0].id!==s.id)throw new TypeError('control scenario identity mismatch');
   control=runMepSystemDesignTool('fire.cause-effect',s.control);
  }catch(e){mark('control',String(e.message));}
  const m=s.mapping;
  const validMapping=m&&[m.outputId,m.runningState,m.circuitId,m.loadId].every(id)&&nonempty(m.source);
  if(!validMapping)mark('mapping','explicit output, running state, circuit, load and source required');
  if(validMapping&&control){
   const sc=control.results.scenarios[0],checks=sc.checks.filter(x=>x.outputId===m.outputId&&x.expectedState===m.runningState),actual=sc.outputs.find(x=>x.outputId===m.outputId);
   if(checks.length!==1||!actual)mark('control','exactly one explicit running expectation required');
   else command={state:actual.state,commanded:actual.commanded,delaySeconds:actual.delaySeconds,expectedMaxDelaySeconds:checks[0].maxDelaySeconds,status:actual.commanded&&!actual.conflict&&checks[0].status==='pass'&&control.status==='calculated'?'pass-given-inputs':'fail'};
  }
  if(validMapping&&duty?.peak&&Number.isFinite(duty.peak.totalRunningW)){
   try{
    const input=structuredClone(s.electrical),slots=input.circuits.flatMap(c=>c.loads.map(l=>({c,l}))).filter(x=>x.l.id===m.loadId);
    if(slots.length!==1||slots[0].c.id!==m.circuitId)throw new TypeError('unique dedicated load slot not found');
    const l=slots[0].l;
    if(l.installedRealPowerW!==0||l.coincidentFactor!==1||typeof l.powerFactor!=='number'||!Number.isFinite(l.powerFactor)||l.powerFactor<=0||l.powerFactor>1||!nonempty(l.source))throw new TypeError('zero placeholder, unity coincidence and explicit aggregate running PF/source required');
    l.installedRealPowerW=duty.peak.totalRunningW;
    electrical=runMepSystemDesignTool('electrical.distribution-tree',input);
    circuit=electrical.results.circuits.find(c=>c.id===m.circuitId)??null;
   }catch(e){mark('electrical',String(e.message));}
  }else if(validMapping)mark('electrical','verified numeric pump peak unavailable; no inferred load');
  let emergencySupply=null;
  const emergencyRequested=Object.hasOwn(s,'emergencySupply');
  if(emergencyRequested){try{emergencySupply=emergencySourceBudget(s,duty,electrical);}catch(e){mark('emergency-source',String(e.message));}}
  const statuses={pump:duty?.status??'unknown',control:command?.status??'unknown',electrical:electrical?.status??'unknown',...(emergencyRequested?{emergencySource:emergencySupply?.status??'unknown'}:{})};
  const failed=statuses.pump==='fail'||statuses.control==='fail'||statuses.electrical==='requires-correction'||statuses.emergencySource==='fail';
  const complete=!!(duty?.peak&&command&&circuit)&&issues.length===0&&(!emergencyRequested||emergencySupply&&emergencySupply.status!=='blocked');
  const status=failed?'fail':!complete?'blocked':statuses.pump==='pass-given-inputs'&&statuses.control==='pass-given-inputs'&&statuses.electrical==='calculated'&&(!emergencyRequested||statuses.emergencySource==='pass-given-inputs')?'pass-given-inputs':'requires-review';
  return {id:s.id,revisionId:raw.revisionId,mapping:m??null,status,complete,statuses,issues,command,peakRunningW:duty?.peak?.totalRunningW??null,runningEnergyWh:duty?.energy?.totalRunningWh??null,circuitCurrentA:circuit?.currentA??null,circuitReceivingVoltageV:circuit?.receivingVoltageV??null,duty,control,electrical,...(emergencyRequested?{emergencySupply}: {})};
 });
 return {revisionId:raw.revisionId,rows,coverage:{declared:rows.length,complete:rows.filter(r=>r.complete).length,passed:rows.filter(r=>r.status==='pass-given-inputs').length},status:rows.some(r=>r.status==='fail')?'fail':rows.some(r=>r.status==='blocked')?'blocked':rows.some(r=>r.status!=='pass-given-inputs')?'requires-review':'pass-given-inputs',modelDigestVerified:false,feedbackVerified:false,startAndStandbyChecked:false,protectionCoordinationChecked:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false,limitations:['Independent alternative scenes, no cross-scene sum.','Electrical load assumes requested steady running even if the command fails; no physical start or power-limited hydraulic coupling.','Explicit aggregate pump/auxiliary power factor, no manufacturer inference.','Revision label only, no BIM digest, actual feedback, fault calculation or professional acceptance.']};
}
export function firePumpPowerCSV(result){
 const emergency=result.rows.some(r=>Object.hasOwn(r,'emergencySupply')),extra=['emergencySourceId','emergencyStatus','sourcePeakLowerW','sourcePeakUpperW','eventEnergyLowerWh','eventEnergyUpperWh','availableContinuousW','availableEnergyWh','backgroundSource','lossSource','sourceEvidence'];
 const keys=['id','revisionId','status','complete','peakRunningW','runningEnergyWh','circuitCurrentA','circuitReceivingVoltageV','pump','control','electrical','issues',...(emergency?extra:[])];
 const csv=v=>{if(v===null||v===undefined)return '';if(typeof v==='number'||typeof v==='boolean')return String(v);
  let s=String(v);if(/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 return [keys.join(','),...result.rows.map(r=>[r.id,r.revisionId,r.status,r.complete,r.peakRunningW,r.runningEnergyWh,r.circuitCurrentA,r.circuitReceivingVoltageV,r.statuses.pump,r.statuses.control,r.statuses.electrical,r.issues.map(x=>x.component+': '+x.reason).join('; '),...(emergency?[r.emergencySupply?.sourceId,r.statuses.emergencySource??'not-requested',r.emergencySupply?.lowerW,r.emergencySupply?.upperW,r.emergencySupply?.lowerWh,r.emergencySupply?.upperWh,r.emergencySupply?.availableContinuousW,r.emergencySupply?.availableEnergyWh,r.emergencySupply?.backgroundSource,r.emergencySupply?.lossSource,r.emergencySupply?.source]:[])].map(csv).join(','))].join('\n')+'\n';
}
