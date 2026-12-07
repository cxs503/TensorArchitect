import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicVisitorGate, publicAccessEnabled, PUBLIC_VISITOR_COOKIE, PUBLIC_VISITOR_SESSION_SECONDS} from '../server/public-visitor-auth.js';

const origin = 'https://architect.example.workers.dev';
const secret = 'unit-test-public-visitor-session-secret-'.repeat(2);
const request = (path = '/', options = {}) => new Request(origin + path, options);
const cookieFrom = response => response.headers.get('set-cookie')?.split(';')[0];
function fixture({handler} = {}) {
  const calls = [], env = {PUBLIC_SESSION_SECRET: secret, ACCESS_OWNER_ID: 'old-private-owner'};
  let time = 1_800_000_000_000;
  const gate = createPublicVisitorGate({async fetch(req, runtime, context) {
    const entry = {request: req, headers: Object.fromEntries(req.headers), env: runtime, context, body: await req.text()};
    calls.push(entry);
    return handler ? handler(entry) : Response.json({owner: req.headers.get('oai-authenticated-user-id')});
  }}, {now: () => time});
  return {gate, env, calls, clock(value) {time = value;}};
}
function assertUncacheable(response) {
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('cdn-cache-control'), 'no-store');
  assert.equal(response.headers.get('cloudflare-cdn-cache-control'), 'no-store');
  assert.match(response.headers.get('vary'), /Cookie/i);
}

test('public access is explicit and default-private', () => {
  for (const value of [undefined, false, 'false', '', '1', 'TRUE', {}]) assert.equal(publicAccessEnabled({PUBLIC_ACCESS_ENABLED: value}), false);
  assert.equal(publicAccessEnabled({PUBLIC_ACCESS_ENABLED: 'true'}), true);
  assert.equal(publicAccessEnabled({PUBLIC_ACCESS_ENABLED: true}), true);
  assert.throws(() => createPublicVisitorGate({}), /application Worker/);
});

test('first GET establishes separate, random, signed host-only browser identities', async () => {
  const {gate, env, calls} = fixture();
  const a = await gate.fetch(request('/'), env), b = await gate.fetch(request('/api/missions/status'), env);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const ownerA = (await a.json()).owner, ownerB = (await b.json()).owner;
  assert.match(ownerA, /^public-visitor:[a-f0-9]{64}$/); assert.match(ownerB, /^public-visitor:[a-f0-9]{64}$/);
  assert.notEqual(ownerA, ownerB); assert.notEqual(ownerA, env.ACCESS_OWNER_ID);
  assert.notEqual(cookieFrom(a), cookieFrom(b));
  assert.match(a.headers.get('set-cookie'), new RegExp('^' + PUBLIC_VISITOR_COOKIE + '=v1\\.[a-f0-9]{64}\\.'));
  for (const attribute of ['Path=/', 'Max-Age=' + PUBLIC_VISITOR_SESSION_SECONDS, 'Secure', 'HttpOnly', 'SameSite=Lax']) assert.ok(a.headers.get('set-cookie').includes(attribute));
  assert.doesNotMatch(a.headers.get('set-cookie'), /Domain=/i);
  assertUncacheable(a); assertUncacheable(b);
  assert.equal(calls.length, 2); assert.equal(calls[0].headers.cookie, undefined);
});

test('valid cookie persists the same identity and all untrusted identity credentials are stripped', async () => {
  const {gate, env, calls} = fixture(), first = await gate.fetch(request('/'), env);
  const owner = (await first.json()).owner, cookie = cookieFrom(first), context = {marker: 'preserved'};
  const spoofed = {
    cookie, origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin',
    'oai-authenticated-user-id': 'old-private-owner', 'oai-other-identity': 'spoofed',
    'cf-access-jwt-assertion': 'forged', 'cf-access-authenticated-user-email': 'owner@example.com',
    'cf-access-client-id': 'forged', 'cf-access-client-secret': 'forged',
    'x-mission-owner-scope': 'site:private-owner', 'x-mission-service-token': 'forged',
    authorization: 'Bearer attacker', 'proxy-authorization': 'Bearer attacker',
    'x-authenticated-user-id': 'spoofed', 'x-user-id': 'spoofed', 'x-owner-id': 'spoofed',
    'cf-connecting-ip': '203.0.113.1',
  };
  const response = await gate.fetch(request('/api/missions', {method: 'POST', headers: spoofed, body: '{"brief":"kept"}'}), env, context);
  assert.equal(response.status, 200); assert.equal((await response.json()).owner, owner);
  assert.equal(response.headers.get('set-cookie'), null);
  const forwarded = calls.at(-1);
  assert.equal(forwarded.headers['oai-authenticated-user-id'], owner);
  for (const name of Object.keys(spoofed)) {
    if (['cookie', 'authorization', 'proxy-authorization', 'x-authenticated-user-id', 'x-user-id', 'x-owner-id'].includes(name)
      || name.startsWith('cf-access-') || name.startsWith('x-mission-') || name === 'oai-other-identity') assert.equal(forwarded.headers[name], undefined, name);
  }
  assert.equal(forwarded.headers['cf-connecting-ip'], '203.0.113.1');
  assert.equal(forwarded.body, '{"brief":"kept"}'); assert.equal(forwarded.context, context);
  assert.equal(forwarded.env, env); assertUncacheable(response);
  const read = await gate.fetch(request('/api/projects', {headers: {cookie}}), env);
  assert.equal((await read.json()).owner, owner); assert.equal(read.headers.get('set-cookie'), null);
});

test('write requests require both an existing signed session and strict same origin', async () => {
  const {gate, env, calls} = fixture(), bootstrap = await gate.fetch(request('/'), env), cookie = cookieFrom(bootstrap);
  const cases = [
    {headers: {origin}, status: 401},
    {headers: {origin, cookie: PUBLIC_VISITOR_COOKIE + '=forged'}, status: 401},
    {headers: {cookie}, status: 403},
    {headers: {cookie, origin: 'https://attacker.example'}, status: 403},
    {headers: {cookie, origin: 'null'}, status: 403},
    {headers: {cookie, origin, 'sec-fetch-site': 'cross-site'}, status: 403},
    {headers: {cookie, origin, 'sec-fetch-site': 'same-site'}, status: 403},
  ];
  for (const item of cases) {
    const response = await gate.fetch(request('/api/projects', {method: 'POST', headers: item.headers, body: '{}'}), env);
    assert.equal(response.status, item.status, JSON.stringify(item.headers));
    assert.equal(response.headers.get('set-cookie'), null); assertUncacheable(response);
  }
  assert.equal(calls.length, 1);
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const response = await gate.fetch(request('/api/projects/example', {method, headers: {origin, cookie}}), env);
    assert.equal(response.status, 200, method);
  }
});

test('tampered IDs, signatures, duplicate cookies and cookie-name confusion cannot select an identity', async () => {
  const {gate, env, calls} = fixture(), first = await gate.fetch(request('/'), env), cookie = cookieFrom(first);
  const owner = (await first.json()).owner, value = cookie.slice(cookie.indexOf('=') + 1), parts = value.split('.');
  const changedID = [...parts]; changedID[1] = '0'.repeat(64);
  const changedSignature = [...parts]; changedSignature[4] = '0'.repeat(64);
  for (const invalid of [
    `${PUBLIC_VISITOR_COOKIE}=${changedID.join('.')}`,
    `${PUBLIC_VISITOR_COOKIE}=${changedSignature.join('.')}`,
    cookie + '; ' + cookie,
    cookie + '; ' + PUBLIC_VISITOR_COOKIE + '=other',
    'prefix-' + cookie,
    PUBLIC_VISITOR_COOKIE + '=' + value.replace('v1.', 'v2.'),
    cookie + '; unrelated=' + 'x'.repeat(8192),
  ]) {
    const response = await gate.fetch(request('/api/missions', {method: 'POST', headers: {origin, cookie: invalid}, body: '{}'}), env);
    assert.equal(response.status, 401); assert.equal(response.headers.get('set-cookie'), null);
  }
  assert.equal(calls.length, 1);
  const recovered = await gate.fetch(request('/', {headers: {cookie: `${PUBLIC_VISITOR_COOKIE}=${changedID.join('.')}`}}), env);
  assert.equal(recovered.status, 200); assert.notEqual((await recovered.json()).owner, owner);
  assert.ok(cookieFrom(recovered));
});

test('cookie credentials are bound to the origin, signing secret and bounded lifetime', async () => {
  const {gate, env, clock} = fixture(), first = await gate.fetch(request('/'), env), cookie = cookieFrom(first);
  const write = () => request('/api/missions', {method: 'POST', headers: {origin, cookie}, body: '{}'});
  const otherOrigin = 'https://other.example.workers.dev';
  assert.equal((await gate.fetch(new Request(otherOrigin + '/api/missions', {method: 'POST', headers: {origin: otherOrigin, cookie}, body: '{}'}), env)).status, 401);
  assert.equal((await gate.fetch(write(), {...env, PUBLIC_SESSION_SECRET: 'different-public-session-secret-'.repeat(2)})).status, 401);
  assert.equal((await gate.fetch(write(), env)).status, 200);
  clock(1_800_000_000_000 - 31_000);
  assert.equal((await gate.fetch(write(), env)).status, 401);
  clock(1_800_000_000_000 + PUBLIC_VISITOR_SESSION_SECONDS * 1000);
  assert.equal((await gate.fetch(write(), env)).status, 401);
  const renewal = await gate.fetch(request('/', {headers: {cookie}}), env);
  assert.equal(renewal.status, 200); assert.notEqual(cookieFrom(renewal), cookie);
});

test('cross-origin API reads are rejected while ordinary public navigation can establish a session', async () => {
  const {gate, env, calls} = fixture();
  for (const headers of [{origin: 'https://attacker.example'}, {'sec-fetch-site': 'cross-site'}, {'sec-fetch-site': 'same-site'}]) {
    const response = await gate.fetch(request('/api/missions/status', {headers}), env);
    assert.equal(response.status, 403); assert.equal(response.headers.get('set-cookie'), null);
  }
  assert.equal(calls.length, 0);
  const navigation = await gate.fetch(request('/', {headers: {'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate'}}), env);
  assert.equal(navigation.status, 200); assert.ok(cookieFrom(navigation));
});

test('HEAD and conditional responses never leak bodies or become shared-cache sessions', async () => {
  const {gate, env, calls} = fixture({handler: () => new Response('page', {headers: {'cache-control': 'public, max-age=86400', vary: 'Accept-Encoding'}})});
  const head = await gate.fetch(request('/', {method: 'HEAD'}), env);
  assert.equal(head.status, 200); assert.equal(await head.text(), ''); assert.equal(head.headers.get('set-cookie'), null);
  assert.equal(calls[0].headers['oai-authenticated-user-id'], undefined); assertUncacheable(head);
  assert.equal(head.headers.get('vary'), 'Accept-Encoding, Cookie');
  const denied = await gate.fetch(request('/api/projects/status', {method: 'HEAD'}), env);
  assert.equal(denied.status, 401); assert.equal(await denied.text(), ''); assert.equal(denied.headers.get('set-cookie'), null);
  const cached = fixture({handler: () => new Response(null, {status: 304, headers: {etag: '"asset"'}})});
  const response = await cached.gate.fetch(request('/'), cached.env);
  assert.equal(response.status, 304); assert.equal(await response.text(), ''); assert.ok(cookieFrom(response)); assertUncacheable(response);
});

test('missing configuration fails closed, and HTTP cannot receive or spend a Secure session', async () => {
  const {gate, calls} = fixture();
  for (const value of [undefined, '', 'short', 'x'.repeat(513), {}]) {
    const response = await gate.fetch(request('/'), {PUBLIC_SESSION_SECRET: value});
    assert.equal(response.status, 503); assert.equal(response.headers.get('set-cookie'), null); assertUncacheable(response);
    assert.doesNotMatch(await response.text(), /unit-test|secret|stack/i);
  }
  const http = 'http://architect.example.workers.dev/path?q=1';
  const redirect = await gate.fetch(new Request(http), {PUBLIC_SESSION_SECRET: secret});
  assert.equal(redirect.status, 308); assert.equal(redirect.headers.get('location'), http.replace('http:', 'https:'));
  assert.equal(redirect.headers.get('set-cookie'), null);
  const write = await gate.fetch(new Request(http, {method: 'POST', body: '{}'}), {PUBLIC_SESSION_SECRET: secret});
  assert.equal(write.status, 400); assert.equal(calls.length, 0);
});
