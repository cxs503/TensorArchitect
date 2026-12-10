/** Linear unloaded modal analysis on the SAME explicit shared DOFs as static coupling. */
import {assembleWallPlateFrameSystem} from './plate-frame-coupling.js';
import {assembleMeshPlateDynamics,inverseEigen} from './mesh-plate-modal.js';
import {assembleFrameInertia,assembleWallMembraneInertia} from './component-inertia.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
import {checkJSON,plain,finite,text} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),mul=(A,v)=>A.map(r=>dot(r,v)),energy=(A,v)=>dot(v,mul(A,v));
const zeros=n=>Array.from({length:n},()=>new Float64Array(n));
export function assembleWallPlateFrameDynamics(input){
 checkJSON(input);const p=plain(input,['model','mass'],'coupled dynamics');
 const mass=plain(p.mass,['plate','wall','componentMassBasisSource'],'coupled mass');
 const basis=text(mass.componentMassBasisSource,'component mass basis source',4000),a=assembleWallPlateFrameSystem(p.model);
 const frame=assembleFrameInertia(p.model.frame),plate=assembleMeshPlateDynamics({model:p.model.plate,mass:mass.plate}),wall=assembleWallMembraneInertia({model:p.model.wall,mass:mass.wall});
 // The static assembler checks coordinates, support agreement and explicit links.
 // Inertia uses exactly its map and signs; no alternative proximity matching.
 const M=zeros(a.nd);
 for(let i=0;i<frame.ndof;i++)M[i].set(frame.M[i]);
 for(let i=0;i<plate.nd;i++)for(let j=0;j<plate.nd;j++)M[a.map[i]][a.map[j]]+=a.sign[i]*a.sign[j]*plate.M[i][j];
 for(let i=0;i<wall.nd;i++)for(let j=0;j<wall.nd;j++)M[a.wm[i]][a.wm[j]]+=wall.M[i][j];
 const componentMassKg={frame:frame.physicalMassKg,plate:plate.physicalMassKg,wall:wall.physicalMassKg};
 const expected=[0,1,2].map(d=>componentMassKg.frame+(d===2?componentMassKg.plate:0)+(d===wall.axis||d===2?componentMassKg.wall:0));
 const influence=[0,1,2].map(d=>{
  const v=new Float64Array(a.nd);for(let i=0;i<frame.ndof;i++)if(i%6===d)v[i]=1;
  if(d===2)for(let i=0;i<plate.nd;i+=3)v[a.map[i]]=-a.sign[i];
  for(let i=0;i<wall.nd;i+=2){if(d===wall.axis)v[a.wm[i]]=1;if(d===2)v[a.wm[i+1]]=1;}
  return v;
 });
 const directionalMassKg=influence.map(v=>energy(M,v)),massResidual=Math.max(...directionalMassKg.map((x,i)=>Math.abs(x/expected[i]-1)));
 if(!Number.isFinite(massResidual)||massResidual>1e-10)fail('Coupled directional mass verification failed');
 return {...a,M,influence,directionalMassKg,massResidual,componentMassKg,componentMassBasisSource:basis,frameInertia:frame,plateInertia:plate,wallInertia:wall};
}
export function solveWallPlateFrameModal(input){
 checkJSON(input);const p=plain(input,['format','schemaVersion','model','mass','modeCount'],'coupled modal');
 if(p.format!=='tensorarchitect-wall-plate-frame-modal'||p.schemaVersion!==1)fail('Unsupported coupled modal format');
 const a=assembleWallPlateFrameDynamics({model:p.model,mass:p.mass}),{free}=a;
 const count=finite(p.modeCount,'modeCount',1,Math.min(24,free.length));
 if(!Number.isInteger(count)||free.length>250)fail('Unsupported mode count or free DOF count');
 const reduce=A=>free.map(i=>Float64Array.from(free,j=>A[i][j])),K=reduce(a.K),M=reduce(a.M),eig=inverseEigen(K,M),vectors=[];
 const excitation=a.influence.map(v=>free.map(i=>dot(a.M[i],v)));
 // Effective mass summed over every free mode is b^T Mff^-1 b, not generally
 // the full physical mass: restrained coordinates and consistent mass matter.
 const projected=excitation.map(b=>dot(b,solvePositiveDefinite(M,b)));
 let residual=0,orthogonality=0;
 const modes=eig.pairs.slice(0,count).map((pair,i)=>{
  const lambda=1/pair.inverse,norm=Math.sqrt(energy(M,pair.v)),v=Array.from(pair.v,x=>x/norm);
  const pivot=v.reduce((j,x,k)=>Math.abs(x)>Math.abs(v[j])?k:j,0);if(v[pivot]<0)v.forEach((x,j)=>v[j]=-x);
  const kv=mul(K,v),mv=mul(M,v),rel=Math.hypot(...kv.map((x,j)=>x-lambda*mv[j]))/Math.max(Number.MIN_VALUE,Math.hypot(...kv)+lambda*Math.hypot(...mv));
  residual=Math.max(residual,rel);orthogonality=Math.max(orthogonality,Math.abs(dot(v,mv)-1),...vectors.map(x=>Math.abs(dot(x,mv))));vectors.push(v);
  const full=new Float64Array(a.nd);free.forEach((j,k)=>full[j]=v[k]);const frequencyHz=Math.sqrt(lambda)/(2*Math.PI),participation=excitation.map(b=>dot(v,b));
  const plates=a.b.nodes.map((n,j)=>{const [w,bx,by]=[0,1,2].map(d=>a.sign[3*j+d]*full[a.map[3*j+d]]);return {id:n.id,deflection:w,globalUz:-w,globalRotationXY:[-by,bx]};});
  const walls=a.wall.nodes.map((n,j)=>{const local=[full[a.wm[2*j]],full[a.wm[2*j+1]]],global=[null,null,local[1]];global[a.wall.axis]=local[0];return {id:n.id,localDisplacement:local,globalDisplacement:global};});
  return {mode:i+1,eigenvaluePerS2:lambda,frequencyHz,periodS:1/frequencyHz,generalizedMass:dot(v,mv),relativeResidual:rel,participationXYZ:participation,effectiveMassKgXYZ:participation.map(x=>x*x),frameNodes:a.f.model.nodes.map((n,j)=>({id:n.id,displacement:Array.from(full.slice(6*j,6*j+3)),rotation:Array.from(full.slice(6*j+3,6*j+6))})),plateNodes:plates,wallNodes:walls};
 });
 const cumulative=[0,1,2].map(d=>modes.reduce((s,m)=>s+m.effectiveMassKgXYZ[d],0));
 const complete=count===free.length,err=Math.max(...projected.map((x,i)=>Math.abs(cumulative[i]-x)/Math.max(a.directionalMassKg[i],Number.MIN_VALUE)));
 if(![residual,orthogonality,...projected,...cumulative,err].every(Number.isFinite)||residual>1e-7||orthogonality>1e-8||projected.some((x,i)=>x<0||x>a.directionalMassKg[i]*(1+1e-8)||cumulative[i]>x+1e-8*a.directionalMassKg[i])||(complete&&err>1e-8))fail('Coupled modal residual, orthogonality or effective mass verification failed');
 return {format:'tensorarchitect-wall-plate-frame-modal-result',schemaVersion:1,frameBasis:a.f.model.basis,plateSources:a.b.sources,wallSources:a.wall.sources,elevationSource:a.elevationSource,connections:p.model.connections,wallConnections:p.model.wallConnections,mass:{componentMassKg:a.componentMassKg,componentMassBasisSource:a.componentMassBasisSource,plateDensityKgPerM3:a.plateInertia.densityKgPerM3,plateMassSource:a.plateInertia.massSource,wallDensityKgPerM3:a.wallInertia.densityKgPerM3,wallMassSource:a.wallInertia.massSource,frameMembers:a.frameInertia.members.map(({id,objectId,massKg,densityKgPerM3,materialSource,sectionSource})=>({id,objectId,massKg,densityKgPerM3,materialSource,sectionSource})),directionalMassKgXYZ:a.directionalMassKg,projectedFreeMassKgXYZ:projected,cumulativeEffectiveMassKgXYZ:cumulative,cumulativeDirectionalMassRatioXYZ:cumulative.map((x,i)=>x/a.directionalMassKg[i])},modes,execution:{freeDofs:free.length,completeModalBasis:complete,completeMassProjectionRelativeError:complete?err:null,massPartitionRelativeResidual:a.massResidual,maxRelativeResidual:residual,maxMassOrthogonalityError:orthogonality,sweeps:eig.sweeps,relativeOffDiagonal:eig.off},normalization:'phi^T M phi = 1, not response amplitude; frame and wall +Z up, plate local w positive down.',engineeringApproved:false,readyForConstruction:false,limitations:['Single explicit horizontal bending plate, single axis-aligned in-plane wall membrane and independently stable linear frame; no plate in-plane or wall out-of-plane mass/stiffness.','Component masses are additive model contributions, not BIM net mass; overlap, nonstructural mass and eccentricity are not inferred. Directional denominators include only represented inertia.','Unloaded, unprestressed, no foundation, response spectrum, seismic check or construction approval.']};
}
