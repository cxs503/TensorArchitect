/** Whole-frame coverage of explicit, partial RC cage candidates; not building approval. */
import {buildReviewedCoupledMemberDemands} from '../structural/reviewed-coupled-member-demands.js';
import {diagnoseReviewedCoupledBiaxial} from './rc-reviewed-coupled-biaxial.js';
import {buildReviewedScreenedCageDrawings} from './rc-reviewed-screened-cage-drawing.js';
import {checkJSON,rows,id,unique,hashJSON,sha256,csv,validateFileNames,utf8} from '../production-data.js';
export async function buildReviewedCageBatch(reviewed,current,assignments){
 const demand=await buildReviewedCoupledMemberDemands(reviewed,current);
 checkJSON(assignments);rows(assignments,'explicit cage assignments',1000);
 const members=reviewed.audit.members,by=new Map(members.map(m=>[m.id,m]));
 const indexed=new Map();
 for(const a of assignments){
  const memberId=id(a?.longitudinal?.memberId),objectId=id(a?.longitudinal?.objectId);
  if(!by.has(memberId)||by.get(memberId).objectId!==objectId)throw new RangeError('Unknown member/object assignment '+memberId);
  if(indexed.has(memberId))throw new RangeError('Duplicate member assignment '+memberId);
  indexed.set(memberId,a);
 }
 const coverage=[],files=[];
 const add=async(name,content)=>files.push({name,content,sha256:await sha256(content),bytes:utf8.encode(content).length});
 for(const [i,m] of members.entries()){
  const a=indexed.get(m.id),row={memberId:m.id,objectId:m.objectId,actionCount:demand.rows.filter(v=>v.memberId===m.id).length,status:'missing-explicit-candidate',candidateInputSHA256:null,bindingSHA256:null,barCount:0,hoopCount:0,nominalMassKg:null,fileNames:[]};
  coverage.push(row);if(!a)continue;
  row.candidateInputSHA256=await hashJSON(a);
  let result;
  try{result=await buildReviewedScreenedCageDrawings(reviewed,current,a);}catch(e){
   // Preserve local execution errors, but do not manufacture a valid candidate.
   row.status='execution-error';row.error=String(e?.message??e);continue;
  }
  row.status=result.status;
  const q=result.candidate;
  if(q.memberId!==m.id||q.objectId!==m.objectId||q.sourceRevision!==current.sourceRevision||q.sourceResultSHA256!==current.combinationResultSHA256)throw new Error('Cage source/identity mismatch');
  const check=q.longitudinal.sectionCheck;
  row.blockedCaseIds=check.blockedCaseIds;row.controllingAction=check.controllingAction;
  if(result.status!=='editable-screened-cage-reference'){
   if(result.files.length)throw new Error('Blocked member produced files');
   if(result.status==='blocked-biaxial'){
    try{row.biaxialDiagnostic=await diagnoseReviewedCoupledBiaxial(reviewed,current,a.longitudinal);}catch(e){row.biaxialDiagnosticError=String(e?.message??e);}
   }
   continue;
  }
  const prefix='members/member-'+String(i+1).padStart(4,'0')+'/';
  if(await hashJSON(q.binding)!==q.bindingSHA256||result.bindingSHA256!==q.bindingSHA256)throw new Error('Cage binding mismatch');
  row.bindingSHA256=q.bindingSHA256;row.barCount=q.longitudinal.schedule.length;row.hoopCount=q.cage.schedule.length;
  row.nominalMassKg=[...q.longitudinal.schedule,...q.cage.schedule].reduce((n,b)=>n+b.nominalMassKg,0);
  if(!Number.isFinite(row.nominalMassKg)||row.nominalMassKg<=0)throw new Error('Invalid nominal mass');
  for(const f of result.files){if(await sha256(f.content)!==f.sha256)throw new Error('Cage file digest mismatch');await add(prefix+f.name,f.content);row.fileNames.push(prefix+f.name);}
  const calculation={engineeringApproved:false,readyForConstruction:false,regulatoryComplianceChecked:false,binding:q.binding,bindingSHA256:q.bindingSHA256,sectionCheck:check,screen:q.screen,nominalMassKg:row.nominalMassKg,limitations:q.limitations};
  await add(prefix+'calculation.json',JSON.stringify(calculation,null,2)+'\n');row.fileNames.push(prefix+'calculation.json');
 }
 unique(coverage.map(v=>v.objectId),'coverage object IDs');
 const successful=coverage.filter(v=>v.status==='editable-screened-cage-reference');
 const report={format:'tensorarchitect-reviewed-cage-batch',schemaVersion:1,sourceRevision:current.sourceRevision,projectSHA256:current.projectSHA256,combinationResultSHA256:current.combinationResultSHA256,assignmentSHA256:await hashJSON(assignments),frameMemberCount:members.length,combinationCount:demand.combinationCount,assignedMemberCount:indexed.size,referenceMemberCount:successful.length,nominalMassKg:successful.reduce((n,v)=>n+v.nominalMassKg,0),coverage,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Frame members only; no plate, wall or footing design coverage.','Reference candidates only; missing/blocked/error members excluded from mass, not zero reinforcement. No approval, IFC, coordination, anchorage or complete code checks.']};
 await add('coverage.json',JSON.stringify(report,null,2)+'\n');
 await add('coverage.csv',csv([['memberId','objectId','status','actionCount','nominalMassKg','bindingSHA256'],...coverage.map(v=>[v.memberId,v.objectId,v.status,v.actionCount,v.nominalMassKg,v.bindingSHA256])]));
 validateFileNames(files);
 const manifest={sourceRevision:current.sourceRevision,projectSHA256:current.projectSHA256,combinationResultSHA256:current.combinationResultSHA256,reportSHA256:await hashJSON(report),files:files.map(({name,sha256,bytes})=>({name,sha256,bytes})),engineeringApproved:false,readyForConstruction:false};
 return {status:'partial-frame-candidate-batch',report,manifest,manifestSHA256:await hashJSON(manifest),files};
}
