import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory, IDBObjectStore} from 'fake-indexeddb';
import {openPlatformProjectLibrary, readPlatformProjectContext, withPlatformProjectContext, PLATFORM_PROJECT_STORES as S, PLATFORM_PROJECT_KINDS} from '../dist/core/platform-project.js';
import {openBuildingLibrary, BUILDING_LIBRARY_VERSION} from '../dist/core/building-library.js';
import {createBuildingProject} from '../dist/core/building-project.js';

const req = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const completion = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
async function fixture(t) {
  const indexedDB = new IDBFactory(), name = 'platform-project-test'; let sequence = 0, tick = 0;
  const connections = [], options = {indexedDB, name, uuid: () => 'fixture-' + (++sequence), now: () => new Date(1796778000000 + (++tick)).toISOString()};
  const open = async () => { const library = await openPlatformProjectLibrary(options); connections.push(library); return library; };
  const openBuilding = async () => { const library = await openBuildingLibrary(options); connections.push(library); return library; };
  t.after(() => connections.forEach(library => library.close()));
  return {indexedDB, name, options, open, openBuilding, library: await open()};
}
async function raw(indexedDB, name, stores, action, mode = 'readonly') {
  const db = await req(indexedDB.open(name));
  try { const tx = db.transaction(stores, mode), done = completion(tx); const result = await action(tx); await done; return result; }
  finally { db.close(); }
}
const rawGet = (f, store, key) => raw(f.indexedDB, f.name, [store], tx => req(tx.objectStore(store).get(key)));
async function mutate(f, store, key, transform) {
  return raw(f.indexedDB, f.name, [store], async tx => { const s = tx.objectStore(store), value = await req(s.get(key)); transform(value); await req(s.put(value)); }, 'readwrite');
}

test('upgrade reuses the existing v2 building database and preserves exact old model/revision bytes', async t => {
  const indexedDB = new IDBFactory(), name = 'old-building-library', opening = indexedDB.open(name, 2);
  opening.onupgradeneeded = () => {
    const db = opening.result;
    db.createObjectStore('documents', {keyPath: 'id'}).createIndex('updatedAt', 'updatedAt');
    db.createObjectStore('revisions', {keyPath: ['id', 'revision']}).createIndex('documentId', 'id');
    db.createObjectStore('revisionIndex', {keyPath: ['id', 'revision']}).createIndex('documentId', 'id');
    db.createObjectStore('backups', {keyPath: 'id'}).createIndex('createdAt', 'createdAt');
    db.createObjectStore('backupContents', {keyPath: 'id'});
    db.createObjectStore('drafts', {keyPath: ['documentId', 'tabId']});
  };
  const db = await req(opening), model = createBuildingProject(), payload = JSON.stringify(model), encoded = new TextEncoder().encode(payload);
  const sha256 = Buffer.from(await crypto.subtle.digest('SHA-256', encoded)).toString('hex');
  const row = {id: 'legacy-document', revision: 1, name: model.name, projectRevision: model.revision, createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-08T00:00:00Z', bytes: encoded.length, sha256};
  const tx = db.transaction(['documents', 'revisions', 'revisionIndex'], 'readwrite'), done = completion(tx);
  tx.objectStore('documents').add(row); tx.objectStore('revisions').add({...row, payload, reason: 'create'}); tx.objectStore('revisionIndex').add({...row, reason: 'create'}); await done; db.close();
  const before = await rawGet({indexedDB, name}, 'revisions', ['legacy-document', 1]);
  const platform = await openPlatformProjectLibrary({indexedDB, name}), building = await openBuildingLibrary({indexedDB, name});
  t.after(() => { platform.close(); building.close(); });
  assert.equal(BUILDING_LIBRARY_VERSION, 3);
  assert.deepEqual((await building.get('legacy-document')).project, model);
  assert.deepEqual(await rawGet({indexedDB, name}, 'revisions', ['legacy-document', 1]), before);
  const canonical = await platform.ensureProjectForAlias({kind: 'building', id: 'legacy-document'}, {name: model.name});
  assert.notEqual(canonical.id, model.id); assert.notEqual(canonical.id, 'legacy-document');
  assert.equal((await platform.findByAlias({kind: 'building', id: 'legacy-document'})).id, canonical.id);
  assert.equal((await indexedDB.databases()).length, 1);
  assert.equal((await indexedDB.databases())[0].version, 3);
});

test('same names remain separate canonical projects and exact per-project snapshots survive close/reopen', async t => {
  const f = await fixture(t), a = await f.library.create({name: '同名工程'}), b = await f.library.create({name: '同名工程'});
  assert.notEqual(a.id, b.id);
  const first = await f.library.saveWorkspace(a.id, 'production', {project: {id: 'model-a'}, inputs: [1, '暂定']}, {expectedRevision: 0, source: {documentId: 'a'}});
  await f.library.saveWorkspace(b.id, 'production', {project: {id: 'model-b'}}, {expectedRevision: 0});
  f.library.close(); const reopened = await f.open();
  assert.equal((await reopened.list()).length, 2);
  assert.deepEqual((await reopened.getWorkspace(a.id, 'production')).payload, first.payload);
  assert.equal((await reopened.getWorkspace(b.id, 'production')).payload.project.id, 'model-b');
  assert.equal(await reopened.getWorkspace(a.id, 'photo'), null);
  const copy = await reopened.getWorkspace(a.id, 'production'); copy.payload.inputs.push('caller mutation');
  assert.deepEqual((await reopened.getWorkspace(a.id, 'production')).payload, first.payload);
});

test('metadata optimistic transactions let one writer win without changing immutable old project state', async t => {
  const f = await fixture(t), other = await f.open(), p = await f.library.create({name: 'Original'});
  const results = await Promise.allSettled([f.library.update(p.id, {name: 'A'}, {expectedRevision: 1}), other.update(p.id, {stage: 'S2'}, {expectedRevision: 1})]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(results.find(x => x.status === 'rejected').reason.code, 'REVISION_CONFLICT');
  assert.equal((await f.library.get(p.id)).revision, 2);
  const original = await rawGet(f, S.projectRevisions, [p.id, 1]);
  assert.equal(JSON.parse(original.payload).name, 'Original'); assert.equal(JSON.parse(original.payload).stage, 'S0');
});

test('concurrent explicit legacy association is idempotent and never merges by display name', async t => {
  const f = await fixture(t), other = await f.open(), building = await f.openBuilding(), model = createBuildingProject();
  const a = await building.create(model), b = await building.create(model);
  const [first, repeated] = await Promise.all([
    f.library.ensureProjectForAlias({kind: 'building', id: a.id}, {name: 'Initial'}),
    other.ensureProjectForAlias({kind: 'building', id: a.id}, {name: 'Do not rename'}),
  ]);
  assert.equal(first.id, repeated.id); assert.equal(first.revision, 1);
  const independent = await other.ensureProjectForAlias({kind: 'building', id: b.id}, {name: first.name});
  assert.notEqual(independent.id, first.id); assert.equal((await f.library.list()).length, 2);
  assert.equal((await building.get(a.id)).revision, 1);
  assert.deepEqual((await building.get(a.id)).project, model);
});

test('alias collisions are atomic; unlinking preserves snapshots and explicit scopes stay distinct', async t => {
  const f = await fixture(t), other = await f.open(), a = await f.library.create({name: 'A'}), b = await f.library.create({name: 'B'});
  const alias = {kind: 'intake', id: 'dossier-one'};
  const results = await Promise.allSettled([f.library.linkAlias(a.id, alias, {expectedRevision: 1}), other.linkAlias(b.id, alias, {expectedRevision: 1})]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(results.find(x => x.status === 'rejected').reason.code, 'ALIAS_CONFLICT');
  const owner = await f.library.findByAlias(alias), loser = owner.id === a.id ? b : a;
  assert.equal((await f.library.get(loser.id)).revision, 1);
  await f.library.saveWorkspace(owner.id, 'intake', {originalReference: alias.id}, {expectedRevision: 0});
  await f.library.unlinkAlias(owner.id, alias, {expectedRevision: owner.revision});
  assert.equal(await f.library.findByAlias(alias), null);
  assert.equal((await f.library.getWorkspace(owner.id, 'intake')).payload.originalReference, alias.id);
  const scopedA = await f.library.ensureProjectForAlias({kind: 'agent', id: 'same-task', scope: 'remote:owner-a'}, {name: 'Same'});
  const scopedB = await f.library.ensureProjectForAlias({kind: 'agent', id: 'same-task', scope: 'remote:owner-b'}, {name: 'Same'});
  assert.notEqual(scopedA.id, scopedB.id);
});

test('missing local BIM document is not replaced by a guessed or generated model', async t => {
  const f = await fixture(t), p = await f.library.create({name: 'Existing'});
  await assert.rejects(f.library.linkAlias(p.id, {kind: 'building', id: 'absent'}, {expectedRevision: 1}), e => e.code === 'LEGACY_NOT_FOUND');
  await assert.rejects(f.library.ensureProjectForAlias({kind: 'building', id: 'absent'}), e => e.code === 'LEGACY_NOT_FOUND');
  assert.equal((await f.library.list()).length, 1); assert.equal((await f.library.get(p.id)).revision, 1);
});

test('workspace optimistic saves keep one winning edit and every earlier snapshot', async t => {
  const f = await fixture(t), other = await f.open(), p = await f.library.create({name: 'Concurrent'});
  await f.library.saveWorkspace(p.id, 'production', {value: 'v1'}, {expectedRevision: 0});
  const attempts = await Promise.allSettled([f.library.saveWorkspace(p.id, 'production', {value: 'A'}, {expectedRevision: 1}), other.saveWorkspace(p.id, 'production', {value: 'B'}, {expectedRevision: 1})]);
  assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 1);
  const rejected = attempts.find(x => x.status === 'rejected').reason;
  assert.equal(rejected.code, 'REVISION_CONFLICT'); assert.equal(rejected.actualRevision, 2);
  assert.equal((await f.library.getWorkspaceRevision(p.id, 'production', 1)).payload.value, 'v1');
  assert.deepEqual((await f.library.workspaceRevisions(p.id, 'production')).map(x => x.revision), [2, 1]);
  assert.equal((await f.library.get(p.id)).revision, 1);
  assert.equal((await f.library.getWorkspace(p.id, 'production')).payload.value, attempts.find(x => x.status === 'fulfilled').value.payload.value);
});

test('independent professional snapshots do not increment or contend on project metadata revision', async t => {
  const f = await fixture(t), other = await f.open(), p = await f.library.create({name: 'Disciplines'});
  await Promise.all([f.library.saveWorkspace(p.id, 'engineering', {jobs: []}, {expectedRevision: 0}), other.saveWorkspace(p.id, 'production', {tasks: []}, {expectedRevision: 0})]);
  assert.equal((await f.library.get(p.id)).revision, 1);
  assert.deepEqual((await f.library.listWorkspaces(p.id)).map(x => x.kind), ['engineering', 'production']);
  for (const entry of await f.library.listWorkspaces(p.id)) assert.equal('payload' in entry, false);
});

test('migration receipts are idempotent across connections and cannot roll back later edits', async t => {
  const f = await fixture(t), other = await f.open(), p = await f.library.create({name: 'Migration'}), payload = {jobs: [{id: 'original'}], dossier: {id: 'source'}}, options = {expectedRevision: 0, source: {legacy: 'engineering-one'}, migrationKey: 'engineering-one:sha256'};
  const migrated = await Promise.all([f.library.saveWorkspace(p.id, 'production', payload, options), other.saveWorkspace(p.id, 'production', payload, options)]);
  assert.deepEqual(migrated.map(x => x.revision), [1, 1]); assert.equal(migrated.filter(x => x.replayed).length, 1);
  await f.library.saveWorkspace(p.id, 'production', {...payload, edit: 'later'}, {expectedRevision: 1});
  const replay = await other.saveWorkspace(p.id, 'production', payload, options);
  assert.equal(replay.replayed, true); assert.equal(replay.revision, 2); assert.equal(replay.payload.edit, 'later');
  await assert.rejects(other.saveWorkspace(p.id, 'production', {...payload, changedSource: true}, options), e => e.code === 'MIGRATION_CONFLICT');
  assert.equal((await f.library.workspaceRevisions(p.id, 'production')).length, 2);
});

test('failed current-workspace write rolls back history and migration receipt without changing original', async t => {
  const f = await fixture(t), p = await f.library.create({name: 'Failure'});
  await f.library.saveWorkspace(p.id, 'production', {value: 'original'}, {expectedRevision: 0});
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function(value, ...args) { if (this.name === S.workspaces && value.revision === 2) throw new DOMException('full', 'QuotaExceededError'); return put.call(this, value, ...args); };
  try { await assert.rejects(f.library.saveWorkspace(p.id, 'production', {value: 'failed'}, {expectedRevision: 1, migrationKey: 'failed-import'}), e => e.code === 'STORAGE_FULL'); }
  finally { IDBObjectStore.prototype.put = put; }
  assert.equal((await f.library.getWorkspace(p.id, 'production')).payload.value, 'original');
  assert.equal(await f.library.getWorkspaceRevision(p.id, 'production', 2), null);
  assert.equal(await rawGet(f, S.migrations, [p.id, 'production', 'failed-import']), undefined);
});

test('failed project-index update rolls back alias insertion and project history', async t => {
  const f = await fixture(t), p = await f.library.create({name: 'No partial association'}), put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function(value, ...args) { if (this.name === S.projects && value.revision === 2) throw new DOMException('full', 'QuotaExceededError'); return put.call(this, value, ...args); };
  try { await assert.rejects(f.library.linkAlias(p.id, {kind: 'photo', id: 'stair-one'}, {expectedRevision: 1}), e => e.code === 'STORAGE_FULL'); }
  finally { IDBObjectStore.prototype.put = put; }
  assert.equal(await f.library.findByAlias({kind: 'photo', id: 'stair-one'}), null);
  assert.equal((await f.library.get(p.id)).revision, 1);
  assert.equal(await rawGet(f, S.projectRevisions, [p.id, 2]), undefined);
});

test('corrupt workspace bytes fail reads, history and writes without destroying recoverable older versions', async t => {
  const f = await fixture(t), p = await f.library.create({name: 'Corruption'});
  await f.library.saveWorkspace(p.id, 'production', {value: 'v1'}, {expectedRevision: 0});
  await f.library.saveWorkspace(p.id, 'production', {value: 'v2'}, {expectedRevision: 1});
  await mutate(f, S.workspaceRevisions, [p.id, 'production', 2], row => { row.payload = row.payload.replace('v2', 'bad'); });
  const before = await rawGet(f, S.workspaceRevisions, [p.id, 'production', 2]);
  await assert.rejects(f.library.getWorkspace(p.id, 'production'), e => e.code === 'CORRUPT_STORAGE');
  await assert.rejects(f.library.getWorkspaceRevision(p.id, 'production', 2), e => e.code === 'CORRUPT_STORAGE');
  await assert.rejects(f.library.saveWorkspace(p.id, 'production', {value: 'overwrite'}, {expectedRevision: 2}), e => e.code === 'CORRUPT_STORAGE');
  assert.deepEqual(await rawGet(f, S.workspaceRevisions, [p.id, 'production', 2]), before);
  assert.equal((await f.library.getWorkspaceRevision(p.id, 'production', 1)).payload.value, 'v1');
});

test('corrupt alias and project indexes cannot be treated as successful identity recovery', async t => {
  const f = await fixture(t), a = await f.library.ensureProjectForAlias({kind: 'intake', id: 'dossier-a'}, {name: 'A'}), b = await f.library.create({name: 'B'});
  await mutate(f, S.aliases, ['intake', 'local', 'dossier-a'], row => { row.projectId = b.id; });
  await assert.rejects(f.library.findByAlias({kind: 'intake', id: 'dossier-a'}), e => e.code === 'CORRUPT_STORAGE');
  await assert.rejects(f.library.ensureProjectForAlias({kind: 'intake', id: 'dossier-a'}), e => e.code === 'CORRUPT_STORAGE');
  await assert.rejects(f.library.get(a.id), e => e.code === 'CORRUPT_STORAGE');
  const f2 = await fixture(t), p = await f2.library.create({name: 'Good'});
  await mutate(f2, S.projects, p.id, row => { row.name = 'Forged'; });
  await assert.rejects(f2.library.get(p.id), e => e.code === 'CORRUPT_STORAGE');
  await assert.rejects(f2.library.update(p.id, {name: 'Overwrite'}, {expectedRevision: 1}), e => e.code === 'CORRUPT_STORAGE');
  assert.equal((await rawGet(f2, S.projects, p.id)).name, 'Forged');
});

test('snapshot input rejects lossy JSON conversions and never calls a supplied getter', async t => {
  const f = await fixture(t), p = await f.library.create({name: 'Validation'}); let calls = 0;
  const getter = {}; Object.defineProperty(getter, 'value', {enumerable: true, get() { calls++; return 1; }});
  const cyclic = {}; cyclic.self = cyclic;
  for (const value of [getter, cyclic, {value: undefined}, {value: Infinity}, {bytes: new Uint8Array([1, 2])}, {date: new Date()}, new Array(2)]) {
    await assert.rejects(f.library.saveWorkspace(p.id, 'production', value, {expectedRevision: 0}), e => e.code === 'INVALID_DATA');
  }
  assert.equal(calls, 0); assert.equal(await f.library.getWorkspace(p.id, 'production'), null);
  await assert.rejects(f.library.saveWorkspace(p.id, 'production', {}, {}), e => e.code === 'INVALID_REVISION');
  await assert.rejects(f.library.saveWorkspace(p.id, 'bim', {}, {expectedRevision: 0}), e => e.code === 'INVALID_KIND');
  await assert.rejects(f.library.saveWorkspace('missing', 'production', {}, {expectedRevision: 0}), e => e.code === 'NOT_FOUND');
  for (const k of PLATFORM_PROJECT_KINDS) assert.equal(await f.library.getWorkspace(p.id, k), null);
});

test('URL project identity is explicit, rejects ambiguity and preserves the old BIM document parameter', () => {
  assert.deepEqual(readPlatformProjectContext('https://example.test/bim.html?project=document-a&platformProject=platform-b'), {projectId: 'platform-b', buildingDocumentId: 'document-a'});
  assert.deepEqual(readPlatformProjectContext('/bim.html?project=document-a'), {projectId: null, buildingDocumentId: 'document-a'});
  assert.equal(withPlatformProjectContext('/bim.html?project=document-a&mode=review#object-1', {projectId: 'platform-b'}), '/bim.html?project=document-a&mode=review&platformProject=platform-b#object-1');
  assert.equal(withPlatformProjectContext('/bim.html?project=document-a&platformProject=platform-b', {projectId: 'platform-c', buildingDocumentId: null}), '/bim.html?platformProject=platform-c');
  assert.deepEqual(readPlatformProjectContext('/'), {projectId: null, buildingDocumentId: null});
  for (const url of ['/?platformProject=', '/?platformProject=../a', '/?project=a%20b', '/?platformProject=a&platformProject=b', '/?project=a&project=b', 'javascript:alert(1)']) assert.throws(() => readPlatformProjectContext(url), e => ['INVALID_ID', 'AMBIGUOUS_CONTEXT', 'INVALID_URL'].includes(e.code));
  assert.throws(() => withPlatformProjectContext('/', {projectId: '../a'}), e => e.code === 'INVALID_ID');
});

// Storage-only fixtures exercise the real IndexedDB transaction in an isolated test database.
// The separate binary DXF acceptance test exercises the replayed admission and its CAD bytes.
async function reviewedPair(t, {saved = true} = {}) {
  const f = await fixture(t), building = await f.openBuilding(), other = await f.open();
  const {createDesignProduction, normalizeDesignProduction} = await import('../dist/core/design-production.js');
  const {hashJSON} = await import('../dist/core/production-data.js');
  const doc = await building.create(createBuildingProject()), owner = await f.library.ensureProjectForAlias({kind:'building',id:doc.id},{name:'Synthetic admission storage'});
  const before = createDesignProduction({project:doc.project});
  const session = {format:'tensorarchitect-production-session',schemaVersion:1,workspace:before,editTexts:{},synthetic:true};
  const initial = saved ? await f.library.saveWorkspace(owner.id,'production',session,{expectedRevision:0}) : null;
  const after = normalizeDesignProduction({...before,revision:before.revision+1,project:{...before.project,revision:before.project.revision+1,name:'Reviewed synthetic model'}});
  const receipt = {format:'tensorarchitect-reviewed-floor-production-handoff',schemaVersion:1,projectId:before.project.id,baseWorkspaceSHA256:await hashJSON(before),newWorkspaceSHA256:await hashJSON(after),baseModelSHA256:await hashJSON(before.project),newModelSHA256:await hashJSON(after.project),sourceMapSHA256:'1'.repeat(64),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
  const change={expected:{projectRevision:owner.revision,buildingId:doc.id,buildingRevision:doc.revision,buildingSHA256:doc.sha256,buildingBytes:doc.bytes,productionRevision:initial?.revision??0,productionSHA256:initial?.sha256??null},before,after,receipt,previewSHA256:await hashJSON(receipt),synthetic:true};
  return {...f,building,other,owner,doc,initial,session,change,commit:()=>f.library.saveReviewedFloorPair(owner.id,change)};
}

test('reviewed admission saves both exact snapshots together and retains original histories', async t => {
  for (const saved of [false,true]) {
    const f=await reviewedPair(t,{saved}), result=await f.commit();
    assert.equal(result.buildingRecord.revision,2); assert.equal(result.productionRecord.revision,saved?2:1);
    const model=await f.building.get(f.doc.id), production=await f.other.getWorkspace(f.owner.id,'production');
    assert.deepEqual(model.project,f.change.after.project); assert.deepEqual(production.payload.workspace,f.change.after);
    assert.equal(production.source.previewSHA256,f.change.previewSHA256); assert.equal(production.source.modelSHA256,model.sha256);
    assert.deepEqual((await f.building.getRevision(f.doc.id,1)).project,f.doc.project);
    if(saved)assert.deepEqual((await f.other.getWorkspaceRevision(f.owner.id,'production',1)).payload,f.session);
    await assert.rejects(f.commit(),e=>e.code==='REVISION_CONFLICT');
    assert.equal((await f.building.get(f.doc.id)).revision,2);
  }
});

test('reviewed admission rejects changed model, production, project or preview without partial save', async t => {
  for(const changed of ['model','production','project','preview','guard']){
    const f=await reviewedPair(t);
    if(changed==='model')await f.building.save(f.doc.id,{...f.doc.project,name:'Concurrent BIM'},{expectedRevision:1});
    if(changed==='production')await f.other.saveWorkspace(f.owner.id,'production',{...f.session,workspace:{...f.session.workspace,name:'Concurrent production'}},{expectedRevision:1});
    if(changed==='project')await f.other.update(f.owner.id,{name:'Concurrent project'},{expectedRevision:f.owner.revision});
    if(changed==='preview')f.change.previewSHA256='0'.repeat(64);
    const model=await f.building.get(f.doc.id), production=await f.other.getWorkspace(f.owner.id,'production');
    await assert.rejects(()=>f.library.saveReviewedFloorPair(f.owner.id,f.change,{assertCurrent:()=>{if(changed==='guard')throw new Error('selection changed');}}));
    assert.deepEqual(await f.building.get(f.doc.id),model);assert.deepEqual(await f.other.getWorkspace(f.owner.id,'production'),production);
  }
});

test('concurrent reviewed admission writers only advance the paired snapshots once',async t=>{
  const f=await reviewedPair(t), settled=await Promise.allSettled([f.commit(),f.other.saveReviewedFloorPair(f.owner.id,f.change)]);
  assert.equal(settled.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await f.building.get(f.doc.id)).revision,2); assert.equal((await f.library.getWorkspace(f.owner.id,'production')).revision,2);
});

test('late production history write failure rolls back preceding BIM writes',async t=>{
  const f=await reviewedPair(t);
  await raw(f.indexedDB,f.name,[S.workspaceRevisions],tx=>req(tx.objectStore(S.workspaceRevisions).add({projectId:f.owner.id,kind:'production',revision:2,collision:true})),'readwrite');
  const beforeModel=await f.building.get(f.doc.id),beforeProduction=await f.library.getWorkspace(f.owner.id,'production');
  await assert.rejects(f.commit());
  assert.deepEqual(await f.building.get(f.doc.id),beforeModel); assert.deepEqual(await f.library.getWorkspace(f.owner.id,'production'),beforeProduction);
  assert.equal(await f.building.getRevision(f.doc.id,2),null);
});

async function initialReviewedPair(t) {
  const f = await fixture(t), building = await f.openBuilding(), other = await f.open();
  const {createDesignProduction, normalizeDesignProduction, createProductionTask} = await import('../dist/core/design-production.js');
  const {hashJSON} = await import('../dist/core/production-data.js');
  const owner = await f.library.ensureProjectForAlias({kind:'intake',id:'review-intake'},{name:'Synthetic first reviewed model'});
  const sourceBindings = ['original','review','decision'].map((role,i)=>({sourceId:'source-'+role,role,sha256:String(i+1).repeat(64),intakeRef:{projectId:owner.id,intakeId:'review-intake',documentId:'doc-'+role}}));
  const sources = sourceBindings.map(s=>({id:s.sourceId,name:s.sourceId,format:'json',version:'1',sha256:s.sha256,status:'received',note:'Synthetic storage fixture; no engineering approval',intakeRef:s.intakeRef}));
  const independent = createProductionTask('architecture.schedules',{taskId:'review-task'});
  const before = normalizeDesignProduction({...createDesignProduction(),sources,tasks:[independent]});
  const session = {format:'tensorarchitect-production-session',schemaVersion:1,workspace:before,editTexts:{},synthetic:true};
  const initial = await f.library.saveWorkspace(owner.id,'production',session,{expectedRevision:0});
  const candidate = createBuildingProject({floorCount:2}); // Storage-only synthetic geometry, not source-admission acceptance.
  const after = normalizeDesignProduction({...before,revision:before.revision+1,project:candidate});
  const receipt = {format:'tensorarchitect-initial-reviewed-model-production-handoff',schemaVersion:1,platformProjectId:owner.id,intakeId:'review-intake',intakeStorageRevision:7,expectedPriorModel:null,persisted:false,constructionControlsPersisted:false,baseWorkspaceSHA256:await hashJSON(before),newWorkspaceSHA256:await hashJSON(after),newModelSHA256:await hashJSON(after.project),modelId:after.project.id,reviewDecisionSHA256:sourceBindings[2].sha256,sourceMapSHA256:'4'.repeat(64),sourceBindings,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
  const change = {expected:{projectRevision:owner.revision,buildingId:null,productionRevision:initial.revision,productionSHA256:initial.sha256},before,after,receipt,previewSHA256:await hashJSON(receipt),synthetic:true};
  return {...f,building,other,owner,initial,session,change,hashJSON,commit:()=>f.library.saveInitialReviewedModelPair(owner.id,change)};
}

test('first reviewed model atomically creates one BIM, links the same project and preserves production history',async t=>{
  const f=await initialReviewedPair(t),result=await f.commit();
  assert.equal(result.buildingRecord.revision,1); assert.equal(result.productionRecord.revision,2); assert.equal(result.projectRecord.revision,f.owner.revision+1);
  assert.deepEqual((await f.building.get(result.buildingRecord.id)).project,f.change.after.project);
  assert.deepEqual((await f.other.getWorkspace(f.owner.id,'production')).payload.workspace,f.change.after);
  assert.deepEqual((await f.other.getWorkspaceRevision(f.owner.id,'production',1)).payload,f.session);
  assert.equal((await f.other.findByAlias({kind:'building',id:result.buildingRecord.id})).id,f.owner.id);
  assert.equal((await f.other.getWorkspace(f.owner.id,'production')).source.reviewDecisionSHA256,f.change.receipt.reviewDecisionSHA256);
  assert.equal((await f.building.list()).length,1);
  await assert.rejects(f.commit());
  assert.equal((await f.building.list()).length,1);
});

test('first reviewed model rejects wrong/stale handoff, existing model and altered tasks without partial writes',async t=>{
  for(const changed of ['project','production','model-alias','source','decision','preview','task','guard']){
    const f=await initialReviewedPair(t);
    if(changed==='project')await f.other.update(f.owner.id,{name:'Changed'},{expectedRevision:f.owner.revision});
    if(changed==='production')await f.other.saveWorkspace(f.owner.id,'production',{...f.session,workspace:{...f.session.workspace,name:'Changed'}},{expectedRevision:1});
    if(changed==='model-alias'){
      const model=await f.building.create(createBuildingProject());
      const updated=await f.other.linkAlias(f.owner.id,{kind:'building',id:model.id},{expectedRevision:f.owner.revision});
      f.change.expected.projectRevision=updated.revision;
    }
    if(changed==='source')f.change.receipt.sourceBindings[0].sha256='9'.repeat(64);
    if(changed==='decision')f.change.receipt.reviewDecisionSHA256='9'.repeat(64);
    if(changed==='task'){f.change.after.tasks=[];f.change.receipt.newWorkspaceSHA256=await f.hashJSON(f.change.after);}
    f.change.previewSHA256=changed==='preview'?'0'.repeat(64):await f.hashJSON(f.change.receipt);
    const model=await f.building.list(), production=await f.other.getWorkspace(f.owner.id,'production'), project=await f.other.get(f.owner.id);
    await assert.rejects(()=>f.library.saveInitialReviewedModelPair(f.owner.id,f.change,{assertCurrent:()=>{if(changed==='guard')throw new Error('selection changed');}}));
    assert.deepEqual(await f.building.list(),model);assert.deepEqual(await f.other.getWorkspace(f.owner.id,'production'),production);assert.deepEqual(await f.other.get(f.owner.id),project);
  }
});

test('concurrent first reviewed model commits have one winner; late history failure rolls back all model and alias writes',async t=>{
  const f=await initialReviewedPair(t), settled=await Promise.allSettled([f.commit(),f.other.saveInitialReviewedModelPair(f.owner.id,f.change)]);
  assert.equal(settled.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await f.building.list()).length,1);assert.equal((await f.other.get(f.owner.id)).aliases.filter(x=>x.kind==='building').length,1);
  const g=await initialReviewedPair(t);
  await raw(g.indexedDB,g.name,[S.workspaceRevisions],tx=>req(tx.objectStore(S.workspaceRevisions).add({projectId:g.owner.id,kind:'production',revision:2,collision:true})),'readwrite');
  await assert.rejects(g.commit());
  assert.deepEqual(await g.building.list(),[]);assert.deepEqual(await g.other.get(g.owner.id),g.owner);assert.deepEqual((await g.other.getWorkspace(g.owner.id,'production')).payload,g.session);assert.equal((await g.other.getWorkspace(g.owner.id,'production')).sha256,g.initial.sha256);
});

import './project-platform/delivery-review.test.mjs';
import './project-platform/delivery-impact.test.mjs';

import {projectResumeAction} from '../dist/project-shell.js';
test('project overview resumes the selected engineering stage without borrowing unrelated records',()=>{
  const p={id:'test',stage:'S0',aliases:[]};
  const saved=[{projectId:'other',kind:'production',revision:9}];
  const next=(patch={},model=null)=>projectResumeAction({...p,...patch},saved,model);
  assert.equal(next().href,'./project-intake.html');
  assert.equal(next({aliases:[{scope:'local',kind:'intake'}]}).href,'./bim.html');
  assert.equal(next({aliases:[{scope:'remote',kind:'intake'}]}).href,'./project-intake.html');
  const models=['a','b'].map(id=>({id,kind:'building',scope:'local'}));
  assert.equal(next({aliases:models}).href,'#platform-model-picker');
  assert.equal(next({aliases:models},'a').href,'./design-production.html');
  saved.push({projectId:p.id,kind:'production',revision:3});
  assert.match(next().label,/修订 3/);
  assert.equal(next({stage:'S1',aliases:models},'a').href,'./bim.html');
  assert.equal(next({stage:'S4'}).href,'./design-production.html#production-review');
  assert.equal(next({stage:'S5'}).href,'./design-production.html#production-delivery');
});
