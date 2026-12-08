import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {createProductionWorkspaceService, PRODUCTION_CLOUD_LIMITS} from '../server/production-workspace-service.js';
import {createDesignProduction} from '../dist/core/design-production.js';
import {createCloudflareWorker} from '../server/cloudflare-worker.js';

const migration = fs.readFileSync(new URL('../server/production-workspace-migrations.sql', import.meta.url), 'utf8');
const origin = 'https://architect.test', path = '/api/production-workspaces';
function fixture(t, {migrate = true, normalize} = {}) {
  const DB = openCdeD1(':memory:', {migrate: false}); t.after(() => DB.close());
  if (migrate) DB.sqlite.exec(migration);
  const service = createProductionWorkspaceService({now: () => '2026-12-08T12:00:00.000Z', ...(normalize ? {normalize} : {})});
  async function call(suffix = '', {method = 'GET', body, owner = 'owner-a', headers = {}} = {}) {
    const response = await service.fetch(new Request(origin + path + suffix, {method, headers: {origin, ...(owner === null ? {} : {'oai-authenticated-user-id': owner}), ...(body === undefined ? {} : {'content-type': 'application/json'}), ...headers}, ...(body === undefined ? {} : {body: JSON.stringify(body)})}), {DB});
    return {status: response.status, headers: response.headers, data: await response.json()};
  }
  async function create(requestId = 'fixture-1', workspace = createDesignProduction(), extra = {}) {
    const result = await call('', {method: 'POST', body: {workspace, requestId, ...extra}});
    assert.equal(result.status, 201, JSON.stringify(result.data)); return result.data.record;
  }
  return {DB, service, call, create};
}

test('production migration repeats without changing existing data and enforces append-only history', async t => {
  const {DB, create} = fixture(t), first = await create();
  DB.sqlite.exec(migration);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspace_revisions').get().n, 1);
  assert.throws(() => DB.sqlite.prepare('UPDATE production_workspace_revisions SET name = ? WHERE workspace_id = ?').run('rewrite', first.id), /append-only/);
  assert.throws(() => DB.sqlite.prepare('DELETE FROM production_workspace_revisions WHERE workspace_id = ?').run(first.id), /append-only/);
  assert.deepEqual(DB.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal((await fixture(t).call('/status')).status, 200);
});

test('canonical persisted input, independent SHA, bytes and synthetic metadata survive actual SQLite reads', async t => {
  const {DB, create, call} = fixture(t), workspace = createDesignProduction(); workspace.name = '云端工程输入'; workspace.revision = 37;
  const saved = await create('normal', workspace, {synthetic: true}), stored = DB.sqlite.prepare('SELECT * FROM production_workspaces WHERE id = ?').get(saved.id);
  assert.equal(saved.revision, 1); assert.equal(saved.workspace.revision, 37); assert.equal(saved.synthetic, true);
  assert.equal(saved.bytes, Buffer.byteLength(stored.workspace_json));
  assert.equal(saved.sha256, createHash('sha256').update(stored.workspace_json).digest('hex'));
  assert.deepEqual(Object.keys(JSON.parse(stored.workspace_json)), Object.keys(JSON.parse(stored.workspace_json)).sort());
  const loaded = (await call('/' + saved.id)).data;
  assert.deepEqual(loaded.record, saved); assert.equal(loaded.head.revision, 1);
  const listed = (await call()).data.workspaces;
  assert.equal(listed.length, 1); assert.equal('workspace' in listed[0], false); assert.equal('owner_id' in listed[0], false); assert.equal(listed[0].synthetic, true);
  assert.equal((await call('/status')).headers.get('cache-control'), 'no-store');
});

test('create retries are owner-bound, idempotent and refuse changed content or synthetic metadata', async t => {
  const {DB, create, call} = fixture(t), workspace = createDesignProduction(), saved = await create('retryable', workspace);
  const replay = await call('', {method: 'POST', body: {workspace, requestId: 'retryable'}});
  assert.equal(replay.status, 200); assert.equal(replay.data.replayed, true); assert.equal(replay.data.record.id, saved.id);
  for (const extra of [{workspace: {...workspace, name: 'different'}}, {synthetic: true}]) {
    const conflict = await call('', {method: 'POST', body: {workspace, requestId: 'retryable', ...extra}});
    assert.equal(conflict.status, 409); assert.equal(conflict.data.error.code, 'REQUEST_ID_CONFLICT');
  }
  const other = await call('', {method: 'POST', owner: 'owner-b', body: {workspace, requestId: 'retryable'}});
  assert.equal(other.status, 201); assert.notEqual(other.data.record.id, saved.id);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspace_revisions').get().n, 2);
});

test('concurrent creation with one key produces exactly one head and one historical row', async t => {
  const {DB, call} = fixture(t), body = {workspace: createDesignProduction(), requestId: 'concurrent-create'};
  const result = await Promise.all(Array.from({length: 5}, () => call('', {method: 'POST', body})));
  assert.equal(result.filter(r => r.status === 201).length, 1); assert.equal(result.filter(r => r.status === 200).length, 4);
  assert.equal(new Set(result.map(r => r.data.record.id)).size, 1);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspaces').get().n, 1);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspace_revisions').get().n, 1);
});

test('concurrent updates use CAS, preserve the losing input and append a new historical restore', async t => {
  const {create, call} = fixture(t), first = await create(), a = {...first.workspace, name: 'A'}, b = {...first.workspace, name: 'B'};
  const results = await Promise.all([a, b].map(workspace => call('/' + first.id, {method: 'PUT', body: {workspace, expectedRevision: 1, synthetic: true}})));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const saved = results.find(r => r.status === 200).data.record, conflict = results.find(r => r.status === 409).data;
  assert.equal(saved.revision, 2); assert.equal(conflict.current.revision, 2); assert.equal('workspace' in conflict.current, false);
  assert.equal(a.name, 'A'); assert.equal(b.name, 'B');
  const old = (await call('/' + first.id + '/revisions/1')).data;
  assert.deepEqual(old.record, first); assert.equal(old.head.revision, 2);
  const restored = await call('/' + first.id, {method: 'PUT', body: {workspace: old.record.workspace, expectedRevision: old.head.revision, synthetic: old.record.synthetic}});
  assert.equal(restored.status, 200); assert.equal(restored.data.record.revision, 3); assert.equal(restored.data.record.synthetic, false);
  assert.deepEqual((await call('/' + first.id + '/revisions')).data.revisions.map(r => r.revision), [3, 2, 1]);
  assert.equal((await call('/' + first.id + '/revisions/2')).data.record.workspace.name, saved.workspace.name);
});

test('replaying original creation after updates returns immutable first revision and current head', async t => {
  const {create, call} = fixture(t), workspace = createDesignProduction(), first = await create('retry-after-update', workspace);
  await call('/' + first.id, {method: 'PUT', body: {workspace: {...workspace, name: 'later'}, expectedRevision: 1}});
  const replay = await call('', {method: 'POST', body: {workspace, requestId: 'retry-after-update'}});
  assert.equal(replay.status, 200); assert.equal(replay.data.record.revision, 1); assert.equal(replay.data.head.revision, 2);
});

test('failed D1 batch rolls back new head and later update without revealing SQL', async t => {
  const {DB, create, call} = fixture(t), body = {workspace: createDesignProduction(), requestId: 'failed'};
  DB.failBatchAt = 1;
  const failed = await call('', {method: 'POST', body});
  assert.equal(failed.status, 503); assert.equal(JSON.stringify(failed.data).includes('Injected'), false);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspaces').get().n, 0);
  DB.failBatchAt = null; const saved = await create('actual'); DB.failBatchAt = 1;
  assert.equal((await call('/' + saved.id, {method: 'PUT', body: {workspace: {...saved.workspace, name: 'must roll back'}, expectedRevision: 1}})).status, 503);
  DB.failBatchAt = null;
  assert.equal((await call('/' + saved.id)).data.record.workspace.name, saved.workspace.name);
  assert.equal((await call('/' + saved.id + '/revisions')).data.revisions.length, 1);
});

test('identity, owner, origin and input-authority checks reject unauthorized reads and writes', async t => {
  const {create, call} = fixture(t), saved = await create();
  assert.equal((await call('/status', {owner: null})).status, 401);
  assert.equal((await call('', {owner: 'owner-b'})).data.workspaces.length, 0);
  for (const suffix of ['', '/revisions', '/revisions/1']) assert.equal((await call('/' + saved.id + suffix, {owner: 'owner-b'})).status, 404);
  assert.equal((await call('/' + saved.id, {method: 'PUT', owner: 'owner-b', body: {workspace: saved.workspace, expectedRevision: 1}})).status, 404);
  assert.equal((await call('', {method: 'POST', body: {workspace: saved.workspace, requestId: 'spoof', owner_id: 'owner-b'}})).status, 400);
  for (const headers of [{origin: 'https://other.example'}, {origin: ''}, {'sec-fetch-site': 'cross-site'}]) assert.equal((await call('', {method: 'POST', headers, body: {workspace: saved.workspace, requestId: 'bad-origin'}})).status, 403);
});

test('missing schema or append-only migrations never advertise available storage', async t => {
  const {service, call} = fixture(t, {migrate: false});
  assert.equal((await call('/status')).status, 503);
  const response = await service.fetch(new Request(origin + path + '/status', {headers: {'oai-authenticated-user-id': 'owner'}}), {});
  assert.equal(response.status, 503); assert.equal((await response.json()).configured, false);
  const ready = fixture(t); ready.DB.sqlite.exec('DROP TRIGGER production_workspace_revisions_immutable_delete');
  assert.equal((await ready.call('/status')).status, 503);
});

test('invalid workspace, derived approval claims, bad revisions and oversized streamed input write nothing', async t => {
  const {call, service, DB} = fixture(t), workspace = createDesignProduction();
  assert.equal((await call('', {method: 'POST', body: {workspace: {...workspace, readyForConstruction: true}, requestId: 'bad'}})).status, 422);
  assert.equal((await call('', {method: 'POST', body: {workspace, requestId: 'valid', synthetic: 'true'}})).status, 400);
  assert.equal((await call('', {method: 'POST', body: {workspace, requestId: '../bad'}})).status, 400);
  assert.equal((await call('/production-' + 'a'.repeat(32), {method: 'PUT', body: {workspace, expectedRevision: 0}})).status, 400);
  const response = await service.fetch(new Request(origin + path, {method: 'POST', headers: {origin, 'oai-authenticated-user-id': 'owner', 'content-type': 'application/json', 'content-length': '2'}, body: ' '.repeat(PRODUCTION_CLOUD_LIMITS.requestBytes + 1)}), {DB});
  assert.equal(response.status, 413);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspaces').get().n, 0);
});

test('single canonical snapshot size is limited independently from request size', async t => {
  const {call, DB} = fixture(t, {normalize: input => input});
  const workspace = {name: 'size probe', padding: '字'.repeat(634000)};
  assert.ok(Buffer.byteLength(JSON.stringify({workspace, requestId: 'large'})) < PRODUCTION_CLOUD_LIMITS.requestBytes);
  const result = await call('', {method: 'POST', body: {workspace, requestId: 'large'}});
  assert.equal(result.status, 413); assert.equal(result.data.error.code, 'WORKSPACE_TOO_LARGE');
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspaces').get().n, 0);
});

test('workspace count and revision ceilings are enforced within the write transaction', async t => {
  const {DB, create, call} = fixture(t), saved = await create();
  const seed = DB.sqlite.prepare('INSERT INTO production_workspaces SELECT ?, owner_id, name, synthetic, revision, workspace_json, bytes, sha256, created_at, updated_at FROM production_workspaces WHERE id = ?');
  for (let i = 1; i < PRODUCTION_CLOUD_LIMITS.workspaces; i++) seed.run('fixture-limit-' + i, saved.id);
  assert.equal((await call('', {method: 'POST', body: {workspace: saved.workspace, requestId: 'over-limit'}})).status, 429);
  assert.equal((await call('', {method: 'POST', body: {workspace: saved.workspace, requestId: 'fixture-1'}})).status, 200, 'idempotent replay remains readable at the cap');
  DB.sqlite.prepare('UPDATE production_workspaces SET revision = 500 WHERE id = ?').run(saved.id);
  const denied = await call('/' + saved.id, {method: 'PUT', body: {workspace: saved.workspace, expectedRevision: 500}});
  assert.equal(denied.status, 429); assert.equal(denied.data.error.code, 'STORAGE_LIMIT');
});

test('cumulative owner bytes count both current rows and history before admitting writes', async t => {
  const {DB, call} = fixture(t), text = JSON.stringify({name: 'quota fixture', padding: 'x'.repeat(1_899_900)}), bytes = Buffer.byteLength(text);
  const insert = DB.sqlite.prepare('INSERT INTO production_workspaces (id, owner_id, name, synthetic, revision, workspace_json, bytes, sha256, created_at, updated_at) VALUES (?, ?, ?, 0, 1, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 35; i++) insert.run('quota-fixture-' + i, 'owner-a', 'quota fixture', text, bytes, 'a'.repeat(64), '2026-12-08T12:00:00.000Z', '2026-12-08T12:00:00.000Z');
  const workspace = createDesignProduction();
  // 35 current rows consume 66.5 MB; add a real normalized source list requiring
  // two new rows greater than the remaining 608 kB.
  workspace.sources = Array.from({length: 400}, (_, i) => ({id: 'source-' + i, name: 'source', format: 'json', version: '1', sha256: null, status: 'pending', note: 'x'.repeat(1000)}));
  const response = await call('', {method: 'POST', body: {workspace, requestId: 'quota-denied'}});
  assert.equal(response.status, 429, JSON.stringify(response.data));
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspaces').get().n, 35);
});

test('actual public worker cookies isolate production workspaces and reject forged owner headers', async t => {
  const {DB} = fixture(t);
  DB.sqlite.exec(fs.readFileSync(new URL('../server/public-visitor-migrations.sql', import.meta.url), 'utf8'));
  const env = {DB, PUBLIC_ACCESS_ENABLED: 'true', PUBLIC_SESSION_SECRET: 'production-public-test-secret-'.repeat(3)};
  const worker = createCloudflareWorker({staticAssets: {}, remoteWorldAssets: {}}, {authOptions: {fetchImpl: async () => {throw new Error('public mode must not use Access');}}});
  const call = (suffix, {cookie, method = 'GET', body, headers = {}} = {}) => worker.fetch(new Request(origin + path + suffix, {method, headers: {origin, 'cf-connecting-ip': '203.0.113.4', ...(cookie ? {cookie} : {}), ...(body === undefined ? {} : {'content-type': 'application/json'}), ...headers}, ...(body === undefined ? {} : {body: JSON.stringify(body)})}), env);
  const a = await call('/status'), b = await call('/status');
  const cookieA = a.headers.get('set-cookie').split(';')[0], cookieB = b.headers.get('set-cookie').split(';')[0];
  assert.equal(a.status, 200); assert.equal(b.status, 200); assert.notEqual(cookieA, cookieB);
  const body = {workspace: createDesignProduction(), requestId: 'public-real-sql', synthetic: true};
  assert.equal((await call('', {method: 'POST', body})).status, 401);
  assert.equal((await call('', {method: 'POST', body, cookie: cookieA, headers: {origin: 'https://foreign.example'}})).status, 403);
  const created = await call('', {method: 'POST', body, cookie: cookieA, headers: {'oai-authenticated-user-id': 'forged-private-owner'}});
  assert.equal(created.status, 201); const saved = (await created.json()).record;
  const actualOwner = DB.sqlite.prepare('SELECT owner_id FROM production_workspaces WHERE id = ?').get(saved.id).owner_id;
  assert.match(actualOwner, /^public-visitor:[a-f0-9]{64}$/); assert.notEqual(actualOwner, 'forged-private-owner');
  assert.equal((await (await call('', {cookie: cookieA})).json()).workspaces.length, 1);
  assert.deepEqual((await (await call('', {cookie: cookieB, headers: {'oai-authenticated-user-id': actualOwner}})).json()).workspaces, []);
  for (const suffix of ['', '/revisions', '/revisions/1']) assert.equal((await call('/' + saved.id + suffix, {cookie: cookieB})).status, 404);
  assert.equal((await call('/' + saved.id, {method: 'PUT', cookie: cookieB, body: {workspace: saved.workspace, expectedRevision: 1}})).status, 404);
  const current = await call('/' + saved.id, {method: 'PUT', cookie: cookieA, body: {workspace: {...saved.workspace, name: 'new cloud version'}, expectedRevision: 1, synthetic: true}});
  assert.equal(current.status, 200); assert.equal((await current.json()).record.revision, 2);
  assert.equal(DB.sqlite.prepare("SELECT COUNT(*) n FROM public_visitor_budget_usage WHERE bucket LIKE 'compute:%'").get().n, 0);
});

test('history metadata and rows are fetched in the same actual D1 transaction snapshot', async t => {
  const {DB, create, call} = fixture(t), saved = await create();
  let count = DB.batches;
  const list = await call('/' + saved.id + '/revisions');
  assert.equal(list.status, 200); assert.equal(DB.batches, count + 1);
  count = DB.batches;
  const old = await call('/' + saved.id + '/revisions/1');
  assert.equal(old.status, 200); assert.equal(DB.batches, count + 1);
  assert.equal(old.data.record.revision, old.data.head.revision);
});
