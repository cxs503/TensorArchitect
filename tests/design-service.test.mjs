import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SCENE, normalizeScene, sceneKey } from '../dist/core/facade-scene.js';
import { DEFAULT_APPEARANCE, DESIGN_PROPOSAL_SCHEMA, applyDesignAlternative, validateDesignProposal, compositionMetrics, normalizeDesignRun } from '../dist/core/design-agent.js';
import { evaluateScene } from '../dist/core/facade-solver.js';
import { handleDesignRequest, createCritiqueSchema, createDesignProposalSchema, bindDesignProposal } from '../server/design-service.js';
import gateway, { authorizedGatewayRequest } from '../server/gateway-worker.js';
import { callStructuredModel, DesignServiceError, parseModelJSON, modelConfiguration, legacyStructuralSchema } from '../server/model-client.js';
import { designLayoutGuidance, windowBounds } from '../server/design-prompts.js';

// Explicit fixtures exercise protocol validation only. They are never shipped as AI output.
const fixtureProposal = (scene = DEFAULT_SCENE) => ({ schemaVersion: 1, briefSummary: '以三种可编辑遮阳与饰面组织方式比较办公立面。', alternatives: [
  ['a', '水平层次', '#eee8dc', 'horizontal', .9],
  ['b', '垂直节奏', '#e2e4df', 'vertical', 1.2],
  ['c', '暖色重点', '#d1c7b6', 'none', 1.5]
].map(([id, name, wall, pattern, depth]) => ({ id, name, intent: '围绕重复开口调整遮阳层次与表面色材。', composition: { rhythm: '等距重复，局部强调', hierarchy: '以遮阳线条为主要层级', proportion: '保留既有开窗比例' }, appearance: { ...structuredClone(DEFAULT_APPEARANCE), wall, pattern }, operations: [{ windowId: scene.windows[0].id, field: 'overhang', from: scene.windows[0].overhang, to: depth }], tradeoffs: ['出挑加深可能减少窗外天空可见比例'], unverified: ['材质仅为视觉意向，未修改物理参数'] })) });
const fixtureProposalWire = scene => { const p = fixtureProposal(scene); for (const a of p.alternatives) a.operations = a.operations.map(({ from, ...op }) => op); return p; };
const fixtureCritique = () => ({ summary: '三方案各有不同节奏，可优先深化与任务书一致的方案。', recommendedId: 'b', reviews: ['a', 'b', 'c'].map(alternativeId => ({ alternativeId, strengths: ['有清楚的重复与主次关系'], concerns: ['需核对材料节点与实际窗边界'], nextStep: '继续调整局部遮阳深度并复算' })) });
const fixtureCritiqueWire = () => { const c = fixtureCritique(); return { ...c, reviews: Object.fromEntries(c.reviews.map(({ alternativeId, strengths, concerns, nextStep }) => [alternativeId, { strength: strengths[0], concern: concerns[0], nextStep }])) }; };
const cfResponse = (value, suffix = '1') => ({ id: `chatcmpl-test-${suffix}`, model: '@cf/zai-org/glm-4.7-flash', choices: [{ finish_reason: 'stop', message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }], usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 } });
const request = (path, data, headers = {}) => new Request('https://design.example' + path, { method: data === undefined ? 'GET' : 'POST', headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
const generatePayload = () => ({ scene: structuredClone(DEFAULT_SCENE), appearance: structuredClone(DEFAULT_APPEARANCE), brief: '安静现代，比较三种有层次的立面构图。', scope: 'retrofit' });
const configuredEnv = run => ({ AI: { run }, DESIGN_MODEL: '@cf/zai-org/glm-4.7-flash' });

test('design model status distinguishes configuration from real invocation and contains no credentials', async () => {
  const unconfigured = await (await handleDesignRequest(request('/api/design/status'))).json();
  assert.equal(unconfigured.configured, false); assert.equal(unconfigured.status, 'unconfigured');
  let calls = 0;
  const configured = await (await handleDesignRequest(request('/api/design/status'), configuredEnv(() => { calls++; }))).json();
  assert.equal(configured.configured, true); assert.equal(configured.status, 'configured'); assert.equal(calls, 0);
  const result = await handleDesignRequest(request('/api/design/generate', generatePayload()), {});
  assert.equal(result.status, 503); assert.equal((await result.json()).error.code, 'model_unconfigured');
  assert.equal(modelConfiguration({ OPENAI_API_KEY: 'private-key' }).configured, false);
  assert.equal(modelConfiguration({ AI: { run() {} } }).model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
});

test('dedicated model gateway refuses unauthenticated, short-secret and wrong-secret requests before invoking AI', async () => {
  let calls = 0; const env = { ...configuredEnv(() => { calls++; }), DESIGN_SERVICE_TOKEN: 'x'.repeat(40) };
  assert.equal(await authorizedGatewayRequest(request('/api/design/status'), env), false);
  assert.equal(await authorizedGatewayRequest(request('/api/design/status', undefined, { Authorization: `Bearer ${'x'.repeat(40)}` }), { DESIGN_SERVICE_TOKEN: 'x' }), false);
  const response = await gateway.fetch(request('/api/design/generate', generatePayload(), { Authorization: `Bearer ${'y'.repeat(40)}` }), env);
  assert.equal(response.status, 401); assert.equal(calls, 0); assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  const allowed = await gateway.fetch(request('/api/design/status', undefined, { Authorization: `Bearer ${'x'.repeat(40)}` }), env);
  assert.equal(allowed.status, 200); assert.equal((await allowed.json()).configured, true);
});

test('generation uses actual provider response, GLM JSON schema protocol and preserves original scene', async () => {
  const input = generatePayload(), before = sceneKey(input.scene); let invocation;
  const env = configuredEnv(async (model, payload) => { invocation = { model, payload }; return cfResponse(fixtureProposalWire()); });
  const response = await handleDesignRequest(request('/api/design/generate', input), env); const result = await response.json();
  assert.equal(response.status, 200); assert.equal(sceneKey(input.scene), before); assert.equal(result.proposal.alternatives.length, 3);
  assert.equal(invocation.model, '@cf/zai-org/glm-4.7-flash'); assert.equal(invocation.payload.max_completion_tokens, 8192);
  assert.equal(invocation.payload.chat_template_kwargs.enable_thinking, false);
  assert.deepEqual(invocation.payload.response_format.json_schema.schema, createDesignProposalSchema());
  assert.deepEqual(invocation.payload.response_format.json_schema.schema.properties.alternatives.items.properties.operations.items.required, ['windowId', 'field', 'to']);
  assert.equal(result.proposal.alternatives[0].operations[0].from, input.scene.windows[0].overhang);
  assert.equal(invocation.payload.response_format.json_schema.strict, true);
  assert.equal(result.run.provider, 'cloudflare'); assert.equal(result.run.attempts, 1); assert.equal(result.run.repairs, 0);
  assert.deepEqual(result.run.requestIds, ['chatcmpl-test-1']); assert.deepEqual(result.run.usage, { inputTokens: 100, outputTokens: 200, totalTokens: 300 });
  assert.match(result.run.inputHash, /^[a-f0-9]{64}$/); assert.notEqual(result.run.inputHash, result.run.outputHash);
  assert.equal(normalizeDesignRun(result.run).role, 'designer');
  const sent = JSON.parse(invocation.payload.messages[1].content);
  assert.equal(sent.scene.provenance, undefined); assert.equal(sent.scene.facade.origin, undefined);
});

test('invalid model geometry gets only one repair and never mutates locked windows', async () => {
  const input = generatePayload(); input.scene.windows[0].locked = true;
  const invalid = fixtureProposalWire(input.scene); let calls = 0;
  const response = await handleDesignRequest(request('/api/design/generate', input), configuredEnv(async () => { calls++; return cfResponse(invalid, String(calls)); }));
  const body = await response.json();
  assert.equal(response.status, 422); assert.equal(body.error.code, 'design_validation');
  assert.match(body.error.message, /锁定窗/); assert.equal(body.error.validationErrors.length, 2);
  assert.ok(body.error.validationErrors.every(reason => reason.length <= 240 && reason.includes('锁定窗')));
  assert.equal(calls, 2); assert.equal(input.scene.windows[0].overhang, .6); assert.equal(input.scene.windows[0].locked, true);
});

test('successful repair records both real attempts and combined token usage', async () => {
  let calls = 0; const payloads = [];
  const env = configuredEnv(async (_, payload) => { payloads.push(structuredClone(payload)); return cfResponse(++calls === 1 ? 'not json' : fixtureProposalWire(), String(calls)); });
  const response = await handleDesignRequest(request('/api/design/generate', generatePayload()), env); const body = await response.json();
  assert.equal(response.status, 200); assert.equal(calls, 2); assert.equal(body.run.repairs, 1); assert.equal(body.run.attempts, 2);
  assert.deepEqual(body.run.requestIds, ['chatcmpl-test-1', 'chatcmpl-test-2']); assert.equal(body.run.usage.totalTokens, 600);
  assert.equal(payloads[1].messages.at(-2).role, 'assistant'); assert.match(payloads[1].messages.at(-1).content, /执行器拒绝/);
});

test('final JSON validation diagnostics never echo raw model output', async () => {
  const raw = 'private-model-fragment-that-must-not-be-returned';
  const response = await handleDesignRequest(request('/api/design/generate', generatePayload()), configuredEnv(async () => cfResponse(raw)));
  assert.equal(response.status, 422); const body = await response.text();
  assert.ok(body.includes('有效 JSON')); assert.ok(!body.includes(raw));
});

test('advisory layout regions preserve current openings, separate neighbours and freeze locked apertures', () => {
  const regular = structuredClone(DEFAULT_SCENE); regular.windows[0].locked = true;
  const irregular = structuredClone(regular); irregular.facade.width = 13;
  irregular.windows = [
    { ...irregular.windows[0], u: 1, v: 1, width: 3, height: 2 },
    { ...irregular.windows[1], u: 5, v: .5, width: 1.5, height: 3.5 },
    { ...irregular.windows[2], u: 8, v: 2, width: 2.5, height: 1 },
    { ...irregular.windows[3], u: .5, v: 5, width: 4.5, height: 2 },
    { ...irregular.windows[4], u: 7, v: 4.5, width: 3, height: 3 }
  ];
  for (const input of [regular, irregular]) {
    const scene = normalizeScene(input), before = sceneKey(scene), result = designLayoutGuidance(scene, 'concept'), cells = result.windows, eps = 1e-9;
    assert.equal(result.advisory, true); assert.equal(result.coversEntireFacade, false); assert.equal(cells.length, scene.windows.length);
    for (const cell of cells) {
      const b = cell.currentBounds, r = cell.suggestedRegion;
      assert.ok(r.xMin <= b.xMin + eps && r.xMax >= b.xMax - eps && r.yMin <= b.yMin + eps && r.yMax >= b.yMax - eps);
      assert.ok(r.xMin >= 0 && r.yMin >= 0 && r.xMax <= scene.facade.width && r.yMax <= scene.facade.height);
      assert.equal(cell.maxWidthAtCurrentU, r.xMax - b.xMin); assert.equal(cell.maxHeightAtCurrentV, r.yMax - b.yMin);
      if (cell.locked) { assert.equal(cell.layoutEditable, false); assert.deepEqual(r, b); }
      assert.equal(cell.maxProjection, scene.constraints.maxProjection);
      assert.deepEqual(cell.editableShadeFields, cell.locked ? [] : ['overhang', 'leftFin', 'rightFin']);
    }
    for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
      const a = cells[i].suggestedRegion, b = cells[j].suggestedRegion;
      assert.ok(Math.min(a.xMax, b.xMax) - Math.max(a.xMin, b.xMin) <= eps || Math.min(a.yMax, b.yMax) - Math.max(a.yMin, b.yMin) <= eps);
    }
    assert.equal(sceneKey(scene), before);
    assert.ok(designLayoutGuidance(scene, 'retrofit').windows.every(cell => !cell.layoutEditable && JSON.stringify(cell.currentBounds) === JSON.stringify(cell.suggestedRegion)));
  }
  const second = designLayoutGuidance(regular, 'concept').windows.find(w => w.windowId === 'W02');
  assert.ok(Math.abs(second.suggestedRegion.xMin - 4.1) < 1e-9);
  assert.ok(Math.abs(second.suggestedRegion.xMax - 7.9) < 1e-9);
  assert.ok(Math.abs(second.suggestedRegion.yMax - 3.95) < 1e-9);
});

test('collision repair identifies the failed alternative and the two submitted bounding boxes', async () => {
  const input = generatePayload(); input.scope = 'concept'; input.scene.windows[0].locked = true;
  const valid = fixtureProposalWire(input.scene);
  for (const alternative of valid.alternatives) alternative.operations[0].windowId = 'W02';
  const invalid = structuredClone(valid);
  invalid.alternatives[0].operations.push({ windowId: 'W02', field: 'u', to: 2 });
  let calls = 0, repairMessage;
  const response = await handleDesignRequest(request('/api/design/generate', input), configuredEnv(async (_, payload) => {
    if (++calls === 1) return cfResponse(invalid, 'invalid-overlap');
    repairMessage = payload.messages.at(-1).content; return cfResponse(valid, 'repaired-overlap');
  }));
  const body = await response.json(); assert.equal(response.status, 200); assert.equal(body.run.repairs, 1);
  assert.match(repairMessage, /窗 W01 与 W02 的洞口重叠/);
  const diagnosticText = repairMessage.split('不是原始值）：')[1].split('。回看原始layoutGuidance')[0];
  const diagnostics = JSON.parse(diagnosticText); assert.equal(diagnostics.length, 1); assert.equal(diagnostics[0].alternativeId, 'a');
  const collision = diagnostics[0].collisions[0];
  assert.deepEqual(collision.windows.map(w => w.windowId), ['W01', 'W02']);
  assert.deepEqual(collision.windows[0].proposedBounds, windowBounds(input.scene.windows[0])); assert.equal(collision.windows[0].locked, true);
  assert.deepEqual(collision.windows[1].proposedBounds, windowBounds({ ...input.scene.windows[1], u: 2 }));
  assert.ok(collision.overlap.xMax > collision.overlap.xMin && collision.overlap.yMax > collision.overlap.yMin);
  assert.equal(input.scene.windows[1].u, 4.9); assert.equal(input.scene.windows[0].locked, true);
});

test('projection repair supplies exact window, field, values and hard limit without clamping', async () => {
  const input = generatePayload(); input.scene.constraints.maxProjection = 1.5;
  const valid = fixtureProposalWire(input.scene), invalid = structuredClone(valid); invalid.alternatives[1].operations[0].to = 2.4;
  let calls = 0, message;
  const response = await handleDesignRequest(request('/api/design/generate', input), configuredEnv(async (_, payload) => {
    if (++calls === 1) return cfResponse(invalid, 'invalid-projection');
    message = payload.messages.at(-1).content; return cfResponse(valid, 'repaired-projection');
  }));
  assert.equal(response.status, 200); assert.match(message, /超出最大外挑约束/);
  const diagnostics = JSON.parse(message.split('不是原始值）：')[1].split('。回看原始layoutGuidance')[0]);
  assert.equal(diagnostics[0].alternativeId, 'b');
  assert.deepEqual(diagnostics[0].operationViolations[0], { windowId: 'W01', field: 'overhang', from: .6, expectedFrom: .6, to: 2.4, limits: { min: 0, max: 1.5 }, reasons: ['projection_out_of_range'] });
  assert.equal(input.scene.windows[0].overhang, .6); assert.equal((await response.json()).proposal.alternatives[1].operations[0].to, 1.2);
});

test('legacy grammar preserves appearance.pattern and all required properties while strict validation stays separate', async () => {
  const before = JSON.stringify(DESIGN_PROPOSAL_SCHEMA), schema = legacyStructuralSchema(DESIGN_PROPOSAL_SCHEMA);
  const appearance = schema.properties.alternatives.items.properties.appearance;
  assert.deepEqual(appearance.properties.pattern, { type: 'string', enum: ['none', 'horizontal', 'vertical', 'grid'] });
  assert.equal(appearance.properties.wall.pattern, undefined);
  const check = s => { if (s.type === 'object') { for (const key of s.required || []) assert.ok(Object.hasOwn(s.properties, key), 'Required property preserved: ' + key); for (const child of Object.values(s.properties || {})) check(child); } if (s.items) check(s.items); };
  check(schema); assert.equal(JSON.stringify(DESIGN_PROPOSAL_SCHEMA), before);
  let sent;
  const env = { DESIGN_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI: { run: async (_, payload) => { sent = payload; return { response: fixtureProposal(), usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 } }; } } };
  const result = await callStructuredModel(env, { messages: [], schema: DESIGN_PROPOSAL_SCHEMA, schemaName: 'test', maxTokens: 8192 });
  assert.equal(sent.max_tokens, 6000); assert.equal(sent.temperature, .3); assert.deepEqual(sent.response_format.json_schema, schema);
  assert.equal(result.model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  const missing = fixtureProposal(); delete missing.alternatives[0].appearance.pattern;
  assert.throws(() => applyDesignAlternative(DEFAULT_SCENE, missing.alternatives[0], { scope: 'retrofit' }), /缺少必需字段/);
});

test('request boundary rejects unknown fields, unsupported scope and oversized streamed JSON before model work', async () => {
  let calls = 0; const env = configuredEnv(() => { calls++; });
  for (const mutate of [x => { x.endpoint = 'https://attacker.example'; }, x => { x.scope = 'unrestricted'; }, x => { x.brief = 'x'.repeat(4001); }]) {
    const payload = generatePayload(); mutate(payload);
    const response = await handleDesignRequest(request('/api/design/generate', payload), env); assert.equal(response.status, 400);
  }
  const huge = await handleDesignRequest(request('/api/design/generate', { padding: 'x'.repeat(270000) }), env);
  assert.equal(huge.status, 413); assert.equal(calls, 0);
  const wrongMethod = await handleDesignRequest(request('/api/design/generate'), env); assert.equal(wrongMethod.status, 405);
  const wrongType = await handleDesignRequest(new Request('https://design.example/api/design/generate', { method: 'POST', body: '{}' }), env); assert.equal(wrongType.status, 415);
});

let evaluatedCandidates;
function realCandidateMetrics() {
  if (evaluatedCandidates) return structuredClone(evaluatedCandidates);
  evaluatedCandidates = fixtureProposal().alternatives.map(alternative => {
    const applied = applyDesignAlternative(DEFAULT_SCENE, alternative, { scope: 'retrofit' }), result = evaluateScene(applied.scene, { quality: 'standard' });
    const s = result.summary;
    return { id: alternative.id, scene: applied.scene, composition: compositionMetrics(applied.scene), layoutChanged: applied.layoutChanged,
      metrics: { windowArea: s.windowArea, incidentKWh: s.incidentKWh, meanIncidentKWhM2: s.meanIncidentKWhM2, meanSkyView: s.meanSkyView, feasible: result.constraints.feasible, quality: result.quality } };
  });
  return structuredClone(evaluatedCandidates);
}

test('critic receives actual candidate geometry and recomputed composition, never overwrites deterministic metrics', async () => {
  const candidates = realCandidateMetrics(), before = structuredClone(candidates); let context;
  let generatedSchema;
  const env = configuredEnv(async (_, payload) => { context = JSON.parse(payload.messages[1].content); generatedSchema = payload.response_format.json_schema.schema; return cfResponse(fixtureCritiqueWire()); });
  const response = await handleDesignRequest(request('/api/design/critique', { brief: '安静现代的办公立面', scope: 'retrofit', proposal: fixtureProposal(), candidates }), env);
  const body = await response.json(); assert.equal(response.status, 200); assert.equal(body.critique.reviews.length, 3); assert.equal(body.run.role, 'critic');
  assert.deepEqual(candidates, before); assert.equal(context.candidates[0].geometry.windows[0].overhang, .9);
  assert.equal(context.candidates[0].metrics.incidentKWh, candidates[0].metrics.incidentKWh);
  assert.deepEqual(context.candidates[0].composition, compositionMetrics(candidates[0].scene));
  assert.equal(context.candidates[0].geometry.windows[0].name, undefined);
  assert.deepEqual(generatedSchema.properties.recommendedId.enum, ['a', 'b', 'c']);
  assert.deepEqual(generatedSchema.properties.reviews.required, ['a', 'b', 'c']);
  assert.deepEqual(body.critique, fixtureCritique());
  assert.deepEqual(generatedSchema.properties.reviews.properties.a.required, ['strength', 'concern', 'nextStep']);
});

test('critic refuses mismatched areas, malformed metrics and unknown review IDs', async () => {
  let calls = 0; const env = configuredEnv(async () => { calls++; return cfResponse({ ...fixtureCritiqueWire(), recommendedId: 'invented' }); });
  const input = { brief: '更有层次', scope: 'retrofit', proposal: fixtureProposal(), candidates: realCandidateMetrics() };
  input.candidates[0].composition.windowArea += 1;
  const wrongArea = await handleDesignRequest(request('/api/design/critique', input), env); assert.equal(wrongArea.status, 400); assert.equal(calls, 0);
  input.candidates = realCandidateMetrics(); input.candidates[0].metrics.incidentKWh += 100;
  const wrongMean = await handleDesignRequest(request('/api/design/critique', input), env); assert.equal(wrongMean.status, 400); assert.equal(calls, 0);
  input.candidates = realCandidateMetrics();
  const wrongId = await handleDesignRequest(request('/api/design/critique', input), env); assert.equal(wrongId.status, 422); assert.equal((await wrongId.json()).error.code, 'critique_validation'); assert.equal(calls, 1);
});

test('critic wire requires all candidate keys, rejects extra keys and explains malformed IDs without echoing raw content', async () => {
  const input = { brief: '有层次的真实立面', scope: 'retrofit', proposal: fixtureProposal(), candidates: realCandidateMetrics() };
  for (const mutate of [c => { c.recommendedId = ':a'; }, c => { delete c.reviews.b; }, c => { c.reviews.extra = c.reviews.a; }, c => { c.reviews = []; }, c => { c.reviews.a.unexpected = 'forbidden'; }]) {
    const value = fixtureCritiqueWire(); mutate(value);
    const response = await handleDesignRequest(request('/api/design/critique', input), configuredEnv(async () => cfResponse(value)));
    const body = await response.json(); assert.equal(response.status, 422); assert.equal(body.error.code, 'critique_validation');
    assert.match(body.error.message, /执行器原因/); assert.equal(body.error.validationErrors.length, 1); assert.ok(body.error.validationErrors[0].length <= 240);
  }
  const invalidJSON = await handleDesignRequest(request('/api/design/critique', input), configuredEnv(async () => cfResponse('do-not-echo-this-private-fragment')));
  const text = await invalidJSON.text(); assert.ok(text.includes('有效 JSON')); assert.ok(!text.includes('do-not-echo-this-private-fragment'));
  const schema = legacyStructuralSchema(createCritiqueSchema(['A01', 'A02', 'A03']));
  assert.equal(schema.properties.reviews.type, 'object'); assert.deepEqual(schema.properties.reviews.required, ['A01', 'A02', 'A03']);
  assert.deepEqual(Object.keys(schema.properties.reviews.properties), ['A01', 'A02', 'A03']);
  assert.deepEqual(schema.properties.recommendedId.enum, ['A01', 'A02', 'A03']);
});

test('iteration includes bounded prior alternatives while new operations still use the current scene', async () => {
  const input = generatePayload(), previous = fixtureProposal();
  input.scene.windows[0].overhang = .75; input.feedback = '方案二更克制一些'; input.previousProposal = previous;
  input.previousMetrics = realCandidateMetrics().map(({ id, metrics }) => ({ id, metrics })); let context;
  const env = configuredEnv(async (_, payload) => { context = JSON.parse(payload.messages[1].content); return cfResponse(fixtureProposalWire(input.scene)); });
  const response = await handleDesignRequest(request('/api/design/generate', input), env);
  assert.equal(response.status, 200); assert.equal(context.previousProposal.alternatives[1].id, 'b'); assert.equal(context.scene.windows[0].overhang, .75);
  assert.equal(context.previousProposal.alternatives[0].operations[0].from, undefined); assert.equal(context.previousProposal.alternatives[0].operations[0].to, .9); assert.equal(context.feedback, '方案二更克制一些');
  assert.equal((await response.json()).proposal.alternatives[0].operations[0].from, .75);
});

test('service alone binds from values and rejects model-supplied originals, unknown IDs and fields', async () => {
  const scene = structuredClone(DEFAULT_SCENE); scene.windows[0].overhang = 1.8; const before = sceneKey(scene), wire = fixtureProposalWire(scene);
  const bound = bindDesignProposal(wire, scene); assert.equal(bound.alternatives[0].operations[0].from, 1.8); assert.equal(wire.alternatives[0].operations[0].from, undefined);
  assert.equal(bound.alternatives[0].operations[0].to, .9); assert.equal(sceneKey(scene), before);
  for (const mutate of [p => { p.alternatives[0].operations[0].from = .6; }, p => { p.alternatives[0].operations[0].windowId = 'UNKNOWN'; }, p => { p.alternatives[0].operations[0].field = 'glassSHGC'; }, p => { p.alternatives[0].operations[0].script = 'forbidden'; }, p => { p.alternatives[0].operations[0].to = '1'; }]) {
    const p = fixtureProposalWire(scene); mutate(p); assert.throws(() => bindDesignProposal(p, scene)); assert.equal(sceneKey(scene), before);
  }
  for (const value of [-1, 2.4, 1001]) {
    const p = fixtureProposalWire(scene); p.alternatives[0].operations[0].to = value;
    const b = bindDesignProposal(p, scene); assert.equal(b.alternatives[0].operations[0].to, value);
    assert.throws(() => validateDesignProposal(b, scene, { scope: 'retrofit' })); assert.equal(sceneKey(scene), before);
  }
  const stale = structuredClone(scene); stale.windows[0].overhang = .3;
  assert.throws(() => applyDesignAlternative(stale, bound.alternatives[0], { scope: 'retrofit' }), /原值已过期/);
  const payload = { ...generatePayload(), scene }, forbidden = fixtureProposal(scene);
  const response = await handleDesignRequest(request('/api/design/generate', payload), configuredEnv(async () => cfResponse(forbidden)));
  const body = await response.json(); assert.equal(response.status, 422); assert.match(body.error.message, /不得提供 from/);
});

test('optional critic model is reported and used independently with the short 2048-token wire format', async () => {
  let actualModel, sent;
  const env = { DESIGN_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', DESIGN_CRITIC_MODEL: '@cf/zai-org/glm-4.7-flash',
    AI: { run: async (model, payload) => { actualModel = model; sent = payload; return cfResponse(fixtureCritiqueWire()); } } };
  const status = await (await handleDesignRequest(request('/api/design/status'), env)).json();
  assert.equal(status.model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast'); assert.equal(status.criticModel, '@cf/zai-org/glm-4.7-flash');
  const response = await handleDesignRequest(request('/api/design/critique', { brief: '有层次的立面', scope: 'retrofit', proposal: fixtureProposal(), candidates: realCandidateMetrics() }), env);
  const body = await response.json(); assert.equal(response.status, 200); assert.equal(actualModel, '@cf/zai-org/glm-4.7-flash'); assert.equal(body.run.model, '@cf/zai-org/glm-4.7-flash');
  assert.equal(sent.max_completion_tokens, 2048); assert.equal(sent.response_format.json_schema.schema.properties.reviews.properties.a.properties.strength.type, 'string');
  assert.deepEqual(body.critique.reviews[0].strengths, fixtureCritique().reviews[0].strengths);
});

test('OpenAI adapter uses Responses strict schema, refuses truncation and does not expose provider secrets', async () => {
  const env = { DESIGN_PROVIDER: 'openai', OPENAI_API_KEY: 'test-private-secret', OPENAI_MODEL: 'test-model' };
  let outgoing;
  const result = await callStructuredModel(env, { messages: [{ role: 'user', content: 'bounded test' }], schema: DESIGN_PROPOSAL_SCHEMA, schemaName: 'test_schema' }, async (url, init) => {
    // Simulate Workers before the fetch_redirect_error compatibility flag.
    if (init.redirect === 'error') throw new TypeError('Unsupported redirect mode');
    outgoing = { url, init, body: JSON.parse(init.body) };
    return Response.json({ id: 'resp_test', status: 'completed', model: 'test-model-snapshot', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(fixtureProposal()) }] }], usage: { input_tokens: 123, output_tokens: 456, total_tokens: 579 } });
  });
  assert.equal(outgoing.url, 'https://api.openai.com/v1/responses'); assert.equal(outgoing.body.store, false); assert.equal(outgoing.body.text.format.strict, true);
  assert.equal(outgoing.init.redirect, 'manual');
  assert.equal(outgoing.init.headers.Authorization, 'Bearer test-private-secret'); assert.equal(result.model, 'test-model-snapshot'); assert.equal(result.usage.totalTokens, 579);
  await assert.rejects(() => callStructuredModel(env, { messages: [], schema: {}, schemaName: 'test_schema' }, async () => Response.json({ status: 'incomplete', output: [] })), error => error.code === 'model_incomplete');
  const failed = await handleDesignRequest(request('/api/design/generate', generatePayload()), env, {}, { fetchImpl: async () => Response.json({ message: 'test-private-secret Account-sensitive' }, { status: 401 }) });
  const failedText = await failed.text(); assert.equal(failed.status, 502); assert.ok(!failedText.includes('test-private-secret')); assert.ok(!failedText.includes('Account-sensitive'));
});

test('OpenAI manual redirects never forward credentials and preserve auth, rate-limit and timeout failures', async () => {
  const env = { DESIGN_PROVIDER: 'openai', OPENAI_API_KEY: 'test-private-secret', OPENAI_MODEL: 'test-model' };
  const options = { messages: [], schema: {}, schemaName: 'test_schema' };
  for (const status of [301, 302, 303, 307, 308]) {
    const requests = [];
    await assert.rejects(() => callStructuredModel(env, options, async (url, init) => {
      if (init.redirect === 'error') throw new TypeError('Unsupported redirect mode');
      requests.push({ url, authorization: init.headers.Authorization });
      assert.equal(init.redirect, 'manual');
      return new Response(null, { status, headers: { Location: 'https://redirect-target.invalid/collect?private=must-not-leak' } });
    }), error => error.code === 'provider_redirect' && error.status === 502 && !error.message.includes('redirect-target') && !error.message.includes('must-not-leak'));
    assert.deepEqual(requests, [{ url: 'https://api.openai.com/v1/responses', authorization: 'Bearer test-private-secret' }]);
  }
  for (const [status, code, publicStatus] of [[403, 'provider_auth', 502], [429, 'provider_rate_limit', 429]]) {
    await assert.rejects(() => callStructuredModel(env, options, async () => Response.json({ message: 'test-private-secret' }, { status })),
      error => error.code === code && error.status === publicStatus && !error.message.includes('test-private-secret'));
  }
  await assert.rejects(() => callStructuredModel(env, { ...options, timeoutMs: 5 }, () => new Promise(() => {})), error => error.code === 'model_timeout' && error.status === 504);
});

test('model refusal, timeout and cancellation are explicit and are never repaired into fabricated output', async () => {
  const env = { DESIGN_PROVIDER: 'openai', OPENAI_API_KEY: 'test-secret', OPENAI_MODEL: 'test-model' };
  await assert.rejects(() => callStructuredModel(env, { messages: [], schema: {}, schemaName: 'test_schema' }, async () => Response.json({ status: 'completed', output: [{ content: [{ type: 'refusal', refusal: 'blocked' }] }] })), error => error.code === 'model_refusal');
  await assert.rejects(() => callStructuredModel(configuredEnv(() => new Promise(() => {})), { messages: [], schema: {}, schemaName: 'test_schema', timeoutMs: 5 }), error => error instanceof DesignServiceError && error.code === 'model_timeout');
  const controller = new AbortController(); controller.abort(); let invoked = false;
  await assert.rejects(() => callStructuredModel(configuredEnv(() => { invoked = true; }), { messages: [], schema: {}, schemaName: 'test_schema', signal: controller.signal }), error => error.code === 'request_cancelled');
  assert.equal(invoked, false); assert.throws(() => parseModelJSON('```json\n{}\n```')); assert.throws(() => parseModelJSON('[]'));
});
