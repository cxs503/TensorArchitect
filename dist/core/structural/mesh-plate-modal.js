/** Consistent translational and rotary inertia for the existing Q4 Mindlin mesh. */
import {assembleMeshMindlinPlate} from './mesh-mindlin-plate.js';
import {checkJSON,plain,finite,text} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const mul=(A,x)=>A.map(r=>dot(r,x));
const zeros=n=>Array.from({length:n},()=>new Float64Array(n));

// In-memory component assembly, reusable under the same shared-DOF congruence as K.
export function assembleMeshPlateDynamics(input){
 checkJSON(input);const p=plain(input,['model','mass'],'plate dynamics');
 const m=plain(p.mass,['densityKgPerM3','source'],'plate mass');
 const density=finite(m.densityKgPerM3,'densityKgPerM3',1e-9,1e6),source=text(m.source,'mass source',4000);
 const a=assembleMeshMindlinPlate(p.model);
 if(a.elements.some(e=>e.pressurePa!==0))fail('Modal analysis is unloaded; nonzero pressure/prestress unsupported');
 const M=zeros(a.nd),inertia=[density*a.t,density*a.t**3/12,density*a.t**3/12];
 for(const e of a.elements)for(const r of a.gauss)for(const s of a.gauss){
  const {w,det}=a.matrix(e,r,s);
  for(let i=0;i<4;i++)for(let j=0;j<4;j++)for(let d=0;d<3;d++)M[e.dof[3*i+d]][e.dof[3*j+d]]+=det*w[3*i]*w[3*j]*inertia[d];
 }
 const physicalMassKg=inertia[0]*a.area,rotaryInertiaKgM2=inertia[1]*a.area;
 const partition=[0,1,2].map(d=>M.reduce((sum,row,i)=>sum+(i%3===d?row.reduce((s,v)=>s+v,0):0),0));
 const massResidual=Math.max(...partition.map((v,i)=>Math.abs(v-inertia[i]*a.area)/(inertia[i]*a.area)));
 if(!Number.isFinite(massResidual)||massResidual>1e-10)fail('Mass partition verification failed');
 return {...a,M,densityKgPerM3:density,massSource:source,physicalMassKg,rotaryInertiaKgM2,massResidual};
}
// K=L L^T; eigenvalues of L^-1 M L^-T are inverse squared frequencies.
// This inverse formulation prioritizes the low-frequency modes without inverting K.
function factor(K){
 const n=K.length,L=zeros(n),d=K.map((r,i)=>Math.sqrt(r[i]));
 if(d.some(x=>!(x>0)||!Number.isFinite(x)))fail('Unstable or invalid stiffness');
 for(let i=0;i<n;i++)for(let j=0;j<=i;j++){
  let v=K[i][j]/d[i]/d[j];for(let k=0;k<j;k++)v-=L[i][k]*L[j][k];
  if(i===j){if(!(v>1e-12))fail('Unstable or ill-conditioned stiffness');L[i][j]=Math.sqrt(v);}else L[i][j]=v/L[j][j];
 }
 for(let i=0;i<n;i++)for(let j=0;j<=i;j++)L[i][j]*=d[i];return L;
}
function lower(L,b){const x=new Float64Array(b.length);for(let i=0;i<x.length;i++){let v=b[i];for(let j=0;j<i;j++)v-=L[i][j]*x[j];x[i]=v/L[i][i];}return x;}
function upper(L,b){const x=new Float64Array(b.length);for(let i=x.length-1;i>=0;i--){let v=b[i];for(let j=i+1;j<x.length;j++)v-=L[j][i]*x[j];x[i]=v/L[i][i];}return x;}
// Internal professional interface: caller supplies validated, bounded reduced K and M.
export function inverseEigen(K,M){
 const n=K.length,L=factor(K),left=zeros(n),V=zeros(n);
 for(let j=0;j<n;j++){const x=lower(L,M.map(row=>row[j]));for(let i=0;i<n;i++)left[i][j]=x[i];}
 const B=left.map(row=>lower(L,row));
 for(let i=0;i<n;i++){V[i][i]=1;for(let j=0;j<i;j++)B[i][j]=B[j][i]=(B[i][j]+B[j][i])/2;}
 const scale=Math.sqrt(B.reduce((s,row)=>s+dot(row,row),0));if(!(scale>0)||!Number.isFinite(scale))fail('Invalid inverse eigenproblem');
 let sweeps=0,off=Infinity;
 for(;sweeps<=80;sweeps++){
  let sum=0;for(let i=0;i<n;i++)for(let j=0;j<i;j++)sum+=2*B[i][j]**2;
  off=Math.sqrt(sum)/scale;if(off<=1e-14)break;if(sweeps===80)fail('Modal eigensolver did not converge');
  for(let p=0;p<n-1;p++)for(let q=p+1;q<n;q++){
   const z=B[p][q];if(z===0)continue;const tau=(B[q][q]-B[p][p])/(2*z),t=tau===0?1:Math.sign(tau)/(Math.abs(tau)+Math.hypot(1,tau)),c=1/Math.hypot(1,t),s=t*c;
   B[p][p]-=t*z;B[q][q]+=t*z;B[p][q]=B[q][p]=0;
   for(let k=0;k<n;k++){if(k!==p&&k!==q){const a=B[k][p],b=B[k][q];B[k][p]=B[p][k]=c*a-s*b;B[k][q]=B[q][k]=s*a+c*b;}const a=V[k][p],b=V[k][q];V[k][p]=c*a-s*b;V[k][q]=s*a+c*b;}
  }
 }
 const pairs=Array.from({length:n},(_,j)=>({inverse:B[j][j],v:upper(L,V.map(row=>row[j]))})).sort((a,b)=>b.inverse-a.inverse);
 if(pairs.some(p=>!(p.inverse>0)||!Number.isFinite(p.inverse)))fail('Nonpositive or invalid inverse eigenvalue');
 return {pairs,sweeps,off};
}
export function solveMeshPlateModal(input){
 checkJSON(input);const p=plain(input,['format','schemaVersion','model','mass','modeCount'],'plate modal');
 if(p.format!=='tensorarchitect-mesh-plate-modal'||p.schemaVersion!==1)fail('Unsupported plate modal format');
 const a=assembleMeshPlateDynamics({model:p.model,mass:p.mass}),free=Array.from({length:a.nd},(_,i)=>i).filter(i=>!a.fixed[i]);
 const count=finite(p.modeCount,'modeCount',1,Math.min(24,free.length));
 if(!Number.isInteger(count)||!free.length||free.length>250)fail('Unsupported mode count or free DOF count');
 const reduce=A=>free.map(i=>Float64Array.from(free,j=>A[i][j])),K=reduce(a.K),M=reduce(a.M),eig=inverseEigen(K,M),vectors=[];
 const influence=Array.from({length:a.nd},(_,i)=>i%3===0?1:0),b=free.map(i=>dot(a.M[i],influence));
 let residual=0,orthogonality=0;
 const modes=eig.pairs.slice(0,count).map((pair,i)=>{
  const lambda=1/pair.inverse,norm=Math.sqrt(dot(pair.v,mul(M,pair.v))),v=Array.from(pair.v,x=>x/norm);
  const pivot=v.reduce((j,x,k)=>Math.abs(x)>Math.abs(v[j])?k:j,0);if(v[pivot]<0)v.forEach((x,j)=>v[j]=-x);
  const kv=mul(K,v),mv=mul(M,v),rel=Math.hypot(...kv.map((x,j)=>x-lambda*mv[j]))/Math.max(Number.MIN_VALUE,Math.hypot(...kv)+lambda*Math.hypot(...mv));
  residual=Math.max(residual,rel);orthogonality=Math.max(orthogonality,Math.abs(dot(v,mv)-1),...vectors.map(x=>Math.abs(dot(x,mv))));vectors.push(v);
  const full=new Float64Array(a.nd);free.forEach((j,k)=>full[j]=v[k]);const gamma=dot(v,b),frequencyHz=Math.sqrt(lambda)/(2*Math.PI);
  return {mode:i+1,eigenvaluePerS2:lambda,frequencyHz,periodS:1/frequencyHz,generalizedMass:dot(v,mv),relativeResidual:rel,verticalEffectiveMassKg:gamma**2,nodes:a.nodes.map((n,j)=>({id:n.id,deflection:full[3*j],slopeRotation:[full[3*j+1],full[3*j+2]],globalUz:-full[3*j]}))};
 });
 const cumulative=modes.reduce((s,m)=>s+m.verticalEffectiveMassKg,0);
 if(![residual,orthogonality,cumulative].every(Number.isFinite)||residual>1e-7||orthogonality>1e-8||cumulative>a.physicalMassKg*(1+1e-8))fail('Modal residual, mass orthogonality or effective mass verification failed');
 return {format:'tensorarchitect-mesh-plate-modal-result',schemaVersion:1,sources:a.sources,mass:{densityKgPerM3:a.densityKgPerM3,source:a.massSource,physicalMassKg:a.physicalMassKg,rotaryInertiaKgM2:a.rotaryInertiaKgM2,cumulativeVerticalEffectiveMassKg:cumulative,cumulativePhysicalMassRatio:cumulative/a.physicalMassKg},modes,execution:{freeDofs:free.length,massPartitionRelativeResidual:a.massResidual,maxRelativeResidual:residual,maxMassOrthogonalityError:orthogonality,sweeps:eig.sweeps,relativeOffDiagonal:eig.off},normalization:'phi^T M phi = 1; normalized shapes, not actual response amplitudes. Local w positive down; global uz=-w.',engineeringApproved:false,readyForConstruction:false,limitations:['Unloaded linear plate bending, explicit homogeneous density and consistent translational/rotary inertia; existing bilateral Winkler only.','No prestress, in-plane inertia, wall/frame coupling, response spectrum, seismic or regulatory approval.']};
}
