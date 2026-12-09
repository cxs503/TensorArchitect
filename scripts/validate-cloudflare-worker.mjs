/** Execute the actual compiled Worker using its selected deployment profile.
 * All credentials, DB responses and service calls are local test fixtures.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {openCdeD1} from '../tests/helpers/cde-storage.mjs';
import {createAgentStore} from '../server/agent-store.js';
import {checkWorkerStartup} from './worker-startup-check.mjs';

async function main() {
const directory = path.resolve(import.meta.dirname, '../build/cloudflare');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'deployment-manifest.json'), 'utf8'));
assert.equal(manifest.format, 'tensorarchitect-cloudflare-deployment');
assert.equal(manifest.version, 1);
assert.ok(['private', 'public'].includes(manifest.deploymentProfile));
const isPublic = manifest.deploymentProfile === 'public';
assert.equal(manifest.authentication.requiresAccess, !isPublic);
assert.equal(manifest.requiredMetadata.bindings.find(binding => binding.name === 'PUBLIC_ACCESS_ENABLED')?.text, String(isPublic));
assert.ok(manifest.requiredBindings.includes(isPublic ? 'MISSION_PUBLIC_GATEWAY_TOKEN' : 'MISSION_GATEWAY_TOKEN'));
assert.ok(!isPublic || !manifest.requiredBindings.some(name => name.startsWith('ACCESS_')));
assert.equal(manifest.worker.path, 'index.js');
assert.equal(manifest.requiredMetadata.assets.config.run_worker_first, true);
assert.equal(manifest.requiredMetadata.assets.config.html_handling, 'none');
assert.equal(manifest.requiredMetadata.assets.config.not_found_handling, 'none');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const workerBytes = fs.readFileSync(path.join(directory, 'index.js'));
assert.equal(hash(workerBytes), manifest.worker.sha256, 'Compiled Worker must match its deployment manifest');
assert.equal(workerBytes.byteLength, manifest.worker.bytes);
const startupReportPath=path.join(directory,'startup-validation.json');
fs.rmSync(startupReportPath,{force:true});
const actualWorkerStartup=await checkWorkerStartup({workerBytes,expectedSHA256:manifest.worker.sha256,compatibilityDate:manifest.requiredMetadata.compatibility_date,bindings:{PUBLIC_ACCESS_ENABLED:String(isPublic)},expectedStatus:503,expectedErrorCode:isPublic?'PUBLIC_SESSION_UNCONFIGURED':'AUTH_UNCONFIGURED'});
const records = new Map(manifest.assets.map(asset => [asset.route, asset]));
assert.equal(records.size, manifest.assets.length, 'Static routes must be unique');
for (const record of records.values()) {
  assert.ok(record.route.startsWith('/') && !record.route.split('/').some(segment => segment === '..' || segment.startsWith('.')));
  assert.equal(record.path, 'assets' + record.route);
}

const pair = await crypto.subtle.generateKey({name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1])}, true, ['sign', 'verify']);
const jwk = {...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'local-compiled-fixture', use: 'sig', alg: 'RS256'};
const issuer = 'https://compiled-fixture.cloudflareaccess.com';
const origin = 'https://compiled-fixture.example.workers.dev';
const env = {
  ACCESS_TEAM_DOMAIN: issuer, ACCESS_AUD: 'a'.repeat(64), ACCESS_ALLOWED_EMAIL: 'owner@example.com',
  DESIGN_PROVIDER: 'cloudflare', DESIGN_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  PUBLIC_ACCESS_ENABLED: String(isPublic), PUBLIC_SESSION_SECRET: randomBytes(48).toString('base64url'),
  MISSION_PUBLIC_GATEWAY_TOKEN: randomBytes(48).toString('base64url'),
  MISSION_GATEWAY_TOKEN: randomBytes(48).toString('base64url'),
};
if (isPublic) for (const name of ['ACCESS_TEAM_DOMAIN', 'ACCESS_AUD', 'ACCESS_ALLOWED_EMAIL']) delete env[name];
let assetFetches = 0, d1Queries = 0, jwksFetches = 0, modelCalls = 0, missionCalls = 0;
const observedOwners = [];
env.AI = {run: async () => { modelCalls++; throw new Error('A status smoke test must not invoke inference'); }};
env.ASSETS = {
  fetch: async request => {
    assetFetches++;
    const url = new URL(request.url), record = records.get(url.pathname);
    assert.equal(url.origin, origin);
    assert.equal(url.search, '');
    assert.ok(record, 'Only allowlisted assets may reach the binding');
    assert.deepEqual([...request.headers], [], 'Browser credentials must not reach the asset binding');
    return new Response(request.method === 'HEAD' ? null : fs.readFileSync(path.join(directory, record.path)));
  },
};
env.DB = {
  prepare: sql => {
    assert.match(sql, /^SELECT p\.id FROM building_projects p LEFT JOIN building_project_revisions r /);
    return {bind: owner => ({all: async () => {
      d1Queries++;
      assert.match(owner, isPublic ? /^public-visitor:[a-f0-9]{64}$/ : /^cf-access:[a-f0-9]{64}$/);
      observedOwners.push(owner);
      return {results: []};
    }})};
  },
  batch: async () => { throw new Error('A status smoke test must not mutate project data'); },
};
env.MISSION_GATEWAY = {fetch: async request => {
  missionCalls++;
  assert.equal(new URL(request.url).pathname, '/api/missions/status');
  assert.equal(request.method, 'GET');
  assert.equal(request.headers.get('authorization'), 'Bearer ' + (isPublic ? env.MISSION_PUBLIC_GATEWAY_TOKEN : env.MISSION_GATEWAY_TOKEN));
  assert.match(request.headers.get('x-mission-owner-scope'), isPublic ? /^public:[a-f0-9]{64}$/ : /^site:[a-f0-9]{64}$/);
  assert.equal(request.headers.get('cookie'), null);
  assert.equal(request.headers.get('cf-access-jwt-assertion'), null);
  return Response.json({configured: true, capabilities: {}, limits: {maxRequestBytes: 2 * 1024 * 1024}});
}};

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  assert.equal(url, issuer + '/cdn-cgi/access/certs', 'Smoke test must not make external network requests');
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'manual');
  assert.deepEqual(options.headers, {accept: 'application/json'});
  jwksFetches++;
  return Response.json({keys: [jwk]});
};

try {
  const worker = (await import(pathToFileURL(path.join(directory, 'index.js')).href)).default;
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const signed = encode({alg: 'RS256', typ: 'JWT', kid: jwk.kid}) + '.' + encode({
    iss: issuer, aud: [env.ACCESS_AUD], type: 'app', sub: 'fixture-owner', email: env.ACCESS_ALLOWED_EMAIL,
    iat: now - 5, exp: now + 600,
  });
  const token = signed + '.' + Buffer.from(await crypto.subtle.sign({name: 'RSASSA-PKCS1-v1_5'}, pair.privateKey, new TextEncoder().encode(signed))).toString('base64url');
  let headers = {'cf-access-jwt-assertion': token, authorization: 'Bearer fixture-browser-value', cookie: 'fixture=value'};
  let checks = 0;
  if (isPublic) {
    const head = await worker.fetch(new Request(origin + '/', {method: 'HEAD'}), env);
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('set-cookie'), null);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    checks++;
    const first = await worker.fetch(new Request(origin + '/', {headers: {'oai-authenticated-user-id': 'forged-private-owner'}}), env);
    assert.equal(first.status, 200);
    const issued = first.headers.get('set-cookie');
    assert.match(issued, /^__Host-tensorarchitect-visitor=/);
    for (const attribute of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Max-Age=2592000']) assert.ok(issued.includes(attribute));
    assert.ok(!/\bdomain=/i.test(issued));
    headers = {cookie: issued.split(';')[0], origin, 'cf-connecting-ip': '192.0.2.10',
      'oai-authenticated-user-id': 'forged-private-owner', 'cf-access-jwt-assertion': 'ignored-forged-token'};
    checks++;
    for (const route of ['/api/projects', '/api/missions', '/api/design/generate']) {
      const noCookie = await worker.fetch(new Request(origin + route, {method: 'POST', headers: {origin, 'content-type': 'application/json'}, body: '{}'}), env);
      assert.equal(noCookie.status, 401, route);
      const crossOrigin = await worker.fetch(new Request(origin + route, {method: 'POST', headers: {...headers, origin: 'https://foreign.invalid', 'content-type': 'application/json'}, body: '{}'}), env);
      assert.equal(crossOrigin.status, 403, route);
      checks += 2;
    }
    assert.equal(d1Queries, 0);
    assert.equal(missionCalls, 0);
    const unconfigured = await worker.fetch(new Request(origin + '/'), {...env, PUBLIC_SESSION_SECRET: undefined});
    assert.equal(unconfigured.status, 503);
    checks++;
  } else {
    for (const route of ['/', '/building.html', '/bim.html', '/api/projects/status', '/api/design/status', '/api/building/status', '/api/bim/status', '/api/cde/status']) {
      const response = await worker.fetch(new Request(origin + route, {headers: {'oai-authenticated-user-id': 'forged'}}), env);
      assert.equal(response.status, 401, route);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      checks++;
    }
    assert.equal(assetFetches, 0);
    assert.equal(d1Queries, 0);
  }
  for (const route of ['/', '/building.html', '/bim.html', '/world.html', '/app.js', '/core/building-project.js', '/vendor/web-ifc/web-ifc.wasm']) {
    const response = await worker.fetch(new Request(origin + route + '?fixture=ignored', {headers}), env);
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const record = records.get(route === '/' ? '/index.html' : route);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(bytes.byteLength, record.bytes, route);
    assert.equal(hash(bytes), record.sha256, route);
    assert.equal(response.headers.get('content-type'), record.mime);
    checks++;
  }
  for (const route of ['/api/projects/status', '/api/design/status', '/api/building/status', '/api/bim/status', '/api/missions/status']) {
    const response = await worker.fetch(new Request(origin + route, {headers}), env);
    assert.equal(response.status, 200, route);
    assert.equal((await response.json()).configured, true, route);
    checks++;
  }
  if (isPublic) {
    const repeated = await worker.fetch(new Request(origin + '/api/projects/status', {headers}), env);
    assert.equal(repeated.status, 200);
    assert.equal(observedOwners.at(-1), observedOwners[0], 'One signed browser session must keep the same namespace');
    const second = await worker.fetch(new Request(origin + '/api/projects/status'), env);
    assert.equal(second.status, 200);
    assert.notEqual(observedOwners.at(-1), observedOwners[0], 'A new browser must get a different namespace');
    const noPublicToken = await worker.fetch(new Request(origin + '/api/missions/status', {headers}), {...env, MISSION_PUBLIC_GATEWAY_TOKEN: undefined});
    assert.equal(noPublicToken.status, 200);
    assert.equal((await noPublicToken.json()).configured, false, 'Public mission routing must not fall back to the private token');
    checks += 3;
  }
  const privateSource = await worker.fetch(new Request(origin + '/server/index.js', {headers}), env);
  assert.equal(privateSource.status, 404);
  assert.equal((await privateSource.text()).includes('createCloudflareAccessGate'), false);
  checks++;
  assert.equal(jwksFetches, isPublic ? 0 : 1);
  assert.equal(d1Queries, isPublic ? 3 : 1);
  assert.equal(missionCalls, 1);
  assert.equal(modelCalls, 0);
  assert.equal(typeof worker.queue,'function');
  await worker.queue({messages:[]},env);
  checks++;
  const agentAdmission=isPublic?await validateCompiledPublicAgentAdmission(worker):{status:'not-applicable',reason:'private-profile'};
  checks+=agentAdmission.checks??0;
  fs.writeFileSync(startupReportPath,JSON.stringify({...actualWorkerStartup,deploymentProfile:manifest.deploymentProfile},null,2)+'\n');
  console.log(JSON.stringify({
    status: 'passed', profile: manifest.deploymentProfile, checks, workerSHA256: manifest.worker.sha256,
    assetFetches, jwksFetches, d1Queries, missionCalls, modelCalls,agentAdmission,actualWorkerStartup,
    scope: 'compiled-worker-local-identity-and-service-fixtures; production-access-missions-and-inference-not-executed',
  }));
} finally {
  globalThis.fetch = originalFetch;
}
}

/** The caller supplies the actual compiled frontend Worker. The release gate
 * imports it only after verifying its file hash against the deployment manifest.
 * A focused test supplies the same frontend entry bundled in memory. Backend
 * HTTP/auth/task code is real; only Cloudflare base classes and execution
 * bindings are fixtures. Every quota/task statement executes in native SQLite.
 */
export async function validateCompiledPublicAgentAdmission(frontend) {
  const backendBundle=await build({entryPoints:[new URL('../server/mission-worker.js',import.meta.url).pathname],bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',plugins:[{
    name:'compiled-gate-cloudflare-base-classes',setup(plugin){
      plugin.onResolve({filter:/^cloudflare:workers$/},()=>({path:'workers',namespace:'compiled-gate-runtime'}));
      plugin.onLoad({filter:/.*/,namespace:'compiled-gate-runtime'},()=>({contents:'export class WorkflowEntrypoint {} export class DurableObject {}',loader:'js'}));
    }
  }]});
  const backendWorker=(await import('data:text/javascript;base64,'+Buffer.from(backendBundle.outputFiles[0].text).toString('base64'))).default;
  const db=openCdeD1(':memory:',{migrate:false});
  for(const file of ['agent-migrations.sql','public-visitor-migrations.sql'])db.sqlite.exec(fs.readFileSync(new URL('../server/'+file,import.meta.url),'utf8'));
  const publicToken=randomBytes(48).toString('base64url'),privateToken=randomBytes(48).toString('base64url');
  const origin='https://compiled-agent-fixture.example.workers.dev',calls=[],starts=[];
  let checks=0,modelCalls=0,moduleExecutions=0,statusMode='normal';
  const loader={load(){moduleExecutions++;throw new Error('Admission must not execute a generated module');}};
  const backend={MISSION_DB:db,MISSION_SERVICE_TOKEN:privateToken,MISSION_PUBLIC_SERVICE_TOKEN:publicToken,
    AI:{async run(){modelCalls++;throw new Error('Admission must not call a planning model');}},
    AGENT_COORDINATOR:{getByName(name){return {async start(ref){starts.push({name,ref});return {scheduled:true};}};}}
  };
  const env={DB:db,PUBLIC_ACCESS_ENABLED:'true',PUBLIC_SESSION_SECRET:randomBytes(48).toString('base64url'),MISSION_PUBLIC_GATEWAY_TOKEN:publicToken,MISSION_GATEWAY_TOKEN:privateToken,
    MISSION_GATEWAY:{async fetch(request){
      const route=new URL(request.url).pathname;
      assert.equal(request.headers.get('authorization'),'Bearer '+publicToken);
      assert.match(request.headers.get('x-mission-owner-scope'),/^public:[a-f0-9]{64}$/);
      for(const name of ['cookie','cf-access-jwt-assertion','oai-authenticated-user-id'])assert.equal(request.headers.get(name),null);
      calls.push({route,method:request.method});
      const response=await backendWorker.fetch(request,backend);
      if(route==='/api/agent/status'&&statusMode!=='normal'){
        assert.equal(request.method,'GET');assert.equal(response.status,200);const status=await response.json();
        if(statusMode==='missing')delete status.operations;
        else for(const operation of ['createGoal','submitModule','runModule','continueTask'])status.operations[operation]={configured:'true',reasons:[]};
        return Response.json(status);
      }
      return response;
    }}
  };
  const call=(route,{cookie,body}={})=>frontend.fetch(new Request(origin+route,{method:body===undefined?'GET':'POST',headers:{origin,'cf-connecting-ip':'192.0.2.18',...(cookie?{cookie}:{}),'oai-authenticated-user-id':'forged-private-owner','x-mission-owner-scope':'site:forged-private-owner',authorization:'Bearer forged-browser-credential',...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
  const quota=()=>({
    reservations:db.sqlite.prepare('SELECT COUNT(*) n FROM public_visitor_budget_reservations').get().n,
    admissions:db.sqlite.prepare('SELECT COUNT(*) n FROM public_agent_request_admissions').get().n,
    compute:db.sqlite.prepare("SELECT COALESCE(SUM(amount),0) n FROM public_visitor_budget_usage WHERE bucket='compute:global'").get().n,
    storage:db.sqlite.prepare("SELECT amount FROM public_visitor_budget_usage WHERE period='all' AND bucket='storage:global'").get()?.amount??0,
  });
  const zero={reservations:0,admissions:0,compute:0,storage:0},reservation=3*1024*1024;
  try {
    const boot=await call('/api/agent/status');assert.equal(boot.status,200);
    const cookie=boot.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie);const initialStatus=await boot.json();
    assert.equal(initialStatus.operations.createGoal.configured,false);assert.equal(initialStatus.operations.executeBuiltinTool.configured,true);checks++;
    const durableRoutes=['/api/agent/tasks','/api/agent/modules','/api/agent/modules/mod_'+'a'.repeat(32)+'/run','/api/agent/tasks/a_12345678-1234-1234-1234-123456789abc/continue'];
    for(const mode of ['missing','malformed','normal']){
      statusMode=mode;
      for(const route of durableRoutes){
        const response=await call(route,{cookie,body:{idempotencyKey:'compiled-blocked-'+mode}});
        assert.equal(response.status,503,mode+' '+route);
        assert.equal((await response.json()).error.code,mode==='normal'?'agent_operation_unconfigured':'agent_operation_status_unavailable');
        assert.deepEqual(quota(),zero);assert.ok(calls.every(call=>call.method==='GET'));checks++;
      }
    }
    const scene={format:'tensorarchitect-agent-scene',version:1,name:'Compiled builtin fixture',units:'m',site:{boundary:[[0,0],[20,0],[20,20],[0,20]]},objects:[{id:'activity',name:'Activity',kind:'plaza',geometry:{type:'box',x:2,y:2,width:5,depth:5,height:.1},material:{color:'#a3b398'}}],assumptions:[]};
    const beforeBuiltin=calls.length,builtin=await call('/api/agent/tools/scene.analyze',{cookie,body:{input:{scene}}});
    assert.equal(builtin.status,200);const analysis=(await builtin.json()).result;assert.equal(analysis.executed,true);assert.equal(analysis.metrics.siteAreaM2,400);
    assert.equal(calls.length,beforeBuiltin+1,'builtin execution must not request operation preflight');
    assert.deepEqual(quota(),{reservations:1,admissions:0,compute:1,storage:0});checks++;

    backend.AGENT_MODULE_LOADER=loader;
    const goal={brief:'A real persisted goal through the compiled frontend',idempotencyKey:'compiled-paid-goal'};
    const concurrent=await Promise.all(Array.from({length:4},()=>call('/api/agent/tasks',{cookie,body:goal})));
    assert.equal(concurrent.filter(response=>response.status===202).length,1);assert.ok(concurrent.every(response=>[200,202].includes(response.status)));
    const taskIds=await Promise.all(concurrent.map(async response=>(await response.json()).task.id));assert.equal(new Set(taskIds).size,1);
    const taskId=taskIds[0];assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM agent_tasks').get().n,1);
    assert.deepEqual(quota(),{reservations:2,admissions:1,compute:2,storage:reservation});checks++;

    const store=createAgentStore(backend),owner=starts[0].ref.ownerScope;let task=await store.get(owner,taskId);
    // Establish a completed review fixture, without pretending to have run its
    // model. The continuation endpoint and its D1 version writes remain real.
    task.status='needs-review';task.stage='finished';task=await store.save(task);
    const feedback={feedback:'Check the next explicitly supplied condition',expectedRevision:task.revision,idempotencyKey:'compiled-paid-continuation'};
    assert.equal((await call('/api/agent/tasks/'+taskId+'/continue',{cookie,body:feedback})).status,202);checks++;
    delete backend.AGENT_MODULE_LOADER;
    const paid=quota(),priorStatusCalls=calls.filter(call=>call.route==='/api/agent/status').length,revision=(await store.get(owner,taskId)).revision;
    const replay=await call('/api/agent/tasks/'+taskId+'/continue',{cookie,body:feedback});assert.equal(replay.status,200);assert.equal((await replay.json()).task.revision,revision);
    assert.equal(calls.filter(call=>call.route==='/api/agent/status').length,priorStatusCalls);assert.deepEqual(quota(),paid);checks++;
    const changed=await call('/api/agent/tasks/'+taskId+'/continue',{cookie,body:{...feedback,feedback:'A different body cannot borrow this admission'}});
    assert.equal(changed.status,409);assert.equal((await changed.json()).error.code,'PUBLIC_IDEMPOTENCY_CONFLICT');assert.deepEqual(quota(),paid);checks++;

    backend.AGENT_MODULE_LOADER=loader;
    const beforeNewPosts=calls.filter(call=>call.method==='POST').length;
    const competing=await Promise.all(Array.from({length:3},(_,i)=>call('/api/agent/tasks',{cookie,body:{brief:'A distinct bounded new goal '+i,idempotencyKey:'compiled-storage-race-'+i}})));
    assert.equal(competing.filter(response=>response.status===202).length,1);assert.equal(competing.filter(response=>response.status===429).length,2);
    for(const response of competing.filter(response=>response.status===429))assert.equal((await response.json()).error.code,'PUBLIC_STORAGE_LIMIT');
    assert.equal(calls.filter(call=>call.method==='POST').length,beforeNewPosts+1,'only the atomic quota winner may reach the backend');
    assert.deepEqual(quota(),{reservations:4,admissions:3,compute:4,storage:2*reservation});assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM agent_tasks').get().n,2);checks++;
    const otherCookie=(await call('/api/agent/status')).headers.get('set-cookie')?.split(';')[0];assert.ok(otherCookie);assert.notEqual(otherCookie,cookie);
    assert.equal((await call('/api/agent/tasks/'+taskId,{cookie:otherCookie})).status,404);checks++;
    assert.equal(modelCalls,0);assert.equal(moduleExecutions,0);
    return {status:'passed',checks,frontend:'caller-supplied-compiled-worker',backend:'actual-mission-worker-bundle-with-local-base-classes',database:'native-sqlite-d1-adapter',knownUnreadyRequests:12,paidReplayPreserved:true,atomicQuota:quota(),taskCount:2,modelCalls,moduleExecutions};
  } finally {db.close();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
