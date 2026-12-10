/** Shared-DOF horizontal plate / stable 3D frame static assembly, explicit SI. */
import {assembleMeshMindlinPlate} from './mesh-mindlin-plate.js';
import {assembleRectangularWallMembrane} from './rectangular-wall-membrane.js';
import {assembleFrame3DSystem} from '../structural-frame3d.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
import {checkJSON,plain,text,rows,finite,unique} from '../production-data.js';
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const fail=m=>{throw new RangeError(m)};
export function solvePlateFrameCoupling(input){return solveAssembled(assembleCoupled(input));}
/** Separate professional kernel contract; the existing two-part API is unchanged. */
export function solveWallPlateFrameCoupling(input){return solveAssembled(assembleWallPlateFrameSystem(input));}
/** Professional in-memory stiffness and shared-coordinate map, also used by modal assembly. */
export function assembleWallPlateFrameSystem(input){
 checkJSON(input);const p=plain(input,['format','schemaVersion','frame','plate','elevationM','elevationSource','connections','wall','wallConnections'],'wall plate frame coupling');
 if(p.format!=='tensorarchitect-wall-plate-frame-coupling'||p.schemaVersion!==1)fail('Unsupported wall plate frame coupling format');
 const {wall,wallConnections,...base}=p;
 return assembleCoupled({...base,format:'tensorarchitect-plate-frame-coupling'},{wall,wallConnections});
}
function assembleCoupled(input,wallInput=null){
 checkJSON(input);
 const p=plain(input,['format','schemaVersion','frame','plate','elevationM','elevationSource','connections'],'coupling');
 if(p.format!=='tensorarchitect-plate-frame-coupling'||p.schemaVersion!==1)fail('Unsupported coupling format');
 const z=finite(p.elevationM,'elevationM',-1e5,1e5), elevationSource=text(p.elevationSource,'elevationSource',4000);
 const f=assembleFrame3DSystem(p.frame),b=assembleMeshMindlinPlate(p.plate);
 if(f.model.loadCases.length!==1||f.model.combinations.length||f.model.loadCases[0].memberLoads.length||f.model.loadCases[0].gravity||f.prescribed.some(v=>v!==0)||b.k!==0)fail('Only one explicit nodal load case, zero prescribed displacements and zero plate foundation supported');
 const fn=new Map(f.model.nodes.map((n,i)=>[n.id,i])),bn=new Map(b.nodes.map((n,i)=>[n.id,i]));
 const links=rows(p.connections,'connections',Math.min(f.model.nodes.length,b.nodes.length)).map(v=>{
  plain(v,['plateNodeId','frameNodeId','source'],'connection');
  const i=bn.get(v.plateNodeId),j=fn.get(v.frameNodeId);
  if(i===undefined||j===undefined)fail('Unknown connection node');
  const n=b.nodes[i],m=f.model.nodes[j],a=m.position;
  if(Math.hypot(a[0]-n.xM,a[1]-n.yM,a[2]-z)>1e-8)fail('Connection coordinates differ');
  if([2,4,3].some((d,k)=>m.restraints[d]!==n.fixed[k]))fail('Inconsistent shared support');
  return {plateNodeId:n.id,frameNodeId:m.id,source:text(v.source,'connection source',4000),i,j};
 });
 if(!links.length)fail('Explicit shared nodes required');
 unique(links.map(v=>v.i),'plate connections');unique(links.map(v=>v.j),'frame connections');
 const byPlate=new Map(links.map(v=>[v.i,v.j]));
 for(let i=0;i<b.nodes.length;i++)for(let j=0;j<f.model.nodes.length;j++){
  const n=b.nodes[i],a=f.model.nodes[j].position;
  if(Math.hypot(a[0]-n.xM,a[1]-n.yM,a[2]-z)<=1e-8&&byPlate.get(i)!==j)fail('Coincident unconnected or ambiguous node');
 }
 let nd=f.ndof;
 const map=[],sign=[],fixed=Array.from({length:f.ndof},(_,i)=>f.model.nodes[Math.floor(i/6)].restraints[i%6]);
 for(let i=0;i<b.nodes.length;i++){
  // Existing plate w is positive DOWN. For horizontal global XY, w=-uz, beta_x=ry, beta_y=-rx.
  // Apply the same diagonal transformation to stiffness, loads and generalized residuals (virtual work).
  if(byPlate.has(i)){const j=6*byPlate.get(i);map.push(j+2,j+4,j+3);sign.push(-1,1,-1);}
  else for(let d=0;d<3;d++){map.push(nd++);sign.push(1);fixed.push(b.nodes[i].fixed[d]);}
 }
 const wall=wallInput?assembleRectangularWallMembrane(wallInput.wall):null,wm=[],wl=[],wallByNode=new Map(),wallByFrame=new Map();
 if(wall){
  const wi=new Map(wall.nodes.map((n,i)=>[n.id,i]));
  for(const v of rows(wallInput.wallConnections,'wall connections',Math.min(wall.nodes.length,f.model.nodes.length))){
   plain(v,['wallNodeId','frameNodeId','source'],'wall connection');const i=wi.get(v.wallNodeId),j=fn.get(v.frameNodeId);
   if(i===undefined||j===undefined)fail('Unknown wall connection node');
   const n=wall.nodes[i],m=f.model.nodes[j];
   if(Math.hypot(...n.position.map((x,k)=>x-m.position[k]))>1e-8)fail('Wall connection coordinates differ');
   if([wall.axis,2].some((d,k)=>m.restraints[d]!==n.fixed[k]))fail('Inconsistent wall shared support');
   if(wallByNode.has(i)||wallByFrame.has(j))fail('Duplicate wall connection');
   wallByNode.set(i,j);wallByFrame.set(j,i);wl.push({wallNodeId:n.id,frameNodeId:m.id,source:text(v.source,'wall connection source',4000),i,j});
  }
  if(!wl.length)fail('Explicit wall shared nodes required');
  for(let i=0;i<wall.nodes.length;i++){
   const n=wall.nodes[i];for(let j=0;j<f.model.nodes.length;j++)if(Math.hypot(...n.position.map((x,k)=>x-f.model.nodes[j].position[k]))<=1e-8&&wallByNode.get(i)!==j)fail('Coincident unconnected or ambiguous wall frame node');
   for(let j=0;j<b.nodes.length;j++)if(Math.hypot(n.position[0]-b.nodes[j].xM,n.position[1]-b.nodes[j].yM,n.position[2]-z)<=1e-8&&(!wallByNode.has(i)||wallByNode.get(i)!==byPlate.get(j)))fail('Coincident wall and plate nodes require the same explicit frame node');
   if(wallByNode.has(i)){const j=6*wallByNode.get(i);wm.push(j+wall.axis,j+2);}
   else for(let d=0;d<2;d++){wm.push(nd++);fixed.push(n.fixed[d]);}
  }
 }
 if(nd>650)fail('Coupled DOF limit exceeded');
 const K=Array.from({length:nd},()=>new Float64Array(nd)),F=new Float64Array(nd),Ff=new Float64Array(f.ndof);
 for(const l of f.model.loadCases[0].nodalLoads){const i=f.index.get(l.nodeId);Ff.set([...l.forces,...l.moments],i);}
 for(let i=0;i<f.ndof;i++){K[i].set(f.K[i]);F[i]=Ff[i];}
 for(let i=0;i<b.nd;i++){F[map[i]]+=sign[i]*b.F[i];for(let j=0;j<b.nd;j++)K[map[i]][map[j]]+=sign[i]*sign[j]*b.K[i][j];}
 if(wall)for(let i=0;i<wall.nd;i++){F[wm[i]]+=wall.F[i];for(let j=0;j<wall.nd;j++)K[wm[i]][wm[j]]+=wall.K[i][j];}
 const free=Array.from({length:nd},(_,i)=>i).filter(i=>!fixed[i]);
 if(!free.length)fail('No coupled free DOFs');
 return {z,elevationSource,f,b,links,byPlate,map,sign,fixed,wall,wm,wl,wallByNode,wallByFrame,nd,K,F,Ff,free};
}
function solveAssembled({z,elevationSource,f,b,links,byPlate,map,sign,fixed,wall,wm,wl,wallByNode,wallByFrame,nd,K,F,Ff,free}){
 const Kff=free.map(i=>free.map(j=>K[i][j])),solution=solvePositiveDefinite(Kff,free.map(i=>F[i]));
 const u=new Float64Array(nd);free.forEach((v,i)=>u[v]=solution[i]);
 // Refine the actual residual, not the tolerance. Unloaded, almost zero-motion
 // rows can have large componentwise relative error from Cholesky roundoff.
 const residual=()=>K.map((row,i)=>dot(row,u)-F[i]);
 const backwardError=R=>Math.max(...free.map(i=>Math.abs(R[i])/Math.max(1e-30,K[i].reduce((s,x,j)=>s+Math.abs(x*u[j]),Math.abs(F[i])))));
 let R=residual(),refinements=0;
 for(;wall&&refinements<4&&backwardError(R)>1e-8;refinements++){
  const correction=solvePositiveDefinite(Kff,free.map(i=>-R[i]));free.forEach((v,i)=>u[v]+=correction[i]);R=residual();
 }
 const uf=u.slice(0,f.ndof),ub=map.map((j,i)=>sign[i]*u[j]);
 const rf=f.K.map((row,i)=>dot(row,uf)-Ff[i]),rb=b.K.map((row,i)=>dot(row,ub)-b.F[i]);
 const uw=wm.map(j=>u[j]),rw=wall?wall.K.map((row,i)=>dot(row,uw)-wall.F[i]):[];
 const backward=backwardError(R);
 const force=[0,0,0],moment=[0,0,0],forceScale=[0,0,0],momentScale=[0,0,0];
 function accumulate(pos,loads,reactions){for(const v of [loads,reactions]){
  const m=cross(pos,v.slice(0,3));for(let d=0;d<3;d++){force[d]+=v[d];forceScale[d]+=Math.abs(v[d]);moment[d]+=m[d]+v[d+3];momentScale[d]+=Math.abs(m[d])+Math.abs(v[d+3]);}
 }}
 const frames=f.model.nodes.map((n,i)=>{
  const j=6*i,reaction=Array.from({length:6},(_,d)=>fixed[j+d]?R[j+d]:0);
  accumulate(n.position,Array.from(Ff.slice(j,j+6)),reaction);
  return {id:n.id,position:n.position,displacement:Array.from(uf.slice(j,j+3)),rotation:Array.from(uf.slice(j+3,j+6)),reaction};
 });
 const plates=b.nodes.map((n,i)=>{
  const j=3*i,linked=byPlate.has(i),reaction=[0,1,2].map(d=>!linked&&fixed[map[j+d]]?R[map[j+d]]:0);
  const globalReactionInPlateDofs=[-reaction[0],reaction[1],-reaction[2]];
  accumulate([n.xM,n.yM,z],[0,0,-b.F[j],0,0,0],[0,0,globalReactionInPlateDofs[0],globalReactionInPlateDofs[2],globalReactionInPlateDofs[1],0]);
  return {id:n.id,position:[n.xM,n.yM,z],deflectionM:ub[j],slopeRotationRad:ub.slice(j+1,j+3),reaction,globalUzM:-ub[j],globalRotationXYRad:[-ub[j+2],ub[j+1]],globalReactionInPlateDofs};
 });
 const wallNodes=wall?wall.nodes.map((n,i)=>{
  const j=2*i,linked=wallByNode.has(i),reaction=[0,1].map(d=>!linked&&fixed[wm[j+d]]?R[wm[j+d]]:0);
  const global=v=>{const a=[0,0,0];a[wall.axis]=v[0];a[2]=v[1];return a;};
  accumulate(n.position,[...global(n.force),0,0,0],[...global(reaction),0,0,0]);
  return {id:n.id,position:n.position,xy:n.xy,localDisplacementM:uw.slice(j,j+2),globalDisplacementM:global(uw.slice(j,j+2)).map((v,d)=>d===wall.axis||d===2?v:null),localReactionN:reaction,globalReactionN:global(reaction),forceN:n.force,fixed:n.fixed,loadSource:n.loadSource,supportSource:n.supportSource};
 }):[];
 const relative=(v,s)=>Math.max(...v.map(Math.abs))/Math.max(1e-30,...s);
 const forceResidual=relative(force,forceScale),momentResidual=relative(moment,momentScale);
 const frameEnergy=.5*dot(uf,f.K.map(row=>dot(row,uf))),plateEnergy=.5*dot(ub,b.K.map(row=>dot(row,ub))),work=dot(F,u);
 const wallEnergy=wall ? .5*dot(uw,wall.K.map(row=>dot(row,uw))):0;
 const energyResidual=Math.abs(2*(frameEnergy+plateEnergy+wallEnergy)-work)/Math.max(1e-30,Math.abs(2*(frameEnergy+plateEnergy+wallEnergy))+Math.abs(work));
 if(![...u,...R,...rf,...rb,...rw,frameEnergy,plateEnergy,wallEnergy,backward,forceResidual,momentResidual,energyResidual].every(Number.isFinite)||Math.max(backward,forceResidual,momentResidual,energyResidual)>1e-8)fail('Coupled equilibrium or energy verification failed');
 const result={format:'tensorarchitect-plate-frame-coupling-result',schemaVersion:1,elevationM:z,elevationSource,frameSourceModelHash:f.model.sourceModelHash,frameBasis:f.model.basis,plateSources:b.sources,
 signConvention:{global:'Right-handed XYZ, +Z up; frame displacement [ux,uy,uz], rotation [rx,ry,rz], reaction [Fx,Fy,Fz,Mx,My,Mz].',platePressure:'pressurePa > 0 acts in global -Z; pressurePa < 0 acts in +Z; same as independent mesh plate.',plateLocal:'deflectionM=w positive down; slopeRotationRad=[beta_x,beta_y] (positive with dw/dx,dw/dy in rigid limit). Shared local DOFs=[-uz,ry,-rx].',plateLocalReaction:'reaction=[Qw,Qbeta_x,Qbeta_y] conjugate to plate local DOFs; positive Qw acts downward. Shared support reactions are allocated once, to frameNodes.',plateGlobal:'globalUzM=-w; globalRotationXYRad=[-beta_y,beta_x]; globalReactionInPlateDofs=[Fz,My,Mx]=[-Qw,Qbeta_x,-Qbeta_y].',interfaceResidual:'Member residual K*u-F, transformed to [Fz,My,Mx] for each side; free shared components cancel; at shared restraints their sum is the support reaction.',plateResultants:'Local plate convention unchanged: [Mx,My,Mxy]=Db*[d(beta_x)/dx,d(beta_y)/dy,d(beta_x)/dy+d(beta_y)/dx]; [Qx,Qy]=S*MITC(grad(w)-beta). These are local generalized stress resultants, not global nodal moments.',frameMember:'Local right-handed axes (x from I to J); localEndForces=[FxI,FyI,FzI,MxI,MyI,MzI,FxJ,FyJ,FzJ,MxJ,MyJ,MzJ], nodal end actions k_local*u_local; axial tension has FxI<0,FxJ>0 without member loading.'},frameNodes:frames,plateNodes:plates,
 connections:links.map(({i,j,...v})=>({...v,plateResidualInGlobalDofs:[-rb[3*i],rb[3*i+1],-rb[3*i+2]],frameResidualInGlobalDofs:[rf[6*j+2],rf[6*j+4],rf[6*j+3]],globalDofOrder:['uz','ry','rx']})),
 frameMembers:f.prepared.map(e=>({id:e.member.id,objectId:e.member.objectId,localAxes:e.axes,localEndForces:e.k.map(row=>dot(row,e.T.map(t=>dot(t,e.dofs.map(i=>uf[i])))))})),
 plateElements:b.elements.map(e=>{const ue=e.dof.map(i=>ub[i]),{B,g,w}=b.matrix(e,0,0),cur=B.map(x=>dot(x,ue));return {id:e.id,nodeIds:e.ids.map(i=>b.nodes[i].id),source:e.source,areaM2:e.areaM2,pressurePa:e.pressurePa,centerDeflectionM:dot(w,ue),centerGlobalUzM:-dot(w,ue),bendingMomentPerWidthNmPerM:b.Db.map(x=>dot(x,cur)),transverseShearPerWidthNPerM:g.map(x=>b.S*dot(x,ue))}}),
 execution:{freeDofs:free.length,maxFreeBackwardError:backward,forceResidual,momentResidual,energyResidual,frameEnergyJ:frameEnergy,plateEnergyJ:plateEnergy,externalWorkJ:work},engineeringApproved:false,readyForConstruction:false,
 limitations:['Horizontal plate bending only; no in-plane membrane, wall, drilling, offset or distributed frame loads. Frame must be stable before coupling.','Explicit coincident shared nodes and matching restraints; no automatic BIM inference, dynamic analysis, foundation, combinations or design approval.']};
 if(wall){
  const plateByFrame=new Map(links.map(v=>[v.j,v.i]));
  result.format='tensorarchitect-wall-plate-frame-coupling-result';
  result.wallSources=wall.sources;result.wallParameters=wall.parameters;result.wallStressOrder=['sigmaU','sigmaV','tauUV'];result.wallStrainOrder=['epsilonU','epsilonV','engineeringGammaUV'];result.wallAxes={U:wall.axis===0?[1,0,0]:[0,1,0],V:[0,0,1],originM:wall.origin};
  result.wallNodes=wallNodes;result.wallElements=wall.elements.map(e=>{const strain=e.B.map(row=>dot(row,e.dof.map(i=>uw[i]))),stress=e.D.map(row=>dot(row,strain));return {id:e.id,nodeIds:e.nodeIds,areaM2:e.areaM2,volumeM3:e.volumeM3,strain,stress};});
  result.wallConnections=wl.map(({i,j,...v})=>({...v,globalDofOrder:[wall.axis===0?'ux':'uy','uz'],wallResidualN:rw.slice(2*i,2*i+2),frameResidualN:[rf[6*j+wall.axis],rf[6*j+2]],plateResidualN:[0,plateByFrame.has(j)?-rb[3*plateByFrame.get(j)]:0]}));
  result.connections=result.connections.map((v,k)=>({...v,wallResidualInGlobalDofs:[wallByFrame.has(links[k].j)?rw[2*wallByFrame.get(links[k].j)+1]:0,0,0]}));
  result.signConvention.wall='U along specified positive horizontal global axis; V=+Z. In-plane translations and forces are positive along U,V; tensile sigmaU/sigmaV positive; engineering gammaUV and tauUV positive together. Out-of-plane displacement is null in globalDisplacementM; wall rotations are absent, not zero restraints.';
  result.signConvention.interfaceResidual='For each shared component sum plate, wall and frame residual contributions: zero at free shared DOFs; at fixed DOFs the sum is the support reaction, recorded once on frameNodes.';
  result.execution.wallEnergyJ=wallEnergy;result.execution.iterativeRefinementSteps=refinements;
  result.limitations=['Single axis-aligned vertical CST membrane, solid rectangle or explicit strictly interior grid-aligned rectangular openings, no wall bending or out-of-plane stiffness; horizontal Mindlin plate bending, no plate membrane. Stable frame independently.','Wall/plate share DOFs through explicit coincident frame nodes only; nonmatching edges or member interiors not tied, no rigid offsets or automatic geometry inference.','One explicit static nodal/pressure load case, zero prescribed displacement, no foundation, dynamics, stability, design or construction approval.'];
  if(!result.wallElements.every(e=>[...e.strain,...e.stress].every(Number.isFinite)))fail('Nonfinite wall result');
 }
 return result;
}
