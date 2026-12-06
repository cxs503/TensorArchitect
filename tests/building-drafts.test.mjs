import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {IDBFactory} from 'fake-indexeddb';
import {openBuildingLibrary} from '../dist/core/building-library.js';
import {createBuildingProject} from '../dist/core/building-project.js';

const uiSource = readFileSync(new URL('../dist/building-ui.js', import.meta.url), 'utf8');
const start = uiSource.indexOf('  async function writeFormDraft(){');
const end = uiSource.indexOf("  $('form-draft-download').onclick=", start);
assert.ok(start >= 0 && end > start, 'The actual UI draft handlers must be present');
const draftHandlers = uiSource.slice(start, end);
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise, resolve}; };

/** Runs production UI functions; durable reads/writes use the real library transaction implementation. */
async function fixture(t) {
  const library = await openBuildingLibrary({indexedDB: new IDBFactory(), name: 'ui-draft-regression'});
  t.after(() => library.close());
  const project = createBuildingProject(), record = await library.create(project), tabId = 'tab-draft-test';
  const old = await library.saveDraft(record.id, tabId, {baseRevision: record.revision, forms: [], projectName: '旧名称草稿', designBrief: '旧设计指令', designFeedback: '旧追加意见'});
  const nodes = new Map();
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, {value: '', textContent: '', hidden: true, dataset: {}});
    return nodes.get(id);
  };
  $('building-project-name').value = project.name;
  $('design-brief').value = project.brief.intent;
  const operations = [], hooks = {getDraft: null, failBackup: false};
  let rendered = 0;
  const context = {
    $, clone: structuredClone, clearTimeout() {},
    draftTimer: null, draftGeneration: 0, draftPersistedGeneration: 0,
    draftWrite: Promise.resolve(), archivedFormDrafts: new WeakSet(), staleFormDraft: null,
    session: {record}, tabId,
    state: {project, selection: {kind: 'spaces', id: project.spaces[0].id}, levelId: project.levels[0].id, nameDirty: false},
    captureDrafts: () => [],
    restoreDrafts() {},
    locate(id) {
      if (project.site.id === id) return {kind: 'site', id};
      for (const kind of ['buildings', 'levels', 'spaces', 'walls', 'openings']) if (project[kind].some(value => value.id === id)) return {kind, id};
      return null;
    },
    render() { rendered++; $('building-project-name').value = project.name; },
    library: {
      getDraft: (...args) => hooks.getDraft ? hooks.getDraft(...args) : library.getDraft(...args),
      async backupRaw(raw, options) {
        operations.push({type: 'backup', raw, source: options.source});
        if (hooks.failBackup) throw new DOMException('Backup storage is full', 'QuotaExceededError');
        return library.backupRaw(raw, options);
      },
      async saveDraft(id, tab, value) {
        operations.push({type: 'save', id, tab});
        // VM values cross a JavaScript realm; the browser's form and library share one realm.
        return library.saveDraft(id, tab, structuredClone(value));
      },
      async deleteDraft(id, tab) { operations.push({type: 'delete', id, tab}); return library.deleteDraft(id, tab); },
    },
  };
  vm.createContext(context);
  vm.runInContext(draftHandlers, context, {timeout: 1000});
  return {library, project, record, tabId, old, $, hooks, context, operations, rendered: () => rendered};
}

test('a late UI draft read preserves newly typed inputs and archives the exact old draft before saving the new one', async t => {
  const ui = await fixture(t), readStarted = deferred(), release = deferred();
  ui.hooks.getDraft = async (...args) => {
    const draft = await ui.library.getDraft(...args);
    readStarted.resolve(); await release.promise; return draft;
  };
  const restoring = ui.context.restoreFormDraft();
  await readStarted.promise;
  ui.$('building-project-name').value = '刚刚输入的新名称';
  ui.$('design-brief').value = '刚刚输入的新设计要求';
  ui.$('design-feedback').value = '刚刚输入的新反馈';
  ui.context.draftGeneration++;
  release.resolve(); await restoring;
  assert.equal(ui.$('building-project-name').value, '刚刚输入的新名称');
  assert.equal(ui.$('design-brief').value, '刚刚输入的新设计要求');
  assert.equal(ui.$('design-feedback').value, '刚刚输入的新反馈');
  assert.equal(ui.rendered(), 0, 'Late content must not be applied through fillFormDraft');
  assert.equal(ui.$('form-draft-note').hidden, false);
  assert.equal(ui.context.staleFormDraft.projectName, ui.old.projectName);
  const backups = await ui.library.listBackups();
  assert.equal(backups.length, 1);
  assert.equal((await ui.library.getBackup(backups[0].id)).raw, JSON.stringify(ui.old, null, 2) + '\n');
  await ui.context.writeFormDraft();
  const saved = await ui.library.getDraft(ui.record.id, ui.tabId);
  assert.equal(saved.projectName, '刚刚输入的新名称');
  assert.equal(saved.designBrief, '刚刚输入的新设计要求');
  assert.equal(saved.designFeedback, '刚刚输入的新反馈');
  assert.deepEqual(ui.operations.map(value => value.type), ['backup', 'save']);
  assert.equal((await ui.library.get(ui.record.id)).revision, 1);
});

test('repeated queued UI draft writes archive the same stale object only once while preserving the newest input', async t => {
  const ui = await fixture(t); ui.context.staleFormDraft = ui.old;
  ui.$('building-project-name').value = '第一轮名称'; ui.context.draftGeneration = 1;
  const first = ui.context.writeFormDraft();
  ui.$('building-project-name').value = '第二轮名称'; ui.context.draftGeneration = 2;
  const second = ui.context.writeFormDraft();
  await Promise.all([first, second]);
  ui.$('building-project-name').value = '第三轮名称'; ui.context.draftGeneration = 3;
  await ui.context.writeFormDraft();
  assert.equal(ui.operations.filter(value => value.type === 'backup').length, 1);
  assert.equal((await ui.library.listBackups()).length, 1);
  assert.equal((await ui.library.getDraft(ui.record.id, ui.tabId)).projectName, '第三轮名称');
  assert.equal(ui.context.draftPersistedGeneration, 3);
  assert.equal((await ui.library.revisions(ui.record.id)).length, 1);
});

test('failed stale-draft backup cannot replace the stored draft or mark fresh UI input as persisted', async t => {
  const ui = await fixture(t); ui.context.staleFormDraft = ui.old; ui.hooks.failBackup = true;
  ui.$('building-project-name').value = '备份失败时保留的新名称'; ui.context.draftGeneration = 1;
  await assert.rejects(ui.context.writeFormDraft(), error => error.name === 'QuotaExceededError');
  assert.equal(ui.context.draftPersistedGeneration, 0);
  assert.equal(ui.operations.filter(value => value.type === 'save' || value.type === 'delete').length, 0);
  assert.deepEqual(await ui.library.getDraft(ui.record.id, ui.tabId), ui.old);
  assert.equal(ui.context.archivedFormDrafts.has(ui.old), false);
  assert.equal(ui.$('building-project-name').value, '备份失败时保留的新名称');
  assert.equal((await ui.library.listBackups()).length, 0);
  ui.hooks.failBackup = false;
  await ui.context.writeFormDraft();
  assert.equal((await ui.library.listBackups()).length, 1);
  assert.equal((await ui.library.getDraft(ui.record.id, ui.tabId)).projectName, '备份失败时保留的新名称');
  assert.equal(ui.context.draftPersistedGeneration, 1);
});
