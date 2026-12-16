/** Explicit, revision-bound handoff of reviewed floor topology to existing frame tools.
 * This is a restricted frame stage, not a whole-building or regulatory acceptance.
 */
import {checkJSON,plain,hashJSON} from '../production-data.js';
import {previewStructuralWorkflow} from '../project-structural-workflow.js';
import {buildStructuralModelFromBim} from '../structural-design.js';
import {normalizeFrame3D,runFrame3DLoadCombinations,exportFrame3DCalculationHTML} from '../structural-frame3d.js';
import {verifyAndAuditFloorConnectivity,buildFloorConnectionReceiving} from './floor-connectivity-audit.js';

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

/** Split only verified, explicitly accepted rigid interior joints. The existing
 * BIM builder has already validated each complete source axis. Preserve its
 * orientation and uniform local load intensity on every child; no snapping.
 */
function subdivide(model,receiving,decision) {
  const contacts=receiving.interiorContacts;
  if(!contacts.length&&decision===undefined)return {model,segmentMap:null};
  plain(decision,['expectedReceivingSHA256','joints'],'interior connection review');
  if(decision.expectedReceivingSHA256!==receiving.receivingSHA256)fail('Stale interior connection review');
  if(!Array.isArray(decision.joints)||decision.joints.length!==contacts.length)fail('Every interior contact requires explicit rigid subdivision review');
  const key=(memberId,nodeId)=>JSON.stringify([memberId,nodeId]);
  const pending=new Map(contacts.map(c=>[key(c.targetMemberId,c.nodeId),c]));
  const byMember=new Map();
  for(const j of decision.joints){
    plain(j,['targetMemberId','nodeId','source'],'rigid subdivision joint');
    const k=key(j.targetMemberId,j.nodeId),c=pending.get(k);
    if(!c||!isSource(j.source))fail('Unknown, duplicate or unreviewed interior contact');
    if(c.gapM!==0)fail('Interior contact is off-axis; explicit geometry revision required');
    pending.delete(k);
    if(!byMember.has(j.targetMemberId))byMember.set(j.targetMemberId,[]);
    byMember.get(j.targetMemberId).push({...c,source:j.source});
  }
  if(pending.size)fail('Unresolved interior contact');
  const members=[],segmentMap=[],ids=new Set(model.members.map(m=>m.id)),nodes=new Map(model.nodes.map(n=>[n.id,n]));
  const children=new Map();
  for(const m of model.members){
    const joints=byMember.get(m.id);
    if(!joints){members.push(m);continue;}
    joints.sort((a,b)=>a.stationM-b.stationM);
    const a=nodes.get(m.from).position,b=nodes.get(m.to).position,L=Math.hypot(...b.map((v,i)=>v-a[i]));
    const points=[{nodeId:m.from,stationM:0},...joints,{nodeId:m.to,stationM:L}];
    const segments=[];
    for(let i=1;i<points.length;i++){
      const from=points[i-1],to=points[i],id=m.id+':S'+i;
      if(ids.has(id)||id.length>160||to.stationM-from.stationM<1e-6)fail('Invalid or colliding child member');
      ids.add(id);members.push({...m,id,from:from.nodeId,to:to.nodeId});
      segments.push({memberId:id,from:from.nodeId,to:to.nodeId,startStationM:from.stationM,endStationM:to.stationM});
    }
    children.set(m.id,segments);segmentMap.push({sourceMemberId:m.id,objectId:m.objectId,sourceLengthM:L,segments,joints:joints.map(j=>({nodeId:j.nodeId,stationM:j.stationM,source:j.source}))});
  }
  if(children.size!==byMember.size)fail('Reviewed source member missing from BIM-built model');
  const loadCases=model.loadCases.map(c=>({...c,memberLoads:c.memberLoads.flatMap(l=>children.has(l.memberId)?children.get(l.memberId).map(s=>({...l,memberId:s.memberId})): [l])}));
  const next=normalizeFrame3D({...model,members,loadCases});
  return {model:next,segmentMap};
}

/** Rebuild preview from current workspace, not from a supplied preview or audit.
 * The engineering packet must bind the actual audit digest, including its sources.
 */
export async function runReviewedFloorFrame(workspace, review, engineering) {
  checkJSON(review);checkJSON(engineering);
  plain(review,['objectIds','auditInput','interiorReview'],'floor handoff review');
  const preview=await previewStructuralWorkflow(workspace,{objectIds:review.objectIds});
  if(!preview.canApply)fail('No applicable current frame preview');
  const audit=await verifyAndAuditFloorConnectivity(preview,review.auditInput,preview.project.sha256);
  if(preview.candidates.length!==review.objectIds.length)fail('Selected frame objects not fully supported');
  const auditSHA256=await hashJSON(audit);
  if(engineering.expectedAuditSHA256!==auditSHA256)fail('Stale engineering conditions: audit digest mismatch');
  const input=prepare(audit,engineering);
  const receiving=await buildFloorConnectionReceiving(preview,review.auditInput,preview.project.sha256);
  if(receiving.interiorContacts.length&&review.interiorReview===undefined)fail('Unresolved interior contact: explicit review required');
  const built=await buildStructuralModelFromBim({...input,project:workspace.project});
  if(!built.results.model||built.status==='requires-correction'||built.results.project.sha256!==preview.project.sha256)fail('Existing BIM axis builder rejected frame');
  const {model,segmentMap}=subdivide(built.results.model,receiving,review.interiorReview);
  const calculation=runFrame3DLoadCombinations(model);
  const calculationHTML=calculation.status==='calculated'?exportFrame3DCalculationHTML(model):null;
  return {format:'tensorarchitect-reviewed-floor-frame-result',schemaVersion:1,projectId:audit.projectId,sourceRevision:audit.sourceRevision,projectSHA256:audit.projectSHA256,previewSHA256:audit.previewSHA256,auditSHA256,engineeringSHA256:await hashJSON(engineering),analysisSHA256:segmentMap?await hashJSON(model):built.results.analysisSHA256,sourceAnalysisSHA256:built.results.analysisSHA256,receivingSHA256:receiving.receivingSHA256,interiorReviewSHA256:review.interiorReview?await hashJSON(review.interiorReview):null,segmentMap,audit,model,buildCoverage:built.results.coverage,buildIssues:built.issues,memberPropertySources:copy(engineering.memberProperties),calculation,calculationHTML,stageCalculated:calculation.status==='calculated',wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
}
