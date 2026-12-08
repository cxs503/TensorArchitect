import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCloudflareWorker, createCloudflareAssetLookup} from '../server/cloudflare-worker.js';
import {collectCloudflareAssets, cloudflareWorldAssets} from '../scripts/build-cloudflare.mjs';

const origin = 'https://tensorarchitect.example.workers.dev';
const fixtureEnv = {ACCESS_TEAM_DOMAIN: 'https://unit-test.cloudflareaccess.com', ACCESS_AUD: 'a'.repeat(64), ACCESS_ALLOWED_EMAIL: 'owner@example.com'};
const now = 1_800_000_000_000;
const algorithm = {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'};
const pair = await crypto.subtle.generateKey({...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1])}, true, ['sign', 'verify']);
const jwk = {...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'fixture-key', use: 'sig', alg: 'RS256'};
const encode = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
async function token() {
  const signed = encode({alg: 'RS256', kid: jwk.kid, typ: 'JWT'}) + '.' + encode({
    iss: fixtureEnv.ACCESS_TEAM_DOMAIN, aud: [fixtureEnv.ACCESS_AUD], type: 'app',
    email: fixtureEnv.ACCESS_ALLOWED_EMAIL, sub: 'fixture-owner', iat: Math.floor(now / 1000) - 5, exp: Math.floor(now / 1000) + 300,
  });
  return signed + '.' + Buffer.from(await crypto.subtle.sign(algorithm, pair.privateKey, new TextEncoder().encode(signed))).toString('base64url');
}
const fixtureToken = await token();
const authOptions = {now: () => now, fetchImpl: async () => Response.json({keys: [jwk]})};
const staticAssets = {
  '/index.html': {mime: 'text/html; charset=utf-8', bytes: 9, sha256: 'b'.repeat(64)},
  '/app.js': {mime: 'text/javascript; charset=utf-8', bytes: 9, sha256: 'c'.repeat(64)},
};
const request = (pathname, options = {}) => new Request(origin + pathname, options);
const authenticated = (pathname, options = {}) => request(pathname, {...options, headers: {'cf-access-jwt-assertion': fixtureToken, ...options.headers}});

test('Direct Cloudflare target gates static files, projects, model APIs and unknown routes', async () => {
  let assetCalls = 0;
  const worker = createCloudflareWorker({staticAssets, remoteWorldAssets: {}}, {authOptions});
  const env = {...fixtureEnv, ASSETS: {fetch: async () => { assetCalls++; return new Response('workbench'); }}};
  for (const route of ['/', '/app.js', '/api/projects/status', '/api/design/status', '/world-assets/case/file.blend', '/unknown']) {
    const response = await worker.fetch(request(route, {headers: {'oai-authenticated-user-id': 'forged', 'cf-access-authenticated-user-email': 'owner@example.com'}}), env);
    assert.equal(response.status, 401, route);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
  assert.equal(assetCalls, 0);
});

test('Authenticated assets keep exact routes and never forward credentials to ASSETS', async () => {
  const calls = [];
  const worker = createCloudflareWorker({staticAssets, remoteWorldAssets: {}}, {authOptions});
  const env = {...fixtureEnv, ASSETS: {fetch: async req => { calls.push(req); return new Response('workbench'); }}};
  const response = await worker.fetch(authenticated('/?tracking=ignored', {headers: {authorization: 'Bearer private', cookie: 'private=value'}}), env);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'workbench');
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, origin + '/index.html');
  assert.deepEqual([...calls[0].headers], []);
  assert.equal((await worker.fetch(authenticated('/server/index.js'), env)).status, 404);
  assert.equal((await worker.fetch(authenticated('/app'), env)).status, 404);
  assert.equal(calls.length, 1);
});

test('Authenticated assets preserve HEAD/304 and fail closed on fallback or redirect', async () => {
  const calls = [];
  let status = 200;
  const worker = createCloudflareWorker({staticAssets, remoteWorldAssets: {}}, {authOptions});
  const env = {...fixtureEnv, ASSETS: {fetch: async req => {calls.push(req); return new Response(status === 200 ? 'workbench' : 'fallback', {status, headers: {location: 'https://external.invalid/'}});}}};
  const head = await worker.fetch(authenticated('/app.js', {method: 'HEAD'}), env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('content-length'), '9');
  assert.equal(calls[0].method, 'HEAD');
  const cached = await worker.fetch(authenticated('/app.js', {headers: {'if-none-match': '"' + 'c'.repeat(64) + '"'}}), env);
  assert.equal(cached.status, 304);
  assert.equal(calls.length, 1);
  for (status of [302, 404, 500]) {
    const response = await worker.fetch(authenticated('/app.js'), env);
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('location'), null);
  }
  assert.equal((await worker.fetch(authenticated('/app.js', {method: 'POST'}), env)).status, 405);
});

test('Verified Cloudflare identity reaches D1 and retains origin guards', async () => {
  const owners = [];
  const DB = {
    prepare: () => ({bind: owner => {owners.push(owner); return {all: async () => ({results: []})};}}),
    batch: async () => [],
  };
  const worker = createCloudflareWorker({staticAssets, remoteWorldAssets: {}}, {authOptions});
  const env = {...fixtureEnv, DB};
  const status = await worker.fetch(authenticated('/api/projects/status', {headers: {'oai-authenticated-user-id': 'forged'}}), env);
  assert.equal(status.status, 200);
  assert.equal((await status.json()).available, true);
  assert.equal(owners.length, 1);
  assert.match(owners[0], /^cf-access:[a-f0-9]{64}$/);
  const denied = await worker.fetch(authenticated('/api/projects/status', {headers: {origin: 'https://external.invalid'}}), env);
  assert.equal(denied.status, 403);
  assert.equal(owners.length, 1);
});

test('DWG page and module Worker retain same-origin WASM policy through GET, HEAD and 304', async () => {
  const assets = {...staticAssets};
  for (const route of ['/native-dwg.html', '/native-dwg-worker.js'])
    assets[route] = {mime: route.endsWith('.html') ? 'text/html' : 'text/javascript', bytes: 9, sha256: 'd'.repeat(64)};
  const worker = createCloudflareWorker({staticAssets: assets, remoteWorldAssets: {}}, {authOptions});
  const env = {...fixtureEnv, ASSETS: {fetch: async () => new Response('workbench')}};
  for (const route of ['/native-dwg.html', '/native-dwg-worker.js']) {
    for (const options of [{}, {method: 'HEAD'}, {headers: {'if-none-match': '"' + 'd'.repeat(64) + '"'}}]) {
      const response = await worker.fetch(authenticated(route, options), env);
      assert.equal(response.status, options.headers ? 304 : 200);
      const policy = response.headers.get('content-security-policy');
      assert.ok(policy, 'The outer Worker must preserve its route policy even without ASSETS headers');
      const directives = new Map(policy.split(';').map(value => value.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
      assert.deepEqual(directives.get('default-src'), ["'self'"]);
      assert.deepEqual(directives.get('connect-src'), ["'self'"]);
      assert.deepEqual(directives.get('script-src'), ["'self'", "'wasm-unsafe-eval'"]);
      assert.deepEqual(directives.get('object-src'), ["'none'"]);
      if (route.endsWith('.html')) {
        assert.deepEqual(directives.get('worker-src'), ["'self'"]);
        assert.deepEqual(directives.get('frame-ancestors'), ["'none'"]);
      }
    }
  }
  assert.equal((await worker.fetch(authenticated('/'), env)).headers.get('content-security-policy'), null);
  assert.equal((await worker.fetch(request('/native-dwg.html'), env)).status, 401);
});

test('World assets keep immutable lookup and remain behind the outer Access gate', async () => {
  const payload = new TextEncoder().encode('model');
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', payload)).toString('hex');
  const route = '/world-assets/case/example.blend';
  const records = {[route]: {url: 'https://raw.githubusercontent.com/cxs503/TensorArchitect/' + 'd'.repeat(40) + '/examples/world-buildings/case/example.blend', bytes: payload.byteLength, sha256: hash, mime: 'application/octet-stream', download: 'example.blend'}};
  let calls = 0;
  const worker = createCloudflareWorker({staticAssets, remoteWorldAssets: records}, {authOptions, fetchImpl: async (_url, options) => {
    calls++; assert.equal(options.headers, undefined); return new Response(payload);
  }});
  const response = await worker.fetch(authenticated(route), fixtureEnv);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'model');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="example.blend"');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(calls, 1);
});

test('Cloudflare asset manifest excludes server output, hidden data and symlinks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tensorarchitect-assets-'));
  try {
    fs.writeFileSync(path.join(dir, 'index.html'), 'workbench');
    fs.writeFileSync(path.join(dir, '.env'), 'secret');
    for (const hidden of ['server', 'artifacts', 'node_modules', '.cache']) {
      fs.mkdirSync(path.join(dir, hidden));
      fs.writeFileSync(path.join(dir, hidden, 'private.js'), 'secret');
    }
    fs.symlinkSync(path.join(dir, 'index.html'), path.join(dir, 'link.html'));
    fs.mkdirSync(path.join(dir, 'core'));
    fs.writeFileSync(path.join(dir, 'core', 'app.js'), 'export {};');
    const records = collectCloudflareAssets(dir);
    assert.deepEqual(records.map(record => record.route), ['/core/app.js', '/index.html']);
    assert.ok(records.every(record => /^[a-f0-9]{32}$/.test(record.hash) && /^[a-f0-9]{64}$/.test(record.sha256)));
    fs.writeFileSync(path.join(dir, '_redirects'), '/* /index.html 200');
    assert.throws(() => collectCloudflareAssets(dir), /Unsupported static file type/);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('Cloudflare world manifest rejects mutable revisions and incomplete catalogues', () => {
  const catalogue = JSON.parse(fs.readFileSync(new URL('../dist/world-models.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(cloudflareWorldAssets(catalogue)).length, 192);
  assert.throws(() => cloudflareWorldAssets({...catalogue, assetRevision: 'main'}), /immutable/);
  assert.throws(() => cloudflareWorldAssets({...catalogue, models: catalogue.models.slice(1)}), /24 distinct/);
});

test('Missing asset binding fails with a controlled response', async () => {
  const lookup = createCloudflareAssetLookup(staticAssets, undefined, async () => null);
  assert.equal((await lookup('/', request('/'))).status, 503);
});
