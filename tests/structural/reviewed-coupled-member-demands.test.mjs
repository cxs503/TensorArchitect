import test from 'node:test';
import assert from 'node:assert/strict';
import {hashJSON} from '../../dist/core/production-data.js';
import {extractSimultaneousMemberDemands,buildReviewedCoupledMemberDemands} from '../../dist/core/structural/reviewed-coupled-member-demands.js';
const sha='a'.repeat(64), axes=[[1,0,0],[0,1,0],[0,0,1]];
function fixture(revision=1){
 const audit={sourceRevision:revision,projectSHA256:sha,topologyReviewClear:true,issues:[],
  nodes:[{id:'n0'},{id:'n1'}],members:[{id:'m',objectId:'beam',from:'n0',to:'n1',localY:[0,1,0]}]};
 const m=audit.members[0];
 const results=[['G',[10,2,3,4,5,6,-10,-2,-3,-4,-5,-6]],['Q',[5,9,3,1,12,2,-5,-9,-3,-1,-12,-2]]].map(([id,localEndForces])=>{
  const model={frame:{members:[{...m}]}},request={model,expectedModelSHA256:sha,expectedSourceRevision:revision,expectedSourceModelSHA256:sha};
  return {id,request,result:{format:'tensorarchitect-multi-surface-frame-result',schemaVersion:1,status:'candidate-static-full-contact',caseId:id,modelSHA256:sha,sourceRevision:revision,sourceModelSHA256:sha,engineeringApproved:false,readyForConstruction:false,execution:{freeBackwardError:0,forceResidual:0,momentResidual:0,energyResidual:0},frameMembers:[{...m,localAxes:axes,localEndForces}]}};
 });
 return {audit,combined:{format:'tensorarchitect-multi-surface-load-combinations-result',schemaVersion:1,sourceRevision:revision,sourceModelSHA256:sha,inputSHA256:sha,results}};
}
function purePositive(){
 const {audit,combined}=fixture(),r=extractSimultaneousMemberDemands(audit,combined);
 assert.equal(r.rows.length,4);assert.equal(r.controls.length,24);
 const control=k=>r.controls.find(v=>v.end==='from'&&v.kind==='max'&&v.component===k);
 assert.deepEqual(control('Fx').governingCombinationIds,['G']);
 assert.deepEqual(control('Fy').governingCombinationIds,['Q']);
 assert.deepEqual(control('Fz').governingCombinationIds,['G','Q']);
 assert.deepEqual(r.rows.find(v=>v.end==='from'&&v.combinationId==='G').localEndActions,[10,2,3,4,5,6]);
 assert.deepEqual(r.rows.find(v=>v.end==='to'&&v.combinationId==='Q').localEndActions,[-5,-9,-3,-1,-12,-2]);
}
function pureNegative(){
 const mutations=[
  c=>c.results.pop()&&c.results.push({...c.results[0]}),
  c=>c.results[1].result.frameMembers[0].objectId='wrong',
  c=>c.results[1].result.frameMembers[0].localEndForces.pop(),
  c=>c.results[1].result.execution.forceResidual=1e-5,
  c=>c.results[1].result.sourceRevision=2,
  c=>c.results[1].result.frameMembers[0].localAxes=[[0,1,0],[1,0,0],[0,0,1]],
  c=>c.results[1].request.model.frame.members[0].localY=[1,0,0],
  c=>c.results[1].result.caseId='wrong',
  c=>c.results[1].result.engineeringApproved=true
 ];
 for(const mutate of mutations){const {audit,combined}=fixture();mutate(combined);assert.throws(()=>extractSimultaneousMemberDemands(audit,combined));}
}
test('simultaneous local signed forces, distinct governing cases and ties',purePositive);
test('nine invalid mappings, revisions, force vectors or residuals fail closed',pureNegative);
async function bound(revision){
 const {audit,combined}=fixture(revision);
 for(const c of combined.results){c.request.expectedModelSHA256=await hashJSON(c.request.model);c.result.modelSHA256=c.request.expectedModelSHA256;}
 const current={projectSHA256:sha,sourceRevision:revision,auditSHA256:await hashJSON(audit),combinationInputSHA256:sha,combinationResultSHA256:await hashJSON(combined)};
 return {current,reviewed:{...current,format:'tensorarchitect-reviewed-floor-coupled-result',schemaVersion:1,stageCalculated:true,engineeringApproved:false,readyForConstruction:false,audit,combinations:combined}};
}
test('current digest binding and revised reference reject stale or edited results',async()=>{
 const a=await bound(1),b=await bound(2);
 const r=await buildReviewedCoupledMemberDemands(a.reviewed,a.current);
 assert.equal(r.rows.length,4);assert.equal(r.engineeringApproved,false);
 assert.equal((await buildReviewedCoupledMemberDemands(b.reviewed,b.current)).sourceRevision,2);
 await assert.rejects(()=>buildReviewedCoupledMemberDemands(a.reviewed,b.current),/Stale/);
 a.reviewed.combinations.results[0].result.frameMembers[0].localEndForces[0]++;
 await assert.rejects(()=>buildReviewedCoupledMemberDemands(a.reviewed,a.current),/Stale/);
});
