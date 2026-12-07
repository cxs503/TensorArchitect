/** Workflows performs only lightweight orchestration. Durable Objects execute real BIM CPU/IO. */
import { WorkflowEntrypoint, DurableObject } from 'cloudflare:workers';
import { handleMissionRequest, dispatchMissionOutbox, authorizedMissionScope } from './mission-service.js';
import { executeMissionWorkflow, runMissionPhase, failMissionExecution, normalizeMissionExecutionRef } from './mission-runner.js';
import { createMissionStore, MissionError } from './mission-store.js';
import { missionExecutorConfiguration, executeMissionRender, executeMissionTensor } from './mission-executors.js';
import { handleAgentRequest, reconcileAgentTasks } from './agent-service.js';
export { AgentTaskCoordinator } from './agent-worker.js';
const executors = { configuration: missionExecutorConfiguration, render: executeMissionRender, tensor: executeMissionTensor };
const envelope = async fn => { try { return { ok: true, value: await fn() }; } catch (error) { return { ok: false, error: { code: error.code || 'execution_failed', message: String(error.message || '后台执行失败。').slice(0, 1200), status: error.status || 503 } }; } };
const unwrap = result => { if (!result?.ok) throw new MissionError(result?.error?.code || 'coordinator_failed', result?.error?.message || '后台协调器未返回结果。', result?.error?.status || 503); return result.value; };
export class DesignMissionWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    const ref = normalizeMissionExecutionRef(event.payload), stub = this.env.MISSION_COORDINATOR.getByName(`mission:${ref.missionId}`);
    return executeMissionWorkflow({ payload: ref }, step, this.env, {
      executePhase: async phase => unwrap(await stub.executePhase(ref, phase)),
      readReference: async () => unwrap(await stub.readReference(ref)),
      failExecution: async error => unwrap(await stub.failExecution(ref, { code: error.code || 'execution_failed', message: String(error.message || '后台执行失败。').slice(0, 1200) }))
    });
  }
}
/** Per-mission CPU executor or per-owner HTTP API coordinator. D1/R2 remain authoritative. */
export class DesignMissionCoordinator extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS coordinator_binding (binding_key TEXT PRIMARY KEY, binding_value TEXT NOT NULL)'); });
  }
  assertBinding(key, value) {
    const rows = this.ctx.storage.sql.exec('SELECT binding_value FROM coordinator_binding WHERE binding_key = ?', key).toArray();
    if (rows.length && rows[0].binding_value !== value) throw new MissionError('coordinator_scope', '后台协调器身份与任务不匹配。', 403);
    if (!rows.length) this.ctx.storage.sql.exec('INSERT INTO coordinator_binding(binding_key, binding_value) VALUES (?, ?)', key, value);
  }
  async handleApi(request) {
    const ownerScope = await authorizedMissionScope(request, this.env); this.assertBinding('ownerScope', ownerScope);
    return handleMissionRequest(request, this.env, this.ctx, { executors });
  }
  async executePhase(ref, phase) {
    return envelope(async () => {
      ref = normalizeMissionExecutionRef(ref); this.assertBinding('missionId', ref.missionId); this.assertBinding('ownerScope', ref.ownerScope);
      return runMissionPhase(ref, phase, this.env, { executors,
        writeArtifact: async (reference, candidateId, file) => unwrap(await this.env.MISSION_COORDINATOR.getByName(`artifacts:${ref.missionId}`).writeArtifact(reference, candidateId, file))
      });
    });
  }
  async writeArtifact(ref, candidateId, file) {
    return envelope(async () => {
      ref = normalizeMissionExecutionRef(ref); this.assertBinding('missionId', ref.missionId); this.assertBinding('ownerScope', ref.ownerScope);
      const store = createMissionStore(this.env), mission = await store.get(ref.ownerScope, ref.missionId);
      if (mission.epoch !== ref.epoch || mission.round !== ref.round || !['queued', 'running'].includes(mission.status)) throw new MissionError('stale_execution', '外部成果写入已被新状态替代。', 409);
      const candidate = mission.candidates.find(c => c.id === candidateId);
      if (!candidate?.project || candidateId !== mission.selectedCandidateId) throw new MissionError('candidate_missing', '外部成果与选定候选不匹配。', 409);
      return store.putArtifact(mission, candidate, file);
    });
  }
  async readReference(ref) {
    return envelope(async () => {
      ref = normalizeMissionExecutionRef(ref); this.assertBinding('missionId', ref.missionId); this.assertBinding('ownerScope', ref.ownerScope);
      const mission = await createMissionStore(this.env).get(ref.ownerScope, ref.missionId);
      if (mission.epoch !== ref.epoch || mission.round !== ref.round || !['queued', 'running'].includes(mission.status)) throw new MissionError('stale_execution', '工作流已被新状态替代。', 409);
      return { kind: mission.execution.kind, candidatePlanIds: mission.execution.kind === 'feedback' ? ['feedback'] : mission.execution.plan?.candidates?.map(c => c.id) || [], repairPasses: mission.execution.repairPassLimit ?? Math.max(0, mission.budget.maxRepairPasses - mission.budget.consumed.repairPasses), deliveryBatches: Math.ceil((mission.originalProject.levels.length + 4) / 2) };
    });
  }
  async failExecution(ref, error) {
    return envelope(async () => { ref = normalizeMissionExecutionRef(ref); this.assertBinding('missionId', ref.missionId); this.assertBinding('ownerScope', ref.ownerScope); return failMissionExecution(ref, this.env, error); });
  }
  async reconcile() { return envelope(() => reconcileMissionWorkflows(this.env)); }
}
export async function reconcileMissionWorkflows(env) {
  const store = createMissionStore(env), dispatched = await dispatchMissionOutbox(env, { store, limit: 2 });
  const rows = (await env.MISSION_DB.prepare("SELECT id, owner_scope, workflow_id, epoch, round FROM design_missions WHERE status IN ('queued','running') ORDER BY updated_at ASC LIMIT 2").all()).results || [];
  let reconciled = 0;
  for (const row of rows) {
    try {
      const instance = await env.MISSION_WORKFLOW.get(row.workflow_id), status = await instance.status();
      if (['errored', 'terminated'].includes(status?.status)) { await failMissionExecution({ missionId: row.id, ownerScope: row.owner_scope, epoch: row.epoch, round: row.round }, env, { code: 'workflow_runtime_failed', message: '云端持久工作流已停止。执行记录已保留，可在剩余预算内恢复。' }, { store }); reconciled++; }
    } catch { /* A transient status lookup cannot change the authoritative design state. */ }
  }
  return { ...dispatched, reconciled };
}
export default {
  async fetch(request, env, ctx = {}) {
    try {
      const ownerScope = await authorizedMissionScope(request, env);
      const path=new URL(request.url).pathname;
      if(path==='/api/agent'||path.startsWith('/api/agent/'))return handleAgentRequest(request,env,ctx);
      // Authenticated reads use immutable snapshots and never enqueue work.
      // A status probe or a new browser's empty list must not create an owner DO.
      if (request.method === 'GET') return handleMissionRequest(request, env, {}, {executors});
      if (!env.MISSION_COORDINATOR?.getByName) return new Response(JSON.stringify({ error: { code: 'coordinator_unconfigured', message: '设计任务协调器尚未连接。' } }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      return await env.MISSION_COORDINATOR.getByName(`owner:${ownerScope}`).handleApi(request);
    } catch (error) {
      return new Response(JSON.stringify({ error: { code: error.code || 'mission_service_error', message: error.code ? String(error.message).slice(0, 1200) : '设计任务服务暂时不可用。' } }), { status: error.status || 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
  },
  scheduled(_event, env, ctx) {
    // Start both recovery paths independently; one failure must not prevent the
    // other task family from receiving its durable execution alarm.
    ctx.waitUntil(Promise.allSettled([
      Promise.resolve().then(()=>env.MISSION_COORDINATOR.getByName('dispatch-reconciliation').reconcile()).then(unwrap),
      reconcileAgentTasks(env)
    ]).then(results=>{
      const failure=results.find(result=>result.status==='rejected');
      if(failure)throw failure.reason;
      return results.map(result=>result.value);
    }));
  }
};
