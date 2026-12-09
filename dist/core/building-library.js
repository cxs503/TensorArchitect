import {browserUUID} from './browser-ids.js';
/** Durable building documents. A successful result means the IndexedDB transaction committed. */
import {normalizeBuildingProject} from './building-project.js';
import {BUILDING_PROJECT_MAX_BYTES, serializeBuildingProject} from './building-io.js';
import {upgradePlatformProjectStores} from './project/platform-schema.js';

export const BUILDING_LIBRARY_NAME = 'tensorarchitect-building-library-v1';
export const BUILDING_LIBRARY_VERSION = 3;
export const BUILDING_DRAFT_MAX_BYTES = 256 * 1024;
const encoder = new TextEncoder();
const clone = value => structuredClone(value);

export class BuildingLibraryError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'BuildingLibraryError'; this.code = code; Object.assign(this, details); }
}
const failure = (code, message, details) => new BuildingLibraryError(code, message, details);
const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value);
function requireId(value) { if (!validId(value)) throw failure('INVALID_ID', '项目库文档 ID 无效。'); return value; }
function requireRevision(value) { if (!Number.isSafeInteger(value) || value < 1) throw failure('INVALID_REVISION', '请提供已读取的项目库修订号。'); return value; }
function requestResult(request) {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
function transactionResult(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || failure('TRANSACTION_ABORTED', '项目库事务已中止，原有版本没有改变。'));
    transaction.onerror = () => {};
  });
}
function storageFailure(error) {
  if (error instanceof BuildingLibraryError) return error;
  if (error?.name === 'QuotaExceededError') return failure('STORAGE_FULL', '本机存储空间不足。当前编辑尚未保存，请下载项目文件。', {cause: error});
  return failure('STORAGE_UNAVAILABLE', '项目库暂时不可用。当前编辑尚未保存，请保留页面并下载项目文件。', {cause: error});
}
function publicRecord(row) {
  if (!row) return null;
  const {payload, ...metadata} = row;
  return {...clone(metadata), project: JSON.parse(payload)};
}
function metadata(row) {
  const {payload, ...rest} = row;
  return clone(rest);
}
async function sha256(text) {
  if (!globalThis.crypto?.subtle) throw failure('CRYPTO_UNAVAILABLE', '项目库需要 HTTPS 或 localhost 的文件校验能力。');
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');
}
async function verifiedRecord(row) {
  if (!row) return null;
  try {
    if (typeof row.payload !== 'string' || encoder.encode(row.payload).byteLength !== row.bytes || await sha256(row.payload) !== row.sha256) throw new Error('内容指纹不一致');
    const project = normalizeBuildingProject(JSON.parse(row.payload));
    if (row.name !== project.name || row.projectRevision !== project.revision) throw new Error('项目索引与内容不一致');
    return {...metadata(row), project};
  } catch (cause) {
    if (cause?.code === 'CRYPTO_UNAVAILABLE') throw cause;
    throw failure('CORRUPT_STORAGE', '已保存文档未通过内容校验。原始记录未被覆盖，请从历史版本或备份恢复。', {id: row.id, revision: row.revision, cause});
  }
}
async function snapshot(project, name) {
  const input = name === undefined ? project : {...project, name};
  const normalized = normalizeBuildingProject(input);
  // Enforce the exported file's byte budget as well as the compact database representation.
  try { serializeBuildingProject(normalized); }
  catch (cause) { throw failure('PROJECT_TOO_LARGE', '建筑项目超过可恢复文件的 32 MiB 上限，原有文档没有改变。', {maxBytes: BUILDING_PROJECT_MAX_BYTES, cause}); }
  const payload = JSON.stringify(normalized), bytes = encoder.encode(payload).byteLength;
  if (bytes > BUILDING_PROJECT_MAX_BYTES) throw failure('PROJECT_TOO_LARGE', '建筑项目超过本地保存的 32 MiB 上限。原有文档没有改变。', {maxBytes: BUILDING_PROJECT_MAX_BYTES, bytes});
  return {payload, name: normalized.name, projectRevision: normalized.revision, bytes, sha256: await sha256(payload)};
}
const FORM_FIELDS = {
  'object-form': new Set(['name', 'x', 'y', 'width', 'depth', 'elevation', 'height', 'slabThickness', 'x1', 'y1', 'x2', 'y2', 'thickness', 'offset', 'sill', 'northDegrees', 'kind', 'buildingId', 'levelId', 'wallId', 'programId', 'locked', 'setback_north', 'setback_south', 'setback_east', 'setback_west']),
  'brief-form': new Set(['use', 'intent', 'location']),
  'constraint-form': new Set(['maxHeight', 'maxFloorAreaRatio', 'maxCoverage', 'minCorridorWidth']),
  'provenance-form': new Set(['reference', 'note', 'geometryReviewed']),
};
function draftKeys(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) throw failure('INVALID_DRAFT', '恢复草稿必须是普通 JSON 对象。');
  if (Object.keys(input).some(key => !allowed.includes(key))) throw failure('INVALID_DRAFT', '恢复草稿包含不支持或敏感的字段。');
}
function checkedDraft(input) {
  draftKeys(input, ['baseRevision', 'forms', 'projectName', 'designBrief', 'designFeedback', 'selection', 'levelId']);
  requireRevision(input.baseRevision);
  if (!Array.isArray(input.forms) || input.forms.length > 4) throw failure('INVALID_DRAFT', '恢复草稿最多包含四个编辑表单。');
  const forms = [], seen = new Set();
  for (const form of input.forms) {
    draftKeys(form, ['id', 'values']);
    if (!Object.hasOwn(FORM_FIELDS, form.id) || seen.has(form.id) || !Array.isArray(form.values) || form.values.length > 40) throw failure('INVALID_DRAFT', '恢复草稿的表单无效或重复。');
    seen.add(form.id); const names = new Set(), values = [];
    for (const value of form.values) {
      draftKeys(value, ['name', 'value', 'checked']);
      if (!FORM_FIELDS[form.id].has(value.name) || names.has(value.name) || typeof value.value !== 'string' || (value.checked !== undefined && typeof value.checked !== 'boolean')) throw failure('INVALID_DRAFT', '恢复草稿的输入字段无效。');
      names.add(value.name); values.push({name: value.name, value: value.value, ...(value.checked === undefined ? {} : {checked: value.checked})});
    }
    forms.push({id: form.id, values});
  }
  const out = {baseRevision: input.baseRevision, forms};
  if (input.projectName !== undefined) {
    if (typeof input.projectName !== 'string' || input.projectName.length > 2000) throw failure('INVALID_DRAFT', '项目名称恢复草稿须为不超过 2000 字符的原始文本。');
    out.projectName = input.projectName;
  }
  for (const key of ['designBrief', 'designFeedback']) if (input[key] !== undefined) {
    if (typeof input[key] !== 'string') throw failure('INVALID_DRAFT', '设计输入草稿须为文本。');
    out[key] = input[key];
  }
  if (input.selection !== undefined) {
    draftKeys(input.selection, ['kind', 'id']);
    if (!['site', 'buildings', 'levels', 'spaces', 'walls', 'openings'].includes(input.selection.kind) || !validId(input.selection.id)) throw failure('INVALID_DRAFT', '恢复草稿的对象选择无效。');
    out.selection = {...input.selection};
  }
  if (seen.has('object-form') && !out.selection) throw failure('INVALID_DRAFT', '对象属性草稿必须保留原先选中的对象，避免恢复到其他对象。');
  if (input.levelId !== undefined) out.levelId = requireId(input.levelId);
  if (encoder.encode(JSON.stringify(out)).byteLength > BUILDING_DRAFT_MAX_BYTES) throw failure('DRAFT_TOO_LARGE', '未应用草稿超过 256 KiB 上限，请减少输入或下载原始内容。', {maxBytes: BUILDING_DRAFT_MAX_BYTES});
  return out;
}
function checkedBinding(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || !validId(value.id)) throw failure('INVALID_CLOUD_BINDING', '云端文档关联无效。');
  requireRevision(value.revision);
  const binding = {id: value.id, revision: value.revision};
  if (value.sha256 !== undefined) {
    if (!/^[a-f0-9]{64}$/.test(value.sha256)) throw failure('INVALID_CLOUD_BINDING', '云端内容指纹无效。');
    binding.sha256 = value.sha256;
  }
  return binding;
}

/** Inject indexedDB/name only for isolated tests or a separate explicitly named workspace. */
export async function openBuildingLibrary({indexedDB = globalThis.indexedDB, name = BUILDING_LIBRARY_NAME, now = () => new Date().toISOString(), uuid = () => browserUUID()} = {}) {
  if (!indexedDB?.open) throw failure('STORAGE_UNAVAILABLE', '浏览器未提供项目库。请保存项目文件，现有本地数据不会被覆盖。');
  let db;
  try {
    db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, BUILDING_LIBRARY_VERSION);
      let abandoned = false;
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('documents')) database.createObjectStore('documents', {keyPath: 'id'}).createIndex('updatedAt', 'updatedAt');
        if (!database.objectStoreNames.contains('revisions')) database.createObjectStore('revisions', {keyPath: ['id', 'revision']}).createIndex('documentId', 'id');
        if (!database.objectStoreNames.contains('revisionIndex')) {
          const index = database.createObjectStore('revisionIndex', {keyPath: ['id', 'revision']}); index.createIndex('documentId', 'id');
          const cursor = request.transaction.objectStore('revisions').openCursor();
          cursor.onsuccess = () => { if (cursor.result) { index.put(metadata(cursor.result.value)); cursor.result.continue(); } };
        }
        if (!database.objectStoreNames.contains('backups')) database.createObjectStore('backups', {keyPath: 'id'}).createIndex('createdAt', 'createdAt');
        if (!database.objectStoreNames.contains('backupContents')) database.createObjectStore('backupContents', {keyPath: 'id'});
        if (!database.objectStoreNames.contains('drafts')) database.createObjectStore('drafts', {keyPath: ['documentId', 'tabId']});
        upgradePlatformProjectStores(database);
      };
      request.onsuccess = () => { if (abandoned) request.result.close(); else resolve(request.result); };
      request.onerror = () => reject(request.error);
      request.onblocked = () => { abandoned = true; reject(failure('STORAGE_BLOCKED', '其他页面仍在使用旧项目库，请关闭该页面后重试。')); };
    });
  } catch (error) { throw storageFailure(error); }
  let closed = false;
  db.onversionchange = () => { closed = true; db.close(); };
  async function transact(stores, mode, action) {
    if (closed) throw failure('STORAGE_CLOSED', '项目库连接已关闭，请重新打开页面。');
    let transaction, completed;
    try {
      transaction = db.transaction(stores, mode);
      completed = transactionResult(transaction);
      // Attach immediately: a request can abort before the action's await rejects.
      completed.catch(() => {});
      const result = await action(transaction);
      await completed;
      return result;
    } catch (error) {
      if (transaction) { try { transaction.abort(); } catch {} }
      if (completed) await completed.catch(() => {});
      if (error instanceof BuildingLibraryError && error._currentRow) {
        error.current = await verifiedRecord(error._currentRow);
        delete error._currentRow;
      }
      throw storageFailure(error);
    }
  }
  const read = (store, key) => transact([store], 'readonly', transaction => requestResult(transaction.objectStore(store).get(key)));
  async function withPayload(transaction, current) {
    if (!current) return null;
    const saved = await requestResult(transaction.objectStore('revisions').get([current.id, current.revision]));
    if (!saved) throw failure('CORRUPT_STORAGE', '项目当前修订不存在，已停止写入。请保留数据库并导出可读历史版本。');
    return {...saved, ...current};
  }
  async function conflict(transaction, current, expectedRevision) {
    throw failure('REVISION_CONFLICT', '另一页面已保存更新的项目。当前编辑仍保留，请读取最新版本或另存为副本。', {expectedRevision, actualRevision: current.revision, _currentRow: await withPayload(transaction, current)});
  }
  async function saveSnapshot(id, value, {expectedRevision, reason = 'save'} = {}) {
    requireId(id); requireRevision(expectedRevision);
    return transact(['documents', 'revisions', 'revisionIndex'], 'readwrite', async transaction => {
      const documents = transaction.objectStore('documents'), revisions = transaction.objectStore('revisions');
      const current = await requestResult(documents.get(id));
      if (!current) throw failure('NOT_FOUND', '项目库中没有此文档。');
      if (current.revision !== expectedRevision) await conflict(transaction, current, expectedRevision);
      const updatedAt = now(), revision = current.revision + 1;
      const row = {...current, ...value, revision, updatedAt};
      const saved = {...row, createdAt: updatedAt, documentCreatedAt: current.createdAt, reason};
      await requestResult(revisions.add(saved));
      await requestResult(transaction.objectStore('revisionIndex').add(metadata(saved)));
      await requestResult(documents.put(metadata(row)));
      return publicRecord(row);
    });
  }
  const library = {
    async list() {
      const rows = await transact(['documents'], 'readonly', transaction => requestResult(transaction.objectStore('documents').getAll()));
      return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)).map(metadata);
    },
    async get(id) {
      requireId(id);
      const row = await transact(['documents', 'revisions'], 'readonly', async transaction => withPayload(transaction, await requestResult(transaction.objectStore('documents').get(id))));
      return verifiedRecord(row);
    },
    async create(project, {name: documentName} = {}) {
      const value = await snapshot(project, documentName), id = 'document-' + uuid(), createdAt = now();
      requireId(id);
      const row = {id, revision: 1, ...value, createdAt, updatedAt: createdAt};
      return transact(['documents', 'revisions', 'revisionIndex'], 'readwrite', async transaction => {
        await requestResult(transaction.objectStore('documents').add(metadata(row)));
        const saved = {...row, documentCreatedAt: createdAt, reason: 'create'};
        await requestResult(transaction.objectStore('revisions').add(saved));
        await requestResult(transaction.objectStore('revisionIndex').add(metadata(saved)));
        return publicRecord(row);
      });
    },
    async save(id, project, options) { return saveSnapshot(id, await snapshot(project), options); },
    async revisions(id) {
      requireId(id);
      const rows = await transact(['revisionIndex'], 'readonly', transaction => requestResult(transaction.objectStore('revisionIndex').index('documentId').getAll(id)));
      return rows.sort((a, b) => b.revision - a.revision).map(metadata);
    },
    async getRevision(id, revision) { return verifiedRecord(await read('revisions', [requireId(id), requireRevision(revision)])); },
    async restore(id, revision, {expectedRevision} = {}) {
      requireId(id); requireRevision(revision); requireRevision(expectedRevision);
      const saved = await read('revisions', [id, revision]);
      if (!saved) throw failure('NOT_FOUND', '项目库中没有此历史版本。');
      // Revalidate stored data; immutable source revisions are never updated during restoration.
      return saveSnapshot(id, await snapshot((await verifiedRecord(saved)).project), {expectedRevision, reason: 'restore:' + revision});
    },
    async migrateLegacy(raw, {source = 'tensorarchitect-building-project-v1'} = {}) {
      if (typeof raw !== 'string' || typeof source !== 'string' || !source || source.length > 200) throw failure('INVALID_BACKUP', '旧项目迁移需要原始文本和有效来源。');
      const digest = await sha256(JSON.stringify([source, raw])), id = 'legacy-' + digest, backupId = 'legacy-backup-' + digest;
      const createdAt = now(), backup = {id: backupId, source, reason: 'legacy-migration', createdAt, bytes: encoder.encode(raw).byteLength, sha256: await sha256(raw)};
      let value = null, problem = null;
      try {
        if (backup.bytes > BUILDING_PROJECT_MAX_BYTES) throw failure('PROJECT_TOO_LARGE', '旧项目超过本地 32 MiB 上限，原始内容已保留为恢复备份。');
        value = await snapshot(JSON.parse(raw));
      } catch (error) { problem = {code: error.code || 'INVALID_PROJECT', message: error.message}; }
      const result = await transact(['documents', 'revisions', 'revisionIndex', 'backups', 'backupContents'], 'readwrite', async transaction => {
        const documents = transaction.objectStore('documents'), backups = transaction.objectStore('backups');
        const existingBackup = await requestResult(backups.get(backupId));
        if (existingBackup) {
          const current = await requestResult(documents.get(id));
          return {row: await withPayload(transaction, current), backupId, ...(existingBackup.error ? {error: clone(existingBackup.error)} : {})};
        }
        await requestResult(backups.add({...backup, ...(problem ? {error: problem} : {})}));
        await requestResult(transaction.objectStore('backupContents').add({id: backupId, raw}));
        if (!value) return {row: null, backupId, error: problem};
        const row = {id, revision: 1, ...value, createdAt, updatedAt: createdAt};
        const saved = {...row, documentCreatedAt: createdAt, reason: 'legacy-migration'};
        await requestResult(documents.add(metadata(row)));
        await requestResult(transaction.objectStore('revisions').add(saved));
        await requestResult(transaction.objectStore('revisionIndex').add(metadata(saved)));
        return {row, backupId};
      });
      const {row, ...rest} = result;
      return {...rest, record: await verifiedRecord(row)};
    },
    async backupRaw(raw, {reason = 'recovery', source = null} = {}) {
      if (typeof raw !== 'string') throw failure('INVALID_BACKUP', '恢复备份必须是未经修改的原始文本。');
      if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw failure('INVALID_BACKUP', '请提供恢复备份的原因。');
      if (source !== null && (typeof source !== 'string' || source.length > 200)) throw failure('INVALID_BACKUP', '恢复备份的来源无效。');
      const id = 'backup-' + uuid(), createdAt = now();
      const backup = {id, raw, reason, source, createdAt, bytes: encoder.encode(raw).byteLength, sha256: await sha256(raw)};
      return transact(['backups', 'backupContents'], 'readwrite', async transaction => {
        const {raw: content, ...index} = backup;
        await requestResult(transaction.objectStore('backups').add(index));
        await requestResult(transaction.objectStore('backupContents').add({id, raw: content}));
        return id;
      });
    },
    async listBackups() {
      const rows = await transact(['backups'], 'readonly', transaction => requestResult(transaction.objectStore('backups').getAll()));
      return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)).map(clone);
    },
    async getBackup(id) {
      requireId(id);
      const backup = await transact(['backups', 'backupContents'], 'readonly', async transaction => {
        const index = await requestResult(transaction.objectStore('backups').get(id));
        if (!index) return null;
        const content = await requestResult(transaction.objectStore('backupContents').get(id));
        if (!content) throw failure('CORRUPT_STORAGE', '恢复备份的正文缺失，原索引已保留。');
        return {...index, raw: content.raw};
      });
      if (backup && (encoder.encode(backup.raw).byteLength !== backup.bytes || await sha256(backup.raw) !== backup.sha256)) throw failure('CORRUPT_STORAGE', '原始恢复备份未通过内容校验，已保留现有记录。');
      return backup;
    },
    async getCloudBinding(id) { return clone((await read('documents', requireId(id)))?.cloud ?? null); },
    async saveDraft(documentId, tabId, input) {
      requireId(documentId); requireId(tabId); const value = checkedDraft(input), updatedAt = now();
      return transact(['documents', 'drafts'], 'readwrite', async transaction => {
        const current = await requestResult(transaction.objectStore('documents').get(documentId));
        if (!current) throw failure('NOT_FOUND', '项目库中没有此文档，草稿未写入其他项目。');
        if (value.baseRevision > current.revision) throw failure('INVALID_REVISION', '恢复草稿引用了尚不存在的项目修订。');
        const draft = {documentId, tabId, ...value, updatedAt};
        await requestResult(transaction.objectStore('drafts').put(draft)); return clone(draft);
      });
    },
    async getDraft(documentId, tabId) {
      const draft = await read('drafts', [requireId(documentId), requireId(tabId)]);
      if (!draft) return null;
      const {documentId: id, tabId: tab, updatedAt, ...input} = draft;
      return {documentId: id, tabId: tab, ...checkedDraft(input), updatedAt};
    },
    async deleteDraft(documentId, tabId) {
      const key = [requireId(documentId), requireId(tabId)];
      return transact(['drafts'], 'readwrite', async transaction => { await requestResult(transaction.objectStore('drafts').delete(key)); return true; });
    },
    async setCloudBinding(id, binding, {expectedRevision} = {}) {
      requireId(id); const cloud = checkedBinding(binding);
      if (expectedRevision !== undefined) requireRevision(expectedRevision);
      return transact(['documents', 'revisions'], 'readwrite', async transaction => {
        const store = transaction.objectStore('documents'), current = await requestResult(store.get(id));
        if (!current) throw failure('NOT_FOUND', '项目库中没有此文档。');
        if (expectedRevision !== undefined && current.revision !== expectedRevision) await conflict(transaction, current, expectedRevision);
        // Prevent a late cloud response from rolling a newer mapping back.
        if (cloud && current.cloud?.id === cloud.id && current.cloud.revision > cloud.revision) throw failure('CLOUD_BINDING_CONFLICT', '更新的云端修订已记录，请刷新云端状态。', {current: clone(current.cloud)});
        const next = {...current}; if (cloud) next.cloud = cloud; else delete next.cloud;
        await requestResult(store.put(next)); return clone(cloud);
      });
    },
    close() { closed = true; db.close(); },
  };
  return library;
}

export const createBuildingLibrary = openBuildingLibrary;
