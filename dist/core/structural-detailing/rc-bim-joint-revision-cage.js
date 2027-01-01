/** WP-011: source-bound joint opening/equipment revision to review-only cage delta. */
import {replayBimEquipmentOpeningRevision} from '../structural/bim-equipment-opening-revision.js';
import {buildBimEquipmentRcCageReference} from './rc-bim-cage-reference.js';
import {checkJSON,plain,hashJSON,csv,canonicalJSON,sha256,utf8} from '../production-data.js';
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
const deltaColumns=['objectId','beforeMemberId','afterMemberId','beforeStatus','afterStatus','beforeMassKg','afterMassKg','deltaMassKg','geometryUnchanged'];
const deltaCSV=report=>csv([deltaColumns,...report.rows.map(r=>deltaColumns.map(k=>r[k]))]);
function revisionFiles(report){
 return {'joint-cage-revision.json':JSON.stringify(report,null,2)+'\n','joint-cage-quantity-delta.csv':deltaCSV(report)};
}
function preflightRevisionFiles(saved){
 const reject=()=>fail('Joint cage package or file mismatch');
 const {report,files}=saved;
 if(!Array.isArray(report.rows)||!files||Object.keys(files).length!==2||typeof files['joint-cage-revision.json']!=='string'||files['joint-cage-quantity-delta.csv']!==deltaCSV(report))reject();
 let stored;
 try{stored=JSON.parse(files['joint-cage-revision.json']);}catch{reject();}
 if(canonicalJSON(stored)!==canonicalJSON(report))reject();
}
// Reject broken saved files before invoking the real global solver.
// Matching hashes alone cannot authorize acceptance.
async function preflightCage(pkg,pin){
 const reject=()=>fail('Joint cage package or file mismatch');
 if(!pkg||pkg.manifestSHA256!==pin||!pkg.manifest||!pkg.report||!pkg.files||Array.isArray(pkg.files)||typeof pkg.files!=='object')reject();
 if(await hashJSON(pkg.manifest)!==pin||await hashJSON(pkg.report)!==pkg.manifest.reportSHA256)reject();
 const entries=pkg.manifest.files;
 if(!Array.isArray(entries)||entries.length!==Object.keys(pkg.files).length)reject();
 const seen=new Set();
 for(const entry of entries){
  if(!entry||typeof entry.name!=='string'||seen.has(entry.name)||!Object.hasOwn(pkg.files,entry.name))reject();
  seen.add(entry.name);
  const content=pkg.files[entry.name];
  if(typeof content!=='string'||utf8.encode(content).length!==entry.bytes||await sha256(content)!==entry.sha256)reject();
 }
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
 return {report,reportSHA256,before,after,files:revisionFiles(report)};
}

/** Verify a saved review-only delta and both nested packages by actual fresh replay. */
export async function verifyJointOpeningEquipmentCageRevision(raw,pkg,expectedReportSHA256){
 const saved=plain(checkJSON(pkg,{maxBytes:256*1024*1024,maxItems:2400000}),['report','reportSHA256','before','after','files'],'joint cage receipt');
 if(!/^[a-f0-9]{64}$/.test(expectedReportSHA256??'')||saved.reportSHA256!==expectedReportSHA256||await hashJSON(saved.report)!==expectedReportSHA256)fail('Stale or changed joint cage report');
 preflightRevisionFiles(saved);
 await preflightCage(saved.before,saved.report.beforeCageManifestSHA256);
 await preflightCage(saved.after,saved.report.afterCageManifestSHA256);
 const fresh=await buildJointOpeningEquipmentCageRevision(raw);
 if(fresh.reportSHA256!==expectedReportSHA256)fail('Stale or changed joint cage replay');
 if(canonicalJSON(saved)!==canonicalJSON(fresh))fail('Joint cage package or file mismatch');
 return {reportSHA256:fresh.reportSHA256,beforeRevision:fresh.report.beforeRevision,afterRevision:fresh.report.afterRevision,beforeProjectSHA256:fresh.report.beforeProjectSHA256,afterProjectSHA256:fresh.report.afterProjectSHA256,beforeCageManifestSHA256:fresh.before.manifestSHA256,afterCageManifestSHA256:fresh.after.manifestSHA256,fileCount:Object.keys(fresh.files).length+Object.keys(fresh.before.files).length+Object.keys(fresh.after.files).length,quantityRelease:false,budgetAmount:null,engineeringApproved:false,readyForConstruction:false};
}
