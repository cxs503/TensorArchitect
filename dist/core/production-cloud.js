/** Same-origin cloud snapshots. Cloud identity is separate from engineering inputs. */
import {normalizeDesignProduction} from './design-production.js';
import {canonicalJSON, sha256} from './production-data.js';

const BASE = '/api/production-workspaces';
const MAX_SNAPSHOT = 1_900_000, MAX_RESPONSE = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const id = value => { if (typeof value !== 'string' || !/^production-[a-f0-9]{32}$/.test(value)) throw new TypeError('云端工作区编号无效'); return value; };
const rev = value => { if (!Number.isSafeInteger(value) || value < 1 || value > 500) throw new TypeError('云端修订号无效'); return value; };
export class ProductionCloudError extends Error {
  constructor(message, {status = 0, code = 'CLOUD_ERROR', current = null} = {}) { super(message); this.name = 'ProductionCloudError'; Object.assign(this, {status, code, current}); }
}
function meta(value) {
  if (!value || typeof value !== 'object' || typeof value.name !== 'string' || value.name.length > 1000
      || typeof value.synthetic !== 'boolean' || !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > MAX_SNAPSHOT
      || !/^[a-f0-9]{64}$/.test(value.sha256) || typeof value.createdAt !== 'string' || typeof value.updatedAt !== 'string'
      || !Number.isFinite(Date.parse(value.createdAt)) || !Number.isFinite(Date.parse(value.updatedAt))) throw new ProductionCloudError('云端返回了无效的工作区元数据', {code: 'INVALID_RESPONSE'});
  return {id: id(value.id), name: value.name, synthetic: value.synthetic, revision: rev(value.revision), bytes: value.bytes, sha256: value.sha256, createdAt: value.createdAt, updatedAt: value.updatedAt};
}
async function inputSnapshot(value) {
  const workspace = normalizeDesignProduction(value), text = canonicalJSON(workspace), bytes = encoder.encode(text).byteLength;
  if (bytes > MAX_SNAPSHOT) throw new ProductionCloudError('此工作区超过云端 1,900,000 字节上限，请使用本机保存或文件备份。', {code: 'WORKSPACE_TOO_LARGE'});
  return {workspace, bytes, sha256: await sha256(text)};
}
async function checkedRecord(value) {
  const metadata = meta(value), snapshot = await inputSnapshot(value.workspace);
  if (snapshot.sha256 !== metadata.sha256 || snapshot.bytes !== metadata.bytes || snapshot.workspace.name !== metadata.name) throw new ProductionCloudError('云端工作区内容与摘要不一致，未载入。', {code: 'INTEGRITY_MISMATCH'});
  return {...metadata, workspace: snapshot.workspace};
}
async function checkedEnvelope(data, expectedId, expectedRevision) {
  const record = await checkedRecord(data?.record), head = meta(data?.head);
  if ((expectedId && record.id !== expectedId) || (expectedRevision !== undefined && record.revision !== expectedRevision)
      || head.id !== record.id || head.revision < record.revision
      || (head.revision === record.revision && ['sha256', 'synthetic', 'bytes', 'name'].some(key => head[key] !== record[key]))) throw new ProductionCloudError('云端返回了不匹配的工作区或版本，未载入。', {code: 'INVALID_RESPONSE'});
  return {record, head, replayed: data.replayed === true};
}
async function readJSON(response) {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw new ProductionCloudError('云端服务没有返回有效 JSON，请稍后刷新。', {status: response.status, code: 'INVALID_RESPONSE'});
  const reader = response.body?.getReader(); if (!reader) throw new ProductionCloudError('云端返回内容为空。');
  let total = 0; const chunks = [];
  try {
    for (;;) { const {done, value} = await reader.read(); if (done) break; total += value.byteLength;
      if (total > MAX_RESPONSE) { void reader.cancel().catch(() => {}); throw new ProductionCloudError('云端响应超过允许大小。', {code: 'RESPONSE_TOO_LARGE'}); } chunks.push(value); }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
  catch { throw new ProductionCloudError('云端返回内容不是有效 UTF-8 JSON。', {code: 'INVALID_RESPONSE'}); }
}
export function createProductionCloudClient({fetchImpl = (...args) => fetch(...args), timeoutMs = 30000} = {}) {
  async function request(path, method = 'GET', body) {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(BASE + path, {method, credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', signal: controller.signal,
        ...(body === undefined ? {} : {headers: {'content-type': 'application/json'}, body: JSON.stringify(body)})});
      const data = await readJSON(response);
      if (!response.ok) throw new ProductionCloudError(typeof data?.error?.message === 'string' ? data.error.message : '云端操作未成功。', {status: response.status, code: data?.error?.code || 'CLOUD_ERROR', current: data?.current ? meta(data.current) : null});
      return data;
    } catch (error) {
      if (error instanceof ProductionCloudError) throw error;
      throw new ProductionCloudError(error?.name === 'AbortError' ? '云端请求超时，保存状态未确认；请先读取列表再重试。' : '无法连接云端，保存状态未确认；本机工作仍保留。', {code: error?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR'});
    } finally { clearTimeout(timeout); }
  }
  return {
    async status() {
      const data = await request('/status');
      if (data?.available !== true || data?.configured !== true || data?.storage !== 'd1') throw new ProductionCloudError('云端工作区尚未就绪。', {code: 'STORAGE_UNAVAILABLE'});
      return data;
    },
    async list() {
      const data = await request('');
      if (!Array.isArray(data?.workspaces) || data.workspaces.length > 100) throw new ProductionCloudError('云端列表格式无效。', {code: 'INVALID_RESPONSE'});
      return {workspaces: data.workspaces.map(meta), truncated: data.truncated === true};
    },
    async get(documentId, revision) {
      const key = id(documentId), suffix = revision === undefined ? '' : '/revisions/' + rev(revision);
      return checkedEnvelope(await request('/' + key + suffix), key, revision);
    },
    async revisions(documentId) {
      const key = id(documentId), data = await request('/' + key + '/revisions');
      if (!Array.isArray(data?.revisions) || data.revisions.length > 500) throw new ProductionCloudError('历史列表格式无效。', {code: 'INVALID_RESPONSE'});
      const history = data.revisions.map(meta), head = meta(data.head);
      if (head.id !== key || history.some(item => item.id !== key || item.revision > head.revision) || new Set(history.map(item => item.revision)).size !== history.length) throw new ProductionCloudError('历史列表与工作区不匹配。', {code: 'INVALID_RESPONSE'});
      return {revisions: history, head};
    },
    async create(workspace, {requestId = crypto.randomUUID(), synthetic = false} = {}) {
      const snapshot = await inputSnapshot(workspace);
      const response = await checkedEnvelope(await request('', 'POST', {workspace: snapshot.workspace, requestId, synthetic}), undefined, 1);
      if (response.record.sha256 !== snapshot.sha256 || response.record.synthetic !== synthetic) throw new ProductionCloudError('云端保存回执与提交输入不一致。', {code: 'INTEGRITY_MISMATCH'});
      return response;
    },
    async update(documentId, expectedRevision, workspace, {synthetic = false} = {}) {
      const key = id(documentId), expected = rev(expectedRevision), snapshot = await inputSnapshot(workspace);
      const response = await checkedEnvelope(await request('/' + key, 'PUT', {workspace: snapshot.workspace, expectedRevision: expected, synthetic}), key, expected + 1);
      if (response.record.sha256 !== snapshot.sha256 || response.record.synthetic !== synthetic) throw new ProductionCloudError('云端保存回执与提交输入不一致。', {code: 'INTEGRITY_MISMATCH'});
      return response;
    },
  };
}

/** Keeps late network replies from overwriting a different or newly edited workspace. */
export function createProductionCloudController(production, {client = createProductionCloudClient(), onChange = () => {}, uuid = () => crypto.randomUUID()} = {}) {
  let binding = null, busy = false, available = null, workspaces = [], history = [], status = null, operation = 0, pendingCreate = null;
  const state = () => ({binding: binding ? {...binding} : null, busy, available, workspaces: structuredClone(workspaces), history: structuredClone(history), status: status ? structuredClone(status) : null, dirty: !binding || binding.savedGeneration !== production.state().generation});
  const notify = () => onChange(state());
  function detach() { operation++; binding = null; history = []; pendingCreate = null; busy = false; notify(); }
  async function run(action) {
    if (busy) throw new ProductionCloudError('云端操作正在进行，请稍候。', {code: 'BUSY'});
    busy = true; const token = ++operation; notify();
    try { return await action(() => token === operation); }
    finally { if (token === operation) { busy = false; notify(); } }
  }
  const updateList = head => { workspaces = [head, ...workspaces.filter(item => item.id !== head.id)]; };
  const bind = (data, savedGeneration) => {
    binding = {id: data.record.id, name: data.record.name, revision: data.head.revision, loadedRevision: data.record.revision, sha256: data.record.sha256, savedGeneration};
    updateList(data.head);
  };
  return {
    state, detach,
    async refresh() { return run(async active => {
      try {
        const [nextStatus, list] = await Promise.all([client.status(), client.list()]);
        if (!active()) return {discarded: true};
        status = nextStatus; available = true; workspaces = list.workspaces; return {discarded: false};
      } catch (error) { if (active()) available = false; throw error; }
    }); },
    async load(documentId, revision) { return run(async active => {
      const generation = production.state().generation, replacement = production.beginReplacement?.(), data = await client.get(documentId, revision);
      if (!active()) return {discarded: true};
      if (production.state().generation !== generation) throw new ProductionCloudError('读取期间本机输入已变化，云端内容未替换当前工作。', {code: 'LOCAL_INPUT_CHANGED'});
      if (replacement && !production.canReplace(replacement)) return {discarded: true};
      production.load(data.record.workspace, {isSynthetic: data.record.synthetic});
      bind(data, data.record.sha256 === data.head.sha256 && data.record.synthetic === data.head.synthetic ? production.state().generation : -1);
      history = []; available = true; return {discarded: false, record: data.record, head: data.head};
    }); },
    async revisions(documentId) { return run(async active => {
      const data = await client.revisions(documentId);
      if (!active()) return {discarded: true};
      history = data.revisions; return {discarded: false, ...data};
    }); },
    async save({copy = false} = {}) { return run(async active => {
      const stateBefore = production.state(), workspace = JSON.parse(production.serialize()), synthetic = stateBefore.synthetic;
      const sourceBinding = binding ? {...binding} : null;
      if (!copy && !sourceBinding) throw new ProductionCloudError('请先载入云端工作区，或使用“另存云端副本”。', {code: 'NO_CLOUD_BINDING'});
      let data;
      if (copy) {
        const digest = await sha256(canonicalJSON(workspace) + '\nsynthetic=' + synthetic);
        if (!active()) return {discarded: true};
        if (!pendingCreate || pendingCreate.digest !== digest) pendingCreate = {digest, requestId: uuid()};
        data = await client.create(workspace, {requestId: pendingCreate.requestId, synthetic});
      } else data = await client.update(sourceBinding.id, sourceBinding.revision, workspace, {synthetic});
      if (!active()) return {discarded: true, record: data.record};
      pendingCreate = null; bind(data, data.record.revision === data.head.revision ? stateBefore.generation : -1);
      history = []; available = true;
      return {discarded: false, record: data.record, changedDuringSave: production.state().generation !== stateBefore.generation, replayed: data.replayed};
    }); },
  };
}
