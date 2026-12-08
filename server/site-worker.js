/** Same-origin Site entry point. Model credentials never enter a browser asset. */
import {handleProjectRequest} from './project-service.js';
import {handleProductionWorkspaceRequest} from './production-workspace-service.js';
import {createMissionSiteProxy} from './mission-site-proxy.js';
const API_PATHS = new Map([
  ['/api/design/status', 'GET'],
  ['/api/design/generate', 'POST'],
  ['/api/design/critique', 'POST'],
  ['/api/building/status', 'GET'],
  ['/api/building/generate', 'POST'],
  ['/api/bim/status','GET'], ['/api/bim/agent','POST'], ['/api/bim/preview','POST'],
  ['/api/sketch/status', 'GET'], ['/api/sketch/recognize', 'POST'],
  ['/api/photo-reconstruction/status', 'GET'], ['/api/photo-reconstruction/recognize', 'POST'],
]);
const BODY_LIMIT = 256 * 1024;
const RESPONSE_LIMIT = 512 * 1024;
// Three executed building candidates include object-level geometry and checks.
// Keep the smaller facade budget; all responses remain stream-bounded.
const BUILDING_RESPONSE_LIMIT = 2 * 1024 * 1024;
const SKETCH_REQUEST_LIMIT = 2 * 1024 * 1024;
const SKETCH_RESPONSE_LIMIT = 2 * 1024 * 1024;
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});

async function boundedBytes(body, limit, signal) {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks = []; let length = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    if (signal?.aborted) { abort(); throw new Error('request-aborted'); }
    for (;;) {
      const { done, value } = await reader.read();
      if (signal?.aborted) throw new Error('request-aborted');
      if (done) break;
      length += value.byteLength;
      if (length > limit) { await reader.cancel(); throw new Error('body-limit'); }
      chunks.push(value);
    }
  } finally { signal?.removeEventListener('abort', abort); reader.releaseLock(); }
  const output = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output;
}

function gatewayConfig(env) {
  // This is a server-side capability, never a browser-supplied URL or header.
  // Direct Cloudflare deployments can keep inference inside the private Worker.
  if (env.DESIGN_GATEWAY && typeof env.DESIGN_GATEWAY.fetch === 'function') {
    return { origin: 'https://design-gateway.internal', service: env.DESIGN_GATEWAY };
  }
  if (!env.DESIGN_GATEWAY_URL || typeof env.DESIGN_GATEWAY_TOKEN !== 'string' || env.DESIGN_GATEWAY_TOKEN.length < 32) return null;
  try {
    const url = new URL(env.DESIGN_GATEWAY_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) return null;
    return { origin: url.origin, token: env.DESIGN_GATEWAY_TOKEN };
  } catch { return null; }
}

/** Serve only committed, hash-verified model assets declared by the build.
 * No browser-supplied destination or Site credential is forwarded to GitHub.
 */
export function createWorldAssetLookup(records, {fetchImpl=(...args)=>fetch(...args), timeoutMs=30000}={}) {
  return async (pathname, request) => {
    const record=Object.hasOwn(records,pathname)?records[pathname]:null;
    if(!record)return null;
    let url;
    try{url=new URL(record.url);}catch{return new Response('Invalid asset configuration',{status:503});}
    if(url.origin!=='https://raw.githubusercontent.com'||!/^\/cxs503\/TensorArchitect\/[a-f0-9]{40}\/examples\/world-buildings\/[a-z0-9-]+\/[a-z0-9.-]+$/.test(url.pathname)
      ||url.username||url.password||url.search||url.hash||!Number.isSafeInteger(record.bytes)||record.bytes<=0||record.bytes>64*1024*1024
      ||!/^[a-f0-9]{64}$/.test(record.sha256)||!['application/octet-stream','application/gzip','application/json','image/jpeg','image/png'].includes(record.mime)
      ||(record.download&&!/^[a-z0-9.-]+$/.test(record.download)))return new Response('Invalid asset configuration',{status:503});
    const headers={'content-type':record.mime,'cache-control':'public, max-age=3600',
      'etag':'"'+record.sha256+'"','x-content-type-options':'nosniff'};
    if(record.download)headers['content-disposition']='attachment; filename="'+record.download+'"';
    if(request.headers.get('if-none-match')===headers.etag)return new Response(null,{status:304,headers});
    if(request.method==='HEAD')return new Response(null,{headers:{...headers,'content-length':String(record.bytes)}});
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
    try{
      const response=await fetchImpl(url.href,{method:'GET',redirect:'manual',signal:controller.signal});
      if(response.status!==200)throw new Error('asset-status');
      const bytes=await boundedBytes(response.body,record.bytes);
      if(bytes.byteLength!==record.bytes)throw new Error('asset-length');
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      if(hash!==record.sha256)throw new Error('asset-integrity');
      return new Response(bytes,{headers:{...headers,'content-length':String(bytes.byteLength)}});
    }catch{return new Response('Model asset temporarily unavailable',{status:502,headers:{'content-type':'text/plain; charset=utf-8','cache-control':'no-store'}});}
    finally{clearTimeout(timer);}
  };
}

/** assetLookup returns a Response or null. Hosting controls the Site's audience. */
export function createSiteWorker(assetLookup, { fetchImpl = (...args) => fetch(...args), timeoutMs = 150000 } = {}) {
  const missionProxy=createMissionSiteProxy({fetchImpl,timeoutMs:Math.min(timeoutMs,30000)});
  return {
    async fetch(request, env = {}, ctx = {}) {
      const url = new URL(request.url);
      if (url.pathname === '/api/missions' || url.pathname.startsWith('/api/missions/')
        || url.pathname === '/api/agent' || url.pathname.startsWith('/api/agent/')) return missionProxy(request,env);
      if (url.pathname === '/api/cde' || url.pathname.startsWith('/api/cde/')) { const {handleCdeRequest}=await import('./cde-service.js'); return handleCdeRequest(request,env); }
      if (url.pathname === '/api/projects' || url.pathname.startsWith('/api/projects/')) return handleProjectRequest(request, env);
      if (url.pathname === '/api/production-workspaces' || url.pathname.startsWith('/api/production-workspaces/')) return handleProductionWorkspaceRequest(request, env);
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
      try { body = method === 'POST' ? await boundedBytes(request.body, url.pathname.startsWith('/api/photo-reconstruction/') ? 4*1024*1024 : url.pathname.startsWith('/api/sketch/') ? SKETCH_REQUEST_LIMIT : url.pathname.startsWith('/api/bim/')?4*1024*1024:BODY_LIMIT) : undefined; }
      catch { return json({ error: { code: 'INPUT_TOO_LARGE', message: '任务书或模型超过本次设计的大小限制。' } }, 413); }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const abort = () => controller.abort();
      request.signal.addEventListener('abort', abort, { once: true });
      if (request.signal.aborted) controller.abort();
      let rejectAborted;
      const cancellation = new Promise((_, reject) => {
        rejectAborted = () => reject(new Error('request-aborted'));
        controller.signal.addEventListener('abort', rejectAborted, { once: true });
        if (controller.signal.aborted) rejectAborted();
      });
      try {
        const invocation = (async () => {
          if (controller.signal.aborted) throw new Error('request-aborted');
          const options = {
            // Older Worker compatibility dates reject redirect: 'error' before
            // sending a request. Manual mode keeps credentials on this origin.
            method, body, signal: controller.signal, redirect: 'manual',
            headers: { ...(config.service ? {} : { authorization: `Bearer ${config.token}` }), ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
          };
          const upstream = config.service
            ? await config.service.fetch(new Request(config.origin + url.pathname, options))
            : await fetchImpl(config.origin + url.pathname, options);
          if (upstream.status >= 300 && upstream.status < 400) throw new Error('upstream-redirect');
          if (!/^application\/json(?:\s*;|$)/i.test(upstream.headers.get('content-type') || '')) throw new Error('upstream-format');
          const response = await boundedBytes(upstream.body, url.pathname.startsWith('/api/sketch/') ? SKETCH_RESPONSE_LIMIT : url.pathname.startsWith('/api/bim/') ? 8*1024*1024 : url.pathname === '/api/building/generate' ? BUILDING_RESPONSE_LIMIT : RESPONSE_LIMIT, controller.signal);
          return new Response(response, { status: upstream.status, headers: {
            'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
          } });
        })();
        return await Promise.race([invocation, cancellation]);
      } catch {
        return json({ error: { code: controller.signal.aborted ? 'MODEL_TIMEOUT' : 'MODEL_UNAVAILABLE', message: controller.signal.aborted ? '模型请求已停止或超时。当前方案没有被更改，请稍后重试。' : '模型服务暂时不可用。当前方案没有被更改，请稍后重试。' } }, controller.signal.aborted ? 504 : 502);
      } finally {
        clearTimeout(timer); request.signal.removeEventListener('abort', abort);
        controller.signal.removeEventListener('abort', rejectAborted);
      }
    },
  };
}
