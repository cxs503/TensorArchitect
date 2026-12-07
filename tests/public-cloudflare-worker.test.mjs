import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createCloudflareWorker} from '../server/cloudflare-worker.js';
import {createProjectService} from '../server/project-service.js';
import {createCdeService} from '../server/cde-service.js';
import {createBuildingProject} from '../dist/core/building-project.js';
import {openCdeD1} from './helpers/cde-storage.mjs';

const origin = 'https://tensorarchitect.example.workers.dev';
const owner = 'original-private-owner';
const page = '<html><body data-mission-page="home">Public AI design</body></html>';
const cookieFrom = response => response.headers.get('set-cookie')?.split(';')[0];
function fixture(t, extraEnv = {}) {
  const DB = openCdeD1(); t.after(() => DB.close());
  DB.sqlite.exec(fs.readFileSync(new URL('../drizzle/0000_building_projects.sql', import.meta.url), 'utf8'));
  DB.sqlite.exec(fs.readFileSync(new URL('../server/public-visitor-migrations.sql', import.meta.url), 'utf8'));
  const assetRequests = [];
  const env = {
    DB, PUBLIC_ACCESS_ENABLED: 'true', PUBLIC_SESSION_SECRET: 'public-integration-session-signing-secret-'.repeat(2),
    ACCESS_TEAM_DOMAIN: 'https://private-test.cloudflareaccess.com', ACCESS_AUD: 'a'.repeat(64),
    ACCESS_ALLOWED_EMAIL: 'owner@example.com', ACCESS_OWNER_ID: owner,
    ASSETS: {async fetch(request) {assetRequests.push(request); return new Response(page);}},
    ...extraEnv,
  };
  const worker = createCloudflareWorker({staticAssets: {'/index.html': {mime: 'text/html; charset=utf-8', bytes: Buffer.byteLength(page), sha256: 'b'.repeat(64)}}, remoteWorldAssets: {}}, {
    authOptions: {fetchImpl: async () => {throw new Error('Public mode must not fetch Access keys');}},
  });
  const call = (path = '/', {method = 'GET', cookie, headers = {}, data} = {}) => worker.fetch(new Request(origin + path, {
    method,
    headers: {origin, 'cf-connecting-ip': '203.0.113.1', ...(cookie ? {cookie} : {}), ...(data === undefined ? {} : {'content-type': 'application/json'}), ...headers},
    ...(data === undefined ? {} : {body: JSON.stringify(data)}),
  }), env);
  return {worker, env, DB, call, assetRequests};
}
async function seedPrivateProject(env) {
  const service = createProjectService();
  const response = await service.fetch(new Request(origin + '/api/projects', {method: 'POST', headers: {origin, 'oai-authenticated-user-id': owner, 'content-type': 'application/json'}, body: JSON.stringify({project: createBuildingProject()})}), env);
  assert.equal(response.status, 201);
  return (await response.json()).record;
}

test('explicit public mode serves the homepage without Access and never forwards visitor credentials to assets', async t => {
  const {worker, env, call, assetRequests} = fixture(t);
  const response = await call('/', {headers: {'cf-access-jwt-assertion': 'forged', 'oai-authenticated-user-id': owner, authorization: 'Bearer attacker'}});
  assert.equal(response.status, 200); assert.match(await response.text(), /data-mission-page="home"/);
  assert.ok(cookieFrom(response)); assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual([...assetRequests[0].headers], []);
  const head = await call('/', {method: 'HEAD'});
  assert.equal(head.status, 200); assert.equal(await head.text(), ''); assert.equal(head.headers.get('set-cookie'), null);
  for (const setting of [undefined, 'false']) {
    const privateResponse = await worker.fetch(new Request(origin), {...env, PUBLIC_ACCESS_ENABLED: setting});
    assert.equal(privateResponse.status, 401); assert.equal(privateResponse.headers.get('set-cookie'), null);
  }
  assert.equal(typeof worker.queue, 'function');
});

test('public browsers can save and reload their own real D1 projects without reading original or other visitor data', async t => {
  const {env, DB, call} = fixture(t), original = await seedPrivateProject(env);
  const bootstrapA = await call('/api/projects/status'), bootstrapB = await call('/api/projects/status');
  const cookieA = cookieFrom(bootstrapA), cookieB = cookieFrom(bootstrapB);
  assert.equal((await bootstrapA.json()).available, true); assert.notEqual(cookieA, cookieB);
  assert.equal((await bootstrapB.json()).available, true);
  const project = createBuildingProject(); project.name = 'Visitor A project';
  const saved = await call('/api/projects', {method: 'POST', cookie: cookieA, data: {project}, headers: {'oai-authenticated-user-id': owner}});
  assert.equal(saved.status, 201);
  const record = (await saved.json()).record;
  const storedOwner = DB.sqlite.prepare('SELECT owner_id FROM building_projects WHERE id=?').get(record.id).owner_id;
  assert.match(storedOwner, /^public-visitor:[a-f0-9]{64}$/); assert.notEqual(storedOwner, owner);
  const listA = await call('/api/projects', {cookie: cookieA});
  assert.deepEqual((await listA.json()).projects.map(row => row.id), [record.id]);
  const listB = await call('/api/projects', {cookie: cookieB, headers: {'oai-authenticated-user-id': storedOwner}});
  assert.deepEqual((await listB.json()).projects, []);
  for (const id of [original.id, record.id]) {
    for (const suffix of ['', '/revisions', '/revisions/1']) {
      assert.equal((await call('/api/projects/' + id + suffix, {cookie: cookieB, headers: {'oai-authenticated-user-id': owner}})).status, 404);
    }
  }
  assert.equal((await call('/api/projects/' + record.id, {cookie: cookieA})).status, 200);
  const update = await call('/api/projects/' + record.id, {method: 'PUT', cookie: cookieA, data: {expectedRevision: 1, project: {...project, name: 'Visitor A revised'}}});
  assert.equal(update.status, 200); assert.equal((await update.json()).record.revision, 2);
  const forbidden = await call('/api/projects/' + record.id, {method: 'PUT', cookie: cookieB, data: {expectedRevision: 2, project: {...project, name: 'Forbidden'}}});
  assert.equal(forbidden.status, 404);
  assert.equal(DB.sqlite.prepare('SELECT name FROM building_projects WHERE id=?').get(record.id).name, 'Visitor A revised');
  assert.equal(DB.sqlite.prepare('SELECT owner_id FROM building_projects WHERE id=?').get(original.id).owner_id, owner);
});

test('public CDE membership stays isolated from original owner workspaces and other browsers', async t => {
  const {env, call} = fixture(t), service = createCdeService({log: () => {}});
  const originalResponse = await service.fetch(new Request(origin + '/api/cde/workspaces', {method: 'POST', headers: {origin, 'oai-authenticated-user-id': owner, 'content-type': 'application/json'}, body: JSON.stringify({name: 'Private workspace'})}), env);
  assert.equal(originalResponse.status, 201); const original = (await originalResponse.json()).workspace;
  const cookieA = cookieFrom(await call('/')), cookieB = cookieFrom(await call('/'));
  const saved = await call('/api/cde/workspaces', {method: 'POST', cookie: cookieA, data: {name: 'Visitor workspace'}});
  assert.equal(saved.status, 201); const workspace = (await saved.json()).workspace;
  const listA = await call('/api/cde/workspaces', {cookie: cookieA});
  assert.deepEqual((await listA.json()).workspaces.map(row => row.id), [workspace.id]);
  const listB = await call('/api/cde/workspaces', {cookie: cookieB, headers: {'oai-authenticated-user-id': owner}});
  assert.deepEqual((await listB.json()).workspaces, []);
  for (const id of [original.id, workspace.id]) {
    const response = await call('/api/cde/workspaces/' + id + '/models', {cookie: cookieB, headers: {'oai-authenticated-user-id': owner}});
    assert.equal(response.status, 404);
  }
});

test('mission proxy uses separate public service credentials and separate visitor scopes through the actual public entry', async t => {
  const gatewayCalls = [];
  const publicToken = 'public-mission-gateway-test-token-'.repeat(2), privateToken = 'private-mission-gateway-test-token-'.repeat(2);
  const {env, call} = fixture(t, {MISSION_PUBLIC_GATEWAY_TOKEN: publicToken, MISSION_GATEWAY_TOKEN: privateToken, MISSION_GATEWAY: {async fetch(request) {
    gatewayCalls.push({method: request.method, headers: Object.fromEntries(request.headers), body: await request.text()});
    return Response.json(request.method === 'POST' ? {mission: {id: 'test-mission'}} : {missions: []}, {status: request.method === 'POST' ? 202 : 200});
  }}});
  const cookieA = cookieFrom(await call('/')), cookieB = cookieFrom(await call('/'));
  assert.equal((await call('/api/missions', {cookie: cookieA, headers: {'x-mission-owner-scope': 'site:private-owner', authorization: 'Bearer forged'}})).status, 200);
  assert.equal((await call('/api/missions', {cookie: cookieB})).status, 200);
  assert.equal(gatewayCalls[0].headers.authorization, 'Bearer ' + publicToken);
  assert.equal(gatewayCalls[1].headers.authorization, 'Bearer ' + publicToken);
  assert.notEqual(gatewayCalls[0].headers['x-mission-owner-scope'], gatewayCalls[1].headers['x-mission-owner-scope']);
  assert.notEqual(gatewayCalls[0].headers['x-mission-owner-scope'], 'site:private-owner');
  assert.equal(gatewayCalls[0].headers.cookie, undefined); assert.equal(gatewayCalls[0].headers['oai-authenticated-user-id'], undefined);
  const sent = await call('/api/missions', {method: 'POST', cookie: cookieA, data: {brief: 'Actual transport probe'}});
  assert.equal(sent.status, 202); assert.equal(gatewayCalls[2].headers.authorization, 'Bearer ' + publicToken);
  assert.equal(gatewayCalls[2].headers['x-mission-owner-scope'], gatewayCalls[0].headers['x-mission-owner-scope']);
  const count = gatewayCalls.length;
  assert.equal((await call('/api/missions', {method: 'POST', data: {}})).status, 401);
  assert.equal((await call('/api/missions', {method: 'POST', cookie: cookieA, headers: {origin: 'https://attacker.example'}, data: {}})).status, 403);
  assert.equal(gatewayCalls.length, count);
  delete env.MISSION_PUBLIC_GATEWAY_TOKEN;
  assert.equal((await call('/api/missions', {cookie: cookieA})).status, 503);
  assert.equal(gatewayCalls.length, count, 'public visitors must never fall back to the private service token');
});
