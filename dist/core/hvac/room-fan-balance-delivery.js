/** Same-model, one-condition balance trial. Supplied curves are alternative
 * fixed-speed settings of the SAME fan envelope, not unqualified substitutes.
 * Additional terminal K is a sourced adjustment capability, not installed geometry. */
import {checkJSON,plain,id,text,rows,finite,hashJSON} from '../production-data.js';
import {buildRoomFanServiceDelivery} from './room-fan-service-delivery.js';
import {solveFanSystemOperatingPoint} from './fan-system-operating-point.js';
const exact=(o,keys,l)=>{plain(o,keys,l);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(l+' missing fields');return o;};
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
export async function buildRoomFanBalanceDelivery(raw){
 checkJSON(raw);exact(raw,['roomServiceInput','targets','fanSettings'],'room fan balance');
 const original=await buildRoomFanServiceDelivery(raw.roomServiceInput),f=raw.roomServiceInput.fanInput;
 const targets=new Map(),rooms=new Map(original.results.roomRows.map(r=>[r.terminalId,r]));
 for(const x of rows(raw.targets,'terminal adjustment targets',300)){
  exact(x,['terminalId','targetFlowM3S','maximumFlowM3S','targetSource','maxAddedLossK','minAdjustmentFlowM3S','maxAdjustmentFlowM3S','adjustmentSource'],'terminal adjustment target');
  const k=id(x.terminalId),r=rooms.get(k);if(!r||targets.has(k))throw new RangeError('unknown or duplicate terminal target');
  const q=finite(x.targetFlowM3S,'target flow',1e-6,1000),max=finite(x.maximumFlowM3S,'maximum service flow',q,1000);
  if(q<r.effectiveRequiredFlowM3S)throw new RangeError('target below effective room demand');
  const min=finite(x.minAdjustmentFlowM3S,'adjustment minimum flow',0,1000);
  targets.set(k,{...x,terminalId:k,targetFlowM3S:q,maximumFlowM3S:max,targetSource:text(x.targetSource,'target source'),maxAddedLossK:finite(x.maxAddedLossK,'maximum added K',0,1e10),minAdjustmentFlowM3S:min,maxAdjustmentFlowM3S:finite(x.maxAdjustmentFlowM3S,'adjustment maximum flow',min,1000),adjustmentSource:text(x.adjustmentSource,'adjustment source')});
 }
 if(targets.size!==rooms.size)throw new RangeError('every served terminal requires explicit target and adjustment limits');
 const ducts=new Map(f.ducts.map(d=>[d.id,d])),flows=new Map(f.ducts.map(d=>[d.id,0])),paths=new Map();
 for(const t of f.terminals){
  const q=targets.get(t.id).targetFlowM3S,path=[];let k=t.ductId;
  while(k!==f.fan.objectId){const d=ducts.get(k);if(!d||path.includes(k))throw new RangeError('invalid path');path.push(k);flows.set(k,flows.get(k)+q);k=d.parentId;}
  paths.set(t.id,path);
 }
 const totalFlowM3S=[...targets.values()].reduce((s,t)=>s+t.targetFlowM3S,0);
 const designRows=f.terminals.map(t=>{
  const x=targets.get(t.id),q=x.targetFlowM3S;
  const ductLossPa=paths.get(t.id).reduce((s,k)=>s+ducts.get(k).lossK*flows.get(k)**2,0),terminalLossPa=t.lossK*q*q;
  return {...x,spaceId:rooms.get(t.id).spaceId,pathIds:paths.get(t.id),requiredFlowM3S:rooms.get(t.id).effectiveRequiredFlowM3S,ductLossPa,terminalLossPa,unadjustedPathLossPa:ductLossPa+terminalLossPa};
 });
 const requiredPressurePa=Math.max(...designRows.map(r=>r.unadjustedPathLossPa)),trials=[],seen=new Set();let selected=null;
 for(const setting of rows(raw.fanSettings,'fan settings',20)){
  exact(setting,['id','fanObjectId','curveSource','curve'],'fan setting');const key=id(setting.id);
  if(seen.has(key)||setting.fanObjectId!==f.fan.objectId)throw new RangeError('duplicate setting or different fan object');seen.add(key);
  const curveSource=text(setting.curveSource,'setting curve source');
  // Existing solver validates entire curve even if its unbalanced intersection is outside coverage.
  const validated=solveFanSystemOperatingPoint({basis:f.fan.basis,densityKgM3:f.fan.densityKgM3,densitySource:f.fan.densitySource,curveSource,curve:setting.curve,system:{offsetPa:0,resistancePaPerM6S2:original.results.fan.analysis.equivalentLossK,source:'existing unadjusted equivalent loss for curve validation'}});
  const curve=validated.input.curve,trial={settingId:key,fanObjectId:setting.fanObjectId,curveSource,curve,status:'not-demonstrated',targetFanPressurePa:null,shaftPowerW:null,adjustments:[],reasons:[]};
  trials.push(trial);
  if(totalFlowM3S<curve[0].flowM3S||totalFlowM3S>curve.at(-1).flowM3S){trial.reasons.push('target-outside-fan-curve');continue;}
  const hi=curve.findIndex(p=>p.flowM3S>=totalFlowM3S),b=curve[hi],a=curve[Math.max(0,hi-1)],fraction=hi===0?0:(totalFlowM3S-a.flowM3S)/(b.flowM3S-a.flowM3S);
  const pressure=hi===0?b.totalPressurePa:a.totalPressurePa+fraction*(b.totalPressurePa-a.totalPressurePa);
  trial.targetFanPressurePa=pressure;
  if(pressure<requiredPressurePa)trial.reasons.push('insufficient-fan-pressure');
  for(const r of designRows){
   const t=f.terminals.find(t=>t.id===r.terminalId),q=r.targetFlowM3S,addedLossPa=pressure-r.unadjustedPathLossPa,addedLossK=addedLossPa/q**2,combinedLossK=t.lossK+addedLossK;
   const min=Math.max(t.minFlowM3S,r.minAdjustmentFlowM3S),max=Math.min(t.maxFlowM3S,r.maxAdjustmentFlowM3S);
   const ok=addedLossK>=0&&addedLossK<=r.maxAddedLossK&&combinedLossK<=1e10&&q>=min&&q<=max;
   trial.adjustments.push({...r,addedLossPa,addedLossK,combinedLossK,minFlowM3S:min,maxFlowM3S:max,status:ok?'within-given-adjustment':'not-demonstrated'});
   if(!ok)trial.reasons.push('terminal-adjustment-or-range:'+r.terminalId);
  }
  for(const d of f.ducts)if(flows.get(d.id)<d.minFlowM3S||flows.get(d.id)>d.maxFlowM3S)trial.reasons.push('duct-flow-outside-range:'+d.id);
  if(trial.reasons.length)continue;
  const effective=structuredClone(raw.roomServiceInput);effective.fanInput.fan.curve=curve;effective.fanInput.fan.curveSource=curveSource;
  for(const t of effective.fanInput.terminals){const r=trial.adjustments.find(a=>a.terminalId===t.id);t.lossK=r.combinedLossK;t.minFlowM3S=r.minFlowM3S;t.maxFlowM3S=r.maxFlowM3S;t.source='Combined original terminal resistance and supplied adjustment; see balance input and trial';}
  const replay=await buildRoomFanServiceDelivery(effective),p=replay.results.fan.analysis.fan.operatingPoint;
  trial.replayInputSHA256=replay.results.association.inputSHA256;trial.replayStatus=replay.status;trial.shaftPowerW=p?.shaftPowerW??null;
  trial.actualRows=replay.results.roomRows.map(r=>{const t=targets.get(r.terminalId),actual=r.actualFlowM3S;return {terminalId:r.terminalId,actualFlowM3S:actual,targetFlowM3S:t.targetFlowM3S,maximumFlowM3S:t.maximumFlowM3S,relativeTargetError:actual===null?null:Math.abs(actual-t.targetFlowM3S)/t.targetFlowM3S,withinMaximum:actual!==null&&actual<=t.maximumFlowM3S};});
  if(replay.status!=='calculated'||!p||p.shaftPowerW===null||trial.actualRows.some(r=>r.relativeTargetError===null||r.relativeTargetError>1e-9||!r.withinMaximum)){trial.reasons.push('replay-service-target-or-maximum-not-demonstrated');continue;}
  trial.status='pass-given-inputs';
  if(!selected||trial.shaftPowerW<selected.trial.shaftPowerW)selected={trial,replay,effective};
 }
 if(!trials.length)throw new RangeError('at least one supplied fan setting required');
 const base=selected?.replay??original,issues=selected?[...base.issues]:[...base.issues,{id:'room-fan-balance',severity:'error',message:'No supplied fan setting and terminal adjustment demonstrates all declared targets; original result is diagnostic only.'}];
 const table={id:'room-fan-balance-adjustments',title:'Terminal balance design (declared setting only)',columns:[col('spaceId','Room'),col('terminalId','Terminal'),col('requiredFlowM3S','Required','m3/s'),col('targetFlowM3S','Target','m3/s'),col('maximumFlowM3S','Maximum','m3/s'),col('ductLossPa','Duct path loss','Pa'),col('terminalLossPa','Original terminal loss','Pa'),col('addedLossPa','Added loss','Pa'),col('addedLossK','Added resistance','Pa/(m3/s)^2'),col('adjustmentSource','Adjustment source'),col('targetSource','Target source')],rows:selected?.trial.adjustments??designRows};
 const comparison={id:'room-fan-balance-settings',title:'Finite supplied fan setting trials',columns:[col('settingId','Setting'),col('targetFanPressurePa','Target pressure','Pa'),col('shaftPowerW','Solved shaft power','W'),col('status','Status'),col('reasons','Reasons'),col('curveSource','Curve source')],rows:trials.map(t=>({...t,reasons:t.reasons.join('; ')}))};
 return {toolId:'hvac.room-fan-balance.bim',discipline:'hvac',version:'1.0.0',status:selected?'calculated':'requires-correction',results:{association:{...base.results.association,inputSHA256:await hashJSON(raw),originalInputSHA256:original.results.association.inputSHA256},original:original.results,selected: selected?{settingId:selected.trial.settingId,effectiveInput:selected.effective,delivery:selected.replay.results}:null,totalTargetFlowM3S:totalFlowM3S,minimumUnadjustedPressurePa:requiredPressurePa,designRows,trials,uncoveredSpaceIds:original.results.uncoveredSpaceIds},tables:[...base.tables,table,comparison],diagrams:base.diagrams,issues,limitations:[...base.limitations,'Single condition, finite supplied fixed-speed settings for same fan object, nonnegative added terminal resistance only. Minimum shaft power among demonstrated candidates, ties retain input order. Not manufacturer selection, electric power, installed damper geometry, control or comfort.'],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
