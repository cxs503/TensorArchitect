/** WP-011: current explicit equipment gravity -> discrete RC frame witnesses. */
import {freshBimEquipmentCombination} from '../structural/bim-equipment-gravity.js';
import {replayRcMultiSurfaceFrameFromFreshCombination,rcMultiSurfaceActionsCSV} from './rc-multi-surface-frame-replay.js';
import {checkJSON,plain,hashJSON} from '../production-data.js';
export async function replayBimEquipmentFrameFromFreshGravity(gravity,raw){
 const p=plain(structuredClone(checkJSON(raw)),['expectedGravityReportSHA256','members','invalidSectionPolicy'],'equipment RC mapping');
 const fresh=await freshBimEquipmentCombination(gravity);
 if(p.expectedGravityReportSHA256!==gravity.reportSHA256)throw new RangeError('Stale equipment gravity report');
 const combinationRequest=structuredClone(gravity.combinationReport.combinationRequest);
 const request={format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest,expectedCombinationInputSHA256:await hashJSON(combinationRequest),expectedCombinationResultSHA256:await hashJSON(fresh),members:p.members,...(Object.hasOwn(p,'invalidSectionPolicy')?{invalidSectionPolicy:p.invalidSectionPolicy}:{})};
 const replay=await replayRcMultiSurfaceFrameFromFreshCombination(request,fresh);
 if(replay.sourceRevision!==gravity.report.sourceRevision||replay.sourceModelSHA256!==gravity.report.projectSHA256)throw new RangeError('Equipment RC source mismatch');
 const report={format:'tensorarchitect-bim-equipment-frame-replay',schemaVersion:1,sourceRevision:replay.sourceRevision,sourceModelSHA256:replay.sourceModelSHA256,gravityReportSHA256:gravity.reportSHA256,combinationResultSHA256:replay.combinationResultSHA256,frameReplaySHA256:await hashJSON(replay),memberCount:replay.members.length,omittedMemberIds:replay.omittedMemberIds,unproven:replay.unproven,engineeringApproved:false,readyForConstruction:false};
 return {report,reportSHA256:await hashJSON(report),replayRequest:request,replay,files:{'equipment-frame-actions.csv':rcMultiSurfaceActionsCSV(replay),'equipment-frame-replay.json':JSON.stringify(report,null,2)+'\n'}};
}
