/** Current reviewed floor topology -> existing BIM-bound coupled combinations.
 * No inferred joints, boundary conditions, surface loads or approval.
 */
import {checkJSON,plain,hashJSON} from '../production-data.js';
import {previewStructuralWorkflow} from '../project-structural-workflow.js';
import {verifyAndAuditFloorConnectivity} from './floor-connectivity-audit.js';
import {solveMultiSurfaceLoadCombinations} from './multi-surface-load-combinations.js';
import {runBimBoundMultiSurfaceWalls} from './bim-bound-multi-surface-walls.js';

const fail=m=>{throw new RangeError(m);};
const vector=(a,b,n)=>Array.isArray(a)&&Array.isArray(b)&&a.length===n&&b.length===n&&a.every((v,i)=>v===b[i]);
const point=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const source=v=>typeof v==='string'&&v.trim().length>0;
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function index(rows,label){
 if(!Array.isArray(rows)||!rows.length)fail('Missing '+label);
 const m=new Map();
 for(const row of rows){if(!row||!source(row.id)||m.has(row.id))fail('Duplicate or invalid '+label+' identity');m.set(row.id,row);}
 return m;
}

/** Pure topology gate; NOT authentication of a caller-supplied audit.
 * The public production entry below always recomputes the audit from workspace.
 * Exact coordinates and local axis hints are intentional, no tolerance-based merging.
 */
export function checkReviewedCoupledTopology(audit,request){
 if(audit.format!=='tensorarchitect-floor-connectivity-audit'||audit.schemaVersion!==1||
    audit.topologyReviewClear!==true||!Array.isArray(audit.issues)||audit.issues.length||
    !digest(audit.projectSHA256)||!Number.isSafeInteger(audit.sourceRevision))fail('Unresolved or invalid floor topology');
 if(request.format!=='tensorarchitect-multi-surface-load-combinations'||request.schemaVersion!==1)fail('Invalid coupled combination request');
 const nodes=index(audit.nodes,'reviewed node'),members=index(audit.members,'reviewed member'),cases=index(request.cases,'primitive case');
 if(nodes.size>80)fail('Existing coupled frame node capacity exceeded');
 for(const n of nodes.values())if(!point(n.position)||!Array.isArray(n.restraints)||n.restraints.length!==6||
    !n.restraints.every(v=>typeof v==='boolean')||!source(n.supportSource)||!source(n.connectionSource))fail('Explicit reviewed support and connection required at '+n.id);
 const objects=new Set();
 for(const m of members.values()){
  if(!source(m.objectId)||objects.has(m.objectId)||!nodes.has(m.from)||!nodes.has(m.to)||m.from===m.to||!point(m.localY))fail('Invalid reviewed member '+m.id);
  objects.add(m.objectId);
 }
 for(const c of cases.values()){
  const p=c.request,f=p?.model?.frame;
  if(!f||p.format!=='tensorarchitect-multi-surface-frame'||p.schemaVersion!==1||
     p.expectedSourceModelSHA256!==audit.projectSHA256||p.expectedSourceRevision!==audit.sourceRevision||
     f.sourceModelHash!==audit.projectSHA256||f.sourceRevision!==audit.sourceRevision)fail('Stale coupled frame source in '+c.id);
  const nn=index(f.nodes,'coupled node'),mm=index(f.members,'coupled member');
  if(nn.size!==nodes.size||mm.size!==members.size)fail('Coupled frame coverage differs from reviewed topology in '+c.id);
  for(const n of nodes.values()){
   const v=nn.get(n.id);
   if(!v||!vector(v.position,n.position,3)||!vector(v.restraints,n.restraints,6)||
      !vector(v.prescribed,[0,0,0,0,0,0],6))fail('Coupled node or support differs from review: '+n.id+' in '+c.id);
  }
  for(const m of members.values()){
   const v=mm.get(m.id);
   if(!v||v.objectId!==m.objectId||v.from!==m.from||v.to!==m.to||!vector(v.localY,m.localY,3))fail('Coupled member differs from review: '+m.id+' in '+c.id);
  }
 }
 return {sourceRevision:audit.sourceRevision,projectSHA256:audit.projectSHA256,reviewedNodes:nodes.size,
  reviewedMembers:members.size,primitiveCaseIds:[...cases.keys()],floors:audit.floors,
  nodeIds:[...nodes.keys()],objectIds:[...objects],topologyMatched:true,engineeringApproved:false};
}

/** Fresh reviewed BIM -> coupled load combinations -> existing full geometry binding.
 * Existing combination solver proves identical non-load input for every case.
 * Rebind and replay one solved combination with the existing BIM geometry checks;
 * require identical full calculation digest, not merely matching counts.
 * No result returned if any stage fails.
 */
export async function runReviewedFloorCoupled(workspace,review,request,geometrySources){
 checkJSON(review);checkJSON(request);checkJSON(geometrySources);
 plain(review,['objectIds','auditInput','expectedAuditSHA256'],'coupled floor review');
 plain(geometrySources,['plateSources','wallSources','footingSources'],'coupled geometry sources');
 if(!Array.isArray(review.objectIds)||!review.objectIds.length||new Set(review.objectIds).size!==review.objectIds.length)fail('Explicit unique frame object selection required');
 const preview=await previewStructuralWorkflow(workspace,{objectIds:review.objectIds});
 if(!preview.canApply||preview.candidates.length!==review.objectIds.length||
    review.objectIds.some(id=>!preview.candidates.some(c=>c.objectId===id)))fail('Selected frame objects not fully supported');
 const audit=await verifyAndAuditFloorConnectivity(preview,review.auditInput,preview.project.sha256);
 const auditSHA256=await hashJSON(audit);
 if(auditSHA256!==review.expectedAuditSHA256)fail('Stale reviewed topology digest');
 const topology=checkReviewedCoupledTopology(audit,request);
 const combinations=await solveMultiSurfaceLoadCombinations(request);
 if(combinations.sourceRevision!==audit.sourceRevision||combinations.sourceModelSHA256!==audit.projectSHA256||
    combinations.inputSHA256!==await hashJSON(request)||!combinations.results.length)fail('Coupled result source binding failed');
 const first=combinations.results[0];
 const geometry=await runBimBoundMultiSurfaceWalls({project:workspace.project,staticRequest:first.request,...geometrySources});
 if(geometry.projectSHA256!==audit.projectSHA256||geometry.sourceRevision!==audit.sourceRevision||
    geometry.modelSHA256!==first.request.expectedModelSHA256||
    await hashJSON(geometry.result)!==await hashJSON(first.result))fail('BIM geometry replay differs from coupled combination');
 return {format:'tensorarchitect-reviewed-floor-coupled-result',schemaVersion:1,projectId:audit.projectId,
  sourceRevision:audit.sourceRevision,projectSHA256:audit.projectSHA256,previewSHA256:audit.previewSHA256,
  auditSHA256,combinationInputSHA256:combinations.inputSHA256,combinationResultSHA256:await hashJSON(combinations),
  topology,audit,combinations,geometry,stageCalculated:true,wholeBuildingVerified:false,
  engineeringApproved:false,readyForConstruction:false,
  limitations:['Explicit reviewed frame joints and zero prescribed motion only; no automatic surface or footing ties.',
   'All combinations share one non-load model; first combined case separately replayed through current BIM geometry binding.',
   'The existing linear bending plate, membrane wall and full-contact footing restrictions remain. No stability, seismic, RC design or regulatory approval. Unrepresented objects remain in geometry.coverage.']};
}
