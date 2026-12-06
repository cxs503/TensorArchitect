/** Same-origin Site entry point. Model credentials never enter a browser asset. */
const API_PATHS = new Map([
  ['/api/design/status', 'GET'],
  ['/api/design/generate', 'POST'],
  ['/api/design/critique', 'POST'],
  ['/api/building/status', 'GET'],
  ['/api/building/generate', 'POST'],
]);
const BODY_LIMIT = 256 * 1024;
const RESPONSE_LIMIT = 512 * 1024;
// Three executed building candidates include object-level geometry and checks.
// Keep the smaller facade budget; all responses remain stream-bounded.
const BUILDING_RESPONSE_LIMIT = 2 * 1024 * 1024;
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});

async function boundedBytes(body, limit) {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks = []; let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) { await reader.cancel(); throw new Error('body-limit'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const output = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output;
}

function gatewayConfig(env) {
  if (!env.DESIGN_GATEWAY_URL || typeof env.DESIGN_GATEWAY_TOKEN !== 'string' || env.DESIGN_GATEWAY_TOKEN.length < 32) return null;
  try {
    const url = new URL(env.DESIGN_GATEWAY_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) return null;
    return { origin: url.origin, token: env.DESIGN_GATEWAY_TOKEN };
  } catch { return null; }
}

/** assetLookup returns a Response or null. Hosting controls the Site's audience. */
export function createSiteWorker(assetLookup, { fetchImpl = (...args) => fetch(...args), timeoutMs = 150000 } = {}) {
  return {
    async fetch(request, env = {}) {
      const url = new URL(request.url);
      if (!url.pathname.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
        const asset = await assetLookup(url.pathname, request);
        if (!asset) return new Response('Not found', { status: 404 });
        if (request.method === 'HEAD') return new Response(null, { status: asset.status, headers: asset.headers });
        return asset;
      }
      const method = API_PATHS.get(url.pathname);
      if (!method) return json({ error: { code: 'NOT_FOUND', message: '未知设计接口。' } }, 404);
      if (request.method !== method) return json({ error: { code: 'METHOD_NOT_ALLOWED', message: '请求方法不支持。' } }, 405);

      // The published Site remains owner-private behind the Sites access gate.
      // Reject cross-origin browser requests even when a visitor is signed in.
      const origin = request.headers.get('origin');
      const fetchSite = request.headers.get('sec-fetch-site');
      if ((origin && origin !== url.origin) || fetchSite === 'cross-site') return json({ error: { code: 'ORIGIN_REJECTED', message: '请在本工作台内发起设计请求。' } }, 403);
      if (method === 'POST' && !origin && !request.headers.get('oai-authenticated-user-id')) return json({ error: { code: 'ORIGIN_REQUIRED', message: '请从工作台页面提交设计。' } }, 403);
      const config = gatewayConfig(env);
      if (!config) {
        const status = { configured: false, provider: null, model: null, message: '尚未连接模型服务。可以继续编辑、保存和导出建筑方案。' };
        return method === 'GET' ? json(status) : json({ error: { code: 'MODEL_UNCONFIGURED', message: status.message } }, 503);
      }
      if (method === 'POST' && !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) return json({ error: { code: 'JSON_REQUIRED', message: '设计请求必须使用 JSON。' } }, 415);
      let body;
      try { body = method === 'POST' ? await boundedBytes(request.body, BODY_LIMIT) : undefined; }
      catch { return json({ error: { code: 'INPUT_TOO_LARGE', message: '任务书或模型超过本次设计的大小限制。' } }, 413); }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const abort = () => controller.abort();
      request.signal.addEventListener('abort', abort, { once: true });
      try {
        const upstream = await fetchImpl(config.origin + url.pathname, {
          // Older Worker compatibility dates reject redirect: 'error' before
          // sending a request. Manual mode keeps credentials on this origin.
          method, body, signal: controller.signal, redirect: 'manual',
          headers: { authorization: `Bearer ${config.token}`, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
        });
        if (upstream.status >= 300 && upstream.status < 400) throw new Error('upstream-redirect');
        if (!/^application\/json(?:\s*;|$)/i.test(upstream.headers.get('content-type') || '')) throw new Error('upstream-format');
        const response = await boundedBytes(upstream.body, url.pathname === '/api/building/generate' ? BUILDING_RESPONSE_LIMIT : RESPONSE_LIMIT);
        return new Response(response, { status: upstream.status, headers: {
          'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        } });
      } catch {
        return json({ error: { code: controller.signal.aborted ? 'MODEL_TIMEOUT' : 'MODEL_UNAVAILABLE', message: controller.signal.aborted ? '模型请求已停止或超时。当前方案没有被更改，请稍后重试。' : '模型服务暂时不可用。当前方案没有被更改，请稍后重试。' } }, controller.signal.aborted ? 504 : 502);
      } finally {
        clearTimeout(timer); request.signal.removeEventListener('abort', abort);
      }
    },
  };
}
