import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createSiteWorker} from '../server/site-worker.js';
import {createCloudflareWorker} from '../server/cloudflare-worker.js';
import {missionOwnerScope,createAgentOperationPreflight} from '../server/mission-site-proxy.js';
import {openCdeD1} from './helpers/cde-storage.mjs';

const origin='https://architect.example',task='a_12345678-1234-1234-1234-123456789abc',moduleId='mod_'+'a'.repeat(32);
const privateToken='private-agent-service-token-'.repeat(2),publicToken='public-agent-service-token-'.repeat(2);
const env={MISSION_GATEWAY_URL:'https://missions.example',MISSION_GATEWAY_TOKEN:privateToken,MISSION_PUBLIC_GATEWAY_TOKEN:publicToken};
const headers={origin,'content-type':'application/json','oai-authenticated-user-id':'private-owner'};
const request=(path,method='GET',extra={})=>new Request(origin+path,{method,headers:{...headers,...extra},...(method==='POST'?{body:'{}'}:{})});
const reads=['/api/agent/status','/api/agent/tasks','/api/agent/modules','/api/agent/tools','/api/agent/tasks/'+task,'/api/agent/modules/'+moduleId];
const writes=['/api/agent/tasks','/api/agent/modules','/api/agent/tasks/'+task+'/continue','/api/agent/modules/'+moduleId+'/run','/api/agent/tools/scene.analyze'];
const formats=['json','svg','obj','blender','module','module-bundle','report'];

const operationStatus=(configured,overrides={})=>({apiVersion:1,runtime:{configured,runtime:'cloudflare-dynamic-worker'},operations:Object.fromEntries(['createGoal','submitModule','runModule','continueTask'].map(name=>[name,{configured,reasons:configured?[]:['模块隔离执行尚未连接。']}])),...overrides});

test('operation preflight uses only authenticated backend status and never browser flags or frontend loader bindings',async()=>{
  const visitor='public-visitor:'+'b'.repeat(64),calls=[];let configured=false;
  const preflight=createAgentOperationPreflight({fetchImpl:async(url,options)=>{calls.push({url,options});return Response.json(operationStatus(configured));}});
  const original=request('/api/agent/tasks?runtimeConfigured=true','POST',{'oai-authenticated-user-id':visitor,authorization:'Bearer browser-owned','x-mission-owner-scope':'site:private-owner',cookie:'session=forged','x-agent-runtime-configured':'true'});
  const denied=await preflight(original,{...env,AGENT_MODULE_LOADER:{load(){throw new Error('frontend binding is irrelevant');}},AGENT_RUNTIME_CONFIGURED:true});
  assert.equal(denied.status,503);const detail=await denied.json();assert.equal(detail.error.code,'agent_operation_unconfigured');assert.equal(detail.operation,'createGoal');
  assert.equal(calls[0].url,'https://missions.example/api/agent/status');assert.equal(calls[0].options.method,'GET');assert.equal(calls[0].options.body,undefined);
  assert.deepEqual(calls[0].options.headers,{authorization:'Bearer '+publicToken,'x-mission-owner-scope':await missionOwnerScope(visitor)});
  assert.equal(calls[0].options.redirect,'manual');assert.equal(await original.text(),'{}');
  configured=true;assert.equal(await preflight(request('/api/agent/tasks','POST',{'oai-authenticated-user-id':visitor}),env),null);
  assert.equal((await preflight(request('/api/agent/tasks','POST',{'oai-authenticated-user-id':visitor}),{...env,MISSION_PUBLIC_GATEWAY_TOKEN:undefined})).status,503);
  assert.equal(calls.length,2,'missing public credentials must not fall back to the private token');
});

test('operation preflight rejects missing/invalid readiness, redirects and bounded transport failures before dispatch',async()=>{
  const responses=[
    ()=>Response.json({configured:true}),
    ()=>Response.json({apiVersion:1,runtime:{configured:true,runtime:'cloudflare-dynamic-worker'}}),
    ()=>Response.json(operationStatus(true,{operations:{createGoal:{configured:'true',reasons:[]}}})),
    ()=>Response.json(operationStatus(true,{operations:{createGoal:{configured:true}}})),
    ()=>Response.json(operationStatus(true,{operations:{createGoal:{configured:false,reasons:[]}}})),
    ()=>Response.json(operationStatus(true,{operations:{createGoal:{configured:true,reasons:['模型尚未连接。']}}})),
    ()=>Response.json(operationStatus(true,{operations:{createGoal:{configured:false,reasons:[{}]}}})),
    ()=>Response.json(operationStatus(true,{apiVersion:2})),
    ()=>Response.json(operationStatus(true),{status:503}),
    ()=>new Response('{bad json',{headers:{'content-type':'application/json'}}),
    ()=>new Response('upstream failure',{headers:{'content-type':'text/html'}}),
    ()=>new Response(null,{status:307,headers:{location:'https://foreign.example/api/agent/status'}}),
  ];
  for(const response of responses){
    let calls=0;const preflight=createAgentOperationPreflight({fetchImpl:async()=>{calls++;return response();}});
    const result=await preflight(request('/api/agent/tasks','POST'),env);
    assert.equal(result.status,503);assert.equal((await result.json()).error.code,'agent_operation_status_unavailable');assert.equal(calls,1);
  }
  let sent;const hanging=createAgentOperationPreflight({timeoutMs:10});
  const result=await hanging(request('/api/agent/tasks','POST'),{...env,MISSION_GATEWAY:{fetch(value){sent=value;return new Promise(()=>{});}}});
  assert.equal(result.status,503);assert.equal(sent.method,'GET');assert.equal(sent.signal.aborted,true,'an unresponsive service binding cannot hold admission indefinitely');
});

test('operation readiness follows the canonical server route and model-free module operations remain independent',async()=>{
  const status=operationStatus(true,{configured:false});status.operations.createGoal={configured:false,reasons:['任务规划模型尚未连接。']};status.operations.continueTask={configured:false,reasons:['任务规划模型尚未连接。']};
  let calls=0;const preflight=createAgentOperationPreflight({fetchImpl:async()=>{calls++;return Response.json(status);}});
  for(const path of ['/api/agent/modules','/api/agent/modules/'+moduleId+'/run'])assert.equal(await preflight(request(path+'?operation=createGoal','POST'),env),null);
  for(const [path,operation] of [['/api/agent/tasks','createGoal'],['/api/agent/tasks/'+task+'/continue','continueTask']]){
    const result=await preflight(request(path+'?operation=submitModule','POST'),env);assert.equal(result.status,503);assert.equal((await result.json()).operation,operation);
  }
  assert.equal(calls,4);
  for(const path of ['/api/agent/%74asks','/api/agent/tasks/','/api/agent/tools/scene.analyze'])assert.equal((await preflight(request(path,'POST'),env)).status,503);
  assert.equal((await preflight(request('/api/agent/tasks'),env)).status,503);assert.equal(calls,4,'invalid operations never query or borrow a different readiness field');
});

test('Agent proxy forwards only explicit task/module/tool routes and preserves version queries',async()=>{
  const calls=[],worker=createSiteWorker(async()=>null,{fetchImpl:async(url,options)=>{calls.push({url,options});return Response.json({configured:true});}});
  for(const path of reads)assert.equal((await worker.fetch(request(path),env)).status,200,path);
  for(const path of writes)assert.equal((await worker.fetch(request(path,'POST'),env)).status,200,path);
  assert.deepEqual(calls.map(c=>c.options.method),[...reads.map(()=> 'GET'),...writes.map(()=> 'POST')]);
  for(const call of calls.slice(0,reads.length))assert.equal(call.options.body,undefined,'read-only route has no mutation payload');
  const query=`/api/agent/tasks/${task}?iteration=2&revision=14`;
  assert.equal((await worker.fetch(request(query),env)).status,200);
  assert.equal(calls.at(-1).url,'https://missions.example'+query);
  for(const call of calls){
    assert.equal(call.options.headers.authorization,'Bearer '+privateToken);
    assert.equal(call.options.headers['x-mission-owner-scope'],await missionOwnerScope('private-owner'));
    assert.equal(call.options.redirect,'manual');
  }
});

test('Agent downloads retain precise artifact formats, immutable provenance and sandbox headers',async()=>{
  const calls=[],worker=createSiteWorker(async()=>null,{fetchImpl:async(url,options)=>{
    calls.push({url,options});const format=new URL(url).pathname.split('/').at(-1);
    return new Response(format==='svg'?'<svg/>':'actual artifact',{headers:{'content-type':format==='svg'?'image/svg+xml':format==='json'||format==='report'||format==='module-bundle'?'application/json':'text/plain','content-disposition':`attachment; filename="${task}-v2.${format==='blender'?'py':format}"`,'x-agent-scene-sha256':'a'.repeat(64)}});
  }});
  for(const format of formats){
    const path=`/api/agent/tasks/${task}/artifacts/${format}?iteration=2&revision=14`,response=await worker.fetch(request(path),env);
    assert.equal(response.status,200,format);
    assert.match(response.headers.get('content-security-policy'),/sandbox; default-src 'none'/);
    assert.match(response.headers.get('content-disposition'),/^attachment; filename=/);
    assert.equal(response.headers.get('x-agent-scene-sha256'),'a'.repeat(64));
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    assert.equal(calls.at(-1).url,'https://missions.example'+path);
    assert.equal(calls.at(-1).options.method,'GET');
  }
});

test('Agent proxy rejects extra path shapes, encoded route aliases, unsupported methods and anonymous data reads',async()=>{
  let calls=0;const worker=createSiteWorker(async()=>null,{fetchImpl:async()=>{calls++;return Response.json({configured:true});}});
  const invalid=['/api/agent','/api/agent/','/api/agent/tasks/','/api/agent/tasks/not-a-task','/api/agent/tasks/'+task+'/control','/api/agent/tasks/'+task+'/artifacts','/api/agent/tasks/'+task+'/artifacts/html','/api/agent/tasks/'+task+'/continue/extra','/api/agent/modules/'+moduleId+'/run/extra','/api/agent/tools/scene.analyze/extra','/api/agent/%74asks','/api/agent/tasks/'+task+'%2fcontinue'];
  for(const path of invalid)assert.equal((await worker.fetch(request(path),env)).status,404,path);
  for(const path of reads.filter(path=>!['/api/agent/tasks','/api/agent/modules'].includes(path)))assert.equal((await worker.fetch(request(path,'POST'),env)).status,405,path);
  for(const path of writes.filter(path=>!['/api/agent/tasks','/api/agent/modules'].includes(path)))assert.equal((await worker.fetch(request(path),env)).status,405,path);
  for(const path of ['/api/agent/tasks','/api/agent/modules','/api/agent/tools',`/api/agent/tasks/${task}/artifacts/report`])assert.equal((await worker.fetch(new Request(origin+path),env)).status,401,path);
  assert.equal(calls,0);
  const status=await worker.fetch(new Request(origin+'/api/agent/status'),env);
  assert.equal(status.status,200);assert.equal(calls,1);
  assert.equal((await status.json()).limits.maxRequestBytes,1024*1024);
});

test('Agent proxy never forwards browser credentials or lends a public visitor the private service token',async()=>{
  const calls=[],visitor='public-visitor:'+'b'.repeat(64),worker=createSiteWorker(async()=>null,{fetchImpl:async(url,options)=>{calls.push({url,options});return Response.json({configured:true});}});
  const spoof={'oai-authenticated-user-id':visitor,authorization:'Bearer browser-owned','x-mission-owner-scope':'site:private-owner',cookie:'session=forged'};
  assert.equal((await worker.fetch(request('/api/agent/tasks','POST',spoof),env)).status,200);
  assert.equal(calls[0].options.headers.authorization,'Bearer '+publicToken);
  assert.equal(calls[0].options.headers['x-mission-owner-scope'],await missionOwnerScope(visitor));
  assert.equal(calls[0].options.headers.cookie,undefined);assert.equal(calls[0].options.headers['oai-authenticated-user-id'],undefined);
  assert.equal((await worker.fetch(request('/api/agent/tasks','POST',spoof),{...env,MISSION_PUBLIC_GATEWAY_TOKEN:undefined})).status,503);
  assert.equal((await worker.fetch(request('/api/agent/status','GET',spoof),{...env,MISSION_PUBLIC_GATEWAY_TOKEN:undefined})).status,200);
  assert.equal((await worker.fetch(request('/api/agent/tasks','POST',{'oai-authenticated-user-id':'public-visitor:invalid'}),env)).status,401);
  assert.equal((await worker.fetch(request('/api/agent/tasks','POST',{origin:'https://other.example'}),env)).status,403);
  assert.equal((await worker.fetch(request('/api/agent/tasks','POST',{'sec-fetch-site':'cross-site'}),env)).status,403);
  assert.equal(calls.length,1);
});

test('Agent JSON requests and responses remain bounded and cannot redirect service credentials',async()=>{
  let calls=0,mode='json';const worker=createSiteWorker(async()=>null,{fetchImpl:async()=>{calls++;if(mode==='redirect')return new Response(null,{status:307,headers:{location:'https://foreign.example'}});if(mode==='html')return new Response('private stack',{headers:{'content-type':'text/html'}});return Response.json({configured:true});}});
  const oversized=new Request(origin+'/api/agent/tasks',{method:'POST',headers,body:'a'.repeat(1024*1024+1)});
  assert.equal((await worker.fetch(oversized,env)).status,413);
  assert.equal((await worker.fetch(request('/api/agent/tasks','POST',{'content-type':'text/plain'}),env)).status,415);
  assert.equal(calls,0);
  mode='redirect';const redirected=await worker.fetch(request('/api/agent/tasks'),env);assert.equal(redirected.status,502);assert.equal(redirected.headers.get('location'),null);
  mode='html';assert.equal((await worker.fetch(request(`/api/agent/tasks/${task}/artifacts/module`),env)).status,502);
  const serviceCalls=[],serviceWorker=createSiteWorker(async()=>null);
  assert.equal((await serviceWorker.fetch(request('/api/agent/tasks'),{...env,MISSION_GATEWAY:{async fetch(sent){serviceCalls.push(sent);return Response.json({tasks:[]});}}})).status,200);
  assert.equal(serviceCalls[0].headers.get('authorization'),'Bearer '+privateToken);
  assert.equal(serviceCalls[0].url,'https://mission-gateway.internal/api/agent/tasks');
});

test('actual public cookie gate supplies Agent identities and compute quota before proxying',async t=>{
  const DB=openCdeD1(':memory:',{migrate:false});DB.sqlite.exec(fs.readFileSync(new URL('../server/public-visitor-migrations.sql',import.meta.url),'utf8'));t.after(()=>DB.close());
  const calls=[],worker=createCloudflareWorker({staticAssets:{},remoteWorldAssets:{}}),runtime={DB,PUBLIC_ACCESS_ENABLED:true,PUBLIC_SESSION_SECRET:'agent-public-cookie-signing-secret-'.repeat(2),MISSION_PUBLIC_GATEWAY_TOKEN:publicToken,MISSION_GATEWAY_TOKEN:privateToken,MISSION_GATEWAY:{async fetch(sent){calls.push({path:new URL(sent.url).pathname,headers:Object.fromEntries(sent.headers),method:sent.method});return Response.json({...operationStatus(true),configured:true,tasks:[]});}}};
  const call=(path,{cookie,method='GET',originHeader=origin}={})=>worker.fetch(new Request(origin+path,{method,headers:{origin:originHeader,'cf-connecting-ip':'203.0.113.10',...(cookie?{cookie}:{}),'content-type':'application/json','oai-authenticated-user-id':'private-owner','x-mission-owner-scope':'site:private-owner',authorization:'Bearer attacker'},...(method==='POST'?{body:'{}'}:{})}),runtime);
  const cookieA=(await call('/api/agent/status')).headers.get('set-cookie').split(';')[0],cookieB=(await call('/api/agent/status')).headers.get('set-cookie').split(';')[0];
  assert.notEqual(calls[0].headers['x-mission-owner-scope'],calls[1].headers['x-mission-owner-scope']);
  const before=calls.length;
  assert.equal((await call('/api/agent/tasks',{method:'POST'})).status,401);
  assert.equal((await call('/api/agent/tasks',{method:'POST',cookie:cookieA,originHeader:'https://attacker.example'})).status,403);
  assert.equal(calls.length,before);
  assert.equal((await call('/api/agent/tasks',{method:'POST',cookie:cookieA})).status,200);
  assert.equal(calls.at(-1).headers['x-mission-owner-scope'],calls[0].headers['x-mission-owner-scope']);
  assert.equal(calls.at(-1).headers.authorization,'Bearer '+publicToken);
  assert.equal(calls.at(-1).headers.cookie,undefined);
  assert.equal((await call('/api/agent/tasks',{cookie:cookieB})).status,200);
  assert.equal(calls.at(-1).headers['x-mission-owner-scope'],calls[1].headers['x-mission-owner-scope']);
  assert.equal(DB.sqlite.prepare("SELECT amount FROM public_visitor_budget_usage WHERE bucket='compute:global'").get().amount,1);
});
