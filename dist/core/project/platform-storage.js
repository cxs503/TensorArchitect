/** Local canonical projects and immutable workspace snapshots, sharing the building IndexedDB. */
import {PLATFORM_PROJECT_STORES as S} from './platform-schema.js';

export const PLATFORM_PROJECT_KINDS = Object.freeze(['building', 'intake', 'construction', 'engineering', 'production', 'photo', 'agent', 'mission', 'facade', 'atlas']);
export const PLATFORM_PROJECT_STAGES = Object.freeze(['S0', 'S1', 'S2', 'S3', 'S4', 'S5']);
export const PLATFORM_WORKSPACE_MAX_BYTES = 48 * 1024 * 1024;
const PROJECT_MAX_BYTES = 1024 * 1024;
const SOURCE_MAX_BYTES = 64 * 1024;
const encoder = new TextEncoder();
const clone = value => structuredClone(value);

export class PlatformProjectError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'PlatformProjectError'; this.code = code; Object.assign(this, details); }
}
export const platformFailure = (code, message, details) => new PlatformProjectError(code, message, details);
const fail = platformFailure;
export function requirePlatformId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value)) throw fail('INVALID_ID', '项目或关联文档的 ID 无效。');
  return value;
}
function kind(value) {
  if (!PLATFORM_PROJECT_KINDS.includes(value)) throw fail('INVALID_KIND', '不支持的项目工作区类型。');
  return value;
}
function revision(value, allowZero = false) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) throw fail('INVALID_REVISION', '请提供已读取的修订号，首次保存工作区使用 0。');
  return value;
}
function time(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw fail('INVALID_TIME', '项目时间无效。');
  return value;
}
function name(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 500) throw fail('INVALID_NAME', '项目名称须为 1 至 500 字符。');
  return value.trim();
}
function stage(value) {
  if (!PLATFORM_PROJECT_STAGES.includes(value)) throw fail('INVALID_STAGE', '项目阶段须为 S0 至 S5。');
  return value;
}
function keys(input, allowed, label) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) throw fail('INVALID_DATA', label + '须为普通 JSON 对象。');
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(input))) {
    if (!allowed.includes(key) || !Object.hasOwn(descriptor, 'value')) throw fail('INVALID_DATA', label + '包含不支持的字段或访问器。');
  }
}
function checkedJSON(value, maxBytes = PLATFORM_WORKSPACE_MAX_BYTES) {
  const active = new Set(); let nodes = 0;
  function visit(item, depth) {
    if (++nodes > 2_000_000 || depth > 100) throw fail('DATA_TOO_COMPLEX', '工作区嵌套或项目数量超过可恢复上限。');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (!item || typeof item !== 'object' || active.has(item)) throw fail('INVALID_DATA', '工作区须为有限、无循环的 JSON；未保存的输入仍由调用页面保留。');
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) throw fail('INVALID_DATA', '工作区快照不接受二进制或宿主对象；原始文件须保留在来源存储并显式关联。');
    active.add(item);
    const descriptors = Object.getOwnPropertyDescriptors(item);
    if (Object.getOwnPropertySymbols(item).length) throw fail('INVALID_DATA', '工作区不接受 Symbol 字段。');
    if (Array.isArray(item)) {
      if (Object.keys(item).length !== item.length) throw fail('INVALID_DATA', '工作区数组不得有空洞或额外属性。');
      for (let index = 0; index < item.length; index++) {
        const descriptor = descriptors[index];
        if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw fail('INVALID_DATA', '工作区数组不得包含访问器。');
        visit(descriptor.value, depth + 1);
      }
    } else for (const [key, descriptor] of Object.entries(descriptors)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key) || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw fail('INVALID_DATA', '工作区包含危险、不可枚举或访问器字段。');
      visit(descriptor.value, depth + 1);
    }
    active.delete(item);
  }
  visit(value, 0);
  const text = JSON.stringify(value), bytes = encoder.encode(text).byteLength;
  if (bytes > maxBytes) throw fail('WORKSPACE_TOO_LARGE', '工作区超过可恢复的本机保存上限，原有版本未改变。', {bytes, maxBytes});
  return {text, bytes, value: JSON.parse(text)};
}
async function sha256(text) {
  if (!globalThis.crypto?.subtle) throw fail('CRYPTO_UNAVAILABLE', '本机项目校验需要 HTTPS 或 localhost 的摘要能力。');
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}
function alias(input) {
  keys(input, ['kind', 'id', 'scope'], '旧身份关联');
  const scope = input.scope ?? 'local';
  if (typeof scope !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,199}$/.test(scope)) throw fail('INVALID_SCOPE', '旧身份作用域须为明确的 1 至 200 字符标签。');
  return {kind: kind(input.kind), id: requirePlatformId(input.id), scope};
}
const aliasKey = value => [value.kind, value.scope, value.id];
const aliasText = value => JSON.stringify(aliasKey(value));
const sortedAliases = values => [...values].sort((a, b) => aliasText(a).localeCompare(aliasText(b)));
function project(input) {
  keys(input, ['format', 'schemaVersion', 'id', 'name', 'stage', 'revision', 'createdAt', 'updatedAt', 'aliases'], '项目索引');
  if (input.format !== 'tensorarchitect-platform-project' || input.schemaVersion !== 1 || !Array.isArray(input.aliases) || input.aliases.length > 1000) throw fail('INVALID_DATA', '统一项目版本或旧身份列表无效。');
  const aliases = sortedAliases(input.aliases.map(alias));
  if (new Set(aliases.map(aliasText)).size !== aliases.length) throw fail('INVALID_DATA', '同一项目的旧身份不得重复。');
  return {format: input.format, schemaVersion: 1, id: requirePlatformId(input.id), name: name(input.name), stage: stage(input.stage), revision: revision(input.revision), createdAt: time(input.createdAt), updatedAt: time(input.updatedAt), aliases};
}
function migrationKey(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > 300 || /[\u0000-\u001f\u007f]/.test(value)) throw fail('INVALID_MIGRATION_KEY', '迁移标识无效。');
  return value;
}
function workspace(input) {
  keys(input, ['format', 'schemaVersion', 'projectId', 'kind', 'revision', 'createdAt', 'updatedAt', 'source', 'migrationKey', 'payload'], '工作区快照');
  if (input.format !== 'tensorarchitect-platform-workspace' || input.schemaVersion !== 1) throw fail('INVALID_DATA', '工作区快照版本无效。');
  return {format: input.format, schemaVersion: 1, projectId: requirePlatformId(input.projectId), kind: kind(input.kind), revision: revision(input.revision), createdAt: time(input.createdAt), updatedAt: time(input.updatedAt), source: checkedJSON(input.source, SOURCE_MAX_BYTES).value, migrationKey: migrationKey(input.migrationKey), payload: checkedJSON(input.payload).value};
}
const metadata = row => { const {payload, ...rest} = row; return clone(rest); };
function projectMetadata(value) { return {id: value.id, name: value.name, stage: value.stage, revision: value.revision, createdAt: value.createdAt, updatedAt: value.updatedAt}; }
function workspaceMetadata(value) { const {format, schemaVersion, payload, ...rest} = value; return rest; }
async function encode(value, type) {
  const normalized = type === 'project' ? project(value) : workspace(value);
  const serialized = checkedJSON(normalized, type === 'project' ? PROJECT_MAX_BYTES : PLATFORM_WORKSPACE_MAX_BYTES);
  return {...(type === 'project' ? projectMetadata(normalized) : workspaceMetadata(normalized)), payload: serialized.text, bytes: serialized.bytes, sha256: await sha256(serialized.text)};
}
async function verify(row, type) {
  if (!row) return null;
  try {
    if (typeof row.payload !== 'string' || encoder.encode(row.payload).byteLength !== row.bytes || !/^[a-f0-9]{64}$/.test(row.sha256) || await sha256(row.payload) !== row.sha256) throw new Error('内容摘要不一致');
    const parsed = JSON.parse(row.payload), value = type === 'project' ? project(parsed) : workspace(parsed);
    const expected = type === 'project' ? projectMetadata(value) : workspaceMetadata(value);
    if (JSON.stringify(value) !== row.payload || Object.entries(expected).some(([key, content]) => JSON.stringify(content) !== JSON.stringify(row[key]))) throw new Error('索引与快照内容不一致');
    return type === 'project' ? value : {...value, sha256: row.sha256, bytes: row.bytes};
  } catch (cause) {
    if (cause?.code === 'CRYPTO_UNAVAILABLE') throw cause;
    throw fail('CORRUPT_STORAGE', '本机项目记录未通过校验。原始数据和历史版本已保留，请先处理损坏记录。', {id: row.id ?? row.projectId, kind: row.kind, revision: row.revision, cause});
  }
}
function corruption(message) { return fail('CORRUPT_STORAGE', message + ' 原始记录未被覆盖。'); }
function storageFailure(error) {
  if (error instanceof PlatformProjectError) return error;
  return error?.name === 'QuotaExceededError' ? fail('STORAGE_FULL', '本机空间不足，事务已回滚，原有项目和工作区未改变。', {cause: error}) : fail('STORAGE_UNAVAILABLE', '本机项目事务未完成，原有记录未改变。', {cause: error});
}
const request = operation => new Promise((resolve, reject) => { operation.onsuccess = () => resolve(operation.result); operation.onerror = () => reject(operation.error); });
const transactionResult = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error || fail('TRANSACTION_ABORTED', '事务已中止，原有记录没有改变。')); tx.onerror = () => {}; });

/** Internal handoff preflight. Source geometry/explicit review must be replayed by
 * the caller against actual intake bytes; this verifies the handoff identity and
 * never treats a digest as professional approval. No persistence here. */
export async function prepareInitialReviewedModelPair(projectId, change) {
  requirePlatformId(projectId);
  keys(change, ['expected','before','after','receipt','previewSHA256','synthetic'], '首次模型保存');
  const {expected, before, after, receipt, previewSHA256, synthetic} = checkedJSON(change).value;
  const {normalizeDesignProduction} = await import('../design-production.js');
  const {hashJSON} = await import('../production-data.js');
  const reject = message => { throw fail('INVALID_ADMISSION', message); };
  const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (!expected || !receipt || typeof synthetic !== 'boolean' || !digest(previewSHA256)) reject('缺少首次模型保存的完整基线。');
  keys(expected, ['projectRevision','buildingId','productionRevision','productionSHA256'], '首次模型保存基线');
  revision(expected.projectRevision); revision(expected.productionRevision);
  if (expected.buildingId !== null || !digest(expected.productionSHA256)) reject('首次模型必须基于已经保存的无模型生产工作区。');
  const old = normalizeDesignProduction(before), next = normalizeDesignProduction(after);
  if (old.project !== null || !next.project || !Number.isSafeInteger(old.revision+1) || next.revision !== old.revision+1) reject('只允许首次模型写入及生产输入一个版本。');
  const oldHash = await hashJSON(old), nextHash = await hashJSON(next), modelHash = await hashJSON(next.project);
  if (nextHash !== await hashJSON({...old,project:next.project,revision:old.revision+1})) reject('不得隐式替换原生产任务、来源、参数、校审或专业范围。');
  keys(receipt, ['format','schemaVersion','platformProjectId','intakeId','intakeStorageRevision','expectedPriorModel','persisted','constructionControlsPersisted','baseWorkspaceSHA256','newWorkspaceSHA256','newModelSHA256','modelId','reviewDecisionSHA256','sourceMapSHA256','sourceBindings','engineeringApproved','regulatoryComplianceChecked','readyForConstruction'], '首次模型重放回执');
  if (receipt.format !== 'tensorarchitect-initial-reviewed-model-production-handoff' || receipt.schemaVersion !== 1 || receipt.platformProjectId !== projectId || receipt.expectedPriorModel !== null || receipt.persisted !== false || receipt.constructionControlsPersisted !== false || receipt.engineeringApproved !== false || receipt.regulatoryComplianceChecked !== false || receipt.readyForConstruction !== false || receipt.baseWorkspaceSHA256 !== oldHash || receipt.newWorkspaceSHA256 !== nextHash || receipt.newModelSHA256 !== modelHash || receipt.modelId !== next.project.id || !digest(receipt.reviewDecisionSHA256) || !digest(receipt.sourceMapSHA256) || previewSHA256 !== await hashJSON(receipt)) reject('首次模型重放摘要、范围或批准状态不一致。');
  const intakeId = requirePlatformId(receipt.intakeId); revision(receipt.intakeStorageRevision);
  if (!Array.isArray(receipt.sourceBindings) || receipt.sourceBindings.length < 3 || receipt.sourceBindings.length > 1000) reject('必须绑定原件、审核及明确决定来源。');
  const sources = new Map(old.sources.map(s => [s.id,s])), seen = new Set(), documents = new Set(), roles = new Set();
  for (const binding of receipt.sourceBindings) {
    keys(binding, ['sourceId','role','sha256','intakeRef'], '首次模型来源绑定');
    const s = sources.get(binding.sourceId);
    if (seen.has(binding.sourceId) || documents.has(s?.intakeRef?.documentId) || !['original','review','decision'].includes(binding.role) || !s?.intakeRef || !['received','selected'].includes(s.status) || !digest(binding.sha256) || s.sha256 !== binding.sha256 || s.intakeRef.projectId !== projectId || s.intakeRef.intakeId !== intakeId || await hashJSON(s.intakeRef) !== await hashJSON(binding.intakeRef)) reject('首次模型来源缺失、重复、过期或属于其他项目。');
    if (binding.role === 'decision' && binding.sha256 !== receipt.reviewDecisionSHA256) reject('明确决定文件与回执摘要不符。');
    seen.add(binding.sourceId); documents.add(s.intakeRef.documentId); roles.add(binding.role);
  }
  if (roles.size !== 3) reject('原件、审核及明确决定来源缺项。');
  return {expected,old,next,receipt,previewSHA256,synthetic,oldHash,nextHash,modelHash};
}

export function createPlatformProjectStore(db, {now, uuid}) {
  for (const store of Object.values(S)) if (!db.objectStoreNames.contains(store)) throw fail('SCHEMA_UNAVAILABLE', '现有建筑项目库缺少统一索引，请重新打开或恢复数据库。');
  let closed = false;
  db.onversionchange = () => { closed = true; db.close(); };
  async function transact(stores, mode, operation) {
    if (closed) throw fail('STORAGE_CLOSED', '本机项目连接已关闭，请重新打开。');
    let tx, completed;
    try {
      tx = db.transaction([...new Set(stores)], mode); completed = transactionResult(tx); completed.catch(() => {});
      const result = await operation(tx); await completed; return result;
    } catch (error) {
      if (tx) { try { tx.abort(); } catch {} }
      if (completed) await completed.catch(() => {});
      throw storageFailure(error);
    }
  }
  const read = (store, key) => transact([store], 'readonly', tx => request(tx.objectStore(store).get(key)));
  async function loadProject(id) {
    requirePlatformId(id);
    const raw = await transact([S.projects, S.projectRevisions, S.aliases], 'readonly', async tx => {
      const row = await request(tx.objectStore(S.projects).get(id));
      const aliases = await request(tx.objectStore(S.aliases).index('projectId').getAll(id));
      if (!row) { if (aliases.length) throw corruption('旧身份关联指向不存在的项目。'); return null; }
      const saved = await request(tx.objectStore(S.projectRevisions).get([id, row.revision]));
      if (!saved || JSON.stringify(saved) !== JSON.stringify(row)) throw corruption('项目当前版本与不可变历史不一致。');
      return {row, aliases};
    });
    if (!raw) return null;
    const record = await verify(raw.row, 'project');
    let actual;
    try {
      actual = sortedAliases(raw.aliases.map(item => { keys(item, ['kind', 'id', 'scope', 'projectId'], '旧身份索引'); if (item.projectId !== id) throw new Error('身份所属项目不符'); return alias({kind: item.kind, id: item.id, scope: item.scope}); }));
    } catch { throw corruption('旧身份索引格式损坏。'); }
    if (JSON.stringify(actual) !== JSON.stringify(record.aliases)) throw corruption('项目中的旧身份和唯一索引不一致。');
    return {...raw, record};
  }
  async function requireProject(id) { const found = await loadProject(id); if (!found) throw fail('NOT_FOUND', '本机没有此统一项目。'); return found; }
  function assertExpected(row, previous, expectedRevision, resource = 'project') {
    const actual = row?.revision ?? 0;
    if (actual !== expectedRevision) throw fail('REVISION_CONFLICT', '另一页面已保存新版本，当前编辑未覆盖它；请读取新版本或保存为独立副本。', {expectedRevision, actualRevision: actual, resource});
    if (row && (!previous || JSON.stringify(row) !== JSON.stringify(previous))) throw corruption('相同修订号的存储内容发生了不一致变化。');
  }
  async function assertBuildingExists(tx, value) {
    if (value.kind === 'building' && value.scope === 'local' && !await request(tx.objectStore('documents').get(value.id))) throw fail('LEGACY_NOT_FOUND', '要关联的本机建筑/BIM文档不存在；没有创建替代模型。');
  }
  async function appendProject(tx, row, mode = 'put') {
    await request(tx.objectStore(S.projectRevisions).add(row));
    await request(tx.objectStore(S.projects)[mode](row));
  }
  async function rawWorkspace(projectId, workspaceKind, requestedRevision) {
    if (requestedRevision !== undefined) return read(S.workspaceRevisions, [projectId, workspaceKind, revision(requestedRevision)]);
    return transact([S.workspaces, S.workspaceRevisions], 'readonly', async tx => {
      const index = await request(tx.objectStore(S.workspaces).get([projectId, workspaceKind]));
      if (!index) return null;
      const saved = await request(tx.objectStore(S.workspaceRevisions).get([projectId, workspaceKind, index.revision]));
      if (!saved || JSON.stringify(metadata(saved)) !== JSON.stringify(index)) throw corruption('当前工作区索引缺少对应历史或指纹不一致。');
      return saved;
    });
  }
  async function mutateProject(id, expectedRevision, change, aliasChange = null) {
    revision(expectedRevision);
    const before = await requireProject(id), next = clone(before.record);
    if (next.revision !== expectedRevision) assertExpected(before.row, before.row, expectedRevision);
    change(next);
    if (JSON.stringify(next) === JSON.stringify(before.record)) return clone(before.record);
    next.revision++; next.updatedAt = time(now());
    const row = await encode(next, 'project');
    await transact([S.projects, S.projectRevisions, S.aliases, 'documents'], 'readwrite', async tx => {
      const current = await request(tx.objectStore(S.projects).get(id)); assertExpected(current, before.row, expectedRevision);
      if (aliasChange) {
        const {action, value} = aliasChange, store = tx.objectStore(S.aliases), linked = await request(store.get(aliasKey(value)));
        if (action === 'link') {
          if (linked) throw fail('ALIAS_CONFLICT', '此旧身份已经属于另一个项目，不能按名称合并或覆盖。', {alias: value, projectId: linked.projectId});
          await assertBuildingExists(tx, value);
          await request(store.add({...value, projectId: id}));
        } else {
          if (!linked || linked.projectId !== id) throw corruption('解除关联时旧身份所属关系不一致。');
          await request(store.delete(aliasKey(value)));
        }
      }
      await appendProject(tx, row);
    });
    return project(next);
  }
  const library = {
    async list() {
      const ids = await transact([S.projects], 'readonly', tx => request(tx.objectStore(S.projects).getAllKeys()));
      const records = await Promise.all(ids.map(id => library.get(id)));
      return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    },
    async get(id) { return (await loadProject(id))?.record ?? null; },
    async create(input = {}) {
      keys(input, ['name', 'stage'], '新项目');
      const createdAt = time(now()), record = project({format: 'tensorarchitect-platform-project', schemaVersion: 1, id: 'platform-' + uuid(), name: input.name ?? '新工程项目', stage: input.stage ?? 'S0', revision: 1, createdAt, updatedAt: createdAt, aliases: []});
      const row = await encode(record, 'project');
      await transact([S.projects, S.projectRevisions], 'readwrite', tx => appendProject(tx, row, 'add'));
      return record;
    },
    async update(id, changes, {expectedRevision} = {}) {
      keys(changes, ['name', 'stage'], '项目修改');
      const patch = {}; if (changes.name !== undefined) patch.name = name(changes.name); if (changes.stage !== undefined) patch.stage = stage(changes.stage);
      return mutateProject(id, expectedRevision, record => Object.assign(record, patch));
    },
    async findByAlias(input) {
      const value = alias(input), linked = await read(S.aliases, aliasKey(value));
      if (!linked) return null;
      if (JSON.stringify(aliasKey(linked)) !== JSON.stringify(aliasKey(value))) throw corruption('旧身份索引键不一致。');
      const found = await requireProject(linked.projectId);
      if (!found.record.aliases.some(item => aliasText(item) === aliasText(value))) throw corruption('项目缺少被索引的旧身份。');
      return found.record;
    },
    async ensureProjectForAlias(input, options = {}) {
      const value = alias(input); keys(options, ['name', 'stage'], '关联项目选项');
      const createdAt = time(now()), record = project({format: 'tensorarchitect-platform-project', schemaVersion: 1, id: 'platform-' + uuid(), name: options.name ?? '新工程项目', stage: options.stage ?? 'S0', revision: 1, createdAt, updatedAt: createdAt, aliases: [value]});
      const row = await encode(record, 'project');
      const id = await transact([S.projects, S.projectRevisions, S.aliases, 'documents'], 'readwrite', async tx => {
        const store = tx.objectStore(S.aliases), existing = await request(store.get(aliasKey(value)));
        if (existing) { if (!await request(tx.objectStore(S.projects).get(existing.projectId))) throw corruption('旧身份关联指向不存在的项目。'); return existing.projectId; }
        await assertBuildingExists(tx, value);
        await request(store.add({...value, projectId: record.id}));
        await appendProject(tx, row, 'add');
        return record.id;
      });
      return (await requireProject(id)).record;
    },
    async linkAlias(id, input, {expectedRevision} = {}) {
      const value = alias(input);
      return mutateProject(id, expectedRevision, record => { if (!record.aliases.some(item => aliasText(item) === aliasText(value))) record.aliases = sortedAliases([...record.aliases, value]); }, {action: 'link', value});
    },
    async unlinkAlias(id, input, {expectedRevision} = {}) {
      const value = alias(input);
      return mutateProject(id, expectedRevision, record => { record.aliases = record.aliases.filter(item => aliasText(item) !== aliasText(value)); }, {action: 'unlink', value});
    },
    async listWorkspaces(projectId) {
      await requireProject(projectId);
      const rows = await transact([S.workspaces], 'readonly', tx => request(tx.objectStore(S.workspaces).index('projectId').getAll(projectId)));
      return rows.map(row => { requirePlatformId(row.projectId); kind(row.kind); revision(row.revision); if (!/^[a-f0-9]{64}$/.test(row.sha256)) throw corruption('工作区索引摘要无效。'); return clone(row); }).sort((a, b) => a.kind.localeCompare(b.kind));
    },
    async getWorkspace(projectId, workspaceKind) {
      await requireProject(projectId); kind(workspaceKind);
      return verify(await rawWorkspace(projectId, workspaceKind), 'workspace');
    },
    async getWorkspaceRevision(projectId, workspaceKind, value) {
      await requireProject(projectId); kind(workspaceKind);
      return verify(await rawWorkspace(projectId, workspaceKind, value), 'workspace');
    },
    async workspaceRevisions(projectId, workspaceKind) {
      await requireProject(projectId); kind(workspaceKind);
      const rows = await transact([S.workspaceRevisions], 'readonly', tx => request(tx.objectStore(S.workspaceRevisions).index('workspaceKey').getAll([projectId, workspaceKind])));
      const verified = await Promise.all(rows.map(row => verify(row, 'workspace')));
      return verified.map(({payload, ...rest}) => rest).sort((a, b) => b.revision - a.revision);
    },
    /** First reviewed model: the caller replays explicit source admission, then
     * commits only the final candidate. Absence is checked against real storage,
     * never inferred from an external receipt or an invented internal seed. */
    async saveInitialReviewedModelPair(projectId, change, {assertCurrent = () => {}} = {}) {
      const {expected,old,next,receipt,previewSHA256,synthetic,oldHash,nextHash} = await prepareInitialReviewedModelPair(projectId, change);
      const {serializeBuildingProject,BUILDING_PROJECT_MAX_BYTES} = await import('../building-io.js');
      const {hashJSON} = await import('../production-data.js');
      const reject = message => { throw fail('INVALID_ADMISSION', message); };
      const owner = await requireProject(projectId);
      assertExpected(owner.row,owner.row,expected.projectRevision);
      if (owner.record.aliases.some(a => a.kind === 'building')) reject('工程已经关联 BIM，不能创建首次模型。');
      if (!owner.record.aliases.some(a => a.kind === 'intake' && a.scope === 'local' && a.id === receipt.intakeId)) reject('首次模型的资料档案不属于当前工程。');
      const previous = await rawWorkspace(projectId,'production'), existing = await verify(previous,'workspace');
      assertExpected(previous?metadata(previous):null,previous?metadata(previous):null,expected.productionRevision,'production');
      if (!existing || existing.sha256 !== expected.productionSHA256 || existing.payload?.format !== 'tensorarchitect-production-session' || existing.payload?.schemaVersion !== 1 || existing.payload?.synthetic !== synthetic || !existing.payload.workspace || await hashJSON(existing.payload.workspace) !== oldHash) reject('当前保存的无模型生产输入与重放基线不同。');
      // The legacy intake database is separate. The caller must reread actual
      // source bytes and guard selection immediately before this transaction.
      // All linked model/project/production records below share one database.
      serializeBuildingProject(next.project);
      const bid = requirePlatformId('document-' + uuid()), updatedAt = time(now()), payload = JSON.stringify(next.project), bytes = encoder.encode(payload).length;
      if (bytes > BUILDING_PROJECT_MAX_BYTES || !Number.isSafeInteger(owner.record.revision+1) || !Number.isSafeInteger(existing.revision+1)) reject('首次模型或修订超出保存范围。');
      const modelSHA = await sha256(payload), newModel = {id:bid,revision:1,name:next.project.name,projectRevision:next.project.revision,createdAt:updatedAt,updatedAt,bytes,sha256:modelSHA,payload};
      const history = {...newModel,documentCreatedAt:updatedAt,reason:'initial-reviewed-model-admission'};
      const linked = {kind:'building',scope:'local',id:bid};
      const ownerNext = {...owner.record,revision:owner.record.revision+1,updatedAt,aliases:sortedAliases([...owner.record.aliases,linked])};
      const ownerRow = await encode(ownerNext,'project');
      const source = {page:'design-production',format:'tensorarchitect-production-session',operation:'initial-reviewed-model-admission',previewSHA256,baseWorkspaceSHA256:oldHash,newWorkspaceSHA256:nextHash,sourceMapSHA256:receipt.sourceMapSHA256,reviewDecisionSHA256:receipt.reviewDecisionSHA256,intakeId:receipt.intakeId,intakeStorageRevision:receipt.intakeStorageRevision,sourceBindingsSHA256:await hashJSON(receipt.sourceBindings),modelDocumentId:bid,modelRevision:1,modelSHA256:modelSHA};
      const row = await encode({format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId,kind:'production',revision:existing.revision+1,createdAt:existing.createdAt,updatedAt,source,migrationKey:null,payload:{...existing.payload,workspace:next}},'workspace');
      const production = await verify(row,'workspace');
      assertCurrent();
      await transact([S.projects,S.projectRevisions,S.aliases,S.workspaces,S.workspaceRevisions,'documents','revisions','revisionIndex'],'readwrite',async tx => {
        assertExpected(await request(tx.objectStore(S.projects).get(projectId)),owner.row,expected.projectRevision);
        if (JSON.stringify(await request(tx.objectStore(S.projectRevisions).get([projectId,expected.projectRevision]))) !== JSON.stringify(owner.row)) throw corruption('项目历史在保存前变化。');
        const aliases=tx.objectStore(S.aliases), currentAliases=await request(aliases.index('projectId').getAll(projectId));
        if (currentAliases.some(a=>a.kind==='building') || JSON.stringify(currentAliases) !== JSON.stringify(owner.aliases)) reject('首次模型所属工程或关联已变化。');
        const documents=tx.objectStore('documents'), revisions=tx.objectStore('revisions'), indices=tx.objectStore('revisionIndex');
        if (await request(documents.get(bid)) || await request(aliases.get(aliasKey(linked)))) reject('首次模型文档身份冲突。');
        const workspaces=tx.objectStore(S.workspaces), workspaceHistory=tx.objectStore(S.workspaceRevisions);
        assertExpected(await request(workspaces.get([projectId,'production'])),metadata(previous),expected.productionRevision,'production');
        if (JSON.stringify(await request(workspaceHistory.get([projectId,'production',previous.revision]))) !== JSON.stringify(previous)) throw corruption('生产历史在保存前变化。');
        await request(documents.add(metadata(newModel))); await request(revisions.add(history)); await request(indices.add(metadata(history)));
        await request(aliases.add({...linked,projectId})); await appendProject(tx,ownerRow);
        await request(workspaceHistory.add(row)); await request(workspaces.put(metadata(row)));
      });
      return {projectRecord:project(ownerNext),buildingRecord:{...metadata(newModel),project:next.project},productionRecord:production,previewSHA256};
    },
    /** Explicit local admission: one transaction advances the existing BIM and production snapshots. */
    async saveReviewedFloorPair(projectId, change, {assertCurrent = () => {}} = {}) {
      const {expected, before, after, receipt, previewSHA256, synthetic} = checkedJSON(change).value;
      const {normalizeBuildingProject} = await import('../building-project.js');
      const {serializeBuildingProject} = await import('../building-io.js');
      const {normalizeDesignProduction} = await import('../design-production.js');
      const {hashJSON} = await import('../production-data.js');
      const reject = message => { throw fail('INVALID_ADMISSION', message); };
      if (!expected || !receipt || typeof synthetic !== 'boolean' || !/^[a-f0-9]{64}$/.test(previewSHA256)) reject('缺少完整的审核保存基线。');
      const old = normalizeDesignProduction(before), next = normalizeDesignProduction(after);
      if (!old.project || !next.project || next.project.id !== old.project.id || next.project.revision !== old.project.revision + 1 || next.revision !== old.revision + 1) reject('审核入库必须推进同一模型和生产输入的一个版本。');
      const oldHash = await hashJSON(old), nextHash = await hashJSON(next);
      if (receipt.format !== 'tensorarchitect-reviewed-floor-production-handoff' || receipt.schemaVersion !== 1 || receipt.engineeringApproved !== false || receipt.regulatoryComplianceChecked !== false || receipt.readyForConstruction !== false || receipt.projectId !== old.project.id || receipt.baseWorkspaceSHA256 !== oldHash || receipt.newWorkspaceSHA256 !== nextHash || receipt.baseModelSHA256 !== await hashJSON(old.project) || receipt.newModelSHA256 !== await hashJSON(next.project) || previewSHA256 !== await hashJSON(receipt) || nextHash !== await hashJSON({...old, project:next.project, revision:old.revision+1})) reject('审核摘要、模型或保留任务记录不一致。');
      const owner = await requireProject(projectId), bid = requirePlatformId(expected.buildingId);
      revision(expected.projectRevision); revision(expected.buildingRevision); revision(expected.productionRevision, true);
      if (!owner.record.aliases.some(a => a.kind === 'building' && a.scope === 'local' && a.id === bid)) reject('审核模型不属于所选工程。');
      assertExpected(owner.row, owner.row, expected.projectRevision);
      const model = await transact(['documents','revisions','revisionIndex'], 'readonly', async tx => {
        const index = await request(tx.objectStore('documents').get(bid));
        if (!index) reject('所选模型不存在。');
        const saved = await request(tx.objectStore('revisions').get([bid,index.revision]));
        const historyIndex = await request(tx.objectStore('revisionIndex').get([bid,index.revision]));
        if (!saved || !historyIndex || JSON.stringify(metadata(saved)) !== JSON.stringify(historyIndex) || ['id','revision','name','projectRevision','bytes','sha256'].some(k => saved[k] !== index[k])) throw corruption('模型当前索引与不可变历史不一致。');
        return {index,saved,historyIndex};
      });
      assertExpected(model.index, model.index, expected.buildingRevision, 'building');
      if (model.index.sha256 !== expected.buildingSHA256 || model.index.bytes !== expected.buildingBytes || typeof model.saved.payload !== 'string' || encoder.encode(model.saved.payload).length !== model.index.bytes || await sha256(model.saved.payload) !== model.index.sha256) reject('当前 BIM 字节与审核基线不符。');
      if (await hashJSON(normalizeBuildingProject(JSON.parse(model.saved.payload))) !== await hashJSON(old.project)) reject('生产基线与保存的 BIM 不符。');
      const previous = await rawWorkspace(projectId, 'production'), existing = await verify(previous, 'workspace');
      assertExpected(previous ? metadata(previous) : null, previous ? metadata(previous) : null, expected.productionRevision, 'production');
      if ((existing?.sha256 ?? null) !== expected.productionSHA256) reject('生产输入保存摘要已变化。');
      serializeBuildingProject(next.project); // Existing recoverable model byte limit.
      const payload = JSON.stringify(next.project), bytes = encoder.encode(payload).length, modelSHA = await sha256(payload), updatedAt = time(now());
      if (!Number.isSafeInteger(model.index.revision+1) || !Number.isSafeInteger(expected.productionRevision+1)) reject('保存版本超出范围。');
      const newModel = {...model.index, payload, bytes, sha256:modelSHA, name:next.project.name, projectRevision:next.project.revision, revision:model.index.revision+1, updatedAt};
      const history = {...newModel, createdAt:updatedAt, documentCreatedAt:model.index.createdAt, reason:'reviewed-floor-admission'};
      const source = {page:'design-production', format:'tensorarchitect-production-session', operation:'reviewed-floor-admission', previewSHA256, baseWorkspaceSHA256:oldHash, newWorkspaceSHA256:nextHash, sourceMapSHA256:receipt.sourceMapSHA256, modelDocumentId:bid, modelRevision:newModel.revision, modelSHA256:modelSHA};
      const row = await encode({format:'tensorarchitect-platform-workspace', schemaVersion:1, projectId, kind:'production', revision:expected.productionRevision+1, createdAt:existing?.createdAt??updatedAt, updatedAt, source, migrationKey:null, payload:{format:'tensorarchitect-production-session', schemaVersion:1, workspace:next, editTexts:{}, synthetic}},'workspace');
      const production = await verify(row,'workspace');
      assertCurrent(); // Synchronous UI generation/selection guard, before opening the transaction.
      await transact([S.projects,S.aliases,S.workspaces,S.workspaceRevisions,'documents','revisions','revisionIndex'],'readwrite',async tx => {
        assertExpected(await request(tx.objectStore(S.projects).get(projectId)),owner.row,expected.projectRevision);
        const linked = await request(tx.objectStore(S.aliases).get(['building','local',bid]));
        if (linked?.projectId !== projectId) reject('审核模型所属工程已变化。');
        const documents=tx.objectStore('documents'), revisions=tx.objectStore('revisions'), indices=tx.objectStore('revisionIndex');
        const current = await request(documents.get(bid)); assertExpected(current,model.index,expected.buildingRevision,'building');
        if (JSON.stringify(await request(revisions.get([bid,current.revision]))) !== JSON.stringify(model.saved) || JSON.stringify(await request(indices.get([bid,current.revision]))) !== JSON.stringify(model.historyIndex)) throw corruption('模型历史在保存前变化。');
        const workspaces=tx.objectStore(S.workspaces), workspaceHistory=tx.objectStore(S.workspaceRevisions);
        assertExpected(await request(workspaces.get([projectId,'production'])),previous?metadata(previous):null,expected.productionRevision,'production');
        if (previous && JSON.stringify(await request(workspaceHistory.get([projectId,'production',previous.revision]))) !== JSON.stringify(previous)) throw corruption('生产历史在保存前变化。');
        await request(revisions.add(history)); await request(indices.add(metadata(history))); await request(documents.put(metadata(newModel)));
        await request(workspaceHistory.add(row)); await request(workspaces.put(metadata(row)));
      });
      return {buildingRecord:{...metadata(newModel),project:next.project},productionRecord:production,previewSHA256};
    },
    async saveWorkspace(projectId, workspaceKind, payload, {expectedRevision, source = null, migrationKey: migration = null} = {}) {
      kind(workspaceKind); revision(expectedRevision, true);
      const owner = await requireProject(projectId), previous = await rawWorkspace(projectId, workspaceKind);
      const existing = await verify(previous, 'workspace'), value = checkedJSON(payload).value, provenance = checkedJSON(source, SOURCE_MAX_BYTES).value, key = migrationKey(migration);
      const contentHash = await sha256(JSON.stringify({payload: value, source: provenance}));
      const updatedAt = time(now());
      const row = await encode({format: 'tensorarchitect-platform-workspace', schemaVersion: 1, projectId, kind: workspaceKind, revision: (existing?.revision ?? 0) + 1, createdAt: existing?.createdAt ?? updatedAt, updatedAt, source: provenance, migrationKey: key, payload: value}, 'workspace');
      const outcome = await transact([S.projects, S.workspaces, S.workspaceRevisions, S.migrations], 'readwrite', async tx => {
        const currentProject = await request(tx.objectStore(S.projects).get(projectId)); assertExpected(currentProject, owner.row, owner.record.revision);
        const workspaces = tx.objectStore(S.workspaces), current = await request(workspaces.get([projectId, workspaceKind]));
        if (key !== null) {
          const receipt = await request(tx.objectStore(S.migrations).get([projectId, workspaceKind, key]));
          if (receipt) {
            if (receipt.contentHash !== contentHash) throw fail('MIGRATION_CONFLICT', '同一迁移标识对应不同输入，未覆盖已有工作区。');
            if (!current) throw corruption('迁移回执存在但工作区不存在。');
            const initial = await request(tx.objectStore(S.workspaceRevisions).get([projectId, workspaceKind, receipt.revision]));
            if (!initial || initial.sha256 !== receipt.sha256 || initial.migrationKey !== key) throw corruption('迁移回执与原始快照不一致。');
            const latest = await request(tx.objectStore(S.workspaceRevisions).get([projectId, workspaceKind, current.revision]));
            if (!latest || JSON.stringify(metadata(latest)) !== JSON.stringify(current)) throw corruption('迁移后的当前工作区索引损坏。');
            return {row: latest, initial, replayed: true};
          }
        }
        assertExpected(current, previous ? metadata(previous) : null, expectedRevision, 'workspace:' + workspaceKind);
        await request(tx.objectStore(S.workspaceRevisions).add(row));
        await request(workspaces.put(metadata(row)));
        if (key !== null) await request(tx.objectStore(S.migrations).add({projectId, kind: workspaceKind, migrationKey: key, contentHash, revision: row.revision, sha256: row.sha256}));
        return {row, replayed: false};
      });
      if (outcome.initial) await verify(outcome.initial, 'workspace');
      return {...await verify(outcome.row, 'workspace'), replayed: outcome.replayed};
    },
    close() { closed = true; db.close(); },
  };
  return library;
}
