/** Recover elastic component actions from a replayed, soil-coupled equilibrium (SI). */
import {assembleWallPlateFrameSystem} from './plate-frame-coupling.js';
import {solveCoupledFootingFeedback,solveCoupledFootingUnilateral} from './coupled-footing-feedback.js';
import {checkJSON,plain,hashJSON} from '../production-data.js';
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const mul=(A,x)=>A.map(r=>dot(r,x));
const fail=m=>{throw new RangeError(m)};
const tol=1e-8;
export async function recoverCoupledFootingMembers(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','feedback','expectedFeedbackSHA256'],'footing member recovery');
 if(p.format!=='tensorarchitect-coupled-footing-member-recovery'||p.schemaVersion!==1||typeof p.expectedFeedbackSHA256!=='string'||! /^[a-f0-9]{64}$/.test(p.expectedFeedbackSHA256))fail('Invalid recovery contract');
 const unilateral=p.feedback?.format==='tensorarchitect-coupled-footing-unilateral';
 const r=await (unilateral?solveCoupledFootingUnilateral:solveCoupledFootingFeedback)(p.feedback);
 const feedbackSHA256=await hashJSON(r);if(feedbackSHA256!==p.expectedFeedbackSHA256)fail('Stale feedback result digest');
 const a=assembleWallPlateFrameSystem(p.feedback.model),{f,b,wall,map,sign,wm,nd,K,F}=a;
 const u=new Float64Array(nd),reactions=new Float64Array(nd),assigned=new Set();let compatibility=0;
 const put=(i,v)=>{if(!Number.isFinite(v))fail('Nonfinite displacement');if(assigned.has(i))compatibility=Math.max(compatibility,Math.abs(u[i]-v));else{u[i]=v;assigned.add(i);}};
 r.frameNodes.forEach((n,i)=>{if(n.id!==f.model.nodes[i].id)fail('Frame node mismatch');n.displacement.forEach((v,j)=>put(6*i+j,v));n.reaction.forEach((v,j)=>reactions[6*i+j]+=v);});
 r.plateNodes.forEach((n,i)=>{if(n.id!==b.nodes[i].id)fail('Plate node mismatch');n.localDisplacement.forEach((v,j)=>put(map[3*i+j],sign[3*i+j]*v));n.localReaction.forEach((v,j)=>reactions[map[3*i+j]]+=sign[3*i+j]*v);});
 r.wallNodes.forEach((n,i)=>{if(n.id!==wall.nodes[i].id)fail('Wall node mismatch');n.localDisplacement.forEach((v,j)=>put(wm[2*i+j],v));n.localReaction.forEach((v,j)=>reactions[wm[2*i+j]]+=v);});
 if(assigned.size!==nd||compatibility!==0)fail('Shared displacement mismatch');
 const ku=mul(K,u),equilibrium=Math.max(...ku.map((v,i)=>Math.abs(v-F[i]-reactions[i])/Math.max(1e-30,K[i].reduce((s,k,j)=>s+Math.abs(k*u[j]),Math.abs(F[i])+Math.abs(reactions[i])))));
 const frameMembers=f.prepared.map(e=>{const d=mul(e.T,e.dofs.map(i=>u[i])),q=mul(e.k,d);return {id:e.member.id,objectId:e.member.objectId,from:e.member.from,to:e.member.to,lengthM:e.L,localAxes:e.axes,localDisplacement:d,localEndForces:q};});
 const ub=map.map((j,i)=>sign[i]*u[j]),uw=wm.map(j=>u[j]);
 const plateElements=b.elements.map(e=>{const d=e.dof.map(i=>ub[i]),{B,g,w}=b.matrix(e,0,0);return {id:e.id,nodeIds:e.ids.map(i=>b.nodes[i].id),source:e.source,centerDeflectionM:dot(w,d),bendingMomentPerWidthNmPerM:mul(b.Db,mul(B,d)),transverseShearPerWidthNPerM:mul(g,d).map(v=>b.S*v)};});
 const wallElements=wall.elements.map(e=>{const strain=mul(e.B,e.dof.map(i=>uw[i]));return {id:e.id,nodeIds:e.nodeIds,strain,stressPa:mul(e.D,strain)};});
 const energy=.5*dot(u,ku),energyResidual=Math.abs(energy-r.execution.structuralEnergyJ)/Math.max(1e-30,Math.abs(energy)+Math.abs(r.execution.structuralEnergyJ));
 const execution={maxSharedDisplacementDifference:compatibility,maxEquilibriumBackwardError:equilibrium,structuralEnergyJ:energy,energyResidual};
 const result={format:'tensorarchitect-coupled-footing-member-recovery-result',schemaVersion:1,status:'partial-recovered-elastic-actions',feedbackSHA256,sourceModelSHA256:r.sourceModelSHA256,sourceRevision:r.sourceRevision,modelSHA256:r.modelSHA256,inputSHA256:r.inputSHA256,frameMembers,plateElements,wallElements,footings:r.footings,execution,feedbackExecution:r.execution,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,conventions:{frame:'Local right-handed axes; end nodal actions [Fx,Fy,Fz,Mx,My,Mz] at I then J, N and N*m; tension FxI<0, FxJ>0.',plate:'Center sample [Mx,My,Mxy] and [Qx,Qy] in existing Mindlin local sign convention, w positive downward.',wall:'[epsilonU,epsilonV,engineeringGammaUV] and [sigmaU,sigmaV,tauUV] in existing wall U,V axes, tension positive.'},limitations:['Replays one explicit wall/plate/frame static case with rigid Winkler footing feedback, linear elastic component stiffness and no member distributed loads. No new stiffness or nonlinear structural geometry.','Center plate samples are not envelopes or punching checks; wall CST membrane only. Source identity supplied by caller. No code design, geotechnical verification, actual BIM mapping or construction approval.']};
 checkJSON(result);if(Math.max(equilibrium,energyResidual)>tol)fail('Recovered equilibrium or energy mismatch');return result;
}
