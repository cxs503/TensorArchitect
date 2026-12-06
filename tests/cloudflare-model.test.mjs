import test from 'node:test';
import assert from 'node:assert/strict';
import { createSiteWorker } from '../server/site-worker.js';
import { createCloudflareModelGateway } from '../server/cloudflare-model.js';

const request = (path, options = {}) => new Request('https://private.example' + path, options);
const post = (path, body = '{}', headers = {}) => request(path, {
  method: 'POST', headers: { origin: 'https://private.example', 'content-type': 'application/json', ...headers }, body,
});
const site = options => createSiteWorker(async () => null, options);

test('private model capability routes both real status handlers without external credentials or inference', async () => {
  let calls = 0;
  const runtime = { AI: { run: async () => { calls++; throw new Error('status must not invoke a model'); } },
    DESIGN_PROVIDER: 'cloudflare', DESIGN_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', DESIGN_SOURCE_REVISION: 'verified-fixture' };
  const env = { DESIGN_GATEWAY: createCloudflareModelGateway(runtime) };
  const app = site({ fetchImpl: async () => { throw new Error('external network must not run'); } });
  for (const path of ['/api/design/status', '/api/building/status']) {
    const response = await app.fetch(request(path), env);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.configured, true);
    assert.equal(body.provider, 'cloudflare');
    assert.equal(body.model, runtime.DESIGN_MODEL);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (path.includes('building')) assert.equal(body.deployment.sourceRevision, 'verified-fixture');
  }
  assert.equal(calls, 0);
});

test('inline model reports missing binding and invalid input truthfully before invoking AI', async () => {
  const app = site(), absent = { DESIGN_GATEWAY: createCloudflareModelGateway({}) };
  for (const path of ['/api/design/status', '/api/building/status']) {
    assert.equal((await (await app.fetch(request(path), absent)).json()).configured, false);
  }
  for (const path of ['/api/design/generate', '/api/building/generate']) {
    const response = await app.fetch(post(path), absent);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'model_unconfigured');
  }
  let calls = 0;
  const configured = { DESIGN_GATEWAY: createCloudflareModelGateway({ AI: { run: async () => { calls++; } } }) };
  for (const path of ['/api/design/generate', '/api/building/generate']) {
    const response = await app.fetch(post(path), configured);
    assert.equal(response.status, 400);
  }
  assert.equal(calls, 0);
});

test('service capability receives only an isolated bounded request with no browser credentials', async () => {
  const received = [], service = { async fetch(req) {
    assert.equal(this, service);
    received.push({ url: req.url, method: req.method, headers: Object.fromEntries(req.headers), body: await req.text(), redirect: req.redirect });
    return Response.json({ result: 'fixture' });
  } };
  const app = site({ fetchImpl: async () => { throw new Error('must use trusted service'); } });
  const env = { DESIGN_GATEWAY: service, DESIGN_GATEWAY_URL: 'https://legacy.example', DESIGN_GATEWAY_TOKEN: 'server-token'.repeat(5) };
  const response = await app.fetch(post('/api/design/generate?target=https://unrelated.example', '{"brief":"fixture"}', {
    authorization: 'Bearer browser-secret', cookie: 'CF_Authorization=browser-token',
    'cf-access-jwt-assertion': 'browser-jwt', 'oai-authenticated-user-id': 'fixture-owner',
  }), env);
  assert.equal(response.status, 200);
  assert.deepEqual(received, [{ url: 'https://design-gateway.internal/api/design/generate', method: 'POST',
    headers: { 'content-type': 'application/json' }, body: '{"brief":"fixture"}', redirect: 'manual' }]);
});

test('service model path retains origin, methods, MIME and request limits before capability invocation', async () => {
  let calls = 0;
  const app = site(), env = { DESIGN_GATEWAY: { fetch: async () => { calls++; return Response.json({}); } } };
  assert.equal((await app.fetch(post('/api/design/generate', '{}', { origin: 'https://unrelated.example' }), env)).status, 403);
  assert.equal((await app.fetch(post('/api/design/generate', '{}', { 'sec-fetch-site': 'cross-site' }), env)).status, 403);
  assert.equal((await app.fetch(request('/api/design/generate', { method: 'POST', body: '{}' }), env)).status, 403);
  assert.equal((await app.fetch(request('/api/building/generate'), env)).status, 405);
  assert.equal((await app.fetch(post('/api/unlisted'), env)).status, 404);
  assert.equal((await app.fetch(post('/api/design/generate', '{}', { 'content-type': 'text/plain' }), env)).status, 415);
  assert.equal((await app.fetch(post('/api/design/generate', 'x'.repeat(256 * 1024 + 1)), env)).status, 413);
  assert.equal(calls, 0);
});

test('service path rejects redirects, non-JSON responses and oversized output without leaking details', async () => {
  const cases = [
    () => new Response('{}', { status: 302, headers: { 'content-type': 'application/json', location: 'https://unrelated.example/private' } }),
    () => new Response('private provider diagnostics', { headers: { 'content-type': 'text/html' } }),
    () => Response.json({ content: 'x'.repeat(512 * 1024) }),
    () => { throw new Error('private provider diagnostics'); },
  ];
  for (const fetch of cases) {
    const response = await site().fetch(request('/api/design/status'), { DESIGN_GATEWAY: { fetch } });
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('location'), null);
    const body = await response.text();
    assert.ok(body.includes('MODEL_UNAVAILABLE'));
    assert.ok(!body.includes('private provider diagnostics'));
  }
  const env = { DESIGN_GATEWAY: { fetch: async () => Response.json({ content: 'x'.repeat(600 * 1024) }) } };
  assert.equal((await site().fetch(post('/api/building/generate'), env)).status, 200);
  env.DESIGN_GATEWAY.fetch = async () => Response.json({ content: 'x'.repeat(2 * 1024 * 1024) });
  assert.equal((await site().fetch(post('/api/building/generate'), env)).status, 502);
});

test('service timeout bounds non-cooperating capability promises and stalled response streams', async () => {
  let streamCancelled = false;
  const cases = [
    { fetch: () => new Promise(() => {}) },
    { fetch: async () => new Response(new ReadableStream({ cancel() { streamCancelled = true; } }), { headers: { 'content-type': 'application/json' } }) },
  ];
  for (const service of cases) {
    const response = await site({ timeoutMs: 15 }).fetch(request('/api/design/status'), { DESIGN_GATEWAY: service });
    assert.equal(response.status, 504);
    assert.equal((await response.json()).error.code, 'MODEL_TIMEOUT');
  }
  assert.equal(streamCancelled, true);
});

test('pre-aborted caller does not invoke service, and in-flight cancellation is bounded', async () => {
  let calls = 0;
  const service = { fetch: () => { calls++; return new Promise(() => {}); } }, app = site({ timeoutMs: 2000 });
  const already = new AbortController(); already.abort();
  const before = await app.fetch(request('/api/design/status', { signal: already.signal }), { DESIGN_GATEWAY: service });
  assert.equal(before.status, 504);
  assert.equal(calls, 0);
  const active = new AbortController();
  const pending = app.fetch(request('/api/design/status', { signal: active.signal }), { DESIGN_GATEWAY: service });
  active.abort();
  const after = await pending;
  assert.equal(after.status, 504);
  assert.equal((await after.json()).error.code, 'MODEL_TIMEOUT');
  assert.equal(calls, 1);
});

test('legacy URL and token configuration remains the fallback when no service capability is supplied', async () => {
  const calls = [], token = 'existing-server-secret'.repeat(3);
  const app = site({ fetchImpl: async (url, options) => { calls.push({ url, options }); return Response.json({ configured: true }); } });
  const env = { DESIGN_GATEWAY: {}, DESIGN_GATEWAY_URL: 'https://legacy.example', DESIGN_GATEWAY_TOKEN: token };
  assert.equal((await app.fetch(request('/api/design/status'), env)).status, 200);
  assert.equal(calls[0].url, 'https://legacy.example/api/design/status');
  assert.equal(calls[0].options.headers.authorization, 'Bearer ' + token);
  assert.equal((await (await app.fetch(request('/api/design/status'), {})).json()).configured, false);
  assert.equal((await app.fetch(post('/api/design/generate'), {})).status, 503);
});
