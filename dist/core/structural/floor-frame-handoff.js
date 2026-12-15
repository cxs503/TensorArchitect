/** Explicit, revision-bound handoff of reviewed floor topology to existing frame tools.
 * This is a restricted frame stage, not a whole-building or regulatory acceptance.
 */
import {checkJSON,plain,hashJSON} from '../production-data.js';
import {previewStructuralWorkflow} from '../project-structural-workflow.js';
import {buildStructuralModelFromBim} from '../structural-design.js';
import {runFrame3DLoadCombinations,exportFrame3DCalculationHTML} from '../structural-frame3d.js';
import {verifyAndAuditFloorConnectivity} from './floor-connectivity-audit.js';

const fail=message=>{throw new TypeError(message);};
const isSource=v=>typeof v==='string'&&v.trim().length>0&&v.length<=2000;
const copy=v=>structuredClone(v);

/** Only used with a freshly recomputed audit, never a caller-supplied verdict. */
function prepare(audit, engineering) {
  plain(engineering,['expectedAuditSHA256','modelId','name','basis','memberProperties','materials','sections','loadCases','combinations','zeroPrescribedSource'],'frame handoff conditions');
  if(!audit.topologyReviewClear||audit.issues.length||!audit.members.length)fail('Unresolved floor topology');
  if(audit.nodes.length>80)fail('Existing frame solver node capacity exceeded; no automatic partition');
  if(!isSource(engineering.zeroPrescribedSource))fail('Explicit zero prescribed displacement basis required');
  if(!Array.isArray(engineering.memberProperties)||engineering.memberProperties.length!==audit.members.length)fail('Exact member properties required');
  for(const key of ['materials','sections','loadCases','combinations'])if(!Array.isArray(engineering[key]))fail('Explicit '+key+' required');
  if(!engineering.materials.length||!engineering.sections.length||!engineering.loadCases.length)fail('Missing engineering conditions');
  const properties=new Map();
  for(const p of engineering.memberProperties){
    plain(p,['objectId','materialId','sectionId','source'],'member property assignment');
    if(properties.has(p.objectId)||!isSource(p.source)||!isSource(p.materialId)||!isSource(p.sectionId))fail('Invalid or duplicate member properties');
    properties.set(p.objectId,p);
  }
  const nodes=audit.nodes.map(n=>{
    if(!Array.isArray(n.restraints)||n.restraints.length!==6||!n.restraints.every(v=>typeof v==='boolean')||!isSource(n.supportSource))fail('Explicit free or restrained DOFs required at '+n.id);
    return {id:n.id,position:copy(n.position),restraints:copy(n.restraints),prescribed:[0,0,0,0,0,0]};
  });
  const memberAssignments=audit.members.map(m=>{
    const p=properties.get(m.objectId);
    if(!p)fail('Missing properties for '+m.objectId);
    return {id:m.id,objectId:m.objectId,from:m.from,to:m.to,materialId:p.materialId,sectionId:p.sectionId,localY:copy(m.localY)};
  });
  return {modelId:engineering.modelId,name:engineering.name??engineering.modelId,basis:copy(engineering.basis),toleranceM:audit.toleranceM,nodes,memberAssignments,materials:copy(engineering.materials),sections:copy(engineering.sections),loadCases:copy(engineering.loadCases),combinations:copy(engineering.combinations),assumptions:['Explicit reviewed rigid frame joints; zero prescribed displacement basis: '+engineering.zeroPrescribedSource,'Restricted frame stage. Omitted walls, slabs, foundations and other objects are not approved exclusions.']};
}

/** Rebuild preview from current workspace, not from a supplied preview or audit.
 * The engineering packet must bind the actual audit digest, including its sources.
 */
export async function runReviewedFloorFrame(workspace, review, engineering) {
  checkJSON(review);checkJSON(engineering);
  plain(review,['objectIds','auditInput'],'floor handoff review');
  const preview=await previewStructuralWorkflow(workspace,{objectIds:review.objectIds});
  if(!preview.canApply)fail('No applicable current frame preview');
  const audit=await verifyAndAuditFloorConnectivity(preview,review.auditInput,preview.project.sha256);
  if(preview.candidates.length!==review.objectIds.length)fail('Selected frame objects not fully supported');
  const auditSHA256=await hashJSON(audit);
  if(engineering.expectedAuditSHA256!==auditSHA256)fail('Stale engineering conditions: audit digest mismatch');
  const input=prepare(audit,engineering);
  const built=await buildStructuralModelFromBim({...input,project:workspace.project});
  if(!built.results.model||built.status==='requires-correction'||built.results.project.sha256!==preview.project.sha256)fail('Existing BIM axis builder rejected frame');
  const model=built.results.model, calculation=runFrame3DLoadCombinations(model);
  const calculationHTML=calculation.status==='calculated'?exportFrame3DCalculationHTML(model):null;
  return {format:'tensorarchitect-reviewed-floor-frame-result',schemaVersion:1,projectId:audit.projectId,sourceRevision:audit.sourceRevision,projectSHA256:audit.projectSHA256,previewSHA256:audit.previewSHA256,auditSHA256,engineeringSHA256:await hashJSON(engineering),analysisSHA256:built.results.analysisSHA256,audit,model,buildCoverage:built.results.coverage,buildIssues:built.issues,memberPropertySources:copy(engineering.memberProperties),calculation,calculationHTML,stageCalculated:calculation.status==='calculated',wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
}
