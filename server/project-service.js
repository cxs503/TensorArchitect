/** User-owned building snapshots in Sites D1. Tables are created only by migrations. */
import {normalizeBuildingProject} from '../dist/core/building-project.js';

// D1's complete row/string limit is 2,000,000 bytes; leave room for row metadata.
export const CLOUD_PROJECT_MAX_BYTES = 1_900_000;
export const PROJECT_REQUEST_MAX_BYTES = CLOUD_PROJECT_MAX_BYTES + 64 * 1024;
const encoder = new TextEncoder();
const HEAD_COLUMNS = 'id, name, revision, bytes, sha256, created_at, updated_at';
const REVISION_COLUMNS = 'project_id AS id, name, revision, bytes, sha256, created_at, created_at AS updated_at';

class ProjectServiceError extends Error {
  constructor(status, code, message, details = {}) { super(message); this.status = status; this.code = code; this.details = details; }
}
const fail = (status, code, message, details) => { throw new ProjectServiceError(status, code, message, details); };
function json(value, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(value), {status, headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extraHeaders}});
}
function metadata(row) {
  return {id: row.id, name: row.name, revision: row.revision, bytes: row.bytes, sha256: row.sha256, createdAt: row.created_at, updatedAt: row.updated_at};
}
function record(row) { return row ? {...metadata(row), project: JSON.parse(row.project_json)} : null; }
function changed(result) { return Number(result?.meta?.changes ?? 0); }
function rows(result) { return Array.isArray(result?.results) ? result.results : []; }
function requireId(id) { if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(id)) fail(400, 'INVALID_ID', '云端文档 ID 无效。'); return id; }
function requireRevision(value) { if (!Number.isSafeInteger(value) || value < 1) fail(400, 'INVALID_REVISION', '请提供已读取的云端修订号 expectedRevision。'); return value; }
function identity(request) {
  const owner = request.headers.get('oai-authenticated-user-id');
  if (!owner || owner.length > 512 || /[\u0000-\u001f\u007f]/.test(owner)) fail(401, 'AUTHENTICATION_REQUIRED', '请登录后访问云端项目。');
  const origin = request.headers.get('origin'), fetchSite = request.headers.get('sec-fetch-site');
  if ((origin && origin !== new URL(request.url).origin) || fetchSite === 'cross-site') fail(403, 'ORIGIN_REJECTED', '请在本工作台内访问云端项目。');
  return owner;
}
async function requestJSON(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) fail(415, 'JSON_REQUIRED', '请提交 JSON 项目数据。');
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > PROJECT_REQUEST_MAX_BYTES) fail(413, 'PROJECT_TOO_LARGE', '云端请求超过大小上限。', {maxSnapshotBytes: CLOUD_PROJECT_MAX_BYTES});
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'INVALID_JSON', '项目请求正文不能为空。');
  const chunks = []; let total = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read(); if (done) break;
      total += value.byteLength;
      if (total > PROJECT_REQUEST_MAX_BYTES) { await reader.cancel(); fail(413, 'PROJECT_TOO_LARGE', '云端请求超过大小上限。', {maxSnapshotBytes: CLOUD_PROJECT_MAX_BYTES}); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
  catch { fail(400, 'INVALID_JSON', '项目请求不是有效 UTF-8 JSON。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'INVALID_JSON', '项目请求必须是 JSON 对象。');
  return value;
}
async function makeSnapshot(input, normalize, name) {
  let project;
  try { project = normalize(name === undefined ? input : {...input, name}); }
  catch (error) { fail(422, 'INVALID_PROJECT', error.message || '建筑项目未通过格式校验。'); }
  const projectJSON = JSON.stringify(project), bytes = encoder.encode(projectJSON).byteLength;
  if (bytes > CLOUD_PROJECT_MAX_BYTES) fail(413, 'PROJECT_TOO_LARGE', '此项目超过云端单版本 1,900,000 字节上限。本地项目和文件备份仍可使用。', {maxSnapshotBytes: CLOUD_PROJECT_MAX_BYTES, bytes});
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(projectJSON));
  const sha256 = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
  return {project, projectJSON, bytes, sha256, name: project.name};
}
function dbReady(env) {
  const database = env?.DB;
  if (!database?.prepare || !database?.batch) fail(503, 'STORAGE_UNCONFIGURED', '云端项目存储尚未配置。请继续使用本地项目库或文件备份。', {configured: false, available: false, maxSnapshotBytes: CLOUD_PROJECT_MAX_BYTES});
  return database;
}

export function createProjectService({normalize = normalizeBuildingProject, now = () => new Date().toISOString(), uuid = () => crypto.randomUUID()} = {}) {
  return {
    async fetch(request, env = {}) {
      try {
        const url = new URL(request.url), match = /^\/api\/projects(?:\/([^/]+)(?:\/revisions(?:\/([^/]+))?)?)?$/.exec(url.pathname);
        if (!match) return json({error: {code: 'NOT_FOUND', message: '未知项目接口。'}}, 404);
        const owner = identity(request), database = dbReady(env);
        const id = match[1], revisionPath = match[2], isRevisions = /\/revisions(?:\/[^/]+)?$/.test(url.pathname);
        if (id === 'status' && url.pathname === '/api/projects/status') {
          if (request.method !== 'GET') return json({error: {code: 'METHOD_NOT_ALLOWED', message: '请求方法不支持。'}}, 405, {allow: 'GET'});
          // A binding without its migrations must not be advertised as writable.
          await database.prepare('SELECT p.id FROM building_projects p LEFT JOIN building_project_revisions r ON r.project_id = p.id AND r.owner_id = p.owner_id AND r.revision = p.revision WHERE p.owner_id = ? LIMIT 1').bind(owner).all();
          return json({configured: true, available: true, maxSnapshotBytes: CLOUD_PROJECT_MAX_BYTES, storage: 'd1', authenticated: true});
        }
        if (!id && request.method === 'GET') {
          const result = await database.prepare(`SELECT ${HEAD_COLUMNS} FROM building_projects WHERE owner_id = ? ORDER BY updated_at DESC, id ASC LIMIT 1001`).bind(owner).all();
          return json({projects: rows(result).slice(0, 1000).map(metadata), truncated: rows(result).length > 1000});
        }
        if (!id && request.method === 'POST') {
          const input = await requestJSON(request);
          const value = await makeSnapshot(input.project, normalize, input.name), documentId = 'cloud-' + uuid(), timestamp = now();
          requireId(documentId);
          const results = await database.batch([
            database.prepare('INSERT INTO building_projects (id, owner_id, name, revision, project_json, bytes, sha256, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)').bind(documentId, owner, value.name, value.projectJSON, value.bytes, value.sha256, timestamp, timestamp),
            database.prepare('INSERT INTO building_project_revisions (project_id, owner_id, name, revision, project_json, bytes, sha256, created_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)').bind(documentId, owner, value.name, value.projectJSON, value.bytes, value.sha256, timestamp),
          ]);
          if (changed(results[0]) !== 1 || changed(results[1]) !== 1) throw new Error('Project creation did not commit both rows');
          return json({record: {id: documentId, name: value.name, revision: 1, project: value.project, bytes: value.bytes, sha256: value.sha256, createdAt: timestamp, updatedAt: timestamp}}, 201);
        }
        if (id) requireId(id);
        if (id && isRevisions && request.method === 'GET') {
          // Owner is checked on both the head and historical rows.
          const head = await database.prepare('SELECT id FROM building_projects WHERE id = ? AND owner_id = ?').bind(id, owner).first();
          if (!head) fail(404, 'NOT_FOUND', '云端项目不存在或当前账户无权访问。');
          if (revisionPath !== undefined) {
            if (!/^[1-9]\d*$/.test(revisionPath)) fail(400, 'INVALID_REVISION', '云端修订号无效。');
            const revision = requireRevision(Number(revisionPath));
            const row = await database.prepare(`SELECT ${REVISION_COLUMNS}, project_json FROM building_project_revisions WHERE project_id = ? AND owner_id = ? AND revision = ?`).bind(id, owner, revision).first();
            if (!row) fail(404, 'NOT_FOUND', '云端历史版本不存在。');
            return json({record: record(row)});
          }
          const result = await database.prepare(`SELECT ${REVISION_COLUMNS} FROM building_project_revisions WHERE project_id = ? AND owner_id = ? ORDER BY revision DESC LIMIT 1001`).bind(id, owner).all();
          return json({revisions: rows(result).slice(0, 1000).map(metadata), truncated: rows(result).length > 1000});
        }
        if (id && !isRevisions && request.method === 'GET') {
          const row = await database.prepare(`SELECT ${HEAD_COLUMNS}, project_json FROM building_projects WHERE id = ? AND owner_id = ?`).bind(id, owner).first();
          if (!row) fail(404, 'NOT_FOUND', '云端项目不存在或当前账户无权访问。');
          return json({record: record(row)});
        }
        if (id && !isRevisions && request.method === 'PUT') {
          const input = await requestJSON(request), expectedRevision = requireRevision(input.expectedRevision);
          const value = await makeSnapshot(input.project, normalize), timestamp = now();
          const results = await database.batch([
            database.prepare('UPDATE building_projects SET name = ?, project_json = ?, bytes = ?, sha256 = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND owner_id = ? AND revision = ?').bind(value.name, value.projectJSON, value.bytes, value.sha256, timestamp, id, owner, expectedRevision),
            // changes() refers to the preceding conditional UPDATE on the same atomic D1 batch.
            database.prepare('INSERT INTO building_project_revisions (project_id, owner_id, name, revision, project_json, bytes, sha256, created_at) SELECT id, owner_id, name, revision, project_json, bytes, sha256, updated_at FROM building_projects WHERE id = ? AND owner_id = ? AND revision = ? AND changes() = 1').bind(id, owner, expectedRevision + 1),
            database.prepare(`SELECT ${HEAD_COLUMNS}, project_json FROM building_projects WHERE id = ? AND owner_id = ?`).bind(id, owner),
          ]);
          const current = record(rows(results[2])[0]);
          if (!current) fail(404, 'NOT_FOUND', '云端项目不存在或当前账户无权访问。');
          if (changed(results[0]) !== 1) return json({error: {code: 'REVISION_CONFLICT', message: '云端已有更新版本。本次内容未覆盖云端，请比较后另存副本或读取最新版本。', expectedRevision, actualRevision: current.revision}, current}, 409);
          if (changed(results[1]) !== 1 || current.revision !== expectedRevision + 1) throw new Error('Revision and project head were not committed together');
          return json({record: current});
        }
        return json({error: {code: 'METHOD_NOT_ALLOWED', message: '请求方法不支持。'}}, 405, {allow: id ? (isRevisions ? 'GET' : 'GET, PUT') : 'GET, POST'});
      } catch (error) {
        if (error instanceof ProjectServiceError) {
          const body = {error: {code: error.code, message: error.message, ...error.details}};
          if (error.details.configured === false) Object.assign(body, error.details);
          return json(body, error.status);
        }
        // Database errors can contain SQL and values. Keep them server-side and never claim durability.
        return json({error: {code: 'STORAGE_UNAVAILABLE', message: '云端存储暂时不可用，本次保存未确认。请保留本地项目，稍后读取云端状态再重试。'}, configured: Boolean(env.DB), available: false, maxSnapshotBytes: CLOUD_PROJECT_MAX_BYTES}, 503);
      }
    },
  };
}

export async function handleProjectRequest(request, env, options) { return createProjectService(options).fetch(request, env); }
