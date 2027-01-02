/** WP-011: same solved combination, native host inventory, candidate steel only. */
import {prepareSurfaceFootingBudgetReview} from './surface-footing-budget-review.js';
import {prepareRcMultiSurfaceHoopReviewQuantities} from './rc-multi-surface-hoop-candidate.js';
import {prepareCoupledLongitudinalReview} from './rc-multi-surface-longitudinal-candidate.js';
import {prepareCoupledSteelCageReview} from './coupled-steel-cage-review.js';
import {checkJSON,hashJSON,csv,sha256,utf8,unique} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
export async function prepareCoupledSteelBudgetReview(surfaceRaw,hoopRaw,longitudinalRaw=null,cageRaw=null){
 const input=structuredClone(checkJSON(surfaceRaw)),h=hoopRaw===null?null:structuredClone(checkJSON(hoopRaw));
 const surface=await prepareSurfaceFootingBudgetReview(input),p=surface.preview,replay=p.surface.frameSectionReference;
 let hoops=null;
 if(h!==null){
  if(!replay)fail('Missing current coupled RC replay');
  hoops=await prepareRcMultiSurfaceHoopReviewQuantities(h,replay);
  const r=hoops.report;
  if(r.sourceModelSHA256!==p.projectSHA256||r.sourceRevision!==p.sourceRevision||r.combinationResultSHA256!==p.combinationSHA256||r.duplicateObjectIds.length)fail('Mixed or ambiguous coupled hoop source');
 }
 const longitudinalInput=longitudinalRaw===null?null:structuredClone(checkJSON(longitudinalRaw));
 let longitudinal=null;
 if(longitudinalInput!==null){
  if(!replay)fail('Missing current coupled RC replay');
  const {replayRequest,...mapping}=longitudinalInput;
  longitudinal=await prepareCoupledLongitudinalReview(mapping,replay,replayRequest);
 }
 const longitudinalByHost=new Map();for(const v of longitudinal?.report.members??[]){if(longitudinalByHost.has(v.objectId))fail('Duplicate longitudinal host');longitudinalByHost.set(v.objectId,v);}
 const frames=new Map();for(const a of p.frameAxisAudit.rows){if(frames.has(a.objectId))fail('Ambiguous frame host');frames.set(a.objectId,a);}
 const byHost=new Map();for(const r of hoops?.report.coverage??[]){if(byHost.has(r.objectId))fail('Duplicate hoop host');byHost.set(r.objectId,r);}
 const cage=cageRaw===null?null:await prepareCoupledSteelCageReview(cageRaw,input.surfaceRequest.project,h,hoops,longitudinalInput,longitudinal,[...frames.values()].filter(a=>a.status==='native-axis-matched'));
 const cages=new Map((cage?.report.coverage??[]).map(c=>[c.objectId,c]));
 const rows=[];
 const row=(host,kind,status,nominalKg,count,memberId=null)=>({objectId:host.objectId,levelId:host.levelId,hostKind:host.kind,kind,memberId,status,nominalKg,count,unit:'kg',quantityClass:'review-only',physicalQuantity:null,unitRate:null,cost:null});
 for(const host of surface.report.rows){
  if(['beam','column'].includes(host.kind)){
   if(host.nominalKg!==null||host.barCount!==0)fail('Overlapping frame and surface quantity source');
   const a=frames.get(host.objectId),v=byHost.get(host.objectId);byHost.delete(host.objectId);
   if(v&&(!a||a.status!=='native-axis-matched'||a.memberId!==v.memberId||v.ambiguousObjectMapping))fail('Unmapped hoop host');
   const c=cages.get(host.objectId),blocked=cage!==null&&c?.status!=='nominal-cage-reference';
   rows.push(row(host,'frame-ideal-ring',blocked?(c?.status??'missing-cage-mapping'):v?.status??'missing-hoop-review',blocked?null:c?.ringMassKg??v?.nominalMassKg??null,blocked?null:c?.ringCount??v?.nominalRingCount??null,a?.memberId??null));
   const l=longitudinalByHost.get(host.objectId);longitudinalByHost.delete(host.objectId);
   if(l&&(!a||a.status!=='native-axis-matched'||a.memberId!==l.memberId))fail('Unmapped longitudinal host');
   rows.push(row(host,'frame-longitudinal',blocked?(c?.status??'missing-cage-mapping'):l?.status??'missing-coupled-longitudinal-geometry',blocked?null:c?.barMassKg??l?.nominalMassKg??null,blocked?null:c?.barCount??l?.barCount??null,a?.memberId??null));
  }else if(['wall','slab','foundation'].includes(host.kind)){
   rows.push(row(host,'surface-footing-straight',host.status,host.nominalKg,host.nominalKg===null?null:host.barCount));
  }else fail('Unsupported structure host kind');
 }
 if(byHost.size)fail('Unmapped hoop inventory');
 if(longitudinalByHost.size)fail('Unmapped longitudinal inventory');
 unique(rows.map(r=>JSON.stringify([r.objectId,r.kind])),'coupled steel row keys');
 const report={format:'tensorarchitect-coupled-steel-budget-review',schemaVersion:1,projectSHA256:p.projectSHA256,sourceRevision:p.sourceRevision,combinationInputSHA256:p.combinationInputSHA256,combinationSHA256:p.combinationSHA256,surfaceReviewSHA256:surface.reviewSHA256,hoopReviewSHA256:hoops?.reviewSHA256??null,...(longitudinal?{longitudinalReviewSHA256:longitudinal.reviewSHA256}:{}),...(cage?{cageReviewSHA256:cage.reviewSHA256}:{}),rows,unmappedAnalysisObjects:p.unmappedAnalysisObjects,quantityRelease:false,engineeringApproved:false,wholeBuildingVerified:false,budgetAmount:null,limitations:cage?['Joint candidate cage checked for explicit clearance and station layout; blocked rows are null, not zero. No hooks, anchorage, full code capacity or approved takeoff.']:longitudinal?['Nominal ideal rings and explicit straight circular frame and surface/footing bars only; discrete equilibrium is not capacity or cage clearance. Missing rows are not zero. No approved physical takeoff.']:['Nominal ideal rings and straight surface/footing bars only. Frame longitudinal geometry is not supplied by this coupled route. Missing rows are not zero. No approved physical takeoff.']};
 const pins=['projectSHA256','sourceRevision','combinationInputSHA256','combinationSHA256','surfaceReviewSHA256','hoopReviewSHA256',...(longitudinal?['longitudinalReviewSHA256']:[]),...(cage?['cageReviewSHA256']:[])];
 const keys=['objectId','levelId','hostKind','kind','memberId','status','nominalKg','count','unit','quantityClass','physicalQuantity','unitRate','cost'];
 const content=csv([[...pins,...keys],...rows.map(r=>[...pins.map(k=>report[k]),...keys.map(k=>r[k])])]);
 const file={name:'coupled-steel-budget-review.csv',content,byteCount:utf8.encode(content).length,sha256:await sha256(content)};
 return {surface,hoops,...(longitudinal?{longitudinal}:{}),...(cage?{cage}:{}),report,file,reviewSHA256:await hashJSON({report,file})};
}
