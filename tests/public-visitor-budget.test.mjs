import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createDesignProduction, normalizeDesignProduction} from '../dist/core/design-production.js';
import {createProductionWorkspaceService} from '../server/production-workspace-service.js';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {enforcePublicVisitorBudget, PUBLIC_VISITOR_BUDGET_DEFAULTS, PUBLIC_AGENT_STORAGE_LIMITS} from '../server/public-visitor-budget.js';

const migration = fs.readFileSync(new URL('../server/public-visitor-migrations.sql', import.meta.url), 'utf8');
const identity = n => 'public-visitor:' + n.toString(16).padStart(64, '0');
const now = () => new Date('2026-12-07T12:00:00Z');
function fixture(t, overrides = {}, {migrate = true} = {}) {
  const db = openCdeD1(':memory:', {migrate: false});
  if (migrate) db.sqlite.exec(migration);
  t.after(() => db.close());
  return {db, env: {DB: db, PUBLIC_SESSION_SECRET: 'public-budget-test-session-secret-123456789', ...overrides}};
}
function request(path = '/api/design/generate', {visitor = 1, ip = '203.0.113.7', method = 'POST', body = '{}', headers = {}} = {}) {
  return new Request('https://architect.test' + path, {method, headers: {
    'oai-authenticated-user-id': identity(visitor), 'content-type': 'application/json', origin: 'https://architect.test',
    ...(ip ? {'cf-connecting-ip': ip} : {}), ...headers
  }, ...(['GET', 'HEAD'].includes(method) ? {} : {body})});
}
const usage = db => db.sqlite.prepare('SELECT period,bucket,amount FROM public_visitor_budget_usage ORDER BY period,bucket').all();
const amount = (db, bucket, period = '2026-12-07') => db.sqlite.prepare('SELECT amount FROM public_visitor_budget_usage WHERE period = ? AND bucket = ?').get(period, bucket)?.amount || 0;
const count = db => db.sqlite.prepare('SELECT count(*) n FROM public_visitor_budget_reservations').get().n;
const admissions = db => db.sqlite.prepare('SELECT id,body_hash,reservation_id,created_at FROM public_agent_request_admissions ORDER BY id').all();

test('trusted runtime rejection precedes every new durable admission and leaves no quota or idempotency record',async t=>{
  const {db,env}=fixture(t),paths=['/api/agent/tasks','/api/agent/modules','/api/agent/modules/mod_'+'a'.repeat(32)+'/run','/api/agent/tasks/a_12345678-1234-1234-1234-123456789abc/continue'];
  const checked=[],beforeAgentAdmission=async original=>{checked.push(await original.clone().json());return Response.json({error:{code:'module_runtime_unconfigured'}},{status:503});};
  for(const path of paths)for(const keyed of [false,true]){
    const body=JSON.stringify({brief:'保留原始请求',...(keyed?{idempotencyKey:'unavailable-key'}:{})}),original=request(path,{body});
    const denied=await enforcePublicVisitorBudget(original,env,{now,beforeAgentAdmission});
    assert.equal(denied.status,503);assert.equal((await denied.json()).error.code,'module_runtime_unconfigured');
    assert.equal(await original.text(),body,'readiness checks preserve the actual downstream body');
  }
  assert.equal(checked.length,8);assert.equal(count(db),0);assert.deepEqual(admissions(db),[]);assert.deepEqual(usage(db),[]);
  // The same key can enter normally after restoration; the rejected preflight
  // must not leave a free stable admission that bypasses the real transaction.
  const body=JSON.stringify({brief:'保留原始请求',idempotencyKey:'unavailable-key'});
  assert.equal(await enforcePublicVisitorBudget(request(paths[0],{body}),env,{now,beforeAgentAdmission:async()=>null}),null);
  assert.equal(count(db),1);assert.equal(admissions(db).length,1);assert.equal(amount(db,'compute:global'),1);
  assert.equal(amount(db,'storage:global','all'),PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
});

test('paid owner-bound replays bypass readiness without refunds; changed bodies and other visitors do not',async t=>{
  const {db,env}=fixture(t),body=JSON.stringify({brief:'可能已派发但响应丢失',idempotencyKey:'unknown-result-key'});
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks',{body}),env,{now,beforeAgentAdmission:async()=>null}),null);
  const before={usage:usage(db),admissions:admissions(db),count:count(db)};let checks=0;
  const unavailable=async()=>{checks++;return Response.json({error:{code:'module_runtime_unconfigured'}},{status:503});};
  const tomorrow=()=>new Date('2026-12-08T00:00:01Z');
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks',{body,ip:'203.0.113.99'}),env,{now:tomorrow,beforeAgentAdmission:unavailable}),null);
  const conflict=await enforcePublicVisitorBudget(request('/api/agent/tasks',{body:JSON.stringify({brief:'修改了任务',idempotencyKey:'unknown-result-key'})}),env,{now:tomorrow,beforeAgentAdmission:unavailable});
  assert.equal(conflict.status,409);assert.equal(checks,0,'paid replay and payload conflict are decided by trusted D1 records');
  assert.equal((await enforcePublicVisitorBudget(request('/api/agent/tasks',{body,visitor:2}),env,{now:tomorrow,beforeAgentAdmission:unavailable})).status,503);
  assert.equal((await enforcePublicVisitorBudget(request('/api/agent/modules',{body}),env,{now:tomorrow,beforeAgentAdmission:unavailable})).status,503);
  assert.equal(checks,2);assert.deepEqual({usage:usage(db),admissions:admissions(db),count:count(db)},before);
});

test('concurrent successful preflights still use one atomic quota decision and one admission per key',async t=>{
  const {db,env}=fixture(t),keys=Array.from({length:12},(_,i)=>'preflight-race-'+i);
  let release,arrived=0;const ready=new Promise(resolve=>{release=resolve;});
  const beforeAgentAdmission=async()=>{if(++arrived===keys.length)release();await ready;return null;};
  const responses=await Promise.all(keys.map(idempotencyKey=>enforcePublicVisitorBudget(request('/api/agent/tasks',{body:JSON.stringify({brief:'并发设计任务',idempotencyKey})}),env,{now,beforeAgentAdmission})));
  assert.equal(responses.filter(value=>value===null).length,2);assert.ok(responses.filter(Boolean).every(value=>value.status===429));
  assert.equal(count(db),2);assert.equal(admissions(db).length,2);assert.equal(amount(db,'compute:global'),2);
  assert.equal(amount(db,'storage:global','all'),2*PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
});

test('unavailable or invalid preflight fails closed while stateless tools never depend on runtime readiness',async t=>{
  const {db,env}=fixture(t);let checks=0;
  for(const beforeAgentAdmission of [async()=>{checks++;throw new Error('backend transport unavailable');},async()=>{checks++;return {configured:true};}]){
    assert.equal((await enforcePublicVisitorBudget(request('/api/agent/tasks'),env,{now,beforeAgentAdmission})).status,503);
  }
  assert.equal(count(db),0);assert.deepEqual(usage(db),[]);
  const beforeAgentAdmission=async()=>{throw new Error('stateless calls must not preflight a module runtime');};
  for(let i=0;i<2;i++)assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tools/scene.analyze'),env,{now,beforeAgentAdmission}),null);
  assert.equal(checks,2);assert.equal(amount(db,'compute:global'),2);assert.equal(amount(db,'storage:global','all'),0);assert.deepEqual(admissions(db),[]);
});

test('public reads/downloads, private traffic and stop operations need no quota binding', async () => {
  for (const path of ['/api/missions/status', '/api/missions/m_123/artifacts/a.json', '/api/projects/status', '/api/cde/status', '/api/agent/status', '/api/agent/tasks', '/api/agent/modules', '/api/agent/tools', '/api/agent/tasks/a_12345678-1234-1234-1234-123456789abc/artifacts/report']) {
    assert.equal(await enforcePublicVisitorBudget(request(path, {method: 'GET'}), {}), null);
  }
  assert.equal(await enforcePublicVisitorBudget(request(undefined, {headers: {'oai-authenticated-user-id': 'private-owner'}}), {}), null);
  for (const action of ['pause', 'cancel']) assert.equal(await enforcePublicVisitorBudget(request('/api/missions/m_123/control', {body: JSON.stringify({action, expectedRevision: 1})}), {}), null);
  assert.equal(await enforcePublicVisitorBudget(request('/api/cde/workspaces/w/jobs/j/cancel'), {}), null);
});

test('Agent creation, continuation, module reuse and tool calls share existing compute limits without charging reads',async t=>{
  const {db,env}=fixture(t),task='a_12345678-1234-1234-1234-123456789abc',moduleId='mod_'+'a'.repeat(32);
  const paths=['/api/agent/tasks',`/api/agent/tasks/${task}/continue`,`/api/agent/modules/${moduleId}/run`,'/api/agent/tools/scene.analyze','/api/agent/tools/scene.mesh','/api/agent/tools/scene.export.svg'];
  for(const path of paths)assert.equal(await enforcePublicVisitorBudget(request(path),env,{now}),null,path);
  assert.equal(amount(db,'compute:global'),6);assert.equal(count(db),6);
  const denied=await enforcePublicVisitorBudget(request('/api/agent/tools/scene.analyze'),env,{now});assert.equal(denied.status,429);assert.equal((await denied.json()).error.code,'PUBLIC_COMPUTE_LIMIT');
  assert.equal(amount(db,'compute:global'),6);
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks',{visitor:2,ip:'203.0.113.8'}),env,{now}),null);
  assert.equal(amount(db,'compute:global'),7);
  for(const path of ['/api/agent/tasks','/api/agent/modules',`/api/agent/tasks/${task}/artifacts/module-bundle`])assert.equal(await enforcePublicVisitorBudget(request(path,{method:'GET'}),env,{now}),null);
  assert.equal(count(db),7);assert.equal(amount(db,'storage:global','all'),3*PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes,'only the three new task requests reserve lifetime storage');
  assert.equal(PUBLIC_VISITOR_BUDGET_DEFAULTS.dailyVisitor,6);assert.equal(PUBLIC_VISITOR_BUDGET_DEFAULTS.dailyGlobal,30);
});

test('Agent storage reserves atomically permit two new tasks per default visitor day; continuation only spends compute',async t=>{
  const {db,env}=fixture(t),reservation=PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes;
  const responses=await Promise.all(Array.from({length:3},()=>enforcePublicVisitorBudget(request('/api/agent/tasks'),env,{now})));
  assert.equal(responses.filter(value=>value===null).length,2);const denied=responses.find(Boolean);assert.equal(denied.status,429);
  const detail=await denied.json();assert.equal(detail.error.code,'PUBLIC_STORAGE_LIMIT');assert.equal(detail.storageChargeBytes,reservation);assert.equal(detail.remaining.storageVisitorDailyBytes,2*1024*1024);
  assert.equal(count(db),2);assert.equal(amount(db,'compute:global'),2);assert.equal(amount(db,'storage:global','all'),2*reservation);
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks/a_12345678-1234-1234-1234-123456789abc/continue'),env,{now}),null);
  assert.equal(amount(db,'compute:global'),3);assert.equal(amount(db,'storage:global','all'),2*reservation);
  assert.equal(PUBLIC_AGENT_STORAGE_LIMITS.taskSnapshotBytes*4+PUBLIC_AGENT_STORAGE_LIMITS.moduleBytes*6<reservation,true);
  assert.equal(PUBLIC_VISITOR_BUDGET_DEFAULTS.totalStorageBytes,128*1024*1024);
});

test('Agent task/module-run reservations share lifetime bytes with project saves and denied tasks spend no compute',async t=>{
  const reservation=PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes,{db,env}=fixture(t,{PUBLIC_STORAGE_TOTAL_BYTES:String(reservation+64*1024)});
  assert.equal(await enforcePublicVisitorBudget(request('/api/projects'),env,{now}),null);
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/modules/mod_'+'a'.repeat(32)+'/run'),env,{now}),null);
  assert.equal(amount(db,'storage:global','all'),reservation+64*1024);assert.equal(amount(db,'compute:global'),1);
  const denied=await enforcePublicVisitorBudget(request('/api/agent/tasks',{visitor:2,ip:'203.0.113.8'}),env,{now});assert.equal(denied.status,429);
  const body=await denied.json();assert.equal(body.error.code,'PUBLIC_STORAGE_LIMIT');assert.equal(body.resetAt,null);assert.equal(body.remaining.storageTotalBytes,0);
  assert.equal(count(db),2);assert.equal(amount(db,'compute:global'),1);
  const tomorrow=()=>new Date('2026-12-08T00:00:01Z');
  assert.equal((await enforcePublicVisitorBudget(request('/api/agent/tasks'),env,{now:tomorrow})).status,429);
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks/a_12345678-1234-1234-1234-123456789abc/continue'),env,{now:tomorrow}),null);
  assert.equal(amount(db,'compute:global','2026-12-08'),1);assert.equal(amount(db,'storage:global','all'),reservation+64*1024);
});

test('oversized Agent inputs consume no reservation and bounded Unicode inputs remain available downstream',async t=>{
  const {db,env}=fixture(t),paths=['/api/agent/tasks','/api/agent/modules/mod_'+'a'.repeat(32)+'/run'];
  for(const path of paths)for(const headers of [{},{'content-length':'1'}]){
    const response=await enforcePublicVisitorBudget(request(path,{body:'中'.repeat(Math.floor(1024*1024/3)+1),headers}),env,{now});
    assert.equal(response.status,413);assert.equal((await response.json()).maxRequestBytes,1024*1024);
  }
  assert.equal(count(db),0);assert.deepEqual(usage(db),[]);
  const body=JSON.stringify({input:'中'.repeat(Math.floor((1024*1024-Buffer.byteLength(JSON.stringify({input:''})))/3))}),original=request('/api/agent/tasks',{body});
  assert.ok(Buffer.byteLength(body)<=1024*1024);assert.equal(await enforcePublicVisitorBudget(original,env,{now}),null);assert.equal(await original.text(),body);
  assert.equal(amount(db,'storage:global','all'),PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);assert.equal(amount(db,'compute:global'),1);
});

test('concurrent idempotent Agent creation reserves once and canonical cross-day retries never spend again',async t=>{
  const {db,env}=fixture(t),payload={brief:'保留独立公园目标',title:'社区公园',idempotencyKey:'durable-create-one'};
  const responses=await Promise.all(Array.from({length:20},()=>enforcePublicVisitorBudget(request('/api/agent/tasks',{body:JSON.stringify(payload)}),env,{now})));
  assert.ok(responses.every(value=>value===null));assert.equal(count(db),1);assert.equal(admissions(db).length,1);
  assert.equal(amount(db,'compute:global'),1);assert.equal(amount(db,'storage:global','all'),PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
  const before=JSON.stringify(usage(db)),record=admissions(db)[0];
  assert.match(record.id,/^[a-f0-9]{64}$/);assert.match(record.body_hash,/^[a-f0-9]{64}$/);assert.equal(JSON.stringify(record).includes(payload.idempotencyKey),false);
  const tomorrow=()=>new Date('2026-12-08T00:00:01Z'),reordered='{ "title": "社区公园", "idempotencyKey": "  durable-create-one  ", "brief": "保留独立公园目标" }';
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks?unused=1',{body:reordered,ip:'203.0.113.99'}),{...env,PUBLIC_STORAGE_TOTAL_BYTES:String(PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes)}, {now:tomorrow}),null);
  assert.equal(count(db),1);assert.equal(admissions(db).length,1);assert.equal(JSON.stringify(usage(db)),before);
  const changed=await enforcePublicVisitorBudget(request('/api/agent/tasks',{body:JSON.stringify({...payload,brief:'设计完全不同的场地'})}),env,{now:tomorrow});
  assert.equal(changed.status,409);assert.equal((await changed.json()).error.code,'PUBLIC_IDEMPOTENCY_CONFLICT');assert.equal(JSON.stringify(usage(db)),before);
});

test('durable admission keys isolate owners and canonical routes, and continuation retries spend compute once',async t=>{
  const {db,env}=fixture(t),key='shared-key-across-operations',modulePath='/api/agent/modules/mod_'+'a'.repeat(32)+'/run',continuePath='/api/agent/tasks/a_12345678-1234-1234-1234-123456789abc/continue';
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks',{body:JSON.stringify({brief:'创建公园',idempotencyKey:key})}),env,{now}),null);
  const moduleBody={input:{site:{depth:60,width:80},trees:5},idempotencyKey:key};
  assert.equal(await enforcePublicVisitorBudget(request(modulePath,{body:JSON.stringify(moduleBody)}),env,{now}),null);
  const nestedReordered={idempotencyKey:key,input:{trees:5,site:{width:80,depth:60}}};
  assert.equal(await enforcePublicVisitorBudget(request(modulePath,{body:JSON.stringify(nestedReordered)}),env,{now}),null);
  const feedback={feedback:'增加遮阴',expectedRevision:8,idempotencyKey:key};
  const continued=await Promise.all(Array.from({length:8},()=>enforcePublicVisitorBudget(request(continuePath,{body:JSON.stringify(feedback)}),env,{now})));
  assert.ok(continued.every(value=>value===null));assert.equal(amount(db,'compute:global'),3);assert.equal(amount(db,'storage:global','all'),2*PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
  assert.equal((await enforcePublicVisitorBudget(request(continuePath,{body:JSON.stringify({...feedback,expectedRevision:9})}),env,{now})).status,409);
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks',{visitor:2,ip:'203.0.113.8',body:JSON.stringify({brief:'创建公园',idempotencyKey:key})}),env,{now}),null);
  assert.equal(admissions(db).length,4);assert.equal(count(db),4);assert.equal(amount(db,'compute:global'),4);assert.equal(amount(db,'storage:global','all'),3*PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
});

test('competing bodies with the same durable key admit only one payload and never create partially charged identities',async t=>{
  const {db,env}=fixture(t),responses=await Promise.all(Array.from({length:16},(_,i)=>enforcePublicVisitorBudget(request('/api/agent/tasks',{body:JSON.stringify({brief:i%2?'公园乙':'公园甲',idempotencyKey:'competing-body-key'})}),env,{now})));
  assert.equal(responses.filter(value=>value===null).length,8);assert.ok(responses.filter(Boolean).every(value=>value.status===409));
  assert.equal(admissions(db).length,1);assert.equal(count(db),1);assert.equal(amount(db,'compute:global'),1);assert.equal(amount(db,'storage:global','all'),PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
});

test('quota denial leaves no durable admission that could bypass a later reservation',async t=>{
  const reserve=PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes,{db,env}=fixture(t,{PUBLIC_STORAGE_TOTAL_BYTES:String(reserve)});
  const body=key=>JSON.stringify({brief:'相同目标，不同新任务',idempotencyKey:key});
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks',{body:body('first-task-key')}),env,{now}),null);
  for(let retry=0;retry<3;retry++)assert.equal((await enforcePublicVisitorBudget(request('/api/agent/tasks',{body:body('denied-task-key')}),env,{now})).status,429);
  assert.equal(admissions(db).length,1);assert.equal(count(db),1);assert.equal(amount(db,'compute:global'),1);
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks',{body:body('first-task-key')}),env,{now}),null,'legal replay remains readable when lifetime capacity is full');
  assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks',{body:body('denied-task-key')}),{...env,PUBLIC_STORAGE_TOTAL_BYTES:String(2*reserve)},{now}),null);
  assert.equal(admissions(db).length,2);assert.equal(count(db),2);assert.equal(amount(db,'compute:global'),2);assert.equal(amount(db,'storage:global','all'),2*reserve);
});

test('failed Agent admission batches roll back the stable identity, nonce and every counter',async t=>{
  const {db,env}=fixture(t),body=JSON.stringify({brief:'验证准入事务',idempotencyKey:'atomic-admission-key'});
  for(const failedStatement of [0,1,2,5,9]){
    db.failBatchAt=failedStatement;
    assert.equal((await enforcePublicVisitorBudget(request('/api/agent/tasks',{body}),env,{now})).status,503);
    assert.equal(count(db),0);assert.deepEqual(admissions(db),[]);assert.deepEqual(usage(db),[]);
  }
  db.failBatchAt=null;assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tasks',{body}),env,{now}),null);
  assert.equal(admissions(db).length,1);assert.equal(amount(db,'compute:global'),1);assert.equal(amount(db,'storage:global','all'),PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
});

test('stateless tool execution never receives a free replay from an idempotency-looking field',async t=>{
  const {db,env}=fixture(t),body=JSON.stringify({input:{scene:{}},idempotencyKey:'looks-durable-but-is-not'});
  for(let index=0;index<6;index++)assert.equal(await enforcePublicVisitorBudget(request('/api/agent/tools/scene.analyze',{body}),env,{now}),null);
  assert.equal((await enforcePublicVisitorBudget(request('/api/agent/tools/scene.analyze',{body}),env,{now})).status,429);
  assert.equal(count(db),6);assert.equal(amount(db,'compute:global'),6);assert.deepEqual(admissions(db),[]);assert.equal(amount(db,'storage:global','all'),0);
});

test('external Agent module submission reserves a durable task and binds idempotency to the submitted source',async t=>{
  const {db,env}=fixture(t),path='/api/agent/modules',payload={name:'外部 Agent 编写的场景工具',description:'直接提交明确源码以隔离运行和验证',source:'export default input => ({value: input.size * 2});',inputSchema:{type:'object',properties:{size:{type:'number'}},required:['size']},input:{size:3},testCases:[{input:{size:4}}],requirements:{intent:'验证参数化模块',criteria:[],manualChecks:[]},dependencyIds:[],idempotencyKey:'external-source-admission'};
  const results=await Promise.all(Array.from({length:12},()=>enforcePublicVisitorBudget(request(path,{body:JSON.stringify(payload)}),env,{now})));
  assert.ok(results.every(result=>result===null));assert.equal(count(db),1);assert.equal(admissions(db).length,1);assert.equal(amount(db,'compute:global'),1);assert.equal(amount(db,'storage:global','all'),PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);
  const changed=await enforcePublicVisitorBudget(request(path,{body:JSON.stringify({...payload,source:'export default input => ({value: input.size * 3});'})}),env,{now});assert.equal(changed.status,409);assert.equal((await changed.json()).error.code,'PUBLIC_IDEMPOTENCY_CONFLICT');
  const tomorrow=()=>new Date('2026-12-08T00:00:01Z');assert.equal(await enforcePublicVisitorBudget(request(path,{body:JSON.stringify(payload)}),env,{now:tomorrow}),null);assert.equal(amount(db,'compute:global','2026-12-08'),0);assert.equal(count(db),1);
  assert.equal(await enforcePublicVisitorBudget(request(path,{body:JSON.stringify({...payload,idempotencyKey:'second-external-source'})}),env,{now}),null);
  const denied=await enforcePublicVisitorBudget(request(path,{body:JSON.stringify({...payload,idempotencyKey:'third-external-source'})}),env,{now});assert.equal(denied.status,429);assert.equal((await denied.json()).error.code,'PUBLIC_STORAGE_LIMIT');
  assert.equal(amount(db,'compute:global'),2);assert.equal(amount(db,'storage:global','all'),2*PUBLIC_AGENT_STORAGE_LIMITS.reservationBytes);assert.equal(admissions(db).length,2);
  const oversized=await enforcePublicVisitorBudget(request(path,{body:JSON.stringify({...payload,source:'x'.repeat(1024*1024+1)})}),env,{now});assert.equal(oversized.status,413);assert.equal(count(db),2);
});

test('concurrent visitors cannot exceed the atomic global daily limit or partially spend other counters', async t => {
  const {db, env} = fixture(t, {PUBLIC_DAILY_GLOBAL_LIMIT: '3', PUBLIC_DAILY_VISITOR_LIMIT: '100', PUBLIC_DAILY_IP_LIMIT: '1000'});
  const responses = await Promise.all(Array.from({length: 24}, (_, i) => enforcePublicVisitorBudget(request(undefined, {visitor: i + 1, ip: '203.0.113.' + (i + 1)}), env, {now})));
  assert.equal(responses.filter(r => r === null).length, 3);
  assert.ok(responses.filter(Boolean).every(r => r.status === 429));
  assert.equal(amount(db, 'compute:global'), 3);
  assert.equal(usage(db).filter(r => r.bucket.startsWith('compute:visitor:')).reduce((n, r) => n + r.amount, 0), 3);
  assert.equal(usage(db).filter(r => r.bucket.startsWith('compute:ip:')).reduce((n, r) => n + r.amount, 0), 3);
  assert.equal(count(db), 3);
  assert.equal(usage(db).length, 7, 'denied visitors do not even create empty counter rows');
});

test('visitor and IP caps remain independent; database contains only HMAC buckets', async t => {
  const {db, env} = fixture(t, {PUBLIC_DAILY_VISITOR_LIMIT: '1', PUBLIC_DAILY_IP_LIMIT: '2'});
  assert.equal(await enforcePublicVisitorBudget(request(), env, {now}), null);
  assert.equal((await enforcePublicVisitorBudget(request(), env, {now})).status, 429);
  assert.equal(amount(db, 'compute:global'), 1);
  assert.equal(await enforcePublicVisitorBudget(request(undefined, {visitor: 2}), env, {now}), null);
  const third = await enforcePublicVisitorBudget(request(undefined, {visitor: 3}), env, {now});
  assert.equal(third.status, 429); assert.equal(amount(db, 'compute:global'), 2); assert.equal(count(db), 2);
  const serialized = JSON.stringify(usage(db));
  assert.equal(serialized.includes('203.0.113.7'), false); assert.equal(serialized.includes(identity(1)), false);
  assert.ok(usage(db).filter(r => r.bucket !== 'compute:global').every(r => /^compute:(visitor|ip):[a-f0-9]{64}$/.test(r.bucket)));
});

test('all model and mission execution routes spend compute while GET and cancellation do not', async t => {
  const {db, env} = fixture(t, {PUBLIC_DAILY_VISITOR_LIMIT: '100', PUBLIC_DAILY_IP_LIMIT: '1000', PUBLIC_DAILY_GLOBAL_LIMIT: '1000'});
  const paths = ['/api/design/generate', '/api/design/critique', '/api/building/generate', '/api/bim/agent', '/api/bim/preview', '/api/missions', '/api/missions/m_123/feedback', '/api/missions/m_123/select'];
  for (const path of paths) assert.equal(await enforcePublicVisitorBudget(request(path), env, {now}), null);
  assert.equal(await enforcePublicVisitorBudget(request('/api/missions/m_123/control', {body: '{"action":"resume","expectedRevision":1}'}), env, {now}), null);
  const before = count(db);
  assert.equal(await enforcePublicVisitorBudget(request('/api/missions/m_123/control', {body: '{"action":"pause","expectedRevision":1}'}), env, {now}), null);
  assert.equal(await enforcePublicVisitorBudget(request('/api/missions', {method: 'GET'}), env, {now}), null);
  assert.equal(count(db), before); assert.equal(amount(db, 'compute:global'), paths.length + 1);
});

test('storage reads actual bytes regardless of missing/forged Content-Length and preserves the body', async t => {
  const {db, env} = fixture(t), path = '/api/projects';
  for (const headers of [{}, {'content-length': '1'}]) {
    const r = await enforcePublicVisitorBudget(request(path, {body: 'x'.repeat(2 * 1024 * 1024 + 1), headers}), env, {now});
    assert.equal(r.status, 413);
  }
  assert.equal(count(db), 0); assert.deepEqual(usage(db), []);
  const body = JSON.stringify({project: {name: '可编辑小模型'}}), original = request(path, {body, headers: {'content-length': '999999999'}});
  assert.equal(await enforcePublicVisitorBudget(original, env, {now}), null);
  assert.equal(await original.text(), body, 'gate does not consume downstream request');
  assert.equal(amount(db, 'storage:global'), 64 * 1024);
  assert.equal(amount(db, 'storage:global', 'all'), 64 * 1024);
  assert.equal(amount(db, 'compute:global'), 0);
  const largeBody = '字'.repeat(40000);
  assert.equal(await enforcePublicVisitorBudget(request('/api/projects/cloud-1', {method: 'PUT', body: largeBody}), env, {now}), null);
  assert.equal(amount(db, 'storage:global'), 64 * 1024 + new TextEncoder().encode(largeBody).length);
});

test('combined CDE compute/storage admission rejects atomically and lifetime storage does not reset daily', async t => {
  const {db, env} = fixture(t, {PUBLIC_STORAGE_TOTAL_BYTES: String(64 * 1024)});
  assert.equal(await enforcePublicVisitorBudget(request('/api/cde/workspaces/w/jobs'), env, {now}), null);
  assert.equal(amount(db, 'compute:global'), 1); assert.equal(amount(db, 'storage:global', 'all'), 64 * 1024);
  const denied = await enforcePublicVisitorBudget(request('/api/cde/workspaces/w/jobs/j/dispatch'), env, {now});
  assert.equal(denied.status, 429);
  const details = await denied.json(); assert.equal(details.error.code, 'PUBLIC_STORAGE_LIMIT'); assert.equal(details.resetAt, null); assert.equal(details.remaining.storageTotalBytes, 0);
  assert.equal(count(db), 1); assert.equal(amount(db, 'compute:global'), 1);
  const tomorrow = () => new Date('2026-12-08T00:00:01Z');
  assert.equal((await enforcePublicVisitorBudget(request('/api/projects'), env, {now: tomorrow})).status, 429);
  assert.equal(amount(db, 'storage:global', '2026-12-08'), 0);
  assert.equal(await enforcePublicVisitorBudget(request(), env, {now: tomorrow}), null);
  assert.equal(amount(db, 'compute:global', '2026-12-08'), 1);
});

test('failed SQL rolls every counter back; missing schema/configuration/IP fail closed', async t => {
  const {db, env} = fixture(t); db.failBatchAt = 2;
  assert.equal((await enforcePublicVisitorBudget(request(), env, {now})).status, 503);
  assert.equal(count(db), 0); assert.deepEqual(usage(db), []); db.failBatchAt = null;
  for (const invalid of [{...env, DB: null}, {...env, PUBLIC_SESSION_SECRET: ''}, {...env, PUBLIC_DAILY_GLOBAL_LIMIT: '0'}]) {
    assert.equal((await enforcePublicVisitorBudget(request(), invalid, {now})).status, 503);
  }
  assert.equal((await enforcePublicVisitorBudget(request(undefined, {ip: null}), env, {now})).status, 503);
  const unmigrated = fixture(t, {}, {migrate: false});
  assert.equal((await enforcePublicVisitorBudget(request(), unmigrated.env, {now})).status, 503);
  assert.equal(await enforcePublicVisitorBudget(request(), {...env, PUBLIC_SESSION_SECRET: '访'.repeat(12)}, {now}), null, 'secret contract uses UTF-8 byte length');
  assert.equal(PUBLIC_VISITOR_BUDGET_DEFAULTS.dailyGlobal, 30);
});

test('production cloud snapshots reserve both head and history, preserve body and do not consume compute', async t => {
  const {db, env} = fixture(t), body = JSON.stringify({workspace: {padding: 'x'.repeat(70000)}, requestId: 'budget-probe'});
  const original = request('/api/production-workspaces', {body});
  assert.equal(await enforcePublicVisitorBudget(original, env, {now}), null);
  assert.equal(await original.text(), body);
  const expected = Buffer.byteLength(body) * 2;
  assert.equal(amount(db, 'storage:global', 'all'), expected);
  assert.equal(amount(db, 'compute:global'), 0);
  assert.equal(await enforcePublicVisitorBudget(request('/api/production-workspaces/production-' + 'a'.repeat(32), {method: 'PUT', body}), env, {now}), null);
  assert.equal(amount(db, 'storage:global', 'all'), expected * 2);
  const before = usage(db);
  for (const suffix of ['', '/status', '/production-' + 'a'.repeat(32), '/production-' + 'a'.repeat(32) + '/revisions/1'])
    assert.equal(await enforcePublicVisitorBudget(request('/api/production-workspaces' + suffix, {method: 'GET'}), {}), null);
  assert.deepEqual(usage(db), before);
});
test('production cloud writes remain subject to existing bounded body and cumulative public quotas', async t => {
  const {db, env} = fixture(t, {PUBLIC_STORAGE_TOTAL_BYTES: 130000});
  const body = JSON.stringify({workspace: {padding: 'x'.repeat(70000)}});
  const denied = await enforcePublicVisitorBudget(request('/api/production-workspaces', {body}), env, {now});
  assert.equal(denied.status, 429); assert.deepEqual(usage(db), []);
  const oversized = await enforcePublicVisitorBudget(request('/api/production-workspaces', {body: 'x'.repeat(2 * 1024 * 1024 + 1)}), env, {now});
  assert.equal(oversized.status, 413); assert.deepEqual(usage(db), []);
});

test('compact valid production defaults cannot under-reserve the actual SQLite head and history', async t => {
  const {db, env} = fixture(t), workspace = createDesignProduction();
  db.sqlite.exec(fs.readFileSync(new URL('../server/production-workspace-migrations.sql', import.meta.url), 'utf8'));
  workspace.parameters = Array.from({length: 3000}, (_, index) => ({
    id: 'p-' + index, label: 'parameter', discipline: 'structure', kind: 'number', unit: 'kN', value: 1, status: 'provisional'
  }));
  const body = JSON.stringify({workspace, requestId: 'compact-normalization'}), normalized = normalizeDesignProduction(workspace);
  const rawBytes = Buffer.byteLength(body), storedBytes = Buffer.byteLength(JSON.stringify(normalized));
  assert.ok(storedBytes > rawBytes); assert.ok(rawBytes * 2 > 64 * 1024);
  const original = request('/api/production-workspaces', {body});
  assert.equal(await enforcePublicVisitorBudget(original, env, {now}), null);
  assert.equal(amount(db, 'storage:global', 'all'), storedBytes * 2);
  const result = await createProductionWorkspaceService().fetch(original, env);
  assert.equal(result.status, 201); const saved = (await result.json()).record;
  const persisted = db.sqlite.prepare('SELECT (SELECT SUM(bytes) FROM production_workspaces) + (SELECT SUM(bytes) FROM production_workspace_revisions) AS n').get().n;
  assert.equal(saved.bytes, storedBytes); assert.equal(persisted, storedBytes * 2);
  assert.ok(amount(db, 'storage:global', 'all') >= persisted); assert.equal(amount(db, 'compute:global'), 0);
});
