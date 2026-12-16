/** WP-013: editable, complete per-scenario fire-water review schedules.
 * Explicit outlet-to-level associations are not geometric or BIM verification. */
import {runFireWaterScenarios} from './fire-water-scenarios.js';
import {checkJSON,plain,id,text,rows,csv,validateFileNames} from '../production-data.js';
const safe=v=>typeof v==='string'&&(/^\s*[=+@-]|^[\t\r\n]/.test(v))?"'"+v:v;
const table=(name,columns,data)=>({name,mime:'text/csv',content:csv([columns,...data.map(r=>columns.map(k=>safe(r[k])))])});
export function buildFireWaterReviewSchedule(raw){
 checkJSON(raw);plain(raw,['fireInput','outletLevels'],'fire-water review');
 const result=runFireWaterScenarios(raw.fireInput);
 const known=new Set(result.outlets.map(o=>o.id)),levels=new Map();
 for(const a of rows(raw.outletLevels,'outlet level associations',119)){
  plain(a,['outletId','levelId','source'],'outlet level association');
  const outletId=id(a.outletId),levelId=id(a.levelId),source=text(a.source,'level association source');
  if(!known.has(outletId)||levels.has(outletId))throw new RangeError('unknown or duplicate outlet level association');
  levels.set(outletId,{levelId,source});
 }
 const outletRows=[],linkRows=[],scenarioRows=[],levelRows=[],untested=new Set(result.untestedOutletIds);
 for(const r of result.results){
  const scenarioId=r.scenario.id,h=r.hydraulic.results,selected=new Map(r.outletChecks.map(o=>[o.outletId,o]));
  const hydraulicState=!h.converged?'nonconverged':h.hydraulicallyAdmissible?'converged-admissible':'converged-inadmissible';
  const group=[];
  for(const o of result.outlets){
   const a=levels.get(o.id),v=selected.get(o.id),active=!!v;
   const row={scenarioId,outletId:o.id,nodeId:o.nodeId,levelId:a?.levelId??null,levelSource:a?.source??null,levelStatus:a?'declared':'missing',selection:active?'active':untested.has(o.id)?'never-tested':'inactive',hydraulicState:active?hydraulicState:'not-selected',flowM3S:active&&h.converged?v.flowM3S:null,pressurePa:active&&h.converged?v.pressurePa:null,minimumFlowM3S:active?o.minimumFlowM3S:null,minimumPressurePa:active?o.minimumPressurePa:null,flowStatus:v?.flowCheck?.status??null,pressureStatus:v?.pressureCheck?.status??null,limitSource:active?o.limitSource:null};
   group.push(row);outletRows.push(row);
  }
  for(const l of h.links)linkRows.push({scenarioId,linkId:l.id,from:l.from,to:l.to,kind:l.kind,hydraulicState,flowM3S:h.converged?l.flowM3S:null,headDropM:h.converged?l.headDropM:null,computedHeadLossM:h.converged?l.computedHeadLossM:null,energyResidualM:l.energyResidualM,pumpCurveAdmissible:l.pumpCurveAdmissible??null});
  const buckets=new Map();
  for(const o of group){const k=o.levelId;if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(o);}
  for(const [levelId,b] of buckets){
   const active=b.filter(o=>o.selection==='active'),computed=active.filter(o=>o.flowM3S!==null);
   levelRows.push({scenarioId,levelId,outletCount:b.length,activeCount:active.length,computedCount:computed.length,uncomputedCount:active.length-computed.length,neverTestedCount:b.filter(o=>o.selection==='never-tested').length,selectedOutletFlowM3S:active.length&&computed.length===active.length?computed.reduce((s,o)=>s+o.flowM3S,0):null,hydraulicState:active.length?hydraulicState:'not-selected',levelStatus:levelId===null?'missing':'declared'});
  }
  scenarioRows.push({scenarioId,durationS:r.scenario.durationS,source:r.scenario.source,hydraulicState,status:r.status,outletCount:group.length,activeCount:selected.size,computedCount:group.filter(o=>o.flowM3S!==null).length,missingLevelCount:group.filter(o=>!o.levelId).length,minimumDemandM3S:r.minimumDemandM3S,actualSupplyM3S:r.actualSupplyM3S,requiredSupplyM3S:r.requiredSupplyM3S,requiredVolumeM3:r.requiredVolumeM3,availableUsableVolumeM3:result.supply.availableUsableVolumeM3,supplyStatus:r.supplyCheck?.status??null,storageStatus:r.storageCheck?.status??null,minimumStorageStatus:r.minimumStorageCheck.status,globalContinuityResidualM3S:h.globalContinuityResidualM3S,energyResidualM:h.energyResidualM});
 }
 const files=[
 table('fire-scenarios.csv',['scenarioId','durationS','source','hydraulicState','status','outletCount','activeCount','computedCount','missingLevelCount','minimumDemandM3S','actualSupplyM3S','requiredSupplyM3S','requiredVolumeM3','availableUsableVolumeM3','supplyStatus','storageStatus','minimumStorageStatus','globalContinuityResidualM3S','energyResidualM'],scenarioRows),
 table('fire-outlets.csv',['scenarioId','outletId','nodeId','levelId','levelSource','levelStatus','selection','hydraulicState','flowM3S','pressurePa','minimumFlowM3S','minimumPressurePa','flowStatus','pressureStatus','limitSource'],outletRows),
 table('fire-links.csv',['scenarioId','linkId','from','to','kind','hydraulicState','flowM3S','headDropM','computedHeadLossM','energyResidualM','pumpCurveAdmissible'],linkRows),
 table('fire-levels.csv',['scenarioId','levelId','outletCount','activeCount','computedCount','uncomputedCount','neverTestedCount','selectedOutletFlowM3S','hydraulicState','levelStatus'],levelRows)];
 validateFileNames(files);
 const missingLevelOutletIds=result.outlets.filter(o=>!levels.has(o.id)).map(o=>o.id);
 return {schema:'tensorarchitect.fire-water-review-schedule/1',scenarioRows,outletRows,linkRows,levelRows,missingLevelOutletIds,untestedOutletIds:result.untestedOutletIds,governingFlowScenarioId:result.governingFlowScenarioId,governingVolumeScenarioId:result.governingVolumeScenarioId,maximumRequiredSupplyM3S:result.maximumRequiredSupplyM3S,maximumRequiredVolumeM3:result.maximumRequiredVolumeM3,status:result.status==='fail'?'fail':missingLevelOutletIds.length?'requires-review':result.status,files,result,sourceModelBound:false,engineeringApproved:false,readyForConstruction:false,limitations:[...result.limitations,'Declared outlet-level associations only; no physical BIM, route, device, fire strategy or drawing verification. Per-level flow is selected outlet discharge, not supply or a sum across alternative scenarios.']};
}
