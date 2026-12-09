import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createAgentRuntimeCheck,AGENT_RUNTIME_CHECK_CACHE_MS} from '../server/agent-runtime-check.js';
import fixtureData from '../server/agent-runtime-check-fixture.json' with {type:'json'};
import {executeAgentModule} from '../server/agent-module-runtime.js';
import {createLocalAgentModuleExecutor} from '../scripts/agent-module-local-worker.mjs';
import {handleAgentRequest,agentServiceStatus} from '../server/agent-service.js';
import {createMissionSiteProxy} from '../server/mission-site-proxy.js';
import {createCloudflareWorker} from '../server/cloudflare-worker.js';

const token='private-runtime-check-service-token-'.repeat(2);
const publicToken='public-runtime-check-service-token-'.repeat(2);
const owner='site:'+'a'.repeat(64),visitor='public-visitor:'+'b'.repeat(64);
const mustNotTouch=()=>{throw new Error('The runtime check must not touch storage, a model or a task coordinator');};
const untouchedBindings=()=>({MISSION_DB:{prepare:mustNotTouch,batch:mustNotTouch},AI:{run:mustNotTouch},AGENT_COORDINATOR:{getByName:mustNotTouch},MISSION_COORDINATOR:{getByName:mustNotTouch},MISSION_BUCKET:{put:mustNotTouch,get:mustNotTouch}});
const apiRequest=(path='/api/agent/runtime-check',method='GET',headers={})=>new Request('https://missions.example'+path,{method,headers:{authorization:'Bearer '+token,'x-mission-owner-scope':owner,...headers},...(method==='POST'?{body:'{}'}:{})});

test('an absent or unusable binding cannot turn configuration into execution evidence',async()=>{
  let calls=0;const check=createAgentRuntimeCheck({executeModule:async()=>{calls++;throw new Error('not reachable');}});
  for(const env of [{},{AGENT_MODULE_LOADER:{load:true}}]){
    const result=await check.run({...env,...untouchedBindings()});
    assert.equal(result.status,'unconfigured');assert.equal(result.bindingConfigured,false);assert.equal(result.executed,false);
    assert.deepEqual(result.requiredBinding,{name:'AGENT_MODULE_LOADER',type:'worker_loader'});
    assert.deepEqual(result.executions,[]);assert.equal(result.persistenceAccessed,false);assert.equal(result.modelInvoked,false);
  }
  assert.equal(calls,0);
});

test('fixed runtime probe executes real workerd, explicit dependencies, empty bindings, blocked fetch and separate state',async()=>{
  let calls=0,time=1000;
  const localExecutor=createLocalAgentModuleExecutor({allowTrustedFixtures:true});
  const check=createAgentRuntimeCheck({now:()=>time,executeModule:async(module,options)=>{
    calls++;
    assert.ok(Object.isFrozen(module)&&Object.isFrozen(module.dependencies)&&module.dependencies.every(Object.isFrozen));
    assert.throws(()=>{module.dependencies[0].source='export const rectangleArea = () => 0;';},TypeError);
    // This is an explicitly local fixture execution, recorded as workerd-local.
    return executeAgentModule(module,{...options,env:{},localExecutor});
  }});
  const env={...untouchedBindings(),AGENT_MODULE_LOADER:{load:mustNotTouch}};
  assert.equal(check.verification(env).status,'not-run');
  const first=check.run(env),joined=check.run(env);
  assert.equal(check.verification(env).status,'running');
  const [actual,cached]=await Promise.all([first,joined]);
  assert.equal(actual.status,'passed');assert.equal(actual.runtime,'workerd-local');assert.equal(actual.executed,true);
  assert.equal(actual.checks.length,6);assert.ok(actual.checks.every(item=>item.passed));
  for(const receipt of actual.executions){
    assert.equal(receipt.codeHash,createHash('sha256').update(fixtureData.source).digest('hex'));
    assert.deepEqual(receipt.dependencies,fixtureData.dependencies.map(({specifier,source})=>({specifier,codeHash:createHash('sha256').update(source).digest('hex')})));
  }
  assert.deepEqual(actual.observations.map(item=>item.area),[42,56]);assert.deepEqual(actual.observations.map(item=>item.invocations),[1,1]);
  assert.equal(actual.cache.hit,false);assert.equal(cached.cache.hit,true);assert.equal(calls,2);
  assert.equal(check.verification(env).status,'passed');assert.equal((await check.run(env)).cache.hit,true);assert.equal(calls,2);
  time+=AGENT_RUNTIME_CHECK_CACHE_MS;
  assert.equal(check.verification(env).status,'expired');
  const rerun=await check.run(env);assert.equal(rerun.status,'passed');assert.equal(rerun.cache.hit,false);assert.equal(calls,4);
});

test('failed execution is retained, bounded, cached and never reported passed',async()=>{
  let calls=0;const check=createAgentRuntimeCheck({executeModule:async()=>{calls++;throw Object.assign(new Error('private diagnostic detail must not leak'),{code:'module_runtime_failed'});}});
  const env={AGENT_MODULE_LOADER:{load:mustNotTouch}};
  const result=await check.run(env);
  assert.equal(result.status,'failed');assert.equal(result.executed,false);assert.equal(result.error.code,'module_runtime_failed');
  assert.equal(JSON.stringify(result).includes('private diagnostic detail'),false);
  assert.equal((await check.run(env)).status,'failed');assert.equal(calls,1);
  assert.equal(check.verification({AGENT_MODULE_LOADER:{load:mustNotTouch}}).status,'not-run','one loader cannot borrow another loader\'s result');
});

test('a claimed execution with wrong outputs or leaked environment cannot pass the independent fixed checks',async()=>{
  const check=createAgentRuntimeCheck({executeModule:async()=>({output:{area:999,calls:2,environmentKeys:['TOKEN'],processEnvironmentKeys:[],globalFetchRejected:false},execution:{executed:true,network:'denied',dependencies:[{specifier:'deps/geometry.js'}]}})});
  const result=await check.run({AGENT_MODULE_LOADER:{load:mustNotTouch}});
  assert.equal(result.status,'failed');assert.ok(result.checks.some(item=>!item.passed));assert.equal(result.engineeringApproved,false);
});

test('service authenticates before probe, leaves normal status passive and never initializes storage',async()=>{
  let loads=0;const env={...untouchedBindings(),MISSION_SERVICE_TOKEN:token,MISSION_PUBLIC_SERVICE_TOKEN:publicToken,AGENT_MODULE_LOADER:{load(){loads++;throw new Error('Fixture load failure');}}};
  const untrusted=await handleAgentRequest(apiRequest('/api/agent/runtime-check','GET',{authorization:'Bearer forged'}),env);
  assert.equal(untrusted.status,401);assert.equal(loads,0);
  const badPublicScope=await handleAgentRequest(apiRequest('/api/agent/runtime-check','GET',{authorization:'Bearer '+publicToken}),env);
  assert.equal(badPublicScope.status,403);assert.equal(loads,0);
  assert.equal(agentServiceStatus(env).runtime.verification.status,'not-run');assert.equal(loads,0);
  for(const request of [apiRequest('/api/agent/runtime-check?source=evil'),apiRequest('/api/agent/runtime-check/'),apiRequest('/api/agent/runtime-check','POST')]){
    assert.ok([400,405].includes((await handleAgentRequest(request,env)).status));assert.equal(loads,0);
  }
  const response=await handleAgentRequest(apiRequest(),env);
  assert.equal(response.status,503);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal((await response.json()).status,'failed');assert.equal(loads,1);
  assert.equal(agentServiceStatus(env).runtime.verification.status,'failed');assert.equal(loads,1,'passive status never reruns the check');
});

test('proxy rejects anonymous, cross-origin, query, encoded and mutating probes before sending to the backend',async()=>{
  let sent=0;const proxy=createMissionSiteProxy({fetchImpl:async()=>{sent++;return Response.json({status:'passed'});}});
  const env={MISSION_GATEWAY_TOKEN:token,MISSION_PUBLIC_GATEWAY_TOKEN:publicToken,MISSION_GATEWAY_URL:'https://missions.example'};
  const request=(suffix='',headers={},method='GET')=>new Request('https://architect.example/api/agent/'+suffix,{method,headers:{origin:'https://architect.example','oai-authenticated-user-id':visitor,...headers}});
  const denied=[
    [new Request('https://architect.example/api/agent/runtime-check'),401],
    [request('runtime-check',{origin:'https://foreign.example'}),403],
    [request('runtime-check',{'sec-fetch-site':'cross-site'}),403],
    [request('runtime-check?source=export'),400],
    [request('runtime-check',{},'POST'),405],
    [request('%72untime-check'),404],
    [request('runtime-check/'),404],
  ];
  for(const [value,status] of denied)assert.equal((await proxy(value,env)).status,status);
  assert.equal(sent,0);
  const response=await proxy(request('runtime-check'),env);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(sent,1);
});

test('public probe retains signed visitor identity and never reserves a task or writes quota history',async()=>{
  let calls=0;const seen=[];
  const frontend=createCloudflareWorker({staticAssets:{},remoteWorldAssets:{}});
  const env={PUBLIC_ACCESS_ENABLED:true,PUBLIC_SESSION_SECRET:'runtime-probe-session-secret-'.repeat(2),MISSION_PUBLIC_GATEWAY_TOKEN:publicToken,
    DB:{prepare:mustNotTouch,batch:mustNotTouch},MISSION_GATEWAY:{async fetch(request){calls++;seen.push(request);return handleAgentRequest(request,{...untouchedBindings(),MISSION_PUBLIC_SERVICE_TOKEN:publicToken});}}};
  const response=await frontend.fetch(new Request('https://architect.example/api/agent/runtime-check',{headers:{origin:'https://architect.example','cf-connecting-ip':'203.0.113.10','oai-authenticated-user-id':'forged-owner',authorization:'Bearer forged','x-mission-owner-scope':owner}}),env);
  assert.equal(response.status,503);assert.equal((await response.json()).status,'unconfigured');assert.ok(response.headers.get('set-cookie'));
  assert.equal(calls,1);assert.match(seen[0].headers.get('x-mission-owner-scope'),/^public:[a-f0-9]{64}$/);
  assert.equal(seen[0].headers.get('authorization'),'Bearer '+publicToken);assert.equal(seen[0].headers.has('cookie'),false);
});
