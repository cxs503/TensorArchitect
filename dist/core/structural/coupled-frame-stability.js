/** Frame axial initial-stress stability in the existing shared wall/plate/frame coordinates.
 * Wall and plate supply elastic stiffness only; this is NOT whole-structure buckling.
 */
import {assembleWallPlateFrameSystem,solveWallPlateFrameCoupling} from './plate-frame-coupling.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
import {checkJSON,plain,finite,text} from '../production-data.js';
const zeros=n=>Array.from({length:n},()=>new Float64Array(n));
const fail=m=>{throw new RangeError(m)};
export function assembleCoupledFrameInitialStress(model){
 const a=assembleWallPlateFrameSystem(model);
 if(a.free.length>250)fail('Coupled stability limited to 250 free DOFs');
 // Use the COUPLED reference solution, not the frame-only axial forces.
 const reference=solveWallPlateFrameCoupling(model),G=zeros(a.nd),axial=[];
 for(let n=0;n<a.f.prepared.length;n++){
  const e=a.f.prepared[n],r=reference.frameMembers[n],P=r.localEndForces[0],Q=-r.localEndForces[6],L=e.L;
  if(r.id!==e.member.id||!Number.isFinite(P)||Math.abs(P-Q)>1e-10*Math.max(1,Math.abs(P),Math.abs(Q)))fail('Reference member axial equilibrium failed');
  axial.push({id:r.id,objectId:r.objectId,compressionN:P,lengthM:L,localAxes:r.localAxes});
  // P * integral of cubic Hermite slope products. Constant P because the
  // coupling input excludes distributed loads. Local z slope = -ry.
  const h=[[36,3*L,-36,3*L],[3*L,4*L*L,-3*L,-L*L],[-36,-3*L,36,-3*L],[3*L,-L*L,-3*L,4*L*L]],g=zeros(12);
  for(const [d,s] of [[[1,5,7,11],[1,1,1,1]],[[2,4,8,10],[1,-1,1,-1]]])for(let i=0;i<4;i++)for(let j=0;j<4;j++)g[d[i]][d[j]]=P/(30*L)*h[i][j]*s[i]*s[j];
  for(let i=0;i<12;i++)for(let j=0;j<=i;j++){
   let v=0;for(let k=0;k<12;k++)for(let l=0;l<12;l++)v+=e.T[k][i]*g[k][l]*e.T[l][j];
   G[e.dofs[i]][e.dofs[j]]+=v;if(i!==j)G[e.dofs[j]][e.dofs[i]]+=v;
  }
 }
 if(G.some(r=>r.some(v=>!Number.isFinite(v))))fail('Nonfinite geometric stiffness');
 return {...a,G,axial,reference};
}
export function solveCoupledFrameStability(input){
 checkJSON(input);const p=plain(input,['format','schemaVersion','model','referenceSource','maxLoadFactor'],'coupled frame stability');
 if(p.format!=='tensorarchitect-coupled-frame-stability'||p.schemaVersion!==1)fail('Unsupported stability format');
 const source=text(p.referenceSource,'reference source',4000),max=finite(p.maxLoadFactor,'maxLoadFactor',1,1e9),a=assembleCoupledFrameInitialStress(p.model),{free}=a;
 const K=free.map(i=>free.map(j=>a.K[i][j])),G=free.map(i=>free.map(j=>a.G[i][j])),rhs=free.map(()=>0);
 // Same diagonal equilibration and pivot threshold as existing elastic solver.
 // For K SPD, positive definiteness along K-lambda*G is an interval, even if
 // G is indefinite. A bracket is numerical, not a certified exact eigenvalue.
 solvePositiveDefinite(K,rhs);
 let evaluations=0;
 function stable(lambda){
  const T=K.map((r,i)=>r.map((v,j)=>v-lambda*G[i][j]));
  if(T.some(r=>r.some(v=>!Number.isFinite(v))))fail('Nonfinite tangent stiffness');
  evaluations++;try{solvePositiveDefinite(T,rhs);return true;}catch(e){if(!(e instanceof RangeError))throw e;return false;}
 }
 const stableAtReference=stable(1);let lo=0,hi=1,found=!stableAtReference;
 while(!found&&hi<max){lo=hi;hi=Math.min(hi*2,max);found=!stable(hi);}
 let bracket=null,estimate=null;
 if(found){
  for(let i=0;i<128&&(hi-lo)>1e-8*hi;i++){const mid=(lo+hi)/2;if(stable(mid))lo=mid;else hi=mid;}
  const width=(hi-lo)/hi;if(!(lo>0)||width>1e-8||!stable(lo)||stable(hi))fail('Failed numerical stability bracket');
  bracket={positiveDefiniteThrough:lo,notPositiveDefiniteAt:hi,relativeWidth:width};estimate=(lo+hi)/2;
 }
 return {format:'tensorarchitect-coupled-frame-stability-result',schemaVersion:1,scope:'frame-axial-initial-stress-with-elastic-wall-plate',referenceSource:source,frameBasis:a.f.model.basis,frameSourceModelHash:a.f.model.sourceModelHash,plateSources:a.b.sources,wallSources:a.wall.sources,connections:p.model.connections,wallConnections:p.model.wallConnections,referenceAxialForces:a.axial,referenceStaticExecution:a.reference.execution,stableAtReference,criticalLoadFactorEstimate:estimate,bracket,searchLimit:max,status:!stableAtReference?'requires-correction':!found?'not-detected-within-search':'calculated',execution:{freeDofs:free.length,positiveDefiniteEvaluations:evaluations,relativeBracketTolerance:1e-8,scaledPivotTolerance:1e-12},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Ideal linearized frame axial initial stress only. Wall and plate contribute elastic stiffness and transfer reference loads; their own geometric stiffness, membrane plate action and wall out-of-plane bending are omitted.','No second-order equilibrium, imperfections, nonlinear materials, code stability checks or load safety factor. A numerical loss of positive definiteness may also reflect conditioning; no detection is not infinite capacity.']};
}
