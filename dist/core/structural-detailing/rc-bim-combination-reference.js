/** WP-010/011: current BIM combination report -> fresh, simultaneous RC end-station witnesses. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,rows,id,unique,hashJSON,csv} from '../production-data.js';
import {replayRcMultiSurfaceFrame,replayRcMultiSurfaceFrameUnilateral,rcMultiSurfaceActionsCSV} from './rc-multi-surface-frame-replay.js';
const fail=m=>{throw new RangeError(m);};
export async function buildBimCombinationRcReference(raw){return buildReference(raw,false);}
export async function buildBimUnilateralCombinationRcReference(raw){return buildReference(raw,true);}
async function buildReference(raw,unilateral){
 const p=plain(structuredClone(checkJSON(raw)),['project','combinationReport','expectedReportSHA256','members'],'BIM RC reference');
 const project=normalizeBuildingProject(p.project),projectSHA256=await hashJSON(project),sourceRevision=project.revision,r=p.combinationReport;
 if(r?.format!==(unilateral?'tensorarchitect-prepared-bim-unilateral-combinations-report':'tensorarchitect-prepared-bim-combinations-report')||r.schemaVersion!==1||r.projectSHA256!==projectSHA256||r.sourceRevision!==sourceRevision||await hashJSON(r)!==p.expectedReportSHA256||r.engineeringApproved!==false||r.readyForConstruction!==false||r.wholeBuildingVerified!==false)fail('Stale or changed BIM combination report');
 const members=rows(p.members,'explicit section mappings',256);unique(members.map(m=>id(m.memberId)),'member mappings');
 const objects=listBimObjects(project).filter(o=>o.phase!=='demolished'&&['beam','column'].includes(o.category)),byObject=new Map(objects.map(o=>[o.id,o]));
 let replay=null,coverage=[],upstreamGaps=[];
 if(r.status==='blocked'){
  if(r.combinations!==null||!Array.isArray(r.gaps)||!r.gaps.length)fail('Invalid blocked combination report');
  upstreamGaps=r.gaps;
  coverage=objects.map(o=>({objectId:o.id,memberId:null,levelId:o.levelId,status:'upstream-blocked',actionCount:0}));
 }else{
  const c=r.combinations,q=r.combinationRequest;
  if(r.status!==(unilateral?'candidate-unilateral-combinations-solved':'candidate-combinations-solved')||!Array.isArray(r.gaps)||r.gaps.length||!q||c?.format!==(unilateral?'tensorarchitect-multi-surface-unilateral-load-combinations-result':'tensorarchitect-multi-surface-load-combinations-result')||c.sourceModelSHA256!==projectSHA256||c.sourceRevision!==sourceRevision||c.inputSHA256!==r.combinationInputSHA256||await hashJSON(q)!==r.combinationInputSHA256||await hashJSON(c)!==r.combinationResultSHA256)fail('Invalid combination result binding');
  const inventory=c.results?.[0]?.request?.model?.frame?.members;
  if(!Array.isArray(inventory)||!inventory.length)fail('Missing analysis member inventory');
  unique(inventory.map(m=>id(m.id)),'analysis member IDs');unique(inventory.map(m=>id(m.objectId)),'analysis member objects');
  const mapped=new Map(inventory.map(m=>[m.objectId,m]));
  if(inventory.some(m=>!byObject.has(m.objectId)))fail('Analysis member has no current BIM beam or column');
  for(const m of members){const a=mapped.get(m.objectId);if(!a||a.id!==m.memberId||a.sectionId!==m.sectionId||a.materialId!==m.materialId)fail('Section mapping differs from current analysis member');}
  if(members.length){
   replay=await (unilateral?replayRcMultiSurfaceFrameUnilateral:replayRcMultiSurfaceFrame)({format:unilateral?'tensorarchitect-rc-multi-surface-frame-unilateral-replay':'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:q,expectedCombinationInputSHA256:r.combinationInputSHA256,expectedCombinationResultSHA256:r.combinationResultSHA256,members,invalidSectionPolicy:'isolate-explicit-section'});
   if(replay.sourceModelSHA256!==projectSHA256||replay.sourceRevision!==sourceRevision)fail('Fresh RC replay source mismatch');
  }
  const checked=new Map((replay?.members??[]).map(m=>[m.objectId,m])),blocked=new Map((replay?.blockedMembers??[]).map(m=>[m.objectId,m]));
  coverage=objects.map(o=>{const a=mapped.get(o.id),v=checked.get(o.id),b=blocked.get(o.id);return {objectId:o.id,memberId:a?.id??null,levelId:o.levelId,status:!a?'unmapped-analysis':b?b.status:!v?'missing-explicit-section-mapping':v.actions.some(x=>!x.sectionalCheck.converged)?'section-equilibrium-not-demonstrated':'discrete-equilibrium-witnesses',actionCount:v?.actions.length??0,...(b?{reason:b.reason}:{})};});
 }
 const report=JSON.parse(JSON.stringify({format:unilateral?'tensorarchitect-bim-unilateral-combination-rc-reference':'tensorarchitect-bim-combination-rc-reference',schemaVersion:1,...(unilateral?{unilateralContactSource:r.unilateralContactSource}:{}),projectSHA256,sourceRevision,inputSHA256:await hashJSON(p),combinationReportSHA256:p.expectedReportSHA256,combinationInputSHA256:r.combinationInputSHA256,combinationResultSHA256:r.combinationResultSHA256,status:r.status==='blocked'?'upstream-blocked':!replay?'missing-section-mappings':!replay.members.length?'blocked-section-mappings':coverage.some(v=>v.status!=='discrete-equilibrium-witnesses')?'partial-reference':'discrete-reference',coverage,upstreamGaps,replay,wholeBuildingVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,limitations:[...(unilateral?['Static unilateral combination witnesses only; no stability, seismic or linear design receipt.']:[]),'Only current mapped frame member end-station equilibrium witnesses with explicitly sourced RC section mappings. No shear/torsion resistance, capacity, stability, continuous section coverage, wall/slab/foundation design or reinforcement release.','Current project and caller-held report digest are checked; they are not authentication or professional approval. Missing mappings remain explicit; no default sections or envelope-vector mixing.']}));
 checkJSON(report);
 const files={'rc-reference.json':JSON.stringify(report,null,2)+'\n','rc-member-coverage.csv':csv([['projectSHA256','sourceRevision','objectId','memberId','levelId','status','actionCount','reason'],...coverage.map(v=>[projectSHA256,sourceRevision,v.objectId,v.memberId,v.levelId,v.status,v.actionCount,v.reason??''])])};
 if(report.replay?.members.length)files['rc-end-actions.csv']=rcMultiSurfaceActionsCSV(report.replay);
 return {report,reportSHA256:await hashJSON(report),files};
}

/** Recompute from the current explicit request before accepting a saved RC package.
 * A successful receipt confirms reproducibility, not capacity or release. */
export async function verifyBimCombinationRcReference(raw,pkg,expectedReportSHA256){return verifyReference(raw,pkg,expectedReportSHA256,false);}
export async function verifyBimUnilateralCombinationRcReference(raw,pkg,expectedReportSHA256){return verifyReference(raw,pkg,expectedReportSHA256,true);}
async function verifyReference(raw,pkg,expectedReportSHA256,unilateral){
 const saved=plain(structuredClone(checkJSON(pkg)),['report','reportSHA256','files'],'BIM RC package');
 if(saved.reportSHA256!==expectedReportSHA256||await hashJSON(saved.report)!==expectedReportSHA256)fail('Stale or changed RC reference package');
 const fresh=await buildReference(raw,unilateral);
 if(fresh.reportSHA256!==expectedReportSHA256)fail('Stale or changed RC reference replay');
 const names=Object.keys(fresh.files).sort();
 if(!saved.files||typeof saved.files!=='object'||Array.isArray(saved.files)||Object.keys(saved.files).length!==names.length||names.some(n=>!Object.hasOwn(saved.files,n)||saved.files[n]!==fresh.files[n]))fail('RC reference file mismatch');
 return {projectSHA256:fresh.report.projectSHA256,sourceRevision:fresh.report.sourceRevision,reportSHA256:fresh.reportSHA256,status:fresh.report.status,fileCount:names.length,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}
