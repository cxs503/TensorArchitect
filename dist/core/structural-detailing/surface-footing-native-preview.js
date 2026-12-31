/** WP-011: one current combination basis for native surface and footing review-only bars. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,hashJSON,unique,csv,sha256,utf8} from '../production-data.js';
import {prepareMultiSurfaceNativeBarsWithFreshCombination} from './multi-surface-native-bars.js';
import {auditNativeFrameAxes} from '../structural/bim-frame-model-input.js';
import {prepareBimFootingNativeBarsFromFreshCombination} from './bim-footing-native-bars.js';
import {rcMultiSurfaceActionsCSV} from './rc-multi-surface-frame-replay.js';
const fail=m=>{throw new RangeError(m);};
export async function prepareSurfaceFootingNativePreview(raw){
 const p=plain(structuredClone(checkJSON(raw)),['surfaceRequest','footingRequest','footingMaterialSelections'],'surface footing preview');
 const s=p.surfaceRequest,f=p.footingRequest,project=normalizeBuildingProject(s.project),projectSHA256=await hashJSON(project);
 if(project.schemaVersion!==2||s.expectedProjectSHA256!==projectSHA256||f.expectedProjectSHA256!==projectSHA256||await hashJSON(normalizeBuildingProject(f.project))!==projectSHA256)fail('Mixed BIM source');
 const combinationRequest=s.designRequest.stabilityRequest.combinationRequest,combinationInputSHA256=await hashJSON(combinationRequest);
 if(combinationInputSHA256!==await hashJSON(f.combinationRequest))fail('Mixed combination input');
 const frame=combinationRequest.cases[0].request.model.frame,frameAxisAudit=await auditNativeFrameAxes(project,frame),frameByObject=new Map(frameAxisAudit.rows.map(r=>[r.objectId,r]));
 // A known contradiction in the coupled frame invalidates dependent surface/footing candidates.
 // Legacy absent native hosts remain explicit partial-scope gaps, not verified physical mappings.
 if(frameAxisAudit.rows.some(r=>!['native-axis-matched','missing-native-frame-object'].includes(r.status))){
  const error=new RangeError('Native frame axis audit blocked dependent coupled preview');error.frameAxisAudit=frameAxisAudit;throw error;
 }
 const {preview:surface,combination}=await prepareMultiSurfaceNativeBarsWithFreshCombination(s);
 const footing=await prepareBimFootingNativeBarsFromFreshCombination(f,p.footingMaterialSelections,combination);
 if(surface.projectSHA256!==projectSHA256||footing.projectSHA256!==projectSHA256||surface.sourceRevision!==project.revision||footing.sourceRevision!==project.revision)fail('Mixed result source');
 if(surface.combinationSHA256!==footing.combinationSHA256)fail('Mixed solved combination result');
 // Expose the existing exact simultaneous RC station ledger, without another solve.
 // The companion coverageFile accounts for omitted or blocked native hosts.
 const rc=surface.frameSectionReference;
 let frameActionFile;
 if(rc){
  if(rc.sourceRevision!==project.revision||rc.sourceModelSHA256!==projectSHA256||rc.combinationInputSHA256!==combinationInputSHA256||rc.combinationResultSHA256!==footing.combinationSHA256)fail('Mixed frame section ledger source');
  const content=rcMultiSurfaceActionsCSV(rc);
  frameActionFile={name:'native-frame-actions.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)};
 }
 const frameCases=(objectId,a)=>surface.frameCaseReviews.map(c=>{
  if(a?.status!=='native-axis-matched')return {caseId:c.caseId,caseModelSHA256:c.caseModelSHA256,status:'missing-analysis-object',actionStatus:'missing-analysis-object'};
  const matches=c.members.filter(m=>m.memberId===a.memberId&&m.objectId===objectId);
  if(matches.length!==1)fail('Native frame action coverage mismatch');
  const m=matches[0];
  return {caseId:c.caseId,caseModelSHA256:c.caseModelSHA256,status:m.sectionStatus,...m};
 });
 const elements=[...surface.elements,...footing.elements];unique(elements.map(e=>e.id),'combined candidate bar IDs');
 const objects=listBimObjects(project),active=objects.filter(o=>['beam','column','wall','slab','foundation'].includes(o.category)&&o.phase!=='demolished');
 const rows=[...surface.surfaceCoverage.map(r=>({...r,kind:r.kind})),...footing.coverage.map(r=>({...r,kind:'foundation',barCount:r.elementIds.length}))];unique(rows.map(r=>r.objectId),'combined coverage IDs');
 const coverage=active.map(o=>{const r=rows.find(v=>v.objectId===o.id),isFrame=['beam','column'].includes(o.category),a=isFrame?frameByObject.get(o.id):null;return {objectId:o.id,kind:o.category,levelId:o.levelId,status:r?.status??'not-covered-by-preview',reason:r?.reason??(r?.status==='native-review-candidates-prepared'?null:r?.status??(isFrame?(a?.status==='native-axis-matched'?'Native axis matched; requires separate current member detailing':a?.reason??'Missing explicit analytical member binding'):'Requires separate current member detailing or analysis mapping')),barCount:r?.barCount??0,cases:isFrame?frameCases(o.id,a):r?.cases??[]};});
 const unmappedAnalysisObjects=rows.filter(r=>!active.some(o=>o.id===r.objectId)).map(r=>({objectId:r.objectId,kind:r.kind,status:r.status}));
 for(const m of frameAxisAudit.rows)if(m.status!=='native-axis-matched')unmappedAnalysisObjects.push({objectId:m.objectId,memberId:m.memberId,kind:'frame-member',status:m.status});
 if(coverage.reduce((n,r)=>n+r.barCount,0)!==elements.length)fail('Combined coverage and bar count mismatch');
 const content=csv([['sourceRevision','projectSHA256','combinationInputSHA256','objectId','kind','levelId','status','reason','barCount','caseId','caseModelSHA256','caseStatus'],...coverage.flatMap(r=>(r.cases.length?r.cases:[{}]).map(c=>[project.revision,projectSHA256,combinationInputSHA256,r.objectId,r.kind,r.levelId,r.status,r.reason,r.barCount,c.caseId??null,c.caseModelSHA256??null,c.status??null]))]);
 return {format:'tensorarchitect-surface-footing-native-preview',schemaVersion:1,projectSHA256,sourceRevision:project.revision,combinationInputSHA256,combinationSHA256:footing.combinationSHA256,surface,footing,coverage,unmappedAnalysisObjects,frameAxisAudit,...(frameActionFile?{frameActionFile}:{}),elements,elementsSHA256:await hashJSON(elements),coverageFile:{name:'surface-footing-coverage.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},engineeringApproved:false,quantityRelease:false,readyForConstruction:false,physicalBIMWriteback:false,wholeBuildingVerified:false,limitations:['Review-only surface and footing candidates; frame member detailing, full code compliance, collision, and external receiving are not established.']};
}
