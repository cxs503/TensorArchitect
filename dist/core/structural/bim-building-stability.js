/** WP-010: freshly replayed BIM combinations -> conditional frame initial-stress stability.
 * No inferred loads, geometric stiffness of walls/plates, or regulatory approval. */
import {runPreparedBimBuildingCombinations} from './bim-building-load-combinations.js';
import {solveMultiSurfaceFrameStability} from './coupled-frame-stability.js';
import {checkJSON,plain,finite,text,hashJSON,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
export async function reviewBimBuildingStability(raw){
 const p=plain(structuredClone(checkJSON(raw)),['combinationInput','expectedCombinationReportSHA256','maxLoadFactor','searchSource'],'BIM stability review');
 const maxLoadFactor=finite(p.maxLoadFactor,'maximum proportional search factor',1,1e9),searchSource=text(p.searchSource,'explicit search range source',4000);
 const fresh=await runPreparedBimBuildingCombinations(p.combinationInput),r=fresh.report;
 if(fresh.reportSHA256!==p.expectedCombinationReportSHA256)fail('Stale or changed BIM combination report');
 const reviews=[];
 for(const c of r.combinations?.results??[]){
  const identity={combinationId:c.id,source:c.source,factors:c.factors,modelSHA256:c.result.modelSHA256};
  // A global identity mismatch is never downgraded to a local numerical failure.
  if(c.request.expectedModelSHA256!==identity.modelSHA256)fail('Invalid static combination identity');
  let stability;
  try{stability=await solveMultiSurfaceFrameStability({format:'tensorarchitect-multi-surface-frame-stability',schemaVersion:1,staticRequest:c.request,referenceSource:c.source,maxLoadFactor});}
  catch(e){if(!(e instanceof RangeError))throw e;reviews.push({...identity,status:'stability-not-demonstrated',reason:e.message,stability:null});continue;}
  if(stability.modelSHA256!==identity.modelSHA256||stability.sourceModelSHA256!==r.projectSHA256||stability.sourceRevision!==r.sourceRevision||stability.caseId!==c.id)fail('Stability replay source mismatch');
  const members=c.result.frameMembers;
  if(stability.referenceAxialForces.length!==members.length||stability.referenceAxialForces.some((v,i)=>v.id!==members[i].id||v.objectId!==members[i].objectId||Math.abs(v.compressionN-members[i].localEndForces[0])>1e-10*Math.max(1,Math.abs(v.compressionN),Math.abs(members[i].localEndForces[0]))))fail('Stability reference axial force mismatch');
  reviews.push({...identity,status:stability.status,reason:null,stability});
 }
 const detected=reviews.filter(v=>v.stability?.criticalLoadFactorEstimate!=null).sort((a,b)=>a.stability.criticalLoadFactorEstimate-b.stability.criticalLoadFactorEstimate);
 const failed=reviews.filter(v=>!v.stability),unstable=reviews.filter(v=>v.stability?.stableAtReference===false),undetected=reviews.filter(v=>v.stability&&v.stability.criticalLoadFactorEstimate===null);
 const report={format:'tensorarchitect-bim-building-stability-review',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,combinationReportSHA256:fresh.reportSHA256,combinationResultSHA256:r.combinationResultSHA256,inputSHA256:await hashJSON(p),maxLoadFactor,searchSource,status:r.status==='blocked'?'upstream-blocked':unstable.length?'requires-correction':failed.length?'partial-stability-review':undetected.length?'candidate-finite-search':'candidate-initial-stress',upstreamGaps:r.gaps,reviews,minimumDetectedFactor:detected.length?{combinationId:detected[0].combinationId,value:detected[0].stability.criticalLoadFactorEstimate}:null,stableAtAllReferences:unstable.length?false:!reviews.length||failed.length?null:true,wholeBuildingVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Numerical proportional frame axial initial-stress review only. Wall, plate and foundation elastic tangent retained; wall/plate geometric stiffness, contact changes, imperfections and second-order equilibrium excluded.','No detection within a finite search is not infinite capacity. A numerical failure is not a proof of instability. No normative safety factor or seismic verification.']};
 checkJSON(report);
 const prefix=[r.projectSHA256,r.sourceRevision,fresh.reportSHA256],files={'stability-review.json':JSON.stringify(report,null,2)+'\n','stability-combinations.csv':csv([['projectSHA256','sourceRevision','combinationReportSHA256','combinationId','modelSHA256','status','stableAtReference','criticalFactor','positiveDefiniteThrough','notPositiveDefiniteAt','searchLimit','reason'],...reviews.map(v=>[...prefix,v.combinationId,v.modelSHA256,v.status,v.stability?.stableAtReference,v.stability?.criticalLoadFactorEstimate,v.stability?.bracket?.positiveDefiniteThrough,v.stability?.bracket?.notPositiveDefiniteAt,maxLoadFactor,v.reason])]),'stability-gaps.csv':csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','category','objectId','message'],...r.gaps.map(g=>[...prefix,g.caseId,g.category,g.objectId,g.message]),...failed.map(v=>[...prefix,v.combinationId,'stability',null,v.reason])])};
 if(reviews.some(v=>v.stability))files['stability-member-axial.csv']=csv([['projectSHA256','sourceRevision','combinationReportSHA256','combinationId','modelSHA256','memberId','objectId','compressionN','lengthM'],...reviews.flatMap(v=>(v.stability?.referenceAxialForces??[]).map(a=>[...prefix,v.combinationId,v.modelSHA256,a.id,a.objectId,a.compressionN,a.lengthM]))]);
 return {report,reportSHA256:await hashJSON(report),files};
}

import {runPreparedBimBuildingUnilateralCombinations} from './bim-building-load-combinations.js';
import {assembleMultiSurfaceUnilateralStaticPrestressReview} from './multi-surface-modal.js';
/** Replay the current BIM combination, not a caller-supplied stress matrix. SI. */
export async function reviewBimBuildingUnilateralPrestress(raw){
 const p=plain(structuredClone(checkJSON(raw)),['combinationInput','expectedCombinationReportSHA256','caseId','source'],'BIM unilateral prestress review');
 const source=text(p.source,'prestress review source',4000),caseId=text(p.caseId,'combination ID',160);
 const fresh=await runPreparedBimBuildingUnilateralCombinations(p.combinationInput),r=fresh.report;
 if(fresh.reportSHA256!==p.expectedCombinationReportSHA256)fail('Stale or changed BIM combination report');
 if(!p.combinationInput.combinations.some(c=>c.id===caseId))fail('Unknown prestress combination');
 let review=null,staticResultSHA256=null,modelSHA256=null;
 if(r.combinations){
  const selected=r.combinations.results.filter(c=>c.id===caseId);
  if(selected.length!==1)fail('Unique solved prestress combination required');
  const {request,result}=selected[0];
  modelSHA256=result.modelSHA256;staticResultSHA256=await hashJSON(result);
  review=await assembleMultiSurfaceUnilateralStaticPrestressReview({format:'tensorarchitect-multi-surface-unilateral-static-prestress',schemaVersion:1,staticRequest:request,unilateralContactSource:r.unilateralContactSource});
  if(review.preloadSHA256!==staticResultSHA256||review.sourceModelSHA256!==r.projectSHA256||review.sourceRevision!==r.sourceRevision||review.modelSHA256!==modelSHA256||review.staticCaseId!==caseId)fail('Prestress replay source mismatch');
 }
 const report={format:'tensorarchitect-bim-unilateral-prestress-review',schemaVersion:1,source,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,combinationReportSHA256:fresh.reportSHA256,combinationResultSHA256:r.combinationResultSHA256,inputSHA256:await hashJSON(p),caseId,modelSHA256,staticResultSHA256,status:review?'candidate-incomplete-prestress-review':'upstream-blocked',upstreamGaps:r.gaps,review,wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Static represented frame and wall prestress only. No mass assumption, full tangent, second-order equilibrium, stability or seismic admission.']};
 checkJSON(report);
 const prefix=[r.projectSHA256,r.sourceRevision,fresh.reportSHA256,caseId,modelSHA256],files={'prestress-review.json':JSON.stringify(report,null,2)+'\n','prestress-gaps.csv':csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','modelSHA256','objectId','missing'],...r.gaps.map(g=>[...prefix,g.objectId,g.message]),...(review?.blocked??[]).map(g=>[...prefix,g.objectId,g.missing])])};
 if(review)files['prestress-member-axial.csv']=csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','modelSHA256','memberId','objectId','axialTensionN'],...review.frameMembers.map(m=>[...prefix,m.id,m.objectId,m.axialTensionN])]);
 return {report,reportSHA256:await hashJSON(report),files};
}

/** Review every explicit combination against one freshly replayed BIM report; SI. */
export async function reviewBimBuildingUnilateralPrestressCombinations(raw){
 const p=plain(structuredClone(checkJSON(raw)),['combinationInput','expectedCombinationReportSHA256','source'],'BIM prestress combinations review');
 const source=text(p.source,'prestress review source',4000),fresh=await runPreparedBimBuildingUnilateralCombinations(p.combinationInput),r=fresh.report;
 if(fresh.reportSHA256!==p.expectedCombinationReportSHA256)fail('Stale or changed BIM combination report');
 const cases=p.combinationInput.combinations,solved=r.combinations?.results??[],reviews=[];
 if(r.combinations&&(solved.length!==cases.length||new Set(solved.map(c=>c.id)).size!==cases.length))fail('Prestress combination coverage mismatch');
 for(const c of cases){
  const row={caseId:c.id,modelSHA256:null,staticResultSHA256:null,status:'upstream-blocked',reason:null,review:null};
  if(r.combinations){
   const selected=solved.find(s=>s.id===c.id);
   if(!selected)fail('Missing solved prestress combination');
   row.modelSHA256=selected.result.modelSHA256;row.staticResultSHA256=await hashJSON(selected.result);
   try{row.review=await assembleMultiSurfaceUnilateralStaticPrestressReview({format:'tensorarchitect-multi-surface-unilateral-static-prestress',schemaVersion:1,staticRequest:selected.request,unilateralContactSource:r.unilateralContactSource});}
   catch(e){if(!(e instanceof RangeError))throw e;row.status='prestress-not-demonstrated';row.reason=e.message;}
   if(row.review){
    const v=row.review;
    if(v.preloadSHA256!==row.staticResultSHA256||v.sourceModelSHA256!==r.projectSHA256||v.sourceRevision!==r.sourceRevision||v.modelSHA256!==row.modelSHA256||v.staticCaseId!==c.id)fail('Prestress replay source mismatch');
    row.status='candidate-incomplete-prestress-review';
   }
  }
  reviews.push(row);
 }
 const report={format:'tensorarchitect-bim-unilateral-prestress-combinations-review',schemaVersion:1,source,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,combinationReportSHA256:fresh.reportSHA256,combinationResultSHA256:r.combinationResultSHA256,inputSHA256:await hashJSON(p),status:!r.combinations?'upstream-blocked':reviews.some(v=>!v.review)?'partial-prestress-review':'candidate-incomplete-prestress-review',reviews,upstreamGaps:r.gaps,wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Represented initial stress only; no full tangent, second-order equilibrium, stability or seismic admission. Numerical blockers are not a proof of instability.']};
 checkJSON(report);
 const prefix=[r.projectSHA256,r.sourceRevision,fresh.reportSHA256],files={'prestress-combinations-review.json':JSON.stringify(report,null,2)+'\n','prestress-combinations.csv':csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','modelSHA256','staticResultSHA256','status','reason'],...reviews.map(v=>[...prefix,v.caseId,v.modelSHA256,v.staticResultSHA256,v.status,v.reason])]),'prestress-combinations-gaps.csv':csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','modelSHA256','objectId','missing'],...r.gaps.map(g=>[...prefix,g.caseId,null,g.objectId,g.message]),...reviews.flatMap(v=>[...(v.reason?[[...prefix,v.caseId,v.modelSHA256,null,v.reason]]:[]),...(v.review?.blocked??[]).map(g=>[...prefix,v.caseId,v.modelSHA256,g.objectId,g.missing])])])};
 if(reviews.some(v=>v.review))files['prestress-combinations-member-axial.csv']=csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','modelSHA256','memberId','objectId','axialTensionN'],...reviews.flatMap(v=>(v.review?.frameMembers??[]).map(m=>[...prefix,v.caseId,v.modelSHA256,m.id,m.objectId,m.axialTensionN]))]);
 return {report,reportSHA256:await hashJSON(report),files};
}
