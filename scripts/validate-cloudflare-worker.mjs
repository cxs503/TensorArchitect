/** Execute the actual compiled direct Worker with local, signed test fixtures.
 * This never authenticates against production or invokes a real model.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const directory = path.resolve(import.meta.dirname, '../build/cloudflare');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'deployment-manifest.json'), 'utf8'));
assert.equal(manifest.format, 'tensorarchitect-cloudflare-deployment');
assert.equal(manifest.version, 1);
assert.equal(manifest.worker.path, 'index.js');
assert.equal(manifest.requiredMetadata.assets.config.run_worker_first, true);
assert.equal(manifest.requiredMetadata.assets.config.html_handling, 'none');
assert.equal(manifest.requiredMetadata.assets.config.not_found_handling, 'none');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const workerBytes = fs.readFileSync(path.join(directory, 'index.js'));
assert.equal(hash(workerBytes), manifest.worker.sha256, 'Compiled Worker must match its deployment manifest');
assert.equal(workerBytes.byteLength, manifest.worker.bytes);
const records = new Map(manifest.assets.map(asset => [asset.route, asset]));
assert.equal(records.size, manifest.assets.length, 'Static routes must be unique');
for (const record of records.values()) {
  assert.ok(record.route.startsWith('/') && !record.route.split('/').some(segment => segment === '..' || segment.startsWith('.')));
  assert.equal(record.path, 'assets' + record.route);
}

const pair = await crypto.subtle.generateKey({name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1])}, true, ['sign', 'verify']);
const jwk = {...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'local-compiled-fixture', use: 'sig', alg: 'RS256'};
const issuer = 'https://compiled-fixture.cloudflareaccess.com';
const origin = 'https://compiled-fixture.example.workers.dev';
const env = {
  ACCESS_TEAM_DOMAIN: issuer, ACCESS_AUD: 'a'.repeat(64), ACCESS_ALLOWED_EMAIL: 'owner@example.com',
  DESIGN_PROVIDER: 'cloudflare', DESIGN_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
};
let assetFetches = 0, d1Queries = 0, jwksFetches = 0, modelCalls = 0;
env.AI = {run: async () => { modelCalls++; throw new Error('A status smoke test must not invoke inference'); }};
env.ASSETS = {
  fetch: async request => {
    assetFetches++;
    const url = new URL(request.url), record = records.get(url.pathname);
    assert.equal(url.origin, origin);
    assert.equal(url.search, '');
    assert.ok(record, 'Only allowlisted assets may reach the binding');
    assert.deepEqual([...request.headers], [], 'Browser credentials must not reach the asset binding');
    return new Response(request.method === 'HEAD' ? null : fs.readFileSync(path.join(directory, record.path)));
  },
};
env.DB = {
  prepare: sql => {
    assert.match(sql, /^SELECT p\.id FROM building_projects p LEFT JOIN building_project_revisions r /);
    return {bind: owner => ({all: async () => {
      d1Queries++;
      assert.match(owner, /^cf-access:[a-f0-9]{64}$/);
      return {results: []};
    }})};
  },
  batch: async () => { throw new Error('A status smoke test must not mutate project data'); },
};

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  assert.equal(url, issuer + '/cdn-cgi/access/certs', 'Smoke test must not make external network requests');
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'manual');
  assert.deepEqual(options.headers, {accept: 'application/json'});
  jwksFetches++;
  return Response.json({keys: [jwk]});
};

try {
  const worker = (await import(pathToFileURL(path.join(directory, 'index.js')).href)).default;
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const signed = encode({alg: 'RS256', typ: 'JWT', kid: jwk.kid}) + '.' + encode({
    iss: issuer, aud: [env.ACCESS_AUD], type: 'app', sub: 'fixture-owner', email: env.ACCESS_ALLOWED_EMAIL,
    iat: now - 5, exp: now + 600,
  });
  const token = signed + '.' + Buffer.from(await crypto.subtle.sign({name: 'RSASSA-PKCS1-v1_5'}, pair.privateKey, new TextEncoder().encode(signed))).toString('base64url');
  const headers = {'cf-access-jwt-assertion': token, authorization: 'Bearer fixture-browser-value', cookie: 'fixture=value'};
  let checks = 0;
  for (const route of ['/', '/building.html', '/bim.html', '/api/projects/status', '/api/design/status', '/api/building/status', '/api/bim/status', '/api/cde/status']) {
    const response = await worker.fetch(new Request(origin + route, {headers: {'oai-authenticated-user-id': 'forged'}}), env);
    assert.equal(response.status, 401, route);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    checks++;
  }
  assert.equal(assetFetches, 0);
  assert.equal(d1Queries, 0);
  for (const route of ['/', '/building.html', '/bim.html', '/world.html', '/app.js', '/core/building-project.js', '/vendor/web-ifc/web-ifc.wasm']) {
    const response = await worker.fetch(new Request(origin + route + '?fixture=ignored', {headers}), env);
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const record = records.get(route === '/' ? '/index.html' : route);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(bytes.byteLength, record.bytes, route);
    assert.equal(hash(bytes), record.sha256, route);
    assert.equal(response.headers.get('content-type'), record.mime);
    checks++;
  }
  for (const route of ['/api/projects/status', '/api/design/status', '/api/building/status', '/api/bim/status']) {
    const response = await worker.fetch(new Request(origin + route, {headers}), env);
    assert.equal(response.status, 200, route);
    assert.equal((await response.json()).configured, true, route);
    checks++;
  }
  const privateSource = await worker.fetch(new Request(origin + '/server/index.js', {headers}), env);
  assert.equal(privateSource.status, 404);
  assert.equal((await privateSource.text()).includes('createCloudflareAccessGate'), false);
  checks++;
  assert.equal(jwksFetches, 1);
  assert.equal(d1Queries, 1);
  assert.equal(modelCalls, 0);
  assert.equal(typeof worker.queue,'function');
  await worker.queue({messages:[]},env);
  checks++;
  console.log(JSON.stringify({
    status: 'passed', checks, workerSHA256: manifest.worker.sha256,
    assetFetches, jwksFetches, d1Queries, modelCalls,
    scope: 'compiled-worker-local-signed-fixture; production-login-and-inference-not-executed',
  }));
} finally {
  globalThis.fetch = originalFetch;
}
