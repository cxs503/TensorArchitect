import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {enforcePublicVisitorBudget, PUBLIC_VISITOR_BUDGET_DEFAULTS} from '../server/public-visitor-budget.js';

const migration = fs.readFileSync(new URL('../server/public-visitor-migrations.sql', import.meta.url), 'utf8');
const identity = n => 'public-visitor:' + n.toString(16).padStart(64, '0');
const now = () => new Date('2026-12-07T12:00:00Z');
function fixture(t, overrides = {}, {migrate = true} = {}) {
  const db = openCdeD1(':memory:', {migrate: false});
  if (migrate) db.sqlite.exec(migration);
  t.after(() => db.close());
  return {db, env: {DB: db, PUBLIC_SESSION_SECRET: 'public-budget-test-session-secret-123456789', ...overrides}};
}
function request(path = '/api/design/generate', {visitor = 1, ip = '203.0.113.7', method = 'POST', body = '{}', headers = {}} = {}) {
  return new Request('https://architect.test' + path, {method, headers: {
    'oai-authenticated-user-id': identity(visitor), 'content-type': 'application/json', origin: 'https://architect.test',
    ...(ip ? {'cf-connecting-ip': ip} : {}), ...headers
  }, ...(['GET', 'HEAD'].includes(method) ? {} : {body})});
}
const usage = db => db.sqlite.prepare('SELECT period,bucket,amount FROM public_visitor_budget_usage ORDER BY period,bucket').all();
const amount = (db, bucket, period = '2026-12-07') => db.sqlite.prepare('SELECT amount FROM public_visitor_budget_usage WHERE period = ? AND bucket = ?').get(period, bucket)?.amount || 0;
const count = db => db.sqlite.prepare('SELECT count(*) n FROM public_visitor_budget_reservations').get().n;

test('public reads/downloads, private traffic and stop operations need no quota binding', async () => {
  for (const path of ['/api/missions/status', '/api/missions/m_123/artifacts/a.json', '/api/projects/status', '/api/cde/status']) {
    assert.equal(await enforcePublicVisitorBudget(request(path, {method: 'GET'}), {}), null);
  }
  assert.equal(await enforcePublicVisitorBudget(request(undefined, {headers: {'oai-authenticated-user-id': 'private-owner'}}), {}), null);
  for (const action of ['pause', 'cancel']) assert.equal(await enforcePublicVisitorBudget(request('/api/missions/m_123/control', {body: JSON.stringify({action, expectedRevision: 1})}), {}), null);
  assert.equal(await enforcePublicVisitorBudget(request('/api/cde/workspaces/w/jobs/j/cancel'), {}), null);
});

test('concurrent visitors cannot exceed the atomic global daily limit or partially spend other counters', async t => {
  const {db, env} = fixture(t, {PUBLIC_DAILY_GLOBAL_LIMIT: '3', PUBLIC_DAILY_VISITOR_LIMIT: '100', PUBLIC_DAILY_IP_LIMIT: '1000'});
  const responses = await Promise.all(Array.from({length: 24}, (_, i) => enforcePublicVisitorBudget(request(undefined, {visitor: i + 1, ip: '203.0.113.' + (i + 1)}), env, {now})));
  assert.equal(responses.filter(r => r === null).length, 3);
  assert.ok(responses.filter(Boolean).every(r => r.status === 429));
  assert.equal(amount(db, 'compute:global'), 3);
  assert.equal(usage(db).filter(r => r.bucket.startsWith('compute:visitor:')).reduce((n, r) => n + r.amount, 0), 3);
  assert.equal(usage(db).filter(r => r.bucket.startsWith('compute:ip:')).reduce((n, r) => n + r.amount, 0), 3);
  assert.equal(count(db), 3);
  assert.equal(usage(db).length, 7, 'denied visitors do not even create empty counter rows');
});

test('visitor and IP caps remain independent; database contains only HMAC buckets', async t => {
  const {db, env} = fixture(t, {PUBLIC_DAILY_VISITOR_LIMIT: '1', PUBLIC_DAILY_IP_LIMIT: '2'});
  assert.equal(await enforcePublicVisitorBudget(request(), env, {now}), null);
  assert.equal((await enforcePublicVisitorBudget(request(), env, {now})).status, 429);
  assert.equal(amount(db, 'compute:global'), 1);
  assert.equal(await enforcePublicVisitorBudget(request(undefined, {visitor: 2}), env, {now}), null);
  const third = await enforcePublicVisitorBudget(request(undefined, {visitor: 3}), env, {now});
  assert.equal(third.status, 429); assert.equal(amount(db, 'compute:global'), 2); assert.equal(count(db), 2);
  const serialized = JSON.stringify(usage(db));
  assert.equal(serialized.includes('203.0.113.7'), false); assert.equal(serialized.includes(identity(1)), false);
  assert.ok(usage(db).filter(r => r.bucket !== 'compute:global').every(r => /^compute:(visitor|ip):[a-f0-9]{64}$/.test(r.bucket)));
});

test('all model and mission execution routes spend compute while GET and cancellation do not', async t => {
  const {db, env} = fixture(t, {PUBLIC_DAILY_VISITOR_LIMIT: '100', PUBLIC_DAILY_IP_LIMIT: '1000', PUBLIC_DAILY_GLOBAL_LIMIT: '1000'});
  const paths = ['/api/design/generate', '/api/design/critique', '/api/building/generate', '/api/bim/agent', '/api/bim/preview', '/api/missions', '/api/missions/m_123/feedback', '/api/missions/m_123/select'];
  for (const path of paths) assert.equal(await enforcePublicVisitorBudget(request(path), env, {now}), null);
  assert.equal(await enforcePublicVisitorBudget(request('/api/missions/m_123/control', {body: '{"action":"resume","expectedRevision":1}'}), env, {now}), null);
  const before = count(db);
  assert.equal(await enforcePublicVisitorBudget(request('/api/missions/m_123/control', {body: '{"action":"pause","expectedRevision":1}'}), env, {now}), null);
  assert.equal(await enforcePublicVisitorBudget(request('/api/missions', {method: 'GET'}), env, {now}), null);
  assert.equal(count(db), before); assert.equal(amount(db, 'compute:global'), paths.length + 1);
});

test('storage reads actual bytes regardless of missing/forged Content-Length and preserves the body', async t => {
  const {db, env} = fixture(t), path = '/api/projects';
  for (const headers of [{}, {'content-length': '1'}]) {
    const r = await enforcePublicVisitorBudget(request(path, {body: 'x'.repeat(2 * 1024 * 1024 + 1), headers}), env, {now});
    assert.equal(r.status, 413);
  }
  assert.equal(count(db), 0); assert.deepEqual(usage(db), []);
  const body = JSON.stringify({project: {name: '可编辑小模型'}}), original = request(path, {body, headers: {'content-length': '999999999'}});
  assert.equal(await enforcePublicVisitorBudget(original, env, {now}), null);
  assert.equal(await original.text(), body, 'gate does not consume downstream request');
  assert.equal(amount(db, 'storage:global'), 64 * 1024);
  assert.equal(amount(db, 'storage:global', 'all'), 64 * 1024);
  assert.equal(amount(db, 'compute:global'), 0);
  const largeBody = '字'.repeat(40000);
  assert.equal(await enforcePublicVisitorBudget(request('/api/projects/cloud-1', {method: 'PUT', body: largeBody}), env, {now}), null);
  assert.equal(amount(db, 'storage:global'), 64 * 1024 + new TextEncoder().encode(largeBody).length);
});

test('combined CDE compute/storage admission rejects atomically and lifetime storage does not reset daily', async t => {
  const {db, env} = fixture(t, {PUBLIC_STORAGE_TOTAL_BYTES: String(64 * 1024)});
  assert.equal(await enforcePublicVisitorBudget(request('/api/cde/workspaces/w/jobs'), env, {now}), null);
  assert.equal(amount(db, 'compute:global'), 1); assert.equal(amount(db, 'storage:global', 'all'), 64 * 1024);
  const denied = await enforcePublicVisitorBudget(request('/api/cde/workspaces/w/jobs/j/dispatch'), env, {now});
  assert.equal(denied.status, 429);
  const details = await denied.json(); assert.equal(details.error.code, 'PUBLIC_STORAGE_LIMIT'); assert.equal(details.resetAt, null); assert.equal(details.remaining.storageTotalBytes, 0);
  assert.equal(count(db), 1); assert.equal(amount(db, 'compute:global'), 1);
  const tomorrow = () => new Date('2026-12-08T00:00:01Z');
  assert.equal((await enforcePublicVisitorBudget(request('/api/projects'), env, {now: tomorrow})).status, 429);
  assert.equal(amount(db, 'storage:global', '2026-12-08'), 0);
  assert.equal(await enforcePublicVisitorBudget(request(), env, {now: tomorrow}), null);
  assert.equal(amount(db, 'compute:global', '2026-12-08'), 1);
});

test('failed SQL rolls every counter back; missing schema/configuration/IP fail closed', async t => {
  const {db, env} = fixture(t); db.failBatchAt = 2;
  assert.equal((await enforcePublicVisitorBudget(request(), env, {now})).status, 503);
  assert.equal(count(db), 0); assert.deepEqual(usage(db), []); db.failBatchAt = null;
  for (const invalid of [{...env, DB: null}, {...env, PUBLIC_SESSION_SECRET: ''}, {...env, PUBLIC_DAILY_GLOBAL_LIMIT: '0'}]) {
    assert.equal((await enforcePublicVisitorBudget(request(), invalid, {now})).status, 503);
  }
  assert.equal((await enforcePublicVisitorBudget(request(undefined, {ip: null}), env, {now})).status, 503);
  const unmigrated = fixture(t, {}, {migrate: false});
  assert.equal((await enforcePublicVisitorBudget(request(), unmigrated.env, {now})).status, 503);
  assert.equal(await enforcePublicVisitorBudget(request(), {...env, PUBLIC_SESSION_SECRET: '访'.repeat(12)}, {now}), null, 'secret contract uses UTF-8 byte length');
  assert.equal(PUBLIC_VISITOR_BUDGET_DEFAULTS.dailyGlobal, 30);
});
