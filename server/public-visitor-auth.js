/** Public access keeps each browser in its own signed, server-derived namespace.
 * The cookie is a bearer credential, never an existing Access or Sites identity.
 */
export const PUBLIC_VISITOR_COOKIE = '__Host-tensorarchitect-visitor';
export const PUBLIC_VISITOR_SESSION_SECONDS = 30 * 24 * 60 * 60;
const encoder = new TextEncoder();
const ID_PREFIX = 'public-visitor:';
const TOKEN_PATTERN = /^v1\.([a-f0-9]{64})\.([1-9][0-9]{8,10})\.([1-9][0-9]{8,10})\.([a-f0-9]{64})$/;
const SAFE_METHODS = new Set(['GET', 'HEAD']);
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const unhex = value => Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));

export function publicAccessEnabled(env = {}) {
  return env.PUBLIC_ACCESS_ENABLED === 'true' || env.PUBLIC_ACCESS_ENABLED === true;
}

function responseHeaders(original) {
  const headers = new Headers(original);
  // Never let a shared cache replay a visitor's credential or API response.
  headers.set('cache-control', 'private, no-store');
  headers.set('cdn-cache-control', 'no-store');
  headers.set('cloudflare-cdn-cache-control', 'no-store');
  headers.set('x-content-type-options', 'nosniff');
  const vary = headers.get('vary');
  if (!vary) headers.set('vary', 'Cookie');
  else if (vary !== '*' && !vary.split(',').some(value => value.trim().toLowerCase() === 'cookie')) headers.set('vary', vary + ', Cookie');
  return headers;
}
function errorResponse(request, status, code, message) {
  const headers = responseHeaders({'content-type': 'application/json; charset=utf-8'});
  return new Response(request.method === 'HEAD' ? null : JSON.stringify({error: {code, message}}), {status, headers});
}
function cookieValue(request) {
  const cookies = request.headers.get('cookie');
  if (!cookies || cookies.length > 8192) return null;
  let found = null;
  for (const part of cookies.split(';')) {
    const split = part.indexOf('=');
    if (split < 0 || part.slice(0, split).trim() !== PUBLIC_VISITOR_COOKIE) continue;
    // Conflicting cookies must not make identity depend on parser ordering.
    if (found !== null) return null;
    found = part.slice(split + 1).trim();
  }
  return found;
}
function internalHeaders(request, ownerId) {
  const headers = new Headers(request.headers);
  for (const name of [...headers.keys()]) {
    if (name.startsWith('oai-') || name.startsWith('cf-access-') || name.startsWith('x-mission-')
      || ['authorization', 'proxy-authorization', 'cookie', 'x-authenticated-user-id', 'x-user-id', 'x-owner-id'].includes(name)) headers.delete(name);
  }
  if (ownerId) headers.set('oai-authenticated-user-id', ownerId);
  return headers;
}
function isAPI(pathname) { return pathname === '/api' || pathname.startsWith('/api/'); }

/** All public routes pass this gate before the application sees identity headers.
 * GET can establish a session; writes require an already issued, valid cookie
 * and an explicit same-origin Origin. HEAD never creates a disposable identity.
 */
export function createPublicVisitorGate(worker, {now = () => Date.now()} = {}) {
  if (!worker || typeof worker.fetch !== 'function') throw new TypeError('An application Worker is required');
  let cachedSecret, cachedKey;
  function signingKey(secret) {
    if (secret !== cachedSecret) {
      cachedSecret = secret;
      cachedKey = crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify']);
    }
    return cachedKey;
  }
  const signedBytes = (origin, value) => encoder.encode(PUBLIC_VISITOR_COOKIE + '\n' + origin + '\n' + value);
  async function verify(value, origin, key, seconds) {
    const match = typeof value === 'string' && TOKEN_PATTERN.exec(value);
    if (!match) return null;
    const [, id, issuedText, expiresText, signature] = match;
    const issued = Number(issuedText), expires = Number(expiresText);
    if (!Number.isSafeInteger(issued) || !Number.isSafeInteger(expires) || issued > seconds + 30
      || expires <= seconds || expires - issued !== PUBLIC_VISITOR_SESSION_SECONDS) return null;
    const unsigned = value.slice(0, value.lastIndexOf('.'));
    return await crypto.subtle.verify('HMAC', key, unhex(signature), signedBytes(origin, unsigned)) ? ID_PREFIX + id : null;
  }
  async function issue(origin, key, seconds) {
    const id = hex(crypto.getRandomValues(new Uint8Array(32)));
    const unsigned = `v1.${id}.${seconds}.${seconds + PUBLIC_VISITOR_SESSION_SECONDS}`;
    const signature = hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, signedBytes(origin, unsigned))));
    const cookie = `${PUBLIC_VISITOR_COOKIE}=${unsigned}.${signature}; Path=/; Max-Age=${PUBLIC_VISITOR_SESSION_SECONDS}; Secure; HttpOnly; SameSite=Lax`;
    return {ownerId: ID_PREFIX + id, cookie};
  }
  return {
    async fetch(request, env = {}, context) {
      const url = new URL(request.url), safe = SAFE_METHODS.has(request.method);
      if (url.protocol !== 'https:') {
        if (safe && url.protocol === 'http:') {
          url.protocol = 'https:';
          return new Response(null, {status: 308, headers: responseHeaders({location: url.href})});
        }
        return errorResponse(request, 400, 'HTTPS_REQUIRED', '请通过 HTTPS 访问当前工作台。');
      }
      const origin = request.headers.get('origin'), fetchSite = request.headers.get('sec-fetch-site');
      if ((!safe && (origin !== url.origin || (fetchSite && fetchSite !== 'same-origin')))
        || (isAPI(url.pathname) && ((origin && origin !== url.origin) || fetchSite === 'cross-site' || fetchSite === 'same-site'))) {
        return errorResponse(request, 403, 'ORIGIN_REJECTED', '请在当前工作台内访问和保存设计。');
      }
      const secret = env.PUBLIC_SESSION_SECRET;
      const secretBytes = typeof secret === 'string' ? encoder.encode(secret).byteLength : 0;
      if (secretBytes < 32 || secretBytes > 512) return errorResponse(request, 503, 'PUBLIC_SESSION_UNCONFIGURED', '访客会话暂时不可用，请稍后重试。');
      let ownerId, issuedCookie;
      try {
        const key = await signingKey(secret), seconds = Math.floor(now() / 1000);
        ownerId = await verify(cookieValue(request), url.origin, key, seconds);
        if (!ownerId) {
          if (!safe || (request.method === 'HEAD' && isAPI(url.pathname))) return errorResponse(request, 401, 'VISITOR_SESSION_REQUIRED', '请先打开工作台建立访客会话，再提交或读取设计。');
          if (request.method === 'GET') {
            const issued = await issue(url.origin, key, seconds);
            ownerId = issued.ownerId; issuedCookie = issued.cookie;
          }
        }
      } catch {
        return errorResponse(request, 503, 'PUBLIC_SESSION_UNAVAILABLE', '访客会话暂时不可用，请稍后重试。');
      }
      const response = await worker.fetch(new Request(request, {headers: internalHeaders(request, ownerId)}), env, context);
      const headers = responseHeaders(response.headers);
      if (issuedCookie) headers.append('set-cookie', issuedCookie);
      return new Response(request.method === 'HEAD' ? null : response.body, {status: response.status, statusText: response.statusText, headers});
    },
  };
}
