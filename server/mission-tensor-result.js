/** Validate actual pinned TensorFEM output against the submitted analysis job.
 * This is a result/evidence gate, not a finite-element solve or engineering
 * approval. Force transformations below reconcile returned outputs and loads.
 */
import {normalizeFrame2D} from '../dist/core/bim-engineering-schema.js';
import {stableEngineeringHash,engineeringAnalyticalGeometryFingerprint} from '../dist/core/bim-engineering-math.js';

export const MISSION_TENSOR_RESULT_POLICY=Object.freeze({
  repository:'https://github.com/cxs503/TensorFEM.git',
  repositoryRevision:'48327da03a6a759b896569e20b2a1319424f401d',
  version:'0.45.0',adapterVersion:'1.0.0',
  sourceModule:'tensorfem.frame2d',
  sourceModuleSha256:'7b80a74b7b43ae03854cc12397a6308da0b83ea3971d6fc972570f7f8d1880a9',
  residualTolerance:1e-7,
});
const SCOPE='2D prismatic linear-elastic Euler–Bernoulli frame; rigid joints; zero prescribed displacement; local transverse uniform loads. No shear deformation, second-order, buckling, plasticity, reinforcement or statutory approval.';
const REVIEW='Nodal displacement exceeds 2% of a connected member length; small-displacement assumptions need review. Interior deflection extrema are not evaluated by this adapter.';
const UNITS={length:'m',force:'N',moment:'N·m',stress:'Pa',rotation:'rad',strainEnergy:'J'};
const NEAR=1e-10;
const fail=code=>{const error=new TypeError('tensor-result-'+code);error.code='tensor-result-'+code;throw error;};
const plain=(value,label)=>{if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail(label);return value;};
const keys=(value,allowed,label)=>{plain(value,label);for(const key of Object.keys(value))if(!allowed.includes(key))fail(label+'-field-'+key);};
const finite=(value,label,min=-Infinity)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<min)fail(label);return value;};
const vector=(value,length,label)=>{if(!Array.isArray(value)||value.length!==length)fail(label);value.forEach(n=>finite(n,label));return value;};
const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
const same=(a,b)=>canonical(a)===canonical(b);
const close=(actual,expected,scale=1)=>Math.abs(actual-expected)<=NEAR*Math.max(1,Math.abs(actual),Math.abs(expected),scale);
const matchNumber=(actual,expected,label,scale=1)=>{finite(actual,label);if(!close(actual,expected,scale))fail(label);};
const sha256=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),n=>n.toString(16).padStart(2,'0')).join('');
function timestamp(value,label){if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))fail(label);const time=Date.parse(value);if(!Number.isFinite(time)||new Date(time).toISOString()!==value)fail(label);return time;}
function records(values,expected,label){
  if(!Array.isArray(values)||values.length!==expected.length)fail(label+'-coverage');
  const ids=new Set(expected.map(v=>v.id)),lookup=new Map();
  for(const value of values){plain(value,label);if(!ids.has(value.id)||lookup.has(value.id))fail(label+'-identity');lookup.set(value.id,value);}
  return lookup;
}

/** Accept the inner Python CLI result (providerResponse.result), not an outer
 * `completed` provider envelope. Callers must await this SHA-256-bound gate. */
export async function validateMissionTensorResult(result,analysisJob,{sourceHash,sourceRevision}={}){
  if(typeof sourceHash!=='string'||!/^[a-f0-9]{64}$/.test(sourceHash)||!Number.isSafeInteger(sourceRevision)||sourceRevision<1)fail('expected-source');
  keys(analysisJob,['format','schemaVersion','solver','capability','status','projectId','sourceRevision','inputHash','modelAssociation','units','analysis','objectMap','requestedOutputs','execution'],'job');
  if(analysisJob.format!=='tensorarchitect-analysis-job'||analysisJob.schemaVersion!==1||analysisJob.solver!=='TensorFEM'||analysisJob.capability!=='linear-elastic-frame-2d'||analysisJob.status!=='not-submitted'||analysisJob.execution!==null)fail('job-capability');
  if(typeof analysisJob.projectId!=='string'||analysisJob.projectId.length>80||!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(analysisJob.projectId))fail('job-project-identity');
  if(analysisJob.sourceRevision!==sourceRevision||!same(analysisJob.units,{length:'m',force:'N',stress:'Pa'}))fail('job-source-or-units');
  const model=normalizeFrame2D(analysisJob.analysis),inputHash=stableEngineeringHash(model);
  if(inputHash!==analysisJob.inputHash)fail('job-input-hash');
  if(!model.nodes.length||!model.members.length)fail('job-unconfigured');
  if(model.nodes.some(n=>n.prescribed.some(v=>v!==0))||model.members.some(m=>m.uniformLoad[0]!==0))fail('job-unsupported-input');
  if(!model.nodes.some(n=>n.restraints.some(Boolean))||model.nodes.every(n=>n.restraints.every(Boolean)))fail('job-supports');
  if(!model.loads.some(l=>l.fx!==0||l.fy!==0||l.moment!==0)&&!model.members.some(m=>m.uniformLoad[1]!==0))fail('job-loads');
  const outputs=analysisJob.requestedOutputs;
  if(!Array.isArray(outputs)||!outputs.length||outputs.some(v=>!['displacement','reaction','member-force'].includes(v)))fail('job-outputs');
  const association=plain(analysisJob.modelAssociation,'job-association'),analysisGeometryHash=engineeringAnalyticalGeometryFingerprint(model,'structure');
  keys(association,['status','objectIds','sourceRevision','currentRevision','sourceGeometryHash','currentGeometryHash','sourceAnalysisHash','currentAnalysisHash'],'job-association');
  if(!['current','independent-analysis'].includes(association.status)||association.currentRevision!==sourceRevision||association.currentAnalysisHash!==analysisGeometryHash)fail('job-association');
  const objectMap=model.members.map(m=>({analysisId:m.id,objectId:m.objectId}));
  if(!same(association.objectIds,[...new Set(objectMap.map(v=>v.objectId).filter(Boolean))])||association.sourceRevision!==model.sourceRevision||association.sourceGeometryHash!==model.sourceGeometryHash||association.sourceAnalysisHash!==model.sourceAnalysisHash)fail('job-association-source');
  if(!same(analysisJob.objectMap,objectMap))fail('job-object-map');
  if(association.status==='independent-analysis'&&(objectMap.some(v=>v.objectId!==null)||association.currentGeometryHash!==null))fail('job-false-independence');
  if(association.status==='current'&&(!objectMap.some(v=>v.objectId!==null)||!/^fnv1a64:[a-f0-9]{16}$/.test(model.sourceGeometryHash)||model.sourceGeometryHash!==association.currentGeometryHash||model.sourceAnalysisHash!==analysisGeometryHash))fail('job-stale-association');
  keys(result,['format','schemaVersion','solver','capability','status','converged','engineeringApproved','projectId','sourceRevision','inputHash','sourceHash','objectMap','requestedOutputs','units','scope','execution','diagnostics','analysisSha256','modelAssociation','plane','assumptions','nodes','members','strainEnergy','maxNodalDisplacement','dofs','residuals'],'result');
  if(result.format!=='tensorarchitect-analysis-result'||result.schemaVersion!==1||result.solver!=='TensorFEM'||result.capability!=='linear-elastic-frame-2d')fail('format');
  if(!['solved','requires-review'].includes(result.status)||result.converged!==true)fail('unsolved');
  if(result.engineeringApproved!==false||result.scope!==SCOPE)fail('approval-or-scope');
  if(result.sourceHash!==sourceHash||result.sourceRevision!==sourceRevision||result.projectId!==analysisJob.projectId)fail('source');
  if(result.inputHash!==inputHash||result.analysisSha256!==await sha256(JSON.stringify(model)))fail('input-hash');
  if(!same(result.units,UNITS)||result.plane!==model.plane)fail('units-or-plane');
  if(!same(result.objectMap,objectMap)||!same(result.requestedOutputs,outputs)||!same(result.modelAssociation,association)||!same(result.assumptions,model.assumptions))fail('input-association');
  const execution=result.execution;
  keys(execution,['executed','engine','provider','startedAt','sourceRevision','sourceHash','inputHash','version','repository','repositoryRevision','sourceModule','sourceModuleSha256','torchVersion','dtype','device','adapterVersion','solveStartedAt','solveCompletedAt','completedAt','elapsedMs','status'],'execution');
  if(execution.executed!==true||execution.engine!=='TensorFEM'||execution.provider!=='TensorFEM'||execution.status!==result.status)fail('execution-status');
  for(const field of ['version','repository','repositoryRevision','sourceModule','sourceModuleSha256','adapterVersion'])if(execution[field]!==MISSION_TENSOR_RESULT_POLICY[field])fail('execution-'+field);
  if(execution.sourceHash!==sourceHash||execution.sourceRevision!==sourceRevision||execution.inputHash!==inputHash)fail('execution-source');
  if(execution.dtype!=='float64'||execution.device!=='cpu'||typeof execution.torchVersion!=='string'||!/^[0-9]+\.[0-9]+\.[0-9]+[A-Za-z0-9.+_-]*$/.test(execution.torchVersion)||execution.torchVersion.length>80)fail('execution-runtime');
  const times=['startedAt','solveStartedAt','solveCompletedAt','completedAt'].map(field=>timestamp(execution[field],'execution-'+field));
  if(times.some((value,i)=>i>0&&value<times[i-1]))fail('execution-time-order');finite(execution.elapsedMs,'execution-elapsed',0);
  const nodeResults=records(result.nodes,model.nodes,'nodes'),memberResults=records(result.members,model.members,'members'),nodeIndex=new Map(model.nodes.map((n,i)=>[n.id,i]));
  const ndof=model.nodes.length*3,applied=Array(ndof).fill(0),fromMembers=Array(ndof).fill(0),fixed=new Set();
  let maxNodal=0,maxRatio=0;
  for(const node of model.nodes){
    const output=nodeResults.get(node.id);keys(output,['id','name','x','y','ux','uy','rotation','restraints','reactions'],'node');
    if(output.name!==node.name||output.x!==node.x||output.y!==node.y||!same(output.restraints,node.restraints))fail('node-source');
    ['ux','uy','rotation'].forEach(k=>finite(output[k],'node-'+k));vector(output.reactions,3,'node-reactions');
    for(let j=0;j<3;j++)if(node.restraints[j]){fixed.add(nodeIndex.get(node.id)*3+j);if(output[['ux','uy','rotation'][j]]!==0)fail('restrained-displacement');}else if(output.reactions[j]!==0)fail('unrestrained-reaction');
    maxNodal=Math.max(maxNodal,Math.hypot(output.ux,output.uy));
  }
  keys(result.dofs,['total','free','restrained'],'dofs');if(!same(result.dofs,{total:ndof,free:ndof-fixed.size,restrained:fixed.size}))fail('dofs');
  for(const load of model.loads){const start=nodeIndex.get(load.nodeId)*3;for(const [j,key] of ['fx','fy','moment'].entries())applied[start+j]+=load[key];}
  let forceScale=Math.max(1,...applied.filter((v,i)=>i%3!==2).map(Math.abs)),momentScale=Math.max(1,...applied.filter((v,i)=>i%3===2).map(Math.abs));
  const equilibrium={fx:0,fy:0,moment:0};
  for(const member of model.members){
    const output=memberResults.get(member.id);keys(output,['id','name','objectId','from','to','length','localEndForces','uniformLoad'],'member');
    if(output.name!==member.name||output.objectId!==member.objectId||output.from!==member.from||output.to!==member.to||!same(output.uniformLoad,member.uniformLoad))fail('member-source');
    const a=model.nodes[nodeIndex.get(member.from)],b=model.nodes[nodeIndex.get(member.to)],dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy),c=dx/L,s=dy/L,q=member.uniformLoad[1];
    matchNumber(output.length,L,'member-length');const end=vector(output.localEndForces,6,'member-forces');
    forceScale=Math.max(forceScale,Math.abs(q*L),...end.filter((v,i)=>i!==2&&i!==5).map(Math.abs));momentScale=Math.max(momentScale,Math.abs(q*L*L),Math.abs(end[2]),Math.abs(end[5]));
    for(const [node,offset] of [[a,0],[b,3]]){
      const i=nodeIndex.get(node.id)*3;fromMembers[i]+=c*end[offset]-s*end[offset+1];fromMembers[i+1]+=s*end[offset]+c*end[offset+1];fromMembers[i+2]+=end[offset+2];
      const displacement=nodeResults.get(node.id);maxRatio=Math.max(maxRatio,Math.hypot(displacement.ux,displacement.uy)/L);
    }
    // Reconcile actual load resultants, not stiffness/deflection calculations.
    const fx=-s*q*L,fy=c*q*L;equilibrium.fx+=fx;equilibrium.fy+=fy;equilibrium.moment+=(a.x+b.x)/2*fy-(a.y+b.y)/2*fx;
  }
  let absoluteFreeForce=0,absoluteFreeMoment=0;
  for(const node of model.nodes){
    const output=nodeResults.get(node.id),i=nodeIndex.get(node.id)*3,fx=applied[i]+output.reactions[0],fy=applied[i+1]+output.reactions[1];
    equilibrium.fx+=fx;equilibrium.fy+=fy;equilibrium.moment+=applied[i+2]+output.reactions[2]+node.x*fy-node.y*fx;
    for(let j=0;j<3;j++){
      const residual=fromMembers[i+j]-applied[i+j],scale=j===2?momentScale:forceScale;
      if(fixed.has(i+j))matchNumber(output.reactions[j],residual,'reaction-member-equilibrium',scale);
      else if(j===2)absoluteFreeMoment=Math.max(absoluteFreeMoment,Math.abs(residual));else absoluteFreeForce=Math.max(absoluteFreeForce,Math.abs(residual));
    }
  }
  finite(result.strainEnergy,'strain-energy',0);finite(result.maxNodalDisplacement,'max-nodal-displacement',0);matchNumber(result.maxNodalDisplacement,maxNodal,'max-nodal-displacement');
  const expectedDiagnostics=maxRatio>.02?[REVIEW]:[];
  if(!same(result.diagnostics,expectedDiagnostics)||result.status!==(expectedDiagnostics.length?'requires-review':'solved'))fail('diagnostics-or-review-status');
  const residual=result.residuals;keys(residual,['relativeFreeDof','absoluteFreeForce','absoluteFreeMoment','globalEquilibrium','relativeGlobalEquilibrium','forceScaleN','momentScaleNm','tolerance'],'residuals');
  if(residual.tolerance!==MISSION_TENSOR_RESULT_POLICY.residualTolerance)fail('residual-tolerance');
  ['relativeFreeDof','absoluteFreeForce','absoluteFreeMoment','relativeGlobalEquilibrium'].forEach(k=>finite(residual[k],'residual-'+k,0));
  if(residual.relativeFreeDof>residual.tolerance||residual.relativeGlobalEquilibrium>residual.tolerance)fail('residual-not-converged');
  matchNumber(residual.forceScaleN,forceScale,'residual-force-scale');matchNumber(residual.momentScaleNm,momentScale,'residual-moment-scale');
  keys(residual.globalEquilibrium,['fx','fy','moment'],'global-equilibrium');
  for(const field of ['fx','fy','moment'])matchNumber(residual.globalEquilibrium[field],equilibrium[field],'global-equilibrium-'+field,field==='moment'?momentScale:forceScale);
  const relativeFree=Math.max(absoluteFreeForce/forceScale,absoluteFreeMoment/momentScale),relativeGlobal=Math.max(Math.abs(equilibrium.fx)/forceScale,Math.abs(equilibrium.fy)/forceScale,Math.abs(equilibrium.moment)/momentScale);
  if(relativeFree>residual.tolerance||relativeGlobal>residual.tolerance)fail('returned-forces-not-in-equilibrium');
  matchNumber(residual.absoluteFreeForce,absoluteFreeForce,'free-force-residual',forceScale);matchNumber(residual.absoluteFreeMoment,absoluteFreeMoment,'free-moment-residual',momentScale);
  matchNumber(residual.relativeFreeDof,Math.max(residual.absoluteFreeForce/forceScale,residual.absoluteFreeMoment/momentScale),'reported-relative-free');
  matchNumber(residual.relativeGlobalEquilibrium,Math.max(Math.abs(residual.globalEquilibrium.fx)/forceScale,Math.abs(residual.globalEquilibrium.fy)/forceScale,Math.abs(residual.globalEquilibrium.moment)/momentScale),'reported-relative-equilibrium');
  return structuredClone(result);
}
