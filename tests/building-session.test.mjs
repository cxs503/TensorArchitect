import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { openBuildingLibrary } from '../dist/core/building-library.js';
import { createBuildingProject } from '../dist/core/building-project.js';
import { BuildingSession, createBuildingCloudClient } from '../dist/core/building-session.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function fixture(t) {
  const indexedDB = new IDBFactory(), connections = [];
  let serial = 0;
  const open = async () => {
    const library = await openBuildingLibrary({ indexedDB, name: 'building-session-test', uuid: () => 'fixture-' + ++serial });
    connections.push(library); return library;
  };
  t.after(() => connections.forEach(library => library.close()));
  const library = await open(), project = createBuildingProject(), record = await library.create(project);
  return { library, open, project, record };
}
const renamed = (project, name) => ({ ...structuredClone(project), name });
const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

test('a real library queue serializes revisions, coalesces waiting edits and flushes the latest immutable snapshot', async t => {
  const { library, project, record } = await fixture(t), starts = [deferred(), deferred()], releases = [deferred(), deferred()];
  const calls = [], states = [], committed = [];
  const delayed = { ...library, async save(id, input, options) {
    const index = calls.length; calls.push({ id, input, options }); starts[index].resolve(); await releases[index].promise;
    return library.save(id, input, options);
  } };
  const session = new BuildingSession(delayed, { onChange: state => states.push(state.state), onCommit: row => committed.push(row.revision) });
  session.attach(record);
  const first = renamed(project, 'first edit'); session.enqueue(first); first.name = 'caller mutation'; await starts[0].promise;
  session.enqueue(renamed(project, 'superseded waiting edit'));
  const latest = renamed(project, 'latest edit'); session.enqueue(latest); latest.name = 'another caller mutation';
  let flushed = false; const flush = session.flush().then(row => { flushed = true; return row; });
  assert.equal(session.status.dirty, true); assert.equal(flushed, false); assert.equal(calls.length, 1);
  releases[0].resolve(); await starts[1].promise;
  assert.equal(flushed, false, 'flush must include edits enqueued behind the first transaction');
  assert.equal(calls[0].options.expectedRevision, 1); assert.equal(calls[1].options.expectedRevision, 2);
  releases[1].resolve(); const saved = await flush;
  assert.equal(saved.project.name, 'latest edit'); assert.equal(saved.revision, 3);
  assert.deepEqual(committed, [2, 3]); assert.equal(session.status.state, 'saved'); assert.equal(session.status.dirty, false);
  assert.equal((await library.getRevision(record.id, 2)).project.name, 'first edit');
  assert.deepEqual((await library.revisions(record.id)).map(row => row.revision), [3, 2, 1]);
  assert.ok(states.includes('saving')); assert.equal(states.at(-1), 'saved');
});

test('a delayed save cannot land in a subsequently attached document', async t => {
  const { library, project, record } = await fixture(t), other = await library.create(renamed(project, 'other document'));
  const started = deferred(), release = deferred();
  const session = new BuildingSession({ ...library, async save(...args) { started.resolve(); await release.promise; return library.save(...args); } });
  session.attach(record); session.enqueue(renamed(project, 'old document final edit')); await started.promise;
  assert.throws(() => session.attach(other), /正在保存/);
  assert.equal(session.record.id, record.id); release.resolve(); await session.flush();
  session.attach(other);
  assert.equal((await library.get(record.id)).project.name, 'old document final edit');
  assert.equal((await library.get(other.id)).project.name, 'other document');
  assert.equal(session.record.id, other.id); assert.equal(session.status.state, 'saved');
});

test('a failed write retains the newest queued input and retry commits it without relabeling the failed snapshot as saved', async t => {
  const { library, project, record } = await fixture(t), started = deferred(), release = deferred();
  let fail = true, calls = 0;
  const failure = Object.assign(new Error('fixture storage full'), { code: 'STORAGE_FULL' });
  const session = new BuildingSession({ ...library, async save(...args) {
    calls++; if (fail) { started.resolve(); await release.promise; throw failure; } return library.save(...args);
  } });
  session.attach(record); session.enqueue(renamed(project, 'failed old edit')); await started.promise;
  session.enqueue(renamed(project, 'newer waiting edit')); release.resolve();
  await assert.rejects(session.flush(), error => error === failure);
  assert.equal(session.status.state, 'error'); assert.equal(session.record.revision, 1);
  assert.equal(session.pending.project.name, 'newer waiting edit'); assert.equal((await library.get(record.id)).revision, 1);
  const newest = renamed(project, 'edited after error'); session.enqueue(newest); newest.name = 'caller mutation';
  assert.equal(calls, 1, 'an error requires an explicit retry, not a silent write loop');
  fail = false; await session.retry();
  assert.equal((await library.get(record.id)).project.name, 'edited after error');
  assert.equal(session.record.revision, 2); assert.equal(session.status.dirty, false);
  assert.deepEqual((await library.revisions(record.id)).map(row => row.revision), [2, 1]);
});

test('cross-connection conflicts preserve both edits; retry cannot force overwrite and fork creates a separate document', async t => {
  const { library, open, project, record } = await fixture(t), other = await open();
  const session = new BuildingSession(library); session.attach(record);
  await other.save(record.id, renamed(project, 'other tab wins'), { expectedRevision: 1 });
  const local = renamed(project, 'my unsaved edit'); session.enqueue(local);
  await assert.rejects(session.flush(), error => error.code === 'REVISION_CONFLICT' && error.current.project.name === 'other tab wins');
  assert.equal(session.status.state, 'conflict'); assert.equal(session.pending.project.name, local.name); assert.equal(session.record.revision, 1);
  await assert.rejects(session.retry(), error => error.code === 'REVISION_CONFLICT');
  assert.equal((await other.get(record.id)).project.name, 'other tab wins');
  const copy = await session.fork(local);
  assert.notEqual(copy.id, record.id); assert.equal(copy.revision, 1); assert.equal(copy.project.name, local.name);
  assert.equal((await other.get(record.id)).revision, 2); assert.equal((await library.list()).length, 2);
  assert.equal(session.status.state, 'saved'); assert.equal(session.pending, null);
});

test('late external inspection cannot mark a different attached document as conflicted', async t => {
  const { library, open, project, record } = await fixture(t), other = await open();
  const second = await library.create(renamed(project, 'second document'));
  await other.save(record.id, renamed(project, 'new revision of first'), { expectedRevision: 1 });
  const started = deferred(), release = deferred();
  const session = new BuildingSession({ ...library, async get(id) { const row = await library.get(id); started.resolve(); await release.promise; return row; } });
  session.attach(record); const inspection = session.inspectExternalChange(); await started.promise;
  session.attach(second); release.resolve();
  assert.equal(await inspection, false); assert.equal(session.record.id, second.id); assert.equal(session.error, null);
});

test('retry cannot relabel a clean but externally stale document as saved without a revision check', async t => {
  const { library, open, project, record } = await fixture(t), other = await open();
  const session = new BuildingSession(library); session.attach(record);
  await other.save(record.id, renamed(project, 'new external revision'), { expectedRevision: 1 });
  assert.equal(await session.inspectExternalChange(), true); assert.equal(session.pending, null);
  await assert.rejects(session.retry(), error => error.code === 'REVISION_CONFLICT');
  assert.equal(session.status.state, 'conflict'); assert.equal(session.record.revision, 1);
  assert.equal((await library.get(record.id)).revision, 2);
});

test('load-latest commits a verbatim recovery backup of unsaved input before attaching a competing revision', async t => {
  const { library, open, project, record } = await fixture(t), other = await open();
  const session = new BuildingSession(library); session.attach(record);
  await other.save(record.id, renamed(project, 'remote current'), { expectedRevision: 1 });
  assert.equal(await session.inspectExternalChange(), true);
  const local = renamed(project, '本机尚未提交'); session.enqueue(local);
  const loaded = await session.loadLatest(local);
  assert.equal(loaded.revision, 2); assert.equal(loaded.project.name, 'remote current');
  const backups = await library.listBackups(); assert.equal(backups.length, 1);
  const backup = await library.getBackup(backups[0].id);
  assert.equal(backup.raw, JSON.stringify(local, null, 2) + '\n');
  assert.equal(backup.source, record.id, 'recovery must retain the source document identity');
  assert.equal(session.record.revision, 2); assert.equal(session.pending, null); assert.equal(session.status.state, 'saved');
});

test('a backup failure prevents load-latest from reading or switching away from unsaved input', async t => {
  const { library, open, project, record } = await fixture(t), other = await open();
  let reads = 0; const failure = Object.assign(new Error('cannot store backup'), { code: 'STORAGE_FULL' });
  const session = new BuildingSession({ ...library, async get(id) { reads++; return library.get(id); }, async backupRaw() { throw failure; } });
  session.attach(record); await other.save(record.id, renamed(project, 'competing content'), { expectedRevision: 1 });
  const local = renamed(project, 'unsaved local'); session.enqueue(local); await assert.rejects(session.flush(), { code: 'REVISION_CONFLICT' });
  const pending = structuredClone(session.pending); reads = 0;
  await assert.rejects(session.loadLatest(local), error => error === failure);
  assert.equal(reads, 0); assert.equal(session.record.revision, 1); assert.deepEqual(session.pending, pending);
  assert.equal(session.status.state, 'conflict'); assert.deepEqual(await library.listBackups(), []);
});

test('a failed new-document creation keeps a conflicted session attached to its original unsaved state', async t => {
  const { library, open, project, record } = await fixture(t), other = await open();
  const session = new BuildingSession({ ...library, async create() { throw new Error('copy quota failure'); } });
  session.attach(record); await other.save(record.id, renamed(project, 'competing content'), { expectedRevision: 1 });
  const local = renamed(project, 'local content'); session.enqueue(local); await assert.rejects(session.flush(), { code: 'REVISION_CONFLICT' });
  await assert.rejects(session.fork(local), /copy quota failure/);
  assert.equal(session.record.id, record.id); assert.equal(session.pending.project.name, local.name); assert.equal(session.status.state, 'conflict');
  assert.equal((await library.list()).length, 1);
});

test('unattached edits remain recoverable, and a rendering callback cannot undo a committed storage transaction', async t => {
  const { library, project } = await fixture(t), session = new BuildingSession(library, { onCommit() { throw new Error('view failed'); } });
  session.enqueue(renamed(project, 'recoverable memory edit'));
  assert.equal(session.status.state, 'error'); assert.equal(session.error.code, 'STORAGE_UNAVAILABLE');
  await assert.rejects(session.flush(), { code: 'STORAGE_UNAVAILABLE' });
  const copied = await session.fork(session.pending.project);
  assert.equal(copied.project.name, 'recoverable memory edit'); assert.equal(session.status.state, 'saved');
  session.enqueue(renamed(project, 'committed despite view error')); await session.flush();
  assert.equal((await library.get(copied.id)).project.name, 'committed despite view error');
  assert.equal(session.status.state, 'saved');
});

test('cloud writes carry same-origin credentials and the exact expected revision without automatic retry', async () => {
  const calls = [], project = { name: 'request snapshot' }, responseRecord = { id: 'cloud-doc', revision: 8, project };
  const client = createBuildingCloudClient({ fetchImpl: async (url, options) => { calls.push({ url, options }); return jsonResponse({ record: responseRecord }); } });
  assert.deepEqual(await client.save('cloud/doc ?', project, { expectedRevision: 7 }), responseRecord);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, '/api/projects/cloud%2Fdoc%20%3F');
  const options = calls[0].options;
  assert.equal(options.method, 'PUT'); assert.equal(options.credentials, 'same-origin'); assert.equal(options.cache, 'no-store');
  assert.deepEqual(JSON.parse(options.body), { project, expectedRevision: 7 }); assert.ok(options.signal instanceof AbortSignal);
});

test('cloud non-JSON, malformed JSON and transport failures reject without yielding a record', async () => {
  const nonJSON = createBuildingCloudClient({ fetchImpl: async () => new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }) });
  await assert.rejects(nonJSON.get('doc'), /有效数据/);
  const malformed = createBuildingCloudClient({ fetchImpl: async () => new Response('{invalid', { headers: { 'content-type': 'application/json' } }) });
  await assert.rejects(malformed.create({ name: 'local copy retained' }), SyntaxError);
  const offline = new TypeError('network disconnected'), transport = createBuildingCloudClient({ fetchImpl: async () => { throw offline; } });
  await assert.rejects(transport.list(), error => error === offline);
});

test('cloud 401 and 409 retain actionable status, conflict revision and server content', async () => {
  const current = { id: 'doc', revision: 9, project: { name: 'other writer' } };
  for (const [status, code] of [[401, 'UNAUTHENTICATED'], [409, 'REVISION_CONFLICT']]) {
    let calls = 0;
    const client = createBuildingCloudClient({ fetchImpl: async () => { calls++; return jsonResponse({ error: { code, message: 'server evidence', expectedRevision: 8, actualRevision: 9 }, ...(status === 409 ? { current } : {}) }, status); } });
    await assert.rejects(client.save('doc', { name: 'local input' }, { expectedRevision: 8 }), error => {
      assert.equal(error.status, status); assert.equal(error.code, code); assert.equal(error.message, 'server evidence');
      if (status === 409) { assert.equal(error.actualRevision, 9); assert.deepEqual(error.current, current); }
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('a cloud timeout aborts the request and reports uncertain commit outcome without a duplicate POST', async () => {
  let calls = 0, committedRemotely = false, aborted = false;
  const client = createBuildingCloudClient({ timeoutMs: 10, fetchImpl: async (_url, options) => {
    calls++; committedRemotely = true;
    return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')); }, { once: true }));
  } });
  await assert.rejects(client.create({ name: 'local input' }), error => error.code === 'REQUEST_TIMEOUT' && /提交可能已完成/.test(error.message));
  assert.equal(calls, 1); assert.equal(aborted, true); assert.equal(committedRemotely, true);
});

test('the timeout remains active while a response body is streaming and cancels JSON consumption', async () => {
  let bodyAborted = false, requests = 0;
  const client = createBuildingCloudClient({ timeoutMs: 10, fetchImpl: async (_url, options) => {
    requests++;
    const stream = new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('{"record":'));
      options.signal.addEventListener('abort', () => { bodyAborted = true; controller.error(new DOMException('body aborted', 'AbortError')); }, { once: true });
    } });
    return new Response(stream, { headers: { 'content-type': 'application/json' } });
  } });
  await assert.rejects(client.get('doc'), error => error.code === 'REQUEST_TIMEOUT');
  assert.equal(bodyAborted, true); assert.equal(requests, 1);
});
