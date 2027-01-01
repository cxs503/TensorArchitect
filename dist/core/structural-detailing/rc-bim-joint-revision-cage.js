/** WP-011: source-bound joint opening/equipment revision to review-only cage delta. */
import {replayBimEquipmentOpeningRevision} from '../structural/bim-equipment-opening-revision.js';
import {buildBimEquipmentRcCageReference} from './rc-bim-cage-reference.js';
import {checkJSON,plain,hashJSON,csv,canonicalJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
function inventory(pkg){
 const map=new Map();
 for(const row of pkg.report.coverage){
  if(map.has(row.objectId))fail('Ambiguous cage object mapping: '+row.objectId);
  const candidate=row.status==='nominal-cage-reference';
  const name=row.files.find(n=>n.endsWith('/geometry.json'));
  if(candidate&&(!name||!Number.isFinite(row.nominalCageMassKg)))fail('Missing cage geometry or quantity');
  map.set(row.objectId,{memberId:row.memberId,status:row.status,massKg:candidate?row.nominalCageMassKg:null,geometry:candidate?JSON.parse(pkg.files[name]):null});
 }
 return map;
}
export async function buildJointOpeningEquipmentCageRevision(raw){
 const p=plain(structuredClone(checkJSON(raw)),['jointRequest','expectedJointSHA256','beforeCage','afterCage'],'joint cage revision');
 const joint=await replayBimEquipmentOpeningRevision(p.jointRequest);
 if(joint.reportSHA256!==p.expectedJointSHA256)fail('Stale joint revision receipt');
 const before=await buildBimEquipmentRcCageReference(joint.before,p.beforeCage),after=await buildBimEquipmentRcCageReference(joint.after,p.afterCage);
 for(const [pkg,side] of [[before,joint.before],[after,joint.after]])if(pkg.report.projectSHA256!==side.report.projectSHA256||pkg.report.sourceRevision!==side.report.sourceRevision||pkg.report.gravityReportSHA256!==side.reportSHA256)fail('Cage source mismatch');
 const a=inventory(before),b=inventory(after),rows=[...new Set([...a.keys(),...b.keys()])].sort().map(objectId=>{
  const x=a.get(objectId),y=b.get(objectId),comparable=!!x&&!!y&&x.memberId===y.memberId&&x.massKg!==null&&y.massKg!==null;
  return {objectId,beforeMemberId:x?.memberId??null,afterMemberId:y?.memberId??null,beforeStatus:x?.status??'not-covered',afterStatus:y?.status??'not-covered',beforeMassKg:x?.massKg??null,afterMassKg:y?.massKg??null,deltaMassKg:comparable?y.massKg-x.massKg:null,geometryUnchanged:comparable?canonicalJSON(x.geometry)===canonicalJSON(y.geometry):null};
 });
 const report={format:'tensorarchitect-joint-opening-equipment-cage-revision',schemaVersion:1,jointSHA256:joint.reportSHA256,beforeProjectSHA256:joint.report.beforeProjectSHA256,afterProjectSHA256:joint.report.afterProjectSHA256,beforeRevision:joint.report.beforeRevision,afterRevision:joint.report.afterRevision,beforeCageManifestSHA256:before.manifestSHA256,afterCageManifestSHA256:after.manifestSHA256,rows,quantityRelease:false,budgetAmount:null,engineeringApproved:false,readyForConstruction:false,wholeBuildingVerified:false};
 const reportSHA256=await hashJSON(report);
 return {report,reportSHA256,before,after,files:{'joint-cage-revision.json':JSON.stringify(report,null,2)+'\n','joint-cage-quantity-delta.csv':csv([['objectId','beforeMemberId','afterMemberId','beforeStatus','afterStatus','beforeMassKg','afterMassKg','deltaMassKg','geometryUnchanged'],...rows.map(r=>Object.values(r))])}};
}

/** Verify a saved review-only delta and both nested packages by actual fresh replay. */
export async function verifyJointOpeningEquipmentCageRevision(raw,pkg,expectedReportSHA256){
 const saved=plain(checkJSON(pkg,{maxBytes:256*1024*1024,maxItems:2400000}),['report','reportSHA256','before','after','files'],'joint cage receipt');
 if(!/^[a-f0-9]{64}$/.test(expectedReportSHA256??'')||saved.reportSHA256!==expectedReportSHA256||await hashJSON(saved.report)!==expectedReportSHA256)fail('Stale or changed joint cage report');
 const fresh=await buildJointOpeningEquipmentCageRevision(raw);
 if(fresh.reportSHA256!==expectedReportSHA256)fail('Stale or changed joint cage replay');
 if(canonicalJSON(saved)!==canonicalJSON(fresh))fail('Joint cage package or file mismatch');
 return {reportSHA256:fresh.reportSHA256,beforeRevision:fresh.report.beforeRevision,afterRevision:fresh.report.afterRevision,beforeProjectSHA256:fresh.report.beforeProjectSHA256,afterProjectSHA256:fresh.report.afterProjectSHA256,beforeCageManifestSHA256:fresh.before.manifestSHA256,afterCageManifestSHA256:fresh.after.manifestSHA256,fileCount:Object.keys(fresh.files).length+Object.keys(fresh.before.files).length+Object.keys(fresh.after.files).length,quantityRelease:false,budgetAmount:null,engineeringApproved:false,readyForConstruction:false};
}
