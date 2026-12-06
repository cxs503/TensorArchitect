import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory, IDBObjectStore} from 'fake-indexeddb';
import {openBuildingLibrary, BUILDING_DRAFT_MAX_BYTES} from '../dist/core/building-library.js';
import {createBuildingProject} from '../dist/core/building-project.js';
import {serializeBuildingProject, parseBuildingProject} from '../dist/core/building-io.js';

async function fixture(t) {
  const indexedDB = new IDBFactory(), name = 'test-building-library';
  let serial = 0, tick = 0; const connections = [];
  const open = async () => {
    const library = await openBuildingLibrary({indexedDB, name, uuid: () => 'fixture-' + (++serial), now: () => new Date(1796558400000 + (++tick)).toISOString()});
    connections.push(library); return library;
  };
  t.after(() => connections.forEach(value => value.close()));
  return {indexedDB, name, open, library: await open()};
}
const request = operation => new Promise((resolve, reject) => { operation.onsuccess = () => resolve(operation.result); operation.onerror = () => reject(operation.error); });
async function changeStoredRevision(indexedDB, name, id, revision, change) {
  const db = await request(indexedDB.open(name));
  try {
    const transaction = db.transaction(['revisions'], 'readwrite'), completed = new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onabort = () => reject(transaction.error); });
    const store = transaction.objectStore('revisions'), row = await request(store.get([id, revision])); change(row); await request(store.put(row)); await completed;
  } finally { db.close(); }
}

test('local documents get independent identities and reopen exact snapshots without loading payloads in lists', async t => {
  const {library, open} = await fixture(t), project = createBuildingProject();
  const first = await library.create(project), second = await library.create(project, {name: 'Independent import'});
  assert.notEqual(first.id, second.id); assert.notEqual(first.id, project.id);
  assert.equal(first.revision, 1); assert.equal(second.project.id, project.id);
  const list = await library.list();
  assert.equal(list.length, 2); assert.ok(list.every(row => !('payload' in row) && !('project' in row)));
  first.project.name = 'Mutated caller copy';
  library.close();
  const reopened = await open(), restored = await reopened.get(first.id);
  assert.deepEqual(restored.project, project);
  assert.deepEqual(parseBuildingProject(serializeBuildingProject(restored.project)), project);
  assert.equal(await reopened.get('absent'), null);
});

test('two IndexedDB connections atomically compare revisions and retain one immutable winning edit', async t => {
  const {library, open} = await fixture(t), other = await open(), project = createBuildingProject();
  const original = await library.create(project);
  const a = {...project, name: 'Writer A'}, b = {...project, name: 'Writer B'};
  const results = await Promise.allSettled([library.save(original.id, a, {expectedRevision: 1}), other.save(original.id, b, {expectedRevision: 1})]);
  assert.equal(results.filter(value => value.status === 'fulfilled').length, 1);
  const winner = results.find(value => value.status === 'fulfilled').value;
  const loser = results.find(value => value.status === 'rejected').reason;
  assert.equal(loser.code, 'REVISION_CONFLICT'); assert.equal(loser.expectedRevision, 1); assert.equal(loser.actualRevision, 2);
  assert.equal(loser.current.project.name, winner.project.name);
  assert.deepEqual((await library.revisions(original.id)).map(row => row.revision), [2, 1]);
  assert.equal((await library.getRevision(original.id, 1)).project.name, project.name);
  assert.equal((await other.get(original.id)).project.name, winner.project.name);
  assert.equal(a.name, 'Writer A'); assert.equal(b.name, 'Writer B');
});

test('a failed final document write aborts already-written revision and index rows', async t => {
  const {library} = await fixture(t), project = createBuildingProject(), original = await library.create(project);
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function(value, ...args) {
    if (this.name === 'documents' && value.revision === 2) throw new DOMException('Storage full', 'QuotaExceededError');
    return put.call(this, value, ...args);
  };
  try { await assert.rejects(library.save(original.id, {...project, name: 'Should roll back'}, {expectedRevision: 1}), error => error.code === 'STORAGE_FULL'); }
  finally { IDBObjectStore.prototype.put = put; }
  assert.equal((await library.get(original.id)).revision, 1);
  assert.equal((await library.get(original.id)).project.name, project.name);
  assert.deepEqual((await library.revisions(original.id)).map(row => row.revision), [1]);
  assert.equal(await library.getRevision(original.id, 2), null);
});

test('restore creates a new revision and preserves both the restored source and intervening content', async t => {
  const {library} = await fixture(t), project = createBuildingProject(), original = await library.create(project);
  await library.save(original.id, {...project, name: 'Second version'}, {expectedRevision: 1});
  const restored = await library.restore(original.id, 1, {expectedRevision: 2});
  assert.equal(restored.revision, 3); assert.deepEqual(restored.project, project);
  assert.equal((await library.getRevision(original.id, 2)).project.name, 'Second version');
  assert.deepEqual((await library.revisions(original.id)).map(value => value.revision), [3, 2, 1]);
  assert.ok((await library.revisions(original.id)).every(row => !('payload' in row)));
  await assert.rejects(library.restore(original.id, 1, {expectedRevision: 2}), error => error.code === 'REVISION_CONFLICT');
});

test('parallel legacy migration is idempotent, saves verbatim input and returns subsequent current edits', async t => {
  const {library, open} = await fixture(t), other = await open(), project = createBuildingProject();
  const raw = ' \n' + serializeBuildingProject(project) + '\n';
  const [a, b] = await Promise.all([library.migrateLegacy(raw, {source: 'old-slot'}), other.migrateLegacy(raw, {source: 'old-slot'})]);
  assert.equal(a.record.id, b.record.id); assert.equal(a.backupId, b.backupId);
  assert.equal((await library.list()).length, 1); assert.equal((await library.listBackups()).length, 1);
  assert.equal((await library.getBackup(a.backupId)).raw, raw);
  await library.save(a.record.id, {...project, name: 'Edited after migration'}, {expectedRevision: 1});
  const repeated = await other.migrateLegacy(raw, {source: 'old-slot'});
  assert.equal(repeated.record.revision, 2); assert.equal(repeated.record.project.name, 'Edited after migration');
});

test('malformed legacy content is preserved once without replacing any valid document', async t => {
  const {library} = await fixture(t), current = await library.create(createBuildingProject()), raw = '{BROKEN\n原始内容';
  const result = await library.migrateLegacy(raw, {source: 'broken-slot'});
  assert.equal(result.record, null); assert.ok(result.error.message);
  assert.equal((await library.getBackup(result.backupId)).raw, raw);
  assert.equal((await library.list()).length, 1);
  assert.deepEqual((await library.get(current.id)).project, current.project);
  assert.equal((await library.migrateLegacy(raw, {source: 'broken-slot'})).backupId, result.backupId);
  assert.equal((await library.listBackups()).length, 1);
});

test('migration failure cannot leave an orphaned backup pointer or a partially migrated project', async t => {
  const {library} = await fixture(t), raw = serializeBuildingProject(createBuildingProject());
  const add = IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add = function(value, ...args) {
    if (this.name === 'backupContents') throw new DOMException('Storage full', 'QuotaExceededError');
    return add.call(this, value, ...args);
  };
  try { await assert.rejects(library.migrateLegacy(raw), error => error.code === 'STORAGE_FULL'); }
  finally { IDBObjectStore.prototype.add = add; }
  assert.deepEqual(await library.listBackups(), []); assert.deepEqual(await library.list(), []);
  const retried = await library.migrateLegacy(raw); assert.equal(retried.record.revision, 1);
});

test('read and restore reject hash-corrupted stored content while retaining the original database rows', async t => {
  const {library, indexedDB, name} = await fixture(t), project = createBuildingProject(), created = await library.create(project);
  await library.save(created.id, {...project, name: 'Second version'}, {expectedRevision: 1});
  await changeStoredRevision(indexedDB, name, created.id, 2, row => { row.payload = row.payload.replace('Second version', 'Forged version'); });
  await assert.rejects(library.get(created.id), error => error.code === 'CORRUPT_STORAGE');
  await assert.rejects(library.getRevision(created.id, 2), error => error.code === 'CORRUPT_STORAGE');
  await assert.rejects(library.restore(created.id, 2, {expectedRevision: 2}), error => error.code === 'CORRUPT_STORAGE');
  assert.deepEqual((await library.getRevision(created.id, 1)).project, project);
  assert.equal((await library.revisions(created.id)).length, 2);
  const recovered = await library.restore(created.id, 1, {expectedRevision: 2});
  assert.equal(recovered.revision, 3); assert.deepEqual(recovered.project, project);
});

test('cloud mapping updates do not create local model revisions and cannot roll cloud revision backwards', async t => {
  const {library} = await fixture(t), created = await library.create(createBuildingProject());
  await library.setCloudBinding(created.id, {id: 'cloud-remote', revision: 4}, {expectedRevision: 1});
  assert.deepEqual(await library.getCloudBinding(created.id), {id: 'cloud-remote', revision: 4});
  assert.equal((await library.get(created.id)).revision, 1);
  assert.equal((await library.revisions(created.id)).length, 1);
  await assert.rejects(library.setCloudBinding(created.id, {id: 'cloud-remote', revision: 3}), error => error.code === 'CLOUD_BINDING_CONFLICT');
  await library.save(created.id, {...created.project, name: 'Changed while uploading'}, {expectedRevision: 1});
  await assert.rejects(library.setCloudBinding(created.id, {id: 'cloud-remote', revision: 5}, {expectedRevision: 1}), error => error.code === 'REVISION_CONFLICT');
  assert.equal((await library.getCloudBinding(created.id)).revision, 4);
});

test('local snapshots beyond the cloud row budget remain recoverable through the shared file format', async t => {
  const {library} = await fixture(t), project = createBuildingProject();
  project.issues = Array.from({length: 300}, (_, index) => ({id: 'I-' + index, title: 'Note', discipline: 'architecture', status: 'open', note: '字'.repeat(2600), objectIds: []}));
  const created = await library.create(project);
  assert.ok(created.bytes > 1_900_000);
  const restored = await library.get(created.id);
  assert.deepEqual(parseBuildingProject(serializeBuildingProject(restored.project)), project);
});

test('raw recovery backups preserve empty, malformed and Unicode content without injecting documents', async t => {
  const {library} = await fixture(t);
  for (const raw of ['', '{bad', '原始数据\u0000\r\n']) {
    const id = await library.backupRaw(raw, {reason: 'test-recovery', source: 'old-key'});
    assert.equal((await library.getBackup(id)).raw, raw);
  }
  assert.equal((await library.listBackups()).length, 3);
  assert.ok((await library.listBackups()).every(value => !('raw' in value)));
  assert.deepEqual(await library.list(), []);
});

test('unapplied and invalid form drafts survive reopening, stay tab-specific and never create model revisions', async t => {
  const {library, open} = await fixture(t), created = await library.create(createBuildingProject());
  const draft = {baseRevision: 1, forms: [{id: 'object-form', values: [{name: 'width', value: '-invalid'}, {name: 'locked', value: 'on', checked: false}]}], selection: {kind: 'spaces', id: created.project.spaces[1].id}, levelId: created.project.levels[0].id, projectName: '  尚未应用的项目名称  ', designBrief: '尚未发出', designFeedback: '追加意见'};
  await library.saveDraft(created.id, 'tab-one', draft);
  assert.equal(await library.getDraft(created.id, 'tab-two'), null);
  const other = await open(), recovered = await other.getDraft(created.id, 'tab-one');
  const {documentId, tabId, updatedAt, ...content} = recovered;
  assert.deepEqual(content, draft); assert.equal(documentId, created.id); assert.equal(tabId, 'tab-one'); assert.ok(updatedAt);
  assert.equal((await library.revisions(created.id)).length, 1);
  assert.equal((await library.get(created.id)).revision, 1);
  await other.deleteDraft(created.id, 'tab-one'); assert.equal(await library.getDraft(created.id, 'tab-one'), null);
});

test('draft validation rejects credential fields, prototype payloads, missing object identity and oversized UTF-8 data', async t => {
  const {library} = await fixture(t), created = await library.create(createBuildingProject()), valid = {baseRevision: 1, forms: []};
  for (const input of [{...valid, apiKey: 'secret'}, JSON.parse('{"baseRevision":1,"forms":[],"__proto__":{"polluted":true}}'), {baseRevision: 1, forms: [{id: 'brief-form', values: [{name: 'password', value: 'secret'}]}]}, {baseRevision: 1, forms: [{id: 'object-form', values: [{name: 'width', value: '2'}]}]}]) {
    await assert.rejects(library.saveDraft(created.id, 'tab-one', input), error => error.code === 'INVALID_DRAFT');
  }
  await assert.rejects(library.saveDraft(created.id, 'tab-one', {...valid, designBrief: '字'.repeat(Math.ceil(BUILDING_DRAFT_MAX_BYTES / 3))}), error => error.code === 'DRAFT_TOO_LARGE');
  assert.equal(await library.getDraft(created.id, 'tab-one'), null);
});

test('project name recovery retains invalid raw text until explicitly applied and rejects unbounded values', async t => {
  const {library} = await fixture(t), created = await library.create(createBuildingProject());
  for (const projectName of ['', ' '.repeat(8), '名'.repeat(2000)]) {
    await library.saveDraft(created.id, 'tab-name', {baseRevision: 1, forms: [], projectName});
    assert.equal((await library.getDraft(created.id, 'tab-name')).projectName, projectName);
    assert.equal((await library.get(created.id)).project.name, created.project.name);
    assert.equal((await library.get(created.id)).revision, 1);
  }
  for (const projectName of [null, 4, '名'.repeat(2001)]) await assert.rejects(library.saveDraft(created.id, 'tab-name', {baseRevision: 1, forms: [], projectName}), error => error.code === 'INVALID_DRAFT');
  assert.equal((await library.getDraft(created.id, 'tab-name')).projectName, '名'.repeat(2000));
});

test('missing or closed IndexedDB fails explicitly without substituting a volatile successful store', async t => {
  await assert.rejects(openBuildingLibrary({indexedDB: null}), error => error.code === 'STORAGE_UNAVAILABLE');
  const {library} = await fixture(t); library.close();
  await assert.rejects(library.list(), error => error.code === 'STORAGE_CLOSED');
});
