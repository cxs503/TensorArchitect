import test from 'node:test';
import assert from 'node:assert/strict';
import {createCloudflareAccessGate, createCloudflareAccessVerifier, CloudflareAccessError} from '../server/cloudflare-auth.js';

const NOW = 1_797_000_000_000;
const TEAM = 'https://tensorarchitect-test.cloudflareaccess.com';
const AUD = 'a'.repeat(64);
const OWNER = 'owner@example.test';
const ENV = {ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ACCESS_ALLOWED_EMAIL: OWNER};
const algorithm = {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'};
const keyA = await crypto.subtle.generateKey({...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1])}, true, ['sign', 'verify']);
const keyB = await crypto.subtle.generateKey({...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1])}, true, ['sign', 'verify']);
const publicA = {...await crypto.subtle.exportKey('jwk', keyA.publicKey), kid: 'test-key-a', alg: 'RS256', use: 'sig'};
const publicB = {...await crypto.subtle.exportKey('jwk', keyB.publicKey), kid: 'test-key-b', alg: 'RS256', use: 'sig'};
const encode = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
async function token({header = {}, claims = {}, key = keyA.privateKey} = {}) {
  const payload = {iss: TEAM, aud: [AUD], type: 'app', email: OWNER, sub: 'test-owner-subject', iat: NOW / 1000 - 60, nbf: NOW / 1000 - 60, exp: NOW / 1000 + 3600, ...claims};
  const signed = encode({alg: 'RS256', typ: 'JWT', kid: publicA.kid, ...header}) + '.' + encode(payload);
  return signed + '.' + Buffer.from(await crypto.subtle.sign(algorithm, key, new TextEncoder().encode(signed))).toString('base64url');
}
const request = (jwt, path = '/', extra = {}) => new Request('https://tensorarchitect.example.test' + path, {headers: {...(jwt ? {'cf-access-jwt-assertion': jwt} : {}), ...extra}});
const keysResponse = (keys = [publicA]) => new Response(JSON.stringify({keys}), {headers: {'content-type': 'application/json'}});
function setup(overrides = {}) {
  const state = {calls: 0, seen: [], now: NOW};
  const options = {now: () => state.now, fetchImpl: async (url, init) => {state.calls++; state.seen.push({url, init}); return keysResponse();}, ...overrides};
  return {state, options, verify: createCloudflareAccessVerifier(options)};
}
async function expectError(run, status, code) {
  await assert.rejects(run, error => error instanceof CloudflareAccessError && error.status === status && error.code === code);
}

test('a signed Access identity becomes a stable, issuer-scoped owner; trusted migration mapping is explicit', async () => {
  const {verify, state} = setup();
  const first = await verify(request(await token()), ENV);
  const second = await verify(request(await token({claims: {sub: 'new-idp-subject', email: OWNER.toUpperCase()}})), ENV);
  assert.match(first.ownerId, /^cf-access:[a-f0-9]{64}$/);
  assert.equal(first.ownerId, second.ownerId);
  assert.equal(first.email, OWNER);
  assert.equal(first.subject, 'test-owner-subject');
  assert.equal(state.calls, 1);
  assert.equal((await verify(request(await token()), {...ENV, ACCESS_OWNER_ID: 'existing-sites-owner'})).ownerId, 'existing-sites-owner');
  assert.equal(state.seen[0].url, TEAM + '/cdn-cgi/access/certs');
  assert.equal(state.seen[0].init.redirect, 'manual');
  assert.deepEqual(state.seen[0].init.headers, {accept: 'application/json'});
});

test('all routes deny unauthenticated callers and forged Sites/email identity headers', async () => {
  let delegated = 0;
  const {options, state} = setup();
  const gate = createCloudflareAccessGate({fetch() {delegated++; return new Response('must never run');}}, options);
  for (const path of ['/', '/index.html', '/downloads/project.zip', '/world-assets/example/model.glb', '/api/projects/status', '/api/building/generate']) {
    const response = await gate.fetch(request(null, path, {'oai-authenticated-user-id': 'victim', 'cf-access-authenticated-user-email': OWNER, cookie: 'CF_Authorization=forged'}), ENV);
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).error.code, 'AUTHENTICATION_REQUIRED');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
  assert.equal(delegated, 0);
  assert.equal(state.calls, 0);
});

test('gate replaces spoofed identity, removes credentials, preserves request body/context and prevents shared caching', async () => {
  const {options} = setup();
  const context = {name: 'execution-context'};
  let seen;
  const gate = createCloudflareAccessGate({async fetch(incoming, env, ctx) {
    seen = {url: incoming.url, headers: incoming.headers, body: await incoming.json(), method: incoming.method, env, ctx};
    return new Response('created', {status: 201, headers: {'cache-control': 'public, max-age=31536000', 'content-type': 'text/plain'}});
  }}, options);
  const response = await gate.fetch(new Request('https://tensorarchitect.example.test/api/projects', {
    method: 'POST', body: JSON.stringify({name: 'verified project'}),
    headers: {'cf-access-jwt-assertion': await token(), 'content-type': 'application/json', origin: 'https://tensorarchitect.example.test',
      'oai-authenticated-user-id': 'victim', 'cf-access-authenticated-user-email': 'victim@example.test',
      'cf-access-client-id': 'secret-id', 'cf-access-client-secret': 'secret-value', authorization: 'Bearer never-forward', cookie: 'CF_Authorization=never-forward'},
  }), ENV, context);
  assert.equal(response.status, 201); assert.equal(await response.text(), 'created');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(seen.ctx, context); assert.equal(seen.env, ENV); assert.equal(seen.method, 'POST');
  assert.deepEqual(seen.body, {name: 'verified project'});
  assert.match(seen.headers.get('oai-authenticated-user-id'), /^cf-access:[a-f0-9]{64}$/);
  assert.equal(seen.headers.get('origin'), 'https://tensorarchitect.example.test');
  for (const name of ['cf-access-jwt-assertion', 'cf-access-authenticated-user-email', 'cf-access-client-id', 'cf-access-client-secret', 'authorization', 'cookie']) assert.equal(seen.headers.get(name), null, name);
});

test('correctly signed tokens for a different owner are forbidden, including an allowlisted-email header spoof', async () => {
  const {verify} = setup();
  const tokenValue = await token({claims: {email: 'another@example.test'}});
  await expectError(() => verify(request(tokenValue, '/', {'cf-access-authenticated-user-email': OWNER}), ENV), 403, 'ACCESS_DENIED');
});

test('untrusted issuers, wrong audience, expired/future tokens, org and service identities fail closed', async t => {
  const cases = [
    ['different issuer', {iss: 'https://attacker.cloudflareaccess.com'}],
    ['audience omitted', {aud: undefined}],
    ['different audience', {aud: ['b'.repeat(64)]}],
    ['audience object', {aud: {includes: AUD}}],
    ['expiration omitted', {exp: undefined}],
    ['expiration text', {exp: String(NOW / 1000 + 600)}],
    ['expired', {exp: NOW / 1000 - 31}],
    ['future nbf', {nbf: NOW / 1000 + 31}],
    ['nbf non-numeric', {nbf: 'tomorrow'}],
    ['future issuance', {iat: NOW / 1000 + 31}],
    ['iat omitted', {iat: undefined}],
    ['expiration precedes issue', {iat: NOW / 1000 - 100, exp: NOW / 1000 - 101}],
    ['org token', {type: 'org'}],
    ['missing app token type', {type: undefined}],
    ['service token', {email: undefined, sub: '', common_name: 'service-token.access'}],
    ['missing subject', {sub: undefined}],
    ['email has linebreak', {email: OWNER + '\n'}],
  ];
  for (const [label, claims] of cases) await t.test(label, async () => {
    const {verify, state} = setup();
    await expectError(() => token({claims}).then(jwt => verify(request(jwt), ENV)), 401, 'AUTHENTICATION_REQUIRED');
    assert.equal(state.calls, 0);
  });
});

test('invalid signatures and algorithm/header confusion never authenticate', async t => {
  const cases = [
    ['wrong signing key', {key: keyB.privateKey}],
    ['HS256 algorithm', {header: {alg: 'HS256'}}],
    ['none algorithm', {header: {alg: 'none'}}],
    ['arbitrary jwks URL', {header: {jku: 'https://attacker.example.test/jwks'}}],
    ['embedded key', {header: {jwk: publicB}}],
    ['remote certificate URL', {header: {x5u: 'https://attacker.example.test/cert'}}],
    ['critical extension', {header: {crit: ['b64'], b64: false}}],
    ['unexpected token kind', {header: {typ: 'other'}}],
    ['missing key id', {header: {kid: undefined}}],
  ];
  for (const [label, args] of cases) await t.test(label, async () => {
    const {verify} = setup();
    await expectError(() => token(args).then(jwt => verify(request(jwt), ENV)), 401, 'AUTHENTICATION_REQUIRED');
  });
});

test('truncated, oversized, invalid base64 and tampered JWTs fail before delegating', async () => {
  const good = await token();
  const parts = good.split('.');
  const editedClaims = encode({...JSON.parse(Buffer.from(parts[1], 'base64url').toString()), email: 'another@example.test'});
  for (const jwt of ['invalid', good + '.extra', parts[0] + '.' + parts[1] + '.', 'a'.repeat(17000),
    parts[0] + '=.' + parts[1] + '.' + parts[2], parts[0] + '.' + editedClaims + '.' + parts[2],
    parts[0] + '.' + encode('null') + '.' + parts[2], parts[0] + '.' + encode('[]') + '.' + parts[2]]) {
    const {verify} = setup();
    await expectError(() => verify(request(jwt), ENV), 401, 'AUTHENTICATION_REQUIRED');
  }
});

test('missing or unsafe deployment configuration prevents all network and application access', async () => {
  const good = await token();
  const configs = [
    {}, {...ENV, ACCESS_TEAM_DOMAIN: 'http://tensorarchitect-test.cloudflareaccess.com'},
    {...ENV, ACCESS_TEAM_DOMAIN: 'https://attacker.example.test'},
    {...ENV, ACCESS_TEAM_DOMAIN: TEAM + '.attacker.example.test'},
    {...ENV, ACCESS_TEAM_DOMAIN: TEAM + '/extra'}, {...ENV, ACCESS_TEAM_DOMAIN: TEAM + '?key=x'},
    {...ENV, ACCESS_TEAM_DOMAIN: TEAM.replace('https://', 'https://secret@')},
    {...ENV, ACCESS_AUD: ''}, {...ENV, ACCESS_AUD: 'any'}, {...ENV, ACCESS_ALLOWED_EMAIL: '*'},
    {...ENV, ACCESS_ALLOWED_EMAIL: 'owner@example.test,other@example.test'},
    {...ENV, ACCESS_OWNER_ID: ''}, {...ENV, ACCESS_OWNER_ID: 'owner\nspoofed'},
  ];
  for (const env of configs) {
    const {verify, state} = setup();
    await expectError(() => verify(request(good), env), 503, 'AUTH_UNCONFIGURED');
    assert.equal(state.calls, 0);
  }
});

test('JWKS failures, redirects, oversized content and duplicate/private keys do not become authenticated responses', async t => {
  const good = await token();
  const cases = [
    ['network failure', async () => {throw new Error('private network details');}],
    ['redirect', async () => new Response(null, {status: 302, headers: {location: 'https://attacker.example.test'}})],
    ['HTML response', async () => new Response('oops', {headers: {'content-type': 'text/html'}})],
    ['invalid JSON', async () => new Response('bad json', {headers: {'content-type': 'application/json'}})],
    ['oversized streamed content', async () => new Response(' '.repeat(65537), {headers: {'content-type': 'application/json'}})],
    ['oversized declared length', async () => new Response('{}', {headers: {'content-type': 'application/json', 'content-length': '65537'}})],
    ['empty keys', async () => keysResponse([])],
    ['duplicate key identifiers', async () => keysResponse([publicA, publicA])],
    ['wrong key use', async () => keysResponse([{...publicA, use: 'enc'}])],
    ['private key material', async () => keysResponse([{...publicA, d: 'not-allowed'}])],
    ['wrong key algorithm', async () => keysResponse([{...publicA, alg: 'HS256'}])],
  ];
  for (const [label, fetchImpl] of cases) await t.test(label, async () => {
    const gate = createCloudflareAccessGate({fetch() {assert.fail('must not call application');}}, {fetchImpl, now: () => NOW});
    const response = await gate.fetch(request(good), ENV);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'AUTH_SERVICE_UNAVAILABLE');
  });
});

test('concurrent requests share a key fetch; rotation is refreshed with bounded unknown-key retries', async () => {
  let fetched = 0, clock = NOW;
  const verify = createCloudflareAccessVerifier({
    now: () => clock,
    fetchImpl: async () => {fetched++; await new Promise(resolve => setTimeout(resolve, 5)); return keysResponse(fetched === 1 ? [publicA] : [publicA, publicB]);},
  });
  const first = await token(), rotated = await token({header: {kid: publicB.kid}, key: keyB.privateKey});
  const identities = await Promise.all(Array.from({length: 8}, () => verify(request(first), ENV)));
  assert.equal(new Set(identities.map(value => value.ownerId)).size, 1); assert.equal(fetched, 1);
  await expectError(() => verify(request(rotated), ENV), 401, 'AUTHENTICATION_REQUIRED');
  assert.equal(fetched, 1);
  clock += 31000;
  await verify(request(rotated), ENV);
  assert.equal(fetched, 2);
  const unknown = await token({header: {kid: 'never-seen'}});
  await expectError(() => verify(request(unknown), ENV), 401, 'AUTHENTICATION_REQUIRED');
  assert.equal(fetched, 2);
  await verify(request(first), ENV);
  assert.equal(fetched, 2);
});

test('expired cached keys fail closed during key-server outage without fetching on every request', async () => {
  let clock = NOW, fetched = 0;
  const verify = createCloudflareAccessVerifier({now: () => clock, fetchImpl: async () => {
    if (++fetched > 1) throw new Error('offline'); return keysResponse();
  }});
  const jwt = await token();
  await verify(request(jwt), ENV);
  clock += 301000;
  await expectError(() => verify(request(jwt), ENV), 503, 'AUTH_SERVICE_UNAVAILABLE');
  await expectError(() => verify(request(jwt), ENV), 503, 'AUTH_SERVICE_UNAVAILABLE');
  assert.equal(fetched, 2);
});

test('key retrieval respects abort timeout and leaks no upstream exception details', async () => {
  const gate = createCloudflareAccessGate({fetch() {assert.fail('must not call application');}}, {
    now: () => NOW, timeoutMs: 5,
    fetchImpl: async (_url, {signal}) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('sensitive upstream details')), {once: true})),
  });
  const response = await gate.fetch(request(await token()), ENV);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /sensitive|upstream/);
});
