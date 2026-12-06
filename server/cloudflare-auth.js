/**
 * Authentication boundary for direct Cloudflare deployments.
 *
 * Required string bindings: ACCESS_TEAM_DOMAIN (https://<team>.cloudflareaccess.com),
 * ACCESS_AUD (the Access application's AUD), ACCESS_ALLOWED_EMAIL (one owner).
 * ACCESS_OWNER_ID is an optional, deployment-controlled migration mapping to an
 * existing D1 owner. It must never come from a request or a JWT custom claim.
 *
 * Wrap the complete application, including static files, and configure Workers
 * Static Assets with run_worker_first: true. Access must also protect the public
 * hostname. Neither a client-supplied Sites header nor an Access email header is
 * an identity. Only the verified application JWT supplies an identity here.
 *
 * Cloudflare's token and key documentation:
 * https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
 * https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/
 */
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', {fatal: true});
const TOKEN_MAX_BYTES = 16 * 1024;
const JWKS_MAX_BYTES = 64 * 1024;
const CLOCK_SKEW_SECONDS = 30;
const RSA_ALGORITHM = {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'};

export class CloudflareAccessError extends Error {
  constructor(status, code, message) { super(message); this.name = 'CloudflareAccessError'; this.status = status; this.code = code; }
}
function reject(status, code, message) { throw new CloudflareAccessError(status, code, message); }
function invalidToken() { reject(401, 'AUTHENTICATION_REQUIRED', '登录凭证无效或已过期，请重新登录。'); }
function invalidConfiguration() { reject(503, 'AUTH_UNCONFIGURED', '站点身份验证尚未正确配置。'); }
function unavailable() { reject(503, 'AUTH_SERVICE_UNAVAILABLE', '身份验证暂时不可用，请稍后重试。'); }
function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@\u0000-\u001f\u007f]+@[^\s@\u0000-\u001f\u007f]+\.[^\s@\u0000-\u001f\u007f]+$/.test(value)) return null;
  return value.toLowerCase();
}
function configuration(env) {
  let issuer;
  try {
    const url = new URL(env.ACCESS_TEAM_DOMAIN);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash || !['', '/'].includes(url.pathname)
      || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(url.hostname)) invalidConfiguration();
    issuer = url.origin;
  } catch { invalidConfiguration(); }
  const audience = env.ACCESS_AUD, email = normalizeEmail(env.ACCESS_ALLOWED_EMAIL);
  if (typeof audience !== 'string' || !/^[a-f0-9]{64}$/.test(audience) || !email) invalidConfiguration();
  const ownerId = env.ACCESS_OWNER_ID;
  if (ownerId !== undefined && (typeof ownerId !== 'string' || !ownerId || ownerId.length > 512 || /[\u0000-\u001f\u007f]/.test(ownerId))) invalidConfiguration();
  return {issuer, audience, email, ownerId};
}
function decodeBase64URL(value) {
  if (typeof value !== 'string' || !value || !/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) invalidToken();
  let binary;
  try { binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)); }
  catch { invalidToken(); }
  // Reject non-canonical encodings, including non-zero trailing pad bits.
  if (btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_') !== value) invalidToken();
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
function parseJSONPart(value) {
  try { const parsed = JSON.parse(textDecoder.decode(decodeBase64URL(value))); if (!isObject(parsed)) invalidToken(); return parsed; }
  catch { invalidToken(); }
}
function parseToken(token, config, nowSeconds) {
  if (typeof token !== 'string' || !token || token.length > TOKEN_MAX_BYTES) invalidToken();
  const parts = token.split('.');
  if (parts.length !== 3) invalidToken();
  const header = parseJSONPart(parts[0]), claims = parseJSONPart(parts[1]), signature = decodeBase64URL(parts[2]);
  if (header.alg !== 'RS256' || (header.typ !== undefined && header.typ !== 'JWT')
    || typeof header.kid !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(header.kid)
    || header.crit !== undefined || header.b64 !== undefined || header.jku !== undefined || header.jwk !== undefined || header.x5u !== undefined
    || signature.length < 256 || signature.length > 1024) invalidToken();
  const audiences = typeof claims.aud === 'string' ? [claims.aud] : claims.aud;
  if (claims.iss !== config.issuer || claims.type !== 'app' || !Array.isArray(audiences) || !audiences.length || audiences.length > 32
    || audiences.some(audience => typeof audience !== 'string') || !audiences.includes(config.audience)
    || !Number.isSafeInteger(claims.exp) || !Number.isSafeInteger(claims.iat)
    || claims.exp <= nowSeconds - CLOCK_SKEW_SECONDS || claims.iat > nowSeconds + CLOCK_SKEW_SECONDS || claims.exp <= claims.iat
    || (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > nowSeconds + CLOCK_SKEW_SECONDS || claims.nbf >= claims.exp))
    || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 256 || /[\u0000-\u0020\u007f]/.test(claims.sub)
    || !normalizeEmail(claims.email)) invalidToken();
  return {header, claims, signature, signed: textEncoder.encode(parts[0] + '.' + parts[1])};
}
async function boundedJSON(response) {
  const declared = response.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > JWKS_MAX_BYTES)) unavailable();
  if (!response.body) unavailable();
  const reader = response.body.getReader();
  const chunks = []; let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > JWKS_MAX_BYTES) { await reader.cancel(); unavailable(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(textDecoder.decode(bytes)); } catch { unavailable(); }
}
async function importKeys(value) {
  if (!isObject(value) || !Array.isArray(value.keys) || !value.keys.length || value.keys.length > 16) unavailable();
  const keys = new Map();
  for (const jwk of value.keys) {
    if (!isObject(jwk) || jwk.kty !== 'RSA' || typeof jwk.kid !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(jwk.kid)
      || keys.has(jwk.kid) || (jwk.alg !== undefined && jwk.alg !== 'RS256') || (jwk.use !== undefined && jwk.use !== 'sig')
      || (jwk.key_ops !== undefined && (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes('verify') || jwk.key_ops.some(op => op !== 'verify')))
      || ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth'].some(field => Object.hasOwn(jwk, field))) unavailable();
    try {
      const modulus = decodeBase64URL(jwk.n), exponent = decodeBase64URL(jwk.e);
      if (modulus.length < 256 || modulus.length > 1024 || exponent.length > 8) unavailable();
      const key = await crypto.subtle.importKey('jwk', jwk, RSA_ALGORITHM, false, ['verify']);
      if (key.algorithm.modulusLength < 2048) unavailable();
      keys.set(jwk.kid, key);
    } catch { unavailable(); }
  }
  return keys;
}

/** Verify only identity-based Access application tokens, not service tokens. */
export function createCloudflareAccessVerifier({
  fetchImpl = (...args) => fetch(...args), now = () => Date.now(), timeoutMs = 5000,
  keyCacheMs = 5 * 60 * 1000, keyRefreshMs = 30000,
} = {}) {
  // Deployment configuration is fixed; keep at most four teams if reused by tests.
  const cache = new Map();
  async function signingKey(issuer, kid) {
    let entry = cache.get(issuer);
    if (!entry) {
      if (cache.size >= 4) cache.delete(cache.keys().next().value);
      entry = {keys: null, fetchedAt: -Infinity, attemptedAt: -Infinity, pending: null}; cache.set(issuer, entry);
    }
    const fresh = entry.keys && now() - entry.fetchedAt < keyCacheMs;
    if (fresh && entry.keys.has(kid)) return entry.keys.get(kid);
    if (!entry.pending) {
      // Unknown kids cannot force an unbounded stream of key fetches. A cached
      // key remains usable during this cooldown; stale/failed keys fail closed.
      if (now() - entry.attemptedAt < keyRefreshMs) {
        if (fresh) invalidToken();
        unavailable();
      }
      entry.attemptedAt = now();
      entry.pending = (async () => {
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const response = await fetchImpl(issuer + '/cdn-cgi/access/certs', {
            method: 'GET', redirect: 'manual', signal: controller.signal,
            headers: {accept: 'application/json'},
          });
          if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) unavailable();
          const keys = await importKeys(await boundedJSON(response));
          entry.keys = keys; entry.fetchedAt = now();
        } catch { unavailable(); }
        finally { clearTimeout(timer); }
      })();
    }
    const pending = entry.pending;
    try { await pending; } finally { if (entry.pending === pending) entry.pending = null; }
    const key = entry.keys.get(kid);
    if (!key) invalidToken();
    return key;
  }
  return async (request, env = {}) => {
    const config = configuration(env);
    const token = request.headers.get('cf-access-jwt-assertion');
    if (!token) reject(401, 'AUTHENTICATION_REQUIRED', '请先通过站点登录后再访问。');
    const parsed = parseToken(token, config, Math.floor(now() / 1000));
    const key = await signingKey(config.issuer, parsed.header.kid);
    let valid = false;
    try { valid = await crypto.subtle.verify(RSA_ALGORITHM, key, parsed.signature, parsed.signed); } catch { invalidToken(); }
    if (!valid) invalidToken();
    // Verify temporal claims again after the network/key lookup finishes.
    parseToken(token, config, Math.floor(now() / 1000));
    const email = normalizeEmail(parsed.claims.email);
    if (email !== config.email) reject(403, 'ACCESS_DENIED', '当前账户没有此工作台的访问权限。');
    let ownerId = config.ownerId;
    if (!ownerId) {
      const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', textEncoder.encode(config.issuer + '\0' + email)));
      ownerId = 'cf-access:' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    }
    return {ownerId, email, subject: parsed.claims.sub};
  };
}

function errorResponse(error) {
  return new Response(JSON.stringify({error: {code: error.code, message: error.message}}), {
    status: error.status,
    headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff'},
  });
}

/** The only adapter allowed to inject the internal Sites-compatible owner ID. */
export function createCloudflareAccessGate(worker, options = {}) {
  if (!worker || typeof worker.fetch !== 'function') throw new TypeError('An application Worker is required');
  const verify = createCloudflareAccessVerifier(options);
  return {
    async fetch(request, env = {}, context) {
      let identity;
      try { identity = await verify(request, env); }
      catch (error) {
        return errorResponse(error instanceof CloudflareAccessError ? error : new CloudflareAccessError(503, 'AUTH_SERVICE_UNAVAILABLE', '身份验证暂时不可用，请稍后重试。'));
      }
      const headers = new Headers(request.headers);
      for (const name of ['oai-authenticated-user-id', 'cf-access-jwt-assertion', 'cf-access-authenticated-user-email', 'cf-access-client-id', 'cf-access-client-secret', 'authorization', 'cookie']) headers.delete(name);
      headers.set('oai-authenticated-user-id', identity.ownerId);
      const response = await worker.fetch(new Request(request, {headers}), env, context);
      const outputHeaders = new Headers(response.headers);
      outputHeaders.set('cache-control', 'private, no-store');
      outputHeaders.set('x-content-type-options', 'nosniff');
      return new Response(response.body, {status: response.status, statusText: response.statusText, headers: outputHeaders});
    },
  };
}
