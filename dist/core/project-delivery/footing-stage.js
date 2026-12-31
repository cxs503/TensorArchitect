/** Reuse native footing candidates in the frozen stage; never adopt or price review-only steel. */
import {checkJSON,plain,hashJSON,json,csv} from '../production-data.js';
import {applyBimCommands,bimQuantities} from '../bim-model.js';
import {exportBIMIFC,importBIMIFC} from '../bim-exchange.js';
import {prepareBimFootingNativeBars} from '../structural-detailing/bim-footing-native-bars.js';
const need=(ok,message)=>{if(!ok)throw new RangeError('Footing stage: '+message);};
export async function addFootingStage(workspace,report,request,add){
 checkJSON(request);plain(request,['expectedWorkspaceSHA256','reference','materialSelections'],'footing stage request');
 const project=workspace.project,projectSHA256=await hashJSON(project);
 need(project&&await hashJSON(workspace)===request.expectedWorkspaceSHA256&&report.workspaceSHA256===request.expectedWorkspaceSHA256,'stale workspace');
 const reference=plain(request.reference,['expectedProjectSHA256','combinationRequest','expectedCombinationSHA256','assignments','ledgers','trials','conditions'],'footing stage reference');
 need(reference.expectedProjectSHA256===projectSHA256,'stale model');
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
