/** Frame axial initial-stress stability in the existing shared wall/plate/frame coordinates.
 * Wall and plate supply elastic stiffness only; this is NOT whole-structure buckling.
 */
import {assembleWallPlateFrameSystem,solveWallPlateFrameCoupling} from './plate-frame-coupling.js';
import {assembleMultiSurfaceFrameSystem,solveMultiSurfaceFrame} from './multi-surface-frame.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
import {checkJSON,plain,finite,text,hashJSON} from '../production-data.js';
const zeros=n=>Array.from({length:n},()=>new Float64Array(n));
const fail=m=>{throw new RangeError(m)};
export function assembleCoupledFrameInitialStress(model){
 const a=assembleWallPlateFrameSystem(model);
 if(a.free.length>250)fail('Coupled stability limited to 250 free DOFs');
 // Use the COUPLED reference solution, not the frame-only axial forces.
 const reference=solveWallPlateFrameCoupling(model);
 return {...a,...assembleFrameAxialGeometricStiffness(a,reference),reference};
}
function assembleFrameAxialGeometricStiffness(a,reference){
 const G=zeros(a.nd),axial=[];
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
 return {G,axial};
}
export function solveCoupledFrameStability(input){
 checkJSON(input);const p=plain(input,['format','schemaVersion','model','referenceSource','maxLoadFactor'],'coupled frame stability');
 if(p.format!=='tensorarchitect-coupled-frame-stability'||p.schemaVersion!==1)fail('Unsupported stability format');
 const source=text(p.referenceSource,'reference source',4000),max=finite(p.maxLoadFactor,'maxLoadFactor',1,1e9),a=assembleCoupledFrameInitialStress(p.model),{free}=a;
 const K=free.map(i=>free.map(j=>a.K[i][j])),G=free.map(i=>free.map(j=>a.G[i][j])),rhs=free.map(()=>0);
 const {stableAtReference,found,bracket,estimate,evaluations}=bracketFrameStability(K,G,rhs,max);
 return {format:'tensorarchitect-coupled-frame-stability-result',schemaVersion:1,scope:'frame-axial-initial-stress-with-elastic-wall-plate',referenceSource:source,frameBasis:a.f.model.basis,frameSourceModelHash:a.f.model.sourceModelHash,plateSources:a.b.sources,wallSources:a.wall.sources,connections:p.model.connections,wallConnections:p.model.wallConnections,referenceAxialForces:a.axial,referenceStaticExecution:a.reference.execution,stableAtReference,criticalLoadFactorEstimate:estimate,bracket,searchLimit:max,status:!stableAtReference?'requires-correction':!found?'not-detected-within-search':'calculated',execution:{freeDofs:free.length,positiveDefiniteEvaluations:evaluations,relativeBracketTolerance:1e-8,scaledPivotTolerance:1e-12},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Ideal linearized frame axial initial stress only. Wall and plate contribute elastic stiffness and transfer reference loads; their own geometric stiffness, membrane plate action and wall out-of-plane bending are omitted.','No second-order equilibrium, imperfections, nonlinear materials, code stability checks or load safety factor. A numerical loss of positive definiteness may also reflect conditioning; no detection is not infinite capacity.']};
}

function bracketFrameStability(K,G,rhs,max){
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
 return {stableAtReference,found,bracket,estimate,evaluations};
}

/** Multi-storey extension: actual source-bound reference solve and shared DOF assembly.
 * Elastic wall, plate and foundation stiffness only; no wall/plate initial stress.
 */
export async function solveMultiSurfaceFrameStability(input){return solveMultiSurfaceFrameStabilityInternal(input);}
// Only the combination driver below may provide a fresh, internally solved reference.
// Never accept a caller-supplied receipt or cross-invocation cache.
async function solveMultiSurfaceFrameStabilityInternal(input,freshReference){
 checkJSON(input);
 const p=plain(structuredClone(input),['format','schemaVersion','staticRequest','referenceSource','maxLoadFactor'],'multi surface frame stability');
 if(p.format!=='tensorarchitect-multi-surface-frame-stability'||p.schemaVersion!==1)fail('Unsupported multi surface stability format');
 const source=text(p.referenceSource,'reference source',4000),max=finite(p.maxLoadFactor,'maxLoadFactor',1,1e9);
 const a=await assembleMultiSurfaceFrameSystem(p.staticRequest);
 if(a.free.length>250)fail('Coupled stability limited to 250 free DOFs');
 const reference=freshReference??await solveMultiSurfaceFrame(p.staticRequest);
 if(reference.modelSHA256!==p.staticRequest.expectedModelSHA256||reference.sourceModelSHA256!==p.staticRequest.expectedSourceModelSHA256||reference.sourceRevision!==p.staticRequest.expectedSourceRevision||reference.caseId!==p.staticRequest.model.frame.loadCases[0].id)fail('Static stability reference binding mismatch');
 // A positive contact margin is necessary for the frozen full-contact tangent.
 if(reference.footings.some(f=>f.pressurePa.some(v=>!(v>0))))fail('Strict positive reference footing contact required');
 const {G,axial}=assembleFrameAxialGeometricStiffness(a,reference),K=a.A,g=a.free.map(i=>a.free.map(j=>G[i][j]));
 const {stableAtReference,found,bracket,estimate,evaluations}=bracketFrameStability(K,g,a.free.map(()=>0),max);
 return {format:'tensorarchitect-multi-surface-frame-stability-result',schemaVersion:1,
  scope:'multi-storey-frame-axial-initial-stress-with-elastic-wall-plate-foundation',
  modelSHA256:reference.modelSHA256,sourceModelSHA256:reference.sourceModelSHA256,sourceRevision:reference.sourceRevision,caseId:reference.caseId,
  referenceSource:source,referenceScope:reference.scope,referenceAxialForces:axial,referenceStaticExecution:reference.execution,
  referenceFootingContact:reference.footings.map(f=>({id:f.id,objectId:f.objectId,minPressurePa:Math.min(...f.pressurePa)})),
  stableAtReference,criticalLoadFactorEstimate:estimate,bracket,searchLimit:max,
  status:!stableAtReference?'requires-correction':!found?'not-detected-within-search':'calculated',
  execution:{freeDofs:a.free.length,positiveDefiniteEvaluations:evaluations,relativeBracketTolerance:1e-8,scaledPivotTolerance:1e-12},
  engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,
  limitations:['Frame axial initial-stress bifurcation candidate only; wall and plate geometric stiffness, material nonlinearity, imperfections and second-order equilibrium omitted.',
   'Reference full-contact elastic soil tangent is frozen; no contact-change stability or geotechnical capacity. Proportional reference load factor is not a regulatory safety factor.',
   'Numerical positive-definiteness loss can reflect conditioning. No detected loss within the finite search is not infinite capacity.']};
}

import {solveMultiSurfaceLoadCombinations} from './multi-surface-load-combinations.js';

/** Solve every explicitly signed static combination as its own initial-stress reference.
 * Neither critical factors nor separately maximized member forces may be superposed.
 */
export async function solveMultiSurfaceCombinationStability(raw){
 checkJSON(raw);
 const p=plain(structuredClone(raw),['format','schemaVersion','combinationRequest','maxLoadFactor'],'multi surface combination stability');
 if(p.format!=='tensorarchitect-multi-surface-combination-stability'||p.schemaVersion!==1)fail('Unsupported combination stability format');
 const max=finite(p.maxLoadFactor,'maxLoadFactor',1,1e9);
 const combinationResult=await solveMultiSurfaceLoadCombinations(p.combinationRequest);
 const stabilityReviews=[];
 for(const c of combinationResult.results){
  const r=await solveMultiSurfaceFrameStabilityInternal({format:'tensorarchitect-multi-surface-frame-stability',schemaVersion:1,staticRequest:c.request,referenceSource:c.source,maxLoadFactor:max},c.result);
  if(r.modelSHA256!==c.request.expectedModelSHA256||r.modelSHA256!==c.result.modelSHA256||r.caseId!==c.id||
     r.sourceRevision!==combinationResult.sourceRevision||r.sourceModelSHA256!==combinationResult.sourceModelSHA256)
    fail('Combination stability reference binding mismatch');
  stabilityReviews.push({id:c.id,source:c.source,factors:c.factors,modelSHA256:r.modelSHA256,stability:r});
 }
 const detected=stabilityReviews.filter(r=>r.stability.criticalLoadFactorEstimate!==null);
 const undetectedCombinationIds=stabilityReviews.filter(r=>r.stability.criticalLoadFactorEstimate===null).map(r=>r.id);
 const unstableCombinationIds=stabilityReviews.filter(r=>!r.stability.stableAtReference).map(r=>r.id);
 const control=detected.reduce((a,b)=>!a||b.stability.criticalLoadFactorEstimate<a.stability.criticalLoadFactorEstimate?b:a,null);
 return {format:'tensorarchitect-multi-surface-combination-stability-result',schemaVersion:1,
  status:unstableCombinationIds.length?'requires-correction':undetectedCombinationIds.length?'candidate-finite-search':'candidate-initial-stress',
  inputSHA256:await hashJSON(p),sourceRevision:combinationResult.sourceRevision,sourceModelSHA256:combinationResult.sourceModelSHA256,
  structuralSHA256:combinationResult.structuralSHA256,combinationResult,stabilityReviews,searchLimit:max,
  stableAtAllReferences:unstableCombinationIds.length===0,unstableCombinationIds,undetectedCombinationIds,
  minimumDetectedFactor:control?{combinationId:control.id,value:control.stability.criticalLoadFactorEstimate}:null,
  engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,
  limitations:['Explicit signed static combinations only; each combination is solved independently, and critical factors are not superposed. No normative coefficients inferred.',
   'Inherits the frame-only initial-stress and frozen full-contact elastic foundation limits. Any invalid static combination rejects the request; no partial or formal design approval.',
   'Minimum detected factor is a numerical proportional-load candidate, not a safety factor; finite search without detection is not infinite capacity.']};
}
