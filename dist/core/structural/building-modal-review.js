/** Optional modal witness for an explicitly selected, freshly solved BIM-bound combination.
 * No automatic mass assignment, spectrum or approval. SI.
 */
import {checkJSON,plain,hashJSON,id,text} from '../production-data.js';
import {reviewCoupledSpectrum,reviewCoupledSurfaceActions} from './building-spectrum-review.js';
import {assembleMultiSurfaceModalSystem,solveMultiSurfaceModal} from './multi-surface-modal.js';

export async function reviewBuildingModal(coupled,raw){
 const p=plain(structuredClone(checkJSON(raw)),['caseId','expectedCombinationResultSHA256','surfaceMass','modeCount','source','spectrumReview','residualMassReview','surfaceForceReview'],'building modal review');
 const fail=message=>{throw new RangeError(message);};
 if(Object.hasOwn(p,'surfaceForceReview')&&!Object.hasOwn(p,'spectrumReview'))fail('Surface actions require current spectrum review');
 id(p.caseId,'modal combination ID');text(p.source,'modal review source',4000);
 if(!coupled||coupled.stageCalculated!==true||coupled.combinations?.format!=='tensorarchitect-multi-surface-load-combinations-result')fail('Current coupled calculation required for modal review');
 const c=structuredClone(checkJSON(coupled.combinations)),sha=await hashJSON(c);
 if(sha!==p.expectedCombinationResultSHA256||sha!==coupled.combinationResultSHA256||
    c.sourceRevision!==coupled.sourceRevision||c.sourceModelSHA256!==coupled.projectSHA256)fail('Stale modal combination result binding');
 const selected=c.results.filter(v=>v.id===p.caseId);
 if(selected.length!==1)fail('Explicit unique solved combination required for modal review');
 const {request,result:staticResult}=selected[0];
 if(request.expectedSourceRevision!==c.sourceRevision||request.expectedSourceModelSHA256!==c.sourceModelSHA256||
    request.expectedModelSHA256!==staticResult.modelSHA256||await hashJSON(request.model)!==request.expectedModelSHA256)
   fail('Modal case model/source binding differs from static calculation');
 const requestModal={format:'tensorarchitect-multi-surface-modal',schemaVersion:1,staticRequest:request,
   surfaceMass:p.surfaceMass,modeCount:p.modeCount,...(Object.hasOwn(p,'residualMassReview')?{residualMassReview:p.residualMassReview}:{})};
 const result=await solveMultiSurfaceModal(requestModal);
 if(result.modelSHA256!==request.expectedModelSHA256||result.sourceModelSHA256!==c.sourceModelSHA256||
    result.sourceRevision!==c.sourceRevision||result.inputSHA256!==await hashJSON(requestModal))
   fail('Modal result does not match selected current case');
 const spectrumReview=Object.hasOwn(p,'spectrumReview')?reviewCoupledSpectrum(result,staticResult.frameNodes,p.spectrumReview,request.model):null;
 const surfaceForceReview=Object.hasOwn(p,'surfaceForceReview')?reviewCoupledSurfaceActions(result,spectrumReview,(await assembleMultiSurfaceModalSystem(requestModal)).s,p.surfaceForceReview):null;
 return {format:'tensorarchitect-building-modal-review',schemaVersion:1,caseId:p.caseId,source:p.source,
   combinationResultSHA256:sha,staticResultSHA256:await hashJSON(staticResult),request:requestModal,result,...(spectrumReview?{spectrumReview}:{}),...(surfaceForceReview?{surfaceForceReview}:{}),
   wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
}
