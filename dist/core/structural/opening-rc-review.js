/** WP-010/011: explicitly reviewed current RC sections after a wall-opening
 * replay. Never transfer old section approvals or component envelopes. */
import {runWholeBuildingStatic} from './whole-building-static.js';
import {checkJSON,plain,hashJSON,canonicalJSON} from '../production-data.js';

export async function runOpeningRevisionRcReview(project,replay,rcReview){
  project=structuredClone(checkJSON(project));
  replay=structuredClone(checkJSON(replay));
  rcReview=structuredClone(checkJSON(rcReview));
  plain(rcReview,['expectedCombinationResultSHA256','members'],'current opening RC review');
  const {result,resultSHA256,after}=replay;
  if(result?.format!=='tensorarchitect-reviewed-opening-replay'||result.schemaVersion!==1||
     result.priorCoupledResultsReusable!==false||result.engineeringApproved!==false||
     await hashJSON(result)!==resultSHA256||result.afterReportSHA256!==after?.reportSHA256||
     await hashJSON(after.report)!==after.reportSHA256)
    throw new RangeError('Invalid opening replay receipt');
  const packet=JSON.parse(after.files['packet.json']);
  if(Object.hasOwn(packet,'rcReview')||Object.hasOwn(packet,'cageReview')||
     await hashJSON(packet)!==after.report.packetSHA256)
    throw new RangeError('Current static-only replay packet required');
  if(!after.report.combinationResultSHA256||rcReview.expectedCombinationResultSHA256!==after.report.combinationResultSHA256)
    throw new RangeError('Stale opening RC combination result');
  // Do not trust supplied force vectors or a self-consistent edited receipt.
  const fresh=await runWholeBuildingStatic(project,packet);
  if(fresh.reportSHA256!==after.reportSHA256)
    throw new RangeError('Opening replay does not match current static solve');
  const current=await runWholeBuildingStatic(project,{...packet,rcReview});
  const book=JSON.parse(current.files['review.json']).calculationBook?.rcBook;
  if(!book||current.report.projectSHA256!==fresh.report.projectSHA256||
     current.report.sourceRevision!==fresh.report.sourceRevision||
     current.report.combinationResultSHA256!==fresh.report.combinationResultSHA256||
     book.combinationResultSHA256!==fresh.report.combinationResultSHA256)
    throw new RangeError('Opening RC result does not match current static solve');
  const receipt={format:'tensorarchitect-opening-rc-review',schemaVersion:1,
    projectSHA256:current.report.projectSHA256,sourceRevision:current.report.sourceRevision,
    openingReplaySHA256:resultSHA256,staticReportSHA256:fresh.reportSHA256,
    combinationResultSHA256:book.combinationResultSHA256,rcBookSHA256:book.rcBookSHA256,
    currentReportSHA256:current.reportSHA256,sectionReviewSHA256:await hashJSON(rcReview),
    engineeringApproved:false,quantityRelease:false,readyForConstruction:false,priorCoupledResultsReusable:false};
  return {receipt,receiptSHA256:await hashJSON(receipt),current,
    files:{...current.files,'opening-rc-review.json':canonicalJSON(receipt)+'\n'}};
}

/** Current-revision transverse steel screening. The explicit RC trial and
 * hoop mapping must both be pinned to the actual revised static replay. */
export async function runOpeningRevisionHoopReview(project,replay,rcReview,hoopReview){
  hoopReview=structuredClone(checkJSON(hoopReview));
  plain(hoopReview,['expectedRcReceiptSHA256','expectedReplaySHA256','members','coverageMode'],'current opening hoop review');
  const {expectedRcReceiptSHA256,...mapping}=hoopReview;
  const rc=await runOpeningRevisionRcReview(project,replay,rcReview);
  const prior=JSON.parse(rc.files['review.json']).calculationBook.rcBook;
  if(rc.receiptSHA256!==expectedRcReceiptSHA256||prior.replaySHA256!==mapping.expectedReplaySHA256)
    throw new RangeError('Stale opening RC receipt or hoop replay');
  const packet=JSON.parse(rc.current.files['packet.json']);
  const current=await runWholeBuildingStatic(project,{...packet,rcReview:{...packet.rcReview,hoopReview:mapping}});
  const book=JSON.parse(current.files['review.json']).calculationBook?.rcBook;
  const hoops=book?.hoopCandidate;
  if(!hoops||current.report.projectSHA256!==rc.receipt.projectSHA256||
     current.report.sourceRevision!==rc.receipt.sourceRevision||
     current.report.combinationResultSHA256!==rc.receipt.combinationResultSHA256||
     book.replaySHA256!==prior.replaySHA256||hoops.replaySHA256!==prior.replaySHA256)
    throw new RangeError('Opening hoop result does not match current RC replay');
  const receipt={format:'tensorarchitect-opening-hoop-review',schemaVersion:1,
    projectSHA256:rc.receipt.projectSHA256,sourceRevision:rc.receipt.sourceRevision,
    openingRcReceiptSHA256:rc.receiptSHA256,combinationResultSHA256:rc.receipt.combinationResultSHA256,
    replaySHA256:book.replaySHA256,rcBookSHA256:book.rcBookSHA256,currentReportSHA256:current.reportSHA256,
    hoopReviewSHA256:await hashJSON(hoopReview),hoopResultSHA256:await hashJSON(hoops),
    engineeringApproved:false,quantityRelease:false,readyForConstruction:false,priorCoupledResultsReusable:false};
  return {receipt,receiptSHA256:await hashJSON(receipt),current,
    files:{...current.files,'opening-rc-review.json':rc.files['opening-rc-review.json'],
      'opening-hoop-review.json':canonicalJSON(receipt)+'\n'}};
}
