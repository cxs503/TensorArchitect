import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {validateCompiledPublicAgentAdmission} from '../scripts/validate-cloudflare-worker.mjs';

test('the actual bundled Cloudflare frontend preserves public operation preflight and atomic Agent admission',async()=>{
  // This is the production Cloudflare frontend entry, bundled with the same
  // browser/es2022 target. No source handler is substituted for worker.fetch.
  const compiled=await build({stdin:{contents:"import {createCloudflareWorker} from './cloudflare-worker.js'; export default createCloudflareWorker({staticAssets:{},remoteWorldAssets:{}});",resolveDir:new URL('../server/',import.meta.url).pathname,sourcefile:'compiled-public-agent-entry.js',loader:'js'},bundle:true,format:'esm',platform:'browser',target:'es2022',write:false,legalComments:'none'});
  const frontend=(await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'))).default;
  const originalFetch=globalThis.fetch;globalThis.fetch=()=>{throw new Error('Compiled public admission validation must not use an external network');};
  try {
    const result=await validateCompiledPublicAgentAdmission(frontend);
    assert.equal(result.status,'passed');assert.equal(result.knownUnreadyRequests,12);assert.equal(result.paidReplayPreserved,true);
    assert.equal(result.atomicQuota.compute,4);assert.equal(result.atomicQuota.storage,6*1024*1024);assert.equal(result.taskCount,2);
    assert.equal(result.modelCalls,0);assert.equal(result.moduleExecutions,0);
  } finally {globalThis.fetch=originalFetch;}
});
