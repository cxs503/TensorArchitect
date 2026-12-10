/** Bounded, complete-basis, single-axis elastic response spectrum on shared structural DOFs. */
import {assembleWallPlateFrameDynamics,solveWallPlateFrameModal} from './wall-plate-frame-modal.js';
import {equalDampingCQCCorrelation} from '../structural-advanced.js';
import {checkJSON,plain,finite,text,rows} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),mul=(A,v)=>A.map(r=>dot(r,v));
function curve(input){
 const p=plain(input,['kind','units','source','dampingRatio','interpolation','outOfRange','points'],'spectrum');
 plain(p.units,['period','acceleration'],'spectrum units');
 if(p.kind!=='pseudo-acceleration'||p.units.period!=='s'||p.units.acceleration!=='m/s²'||p.interpolation!=='linear'||p.outOfRange!=='error')fail('Explicit SI pseudo-acceleration, linear interpolation and no extrapolation required');
 const points=rows(p.points,'spectrum points',1000).map(x=>{plain(x,['period','acceleration'],'spectrum point');return {period:finite(x.period,'period',0,1e8),acceleration:finite(x.acceleration,'acceleration',0,1e6)};});
 if(points.length<2||points.some((x,i)=>i&&x.period<=points[i-1].period))fail('At least two strictly increasing spectrum periods required');
 return {...p,source:text(p.source,'spectrum source',4000),dampingRatio:finite(p.dampingRatio,'damping ratio',1e-6,.5),points};
}
function ordinate(p,T){
 if(T<p.points[0].period||T>p.points.at(-1).period)fail('Modal period outside explicit spectrum');
 const i=p.points.findIndex(x=>x.period>=T);if(i===0)return p.points[0].acceleration;
 const a=p.points[i-1],b=p.points[i];return a.acceleration+(b.acceleration-a.acceleration)*(T-a.period)/(b.period-a.period);
}
function peak(v,C){
 let q=0,scale=0;for(let i=0;i<v.length;i++)for(let j=0;j<v.length;j++){const term=v[i]*C[i][j]*v[j];q+=term;scale+=Math.abs(term);}
 if(!Number.isFinite(q)||!Number.isFinite(scale)||q< -1e-12*scale)fail('Invalid modal quadratic response');return Math.sqrt(Math.max(0,q));
}
export function solveWallPlateFrameSpectrum(input){
 checkJSON(input);const p=plain(input,['format','schemaVersion','model','mass','direction','spectrum','combination','minimumEffectiveMassRatio'],'coupled spectrum');
 if(p.format!=='tensorarchitect-wall-plate-frame-spectrum'||p.schemaVersion!==1)fail('Unsupported coupled spectrum format');
 const d=['X','Y','Z'].indexOf(p.direction);if(d<0||!['SRSS','CQC'].includes(p.combination))fail('Single global direction and SRSS or CQC required');
 const threshold=finite(p.minimumEffectiveMassRatio,'minimum effective mass ratio',.01,1),s=curve(p.spectrum),a=assembleWallPlateFrameDynamics({model:p.model,mass:p.mass});
 if(a.free.length>24)fail('Complete modal basis required; coupled spectrum currently supports at most 24 free DOFs');
 const modal=solveWallPlateFrameModal({format:'tensorarchitect-wall-plate-frame-modal',schemaVersion:1,model:p.model,mass:p.mass,modeCount:a.free.length});
 if(!modal.execution.completeModalBasis)fail('Incomplete modal basis');
 const C=modal.modes.map((x,i)=>modal.modes.map((y,j)=>p.combination==='SRSS'?+(i===j):equalDampingCQCCorrelation(Math.sqrt(x.eigenvaluePerS2),Math.sqrt(y.eigenvaluePerS2),s.dampingRatio)));
 let maxResidual=0;
 const responses=modal.modes.map(m=>{
  const Sa=ordinate(s,m.periodS),gamma=m.participationXYZ[d],amp=gamma*Sa/m.eigenvaluePerS2,phi=new Float64Array(a.nd);
  m.frameNodes.forEach((n,i)=>phi.set([...n.displacement,...n.rotation],6*i));
  m.plateNodes.forEach((n,i)=>{const local=[n.deflection,n.globalRotationXY[1],-n.globalRotationXY[0]];local.forEach((v,j)=>phi[a.map[3*i+j]]=a.sign[3*i+j]*v);});
  m.wallNodes.forEach((n,i)=>n.localDisplacement.forEach((v,j)=>phi[a.wm[2*i+j]]=v));
  const u=Array.from(phi,v=>v*amp),ku=mul(a.K,u),force=mul(a.M,phi).map(x=>x*gamma*Sa);
  const residual=Math.hypot(...a.free.map(i=>ku[i]-force[i]))/Math.max(Number.MIN_VALUE,Math.hypot(...a.free.map(i=>ku[i]))+Math.hypot(...a.free.map(i=>force[i])));
  if(!Number.isFinite(residual)||residual>1e-7)fail('Modal elastic equilibrium failed');maxResidual=Math.max(maxResidual,residual);
  const uf=u.slice(0,a.f.ndof),ub=a.map.map((j,i)=>a.sign[i]*u[j]),uw=a.wm.map(j=>u[j]);
  const frameMembers=a.f.prepared.map(e=>({id:e.member.id,objectId:e.member.objectId,localEndForces:mul(e.k,mul(e.T,e.dofs.map(i=>uf[i])))}));
  const plateElements=a.b.elements.map(e=>{const ue=e.dof.map(i=>ub[i]),{B,g}=a.b.matrix(e,0,0);return {id:e.id,bendingMomentPerWidthNmPerM:mul(a.b.Db,mul(B,ue)),transverseShearPerWidthNPerM:mul(g,ue).map(x=>a.b.S*x)};});
  const wallElements=a.wall.elements.map(e=>({id:e.id,stressPa:mul(e.D,mul(e.B,e.dof.map(i=>uw[i])))}));
  return {mode:m.mode,periodS:m.periodS,spectralAccelerationMPerS2:Sa,participationFactor:gamma,modalCoordinate:amp,effectiveMassKg:gamma*gamma,sharedDisplacement:u,modalInertiaOnFreeDofs:a.free.map(i=>force[i]),elasticActionOnFixedDofs:ku.filter((_,i)=>a.fixed[i]),relativeResidual:residual,frameMembers,plateElements,wallElements};
 });
 const combined=fn=>peak(responses.map(fn),C),u=Array.from({length:a.nd},(_,i)=>combined(r=>r.sharedDisplacement[i]));
 const members=a.f.prepared.map((e,i)=>({id:e.member.id,objectId:e.member.objectId,localEndForcePeak:Array.from({length:12},(_,j)=>combined(r=>r.frameMembers[i].localEndForces[j]))}));
 const plates=a.b.elements.map((e,i)=>({id:e.id,bendingMomentPerWidthPeakNmPerM:[0,1,2].map(j=>combined(r=>r.plateElements[i].bendingMomentPerWidthNmPerM[j])),transverseShearPerWidthPeakNPerM:[0,1].map(j=>combined(r=>r.plateElements[i].transverseShearPerWidthNPerM[j]))}));
 const walls=a.wall.elements.map((e,i)=>({id:e.id,stressPeakPa:[0,1,2].map(j=>combined(r=>r.wallElements[i].stressPa[j]))}));
 const ratio=modal.mass.cumulativeDirectionalMassRatioXYZ[d],passed=ratio+1e-10>=threshold;
 const result={format:'tensorarchitect-wall-plate-frame-spectrum-result',schemaVersion:1,status:passed?'calculated':'requires-correction',direction:p.direction,spectrum:s,combination:p.combination,correlationMatrix:C,modal,modalResponses:responses,freeDofIndices:a.free,fixedDofIndices:Array.from({length:a.nd},(_,i)=>i).filter(i=>a.fixed[i]),frameNodes:a.f.model.nodes.map((n,i)=>({id:n.id,displacementPeakM:u.slice(6*i,6*i+3),rotationPeakRad:u.slice(6*i+3,6*i+6)})),plateNodes:a.b.nodes.map((n,i)=>({id:n.id,verticalDisplacementPeakM:u[a.map[3*i]],rotationXYPeakRad:[u[a.map[3*i+2]],u[a.map[3*i+1]]]})),wallNodes:a.wall.nodes.map((n,i)=>({id:n.id,localDisplacementPeakM:[u[a.wm[2*i]],u[a.wm[2*i+1]]]})),frameMembers:members,plateElements:plates,wallElements:walls,massCheck:{representedDirectionalMassKg:modal.mass.directionalMassKgXYZ[d],projectedFreeMassKg:modal.mass.projectedFreeMassKgXYZ[d],effectiveMassKg:modal.mass.cumulativeEffectiveMassKgXYZ[d],ratio,minimumEffectiveMassRatio:threshold,passed,criterion:'Effective mass / full represented directional component mass, including restrained mass'},execution:{completeModalBasis:true,maxRelativeResidual:maxResidual},interpretation:'SRSS/CQC component peaks are unsigned, non-simultaneous estimates, not signed load combinations. Per-mode signed quantities retain local axes and shared mapping from the original model.',engineeringApproved:false,readyForConstruction:false,regulatoryComplianceChecked:false,limitations:['Complete basis only, at most 24 free DOFs; no truncated repeated-frequency groups, missing-mass correction, directional combination, eccentricity or prescribed design spectrum selection.','Component mass denominator excludes unrepresented wall/plate directions and additional mass, is additive and not a verified building mass. No regulatory or seismic compliance claim.','Plate results at element centers only; wall CST in-plane stress; frame local elastic end actions. Fixed DOF elastic actions exclude direct support inertia and are not total seismic reactions.']};
 checkJSON(result);return result;
}
