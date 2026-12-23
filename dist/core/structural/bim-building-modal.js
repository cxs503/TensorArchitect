/** WP-010: current BIM combination replay -> existing coupled modal/spectrum review. SI. */
import {runPreparedBimBuildingCombinations} from './bim-building-load-combinations.js';
import {reviewBuildingModal} from './building-modal-review.js';
import {readAdditionalNodalMass} from './additional-nodal-mass.js';
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,csv} from '../production-data.js';
export async function reviewBimBuildingModal(raw){
 const p=plain(structuredClone(checkJSON(raw)),['combinationInput','expectedCombinationReportSHA256','modalReview'],'BIM modal review');
 const fresh=await runPreparedBimBuildingCombinations(p.combinationInput),r=fresh.report;
 if(fresh.reportSHA256!==p.expectedCombinationReportSHA256)throw new RangeError('Stale or changed BIM combination report');
 if(r.combinations&&Object.hasOwn(p.modalReview,'additionalNodalMass')){
  const bound=readAdditionalNodalMass(p.modalReview.additionalNodalMass,r.projectSHA256,r.sourceRevision);
  const project=normalizeBuildingProject(p.combinationInput.cases[0].input.project),lookup=new Map(project.bim.elements.map(v=>[v.id,v]));
  for(const v of bound.entries){
   const o=lookup.get(v.objectId);
   if(!o||o.phase==='demolished'||!['equipment','furniture','pipe','duct','cabletray','covering','railing'].includes(o.category))throw new RangeError('Additional mass requires supported current native BIM object '+v.objectId);
  }
 }
 const modal=r.combinations?await reviewBuildingModal({...r,stageCalculated:true},p.modalReview):null;
 const report={format:'tensorarchitect-bim-building-modal-review',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,combinationReportSHA256:fresh.reportSHA256,combinationResultSHA256:r.combinationResultSHA256,inputSHA256:await hashJSON(p),status:modal?'candidate-modal-review':'upstream-blocked',upstreamGaps:r.gaps,modal,wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Only the explicitly selected current static combination, elastic modal basis and supplied spectrum direction are reviewed. No inferred mass, spectrum, design combinations or normative approval.']};
 checkJSON(report);
 const prefix=[r.projectSHA256,r.sourceRevision,fresh.reportSHA256],files={'modal-review.json':JSON.stringify(report,null,2)+'\n','modal-gaps.csv':csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','category','objectId','message'],...r.gaps.map(g=>[...prefix,g.caseId,g.category,g.objectId,g.message])])};
 if(modal){const s=modal.spectrumReview;files['modal-modes.csv']=csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','modelSHA256','mode','frequencyHz','periodS','relativeResidual','effectiveMassXKg','effectiveMassYKg','effectiveMassZKg'],...modal.result.modes.map(m=>[...prefix,modal.caseId,modal.result.modelSHA256,m.mode,m.frequencyHz,m.periodS,m.relativeResidual,...m.effectiveMassKg])]);if(s){files['spectrum-drift.csv']=csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','direction','pairId','lowerNodeId','upperNodeId','heightM','peakRelativeDisplacementM','peakDriftRatio'],...s.driftPairs.map(d=>[...prefix,modal.caseId,s.direction,d.id,d.lowerNodeId,d.upperNodeId,d.heightM,d.peakRelativeDisplacementM,d.peakDriftRatio])]);}}
 if(modal?.modeExpansion){const e=modal.modeExpansion,t=modal.spectrumReview.modeTruncationReview;files['modal-expansion.csv']=csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','status','freeDofs','solvedModeCount','prefixModeCount','representedMassRatio','maximumRepresentableRatio','minimumModeledMassRatio','responsePassed'],...(t?.prefixes??[{modeCount:e.solvedModeCount,representedMassRatio:e.representedMassRatio}]).map((v,i)=>[...prefix,modal.caseId,e.status,e.availableFreeDofs,e.solvedModeCount,v.modeCount,v.representedMassRatio,e.maximumRepresentableRatio,e.minimumModeledMassRatio,i?t.comparisons[i-1].passed:null])]);}
 if(modal?.result.additionalNodalMass){const a=modal.result.additionalNodalMass;files['additional-nodal-mass.csv']=csv([['projectSHA256','sourceRevision','combinationReportSHA256','caseId','objectId','frameNodeId','massKg','nodeXM','nodeYM','nodeZM','source'],...a.entries.map(v=>[...prefix,modal.caseId,v.objectId,v.nodeId,v.massKg,...v.nodePositionM,v.source])]);}
 return {report,reportSHA256:await hashJSON(report),files};
}
