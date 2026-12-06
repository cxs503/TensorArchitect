/** Serializes browser writes while retaining the unsaved document on every failure.
 * The library, rather than this queue, owns the atomic cross-tab revision check.
 */
export class BuildingSession {
  constructor(library, {onChange = () => {}, onCommit = () => {}} = {}) {
    this.library = library;
    this.onChange = onChange;
    this.onCommit = onCommit;
    this.record = null;
    this.pending = null;
    this.running = null;
    this.error = null;
    this.sequence = 0;
    this.savedSequence = 0;
  }

  get status() {
    return {
      id: this.record?.id ?? null,
      revision: this.record?.revision ?? 0,
      state: this.error ? (this.error.code === 'REVISION_CONFLICT' ? 'conflict' : 'error') :
        this.running || this.pending ? 'saving' : this.record ? 'saved' : 'unavailable',
      dirty: Boolean(this.pending || this.running || this.error),
      error: this.error,
      record: this.record,
    };
  }

  emit() { this.onChange(this.status); }

  attach(record) {
    if (this.running) throw new Error('项目正在保存，请等待事务完成后切换。');
    if (!record?.id || !Number.isSafeInteger(record.revision)) throw new Error('项目存档记录无效。');
    this.record = structuredClone(record);
    this.pending = null;
    this.error = null;
    this.sequence = this.savedSequence = 0;
    this.emit();
    return this.record;
  }

  enqueue(project) {
    this.pending = {project: structuredClone(project), sequence: ++this.sequence};
    this.emit();
    if (!this.error) this.start();
  }

  start() {
    if (this.running || this.error || !this.pending) return;
    if (!this.record) {
      this.error = new Error('本机项目库不可用，当前修改仍在内存中，请下载项目文件。');
      this.error.code = 'STORAGE_UNAVAILABLE';
      this.emit();
      return;
    }
    const work = async () => {
      while (this.pending && !this.error) {
        const item = this.pending;
        this.pending = null;
        try {
          const committed = await this.library.save(this.record.id, item.project, {expectedRevision: this.record.revision});
          this.record = committed;
          this.savedSequence = item.sequence;
          try { this.onCommit(committed); } catch { /* A view update cannot undo a committed transaction. */ }
        } catch (error) {
          // A newer in-memory edit wins over the failed queued snapshot, never over the stored revision.
          if (!this.pending) this.pending = item;
          this.error = error;
        }
      }
    };
    this.running = work().finally(() => {
      this.running = null;
      this.emit();
      if (this.pending && !this.error) this.start();
    });
    this.emit();
  }

  async flush() {
    if (!this.running && this.pending && !this.error) this.start();
    while (this.running) await this.running;
    if (this.error) throw this.error;
    if (this.pending || !this.record) throw new Error('项目尚未完成本机保存。');
    return this.record;
  }

  async retry() {
    if (this.running) await this.running;
    // An externally updated document with no queued edit still needs an explicit
    // reload or fork. Clearing its conflict would falsely label the stale view saved.
    if (this.error?.code === 'REVISION_CONFLICT' && !this.pending) throw this.error;
    this.error = null;
    this.start();
    return this.flush();
  }

  async fork(project) {
    if (this.running) await this.running;
    const record = await this.library.create(structuredClone(project));
    this.attach(record);
    try { this.onCommit(record); } catch { /* Saved independently of the view. */ }
    return record;
  }

  async inspectExternalChange() {
    if (!this.record || this.running) return false;
    const id = this.record.id, expectedRevision = this.record.revision;
    const current = await this.library.get(id);
    if (this.record.id !== id || this.record.revision !== expectedRevision || !current || current.revision === expectedRevision) return false;
    const error = new Error('另一标签已保存了此项目。当前输入仍保留，请另存副本或备份后载入最新版本。');
    Object.assign(error, {code: 'REVISION_CONFLICT', expectedRevision, actualRevision: current.revision, current});
    this.error = error;
    this.emit();
    return true;
  }

  async loadLatest(project) {
    if (this.running) await this.running;
    const id = this.record?.id;
    if (!id) throw new Error('尚无可重新读取的项目。');
    // Preserve even a stale, unsaved document before switching away from it.
    await this.library.backupRaw(JSON.stringify(project, null, 2) + '\n', {reason: '载入最新修订前保留当前输入', source: id});
    const current = await this.library.get(id);
    if (!current) throw new Error('最新项目不存在；当前输入已保留，仍可下载。');
    this.attach(current);
    return current;
  }
}

/** Same-origin, identity-scoped persistence. A failed response never becomes a saved status. */
export function createBuildingCloudClient({fetchImpl = (...args) => fetch(...args), timeoutMs = 20000} = {}) {
  async function request(path, {method = 'GET', body} = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl('/api/projects' + path, {
        method, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        ...(body === undefined ? {} : {headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}),
      });
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('云端项目服务未返回有效数据；本机存档仍可使用。');
      const value = await response.json();
      if (!response.ok) {
        const error = new Error(value.error?.message || '云端保存服务暂不可用（' + response.status + '）。');
        Object.assign(error, value.error || {}, {status: response.status, current: value.current});
        throw error;
      }
      return value;
    } catch (error) {
      if (error.name === 'AbortError') {
        const timeout = new Error('云端请求超时。提交可能已完成，请刷新云端列表核对版本后再重试。');
        timeout.code = 'REQUEST_TIMEOUT';
        throw timeout;
      }
      throw error;
    } finally { clearTimeout(timer); }
  }
  const safeId = id => encodeURIComponent(String(id));
  return {
    status: () => request('/status'),
    list: async () => (await request('')).projects,
    get: async id => (await request('/' + safeId(id))).record,
    create: async project => (await request('', {method: 'POST', body: {project}})).record,
    save: async (id, project, {expectedRevision}) => (await request('/' + safeId(id), {method: 'PUT', body: {project, expectedRevision}})).record,
    revisions: async id => (await request('/' + safeId(id) + '/revisions')).revisions,
    getRevision: async (id, revision) => (await request('/' + safeId(id) + '/revisions/' + encodeURIComponent(revision))).record,
  };
}
