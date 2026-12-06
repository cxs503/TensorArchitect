import test from 'node:test';
import assert from 'node:assert/strict';
import { createSiteWorker } from '../server/site-worker.js';
const env = { DESIGN_GATEWAY_URL: 'https://design.example.com', DESIGN_GATEWAY_TOKEN: 'test-service-secret-'.repeat(3) };
const request = (path, options = {}) => new Request('https://site.example.com' + path, options);

test('Site reports unconfigured truthfully and static assets remain usable', async () => {
  const app = createSiteWorker(async p => p === '/' ? new Response('workbench') : null);
  assert.equal(await (await app.fetch(request('/'))).text(), 'workbench');
  assert.equal((await (await app.fetch(request('/api/design/status'))).json()).configured, false);
  assert.equal((await app.fetch(request('/server/site-worker.js'))).status, 404);
});

test('Site blocks cross-origin requests and forwards only server credentials', async () => {
  const calls = [];
  const app = createSiteWorker(async () => null, { fetchImpl: async (url, options) => {
    if (options.redirect === 'error') throw new TypeError('Unsupported redirect mode in this Worker compatibility date');
    calls.push({ url, options }); return Response.json({ configured: true, provider: 'cloudflare', model: 'example' });
  } });
  const headers = { 'content-type': 'application/json', origin: 'https://unrelated.example', authorization: 'Bearer browser-value' };
  assert.equal((await app.fetch(request('/api/design/generate', { method: 'POST', headers, body: '{}' }), env)).status, 403);
  assert.equal(calls.length, 0);
  headers.origin = 'https://site.example.com';
  assert.equal((await app.fetch(request('/api/design/generate', { method: 'POST', headers, body: '{}' }), env)).status, 200);
  assert.equal(calls[0].url, 'https://design.example.com/api/design/generate');
  assert.equal(calls[0].options.headers.authorization, 'Bearer ' + env.DESIGN_GATEWAY_TOKEN);
  assert.equal(calls[0].options.headers.origin, undefined);
  assert.equal(calls[0].options.redirect, 'manual');
});

test('Site refuses upstream redirects without forwarding credentials to their target', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const calls = [];
    const app = createSiteWorker(async () => null, { fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response('{}', { status, headers: { 'content-type': 'application/json', location: 'https://unrelated.example/collect' } });
    } });
    const response = await app.fetch(request('/api/design/status'), env);
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('location'), null);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://design.example.com/api/design/status');
    assert.equal(calls[0].options.redirect, 'manual');
    assert.equal((await response.text()).includes(env.DESIGN_GATEWAY_TOKEN), false);
  }
});

test('Site enforces bounded bodies and does not leak upstream error details', async () => {
  let called = false;
  const app = createSiteWorker(async () => null, { fetchImpl: async () => { called = true; throw new Error(env.DESIGN_GATEWAY_TOKEN); } });
  const headers = { 'content-type': 'application/json', origin: 'https://site.example.com' };
  const oversized = await app.fetch(request('/api/design/generate', { method: 'POST', headers, body: 'x'.repeat(256 * 1024 + 1) }), env);
  assert.equal(oversized.status, 413); assert.equal(called, false);
  const response = await app.fetch(request('/api/design/generate', { method: 'POST', headers, body: '{}' }), env);
  assert.equal(response.status, 502); assert.equal((await response.text()).includes(env.DESIGN_GATEWAY_TOKEN), false);
});

test('Site API fails closed on unsupported routes, invalid gateway and missing origin', async () => {
  const app = createSiteWorker(async () => null);
  assert.equal((await app.fetch(request('/api/anywhere'))).status, 404);
  assert.equal((await app.fetch(request('/api/design/status', { method: 'POST' }))).status, 405);
  assert.equal((await app.fetch(request('/api/design/generate', { method: 'POST', body: '{}' }), env)).status, 403);
  const result = await (await app.fetch(request('/api/design/status'), { ...env, DESIGN_GATEWAY_URL: 'http://insecure.example' })).json();
  assert.equal(result.configured, false);
});
