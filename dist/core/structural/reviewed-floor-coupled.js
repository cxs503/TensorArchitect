/** Current reviewed floor topology -> existing BIM-bound coupled combinations.
 * No inferred joints, boundary conditions, surface loads or approval.
 */
import {checkJSON,plain,hashJSON} from '../production-data.js';
import {mapReviewedCoupledFrameTopology} from './reviewed-coupled-input.js';
import {previewStructuralWorkflow} from '../project-structural-workflow.js';
import {verifyAndAuditFloorConnectivity,buildFloorConnectionReceiving} from './floor-connectivity-audit.js';
import {reviewCoupledJointBalance} from './coupled-joint-balance.js';
import {solveMultiSurfaceLoadCombinations} from './multi-surface-load-combinations.js';
import {runBimBoundMultiSurfaceWalls} from './bim-bound-multi-surface-walls.js';
import {replayRcMultiSurfaceFrame,rcMultiSurfaceActionsCSV} from '../structural-detailing/rc-multi-surface-frame-replay.js';
import {selectRcMultiSurfaceHoops,rcMultiSurfaceHoopCSV} from '../structural-detailing/rc-multi-surface-hoop-candidate.js';

import {coupledStaticNodeLimit} from '../structural-frame3d.js';
const fail=m=>{throw new RangeError(m);};
// Validate the caller's JSON before cloning; capture all inputs synchronously
// so an edit during an await cannot change the model or its provenance.
const snapshot=value=>structuredClone(checkJSON(value));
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
 const staticSolver=request.cases[0].request?.model?.staticSolver;
 if(nodes.size>coupledStaticNodeLimit(staticSolver))fail('Existing coupled frame node capacity exceeded');
 for(const c of cases.values())if(c.request?.model?.staticSolver!==staticSolver)
   fail('All primitive cases must use the same static solver');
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
/** Reuse the established endpoint-to-member receiving audit before coupling.
 * Interior connections require a reviewed, subdivided topology; this entry
 * cannot infer a rigid joint or silently solve an unsplit member. */
export async function verifyReviewedCoupledAudit(preview,auditInput,expectedAuditSHA256){
 preview=snapshot(preview);auditInput=snapshot(auditInput);
 const audit=await verifyAndAuditFloorConnectivity(preview,auditInput,preview.project.sha256);
 const auditSHA256=await hashJSON(audit);
 if(auditSHA256!==expectedAuditSHA256)fail('Stale reviewed topology digest');
 const receiving=await buildFloorConnectionReceiving(preview,auditInput,preview.project.sha256);
 if(receiving.interiorContacts.length){
  const c=receiving.interiorContacts[0];
  fail('Unresolved interior contact: '+c.nodeId+' -> '+c.targetObjectId+' ('+c.targetLevelId+') at '+c.stationM+' m; explicit subdivision required');
 }
 if(receiving.unresolvedDofs.length)fail('Explicit free or restrained DOFs required at '+receiving.unresolvedDofs[0].nodeId);
 return {audit,auditSHA256};
}

async function freshReviewedAudit(workspace,review){
 if(!Array.isArray(review.objectIds)||!review.objectIds.length||new Set(review.objectIds).size!==review.objectIds.length)fail('Explicit unique frame object selection required');
 const preview=await previewStructuralWorkflow(workspace,{objectIds:review.objectIds});
 if(!preview.canApply||preview.candidates.length!==review.objectIds.length||
    review.objectIds.some(id=>!preview.candidates.some(c=>c.objectId===id)))fail('Selected frame objects not fully supported');
 return verifyReviewedCoupledAudit(preview,review.auditInput,review.expectedAuditSHA256);
}

async function finishReviewedCoupled(workspace,audit,auditSHA256,request,geometrySources){
 checkJSON(request);checkJSON(geometrySources);
 plain(geometrySources,['plateSources','wallSources','footingSources'],'coupled geometry sources');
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
  topology,audit,combinations,geometry,jointBalanceCases:combinations.results.map(c=>({combinationId:c.id,...reviewCoupledJointBalance(c.request,c.result)})),stageCalculated:true,wholeBuildingVerified:false,
  engineeringApproved:false,readyForConstruction:false,
  limitations:['Explicit reviewed frame joints and zero prescribed motion only; no automatic surface or footing ties.',
   'All combinations share one non-load model; first combined case separately replayed through current BIM geometry binding.',
   'The existing linear bending plate, membrane wall and full-contact footing restrictions remain. No stability, seismic, RC design or regulatory approval. Unrepresented objects remain in geometry.coverage.']};
}

/** Existing full-request API, unchanged input and result contract. */
export async function runReviewedFloorCoupled(workspace,review,request,geometrySources){
 workspace=snapshot(workspace);review=snapshot(review);request=snapshot(request);geometrySources=snapshot(geometrySources);
 plain(review,['objectIds','auditInput','expectedAuditSHA256'],'coupled floor review');
 plain(geometrySources,['plateSources','wallSources','footingSources'],'coupled geometry sources');
 const {audit,auditSHA256}=await freshReviewedAudit(workspace,review);
 return finishReviewedCoupled(workspace,audit,auditSHA256,request,geometrySources);
}

/** Construct the existing coupled request from a reviewed topology and explicit
 * engineering conditions. The audit digest binds the condition packet; the
 * production entry below independently recomputes the current BIM audit.
 */
export async function buildReviewedCoupledRequest(audit,conditions){
 audit=snapshot(audit);conditions=snapshot(conditions);
 plain(conditions,['expectedAuditSHA256','frame','memberProperties','zeroPrescribedSource','cases','combinations','staticSolver'],'coupled engineering conditions');
 if(conditions.expectedAuditSHA256!==await hashJSON(audit))fail('Stale engineering conditions: audit digest mismatch');
 const mapping=mapReviewedCoupledFrameTopology(audit,conditions.memberProperties,conditions.zeroPrescribedSource,conditions.staticSolver);
 plain(conditions.frame,['id','name','units','basis','materials','sections'],'explicit frame conditions');
 const materials=index(conditions.frame.materials,'material'),sections=index(conditions.frame.sections,'section');
 for(const m of mapping.members)if(!materials.has(m.materialId)||!sections.has(m.sectionId))fail('Unknown material or section for '+m.objectId);
 const cases=index(conditions.cases,'primitive condition case');
 if(!Array.isArray(conditions.combinations)||!conditions.combinations.length)fail('Explicit combinations required');
 const request={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[],combinations:structuredClone(conditions.combinations)};
 for(const c of cases.values()){
  plain(c,['id','source','loadCase','plates','walls','footings'],'primitive condition case');
  plain(c.loadCase,['id','name','source','nodalLoads'],'explicit primitive nodal load case');
  if(c.loadCase.id!==c.id||!source(c.source)||!source(c.loadCase.source)||!Array.isArray(c.loadCase.nodalLoads))fail('Explicit matching primitive load case required');
  for(const k of ['plates','walls','footings'])if(!Array.isArray(c[k]))fail('Explicit '+k+' required');
  const frame={...structuredClone(conditions.frame),sourceRevision:audit.sourceRevision,sourceModelHash:audit.projectSHA256,nodes:structuredClone(mapping.nodes),members:structuredClone(mapping.members),loadCases:[structuredClone(c.loadCase)],combinations:[],assumptions:['Explicit zero prescribed displacement basis: '+mapping.zeroPrescribedSource]};
  const model={frame,plates:structuredClone(c.plates),walls:structuredClone(c.walls),footings:structuredClone(c.footings)};
  if(conditions.staticSolver!==undefined)model.staticSolver=conditions.staticSolver;
  request.cases.push({id:c.id,source:c.source,request:{format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceModelSHA256:audit.projectSHA256,expectedSourceRevision:audit.sourceRevision,expectedModelSHA256:await hashJSON(model)}});
 }
 checkReviewedCoupledTopology(audit,request);
 return {request,memberPropertySources:mapping.memberPropertySources,zeroPrescribedSource:mapping.zeroPrescribedSource};
}

/** Production entry: authenticate the current BIM audit before generating the
 * primitive analysis topology; existing combination and geometry replay gates
 * are retained. No automatic material, surface tie, load or approval inference.
 */
export async function runReviewedFloorCoupledFromConditions(workspace,review,conditions,geometrySources){
 workspace=snapshot(workspace);review=snapshot(review);conditions=snapshot(conditions);geometrySources=snapshot(geometrySources);
 plain(review,['objectIds','auditInput','expectedAuditSHA256'],'coupled floor review');
 const {audit,auditSHA256}=await freshReviewedAudit(workspace,review);
 const built=await buildReviewedCoupledRequest(audit,conditions);
 const result=await finishReviewedCoupled(workspace,audit,auditSHA256,built.request,geometrySources);
 return {...result,conditionsSHA256:await hashJSON(conditions),combinationRequest:built.request,memberPropertySources:built.memberPropertySources,zeroPrescribedSource:built.zeroPrescribedSource};
}

/** Opt-in current BIM -> explicit coupled cases -> fresh discrete RC replay.
 * Section/material/axis mapping and reinforcement patches must be provided.
 * Preserve simultaneous signed actions; never synthesize an envelope vector.
 * This is a sectional equilibrium candidate, not a capacity or code check.
 */
export async function runReviewedFloorCoupledRcFromConditions(workspace,review,conditions,geometrySources,members){
 members=snapshot(members);
 const coupled=await runReviewedFloorCoupledFromConditions(workspace,review,conditions,geometrySources);
 const replayRequest={format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,
  combinationRequest:coupled.combinationRequest,expectedCombinationInputSHA256:coupled.combinationInputSHA256,
  expectedCombinationResultSHA256:coupled.combinationResultSHA256,members};
 const replay=await replayRcMultiSurfaceFrame(replayRequest);
 if(replay.sourceRevision!==coupled.sourceRevision||replay.sourceModelSHA256!==coupled.projectSHA256||
    replay.combinationInputSHA256!==coupled.combinationInputSHA256||
    replay.combinationResultSHA256!==coupled.combinationResultSHA256)fail('RC replay source binding failed');
 return {format:'tensorarchitect-reviewed-floor-coupled-rc-result',schemaVersion:1,
  projectId:coupled.projectId,sourceRevision:coupled.sourceRevision,projectSHA256:coupled.projectSHA256,
  coupled,replayRequest,replay,replayRequestSHA256:await hashJSON(replayRequest),replaySHA256:await hashJSON(replay),
  engineeringApproved:false,readyForConstruction:false,wholeBuildingVerified:false};
}

/** Current BIM + explicit RC and hoop conditions -> same-version candidate tables.
 * A caller must first review the RC replay and bind its digest. Changes in the
 * BIM, loads, section or reinforcement require a fresh review, not old tables.
 * The returned nominal local rings are NOT a construction cage or code design.
 */
export async function runReviewedFloorCoupledHoopsFromConditions(workspace,review,conditions,geometrySources,members,hoopReview){
 workspace=snapshot(workspace);review=snapshot(review);conditions=snapshot(conditions);
 geometrySources=snapshot(geometrySources);members=snapshot(members);hoopReview=snapshot(hoopReview);
 plain(hoopReview,['expectedReplaySHA256','members'],'reviewed hoop conditions');
 if(!digest(hoopReview.expectedReplaySHA256))fail('Explicit reviewed RC replay digest required');
 const rc=await runReviewedFloorCoupledRcFromConditions(workspace,review,conditions,geometrySources,members);
 if(rc.replaySHA256!==hoopReview.expectedReplaySHA256)fail('Stale reviewed RC replay for hoop conditions');
 const hoopRequest={format:'tensorarchitect-rc-multi-surface-hoop-candidate',schemaVersion:1,
  replayRequest:rc.replayRequest,expectedReplaySHA256:rc.replaySHA256,members:hoopReview.members};
 const hoops=await selectRcMultiSurfaceHoops(hoopRequest);
 if(hoops.inputSHA256!==await hashJSON(hoopRequest)||hoops.replaySHA256!==rc.replaySHA256||
    hoops.sourceRevision!==rc.sourceRevision||hoops.sourceModelSHA256!==rc.projectSHA256||
    hoops.combinationResultSHA256!==rc.coupled.combinationResultSHA256)fail('Hoop candidate source binding failed');
 const actionsCSV=rcMultiSurfaceActionsCSV(rc.replay),hoopsCSV=rcMultiSurfaceHoopCSV(hoops);
 const blockedObjectIds=hoops.members.filter(m=>m.status!=='conditional-nominal-candidate').map(m=>m.objectId);
 const quantity={hostCount:hoops.members.length,blockedObjectIds,
  nominalRingCount:hoops.members.reduce((s,m)=>s+m.rings.length,0),
  nominalMassKg:hoops.members.reduce((s,m)=>s+m.totalNominalMassKg,0),
  scope:'Partial nominal transverse candidates only; blocked objects are not zero steel demand'};
 const receipt={projectId:rc.projectId,sourceRevision:rc.sourceRevision,projectSHA256:rc.projectSHA256,
  auditSHA256:rc.coupled.auditSHA256,conditionsSHA256:rc.coupled.conditionsSHA256,
  combinationResultSHA256:rc.coupled.combinationResultSHA256,replaySHA256:rc.replaySHA256,
  hoopInputSHA256:hoops.inputSHA256,hoopResultSHA256:await hashJSON(hoops),
  actionsCSVSHA256:await hashJSON(actionsCSV),hoopsCSVSHA256:await hashJSON(hoopsCSV),
  quantitySHA256:await hashJSON(quantity)};
 return {format:'tensorarchitect-reviewed-floor-coupled-hoops-result',schemaVersion:1,rc,hoops,quantity,
  actionsCSV,hoopsCSV,receipt,receiptSHA256:await hashJSON(receipt),
  allHostCandidatesDemonstrated:blockedObjectIds.length===0,
  engineeringApproved:false,readyForConstruction:false,wholeBuildingVerified:false,
  limitations:['Candidate transverse rings in local section coordinates, not global BIM steel solids or fabricated hoops.',
   'CSV digests are canonical JSON string hashes. No longitudinal, anchorage, node, wall, slab, foundation or code design approval.']};
}
