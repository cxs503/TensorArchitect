/** Hash-verified soil-coupled member actions -> discrete simultaneous RC equilibrium witnesses. */
import {recoverCoupledFootingActions} from '../structural/coupled-footing-actions.js';
import {solveRcBiaxialDemand} from './rc-biaxial-demand.js';
import {checkJSON,plain,choice,id,text,finite,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const digest=(v,label)=>{if(typeof v!=='string'||! /^[a-f0-9]{64}$/.test(v))fail('Invalid '+label+' SHA-256');return v;};
const axes=['+y','-y','+z','-z'],components=['N','Vy','Vz','T','My','Mz'];
// Frame tension-positive: My=integral(z*sigma), Mz=-integral(y*sigma).
// RC compression-positive: Mx=integral(y_section*sigma_c), My=integral(x_section*sigma_c).
const moment=(a,r)=>(a[0]==='+'?1:-1)*(a[1]==='y'?r.Mz:-r.My)/1000;
export async function replayRcFootingBiaxial(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','recoveryInput','expectedRecoverySHA256','expectedSourceModelSHA256','expectedSourceRevision','memberId','objectId','sectionId','sectionAxes','basis','section'],'RC footing biaxial replay');
 if(p.format!=='tensorarchitect-rc-footing-biaxial-replay'||p.schemaVersion!==1)fail('Unsupported format');
 const memberId=id(p.memberId),objectId=id(p.objectId),sectionId=id(p.sectionId),basis=text(p.basis,'reviewed centroid, material and section orientation basis',4000);
 const map=plain(p.sectionAxes,['x','y'],'section axes'),xAxis=choice(map.x,axes,'section x axis'),yAxis=choice(map.y,axes,'section y axis');if(xAxis[1]===yAxis[1])fail('Section axes must be orthogonal signed frame transverse axes');
 const expectedModel=digest(p.expectedSourceModelSHA256,'source model'),expectedRecovery=digest(p.expectedRecoverySHA256,'recovery'),revision=finite(p.expectedSourceRevision,'source revision',0,Number.MAX_SAFE_INTEGER);if(!Number.isSafeInteger(revision))fail('Integer revision required');
 const r=await recoverCoupledFootingActions(p.recoveryInput);
 if(r.status!=='partial-static-action-recovery'||r.sourceModelSHA256!==expectedModel||r.sourceRevision!==revision)fail('Stale or missing current model identity');
 const actualHash=await hashJSON(r);if(actualHash!==expectedRecovery)fail('Action recovery SHA-256 mismatch');
 const m=r.frameMembers.find(v=>v.id===memberId);if(!m||m.objectId!==objectId||m.sectionId!==sectionId||!(m.lengthM>0))fail('Member/object/section identity mismatch');
 // With no distributed member loading, the section forces are affine between the recovered ends.
 // Retain simultaneous forces, rather than independent maxima from different sections.
 const actions=[];
 for(const fraction of [0,.5,1]){
  const xM=fraction*m.lengthM,station=fraction===0?'end-i':fraction===1?'end-j':'midspan';
  const raw=Object.fromEntries(components.map(k=>[k,(1-fraction)*m.sectionActionsAtI[k]+fraction*m.sectionActionsAtJ[k]]));
  if(!Object.values(raw).every(Number.isFinite))fail('Nonfinite station actions');
  const demand={axialKN:-raw.N/1000,momentXKNm:moment(yAxis,raw),momentYKNm:moment(xAxis,raw),source:('Soil-coupled '+r.loadCase.id+' @ '+xM+' m; '+r.loadCase.source).slice(0,4000)};
  const sectionalCheck=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId,objectId,sourceResultSHA256:actualHash,section:p.section,demand});
  actions.push({station,xM,frameActionsSI:raw,demand,sectionalCheck});
 }
 const unproven=actions.filter(a=>!a.sectionalCheck.converged);
 return {format:'tensorarchitect-rc-footing-biaxial-replay-result',schemaVersion:1,status:unproven.length?'station-equilibrium-not-demonstrated':'discrete-equilibrium-witnesses',memberId,objectId,sectionId,materialId:m.materialId,sourceModelSHA256:expectedModel,sourceRevision:revision,modelSHA256:r.modelSHA256,feedbackSHA256:r.feedbackSHA256,sourceRecoverySHA256:actualHash,inputSHA256:await hashJSON(p),loadCase:structuredClone(r.loadCase),sectionAxes:{x:xAxis,y:yAxis},localAxes:structuredClone(m.localAxes),basis,actions,unprovenStations:unproven.map(a=>a.station),maxScaledResidual:Math.max(...actions.map(a=>a.sectionalCheck.maxScaledResidual)),fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['One explicit small-displacement static soil-coupled case, no distributed member loads; simultaneous axial and biaxial moment witnesses at two ends and midpoint only.','Reviewed centroid/axis/material and section mapping are caller-supplied; BIM digest compared to replay metadata, not independently obtained. Shear and torsion retained but not checked.','An equilibrium witness is not a capacity surface, stability, shear/torsion, reinforcement detailing or code approval. A failed search does not demonstrate infeasibility. No automatic load combinations or full-length acceptance.']};
}
