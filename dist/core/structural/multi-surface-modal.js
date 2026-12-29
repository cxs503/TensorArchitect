/** Small-amplitude candidate modes of the same multi-surface static assembly; SI. */
import {assembleMultiSurfaceFrameSystem,solveMultiSurfaceFrame,solveMultiSurfaceFrameUnilateral} from './multi-surface-frame.js';
import {evaluateUnilateralFooting} from './footing-unilateral-tangent.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
import {assembleFrameInertia,assembleWallMembraneInertia} from './component-inertia.js';
import {readAdditionalNodalMass,applyAdditionalNodalMass} from './additional-nodal-mass.js';
import {assembleMeshPlateDynamics,inverseEigen} from './mesh-plate-modal.js';
import {checkJSON,plain,rows,id,unique,finite,text,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),mul=(a,v)=>a.map(r=>dot(r,v));
const norm=v=>Math.hypot(...v);
export async function assembleMultiSurfaceModalSystem(raw){return assembleModal(raw,false);}
export async function assembleMultiSurfaceUnilateralTangentModalSystem(raw){return assembleModal(raw,true);}
async function assembleModal(raw,unilateral){
 checkJSON(raw);const p=plain(structuredClone(raw),['format','schemaVersion','staticRequest','surfaceMass','modeCount','residualMassReview','additionalNodalMass',...(unilateral?['unilateralContactSource']:[])],'modal request');
 if(p.format!==(unilateral?'tensorarchitect-multi-surface-unilateral-tangent-modal':'tensorarchitect-multi-surface-modal')||p.schemaVersion!==1)fail('Unsupported modal request');
 if(unilateral&&Object.hasOwn(p,'residualMassReview'))fail('Residual spectrum inertia is not supported for unilateral tangent modes');
 const contactSource=unilateral?text(p.unilateralContactSource,'explicit contact review source',4000):null;
 const s=await assembleMultiSurfaceFrameSystem(p.staticRequest),preload=await (unilateral?solveMultiSurfaceFrameUnilateral:solveMultiSurfaceFrame)(p.staticRequest);
 if(!unilateral&&preload.footings.some(f=>f.pressurePa.some(x=>!(x>0))))fail('Strict positive footing contact required for tangent modes');
 let stiffness=s.S,contactTangent=null;
 if(unilateral){
  stiffness=s.K.map(row=>Float64Array.from(row));
  const contacts=s.feet.map(v=>{
   const f=preload.footings.find(x=>x.id===v.id),c=f.centerDisplacement;
   if(c.every(x=>x===0))fail('Zero displacement plane has no unique contact tangent');
   const t=evaluateUnilateralFooting(v.L,v.B,v.k,c);
   for(let i=0;i<3;i++)for(let j=0;j<3;j++)stiffness[v.d[i]][v.d[j]]+=v.H.reduce((z,r,h)=>z+r[i]*t.tangent[h].reduce((w,d,l)=>w+d*v.H[l][j],0),0);
   return {id:v.id,objectId:v.objectId,contactStatus:t.contactStatus,contactAreaM2:t.contactAreaM2,centerDisplacement:c};
  });
  contactTangent={source:contactSource,preloadSHA256:await hashJSON(preload),contacts};
 }
 const massRows=rows(p.surfaceMass,'surface mass',90);unique(massRows.map(v=>id(v.id)),'surface mass IDs');
 const byId=new Map(massRows.map(v=>{plain(v,['id','densityKgPerM3','source'],'surface mass row');return [v.id,{densityKgPerM3:finite(v.densityKgPerM3,'density',1e-9,1e6),source:text(v.source,'mass source',4000)}];}));
 if(byId.size!==s.parts.length||s.parts.some(v=>!byId.has(v.id)))fail('Explicit mass required for every surface');
 const frame=structuredClone(s.m.frame);frame.loadCases[0].nodalLoads=[];
 const fi=assembleFrameInertia(frame),M=Array.from({length:s.nd},()=>new Float64Array(s.nd));
 for(let i=0;i<fi.ndof;i++)M[i].set(fi.M[i]);
 const components=[{type:'frame',massKg:fi.physicalMassKg,members:fi.members.map(({localMass,...x})=>x)}],represented=[fi.physicalMassKg,fi.physicalMassKg,fi.physicalMassKg];
 for(const v of s.parts){
  const isPlate=v.type==='plate',source=(isPlate?s.plates:s.walls).find(x=>x.id===v.id),model=structuredClone(source.model);
  if(isPlate)model.elements.forEach(e=>e.pressurePa=0);else model.nodes.forEach(n=>n.force=[0,0]);
  const a=isPlate?assembleMeshPlateDynamics({model,mass:byId.get(v.id)}):assembleWallMembraneInertia({model,mass:byId.get(v.id)});
  if(a.nd!==v.a.nd||a.nodes.some((n,i)=>n.id!==v.a.nodes[i].id))fail('Mass and stiffness node ordering mismatch');
  const signs=v.map.map((_,i)=>v.links.has(Math.floor(i/v.dim))?v.sign[i%v.dim]:1);
  for(let i=0;i<a.nd;i++)for(let j=0;j<a.nd;j++)M[v.map[i]][v.map[j]]+=signs[i]*signs[j]*a.M[i][j];
  if(isPlate)represented[2]+=a.physicalMassKg;else{represented[a.axis]+=a.physicalMassKg;represented[2]+=a.physicalMassKg;}
  components.push({id:v.id,objectId:v.objectId,type:v.type,massKg:a.physicalMassKg,...byId.get(v.id)});
 }
 let additionalNodalMass=null;
 if(Object.hasOwn(p,'additionalNodalMass')){
  const bound=readAdditionalNodalMass(p.additionalNodalMass,s.p.expectedSourceModelSHA256,s.p.expectedSourceRevision);
  const structuralObjectIds=[...fi.members.map(v=>v.objectId),...s.parts.map(v=>v.objectId),...s.m.footings.map(v=>v.objectId)];
  additionalNodalMass=applyAdditionalNodalMass(M,s.fn,structuralObjectIds,bound);
  for(let d=0;d<3;d++)represented[d]+=additionalNodalMass.totalKg;
  components.push(...additionalNodalMass.entries.map(v=>({type:'additional-nodal',objectId:v.objectId,nodeId:v.nodeId,massKg:v.massKg,source:v.source})));
 }
 const free=s.free;if(free.length>250)fail('Modal free DOF limit exceeded');
 // The dense eigensolver already computes the entire reduced basis; retain the existing 250-DOF budget.
 const count=finite(p.modeCount,'modeCount',1,free.length);if(!Number.isInteger(count))fail('Integer mode count required');
 const reduce=A=>free.map(i=>Float64Array.from(free,j=>A[i][j])),K=reduce(stiffness),Mr=reduce(M);
 const influence=[0,1,2].map(d=>s.dofs.map(v=>v.d===d?v.sign:0)),b=influence.map(v=>free.map(i=>dot(M[i],v))),partition=influence.map(v=>dot(v,mul(M,v)));
 const partitionError=Math.max(...partition.map((x,i)=>Math.abs(x/represented[i]-1)));
 if(!Number.isFinite(partitionError)||partitionError>1e-10)fail('Directional mass partition failed');
 return {p,s,preload,contactTangent,K,M:Mr,b,components,represented,additionalNodalMass,partitionError,count,inputSHA256:await hashJSON(p)};
}
// Reduced residual inertia only; never infer unmodeled mass or combine with CQC.
function residualInertiaReview(raw,K,M,b,all,count,projected,represented,free){
 const p=plain(raw,['direction','zeroPeriodAccelerationMPerS2','source'],'residual inertia review');
 const source=text(p.source,'zero period acceleration source',4000);
 if(!['X','Y'].includes(p.direction))fail('Explicit horizontal X or Y residual direction required');
 const d=p.direction==='X'?0:1,ag=finite(p.zeroPeriodAccelerationMPerS2,'zero period acceleration',0,1e6);
 const n=K.length,selected=all.slice(0,count),omitted=all.slice(count);
 const shape=Array.from({length:n},(_,j)=>selected.reduce((sum,v)=>sum+v.participation[d]*v.v[j],0));
 const representedLoad=mul(M,shape),load=b[d].map((v,j)=>-ag*(v-representedLoad[j]));
 const fullLoad=b[d].map(v=>-ag*v),fullStatic=solvePositiveDefinite(K,fullLoad);
 const displacement=solvePositiveDefinite(K,load);
 const omittedStatic=Array.from({length:n},(_,j)=>omitted.reduce((sum,v)=>sum-ag*v.participation[d]*v.v[j]/v.lambda,0));
 const omittedShape=Array.from({length:n},(_,j)=>omitted.reduce((sum,v)=>sum+v.participation[d]*v.v[j],0));
 const omittedLoad=mul(M,omittedShape).map(v=>-ag*v);
 const maxAbs=v=>Math.max(0,...v.map(Math.abs));
 const diff=(a,b)=>maxAbs(a.map((v,i)=>v-b[i]));
 const loadScale=Math.max(Number.MIN_VALUE,maxAbs(fullLoad)),dispScale=Math.max(Number.MIN_VALUE,maxAbs(fullStatic));
 const Ku=mul(K,displacement);
 const backward=Math.max(...Ku.map((v,i)=>{
  const scale=K[i].reduce((s,k,j)=>s+Math.abs(k*displacement[j]),0);
  return Math.abs(v-load[i])/Math.max(Number.MIN_VALUE,Math.abs(fullLoad[i]),Math.abs(load[i]),scale);
 }));
 const loadClosure=diff(load,omittedLoad)/loadScale,displacementClosure=diff(displacement,omittedStatic)/dispScale;
 const retainedOrthogonality=Math.max(0,...selected.map(v=>Math.abs(dot(v.v,load))/Math.max(Number.MIN_VALUE,ag*Math.sqrt(projected[d]))));
 if(![backward,loadClosure,displacementClosure,retainedOrthogonality].every(Number.isFinite)||Math.max(backward,loadClosure,displacementClosure,retainedOrthogonality)>1e-7)fail('Residual inertia equilibrium or modal closure failed');
 const retainedMass=selected.reduce((s,v)=>s+v.effective[d],0),omittedMass=omitted.reduce((s,v)=>s+v.effective[d],0);
 return {method:'reduced-pseudostatic-residual-inertia',direction:p.direction,source,zeroPeriodAccelerationMPerS2:ag,retainedModeCount:count,omittedModeCount:omitted.length,
  freeDofIndices:free,units:{translation:'m',rotation:'rad',force:'N',moment:'N·m',mass:'kg'},
  residualGeneralizedLoad:load,residualGeneralizedDisplacement:displacement,
  mass:{representedKg:represented[d],projectedKg:projected[d],retainedKg:retainedMass,omittedReducedKg:omittedMass,representedMinusProjectedKg:Math.max(0,represented[d]-projected[d])},
  checks:{maxBackwardError:backward,omittedLoadClosure:loadClosure,omittedStaticClosure:displacementClosure,retainedOrthogonality},
  combinedWithSpectrum:false,engineeringApproved:false,readyForConstruction:false,
  limitations:['Reduced linear pseudostatic residual candidate only; omitted modes must independently qualify as rigid response before use.','No correction for constrained or unmodeled mass, foundation reaction, CQC combination or design approval.']};
}
export async function solveMultiSurfaceModal(raw){return solveModal(raw,false);}
export async function solveMultiSurfaceUnilateralTangentModal(raw){return solveModal(raw,true);}
async function solveModal(raw,unilateral){
 const a=await assembleModal(raw,unilateral),{K,M,b,s,count}=a,e=inverseEigen(K,M),vectors=[];
 let residual=0,orthogonality=0;
 const all=e.pairs.map(pair=>{const lambda=1/pair.inverse,v=Array.from(pair.v),n=Math.sqrt(dot(v,mul(M,v)));if(!(n>0)||!Number.isFinite(n))fail('Invalid generalized mass');v.forEach((x,i)=>v[i]=x/n);
  const mv=mul(M,v),kv=mul(K,v),rel=norm(kv.map((x,i)=>x-lambda*mv[i]))/Math.max(Number.MIN_VALUE,norm(kv)+lambda*norm(mv));
  residual=Math.max(residual,rel);orthogonality=Math.max(orthogonality,Math.abs(dot(v,mv)-1),...vectors.map(q=>Math.abs(dot(q,mv))));vectors.push(v);
  const participation=b.map(x=>dot(v,x));
  return {lambda,v,rel,participation,effective:participation.map(x=>x*x)};
 });
 const totals=[0,1,2].map(d=>all.reduce((sum,x)=>sum+x.effective[d],0)),selected=all.slice(0,count),cumulative=[0,1,2].map(d=>selected.reduce((sum,x)=>sum+x.effective[d],0));
 // Independent projection norm b^T Mr^-1 b via Cholesky, without eigensolver.
 const n=M.length,L=Array.from({length:n},()=>new Float64Array(n));
 for(let i=0;i<n;i++)for(let j=0;j<=i;j++){let v=M[i][j];for(let k=0;k<j;k++)v-=L[i][k]*L[j][k];if(i===j){if(!(v>0))fail('Nonpositive mass matrix');L[i][j]=Math.sqrt(v);}else L[i][j]=v/L[j][j];}
 const projected=b.map(x=>{const y=[];for(let i=0;i<n;i++){let v=x[i];for(let j=0;j<i;j++)v-=L[i][j]*y[j];y.push(v/L[i][i]);}return dot(y,y);});
 const closure=Math.max(...totals.map((x,d)=>Math.abs(x-projected[d])/Math.max(1e-30,projected[d])));
 if(![residual,orthogonality,closure,...projected].every(Number.isFinite)||residual>1e-7||orthogonality>1e-8||closure>1e-10)fail('Modal residual, orthogonality or mass closure failed');
 const residualMassReview=Object.hasOwn(a.p,'residualMassReview')?residualInertiaReview(a.p.residualMassReview,K,M,b,all,count,projected,a.represented,s.free):null;
 return {format:unilateral?'tensorarchitect-multi-surface-unilateral-tangent-modal-result':'tensorarchitect-multi-surface-modal-result',schemaVersion:1,status:unilateral?'candidate-unilateral-contact-tangent-modal':'candidate-modal',...(unilateral?{contactTangent:a.contactTangent}:{}),inputSHA256:a.inputSHA256,modelSHA256:s.sha,sourceModelSHA256:s.p.expectedSourceModelSHA256,sourceRevision:s.p.expectedSourceRevision,components:a.components,...(a.additionalNodalMass?{additionalNodalMass:a.additionalNodalMass}:{}),freeDofIndices:s.free,...(residualMassReview?{residualMassReview}:{}),mass:{representedKg:a.represented,projectedKg:projected,cumulativeKg:cumulative,cumulativeRatio:cumulative.map((x,i)=>projected[i]>0?x/projected[i]:null)},modes:selected.map((x,i)=>({mode:i+1,frequencyHz:Math.sqrt(x.lambda)/(2*Math.PI),periodS:2*Math.PI/Math.sqrt(x.lambda),eigenvaluePerS2:x.lambda,relativeResidual:x.rel,effectiveMassKg:x.effective,participationFactorsKgSqrt:x.participation,freeMassNormalizedVector:x.v})),execution:{freeDofs:s.free.length,maxRelativeResidual:residual,maxMassOrthogonalityError:orthogonality,massPartitionRelativeError:a.partitionError,massClosureRelativeError:closure},engineeringApproved:false,readyForConstruction:false,limitations:[unilateral?'Infinitesimal elastic tangent at one converged compression-only equilibrium. No geometric prestress, finite-amplitude contact changes or seismic spectrum use.':'Small amplitude undeformed elastic tangent; positive static contact only, no geometric prestress or loss of contact under dynamic response.','Frame centerline inertia, plate bending only, wall in-plane only; no footing/soil inertia, undeclared nonstructural mass, in-plane plate inertia or wall out-of-plane inertia. Directional represented and projected masses are not total building mass.','No seismic spectrum, code compliance or construction approval.']};
}

// Constant axial-force Euler-Bernoulli initial-stress contribution, tension positive.
function frameAxialStressMatrix(length, axialTensionN) {
 if(!(length>0)||!Number.isFinite(length)||!Number.isFinite(axialTensionN))throw new RangeError('Invalid frame initial stress inputs');
 const L=length,scale=axialTensionN/(30*L);
 const b=[[36,3*L,-36,3*L],[3*L,4*L*L,-3*L,-L*L],[-36,-3*L,36,-3*L],[3*L,-L*L,-3*L,4*L*L]];
 const out=Array.from({length:12},()=>new Float64Array(12));
 for(const [ix,sign] of [[[1,5,7,11],[1,1,1,1]],[[2,4,8,10],[1,-1,1,-1]]]){
  for(let i=0;i<4;i++)for(let j=0;j<4;j++)out[ix[i]][ix[j]]=scale*sign[i]*sign[j]*b[i][j];
 }
 return out;
}
/** Candidate contribution only; not a complete prestressed tangent or stability result.
 * Uses a fresh same-version nonlinear static contact equilibrium, never imported member forces.
 */
export async function assembleMultiSurfaceUnilateralFramePrestressContribution(raw){
 return framePrestressContribution(await assembleMultiSurfaceUnilateralTangentModalSystem(raw));
}
function framePrestressContribution(a){
 const {s,preload}=a;
 const byId=new Map(preload.frameMembers.map(v=>[v.id,v]));
 if(byId.size!==s.f.prepared.length)fail('Frame prestress coverage mismatch');
 const freeIndex=new Map(s.free.map((d,i)=>[d,i])),n=s.free.length;
 const G=Array.from({length:n},()=>Array(n).fill(0)),members=[];
 for(const e of s.f.prepared){
  const v=byId.get(e.member.id),f=v?.localEndForces;
  if(!v||v.objectId!==e.member.objectId||v.from!==e.member.from||v.to!==e.member.to||!Array.isArray(f)||f.length!==12||!f.every(Number.isFinite))fail('Frame prestress mapping mismatch');
  // No member distributed loads in this static request; opposite end axial
  // actions must balance. The j end is positive for tensile axial stress.
  if(Math.abs(f[0]+f[6])>1e-5+1e-8*Math.max(Math.abs(f[0]),Math.abs(f[6])))fail('Frame axial end actions do not balance');
  const N=(f[6]-f[0])/2,k=frameAxialStressMatrix(e.L,N);
  const kt=k.map(row=>e.T[0].map((_,j)=>row.reduce((z,x,i)=>z+x*e.T[i][j],0)));
  for(let i=0;i<12;i++){
   const ii=freeIndex.get(e.dofs[i]);if(ii===undefined)continue;
   for(let j=0;j<12;j++){
    const jj=freeIndex.get(e.dofs[j]);if(jj===undefined)continue;
    G[ii][jj]+=e.T.reduce((z,t,h)=>z+t[i]*kt[h][j],0);
   }
  }
  members.push({id:v.id,objectId:v.objectId,from:v.from,to:v.to,lengthM:e.L,axialTensionN:N,localEndAxialActionsN:[f[0],f[6]]});
 }
 if(G.some(row=>row.some(x=>!Number.isFinite(x))))fail('Nonfinite frame initial stress contribution');
 return {format:'tensorarchitect-unilateral-frame-prestress-contribution',schemaVersion:1,status:'candidate-frame-contribution-only',
  sourceModelSHA256:s.p.expectedSourceModelSHA256,sourceRevision:s.p.expectedSourceRevision,modelSHA256:s.sha,inputSHA256:a.inputSHA256,
  preloadSHA256:a.contactTangent.preloadSHA256,freeDofIndices:s.free,frameMembers:members,frameGeometricStiffness:G,
  unsupportedSurfacePrestressObjectIds:s.parts.map(v=>v.objectId),completePrestressedTangent:false,engineeringApproved:false,readyForConstruction:false,
  limitations:['Constant axial-force Euler-Bernoulli initial-stress contribution on undeformed frame axes only.','No wall/plate initial stress, re-equilibrated second-order displacement, contact-set evolution, buckling or spectrum admission.']};
}

/** In-plane CST initial-stress contribution only, evaluated at the same static preload.
 * Wall bending and plate membrane stresses are not represented by this model.
 */
export async function assembleMultiSurfaceUnilateralWallPrestressContribution(raw){
 return wallPrestressContribution(await assembleMultiSurfaceUnilateralTangentModalSystem(raw));
}
function wallPrestressContribution(a){
 const {s,preload}=a;
 const walls=s.parts.filter(v=>v.type==='wall'),byId=new Map(preload.surfaces.map(v=>[v.id,v]));
 const ix=new Map(s.free.map((d,i)=>[d,i])),G=s.free.map(()=>s.free.map(()=>0)),components=[];
 for(const v of walls){
  const p=byId.get(v.id);
  if(!p||p.type!=='wall'||p.objectId!==v.objectId||p.elements.length!==v.a.elements.length)fail('Wall prestress coverage mismatch');
  const elements=new Map(p.elements.map(e=>[e.id,e])),out=[];
  if(elements.size!==v.a.elements.length)fail('Duplicate wall prestress element');
  for(const e of v.a.elements){
   const q=elements.get(e.id),stress=q?.stress;
   if(!q||q.nodeIds.length!==3||q.nodeIds.some((id,i)=>id!==e.nodeIds[i])||!Array.isArray(stress)||stress.length!==3||!stress.every(Number.isFinite))fail('Wall prestress mapping mismatch');
   const [su,sv,tuv]=stress,vol=e.volumeM3;
   if(!(vol>0)||!Number.isFinite(vol))fail('Invalid wall element volume');
   const b=e.B[0].filter((_,i)=>i%2===0),c=e.B[1].filter((_,i)=>i%2===1);
   for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    const g=vol*(su*b[i]*b[j]+sv*c[i]*c[j]+tuv*(b[i]*c[j]+c[i]*b[j]));
    for(let d=0;d<2;d++){
     const ii=ix.get(v.map[e.dof[2*i+d]]),jj=ix.get(v.map[e.dof[2*j+d]]);
     if(ii!==undefined&&jj!==undefined)G[ii][jj]+=g;
    }
   }
   out.push({id:e.id,nodeIds:e.nodeIds,volumeM3:vol,stressPa:stress});
  }
  components.push({id:v.id,objectId:v.objectId,axis:v.a.axis,elements:out});
 }
 if(G.some(r=>r.some(x=>!Number.isFinite(x))))fail('Nonfinite wall initial stress contribution');
 return {format:'tensorarchitect-unilateral-wall-prestress-contribution',schemaVersion:1,status:'candidate-wall-in-plane-contribution-only',
  sourceModelSHA256:s.p.expectedSourceModelSHA256,sourceRevision:s.p.expectedSourceRevision,modelSHA256:s.sha,inputSHA256:a.inputSHA256,
  preloadSHA256:a.contactTangent.preloadSHA256,freeDofIndices:s.free,wallComponents:components,wallGeometricStiffness:G,
  unsupportedPlatePrestressObjectIds:s.parts.filter(v=>v.type==='plate').map(v=>v.objectId),unsupportedWallBendingObjectIds:walls.map(v=>v.objectId),
  completePrestressedTangent:false,engineeringApproved:false,readyForConstruction:false,
  limitations:['CST in-plane initial stress only on original wall axes; tension positive, stress order uu,vv,uv.','No wall bending, plate membrane stress, finite displacement equilibrium, contact-set evolution, buckling or spectrum admission.']};
}

/** One same-version preload for the represented frame and wall contributions.
 * This is not a full tangent; bending-only plates and membrane-only walls
 * cannot provide their missing initial stress terms by inference.
 */
export async function assembleMultiSurfaceUnilateralPrestressReview(raw){
 return representedPrestressReview(await assembleMultiSurfaceUnilateralTangentModalSystem(raw));
}
/** Static-only route: no invented surface mass or modal count is needed. */
export async function assembleMultiSurfaceUnilateralStaticPrestressReview(raw){
 return representedPrestressReview(await assembleStaticPrestressState(raw));
}
async function assembleStaticPrestressState(raw){
 const p=plain(structuredClone(checkJSON(raw)),['format','schemaVersion','staticRequest','unilateralContactSource'],'static prestress request');
 if(p.format!=='tensorarchitect-multi-surface-unilateral-static-prestress'||p.schemaVersion!==1)fail('Unsupported static prestress request');
 const source=text(p.unilateralContactSource,'explicit contact review source',4000),s=await assembleMultiSurfaceFrameSystem(p.staticRequest);
 if(!s.feet.length||s.free.length>250)fail('Explicit footings and at most 250 free DOFs required');
 const preload=await solveMultiSurfaceFrameUnilateral(p.staticRequest);
 const contacts=s.feet.map(v=>{
  const f=preload.footings.find(x=>x.id===v.id),c=f?.centerDisplacement;
  if(!c||c.every(x=>x===0))fail('Zero or missing displacement plane has no unique contact tangent');
  const t=evaluateUnilateralFooting(v.L,v.B,v.k,c);
  return {id:v.id,objectId:v.objectId,contactStatus:t.contactStatus,contactAreaM2:t.contactAreaM2,centerDisplacement:c};
 });
 return {s,preload,contactTangent:{source,preloadSHA256:await hashJSON(preload),contacts},inputSHA256:await hashJSON(p)};
}
function representedPrestressReview(a){
 const f=framePrestressContribution(a),w=wallPrestressContribution(a);
 const G=f.frameGeometricStiffness.map((row,i)=>row.map((x,j)=>x+w.wallGeometricStiffness[i][j]));
 if(G.some(row=>row.some(x=>!Number.isFinite(x))))fail('Nonfinite represented prestress contribution');
 const blocked=[...w.unsupportedPlatePrestressObjectIds.map(objectId=>({objectId,missing:'plate-membrane-stress'})),...w.unsupportedWallBendingObjectIds.map(objectId=>({objectId,missing:'wall-out-of-plane-response'}))];
 return {format:'tensorarchitect-unilateral-prestress-review',schemaVersion:1,status:'candidate-incomplete-prestress-review',
  sourceModelSHA256:f.sourceModelSHA256,sourceRevision:f.sourceRevision,modelSHA256:f.modelSHA256,inputSHA256:f.inputSHA256,preloadSHA256:f.preloadSHA256,
  staticCaseId:a.preload.caseId,preloadExecution:a.preload.execution,contactTangent:a.contactTangent,
  freeDofIndices:f.freeDofIndices,frameMembers:f.frameMembers,wallComponents:w.wallComponents,representedGeometricStiffness:G,
  blocked,completePrestressedTangent:false,engineeringApproved:false,readyForConstruction:false,
  limitations:['Only the represented frame axial and wall in-plane initial stress terms; missing physics are not zero assumptions.','No second-order equilibrium, stability or seismic admission.']};
}

/** Frozen represented initial-stress increment. Missing surface physics stays blocked. */
function solveRepresentedTangentReduced(K,G,rhs){
 const n=rhs.length;
 if(!n||K.length!==n||G.length!==n||K.some(r=>r.length!==n)||G.some(r=>r.length!==n)||!rhs.every(Number.isFinite)||!rhs.some(v=>v!==0))throw new RangeError('Invalid represented tangent increment dimensions or load');
 const T=K.map((row,i)=>Array.from(row,(x,j)=>x+G[i][j]));
 if(T.some(r=>r.some(x=>!Number.isFinite(x))))throw new RangeError('Nonfinite represented tangent');
 for(let i=0;i<n;i++)for(let j=0;j<i;j++){
  if(Math.abs(T[i][j]-T[j][i])>1e-10*Math.max(1,Math.abs(T[i][j]),Math.abs(T[j][i]),Math.sqrt(Math.abs(T[i][i]))*Math.sqrt(Math.abs(T[j][j]))))throw new RangeError('Nonsymmetric represented tangent');
 }
 const u=solvePositiveDefinite(T,rhs);
 let maxRelativeResidual=0;
 for(let i=0;i<n;i++){
  let sum=0,scale=Math.abs(rhs[i]);
  for(let j=0;j<n;j++){const x=T[i][j]*u[j];sum+=x;scale+=Math.abs(x);}
  maxRelativeResidual=Math.max(maxRelativeResidual,Math.abs(sum-rhs[i])/Math.max(Number.MIN_VALUE,scale));
 }
 if(!u.every(Number.isFinite)||!Number.isFinite(maxRelativeResidual)||maxRelativeResidual>1e-8)throw new RangeError('Represented tangent increment equilibrium not demonstrated');
 return {displacement:u,maxRelativeResidual};
}
export async function solveMultiSurfaceUnilateralRepresentedIncrement(raw){
 const p=plain(structuredClone(checkJSON(raw)),['staticPrestressInput','expectedPreloadSHA256','incrementSource','nodalIncrements'],'represented static tangent increment');
 const source=text(p.incrementSource,'increment source',4000),a=await assembleStaticPrestressState(p.staticPrestressInput),{s,contactTangent}=a;
 if(p.expectedPreloadSHA256!==contactTangent.preloadSHA256)fail('Stale or changed static prestress preload');
 const review=representedPrestressReview(a),ix=new Map(s.free.map((d,i)=>[d,i])),byNode=new Map(s.fn.map((n,i)=>[n.id,i])),rhs=s.free.map(()=>0);
 const vector=(v,label)=>{if(!Array.isArray(v)||v.length!==3)fail(label+' requires three components');return v.map(x=>finite(x,label));};
 const loads=rows(p.nodalIncrements,'nodal increments',s.fn.length).map(v=>{
  plain(v,['nodeId','forcesN','momentsNm','source'],'nodal increment');
  const j=byNode.get(v.nodeId);if(j===undefined)fail('Unknown increment frame node');
  return {nodeId:v.nodeId,forcesN:vector(v.forcesN,'increment forces N'),momentsNm:vector(v.momentsNm,'increment moments Nm'),source:text(v.source,'nodal increment source',4000)};
 });
 unique(loads.map(v=>v.nodeId),'increment frame node IDs');
 for(const v of loads){const j=byNode.get(v.nodeId);
  [...v.forcesN,...v.momentsNm].forEach((x,d)=>{const i=ix.get(6*j+d);if(i===undefined){if(x!==0)fail('Increment on restrained DOF is not supported');}else rhs[i]=x;});
 }
 // Identical shared coordinates and current contact tangent; never use bilateral S.
 const K=s.free.map(i=>s.free.map(j=>s.K[i][j]));
 for(const v of s.feet){
  const c=contactTangent.contacts.find(x=>x.id===v.id),t=evaluateUnilateralFooting(v.L,v.B,v.k,c.centerDisplacement);
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
   const ii=ix.get(v.d[i]),jj=ix.get(v.d[j]);if(ii===undefined||jj===undefined)fail('Footing free DOF mismatch');
   K[ii][jj]+=v.H.reduce((z,r,h)=>z+r[i]*t.tangent[h].reduce((w,d,l)=>w+d*v.H[l][j],0),0);
  }
 }
 const solved=solveRepresentedTangentReduced(K,review.representedGeometricStiffness,rhs),u=solved.displacement;
 const full=Array(s.nd).fill(0);s.free.forEach((d,i)=>full[d]=u[i]);
 const result={format:'tensorarchitect-unilateral-represented-increment',schemaVersion:1,status:'candidate-incomplete-frozen-increment',
  source,sourceModelSHA256:review.sourceModelSHA256,sourceRevision:review.sourceRevision,modelSHA256:review.modelSHA256,
  preloadSHA256:review.preloadSHA256,staticCaseId:review.staticCaseId,inputSHA256:await hashJSON(p),
  freeDofIndices:s.free,incrementLoads:loads,reducedGeneralizedLoad:rhs,reducedGeneralizedDisplacement:u,
  frameNodes:s.fn.map((n,j)=>({id:n.id,position:n.position,translationM:full.slice(6*j,6*j+3),rotationRad:full.slice(6*j+3,6*j+6)})),
  contactTangent,blocked:review.blocked,maxRelativeResidual:solved.maxRelativeResidual,
  completePrestressedTangent:false,secondOrderEquilibriumVerified:false,wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,
  limitations:['Linear small increment at the existing contact and stress state; no contact-set evolution, updated geometry, second-order equilibrium, stability, or seismic admission.','Reduced algebraic equilibrium only, not physical incremental reactions or design actions. Missing plate membrane and wall out-of-plane contributions remain blocked.']};
 checkJSON(result);return result;
}
