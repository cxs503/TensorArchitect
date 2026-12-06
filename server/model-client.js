/** Server-only model transports. Credentials never enter browser/project data. */
export class DesignServiceError extends Error {
  constructor(code, message, status = 502) { super(message); this.name = 'DesignServiceError'; this.code = code; this.status = status; }
}

const MAX_PROVIDER_BYTES = 1024 * 1024;
const isText = x => typeof x === 'string' && x.trim().length > 0;
const modelName = x => isText(x) && x.length <= 160 && /^[A-Za-z0-9@/_.:-]+$/.test(x) ? x : null;
const safeId = x => typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,180}$/.test(x) ? x : null;
const LEGACY_FAST_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

/**
 * The legacy provider grammar cannot express all canonical scalar/array bounds.
 * Keep object fields, required keys and enums; local validation retains every
 * original bound. Property names such as appearance.pattern are not keywords.
 */
export function legacyStructuralSchema(schema) {
  const unsupported = new Set(['minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minItems', 'maxItems']);
  const transform = value => {
    if (Array.isArray(value)) return value.map(transform);
    if (!value || typeof value !== 'object') return value;
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      if (unsupported.has(key)) continue;
      if (['properties', '$defs', 'definitions', 'patternProperties'].includes(key)) result[key] = Object.fromEntries(Object.entries(item).map(([name, child]) => [name, transform(child)]));
      else result[key] = transform(item);
    }
    return result;
  };
  return transform(schema);
}

export function modelConfiguration(env = {}) {
  const provider = env.DESIGN_PROVIDER || (env.AI?.run ? 'cloudflare' : env.OPENAI_API_KEY ? 'openai' : null);
  const model = modelName(env.DESIGN_MODEL || (provider === 'openai' ? env.OPENAI_MODEL : env.CLOUDFLARE_MODEL || LEGACY_FAST_MODEL));
  const credentials = provider === 'cloudflare' ? typeof env.AI?.run === 'function' : provider === 'openai' ? isText(env.OPENAI_API_KEY) : false;
  return { configured: !!(credentials && model), provider: ['cloudflare', 'openai'].includes(provider) ? provider : null, model };
}

function tokenCount(value) { return Number.isSafeInteger(value) && value >= 0 && value <= 1e8 ? value : null; }
export function reportedUsage(value) {
  return {
    inputTokens: tokenCount(value?.input_tokens ?? value?.prompt_tokens),
    outputTokens: tokenCount(value?.output_tokens ?? value?.completion_tokens),
    totalTokens: tokenCount(value?.total_tokens)
  };
}
export function addUsage(records) {
  const keys = ['inputTokens', 'outputTokens', 'totalTokens'];
  return Object.fromEntries(keys.map(key => [key, records.every(r => r[key] !== null) ? records.reduce((n, r) => n + r[key], 0) : null]));
}

async function readJSON(response) {
  if (Number(response.headers.get('content-length')) > MAX_PROVIDER_BYTES) throw new DesignServiceError('provider_response_large', '模型响应过大，请缩小设计范围后重试。');
  if (!response.body) throw new DesignServiceError('provider_empty', '模型没有返回内容，请重试。');
  const reader = response.body.getReader(); const parts = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.length;
      if (size > MAX_PROVIDER_BYTES) { await reader.cancel(); throw new DesignServiceError('provider_response_large', '模型响应过大，请缩小设计范围后重试。'); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new DesignServiceError('provider_invalid_json', '模型服务返回了无效响应，请重试。'); }
}

function responseText(response) {
  const blocks = (response.output || []).flatMap(item => item?.content || []);
  if (blocks.some(item => item.type === 'refusal')) throw new DesignServiceError('model_refusal', '模型未能接受这次设计任务，请调整任务书后重试。', 422);
  if (response.status !== 'completed') throw new DesignServiceError('model_incomplete', '模型输出未完成，请简化任务或减少修改对象后重试。');
  return blocks.filter(item => item.type === 'output_text' && typeof item.text === 'string').map(item => item.text).join('');
}

function cloudflareContent(response) {
  if (response?.error || response?.success === false) throw new DesignServiceError('provider_error', '模型服务暂时不可用，请稍后重试。');
  const choice = response?.choices?.[0];
  if (choice?.finish_reason && !['stop', 'tool_calls'].includes(choice.finish_reason)) throw new DesignServiceError('model_incomplete', '模型输出未完成，请简化任务或减少修改对象后重试。');
  if (choice?.message?.refusal) throw new DesignServiceError('model_refusal', '模型未能接受这次设计任务，请调整任务书后重试。', 422);
  const value = response?.response ?? choice?.message?.content;
  if (typeof value === 'string' || (value && typeof value === 'object' && !Array.isArray(value))) return value;
  throw new DesignServiceError('provider_empty', '模型没有返回可用的设计内容，请重试。');
}

/** JSON parsing is not business-rule validation; the caller must validate against the scene. */
export function parseModelJSON(content) {
  if (content && typeof content === 'object' && !Array.isArray(content)) return content;
  if (typeof content !== 'string' || content.length > 200000) throw new TypeError('模型设计必须为有界 JSON 对象。');
  // No Markdown stripping or executable evaluation: a completion must be a JSON document.
  const result = JSON.parse(content);
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new TypeError('模型设计必须为 JSON 对象。');
  return result;
}

/** One provider request only. The orchestrator owns any bounded repair call. */
export async function callStructuredModel(env, { messages, schema, schemaName, maxTokens = 8192, signal, timeoutMs = 65000 }, fetchImpl = fetch) {
  const config = modelConfiguration(env);
  if (!config.configured) throw new DesignServiceError('model_unconfigured', '尚未连接设计模型。请在服务端配置模型连接后再生成。', 503);
  if (signal?.aborted) throw new DesignServiceError('request_cancelled', '设计请求已取消。', 499);
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const cancellation = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new DesignServiceError(timedOut ? 'model_timeout' : 'request_cancelled', timedOut ? '模型响应超时，原方案未改变。请稍后重试。' : '设计请求已取消。', timedOut ? 504 : 499)), { once: true }));
  const boundedTokens = Math.max(1024, Math.min(12000, Math.trunc(maxTokens)));
  try {
    const invocation = (async () => {
      if (config.provider === 'cloudflare') {
        const modernChat = config.model === '@cf/zai-org/glm-4.7-flash';
        const legacyFast = config.model === LEGACY_FAST_MODEL;
        const response = await env.AI.run(config.model, modernChat ? {
          messages, max_completion_tokens: boundedTokens,
          chat_template_kwargs: { enable_thinking: false },
          response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } }
        } : {
          messages, max_tokens: legacyFast ? Math.min(boundedTokens, 6000) : boundedTokens,
          ...(legacyFast ? { temperature: .3 } : {}),
          response_format: { type: 'json_schema', json_schema: legacyFast ? legacyStructuralSchema(schema) : schema }
        });
        return { ...config, content: cloudflareContent(response), requestId: safeId(response?.id ?? response?.request_id), usage: reportedUsage(response?.usage), model: modelName(response?.model) || config.model };
      }
      const response = await fetchImpl('https://api.openai.com/v1/responses', {
        // Older Worker compatibility dates do not accept redirect:"error".
        // Manual mode sends only this request; reject redirects below without following Location.
        method: 'POST', redirect: 'manual', signal: controller.signal,
        headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: config.model, input: messages, store: false, max_output_tokens: boundedTokens,
          text: { format: { type: 'json_schema', name: schemaName, schema, strict: true } } })
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        throw new DesignServiceError('provider_redirect', '模型服务返回了不支持的重定向，请检查服务端连接。请求已停止。', 502);
      }
      if (!response.ok) {
        // Provider bodies may contain sensitive context or account diagnostics. Do not return them.
        const status = response.status;
        const code = status === 429 ? 'provider_rate_limit' : status === 401 || status === 403 ? 'provider_auth' : 'provider_error';
        const message = status === 429 ? '模型服务额度或请求频率受限，请稍后重试或检查服务端账户。' : status === 401 || status === 403 ? '模型连接验证失败，请检查服务端凭据与模型权限。' : '模型服务暂时不可用，请稍后重试。';
        throw new DesignServiceError(code, message, status === 429 ? 429 : 502);
      }
      const body = await readJSON(response);
      return { ...config, content: responseText(body), requestId: safeId(body.id) || safeId(response.headers.get('x-request-id')), usage: reportedUsage(body.usage), model: modelName(body.model) || config.model };
    })();
    return await Promise.race([invocation, cancellation]);
  } catch (error) {
    if (error instanceof DesignServiceError) throw error;
    if (controller.signal.aborted) throw new DesignServiceError(timedOut ? 'model_timeout' : 'request_cancelled', timedOut ? '模型响应超时，原方案未改变。请稍后重试。' : '设计请求已取消。', timedOut ? 504 : 499);
    throw new DesignServiceError('provider_error', '模型服务暂时不可用，请稍后重试。');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
