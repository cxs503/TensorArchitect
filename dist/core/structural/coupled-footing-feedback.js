/** Linear full-contact rigid Winkler footing feedback into the existing shared DOFs. SI. */
import {evaluateUnilateralFooting} from './footing-unilateral-tangent.js';
import {assembleWallPlateFrameSystem} from './plate-frame-coupling.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
import {checkJSON,plain,rows,finite,id,text,unique,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const tol=1e-8;
export const solveCoupledFootingFeedback=input=>solveFeedback(input,false);
export const solveCoupledFootingUnilateral=input=>solveFeedback(input,true);
async function solveFeedback(input,unilateral){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','model','expectedSourceModelSHA256','expectedSourceRevision','expectedModelSHA256','footings'],'footing feedback');
 if(p.format!==(unilateral?'tensorarchitect-coupled-footing-unilateral':'tensorarchitect-coupled-footing-feedback')||p.schemaVersion!==1)fail('Unsupported feedback format');
 const modelSHA256=await hashJSON(p.model),source=p.expectedSourceModelSHA256,revision=p.expectedSourceRevision;
 if(!/^[a-f0-9]{64}$/.test(source)||!Number.isSafeInteger(revision)||revision<0||p.model.frame?.sourceModelHash!==source||p.model.frame.sourceRevision!==revision||modelSHA256!==p.expectedModelSHA256)fail('Stale or missing model identity');
 const a=assembleWallPlateFrameSystem(p.model),{f,b,wall,K,F,Ff,map,sign,wm,nd}=a;
 const fixed=a.fixed.slice(),S=K.map(row=>Float64Array.from(row)),index=new Map(f.model.nodes.map((n,i)=>[n.id,i]));
 const feet=rows(p.footings,'footings',f.model.nodes.length).map(v=>{
  plain(v,['id','objectId','nodeId','centerM','lengthM','widthM','subgradeModulusNPerM3','source'],'footing');
  const nodeId=id(v.nodeId),i=index.get(nodeId),fid=id(v.id),objectId=id(v.objectId),basis=text(v.source,'explicit geometry, support mapping and soil source',4000);
  if(i===undefined||!f.model.nodes[i].restraints.every(Boolean))fail('Footing requires an originally fully fixed frame node');
  if(!Array.isArray(v.centerM)||v.centerM.length!==3)fail('Footing center requires XYZ');
  const center=v.centerM.map(x=>finite(x,'coordinate',-1e5,1e5)),L=finite(v.lengthM,'length',.01,100),B=finite(v.widthM,'width',.01,100),k=finite(v.subgradeModulusNPerM3,'soil modulus',1e3,1e12),pos=f.model.nodes[i].position,[dx,dy,dz]=center.map((x,j)=>x-pos[j]);
  if(Math.abs(dz)>tol||Math.abs(dx)>L/2||Math.abs(dy)>B/2)fail('Footing node outside horizontal footprint');
  return {id:fid,objectId,nodeId,center,L,B,k,basis,dofs:[6*i+2,6*i+3,6*i+4],H:[[1,dy,-dx],[0,1,0],[0,0,1]],D:[k*L*B,k*L*B*B**2/12,k*L*B*L**2/12]};
 });
 if(!feet.length)fail('At least one explicit footing required');for(const k of ['id','objectId','nodeId'])unique(feet.map(v=>v[k]),k);
 for(let i=0;i<feet.length;i++)for(let j=0;j<i;j++){const x=feet[i],y=feet[j];if(Math.abs(x.center[0]-y.center[0])<(x.L+y.L)/2&&Math.abs(x.center[1]-y.center[1])<(x.B+y.B)/2)fail('Overlapping independent footing footprints');}
 for(const v of feet)for(let i=0;i<3;i++){fixed[v.dofs[i]]=false;for(let j=0;j<3;j++)S[v.dofs[i]][v.dofs[j]]+=v.D.reduce((s,d,h)=>s+v.H[h][i]*d*v.H[h][j],0);}
 const free=fixed.flatMap((v,i)=>v?[]:[i]),A=free.map(i=>free.map(j=>S[i][j])),u=new Float64Array(nd);
 const update=rhs=>{const x=solvePositiveDefinite(A,rhs);free.forEach((i,j)=>u[i]+=x[j]);};update(free.map(i=>F[i]));
 const residual=()=>S.map((r,i)=>dot(r,u)-F[i]);let R=residual(),err=()=>Math.max(...free.map(i=>Math.abs(R[i])/Math.max(1e-30,S[i].reduce((s,v,j)=>s+Math.abs(v*u[j]),Math.abs(F[i])))));
 let iterations=0;
 if(unilateral){
  // Exact active-region integration gives a continuous force and a consistent tangent.
  // Start at the bilateral solution; an unsupported singular contact state is rejected.
  function state(x){
   const T=K.map(row=>Float64Array.from(row)),ku=K.map(row=>dot(row,x));let energy=.5*dot(x,ku),roundoffScale=.5*K.reduce((sum,row,i)=>sum+Math.abs(x[i])*row.reduce((s,v,j)=>s+Math.abs(v*x[j]),0),0);
   for(const v of feet){const c=v.H.map(r=>dot(r,v.dofs.map(i=>x[i]))),s=evaluateUnilateralFooting(v.L,v.B,v.k,c);energy+=s.energyJ;roundoffScale+=s.energyJ;
    for(let i=0;i<3;i++){for(let j=0;j<3;j++)T[v.dofs[i]][v.dofs[j]]+=v.H.reduce((z,r,h)=>z+r[i]*s.tangent[h].reduce((w,d,l)=>w+d*v.H[l][j],0),0);}
   }
   const g=T.map((row,i)=>dot(row,x)-F[i]),work=dot(F,x),potential=energy-work,backward=Math.max(...free.map(i=>Math.abs(g[i])/Math.max(1e-30,T[i].reduce((z,v,j)=>z+Math.abs(v*x[j]),Math.abs(F[i])))));
   if(![potential,backward,...g].every(Number.isFinite))fail('Nonfinite unilateral equilibrium');return {T,g,potential,backward,roundoffScale:roundoffScale+Math.abs(work)};
  }
  let current=state(u);
  while(true){
   // Also factor the final tangent, even for zero residual, to reject unrestrained mechanisms.
   let step;try{step=solvePositiveDefinite(free.map(i=>free.map(j=>current.T[i][j])),free.map(i=>-current.g[i]));}catch(e){fail('Unilateral contact tangent singular or ill-conditioned: '+e.message);}
   if(current.backward<=tol)break;
   if(iterations++>=60)fail('Unilateral equilibrium did not converge');
   const descent=dot(step,free.map(i=>current.g[i]));if(!(descent<0))fail('Unilateral Newton step is not a descent direction');
   let accepted=false;
   for(let h=0;h<=24;h++){
    const alpha=2**-h,x=Float64Array.from(u);free.forEach((i,j)=>x[i]+=alpha*step[j]);const next=state(x);
    // Near the minimum potential differences can be below floating point resolution.
    const allowance=32*Number.EPSILON*Math.max(1,current.roundoffScale,next.roundoffScale);
    if(next.potential<=current.potential+1e-4*alpha*descent+allowance&&(next.backward<current.backward||next.potential<current.potential-allowance)){
     u.set(x);current=next;accepted=true;break;
    }
   }
   if(!accepted)fail('Unilateral contact line search failed');
  }
  R=current.g;err=()=>current.backward;
 }else for(let i=0;i<4&&err()>tol;i++){update(free.map(i=>-R[i]));R=residual();}
 const soil=new Float64Array(nd);let soilEnergy=0;
 const footings=feet.map(v=>{const q=v.dofs.map(i=>u[i]),c=v.H.map(r=>dot(r,q)),contact=unilateral?evaluateUnilateralFooting(v.L,v.B,v.k,c):null,pressurePa=contact?contact.cornerPressurePa:[-1,1].flatMap(x=>[-1,1].map(y=>-v.k*(c[0]+c[1]*y*v.B/2-c[2]*x*v.L/2)));
  if(pressurePa.some(x=>!Number.isFinite(x)||x<0))fail('Full contact not demonstrated: tensile corner pressure; nonlinear contact required');
  const centerReaction=contact?contact.internal.map(x=>-x):v.D.map((d,i)=>-d*c[i]),nodeReaction=q.map((_,i)=>v.H.reduce((s,r,j)=>s+r[i]*centerReaction[j],0));nodeReaction.forEach((x,i)=>soil[v.dofs[i]]=x);soilEnergy+=-.5*dot(c,centerReaction);
  return {id:v.id,objectId:v.objectId,nodeId:v.nodeId,centerM:v.center,lengthM:v.L,widthM:v.B,source:v.basis,centerDisplacement:[...c],cornerPressurePa:pressurePa,centerReaction,nodeReaction,...(contact?{contactStatus:contact.contactStatus,contactAreaM2:contact.contactAreaM2,contactPolygonM:contact.contactPolygonM}: {})};});
 // Reconstruct physical wrenches from each component; shared reactions appear only on frame nodes.
 const force=[0,0,0],moment=[0,0,0],fs=[0,0,0],ms=[0,0,0];
 function accumulate(pos,v){const [x,y,z]=pos,[X,Y,Z]=v,m=[y*Z-z*Y,z*X-x*Z,x*Y-y*X];for(let i=0;i<3;i++){force[i]+=v[i];fs[i]+=Math.abs(v[i]);moment[i]+=m[i]+v[i+3];ms[i]+=Math.abs(m[i])+Math.abs(v[i+3]);}}
 const reaction=i=>(fixed[i]?R[i]:0)+soil[i];
 const frameNodes=f.model.nodes.map((n,i)=>{const j=6*i,r=Array.from({length:6},(_,d)=>reaction(j+d));accumulate(n.position,Array.from(Ff.slice(j,j+6)));accumulate(n.position,r);return {id:n.id,displacement:Array.from(u.slice(j,j+6)),reaction:r};});
 const plateNodes=b.nodes.map((n,i)=>{const j=3*i,r=[0,1,2].map(d=>a.byPlate.has(i)?0:reaction(map[j+d])),pos=[n.xM,n.yM,a.z];accumulate(pos,[0,0,-b.F[j],0,0,0]);accumulate(pos,[0,0,-r[0],-r[2],r[1],0]);return {id:n.id,localDisplacement:[0,1,2].map(d=>sign[j+d]*u[map[j+d]]),localReaction:r};});
 const wallNodes=wall.nodes.map((n,i)=>{const j=2*i,r=[0,1].map(d=>a.wallByNode.has(i)?0:reaction(wm[j+d])),global=v=>{const x=[0,0,0,0,0,0];x[wall.axis]=v[0];x[2]=v[1];return x;};accumulate(n.position,global(n.force));accumulate(n.position,global(r));return {id:n.id,localDisplacement:[u[wm[j]],u[wm[j+1]]],localReaction:r};});
 const structuralEnergy=.5*dot(u,K.map(r=>dot(r,u))),work=dot(F,u),relative=(v,s)=>Math.max(...v.map(Math.abs))/Math.max(1e-30,...s),execution={freeBackwardError:err(),forceResidual:relative(force,fs),momentResidual:relative(moment,ms),energyResidual:Math.abs(2*(structuralEnergy+soilEnergy)-work)/Math.max(1e-30,2*Math.abs(structuralEnergy+soilEnergy)+Math.abs(work)),structuralEnergyJ:structuralEnergy,soilEnergyJ:soilEnergy,externalWorkJ:work};
 if(![...u,...R,...Object.values(execution)].every(Number.isFinite)||Math.max(execution.freeBackwardError,execution.forceResidual,execution.momentResidual,execution.energyResidual)>tol)fail('Coupled footing equilibrium or energy verification failed');
 return {format:unilateral?'tensorarchitect-coupled-footing-unilateral-result':'tensorarchitect-coupled-footing-feedback-result',schemaVersion:1,status:unilateral?'partial-unilateral-equilibrium':'partial-linear-full-contact',sourceModelSHA256:source,sourceRevision:revision,modelSHA256,inputSHA256:await hashJSON(p),footings,frameNodes,plateNodes,wallNodes,execution:unilateral?{...execution,iterations}:execution,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['One explicit initially fixed frame node per nonoverlapping rigid horizontal footing; soil springs release uz/rx/ry only. Horizontal and torsional restraint retained; no friction or bearing-capacity check.',unilateral?'Compression-only linear Winkler springs; geometric contact nonlinearity only, no soil yielding, footing self-weight inference, foundation bending or geotechnical approval. A locally singular or nonconvergent state is rejected, not proof of physical infeasibility.':'Full contact linear Winkler only; tensile corner rejects, no uplift solution. No footing self-weight or soil properties inferred, no foundation bending or geotechnical approval.','One static coupled wall/plate/frame load case. Current BIM association supplied by caller; no shared production task or construction approval.']};
}
