import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {checkWorkerStartup} from '../scripts/worker-startup-check.mjs';

const probe=source=>{const workerBytes=Buffer.from(source);return {workerBytes,expectedSHA256:createHash('sha256').update(workerBytes).digest('hex'),compatibilityDate:'2026-12-07',expectedStatus:401,expectedErrorCode:'handler-random-allowed'};};
const handler=`import {DurableObject,WorkflowEntrypoint} from 'cloudflare:workers';
export class ProbeObject extends DurableObject {} export class ProbeWorkflow extends WorkflowEntrypoint {}
export default {fetch(){const id=crypto.randomUUID();return Response.json({error:{code:/^[a-f0-9-]{36}$/.test(id)?'handler-random-allowed':'invalid-id'}},{status:401});}};`;

test('real workerd loads native Cloudflare base classes and permits random IDs inside a request',async()=>{
 const result=await checkWorkerStartup(probe(handler));
 assert.equal(result.status,'passed');assert.equal(result.cloudflareBaseClasses,'native-unmodified');
 assert.equal(result.inheritedEnvironment,false);assert.equal(result.outboundNetwork,'denied');
 assert.deepEqual(result.response,{status:401,errorCode:'handler-random-allowed'});
 assert.match(result.runtime,/^workerd /);assert.match(result.runtimeSHA256,/^[a-f0-9]{64}$/);
});

test('real workerd rejects the production regression: random ID generation at module scope',async()=>{
 await assert.rejects(checkWorkerStartup(probe('const invalid = crypto.randomUUID();\n'+handler)),/Disallowed operation called within global scope/);
});

test('startup proof cannot be reused for changed compiled Worker bytes',async()=>{
 const options=probe(handler);options.expectedSHA256='0'.repeat(64);
 await assert.rejects(checkWorkerStartup(options),/SHA-256 differs from its manifest/);
});
