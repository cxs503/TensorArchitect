/** Reuse native footing candidates in the frozen stage; never adopt or price review-only steel. */
import {checkJSON,plain,hashJSON,json,csv,sha256,utf8} from '../production-data.js';
import {applyBimCommands,bimQuantities} from '../bim-model.js';
import {exportBIMIFC,importBIMIFC} from '../bim-exchange.js';
import {prepareBimFootingNativeBars} from '../structural-detailing/bim-footing-native-bars.js';
const need=(ok,message)=>{if(!ok)throw new RangeError('Footing stage: '+message);};
export async function addFootingStage(workspace,report,request,add){
 checkJSON(request);plain(request,['expectedWorkspaceSHA256','reference','materialSelections','surfaceReference','steelBudgetReview'],'footing stage request');
 const project=workspace.project,projectSHA256=await hashJSON(project);
 need(project&&await hashJSON(workspace)===request.expectedWorkspaceSHA256&&report.workspaceSHA256===request.expectedWorkspaceSHA256,'stale workspace');
 const reference=plain(request.reference,['expectedProjectSHA256','combinationRequest','expectedCombinationSHA256','assignments','ledgers','trials','conditions'],'footing stage reference');
 need(reference.expectedProjectSHA256===projectSHA256,'stale model');
 if(Object.hasOwn(request,'steelBudgetReview'))need(request.steelBudgetReview===true&&Object.hasOwn(request,'surfaceReference'),'steel budget review requires explicit combined stage');
 if(Object.hasOwn(request,'surfaceReference'))return addCombinedStage(workspace,report,request,reference,projectSHA256,add);
 const result=await prepareBimFootingNativeBars({...reference,project},request.materialSelections);
 need(result.projectSHA256===projectSHA256&&result.sourceRevision===project.revision&&result.quantityRelease===false&&result.engineeringApproved===false,'candidate source or scope mismatch');
 const index={format:'tensorarchitect-footing-stage/1',projectSHA256,sourceRevision:project.revision,workspaceSHA256:report.workspaceSHA256,requestSHA256:await hashJSON(request),combinationSHA256:result.combinationSHA256,referenceManifestSHA256:result.referenceManifestSHA256,elementsSHA256:result.elementsSHA256,hostCount:result.coverage.length,candidateHostCount:result.coverage.filter(x=>x.elementIds.length).length,barCount:result.elements.length,physicalCount:0,candidateModelSHA256:null,status:'no-eligible-candidate',engineeringApproved:false,readyForConstruction:false,quantityRelease:false,wholeBuildingVerified:false,modelAdopted:false};
 const prefix='footing-stage/';
 if(result.elements.length>300)index.status='candidate-limit-exceeded';
 else if(result.elements.length){
  const candidate=applyBimCommands(project,result.elements.map(value=>({op:'add',collection:'elements',value})),{expectedRevision:project.revision});
  const quantities=bimQuantities(candidate,{objectIds:result.elements.map(e=>e.id)});
  need(quantities.totals.physicalCount===0&&quantities.reviewOnlyTotals.count===result.elements.length,'candidate cannot enter physical quantities');
  const ifc=exportBIMIFC(candidate,{createdAt:report.createdAt}),native=importBIMIFC(ifc);
  const digest=await hashJSON(candidate);
  need(native.validation.status==='passed'&&await hashJSON(native.project)===digest,'candidate IFC readback mismatch');
  index.candidateModelSHA256=digest;index.status='reference-candidate-generated';
  add(prefix+'candidate.tensorarchitect-building.json',json(candidate));add(prefix+'candidate.ifc',ifc,'application/x-step');
 }
 add(prefix+'request.json',json(request));add(prefix+'source-receipt.json',json(index));add(prefix+'candidate-result.json',json(result));
 add(prefix+'coverage.csv',csv([['sourceRevision','projectSHA256','combinationSHA256','objectId','footingId','levelId','status','nominalMassKgReviewOnly','barCount','quantityRelease'],...result.coverage.map(r=>[project.revision,projectSHA256,result.combinationSHA256,r.objectId,r.footingId,r.levelId,r.status,r.nominalMassKg,r.elementIds.length,false])]),'text/csv');
 return index;
}

/** Explicit combined mode; legacy footing-only archives retain their original replay. */
async function addCombinedStage(workspace,report,request,reference,projectSHA256,add){
 const project=workspace.project,surfaceReference=plain(request.surfaceReference,['expectedProjectSHA256','designRequest','hostSelections'],'surface stage reference');
 const {prepareSurfaceFootingNativePreview}=await import('../structural-detailing/surface-footing-native-preview.js');
 const input={surfaceRequest:{...surfaceReference,project},footingRequest:{...reference,project},footingMaterialSelections:request.materialSelections};
 let steelReview=null;
 if(request.steelBudgetReview===true){
  const {prepareCoupledSteelBudgetReview}=await import('../structural-detailing/coupled-steel-budget-review.js');
  steelReview=await prepareCoupledSteelBudgetReview(input,null);
 }
 const result=steelReview?.surface.preview??await prepareSurfaceFootingNativePreview(input);
 need(result.projectSHA256===projectSHA256&&result.sourceRevision===project.revision&&result.quantityRelease===false&&result.engineeringApproved===false&&result.physicalBIMWriteback===false,'combined candidate source or scope mismatch');
 const prefix='footing-stage/',ids=result.elements.map(e=>e.id),batches=[];
 const index={format:'tensorarchitect-surface-footing-stage/1',scope:'surface-and-footing',projectSHA256,sourceRevision:project.revision,workspaceSHA256:report.workspaceSHA256,requestSHA256:await hashJSON(request),combinationSHA256:result.combinationSHA256,combinationInputSHA256:result.combinationInputSHA256,elementsSHA256:result.elementsSHA256,hostCount:result.coverage.length,candidateHostCount:result.coverage.filter(x=>x.barCount>0).length,unmappedAnalysisCount:result.unmappedAnalysisObjects.length,barCount:ids.length,physicalCount:0,candidateModelSHA256:null,batches,status:'no-eligible-candidate',engineeringApproved:false,readyForConstruction:false,quantityRelease:false,wholeBuildingVerified:false,modelAdopted:false};
 if(ids.length){
  let candidate=project;
  for(let start=0;start<ids.length;start+=300){
   const elements=result.elements.slice(start,start+300),fromRevision=candidate.revision;
   candidate=applyBimCommands(candidate,elements.map(value=>({op:'add',collection:'elements',value})),{expectedRevision:fromRevision});
   batches.push({fromRevision,toRevision:candidate.revision,count:elements.length,elementsSHA256:await hashJSON(elements)});
  }
  const qty=bimQuantities(candidate,{objectIds:ids});
  need(qty.totals.physicalCount===0&&qty.reviewOnlyTotals?.count===ids.length,'combined candidate cannot enter physical quantities');
  const ifc=exportBIMIFC(candidate,{createdAt:report.createdAt}),native=importBIMIFC(ifc),digest=await hashJSON(candidate);
  need(native.validation.status==='passed'&&await hashJSON(native.project)===digest,'combined IFC readback mismatch');
  index.candidateModelSHA256=digest;index.status='reference-candidate-generated';
  add(prefix+'combined-candidate.tensorarchitect-building.json',json(candidate));add(prefix+'combined-candidate.ifc',ifc,'application/x-step');
 }
 if(steelReview){
  const {report:steel,file,reviewSHA256}=steelReview;
  need(steel.projectSHA256===projectSHA256&&steel.sourceRevision===project.revision&&steel.combinationSHA256===result.combinationSHA256&&steel.quantityRelease===false&&steel.engineeringApproved===false&&steel.budgetAmount===null,'steel review source or scope mismatch');
  need(steel.rows.every(r=>r.quantityClass==='review-only'&&r.physicalQuantity===null&&r.unitRate===null&&r.cost===null),'steel review cannot enter physical budget');
  need(file.name==='coupled-steel-budget-review.csv'&&file.byteCount===utf8.encode(file.content).length&&file.sha256===await sha256(file.content)&&reviewSHA256===await hashJSON({report:steel,file}),'steel review file mismatch');
  index.steelBudgetReview={reviewSHA256,rowCount:steel.rows.length,missingCount:steel.rows.filter(r=>r.nominalKg===null).length,quantityRelease:false,budgetAmount:null};
  add(prefix+'steel-budget-review.json',json(steel));add(prefix+file.name,file.content,'text/csv');
 }
 if(result.frameActionFile){
  const f=result.frameActionFile,rc=result.surface.frameSectionReference;
  need(rc&&rc.sourceModelSHA256===projectSHA256&&rc.sourceRevision===project.revision&&rc.combinationResultSHA256===result.combinationSHA256&&rc.combinationInputSHA256===result.combinationInputSHA256,'frame section source mismatch');
  need(f.name==='native-frame-actions.csv'&&f.bytes===utf8.encode(f.content).length&&f.sha256===await sha256(f.content),'frame action file mismatch');
  const name=prefix+f.name;
  index.frameActions={name,bytes:f.bytes,sha256:f.sha256,memberCount:rc.members.length,stationCount:rc.members.reduce((n,m)=>n+m.actions.length,0),blockedCount:rc.blockedMembers?.length??0,omittedCount:rc.omittedMemberIds.length,referenceOnly:true};
  add(name,f.content,'text/csv');
 }
 need(await hashJSON(project)===projectSHA256,'source model modified by candidate');
 add(prefix+'request.json',json(request));add(prefix+'source-receipt.json',json(index));add(prefix+'candidate-result.json',json(result));
 add(prefix+'coverage.csv',result.coverageFile.content,'text/csv');
 return index;
}
