/** D1 CAS indexes + immutable, integrity checked R2 snapshots. No browser-driven work. */
import { createMissionObjectStore } from './mission-blob-store.js';
const encoder = new TextEncoder();
export const MISSION_BODY_LIMIT = 8 * 1024 * 1024;
export const MISSION_SNAPSHOT_LIMIT = 28 * 1024 * 1024;
export class MissionError extends Error {
  constructor(code, message, status = 400, detail = {}) { super(message); this.name = 'MissionError'; this.code = code; this.status = status; Object.assign(this, detail); }
}
export const cloneMission = value => structuredClone(value);
export function stableMissionJSON(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableMissionJSON).join(',') + ']';
  return '{' + Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => JSON.stringify(key) + ':' + stableMissionJSON(value[key])).join(',') + '}';
}
export async function missionSHA256(value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value;
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
}
export function missionImmutableInput(mission) {
  return { brief: mission.brief, originalProject: mission.originalProject, requirements: mission.requirements,
    budget: Object.fromEntries(Object.entries(mission.budget).filter(([key]) => key !== 'consumed')) };
}
export const missionWorkflowId = mission => `${mission.id}-r${mission.round}-e${mission.epoch}`;
const safeFile = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,150}$/.test(value);
export function requireMissionId(id) {
  if (typeof id !== 'string' || !/^m_[a-f0-9-]{36}$/.test(id)) throw new MissionError('not_found', '没有找到这个设计任务。', 404);
  return id;
}
function statusIndex(mission) {
  return [mission.revision, mission.status, mission.stage, mission.title, mission.updatedAt, mission._snapshotKey, mission._snapshotHash, missionWorkflowId(mission), mission.epoch, mission.round, mission.selectedCandidateId ?? null];
}

export function createMissionStore(env, options = {}) {
  const db = env.MISSION_DB, bucket = createMissionObjectStore(env), now = options.now || (() => new Date().toISOString());
  if (!db?.prepare || !db?.batch || !bucket?.get || !bucket?.put) throw new MissionError('storage_unconfigured', '设计任务存储尚未连接。', 503);
  async function storeSnapshot(mission) {
    const clean = cloneMission(mission); delete clean._snapshotKey; delete clean._snapshotHash; delete clean.events; delete clean._dispatch;
    // Preserve canonical BIM property order: the existing project identity also includes serialized extension maps.
    const text = JSON.stringify(clean), bytes = encoder.encode(text);
    if (bytes.byteLength > MISSION_SNAPSHOT_LIMIT) throw new MissionError('snapshot_too_large', '任务数据超过存储上限，请减少模型规模。', 413);
    const hash = await missionSHA256(bytes), key = `missions/${mission.id}/snapshots/${mission.revision}-${hash}.json`;
    await bucket.put(key, bytes, { httpMetadata: { contentType: 'application/json' }, customMetadata: { sha256: hash, missionId: mission.id }, onlyIf: new Headers({ 'if-none-match': '*' }) });
    return { key, hash };
  }
  async function readSnapshot(row) {
    const object = await bucket.get(row.snapshot_key);
    if (!object) throw new MissionError('snapshot_missing', '设计任务快照暂时无法读取。', 503);
    if (object.size > MISSION_SNAPSHOT_LIMIT) throw new MissionError('snapshot_corrupt', '设计任务快照大小无效。', 503);
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (await missionSHA256(bytes) !== row.snapshot_hash) throw new MissionError('snapshot_corrupt', '设计任务快照完整性校验失败。', 503);
    let mission; try { mission = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new MissionError('snapshot_corrupt', '设计任务快照无法解码。', 503); }
    if (mission.id !== row.id || mission.ownerScope !== row.owner_scope || mission.revision !== row.revision || mission.immutableHash !== row.immutable_hash || await missionSHA256(stableMissionJSON(missionImmutableInput(mission))) !== row.immutable_hash) throw new MissionError('snapshot_corrupt', '设计任务身份或冻结任务书不匹配。', 503);
    mission._snapshotKey = row.snapshot_key; mission._snapshotHash = row.snapshot_hash;
    return mission;
  }
  async function events(id) {
    const rows = (await db.prepare('SELECT id, revision, type, message, created_at, data_json FROM design_mission_events WHERE mission_id = ? ORDER BY revision ASC LIMIT 500').bind(id).all()).results;
    return (rows || []).map(row => ({ id: row.id, revision: row.revision, type: row.type, message: row.message, createdAt: row.created_at, data: JSON.parse(row.data_json) }));
  }
  async function get(ownerScope, id, { withEvents = false } = {}) {
    requireMissionId(id);
    const row = await db.prepare('SELECT * FROM design_missions WHERE id = ? AND owner_scope = ?').bind(id, ownerScope).first();
    if (!row) throw new MissionError('not_found', '没有找到这个设计任务。', 404);
    const mission = await readSnapshot(row);
    if (withEvents) {
      mission.events = await events(id);
      mission._dispatch = await db.prepare('SELECT status, attempts, last_error, updated_at FROM design_mission_dispatch WHERE workflow_id = ?').bind(missionWorkflowId(mission)).first();
    }
    return mission;
  }
  async function findCreation(ownerScope, key) {
    const row = await db.prepare('SELECT * FROM design_missions WHERE owner_scope = ? AND create_key = ?').bind(ownerScope, key).first();
    return row ? { mission: await readSnapshot(row), requestHash: row.request_hash } : null;
  }
  function eventStatement(mission, event, expectedSnapshotKey) {
    const id = `${mission.id}:${mission.revision}`, data = stableMissionJSON(event.data || {});
    if (encoder.encode(data).length > 65536) throw new MissionError('event_too_large', '任务执行记录超过上限。', 413);
    return db.prepare('INSERT OR IGNORE INTO design_mission_events (id, mission_id, revision, type, message, created_at, data_json) SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM design_missions WHERE id = ? AND revision = ? AND snapshot_key = ?)').bind(id, mission.id, mission.revision, event.type, String(event.message).slice(0, 2000), mission.updatedAt, data, mission.id, mission.revision, expectedSnapshotKey);
  }
  function dispatchStatement(mission, expectedSnapshotKey) {
    return db.prepare("INSERT OR IGNORE INTO design_mission_dispatch (workflow_id, mission_id, owner_scope, epoch, round, status, created_at, updated_at) SELECT ?, ?, ?, ?, ?, 'pending', ?, ? WHERE EXISTS (SELECT 1 FROM design_missions WHERE id = ? AND revision = ? AND snapshot_key = ?)").bind(missionWorkflowId(mission), mission.id, mission.ownerScope, mission.epoch, mission.round, mission.updatedAt, mission.updatedAt, mission.id, mission.revision, expectedSnapshotKey);
  }
  async function create(mission, { key, requestHash }) {
    mission.revision = 1; mission.createdAt = mission.updatedAt = now();
    mission.immutableHash = await missionSHA256(stableMissionJSON(missionImmutableInput(mission)));
    const snapshot = await storeSnapshot(mission); mission._snapshotKey = snapshot.key; mission._snapshotHash = snapshot.hash;
    try {
      await db.batch([
        db.prepare('INSERT INTO design_missions (id, owner_scope, create_key, request_hash, immutable_hash, revision, status, stage, title, created_at, updated_at, snapshot_key, snapshot_hash, workflow_id, epoch, round, selected_candidate_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(mission.id, mission.ownerScope, key, requestHash, mission.immutableHash, mission.revision, mission.status, mission.stage, mission.title, mission.createdAt, mission.updatedAt, snapshot.key, snapshot.hash, missionWorkflowId(mission), mission.epoch, mission.round, null),
        eventStatement(mission, { type: 'mission.created', message: '任务书和输入模型已冻结，等待后台工作流。', data: { immutableHash: mission.immutableHash } }, snapshot.key),
        dispatchStatement(mission, snapshot.key)
      ]);
    } catch (error) {
      const existing = await findCreation(mission.ownerScope, key);
      if (existing) {
        if (existing.requestHash !== requestHash) throw new MissionError('idempotency_conflict', '此提交标识已用于不同的任务内容。', 409);
        return { mission: existing.mission, created: false };
      }
      throw error;
    }
    return { mission, created: true };
  }
  async function save(current, next, event, { dispatch = false } = {}) {
    if (next.id !== current.id || next.ownerScope !== current.ownerScope || next.createdAt !== current.createdAt || await missionSHA256(stableMissionJSON(missionImmutableInput(next))) !== current.immutableHash) throw new MissionError('immutable_input', '任务书、需求、预算和原始模型已经冻结，不允许在执行中更改。', 409);
    next = cloneMission(next); delete next.events; delete next._dispatch;
    next.revision = current.revision + 1; next.updatedAt = now(); next.immutableHash = current.immutableHash;
    const snapshot = await storeSnapshot(next); next._snapshotKey = snapshot.key; next._snapshotHash = snapshot.hash;
    const statements = [db.prepare('UPDATE design_missions SET revision = ?, status = ?, stage = ?, title = ?, updated_at = ?, snapshot_key = ?, snapshot_hash = ?, workflow_id = ?, epoch = ?, round = ?, selected_candidate_id = ? WHERE id = ? AND owner_scope = ? AND revision = ? AND immutable_hash = ?').bind(...statusIndex(next), current.id, current.ownerScope, current.revision, current.immutableHash), eventStatement(next, event, snapshot.key)];
    if (dispatch) statements.push(dispatchStatement(next, snapshot.key));
    const result = await db.batch(statements);
    if (result[0]?.meta?.changes !== 1) throw new MissionError('revision_conflict', '任务已更新，请查看最新状态后重试。', 409);
    return next;
  }
  async function mutate(ownerScope, id, change, { expectedRevision, epoch, retries = 4, dispatch = false } = {}) {
    for (let attempt = 0; attempt < retries; attempt++) {
      const current = await get(ownerScope, id);
      if (expectedRevision !== undefined && current.revision !== expectedRevision) throw new MissionError('revision_conflict', '任务已更新，请查看最新状态后重试。', 409, { mission: current });
      if (epoch !== undefined && current.epoch !== epoch) throw new MissionError('stale_execution', '任务执行已被暂停、取消或新版本替代。', 409);
      const next = cloneMission(current), event = await change(next, current);
      if (!event) return current;
      try { return await save(current, next, event, { dispatch }); }
      catch (error) { if (error.code !== 'revision_conflict' || expectedRevision !== undefined || attempt + 1 === retries) throw error; }
    }
  }
  async function list(ownerScope, { limit = 30 } = {}) {
    const result = await db.prepare('SELECT id, title, revision, status, stage, created_at, updated_at, round, selected_candidate_id FROM design_missions WHERE owner_scope = ? ORDER BY updated_at DESC, id DESC LIMIT ?').bind(ownerScope, Math.min(50, Math.max(1, limit))).all();
    return (result.results || []).map(r => ({ id: r.id, title: r.title, revision: r.revision, status: r.status, stage: r.stage, createdAt: r.created_at, updatedAt: r.updated_at, round: r.round, selectedCandidateId: r.selected_candidate_id }));
  }
  async function putArtifact(mission, candidate, file) {
    if (!safeFile(file.filename) || typeof file.mime !== 'string') throw new MissionError('artifact_invalid', '交付文件元数据无效。', 500);
    const bytes = typeof file.content === 'string' ? encoder.encode(file.content) : file.bytes;
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 32 * 1024 * 1024) throw new MissionError('artifact_invalid', '交付文件内容为空或超过上限。', 500);
    const sha256 = await missionSHA256(bytes), id = `${candidate.id}-${sha256.slice(0, 20)}-${file.filename}`;
    const key = `missions/${mission.id}/artifacts/${sha256}/${file.filename}`;
    await bucket.put(key, bytes, { httpMetadata: { contentType: file.mime }, customMetadata: { sha256, sourceHash: candidate.sourceHash, missionId: mission.id }, onlyIf: new Headers({ 'if-none-match': '*' }) });
    return { id, name: file.name || file.filename, filename: file.filename, mime: file.mime, kind: file.kind || 'document', status: 'completed', candidateId: candidate.id, sourceHash: candidate.sourceHash, sourceRevision: candidate.project.revision, sha256, size: bytes.length, r2Key: key, url: `/api/missions/${mission.id}/artifacts/${encodeURIComponent(id)}` };
  }
  async function readArtifact(mission, artifactId) {
    const artifacts = [...(mission.artifacts || []), ...(mission.candidates || []).flatMap(c => c.artifacts || []), ...(mission.candidates || []).flatMap(c => c.render?.artifacts || []), ...(mission.candidates || []).flatMap(c => c.tensor?.artifacts || [])];
    const descriptor = artifacts.find(a => a.id === artifactId);
    if (!descriptor || descriptor.status !== 'completed' || !descriptor.r2Key?.startsWith(`missions/${mission.id}/artifacts/`)) throw new MissionError('not_found', '没有找到这个交付文件。', 404);
    const object = await bucket.get(descriptor.r2Key);
    if (!object) throw new MissionError('artifact_missing', '交付文件暂时无法读取。', 503);
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (bytes.length !== descriptor.size || await missionSHA256(bytes) !== descriptor.sha256) throw new MissionError('artifact_corrupt', '交付文件完整性校验失败。', 503);
    return { descriptor, bytes };
  }
  async function pendingDispatch(limit = 10) {
    return (await db.prepare("SELECT * FROM design_mission_dispatch WHERE status = 'pending' ORDER BY updated_at ASC LIMIT ?").bind(limit).all()).results || [];
  }
  async function recordDispatch(workflowId, { status, error = null }) {
    await db.prepare('UPDATE design_mission_dispatch SET status = ?, attempts = attempts + 1, last_error = ?, updated_at = ? WHERE workflow_id = ?').bind(status, error, now(), workflowId).run();
  }
  return { get, create, save, mutate, list, events, findCreation, putArtifact, readArtifact, pendingDispatch, recordDispatch, now, db, bucket };
}

export function publicMission(mission) {
  const result = cloneMission(mission);
  for (const key of ['ownerScope', 'originalProject', '_snapshotKey', '_snapshotHash', 'immutableHash', '_dispatch']) delete result[key];
  if (result.execution) {
    delete result.execution.plan; delete result.execution.messages; delete result.execution.rawResponses;
    result.execution.workflowId = missionWorkflowId(mission);
    result.execution.dispatch = mission._dispatch ? { status: mission._dispatch.status, attempts: mission._dispatch.attempts, error: mission._dispatch.last_error } : undefined;
  }
  for (const artifact of [...(result.artifacts || []), ...(result.candidates || []).flatMap(c => c.artifacts || []), ...(result.candidates || []).flatMap(c => c.render?.artifacts || []), ...(result.candidates || []).flatMap(c => c.tensor?.artifacts || [])]) delete artifact.r2Key;
  return result;
}
