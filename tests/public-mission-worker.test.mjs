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
  const starts=[],backend={MISSION_DB:db,MISSION_SERVICE_TOKEN:privateToken,MISSION_PUBLIC_SERVICE_TOKEN:publicToken,AGENT_MODULE_LOADER:admissionRuntime,AGENT_COORDINATOR:{getByName(name){return {async start(ref){starts.push({name,ref});return {scheduled:true};}};}}};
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
