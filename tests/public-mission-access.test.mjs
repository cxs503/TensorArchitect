import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {authorizedMissionScope, handleMissionRequest} from '../server/mission-service.js';
import {createMissionSiteProxy, missionOwnerScope} from '../server/mission-site-proxy.js';
import {createMissionStore} from '../server/mission-store.js';
import {PUBLIC_MISSION_LIMITS} from '../server/public-visitor-budget.js';

const privateToken = 'private-site-token-preserved-1234567890123456789';
const publicToken = 'public-gateway-token-distinct-9876543210987654321';
const privateScope = 'site:' + 'a'.repeat(64), publicScope = 'public:' + 'b'.repeat(64), secondScope = 'public:' + 'c'.repeat(64);
const project = JSON.parse(fs.readFileSync(new URL('../examples/courtyard-learning-centre.tensorarchitect-building.json', import.meta.url), 'utf8'));
function request(path = '/api/missions/status', {token = publicToken, scope = publicScope, body} = {}) {
  return new Request('https://missions.test' + path, {method: body === undefined ? 'GET' : 'POST', headers: {authorization: 'Bearer ' + token, 'x-mission-owner-scope': scope, ...(body === undefined ? {} : {'content-type': 'application/json'})}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
}
function fixture(t) {
  const db = openCdeD1(':memory:', {migrate: false}); db.sqlite.exec(fs.readFileSync(new URL('../server/mission-migrations.sql', import.meta.url), 'utf8')); t.after(() => db.close());
  const workflows = [], env = {MISSION_DB: db, MISSION_SERVICE_TOKEN: privateToken, MISSION_PUBLIC_SERVICE_TOKEN: publicToken,
    AI: {async run() { throw new Error('read/create API must not execute a model'); }}, MISSION_WORKFLOW: {async create(value) { workflows.push(value); return {id: value.id}; }}};
  return {db, env, workflows, store: createMissionStore(env)};
}

test('new public service token cannot claim Sites/private scopes; legacy private token remains compatible', async () => {
  const env = {MISSION_SERVICE_TOKEN: privateToken, MISSION_PUBLIC_SERVICE_TOKEN: publicToken};
  assert.equal(await authorizedMissionScope(request(), env), publicScope);
  assert.equal(await authorizedMissionScope(request(undefined, {token: privateToken, scope: privateScope}), env), privateScope);
  assert.equal(await authorizedMissionScope(request(undefined, {token: privateToken, scope: privateScope}), {MISSION_SERVICE_TOKEN: privateToken}), privateScope);
  for (const scope of [privateScope, 'owner:legacy-user', 'public:' + 'z'.repeat(64), 'public:short']) await assert.rejects(authorizedMissionScope(request(undefined, {scope}), env), {code: 'public_scope_required'});
  await assert.rejects(authorizedMissionScope(request(undefined, {token: 'invalid-but-long-token-1234567890123456789'}), env), {code: 'unauthorized'});
  await assert.rejects(authorizedMissionScope(request(), {...env, MISSION_SERVICE_TOKEN: publicToken}), {code: 'service_token_configuration'});
});

test('public proxy derives a separate scope, strips spoofed scope and never falls back to private token', async () => {
  const visitor = 'public-visitor:' + '1'.repeat(64), calls = [], proxy = createMissionSiteProxy({fetchImpl: async (url, options) => { calls.push({url, options}); return Response.json({configured: true}); }});
  const env = {MISSION_GATEWAY_URL: 'https://missions.test', MISSION_GATEWAY_TOKEN: privateToken, MISSION_PUBLIC_GATEWAY_TOKEN: publicToken};
  const incoming = user => new Request('https://architect.test/api/missions/status', {headers: {'oai-authenticated-user-id': user, 'x-mission-owner-scope': privateScope, authorization: 'Bearer ' + privateToken}});
  assert.equal((await proxy(incoming(visitor), env)).status, 200);
  assert.equal(calls[0].options.headers.authorization, 'Bearer ' + publicToken);
  assert.equal(calls[0].options.headers['x-mission-owner-scope'], await missionOwnerScope(visitor));
  assert.match(calls[0].options.headers['x-mission-owner-scope'], /^public:[a-f0-9]{64}$/);
  assert.equal((await proxy(incoming('private-owner'), env)).status, 200);
  assert.equal(calls[1].options.headers.authorization, 'Bearer ' + privateToken);
  assert.match(calls[1].options.headers['x-mission-owner-scope'], /^site:/);
  const unconfigured = await proxy(incoming(visitor), {...env, MISSION_PUBLIC_GATEWAY_TOKEN: undefined});
  assert.equal((await unconfigured.json()).configured, false); assert.equal(calls.length, 2);
  assert.equal((await proxy(incoming('public-visitor:invalid'), env)).status, 401);
});

test('public mission budget is clamped before durable creation; owner isolation and private larger budgets persist', async t => {
  const {env, store, workflows} = fixture(t);
  const extra = {maxModelCalls: 1000, maxRounds: 1000, maxRepairPasses: 1000, maxRenderJobs: 1000, maxTensorJobs: 1000};
  const created = await handleMissionRequest(request('/api/missions', {body: {project, brief: '保留原场地和教室面积，进行公开设计验证。', idempotencyKey: 'public-create-0001', budget: extra}}), env);
  const data = await created.json(); assert.equal(created.status, 202, JSON.stringify(data));
  assert.deepEqual(Object.fromEntries(Object.entries(data.mission.budget).filter(([key]) => key !== 'consumed')), PUBLIC_MISSION_LIMITS);
  const stored = await store.get(publicScope, data.mission.id); assert.equal(stored.ownerScope, publicScope); assert.equal(workflows[0].params.ownerScope, publicScope);
  assert.equal((await handleMissionRequest(request('/api/missions/' + data.mission.id, {scope: secondScope}), env)).status, 404);
  assert.equal((await handleMissionRequest(request('/api/missions/' + data.mission.id, {scope: privateScope}), env)).status, 403);
  const privateBudget = {maxModelCalls: 12, maxRounds: 6, maxRepairPasses: 4, maxRenderJobs: 3, maxTensorJobs: 3};
  const privateResult = await handleMissionRequest(request('/api/missions', {token: privateToken, scope: privateScope, body: {project, brief: '私有站点原有预算保留。', idempotencyKey: 'private-create-0001', budget: privateBudget}}), env);
  const privateData = await privateResult.json(); assert.equal(privateResult.status, 202, JSON.stringify(privateData));
  assert.deepEqual(Object.fromEntries(Object.entries(privateData.mission.budget).filter(([key]) => key !== 'consumed')), privateBudget);
  assert.equal((await handleMissionRequest(request('/api/missions/' + privateData.mission.id), env)).status, 404);
  const listed = await (await handleMissionRequest(request('/api/missions'), env)).json(); assert.deepEqual(listed.missions.map(m => m.id), [data.mission.id]);
  const publicStatus = await (await handleMissionRequest(request(), env)).json();
  assert.equal(publicStatus.limits.maxModelCalls, 6); assert.equal(publicStatus.limits.maxRounds, 3); assert.equal(publicStatus.capabilities.render.configured, false);
  assert.equal(publicStatus.publicAccess, true); assert.equal(publicStatus.visitorSessionDays, 30); assert.deepEqual(publicStatus.visitorBudget, {maxRounds: 3, maxModelCalls: 6});
  const privateStatus = await (await handleMissionRequest(request(undefined, {token: privateToken, scope: privateScope}), env)).json(); assert.equal(privateStatus.limits.maxModelCalls, 12);
  assert.equal(Object.hasOwn(privateStatus, 'publicAccess'), false);
});
