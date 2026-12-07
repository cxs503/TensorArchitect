#!/usr/bin/env node
/** Preserve the project's canonical JS normalization and fingerprint semantics.
 * This validates an external solver request; it never runs the in-browser solver.
 */
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as equal} from 'node:util';
import {normalizeBuildingProject} from '../dist/core/building-project.js';
import {serializeBuildingProject} from '../dist/core/building-io.js';
import {normalizeFrame2D} from '../dist/core/bim-engineering-schema.js';
import {engineeringModelAssociation,stableEngineeringHash} from '../dist/core/bim-engineering-math.js';

const fail=(code,message)=>{const e=new Error(message);e.code=code;throw e;};
const sha=value=>createHash('sha256').update(value).digest('hex');
export function validateTensorMissionJob({job,project:inputProject=null,expectedSourceHash=null}){
  if(!job||typeof job!=='object'||Array.isArray(job))fail('missing-analysis-job','A portable createTensorSolverJob request is required.');
  const fields=new Set(['format','schemaVersion','solver','capability','status','projectId','sourceRevision','inputHash','modelAssociation','units','analysis','objectMap','requestedOutputs','execution']);
  for(const key of Object.keys(job))if(!fields.has(key))fail('unsupported-job-field','Unsupported portable job field: '+key);
  if(job.format!=='tensorarchitect-analysis-job'||job.schemaVersion!==1||job.solver!=='TensorFEM'||job.capability!=='linear-elastic-frame-2d')fail('unsupported-capability','Only tensorarchitect-analysis-job v1 / TensorFEM / linear-elastic-frame-2d is supported.');
  if(job.status!=='not-submitted'||job.execution!==null)fail('already-executed-input','Expected an unexecuted portable request; previous results cannot be supplied as input.');
  if(typeof job.projectId!=='string'||!job.projectId||!Number.isSafeInteger(job.sourceRevision)||job.sourceRevision<1)fail('invalid-source-identity','The project ID and positive source revision are required.');
  if(!equal(job.units,{length:'m',force:'N',stress:'Pa'}))fail('unsupported-units','The adapter requires explicit SI units: m, N, Pa.');
  if(!Array.isArray(job.requestedOutputs)||!job.requestedOutputs.length||job.requestedOutputs.some(x=>!['displacement','reaction','member-force'].includes(x)))fail('unsupported-output','Only displacement, reaction and local member end forces are qualified; stress recovery is not provided by this adapter.');
  if(!job.analysis)fail('missing-analysis-model','No structural analysis model was supplied; no material, support or load assumptions were invented.');
  const project=inputProject?normalizeBuildingProject(inputProject):null,model=normalizeFrame2D(job.analysis,project),inputHash=stableEngineeringHash(model);
  if(inputHash!==job.inputHash)fail('input-hash-mismatch','The normalized analysis input no longer matches inputHash.');
  if(!model.nodes.length||!model.members.length)fail('missing-analysis-model','The project has no configured structural nodes and members.');
  if(model.nodes.some(n=>n.prescribed.some(v=>v!==0)))fail('unsupported-prescribed-displacement','The pinned TensorFEM frame API supports zero prescribed displacement only; nonzero values were not discarded.');
  if(model.members.some(m=>m.uniformLoad[0]!==0))fail('unsupported-axial-distributed-load','The pinned API supports local transverse uniform load only; nonzero axial uniform load was not discarded.');
  if(!model.nodes.some(n=>n.restraints.some(Boolean)))fail('missing-supports','Explicit support restraints are required; none were inferred.');
  if(model.nodes.every(n=>n.restraints.every(Boolean)))fail('unsupported-all-restrained-model','The pinned TensorFEM API requires at least one free degree of freedom.');
  if(!model.loads.some(l=>l.fx!==0||l.fy!==0||l.moment!==0)&&!model.members.some(m=>m.uniformLoad[1]!==0))fail('missing-explicit-loads','No nonzero explicit nodal or local transverse uniform load was supplied; self-weight and operational loads were not inferred.');
  const objectMap=model.members.map(m=>({analysisId:m.id,objectId:m.objectId}));
  if(!equal(job.objectMap,objectMap))fail('object-map-mismatch','The portable object map does not exactly match normalized member associations.');
  const hasObjects=objectMap.some(m=>m.objectId!==null);
  if(hasObjects&&!project)fail('source-project-required','BIM-associated members require the current source project for geometry and revision validation.');
  if(project&&(project.id!==job.projectId||project.revision!==job.sourceRevision))fail('source-revision-mismatch','The current source project ID or revision differs from this analysis job.');
  const association=engineeringModelAssociation(project??{revision:job.sourceRevision},model,'structure');
  if(!equal(association,job.modelAssociation))fail('association-mismatch','The job association record differs from a fresh source and analytical geometry check.');
  if(!['independent-analysis','current'].includes(association.status))fail('unverified-model-association','The analysis is stale, unverified or has unreviewed analytical overrides: '+association.status);
  const sourceHash=project?sha(serializeBuildingProject(project)):null;
  if(expectedSourceHash!==null&&expectedSourceHash!==sourceHash)fail('source-hash-mismatch','serializeBuildingProject SHA-256 does not match the expected source artifact.');
  return {ok:true,job:{...job,analysis:model},sourceHash,inputHash,analysisSha256:sha(JSON.stringify(model)),association,sourceRevision:job.sourceRevision,scope:'2D linear-elastic Euler–Bernoulli frame; no engineering approval'};
}

if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
  try{const source=readFileSync(0,'utf8');if(Buffer.byteLength(source)>4*1024*1024)fail('input-too-large','Request exceeds the 4 MiB validation bound.');process.stdout.write(JSON.stringify(validateTensorMissionJob(JSON.parse(source)))+'\n');}
  catch(error){process.stdout.write(JSON.stringify({ok:false,status:'blocked',code:error.code??'invalid-model',reason:error.message})+'\n');process.exitCode=2;}
}
