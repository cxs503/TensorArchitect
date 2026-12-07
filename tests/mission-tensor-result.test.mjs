import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateMissionTensorResult} from '../server/mission-tensor-result.js';

// These results are the saved outputs of actual pinned TensorFEM calls, not
// fabricated numeric fixtures. The saved report includes each submitted job.
const evidence=JSON.parse(readFileSync(new URL('../docs/mission-tensorfem-validation.json',import.meta.url),'utf8'));
const first=evidence.positive[0],source={job:first.analysisJob},options={sourceHash:first.result.sourceHash,sourceRevision:first.result.sourceRevision};
const clone=v=>structuredClone(v);
const rejectsMutation=async mutate=>{const result=clone(first.result);mutate(result);await assert.rejects(validateMissionTensorResult(result,source.job,options),/tensor-result-/);};

test('all eight actual TensorFEM results bind to their original complete analysis, pinned solver and source',async()=>{
  for(const actual of evidence.positive){
    const original=clone(actual.result);
    const validated=await validateMissionTensorResult(actual.result,actual.analysisJob,{sourceHash:actual.result.sourceHash,sourceRevision:actual.result.sourceRevision});
    assert.deepEqual(validated,original);assert.notEqual(validated,actual.result);assert.deepEqual(actual.result,original);
    assert.equal(validated.execution.executed,true);assert.equal(validated.engineeringApproved,false);
  }
});

test('a result from another load case, changed input hash, SHA-256, revision or source cannot be reused',async()=>{
  await assert.rejects(validateMissionTensorResult(evidence.positive[1].result,source.job,options),/input-hash/);
  const changed=clone(source.job);changed.analysis.loads[0].fy=-1500;await assert.rejects(validateMissionTensorResult(first.result,changed,options),/job-input-hash/);
  for(const mutate of [r=>r.inputHash='fnv1a64:'+'0'.repeat(16),r=>r.analysisSha256='0'.repeat(64),r=>r.sourceRevision++,r=>r.sourceHash='0'.repeat(64),r=>r.execution.sourceHash='0'.repeat(64),r=>r.execution.sourceRevision++,r=>r.projectId='another-project'])await rejectsMutation(mutate);
  await assert.rejects(validateMissionTensorResult(first.result,source.job,{...options,sourceHash:'a'.repeat(64)}),/source/);
});

test('node/member identity, coordinates, topology, object mapping and declared load coverage are exact',async()=>{
  for(const mutate of [r=>r.nodes.pop(),r=>r.nodes.push(clone(r.nodes[0])),r=>r.nodes[1].id=r.nodes[0].id,r=>r.nodes[0].id='unsubmitted-node',r=>r.nodes[1].x++,r=>r.nodes[0].restraints[0]=false,r=>r.members=[],r=>r.members.push(clone(r.members[0])),r=>r.members[0].id='other-member',r=>r.members[0].from='other-node',r=>r.members[0].objectId='wrong-bim-object',r=>r.objectMap=[],r=>r.members[0].uniformLoad[1]=-500,r=>r.members[0].length=3000])await rejectsMutation(mutate);
});

test('finite typed output is required for every displacement, rotation, reaction, member force and summary',async()=>{
  for(const mutate of [r=>r.nodes[1].uy=NaN,r=>r.nodes[1].rotation=Infinity,r=>r.nodes[1].ux='0',r=>r.nodes[0].reactions[0]=Infinity,r=>r.nodes[0].reactions.pop(),r=>r.members[0].localEndForces[5]=NaN,r=>r.members[0].localEndForces.pop(),r=>r.strainEnergy=-1,r=>r.strainEnergy=Infinity,r=>r.maxNodalDisplacement=0,r=>r.dofs.free++,r=>r.nodes[0].ux=.001,r=>r.nodes[1].reactions[1]=1])await rejectsMutation(mutate);
});

test('an execution assertion without the actual qualified solver revision/runtime/module and ordered timestamps is rejected',async()=>{
  for(const mutate of [r=>r.execution.executed=false,r=>r.execution.engine='JavaScript',r=>r.execution.provider='WebGL',r=>r.execution.repositoryRevision='0'.repeat(40),r=>r.execution.version='0.99.0',r=>r.execution.sourceModuleSha256='0'.repeat(64),r=>r.execution.adapterVersion='2.0.0',r=>r.execution.dtype='float32',r=>r.execution.completedAt='yesterday',r=>r.execution.solveStartedAt='2020-01-01T00:00:00.000Z',r=>r.execution.elapsedMs=-1,r=>r.execution.inputHash='different'])await rejectsMutation(mutate);
});

test('units and physical-approval declarations cannot be changed or introduced into validated evidence',async()=>{
  for(const mutate of [r=>r.units.force='kN',r=>r.units.length='mm',r=>r.units.moment='kN·m',r=>r.units.rotation='deg',r=>r.plane='XY',r=>r.engineeringApproved=true,r=>delete r.engineeringApproved,r=>r.physicallyApproved=true,r=>r.execution.engineeringApproved=true,r=>r.scope='Structure is physically approved.',r=>r.diagnostics=['Engineering approved.']])await rejectsMutation(mutate);
});

test('residual values, fixed tolerance and scales must agree with input loads and returned force equilibrium',async()=>{
  for(const mutate of [r=>r.residuals.tolerance=.1,r=>r.residuals.relativeFreeDof=1e-6,r=>r.residuals.relativeGlobalEquilibrium=1e-6,r=>r.residuals.absoluteFreeForce=-1,r=>r.residuals.forceScaleN=1e20,r=>r.residuals.momentScaleNm=1e20,r=>r.residuals.globalEquilibrium.fy=100,r=>r.residuals.absoluteFreeMoment=Infinity,r=>r.nodes[0].reactions[1]+=100,r=>r.members[0].localEndForces[1]+=100])await rejectsMutation(mutate);
  await rejectsMutation(r=>{for(const node of r.nodes){node.ux=node.uy=node.rotation=0;node.reactions=[0,0,0];}r.members[0].localEndForces=[0,0,0,0,0,0];r.strainEnergy=0;r.maxNodalDisplacement=0;});
});

test('blocked, failed, pending, unexecuted and outer completed envelopes cannot become accepted numeric results',async()=>{
  for(const status of ['blocked','failed','pending','completed'])await rejectsMutation(r=>r.status=status);
  await rejectsMutation(r=>r.converged=false);
  await assert.rejects(validateMissionTensorResult({status:'completed',result:first.result},source.job,options),/tensor-result-/);
  const failed=evidence.failed[0].result,job=evidence.failed[0].analysisJob;
  await assert.rejects(validateMissionTensorResult(failed,job,{sourceHash:failed.sourceHash,sourceRevision:failed.sourceRevision}),/tensor-result-/);
});
