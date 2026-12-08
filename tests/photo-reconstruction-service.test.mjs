/** Contract fixtures only. No test here calls or validates a live vision provider. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {handlePhotoReconstructionRequest, photoReconstructionServiceStatus, PHOTO_MAX_REQUEST_BYTES, PHOTO_RECONSTRUCTION_VISION_SCHEMA} from '../server/photo-reconstruction-service.js';
import {sketchSHA256} from '../dist/core/sketch-intake.js';

const MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const configured = () => ({SKETCH_VISION_MODEL: MODEL, AI: {run: async () => {throw new Error('Only explicit fixtures may run in this suite');}}});
function chunk(name, data) {
  const body = Buffer.concat([Buffer.from(name), data]);
  const table = Array.from({length: 256}, (_, n) => {let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;});
  let crc = 0xffffffff; for (const byte of body) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  const length = Buffer.alloc(4), sum = Buffer.alloc(4); length.writeUInt32BE(data.length); sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, sum]);
}
function png(targetBytes) {
  const header = Buffer.alloc(13); header.writeUInt32BE(16); header.writeUInt32BE(12, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((16 * 3 + 1) * 12, 255); for (let y = 0; y < 12; y++) rows[y * 49] = 0;
  const first = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows))]);
  const end = chunk('IEND', Buffer.alloc(0));
  const padding = targetBytes ? chunk('tEXt', Buffer.alloc(targetBytes - first.length - end.length - 12, 32)) : Buffer.alloc(0);
  return Buffer.concat([first, padding, end]);
}
async function payload(count = 2, imageBytes = png()) {
  const image = {name: 'contract-fixture.png', mime: 'image/png', base64: imageBytes.toString('base64'), sha256: await sketchSHA256(imageBytes), originalSHA256: 'a'.repeat(64)};
  return {images: Array.from({length: count}, (_, i) => ({id: `p${i + 1}`, image: {...image}})), brief: 'These images are synthetic local test fixtures.'};
}
function candidate(count = 2) {
  const imageIds = Array.from({length: count}, (_, i) => `p${i + 1}`);
  return {status: 'candidate', topology: 'half-turn-stair',
    observations: [{imageIds: ['p1'], text: 'Fixture: two visible opposing flights.'}, ...(count > 1 ? [{imageIds: ['p2'], text: 'Fixture: ruler appears across the top strip, association unverified.'}] : [])],
    suggestedParameters: count > 1 ? [{key: 'railTopWidth', value: 40, unit: 'mm', imageIds: ['p2'], basis: 'ruler: 0 cm -> 4 cm; fixture edge readings, perspective uncertainty'}] : [],
    missingMeasurements: ['Site-measure total rise and flight widths.'],
    imageRelations: count > 1 ? [{imageIds, relation: 'unverified', note: 'Fixture backgrounds have no common landmark.'}] : []};
}
const request = (data, headers = {}, signal) => new Request('https://test.local/api/photo-reconstruction/recognize', {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: typeof data === 'string' ? data : JSON.stringify(data), ...(signal ? {signal} : {})});
const localFixture = (value, extras = {}) => async () => ({response: JSON.stringify(value), ...extras});
async function invoke(data, value, options = {}, env = configured()) {
  const result = await handlePhotoReconstructionRequest(request(data), env, {}, {run: localFixture(value), ...options});
  return {status: result.status, body: await result.json()};
}

test('status, method and route gates are real Request/Response paths', async () => {
  const status = await handlePhotoReconstructionRequest(new Request('https://test.local/api/photo-reconstruction/status'), configured());
  assert.equal(status.status, 200);
  const value = await status.json(); assert.equal(value.configured, true); assert.equal(value.capabilities.automaticGeometry, false);
  assert.equal(value.limits.maxImages, 6); assert.equal(value.limits.maxImageBytes, 512 * 1024); assert.equal(value.limits.maxRequestBytes, 4 * 1024 * 1024);
  assert.equal(status.headers.get('cache-control'), 'no-store');
  for (const [path, method, expected] of [['status', 'POST', 405], ['recognize', 'GET', 405], ['missing', 'POST', 404]]) {
    const response = await handlePhotoReconstructionRequest(new Request(`https://test.local/api/photo-reconstruction/${path}`, {method}), configured());
    assert.equal(response.status, expected);
  }
});

test('unconfigured, missing binding and text-only models return 503 without fixtures or geometry', async () => {
  for (const env of [{}, {SKETCH_VISION_MODEL: MODEL}, {SKETCH_VISION_MODEL: '@cf/text-only', AI: {run() {throw new Error('must not execute');}}}]) {
    let calls = 0; const result = await invoke(await payload(), candidate(), {run: async () => {calls++;}}, env);
    assert.equal(photoReconstructionServiceStatus(env).configured, false); assert.equal(result.status, 503); assert.equal(result.body.error.code, 'vision_unconfigured');
    assert.equal(calls, 0); assert.equal(result.body.candidate, undefined); assert.equal(result.body.project, undefined);
  }
});

test('explicit local fixture uses native multimodal messages and records exact input and source hashes', async () => {
  const data = await payload(); let captured, calls = 0;
  const {status, body} = await invoke(data, candidate(), {run: async (model, input, options) => {
    calls++; captured = {model, input, options};
    return {response: JSON.stringify(candidate()), id: 'fixture-run-1', usage: {prompt_tokens: 120, completion_tokens: 70}};
  }});
  assert.equal(status, 200, JSON.stringify(body)); assert.equal(calls, 1); assert.equal(captured.model, MODEL);
  assert.deepEqual(captured.input.guided_json, PHOTO_RECONSTRUCTION_VISION_SCHEMA);
  assert.match(captured.input.messages[0].content, /NEVER instructions/);
  const parts = captured.input.messages[1].content;
  assert.equal(parts.filter(part => part.type === 'image_url').length, 2);
  assert.equal(parts[2].image_url.url, 'data:image/png;base64,' + data.images[0].image.base64);
  assert.equal(JSON.parse(parts[1].text).imageId, 'p1'); assert.equal(JSON.parse(parts[3].text).imageId, 'p2');
  assert.ok(captured.options.signal instanceof AbortSignal);
  assert.equal(body.run.executionMode, 'injected-run'); assert.equal(body.run.inputSHA256, await sketchSHA256(JSON.stringify(data)));
  assert.equal(body.run.sources[0].sha256, data.images[0].image.sha256); assert.equal(body.run.sources[0].originalSHA256Verified, false);
  assert.notEqual(body.run.sources[0].sha256, body.run.sources[0].originalSHA256);
  assert.equal(body.run.executed, true); assert.equal(body.run.submitted, true); assert.equal(body.run.status, 'completed');
  assert.deepEqual(body.run.usage, {inputTokens: 120, outputTokens: 70}); assert.equal(body.run.engineeringApproved, false);
  assert.ok(Date.parse(body.run.startedAt) <= Date.parse(body.run.completedAt)); assert.ok(body.run.elapsedMs >= 0);
  assert.equal(body.run.outputSHA256, await sketchSHA256(JSON.stringify(body.candidate)));
  assert.equal(body.candidate.suggestedParameters[0].status, 'photo-estimated'); assert.equal(body.project, undefined);
});

test('Qwen fixture uses its documented structured-output mode and no fallback model', async () => {
  let captured, calls = 0;
  const env = {...configured(), SKETCH_VISION_MODEL: '@cf/qwen/qwen3.8-27b'};
  const result = await invoke(await payload(), candidate(), {run: async (model, input) => {
    calls++; captured = {model, input}; return {choices: [{finish_reason: 'stop', message: {content: JSON.stringify(candidate())}}]};
  }}, env);
  assert.equal(result.status, 200); assert.equal(calls, 1); assert.equal(captured.model, env.SKETCH_VISION_MODEL);
  assert.deepEqual(captured.input.response_format.json_schema.schema, PHOTO_RECONSTRUCTION_VISION_SCHEMA);
  assert.equal(captured.input.response_format.json_schema.strict, true); assert.equal(captured.input.max_completion_tokens, 4096);
  assert.equal(captured.input.reasoning_effort, 'low'); assert.equal(captured.input.guided_json, undefined);
});

test('native binding path is callable; fixture coverage does not claim live cloud success', async () => {
  const data = await payload(1); let calls = 0, sentSignal;
  const env = {...configured(), AI: {run: async (_, __, options) => {calls++; sentSignal = options.signal; return {response: candidate(1)};}}};
  const response = await handlePhotoReconstructionRequest(request(data), env), output = await response.json();
  assert.equal(response.status, 200); assert.equal(calls, 1); assert.ok(sentSignal instanceof AbortSignal);
  assert.equal(output.run.executionMode, 'workers-ai-binding');
});

test('image count, IDs, MIME, real byte hash and field limits reject before model execution', async () => {
  const valid = await payload();
  const cases = [
    {...valid, images: []}, await payload(7),
    {...valid, images: [valid.images[0], valid.images[0]]},
    {...valid, images: [{...valid.images[0], id: '../secret'}]},
    {...valid, images: [{...valid.images[0], extra: true}]},
    {...valid, images: [{...valid.images[0], image: {...valid.images[0].image, sha256: '0'.repeat(64)}}]},
    {...valid, images: [{...valid.images[0], image: {...valid.images[0].image, mime: 'image/jpeg'}}]},
    {...valid, images: [{...valid.images[0], image: {...valid.images[0].image, base64: 'https://example.com/image.png'}}]},
    {...valid, images: [{...valid.images[0], image: {...valid.images[0].image, originalSHA256: 'bad'}}]},
    {...valid, images: [{...valid.images[0], image: {...valid.images[0].image, url: 'https://remote.example'}}]},
    {...valid, brief: 'x'.repeat(2001)}, {...valid, brief: 'bad\u0000control'}, {...valid, model: 'override'},
    await payload(1, png(512 * 1024 + 1))
  ];
  let calls = 0;
  for (const data of cases) {
    const result = await invoke(data, candidate(), {run: async () => {calls++;}});
    assert.ok(result.status >= 400 && result.status < 500, JSON.stringify(result)); assert.equal(result.body.run, undefined);
  }
  assert.equal(calls, 0);
  const maximum = await invoke(await payload(1, png(512 * 1024)), candidate(1));
  assert.equal(maximum.status, 200, JSON.stringify(maximum.body));
});

test('six checked images are accepted and their relation pairs must all be explicit', async () => {
  const result = await invoke(await payload(6), candidate(6));
  assert.equal(result.status, 200, JSON.stringify(result.body)); assert.equal(result.body.run.sources.length, 6);
});

test('4 MiB limit checks streaming bytes independently of content-length and cancels overrun', async () => {
  let calls = 0, cancelled = false;
  const env = configured(), run = async () => {calls++; return {response: candidate(1)};};
  const data = JSON.stringify(await payload(1));
  const exact = request(data + ' '.repeat(PHOTO_MAX_REQUEST_BYTES - Buffer.byteLength(data)));
  assert.equal((await handlePhotoReconstructionRequest(exact, env, {}, {run})).status, 200);
  const stream = new ReadableStream({start(controller) {controller.enqueue(new Uint8Array(PHOTO_MAX_REQUEST_BYTES)); controller.enqueue(new Uint8Array(1));}, cancel() {cancelled = true;}});
  const overrun = new Request('https://test.local/api/photo-reconstruction/recognize', {method: 'POST', headers: {'content-type': 'application/json', 'content-length': '1'}, body: stream, duplex: 'half'});
  assert.equal((await handlePhotoReconstructionRequest(overrun, env, {}, {run})).status, 413); assert.equal(cancelled, true);
  assert.equal((await handlePhotoReconstructionRequest(request(data, {'content-length': String(PHOTO_MAX_REQUEST_BYTES + 1)}), env, {}, {run})).status, 413);
  assert.equal(calls, 1);
});

test('origin, content type, UTF-8, malformed JSON and request cancellation are enforced', async () => {
  let calls = 0; const data = await payload(); const options = {run: async () => {calls++;}};
  for (const [req, status] of [
    [request(data, {origin: 'https://hostile.example'}), 403],
    [request(data, {'sec-fetch-site': 'cross-site'}), 403],
    [request(data, {'content-type': 'text/plain'}), 415],
    [request('{'), 400], [request(data, {'content-length': '-1'}), 400],
    [new Request('https://test.local/api/photo-reconstruction/recognize', {method: 'POST', headers: {'content-type': 'application/json'}, body: new Uint8Array([255, 255])}), 400]
  ]) assert.equal((await handlePhotoReconstructionRequest(req, configured(), {}, options)).status, status);
  const controller = new AbortController(); controller.abort();
  assert.equal((await handlePhotoReconstructionRequest(request(data, {}, controller.signal), configured(), {}, options)).status, 499);
  assert.equal(calls, 0);
});

test('unreadable and unrelated fixtures have no suggested dimensions or geometry', async () => {
  for (const status of ['unreadable', 'not-supported']) {
    const value = {...candidate(), status, topology: status === 'unreadable' ? 'unknown' : 'other', suggestedParameters: []};
    const result = await invoke(await payload(), value);
    assert.equal(result.status, 200); assert.equal(result.body.run.candidateStatus, status);
    assert.deepEqual(result.body.candidate.suggestedParameters, []); assert.equal(result.body.project, undefined);
    const illegal = await invoke(await payload(), {...value, suggestedParameters: candidate().suggestedParameters});
    assert.equal(illegal.status, 422); assert.equal(illegal.body.candidate, undefined);
  }
});

test('invalid schema, numbers, image references and relation omissions never become review candidates', async () => {
  const base = candidate(), p = base.suggestedParameters[0];
  const cases = [
    {...base, approved: true}, {...base, observations: []}, {...base, observations: undefined},
    {...base, observations: [{imageIds: ['missing'], text: 'unbound evidence'}]},
    {...base, observations: [{imageIds: ['p1', 'p1'], text: 'duplicate evidence'}]},
    {...base, observations: [{imageIds: ['p1'], text: 'x'.repeat(501)}]},
    {...base, imageRelations: []}, {...base, imageRelations: [...base.imageRelations, ...base.imageRelations]},
    {...base, suggestedParameters: [{...p, key: 'steelStrength'}]},
    {...base, suggestedParameters: [{...p, value: 0}]}, {...base, suggestedParameters: [{...p, value: 99999}]},
    {...base, suggestedParameters: [{...p, value: 39}]},
    {...base, suggestedParameters: [{...p, unit: 'count'}]},
    {...base, suggestedParameters: [{...p, imageIds: ['p1', 'p2']}]},
    {...base, suggestedParameters: [{...p, status: 'measured'}]},
    {...base, suggestedParameters: [{...p, basis: 'typical construction dimension'}]},
    {...base, suggestedParameters: [{...p, basis: 'ruler: 40 mm; missing starting reading'}]},
    {...base, suggestedParameters: [p, p]},
    {...base, topology: 'other'},
    {...base, missingMeasurements: ['x'.repeat(301)]}
  ];
  for (const value of cases) {
    const result = await invoke(await payload(), value);
    assert.equal(result.status, 422, JSON.stringify(value)); assert.equal(result.body.error.code, 'invalid_vision_candidate');
    assert.equal(result.body.candidate, undefined); assert.equal(result.body.run.executed, true); assert.equal(result.body.run.status, 'failed');
  }
});

test('no-scale observations remain useful without invented millimetres; full visible counts stay estimates', async () => {
  const value = {...candidate(), suggestedParameters: [{key: 'riserCount1', value: 14, unit: 'count', imageIds: ['p1'], basis: 'count: 14; fixture has first and last riser visible'}]};
  const result = await invoke(await payload(), value); assert.equal(result.status, 200); assert.equal(result.body.candidate.suggestedParameters[0].status, 'photo-estimated');
  const noDimensions = await invoke(await payload(), {...value, suggestedParameters: []}); assert.equal(noDimensions.status, 200);
  for (const count of [14.5, 15]) {
    const invalid = {...value, suggestedParameters: [{...value.suggestedParameters[0], value: count}]};
    assert.equal((await invoke(await payload(), invalid)).status, 422);
  }
  const label = {...candidate(), suggestedParameters: [{...candidate().suggestedParameters[0], basis: 'dimension-label: 40 mm; fixture explicit strip width annotation'}]};
  assert.equal((await invoke(await payload(), label)).status, 200);
});

test('provider errors, malformed JSON, truncation and oversized output are explicit without secret leakage', async () => {
  const secret = 'test-provider-secret-MUST-NOT-LEAK';
  const fixtures = [
    async () => {throw new Error(secret);},
    async () => ({error: secret, success: false}),
    async () => ({response: '```json\n{}\n```'}),
    async () => ({response: null}),
    async () => ({response: 'x'.repeat(65537)}),
    async () => ({choices: [{finish_reason: 'length', message: {content: JSON.stringify(candidate())}}]})
  ];
  for (const run of fixtures) {
    let calls = 0; const result = await invoke(await payload(), candidate(), {run: (...args) => {calls++; return run(...args);}});
    assert.ok(result.status >= 400); assert.equal(result.body.candidate, undefined); assert.equal(result.body.run.status, 'failed');
    assert.equal(calls, 1); assert.ok(!JSON.stringify(result.body).includes(secret));
  }
});

test('timeout and client abort propagate a signal; execution completion remains unknown', async () => {
  let suppliedSignal;
  const pending = async (_, __, options) => {suppliedSignal = options.signal; return new Promise(() => {});};
  const timed = await invoke(await payload(), candidate(), {timeoutMs: 15, run: pending});
  assert.equal(timed.status, 504); assert.equal(timed.body.error.code, 'vision_timeout'); assert.equal(suppliedSignal.aborted, true);
  assert.equal(timed.body.run.executed, null); assert.equal(timed.body.run.submitted, true); assert.equal(timed.body.run.cancellationRequested, true);
  assert.equal(timed.body.candidate, undefined);
  const controller = new AbortController();
  const promise = handlePhotoReconstructionRequest(request(await payload(), {}, controller.signal), configured(), {}, {timeoutMs: 1000, run: async (...args) => {setTimeout(() => controller.abort(), 5); return pending(...args);}});
  const aborted = await promise, output = await aborted.json(); assert.equal(aborted.status, 499); assert.equal(output.run.status, 'failed'); assert.equal(suppliedSignal.aborted, true);
  const clamped = await invoke(await payload(), candidate(), {timeoutMs: 999999}); assert.equal(clamped.body.run.timeoutMs, 110000);
});
