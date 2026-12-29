/** Find an admissible biaxial section equilibrium witness, not a capacity surface. */
import {evaluateRcBiaxialStrain} from './rc-biaxial-strain.js';
import {createRcBiaxialCircularStrainGuard} from './rc-biaxial-circular-bars.js';
import {checkJSON,plain,finite,text,id,hashJSON} from '../production-data.js';
const tol=1e-8, step=1e-5;
const maxAbs=v=>Math.max(...v.map(Math.abs));
const norm=v=>Math.hypot(...v);
function linearSolve(A,b){
 const a=A.map((r,i)=>[...r,b[i]]),scale=Math.max(...A.map(maxAbs));
 if(!scale||!Number.isFinite(scale))return null;
 for(let i=0;i<3;i++){
  let k=i;for(let j=i+1;j<3;j++)if(Math.abs(a[j][i])>Math.abs(a[k][i]))k=j;
  [a[i],a[k]]=[a[k],a[i]];if(Math.abs(a[i][i])<1e-12*scale)return null;
  for(let j=i+1;j<3;j++){const f=a[j][i]/a[i][i];for(let l=i;l<4;l++)a[j][l]-=f*a[i][l];}
 }
 const x=[0,0,0];for(let i=2;i>=0;i--)x[i]=(a[i][3]-a[i].slice(i+1,3).reduce((s,v,j)=>s+v*x[i+j+1],0))/a[i][i];return x.every(Number.isFinite)?x:null;
}
export async function solveRcBiaxialDemand(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','memberId','objectId','sourceResultSHA256','section','demand','circularBars'],'biaxial demand');
 if(p.format!=='tensorarchitect-rc-biaxial-demand'||p.schemaVersion!==1)throw new RangeError('Unsupported format');
 const memberId=id(p.memberId),objectId=id(p.objectId),sourceResultSHA256=p.sourceResultSHA256;
 if(typeof sourceResultSHA256!=='string'||! /^[0-9a-f]{64}$/.test(sourceResultSHA256))throw new RangeError('Invalid source result SHA-256');
 const d=plain(p.demand,['axialKN','momentXKNm','momentYKNm','source'],'simultaneous demand'),source=text(d.source,'demand source',4000);
 const target=['axialKN','momentXKNm','momentYKNm'].map(k=>finite(d[k],k,-1e12,1e12)),scales=target.map(v=>Math.max(1,Math.abs(v)));
 const strainSource='Numerically inverted plane strain for '+source;
 // Validate full section at zero before treating any candidate strain as inadmissible.
 const guard=Object.hasOwn(p,'circularBars')?createRcBiaxialCircularStrainGuard(p.section,p.circularBars):null;
 const evaluate=z=>{
  const strain={center:.001*z[0],gradientXPerMm:.001*z[1]/(p.section.widthMm/2),gradientYPerMm:.001*z[2]/(p.section.depthMm/2),source:strainSource.slice(0,4000)};
  const physicalCircularStrain=guard?guard(strain):null;
  const result=evaluateRcBiaxialStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section:p.section,strain,...(guard?{circularBars:p.circularBars}:{})});
  return guard?{...result,physicalCircularStrain}:result;
 };
 const zero=evaluate([0,0,0]);let evaluations=1;
 const residual=r=>[r.axialKN,r.momentXKNm,r.momentYKNm].map((v,i)=>(v-target[i])/scales[i]);
 const sample=z=>{evaluations++;if(!z.every(Number.isFinite)||Math.abs(.001*z[0])>1||Math.abs(.001*z[1]/(p.section.widthMm/2))>1||Math.abs(.001*z[2]/(p.section.depthMm/2))>1)return null;try{const result=evaluate(z);return {z,result,r:residual(result)};}catch(e){if(e instanceof RangeError&&/strain limit exceeded/.test(e.message))return null;throw e;}};
 let best={z:[0,0,0],result:zero,r:residual(zero)},iterations=0;
 const starts=[[0,0,0],[-.5,0,0],[.5,0,0],[-1,0,0]];
 for(const start of starts){
  let s=sample(start);if(!s)continue;
  for(let it=0;it<80;it++){
   iterations++;if(norm(s.r)<norm(best.r))best=s;
   if(maxAbs(s.r)<=tol){best=s;break;}
   const J=[[],[],[]];let valid=true;
   for(let j=0;j<3;j++){
    const plus=s.z.slice(),minus=s.z.slice();plus[j]+=step;minus[j]-=step;
    const a=sample(plus),b=sample(minus);if(!a&&!b){valid=false;break;}
    for(let i=0;i<3;i++)J[i][j]=a&&b?(a.r[i]-b.r[i])/(2*step):a?(a.r[i]-s.r[i])/step:(s.r[i]-b.r[i])/step;
   }
   if(!valid)break;
   const dx=linearSolve(J,s.r.map(v=>-v));if(!dx)break;
   let next=null;
   for(let k=0;k<32;k++){
    const a=2**(-k),trial=sample(s.z.map((v,i)=>v+a*dx[i]));
    if(trial&&norm(trial.r)<norm(s.r)){next=trial;break;}
   }
   if(!next)break;s=next;
   if(norm(s.r)<norm(best.r))best=s;
  }
  if(maxAbs(best.r)<=tol)break;
 }

 // A fixed difference step can straddle the concrete tension/compression
 // transition when the best admissible trial is already close to zero strain.
 // Keep every successful legacy result untouched; only retry a small-residual,
 // near-origin failure, including a near-zero demand for which even the
 // zero-strain residual can exceed the previous retry bound. The final
 // residual and physical limits remain identical.
 if(maxAbs(best.r)>tol&&(maxAbs(best.r)<=1e-5||maxAbs(target)<=1e-3)&&maxAbs(best.z)<=1e-5){
  const seeds=[best.z];
  // Near zero the tension/compression transition can defeat a centered
  // difference at the origin. Seed on either side without changing demand.
  if(maxAbs(target)<=1e-3)seeds.push([-1e-6,0,0],[1e-6,0,0]);
  for(const seed of seeds){
   let s=seed===best.z?best:sample(seed);if(!s)continue;
   for(let it=0;it<40;it++){
    iterations++;
    const h=Math.max(1e-12,Math.min(step,.01*maxAbs(s.z)));
    const J=[[],[],[]];let valid=true;
    for(let j=0;j<3;j++){
     const plus=s.z.slice(),minus=s.z.slice();plus[j]+=h;minus[j]-=h;
     const a=sample(plus),b=sample(minus);if(!a&&!b){valid=false;break;}
     for(let i=0;i<3;i++)J[i][j]=a&&b?(a.r[i]-b.r[i])/(2*h):a?(a.r[i]-s.r[i])/h:(s.r[i]-b.r[i])/h;
    }
    if(!valid)break;
    const dx=linearSolve(J,s.r.map(v=>-v));if(!dx)break;
    let next=null;
    for(let k=0;k<32;k++){
     const a=2**(-k),trial=sample(s.z.map((v,i)=>v+a*dx[i]));
     if(trial&&norm(trial.r)<norm(s.r)){next=trial;break;}
    }
    if(!next)break;s=next;
    if(norm(s.r)<norm(best.r))best=s;
    if(maxAbs(s.r)<=tol){best=s;break;}
   }
   if(maxAbs(best.r)<=tol)break;
  }
 }
 const converged=maxAbs(best.r)<=tol;
 return {format:'tensorarchitect-rc-biaxial-demand-result',schemaVersion:1,status:converged?'admissible-equilibrium-witness':'equilibrium-not-demonstrated',memberId,objectId,sourceResultSHA256,inputSHA256:await hashJSON(p),demand:d,converged,tolerance:tol,residualScales:scales,scaledResidual:best.r,maxScaledResidual:maxAbs(best.r),iterations,evaluations,witness:converged?best.result:null,bestAdmissibleTrial:best.result,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Only equilibrium of an explicit rectangular section with bounded plane strains, using supplied material law and simultaneous centroid N/Mx/My in the section evaluator sign convention.','An admissible witness does not establish safety factors, ultimate interaction surface, stability, shear, torsion, detailing or code compliance. Failure to find a witness is not proof of infeasibility.','Caller supplies demand source digest; no independent BIM or frame-result replay in this section-level operation.']};
}
