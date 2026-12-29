/** WP-010: one explicit equipment mass receipt for gravity and elastic dynamics. SI, candidate only. */
import {checkJSON,plain,hashJSON} from '../production-data.js';
import {replayBimEquipmentGravity} from './bim-equipment-gravity.js';
import {reviewBimBuildingModal} from './bim-building-modal.js';
export async function replayBimEquipmentCoupled(raw){
 const p=plain(structuredClone(checkJSON(raw)),['gravity','modalReview'],'coupled equipment replay');
 const m=plain(p.modalReview,['caseId','source','surfaceMass','modeCount','spectrumReview','residualMassReview','surfaceForceReview','modeExpansion'],'coupled modal settings');
 const g=await replayBimEquipmentGravity(p.gravity);
 if(g.report.status!=='candidate-gravity-replayed'||!g.combinationReport.combinations)throw new RangeError('Equipment gravity replay blocked');
 const factor=g.report.factors.find(v=>v.combinationId===m.caseId);
 if(!factor||factor.factor===0)throw new RangeError('Explicit nonzero equipment gravity combination required for coupled replay');
 const d=await reviewBimBuildingModal({combinationInput:g.combinationInput,expectedCombinationReportSHA256:g.report.revisedReportSHA256,modalReview:{...m,expectedCombinationResultSHA256:g.combinationReport.combinationResultSHA256,additionalNodalMass:p.gravity.mass}});
 const a=g.report.attachments.map(v=>[v.objectId,v.frameNodeId,v.supportObjectId,v.massKg]);
 const b=d.report.additionalMassAttachmentReview?.entries.map(v=>[v.objectId,v.frameNodeId,v.supportObjectId,v.massKg]);
 if(d.report.status!=='candidate-modal-review'||!b||await hashJSON(a)!==await hashJSON(b)||d.report.projectSHA256!==g.report.projectSHA256||d.report.sourceRevision!==g.report.sourceRevision||d.report.combinationReportSHA256!==g.report.revisedReportSHA256)throw new RangeError('Static and modal equipment receipt mismatch');
 const report={format:'tensorarchitect-bim-equipment-coupled-replay',schemaVersion:1,status:'candidate-coupled-replayed',projectSHA256:g.report.projectSHA256,sourceRevision:g.report.sourceRevision,inputSHA256:await hashJSON(p),gravityReportSHA256:g.reportSHA256,modalReportSHA256:d.reportSHA256,combinationReportSHA256:g.report.revisedReportSHA256,combinationId:m.caseId,attachments:a.map(([objectId,frameNodeId,supportObjectId,massKg])=>({objectId,frameNodeId,supportObjectId,massKg})),engineeringApproved:false,readyForConstruction:false,limitations:['Shared modeled mass and support receipt only; not physical support approval, seismic design combination, second-order analysis or full-building acceptance.']};
 return {report,reportSHA256:await hashJSON(report),gravityReport:g.report,combinationReport:g.combinationReport,modalReport:d.report,files:{...g.files,...d.files,'equipment-coupled-replay.json':JSON.stringify(report,null,2)+'\n'}};
}
