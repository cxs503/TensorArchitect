/** Recover member and element actions from a hash-verified footing feedback replay. SI. */
import {solveCoupledFootingFeedback,solveCoupledFootingUnilateral} from './coupled-footing-feedback.js';
import {assembleWallPlateFrameSystem} from './plate-frame-coupling.js';
import {checkJSON,plain,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),maxAbs=v=>Math.max(0,...v.map(Math.abs)),tol=1e-8;
const multiply=(A,v)=>A.map(row=>dot(row,v));
const solvers={'tensorarchitect-coupled-footing-feedback':solveCoupledFootingFeedback,'tensorarchitect-coupled-footing-unilateral':solveCoupledFootingUnilateral};
function sectionActions(e,x){return {N:-e[0],Vy:e[1],Vz:e[2],T:-e[3],My:-e[4]-e[2]*x,Mz:-e[5]+e[1]*x};}
function memberActions(e,u){
 const d=e.dofs.map(i=>u[i]),local=multiply(e.T,d),delta=multiply(e.axes,d.slice(6,9).map((v,i)=>v-d[i])),{L,material:{E,G},section:{A,Iy,Iz,J}}=e;
 // Remove rigid translation and chord rotation before forming elastic actions.
 const N=E*A/L*delta[0],T=G*J/L*(local[9]-local[3]),ay=local[5]-delta[1]/L,by=local[11]-delta[1]/L,az=-local[4]-delta[2]/L,bz=-local[10]-delta[2]/L;
 const Vy=6*E*Iz/L**2*(ay+by),Vz=6*E*Iy/L**2*(az+bz),MyI=-E*Iy/L*(4*az+2*bz),MyJ=-E*Iy/L*(2*az+4*bz),MzI=E*Iz/L*(4*ay+2*by),MzJ=E*Iz/L*(2*ay+4*by);
 const end=[-N,Vy,Vz,-T,MyI,MzI,N,-Vy,-Vz,T,MyJ,MzJ],i=sectionActions(end,0),j=sectionActions(end,L),meanSquare=(a,b)=>(a*a+a*b+b*b)/3;
 const strainEnergyJ=L/2*(N*N/(E*A)+T*T/(G*J)+meanSquare(i.My,j.My)/(E*Iy)+meanSquare(i.Mz,j.Mz)/(E*Iz));
 return {id:e.member.id,objectId:e.member.objectId,from:e.member.from,to:e.member.to,materialId:e.member.materialId,sectionId:e.member.sectionId,lengthM:L,localAxes:e.axes,localDisplacement:local,localEndForces:end,sectionActionsAtI:i,sectionActionsAtJ:j,strainEnergyJ};
}
export async function recoverCoupledFootingActions(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','feedbackInput','expectedFeedbackSHA256'],'footing action recovery');
 if(p.format!=='tensorarchitect-coupled-footing-actions'||p.schemaVersion!==1)fail('Unsupported footing action recovery format');
 if(typeof p.expectedFeedbackSHA256!=='string'||! /^[a-f0-9]{64}$/.test(p.expectedFeedbackSHA256))fail('Explicit feedback calculation SHA-256 required');
 const q=p.feedbackInput;if(!q||!Object.hasOwn(solvers,q.format))fail('Unsupported feedback input');
 const feedback=await solvers[q.format](q),feedbackSHA256=await hashJSON(feedback);if(feedbackSHA256!==p.expectedFeedbackSHA256)fail('Feedback calculation SHA-256 mismatch');
 const a=assembleWallPlateFrameSystem(q.model),{f,b,wall,K,F,map,sign,wm,nd}=a;
 const u=new Float64Array(nd),support=new Float64Array(nd),internal=new Float64Array(nd),assigned=new Set();
 function assign(i,v){if(assigned.has(i)&&u[i]!==v)fail('Incompatible replayed shared displacement');u[i]=v;assigned.add(i);}
 feedback.frameNodes.forEach((n,i)=>n.displacement.forEach((v,d)=>{assign(6*i+d,v);support[6*i+d]+=n.reaction[d];}));
 feedback.plateNodes.forEach((n,i)=>n.localDisplacement.forEach((v,d)=>{const j=3*i+d;assign(map[j],sign[j]*v);support[map[j]]+=sign[j]*n.localReaction[d];}));
 feedback.wallNodes.forEach((n,i)=>n.localDisplacement.forEach((v,d)=>{const j=2*i+d;assign(wm[j],v);support[wm[j]]+=n.localReaction[d];}));
 if(assigned.size!==nd)fail('Incomplete recovered displacement');
 const frameMembers=f.prepared.map(e=>{const m=memberActions(e,u);e.dofs.forEach((i,j)=>{internal[i]+=e.T.reduce((s,row,k)=>s+row[j]*m.localEndForces[k],0);});return m;});
 const ub=map.map((i,j)=>sign[j]*u[i]),uw=wm.map(i=>u[i]);
 const plateElements=b.elements.map(e=>{
  const ue=e.dof.map(i=>ub[i]),local=new Float64Array(12),points=[];let bendingEnergyJ=0,shearEnergyJ=0;
  function evaluate(r,s){const {B,g,w,det}=b.matrix(e,r,s),curvature=multiply(B,ue),shearStrain=multiply(g,ue),bendingMomentPerWidthNmPerM=multiply(b.Db,curvature),transverseShearPerWidthNPerM=shearStrain.map(v=>b.S*v);return {B,g,w,det,curvature,shearStrain,bendingMomentPerWidthNmPerM,transverseShearPerWidthNPerM};}
  for(const r of b.gauss)for(const s of b.gauss){const {B,g,w,det,curvature,shearStrain,bendingMomentPerWidthNmPerM:m,transverseShearPerWidthNPerM:v}=evaluate(r,s);bendingEnergyJ+=.5*det*dot(curvature,m);shearEnergyJ+=.5*det*dot(shearStrain,v);for(let j=0;j<12;j++)local[j]+=det*(dot(B.map(row=>row[j]),m)+dot(g.map(row=>row[j]),v));points.push({r,s,areaWeightM2:det,deflectionM:dot(w,ue),curvature,shearStrain,bendingMomentPerWidthNmPerM:m,transverseShearPerWidthNPerM:v});}
  e.dof.forEach((i,j)=>{internal[map[i]]+=sign[i]*local[j];});const c=evaluate(0,0);
  return {id:e.id,nodeIds:e.ids.map(i=>b.nodes[i].id),source:e.source,areaM2:e.areaM2,pressurePa:e.pressurePa,centerDeflectionM:dot(c.w,ue),bendingMomentPerWidthNmPerM:c.bendingMomentPerWidthNmPerM,transverseShearPerWidthNPerM:c.transverseShearPerWidthNPerM,gaussPoints:points,localNodalInternalActions:Array.from(local),bendingEnergyJ,shearEnergyJ};
 });
 const wallElements=wall.elements.map(e=>{const ue=e.dof.map(i=>uw[i]),strain=multiply(e.B,ue),stress=multiply(e.D,strain),local=e.dof.map((_,j)=>e.volumeM3*dot(e.B.map(row=>row[j]),stress));e.dof.forEach((i,j)=>{internal[wm[i]]+=local[j];});return {id:e.id,nodeIds:e.nodeIds,areaM2:e.areaM2,volumeM3:e.volumeM3,strain,stress,localNodalInternalActions:local,strainEnergyJ:.5*e.volumeM3*dot(strain,stress)};});
 const assembled=K.map(row=>dot(row,u)),balance=Array.from(internal,(v,i)=>v-F[i]-support[i]),scale=K.map((row,i)=>Math.max(1,row.reduce((s,v,j)=>s+Math.abs(v*u[j]),Math.abs(F[i])+Math.abs(support[i]))));
 const frameEnergyJ=frameMembers.reduce((s,m)=>s+m.strainEnergyJ,0),plateBendingEnergyJ=plateElements.reduce((s,e)=>s+e.bendingEnergyJ,0),plateShearEnergyJ=plateElements.reduce((s,e)=>s+e.shearEnergyJ,0),wallEnergyJ=wallElements.reduce((s,e)=>s+e.strainEnergyJ,0),structuralEnergyJ=frameEnergyJ+plateBendingEnergyJ+plateShearEnergyJ+wallEnergyJ;
 const previous=feedback.execution,energyScale=Math.max(1,2*Math.abs(structuralEnergyJ)+2*Math.abs(previous.structuralEnergyJ)+Math.abs(previous.externalWorkJ)),execution={frameEnergyJ,plateBendingEnergyJ,plateShearEnergyJ,wallEnergyJ,structuralEnergyJ,assemblyResidual:maxAbs(Array.from(internal,(v,i)=>(v-assembled[i])/scale[i])),nodalBalanceResidual:maxAbs(balance.map((v,i)=>v/scale[i])),energyRecoveryResidual:2*Math.abs(structuralEnergyJ-previous.structuralEnergyJ)/energyScale,energyBalanceResidual:Math.abs(2*(structuralEnergyJ+previous.soilEnergyJ)-previous.externalWorkJ)/Math.max(1,2*Math.abs(structuralEnergyJ+previous.soilEnergyJ)+Math.abs(previous.externalWorkJ))};
 if(![...internal,...assembled,...balance,...Object.values(execution)].every(Number.isFinite)||Math.max(execution.assemblyResidual,execution.nodalBalanceResidual,execution.energyRecoveryResidual,execution.energyBalanceResidual)>tol)fail('Recovered actions failed assembly, equilibrium or energy verification');
 return {format:'tensorarchitect-coupled-footing-actions-result',schemaVersion:1,status:'partial-static-action-recovery',sourceModelSHA256:feedback.sourceModelSHA256,sourceRevision:feedback.sourceRevision,modelSHA256:feedback.modelSHA256,feedbackSHA256,feedbackInputSHA256:feedback.inputSHA256,inputSHA256:await hashJSON(p),loadCase:f.model.loadCases[0],feedback,frameMembers,plateElements,wallElements,execution,localEndForceOrder:['FxI','FyI','FzI','MxI','MyI','MzI','FxJ','FyJ','FzJ','MxJ','MyJ','MzJ'],wallStressOrder:['sigmaU','sigmaV','tauUV'],wallStrainOrder:['epsilonU','epsilonV','engineeringGammaUV'],wallAxes:{U:wall.axis===0?[1,0,0]:[0,1,0],V:[0,0,1],originM:wall.origin},plateResultantOrder:{bending:['Mx','My','Mxy'],shear:['Qx','Qy']},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['One explicit small-displacement static nodal/pressure load case after rigid footing feedback; inherited model and soil restrictions apply. Frame tension-positive N, no member distributed loads; local end actions and section forces follow the existing 3D frame convention.','Plate center and integration-point samples use the original MITC4 curvature and shear conventions, not design envelopes; CST wall stresses are element averages. No automatic BIM mapping or code/strength/design approval.','Assembly and nodal balance scaled per DOF by max(1 SI unit, absolute stiffness-displacement terms plus load/reaction magnitudes); energy checks use max(1 J, stated energy/work magnitudes). Original feedback residual gates are independently enforced by replay.']};
}
