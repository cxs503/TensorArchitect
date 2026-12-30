/** WP-010/011: explicitly reviewed current RC sections after a wall-opening
 * replay. Never transfer old section approvals or component envelopes. */
import {runWholeBuildingStatic} from './whole-building-static.js';
import {memberActionDelta} from './opening-reviewed-replay.js';
import {runReviewedFloorCoupledHoopsFromConditions} from './reviewed-floor-coupled.js';
import {createDesignProduction} from '../design-production.js';
import {checkJSON,plain,hashJSON,canonicalJSON} from '../production-data.js';

export async function runOpeningRevisionRcReview(project,replay,rcReview){
  project=structuredClone(checkJSON(project));
  replay=structuredClone(checkJSON(replay));
  rcReview=structuredClone(checkJSON(rcReview));
  plain(rcReview,['expectedCombinationResultSHA256','members'],'current opening RC review');
  const {result,resultSHA256,before,after,files}=replay;
  if(result?.format!=='tensorarchitect-reviewed-opening-replay'||result.schemaVersion!==1||
     result.priorCoupledResultsReusable!==false||result.engineeringApproved!==false||
     await hashJSON(result)!==resultSHA256||result.afterReportSHA256!==after?.reportSHA256||
     await hashJSON(after.report)!==after.reportSHA256)
    throw new RangeError('Invalid opening replay receipt');
  // Check both sides and the declared change files before accepting downstream
  // design evidence. This is consistency validation, not an independent replay
  // of the old project (which is not supplied to this API).
  const impact=JSON.parse(files?.['opening-revision-impact.json']??'null');
  const delta=JSON.parse(files?.['opening-member-action-delta.json']??'null');
  const old=before?.report,now=after.report;
  if(!old||!impact||!delta||await hashJSON(old)!==before.reportSHA256||
     result.beforeReportSHA256!==before.reportSHA256||await hashJSON(impact)!==result.impactSHA256||
     await hashJSON(delta)!==result.memberActionDeltaSHA256||
     files['opening-reviewed-replay.json']!==canonicalJSON(result)+'\n'||
     old.projectId!==now.projectId||!(old.sourceRevision<now.sourceRevision)||
     impact.before?.id!==old.projectId||impact.after?.id!==now.projectId||
     impact.before?.revision!==old.sourceRevision||impact.after?.revision!==now.sourceRevision||
     impact.before?.sha256!==old.projectSHA256||impact.after?.sha256!==now.projectSHA256||
     delta.projectId!==now.projectId||delta.beforeRevision!==old.sourceRevision||delta.afterRevision!==now.sourceRevision||
     delta.beforeReportSHA256!==before.reportSHA256||delta.afterReportSHA256!==after.reportSHA256||
     delta.beforeProjectSHA256!==old.projectSHA256||delta.afterProjectSHA256!==now.projectSHA256)
    throw new RangeError('Invalid opening replay provenance');
  // Bind actual action tables to both report digests before using the delta.
  // A rehashed delta is not evidence of the arithmetic or coverage.
  for(const side of [before,after]){
    const {reviewSHA256,...body}=JSON.parse(side.files?.['review.json']??'{}');
    if(!reviewSHA256||reviewSHA256!==side.report.reviewSHA256||await hashJSON(body)!==reviewSHA256)
      throw new RangeError('Invalid opening review body');
  }
  if(canonicalJSON(memberActionDelta(before,after))!==canonicalJSON(delta))
    throw new RangeError('Invalid opening action delta');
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

/** Explicit current opening cage references, never automatic BIM adoption. */
export async function runOpeningRevisionCageReview(project,replay,rcReview,hoopReview,cageReview){
  [project,replay,rcReview,hoopReview,cageReview]=[project,replay,rcReview,hoopReview,cageReview].map(v=>structuredClone(checkJSON(v)));
  plain(cageReview,['expectedHoopReceiptSHA256','assignments'],'current opening cage review');
  if(Object.hasOwn(hoopReview,'coverageMode'))throw new RangeError('Cage references require complete reviewed hoop mappings');
  const hoop=await runOpeningRevisionHoopReview(project,replay,rcReview,hoopReview);
  if(cageReview.expectedHoopReceiptSHA256!==hoop.receiptSHA256)throw new RangeError('Stale opening hoop receipt');
  const packet=JSON.parse(hoop.files['packet.json']);
  const {review,conditions,geometrySources,rcReview:{members,hoopReview:mapping}}=packet;
  const h=await runReviewedFloorCoupledHoopsFromConditions(createDesignProduction({project}),review,conditions,geometrySources,members,mapping);
  if(h.receipt.projectSHA256!==hoop.receipt.projectSHA256||h.receipt.sourceRevision!==hoop.receipt.sourceRevision||
     h.receipt.combinationResultSHA256!==hoop.receipt.combinationResultSHA256||h.receipt.replaySHA256!==hoop.receipt.replaySHA256||
     h.receipt.hoopResultSHA256!==hoop.receipt.hoopResultSHA256)
    throw new RangeError('Opening cage hoop source mismatch');
  const current=await runWholeBuildingStatic(project,{...packet,cageReview:{expectedReceiptSHA256:h.receiptSHA256,assignments:cageReview.assignments}});
  const book=JSON.parse(current.files['review.json']).calculationBook?.rcBook;
  const cages=current.report.memberReview?.cages;
  if(!cages||current.report.projectSHA256!==hoop.receipt.projectSHA256||current.report.sourceRevision!==hoop.receipt.sourceRevision||
     current.report.combinationResultSHA256!==hoop.receipt.combinationResultSHA256||book?.rcBookSHA256!==hoop.receipt.rcBookSHA256||
     await hashJSON(JSON.parse(current.files['cages/manifest.json']))!==cages.manifestSHA256)
    throw new RangeError('Opening cage result does not match current hoop replay');
  const receipt={format:'tensorarchitect-opening-cage-review',schemaVersion:1,
    projectSHA256:hoop.receipt.projectSHA256,sourceRevision:hoop.receipt.sourceRevision,
    openingHoopReceiptSHA256:hoop.receiptSHA256,reviewedHoopReceiptSHA256:h.receiptSHA256,
    combinationResultSHA256:hoop.receipt.combinationResultSHA256,rcBookSHA256:book.rcBookSHA256,
    cageReviewSHA256:await hashJSON(cageReview),cageManifestSHA256:cages.manifestSHA256,currentReportSHA256:current.reportSHA256,
    engineeringApproved:false,quantityRelease:false,readyForConstruction:false,priorCoupledResultsReusable:false};
  return {receipt,receiptSHA256:await hashJSON(receipt),current,
    files:{...current.files,'opening-rc-review.json':hoop.files['opening-rc-review.json'],
      'opening-hoop-review.json':hoop.files['opening-hoop-review.json'],
      'opening-cage-review.json':canonicalJSON(receipt)+'\n'}};
}
