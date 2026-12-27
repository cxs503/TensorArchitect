/** WP-010/011: exact BIM RC reference -> explicitly mapped nominal hoop candidates. */
import {buildBimCombinationRcReference} from './rc-bim-combination-reference.js';
import {replayRcMultiSurfaceFrame} from './rc-multi-surface-frame-replay.js';
import {selectRcMultiSurfaceHoops,rcMultiSurfaceHoopCSV} from './rc-multi-surface-hoop-candidate.js';
import {checkJSON,plain,rows,id,unique,hashJSON,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
export async function buildBimRcHoopReference(raw){
 const p=plain(structuredClone(checkJSON(raw)),['referenceRequest','reference','expectedReferenceSHA256','hoopMembers'],'BIM RC hoop reference');
 const fresh=await buildBimCombinationRcReference(p.referenceRequest);
 if(fresh.reportSHA256!==p.expectedReferenceSHA256||await hashJSON(fresh)!==await hashJSON(p.reference))fail('Stale or changed BIM RC reference package');
 const r=fresh.report,mappings=rows(p.hoopMembers,'explicit hoop mappings',256);
 unique(mappings.map(m=>id(m.memberId)),'hoop mapping IDs');
 const selected=new Map();
 for(const m of mappings){
  const s=p.referenceRequest.members.find(v=>v.memberId===m.memberId);
  if(!s||s.objectId!==m.objectId||await hashJSON(s.section)!==m.sectionSHA256)fail('Hoop mapping differs from current RC host/section');
  selected.set(m.memberId,m);
 }
 const replayed=new Set((r.replay?.members??[]).map(m=>m.memberId));
 const eligible=mappings.filter(m=>replayed.has(m.memberId));
 let hoops=null;
 if(eligible.length){
  const members=p.referenceRequest.members.filter(m=>selected.has(m.memberId)&&replayed.has(m.memberId));
  const replayRequest={format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:p.referenceRequest.combinationReport.combinationRequest,expectedCombinationInputSHA256:r.combinationInputSHA256,expectedCombinationResultSHA256:r.combinationResultSHA256,members};
  const subset=await replayRcMultiSurfaceFrame(replayRequest);
  if(subset.sourceModelSHA256!==r.projectSHA256||subset.sourceRevision!==r.sourceRevision||subset.combinationResultSHA256!==r.combinationResultSHA256)fail('Hoop replay source mismatch');
  for(const m of subset.members){
   const original=r.replay.members.find(v=>v.memberId===m.memberId);
   if(!original||await hashJSON(original)!==await hashJSON(m))fail('Hoop replay differs from source RC member actions');
  }
  hoops=await selectRcMultiSurfaceHoops({format:'tensorarchitect-rc-multi-surface-hoop-candidate',schemaVersion:1,replayRequest,expectedReplaySHA256:await hashJSON(subset),members:eligible,coverageMode:'selected-members-only',invalidHoopPolicy:'isolate-explicit-hoop'});
  if(hoops.sourceModelSHA256!==r.projectSHA256||hoops.sourceRevision!==r.sourceRevision||hoops.combinationResultSHA256!==r.combinationResultSHA256)fail('Hoop result source mismatch');
 }
 const byMember=new Map((hoops?.members??[]).map(v=>[v.memberId,v]));
 const coverage=r.coverage.map(v=>{
  const h=byMember.get(v.memberId);
  return {...v,rcStatus:v.status,status:r.status==='upstream-blocked'?'upstream-blocked':!v.memberId?'unmapped-analysis':v.status==='blocked-invalid-section-mapping'?v.status:!h?(v.status==='missing-explicit-section-mapping'?'missing-explicit-section-mapping':!selected.has(v.memberId)?'missing-explicit-hoop-mapping':'blocked'):h.status,...(h?.reason?{reason:h.reason}:{}),nominalRingCount:h?.status==='conditional-nominal-candidate'?h.rings.length:null,nominalHoopMassKg:h?.status==='conditional-nominal-candidate'?h.totalNominalMassKg:null};
 });
 const report=JSON.parse(JSON.stringify({format:'tensorarchitect-bim-rc-hoop-reference',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,referenceSHA256:fresh.reportSHA256,combinationResultSHA256:r.combinationResultSHA256,inputSHA256:await hashJSON(p),status:r.status==='upstream-blocked'?'upstream-blocked':!hoops&&!mappings.length?'missing-explicit-hoop-mappings':coverage.every(v=>v.status==='conditional-nominal-candidate')?'conditional-nominal-reference':'partial-hoop-reference',coverage,upstreamGaps:r.upstreamGaps,hoops,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,wholeBuildingVerified:false,quantityRelease:false,limitations:['Nominal local closed-ring candidates only, using explicit ideal-truss parameters and the unchanged simultaneous end actions. Not code capacity, full cage, anchorage, concrete strut, longitudinal torsion or construction verification.','Missing or blocked quantities remain null; no approved steel quantity or design adoption.']}));
 checkJSON(report);
 const files={'hoop-reference.json':JSON.stringify(report,null,2)+'\n','hoop-coverage.csv':csv([['projectSHA256','sourceRevision','objectId','memberId','levelId','rcStatus','status','nominalRingCount','nominalHoopMassKg','reason'],...coverage.map(v=>[r.projectSHA256,r.sourceRevision,v.objectId,v.memberId,v.levelId,v.rcStatus,v.status,v.nominalRingCount,v.nominalHoopMassKg,v.reason??''])])};
 if(hoops?.members.some(m=>m.status!=='blocked-invalid-hoop-mapping'))files['hoop-candidates.csv']=rcMultiSurfaceHoopCSV(hoops);
 return {report,reportSHA256:await hashJSON(report),files};
}

/** Reopen a nominal hoop reference against the current explicit inputs.
 * Replays the actual upstream RC and hoop calculations; never releases steel quantities. */
export async function verifyBimRcHoopReference(raw,pkg,expectedReportSHA256){
 const saved=plain(structuredClone(checkJSON(pkg)),['report','reportSHA256','files'],'BIM hoop package');
 if(saved.reportSHA256!==expectedReportSHA256||await hashJSON(saved.report)!==expectedReportSHA256)fail('Stale or changed hoop reference package');
 const fresh=await buildBimRcHoopReference(raw);
 if(fresh.reportSHA256!==expectedReportSHA256)fail('Stale or changed hoop reference replay');
 const names=Object.keys(fresh.files).sort();
 if(!saved.files||typeof saved.files!=='object'||Array.isArray(saved.files)||Object.keys(saved.files).length!==names.length||names.some(n=>!Object.hasOwn(saved.files,n)||saved.files[n]!==fresh.files[n]))fail('Hoop reference file mismatch');
 return {projectSHA256:fresh.report.projectSHA256,sourceRevision:fresh.report.sourceRevision,referenceSHA256:fresh.report.referenceSHA256,reportSHA256:fresh.reportSHA256,status:fresh.report.status,fileCount:names.length,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}
