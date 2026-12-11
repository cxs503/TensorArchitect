/** Replayed static frame actions -> bounded uniaxial RC member check. */
import {runFrame3DLoadCombinations} from '../structural-frame3d.js';
import {checkRcUniaxialInteraction} from './rc-uniaxial-interaction.js';
import {checkJSON,plain,choice,id,text,finite,hashJSON} from '../production-data.js';
const fail=message=>{throw new RangeError(message)};
const digest=(v,label)=>{if(typeof v!=='string'||! /^[0-9a-f]{64}$/.test(v))fail('Invalid '+label+' SHA-256');return v;};
// Local frame N is tension-positive; My=integral(z*sigma), Mz=-integral(y*sigma).
// RC N is compression-positive and M is positive when the explicitly chosen top is compressed.
const directions={'+z':['My',-1,'Mz'],'-z':['My',1,'Mz'],'+y':['Mz',1,'My'],'-y':['Mz',-1,'My']};
const MOMENT_ROUNDOFF_NM=1e-6;
function actionsAt(m,x){const e=m.localEndForces,[qx,qy,qz]=m.uniformLoad.forcePerLength,qt=m.uniformLoad.torsionPerLength;return {N:-e[0]-qx*x,Vy:e[1]+qy*x,Vz:e[2]+qz*x,T:-e[3]-qt*x,My:-e[4]-e[2]*x-qz*x*x/2,Mz:-e[5]+e[1]*x+qy*x*x/2};}
export async function checkRcFrameMember(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','frameModel','samplesPerMember','expectedSourceModelSHA256','expectedSourceRevision','expectedCalculationSHA256','memberId','objectId','sectionId','selection','compressionTop','basis','section'],'RC frame member');
 if(p.format!=='tensorarchitect-rc-frame-member-check'||p.schemaVersion!==1)fail('Unsupported RC frame member format');
 const memberId=id(p.memberId),objectId=id(p.objectId),sectionId=id(p.sectionId),selection=choice(p.selection,['load-cases','combinations'],'selection'),top=choice(p.compressionTop,Object.keys(directions),'compressionTop'),basis=text(p.basis,'reviewed section and force mapping basis',4000);
 const expectedModel=digest(p.expectedSourceModelSHA256,'source model'),expectedCalculation=digest(p.expectedCalculationSHA256,'calculation');
 const revision=finite(p.expectedSourceRevision,'source revision',0,Number.MAX_SAFE_INTEGER),samples=finite(p.samplesPerMember,'samples per member',2,40);
 if(!Number.isSafeInteger(revision)||!Number.isSafeInteger(samples))fail('Integer revision and sample count required');
 const r=runFrame3DLoadCombinations(p.frameModel,{samplesPerMember:samples,residualTolerance:1e-8});
 if(r.sourceModelHash!==expectedModel||r.sourceRevision!==revision)fail('Stale or missing current model identity');
 if(r.status!=='calculated'||!r.converged)fail('Frame calculation failed or requires review');
 const calculatedHash=await hashJSON(r);if(calculatedHash!==expectedCalculation)fail('Frame calculation SHA-256 mismatch');
 const member=r.input.members.find(m=>m.id===memberId);
 if(!member||member.objectId!==objectId||member.sectionId!==sectionId)fail('Member/object/section identity mismatch');
 const cases=selection==='load-cases'?r.loadCases:r.combinations;if(!cases.length)fail('No cases in selected basis');
 const [axis,sign,other]=directions[top],rows=[],actions=[];
 for(const c of cases){
  const m=c.members.find(v=>v.id===memberId),q=m.uniformLoad.forcePerLength,ext=m.sectionForceExtrema[other];
  if(q[0]!==0)fail('Variable axial force requires a different resistance-envelope method');
  if(Math.max(Math.abs(ext.min.value),Math.abs(ext.max.value))>MOMENT_ROUNDOFF_NM)fail('Biaxial bending outside uniaxial scope: '+c.selection.id);
  // N is constant; extrema of M on this interval are exactly the endpoints and stationary point.
  const extrema=m.sectionForceExtrema[axis],stations=[...new Set([0,m.length,extrema.min.x,extrema.max.x])].sort((a,b)=>a-b);
  for(const x of stations){
   const raw=actionsAt(m,x),caseId='check-'+actions.length,station=x===0?'end-i':x===m.length?'end-j':'interior';
   rows.push({id:caseId,station:station+' @ '+x+' m',axialKN:-raw.N/1000,momentKNm:sign*raw[axis]/1000,source:c.selection.source});
   actions.push({id:caseId,selection:structuredClone(c.selection),station,xM:x,localAxes:m.localAxes,frameActionsSI:raw,axialKN:-raw.N/1000,momentKNm:sign*raw[axis]/1000});
  }
 }
 const checked=await checkRcUniaxialInteraction({format:'tensorarchitect-rc-uniaxial-interaction',schemaVersion:1,memberId,objectId,sourceResultSHA256:calculatedHash,basis,section:p.section,cases:rows});
 return {format:'tensorarchitect-rc-frame-member-check-result',schemaVersion:1,status:checked.status==='requires-correction'?'requires-correction':'partial-uniaxial-check',scope:'constant axial force and single-axis bending only',memberId,objectId,sectionId,sourceModelSHA256:expectedModel,sourceRevision:revision,sourceCalculationSHA256:calculatedHash,inputSHA256:await hashJSON(p),selection,selectedCaseIds:cases.map(c=>c.selection.id),unselectedCaseIds:(selection==='load-cases'?r.combinations:r.loadCases).map(c=>c.selection.id),compressionTop:top,frameMomentAxis:axis,frameMomentToRcSign:sign,actions,sectionalCheck:checked,controllingAction:actions.find(a=>a.id===checked.controllingCaseId)??null,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Explicit static frame and reviewed RC section mapping; source project digest is caller-provided and compared to the replayed frame metadata, not independently obtained from BIM.','Constant axial force, single-axis bending, uniform transverse loads only. Orthogonal moments above 1e-6 N*m are rejected, smaller values are retained as numerical roundoff; shear and torsion are not checked.','No automatic load combinations, material or geometric inference, second-order, confinement, anchorage, shear/torsion, seismic design or actual project approval. The chosen load-case/combination family is checked; the other family is explicitly listed, not mixed into envelopes.']};
}
