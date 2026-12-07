import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';
import {openCdeD1} from './helpers/cde-storage.mjs';

// Bundle the real Worker entry. Only Cloudflare's base classes are replaced;
// fetch routing, authentication, service and actual SQLite reads remain real.
const bundle = await build({entryPoints: [new URL('../server/mission-worker.js', import.meta.url).pathname], bundle: true, write: false, format: 'esm', platform: 'neutral', target: 'es2022', plugins: [{
  name: 'cloudflare-base-classes-for-node', setup(plugin) {
    plugin.onResolve({filter: /^cloudflare:workers$/}, () => ({path: 'workers', namespace: 'test-runtime'}));
    plugin.onLoad({filter: /.*/, namespace: 'test-runtime'}, () => ({contents: 'export class WorkflowEntrypoint {} export class DurableObject {}', loader: 'js'}));
  }
}]});
const {default: worker} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const publicToken = 'worker-public-mission-token-12345678901234567890';
const privateToken = 'worker-private-mission-token-09876543210987654321';
const publicScope = 'public:' + 'b'.repeat(64);
function request(path, {scope = publicScope, token = publicToken, method = 'GET'} = {}) {
  return new Request('https://missions.test' + path, {method, headers: {authorization: 'Bearer ' + token, 'x-mission-owner-scope': scope, 'content-type': 'application/json'}, ...(method === 'POST' ? {body: '{}'} : {})});
}

test('authenticated public status/list reads create no coordinator; writes retain the owner coordinator', async t => {
  const db = openCdeD1(':memory:', {migrate: false}); db.sqlite.exec(fs.readFileSync(new URL('../server/mission-migrations.sql', import.meta.url), 'utf8')); t.after(() => db.close());
  const owners = [], env = {MISSION_SERVICE_TOKEN: privateToken, MISSION_PUBLIC_SERVICE_TOKEN: publicToken, MISSION_DB: db,
    AI: {async run() { throw new Error('read must not infer'); }}, MISSION_WORKFLOW: {async create() { throw new Error('read must not create workflow'); }},
    MISSION_COORDINATOR: {getByName(name) { owners.push(name); return {async handleApi() { return Response.json({coordinated: true}); }}; }}
  };
  const status = await worker.fetch(request('/api/missions/status'), env);
  assert.equal(status.status, 200); assert.equal((await status.json()).publicAccess, true);
  const list = await worker.fetch(request('/api/missions'), env);
  assert.deepEqual((await list.json()).missions, []); assert.deepEqual(owners, []);
  const denied = await worker.fetch(request('/api/missions/status', {scope: 'site:' + 'a'.repeat(64)}), env);
  assert.equal(denied.status, 403); assert.deepEqual(owners, []);
  const write = await worker.fetch(request('/api/missions', {method: 'POST'}), env);
  assert.equal((await write.json()).coordinated, true); assert.deepEqual(owners, ['owner:' + publicScope]);
});
