import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openCdeD1, openFileR2 } from './helpers/cde-storage.mjs';
import { handleMissionRequest, dispatchMissionOutbox } from '../server/mission-service.js';
import { createMissionStore, missionSHA256, publicMission } from '../server/mission-store.js';
import { executeMissionWorkflow, runMissionPhase, runMissionPlanning, normalizeMissionExecutionRef } from '../server/mission-runner.js';
import { normalizeBuildingProject } from '../dist/core/building-project.js';

const project = normalizeBuildingProject(JSON.parse(fs.readFileSync(new URL('../examples/courtyard-learning-centre.tensorarchitect-building.json', import.meta.url), 'utf8')));
const token = 'mission-test-secret-that-is-at-least-32-characters', owner = 'site:' + 'a'.repeat(64), other = 'site:' + 'b'.repeat(64);
const plan = { version: 1, intent: '根据冻结庭院教学需求提出三个可执行方向。', candidates: ['horizontal', 'vertical', 'perimeter'].map((strategy, i) => ({ id: `option-${i + 1}`, name: `庭院教学方向 ${i + 1}`, summary: '保留任务书，比较真实几何与未解决的问题。', strategy, corridorWidth: Math.max(2.4, project.constraints.minCorridorWidth), programOrder: project.program.map(p => p.id), roomWeights: Object.fromEntries(project.program.map(p => [p.id, 1])) })) };
const feedbackPlan = { intent: '调宽走廊进行新的可执行迭代。', changes: { corridorWidth: 2.8, programOrder: project.program.map(p => p.id), roomWeights: Object.fromEntries(project.program.map(p => [p.id, 1])) } };
function request(path, body, scope = owner, headers = {}) {
  return new Request(`https://mission.example/api/missions${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Mission-Owner-Scope': scope, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
async function fixture(t, { r2 = false, model, workflowFailure = false } = {}) {
  const db = openCdeD1(':memory:', { migrate: false }); db.sqlite.exec(fs.readFileSync(new URL('../server/mission-migrations.sql', import.meta.url), 'utf8'));
  let apiCalls = 0; const prepare = db.prepare.bind(db), batch = db.batch.bind(db);
  db.prepare = sql => { const query = prepare(sql); for (const method of ['first', 'all', 'run']) { const original = query[method].bind(query); query[method] = (...args) => { apiCalls++; return original(...args); }; } return query; };
  db.batch = (...args) => { apiCalls++; return batch(...args); };
  const bucket = r2 ? await openFileR2() : null, workflows = new Map(); let calls = 0;
  const env = { MISSION_DB: db, ...(bucket ? { MISSION_BUCKET: bucket } : {}), MISSION_SERVICE_TOKEN: token,
    AI: { async run(_model, args) { calls++; if (model) return model(args); return { response: args.messages[0].content.includes('调整 Agent') ? feedbackPlan : plan, id: `model-test-${calls}`, usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 } }; } },
    MISSION_WORKFLOW: {
      async create(params) { if (workflowFailure) throw new Error('Injected dispatch error'); if (workflows.has(params.id)) throw new Error('already exists'); workflows.set(params.id, { params, status: 'queued' }); return { id: params.id }; },
      async get(id) { return { async status() { if (!workflows.has(id)) throw new Error('Not found'); return { status: workflows.get(id).status }; }, async terminate() { if (workflows.has(id)) workflows.get(id).status = 'terminated'; } }; }
    }
  };
  t.after(async () => { db.close(); await bucket?.destroy(); });
  return { env, db, bucket, store: createMissionStore(env), workflows, calls: () => calls, apiCalls: () => apiCalls, resetApiCalls: () => { apiCalls = 0; } };
}
async function create(f, extra = {}) {
  const response = await handleMissionRequest(request('', { title: '庭院学习中心验证', project, brief: '改善真实外窗和室内连通，同时保留原始房间数量与面积。', idempotencyKey: 'test-creation-0001', budget: { maxModelCalls: 4, maxRounds: 3, maxRepairPasses: 1, maxRenderJobs: 0 }, ...extra }), f.env);
  const body = await response.json(); assert.equal(response.status, 202, JSON.stringify(body)); return body.mission;
}
const refFor = m => ({ missionId: m.id, ownerScope: owner, epoch: m.epoch, round: m.round });
function steps() { const trace = []; return { trace, async do(name, config, fn) { trace.push(name); const value = await (typeof config === 'function' ? config() : fn()); assert.ok(JSON.stringify(value).length < 100000, 'Workflow stores only small step references'); return value; }, async sleep(name) { trace.push(name); } }; }

test('mission auth, identity, idempotency, read-only reads and private scope are enforced', async t => {
  const f = await fixture(t);
  const unauth = await handleMissionRequest(new Request('https://mission.example/api/missions/status'), f.env); assert.equal(unauth.status, 401);
  const status = await (await handleMissionRequest(request('/status'), f.env)).json(); assert.equal(status.configured, true); assert.equal(status.storage.backend, 'd1-chunked'); assert.equal(status.capabilities.render.configured, false);
  const injected = await handleMissionRequest(request('', { project, brief: '不要信任body身份', ownerScope: other }), f.env); assert.equal(injected.status, 400);
  const mission = await create(f), creates = f.workflows.size;
  const wrongOwner = await handleMissionRequest(request(`/${mission.id}`, undefined, other), f.env); assert.equal(wrongOwner.status, 404);
  for (let i = 0; i < 3; i++) { const read = await handleMissionRequest(request(`/${mission.id}`), f.env); assert.equal(read.status, 200); }
  assert.equal(f.calls(), 0); assert.equal(f.workflows.size, creates);
  const duplicate = await handleMissionRequest(request('', { title: '庭院学习中心验证', project, brief: '改善真实外窗和室内连通，同时保留原始房间数量与面积。', idempotencyKey: 'test-creation-0001', budget: { maxModelCalls: 4, maxRounds: 3, maxRepairPasses: 1, maxRenderJobs: 0 } }), f.env);
  assert.equal(duplicate.status, 200); assert.equal((await duplicate.json()).mission.id, mission.id); assert.equal(f.workflows.size, creates);
  const mismatch = await handleMissionRequest(request('', { project, brief: '其他任务书', idempotencyKey: 'test-creation-0001' }), f.env); assert.equal(mismatch.status, 409);
  const stored = await f.store.get(owner, mission.id, { withEvents: true }); assert.equal(stored.events.length, 1); assert.equal(f.db.sqlite.prepare('SELECT count(*) AS n FROM design_mission_blob_chunks').get().n > 0, true);
  assert.equal(JSON.stringify(publicMission(stored)).includes('ownerScope'), false); assert.equal(JSON.stringify(publicMission(stored)).includes('r2Key'), false);
});

test('revision CAS, immutable brief and atomic event/outbox commit reject conflicting writes', async t => {
  const f = await fixture(t, { r2: true }), mission = await create(f), initial = await f.store.get(owner, mission.id);
  const next = structuredClone(initial); next.title = '第一次更新'; const saved = await f.store.save(initial, next, { type: 'test.update', message: 'First writer' });
  const competing = structuredClone(initial); competing.title = '过期更新'; await assert.rejects(() => f.store.save(initial, competing, { type: 'test.update', message: 'Stale writer' }), { code: 'revision_conflict' });
  const altered = structuredClone(saved); altered.brief = '降低面积要求'; await assert.rejects(() => f.store.save(saved, altered, { type: 'test.bad', message: 'No' }), { code: 'immutable_input' });
  assert.equal((await f.store.get(owner, mission.id)).title, '第一次更新'); assert.equal((await f.store.events(mission.id)).length, 2);
  const staleApi = await handleMissionRequest(request(`/${mission.id}/control`, { action: 'pause', expectedRevision: 1 }), f.env); assert.equal(staleApi.status, 409); assert.equal((await staleApi.json()).mission.revision, saved.revision);
});

test('D1 fallback only exposes complete SHA verified bytes; snapshot corruption fails closed', async t => {
  const f = await fixture(t), mission = await create(f), stored = await f.store.get(owner, mission.id);
  const object = await f.store.bucket.get(stored._snapshotKey); assert.equal(await missionSHA256(new Uint8Array(await object.arrayBuffer())), stored._snapshotHash);
  assert.throws(() => f.db.sqlite.prepare('UPDATE design_mission_blob_chunks SET body = ? WHERE object_key = ?').run('AAAA', stored._snapshotKey), /immutable/);
  f.db.sqlite.prepare('DELETE FROM design_mission_blob_chunks WHERE object_key = ? AND chunk_index = 0').run(stored._snapshotKey);
  await assert.rejects(() => f.store.get(owner, mission.id), { code: 'blob_corrupt' });
});

test('a persisted task runs without a browser: actual core branches, repair, exports and feedback stay traceable', async t => {
  const f = await fixture(t, { r2: true }), created = await create(f), step = steps();
  const result = await executeMissionWorkflow({ payload: refFor(created) }, step, f.env);
  assert.equal(result.status, 'awaiting_selection'); assert.equal(f.calls(), 1); assert.ok(step.trace.includes('mission-finish'));
  let mission = await f.store.get(owner, created.id, { withEvents: true }); assert.equal(mission.candidates.length, 3); assert.equal(mission.modelRuns[0].status, 'completed'); assert.equal(mission.modelRuns[0].requestId, 'model-test-1');
  assert.ok(mission.candidates.every(c => c.evaluation.executed)); assert.ok(mission.candidates.every(c => c.render.status === 'unconfigured'));
  assert.equal(new Set(mission.candidates.map(c => c.sourceHash)).size, 3);
  const candidate = mission.candidates.find(c => c.project); assert.ok(candidate.artifacts.some(a => a.kind === 'ifc')); assert.equal(candidate.artifacts.filter(a => a.kind === 'drawing').length, project.levels.length);
  const artifact = candidate.artifacts.find(a => a.kind === 'model'), download = await handleMissionRequest(request(`/${mission.id}/artifacts/${encodeURIComponent(artifact.id)}`), f.env); assert.equal(download.status, 200);
  assert.equal(await missionSHA256(new Uint8Array(await download.arrayBuffer())), candidate.sourceHash);
  const wrongDownload = await handleMissionRequest(request(`/${mission.id}/artifacts/${encodeURIComponent(artifact.id)}`, undefined, other), f.env); assert.equal(wrongDownload.status, 404);
  const selected = await handleMissionRequest(request(`/${mission.id}/select`, { candidateId: candidate.id, expectedRevision: mission.revision }), f.env); assert.equal(selected.status, 200); const selectedBody = await selected.json(); assert.equal(selectedBody.mission.selectedCandidateId, candidate.id); assert.equal(selectedBody.mission.status, candidate.evaluation.counts.fail ? 'blocked' : 'completed'); assert.equal(selectedBody.mission.engineeringApproved, false);
  mission = await f.store.get(owner, created.id);
  const feedback = await handleMissionRequest(request(`/${mission.id}/feedback`, { candidateId: candidate.id, text: '将走廊加宽到2.8米，并保留原数量与面积要求。', expectedRevision: mission.revision }), f.env); assert.equal(feedback.status, 200); const updated = (await feedback.json()).mission;
  const second = await executeMissionWorkflow({ payload: refFor(updated) }, steps(), f.env); assert.equal(second.status, 'awaiting_selection');
  mission = await f.store.get(owner, created.id); assert.equal(mission.candidates.length, 4); assert.equal(mission.round, 2); assert.equal(mission.budget.consumed.repairPasses, 1, 'repair batches are bounded across feedback rounds'); assert.equal(mission.budget.consumed.modelCalls, 2); assert.equal(mission.branches.length, 2);
  const branch = mission.candidates.at(-1); assert.equal(branch.parentCandidateId, candidate.id); assert.equal(branch.source.requirementsHash, mission.requirements.hash); assert.equal(branch.parameters.corridorWidth, 2.8); assert.ok(branch.sourceHash);
  const beforeReplay = f.calls(); await executeMissionWorkflow({ payload: refFor(updated) }, steps(), f.env); assert.equal(f.calls(), beforeReplay, 'replay of a finished epoch cannot call model again');
});

test('pause during a real model transport reservation fences its late response and accounts for consumed budget', async t => {
  let release, called; const started = new Promise(resolve => { called = resolve; });
  const f = await fixture(t, { r2: true, model: async () => { called(); await new Promise(resolve => { release = resolve; }); return { response: plan, usage: { total_tokens: 123 } }; } });
  const created = await create(f, { budget: { maxModelCalls: 1, maxRounds: 1, maxRepairPasses: 0, maxRenderJobs: 0 } }), ref = refFor(created);
  await runMissionPhase(ref, 'prepare', f.env); const planning = runMissionPlanning(ref, f.env); await started;
  let current = await f.store.get(owner, created.id); assert.equal(current.budget.consumed.modelCalls, 1);
  const paused = await handleMissionRequest(request(`/${created.id}/control`, { action: 'pause', expectedRevision: current.revision }), f.env); assert.equal(paused.status, 200);
  release(); await assert.rejects(planning, { code: 'stale_execution' }); current = await f.store.get(owner, created.id); assert.equal(current.status, 'paused'); assert.equal(current.execution.plan, null); assert.equal(current.modelRuns[0].status, 'interrupted');
  const resume = await handleMissionRequest(request(`/${created.id}/control`, { action: 'resume', expectedRevision: current.revision }), f.env); assert.equal(resume.status, 409); assert.equal((await resume.json()).error.code, 'budget_exhausted'); assert.equal(f.calls(), 1);
});

test('cancel after an artifact write cannot publish stale files or spend another model call', async t => {
  const f = await fixture(t, { r2: true }), created = await create(f), ref = refFor(created);
  await runMissionPhase(ref, 'prepare', f.env); await runMissionPhase(ref, 'plan', f.env); await runMissionPhase(ref, 'generate:option-1', f.env);
  let cancelled = false;
  f.bucket.beforePut = async key => { if (!cancelled && key.includes('/artifacts/')) { cancelled = true; const current = await f.store.get(owner, created.id); const response = await handleMissionRequest(request(`/${created.id}/control`, { action: 'cancel', expectedRevision: current.revision }), f.env); assert.equal(response.status, 200); } };
  await assert.rejects(() => runMissionPhase(ref, 'deliver:r1-option-1', f.env), error => ['stale_execution', 'revision_conflict'].includes(error.code));
  const mission = await f.store.get(owner, created.id); assert.equal(mission.status, 'cancelled'); assert.equal(mission.candidates[0].artifacts?.length || 0, 0); assert.equal(f.calls(), 1);
  await assert.rejects(() => runMissionPhase(ref, 'plan', f.env), { code: 'stale_execution' });
});

test('outbox survives failed dispatch and read-only API calls do not retry it', async t => {
  const f = await fixture(t, { workflowFailure: true }), mission = await create(f);
  let rows = await f.store.pendingDispatch(); assert.equal(rows.length, 1); const attempts = rows[0].attempts;
  await handleMissionRequest(request(`/${mission.id}`), f.env); rows = await f.store.pendingDispatch(); assert.equal(rows[0].attempts, attempts);
  f.env.MISSION_WORKFLOW.create = async value => { f.workflows.set(value.id, { params: value, status: 'queued' }); return { id: value.id }; };
  assert.equal((await dispatchMissionOutbox(f.env, { store: f.store })).dispatched, 1); assert.equal((await f.store.pendingDispatch()).length, 0);
});

test('the complete courtyard workload works on durable D1 objects without R2 and fits its explicit quota', async t => {
  const f = await fixture(t), created = await create(f, { budget: { maxModelCalls: 3, maxRounds: 2, maxRepairPasses: 2, maxRenderJobs: 0 } });
  const queryCounts = [], boundedSteps = steps(), originalDo = boundedSteps.do;
  boundedSteps.do = async (...args) => { f.resetApiCalls(); const result = await originalDo(...args); queryCounts.push({ step: args[0], queries: f.apiCalls() }); assert.ok(f.apiCalls() <= 50, `${args[0]} made ${f.apiCalls()} D1 API calls`); return result; };
  const output = await executeMissionWorkflow({ payload: refFor(created) }, boundedSteps, f.env); assert.equal(output.status, 'awaiting_selection');
  const mission = await f.store.get(owner, created.id), usage = f.db.sqlite.prepare('SELECT SUM(bytes) AS bytes, COUNT(*) AS objects FROM design_mission_blobs').get();
  assert.ok(usage.bytes < 64 * 1024 * 1024); assert.ok(usage.objects > 30); assert.equal(mission.candidates.length, 3);
  for (const candidate of mission.candidates) { const { bytes, descriptor } = await f.store.readArtifact(mission, candidate.artifacts.find(a => a.kind === 'manifest').id); const manifest = JSON.parse(new TextDecoder().decode(bytes)); assert.equal(manifest.sourceHash, candidate.sourceHash); assert.equal(descriptor.sourceHash, candidate.sourceHash); }
  t.diagnostic(`Maximum D1 queries per phase: ${Math.max(...queryCounts.map(c => c.queries))}; ${queryCounts.length} phases. Actual D1 persisted workload: ${usage.objects} immutable objects, ${usage.bytes} bytes (${(usage.bytes / 1048576).toFixed(2)} MiB).`);
});

test('invalid model plans spend a bounded attempt budget and produce no claimed AI geometry fallback', async t => {
  const f = await fixture(t, { model: async () => ({ response: { project: { pass: true }, candidates: [] } }) }), mission = await create(f);
  const bounded = steps(), original = bounded.do; bounded.do = async (...args) => { f.resetApiCalls(); try { return await original(...args); } finally { assert.ok(f.apiCalls() <= 50, `${args[0]} made ${f.apiCalls()} D1 API calls`); } };
  const result = await executeMissionWorkflow({ payload: refFor(mission) }, bounded, f.env); assert.equal(result.status, 'failed');
  const current = await f.store.get(owner, mission.id); assert.equal(current.candidates.length, 0); assert.equal(current.budget.consumed.modelCalls, 2); assert.equal(current.modelRuns.length, 2); assert.ok(current.modelRuns.every(r => r.status === 'invalid' && r.executed)); assert.equal(current.execution.lastError.code, 'invalid_model_plan');
});

test('external completion requires source binding and verifiable output evidence; pending is not complete', async t => {
  const f = await fixture(t, { r2: true }), created = await create(f, { budget: { maxModelCalls: 2, maxRounds: 1, maxRepairPasses: 0, maxRenderJobs: 1 } });
  await executeMissionWorkflow({ payload: refFor(created) }, steps(), f.env);
  let mission = await f.store.get(owner, created.id), selected = mission.candidates.find(c => c.project), calls = 0;
  const executors = { configuration: () => ({ render: { configured: true, provider: 'verified-test-transport' }, tensor: { configured: false, provider: null } }),
    async render({ request: job }) { calls++; return { status: 'pending', provider: 'verified-test-transport', jobId: job.id, sourceHash: job.sourceHash, sourceRevision: job.sourceRevision, artifacts: [], reason: 'Renderer accepted but has not completed.' }; } };
  const response = await handleMissionRequest(request(`/${mission.id}/select`, { candidateId: selected.id, expectedRevision: mission.revision }), f.env, {}, { executors }); assert.equal(response.status, 200); mission = await f.store.get(owner, created.id);
  const ref = refFor(mission); await runMissionPhase(ref, 'prepare', f.env, { executors });
  const pending = await runMissionPhase(ref, 'render', f.env, { executors }); assert.equal(pending.externalPending, true);
  let current = await f.store.get(owner, created.id); assert.equal(current.budget.consumed.renderJobs, 1); assert.equal(current.candidates.find(c => c.id === selected.id).render.status, 'pending');
  await runMissionPhase(ref, 'render:poll-1', f.env, { executors }); current = await f.store.get(owner, created.id); assert.equal(current.budget.consumed.renderJobs, 1); assert.equal(calls, 2, 'pending retries use one reserved job');
  executors.render = async ({ request: job }) => ({ status: 'completed', jobId: job.id, sourceHash: '0'.repeat(64), sourceRevision: job.sourceRevision, artifacts: [] });
  await assert.rejects(() => runMissionPhase(ref, 'render:poll-2', f.env, { executors }), { code: 'stale_external_result' });
  executors.render = async ({ request: job }) => ({ status: 'completed', jobId: job.id, sourceHash: job.sourceHash, sourceRevision: job.sourceRevision, artifacts: [] });
  await assert.rejects(() => runMissionPhase(ref, 'render:poll-2', f.env, { executors }), { code: 'external_evidence_missing' });
});


test('native Workflow JSON-string params normalize strictly before any coordinator or model access', async () => {
  const ref = { missionId: 'm_f1ff525c-b6f7-4b81-8320-732a67ebcb8e', ownerScope: 'site:qa-missions-20261207', epoch: 1, round: 1 };
  assert.deepEqual(normalizeMissionExecutionRef(ref), ref); assert.deepEqual(normalizeMissionExecutionRef(JSON.stringify(ref)), ref);
  for (const invalid of [undefined, null, [], '{}', '{', 'x'.repeat(2049), { ...ref, epoch: 0 }, { ...ref, epoch: '1' }, { ...ref, round: 7 }, { ...ref, missionId: 'undefined' }, { ...ref, ownerScope: '' }, { ...ref, extra: true }]) assert.throws(() => normalizeMissionExecutionRef(invalid), { code: 'invalid_execution_reference' });
  let touched = false; await assert.rejects(() => executeMissionWorkflow({ payload: '{}' }, { do() { touched = true; throw new Error('must not execute'); } }, {}), { code: 'invalid_execution_reference' }); assert.equal(touched, false);
});


test('selecting a paused partial candidate cannot claim a finished delivery', async t => {
  const f = await fixture(t, { r2: true }), created = await create(f), ref = refFor(created);
  await runMissionPhase(ref, 'prepare', f.env); await runMissionPhase(ref, 'plan', f.env); await runMissionPhase(ref, 'generate:option-1', f.env);
  let mission = await f.store.get(owner, created.id);
  const paused = await handleMissionRequest(request(`/${mission.id}/control`, { action: 'pause', expectedRevision: mission.revision }), f.env); assert.equal(paused.status, 200);
  mission = await f.store.get(owner, created.id);
  const chosen = await handleMissionRequest(request(`/${mission.id}/select`, { candidateId: 'r1-option-1', expectedRevision: mission.revision }), f.env);
  assert.equal(chosen.status, 409); assert.equal((await chosen.json()).error.code, 'candidate_delivery_pending'); assert.equal((await f.store.get(owner, created.id)).status, 'paused');
});
