/** Static missing-mode correction for the represented coupled elastic DOFs, not a seismic approval. */
import {assembleWallPlateFrameDynamics,solveWallPlateFrameModal} from './wall-plate-frame-modal.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
import {checkJSON,plain,finite,text} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),mul=(A,v)=>A.map(r=>dot(r,v)),norm=v=>Math.hypot(...v);
export function solveCoupledResidualMass(input){
 checkJSON(input);const p=plain(input,['format','schemaVersion','model','mass','direction','retainedModeCount','zeroPeriodAccelerationMPerS2','accelerationSource'],'residual mass');
 if(p.format!=='tensorarchitect-coupled-residual-mass'||p.schemaVersion!==1)fail('Unsupported residual mass format');
 const d=['X','Y','Z'].indexOf(p.direction);if(d<0)fail('Explicit single global direction required');
 const zpa=finite(p.zeroPeriodAccelerationMPerS2,'zero-period acceleration',0,1e6),source=text(p.accelerationSource,'acceleration source',4000);
 const a=assembleWallPlateFrameDynamics({model:p.model,mass:p.mass}),n=a.free.length,k=finite(p.retainedModeCount,'retained mode count',1,Math.min(24,n));
 if(!Number.isInteger(k)||n>250||(k===24&&n>24))fail('Mode count requires next-mode check or complete basis');
 const modal=solveWallPlateFrameModal({format:'tensorarchitect-wall-plate-frame-modal',schemaVersion:1,model:p.model,mass:p.mass,modeCount:Math.min(n,k+1)});
 const gap=k===n?null:1-modal.modes[k-1].frequencyHz/modal.modes[k].frequencyHz;
 if(gap!==null&&gap<=1e-6)fail('Truncation splits a near-repeated frequency group');
 const reduce=A=>a.free.map(i=>Float64Array.from(a.free,j=>A[i][j])),K=reduce(a.K),M=reduce(a.M),b=a.free.map(i=>dot(a.M[i],a.influence[d]));
 const r=b.slice(),retained=b.map(()=>0),vectors=[];let effective=0;
 for(const m of modal.modes.slice(0,k)){
  const full=new Float64Array(a.nd);
  m.frameNodes.forEach((v,i)=>full.set([...v.displacement,...v.rotation],6*i));
  m.plateNodes.forEach((v,i)=>[v.deflection,v.globalRotationXY[1],-v.globalRotationXY[0]].forEach((x,j)=>full[a.map[3*i+j]]=a.sign[3*i+j]*x));
  m.wallNodes.forEach((v,i)=>v.localDisplacement.forEach((x,j)=>full[a.wm[2*i+j]]=x));
  const phi=a.free.map(i=>full[i]),gamma=dot(phi,b),mp=mul(M,phi);vectors.push(phi);effective+=gamma**2;
  for(let i=0;i<n;i++){r[i]-=mp[i]*gamma;retained[i]+=phi[i]*gamma*zpa/m.eigenvaluePerS2;}
 }
 const projected=dot(b,solvePositiveDefinite(M,b)),remaining=dot(r,solvePositiveDefinite(M,r)),represented=a.directionalMassKg[d];
 const massError=Math.abs(projected-effective-remaining)/represented,orthogonality=Math.max(...vectors.map(v=>Math.abs(dot(v,r))))/Math.sqrt(represented);
 const force=r.map(x=>x*zpa),u=solvePositiveDefinite(K,force),total=solvePositiveDefinite(K,b.map(x=>x*zpa)),ku=mul(K,u);
 const residual=norm(ku.map((v,i)=>v-force[i]))/Math.max(Number.MIN_VALUE,norm(force)+norm(ku),norm(b)*zpa*1e-12);
 const closure=norm(total.map((v,i)=>v-retained[i]-u[i]))/Math.max(Number.MIN_VALUE,norm(total));
 if(![massError,orthogonality,residual,closure,remaining].every(Number.isFinite)||massError>1e-8||orthogonality>1e-7||residual>1e-7||closure>1e-7||remaining<0||(k===n&&remaining/represented>1e-8))fail('Residual mass, equilibrium or constant-acceleration closure failed');
 const full=Array(a.nd).fill(0);a.free.forEach((j,i)=>full[j]=u[i]);
 const ub=a.map.map((j,i)=>a.sign[i]*full[j]),uw=a.wm.map(j=>full[j]);
 const result={format:'tensorarchitect-coupled-residual-mass-result',schemaVersion:1,direction:p.direction,retainedModeCount:k,zeroPeriodAccelerationMPerS2:zpa,accelerationSource:source,componentMassBasisSource:a.componentMassBasisSource,freeDofIndices:a.free,freeExcitationMassVector:b,residualExcitationMassVector:r,residualGeneralizedLoadOnFreeDofs:force,sharedDofUnits:"Translations in m and rotations in rad; conjugate loads in N and N m; excitation vectors are generalized mass per unit translational acceleration.",signedCorrectionOnSharedDofs:full,retainedConstantAccelerationOnFreeDofs:retained,frameMembers:a.f.prepared.map(e=>({id:e.member.id,objectId:e.member.objectId??null,localEndForces:mul(e.k,mul(e.T,e.dofs.map(i=>full[i])))})),plateElements:a.b.elements.map(e=>{const ue=e.dof.map(i=>ub[i]),{B,g}=a.b.matrix(e,0,0);return {id:e.id,bendingMomentPerWidthNmPerM:mul(a.b.Db,mul(B,ue)),transverseShearPerWidthNPerM:mul(g,ue).map(x=>a.b.S*x)};}),wallElements:a.wall.elements.map(e=>({id:e.id,stressPa:mul(e.D,mul(e.B,e.dof.map(i=>uw[i])))})),mass:{representedDirectionalKg:represented,projectedFreeKg:projected,retainedEffectiveKg:effective,residualProjectedKg:remaining,nonprojectedRepresentedKg:represented-projected},execution:{freeDofs:n,relativeCutoffFrequencyGap:gap,massClosureRelativeError:massError,retainedOrthogonalityRelativeError:orthogonality,equilibriumRelativeResidual:residual,constantAccelerationClosureRelativeError:closure},interpretation:'Signed static residual for explicit zero-period acceleration only; not a combined SRSS/CQC peak or simultaneous design load combination. Unrepresented component and nonstructural mass cannot be recovered by modal correction.',engineeringApproved:false,readyForConstruction:false,regulatoryComplianceChecked:false};
 checkJSON(result);return result;
}
