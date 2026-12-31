/** WP-011: verified BIM cage -> existing joint geometry and signed bar-stress reference. */
import {verifyBimRcCageReference} from './rc-bim-cage-reference.js';
import {inspectSharedJoints,jointEndActionRows,jointBarStrainRows,jointBarStressRows,drawJointReference} from './rc-shared-joint-review.js';
import {hashJSON,csv,checkJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
export async function buildBimRcJointReference({cageRequest,cagePackage,expectedManifestSHA256}){
 const raw=structuredClone(cageRequest),pkg=structuredClone(cagePackage);
 await verifyBimRcCageReference(raw,pkg,expectedManifestSHA256);
 const r=pkg.report,rr=raw.hoopRequest.referenceRequest,rc=raw.hoopRequest.reference.report;
 const frame=rr.combinationReport.combinations?.results?.[0]?.request?.model?.frame;
 if(!frame||!rc.replay||rc.projectSHA256!==r.projectSHA256||rc.sourceRevision!==r.sourceRevision)fail('Current solved frame and RC replay required for BIM joints');
 const geometry=new Map(),calculations=new Map();
 const replaySHA256=await hashJSON(rc.replay);
 for(const c of r.coverage){
  if(c.status!=='nominal-cage-reference')continue;
  const path=c.files.find(n=>n.endsWith('/geometry.json'));
  const record=JSON.parse(pkg.files[path]),stored=JSON.parse(pkg.files[path.replace('geometry.json','binding.json')]);
  const m=rc.replay.members.find(v=>v.memberId===c.memberId),s=rr.members.find(v=>v.memberId===c.memberId),b=stored.binding;
  if(!m||!s||m.objectId!==c.objectId||s.objectId!==c.objectId||b.memberId!==c.memberId||b.objectId!==c.objectId||b.sectionSHA256!==await hashJSON(s.section)||b.geometrySHA256!==await hashJSON(record)||stored.bindingSHA256!==c.bindingSHA256||await hashJSON(b)!==c.bindingSHA256)fail('BIM joint cage/action mapping mismatch');
  const actionContext={replaySHA256,sectionAxes:m.sectionAxes};
  const actionSHA256=await hashJSON({replaySHA256:actionContext.replaySHA256,memberId:m.memberId,actions:m.actions,sectionAxes:m.sectionAxes});
  const binding={...b,hoopActionSHA256:b.actionSHA256,actionSHA256,cageBindingSHA256:c.bindingSHA256};
  geometry.set(c.memberId,record.longitudinal);
  calculations.set(c.memberId,{binding,bindingSHA256:await hashJSON(binding),section:s.section,actionContext,actions:m.actions});
 }
 const joints=inspectSharedJoints(frame,geometry),endActions=jointEndActionRows(frame,joints,calculations);
 const barStrainReferences=jointBarStrainRows(joints,endActions,geometry,calculations),barStressReferences=jointBarStressRows(barStrainReferences,calculations);
 const report={format:'tensorarchitect-shared-joint-reference',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,combinationResultSHA256:rc.combinationResultSHA256,cageManifestSHA256:expectedManifestSHA256,sourceAdapter:'verified-bim-cage',units:'mm',coverage:r.coverage.map(c=>({memberId:c.memberId,objectId:c.objectId,levelId:c.levelId,status:c.status})),joints,endActions,barStrainReferences,barStressReferences,anchorageVerified:false,continuityVerified:false,quantityRelease:false,engineeringApproved:false,readyForConstruction:false,regulatoryComplianceChecked:false,wholeBuildingVerified:false,limitations:['Nominal bar disks at solved end sections, not actual physical station bond demand. Missing geometry remains explicit; no inferred connectivity, anchorage, splice, joint capacity or release.']};
 checkJSON(report,{maxBytes:32*1024*1024,maxItems:1000000});
 const reviewSHA256=await hashJSON(report);
 const files={'bim-joint-reference.json':JSON.stringify(report,null,2)+'\n','bim-joint-stress.csv':csv([['sourceRevision','reviewSHA256','nodeId','memberId','objectId','end','barId','caseId','status','exactAxialForceN'],...barStressReferences.map(v=>[r.sourceRevision,reviewSHA256,v.nodeId,v.memberId,v.objectId,v.end,v.barId,v.caseId,v.status,v.exactAxialForceN??null])])};
 for(const j of joints)if(j.drawing)files[j.drawing]=drawJointReference(j,reviewSHA256);
 return {report,reviewSHA256,files};
}
