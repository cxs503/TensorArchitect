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

/** Editable schematic coordinates in drawing mm, not physical pipe routing.
 * The solver is replayed, never supplied as an unverified external result. */
import {exportProductionSheetDXF} from '../production-drawings.js';
export function buildFireWaterSystemDrawings(raw){
 checkJSON(raw);plain(raw,['reviewInput','layoutNodes'],'fire system drawing');
 const review=buildFireWaterReviewSchedule(raw.reviewInput);
 const known=new Set(raw.reviewInput.fireInput.network.nodes.map(n=>n.id)),positions=new Map();
 for(const p of rows(raw.layoutNodes,'schematic nodes',500)){
  plain(p,['nodeId','positionMm','source'],'schematic node');
  const nodeId=id(p.nodeId),source=text(p.source,'schematic position source');
  if(!known.has(nodeId)||positions.has(nodeId))throw new RangeError('unknown or duplicate schematic node');
  if(!Array.isArray(p.positionMm)||p.positionMm.length!==2||!p.positionMm.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e8))throw new TypeError('invalid schematic mm position');
  positions.set(nodeId,{nodeId,positionMm:[...p.positionMm],source});
 }
 const missingNodeIds=[...known].filter(k=>!positions.has(k)),drawings=[],register=[],files=[];
 const fmt=v=>v===null?'UNKNOWN':Number(v).toPrecision(7);
 for(const [i,s] of review.scenarioRows.entries()){
  const scenarioId=s.scenarioId,primitives=[],fileName='fire-system-'+(i+1)+'.dxf';
  const label=(value,at,layer='TEXT')=>primitives.push({type:'text',value,at,size:90,layer});
  for(const p of positions.values()){
   primitives.push({type:'circle',center:p.positionMm,radius:45,layer:'GEOMETRY'});
   label(p.nodeId,[p.positionMm[0]+60,p.positionMm[1]+60]);
  }
  let drawnLinkCount=0,blockedLinkCount=0;
  for(const l of review.linkRows.filter(v=>v.scenarioId===scenarioId)){
   const a=positions.get(l.from)?.positionMm??null,b=positions.get(l.to)?.positionMm??null;
   const status=!a||!b?'missing-node-position':a[0]===b[0]&&a[1]===b[1]?'coincident-node-position':'drawn-schematic';
   if(status==='drawn-schematic'){
    drawnLinkCount++;
    primitives.push({type:'line',a,b,layer:'SYSTEM'});
    label(l.linkId+' Q(m3/s)='+fmt(l.flowM3S),[(a[0]+b[0])/2,(a[1]+b[1])/2+120],l.flowM3S===null?'NOTE':'TEXT');
   }else blockedLinkCount++;
   register.push({scenarioId,fileName,linkId:l.linkId,from:l.from,to:l.to,drawingStatus:status,flowM3S:l.flowM3S,headDropM:l.headDropM,hydraulicState:l.hydraulicState,fromXmm:a?.[0]??null,fromYmm:a?.[1]??null,toXmm:b?.[0]??null,toYmm:b?.[1]??null});
  }
  for(const o of review.outletRows.filter(v=>v.scenarioId===scenarioId)){
   const p=positions.get(o.nodeId)?.positionMm;
   if(p)label(o.outletId+' '+o.selection+' Q(m3/s)='+fmt(o.flowM3S)+' P(Pa)='+fmt(o.pressurePa),[p[0]+60,p[1]-140],o.flowM3S===null?'NOTE':'TEXT');
  }
  const pts=[...positions.values()].map(p=>p.positionMm),x=pts.length?Math.min(...pts.map(p=>p[0])):0,y=pts.length?Math.max(...pts.map(p=>p[1]))+400:400;
  label('SCHEMATIC ONLY - '+scenarioId+' - '+s.hydraulicState,[x,y],'NOTE');
  label('NOT PHYSICAL ROUTING / NOT FOR CONSTRUCTION',[x,y+150],'NOTE');
  label('Drawn links '+drawnLinkCount+'; blocked '+blockedLinkCount+'; missing nodes '+missingNodeIds.length,[x,y+300],'NOTE');
  files.push({name:fileName,mime:'application/dxf',content:exportProductionSheetDXF({primitives})});
  drawings.push({scenarioId,fileName,drawnLinkCount,blockedLinkCount,missingNodeIds:[...missingNodeIds],drawingStatus:blockedLinkCount||missingNodeIds.length?'partial-schematic':'complete-declared-schematic',hydraulicState:s.hydraulicState,scenarioStatus:s.status});
 }
 files.push(table('fire-system-link-register.csv',['scenarioId','fileName','linkId','from','to','drawingStatus','flowM3S','headDropM','hydraulicState','fromXmm','fromYmm','toXmm','toYmm'],register));
 validateFileNames(files);
 return {schema:'tensorarchitect.fire-water-system-drawings/1',review,layoutNodes:[...positions.values()],missingNodeIds,drawings,register,files,status:review.status==='fail'?'fail':drawings.some(d=>d.drawingStatus==='partial-schematic')?'requires-review':review.status,sourceModelBound:false,physicalRoutingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Schematic drawing coordinates are explicit drawing millimetres, not physical pipe lengths, elevation or installed routes. Node associations are not BIM verification. Overlapping labels and independent CAD receiving require review.']};
}
