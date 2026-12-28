/** Optional modal witness for an explicitly selected, freshly solved BIM-bound combination.
 * No automatic mass assignment, spectrum or approval. SI.
 */
import {checkJSON,plain,hashJSON,id,text,finite} from '../production-data.js';
import {reviewCoupledSpectrum,reviewCoupledSurfaceActions} from './building-spectrum-review.js';
import {assembleMultiSurfaceModalSystem,solveMultiSurfaceModal} from './multi-surface-modal.js';
import {readAdditionalNodalMass} from './additional-nodal-mass.js';
import {normalizeBuildingProject} from '../building-project.js';
import {reviewBimMassAttachments} from './bim-nodal-mass-attachment.js';

export async function reviewBuildingModal(coupled,raw,projectInput=null){
 const p=plain(structuredClone(checkJSON(raw)),['caseId','expectedCombinationResultSHA256','surfaceMass','modeCount','source','spectrumReview','residualMassReview','surfaceForceReview','modeExpansion','additionalNodalMass'],'building modal review');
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
 let attachmentReview=null;
 if(Object.hasOwn(p,'additionalNodalMass')){
  const bound=readAdditionalNodalMass(p.additionalNodalMass,c.sourceModelSHA256,c.sourceRevision);
  const responseRequested=['spectrumReview','residualMassReview','surfaceForceReview','modeExpansion'].some(k=>Object.hasOwn(p,k));
  if(!projectInput)fail('Current BIM project required for additional mass attachment review');
  const project=normalizeBuildingProject(projectInput);
  if(await hashJSON(project)!==c.sourceModelSHA256||project.revision!==c.sourceRevision)fail('Stale mass attachment project context');
  attachmentReview=reviewBimMassAttachments(project,selected[0],bound);
  if(responseRequested&&!attachmentReview.spectrumCandidateEligible)fail('Additional mass attachment review withheld. Resolve the modeled support before coupled response');
 }
 const requestModal={format:'tensorarchitect-multi-surface-modal',schemaVersion:1,staticRequest:request,
   surfaceMass:p.surfaceMass,modeCount:p.modeCount,...(Object.hasOwn(p,'additionalNodalMass')?{additionalNodalMass:p.additionalNodalMass}:{}),...(Object.hasOwn(p,'residualMassReview')?{residualMassReview:p.residualMassReview}:{})};
 // Bounded prefix refinement of one dense eigenbasis. The cap is a user budget, not a design threshold.
 let expansion=null,spectrumInput=p.spectrumReview,surfaceInput=p.surfaceForceReview;
 if(Object.hasOwn(p,'modeExpansion')){
  const q=plain(p.modeExpansion,['maximumModeCount','source','relativeTolerance','absoluteTolerances','surfaceAbsoluteTolerances'],'mode expansion');
  text(q.source,'mode expansion source',4000);
  const initial=finite(p.modeCount,'initial mode count',1,250),maximum=finite(q.maximumModeCount,'maximum mode count',initial,250);
  if(!Number.isInteger(initial)||!Number.isInteger(maximum))fail('Integer mode expansion counts required');
  if(!spectrumInput||Object.hasOwn(spectrumInput,'modeTruncationReview'))fail('Mode expansion requires spectrum and no competing truncation plan');
  finite(q.relativeTolerance,'mode expansion relative tolerance',0,1);
  const tolerance=plain(q.absoluteTolerances,['displacementM','driftRatio','forceN','momentNm'],'mode expansion tolerances');
  for(const k of ['displacementM','driftRatio','forceN','momentNm'])finite(tolerance[k],k+' absolute tolerance',1e-15,1e6);
  const probe=await assembleMultiSurfaceModalSystem({...requestModal,modeCount:1});
  const free=probe.s.free.length,limit=Math.min(maximum,free),counts=[Math.min(initial,limit)];
  while(counts.at(-1)<limit){const next=counts.length===7?limit:Math.min(limit,counts.at(-1)*2);counts.push(next);}
  if(Object.hasOwn(q,'surfaceAbsoluteTolerances')){
   if(!surfaceInput||Object.hasOwn(surfaceInput,'modeTruncationReview'))fail('Surface mode expansion requires surface force review and no competing truncation plan');
   const keys=['stressPa','membraneForceNPerM','plateMomentNmPerM','transverseShearNPerM'];
   const values=plain(q.surfaceAbsoluteTolerances,keys,'surface mode expansion tolerances');
   for(const k of keys)finite(values[k],k+' absolute tolerance',1e-15,1e6);
   if(counts.length>1)surfaceInput={...surfaceInput,modeTruncationReview:{source:q.source,modeCounts:counts,relativeTolerance:q.relativeTolerance,absoluteTolerances:values}};
  }
  requestModal.modeCount=limit;
  if(counts.length>1)spectrumInput={...spectrumInput,modeTruncationReview:{source:q.source,modeCounts:counts,relativeTolerance:q.relativeTolerance,absoluteTolerances:tolerance}};
  expansion={source:q.source,requestedInitialModeCount:initial,requestedMaximumModeCount:maximum,availableFreeDofs:free,solvedModeCount:limit,modeCounts:counts,relativeTolerance:q.relativeTolerance,absoluteTolerances:tolerance};
 }
 const result=await solveMultiSurfaceModal(requestModal);
 if(result.modelSHA256!==request.expectedModelSHA256||result.sourceModelSHA256!==c.sourceModelSHA256||
    result.sourceRevision!==c.sourceRevision||result.inputSHA256!==await hashJSON(requestModal))
   fail('Modal result does not match selected current case');
 const spectrumReview=Object.hasOwn(p,'spectrumReview')?reviewCoupledSpectrum(result,staticResult.frameNodes,spectrumInput,request.model):null;
 if(expansion){
  const m=spectrumReview.massCheck,t=spectrumReview.modeTruncationReview,ceiling=m.projectedKg/m.representedKg;
  Object.assign(expansion,{representedMassRatio:m.ratio,maximumRepresentableRatio:ceiling,minimumModeledMassRatio:m.minimumModeledMassRatio,massPassed:m.passed,responsePassed:t?.responsePassed??null,
   status:ceiling+1e-10<m.minimumModeledMassRatio?'projected-mass-ceiling-below-target':!m.passed?'mode-budget-mass-insufficient':!t?'no-distinct-prefix-comparison':!t.responsePassed?'prefix-response-not-converged':'candidate-prefix-converged',completeSpectrumVerified:false,engineeringApproved:false});
 }
 const surfaceForceReview=Object.hasOwn(p,'surfaceForceReview')?reviewCoupledSurfaceActions(result,spectrumReview,(await assembleMultiSurfaceModalSystem(requestModal)).s,surfaceInput):null;
 if(expansion&&surfaceForceReview){
  const t=surfaceForceReview.modeTruncationReview;
  const samePrefixes=Boolean(t&&t.prefixes.length===expansion.modeCounts.length&&t.prefixes.every((v,i)=>v.modeCount===expansion.modeCounts[i]));
  const surfacePassed=samePrefixes?t.passed:null;
  Object.assign(expansion,{surfacePrefixPlanMatches:samePrefixes,surfaceResponsePassed:samePrefixes?t.responsePassed:null,surfaceMassPassed:samePrefixes?t.massPassed:null,surfacePassed});
  if(expansion.status==='candidate-prefix-converged'&&surfacePassed!==true)expansion.status=samePrefixes?'surface-prefix-response-not-converged':'surface-prefix-evidence-missing';
 }
 return {format:'tensorarchitect-building-modal-review',schemaVersion:1,caseId:p.caseId,source:p.source,
   combinationResultSHA256:sha,staticResultSHA256:await hashJSON(staticResult),request:requestModal,result,...(attachmentReview?{additionalMassAttachmentReview:attachmentReview}:{}),...(expansion?{modeExpansion:expansion}:{}),...(spectrumReview?{spectrumReview}:{}),...(surfaceForceReview?{surfaceForceReview}:{}),
   wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
}
