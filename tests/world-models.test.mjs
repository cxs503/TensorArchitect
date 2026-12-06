import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseWorldMesh } from '../dist/world-viewer.js';
import { createWorldAssetLookup } from '../server/site-worker.js';

// Self-contained binary fixtures: no generated catalogue, Blender file, network,
// DOM, or published model is needed to exercise the binary and delivery contracts.
const CASE_ID = 'rolex-learning-center';
const POSITIONS = [[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 2], [2, 0, 2], [0, 2, 2]];
const FLOATS = POSITIONS.flatMap((p, i) => [...p, 0, 0, 1, .3, .5, .7, i < 3 ? 1 : .4]);
const HEADER = {
  format: 'tensorarchitect-world-mesh', schemaVersion: 1, caseId: CASE_ID,
  strideFloats: 10, simplified: false, vertices: 6, opaqueVertices: 3,
  triangles: 2, bounds: { min: [0, 0, 0], max: [2, 2, 2] },
  geometry: 'evaluated-blender-scene-triangles', objects: 2,
};
function encodeMesh(patch = {}, floats = FLOATS, rawJson) {
  const encoded = new TextEncoder().encode(rawJson ?? JSON.stringify({ ...HEADER, ...patch }));
  const headerLength = Math.ceil(encoded.byteLength / 4) * 4;
  const buffer = new ArrayBuffer(12 + headerLength + floats.length * 4);
  const bytes = new Uint8Array(buffer);
  bytes.set(new TextEncoder().encode('TAWMESH1'));
  new DataView(buffer).setUint32(8, headerLength, true);
  bytes.fill(32, 12, 12 + headerLength);
  bytes.set(encoded, 12);
  new Float32Array(buffer, 12 + headerLength).set(floats);
  return buffer;
}
const ASSET_PATH = `/world-buildings/${CASE_ID}/model.mesh.gz`;
const COMMIT = 'a'.repeat(40);
const ASSET_URL = `https://raw.githubusercontent.com/cxs503/TensorArchitect/${COMMIT}/examples/world-buildings/${CASE_ID}/model.mesh.gz`;
const PAYLOAD = new TextEncoder().encode('independent immutable binary fixture');
const SHA = createHash('sha256').update(PAYLOAD).digest('hex');
const RECORD = { url: ASSET_URL, bytes: PAYLOAD.length, sha256: SHA, mime: 'application/gzip' };
const request = (options = {}, suffix = '') => new Request(`https://site.example${ASSET_PATH}${suffix}`, options);
const lookupWith = (fetchImpl, patch = {}, options = {}) => createWorldAssetLookup(
  { [ASSET_PATH]: { ...RECORD, ...patch } }, { fetchImpl, ...options },
);

test('world mesh parses aligned interleaved triangles and retains opaque/transparent boundaries', () => {
  const buffer = encodeMesh(), parsed = parseWorldMesh(buffer, CASE_ID);
  assert.deepEqual(parsed.header, HEADER);
  assert.deepEqual(parsed.vertices, new Float32Array(FLOATS));
  assert.equal(parsed.vertices.buffer, buffer);
  assert.equal(parsed.header.opaqueVertices, 3);
  // Exported float32 coordinates may round just outside a decimal JSON bound.
  const rounded = FLOATS.map((value, i) => i % 10 < 3 ? value / 20 : value);
  assert.doesNotThrow(() => parseWorldMesh(encodeMesh({ bounds: { min: [0, 0, 0], max: [.1, .1, .1] } }, rounded), CASE_ID));
});

test('world mesh refuses wrong magic, case identity, schema and substitute geometry flags', () => {
  const magic = encodeMesh(); new Uint8Array(magic)[0] = 0;
  assert.throws(() => parseWorldMesh(magic, CASE_ID));
  assert.throws(() => parseWorldMesh(encodeMesh(), 'salk-institute'));
  for (const patch of [
    { format: 'other-mesh' }, { schemaVersion: 2 }, { caseId: 'different-case' },
    { strideFloats: 9 }, { simplified: true }, { simplified: undefined },
  ]) assert.throws(() => parseWorldMesh(encodeMesh(patch), CASE_ID), JSON.stringify(patch));
});

test('world mesh rejects malformed or misaligned binary headers before reading vertices', () => {
  for (const length of [0, 3, 5, 64004, 0xffffffff]) {
    const buffer = encodeMesh(); new DataView(buffer).setUint32(8, length, true);
    assert.throws(() => parseWorldMesh(buffer, CASE_ID), `header length ${length}`);
  }
  assert.throws(() => parseWorldMesh(new ArrayBuffer(15), CASE_ID));
  assert.throws(() => parseWorldMesh(new Uint8Array(encodeMesh()), CASE_ID));
  assert.throws(() => parseWorldMesh(encodeMesh({}, FLOATS, '{broken JSON'), CASE_ID));
  assert.throws(() => parseWorldMesh(encodeMesh({}, FLOATS, 'null'), CASE_ID));
  const truncated = encodeMesh().slice(0, 20);
  assert.throws(() => parseWorldMesh(truncated, CASE_ID));
});

test('world mesh rejects both truncated payloads and appended bytes', () => {
  const valid = encodeMesh();
  for (const missing of [1, 4, 40]) assert.throws(() => parseWorldMesh(valid.slice(0, -missing), CASE_ID));
  const extra = new Uint8Array(valid.byteLength + 4); extra.set(new Uint8Array(valid));
  assert.throws(() => parseWorldMesh(extra.buffer, CASE_ID));
});

test('world mesh vertex records must describe whole triangles and a valid opaque prefix', () => {
  for (const value of [-3, 0, 1, 5, 6.5, '6', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseWorldMesh(encodeMesh({ vertices: value }), CASE_ID), `vertices ${value}`);
  }
  for (const value of [-3, 1, 4, 7, 9, 3.5, '3']) {
    assert.throws(() => parseWorldMesh(encodeMesh({ opaqueVertices: value }), CASE_ID), `opaqueVertices ${value}`);
  }
  assert.doesNotThrow(() => parseWorldMesh(encodeMesh({ opaqueVertices: 0 }), CASE_ID));
  assert.doesNotThrow(() => parseWorldMesh(encodeMesh({ opaqueVertices: 6 }), CASE_ID));
});

test('world mesh rejects nonfinite positions, normals, colors and alpha values', () => {
  for (const offset of [0, 3, 6, 9, FLOATS.length - 1]) for (const value of [NaN, Infinity, -Infinity]) {
    const floats = [...FLOATS]; floats[offset] = value;
    assert.throws(() => parseWorldMesh(encodeMesh({}, floats), CASE_ID), `channel ${offset}, value ${value}`);
  }
});

test('world mesh bounds require three finite coordinates and positive axis extents', () => {
  for (const bounds of [
    null, {}, { min: [0, 0], max: [2, 2, 2] }, { min: [0, 0, 0], max: [2, 2, 2, 2] },
    { min: ['0', 0, 0], max: [2, 2, 2] }, { min: [0, 0, 0], max: [2, null, 2] },
    { min: [0, 0, 0], max: [2, -2, 2] }, { min: [0, 0, 0], max: [2, 2, 0] },
    { min: [0, 0, 0], max: [2, Infinity, 2] },
  ]) assert.throws(() => parseWorldMesh(encodeMesh({ bounds }), CASE_ID), JSON.stringify(bounds));
});

test('world mesh rejects stale bounds and extents that cannot normalize in WebGL float32', () => {
  for (const bounds of [
    { min: [10, 10, 10], max: [12, 12, 12] },
    { min: [0, 0, 0], max: [1, 2, 2] },
    { min: [-1e308, -1, -1], max: [1e308, 2, 2] },
    { min: [0, 0, 0], max: [1e100, 1e100, 1e100] },
  ]) assert.throws(() => parseWorldMesh(encodeMesh({ bounds }), CASE_ID), JSON.stringify(bounds));
});

test('world mesh triangle count must agree with the actual vertex records', () => {
  for (const triangles of [undefined, null, 0, 1, 3, 2.5, '2', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseWorldMesh(encodeMesh({ triangles }), CASE_ID), `triangles ${triangles}`);
  }
});

test('world assets verify SHA-256 over the complete stream and return declared metadata', async () => {
  let calls = 0;
  const lookup = lookupWith(async () => {
    calls++;
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(PAYLOAD.slice(0, 5)); controller.enqueue(PAYLOAD.slice(5)); controller.close();
    } }), { headers: { 'content-type': 'text/html', 'content-length': '1', 'set-cookie': 'upstream-secret=value' } });
  }, { download: 'rolex-learning-center.blend' });
  const response = await lookup(ASSET_PATH, request());
  assert.equal(response.status, 200);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), PAYLOAD);
  assert.equal(response.headers.get('content-type'), 'application/gzip');
  assert.equal(response.headers.get('content-length'), String(PAYLOAD.length));
  assert.equal(response.headers.get('etag'), `"${SHA}"`);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=3600');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="rolex-learning-center.blend"');
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(calls, 1);
});

test('world asset fetching uses only the committed GitHub URL and never visitor credentials', async () => {
  const calls = [];
  const lookup = lookupWith(async (url, options) => {
    calls.push({ url, options }); return new Response(PAYLOAD);
  });
  const req = request({ headers: {
    authorization: 'Bearer visitor-secret', cookie: 'private-session=visitor-secret',
    origin: 'https://site.example', 'x-requested-url': 'https://unrelated.example/collect',
  } }, '?url=https%3A%2F%2Funrelated.example%2Fcollect');
  assert.equal((await lookup(ASSET_PATH, req)).status, 200);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, ASSET_URL);
  const options = calls[0].options, sent = new Headers(options.headers);
  assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual');
  assert.ok(options.signal instanceof AbortSignal);
  for (const key of ['authorization', 'cookie', 'origin', 'x-requested-url']) assert.equal(sent.get(key), null);
  assert.equal(options.body, undefined);
});

test('world assets return null for absent and inherited paths without a network request', async () => {
  let calls = 0;
  const inherited = '/world-buildings/inherited/model.mesh.gz';
  const records = Object.assign(Object.create({ [inherited]: RECORD }), { [ASSET_PATH]: RECORD });
  const lookup = createWorldAssetLookup(records, { fetchImpl: async () => { calls++; return new Response(PAYLOAD); } });
  for (const path of ['/missing', '/constructor', '/__proto__', inherited, `${ASSET_PATH}/extra`]) {
    assert.equal(await lookup(path, request()), null, path);
  }
  assert.equal(calls, 0);
});

test('world asset configuration rejects alternate hosts, moving refs, credentials and URL suffixes', async () => {
  const invalid = [
    ASSET_URL.replace('https:', 'http:'), ASSET_URL.replace('raw.githubusercontent.com', 'github.com'),
    ASSET_URL.replace('raw.githubusercontent.com', 'raw.githubusercontent.com.unrelated.example'),
    ASSET_URL.replace('/cxs503/', '/other-owner/'), ASSET_URL.replace(COMMIT, 'main'),
    ASSET_URL.replace('/examples/world-buildings/', '/private/'), `${ASSET_URL}?token=secret`, `${ASSET_URL}#fragment`,
    ASSET_URL.replace('https://', 'https://username:password@'), ASSET_URL.replace('https://', 'https://username@'),
    'not a URL', `${ASSET_URL}/../../private.txt`,
  ];
  for (const url of invalid) {
    let calls = 0;
    const lookup = lookupWith(async () => { calls++; return new Response(PAYLOAD); }, { url });
    assert.equal((await lookup(ASSET_PATH, request())).status, 503, url);
    assert.equal(calls, 0, url);
  }
});

test('world asset declarations reject invalid sizes, digests and response header metadata', async () => {
  const patches = [
    ...[0, -1, 1.5, '36', 64 * 1024 * 1024 + 1, Number.MAX_SAFE_INTEGER + 1].map(bytes => ({ bytes })),
    ...['', 'a'.repeat(63), 'g'.repeat(64), SHA.toUpperCase()].map(sha256 => ({ sha256 })),
    { mime: 'text/html' }, { mime: 'application/gzip\r\nx-injected: yes' },
    { download: '../model.blend' }, { download: 'model.blend"; bad=1' },
  ];
  for (const patch of patches) {
    let calls = 0;
    const lookup = lookupWith(async () => { calls++; return new Response(PAYLOAD); }, patch);
    assert.equal((await lookup(ASSET_PATH, request())).status, 503, JSON.stringify(patch));
    assert.equal(calls, 0);
  }
});

test('world asset HEAD and matching ETag use validated metadata without downloading bytes', async () => {
  let calls = 0;
  const lookup = lookupWith(async () => { calls++; return new Response(PAYLOAD); });
  const head = await lookup(ASSET_PATH, request({ method: 'HEAD' }));
  assert.equal(head.status, 200); assert.equal(await head.text(), '');
  assert.equal(head.headers.get('content-length'), String(PAYLOAD.length));
  assert.equal(head.headers.get('etag'), `"${SHA}"`);
  const unchanged = await lookup(ASSET_PATH, request({ headers: { 'if-none-match': `"${SHA}"` } }));
  assert.equal(unchanged.status, 304); assert.equal(await unchanged.text(), '');
  assert.equal(unchanged.headers.get('etag'), `"${SHA}"`);
  assert.equal(calls, 0);
  assert.equal((await lookup(ASSET_PATH, request({ headers: { 'if-none-match': '"different-version"' } }))).status, 200);
  assert.equal(calls, 1);
});

test('world asset HEAD and conditional GET cannot bypass invalid configuration checks', async () => {
  for (const patch of [{ url: 'https://unrelated.example/model' }, { bytes: 0 }, { sha256: 'invalid' }, { mime: 'text/html' }]) {
    let calls = 0;
    const lookup = lookupWith(async () => { calls++; return new Response(PAYLOAD); }, patch);
    for (const options of [
      { method: 'HEAD' },
      { headers: { 'if-none-match': `"${patch.sha256 ?? SHA}"` } },
    ]) assert.equal((await lookup(ASSET_PATH, request(options))).status, 503, JSON.stringify({ patch, options }));
    assert.equal(calls, 0);
  }
});

test('world assets fail closed on truncated payloads and same-length digest mismatches', async () => {
  const tampered = PAYLOAD.slice(); tampered[3] ^= 1;
  for (const bytes of [PAYLOAD.slice(0, -1), new Uint8Array(), tampered]) {
    const lookup = lookupWith(async () => new Response(bytes, { headers: { 'content-length': String(PAYLOAD.length) } }));
    const response = await lookup(ASSET_PATH, request());
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('etag'), null);
    assert.equal(await response.text(), 'Model asset temporarily unavailable');
  }
});

test('world asset byte budget is enforced incrementally and cancels oversized streams', async () => {
  let pulls = 0, cancelled = 0;
  const first = PAYLOAD.slice(0, 10), second = new Uint8Array(PAYLOAD.length - 10 + 1);
  const stream = new ReadableStream({
    pull(controller) {
      pulls++;
      if (pulls === 1) controller.enqueue(first);
      else if (pulls === 2) controller.enqueue(second);
      else throw new Error('The asset reader continued past the budget');
    },
    cancel() { cancelled++; },
  }, { highWaterMark: 0 });
  const lookup = lookupWith(async () => new Response(stream, { headers: { 'content-length': '1' } }));
  const response = await lookup(ASSET_PATH, request());
  assert.equal(response.status, 502); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(pulls, 2); assert.equal(cancelled, 1);
});

test('world assets reject redirects and upstream errors without exposing locations or details', async () => {
  for (const status of [301, 302, 303, 307, 308, 404, 500]) {
    const calls = [];
    const lookup = lookupWith(async (url, options) => {
      calls.push({ url, options });
      return new Response('upstream-private-error', { status, headers: { location: 'https://unrelated.example/collect' } });
    });
    const response = await lookup(ASSET_PATH, request());
    assert.equal(response.status, 502, String(status));
    assert.equal(response.headers.get('location'), null);
    assert.equal((await response.text()).includes('upstream-private-error'), false);
    assert.equal(calls.length, 1); assert.equal(calls[0].url, ASSET_URL);
    assert.equal(calls[0].options.redirect, 'manual');
  }
});

test('world asset deadline aborts the upstream request and returns a noncacheable failure', async () => {
  let aborted = false;
  const lookup = lookupWith((_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      aborted = true; reject(new DOMException('private upstream timeout detail', 'AbortError'));
    }, { once: true });
  }), {}, { timeoutMs: 10 });
  const response = await lookup(ASSET_PATH, request());
  assert.equal(aborted, true); assert.equal(response.status, 502);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(await response.text(), 'Model asset temporarily unavailable');
});
