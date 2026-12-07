/** Authenticated mission API. Reads never execute work; changes enqueue durable Workflows. */
import { normalizeBuildingProject } from '../dist/core/building-project.js';
import { createMissionRequirements, evaluateMissionCandidate } from '../dist/core/design-mission.js';
import { modelConfiguration } from './model-client.js';
import { createMissionStore, MissionError, MISSION_BODY_LIMIT, cloneMission, missionSHA256, stableMissionJSON, missionWorkflowId, publicMission, requireMissionId } from './mission-store.js';
import { clampPublicMissionBudget, isPublicMissionScope, PUBLIC_MISSION_LIMITS } from './public-visitor-budget.js';

export const MISSION_API_VERSION = 1;
const json = (value, status = 200, extra = {}) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra } });
const encoder = new TextEncoder();
const text = (value, name, max) => { if (typeof value !== 'string' || !value.trim() || value.length > max) throw new MissionError('invalid_request', `${name}须为 1–${max} 字符的文本。`); return value.trim(); };
const object = (value, keys) => { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw new MissionError('invalid_request', '请求包含未支持的字段。'); return value; };
const expectedRevision = value => { if (!Number.isSafeInteger(value) || value < 1) throw new MissionError('revision_required', '请带上当前任务版本再提交。', 409); return value; };
const mutableStatuses = new Set(['awaiting_selection', 'completed', 'paused', 'failed', 'blocked']);
export function normalizeMissionBudget(input = {}) {
  object(input, ['maxModelCalls', 'maxRounds', 'maxRepairPasses', 'maxRenderJobs', 'maxTensorJobs']);
  const bounds = { maxModelCalls: [6, 1, 12], maxRounds: [3, 1, 6], maxRepairPasses: [2, 0, 4], maxRenderJobs: [1, 0, 3], maxTensorJobs: [1, 0, 3] }, result = {};
  for (const [key, [fallback, min, max]] of Object.entries(bounds)) {
    const value = input[key] ?? fallback;
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new MissionError('invalid_budget', `${key}须为 ${min}–${max} 的整数。`);
    result[key] = value;
  }
  return { ...result, consumed: { modelCalls: 0, rounds: 1, repairPasses: 0, renderJobs: 0, tensorJobs: 0 } };
}
export async function authorizedMissionScope(request, env) {
  const authorization = request.headers.get('Authorization') || '';
  const validSecret = value => typeof value === 'string' && value.length >= 32 && value.length <= 512;
  const privateSecret = validSecret(env.MISSION_SERVICE_TOKEN) ? env.MISSION_SERVICE_TOKEN : null;
  const publicSecret = validSecret(env.MISSION_PUBLIC_SERVICE_TOKEN) ? env.MISSION_PUBLIC_SERVICE_TOKEN : null;
  if ((!privateSecret && !publicSecret) || !authorization.startsWith('Bearer ') || authorization.length > 519) throw new MissionError('unauthorized', '设计任务服务只接受已授权的站点请求。', 401);
  if (privateSecret && publicSecret && privateSecret === publicSecret) throw new MissionError('service_token_configuration', '公共与私有任务凭据必须独立配置。', 503);
  const received = await missionSHA256(authorization.slice(7));
  const matches = async secret => {
    if (!secret) return false;
    const expected = await missionSHA256(secret);
    let difference = 0; for (let i = 0; i < expected.length; i++) difference |= received.charCodeAt(i) ^ expected.charCodeAt(i);
    return difference === 0;
  };
  const [privateMatch, publicMatch] = await Promise.all([matches(privateSecret), matches(publicSecret)]);
  if (!privateMatch && !publicMatch) throw new MissionError('unauthorized', '设计任务服务只接受已授权的站点请求。', 401);
  const ownerScope = request.headers.get('X-Mission-Owner-Scope');
  if (typeof ownerScope !== 'string' || !/^[A-Za-z0-9._:@/-]{8,200}$/.test(ownerScope)) throw new MissionError('owner_required', '设计任务需要受信任的用户身份。', 401);
  if (publicMatch && !isPublicMissionScope(ownerScope)) throw new MissionError('public_scope_required', '公共任务凭据只能访问对应的访客任务空间。', 403);
  if (env.MISSION_TRUSTED_ORIGIN && request.headers.get('Origin') && request.headers.get('Origin') !== env.MISSION_TRUSTED_ORIGIN) throw new MissionError('origin_forbidden', '设计任务请求来源不受信任。', 403);
  return ownerScope;
}
async function readJSON(request) {
  if (!(request.headers.get('Content-Type') || '').toLowerCase().startsWith('application/json')) throw new MissionError('invalid_content_type', '请求须使用 JSON。', 415);
  if (Number(request.headers.get('Content-Length')) > MISSION_BODY_LIMIT) throw new MissionError('request_too_large', '设计任务输入超过 8 MiB。', 413);
  const reader = request.body?.getReader(); if (!reader) throw new MissionError('invalid_request', '请求内容为空。');
  let bytes = 0; const parts = [];
  try { for (;;) { const { value, done } = await reader.read(); if (done) break; bytes += value.length; if (bytes > MISSION_BODY_LIMIT) { await reader.cancel(); throw new MissionError('request_too_large', '设计任务输入超过 8 MiB。', 413); } parts.push(value); } } finally { reader.releaseLock(); }
  const joined = new Uint8Array(bytes); let offset = 0; for (const part of parts) { joined.set(part, offset); offset += part.length; }
  try { return JSON.parse(new TextDecoder().decode(joined)); } catch { throw new MissionError('invalid_json', '任务请求不是有效 JSON。'); }
}
export function missionServiceStatus(env, options = {}) {
  const model = modelConfiguration(env), storage = !!(env.MISSION_DB?.prepare && env.MISSION_DB?.batch), workflow = typeof env.MISSION_WORKFLOW?.create === 'function';
  const external = options.executors?.configuration?.(env) || { render: { configured: false, provider: null, reason: '尚未连接 Blender 后台执行器。' }, tensor: { configured: false, provider: null, reason: '尚未连接外部 Tensor 求解器。' } };
  const reasons = [...(!storage ? ['设计任务数据库或对象存储未连接。'] : []), ...(!workflow ? ['持久工作流未连接。'] : []), ...(!model.configured ? ['设计模型未连接。'] : [])];
  return { apiVersion: MISSION_API_VERSION, configured: storage && workflow && model.configured, model: { configured: model.configured, provider: model.provider, name: model.model }, reasons,
    storage: { configured: storage, backend: env.MISSION_BUCKET?.get ? 'r2' : storage ? 'd1-chunked' : null },
    capabilities: { durableTasks: workflow && storage, immutableBrief: true, candidateBranches: true, geometryChecks: true, boundedRepair: true, sameSourceDelivery: true, render: external.render, tensor: external.tensor, engineeringApproved: false },
    limits: { maxRequestBytes: MISSION_BODY_LIMIT, maxModelCalls: 12, maxRounds: 6, maxRenderJobs: 3 } };
}
/** Idempotent outbox dispatcher; a scheduled handler retries transient create failures. */
export async function dispatchMissionOutbox(env, { store = createMissionStore(env), limit = 10, missionId } = {}) {
  if (typeof env.MISSION_WORKFLOW?.create !== 'function') return { dispatched: 0, failed: 0, unconfigured: true };
  const rows = (await store.pendingDispatch(limit)).filter(row => !missionId || row.mission_id === missionId); let dispatched = 0, failed = 0;
  for (const row of rows) {
    try {
      const mission = await store.get(row.owner_scope, row.mission_id);
      if (mission.epoch !== row.epoch || ['paused', 'cancelled', 'completed', 'awaiting_selection'].includes(mission.status)) { await store.recordDispatch(row.workflow_id, { status: 'superseded' }); continue; }
      try { await env.MISSION_WORKFLOW.create({ id: row.workflow_id, params: { missionId: row.mission_id, ownerScope: row.owner_scope, epoch: row.epoch, round: row.round } }); }
      catch (error) {
        // A network failure can arrive after create succeeded. Verify the exact instance before retrying.
        const instance = await env.MISSION_WORKFLOW.get(row.workflow_id); const status = await instance.status();
        if (!status || ['unknown', 'unknownId'].includes(status.status)) throw error;
      }
      await store.recordDispatch(row.workflow_id, { status: 'dispatched' }); dispatched++;
    } catch { await store.recordDispatch(row.workflow_id, { status: 'pending', error: '工作流投递暂时失败，后台会重试。' }); failed++; }
  }
  return { dispatched, failed };
}
async function interruptWorkflow(env, workflowId) {
  try { const instance = await env.MISSION_WORKFLOW?.get?.(workflowId); if (instance?.terminate) await instance.terminate(); } catch { /* The epoch CAS is authoritative even if remote termination races with completion. */ }
}
function reserveNewEpoch(mission) {
  mission.epoch += 1; mission.status = 'queued'; mission.stage = 'queued'; mission.blockers = [];
  for (const run of mission.modelRuns || []) if (run.status === 'running') { run.status = 'interrupted'; run.completedAt = null; run.outcome = 'unknown'; }
  mission.execution.lastError = null;
}
function budgetForModel(mission) {
  if (mission.budget.consumed.modelCalls >= mission.budget.maxModelCalls) throw new MissionError('budget_exhausted', '本任务的模型调用预算已用尽。原始预算已冻结，可另建任务继续。', 409);
}

export async function handleMissionRequest(request, env = {}, ctx = {}, options = {}) {
  let ownerScope, store, requestedId;
  try {
    ownerScope = await authorizedMissionScope(request, env);
    const url = new URL(request.url), path = url.pathname.replace(/\/$/, ''), method = request.method.toUpperCase();
    if (path === '/api/missions/status' && method === 'GET') {
      const status = missionServiceStatus(env, options);
      if (isPublicMissionScope(ownerScope)) {
        status.limits = {...status.limits, ...PUBLIC_MISSION_LIMITS};
        status.publicAccess = true;
        status.visitorSessionDays = 30;
        status.visitorBudget = {maxRounds: PUBLIC_MISSION_LIMITS.maxRounds, maxModelCalls: PUBLIC_MISSION_LIMITS.maxModelCalls};
      }
      return json(status);
    }
    store = options.store || createMissionStore(env, options);
    if (path === '/api/missions' && method === 'GET') return json({ missions: await store.list(ownerScope) });
    if (path === '/api/missions' && method === 'POST') {
      const config = missionServiceStatus(env, options);
      if (!config.configured) throw new MissionError('mission_unconfigured', config.reasons.join(' '), 503);
      const input = object(await readJSON(request), ['project', 'brief', 'title', 'budget', 'idempotencyKey']);
      const project = normalizeBuildingProject(input.project), brief = text(input.brief, '任务书', 6000), title = input.title ? text(input.title, '任务名称', 160) : `${project.name} · AI 设计任务`;
      const budget = normalizeMissionBudget(isPublicMissionScope(ownerScope) ? clampPublicMissionBudget(input.budget) : input.budget), requirements = createMissionRequirements(project, brief);
      const key = input.idempotencyKey ?? request.headers.get('Idempotency-Key') ?? crypto.randomUUID();
      if (typeof key !== 'string' || !/^[A-Za-z0-9_.:-]{8,160}$/.test(key)) throw new MissionError('invalid_request', '提交标识无效。');
      const requestHash = await missionSHA256(stableMissionJSON({ project, brief, title, budget }));
      const existing = await store.findCreation(ownerScope, key);
      if (existing) {
        if (existing.requestHash !== requestHash) throw new MissionError('idempotency_conflict', '此提交标识已用于不同的任务内容。', 409);
        return json({ mission: publicMission(await store.get(ownerScope, existing.mission.id, { withEvents: true })), replayed: true });
      }
      const mission = { id: `m_${crypto.randomUUID()}`, ownerScope, title, brief, originalProject: project, requirements, budget, revision: 1, status: 'queued', stage: 'queued', round: 1, epoch: 1,
        candidates: [], branches: [], artifacts: [], modelRuns: [], blockers: [], selectedCandidateId: null, engineeringApproved: false,
        execution: { kind: 'generate', checkpoint: 'pending', plan: null, phaseEvidence: [], lastError: null, startedAt: null, completedAt: null },
        unverified: ['尚未执行真实项目规范审查与专业签审。', 'Blender 和外部 Tensor 结果须有实际执行证据。'] };
      const created = await store.create(mission, { key, requestHash });
      await dispatchMissionOutbox(env, { store, missionId: created.mission.id, limit: 50 });
      return json({ mission: publicMission(await store.get(ownerScope, created.mission.id, { withEvents: true })), replayed: !created.created }, created.created ? 202 : 200);
    }
    const match = path.match(/^\/api\/missions\/([^/]+)(?:\/(control|feedback|select|artifacts)(?:\/(.+))?)?$/);
    if (!match) throw new MissionError('not_found', '没有找到这个任务接口。', 404);
    requestedId = requireMissionId(match[1]);
    if (method === 'GET' && !match[2]) return json({ mission: publicMission(await store.get(ownerScope, requestedId, { withEvents: true })) });
    if (method === 'GET' && match[2] === 'artifacts' && match[3]) {
      const mission = await store.get(ownerScope, requestedId), { descriptor, bytes } = await store.readArtifact(mission, decodeURIComponent(match[3]));
      return new Response(bytes, { headers: { 'Content-Type': descriptor.mime, 'Content-Length': String(bytes.length), 'Content-Disposition': `attachment; filename="${descriptor.filename}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Source-SHA256': descriptor.sourceHash, 'X-Artifact-SHA256': descriptor.sha256 } });
    }
    if (method !== 'POST' || !['control', 'feedback', 'select'].includes(match[2])) throw new MissionError('method_not_allowed', '此任务接口不支持这个方法。', 405);
    const input = await readJSON(request), revision = expectedRevision(input.expectedRevision);
    if (match[2] === 'control') {
      object(input, ['action', 'expectedRevision']);
      if (!['pause', 'resume', 'cancel'].includes(input.action)) throw new MissionError('invalid_action', '任务操作无效。');
      let interrupted;
      await store.mutate(ownerScope, requestedId, (next, current) => {
        if (input.action === 'resume') {
          if (!['paused', 'failed', 'blocked'].includes(current.status)) throw new MissionError('invalid_state', '当前状态不能恢复。', 409);
          if (['pending', 'planning'].includes(current.execution.checkpoint)) budgetForModel(current);
          reserveNewEpoch(next);
          return { type: 'mission.resumed', message: '已恢复任务，将从持久检查点继续执行。', data: { checkpoint: next.execution.checkpoint } };
        }
        if (input.action === 'pause' && !['queued', 'running'].includes(current.status)) throw new MissionError('invalid_state', '当前状态不能暂停。', 409);
        if (input.action === 'cancel' && ['completed', 'cancelled'].includes(current.status)) throw new MissionError('invalid_state', '当前状态不能取消。', 409);
        interrupted = missionWorkflowId(current); next.epoch++; next.status = input.action === 'pause' ? 'paused' : 'cancelled'; next.stage = next.status;
        for (const run of next.modelRuns || []) if (run.status === 'running') { run.status = 'interrupted'; run.outcome = 'unknown'; }
        return { type: `mission.${next.status}`, message: next.status === 'paused' ? '任务已暂停，已提交的外部请求仍可能计费，返回结果不会覆盖新状态。' : '任务已取消，旧执行结果不能再写入任务。', data: { checkpoint: next.execution.checkpoint } };
      }, { expectedRevision: revision, dispatch: input.action === 'resume' });
      if (interrupted) await interruptWorkflow(env, interrupted);
      if (input.action === 'resume') await dispatchMissionOutbox(env, { store, missionId: requestedId, limit: 50 });
    } else if (match[2] === 'feedback') {
      object(input, ['text', 'candidateId', 'expectedRevision']); const feedback = text(input.text, '反馈', 6000);
      await store.mutate(ownerScope, requestedId, (next, current) => {
        if (!mutableStatuses.has(current.status)) throw new MissionError('invalid_state', '请等待当前轮次完成或暂停后再反馈。', 409);
        const candidate = current.candidates.find(c => c.id === (input.candidateId || current.selectedCandidateId || current.candidates[0]?.id));
        if (!candidate?.project) throw new MissionError('candidate_required', '请先生成可编辑候选方案，再提交反馈。', 409);
        budgetForModel(current); if (current.round >= current.budget.maxRounds) throw new MissionError('budget_exhausted', '本任务的迭代轮次预算已用尽。', 409);
        next.round++; next.budget.consumed.rounds++; reserveNewEpoch(next); next.selectedCandidateId = null;
        next.execution = { kind: 'feedback', checkpoint: 'pending', plan: null, parentCandidateId: candidate.id, feedback, phaseEvidence: [], lastError: null, startedAt: null, completedAt: null };
        return { type: 'mission.feedback', message: '反馈已保存，后台将生成新的候选分支并重新检查。', data: { text: feedback, candidateId: candidate.id, round: next.round } };
      }, { expectedRevision: revision, dispatch: true });
      await dispatchMissionOutbox(env, { store, missionId: requestedId, limit: 50 });
    } else {
      object(input, ['candidateId', 'expectedRevision']); text(input.candidateId, '候选标识', 160);
      const external = options.executors?.configuration?.(env) || {}, launchExternal = external.render?.configured || external.tensor?.configured;
      await store.mutate(ownerScope, requestedId, (next, current) => {
        if (!['awaiting_selection', 'completed', 'paused', 'blocked'].includes(current.status)) throw new MissionError('invalid_state', '请等待候选检查完成后再选定。', 409);
        const candidate = current.candidates.find(c => c.id === input.candidateId);
        if (!candidate?.project) throw new MissionError('candidate_not_found', '候选方案不存在或没有可编辑模型。', 404);
        if (candidate.delivery?.status !== 'completed') throw new MissionError('candidate_delivery_pending', '候选交付文件尚未生成齐全，请先恢复任务，待同源文件完成后再选择此方向。', 409);
        const evaluation = evaluateMissionCandidate(candidate, current.requirements);
        if (candidate.source?.key !== current.requirements.source.key || candidate.source?.requirementsHash !== current.requirements.hash || !evaluation.executed || evaluation.checks.some(check => check.status === 'fail' && ['canonical-model', 'frozen-requirements'].includes(check.code))) throw new MissionError('gate_failed', '候选模型或冻结要求不匹配，不能选择此方向。', 422);
        next.selectedCandidateId = candidate.id; next.artifacts = cloneMission(candidate.artifacts || []); next.epoch++;
        next.blockers = evaluation.checks.filter(check => check.status === 'fail').map(check => ({ candidateId: candidate.id, code: check.code, message: check.message, objectIds: check.objectIds || [] }));
        next.status = launchExternal ? 'queued' : evaluation.counts.fail ? 'blocked' : 'completed'; next.stage = launchExternal ? 'queued' : evaluation.counts.fail ? 'awaiting_selection' : 'completed';
        if (launchExternal) next.execution = { kind: 'finalize', checkpoint: 'selected', parentCandidateId: candidate.id, activeCandidateIds: [candidate.id], phaseEvidence: [], lastError: null, startedAt: null, completedAt: null };
        else next.execution.completedAt = store.now();
        return { type: 'candidate.selected', message: evaluation.counts.fail ? '已选择深化方向，实际失败检查仍需解决；当前成果可下载并继续反馈。' : '已选定本轮方向，同源模型与图纸可交付，专业审查仍待核验。', data: { candidateId: candidate.id, sourceHash: candidate.sourceHash, counts: evaluation.counts, engineeringApproved: false } };
      }, { expectedRevision: revision, dispatch: !!launchExternal });
      if (launchExternal) await dispatchMissionOutbox(env, { store, missionId: requestedId, limit: 50 });
    }
    return json({ mission: publicMission(await store.get(ownerScope, requestedId, { withEvents: true })) });
  } catch (error) {
    let mission = error.mission;
    if (error.code === 'revision_conflict' && !mission && store && ownerScope && requestedId) { try { mission = await store.get(ownerScope, requestedId, { withEvents: true }); } catch {} }
    const known = error instanceof MissionError || error instanceof RangeError || error instanceof TypeError || error.name === 'MissionBlobError';
    return json({ error: { code: error.code || (known ? 'invalid_request' : 'mission_service_error'), message: known ? String(error.message).slice(0, 1200) : '设计任务服务暂时不可用，请稍后重试。' }, ...(mission ? { mission: publicMission(mission) } : {}) }, error.status || (known ? 400 : 503));
  }
}
