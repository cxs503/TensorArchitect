import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {createAgentStore} from '../server/agent-store.js';
import {createCloudflareWorker} from '../server/cloudflare-worker.js';
import {PUBLIC_AGENT_STORAGE_LIMITS} from '../server/public-visitor-budget.js';

// Bundle the real Worker entry. Only Cloudflare's base classes are replaced;
// fetch routing, authentication, service and actual SQLite reads remain real.
const bundle = await build({entryPoints: [new URL('../server/mission-worker.js', import.meta.url).pathname], bundle: true, write: false, format: 'esm', platform: 'neutral', target: 'es2022', plugins: [{
  name: 'cloudflare-base-classes-for-node', setup(plugin) {
    plugin.onResolve({filter: /^cloudflare:workers$/}, () => ({path: 'workers', namespace: 'test-runtime'}));
    plugin.onLoad({filter: /.*/, namespace: 'test-runtime'}, () => ({contents: 'export class WorkflowEntrypoint {} export class DurableObject {}', loader: 'js'}));
  }
}]});
const {default: worker, AgentTaskCoordinator} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const publicToken = 'worker-public-mission-token-12345678901234567890';
const privateToken = 'worker-private-mission-token-09876543210987654321';
const publicScope = 'public:' + 'b'.repeat(64);
// Route/admission fixtures declare execution availability; their coordinator
// only records dispatch, and no generated module is executed in these tests.
const admissionRuntime = {load() { throw new Error('HTTP admission must not execute a module'); }};
function request(path, {scope = publicScope, token = publicToken, method = 'GET', body = {}} = {}) {
  return new Request('https://missions.test' + path, {method, headers: {authorization: 'Bearer ' + token, 'x-mission-owner-scope': scope, 'content-type': 'application/json'}, ...(method === 'POST' ? {body: JSON.stringify(body)} : {})});
}

function publicAgentBoundary(t,{available=false}={}) {
  const db=openCdeD1(':memory:',{migrate:false});
  for(const file of ['agent-migrations.sql','public-visitor-migrations.sql'])db.sqlite.exec(fs.readFileSync(new URL('../server/'+file,import.meta.url),'utf8'));
  t.after(()=>db.close());
  const starts=[],calls=[],transport={before:null,after:null};let modelCalls=0;
  const backend={MISSION_DB:db,MISSION_SERVICE_TOKEN:privateToken,MISSION_PUBLIC_SERVICE_TOKEN:publicToken,
    ...(available?{AGENT_MODULE_LOADER:admissionRuntime}:{}),
    AI:{async run(){modelCalls++;throw new Error('HTTP admission must not call a model');}},
    AGENT_COORDINATOR:{getByName(name){return {async start(ref){starts.push({name,ref});return {scheduled:true};}};}}
  };
  const origin='https://architect.test',site=createCloudflareWorker({staticAssets:{},remoteWorldAssets:{}});
  const env={DB:db,PUBLIC_ACCESS_ENABLED:true,PUBLIC_SESSION_SECRET:'actual-public-runtime-admission-session-'.repeat(2),MISSION_GATEWAY_TOKEN:privateToken,MISSION_PUBLIC_GATEWAY_TOKEN:publicToken,
    MISSION_GATEWAY:{async fetch(sent){
      calls.push({path:new URL(sent.url).pathname,method:sent.method,headers:Object.fromEntries(sent.headers)});
      await transport.before?.(sent);const response=await worker.fetch(sent,backend);return (await transport.after?.(sent,response))??response;
    }}
  };
  const call=(path,{cookie,body,headers={}}={})=>site.fetch(new Request(origin+path,{method:body===undefined?'GET':'POST',headers:{origin,'cf-connecting-ip':'203.0.113.25',...(cookie?{cookie}:{}),...(body===undefined?{}:{'content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
  const quota=()=>({
    reservations:db.sqlite.prepare('SELECT COUNT(*) n FROM public_visitor_budget_reservations').get().n,
    admissions:db.sqlite.prepare('SELECT COUNT(*) n FROM public_agent_request_admissions').get().n,
    compute:db.sqlite.prepare("SELECT COALESCE(SUM(amount),0) n FROM public_visitor_budget_usage WHERE bucket='compute:global'").get().n,
    storage:db.sqlite.prepare("SELECT amount FROM public_visitor_budget_usage WHERE period='all' AND bucket='storage:global'").get()?.amount??0
  });
  return {db,backend,env,calls,starts,transport,call,quota,get modelCalls(){return modelCalls;}};
}

test('unavailable real Agent backend rejects goal/module/run/continue before public reservation but executes builtin tools',async t=>{
  const f=publicAgentBoundary(t),bootstrap=await f.call('/api/agent/status'),cookie=bootstrap.headers.get('set-cookie').split(';')[0];
  assert.equal((await bootstrap.json()).runtime.configured,false);
  const owner=f.calls[0].headers['x-mission-owner-scope'],store=createAgentStore(f.backend);
  let {task}=await store.create(owner,{brief:'已有任务，可继续读取',idempotencyKey:'prior-local-record'});task.status='needs-review';task.stage='finished';task=await store.save(task);
  const snapshot=JSON.stringify(await store.get(owner,task.id));
  const attempts=[
    ['/api/agent/tasks',{brief:'新的建筑设计目标',idempotencyKey:'unavailable-goal'}],
    ['/api/agent/modules',{name:'Width module',description:'Explicit supplied module',source:'export default input=>({width:input.width});',inputSchema:{type:'object',properties:{width:{type:'number'}},required:['width'],additionalProperties:false},input:{width:1},testCases:[{name:'wider',input:{width:2}}],idempotencyKey:'unavailable-module'}],
    ['/api/agent/modules/mod_'+'a'.repeat(32)+'/run',{input:{width:1.5},idempotencyKey:'unavailable-run'}],
    [`/api/agent/tasks/${task.id}/continue`,{feedback:'继续核对入口条件',expectedRevision:task.revision,idempotencyKey:'unavailable-continue'}]
  ];
  for(const [path,body] of attempts){
    const response=await f.call(path,{cookie,body,headers:{'oai-authenticated-user-id':'private-owner','x-mission-owner-scope':'site:private-owner','x-agent-runtime-configured':'true',authorization:'Bearer attacker'}});
    assert.equal(response.status,503,path);assert.equal((await response.json()).error.code,'agent_operation_unconfigured');
  }
  assert.ok(f.calls.every(call=>call.method==='GET'&&call.path==='/api/agent/status'));
  assert.ok(f.calls.every(call=>call.headers.authorization==='Bearer '+publicToken&&call.headers['x-mission-owner-scope']===owner&&!call.headers.cookie));
  assert.deepEqual(f.quota(),{reservations:0,admissions:0,compute:0,storage:0});
  assert.equal(JSON.stringify(await store.get(owner,task.id)),snapshot);assert.equal(f.starts.length,0);assert.equal(f.modelCalls,0);
  assert.equal((await f.call('/api/agent/tasks/'+task.id,{cookie})).status,200);
  const scene={format:'tensorarchitect-agent-scene',version:1,name:'Actual builtin execution without loader',units:'m',site:{boundary:[[0,0],[20,0],[20,20],[0,20]]},objects:[{id:'zone',name:'Activity area',kind:'plaza',geometry:{type:'box',x:2,y:2,width:5,depth:5,height:.1},material:{color:'#a3b398'}}],assumptions:[]};
  const before=f.calls.length,result=await f.call('/api/agent/tools/scene.analyze',{cookie,body:{input:{scene}}});
  assert.equal(result.status,200);const analysis=(await result.json()).result;assert.equal(analysis.executed,true);assert.equal(analysis.metrics.siteAreaM2,400);
  assert.equal(f.calls.length,before+1,'builtin tools need no runtime preflight');assert.equal(f.calls.at(-1).method,'POST');
  assert.deepEqual(f.quota(),{reservations:1,admissions:0,compute:1,storage:0});assert.equal(f.starts.length,0);assert.equal(f.modelCalls,0);
});

test('runtime restoration charges once, continuation replay survives outage, and another cookie cannot borrow admission',async t=>{
  const f=publicAgentBoundary(t),cookieA=(await f.call('/api/agent/status')).headers.get('set-cookie').split(';')[0],cookieB=(await f.call('/api/agent/status')).headers.get('set-cookie').split(';')[0];
  const body={brief:'恢复后执行的原始目标',idempotencyKey:'restore-original-key'};
  assert.equal((await f.call('/api/agent/tasks',{cookie:cookieA,body})).status,503);assert.equal(f.quota().admissions,0);
  f.backend.AGENT_MODULE_LOADER=admissionRuntime;
  const created=await f.call('/api/agent/tasks',{cookie:cookieA,body});assert.equal(created.status,202);const taskId=(await created.json()).task.id;
  const owner=f.starts[0].ref.ownerScope,store=createAgentStore(f.backend);let task=await store.get(owner,taskId);task.status='needs-review';task.stage='finished';task=await store.save(task);
  const feedback={feedback:'继续核对遮阴范围',expectedRevision:task.revision,idempotencyKey:'restore-continue-key'};
  assert.equal((await f.call(`/api/agent/tasks/${taskId}/continue`,{cookie:cookieA,body:feedback})).status,202);
  delete f.backend.AGENT_MODULE_LOADER;
  const before=f.quota(),readinessCalls=f.calls.filter(call=>call.path==='/api/agent/status').length,revision=(await store.get(owner,taskId)).revision;
  const replay=await f.call(`/api/agent/tasks/${taskId}/continue`,{cookie:cookieA,body:feedback});assert.equal(replay.status,200);assert.equal((await replay.json()).task.revision,revision);
  assert.equal(f.calls.filter(call=>call.path==='/api/agent/status').length,readinessCalls,'already paid idempotent continuation remains readable without a new readiness decision');
  assert.deepEqual(f.quota(),before);
  const changed=await f.call('/api/agent/tasks',{cookie:cookieA,body:{...body,brief:'Different goal'}});assert.equal(changed.status,409);assert.equal((await changed.json()).error.code,'PUBLIC_IDEMPOTENCY_CONFLICT');
  const other=await f.call('/api/agent/tasks',{cookie:cookieB,body,headers:{'x-mission-owner-scope':owner}});assert.equal(other.status,503);
  assert.equal(f.calls.at(-1).path,'/api/agent/status');assert.notEqual(f.calls.at(-1).headers['x-mission-owner-scope'],owner);assert.deepEqual(f.quota(),before);
  assert.equal((await f.call('/api/agent/tasks/'+taskId,{cookie:cookieB})).status,404);
  f.backend.AGENT_MODULE_LOADER=admissionRuntime;
  const otherCreated=await f.call('/api/agent/tasks',{cookie:cookieB,body});assert.equal(otherCreated.status,202);assert.notEqual((await otherCreated.json()).task.id,taskId);
  assert.deepEqual(f.quota(),{reservations:3,admissions:3,compute:3,storage:2*PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes});
});

test('model-free real module submission remains available while new goals and continuation consume no quota',async t=>{
  const f=publicAgentBoundary(t,{available:true});delete f.backend.AI;
  const bootstrap=await f.call('/api/agent/status'),cookie=bootstrap.headers.get('set-cookie').split(';')[0],status=await bootstrap.json();
  assert.equal(status.configured,false);assert.equal(status.operations.createGoal.configured,false);assert.equal(status.operations.continueTask.configured,false);
  assert.equal(status.operations.submitModule.configured,true);assert.equal(status.operations.runModule.configured,true);
  const goal=await f.call('/api/agent/tasks',{cookie,body:{brief:'需要模型规划的新目标',idempotencyKey:'model-free-goal',operation:'submitModule'}});
  assert.equal(goal.status,503);assert.equal((await goal.json()).operation,'createGoal');
  const continued=await f.call('/api/agent/tasks/a_12345678-1234-1234-1234-123456789abc/continue',{cookie,body:{feedback:'继续设计',expectedRevision:1,idempotencyKey:'model-free-continue'}});
  assert.equal(continued.status,503);assert.equal((await continued.json()).operation,'continueTask');assert.deepEqual(f.quota(),{reservations:0,admissions:0,compute:0,storage:0});
  const source="export default input=>({format:'tensorarchitect-agent-scene',version:1,name:'Supplied box',units:'m',site:{boundary:[[0,0],[4,0],[4,4],[0,4]]},objects:[{id:'box',name:'Box',kind:'building',geometry:{type:'box',x:1,y:1,width:input.width,depth:1,height:1},material:{color:'#a3b398'}}],assumptions:[]});";
  const body={name:'Model-free supplied box',description:'Explicit source for bounded runtime admission',source,inputSchema:{type:'object',properties:{width:{type:'number',minimum:.1,maximum:2}},required:['width'],additionalProperties:false},input:{width:1},testCases:[{name:'wider',input:{width:1.5}}],idempotencyKey:'model-free-submission'};
  const submitted=await f.call('/api/agent/modules',{cookie,body});assert.equal(submitted.status,202);const task=(await submitted.json()).task;
  assert.equal(task.status,'queued');assert.equal(task.stage,'executing');assert.equal(f.starts.length,1);assert.equal(f.modelCalls,0);
  assert.deepEqual(f.quota(),{reservations:1,admissions:1,compute:1,storage:PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes});
  assert.equal(f.db.sqlite.prepare('SELECT COUNT(*) n FROM agent_tasks').get().n,1);
});

test('missing backend storage or coordinator blocks all four operations before the real public quota database',async t=>{
  const f=publicAgentBoundary(t,{available:true}),cookie=(await f.call('/api/agent/status')).headers.get('set-cookie').split(';')[0];
  const paths=['/api/agent/tasks','/api/agent/modules','/api/agent/modules/mod_'+'a'.repeat(32)+'/run','/api/agent/tasks/a_12345678-1234-1234-1234-123456789abc/continue'];
  for(const field of ['MISSION_DB','AGENT_COORDINATOR']){
    const saved=f.backend[field];delete f.backend[field];
    for(const path of paths){const response=await f.call(path,{cookie,body:{idempotencyKey:'missing-'+field}});assert.equal(response.status,503);assert.equal((await response.json()).error.code,'agent_operation_unconfigured');}
    f.backend[field]=saved;
  }
  assert.ok(f.calls.every(call=>call.method==='GET'));assert.equal(f.starts.length,0);assert.equal(f.modelCalls,0);
  assert.deepEqual(f.quota(),{reservations:0,admissions:0,compute:0,storage:0});assert.equal(f.db.sqlite.prepare('SELECT COUNT(*) n FROM agent_tasks').get().n,0);
});

test('an older or malformed backend operation contract fails closed without spending quota or proxying a POST',async t=>{
  const f=publicAgentBoundary(t,{available:true}),cookie=(await f.call('/api/agent/status')).headers.get('set-cookie').split(';')[0];
  const invalid=[undefined,{}, {configured:'true',reasons:[]}, {configured:true,reasons:['Contradictory reason']}, {configured:false,reasons:[]}, {configured:false,reasons:[null]}];
  for(const readiness of invalid){
    f.transport.after=async(sent,response)=>{if(sent.method!=='GET')throw new Error('No mutation is permitted before valid readiness');const status=await response.json();if(readiness===undefined)delete status.operations;else status.operations.createGoal=readiness;return Response.json(status);};
    const response=await f.call('/api/agent/tasks',{cookie,body:{brief:'Requires a known backend operation contract',idempotencyKey:'invalid-readiness-key'}});
    assert.equal(response.status,503);assert.equal((await response.json()).error.code,'agent_operation_status_unavailable');
  }
  assert.ok(f.calls.every(call=>call.method==='GET'));assert.deepEqual(f.quota(),{reservations:0,admissions:0,compute:0,storage:0});
  assert.equal(f.db.sqlite.prepare('SELECT COUNT(*) n FROM agent_tasks').get().n,0);
});

test('a lost post-dispatch response retains its admission and retries return the same real task without new quota',async t=>{
  const f=publicAgentBoundary(t,{available:true}),cookie=(await f.call('/api/agent/status')).headers.get('set-cookie').split(';')[0];
  f.env.PUBLIC_DAILY_VISITOR_LIMIT='1';
  const body={brief:'响应丢失后仍保留任务与额度',idempotencyKey:'response-lost-key'};let loseOnce=true;
  f.transport.after=async(sent,response)=>{if(sent.method==='POST'&&loseOnce){loseOnce=false;assert.equal(response.status,202);throw new Error('transport lost after the real task committed');}};
  const lost=await f.call('/api/agent/tasks',{cookie,body});assert.equal(lost.status,502);assert.equal((await lost.json()).error.code,'MISSION_UNAVAILABLE');
  const saved=f.db.sqlite.prepare('SELECT id FROM agent_tasks').get().id,before=f.quota();
  assert.deepEqual(before,{reservations:1,admissions:1,compute:1,storage:PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes});
  const replay=await f.call('/api/agent/tasks',{cookie,body});assert.equal(replay.status,200);assert.equal((await replay.json()).task.id,saved);
  assert.deepEqual(f.quota(),before);assert.equal(f.db.sqlite.prepare('SELECT COUNT(*) n FROM agent_tasks').get().n,1);
  const next=await f.call('/api/agent/tasks',{cookie,body:{...body,idempotencyKey:'different-key-must-pay'}});assert.equal(next.status,429);assert.equal((await next.json()).error.code,'PUBLIC_COMPUTE_LIMIT');
  assert.deepEqual(f.quota(),before);assert.equal(f.db.sqlite.prepare('SELECT COUNT(*) n FROM agent_tasks').get().n,1);
});

test('runtime change after successful preflight is not treated as a refundable unknown execution outcome',async t=>{
  const f=publicAgentBoundary(t,{available:true}),cookie=(await f.call('/api/agent/status')).headers.get('set-cookie').split(';')[0];
  f.transport.before=async sent=>{if(sent.method==='POST')delete f.backend.AGENT_MODULE_LOADER;};
  const body={brief:'预检后后端配置发生变化',idempotencyKey:'configuration-race-key'};
  const response=await f.call('/api/agent/tasks',{cookie,body});assert.equal(response.status,503);assert.equal((await response.json()).error.code,'module_runtime_unconfigured');
  assert.deepEqual(f.quota(),{reservations:1,admissions:1,compute:1,storage:PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes});
  assert.equal(f.db.sqlite.prepare('SELECT COUNT(*) n FROM agent_tasks').get().n,0);assert.equal(f.starts.length,0);
  // This is deliberately different from a known-negative GET before admission:
  // no generic POST 503 response authorizes deleting a paid stable admission.
  const before=f.quota();assert.equal((await f.call('/api/agent/tasks',{cookie,body})).status,503);assert.deepEqual(f.quota(),before);
});

test('authenticated public status/list reads create no coordinator; writes retain the owner coordinator', async t => {
  const db = openCdeD1(':memory:', {migrate: false}); db.sqlite.exec(fs.readFileSync(new URL('../server/mission-migrations.sql', import.meta.url), 'utf8')); t.after(() => db.close());
  const owners = [], env = {MISSION_SERVICE_TOKEN: privateToken, MISSION_PUBLIC_SERVICE_TOKEN: publicToken, MISSION_DB: db,
    AI: {async run() { throw new Error('read must not infer'); }}, MISSION_WORKFLOW: {async create() { throw new Error('read must not create workflow'); }},
    MISSION_COORDINATOR: {getByName(name) { owners.push(name); return {async handleApi() { return Response.json({coordinated: true}); }}; }}
  };
  const status = await worker.fetch(request('/api/missions/status'), env);
  assert.equal(status.status, 200); assert.equal((await status.json()).publicAccess, true);
  const list = await worker.fetch(request('/api/missions'), env);
  assert.deepEqual((await list.json()).missions, []); assert.deepEqual(owners, []);
  const denied = await worker.fetch(request('/api/missions/status', {scope: 'site:' + 'a'.repeat(64)}), env);
  assert.equal(denied.status, 403); assert.deepEqual(owners, []);
  const write = await worker.fetch(request('/api/missions', {method: 'POST'}), env);
  assert.equal((await write.json()).coordinated, true); assert.deepEqual(owners, ['owner:' + publicScope]);
});

test('Agent routes use the real task service and per-task coordinator without entering legacy building workflow',async t=>{
  const db=openCdeD1(':memory:',{migrate:false});db.sqlite.exec(fs.readFileSync(new URL('../server/agent-migrations.sql',import.meta.url),'utf8'));t.after(()=>db.close());
  const starts=[],env={MISSION_SERVICE_TOKEN:privateToken,MISSION_PUBLIC_SERVICE_TOKEN:publicToken,MISSION_DB:db,
    AGENT_MODULE_LOADER:admissionRuntime,
    AI:{async run(){throw new Error('HTTP task creation must not execute a model');}},
    MISSION_COORDINATOR:{getByName(){throw new Error('Agent routes must not enter legacy mission coordinator');}},
    AGENT_COORDINATOR:{getByName(name){return {async start(ref){starts.push({name,ref});return {scheduled:true};}};}}
  };
  assert.equal(typeof AgentTaskCoordinator,'function');assert.equal(typeof AgentTaskCoordinator.prototype.start,'function');assert.equal(typeof AgentTaskCoordinator.prototype.alarm,'function');
  const status=await worker.fetch(request('/api/agent/status'),env);assert.equal(status.status,200);assert.equal((await status.json()).publicAccess,true);
  assert.deepEqual((await (await worker.fetch(request('/api/agent/tasks'),env)).json()).tasks,[]);
  const modules=await (await worker.fetch(request('/api/agent/modules'),env)).json();assert.deepEqual(modules.modules,[]);assert.ok(modules.tools.some(tool=>tool.id==='scene.mesh'));
  const tools=await (await worker.fetch(request('/api/agent/tools?q=scene.validate'),env)).json();assert.deepEqual(tools.tools.map(tool=>tool.id),['scene.validate']);
  assert.deepEqual(starts,[],'read routes never start task execution');
  const created=await worker.fetch(request('/api/agent/tasks',{method:'POST',body:{brief:'设计一处公园，保留入口与环形步道。',idempotencyKey:'agent-worker-create-1'}}),env);
  assert.equal(created.status,202);const task=(await created.json()).task;assert.equal(task.scene,null);assert.equal(task.status,'queued');
  assert.deepEqual(starts,[{name:'agent-task:'+task.id,ref:{id:task.id,ownerScope:publicScope}}]);
  const read=await worker.fetch(request('/api/agent/tasks/'+task.id),env);assert.equal(read.status,200);assert.equal((await read.json()).task.id,task.id);assert.equal(starts.length,1);
  assert.equal((await worker.fetch(request('/api/agent/tasks/'+task.id,{scope:'public:'+'c'.repeat(64)}),env)).status,404);
  assert.equal((await worker.fetch(request('/api/agent/tasks',{scope:'site:'+'a'.repeat(64)}),env)).status,403);
  assert.equal((await worker.fetch(request('/api/agent/tasks',{token:'untrusted-token-12345678901234567890'}),env)).status,401);
  const input={format:'tensorarchitect-agent-scene',version:1,name:'真实工具执行',units:'m',site:{boundary:[[0,0],[20,0],[20,20],[0,20]]},objects:[{id:'zone',name:'活动场地',kind:'plaza',geometry:{type:'box',x:2,y:2,width:5,depth:5,height:.1},material:{color:'#a3b398'}}],assumptions:[]};
  const executed=await worker.fetch(request('/api/agent/tools/scene.analyze',{method:'POST',body:{input:{scene:input}}}),env);assert.equal(executed.status,200);
  const analysis=(await executed.json()).result;assert.equal(analysis.executed,true);assert.equal(analysis.metrics.objectCount,1);assert.equal(analysis.metrics.siteAreaM2,400);assert.equal(starts.length,1);
});

test('scheduled recovery starts Agent tasks alongside legacy reconciliation even when legacy recovery fails',async t=>{
  const db=openCdeD1(':memory:',{migrate:false});db.sqlite.exec(fs.readFileSync(new URL('../server/agent-migrations.sql',import.meta.url),'utf8'));t.after(()=>db.close());
  const store=createAgentStore({MISSION_DB:db});const {task:pending}=await store.create(publicScope,{brief:'恢复保存的设计任务',idempotencyKey:'agent-recovery-1'});
  const {task:finished}=await store.create(publicScope,{brief:'已经完成的任务',idempotencyKey:'agent-recovery-2'});finished.status='completed';await store.save(finished);
  const starts=[],legacy=[];let rejectLegacy=false;
  const env={MISSION_DB:db,MISSION_COORDINATOR:{getByName(name){legacy.push(name);return {async reconcile(){if(rejectLegacy)throw new Error('legacy recovery failed');return {ok:true,value:{reconciled:0}};}};}},
    AGENT_COORDINATOR:{getByName(name){return {async start(ref){starts.push({name,ref});}};}}
  };
  const promises=[];worker.scheduled({},env,{waitUntil(value){promises.push(value);}});await Promise.all(promises);
  assert.deepEqual(legacy,['dispatch-reconciliation']);assert.deepEqual(starts,[{name:'agent-task:'+pending.id,ref:{id:pending.id,ownerScope:publicScope}}]);
  rejectLegacy=true;starts.length=0;
  const failure=[];worker.scheduled({},env,{waitUntil(value){failure.push(value);}});await assert.rejects(failure[0],/legacy recovery failed/);
  assert.deepEqual(starts,[{name:'agent-task:'+pending.id,ref:{id:pending.id,ownerScope:publicScope}}]);
});

test('public cookie, atomic quota, trusted proxy and real task store preserve one charged task across retries',async t=>{
  const db=openCdeD1(':memory:',{migrate:false});for(const file of ['agent-migrations.sql','public-visitor-migrations.sql'])db.sqlite.exec(fs.readFileSync(new URL('../server/'+file,import.meta.url),'utf8'));t.after(()=>db.close());
  const starts=[],backend={MISSION_DB:db,MISSION_SERVICE_TOKEN:privateToken,MISSION_PUBLIC_SERVICE_TOKEN:publicToken,AGENT_MODULE_LOADER:admissionRuntime,AI:{async run(){throw new Error('HTTP task admission must not invoke a model');}},AGENT_COORDINATOR:{getByName(name){return {async start(ref){starts.push({name,ref});return {scheduled:true};}};}}};
  const site=createCloudflareWorker({staticAssets:{},remoteWorldAssets:{}}),origin='https://architect.test',env={DB:db,PUBLIC_ACCESS_ENABLED:true,PUBLIC_SESSION_SECRET:'actual-public-agent-retry-session-'.repeat(2),MISSION_GATEWAY_TOKEN:privateToken,MISSION_PUBLIC_GATEWAY_TOKEN:publicToken,MISSION_GATEWAY:{fetch(request){return worker.fetch(request,backend);}}};
  const call=(path,{cookie,body}={})=>site.fetch(new Request(origin+path,{method:body===undefined?'GET':'POST',headers:{origin,'cf-connecting-ip':'203.0.113.25',...(cookie?{cookie}:{}),...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
  const bootstrap=await call('/api/agent/status'),cookie=bootstrap.headers.get('set-cookie').split(';')[0];
  const body={brief:'保留真实场地目标，设计公园。',idempotencyKey:'actual-cookie-task-retry'};
  const first=await call('/api/agent/tasks',{cookie,body});assert.equal(first.status,202);const firstTask=(await first.json()).task;
  for(let repeat=0;repeat<3;repeat++){const retried=await call('/api/agent/tasks',{cookie,body});assert.equal(retried.status,200);assert.equal((await retried.json()).task.id,firstTask.id);}
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM agent_tasks').get().n,1);
  assert.equal(db.sqlite.prepare("SELECT amount FROM public_visitor_budget_usage WHERE bucket='compute:global'").get().amount,1);
  assert.equal(db.sqlite.prepare("SELECT amount FROM public_visitor_budget_usage WHERE period='all' AND bucket='storage:global'").get().amount,PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
  const changed=await call('/api/agent/tasks',{cookie,body:{...body,brief:'更换设计任务'}});assert.equal(changed.status,409);assert.equal((await changed.json()).error.code,'PUBLIC_IDEMPOTENCY_CONFLICT');
  const store=createAgentStore(backend),scope=starts[0].ref.ownerScope;let task=await store.get(scope,firstTask.id);task.status='needs-review';task.stage='finished';task=await store.save(task);
  const feedback={feedback:'继续增加步道遮阴。',expectedRevision:task.revision,idempotencyKey:'actual-cookie-feedback-retry'};
  for(let repeat=0;repeat<3;repeat++){const next=await call(`/api/agent/tasks/${task.id}/continue`,{cookie,body:feedback});assert.equal(next.status,repeat?200:202);assert.equal((await next.json()).task.iteration,2);}
  assert.equal((await store.get(scope,task.id)).iteration,2);assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM public_agent_request_admissions').get().n,2);
  assert.equal(db.sqlite.prepare("SELECT amount FROM public_visitor_budget_usage WHERE bucket='compute:global'").get().amount,2);
  assert.equal(db.sqlite.prepare("SELECT amount FROM public_visitor_budget_usage WHERE period='all' AND bucket='storage:global'").get().amount,PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
});
