import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildingProjectKey,createBuildingProject,normalizeBuildingProject,analyzeBuildingProject} from '../dist/core/building-project.js';
import {createMissionRequirements,normalizeMissionPlan,createMissionCandidates,createMissionCandidate,evaluateMissionCandidate,repairMissionCandidate,applyMissionFeedback,adoptMissionCandidate} from '../dist/core/design-mission.js';
import {inspectMissionConnectivity,inspectMissionExteriorWindows} from '../dist/core/design-mission-geometry.js';

const courtyard=()=>JSON.parse(readFileSync(new URL('../examples/courtyard-learning-centre.tensorarchitect-building.json',import.meta.url),'utf8'));
const planFor=project=>({version:1,intent:'保留24间普通教室与6间专用教室，比较真实空间组织并检查实际失败。',candidates:['horizontal','vertical','perimeter'].map((strategy,i)=>({id:'candidate-'+(i+1),name:['双侧教学翼','纵向学习街','沿边公共环线'][i],summary:'用真实净空间、墙、门窗、楼层与楼梯生成可编辑方案',strategy,corridorWidth:strategy==='perimeter'?2.6:2.4,programOrder:project.program.map(p=>p.id),roomWeights:{}}))});
const approx=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
const frozenFields=['site','buildings','levels','program','constraints','brief'];

test('three planned organizations execute actual distinct editable geometry without lowering the frozen 24+6 brief',()=>{
  const project=courtyard(),original=structuredClone(project),requirements=createMissionRequirements(project,'持续检查及修复庭院学习中心'),plan=planFor(project),planner={provider:'test-provider',model:'recorded-planner',runId:'run-real-schema-test'};
  const candidates=createMissionCandidates(project,plan,{requirements,planner});
  assert.deepEqual(project,original);assert.equal(new Set(candidates.map(c=>JSON.stringify(c.project.spaces))).size,3);
  for(const candidate of candidates){
    assert.equal(candidate.status,'requires-review');assert.equal(candidate.evaluation.executed,true);assert.equal(candidate.evaluation.engineeringApproved,false);assert.deepEqual(candidate.source.planner,planner);
    assert.equal(candidate.source.key,buildingProjectKey(project));assert.equal(candidate.source.requirementsHash,requirements.hash);assert.ok(candidate.history[0].executed);
    assert.deepEqual(normalizeBuildingProject(candidate.project),candidate.project);
    for(const field of frozenFields)assert.deepEqual(candidate.project[field],project[field]);
    for(const p of project.program){const rooms=candidate.project.spaces.filter(s=>s.programId===p.id);assert.equal(rooms.length,p.count);for(const room of rooms)approx(room.width*room.depth,p.targetArea);}
    assert.equal(candidate.metrics.teachingRoomCount,30);assert.equal(candidate.metrics.requiredTeachingRoomCount,30);
    assert.equal(candidate.metrics.stairConnectionCount,8);assert.equal(candidate.metrics.grossFloorArea,4838.400000000001);
    assert.ok(candidate.checks.some(c=>c.code==='quantitative-daylight'&&c.status==='unknown'));
  }
  assert.deepEqual(createMissionCandidate(project,plan,'candidate-2',{requirements,planner}),candidates[1]);
});

test('model plans cannot supply a passing result, change counts/area or reduce the corridor threshold',()=>{
  const p=courtyard(),mutate=fn=>{const plan=planFor(p);fn(plan);return plan;};
  for(const plan of [mutate(v=>v.checks=[]),mutate(v=>v.candidates[0].passed=true),mutate(v=>v.candidates[0].count=20),mutate(v=>v.candidates[0].corridorWidth=1.3),mutate(v=>v.candidates[0].roomWeights[p.program[0].id]=.1),mutate(v=>v.candidates[0].programOrder.pop()),mutate(v=>v.candidates[1].strategy='horizontal')])assert.throws(()=>normalizeMissionPlan(plan,p));
  const req=createMissionRequirements(p);assert.equal(Object.isFrozen(req.protectedInputs.program[0]),true);
  const corrupted=structuredClone(req);corrupted.protectedInputs.program[0].count=18;assert.throws(()=>evaluateMissionCandidate(p,corrupted),/冻结任务书/);
});

test('window check detects adjacent solid wings even when the old generic geometry checker has no failures',()=>{
  const p=courtyard(),req=createMissionRequirements(p),analysis=evaluateMissionCandidate(p,req);
  assert.equal(analyzeBuildingProject(p).checks.filter(c=>c.status==='fail').length,0);
  assert.equal(analysis.metrics.missingExteriorWindowCount,12);
  const hidden=analysis.evidence.windows.find(w=>w.spaceId==='B02-L01-P-education-training-class-1');
  assert.equal(hidden.status,'fail');assert.ok(hidden.rejected.some(w=>w.reason==='adjacent-building-occlusion'&&w.blockedBy.length));
  assert.equal(analysis.metrics.reserveArea,1283.04);assert.ok(analysis.metrics.unassignedArea>analysis.metrics.reserveArea);
  assert.equal(analysis.checks.find(c=>c.code==='indoor-wing-connection').status,'fail');
});

test('repair adds real hosted windows, rechecks source geometry and leaves six infeasible local repairs explicitly failed',()=>{
  const p=courtyard(),req=createMissionRequirements(p),candidate=createMissionCandidate(p,planFor(p),'candidate-1',{requirements:req}),before=structuredClone(candidate);
  const repaired=repairMissionCandidate(candidate,req,{expectedSourceKey:req.source.key,maxPasses:2});
  assert.deepEqual(candidate,before);assert.equal(candidate.metrics.missingExteriorWindowCount,12);assert.equal(repaired.metrics.missingExteriorWindowCount,6);
  assert.equal(repaired.project.openings.filter(o=>o.kind==='window').length,candidate.project.openings.filter(o=>o.kind==='window').length+6);
  assert.equal(repaired.history.filter(h=>h.step==='repair'&&h.accepted).length,1);
  assert.equal(repaired.history.at(-1).status,'no-applicable-local-repair');assert.equal(repaired.status,'requires-review');
  assert.equal(repaired.checks.find(c=>c.code==='quantitative-daylight').status,'unknown');
  assert.equal(repaired.checks.filter(c=>c.code==='direct-exterior-window'&&c.status==='fail').length,6);
  assert.equal(repaired.evaluation.sourceKey,buildingProjectKey(repaired.project));assert.equal(repaired.source.key,buildingProjectKey(p));
  assert.equal(repaired.project.designRuns.at(-1).sourceKey,buildingProjectKey(p));assert.equal(repaired.project.designRuns.at(-1).inputProjectKey,buildingProjectKey(candidate.project));assert.equal(repaired.project.designRuns.at(-1).inputProjectRevision,candidate.project.revision);
  for(const field of frozenFields)assert.deepEqual(repaired.project[field],p[field]);
  const falsified=structuredClone(repaired);falsified.checks.forEach(c=>c.status='pass');falsified.metrics.missingExteriorWindowCount=0;
  assert.equal(evaluateMissionCandidate(falsified,req).metrics.missingExteriorWindowCount,6);
});

test('door pairs create actual inter-wing circulation; deleting one side cannot count as the same physical connection',()=>{
  const p=courtyard(),req=createMissionRequirements(p),candidate=createMissionCandidate(p,planFor(p),'candidate-3',{requirements:req});
  assert.equal(candidate.metrics.connectedBuildingCount,1);
  const repaired=repairMissionCandidate(candidate,req),network=inspectMissionConnectivity(repaired.project);
  assert.equal(repaired.metrics.connectedBuildingCount,4);assert.equal(network.pairedPortals.filter(p=>p.circulationOnly).length,8);
  assert.equal(repaired.checks.find(c=>c.code==='indoor-wing-connection').status,'pass');
  assert.equal(repaired.metrics.missingExteriorWindowCount,10);assert.equal(repaired.status,'requires-review');
  const broken=structuredClone(repaired.project),remove=new Set(network.pairedPortals.filter(pair=>pair.buildingIds.includes('B03')).map(pair=>pair.openingIds[0]));
  broken.openings=broken.openings.filter(o=>!remove.has(o.id));
  const brokenNetwork=inspectMissionConnectivity(broken);assert.equal(brokenNetwork.connectedBuildingCount,3);
  assert.equal(evaluateMissionCandidate(broken,req).checks.find(c=>c.code==='indoor-wing-connection').status,'fail');
});

test('vertical proposal blocked exterior doors are not silently treated as outdoor exits, and pair repair makes actual paths',()=>{
  const p=courtyard(),req=createMissionRequirements(p),candidate=createMissionCandidate(p,planFor(p),'candidate-2',{requirements:req});
  assert.equal(candidate.metrics.missingExteriorWindowCount,0);assert.equal(candidate.metrics.inaccessibleProgramSpaceCount,8);
  assert.equal(candidate.checks.find(c=>c.code==='actual-exterior-access').status,'fail');
  const repaired=repairMissionCandidate(candidate,req);assert.equal(repaired.metrics.inaccessibleProgramSpaceCount,0);assert.equal(repaired.metrics.connectedBuildingCount,2);
  assert.equal(repaired.checks.find(c=>c.code==='actual-exterior-access').status,'pass');
  assert.equal(repaired.checks.find(c=>c.code==='indoor-wing-connection').status,'fail');
});

test('source revisions, frozen controls, inherited locks and failed criteria prevent silent adoption',()=>{
  const p=courtyard(),req=createMissionRequirements(p),candidate=createMissionCandidate(p,planFor(p),'candidate-1',{requirements:req});
  const updated=structuredClone(p);updated.revision++;
  assert.throws(()=>createMissionCandidates(updated,planFor(p),{requirements:req}),/过期/);
  assert.throws(()=>adoptMissionCandidate(updated,candidate,req),/过期/);
  assert.throws(()=>repairMissionCandidate(candidate,req,{expectedSourceKey:'changed-source'}),/过期/);
  assert.throws(()=>adoptMissionCandidate(p,candidate,req),/实际失败/);
  const tampered=structuredClone(candidate);tampered.project.program[0].count=18;
  assert.equal(evaluateMissionCandidate(tampered,req).checks.find(c=>c.code==='frozen-requirements').status,'fail');
  assert.throws(()=>repairMissionCandidate(tampered,req),/原任务书/);
  const stale=structuredClone(candidate);stale.source.revision++;
  assert.equal(evaluateMissionCandidate(stale,req).checks.find(c=>c.code==='candidate-lineage').status,'fail');
  const locked=courtyard();locked.buildings[0].locked=true;const lockedReq=createMissionRequirements(locked);
  const blocked=createMissionCandidates(locked,planFor(locked),{requirements:lockedReq});
  assert.ok(blocked.every(c=>c.status==='blocked'&&c.project===null&&/锁定/.test(c.blockedReason)));
  assert.ok(blocked.every(c=>c.evaluation.executed===false&&c.checks.every(v=>v.status!=='pass')));
});

test('typed feedback rebuilds geometry while keeping the mission requirements and showing execution failures',()=>{
  const p=courtyard(),req=createMissionRequirements(p),candidate=createMissionCandidate(p,planFor(p),'candidate-2',{requirements:req}),feedback={intent:'加宽公共走道',changes:{corridorWidth:2.8}};
  const revised=applyMissionFeedback(candidate,feedback,req,{expectedSourceKey:req.source.key});
  assert.equal(revised.parameters.corridorWidth,2.8);assert.notDeepEqual(revised.project.spaces,candidate.project.spaces);
  assert.equal(revised.source.requirementsHash,candidate.source.requirementsHash);assert.equal(revised.history.at(-1).step,'feedback');
  for(const field of frozenFields)assert.deepEqual(revised.project[field],p[field]);
  assert.throws(()=>applyMissionFeedback(candidate,{intent:'删教室过门',changes:{program:[]}},req),/不允许字段/);
  assert.throws(()=>applyMissionFeedback(candidate,{intent:'减小通道阈值',changes:{corridorWidth:1.2}},req),/范围/);
  assert.throws(()=>applyMissionFeedback(candidate,{intent:'未解析的目标',changes:{}},req),/没有可执行/);
  const horizontal=createMissionCandidate(p,planFor(p),'candidate-1',{requirements:req}),failed=applyMissionFeedback(horizontal,{intent:'过宽走道会发生真实容量失败',changes:{corridorWidth:4.5}},req);
  assert.ok(failed.feedbackError);assert.deepEqual(failed.project,horizontal.project);assert.equal(failed.history.at(-1).status,'failed');
});

test('a passing single-building pilot may be adopted without converting unknown professional review into approval',()=>{
  const p=createBuildingProject(),req=createMissionRequirements(p),candidate=createMissionCandidate(p,planFor(p),'candidate-1',{requirements:req});
  assert.equal(candidate.status,'ready-for-review');assert.equal(candidate.evaluation.counts.fail,0);assert.ok(candidate.evaluation.counts.unknown>0);
  const adopted=adoptMissionCandidate(p,candidate,req);assert.ok(adopted.revision>candidate.project.revision);assert.equal(adopted.provenance.geometryReviewed,false);
  assert.equal(evaluateMissionCandidate(adopted,req).engineeringApproved,false);
  const windows=inspectMissionExteriorWindows(adopted,req.criteria.directExteriorWindowProgramIds);assert.ok(windows.every(v=>v.windows.length>0));
});
