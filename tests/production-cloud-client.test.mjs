import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {createProductionWorkspaceService} from '../server/production-workspace-service.js';
import {createProductionCloudClient, createProductionCloudController} from '../dist/core/production-cloud.js';
import {createProductionController} from '../dist/design-production-ui.js';
import {createDesignProduction, createProductionTask} from '../dist/core/design-production.js';

const origin = 'https://architect.test';
const migration = fs.readFileSync(new URL('../server/production-workspace-migrations.sql', import.meta.url), 'utf8');
const pending = () => { let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve}; };
function workspace() { const w = createDesignProduction(); w.tasks = [createProductionTask('plumbing.pump-input-power', {taskId: 'pump', example: true})]; return w; }
function fixture(t) {
  const DB = openCdeD1(':memory:', {migrate: false}); DB.sqlite.exec(migration); t.after(() => DB.close());
  const service = createProductionWorkspaceService({now: () => '2026-12-08T12:00:00.000Z'}), calls = [];
  const transport = async (path, options) => {
    calls.push({path, options});
    return service.fetch(new Request(origin + path, {...options, headers: {...options.headers, origin, 'oai-authenticated-user-id': 'cloud-client-owner'}}), {DB});
  };
  const client = createProductionCloudClient({fetchImpl: transport}), production = createProductionController();
  production.load(workspace(), {isSynthetic: true});
  const cloud = createProductionCloudController(production, {client});
  return {DB, client, production, cloud, calls, transport};
}

test('cloud client uses fixed same-origin paths, validates SQLite snapshots and never accepts owner inputs', async t => {
  const {client, calls} = fixture(t);
  assert.equal((await client.status()).available, true);
  const saved = await client.create(workspace(), {requestId: 'client-normal', synthetic: true});
  const loaded = await client.get(saved.record.id);
  assert.deepEqual(loaded.record, saved.record);
  assert.equal((await client.list()).workspaces.length, 1);
  assert.equal((await client.revisions(saved.record.id)).revisions.length, 1);
  for (const call of calls) {
    assert.equal(call.options.credentials, 'same-origin'); assert.equal(call.options.mode, 'same-origin');
    assert.equal(call.options.cache, 'no-store'); assert.equal(call.options.headers?.['oai-authenticated-user-id'], undefined);
    assert.ok(call.path.startsWith('/api/production-workspaces'));
  }
  await assert.rejects(client.get('https://attacker.example/data'), /编号/);
  await assert.rejects(client.get(saved.record.id, 0), /修订/);
});

test('client rejects altered snapshot content or head metadata before returning a record', async t => {
  const {client, transport} = fixture(t), saved = await client.create(workspace(), {requestId: 'integrity'});
  for (const mutate of [
    data => {data.record.workspace.name = 'modified';},
    data => {data.record.sha256 = 'f'.repeat(64);},
    data => {data.head.revision = 0;},
    data => {data.head.id = 'production-' + 'a'.repeat(32);},
    data => {data.record.synthetic = 'true';},
  ]) {
    const corrupt = createProductionCloudClient({fetchImpl: async (...args) => { const response = await transport(...args), data = await response.json(); mutate(data); return Response.json(data); }});
    await assert.rejects(corrupt.get(saved.record.id));
  }
});

test('client refuses a valid different workspace save receipt', async t => {
  const {client} = fixture(t), other = await client.create({...workspace(), name: 'other'}, {requestId: 'other'});
  const corrupt = createProductionCloudClient({fetchImpl: async () => Response.json(other, {status: 201})});
  await assert.rejects(corrupt.create(workspace(), {requestId: 'correct-input'}), error => error.code === 'INTEGRITY_MISMATCH');
});

test('cloud storage or transport errors never become successful local fallback saves', async () => {
  for (const fetchImpl of [
    async () => {throw new Error('network gone');},
    async () => Response.json({error: {code: 'STORAGE_UNAVAILABLE', message: '不可用'}}, {status: 503}),
    async () => new Response('<html>sign in</html>', {headers: {'content-type': 'text/html'}}),
  ]) {
    const client = createProductionCloudClient({fetchImpl});
    await assert.rejects(client.create(workspace(), {requestId: 'no-fallback'}));
  }
});

test('client bounds responses and preserves explicit conflict codes', async t => {
  const {client, transport} = fixture(t), saved = await client.create(workspace(), {requestId: 'conflict'});
  await client.update(saved.record.id, 1, {...workspace(), name: 'new'});
  await assert.rejects(client.update(saved.record.id, 1, workspace()), error => error.status === 409 && error.code === 'REVISION_CONFLICT' && error.current.revision === 2);
  const huge = createProductionCloudClient({fetchImpl: async () => new Response(' '.repeat(2 * 1024 * 1024 + 1), {headers: {'content-type': 'application/json'}})});
  await assert.rejects(huge.list(), error => error.code === 'RESPONSE_TOO_LARGE');
  const count = (await client.list()).workspaces.length; assert.equal(count, 1); assert.equal(typeof transport, 'function');
});

test('cloud copy/update/history restore use independent head revisions and clear computed results', async t => {
  const {cloud, production, client} = fixture(t);
  await cloud.refresh(); await production.run(); assert.equal(production.state().canExport, true);
  const first = await cloud.save({copy: true}); assert.equal(first.record.revision, 1);
  assert.equal(cloud.state().dirty, false); assert.equal(production.state().canExport, true);
  production.edit(w => {w.name = 'new input';w.tasks[0].input.totalHeadM = 30;});
  await production.run(); const second = await cloud.save();
  assert.equal(second.record.revision, 2);
  await cloud.load(first.record.id, 1);
  assert.equal(production.state().report, null); assert.equal(production.state().canExport, false);
  assert.equal(production.state().synthetic, true); assert.equal(production.state().workspace.tasks[0].input.totalHeadM, 20);
  assert.equal(cloud.state().binding.loadedRevision, 1); assert.equal(cloud.state().binding.revision, 2); assert.equal(cloud.state().dirty, true);
  const restored = await cloud.save(); assert.equal(restored.record.revision, 3);
  assert.deepEqual((await client.revisions(first.record.id)).revisions.map(r => r.revision), [3, 2, 1]);
  assert.equal((await client.get(first.record.id, 2)).record.workspace.tasks[0].input.totalHeadM, 30);
});

test('failed optimistic update keeps local edits and the prior cloud binding', async t => {
  const {cloud, client, production} = fixture(t), first = await cloud.save({copy: true});
  await client.update(first.record.id, 1, {...workspace(), name: 'other tab'}, {synthetic: true});
  production.edit(w => {w.name = 'this tab unsaved';});
  await assert.rejects(cloud.save(), error => error.code === 'REVISION_CONFLICT');
  assert.equal(production.state().workspace.name, 'this tab unsaved');
  assert.equal(cloud.state().binding.revision, 1); assert.equal(cloud.state().dirty, true); assert.equal(cloud.state().busy, false);
});

test('late cloud load cannot overwrite inputs edited while the read was pending', async t => {
  const {client, production} = fixture(t), saved = await client.create(workspace(), {requestId: 'late-load', synthetic: true}), gate = pending();
  const cloud = createProductionCloudController(production, {client: {...client, get: () => gate.promise}});
  const loading = cloud.load(saved.record.id); production.edit(w => {w.name = 'edited during fetch';});
  gate.resolve(saved);
  await assert.rejects(loading, error => error.code === 'LOCAL_INPUT_CHANGED');
  assert.equal(production.state().workspace.name, 'edited during fetch'); assert.equal(cloud.state().binding, null);
});

test('detaching a workspace invalidates an in-flight read even when local generation is unchanged', async t => {
  const {client, production} = fixture(t), saved = await client.create(workspace(), {requestId: 'detach-load'}), gate = pending();
  const cloud = createProductionCloudController(production, {client: {...client, get: () => gate.promise}});
  const loading = cloud.load(saved.record.id); cloud.detach(); gate.resolve(saved);
  assert.equal((await loading).discarded, true); assert.equal(cloud.state().binding, null); assert.equal(cloud.state().busy, false);
});

test('save captures submitted input and keeps later edits dirty without restoring the saved snapshot', async t => {
  const {client, production} = fixture(t), gate = pending(), started = pending();
  const cloud = createProductionCloudController(production, {client: {...client, create: async (...args) => {started.resolve(); await gate.promise; return client.create(...args);}}});
  const saving = cloud.save({copy: true}); await started.promise;
  production.edit(w => {w.name = 'typed after submit';w.tasks[0].input.totalHeadM = 35;});
  gate.resolve(); const result = await saving;
  assert.equal(result.changedDuringSave, true); assert.equal(result.record.workspace.tasks[0].input.totalHeadM, 20);
  assert.equal(production.state().workspace.tasks[0].input.totalHeadM, 35); assert.equal(cloud.state().dirty, true);
  assert.equal(cloud.state().binding.revision, 1);
});

test('network-lost create reply retries the same idempotency key and creates no duplicate', async t => {
  const {transport, DB, production} = fixture(t); let drop = true, ids = 0;
  const client = createProductionCloudClient({fetchImpl: async (...args) => {const response = await transport(...args);if(drop && args[1].method === 'POST'){drop=false;throw new Error('reply lost after commit');}return response;}});
  const cloud = createProductionCloudController(production, {client, uuid: () => 'retry-' + (++ids)});
  await assert.rejects(cloud.save({copy: true}), error => error.code === 'NETWORK_ERROR');
  assert.equal(cloud.state().binding, null);
  const retry = await cloud.save({copy: true}); assert.equal(retry.replayed, true); assert.equal(ids, 1);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspaces').get().n, 1);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM production_workspace_revisions').get().n, 1);
});

test('no cloud save occurs for invalid raw editor drafts or a missing cloud binding', async t => {
  const {cloud, production, calls} = fixture(t);
  await assert.rejects(cloud.save(), error => error.code === 'NO_CLOUD_BINDING');
  production.setJSON('parameters', '{bad', (w, v) => {w.parameters = v;});
  await assert.rejects(cloud.save({copy: true}), /JSON/);
  assert.equal(calls.length, 0); assert.equal(cloud.state().busy, false);
});

test('workspace replacements discard pending save bindings while retaining a truthful created record', async t => {
  const {client, production} = fixture(t), gate = pending(), started = pending();
  const cloud = createProductionCloudController(production, {client: {...client, create: async (...args) => {started.resolve();await gate.promise;return client.create(...args);}}});
  const saving = cloud.save({copy: true}); await started.promise;
  production.load(createDesignProduction()); cloud.detach(); gate.resolve();
  const result = await saving; assert.equal(result.discarded, true); assert.equal(result.record.revision, 1);
  assert.equal(cloud.state().binding, null); assert.equal(production.state().workspace.tasks.length, 0);
});

test('cloud bindings never enter engineering JSON or local session payloads', async t => {
  const {cloud, production} = fixture(t), saved = await cloud.save({copy: true});
  assert.equal(production.serialize().includes(saved.record.id), false);
  assert.equal(JSON.stringify(production.session()).includes(saved.record.id), false);
  assert.equal('report' in saved.record.workspace, false);
});

test('a newer local replacement intent cancels a cloud read before either changes input', async t => {
  const {client, production} = fixture(t), saved = await client.create(workspace(), {requestId: 'intent-order'}), gate = pending();
  const cloud = createProductionCloudController(production, {client: {...client, get: () => gate.promise}});
  const loading = cloud.load(saved.record.id), localIntent = production.beginReplacement();
  gate.resolve(saved);
  assert.equal((await loading).discarded, true); assert.equal(production.canReplace(localIntent), true);
  assert.equal(cloud.state().binding, null);
});

test('late sample or file input is ineligible after a newer cloud load or current input edit', async t => {
  const {client, production, cloud} = fixture(t), saved = await client.create({...workspace(), name: 'cloud selected'}, {requestId: 'later-cloud'});
  const sampleIntent = production.beginReplacement();
  await cloud.load(saved.record.id);
  assert.equal(production.canReplace(sampleIntent), false);
  assert.equal(production.state().workspace.name, 'cloud selected');
  const fileIntent = production.beginReplacement(); production.edit(w => {w.name = 'typed later';});
  assert.equal(production.canReplace(fileIntent), false); assert.equal(production.state().workspace.name, 'typed later');
});

test('only latest replacement intent can apply and invalid raw edits also cancel pending replacement', () => {
  const production = createProductionController(), first = production.beginReplacement(), second = production.beginReplacement();
  assert.equal(production.canReplace(first), false); assert.equal(production.canReplace(second), true);
  production.setJSON('parameters', '{invalid', (w, v) => {w.parameters = v;});
  assert.equal(production.canReplace(second), false);
  const third = production.beginReplacement(); production.load(createDesignProduction());
  assert.equal(production.canReplace(third), false);
});
