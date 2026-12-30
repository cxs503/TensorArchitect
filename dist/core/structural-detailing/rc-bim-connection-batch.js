/** WP-011: batch explicit connection screens on the current verified BIM joint report.
 * Caller must supply the trusted current review hash from buildBimRcJointReference.
 * Counts are review-request coverage, never inferred splices or engineering release. */
import {checkJSON,hashJSON,csv} from '../production-data.js';
import {buildExplicitConnectionReceipt} from './rc-shared-joint-review.js';
const fail=m=>{throw new RangeError(m);};
const keys=['nodeId','memberId','objectId','end','barId','caseId','caseModelSHA256','bindingSHA256','actionSHA256'];
const identity=v=>JSON.stringify(keys.map(k=>v[k]));
export async function buildBimRcConnectionBatch({report,expectedReviewSHA256,requests}){
 checkJSON(report,{maxBytes:32*1024*1024,maxItems:1000000});
 checkJSON(requests,{maxBytes:16*1024*1024,maxItems:400000});
 report=structuredClone(report);requests=structuredClone(requests);
 if(report?.sourceAdapter!=='verified-bim-cage'||report.format!=='tensorarchitect-shared-joint-reference'||report.schemaVersion!==1||await hashJSON(report)!==expectedReviewSHA256)fail('Stale BIM joint source');
 if(!Array.isArray(requests)||!requests.length||requests.length>4096)fail('BIM connection request count');
 const ids=new Set();
 for(const item of requests){
  if(!item||typeof item.id!=='string'||ids.has(item.id))fail('Invalid or duplicate batch request');
  ids.add(item.id);
  if(!item.request||item.request.reviewSHA256!==expectedReviewSHA256||item.request.sourceRevision!==report.sourceRevision||item.request.combinationResultSHA256!==report.combinationResultSHA256)fail('Mixed or missing batch source');
 }
 const receipts=[];
 for(let i=0;i<requests.length;i+=128)receipts.push(await buildExplicitConnectionReceipt({report,reviewSHA256:expectedReviewSHA256,requests:requests.slice(i,i+128)}));
 const entries=receipts.flatMap(r=>r.receipt.entries),admissible=report.barStressReferences.filter(v=>v.status==='nominal-bar-stress-reference');
 const coverage=new Map(admissible.map(v=>[identity(v),{nodeId:v.nodeId,memberId:v.memberId,objectId:v.objectId,end:v.end,barId:v.barId,caseId:v.caseId,requests:[]}]));
 if(coverage.size!==admissible.length)fail('Ambiguous nominal bar reference');
 for(const [i,e] of entries.entries()){
  const req=requests[i].request,targets=e.mode==='lap'?[req.barA,req.barB]:[req];
  for(const k of new Set(targets.filter(v=>v&&typeof v==='object').map(identity)))if(coverage.has(k))coverage.get(k).requests.push({id:e.id,status:e.status});
 }
 const bars=[...coverage.values()],joints=report.joints.map(j=>{const b=bars.filter(v=>v.nodeId===j.nodeId);return {nodeId:j.nodeId,missingGeometry:j.missing,nominalBarCases:b.length,requestedBarCases:b.filter(v=>v.requests.length).length,unrequestedBarCases:b.filter(v=>!v.requests.length).length,failedOrBlockedBarCases:b.filter(v=>v.requests.some(e=>e.status!=='screen-pass')).length};});
 const members=report.coverage.map(c=>{const b=bars.filter(v=>v.memberId===c.memberId);return {...c,nominalBarCases:b.length,requestedBarCases:b.filter(v=>v.requests.length).length,unrequestedBarCases:b.filter(v=>!v.requests.length).length};});
 const summary={format:'tensorarchitect-bim-explicit-connection-batch',schemaVersion:1,projectSHA256:report.projectSHA256,sourceRevision:report.sourceRevision,combinationResultSHA256:report.combinationResultSHA256,reviewSHA256:expectedReviewSHA256,receiptSHA256s:receipts.map(r=>r.receiptSHA256),counts:{requested:entries.length,screenPass:entries.filter(e=>e.status==='screen-pass').length,screenFail:entries.filter(e=>e.status==='screen-fail').length,blocked:entries.filter(e=>e.status==='blocked').length},joints,members,bars,engineeringApproved:false,readyForConstruction:false,quantityRelease:false,anchorageVerified:false,continuityVerified:false,regulatoryComplianceChecked:false,wholeBuildingVerified:false,limitations:['Explicit physical requests only. Unrequested bar cases and missing geometry are not approved. No splice or demand inferred.']};
 checkJSON(summary,{maxBytes:32*1024*1024,maxItems:1000000});
 const batchSHA256=await hashJSON(summary);
 const files={'bim-connection-batch.json':JSON.stringify(summary,null,2)+'\n','bim-connection-coverage.csv':csv([['sourceRevision','batchSHA256','nodeId','nominalBarCases','requestedBarCases','unrequestedBarCases','failedOrBlockedBarCases'],...joints.map(j=>[summary.sourceRevision,batchSHA256,j.nodeId,j.nominalBarCases,j.requestedBarCases,j.unrequestedBarCases,j.failedOrBlockedBarCases])])};
 for(const [i,r] of receipts.entries())files[`connection-receipt-${String(i+1).padStart(4,'0')}.json`]=JSON.stringify(r,null,2)+'\n';
 return {summary,batchSHA256,receipts,files};
}
