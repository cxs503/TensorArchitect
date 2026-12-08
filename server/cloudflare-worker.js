/** Direct Cloudflare entry. Private Access or public visitor identity gates every route. */
import {createSiteWorker, createWorldAssetLookup} from './site-worker.js';
import {createCloudflareAccessGate} from './cloudflare-auth.js';
import {createPublicVisitorGate, publicAccessEnabled} from './public-visitor-auth.js';
import {enforcePublicVisitorBudget} from './public-visitor-budget.js';
import {createAgentOperationPreflight} from './mission-site-proxy.js';
import {createCloudflareModelGateway} from './cloudflare-model.js';
import {consumeCdeJobs} from './cde-service.js';
import {ASSET_CSP_POLICIES} from './asset-security-headers.js';

/** The generated allowlist is the complete set of public application files.
 * ASSETS is an internal binding: do not forward browser credentials to it.
 */
export function createCloudflareAssetLookup(staticAssets, assetsBinding, worldLookup) {
  return async (pathname, request) => {
    const world = await worldLookup(pathname, request);
    if (world) return world;
    const key = pathname === '/' ? '/index.html' : pathname;
    if (!Object.hasOwn(staticAssets, key)) return null;
    if (!assetsBinding || typeof assetsBinding.fetch !== 'function') {
      return new Response('Static assets are unavailable', {status: 503, headers: {'cache-control': 'no-store'}});
    }
    const record = staticAssets[key];
    const headers = new Headers({
      'content-type': record.mime,
      'cache-control': 'private, no-cache',
      'etag': '"' + record.sha256 + '"',
      'x-content-type-options': 'nosniff',
    });
    if (Object.hasOwn(ASSET_CSP_POLICIES, key)) headers.set('content-security-policy', ASSET_CSP_POLICIES[key]);
    if (request.headers.get('if-none-match') === headers.get('etag')) {
      return new Response(null, {status: 304, headers});
    }
    const url = new URL(request.url);
    url.pathname = key;
    url.search = '';
    const asset = await assetsBinding.fetch(new Request(url, {method: request.method === 'HEAD' ? 'HEAD' : 'GET'}));
    // No asset-routing redirects or fallback HTML may replace an allowlisted file.
    if (asset.status !== 200) {
      return new Response('Static asset temporarily unavailable', {status: 502, headers: {'cache-control': 'no-store'}});
    }
    headers.set('content-length', String(record.bytes));
    return new Response(request.method === 'HEAD' ? null : asset.body, {headers});
  };
}

/** Mandatory identity handling is outside all routes, including downloads and 404s.
 * Access remains the default; public visitors require explicit deployment opt-in.
 * Deployment must also set assets.config.run_worker_first=true; otherwise the
 * platform can serve a matching static file before this gate executes.
 */
export function createCloudflareWorker({staticAssets, remoteWorldAssets}, {
  authOptions,
  publicAuthOptions,
  fetchImpl = (...args) => fetch(...args),
  timeoutMs = 150000,
} = {}) {
  const worldLookup = createWorldAssetLookup(remoteWorldAssets, {fetchImpl});
  const beforeAgentAdmission = createAgentOperationPreflight({fetchImpl, timeoutMs: Math.min(timeoutMs, 5000)});
  const worker = {
    async fetch(request, env = {}, ctx) {
      // The outer gate has replaced client-supplied identity before quota checks.
      const limited = await enforcePublicVisitorBudget(request, env, {beforeAgentAdmission});
      if (limited) return limited;
      const lookup = createCloudflareAssetLookup(staticAssets, env.ASSETS, worldLookup);
      const runtime = {...env, DESIGN_GATEWAY: env.DESIGN_GATEWAY ?? createCloudflareModelGateway(env, ctx)};
      return createSiteWorker(lookup, {fetchImpl, timeoutMs}).fetch(request, runtime, ctx);
    },
  };
  const gated = createCloudflareAccessGate(worker, authOptions);
  const publicGated = createPublicVisitorGate(worker, publicAuthOptions);
  return {
    fetch(request, env = {}, ctx) {
      return (publicAccessEnabled(env) ? publicGated : gated).fetch(request, env, ctx);
    },
    queue(batch, env) { return consumeCdeJobs(batch, env); },
  };
}
