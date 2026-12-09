import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {IDBFactory} from 'fake-indexeddb';
import {
  BUILDING_LAUNCH_KEY, BUILDING_STORAGE_KEY, BUILDING_BACKUP_LATEST_KEY,
  parseBuildingLaunch, commitBuildingLaunch, readBuildingLaunchBackup,
} from '../dist/core/building-launch.js';
import {normalizeBuildingProject} from '../dist/core/building-project.js';
import {serializeBuildingProject, parseBuildingProject} from '../dist/core/building-io.js';
import {createProjectForType, resolveBuildingProfile} from '../dist/core/building-types.js';
import {openBuildingLibrary} from '../dist/core/building-library.js';
import {openPlatformProjectLibrary,withPlatformProjectContext} from '../dist/core/platform-project.js';
import {BuildingSession} from '../dist/core/building-session.js';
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

// The legacy single-slot helper above remains supported independently. The page
// now uses the real multi-document library and session; execute those production
// UI functions with only DOM/render and JavaScript-realm adapters here.
const uiSource = readFileSync(new URL('../dist/building-ui.js', import.meta.url), 'utf8');
function sourceBetween(start, end) {
  const begin = uiSource.indexOf(start), finish = uiSource.indexOf(end, begin);
  assert.ok(begin >= 0 && finish > begin, `UI handler anchor is missing: ${start}`);
  return uiSource.slice(begin, finish);
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

async function launchUI(t) {
  const {currentProject, incoming, rawTransfer: originalTransfer} = fixture();
  // Imported project IDs may collide. Document identity must still be independent.
  incoming.id = currentProject.id;
  const rawTransfer = JSON.stringify({...JSON.parse(originalTransfer), project: incoming});
  const legacyRaw = ' \n' + JSON.stringify(currentProject, null, 3) + '\n\t';
  const activeStorage = memoryStorage({[BUILDING_STORAGE_KEY]: legacyRaw});
  const transferStorage = memoryStorage({[BUILDING_LAUNCH_KEY]: rawTransfer});
  const indexedDB=new IDBFactory(),store = await openBuildingLibrary({indexedDB, name: 'building-launch-ui'});
  const platform=await openPlatformProjectLibrary({indexedDB,name:'building-launch-ui'});
  t.after(() => {store.close();platform.close();});
  const originalRecord = await store.create(currentProject);
  const originalProject=await platform.ensureProjectForAlias({kind:'building',id:originalRecord.id,scope:'local'},{name:currentProject.name});
  const operations = [], hooks = {failure: null, saveGate: null};
  async function write(type, action, details = {}) {
    operations.push({type, phase: 'start', ...details});
    if (type === 'save' && hooks.saveGate) {
      hooks.saveGate.started.resolve();
      await hooks.saveGate.release.promise;
    }
    if (hooks.failure === type) throw new DOMException(type + ' storage full', 'QuotaExceededError');
    const result = await action();
    operations.push({type, phase: 'committed', ...details});
    return result;
  }
  const library = {
    ...store,
    save(id, project, options) { return write('save', () => store.save(id, structuredClone(project), options), {id}); },
    create(project) { return write('create', () => store.create(structuredClone(project))); },
    backupRaw(raw, options) { return write('backup', () => store.backupRaw(raw, options), {raw, source: options.source}); },
    saveDraft(id, tab, value) { return write('draft', () => store.saveDraft(id, tab, structuredClone(value)), {id}); },
    deleteDraft(id, tab) { return write('delete-draft', () => store.deleteDraft(id, tab), {id}); },
  };
  const nodes = new Map(), errors = [], downloads = [], attempts = [];
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, {value: '', hidden: true, textContent: '', dataset: {}, elements: []});
    return nodes.get(id);
  };
  const state = {
    project: structuredClone(currentProject), history: [], preview: null,
    persistenceBlocked: false, alternatives: [{id: 'old-office-candidate'}],
    kind: 'spaces', levelId: currentProject.levels[0].id,
    selection: {kind: 'spaces', id: currentProject.spaces[0].id},
    nameDirty: false, documentBusy: false, busy: false, sequence: 0,
  };
  const oldContext = {brief: '只属于旧办公项目 A 的待执行指令。', feedback: '只属于旧办公项目 A 的追加意见。'};
  $('design-brief').value = oldContext.brief;
  $('design-feedback').value = oldContext.feedback;
  const briefElements = ['use', 'intent', 'location'].map(name => ({name, value: currentProject.brief[name], checked: false}));
  for (const element of briefElements) briefElements[element.name] = element;
  $('brief-form').elements = briefElements;
  const location = new URL('https://tensorarchitect.example/building.html?launch=1');
  const navigations=[],navigationGuards=new Set();
  location.assign=href=>{
    if(hooks.failure==='navigate')throw new Error('navigate storage full');
    navigations.push(new URL(href,location).href);location.href=navigations.at(-1);
    operations.push({type:'navigate',phase:'committed',href:location.href});
  };
  const rendered = [];
  function render() {
    rendered.push(state.project.name);
    $('building-project-name').value = state.project.name;
    for (const element of briefElements) element.value = state.project.brief[element.name];
  }
  function showError(message) { if (message) errors.push(message); }
  const context = {
    $, state, library, BUILDING_LAUNCH_KEY, STORAGE_KEY: BUILDING_STORAGE_KEY,
    ACTIVE_DOCUMENT_KEY: 'tensorarchitect-building-active-document-v1',
    // The browser modules share a realm. Clone VM-created form objects across the
    // test boundary so the real normalizer's plain-object check remains enabled.
    normalizeBuildingProject: value => normalizeBuildingProject(structuredClone(value)),
    serializeBuildingProject, parseBuildingProject, parseBuildingLaunch,
    buildingLaunchDetails, URLSearchParams, URL, clone: structuredClone,
    location, history: {replaceState(_state, _title, url) { location.href = new URL(url, location).href; }},
    activeDocumentId:originalRecord.id,platformProject:originalProject,navigatingRecord:false,
    projectHref:(href,project,options={})=>withPlatformProjectContext(href,{projectId:project.id,buildingDocumentId:options.buildingDocumentId},{base:location.href}),
    registerProjectNavigationGuard:guard=>{navigationGuards.add(guard);return()=>navigationGuards.delete(guard);},
    prepareProjectNavigation:()=>write('navigation-guard',async()=>{for(const guard of navigationGuards)await guard();}),
    adoptLocalWorkspace:(kind,id,options)=>write('associate',async()=>{
      assert.equal(options.preferCurrent,false);assert.equal(options.activate,false);
      return platform.ensureProjectForAlias({kind,id,scope:'local'},{name:options.name});
    }),
    localStorage: activeStorage, sessionStorage: transferStorage, showError,
    attempt(fn) {
      try {
        const result = fn();
        if (result?.catch) { const completed = result.catch(error => showError(error.message)); attempts.push(completed); return completed; }
        return result;
      } catch (error) { showError(error.message); }
    },
    render, renderBusy() {}, renderInspector() {}, refreshCloudLabel() {},
    page(name) { state.page = name; }, toast() {},
    draftTimer: null, draftWrite: Promise.resolve(), staleFormDraft: null,
    draftGeneration: 0, draftPersistedGeneration: 0, archivedFormDrafts: new WeakSet(), tabId: 'launch-ui-tab',
    // Tests explicitly drain writes, rather than starting background debounce timers.
    setTimeout() { return 1; }, clearTimeout() {},
    download(name, content) { downloads.push({name, content}); }, safeName: String,
  };
  const session = new BuildingSession(library, {onCommit: () => context.scheduleFormDraft()});
  context.session = session; session.attach(originalRecord);
  const selected = [
    sourceBetween('  function persist(){', '  function download('),
    sourceBetween('  function selectedObject(){', '  function metadata('),
    sourceBetween('  function rememberDocument(', '  async function refreshLibrary('),
    sourceBetween('  function objectsFor(', '  function render(){'),
    sourceBetween('  function resetDesignContext(){', '  function reviewLaunch(){'),
    sourceBetween('  function reviewLaunch(){', '  function renderWorkflow('),
    sourceBetween('  function flushDrafts(){', '  function recordDesign('),
    sourceBetween('  function cancelDesign(', '  async function refreshConnection('),
    sourceBetween('  const captureDrafts=', "  $('form-draft-download').onclick="),
    sourceBetween('  const unregisterNavigation=registerProjectNavigationGuard(', "  for(const id of ['design-brief','design-feedback'])"),
    sourceBetween("  $('undo-project').onclick=", "  $('new-project').onclick="),
  ].join('\n');
  vm.createContext(context);
  vm.runInContext(selected + '\nreviewLaunch();', context, {timeout: 1000});
  render();
  // A full navigation discards the old UI before the next page initializes. The
  // DOM adapter re-enters the production record installer at that new boundary;
  // the separate Chromium audit exercises the actual page destruction/reload.
  async function finishNavigation(){
    const target=new URL(navigations.at(-1));const record=await store.get(target.searchParams.get('project'));
    context.activeDocumentId=record.id;context.platformProject=await platform.get(target.searchParams.get('platformProject'));
    session.attach(record);await context.useStoredDocument(record);return record;
  }
  return {$, state, context, session, store, platform, hooks, operations, originalRecord, originalProject, currentProject, incoming, rawTransfer, legacyRaw, oldContext, activeStorage, transferStorage, errors, downloads, rendered, attempts,navigations,finishNavigation};
}

function editCurrentForms(ui) {
  ui.$('building-project-name').value = '已有办公项目 A · 离开前保存';
  ui.state.nameDirty = true;
  ui.$('brief-form').elements.intent.value = '离开前补充并保存的办公任务书。';
  ui.$('brief-form').dataset.dirty = 'true';
  ui.context.scheduleFormDraft();
}

test('UI acceptance saves the current document and input draft before backing it up and opening an independent project', async t => {
  const ui = await launchUI(t);
  editCurrentForms(ui);
  ui.hooks.saveGate = {started: deferred(), release: deferred()};
  assert.equal(ui.$('launch-review').hidden, false);
  const accepting = ui.$('launch-accept').onclick();
  await ui.hooks.saveGate.started.promise;
  assert.equal(ui.session.record.id, ui.originalRecord.id);
  assert.equal(ui.state.documentBusy, true);
  assert.equal(ui.$('workspace-main').inert, true);
  assert.deepEqual(ui.operations.map(value => value.type), ['save']);
  assert.equal((await ui.store.get(ui.originalRecord.id)).revision, 1);
  assert.equal((await ui.store.list()).length, 1);
  assert.equal(ui.transferStorage.getItem(BUILDING_LAUNCH_KEY), ui.rawTransfer);
  ui.hooks.saveGate.release.resolve();
  await accepting;
  assert.deepEqual(ui.errors, []);
  assert.deepEqual(ui.operations.filter(value => value.phase === 'committed').map(value => value.type), ['save', 'draft', 'backup', 'create','draft','navigation-guard','associate','navigate']);
  const old = await ui.store.get(ui.originalRecord.id);
  assert.equal(old.revision, 2);
  assert.equal(old.project.name, '已有办公项目 A · 离开前保存');
  assert.equal(old.project.brief.intent, '离开前补充并保存的办公任务书。');
  assert.deepEqual((await ui.store.getRevision(old.id, 1)).project, ui.currentProject);
  const oldDraft = await ui.store.getDraft(old.id, ui.context.tabId);
  assert.equal(oldDraft.baseRevision, old.revision);
  assert.equal(oldDraft.projectName, old.project.name);
  assert.equal(oldDraft.designBrief, ui.oldContext.brief);
  assert.equal(oldDraft.designFeedback, ui.oldContext.feedback);
  const backups = await ui.store.listBackups();
  assert.equal(backups.length, 1);
  const backup = await ui.store.getBackup(backups[0].id);
  assert.equal(backup.raw, serializeBuildingProject(old.project));
  assert.equal(backup.source, old.id);
  assert.equal(backup.reason, '载入类型草案前保留当前项目');
  assert.equal(ui.navigations.length,1);
  const target=new URL(ui.navigations[0]),incomingId=target.searchParams.get('project');
  assert.equal(target.searchParams.get('page'),'brief');assert.notEqual(target.searchParams.get('platformProject'),ui.originalProject.id);
  assert.equal(ui.session.record.id,old.id,'The prior page retains its own document until the full navigation finishes');
  assert.equal((await ui.platform.findByAlias({kind:'building',id:incomingId,scope:'local'})).id,target.searchParams.get('platformProject'));
  await ui.finishNavigation();
  assert.notEqual(incomingId, old.id, 'A matching model ID must not overwrite the previous library document');
  assert.equal(ui.session.record.revision, 1);
  assert.equal(ui.session.status.dirty, false);
  assert.deepEqual(ui.state.project, ui.incoming);
  assert.deepEqual((await ui.store.get(incomingId)).project, ui.incoming);
  assert.equal((await ui.store.list()).length, 2);
  assert.equal(ui.$('design-brief').value, ui.incoming.brief.intent);
  assert.equal(ui.$('design-feedback').value, '');
  assert.equal(new URL(ui.navigations[0]).searchParams.has('launch'),false,'The destination opens without the consumed launch request');
  assert.equal(ui.state.history.length, 0, 'Undo must remain inside the new document');
  assert.equal(ui.state.alternatives.length, 0);
  assert.equal(ui.context.location.searchParams.get('launch'), null);
  assert.equal(ui.context.location.searchParams.get('project'), incomingId);
  assert.equal(ui.transferStorage.getItem(BUILDING_LAUNCH_KEY), null);
  assert.deepEqual(ui.transferStorage.removals, [BUILDING_LAUNCH_KEY]);
  assert.equal(ui.state.documentBusy, false);
  assert.equal(ui.$('workspace-main').inert, false);
  assert.equal(ui.activeStorage.getItem(BUILDING_STORAGE_KEY), ui.legacyRaw, 'The legacy recovery slot must remain untouched');

  // A new-document undo cannot jump into another document. Reopening the old
  // library record restores both its saved edit and its own unsent design input.
  await ui.$('undo-project').onclick();
  assert.equal(ui.session.record.id, incomingId);
  assert.deepEqual(ui.state.project, ui.incoming);
  assert.equal(ui.$('design-feedback').value, '');
  await ui.context.documentOperation(async () => ui.context.useStoredDocument(await ui.store.get(old.id)));
  assert.equal(new URL(ui.navigations.at(-1)).searchParams.get('platformProject'),ui.originalProject.id);
  await ui.finishNavigation();
  assert.equal(ui.session.record.id, old.id);
  assert.deepEqual(ui.state.project, old.project);
  assert.equal(ui.$('building-project-name').value, old.project.name);
  assert.equal(ui.$('design-brief').value, ui.oldContext.brief);
  assert.equal(ui.$('design-feedback').value, ui.oldContext.feedback);
  assert.deepEqual(await ui.store.getDraft(old.id, ui.context.tabId), oldDraft);
  assert.equal((await ui.store.get(incomingId)).revision, 1);
  assert.deepEqual(ui.errors, []);
});

test('failed UI backup or document creation preserves the saved old document, its context and the retryable transfer', async t => {
  for (const failure of ['backup', 'create']) await t.test(failure, async t => {
    const ui = await launchUI(t);
    editCurrentForms(ui); ui.hooks.failure = failure;
    await ui.$('launch-accept').onclick();
    assert.deepEqual(ui.errors, [failure + ' storage full']);
    assert.equal(ui.session.record.id, ui.originalRecord.id);
    assert.equal(ui.session.record.revision, 2);
    assert.equal(ui.session.status.dirty, false);
    const stored = await ui.store.get(ui.originalRecord.id);
    assert.deepEqual(ui.state.project, stored.project);
    assert.equal(stored.project.name, '已有办公项目 A · 离开前保存');
    assert.equal(stored.project.brief.intent, '离开前补充并保存的办公任务书。');
    assert.deepEqual(stored.project.designProfile, ui.currentProject.designProfile);
    assert.equal((await ui.store.list()).length, 1);
    assert.equal(ui.state.history.length, 1, 'A failed switch must retain the old document undo history');
    assert.equal(ui.state.alternatives[0].id, 'old-office-candidate');
    assert.equal(ui.$('design-brief').value, ui.oldContext.brief);
    assert.equal(ui.$('design-feedback').value, ui.oldContext.feedback);
    const draft = await ui.store.getDraft(stored.id, ui.context.tabId);
    assert.equal(draft.baseRevision, stored.revision);
    assert.equal(draft.designBrief, ui.oldContext.brief);
    assert.equal(draft.designFeedback, ui.oldContext.feedback);
    assert.equal(ui.transferStorage.getItem(BUILDING_LAUNCH_KEY), ui.rawTransfer);
    assert.deepEqual(ui.transferStorage.removals, []);
    assert.equal(ui.$('launch-review').hidden, false);
    assert.equal(ui.context.location.searchParams.get('launch'), '1');
    assert.equal(ui.state.documentBusy, false);
    assert.equal(ui.$('workspace-main').inert, false);
    assert.deepEqual(ui.downloads, []);
    assert.equal(ui.activeStorage.getItem(BUILDING_STORAGE_KEY), ui.legacyRaw);
    const backups = await ui.store.listBackups();
    assert.equal(backups.length, failure === 'backup' ? 0 : 1);
    if (backups.length) assert.equal((await ui.store.getBackup(backups[0].id)).raw, serializeBuildingProject(stored.project));
    assert.deepEqual(ui.operations.filter(value => value.phase === 'committed').map(value => value.type), failure === 'backup' ? ['save', 'draft'] : ['save', 'draft', 'backup']);

    ui.hooks.failure = null;
    await ui.$('launch-accept').onclick();
    assert.equal(ui.errors.length, 1, 'Retry must complete without another error');
    await ui.finishNavigation();
    assert.notEqual(ui.session.record.id, ui.originalRecord.id);
    assert.deepEqual(ui.state.project, ui.incoming);
    assert.equal(ui.transferStorage.getItem(BUILDING_LAUNCH_KEY), null);
    assert.equal((await ui.store.list()).length, 2);
    assert.deepEqual((await ui.store.get(stored.id)).project, stored.project);
  });
});

test('launch association and navigation failures retain the reviewed transfer and reuse its already-created independent document',async t=>{
  for(const failure of ['navigation-guard','associate','navigate'])await t.test(failure,async t=>{
    const ui=await launchUI(t);editCurrentForms(ui);ui.hooks.failure=failure;
    await ui.$('launch-accept').onclick();
    assert.equal(ui.errors.length,1);assert.equal(ui.transferStorage.getItem(BUILDING_LAUNCH_KEY),ui.rawTransfer);
    assert.equal(ui.session.record.id,ui.originalRecord.id);assert.equal(ui.navigations.length,0);
    const records=await ui.store.list();assert.equal(records.length,2);
    const prepared=records.find(record=>record.id!==ui.originalRecord.id);assert.deepEqual((await ui.store.get(prepared.id)).project,ui.incoming);
    const before=await ui.store.get(ui.originalRecord.id);assert.equal(before.project.brief.intent,'离开前补充并保存的办公任务书。');
    assert.equal((await ui.store.getDraft(before.id,ui.context.tabId)).designFeedback,ui.oldContext.feedback);
    ui.hooks.failure=null;await ui.$('launch-accept').onclick();assert.equal(ui.errors.length,1);
    assert.equal(new URL(ui.navigations[0]).searchParams.get('project'),prepared.id,'Retry reuses the durable prepared document instead of creating another copy');
    assert.equal((await ui.store.list()).length,2);assert.equal(ui.transferStorage.getItem(BUILDING_LAUNCH_KEY),null);
    assert.deepEqual(await ui.store.get(before.id),before);await ui.finishNavigation();assert.deepEqual(ui.state.project,ui.incoming);
  });
});
