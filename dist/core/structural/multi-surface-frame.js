/** Professional candidate: multiple horizontal bending plates and vertical CST walls on one 3D frame; SI. */
import {SKYLINE_LIMITS,useStaticSkyline,StaticSparseMatrix,factorStaticSkyline} from './static-skyline.js';
import {assembleFrame3DSystem,assembleCoupledStaticFrame,COUPLED_STATIC_DOF_LIMIT} from '../structural-frame3d.js';
import {assembleMeshMindlinPlate} from './mesh-mindlin-plate.js';
import {assembleRectangularWallMembrane} from './rectangular-wall-membrane.js';
import {solveUnilateralEquilibrium} from './unilateral-equilibrium.js';
import {evaluateUnilateralFooting} from './footing-unilateral-tangent.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
import {checkJSON,plain,rows,finite,id,text,unique,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);},tol=1e-8,dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const coincident=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]))<=tol;
const mul=(K,u)=>K instanceof StaticSparseMatrix?K.multiply(u):K.map(r=>dot(r,u));
function addEntry(K,i,j,value){
 if(K instanceof StaticSparseMatrix)K.add(i,j,value);
 else K[i][j]+=value;
}
/** No automatic BIM admission: caller supplies object identities, explicit coincident links and revision. */
export async function assembleMultiSurfaceFrameSystem(raw){return assembleMultiSurfaceFrame(raw,false);}
async function assembleMultiSurfaceFrame(raw,motionMode,assemble=assembleFrame3DSystem){
 checkJSON(raw);const p=plain(structuredClone(raw),['format','schemaVersion','model','expectedModelSHA256','expectedSourceModelSHA256','expectedSourceRevision'],'multi surface request');
 if(p.format!=='tensorarchitect-multi-surface-frame'||p.schemaVersion!==1)fail('Unsupported multi surface request');
 const allowed=['frame','plates','walls','footings'];
 if(assemble===assembleCoupledStaticFrame)allowed.push('staticSolver');
 const m=plain(p.model,allowed,'model'),sha=await hashJSON(m);
 const skyline=useStaticSkyline(m.staticSolver);
 if(sha!==p.expectedModelSHA256||! /^[a-f0-9]{64}$/.test(p.expectedSourceModelSHA256)||!Number.isSafeInteger(p.expectedSourceRevision)||p.expectedSourceRevision<0||m.frame.sourceRevision!==p.expectedSourceRevision||m.frame.sourceModelHash!==p.expectedSourceModelSHA256)fail('Stale or missing model binding');
 const f=assemble(m.frame,m.staticSolver),fn=f.model.nodes,byFrame=new Map(fn.map((n,i)=>[n.id,i]));
 if(f.model.loadCases.length!==1||f.model.combinations.length||f.model.loadCases[0].memberLoads.length||f.model.loadCases[0].gravity||(!motionMode&&f.prescribed.some(x=>x!==0)))fail('One explicit nodal case only; no member gravity or prescribed motion');
 if(motionMode&&(!Array.isArray(m.footings)||m.footings.length))fail('Prescribed support motion requires fixed-base model without Winkler footings');
 const frameObjects=f.model.members.map(v=>id(v.objectId,'explicit frame object ID'));unique(frameObjects,'frame object IDs');
 const fixed=fn.flatMap(n=>n.restraints),dofs=fn.flatMap(n=>Array.from({length:6},(_,d)=>({pos:n.position,d,sign:1}))),parts=[],seen=[],ids=[],objects=frameObjects.slice();
 // Preserve solver refusals and attach object locators from the explicit topology.
 // These are diagnostic associations, not newly admitted physical connections.
 function surfaceFail(message,v,surfaceNodeId=null,frameNodeId=null){
  const detail=message+'; surface '+v.id+(surfaceNodeId===null?'':'; surface node '+surfaceNodeId)+(frameNodeId===null?'':'; frame node '+frameNodeId);
  const objectIds=new Set([v.objectId]);
  if(frameNodeId!==null)for(const member of f.model.members)if(member.from===frameNodeId||member.to===frameNodeId)objectIds.add(member.objectId);
  const error=new RangeError(message);error.surfaceConnectionGaps=[...objectIds].map(objectId=>({objectId,message:detail}));throw error;
 }
 function addSurface(v,type){
  const isPlate=type==='plate';plain(v,isPlate?['id','objectId','model','elevationM','elevationSource','connections']:['id','objectId','model','connections'],type);
  const sid=id(v.id),objectId=id(v.objectId),z=isPlate?finite(v.elevationM,'elevation',-1e5,1e5):null;
  ids.push(sid);objects.push(objectId);if(isPlate)text(v.elevationSource,'elevation source',4000);
  const a=isPlate?assembleMeshMindlinPlate(v.model):assembleRectangularWallMembrane(v.model),n=a.nodes.length,dim=isPlate?3:2,axes=isPlate?[2,4,3]:[a.axis,2],sign=isPlate?[-1,1,-1]:[1,1];
  if(isPlate&&a.k!==0)fail('Plate foundation not supported');
  const pos=a.nodes.map(n=>isPlate?[n.xM,n.yM,z]:n.position),local=new Map(a.nodes.map((n,i)=>[n.id,i])),links=new Map(),frameLinks=new Set(),map=[];
  for(const l of rows(v.connections,'surface links',n)){
   plain(l,['surfaceNodeId','frameNodeId','source'],'surface connection');text(l.source,'connection source',4000);const i=local.get(l.surfaceNodeId),j=byFrame.get(l.frameNodeId);
   if(i===undefined||j===undefined||links.has(i)||frameLinks.has(j)||!coincident(pos[i],fn[j].position))surfaceFail('Invalid or duplicate surface link',v,l.surfaceNodeId,l.frameNodeId);
   if(axes.some((d,k)=>fn[j].restraints[d]!==a.nodes[i].fixed[k]))surfaceFail('Inconsistent shared supports',v,l.surfaceNodeId,l.frameNodeId);links.set(i,j);frameLinks.add(j);
  }
  if(!links.size)surfaceFail('Explicit surface frame connections required',v);
  for(let i=0;i<n;i++){
   const j=links.get(i);for(let k=0;k<fn.length;k++)if(coincident(pos[i],fn[k].position)&&j!==k)surfaceFail('Coincident frame node not explicitly linked',v,a.nodes[i].id,fn[k].id);
   for(const prior of seen)if(coincident(pos[i],prior.pos)&&(j===undefined||j!==prior.j))fail('Coincident surfaces require same explicit frame node');
   seen.push({pos:pos[i],j});
   for(let k=0;k<dim;k++)if(j!==undefined)map.push(6*j+axes[k]);else{map.push(dofs.length);dofs.push({pos:pos[i],d:axes[k],sign:sign[k]});fixed.push(a.nodes[i].fixed[k]);}
  }
  // Conservative reject same-plane overlapping surface bounding boxes; no clipping or inferred ties.
  const plane=isPlate?2:1-a.axis,along=isPlate?[0,1]:[a.axis,2],bounds=along.map(d=>[Math.min(...pos.map(x=>x[d])),Math.max(...pos.map(x=>x[d]))]);
  for(const prior of parts)if(prior.plane===plane&&Math.abs(prior.coordinate-pos[0][plane])<=tol&&bounds.every((b,i)=>Math.min(b[1],prior.bounds[i][1])-Math.max(b[0],prior.bounds[i][0])>tol))fail('Overlapping coplanar surface bounds');
  parts.push({id:sid,objectId,type,a,map,sign,dim,pos,links,plane,coordinate:pos[0][plane],bounds,connections:v.connections});
 }
 const plates=rows(m.plates,'plates',30),walls=rows(m.walls,'walls',60);if(!plates.length||!walls.length)fail('Plate and wall components required');
 plates.forEach(v=>addSurface(v,'plate'));walls.forEach(v=>addSurface(v,'wall'));
 const nd=dofs.length;if(nd>(skyline?SKYLINE_LIMITS.dofs:COUPLED_STATIC_DOF_LIMIT))fail('Coupled DOF limit exceeded');
 const K=skyline?new StaticSparseMatrix(nd,f.K):Array.from({length:nd},()=>new Float64Array(nd)),F=new Float64Array(nd);
 if(!skyline)for(let i=0;i<f.ndof;i++)K[i].set(f.K[i]);
 for(const l of f.model.loadCases[0].nodalLoads)F.set([...l.forces,...l.moments],f.index.get(l.nodeId));
 for(const v of parts){const {a,map,dim,sign}=v;for(let i=0;i<a.nd;i++){
  const si=v.links.has(Math.floor(i/dim))?sign[i%dim]:1;F[map[i]]+=si*a.F[i];
  for(let j=0;j<a.nd;j++){const sj=v.links.has(Math.floor(j/dim))?sign[j%dim]:1;addEntry(K,map[i],map[j],si*sj*a.K[i][j]);}
 }}
 const S=skyline?new StaticSparseMatrix(nd,K):K.map(r=>Float64Array.from(r)),feet=rows(m.footings,'footings',fn.length).map(v=>{
  plain(v,['id','objectId','nodeId','centerM','lengthM','widthM','subgradeModulusNPerM3','source'],'footing');const j=byFrame.get(v.nodeId);
  if(j===undefined||!fn[j].restraints.every(Boolean))fail('Footing requires initially fixed frame node');
  ids.push(id(v.id));objects.push(id(v.objectId));text(v.source,'footing source',4000);
  if(!Array.isArray(v.centerM)||v.centerM.length!==3)fail('Footing XYZ required');
  const c=v.centerM.map(x=>finite(x,'center',-1e5,1e5)),L=finite(v.lengthM,'length',.01,100),B=finite(v.widthM,'width',.01,100),k=finite(v.subgradeModulusNPerM3,'soil modulus',1e3,1e12),[dx,dy,dz]=c.map((x,i)=>x-fn[j].position[i]);
  if(Math.abs(dz)>tol||Math.abs(dx)>L/2||Math.abs(dy)>B/2)fail('Footing node outside footprint');
  return {...v,c,L,B,k,d:[6*j+2,6*j+3,6*j+4],H:[[1,dy,-dx],[0,1,0],[0,0,1]],D:[k*L*B,k*L*B**3/12,k*L*B*L**2/12]};
 });unique(ids,'component IDs');unique(objects,'component object IDs');unique(feet.map(v=>v.nodeId),'footing support');
 for(let i=0;i<feet.length;i++)for(let j=0;j<i;j++){const a=feet[i],b=feet[j];if(Math.abs(a.c[0]-b.c[0])<(a.L+b.L)/2&&Math.abs(a.c[1]-b.c[1])<(a.B+b.B)/2)fail('Overlapping footings');}
 for(const v of feet)for(let i=0;i<3;i++){
  fixed[v.d[i]]=false;
  for(let j=0;j<3;j++)addEntry(S,v.d[i],v.d[j],v.D.reduce((s,d,h)=>s+v.H[h][i]*d*v.H[h][j],0));
 }
 const free=fixed.flatMap((v,i)=>v?[]:[i]),A=skyline?null:free.map(i=>free.map(j=>S[i][j])),u=new Float64Array(nd);if(!free.length)fail('No free DOFs');
 if(motionMode)u.set(f.prescribed);
 return {p,m,sha,f,fn,parts,plates,walls,feet,nd,dofs,fixed,K,F,S,free,A,u};
}
export async function solveMultiSurfaceFrame(raw){return solveMultiSurfaceFrameInternal(raw,false);}
/** Explicit fixed-base kinematic candidate, not soil-structure interaction. Prescribed frame DOFs are source/model-bound; no automatic settlement mapping. */
export async function solveMultiSurfaceFramePrescribedMotion(raw){return solveMultiSurfaceFrameInternal(raw,true);}
/** Explicit opt-in dense static contact candidate; not a modal/combination input. */
export async function solveMultiSurfaceFrameUnilateral(raw){return solveMultiSurfaceFrameInternal(raw,false,true);}
async function solveMultiSurfaceFrameInternal(raw,motionMode,unilateral=false){
 const {p,m,sha,f,fn,parts,plates,walls,feet,nd,dofs,fixed,K,F,S,free,A,u}=await assembleMultiSurfaceFrame(raw,motionMode,
   motionMode?assembleFrame3DSystem:assembleCoupledStaticFrame);
 if(unilateral&&(!feet.length||S instanceof StaticSparseMatrix))fail('Unilateral multi-surface review requires explicit footings and dense solver');
 const skyline=S instanceof StaticSparseMatrix?factorStaticSkyline(S,free):null;
 const solve=skyline?skyline.solve:rhs=>solvePositiveDefinite(A,rhs);
 const update=rhs=>solve(rhs).forEach((v,i)=>u[free[i]]+=v);
 update(free.map(i=>F[i]-(motionMode?dot(S[i],u):0)));
 const residual=()=>mul(S,u).map((v,i)=>v-F[i]);
 const absAction=i=>skyline?S.absoluteAction(i,u,Math.abs(F[i])):S[i].reduce((s,x,j)=>s+Math.abs(x*u[j]),Math.abs(F[i]));
 const backward=R=>Math.max(...free.map(i=>Math.abs(R[i])/Math.max(1e-30,absAction(i))));
 let R=residual();for(let i=0;i<4&&backward(R)>tol;i++){update(free.map(j=>-R[j]));R=residual();}
 const contactSolve=unilateral?solveUnilateralEquilibrium(K,F,free,feet.map(v=>({...v,dofs:v.d})),u):null;
 if(contactSolve)R=contactSolve.residual;
 const soil=new Float64Array(nd);let soilEnergy=0;
 const footings=feet.map(v=>{const q=v.d.map(i=>u[i]),c=v.H.map(r=>dot(r,q)),pressurePa=[-1,1].flatMap(x=>[-1,1].map(y=>-v.k*(c[0]+c[1]*y*v.B/2-c[2]*x*v.L/2)));
  if(!unilateral&&pressurePa.some(x=>x<0||!Number.isFinite(x)))fail('Full footing contact not demonstrated');
  const independent=evaluateUnilateralFooting(v.L,v.B,v.k,c),centerReaction=unilateral?independent.internal.map(x=>-x):v.D.map((x,i)=>-x*c[i]);
  if(!unilateral&&centerReaction.some((x,i)=>Math.abs(x+independent.internal[i])>tol*Math.max(1,Math.abs(x))))fail('Footing integration mismatch');
  const nodeReaction=v.H[0].map((_,i)=>v.H.reduce((s,r,j)=>s+r[i]*centerReaction[j],0));nodeReaction.forEach((x,i)=>soil[v.d[i]]=x);soilEnergy+=-.5*dot(c,centerReaction);
  return {id:v.id,objectId:v.objectId,nodeId:v.nodeId,centerM:v.c,centerDisplacement:c,centerReaction,nodeReaction,pressurePa:unilateral?independent.cornerPressurePa:pressurePa,...(unilateral?{contactStatus:independent.contactStatus,contactAreaM2:independent.contactAreaM2,contactPolygonM:independent.contactPolygonM}: {})};});
 const reaction=R.map((x,i)=>(fixed[i]?x:0)+soil[i]),forces=[0,0,0],moments=[0,0,0],fs=[0,0,0],ms=[0,0,0];
 for(let i=0;i<nd;i++)for(const v of [F[i],reaction[i]]){const {pos:[x,y,z],d,sign}=dofs[i],q=v*sign;
  if(d<3){forces[d]+=q;fs[d]+=Math.abs(q);const a=[0,0,0];a[d]=q;const c=[y*a[2]-z*a[1],z*a[0]-x*a[2],x*a[1]-y*a[0]];c.forEach((x,j)=>{moments[j]+=x;ms[j]+=Math.abs(x);});}else{moments[d-3]+=q;ms[d-3]+=Math.abs(q);}}
 // For near-null motion only, account for floating-point cancellation using an explicit machine-roundoff scale, not a changed engineering tolerance.
 const roundoffF=[0,0,0],roundoffM=[0,0,0];let roundoffEnergy=0;
 if(motionMode)for(let i=0;i<nd;i++){const v=S[i].reduce((s,k,j)=>s+Math.abs(k*u[j]),Math.abs(F[i]))*64*Number.EPSILON/tol,{pos:[x,y,z],d}=dofs[i];roundoffEnergy+=v*Math.abs(u[i]);if(d<3){roundoffF[d]+=v;const a=[0,0,0];a[d]=v;[Math.abs(y*a[2])+Math.abs(z*a[1]),Math.abs(z*a[0])+Math.abs(x*a[2]),Math.abs(x*a[1])+Math.abs(y*a[0])].forEach((q,j)=>roundoffM[j]+=q);}else roundoffM[d-3]+=v;}
 const relative=(v,s,roundoff)=>Math.max(...v.map(Math.abs))/Math.max(1e-30,...s,...roundoff),structuralEnergy=.5*dot(u,mul(K,u)),loadWork=dot(F,u),supportWork=motionMode?R.reduce((s,x,i)=>s+(fixed[i]?x*u[i]:0),0):0,work=loadWork+supportWork,execution={freeDofs:free.length,freeBackwardError:contactSolve?contactSolve.backward:backward(R),forceResidual:relative(forces,fs,roundoffF),momentResidual:relative(moments,ms,roundoffM),energyResidual:Math.abs(2*(structuralEnergy+soilEnergy)-work)/Math.max(1e-30,2*Math.abs(structuralEnergy+soilEnergy)+Math.abs(work),roundoffEnergy),structuralEnergyJ:structuralEnergy,soilEnergyJ:soilEnergy,externalWorkJ:work,globalForceErrorN:forces,globalMomentErrorNm:moments};
 if(skyline)execution.staticSolver=skyline.stats;
 if(contactSolve)execution.contactIterations=contactSolve.iterations;
 if(motionMode)Object.assign(execution,{appliedLoadWorkJ:loadWork,prescribedSupportWorkJ:supportWork,roundoffForceScaleN:roundoffF,roundoffMomentScaleNm:roundoffM,roundoffEnergyScaleJ:roundoffEnergy});
 if(![...u,...R,execution.freeBackwardError,execution.forceResidual,execution.momentResidual,execution.energyResidual].every(Number.isFinite)||Math.max(execution.freeBackwardError,execution.forceResidual,execution.momentResidual,execution.energyResidual)>tol)fail('Global equilibrium or energy failed');
 const surfaces=parts.map(v=>{const {a,map,dim,sign}=v,q=map.map((j,i)=>u[j]*(v.links.has(Math.floor(i/dim))?sign[i%dim]:1)),r=mul(a.K,q).map((x,i)=>x-a.F[i]);return {id:v.id,objectId:v.objectId,type:v.type,connections:v.connections,nodes:a.nodes.map((n,i)=>({id:n.id,position:v.pos[i],localDisplacement:q.slice(dim*i,dim*i+dim),localResidual:r.slice(dim*i,dim*i+dim),localAppliedLoad:Array.from(a.F.slice(dim*i,dim*i+dim)),globalDofIndices:map.slice(dim*i,dim*i+dim)})),elements:a.elements.map(e=>{const ue=e.dof.map(i=>q[i]);if(v.type==='wall'){const strain=e.B.map(row=>dot(row,ue));return {id:e.id,nodeIds:e.nodeIds,strain,stress:e.D.map(row=>dot(row,strain))};}const {B,g,w}=a.matrix(e,0,0),cur=B.map(row=>dot(row,ue));return {id:e.id,nodeIds:e.ids.map(i=>a.nodes[i].id),centerDeflectionM:dot(w,ue),bendingMomentPerWidthNmPerM:a.Db.map(row=>dot(row,cur)),transverseShearPerWidthNPerM:g.map(row=>a.S*dot(row,ue))};})};});
 const result={format:'tensorarchitect-multi-surface-frame-result',schemaVersion:1,status:unilateral?'candidate-static-unilateral-equilibrium':motionMode?'candidate-static-prescribed-support':footings.length?'candidate-static-full-contact':'candidate-static-fixed-base',modelSHA256:sha,sourceModelSHA256:p.expectedSourceModelSHA256,sourceRevision:p.expectedSourceRevision,caseId:f.model.loadCases[0].id,scope:{frameNodes:fn.length,frameMembers:f.prepared.length,plateComponents:plates.length,wallComponents:walls.length,footings:feet.length,loadCases:1},frameNodes:fn.map((n,i)=>({id:n.id,position:n.position,displacement:Array.from(u.slice(6*i,6*i+6)),reaction:reaction.slice(6*i,6*i+6),assembledLoad:Array.from(F.slice(6*i,6*i+6))})),frameMembers:f.prepared.map(e=>({id:e.member.id,objectId:e.member.objectId,from:e.member.from,to:e.member.to,localAxes:e.axes,localEndForces:e.k.map(row=>dot(row,e.T.map(t=>dot(t,e.dofs.map(i=>u[i])))))})),surfaces,footings,execution,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit one nodal static case, unique frame object per member, stable frame, horizontal bending only and vertical membrane only. Nonmatching intersections and connections not inferred; no plate in-plane or wall bending.',unilateral?'Compression-only rigid Winkler contact; horizontal/torsional restraints retained. No soil yielding, bearing capacity, geotechnical design, signed combinations, modal or response spectrum use.':'Conservative overlapping coplanar bounding-box rejection; no full geometric intersection audit. Full contact linear Winkler only; no geotechnical or foundation design.','No mass, seismic, stability, load combinations, material design, CAD or construction approval.']};
 if(motionMode){result.prescribedSupports=fn.filter(n=>n.prescribed.some(x=>x!==0)).map(n=>({nodeId:n.id,displacementM:n.prescribed.slice(0,3),rotationRad:n.prescribed.slice(3)}));result.limitations.push('Explicit fixed-base kinematic sensitivity only; prescribed motion is not an inferred settlement load, not a Winkler displacement increment, and not a coupled geotechnical prediction.');}
 return result;
}
