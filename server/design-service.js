import { normalizeScene } from '../dist/core/facade-scene.js';
import { DESIGN_FIELDS, DESIGN_PROPOSAL_SCHEMA, normalizeAppearance, validateDesignProposal, applyDesignAlternative, compositionMetrics } from '../dist/core/design-agent.js';
import { DesignServiceError, modelConfiguration, callStructuredModel, parseModelJSON, addUsage } from './model-client.js';
import { DESIGNER_PROMPT, CRITIC_PROMPT, designContext, windowBounds } from './design-prompts.js';

export const MAX_REQUEST_BYTES = 256 * 1024;
const textSchema = { type: 'string' };
const stringListSchema = { type: 'array', items: textSchema };
const objSchema = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const DESIGN_CRITIQUE_SCHEMA = objSchema({
  summary: textSchema, recommendedId: textSchema,
  reviews: { type: 'array', items: objSchema({ alternativeId: textSchema, strengths: stringListSchema, concerns: stringListSchema, nextStep: textSchema }) }
});
/** The model chooses targets; only the service can bind the authoritative starting values. */
export function createDesignProposalSchema() {
  const schema = JSON.parse(JSON.stringify(DESIGN_PROPOSAL_SCHEMA));
  const operation = schema.properties.alternatives.items.properties.operations.items;
  delete operation.properties.from;
  operation.required = operation.required.filter(key => key !== 'from');
  return schema;
}

export function bindDesignProposal(raw, inputScene) {
  const scene = normalizeScene(inputScene), byId = new Map(scene.windows.map(window => [window.id, window]));
  object(raw, '模型设计提案', ['schemaVersion', 'briefSummary', 'alternatives']);
  if (!Array.isArray(raw.alternatives) || raw.alternatives.length !== 3) throw new TypeError('模型设计提案必须包含三个候选。');
  const alternatives = raw.alternatives.map(alternative => {
    object(alternative, '模型候选', ['id', 'name', 'intent', 'composition', 'appearance', 'operations', 'tradeoffs', 'unverified']);
    if (!Array.isArray(alternative.operations) || alternative.operations.length > 336) throw new TypeError('模型设计操作数量超出限制。');
    const operations = alternative.operations.map(operation => {
      object(operation, '模型设计操作');
      if (Object.hasOwn(operation, 'from')) throw new TypeError('模型不得提供 from，当前原值必须由服务端绑定。');
      object(operation, '模型设计操作', ['windowId', 'field', 'to']);
      if (['windowId', 'field', 'to'].some(key => !Object.hasOwn(operation, key))) throw new TypeError('模型设计操作只接受必需的 windowId、field、to；原值由系统绑定。');
      const window = byId.get(operation.windowId);
      if (!window) throw new TypeError('模型设计操作引用不存在的窗 ID，不能绑定原值。');
      if (!DESIGN_FIELDS.includes(operation.field)) throw new TypeError('模型设计操作字段不受支持，不能绑定原值。');
      if (typeof operation.to !== 'number' || !Number.isFinite(operation.to)) throw new TypeError('模型设计目标值必须为有限数字，不能自动转换或修正。');
      return { windowId: window.id, field: operation.field, from: window[operation.field], to: operation.to };
    });
    return { ...alternative, operations };
  });
  return { ...raw, alternatives };
}

/** Provider wire format uses required candidate keys so legacy grammars cannot emit an empty review list. */
export function createCritiqueSchema(ids) {
  if (!Array.isArray(ids) || ids.length !== 3 || new Set(ids).size !== 3) throw new TypeError('评议需要三个互异候选 ID。');
  ids.forEach(idValue);
  const review = objSchema({ strength: textSchema, concern: textSchema, nextStep: textSchema });
  return objSchema({ summary: textSchema, recommendedId: { type: 'string', enum: [...ids] },
    reviews: objSchema(Object.fromEntries(ids.map(id => [id, review]))) });
}
const COMPOSITION_KEYS = ['facadeArea', 'windowArea', 'openingRatio', 'windowCount', 'meanAspectRatio', 'aspectRatioSpread', 'widthTypes', 'heightTypes', 'rowCount', 'columnCount', 'shadeDepthTypes'];
const CAPABILITIES = { generation: true, critique: true, scope: ['retrofit', 'concept'], maxAlternatives: 3, maxRepairCalls: 1 };
const criticEnvironment = env => env.DESIGN_CRITIC_MODEL ? { ...env, DESIGN_MODEL: env.DESIGN_CRITIC_MODEL } : env;

function object(value, label, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} 必须为对象。`);
  if (allowed && Object.keys(value).some(k => !allowed.includes(k))) throw new TypeError(`${label} 包含不支持的字段。`);
  return value;
}
function text(value, label, max, optional = false) {
  if (value === undefined && optional) return '';
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) throw new TypeError(`${label} 必须为${optional ? '不超过' : '1–'}${max} 字符文本。`);
  return value.trim();
}
function strings(value, label, maxCount = 8, maxLength = 600) {
  if (!Array.isArray(value) || value.length > maxCount) throw new TypeError(`${label} 必须为有界文本列表。`);
  return value.map(v => text(v, label, maxLength));
}
function number(value, label, min = 0, max = 1e9) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new TypeError(`${label} 必须为有效范围内的有限数字。`);
  return value;
}
function scopeValue(value) {
  if (!['retrofit', 'concept'].includes(value)) throw new TypeError('设计范围必须为 retrofit 或 concept。');
  return value;
}
function idValue(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(value)) throw new TypeError('方案 ID 格式无效。');
  return value;
}

export function jsonResponse(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra } });
}

export async function readRequestJSON(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new DesignServiceError('content_type', '设计请求须使用 JSON 格式。', 415);
  const declared = Number(request.headers.get('content-length'));
  if (declared > MAX_REQUEST_BYTES) throw new DesignServiceError('request_too_large', '设计请求过大，请缩小任务书或场景。', 413);
  if (!request.body) throw new DesignServiceError('empty_request', '设计请求不能为空。', 400);
  const reader = request.body.getReader(), chunks = []; let count = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      count += value.byteLength;
      if (count > MAX_REQUEST_BYTES) { await reader.cancel(); throw new DesignServiceError('request_too_large', '设计请求过大，请缩小任务书或场景。', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const data = new Uint8Array(count); let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(data)); }
  catch { throw new DesignServiceError('invalid_json', '设计请求不是有效 JSON。', 400); }
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
}
async function runRecord(id, role, config, startedAt, attempts, input, output) {
  const completedAt = new Date().toISOString();
  return { id, role, provider: config.provider, model: attempts.at(-1)?.model || config.model, startedAt, completedAt,
    latencyMs: Math.max(0, Date.parse(completedAt) - Date.parse(startedAt)),
    requestIds: attempts.map(x => x.requestId).filter(Boolean), usage: addUsage(attempts.map(x => x.usage)),
    attempts: attempts.length, repairs: role === 'designer' ? attempts.length - 1 : 0,
    inputHash: await sha256(input), outputHash: await sha256(output) };
}

function executorReason(error) {
  // JSON parser errors can quote completion fragments. Business-rule errors are bounded code-owned diagnostics.
  return error instanceof SyntaxError ? '模型返回的内容不是有效 JSON 对象。' : String(error.message || '几何与对象保护检查未通过。').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 240);
}

/** Diagnostic projection only: never applied to the project and never returned as a valid candidate. */
function invalidAlternativeDiagnostics(proposal, scene, scope) {
  if (!Array.isArray(proposal?.alternatives) || proposal.alternatives.length > 3) return [];
  return proposal.alternatives.flatMap((alternative, index) => {
    try { applyDesignAlternative(scene, alternative, { scope }); return []; }
    catch (error) {
      const alternativeId = typeof alternative?.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(alternative.id) ? alternative.id : `candidate-${index + 1}`;
      const diagnostic = { alternativeId, reason: executorReason(error) };
      if (!Array.isArray(alternative?.operations) || alternative.operations.length > 336) return [diagnostic];
      const windows = scene.windows.map(w => ({ ...w })), byId = new Map(windows.map(w => [w.id, w])), seen = new Set(), operationViolations = [];
      for (const op of alternative.operations) {
        const window = byId.get(op?.windowId), key = `${op?.windowId}:${op?.field}`;
        if (!window || !DESIGN_FIELDS.includes(op.field) || typeof op.to !== 'number' || !Number.isFinite(op.to) || op.to < 0 || op.to > 1000 || seen.has(key)) return [diagnostic];
        seen.add(key);
        const shade = ['overhang', 'leftFin', 'rightFin'].includes(op.field), reasons = [];
        const limits = shade ? { min: 0, max: scene.constraints.maxProjection } : op.field === 'u' ? { min: 0, max: 500 } : op.field === 'v' ? { min: 0, max: 300 } : { min: .05, max: 100 };
        if (window.locked) reasons.push('window_locked');
        if (scope === 'retrofit' && !shade) reasons.push('field_outside_scope');
        if (op.to < limits.min || op.to > limits.max) reasons.push(shade ? 'projection_out_of_range' : 'dimension_out_of_range');
        if (op.from !== window[op.field]) reasons.push('from_value_mismatch');
        if (reasons.length && operationViolations.length < 12) operationViolations.push({ windowId: window.id, field: op.field,
          from: typeof op.from === 'number' && Number.isFinite(op.from) ? op.from : null, expectedFrom: window[op.field], to: op.to, limits, reasons });
        window[op.field] = op.to;
      }
      const bounds = windows.map(window => ({ windowId: window.id, locked: window.locked, proposedBounds: windowBounds(window) }));
      const collisions = [];
      for (let i = 0; i < bounds.length; i++) for (let j = i + 1; j < bounds.length; j++) {
        const a = bounds[i], b = bounds[j], x = a.proposedBounds, y = b.proposedBounds;
        const overlap = { xMin: Math.max(x.xMin, y.xMin), xMax: Math.min(x.xMax, y.xMax), yMin: Math.max(x.yMin, y.yMin), yMax: Math.min(x.yMax, y.yMax) };
        if (overlap.xMax - overlap.xMin > 1e-9 && overlap.yMax - overlap.yMin > 1e-9 && collisions.length < 6) collisions.push({ windows: [a, b], overlap });
      }
      const outsideFacade = bounds.filter(({ proposedBounds: b }) => b.xMin < 0 || b.yMin < 0 || b.xMax > scene.facade.width + 1e-9 || b.yMax > scene.facade.height + 1e-9).slice(0, 6);
      return [{ ...diagnostic, operationViolations, collisions, outsideFacade }];
    }
  });
}

function generateInput(input) {
  object(input, '设计请求', ['scene', 'appearance', 'brief', 'scope', 'feedback', 'previousProposal', 'previousMetrics']);
  const scene = normalizeScene(input.scene), appearance = normalizeAppearance(input.appearance, scene);
  const previousProposal = input.previousProposal === undefined ? null : descriptiveProposal(input.previousProposal);
  if (input.previousMetrics !== undefined && !previousProposal) throw new TypeError('上轮指标需要对应的上轮提案。');
  let previousMetrics = [];
  if (input.previousMetrics !== undefined) {
    if (!Array.isArray(input.previousMetrics) || input.previousMetrics.length !== 3) throw new TypeError('上轮指标须覆盖三套候选。');
    const ids = new Set(previousProposal.alternatives.map(a => a.id)), seen = new Set();
    previousMetrics = input.previousMetrics.map(item => {
      object(item, '上轮指标', ['id', 'metrics']); const id = idValue(item.id);
      if (!ids.has(id) || seen.has(id)) throw new TypeError('上轮指标 ID 不匹配。'); seen.add(id);
      return { id, metrics: normalizeMetrics(item.metrics) };
    });
  }
  return { scene, appearance, brief: text(input.brief, '任务书', 4000), scope: scopeValue(input.scope), feedback: text(input.feedback, '反馈', 1600, true), previousProposal, previousMetrics };
}

function descriptiveProposal(value) {
  const source = object(value, '设计提案', ['schemaVersion', 'briefSummary', 'alternatives']);
  if (source.schemaVersion !== 1 || !Array.isArray(source.alternatives) || source.alternatives.length !== 3) throw new TypeError('评议需要三套已计算的设计方案。');
  // Historical proposals are data only; never apply these operations to a newer scene.
  const alternatives = source.alternatives.map(candidate => {
    object(candidate, '设计方案', ['id', 'name', 'intent', 'composition', 'appearance', 'operations', 'tradeoffs', 'unverified']);
    const composition = object(candidate.composition, '构图说明', ['rhythm', 'hierarchy', 'proportion']);
    if (!Array.isArray(candidate.operations) || candidate.operations.length > 336) throw new TypeError('设计操作数量超出限制。');
    const seen = new Set(), operations = candidate.operations.map(op => {
      object(op, '设计操作', ['windowId', 'field', 'from', 'to']); const windowId = idValue(op.windowId);
      if (!DESIGN_FIELDS.includes(op.field) || seen.has(windowId + ':' + op.field)) throw new TypeError('设计操作字段无效或重复。');
      seen.add(windowId + ':' + op.field);
      return { windowId, field: op.field, from: number(op.from, '原值', 0, 1000), to: number(op.to, '新值', 0, 1000) };
    });
    return { id: idValue(candidate.id), name: text(candidate.name, '方案名', 120), intent: text(candidate.intent, '设计意图', 2000),
      composition: Object.fromEntries(['rhythm', 'hierarchy', 'proportion'].map(k => [k, text(composition[k], '构图说明', 800)])),
      appearance: normalizeAppearance(candidate.appearance), operations, tradeoffs: strings(candidate.tradeoffs, '设计取舍'), unverified: strings(candidate.unverified, '待核对内容') };
  });
  if (new Set(alternatives.map(a => a.id)).size !== 3) throw new TypeError('设计方案 ID 不能重复。');
  return { schemaVersion: 1, briefSummary: text(source.briefSummary, '任务摘要', 2000), alternatives };
}

function normalizeMetrics(value) {
  const m = object(value, '计算指标', ['windowArea', 'incidentKWh', 'meanIncidentKWhM2', 'meanSkyView', 'feasible', 'quality']);
  if (typeof m.feasible !== 'boolean' || !['standard', 'fine'].includes(m.quality)) throw new TypeError('评议需要标准或加密采样的实际计算结果。');
  const metrics = { windowArea: number(m.windowArea, '窗总面积', 0.000001, 150000), incidentKWh: number(m.incidentKWh, '入射总量'), meanIncidentKWhM2: number(m.meanIncidentKWhM2, '单位面积入射量'), meanSkyView: number(m.meanSkyView, '天空可见比例', 0, 1), feasible: m.feasible, quality: m.quality };
  if (Math.abs(metrics.incidentKWh / metrics.windowArea - metrics.meanIncidentKWhM2) > 1e-6) throw new TypeError('总入射与单位面积指标不一致。');
  return metrics;
}

/** Critic inputs are browser-computed descriptors, not engineering certification. */
function critiqueInput(input) {
  object(input, '评议请求', ['brief', 'scope', 'proposal', 'candidates']);
  const brief = text(input.brief, '任务书', 6000), scope = scopeValue(input.scope), proposal = descriptiveProposal(input.proposal);
  const alternatives = proposal.alternatives;
  const ids = alternatives.map(x => x.id);
  if (new Set(ids).size !== 3 || !Array.isArray(input.candidates) || input.candidates.length !== 3) throw new TypeError('评议方案 ID 与计算结果必须一一对应。');
  const seen = new Set();
  const candidates = input.candidates.map(candidate => {
    object(candidate, '方案计算', ['id', 'metrics', 'composition', 'layoutChanged', 'scene']);
    const id = idValue(candidate.id);
    if (!ids.includes(id) || seen.has(id)) throw new TypeError('评议方案 ID 与计算结果必须一一对应。');
    seen.add(id);
    const metrics = normalizeMetrics(candidate.metrics), scene = normalizeScene(candidate.scene);
    const c = object(candidate.composition, '构图描述', COMPOSITION_KEYS);
    const composition = compositionMetrics(scene);
    if (COMPOSITION_KEYS.some(key => Math.abs(number(c[key], '构图描述') - composition[key]) > 1e-8) || Math.abs(metrics.windowArea - composition.windowArea) > 1e-8) throw new TypeError('方案构图指标或面积与候选场景不一致。');
    if (candidate.layoutChanged !== undefined && typeof candidate.layoutChanged !== 'boolean') throw new TypeError('洞口变化标记必须为布尔值。');
    const geometry = { facade: { width: scene.facade.width, height: scene.facade.height, azimuth: scene.facade.azimuth }, windows: scene.windows.map(({ name, ...w }) => w) };
    return { id, metrics, composition, geometry, layoutChanged: !!candidate.layoutChanged };
  });
  return { brief, scope, proposal, candidates };
}

export function validateCritique(raw, ids) {
  object(raw, '模型评议', ['summary', 'recommendedId', 'reviews']);
  const recommendedId = idValue(raw.recommendedId);
  if (!ids.includes(recommendedId) || !Array.isArray(raw.reviews) || raw.reviews.length !== ids.length) throw new TypeError('模型评议必须对应全部现有方案。');
  const seen = new Set();
  const reviews = raw.reviews.map(review => {
    object(review, '方案评议', ['alternativeId', 'strengths', 'concerns', 'nextStep']);
    const alternativeId = idValue(review.alternativeId);
    if (!ids.includes(alternativeId) || seen.has(alternativeId)) throw new TypeError('模型评议不能新增或重复方案。');
    seen.add(alternativeId);
    return { alternativeId, strengths: strings(review.strengths, '设计优点', 5, 500), concerns: strings(review.concerns, '设计关注点', 5, 500), nextStep: text(review.nextStep, '迭代建议', 700) };
  });
  return { summary: text(raw.summary, '设计评议摘要', 1500), recommendedId, reviews };
}

function validateModelCritique(raw, ids) {
  object(raw, '模型评议', ['summary', 'recommendedId', 'reviews']);
  if (!ids.includes(raw.recommendedId)) throw new TypeError('评议推荐 ID 必须准确使用已有候选标识，不能添加前缀或新 ID。');
  const reviews = object(raw.reviews, '逐候选评议', ids);
  if (ids.some(id => !Object.hasOwn(reviews, id))) throw new TypeError('逐候选评议缺少必需的候选 ID，必须覆盖全部三个方案。');
  const normalized = ids.map(alternativeId => {
    const value = object(reviews[alternativeId], '候选评议内容', ['strength', 'concern', 'nextStep']);
    return { alternativeId, strengths: [value.strength], concerns: [value.concern], nextStep: value.nextStep };
  });
  // Structural mapping only: all prose must come from this model response.
  return validateCritique({ summary: raw.summary, recommendedId: raw.recommendedId, reviews: normalized }, ids);
}

async function generate(request, env, input, requestId, options) {
  const data = generateInput(input), context = designContext(data.scene, data.appearance, data.brief, data.scope, data.feedback);
  if (data.previousProposal) {
    context.previousProposal = { ...data.previousProposal, alternatives: data.previousProposal.alternatives.map(alternative => ({ ...alternative,
      operations: alternative.operations.map(({ windowId, field, to }) => ({ windowId, field, to })) })) };
    context.previousMetrics = data.previousMetrics;
  }
  const startedAt = new Date().toISOString(), attempts = [];
  const messages = [{ role: 'system', content: DESIGNER_PROMPT }, { role: 'user', content: JSON.stringify(context) }];
  let proposal; const validationErrors = [];
  for (let i = 0; i < 2; i++) {
    const result = await callStructuredModel(env, { messages, schema: createDesignProposalSchema(), schemaName: 'facade_design_proposals', maxTokens: 8192, signal: request.signal }, options.fetchImpl);
    attempts.push(result);
    let parsed, bound;
    try { parsed = parseModelJSON(result.content); bound = bindDesignProposal(parsed, data.scene); proposal = validateDesignProposal(bound, data.scene, { scope: data.scope }); break; }
    catch (error) {
      const reason = executorReason(error), diagnostics = invalidAlternativeDiagnostics(bound, data.scene, data.scope);
      validationErrors.push(reason);
      if (i === 1) {
        const failure = new DesignServiceError('design_validation', '模型两次提出的方案均未通过几何与对象保护检查，原方案未改变。执行器原因：' + reason + ' 请调整任务书后重试。', 422);
        failure.validationErrors = validationErrors;
        throw failure;
      }
      const previous = typeof result.content === 'string' ? result.content : JSON.stringify(result.content);
      messages.push({ role: 'assistant', content: previous.slice(0, 100000) }, { role: 'user', content: `本地执行器拒绝了提案，请修复后重新输出完整三方案。错误：${reason}。逐方案诊断（proposedBounds为你提交后的实际窗洞边界，不是原始值）：${JSON.stringify(diagnostics)}。回看原始layoutGuidance，将可编辑窗放回其suggestedRegion内，锁定窗必须保持不变。不要改变输入scene、scope或约束。operations只能输出windowId、field、to；诊断里的from/expectedFrom为系统绑定值，禁止复制到输出操作中。` });
    }
  }
  const run = await runRecord(requestId, 'designer', modelConfiguration(env), startedAt, attempts, context, proposal);
  return jsonResponse({ proposal, run });
}

async function critique(request, env, input, requestId, options) {
  const data = critiqueInput(input), startedAt = new Date().toISOString(), ids = data.proposal.alternatives.map(x => x.id), modelEnv = criticEnvironment(env);
  const result = await callStructuredModel(modelEnv, { messages: [{ role: 'system', content: CRITIC_PROMPT }, { role: 'user', content: JSON.stringify(data) }], schema: createCritiqueSchema(ids), schemaName: 'facade_design_critique', maxTokens: 2048, signal: request.signal }, options.fetchImpl);
  let critique;
  try { critique = validateModelCritique(parseModelJSON(result.content), ids); }
  catch (error) {
    const reason = executorReason(error), failure = new DesignServiceError('critique_validation', '模型评议格式未通过检查。执行器原因：' + reason + ' 已生成的方案与实际计算结果仍然可用。', 422);
    failure.validationErrors = [reason]; throw failure;
  }
  const run = await runRecord(requestId, 'critic', modelConfiguration(modelEnv), startedAt, [result], data, critique);
  return jsonResponse({ critique, run });
}

/** Auth belongs to gateway-worker or the private Site boundary, never to client-controlled data. */
export async function handleDesignRequest(request, env = {}, ctx = {}, options = {}) {
  const requestId = `design-${crypto.randomUUID()}`;
  try {
    const path = new URL(request.url).pathname;
    if (path === '/api/design/status') {
      if (request.method !== 'GET') return jsonResponse({ error: { code: 'method', message: '此接口只接受 GET。', requestId } }, 405, { Allow: 'GET' });
      const config = modelConfiguration(env);
      return jsonResponse({ ...config, criticModel: modelConfiguration(criticEnvironment(env)).model, status: config.configured ? 'configured' : 'unconfigured', capabilities: CAPABILITIES,
        message: config.configured ? '服务端已配置模型。一次真实生成完成后会记录模型来源与用量。' : '尚未连接设计模型；几何编辑与计算仍然可用。' });
    }
    if (!['/api/design/generate', '/api/design/critique'].includes(path)) return jsonResponse({ error: { code: 'not_found', message: '接口不存在。', requestId } }, 404);
    if (request.method !== 'POST') return jsonResponse({ error: { code: 'method', message: '此接口只接受 POST。', requestId } }, 405, { Allow: 'POST' });
    if (!modelConfiguration(env).configured) throw new DesignServiceError('model_unconfigured', '尚未连接设计模型。请在服务端配置模型连接后再生成。', 503);
    const input = await readRequestJSON(request);
    return path.endsWith('/generate') ? await generate(request, env, input, requestId, options) : await critique(request, env, input, requestId, options);
  } catch (error) {
    const known = error instanceof DesignServiceError, invalid = error instanceof TypeError || error instanceof RangeError;
    return jsonResponse({ error: { code: known ? error.code : invalid ? 'invalid_input' : 'internal_error',
      message: known || invalid ? String(error.message).slice(0, 700) : '设计服务暂时不可用，原方案未改变。', requestId,
      ...(known && Array.isArray(error.validationErrors) ? { validationErrors: error.validationErrors.slice(0, 2) } : {}) } }, known ? error.status : invalid ? 400 : 500);
  }
}
