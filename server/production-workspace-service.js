/** Owned production inputs in D1. Computation output is deliberately excluded. */
import {normalizeDesignProduction} from '../dist/core/design-production.js';
import {canonicalJSON, sha256} from '../dist/core/production-data.js';

export const PRODUCTION_CLOUD_LIMITS = Object.freeze({snapshotBytes: 1_900_000, requestBytes: 1_965_536, workspaces: 100, revisions: 500, ownerStorageBytes: 64 * 1024 * 1024});
const encoder = new TextEncoder();
const HEAD = 'id, name, synthetic, revision, bytes, sha256, created_at, updated_at';
const HISTORY = 'workspace_id AS id, name, synthetic, revision, bytes, sha256, created_at, created_at AS updated_at';
const totalBytesSQL = '(COALESCE((SELECT SUM(bytes) FROM production_workspaces WHERE owner_id = ?), 0) + COALESCE((SELECT SUM(bytes) FROM production_workspace_revisions WHERE owner_id = ?), 0))';
class WorkspaceError extends Error {
  constructor(status, code, message, details = {}) { super(message); Object.assign(this, {status, code, details}); }
}
const fail = (status, code, message, details) => { throw new WorkspaceError(status, code, message, details); };
const json = (value, status = 200, headers = {}) => Response.json(value, {status, headers: {'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers}});
const rows = result => Array.isArray(result?.results) ? result.results : [];
const changes = result => Number(result?.meta?.changes ?? 0);
const metadata = row => ({id: row.id, name: row.name, synthetic: row.synthetic === 1, revision: row.revision, bytes: row.bytes, sha256: row.sha256, createdAt: row.created_at, updatedAt: row.updated_at});
const record = row => row ? {...metadata(row), workspace: JSON.parse(row.workspace_json)} : null;
const ID_PATTERN = /^production-[a-f0-9]{32}$/;
function revision(value) { if (!Number.isSafeInteger(value) || value < 1 || value > PRODUCTION_CLOUD_LIMITS.revisions) fail(400, 'INVALID_REVISION', '请提供已读取的云端修订号 expectedRevision。'); return value; }
function syntheticFlag(value) { if (value !== undefined && typeof value !== 'boolean') fail(400, 'INVALID_SYNTHETIC', '合成算例标记必须是布尔值。'); return value === true ? 1 : 0; }
function identity(request) {
  const owner = request.headers.get('oai-authenticated-user-id');
  if (!owner || owner.length > 512 || /[\u0000-\u001f\u007f]/.test(owner)) fail(401, 'AUTHENTICATION_REQUIRED', '请重新打开平台以建立有效会话。');
  const origin = request.headers.get('origin'), write = ['POST', 'PUT'].includes(request.method);
  if ((origin && origin !== new URL(request.url).origin) || (write && !origin) || request.headers.get('sec-fetch-site') === 'cross-site') fail(403, 'ORIGIN_REJECTED', '请在本平台内访问云端工作区。');
  return owner;
}
async function requestJSON(request, allowed) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) fail(415, 'JSON_REQUIRED', '请提交 JSON 工作区。');
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > PRODUCTION_CLOUD_LIMITS.requestBytes)) fail(413, 'WORKSPACE_TOO_LARGE', '云端请求超过大小上限。', {limits: PRODUCTION_CLOUD_LIMITS});
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'INVALID_JSON', '工作区正文不能为空。');
  const chunks = []; let count = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read(); if (done) break;
      count += value.byteLength;
      if (count > PRODUCTION_CLOUD_LIMITS.requestBytes) { void reader.cancel().catch(() => {}); fail(413, 'WORKSPACE_TOO_LARGE', '云端请求超过大小上限。', {limits: PRODUCTION_CLOUD_LIMITS}); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(count); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
  catch { fail(400, 'INVALID_JSON', '请求必须是有效 UTF-8 JSON。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) fail(400, 'INVALID_JSON', '请求包含未知字段或不是 JSON 对象。');
  return value;
}
async function snapshot(input, normalize) {
  let workspace;
  try { workspace = normalize(input); }
  catch (error) { fail(422, 'INVALID_WORKSPACE', error.message || '工作区未通过格式校验。'); }
  const workspaceJSON = canonicalJSON(workspace), bytes = encoder.encode(workspaceJSON).byteLength;
  if (bytes > PRODUCTION_CLOUD_LIMITS.snapshotBytes) fail(413, 'WORKSPACE_TOO_LARGE', '工作区超过云端单版本 1,900,000 字节上限，请使用本机保存或文件备份。', {bytes, limits: PRODUCTION_CLOUD_LIMITS});
  return {workspace, workspaceJSON, bytes, sha256: await sha256(workspaceJSON), name: workspace.name};
}
function database(env) {
  if (!env?.DB?.prepare || !env.DB.batch) fail(503, 'STORAGE_UNCONFIGURED', '云端工作区存储尚未配置；本机保存和文件下载仍可使用。', {configured: false, available: false, limits: PRODUCTION_CLOUD_LIMITS});
  return env.DB;
}
export function createProductionWorkspaceService({normalize = normalizeDesignProduction, now = () => new Date().toISOString()} = {}) {
  return {
    async fetch(request, env = {}) {
      try {
        const path = new URL(request.url).pathname;
        const match = /^\/api\/production-workspaces(?:\/([^/]+)(?:\/revisions(?:\/([^/]+))?)?)?$/.exec(path);
        if (!match) return json({error: {code: 'NOT_FOUND', message: '未知工作区接口。'}}, 404);
        const owner = identity(request), db = database(env), id = match[1], revisionPath = match[2], isHistory = /\/revisions(?:\/[^/]+)?$/.test(path);
        if (id === 'status' && path === '/api/production-workspaces/status') {
          if (request.method !== 'GET') return json({error: {code: 'METHOD_NOT_ALLOWED', message: '请求方法不支持。'}}, 405, {allow: 'GET'});
          await db.prepare('SELECT p.id FROM production_workspaces p LEFT JOIN production_workspace_revisions r ON r.workspace_id = p.id AND r.owner_id = p.owner_id AND r.revision = p.revision WHERE p.owner_id = ? LIMIT 1').bind(owner).all();
          const triggers = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name IN ('production_workspace_revisions_immutable_update', 'production_workspace_revisions_immutable_delete')").all();
          if (rows(triggers).length !== 2) throw new Error('History migrations incomplete');
          return json({configured: true, available: true, authenticated: true, storage: 'd1', limits: PRODUCTION_CLOUD_LIMITS, identityScope: owner.startsWith('public-visitor:') ? 'browser-visitor-session' : 'authenticated-owner', calculatedResultsStored: false});
        }
        if (id && !ID_PATTERN.test(id)) fail(400, 'INVALID_ID', '云端工作区 ID 无效。');
        if (!id && request.method === 'GET') {
          const result = await db.prepare('SELECT ' + HEAD + ' FROM production_workspaces WHERE owner_id = ? ORDER BY updated_at DESC, id ASC LIMIT ' + (PRODUCTION_CLOUD_LIMITS.workspaces + 1)).bind(owner).all();
          return json({workspaces: rows(result).slice(0, PRODUCTION_CLOUD_LIMITS.workspaces).map(metadata), truncated: rows(result).length > PRODUCTION_CLOUD_LIMITS.workspaces});
        }
        if (!id && request.method === 'POST') {
          const input = await requestJSON(request, ['workspace', 'requestId', 'synthetic']);
          if (typeof input.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(input.requestId)) fail(400, 'INVALID_REQUEST_ID', '创建工作区需要 1–80 个字符的 requestId，用于安全重试。');
          const synthetic = syntheticFlag(input.synthetic);
          const value = await snapshot(input.workspace, normalize), timestamp = now(), documentId = 'production-' + (await sha256(owner + '\0' + input.requestId)).slice(0, 32);
          const result = await db.batch([
            db.prepare('INSERT INTO production_workspaces (id, owner_id, name, synthetic, revision, workspace_json, bytes, sha256, created_at, updated_at) SELECT ?, ?, ?, ?, 1, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM production_workspaces WHERE owner_id = ?) < ' + PRODUCTION_CLOUD_LIMITS.workspaces + ' AND ' + totalBytesSQL + ' + ? <= ' + PRODUCTION_CLOUD_LIMITS.ownerStorageBytes + ' ON CONFLICT(id) DO NOTHING').bind(documentId, owner, value.name, synthetic, value.workspaceJSON, value.bytes, value.sha256, timestamp, timestamp, owner, owner, owner, value.bytes * 2),
            db.prepare('INSERT INTO production_workspace_revisions (workspace_id, owner_id, name, synthetic, revision, workspace_json, bytes, sha256, created_at) SELECT id, owner_id, name, synthetic, revision, workspace_json, bytes, sha256, created_at FROM production_workspaces WHERE id = ? AND owner_id = ? AND revision = 1 AND changes() = 1').bind(documentId, owner),
            db.prepare('SELECT ' + HEAD + ' FROM production_workspaces WHERE id = ? AND owner_id = ?').bind(documentId, owner),
            db.prepare('SELECT ' + HISTORY + ', workspace_json FROM production_workspace_revisions WHERE workspace_id = ? AND owner_id = ? AND revision = 1').bind(documentId, owner),
          ]);
          const currentHead = rows(result[2])[0], initial = record(rows(result[3])[0]);
          if (!initial) fail(429, 'STORAGE_LIMIT', '当前会话的工作区数量或累计存储已达上限，请下载本地备份。', {limits: PRODUCTION_CLOUD_LIMITS});
          if (initial.sha256 !== value.sha256 || initial.synthetic !== Boolean(synthetic)) fail(409, 'REQUEST_ID_CONFLICT', '该创建标识已保存不同内容；请读取原工作区或使用新的副本标识。');
          if (changes(result[0]) === 1 && changes(result[1]) !== 1) throw new Error('History creation did not commit');
          return json({record: initial, head: metadata(currentHead), replayed: changes(result[0]) === 0}, changes(result[0]) === 1 ? 201 : 200);
        }
        if (id && isHistory && request.method === 'GET') {
          let historyQuery;
          if (revisionPath !== undefined) {
            if (!/^[1-9]\d*$/.test(revisionPath)) fail(400, 'INVALID_REVISION', '历史修订号无效。');
            const r = revision(Number(revisionPath));
            historyQuery = db.prepare('SELECT ' + HISTORY + ', workspace_json FROM production_workspace_revisions WHERE workspace_id = ? AND owner_id = ? AND revision = ?').bind(id, owner, r);
          } else historyQuery = db.prepare('SELECT ' + HISTORY + ' FROM production_workspace_revisions WHERE workspace_id = ? AND owner_id = ? ORDER BY revision DESC LIMIT ' + PRODUCTION_CLOUD_LIMITS.revisions).bind(id, owner);
          // Head and history share one transactional read snapshot.
          const result = await db.batch([
            db.prepare('SELECT ' + HEAD + ' FROM production_workspaces WHERE id = ? AND owner_id = ?').bind(id, owner),
            historyQuery,
          ]);
          const head = rows(result[0])[0];
          if (!head) fail(404, 'NOT_FOUND', '云端工作区不存在或当前会话无权访问。');
          if (revisionPath !== undefined) {
            const row = rows(result[1])[0];
            if (!row) fail(404, 'NOT_FOUND', '历史版本不存在。');
            return json({record: record(row), head: metadata(head)});
          }
          return json({revisions: rows(result[1]).map(metadata), head: metadata(head)});
        }
        if (id && !isHistory && request.method === 'GET') {
          const row = await db.prepare('SELECT ' + HEAD + ', workspace_json FROM production_workspaces WHERE id = ? AND owner_id = ?').bind(id, owner).first();
          if (!row) fail(404, 'NOT_FOUND', '云端工作区不存在或当前会话无权访问。');
          return json({record: record(row), head: metadata(row)});
        }
        if (id && !isHistory && request.method === 'PUT') {
          const input = await requestJSON(request, ['workspace', 'expectedRevision', 'synthetic']), expected = revision(input.expectedRevision);
          const synthetic = syntheticFlag(input.synthetic), value = await snapshot(input.workspace, normalize), timestamp = now();
          const result = await db.batch([
            db.prepare('UPDATE production_workspaces SET name = ?, synthetic = ?, workspace_json = ?, bytes = ?, sha256 = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND owner_id = ? AND revision = ? AND revision < ' + PRODUCTION_CLOUD_LIMITS.revisions + ' AND ' + totalBytesSQL + ' + ? - bytes <= ' + PRODUCTION_CLOUD_LIMITS.ownerStorageBytes).bind(value.name, synthetic, value.workspaceJSON, value.bytes, value.sha256, timestamp, id, owner, expected, owner, owner, value.bytes * 2),
            db.prepare('INSERT INTO production_workspace_revisions (workspace_id, owner_id, name, synthetic, revision, workspace_json, bytes, sha256, created_at) SELECT id, owner_id, name, synthetic, revision, workspace_json, bytes, sha256, updated_at FROM production_workspaces WHERE id = ? AND owner_id = ? AND revision = ? AND changes() = 1').bind(id, owner, expected + 1),
            db.prepare('SELECT ' + HEAD + ', workspace_json FROM production_workspaces WHERE id = ? AND owner_id = ?').bind(id, owner),
          ]);
          const current = record(rows(result[2])[0]);
          if (!current) fail(404, 'NOT_FOUND', '云端工作区不存在或当前会话无权访问。');
          if (changes(result[0]) !== 1) {
            if (current.revision !== expected) return json({error: {code: 'REVISION_CONFLICT', message: '云端已有更新版本，本次输入没有覆盖它。请载入最新版本进行比较，或保存为副本。', expectedRevision: expected, actualRevision: current.revision}, current: metadata(rows(result[2])[0])}, 409);
            fail(429, 'STORAGE_LIMIT', '工作区修订数量或当前会话累计存储已达上限，请下载本地备份。', {limits: PRODUCTION_CLOUD_LIMITS});
          }
          if (changes(result[1]) !== 1 || current.revision !== expected + 1) throw new Error('Head and history did not commit together');
          return json({record: current, head: metadata(rows(result[2])[0])});
        }
        return json({error: {code: 'METHOD_NOT_ALLOWED', message: '请求方法不支持。'}}, 405, {allow: id ? (isHistory ? 'GET' : 'GET, PUT') : 'GET, POST'});
      } catch (error) {
        if (error instanceof WorkspaceError) return json({error: {code: error.code, message: error.message, ...error.details}, ...(error.details.configured === false ? error.details : {})}, error.status);
        return json({error: {code: 'STORAGE_UNAVAILABLE', message: '云端存储暂时不可用，本次保存未确认。请保留本机输入，读取云端状态后再重试。'}, configured: Boolean(env.DB), available: false, limits: PRODUCTION_CLOUD_LIMITS}, 503);
      }
    },
  };
}
export const handleProductionWorkspaceRequest = (request, env, options) => createProductionWorkspaceService(options).fetch(request, env);
