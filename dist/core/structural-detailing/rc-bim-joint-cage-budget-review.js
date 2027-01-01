/** WP-011: replay-verified, nominal steel quantities for budget review, not payable items. */
import {verifyJointOpeningEquipmentCageRevision} from './rc-bim-joint-revision-cage.js';
import {checkJSON,hashJSON,csv,sha256,utf8} from '../production-data.js';
const kinds=['straight-longitudinal','ideal-closed-ring'];
const fail=m=>{throw new RangeError(m);};
function quantities(pkg){
 const rows=new Map();
 for(const c of pkg.report.coverage){
  if(rows.has(c.objectId))fail('Duplicate cage host');
  let masses=[null,null];
  if(c.status==='nominal-cage-reference'){
   const g=JSON.parse(pkg.files[c.files.find(n=>n.endsWith('/geometry.json'))]);
   masses=[g.longitudinal.totalMassKg,g.transverse.hoopMassKg];
   if(!c.levelId||!c.bindingSHA256||masses.some(v=>!Number.isFinite(v)||v<0)||Math.abs(masses[0]+masses[1]-c.nominalCageMassKg)>1e-8*Math.max(1,c.nominalCageMassKg))fail('Cage quantity source mismatch');
  }
  rows.set(c.objectId,{memberId:c.memberId,levelId:c.levelId,bindingSHA256:c.bindingSHA256??null,status:c.status,masses});
 }
 return rows;
}
/** Only a real current replay may produce review rows. No price lookup or quantity release. */
export async function receiveJointCageBudgetReview(raw,pkg,expectedReportSHA256){
 const saved=structuredClone(checkJSON(pkg,{maxBytes:256*1024*1024,maxItems:2400000}));
 const receipt=await verifyJointOpeningEquipmentCageRevision(raw,saved,expectedReportSHA256);
 const before=quantities(saved.before),after=quantities(saved.after);
 const rows=[...new Set([...before.keys(),...after.keys()])].sort().flatMap(objectId=>{
  const a=before.get(objectId),b=after.get(objectId);
  return kinds.map((kind,i)=>{
   const x=a?.masses[i]??null,y=b?.masses[i]??null;
   return {objectId,kind,unit:'kg',beforeMemberId:a?.memberId??null,afterMemberId:b?.memberId??null,beforeLevelId:a?.levelId??null,afterLevelId:b?.levelId??null,beforeBindingSHA256:a?.bindingSHA256??null,afterBindingSHA256:b?.bindingSHA256??null,beforeStatus:a?.status??'not-covered',afterStatus:b?.status??'not-covered',beforeNominalKg:x,afterNominalKg:y,deltaNominalKg:x!==null&&y!==null&&a.memberId===b.memberId&&a.levelId===b.levelId?y-x:null,quantityClass:'review-only',physicalQuantity:null,unitRate:null,cost:null,pricingStatus:'not-eligible-review-only'};
  });
 });
 const report={format:'tensorarchitect-joint-cage-budget-review',schemaVersion:1,sourceReceipt:receipt,rows,quantityBasis:'Nominal straight bars and ideal closed rings only; no hooks, lap, anchorage or approved fabrication. Do not aggregate with physical steel takeoff.',physicalAdmission:false,quantityRelease:false,budgetAmount:null,engineeringApproved:false,readyForConstruction:false};
 const head=['beforeProjectSHA256','afterProjectSHA256','beforeRevision','afterRevision'];
 const keys=['objectId','kind','unit','beforeMemberId','afterMemberId','beforeLevelId','afterLevelId','beforeBindingSHA256','afterBindingSHA256','beforeStatus','afterStatus','beforeNominalKg','afterNominalKg','deltaNominalKg','quantityClass','physicalQuantity','unitRate','cost','pricingStatus'];
 const content=csv([[...head,...keys],...rows.map(r=>[...head.map(k=>receipt[k]),...keys.map(k=>r[k])])]);
 const file={name:'joint-cage-budget-review.csv',content,byteCount:utf8.encode(content).length,sha256:await sha256(content)};
 return {report,file,reviewSHA256:await hashJSON({report,file})};
}
