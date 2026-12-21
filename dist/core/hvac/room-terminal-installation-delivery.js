/** WP-012: replay terminal installation reports from one opening/route input. */
import {checkJSON,plain,hashJSON,sha256,utf8,json,validateFileNames} from '../production-data.js';
import {buildRoomTerminalPipeRoute} from './room-terminal-pipe-route.js';
import {buildRoomTerminalWaterDuty} from './room-terminal-water-duty.js';
import {buildRoomTerminalPenetration} from './room-terminal-penetration.js';
import {buildRoomTerminalClearance} from './room-terminal-clearance.js';
import {buildRoomTerminalCondensateDuty} from './room-terminal-condensate-duty.js';
import {drainageBatchCSV} from '../plumbing/drainage-batch-schedule.js';
const prefix='room-coordination/terminal-installation/';
// Cross-report comparison is deliberately independent of geometric pass/fail.
// Preserve individual solver receipts as diagnostics, never promote a conflicting basis.
function reconcileInsulation(input,penetration,clearance){
 const byPipe=new Map();
 const add=(pipeId,section,reference,declared,confirmed,replayed)=>{
  if(typeof pipeId!=='string'||!pipeId.trim())return;
  const valid=typeof declared.insulationM==='number'&&Number.isFinite(declared.insulationM)&&declared.insulationM>=0&&declared.insulationM<=10&&typeof declared.insulationSource==='string'&&declared.insulationSource.trim().length>0;
  const record={section,reference,insulationM:valid?declared.insulationM:null,source:typeof declared.insulationSource==='string'?declared.insulationSource:null,confirmed:confirmed===true,replayed:replayed===true};
  if(!byPipe.has(pipeId))byPipe.set(pipeId,[]);byPipe.get(pipeId).push(record);
 };
 for(const v of input.penetration?.inventories??[]){
  const row=penetration?.rows.find(r=>r.spaceId===v.spaceId&&r.role===v.role);
  for(const c of Array.isArray(v.crossings)?v.crossings:[]){if(!c||typeof c!=='object')continue;const result=row?.crossings.find(r=>r.pipeId===c.pipeId&&r.slabId===c.slabId);add(c.pipeId,'penetration',{spaceId:v.spaceId,role:v.role,slabId:c.slabId??null},c,v.confirmed,result!==undefined&&result.status!=='blocked');}
 }
 for(const c of input.clearance?.checks??[]){
  const row=clearance?.rows.find(r=>r.checkId===c.checkId);
  for(const v of c.pipes)add(v.objectId,'clearance',{checkId:c.checkId},v,c.confirmed,row?.calculation!=null);
 }
 const rows=Array.from(byPipe,([pipeId,declarations])=>{
  const sections=[...new Set(declarations.map(d=>d.section))];
  const values=[...new Set(declarations.filter(d=>d.confirmed&&d.insulationM!==null).map(d=>d.insulationM))];
  const status=values.length>1?'conflicting-declarations':sections.length<2?'single-section-only':declarations.some(d=>!d.confirmed||!d.replayed||d.insulationM===null)?'incomplete-replay':'matching-replayed-declarations';
  return {pipeId,sections,status,declarations};
 }).sort((a,b)=>a.pipeId<b.pipeId?-1:a.pipeId>b.pipeId?1:0);
 return {units:'m',rows,coverage:{declaredPipes:rows.length,crossSectionPipes:rows.filter(r=>r.sections.length===2).length,matchingPipes:rows.filter(r=>r.status==='matching-replayed-declarations').length,conflictingPipes:rows.filter(r=>r.status==='conflicting-declarations').length,incompleteCrossSectionPipes:rows.filter(r=>r.status==='incomplete-replay').length},scope:'Exact equality of confirmed sourced declared insulation thickness on the same pipe; matching requires current replay in both sections, not geometric clearance or approval. No inferred zero or coverage beyond declarations.'};
}
export async function buildRoomTerminalInstallationDelivery(raw){
 checkJSON(raw);plain(raw,['routeInput','water','penetration','clearance','condensate'],'terminal installation input');
 const input=structuredClone(raw),routeInput=input.routeInput,openingInput=routeInput.openingInput;
 const route=await buildRoomTerminalPipeRoute(routeInput),association={...route.association,installationInputSHA256:await hashJSON(input)};
 const files=[],sections=[];let penetrationReport=null,clearanceReport=null;
 const add=(name,content,mime='application/json')=>files.push({name:prefix+name,content,mime});
 const addReport=(name,report,tables)=>{
  if(report.association.projectSHA256!==association.projectSHA256||report.association.inputSHA256!==association.inputSHA256||report.association.sourceRevision!==association.sourceRevision||report.association.conditionId!==association.conditionId||(report.association.routeInputSHA256!==undefined&&report.association.routeInputSHA256!==association.routeInputSHA256))throw new RangeError('mixed installation dependency');
  const names=[name+'.json'];add(names[0],report.calculationJSON);
  for(const [filename,content] of tables)if(content!==null){names.push(filename);add(filename,content,'text/csv');}
  const rowStatusCounts={};for(const row of report.rows??[])rowStatusCounts[row.status]=(rowStatusCounts[row.status]??0)+1;
  sections.push({section:name,status:'replayed-not-approved',coverage:report.coverage,rowStatusCounts,files:names.map(n=>prefix+n)});
 };
 const omitted=name=>sections.push({section:name,status:'not-requested',coverage:null,files:[]});
 add('input.json',json(input));addReport('pipe-route',route,[['pipe-route.csv',route.routeCSV]]);
 if(input.water!==undefined){plain(input.water,['pairs'],'installation water');const r=await buildRoomTerminalWaterDuty({routeInput,pairs:input.water.pairs});addReport('water',r,[['water.csv',r.waterCSV]]);}else omitted('water');
 if(input.penetration!==undefined){plain(input.penetration,['inventories'],'installation penetration');const r=await buildRoomTerminalPenetration({routeInput,inventories:input.penetration.inventories});penetrationReport=r;addReport('penetration',r,[['penetration.csv',r.penetrationCSV]]);}else omitted('penetration');
 if(input.clearance!==undefined){plain(input.clearance,['checks'],'installation clearance');const r=await buildRoomTerminalClearance({routeInput,checks:input.clearance.checks});clearanceReport=r;addReport('clearance',r,[['clearance.csv',r.clearanceCSV]]);}else omitted('clearance');
 if(input.condensate!==undefined){
  plain(input.condensate,['densityKgM3','densitySource','topology','bindings','backgroundInflows','hydraulics'],'installation condensate');
  const r=await buildRoomTerminalCondensateDuty({openingInput,...input.condensate});
  // Do not mistake a solved terminal demand for complete hydraulic coverage.
  // Keep all plumbing-pipe rows from the existing batch, including unknown service.
  const batch=r.drainage?.batch??null;
  const tables=batch?drainageBatchCSV({association:{projectSHA256:r.association.projectSHA256,inputSHA256:r.association.condensateInputSHA256},...batch}):null;
  addReport('condensate',r,[['condensate-terminal.csv',r.terminalCSV],['condensate-nodes.csv',r.nodeCSV],['condensate-pipes.csv',tables?.pipeCSV??null],['condensate-levels.csv',tables?.levelCSV??null]]);
  sections.at(-1).hydraulicCoverage=batch?batch.conditions.map(c=>({conditionId:c.conditionId,coverage:c.coverage,unknownServicePipeIds:c.rows.filter(v=>v.service===null).map(v=>v.objectId),blockedPipeIds:c.rows.filter(v=>!['excluded-other','solved','dry','capacity-exceeded'].includes(v.status)).map(v=>v.objectId),capacityExceededPipeIds:c.rows.filter(v=>v.status==='capacity-exceeded').map(v=>v.objectId)})):null;
 }else omitted('condensate');
 const insulationReconciliation=reconcileInsulation(input,penetrationReport,clearanceReport);
 for(const section of sections){
  if(!['penetration','clearance'].includes(section.section)||section.status==='not-requested')continue;
  const relevant=insulationReconciliation.rows.filter(r=>r.sections.includes(section.section));
  section.conflictingInsulationPipeIds=relevant.filter(r=>r.status==='conflicting-declarations').map(r=>r.pipeId);
  section.incompleteInsulationPipeIds=relevant.filter(r=>r.status==='incomplete-replay').map(r=>r.pipeId);
  if(section.conflictingInsulationPipeIds.length)section.status='replayed-with-conflicting-basis';
  else if(section.incompleteInsulationPipeIds.length)section.status='replayed-with-incomplete-basis';
 }
 // Individual geometry and drainage solvers do not establish exclusive system ownership.
 // Reconcile explicit declarations even if a route is stale or its demand is blocked.
 const drainIds=new Set((Array.isArray(input.condensate?.topology?.pipes)?input.condensate.topology.pipes:[]).map(p=>p?.objectId));
 const serviceConflicts=routeInput.routes.flatMap(r=>r.segments.filter(s=>drainIds.has(s.objectId)).map(s=>({pipeId:s.objectId,spaceId:r.spaceId,role:r.role,routeStatus:route.rows.find(v=>v.spaceId===r.spaceId&&v.role===r.role)?.status??null}))).sort((a,b)=>a.pipeId<b.pipeId?-1:a.pipeId>b.pipeId?1:0);
 const serviceReconciliation={conflictingPipeIds:serviceConflicts.map(r=>r.pipeId),rows:serviceConflicts,scope:'Explicit thermal route and gravity topology declarations only; overlap blocks combined service/installation decisions, even if both independent calculations replay. No inference from names or geometry; individual reports are diagnostics, not approval.'};
 for(const section of sections){
  if(section.status==='not-requested')continue;
  // Penetration inventories replay all routes, including no declared crossing.
  // Clearance has both route summaries and explicit selected check rows.
  section.conflictingServicePipeIds=serviceConflicts.filter(r=>section.section!=='water'||r.role.startsWith('heating-')).map(r=>r.pipeId);
  if(section.section==='clearance')section.conflictingServiceCheckIds=clearanceReport.rows.filter(c=>c.pipeIds.some(id=>section.conflictingServicePipeIds.includes(id))).map(c=>c.checkId);
  if(section.conflictingServicePipeIds.length)section.status='replayed-with-conflicting-service';
 }
 const manifest={schema:'tensorarchitect.room-terminal-installation-delivery/1',association,sections,insulationReconciliation,serviceReconciliation,files:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)}))),engineeringApproved:false,readyForConstruction:false,limitations:['Specialist candidate reports only; replayed means executed, not passed. Inspect individual results and unrequested sections. Insulation reconciliation is limited to declared thickness and current replay; conflicting or incomplete cross-section bases must not be used for installation decisions. Conflicting thermal/gravity service declarations prohibit combined installation decisions. Individual reports remain diagnostic. No full coverage, electrical integration, approved quantities, drawings or construction acceptance.']};
 add('index.json',json(manifest));validateFileNames(files);return {manifest,files};
}
export async function verifyRoomTerminalInstallationDelivery(raw,receipt){const current=await buildRoomTerminalInstallationDelivery(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered installation delivery');return current;}
