import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseBuildingProject} from '../dist/core/building-io.js';
import {createMissionRequirements,evaluateMissionCandidate} from '../dist/core/design-mission.js';
import {missionCandidateSelection,missionActions,missionArtifactURL,missionCheckCounts,missionComparisonBounds,missionRequest,missionRequestPayload,missionStatusPresentation,validateMissionUploadSize,validateMissionCreateSize,MISSION_UPLOAD_LIMIT_BYTES,MISSION_CREATE_LIMIT_BYTES} from '../dist/mission-ui.js';

const missionId = 'm_12345678-1234-1234-1234-123456789abc';
const example = parseBuildingProject(await readFile(new URL('../dist/examples/courtyard-learning-centre.tensorarchitect-building.json',import.meta.url),'utf8'));

test('the actual courtyard baseline keeps failed geometry and unknown professional checks distinct', () => {
  const requirements = createMissionRequirements(example,'保留教室需求，继续深化。');
  const evaluation = evaluateMissionCandidate(example,requirements);
  const counts = missionCheckCounts({checks:evaluation.checks,evaluation:{counts:{pass:999,fail:0,unknown:0}}});
  assert.deepEqual(counts,evaluation.counts);
  assert.ok(counts.fail > 0);
  assert.ok(counts.unknown > 0);
  assert.ok(evaluation.metrics.missingExteriorWindowCount > 0);
  assert.equal(missionCheckCounts({checks:[{status:'unsupported-result'}]}).unknown,1);
  assert.equal(missionStatusPresentation('new-unrecognized-state').tone,'muted');
  assert.equal(missionStatusPresentation('blocked').label,'有问题待解决');
});

test('UI action gates preserve active execution and exhausted budgets without hiding inspectable failures', () => {
  const base = {candidates:[{project:example,status:'requires-review'}],budget:{maxModelCalls:6,maxRounds:3,consumed:{modelCalls:1,rounds:1}}};
  for (const status of ['queued','running']) {
    assert.equal(missionActions({...base,status}).feedback,false);
    assert.equal(missionActions({...base,status}).select,false);
    assert.equal(missionActions({...base,status}).pause,true);
  }
  const blocked = missionActions({...base,status:'blocked'});
  assert.equal(blocked.resume,true); assert.equal(blocked.feedback,true); assert.equal(blocked.select,true);
  const exhausted = missionActions({...base,status:'blocked',budget:{...base.budget,consumed:{modelCalls:6,rounds:1}}});
  assert.equal(exhausted.hasBudget,false); assert.equal(exhausted.feedback,false); assert.equal(exhausted.select,true);
  const cancelled = missionActions({...base,status:'cancelled'});
  assert.equal(cancelled.resume,false); assert.equal(cancelled.feedback,false); assert.equal(cancelled.select,false);
});

test('task artifacts require same-origin, this task, and completed status', () => {
  const origin = 'https://tensorarchitect.example', path = `/api/missions/${missionId}/artifacts/real-model.json`;
  assert.equal(missionArtifactURL({status:'completed',url:path},missionId,origin),path);
  assert.equal(missionArtifactURL({status:'completed',url:origin+path},missionId,origin),path);
  for (const url of ['https://foreign.example'+path,'javascript:alert(1)','//foreign.example'+path,'/api/missions/different/artifacts/file','/api/missions/'+missionId+'/artifacts/../../private','/assets/courtyard-blender-hero.jpg']) assert.equal(missionArtifactURL({status:'completed',url},missionId,origin),null);
  assert.equal(missionArtifactURL({status:'pending',url:path},missionId,origin),null);
});

test('read-only request transport never posts while polling and retains revision-conflict evidence', async () => {
  const calls = [], latest = {id:missionId,revision:8,status:'awaiting_selection'};
  const fetcher = async (path,options) => { calls.push({path,options}); return new Response(JSON.stringify({mission:latest}),{status:200,headers:{'Content-Type':'application/json'}}); };
  assert.deepEqual(await missionRequest('/api/missions/'+missionId,{fetcher}),{mission:latest});
  assert.equal(calls[0].options.method,'GET'); assert.equal(calls[0].options.body,undefined);
  assert.equal(calls[0].options.cache,'no-store'); assert.equal(calls[0].options.credentials,'same-origin');
  await assert.rejects(missionRequest('/api/missions/'+missionId+'/feedback',{method:'POST',body:{text:'继续深化',expectedRevision:7},fetcher:async (_path,options) => {
    assert.equal(JSON.parse(options.body).expectedRevision,7);
    return new Response(JSON.stringify({error:{code:'revision_conflict',message:'changed'},mission:latest}),{status:409,headers:{'Content-Type':'application/json'}});
  }}),error => error.code === 'revision_conflict' && error.mission.revision === 8 && error.status === 409);
});

test('commission payload preserves the entire source model and bounds compare different building heights', () => {
  const before = JSON.stringify(example), payload = missionRequestPayload({project:example,brief:'  保留 24 间普通教室和 6 间专用教室。  ',title:'深化庭院',maxRounds:3,maxModelCalls:6,idempotencyKey:'create-12345678'});
  assert.equal(payload.project,example); assert.equal(JSON.stringify(example),before);
  assert.equal(payload.brief,'保留 24 间普通教室和 6 间专用教室。');
  assert.equal(payload.budget.maxRounds,3); assert.equal(payload.idempotencyKey,'create-12345678');
  assert.throws(() => missionRequestPayload({project:example,brief:' '}));
  assert.throws(() => missionRequestPayload({project:example,brief:'x',maxModelCalls:13}));
  assert.throws(() => missionRequestPayload({project:example,brief:'x'.repeat(6001)}));
  const taller = structuredClone(example); taller.site.width += 10; taller.levels[0].height = 20;
  const bounds = missionComparisonBounds([{project:example},{project:taller},{project:null}]);
  assert.equal(bounds.width,taller.site.width); assert.equal(bounds.depth,example.site.depth); assert.equal(bounds.height,20);
  assert.equal(JSON.stringify(example),before);
});

test('bundled commission start is byte-identical to the documented editable courtyard model', async () => {
  const [publicModel,originalModel] = await Promise.all([
    readFile(new URL('../dist/examples/courtyard-learning-centre.tensorarchitect-building.json',import.meta.url)),
    readFile(new URL('../examples/courtyard-learning-centre.tensorarchitect-building.json',import.meta.url))
  ]);
  assert.equal(publicModel.compare(originalModel),0);
});

test('upload and complete serialized creation obey the Sites proxy byte limits including Unicode and metadata', () => {
  assert.equal(validateMissionUploadSize(MISSION_UPLOAD_LIMIT_BYTES),MISSION_UPLOAD_LIMIT_BYTES);
  assert.throws(() => validateMissionUploadSize(MISSION_UPLOAD_LIMIT_BYTES+1),/1\.8 MiB/);
  assert.throws(() => validateMissionUploadSize(0),/非空/);
  const emptyBytes = Buffer.byteLength(JSON.stringify({text:''}),'utf8');
  const edge = {text:'a'.repeat(MISSION_CREATE_LIMIT_BYTES-emptyBytes)};
  assert.equal(validateMissionCreateSize(edge),MISSION_CREATE_LIMIT_BYTES);
  assert.throws(() => validateMissionCreateSize({...edge,text:edge.text+'a'}),/2 MiB.*尚未提交/);
  const unicode = {text:'中'.repeat(Math.floor((MISSION_CREATE_LIMIT_BYTES-emptyBytes)/3))};
  assert.ok(validateMissionCreateSize(unicode) <= MISSION_CREATE_LIMIT_BYTES);
  assert.throws(() => validateMissionCreateSize({...unicode,text:unicode.text+'中'}),/2 MiB/);
  assert.throws(() => validateMissionCreateSize({...edge,idempotencyKey:'create-12345678'}),/2 MiB/);
});


test('candidate selection requires its own completed delivery even when task actions allow selecting', () => {
  const candidate = {id:'candidate-a',project:example,status:'requires-review'};
  for (const status of ['awaiting_selection','completed','paused','blocked']) {
    const mission = {status,candidates:[candidate]};
    assert.equal(missionActions(mission).select,true);
    for (const deliveryStatus of [undefined,'pending','running']) {
      const selection = missionCandidateSelection(mission,{...candidate,...(deliveryStatus ? {delivery:{status:deliveryStatus}} : {})});
      assert.deepEqual(selection,{disabled:true,label:'交付生成中'});
    }
    for (const deliveryStatus of ['blocked','failed']) {
      assert.deepEqual(missionCandidateSelection(mission,{...candidate,delivery:{status:deliveryStatus}}),{disabled:true,label:'方案受阻'});
    }
    assert.deepEqual(missionCandidateSelection(mission,{...candidate,project:null,delivery:{status:'blocked'}}),{disabled:true,label:'暂无可选模型'});
    assert.deepEqual(missionCandidateSelection(mission,{...candidate,project:null}),{disabled:true,label:'暂无可选模型'});
    assert.deepEqual(missionCandidateSelection(mission,{...candidate,delivery:{status:'completed'}}),{disabled:false,label:'选择此方向'});
  }
  const delivered = {...candidate,delivery:{status:'completed'}};
  assert.deepEqual(missionCandidateSelection({status:'blocked',selectedCandidateId:candidate.id},delivered),{disabled:true,label:'已选择此方向'});
  assert.equal(missionCandidateSelection({status:'blocked'},delivered,{busy:true}).disabled,true);
  assert.equal(missionCandidateSelection({status:'running'},delivered).disabled,true);
  assert.equal(missionCandidateSelection({status:'blocked'},{...delivered,project:null}).disabled,true);
});
