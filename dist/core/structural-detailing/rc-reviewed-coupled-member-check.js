/** Candidate rectangular uniaxial resistance for reviewed coupled static results.
 * Nodal loads only. Not full member design, code check or reinforcement adoption.
 */
import {buildReviewedCoupledMemberDemands} from '../structural/reviewed-coupled-member-demands.js';
import {checkRcUniaxialInteraction} from './rc-uniaxial-interaction.js';
import {checkJSON,plain,id,text,choice,finite,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const directions={'+z':['My',-1,'Mz'],'-z':['My',1,'Mz'],'+y':['Mz',1,'My'],'-y':['Mz',-1,'My']};
const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<=1e-8*Math.max(Math.abs(a),Math.abs(b),1e-12);
export async function checkRcReviewedCoupledMember(reviewed,current,assignment){
 checkJSON(assignment);
 const a=plain(assignment,['memberId','objectId','sectionId','compressionTop','basis','section'],'explicit trial assignment');
 const memberId=id(a.memberId),objectId=id(a.objectId),sectionId=id(a.sectionId),top=choice(a.compressionTop,Object.keys(directions),'compression top'),basis=text(a.basis,'trial mapping basis',4000);
 const d=await buildReviewedCoupledMemberDemands(reviewed,current);
 const selected=d.rows.filter(v=>v.memberId===memberId);
 if(!selected.length||selected.some(v=>v.objectId!==objectId))fail('Member/object identity mismatch');
 const b=finite(a.section?.widthMm,'width mm',50,10000)/1000,h=finite(a.section?.depthMm,'depth mm',50,10000)/1000;
 const [axis,sign,other]=directions[top],expected={A:b*h,Iy:top.endsWith('z')?b*h**3/12:h*b**3/12,Iz:top.endsWith('z')?h*b**3/12:b*h**3/12};
 for(const c of reviewed.combinations.results){
  const f=c.request.model.frame,m=f.members.find(x=>x.id===memberId),s=f.sections?.find(x=>x.id===sectionId);
  if(!m||m.objectId!==objectId||m.sectionId!==sectionId||!s||Object.keys(expected).some(k=>!near(s[k],expected[k])))fail('Trial rectangular section differs from analysis A/I or section identity');
  if(f.loadCases?.some(l=>l.gravity||l.memberLoads?.length))fail('Distributed member actions outside coupled nodal-only scope');
 }
 const actions=selected.map((v,i)=>{
  // Section-cut convention of structural-frame3d; reverse nodal end sign at J.
  const k=v.end==='from'?1:-1,[fx,fy,fz,mx,my,mz]=v.localEndActions;
  const raw={N:-k*fx,Vy:k*fy,Vz:k*fz,T:-k*mx,My:-k*my,Mz:-k*mz};
  return {id:'check-'+i,combinationId:v.combinationId,end:v.end,nodeId:v.nodeId,localAxes:v.localAxes,frameActionsSI:raw,axialKN:-raw.N/1000,momentKNm:sign*raw[axis]/1000,orthogonalMomentNm:raw[other]};
 });
 const blocked=actions.filter(x=>Math.abs(x.orthogonalMomentNm)>1e-6);
 const check=blocked.length?null:await checkRcUniaxialInteraction({format:'tensorarchitect-rc-uniaxial-interaction',schemaVersion:1,memberId,objectId,sourceResultSHA256:d.combinationResultSHA256,basis,section:a.section,cases:actions.map(x=>({id:x.id,station:x.end+' '+x.nodeId,axialKN:x.axialKN,momentKNm:x.momentKNm,source:'Reviewed combination '+x.combinationId}))});
 return {format:'tensorarchitect-rc-reviewed-coupled-member-check-result',schemaVersion:1,memberId,objectId,sectionId,sourceRevision:d.sourceRevision,projectSHA256:d.projectSHA256,sourceResultSHA256:d.combinationResultSHA256,assignmentSHA256:await hashJSON(assignment),compressionTop:top,frameMomentAxis:axis,status:blocked.length?'blocked-biaxial':check.status==='requires-correction'?'requires-correction':'partial-uniaxial-check',actions,blockedCaseIds:blocked.map(x=>x.id),sectionalCheck:check,controllingAction:check?actions.find(x=>x.id===check.controllingCaseId)??null:null,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Explicit rectangular trial section matching A/I only; not proof of physical reinforcement, materials or BIM geometry.','Constant axial and linear section moments for nodal-only members; end cuts bound single-axis bending. Orthogonal bending above 1e-6 N m blocks the entire member.','Shear and torsion retained but unchecked; no stability, seismic, code combinations, detailing or adoption.']};
}
