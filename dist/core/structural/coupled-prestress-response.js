/** Small incremental response about a frozen frame axial initial-stress state.
 * Wall/plate remain elastic. This is not an updated-geometry nonlinear solve. */
import {assembleCoupledFrameInitialStress} from './coupled-frame-stability.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
import {checkJSON,plain,finite,text,rows,unique} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const triple=(x,label)=>{if(!Array.isArray(x)||x.length!==3)fail(label+' requires three components');return x.map(v=>finite(v,label));};
export function solveCoupledPrestressResponse(input){
 checkJSON(input);const p=plain(input,['format','schemaVersion','model','incrementSource','nodalLoads'],'coupled prestress response');
 if(p.format!=='tensorarchitect-coupled-prestress-response'||p.schemaVersion!==1)fail('Unsupported prestress response format');
 const incrementSource=text(p.incrementSource,'increment source',4000),a=assembleCoupledFrameInitialStress(p.model),{nd,free,K,G,f,b,wall,map,sign,wm,fixed}=a;
 const ids=new Map(f.model.nodes.map((n,i)=>[n.id,i])),dF=new Float64Array(nd);
 const loads=rows(p.nodalLoads,'incremental loads',f.model.nodes.length).map(l=>{
  plain(l,['nodeId','forcesN','momentsNm','source'],'incremental nodal load');
  if(!ids.has(l.nodeId))fail('Unknown incremental frame node');
  const forcesN=triple(l.forcesN,'incremental forces N'),momentsNm=triple(l.momentsNm,'incremental moments Nm');
  return {nodeId:l.nodeId,forcesN,momentsNm,source:text(l.source,'load source',4000)};
 });
 unique(loads.map(l=>l.nodeId),'incremental load nodes');
 for(const l of loads)dF.set([...l.forcesN,...l.momentsNm],6*ids.get(l.nodeId));
 if(!free.some(i=>dF[i]!==0))fail('Nonzero incremental load on free DOF required');
 const T=free.map(i=>free.map(j=>K[i][j]-G[i][j])),rhs=free.map(i=>dF[i]);
 const du=new Float64Array(nd);let sol;
 try{sol=solvePositiveDefinite(T,rhs);}catch(e){if(!(e instanceof RangeError))throw e;fail('Prestressed tangent not positive definite or ill-conditioned; no incremental result');}
 free.forEach((i,j)=>du[i]=sol[j]);
 const elastic=K.map(row=>dot(row,du)),geometric=G.map(row=>dot(row,du)),res=elastic.map((v,i)=>v-geometric[i]-dF[i]);
 const backward=()=>Math.max(...free.map(i=>Math.abs(res[i])/Math.max(1e-30,Math.abs(dF[i])+K[i].reduce((s,v,j)=>s+Math.abs(v*du[j])+Math.abs(G[i][j]*du[j]),0))));
 const e=dot(du,elastic),g=dot(du,geometric),w=dot(du,dF),err=Math.abs(e-g-w)/Math.max(1e-30,Math.abs(e)+Math.abs(g)+Math.abs(w)),be=backward();
 if(![...du,...res,e,g,w,err,be].every(Number.isFinite)||w<=0||Math.max(be,err)>1e-8)fail('Incremental equilibrium or tangent energy verification failed');
 return {format:'tensorarchitect-coupled-prestress-response-result',schemaVersion:1,status:'calculated',scope:'frozen-frame-axial-prestress-increment',incrementSource,nodalLoads:loads,referenceAxialForces:a.axial,referenceStaticExecution:a.reference.execution,frameBasis:f.model.basis,frameSourceModelHash:f.model.sourceModelHash,plateSources:b.sources,wallSources:wall.sources,connections:p.model.connections,wallConnections:p.model.wallConnections,
  frameNodes:f.model.nodes.map((n,i)=>({id:n.id,position:n.position,incrementalDisplacementM:Array.from(du.slice(6*i,6*i+3)),incrementalRotationRad:Array.from(du.slice(6*i+3,6*i+6)),incrementalTangentReaction:Array.from({length:6},(_,d)=>fixed[6*i+d]?res[6*i+d]:0)})),
  // Local reactions are conjugate to the local DOFs; shared support reactions belong to frameNodes only.
  // Global generalized reactions use [Fx,Fy,Fz,Mx,My,Mz] in N and N*m, with +Z upward.
  plateNodes:b.nodes.map((n,i)=>{
   const reaction=[0,1,2].map(d=>!a.byPlate.has(i)&&fixed[map[3*i+d]]?sign[3*i+d]*res[map[3*i+d]]:0);
   return {id:n.id,position:[n.xM,n.yM,a.z],incrementalLocalDofs:[0,1,2].map(d=>sign[3*i+d]*du[map[3*i+d]]),incrementalLocalTangentReaction:reaction,incrementalGlobalTangentReaction:[0,0,-reaction[0],-reaction[2],reaction[1],0].map(v=>v===0?0:v)};
  }),
  wallNodes:wall.nodes.map((n,i)=>{
   const reaction=[0,1].map(d=>!a.wallByNode.has(i)&&fixed[wm[2*i+d]]?res[wm[2*i+d]]:0),global=[0,0,0,0,0,0];
   global[wall.axis]=reaction[0];global[2]=reaction[1];
   return {id:n.id,position:n.position,incrementalLocalDisplacementM:[du[wm[2*i]],du[wm[2*i+1]]],incrementalLocalTangentReaction:reaction,incrementalGlobalTangentReaction:global};
  }),
  execution:{freeDofs:free.length,maxFreeBackwardError:be,tangentEnergyResidual:err,elasticQuadraticJ:e,geometricQuadraticJ:g,incrementalWorkJ:w,scaledPivotTolerance:1e-12},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,
  limitations:['Frozen signed frame axial forces from coupled reference static solve; incremental loads do not update axial forces or geometry. No nonlinear equilibrium, initial imperfections, wall/plate geometric stiffness, material nonlinearity or seismic/code acceptance.','Only explicit frame nodal increments; tangent reactions are generalized incremental residuals, not physical deformed-geometry member end forces. No displacement amplitude validity criterion supplied; small-increment applicability requires review.']};
}
