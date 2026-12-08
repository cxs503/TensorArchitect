/** Exact-route policies for the isolated browser DWG converter. */
export const ASSET_CSP_POLICIES = Object.freeze({
  '/native-dwg.html': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  '/native-dwg-worker.js': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; object-src 'none'",
});

// The asset binding and the outer authenticated Worker use the same policy.
// The Worker builds its own response headers, including conditional responses.
export const CLOUDFLARE_ASSET_HEADERS = Object.entries(ASSET_CSP_POLICIES)
  .map(([route, policy]) => route + '\n  Content-Security-Policy: ' + policy + '\n')
  .join('\n');
