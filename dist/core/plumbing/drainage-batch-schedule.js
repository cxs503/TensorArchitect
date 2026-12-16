/** WP-013: source-bound, per-pipe drainage schedule. No network discharge or approval claim. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,hashJSON,csv} from '../production-data.js';
import {inspectDrainageSegment} from '../project-tasks/gravity-drainage-production.js';
import {solveGravityDrainage} from './gravity-drainage.js';
const fields=['direction','geometrySource','demandM3s','demandSource','manningN','roughnessSource','maxFillRatio','fillLimitSource'];
const validSource=v=>typeof v==='string'&&v.trim().length>0&&v.length<=1400&&!/[\x00-\x1f\x7f]/.test(v);
const sourceFields=new Set(['geometrySource','demandSource','roughnessSource','fillLimitSource']);
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
function records(values,allowed,label,scope){
 if(!Array.isArray(values)||values.length>1800)throw new RangeError(label+' invalid rows');
 const m=new Map();
 for(const v of values){plain(v,allowed,label);const key=id(v.objectId,label+' objectId');if(!scope.has(key)||m.has(key))throw new RangeError(label+' unknown or duplicate pipe '+key);m.set(key,v);}
 return m;
}
function coverage(rows){
 return {expectedPipeObjects:rows.length,declaredGravity:rows.filter(r=>r.service==='gravity').length,excludedOther:rows.filter(r=>r.service==='other').length,unknownService:rows.filter(r=>r.service===null).length,calculated:rows.filter(r=>r.status==='solved'||r.status==='dry').length,capacityExceeded:rows.filter(r=>r.status==='capacity-exceeded').length,blocked:rows.filter(r=>!['excluded-other','solved','dry','capacity-exceeded'].includes(r.status)).length};
}
/** project must be the normalized current project; the async entry below checks its digest. */
export function assessDrainageBatch(project,services,conditions){
 const systems=new Map(project.bim.systems.map(s=>[s.id,s])),levels=new Map(project.levels.map(l=>[l.id,l]));
 // Unknown-system pipes remain visible; explicitly non-plumbing systems are outside this WP.
 const all=project.bim.elements.filter(e=>e.category==='pipe'&&e.phase!=='demolished');
 const pipes=all.filter(e=>!systems.has(e.systemId)||systems.get(e.systemId).discipline==='plumbing');
 const scope=new Map(pipes.map(e=>[e.id,e]));
 if(scope.size!==pipes.length||pipes.length>1800)throw new RangeError('invalid pipe scope');
 const declared=records(services,['objectId','kind','source'],'service',scope);
 if(!Array.isArray(conditions)||!conditions.length||conditions.length>12)throw new RangeError('one to twelve explicit conditions required');
 const seen=new Set(),outputs=[];
 for(const c of conditions){
  plain(c,['conditionId','conditionSource','records'],'condition');
  const conditionId=id(c.conditionId,'conditionId');
  if(seen.has(conditionId)||!validSource(c.conditionSource))throw new RangeError('duplicate or unsourced condition');
  seen.add(conditionId);
  const by=records(c.records,['objectId',...fields],'condition record',scope),rows=[];
  for(const e of pipes){
   const level=levels.get(e.levelId);if(!level)throw new RangeError('unknown pipe level');
   const d=declared.get(e.id),v=by.get(e.id),service=d&&['gravity','other'].includes(d.kind)&&validSource(d.source)?d.kind:null;
   const row={objectId:e.id,systemId:e.systemId??null,levelId:e.levelId,buildingId:level.buildingId,service,serviceSource:service?d.source:null,status:'blocked-service',issues:[],demandM3s:null,capacityM3s:null,depthM:null,velocityMs:null,fillRatio:null,flowResidualM3s:null,innerDiameterM:null,upstreamCenterM:null,downstreamCenterM:null,slope:null,runM:null,sourceInputs:v??null};
   if(service===null){row.issues.push('missing-or-invalid:service');rows.push(row);continue;}
   if(service==='other'){if(v)throw new RangeError('hydraulic record for explicitly excluded pipe '+e.id);row.status='excluded-other';rows.push(row);continue;}
   row.status='blocked-input';
   for(const f of fields){
    if(v?.[f]===null||v?.[f]===undefined||v?.[f]==='')row.issues.push('missing:'+f);
    else if(sourceFields.has(f)?!validSource(v[f]):f==='direction'?!['start-to-end','end-to-start'].includes(v[f]):!Number.isFinite(v[f]))row.issues.push('invalid:'+f);
   }
   if(Number.isFinite(v?.demandM3s)&&v.demandM3s>=0)row.demandM3s=v.demandM3s;
   let g=null;
   try{g=inspectDrainageSegment(project,e);}catch(err){if(!(err instanceof TypeError||err instanceof RangeError))throw err;row.issues.push('unsupported:geometry-or-system');}
   if(g){row.innerDiameterM=g.diameterM;row.runM=g.runM;
    if(['start-to-end','end-to-start'].includes(v?.direction)){const forward=v.direction==='start-to-end';row.upstreamCenterM=forward?g.start:g.end;row.downstreamCenterM=forward?g.end:g.start;row.slope=(forward?-g.deltaZM:g.deltaZM)/g.runM;if(!(row.slope>0))row.issues.push('invalid:downhill-direction');}
   }
   if(row.issues.length){rows.push(row);continue;}
   try{
    const a=solveGravityDrainage({diameterM:row.innerDiameterM,slope:row.slope,manningN:v.manningN,maxFillRatio:v.maxFillRatio,demandM3s:v.demandM3s,sources:{diameterM:v.geometrySource,slope:v.geometrySource+'; '+v.direction,manningN:v.roughnessSource,maxFillRatio:v.fillLimitSource,demandM3s:v.demandSource}});
    Object.assign(row,{status:a.status,capacityM3s:a.capacity.flowM3s,depthM:a.operating?.depthM??null,velocityMs:a.operating?.velocityMs??null,fillRatio:a.operating?.fillRatio??null,flowResidualM3s:a.flowResidualM3s});
   }catch(err){if(!(err instanceof TypeError||err instanceof RangeError))throw err;row.issues.push('invalid:solver-input:'+err.message);}
   rows.push(row);
  }
  outputs.push({conditionId,conditionSource:c.conditionSource,rows,coverage:coverage(rows),levels:project.levels.map(l=>({levelId:l.id,buildingId:l.buildingId,...coverage(rows.filter(r=>r.levelId===l.id))}))});
 }
 return {conditions:outputs,outsideScopePipeIds:all.filter(e=>!scope.has(e.id)).map(e=>e.id),engineeringApproved:false,readyForConstruction:false,limitations:['Per-pipe steady uniform circular Manning calculation only; no inferred service or network topology, no summation of serial pipe demands as building discharge, no junction/backwater/ventilation, fittings, actual downstream boundary, code or installation approval. Unknown-system pipes remain visible; known non-plumbing systems are outside scope.']};
}
export async function buildDrainageBatch(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','services','conditions'],'drainage batch');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==raw.expectedProjectSHA256)throw new RangeError('stale project');
 return {schema:'tensorarchitect.drainage-batch/1',association:{projectSHA256,inputSHA256:await hashJSON(raw)},...assessDrainageBatch(project,raw.services,raw.conditions)};
}
export function drainageBatchCSV(receipt){
 const prefix=['projectSHA256','inputSHA256','conditionId','conditionSource'];
 const head=['objectId','systemId','levelId','buildingId','service','serviceSource','status','issues','demandM3s','capacityM3s','depthM','velocityMs','fillRatio','flowResidualM3s','innerDiameterM','upstreamCenterM','downstreamCenterM','slope','runM'];
 const totals=['levelId','buildingId','expectedPipeObjects','declaredGravity','excludedOther','unknownService','calculated','capacityExceeded','blocked'];
 const p=c=>[receipt.association.projectSHA256,receipt.association.inputSHA256,c.conditionId,c.conditionSource].map(safe);
 const value=v=>safe(Array.isArray(v)?v.join(';'):v);
 return {pipeCSV:csv([[...prefix,...head],...receipt.conditions.flatMap(c=>c.rows.map(r=>[...p(c),...head.map(k=>value(r[k]))]))]),levelCSV:csv([[...prefix,...totals],...receipt.conditions.flatMap(c=>[...c.levels,{levelId:'ALL',buildingId:'ALL',...c.coverage}].map(r=>[...p(c),...totals.map(k=>value(r[k]))]))])};
}
export async function buildDrainageBatchSchedules(raw,receipt){
 checkJSON(receipt);const current=await buildDrainageBatch(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered drainage receipt');
 return {association:current.association,...drainageBatchCSV(current),engineeringApproved:false,readyForConstruction:false};
}
