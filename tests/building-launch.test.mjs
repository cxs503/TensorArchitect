import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {
  BUILDING_LAUNCH_KEY, BUILDING_STORAGE_KEY, BUILDING_BACKUP_LATEST_KEY,
  parseBuildingLaunch, commitBuildingLaunch, readBuildingLaunchBackup,
} from '../dist/core/building-launch.js';
import {normalizeBuildingProject} from '../dist/core/building-project.js';
import {serializeBuildingProject, parseBuildingProject} from '../dist/core/building-io.js';
import {createProjectForType, resolveBuildingProfile} from '../dist/core/building-types.js';
import {buildingLaunchDetails} from '../dist/building-ui.js';

function memoryStorage(initial = {}, hooks = {}) {
  const data = new Map(Object.entries(initial)), writes = [], removals = [];
  const storage = {
    data, writes, removals,
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) {
      writes.push({key, value});
      hooks.beforeSet?.(key, value, storage);
      data.set(key, String(value));
      hooks.afterSet?.(key, value, storage);
    },
    removeItem(key) {
      removals.push(key);
      hooks.beforeRemove?.(key, storage);
      data.delete(key);
    },
  };
  return storage;
}

function fixture() {
  const currentProject = createProjectForType(resolveBuildingProfile({typeId: 'workplace.office'}));
  currentProject.name = '已有办公项目 A';
  currentProject.brief.intent = '保留办公项目 A 的空间任务。';
  const incoming = createProjectForType(resolveBuildingProfile({typeId: 'education.primary'}));
  incoming.name = '新小学项目 B';
  incoming.brief.intent = '围绕小学项目 B 的教学与活动需求设计。';
  const rawTransfer = JSON.stringify({
    schemaVersion: 1,
    createdAt: '2026-12-06T08:00:00.000Z',
    source: {kind: 'type-template', id: 'education.primary', label: '小学类型草案'},
    project: incoming,
  });
  return {currentProject, incoming, rawTransfer};
}

test('handoff durably preserves the exact active text before replacing it and consuming the pending request', () => {
  const {currentProject, incoming, rawTransfer} = fixture();
  const original = ' \n' + JSON.stringify(currentProject, null, 3) + '\n\t';
  const activeStorage = memoryStorage({[BUILDING_STORAGE_KEY]: original});
  const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: rawTransfer});
  const before = structuredClone(currentProject);
  const result = commitBuildingLaunch({activeStorage, transferStorage, currentProject, rawTransfer});
  assert.equal(result.pendingConsumed, true);
  assert.equal(transferStorage.getItem(BUILDING_LAUNCH_KEY), null);
  assert.equal(result.backup.raw, original);
  assert.equal(activeStorage.getItem(result.backup.key), original);
  assert.deepEqual(readBuildingLaunchBackup(activeStorage), result.backup);
  assert.ok(Number.isFinite(Date.parse(result.backup.createdAt)));
  assert.deepEqual(parseBuildingProject(activeStorage.getItem(BUILDING_STORAGE_KEY)), incoming);
  assert.deepEqual(result.project, incoming);
  assert.deepEqual(result.project.designProfile, incoming.designProfile);
  assert.deepEqual(currentProject, before);
  assert.deepEqual(activeStorage.writes.map(write => write.key), [
    result.backup.key, BUILDING_BACKUP_LATEST_KEY, BUILDING_STORAGE_KEY,
  ]);
});

test('damaged or empty original text is backed up verbatim instead of backing up the fallback sample', () => {
  for (const original of ['{unreadable original project\n\u0000', '']) {
    const {currentProject, rawTransfer} = fixture();
    const activeStorage = memoryStorage({[BUILDING_STORAGE_KEY]: original});
    const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: rawTransfer});
    const result = commitBuildingLaunch({activeStorage, transferStorage, currentProject, rawTransfer});
    assert.equal(result.backup.raw, original);
    assert.equal(readBuildingLaunchBackup(activeStorage).raw, original);
    assert.notEqual(result.backup.raw, serializeBuildingProject(currentProject));
    assert.equal(result.pendingConsumed, true);
  }
});

test('a missing stored project falls back to the serialized current project and an absent backup reads as null', () => {
  const {currentProject, rawTransfer} = fixture();
  const activeStorage = memoryStorage();
  assert.equal(readBuildingLaunchBackup(activeStorage), null);
  const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: rawTransfer});
  const result = commitBuildingLaunch({activeStorage, transferStorage, currentProject, rawTransfer});
  assert.equal(result.backup.raw, serializeBuildingProject(currentProject));
  assert.deepEqual(parseBuildingProject(result.backup.raw), currentProject);
});

test('each durable write failure preserves the previous active project and the full pending request', async t => {
  for (const [writePoint, label] of [[1, 'raw backup'], [2, 'latest pointer'], [3, 'new active project']]) {
    await t.test(label, () => {
      const {currentProject, rawTransfer} = fixture();
      const original = serializeBuildingProject(currentProject);
      const activeStorage = memoryStorage({[BUILDING_STORAGE_KEY]: original}, {
        beforeSet(_key, _value, storage) {
          if (storage.writes.length === writePoint) throw new DOMException('Storage full', 'QuotaExceededError');
        },
      });
      const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: rawTransfer});
      assert.throws(() => commitBuildingLaunch({activeStorage, transferStorage, currentProject, rawTransfer}), {name: 'QuotaExceededError'});
      assert.equal(activeStorage.getItem(BUILDING_STORAGE_KEY), original);
      assert.equal(transferStorage.getItem(BUILDING_LAUNCH_KEY), rawTransfer);
      assert.deepEqual(transferStorage.removals, []);
      assert.equal(activeStorage.writes.length, writePoint);
      if (writePoint === 3) assert.equal(readBuildingLaunchBackup(activeStorage).raw, original);
      else assert.equal(readBuildingLaunchBackup(activeStorage), null);
    });
  }
});

test('malformed and superseded transfers cannot write a backup or alter either current or pending data', () => {
  for (const invalid of [false, true]) {
    const {currentProject, rawTransfer} = fixture();
    const original = serializeBuildingProject(currentProject);
    const supplied = invalid ? '{malformed transfer' : rawTransfer;
    const pending = invalid ? supplied : 'a newer pending request';
    const activeStorage = memoryStorage({[BUILDING_STORAGE_KEY]: original});
    const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: pending});
    assert.throws(() => commitBuildingLaunch({activeStorage, transferStorage, currentProject, rawTransfer: supplied}));
    assert.equal(activeStorage.getItem(BUILDING_STORAGE_KEY), original);
    assert.equal(transferStorage.getItem(BUILDING_LAUNCH_KEY), pending);
    assert.deepEqual(activeStorage.writes, []);
    assert.deepEqual(transferStorage.removals, []);
  }
});

test('a newer pending request arriving during the commit is preserved after the reviewed project becomes durable', () => {
  const {currentProject, incoming, rawTransfer} = fixture();
  const newerTransfer = JSON.stringify({...JSON.parse(rawTransfer), createdAt: '2026-12-06T09:00:00.000Z'});
  const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: rawTransfer});
  const activeStorage = memoryStorage({[BUILDING_STORAGE_KEY]: serializeBuildingProject(currentProject)}, {
    afterSet(key) {
      if (key === BUILDING_STORAGE_KEY) transferStorage.setItem(BUILDING_LAUNCH_KEY, newerTransfer);
    },
  });
  const result = commitBuildingLaunch({activeStorage, transferStorage, currentProject, rawTransfer});
  assert.deepEqual(parseBuildingProject(activeStorage.getItem(BUILDING_STORAGE_KEY)), incoming);
  assert.equal(transferStorage.getItem(BUILDING_LAUNCH_KEY), newerTransfer);
  assert.equal(result.pendingConsumed, false);
  assert.deepEqual(transferStorage.removals, []);
});

test('failure to consume session storage keeps the new project and its raw backup recoverable', () => {
  const {currentProject, incoming, rawTransfer} = fixture();
  const original = serializeBuildingProject(currentProject);
  const activeStorage = memoryStorage({[BUILDING_STORAGE_KEY]: original});
  const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: rawTransfer}, {
    beforeRemove() { throw new DOMException('Session storage denied', 'SecurityError'); },
  });
  const result = commitBuildingLaunch({activeStorage, transferStorage, currentProject, rawTransfer});
  assert.equal(result.pendingConsumed, false);
  assert.equal(transferStorage.getItem(BUILDING_LAUNCH_KEY), rawTransfer);
  assert.deepEqual(parseBuildingProject(activeStorage.getItem(BUILDING_STORAGE_KEY)), incoming);
  assert.equal(readBuildingLaunchBackup(activeStorage).raw, original);
  assert.equal(activeStorage.getItem(result.backup.key), original);
});

test('successive imports get different durable backup keys and preserve earlier raw backups', () => {
  const {currentProject, incoming, rawTransfer} = fixture();
  const original = serializeBuildingProject(currentProject);
  const activeStorage = memoryStorage({[BUILDING_STORAGE_KEY]: original});
  const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: rawTransfer});
  const first = commitBuildingLaunch({activeStorage, transferStorage, currentProject, rawTransfer});
  const nextRaw = JSON.stringify({...JSON.parse(rawTransfer), project: currentProject});
  const intermediateRaw = activeStorage.getItem(BUILDING_STORAGE_KEY);
  transferStorage.setItem(BUILDING_LAUNCH_KEY, nextRaw);
  const second = commitBuildingLaunch({activeStorage, transferStorage, currentProject: incoming, rawTransfer: nextRaw});
  assert.notEqual(first.backup.key, second.backup.key);
  assert.equal(activeStorage.getItem(first.backup.key), original);
  assert.equal(activeStorage.getItem(second.backup.key), intermediateRaw);
  assert.deepEqual(readBuildingLaunchBackup(activeStorage), second.backup);
});

// Execute the actual page handlers with storage/DOM adapters. This catches a UI
// regression even if the durable helper remains correct; no browser is required.
const uiSource = readFileSync(new URL('../dist/building-ui.js', import.meta.url), 'utf8');
function sourceBetween(start, end) {
  const begin = uiSource.indexOf(start), finish = uiSource.indexOf(end, begin);
  assert.ok(begin >= 0 && finish > begin, `UI handler anchor is missing: ${start}`);
  return uiSource.slice(begin, finish);
}

function launchUI({quotaAt = null} = {}) {
  const {currentProject, incoming, rawTransfer} = fixture();
  const activeStorage = memoryStorage({[BUILDING_STORAGE_KEY]: serializeBuildingProject(currentProject)}, {
    beforeSet(_key, _value, storage) {
      if (storage.writes.length === quotaAt) throw new DOMException('Storage full', 'QuotaExceededError');
    },
  });
  const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: rawTransfer});
  const nodes = new Map(), errors = [], downloads = [];
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, {value: '', hidden: true, textContent: '', dataset: {}});
    return nodes.get(id);
  };
  const state = {project: currentProject, history: [], preview: null, persistenceBlocked: false, alternatives: []};
  $('design-brief').value = currentProject.brief.intent;
  $('design-feedback').value = '只属于旧办公项目 A 的追加意见。';
  const context = {
    $, state, BUILDING_LAUNCH_KEY, STORAGE_KEY: BUILDING_STORAGE_KEY,
    normalizeBuildingProject, serializeBuildingProject, parseBuildingProject,
    parseBuildingLaunch, commitBuildingLaunch, readBuildingLaunchBackup, buildingLaunchDetails, URLSearchParams,
    location: {search: '?launch=1', pathname: '/building.html'},
    history: {replaceState() {}}, localStorage: activeStorage, sessionStorage: transferStorage,
    showError(message) { if (message) errors.push(message); },
    attempt(fn) { try { return fn(); } catch (error) { errors.push(error.message); } },
    flushDrafts() {}, ensureSelection() {}, render() {}, page() {}, toast() {}, cancelDesign() {},
    download(name, content) { downloads.push({name, content}); }, safeName: String,
  };
  const selected = [
    sourceBetween('  function persist(){', '  function download('),
    sourceBetween('  function updateProject(', '  function metadata('),
    sourceBetween('  function resetDesignContext(){', '  function reviewLaunch(){'),
    sourceBetween('  function reviewLaunch(){', '  function renderWorkflow('),
    sourceBetween("  $('undo-project').onclick=", "  $('new-project').onclick="),
  ].join('\n');
  vm.runInNewContext(selected + '\nreviewLaunch();', context, {timeout: 1000});
  return {$, state, currentProject, incoming, rawTransfer, activeStorage, transferStorage, errors, downloads};
}

test('accept and undo use their respective project brief and clear unrelated agent feedback', () => {
  const ui = launchUI();
  assert.equal(ui.$('launch-review').hidden, false);
  ui.$('launch-accept').onclick();
  assert.deepEqual(ui.errors, []);
  assert.equal(ui.state.project.id, ui.incoming.id);
  assert.equal(ui.$('design-brief').value, ui.incoming.brief.intent);
  assert.equal(ui.$('design-feedback').value, '');
  assert.equal(ui.$('launch-review').hidden, true);
  assert.equal(ui.$('download-launch-backup').hidden, false);
  assert.equal(ui.downloads[0].content, serializeBuildingProject(ui.currentProject));
  ui.$('design-feedback').value = '只属于新小学项目 B 的修改意见。';
  ui.$('undo-project').onclick();
  assert.equal(ui.state.project.id, ui.currentProject.id);
  assert.deepEqual(ui.state.project.designProfile, ui.currentProject.designProfile);
  assert.equal(ui.$('design-brief').value, ui.currentProject.brief.intent);
  assert.equal(ui.$('design-feedback').value, '');
  assert.deepEqual(parseBuildingProject(ui.activeStorage.getItem(BUILDING_STORAGE_KEY)), ui.currentProject);
});

test('failed UI acceptance leaves the original model, agent context and pending review intact', () => {
  const ui = launchUI({quotaAt: 3});
  ui.$('launch-accept').onclick();
  assert.equal(ui.errors.length, 1);
  assert.equal(ui.state.project.id, ui.currentProject.id);
  assert.equal(ui.state.history.length, 0);
  assert.equal(ui.$('design-brief').value, ui.currentProject.brief.intent);
  assert.equal(ui.$('design-feedback').value, '只属于旧办公项目 A 的追加意见。');
  assert.equal(ui.transferStorage.getItem(BUILDING_LAUNCH_KEY), ui.rawTransfer);
  assert.equal(ui.$('launch-review').hidden, false);
  assert.deepEqual(ui.downloads, []);
});
