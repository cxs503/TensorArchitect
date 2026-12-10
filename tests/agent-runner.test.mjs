import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {createAgentStore} from '../server/agent-store.js';
import {runAgentTaskStep, AGENT_SCENE_VALIDATION_VERSION} from '../server/agent-runner.js';
import {handleAgentRequest} from '../server/agent-service.js';
import {hashAgentValue} from '../server/agent-contract.js';
import {missionSHA256} from '../server/mission-store.js';
import {executeAgentModule, AGENT_MODULE_RUNTIME_VERSION} from '../server/agent-module-runtime.js';
import {createLocalAgentModuleExecutor} from '../scripts/agent-module-local-worker.mjs';

const owner='site:'+'a'.repeat(64), other='site:'+'b'.repeat(64);
const token='agent-fixture-secret-at-least-32-characters';
const inputSchema={type:'object',additionalProperties:false,required:['width','depth','treeCount','pathWidth'],properties:{width:{type:'number',minimum:40,maximum:200},depth:{type:'number',minimum:40,maximum:200},treeCount:{type:'integer',minimum:1,maximum:12},pathWidth:{type:'number',minimum:2,maximum:8}}};
const baseInput={width:80,depth:60,treeCount:4,pathWidth:3};
const criteria=[{id:'trees',type:'object-count',kind:'tree',min:3},{id:'accessible-width',type:'path-width',kind:'walkway',min:3},{id:'boundary',type:'within-site'}];
const source=`export default function(input) {
  const {width:w,depth:d,treeCount:n,pathWidth}=input;
  const objects=[
    {id:'lawn',name:'Lawn',kind:'green',geometry:{type:'polygon',points:[[4,4],[w*.48,4],[w*.48,d-4],[4,d-4]],z:0,height:.05},material:{color:'#5b9955'}},
    {id:'walkway',name:'Accessible walkway',kind:'walkway',geometry:{type:'path',points:[[w*.6,4],[w*.6,d-4]],width:pathWidth,z:.1,height:.08,closed:false},material:{color:'#d9cba2'}}
  ];
  for(let i=0;i<n;i++)objects.push({id:'tree-'+i,name:'Tree '+(i+1),kind:'tree',geometry:{type:'sphere',x:w*.8,y:n===1?d/2:5+i*(d-10)/(n-1),z:3,radius:1.5},material:{color:'#33774a'}});
  return {format:'tensorarchitect-agent-scene',version:1,name:'Parameterized park fixture',units:'m',site:{boundary:[[0,0],[w,0],[w,d],[0,d]]},objects,assumptions:['Reviewed local geometry fixture; not a surveyed site.']};
}`;
function planFor({input=baseInput,moduleId='',dependencyIds=[],checks=criteria}={}) {
  return {title:'Neighborhood park fixture',intent:'Create an accessible neighborhood park with at least three trees',summary:'Parameterize the site, lawn, path and trees and check their actual geometry.',assumptions:['Dimensions are concept assumptions, not a survey.'],criteriaJSON:JSON.stringify(checks),manualChecks:['Review design quality and local engineering requirements.'],capabilities:['scene.geometry','scene.analyze'],gaps:moduleId?[]:['A reusable parameterized park generator'],moduleStrategy:moduleId?'reuse':'develop',moduleId,inputJSON:JSON.stringify(input),moduleName:'Parameterized park generator',moduleDescription:'Creates reusable site, lawn, paths and trees from bounded dimensions.',inputSchemaJSON:JSON.stringify(inputSchema),dependencyIds};
}
function codeFor(moduleSource=source) {
  return {source:moduleSource,usage:'width/depth set the site dimensions; treeCount and pathWidth set actual output.',limitations:['Reviewed test fixture only; no engineering approval.'],testCases:[{name:'different-site',inputJSON:JSON.stringify({width:100,depth:70,treeCount:5,pathWidth:3})}]};
}
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};

function fixture(t) {
  const db=openCdeD1(':memory:',{migrate:false});db.sqlite.exec(fs.readFileSync(new URL('../server/agent-migrations.sql',import.meta.url),'utf8'));t.after(()=>db.close());
  const env={MISSION_DB:db,MISSION_SERVICE_TOKEN:token};
  const f={db,env,store:createAgentStore(env),input:structuredClone(baseInput),source,calls:[],executions:[],dispatches:[],localExecutor:createLocalAgentModuleExecutor({allowTrustedFixtures:true})};
  // The model is intentionally a deterministic test fixture, explicitly labelled
  // in persisted evidence. Source execution and scene analysis are never mocked.
  f.callModel=async(_env,args)=>{
    const kind=args.schemaName==='agent_task_plan'?'plan':'develop',context=JSON.parse(args.messages.at(-1).content),call={kind,context};f.calls.push(call);
    await f.beforeModel?.(call);
    const raw=kind==='plan'?(f.plan?await f.plan(context):planFor({input:f.input,moduleId:context.modules[0]?.id||''})):(f.code?await f.code(context):codeFor(f.source));
    return {content:JSON.stringify(raw),provider:'test-fixture',model:'reviewed-local-fixture-v1',requestId:`fixture-${f.calls.length}`,usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}};
  };
  f.execute=async(module,options)=>{
    const entry={source:module.source,input:structuredClone(options.input)};f.executions.push(entry);
    await f.beforeExecute?.(entry);
    const result=await executeAgentModule(module,{...options,localExecutor:f.localExecutor});entry.execution=result.execution;return result;
  };
  f.step=task=>runAgentTaskStep({id:task.id,ownerScope:task.ownerScope},env,{store:f.store,callModel:f.callModel,executeModule:f.execute});
  f.create=async(scope=owner,extra={})=>(await f.store.create(scope,{brief:'Design an accessible neighborhood park with at least three trees',idempotencyKey:crypto.randomUUID(),...extra})).task;
  f.api=(path,body,scope=owner,options={})=>handleAgentRequest(new Request(`https://agent.example/api/agent${path}`,{method:body===undefined?'GET':'POST',headers:{Authorization:`Bearer ${token}`,'X-Mission-Owner-Scope':scope,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,{}, {store:f.store,executeModule:f.execute,dispatch:async ref=>{f.dispatches.push(ref);return {scheduled:true};},...options});
  return f;
}
async function drain(f,initial) {
  let task=await f.store.get(initial.ownerScope,initial.id);
  for(let step=0;step<16&&['queued','running'].includes(task.status);step++)task=await f.step(task);
  assert.ok(!['queued','running'].includes(task.status),`task failed to settle: ${JSON.stringify({stage:task.stage,execution:task.execution,error:task.error})}`);
  return task;
}
async function oneAttempt(f,task) {task.budget.maxModuleAttempts=1;return f.store.save(task);}
const countCalls=(f,kind)=>f.calls.filter(call=>call.kind===kind).length;

test('first task develops, really executes, independently checks and retains a reusable module; next task only plans reuse',async t=>{
  const f=fixture(t),first=await drain(f,await f.create());
  assert.equal(first.status,'needs-review');assert.equal(first.error,null);assert.equal(first.analysis.engineeringApproved,false);
  assert.equal(first.analysis.counts.fail,0);assert.ok(first.analysis.counts.unknown>0);
  assert.equal(countCalls(f,'plan'),1);assert.equal(countCalls(f,'develop'),1);assert.equal(first.budget.modelCalls,2);
  assert.equal(first.module.reused,false);assert.equal(first.module.validation.status,'contract-verified');assert.equal(first.module.validation.runtimeVersion,AGENT_MODULE_RUNTIME_VERSION);assert.equal(first.module.validation.kernelVersion,AGENT_SCENE_VALIDATION_VERSION);
  assert.ok(first.module.validation.cases.length>=2);assert.ok(first.module.validation.cases.every(c=>c.executed&&c.runtime==='workerd-local'&&c.codeHash===first.module.codeHash));
  assert.equal(first.execution.lastRun.runtime,'workerd-local');assert.equal(first.execution.lastRun.executed,true);assert.equal(first.module.codeHash,await hashAgentValue(source));
  assert.ok(f.executions.length>=3);assert.ok(first.modelRuns.every(run=>run.provider==='test-fixture'));
  assert.equal(first.scene.objects.filter(object=>object.kind==='tree').length,baseInput.treeCount);
  for(const format of ['json','svg','obj','module','report','blender'])assert.ok(first.artifacts.some(a=>a.format===format));
  const firstHash=first.sceneHash,executions=f.executions.length;
  f.input={width:120,depth:90,treeCount:6,pathWidth:4};
  const second=await drain(f,await f.create(owner,{brief:'A larger neighborhood park with six trees'}));
  assert.equal(second.error,null);assert.equal(second.module.id,first.module.id);assert.equal(second.module.reused,true);assert.equal(second.module.reuseCount,1);
  assert.equal(countCalls(f,'develop'),1,'reuse must not cause source generation');assert.equal(countCalls(f,'plan'),2);assert.equal(second.budget.modelCalls,1);
  assert.equal(f.executions.length,executions+1,'the new input must still run and be checked');assert.notEqual(second.sceneHash,firstHash);
  assert.equal(second.scene.objects.filter(object=>object.kind==='tree').length,6);assert.equal(second.analysis.counts.fail,0);
  assert.deepEqual((await f.store.getVersion(owner,first.id,1)).scene,first.scene);
  const terminalRevision=second.revision,terminalCalls=f.calls.length;await f.step(second);
  assert.equal((await f.store.get(owner,second.id)).revision,terminalRevision);assert.equal(f.calls.length,terminalCalls);assert.equal((await f.store.getModule(owner,first.module.id)).reuseCount,1);
});

test('reuse repeats this task requirements and preserves a failed current result without promoting it',async t=>{
  const f=fixture(t),first=await drain(f,await f.create());
  f.plan=()=>planFor({moduleId:first.module.id,checks:[{id:'new-count',type:'object-count',kind:'tree',min:99}]});
  let next=await f.create(owner,{brief:'The new task requires 99 trees'});next.budget.maxModuleAttempts=0;next=await f.store.save(next);
  const failed=await drain(f,next);
  assert.equal(failed.status,'needs-review');assert.equal(failed.error.code,'scene_checks_failed');assert.equal(failed.analysis.checks.find(c=>c.id==='new-count').status,'fail');
  assert.ok(failed.scene.objects.length>0);assert.equal(failed.artifacts.length,0);assert.equal(failed.execution.lastRun.executed,true);
  assert.equal((await f.store.getModule(owner,first.module.id)).reuseCount,0,'failed new input must not be counted as successful reuse');
  assert.equal((await f.store.listModules(owner)).length,1);assert.equal(countCalls(f,'develop'),1);
  assert.equal((await f.store.getVersion(owner,failed.id,1)).error.code,'scene_checks_failed');
});

test('an actual rejected scene is retained for review but never registered as a verified tool',async t=>{
  const f=fixture(t);f.input={...baseInput,treeCount:1};
  const failed=await drain(f,await oneAttempt(f,await f.create()));
  assert.equal(failed.status,'needs-review');assert.equal(failed.error.code,'scene_checks_failed');assert.ok(failed.scene);assert.equal(failed.analysis.counts.fail,1);
  assert.equal(failed.module,null);assert.deepEqual(await f.store.listModules(owner),[]);assert.equal(failed.artifacts.length,0);
  assert.equal(failed.execution.lastRun.runtime,'workerd-local');assert.ok(failed.execution.draftModule.source);
  const saved=await f.store.getVersion(owner,failed.id,1);assert.equal(saved.sceneHash,failed.sceneHash);assert.equal(saved.budget.modelCalls,2);
});

test('actual check failure requests new source, preserving the repair history without repeating planning',async t=>{
  const f=fixture(t);let attempts=0;
  f.code=()=>codeFor(++attempts===1?source.replace('treeCount:n','treeCount:ignored').replace('const objects=[','const n=1;\n  const objects=['):source);
  const result=await drain(f,await f.create());
  assert.equal(result.error,null);assert.equal(result.analysis.counts.fail,0);assert.equal(result.module.codeHash,await hashAgentValue(source));
  assert.equal(countCalls(f,'plan'),1);assert.equal(countCalls(f,'develop'),2);assert.equal(result.budget.modelCalls,3);assert.equal(result.budget.moduleAttempts,2);
  const repair=result.events.find(event=>event.type==='module.repair_requested');assert.ok(repair);
  const failure=JSON.parse(repair.data.reason).find(check=>check.code==='object-count');assert.ok(failure);assert.deepEqual(failure.objectIds,['tree-0']);
  assert.equal(f.calls.filter(call=>call.kind==='develop')[1].context.actualFailure,repair.data.reason);
  assert.equal((await f.store.listModules(owner)).length,1);
});

test('a constant scene cannot pass reusable parameter-response coverage merely by declaring a schema',async t=>{
  const f=fixture(t);f.source=source.replace('const {width:w,depth:d,treeCount:n,pathWidth}=input;','const w=80,d=60,n=4,pathWidth=3;');
  const result=await drain(f,await oneAttempt(f,await f.create()));
  assert.equal(result.status,'needs-review');assert.equal(result.error.code,'module_ignores_input');assert.equal(result.analysis.counts.fail,0);
  assert.ok(result.scene);assert.equal(result.module,null);assert.deepEqual(await f.store.listModules(owner),[]);
  assert.ok(f.executions.length>=3,'the rejection comes from real alternative-input execution');
});

test('unavailable execution and forged model approval cannot become successful module evidence',async t=>{
  const missing=fixture(t);missing.localExecutor=undefined;
  const unavailable=await drain(missing,await oneAttempt(missing,await missing.create()));
  assert.equal(unavailable.status,'failed');assert.equal(unavailable.error.code,'module_runtime_unconfigured');assert.equal(unavailable.scene,null);assert.equal(unavailable.module,null);assert.deepEqual(await missing.store.listModules(owner),[]);
  const unavailableReport=await missing.api(`/tasks/${unavailable.id}/artifacts/report?iteration=1`);assert.equal(unavailableReport.status,200);assert.equal((await unavailableReport.json()).engineeringApproved,false);
  const forged=fixture(t);forged.source=source.replace("return {format:'tensorarchitect-agent-scene'","return {engineeringApproved:true,format:'tensorarchitect-agent-scene'");
  const rejected=await drain(forged,await oneAttempt(forged,await forged.create()));
  assert.equal(rejected.status,'failed');assert.equal(rejected.scene,null);assert.equal(rejected.module,null);assert.ok(rejected.error);
  assert.deepEqual(await forged.store.listModules(owner),[]);assert.equal(forged.executions[0].execution.executed,true,'source ran; independent scene normalization rejected its claimed approval');
});

test('a public result larger than its durable snapshot budget ends with an explicit retained capacity error',async t=>{
  const f=fixture(t),scope='public:'+'c'.repeat(64);
  f.plan=()=>planFor({checks:[{id:'objects',type:'object-count',min:1}]});
  f.source=`export default function(input){const {width:w,depth:d}=input;return {format:'tensorarchitect-agent-scene',version:1,name:'Valid bounded but storage-heavy fixture',units:'m',site:{boundary:[[0,0],[w,0],[w,d],[0,d]]},assumptions:['Reviewed local test fixture'],objects:Array.from({length:500},(_,i)=>({id:'object-'+i,name:'Object '+i,kind:'planting',description:'fixture '.repeat(100),geometry:{type:'box',x:(i%25+.1)*w/25,y:(Math.floor(i/25)+.1)*d/20,z:0,width:w/50,depth:d/40,height:.1},material:{color:'#337755'}}))};}`;
  const initial=await oneAttempt(f,await f.create(scope)),result=await drain(f,initial);
  assert.equal(result.status,'failed');assert.equal(result.error.code,'task_capacity');assert.equal(result.stage,'finished');
  assert.equal(result.budget.modelCalls,2);assert.equal(result.artifacts.length,0);assert.equal(result.scene,null);assert.equal(result.analysis,null);
  assert.equal((await f.store.getModule(scope,result.module.id)).source,f.source,'the exact verified source survives in the tool registry');
  assert.equal(result.execution.lastRun.executed,true);assert.equal(result.execution.rejectedOutput.objectCount,500);assert.equal(result.execution.rejectedOutput.outputHash,result.execution.lastRun.outputHash);
  const retained=await f.store.getVersion(scope,result.id,1);assert.equal(retained.error.code,'task_capacity');
  const executions=f.executions.length;await f.step(result);assert.equal(f.executions.length,executions,'known capacity failure must not replay execution or become outcome-unknown');
});

test('oversized planning or code responses retain completed provider evidence without repeated charging',async t=>{
  for(const kind of ['plan','develop']){
    const f=fixture(t),scope='public:'+(kind==='plan'?'d':'e').repeat(64);
    if(kind==='plan')f.plan=()=>({...planFor(),summary:'中'.repeat(118000)});
    else f.code=()=>({...codeFor(),usage:'中'.repeat(118000)});
    const result=await drain(f,await f.create(scope));
    assert.equal(result.status,'failed');assert.equal(result.error.code,'task_capacity');assert.equal(result.budget.modelCalls,kind==='plan'?1:2);assert.equal(f.executions.length,0);
    assert.ok(result.modelRuns.every(run=>run.status==='completed'));assert.equal(result.execution.rejectedOutput.modelResponse.kind,kind);assert.equal(result.execution.rejectedOutput.modelResponse.responseHash,result.modelRuns.at(-1).responseHash);
    if(kind==='develop')assert.equal(result.execution.draftModule.source,source);
    const calls=f.calls.length;await f.step(result);assert.equal(f.calls.length,calls);assert.equal((await f.store.getVersion(scope,result.id,1)).error.code,'task_capacity');
  }
});

test('a parameterized fixture can compose a privately retrieved verified dependency and retain both hashes',async t=>{
  const f=fixture(t),base=await drain(f,await f.create());
  f.plan=()=>planFor({dependencyIds:[base.module.id],input:{...baseInput,width:90}});
  f.source=`import buildBase from './deps/${base.module.id}.js'; export default function(input){const scene=buildBase(input);scene.name='Composed park fixture';return scene;}`;
  const composite=await drain(f,await f.create(owner,{brief:'Compose a new reusable park tool from the verified generator'}));
  assert.equal(composite.error,null);assert.equal(composite.module.reused,false);assert.notEqual(composite.module.id,base.module.id);
  assert.equal(composite.module.dependencies.length,1);assert.equal(composite.module.dependencies[0].id,base.module.id);assert.equal(composite.module.dependencies[0].codeHash,base.module.codeHash);
  assert.notEqual(composite.module.validation.dependencyHash,base.module.validation.dependencyHash);assert.ok(composite.module.validation.cases.every(c=>c.dependencyHash===composite.module.validation.dependencyHash&&c.runtime==='workerd-local'));
  assert.equal((await f.store.listModules(owner)).length,2);assert.equal(f.calls.filter(c=>c.kind==='develop').at(-1).context.dependencies[0].specifier,`deps/${base.module.id}.js`);
});

test('another owner cannot select a module or attach it as a dependency, even if its ID is known',async t=>{
  const f=fixture(t),base=await drain(f,await f.create()),executions=f.executions.length,codegens=countCalls(f,'develop');
  f.plan=()=>planFor({moduleId:base.module.id});
  const reuse=await drain(f,await f.create(other));assert.equal(reuse.status,'failed');assert.equal(reuse.error.code,'module_not_found');
  assert.deepEqual(f.calls.at(-1).context.modules,[]);assert.equal(f.executions.length,executions);
  f.plan=()=>planFor({dependencyIds:[base.module.id]});
  const dependency=await drain(f,await f.create(other));assert.equal(dependency.status,'failed');assert.equal(dependency.error.code,'module_not_found');assert.equal(countCalls(f,'develop'),codegens);
  assert.equal((await f.api(`/modules/${base.module.id}`,undefined,other)).status,404);
});

test('active model re-entry neither charges again nor marks the in-flight request failed',async t=>{
  const f=fixture(t),entered=deferred(),release=deferred();let active=true;
  f.beforeModel=async call=>{if(active&&call.kind==='plan'){active=false;entered.resolve();await release.promise;}};
  const task=await f.create(),pending=f.step(task);await entered.promise;
  try{
    const reentry=await f.step(task);assert.equal(reentry.status,'running');assert.equal(reentry.budget.modelCalls,1);assert.equal(countCalls(f,'plan'),1);assert.equal(reentry.error,null);
  }finally{release.resolve();await pending.catch(()=>{});}
  const result=await pending;assert.equal(result.execution.step,'develop');assert.equal(result.modelRuns[0].status,'completed');assert.equal(result.budget.modelCalls,1);
});

test('persisted model response survives a stage transition conflict without a second model call or budget charge',async t=>{
  const f=fixture(t),originalSave=f.store.save.bind(f.store);let interrupted='capability.development';
  f.store.save=async(task,event)=>{if(event?.type===interrupted){interrupted=null;throw Object.assign(new Error('Injected transition conflict after response persistence'),{code:'revision_conflict'});}return originalSave(task,event);};
  let task=await f.create();await assert.rejects(f.step(task),{code:'revision_conflict'});
  task=await f.step(task);assert.equal(task.execution.step,'develop');assert.equal(countCalls(f,'plan'),1);assert.equal(task.budget.modelCalls,1);
  interrupted='module.source_ready';await assert.rejects(f.step(task),{code:'revision_conflict'});
  task=await f.step(task);assert.equal(task.execution.step,'execute');assert.equal(countCalls(f,'develop'),1);assert.equal(task.budget.modelCalls,2);assert.equal(task.budget.moduleAttempts,1);
});

test('an expired model reservation is retained as unknown and is never silently reissued',async t=>{
  const f=fixture(t);let task=await f.create();
  task.budget.modelCalls=1;task.modelRuns=[{id:'fixture-interrupted-run',iteration:1,kind:'plan',status:'running',startedAt:'2000-01-01T00:00:00.000Z'}];task.status='running';task=await f.store.save(task);
  const failed=await f.step(task);assert.equal(failed.status,'failed');assert.equal(failed.error.code,'model_outcome_unknown');assert.equal(failed.modelRuns[0].status,'interrupted');assert.equal(failed.modelRuns[0].outcome,'unknown');assert.equal(failed.budget.modelCalls,1);assert.equal(f.calls.length,0);
  assert.equal((await f.store.getVersion(owner,task.id,1)).modelRuns.length,1);
});

test('overlapping reuse execution is reserved once and cannot increment reuse twice',async t=>{
  const f=fixture(t),base=await drain(f,await f.create());let task=await f.create(owner,{brief:'Reuse once under duplicate execution requests'});task=await f.step(task);assert.equal(task.execution.step,'execute');
  const entered=deferred(),release=deferred();let hold=true;const executions=f.executions.length;
  f.beforeExecute=async()=>{if(hold){hold=false;entered.resolve();await release.promise;}};
  const pending=f.step(task);await entered.promise;
  try{
    const reentry=await f.step(task);assert.equal(reentry.status,'running');assert.equal(f.executions.length,executions+1);assert.equal(reentry.error,null);
  }finally{release.resolve();await pending.catch(()=>{});}
  const result=await pending;assert.equal(result.execution.step,'deliver');assert.equal((await f.store.getModule(owner,base.module.id)).reuseCount,1);
  const delivered=await drain(f,result);assert.equal(delivered.module.reused,true);assert.equal(f.executions.length,executions+1);assert.equal(countCalls(f,'develop'),1);
});

test('two independent reuses of one asset commit unique counts and their geometry together',async t=>{
  const f=fixture(t),base=await drain(f,await f.create());
  const jobs=await Promise.all([90,95].map(async width=>{
    const result=await f.api('/modules/'+base.module.id+'/run',{input:{...baseInput,width}});
    return {id:(await result.json()).task.id,ownerScope:owner};
  }));
  const saved=await Promise.all(jobs.map(job=>f.step(job)));
  assert.deepEqual(saved.map(task=>task.module.reuseCount).sort(),[1,2]);
  for(const task of saved){
    assert.equal(task.execution.step,'deliver');assert.ok(task.sceneHash);
    assert.equal(task.events.at(-1).data.reuseCount,task.module.reuseCount);
  }
  await Promise.all(jobs.map(job=>drain(f,job)));
  assert.equal((await f.store.getModule(owner,base.module.id)).reuseCount,2);
});

test('a provider response with invalid JSON retains its metered usage and request identity',async t=>{
  const f=fixture(t),body='invalid JSON response',usage={inputTokens:19,outputTokens:4,totalTokens:23};
  f.callModel=async()=>({content:body,provider:'test-fixture',model:'invalid-response-fixture',requestId:'metered-invalid',usage});
  const stopped=await f.step(await f.create()),run=stopped.modelRuns[0];
  assert.equal(stopped.status,'failed');assert.equal(stopped.budget.modelCalls,1);assert.equal(run.status,'failed');
  assert.equal(run.requestId,'metered-invalid');assert.deepEqual(run.usage,usage);assert.equal(run.responseHash,await hashAgentValue(body));
  assert.equal((await f.store.getVersion(owner,stopped.id,1)).modelRuns[0].executed,true);
});

test('direct module runs bind idempotency to input and requirements while avoiding all model calls',async t=>{
  const f=fixture(t),base=await drain(f,await f.create()),calls=f.calls.length;
  const body={title:'Direct reuse fixture',input:{...baseInput,width:96},requirements:{intent:'Reuse for a new site',assumptions:[],criteria,manualChecks:['Review engineering suitability.']},idempotencyKey:'direct-run-1'};
  const response=await f.api(`/modules/${base.module.id}/run`,body);assert.equal(response.status,202);const created=(await response.json()).task;
  const retry=await f.api(`/modules/${base.module.id}/run`,body);assert.equal(retry.status,200);assert.equal((await retry.json()).task.id,created.id);
  const changedInput=await f.api(`/modules/${base.module.id}/run`,{...body,input:{...body.input,width:110}});assert.equal(changedInput.status,409);assert.equal((await changedInput.json()).error.code,'idempotency_conflict');
  const changedRequirements=await f.api(`/modules/${base.module.id}/run`,{...body,requirements:{...body.requirements,criteria:[...criteria,{id:'more-trees',type:'object-count',kind:'tree',min:9}]}});assert.equal(changedRequirements.status,409);
  assert.equal((await f.api(`/modules/${base.module.id}/run`,body,other)).status,404);
  const result=await drain(f,{id:created.id,ownerScope:owner});assert.equal(result.error,null);assert.equal(result.budget.modelCalls,0);assert.equal(f.calls.length,calls);assert.equal(result.module.reused,true);assert.equal(result.analysis.counts.fail,0);
});

test('project parameter selection preserves the registered checks and falls back for different work',async t=>{
  const f=fixture(t);
  const originalBrief='Compare 2 m and 3 m against a minimum of 3 m.';
  const projectBasis={projectId:'platform-scalar',dossierId:'dossier-survey',sourceRevision:6,briefSHA256:await missionSHA256(originalBrief)};
  const schema={type:'object',additionalProperties:false,required:['pathWidth'],properties:{pathWidth:{type:'number',minimum:2,maximum:8}}};
  const scalar=source.replace('export default function(input)','function design(input)')+
    '\nexport default function(input){return design({...'+JSON.stringify(baseInput)+',pathWidth:input.pathWidth});}';
  const requirements={intent:originalBrief,assumptions:[],criteria,manualChecks:['Check existing conditions.']};
  const parent=await f.create(owner,{brief:originalBrief+' Run the 2 m option.',projectBasis});
  await f.step(parent);
  const submission={name:'A scoped width module',description:'Change just path width',source:scalar,
    inputSchema:schema,input:{pathWidth:3},testCases:[{name:'wider path',input:{pathWidth:4}}],projectBasis,requirements,goalTaskId:parent.id};
  assert.equal((await f.api('/modules',{...submission,projectBasis:{...projectBasis,sourceRevision:7}})).status,409);
  const init=await (await f.api('/modules',submission)).json();
  const base=await drain(f,{id:init.task.id,ownerScope:owner});assert.ok(base.module?.id);
  const original=f.callModel,choices=[];
  let value=2,choice=base.module.id;
  f.callModel=async(env,args)=>{
    if(args.schemaName!=='agent_project_module_selection')return original(env,args);
    choices.push(args);
    return {content:JSON.stringify({selectedModule:choice,value,reason:'Explicit test choice'}),provider:'test-fixture',model:'selection-fixture',usage:null};
  };
  const fixed=await drain(f,parent);assert.equal(base.module.createdBy.goalTaskId,fixed.id);
  assert.equal(choices.length,1);assert.equal(fixed.status,'needs-review');assert.equal(fixed.error.code,'scene_checks_failed');
  assert.equal(fixed.budget.modelCalls,1);assert.equal(fixed.plan.input.pathWidth,2);assert.deepEqual(fixed.requirements.criteria,criteria);
  assert.deepEqual(fixed.plan.criteriaSource,{taskId:base.id,revision:base.revision,requirementsHash:base.requirementsHash});
  assert.ok(fixed.requirements.manualChecks.includes(requirements.manualChecks[0]));
  const unrelated=await f.create(owner,{brief:'Another site',projectBasis:{...projectBasis,dossierId:'dossier-other'}});
  await f.step(unrelated);assert.equal(choices.length,1);
  value=100;
  const outOfRange=await f.step(await f.create(owner,{brief:'Change the path width to 100 metres',projectBasis}));
  assert.equal(outOfRange.execution.step,'plan');assert.equal(outOfRange.module,null);
  assert.ok(outOfRange.events.some(e=>e.type==='module.project_selection_deferred'));
  value=3;
  const mismatch=await f.step(await f.create(owner,{brief:originalBrief+' Check the 2 m option again.',projectBasis}));
  assert.equal(mismatch.execution.step,'plan');assert.equal(mismatch.module,null,'a threshold from the original brief must not replace the requested input');
  choice='none';
  const requiresNewDesign=await f.step(await f.create(owner,{brief:'Provide a different type of geometry at 2 metres with new requirements',projectBasis}));
  assert.equal(requiresNewDesign.execution.step,'plan');assert.equal(requiresNewDesign.budget.modelCalls,1);
  await f.step(requiresNewDesign);assert.equal(choices.length,4,'fallback retains its planning step across a restart');
});

test('a municipal project plan retains its evidence basis and uses the full tool index for discovery',async t=>{
  const f=fixture(t);
  const projectBasis={projectId:'platform-park',dossierId:'dossier-municipal',sourceRevision:21,briefSHA256:'f'.repeat(64)};
  const task=await f.create(owner,{brief:'从市政资料读取场地边界与步道中心线，比较设计宽度。',projectBasis});
  const gap=await f.step(task);assert.ok(gap.events.some(event=>event.type==='capability.inventory_empty'));
  await f.step(gap);
  const context=f.calls[0].context;
  assert.deepEqual(context.projectBasis,projectBasis);assert.ok(context.availableToolIds.includes('scene.import.park-gis'));
  assert.ok(context.availableToolIds.length>context.tools.length);assert.ok(context.tools.some(tool=>tool.id==='scene.import.park-gis'));
  assert.equal((await f.api('/tasks/'+task.id+'?projectId=platform-park')).status,200);
  assert.equal((await f.api('/tasks/'+task.id+'?projectId=platform-unrelated')).status,404);
});

test('a direct run preserves the selected asset and failed design criteria for download',async t=>{
  const f=fixture(t),base=await drain(f,await f.create()),calls=f.calls.length;
  const {task}=await (await f.api('/modules/'+base.module.id+'/run',{input:baseInput,
    requirements:{intent:'Check the chosen design',assumptions:[],criteria:[{id:'trees',type:'object-count',kind:'tree',min:99}],manualChecks:[]}})).json();
  const before=await f.api('/tasks/'+task.id+'/artifacts/json');
  assert.equal(before.status,409);assert.equal((await before.json()).error.code,'artifact_unavailable');
  const result=await drain(f,{id:task.id,ownerScope:owner});
  assert.equal(result.status,'needs-review');assert.equal(result.module.id,base.module.id);assert.deepEqual(result.plan.input,baseInput);
  assert.equal(result.error.code,'scene_checks_failed');assert.equal(f.calls.length,calls);
  const response=await f.api('/tasks/'+task.id+'/artifacts/json?iteration=1');
  assert.equal(response.status,200);assert.equal((await response.json()).report.sceneHash,result.sceneHash);
});

test('an external agent can submit source, execute real verification and register without any platform model call',async t=>{
  const f=fixture(t),body={name:'External agent park tool',description:'Reviewed fixture submitted through the Agent tool API',source,inputSchema,input:baseInput,testCases:[{name:'larger-site',input:{...baseInput,width:100}}],requirements:{intent:'Validate the submitted park tool',assumptions:[],criteria,manualChecks:[]},dependencyIds:[],idempotencyKey:'external-agent-tool'};
  const response=await f.api('/modules',body);assert.equal(response.status,202);const pending=(await response.json()).task;
  assert.equal(pending.development.status,'unverified');assert.equal(pending.development.source,source);assert.equal(pending.budget.maxModelCalls,0);
  const replay=await f.api('/modules',body);assert.equal(replay.status,200);assert.equal((await replay.json()).task.id,pending.id);
  const changed=await f.api('/modules',{...body,source:source+'\n// different source'});assert.equal(changed.status,409);
  const result=await drain(f,{id:pending.id,ownerScope:owner});assert.equal(result.error,null);assert.equal(result.module.createdBy.kind,'agent-supplied');assert.equal(result.module.validation.status,'contract-verified');assert.equal(result.budget.modelCalls,0);assert.equal(f.calls.length,0);assert.ok(result.module.validation.cases.every(c=>c.runtime==='workerd-local'&&c.executed));
  const foreign=await f.api('/modules',{...body,dependencyIds:[result.module.id],idempotencyKey:'foreign-dependency'},other);assert.equal(foreign.status,404);
});

test('failed external source stays unverified and never starts platform code generation',async t=>{
  const f=fixture(t),broken='export default function(){throw new Error("reviewed fixture execution failure");}';
  const response=await f.api('/modules',{name:'Failing supplied module',description:'Reviewed source failure fixture',source:broken,inputSchema,input:baseInput,testCases:[{name:'different-input',input:{...baseInput,width:100}}],dependencyIds:[],idempotencyKey:'external-source-failure'});assert.equal(response.status,202);const pending=(await response.json()).task;
  const result=await drain(f,{id:pending.id,ownerScope:owner});assert.equal(result.status,'failed');assert.equal(result.error.code,'module_execution_failed');assert.equal(result.budget.modelCalls,0);assert.equal(f.calls.length,0);assert.equal(result.module,null);assert.equal(result.execution.draftModule.source,broken);assert.deepEqual(await f.store.listModules(owner),[]);
  const report=await f.api(`/tasks/${result.id}/artifacts/report?iteration=1`);assert.equal(report.status,200);const payload=await report.json();assert.equal(payload.unverifiedModule.source,broken);assert.equal(payload.unverifiedModule.status,'unverified');assert.equal(payload.executionFailure.executed,false);assert.equal(payload.engineeringApproved,false);
});

test('feedback creates a new version, reuses the module, preserves previous artifacts and is idempotent',async t=>{
  const f=fixture(t),first=await drain(f,await f.create()),firstHash=first.sceneHash,firstRevision=first.revision,calls=f.calls.length;
  f.input={width:110,depth:80,treeCount:7,pathWidth:4};
  const feedback={feedback:'Widen the park and provide seven trees and a four-metre path.',expectedRevision:firstRevision,idempotencyKey:'feedback-v2'};
  const response=await f.api(`/tasks/${first.id}/continue`,feedback);assert.equal(response.status,202);const pending=(await response.json()).task;
  assert.equal(pending.iteration,2);assert.equal(pending.status,'queued');assert.equal(pending.brief,first.brief);assert.equal(pending.iterations[0].sceneHash,firstHash);
  assert.equal(pending.scene,null);assert.equal(pending.analysis,null);assert.equal(pending.sceneHash,null,'a previous scene must not be presented as the new iteration result');
  const retry=await f.api(`/tasks/${first.id}/continue`,feedback);assert.equal(retry.status,200);assert.equal((await retry.json()).task.iteration,2);
  const changed=await f.api(`/tasks/${first.id}/continue`,{...feedback,feedback:'Different feedback'});assert.equal(changed.status,409);
  const result=await drain(f,{id:first.id,ownerScope:owner});assert.equal(result.iteration,2);assert.equal(result.module.id,first.module.id);assert.equal(result.module.reused,true);assert.notEqual(result.sceneHash,firstHash);assert.equal(f.calls.length,calls+1);assert.equal(countCalls(f,'develop'),1);assert.equal(result.budget.modelCalls,first.budget.modelCalls+1);
  const previous=await f.store.getVersion(owner,first.id,1);assert.equal(previous.sceneHash,firstHash);assert.equal(previous.revision,firstRevision);assert.equal(previous.scene.objects.filter(o=>o.kind==='tree').length,4);
  assert.equal((await f.store.getVersion(owner,first.id,2)).scene.objects.filter(o=>o.kind==='tree').length,7);
  const oldArtifact=await f.api(`/tasks/${first.id}/artifacts/json?iteration=1`);assert.equal(oldArtifact.status,200);const old=await oldArtifact.json();assert.equal(old.report.sceneHash,firstHash);assert.equal(old.report.engineeringApproved,false);
  const currentArtifact=await f.api(`/tasks/${first.id}/artifacts/report?iteration=2`);assert.equal(currentArtifact.status,200);assert.equal((await currentArtifact.json()).sceneHash,result.sceneHash);
  assert.equal((await f.api(`/tasks/${first.id}/artifacts/json?iteration=1`,undefined,other)).status,404);
  assert.equal((await f.api(`/tasks/${first.id}/artifacts/json?iteration=1&revision=${firstRevision+1}`)).status,409);
});

test('terminal result and version remain retrievable if the follow-up archive call is interrupted',async t=>{
  const f=fixture(t),archive=f.store.archive.bind(f.store);let inject=true;
  f.store.archive=async task=>{if(inject){inject=false;throw new Error('Injected interruption after terminal task save');}return archive(task);};
  const result=await drain(f,await f.create());assert.equal(result.error,null);assert.equal(result.stage,'finished');
  const version=await f.store.getVersion(owner,result.id,1);assert.equal(version.sceneHash,result.sceneHash);assert.equal(version.revision,result.revision);
  const artifact=await f.api(`/tasks/${result.id}/artifacts/json?iteration=1`);assert.equal(artifact.status,200);assert.equal((await artifact.json()).report.sceneHash,result.sceneHash);
  assert.equal(countCalls(f,'develop'),1);
});

test('model errors and exhausted budgets retain their real history without repeated charging',async t=>{
  const failed=fixture(t);failed.beforeModel=()=>{throw Object.assign(new Error('Injected fixture provider failure'),{code:'fixture_provider_failure'});};
  const task=await drain(failed,await failed.create());assert.equal(task.status,'failed');assert.equal(task.error.code,'fixture_provider_failure');assert.equal(task.budget.modelCalls,1);assert.equal(task.modelRuns[0].status,'failed');assert.equal(task.module,null);
  await failed.step(task);assert.equal(failed.calls.length,1);assert.equal((await failed.store.getVersion(owner,task.id,1)).budget.modelCalls,1);
  const exhausted=fixture(t);let capped=await exhausted.create();capped.budget.maxModelCalls=0;capped=await exhausted.store.save(capped);
  capped=await exhausted.step(capped);assert.equal(capped.status,'failed');assert.equal(capped.error.code,'budget_exhausted');assert.equal(capped.budget.modelCalls,0);assert.equal(exhausted.calls.length,0);
});

const withoutRuntime={executeModule:undefined,localExecutor:undefined,dispatch:undefined};
const tableCounts=f=>Object.fromEntries(['agent_tasks','agent_task_versions','agent_modules'].map(table=>[table,f.db.sqlite.prepare('SELECT COUNT(*) AS n FROM '+table).get().n]));
async function expectRuntimeUnavailable(response) {
  assert.equal(response.status,503);
  const payload=await response.json();assert.equal(payload.error.code,'module_runtime_unconfigured');
  assert.match(payload.error.message,/执行/);return payload;
}

test('missing module runtime rejects new goals and supplied modules before persisting or dispatching',async t=>{
  const f=fixture(t),before=tableCounts(f);
  const requests=[
    ['/tasks',{brief:'A goal needing an isolated module',idempotencyKey:'unavailable-goal'}],
    ['/modules',{name:'Unavailable submitted module',description:'Explicit reviewed fixture',source,inputSchema,input:baseInput,testCases:[{name:'different-input',input:{...baseInput,width:100}}],idempotencyKey:'unavailable-submission'}]
  ];
  for(const [path,body] of requests)await expectRuntimeUnavailable(await f.api(path,body,owner,withoutRuntime));
  assert.deepEqual(tableCounts(f),before);assert.equal(f.dispatches.length,0);assert.equal(f.calls.length,0);assert.equal(f.executions.length,0);
});

test('missing runtime rejects reuse and continuation without changing existing results, budgets or versions',async t=>{
  const f=fixture(t),completed=await drain(f,await f.create()),snapshot=await f.store.get(owner,completed.id);
  const before=tableCounts(f),modelCalls=f.calls.length,executions=f.executions.length,reuseCount=(await f.store.getModule(owner,completed.module.id)).reuseCount;
  await expectRuntimeUnavailable(await f.api('/modules/'+completed.module.id+'/run',{input:{...baseInput,width:100},idempotencyKey:'unavailable-reuse'},owner,withoutRuntime));
  await expectRuntimeUnavailable(await f.api('/tasks/'+completed.id+'/continue',{feedback:'Keep the existing result until execution is available',expectedRevision:completed.revision,idempotencyKey:'unavailable-continue'},owner,withoutRuntime));
  assert.deepEqual(await f.store.get(owner,completed.id),snapshot);assert.deepEqual(tableCounts(f),before);
  assert.equal((await f.store.getModule(owner,completed.module.id)).reuseCount,reuseCount);
  assert.equal(f.dispatches.length,0);assert.equal(f.calls.length,modelCalls);assert.equal(f.executions.length,executions);
  for(const path of ['/tasks','/modules','/modules/'+completed.module.id,'/tasks/'+completed.id,'/tasks/'+completed.id+'/artifacts/json?iteration=1']){
    const response=await f.api(path,undefined,owner,withoutRuntime);assert.equal(response.status,200,path);
  }
});

test('continue idempotency replay stays read-only when the runtime becomes unavailable',async t=>{
  const f=fixture(t),completed=await drain(f,await f.create());
  const feedback={feedback:'A saved continuation request',expectedRevision:completed.revision,idempotencyKey:'saved-continue'};
  const started=await f.api('/tasks/'+completed.id+'/continue',feedback);assert.equal(started.status,202);
  const snapshot=await f.store.get(owner,completed.id),before=tableCounts(f),dispatches=f.dispatches.length;
  const replay=await f.api('/tasks/'+completed.id+'/continue',feedback,owner,withoutRuntime);
  assert.equal(replay.status,200);assert.equal((await replay.json()).task.revision,snapshot.revision);
  assert.deepEqual(await f.store.get(owner,completed.id),snapshot);assert.deepEqual(tableCounts(f),before);assert.equal(f.dispatches.length,dispatches);
});

test('custom execution admission requires a paired dispatcher and actual executor, or a native loader',async t=>{
  const f=fixture(t),dispatch=async ref=>{f.dispatches.push(ref);return {scheduled:true};};
  const denied=[
    {dispatch},
    {executeModule:f.execute},
    {localExecutor:f.localExecutor},
    {dispatch,executeModule:executeAgentModule}
  ];
  for(const [index,options] of denied.entries())await expectRuntimeUnavailable(await f.api('/tasks',{brief:'Incomplete custom executor configuration',idempotencyKey:'denied-'+index},owner,{...withoutRuntime,...options}));
  assert.equal(tableCounts(f).agent_tasks,0);assert.equal(f.dispatches.length,0);
  for(const [index,options] of [{dispatch,executeModule:f.execute},{dispatch,localExecutor:f.localExecutor}].entries()){
    const response=await f.api('/tasks',{brief:'Explicit custom runtime admission',idempotencyKey:'custom-'+index},owner,{...withoutRuntime,...options});
    assert.equal(response.status,202);
  }
  for(const kind of ['load','get']){
    f.env.AGENT_MODULE_LOADER={[kind](){throw new Error('API admission must not execute the native loader');}};
    const response=await f.api('/tasks',{brief:'Native runtime admission',idempotencyKey:'native-'+kind},owner,{...withoutRuntime,dispatch});
    assert.equal(response.status,202);
  }
  assert.equal(tableCounts(f).agent_tasks,4);assert.equal(f.dispatches.length,4);assert.equal(f.calls.length,0);assert.equal(f.executions.length,0);
});

test('missing runtime leaves capability reads and direct builtin tools available',async t=>{
  const f=fixture(t);
  const status=await f.api('/status',undefined,owner,withoutRuntime);assert.equal(status.status,200);
  const capability=await status.json();assert.equal(capability.configured,false);assert.equal(capability.runtime.configured,false);assert.equal(capability.capabilities.onDemandModuleDevelopment,false);assert.equal(capability.capabilities.externalModuleSubmission,false);
  const tools=await f.api('/tools',undefined,owner,withoutRuntime);assert.equal(tools.status,200);assert.ok((await tools.json()).tools.some(tool=>tool.id==='sketch.import.dxf'));
  const text=fs.readFileSync(new URL('../examples/sketch-intake/slanted-plan.dxf',import.meta.url),'utf8');
  const imported=await f.api('/tools/sketch.import.dxf',{input:{text,name:'slanted-reference.dxf'}},owner,withoutRuntime);
  assert.equal(imported.status,200);assert.equal((await imported.json()).result.walls.length,4);
  const unavailable=await f.api('/tools/sketch.recognize',{input:{}},owner,withoutRuntime);
  assert.equal(unavailable.status,200);assert.equal((await unavailable.json()).result.executed,false);
  assert.deepEqual(tableCounts(f),{agent_tasks:0,agent_task_versions:0,agent_modules:0});assert.equal(f.calls.length,0);
});

test('queued plan, develop and execute steps stop before further model calls when no runtime exists',async t=>{
  for(const phase of ['plan','develop','execute']){
    const f=fixture(t);let task=await f.create();
    while(task.execution.step!==phase)task=await f.step(task);
    const budget=structuredClone(task.budget),draft=structuredClone(task.execution.draftModule),modelCalls=f.calls.length,executions=f.executions.length;
    const stopped=await runAgentTaskStep({id:task.id,ownerScope:owner},f.env,{store:f.store,callModel:f.callModel});
    assert.equal(stopped.status,'failed',phase);assert.equal(stopped.error.code,'module_runtime_unconfigured');
    assert.equal(stopped.execution.step,'done');assert.equal(stopped.execution.operation,undefined);
    assert.deepEqual(stopped.budget,budget);assert.deepEqual(stopped.execution.draftModule,draft);
    assert.equal(f.calls.length,modelCalls);assert.equal(f.executions.length,executions);
    assert.equal(stopped.events.some(event=>event.type==='module.repair_requested'),false);
    assert.equal((await f.store.getVersion(owner,task.id,1)).error.code,'module_runtime_unconfigured');
    const repeated=await runAgentTaskStep({id:task.id,ownerScope:owner},f.env,{store:f.store,callModel:f.callModel});
    assert.equal(repeated.revision,stopped.revision);assert.equal(f.calls.length,modelCalls);
  }
});

test('the default executor passed explicitly is not a custom runtime, while a local executor really runs',async t=>{
  const unavailable=fixture(t),pending=await unavailable.create();
  const stopped=await runAgentTaskStep({id:pending.id,ownerScope:owner},unavailable.env,{store:unavailable.store,callModel:unavailable.callModel,executeModule:executeAgentModule});
  assert.equal(stopped.error.code,'module_runtime_unconfigured');assert.equal(unavailable.calls.length,0);
  const local=fixture(t);let task=await local.create();
  for(let step=0;step<8&&['queued','running'].includes(task.status);step++)task=await runAgentTaskStep({id:task.id,ownerScope:owner},local.env,{store:local.store,callModel:local.callModel,localExecutor:local.localExecutor});
  assert.equal(task.error,null);assert.equal(task.stage,'finished');assert.equal(task.execution.lastRun.executed,true);assert.equal(task.execution.lastRun.runtime,'workerd-local');assert.ok(task.module.validation.cases.length>=2);
});

test('an executor losing availability clears its running operation and cannot trigger model repair',async t=>{
  const f=fixture(t);let task=await f.create();task=await f.step(task);task=await f.step(task);
  assert.equal(task.execution.step,'execute');const draft=structuredClone(task.execution.draftModule),budget=structuredClone(task.budget),modelCalls=f.calls.length;let executions=0;
  const execute=async(module,options)=>{executions++;return executeAgentModule(module,{input:options.input,env:{}});};
  const stopped=await runAgentTaskStep({id:task.id,ownerScope:owner},f.env,{store:f.store,callModel:f.callModel,executeModule:execute});
  assert.equal(stopped.status,'failed');assert.equal(stopped.error.code,'module_runtime_unconfigured');assert.equal(executions,1);assert.equal(f.calls.length,modelCalls);
  assert.equal(stopped.execution.operation,undefined);assert.equal(stopped.execution.step,'done');assert.deepEqual(stopped.execution.draftModule,draft);assert.deepEqual(stopped.budget,budget);
  assert.equal(stopped.events.some(event=>event.type==='module.repair_requested'),false);assert.match(stopped.events.at(-1).message,/执行尚未连接/);
  const archived=await f.store.getVersion(owner,task.id,1);assert.equal(archived.execution.operation,undefined);assert.equal(archived.error.code,'module_runtime_unconfigured');
});

test('missing runtime preserves in-flight outcome handling and allows already computed delivery',async t=>{
  const active=fixture(t);let pending=await active.create();pending.modelRuns.push({id:'inflight-fixture',status:'running',startedAt:active.store.now()});pending=await active.store.save(pending);
  const waiting=await runAgentTaskStep({id:pending.id,ownerScope:owner},active.env,{store:active.store,callModel:active.callModel});
  assert.equal(waiting.revision,pending.revision);assert.equal(waiting.status,'queued');assert.equal(active.calls.length,0);
  pending.modelRuns[0].startedAt=new Date(Date.now()-120000).toISOString();pending=await active.store.save(pending);
  const unknown=await runAgentTaskStep({id:pending.id,ownerScope:owner},active.env,{store:active.store,callModel:active.callModel});
  assert.equal(unknown.error.code,'model_outcome_unknown');assert.equal(active.calls.length,0);
  const f=fixture(t);let task=await f.create();for(let step=0;step<3;step++)task=await f.step(task);
  assert.equal(task.execution.step,'deliver');assert.equal(task.execution.lastRun.executed,true);
  const modelCalls=f.calls.length,executions=f.executions.length,sceneHash=task.sceneHash;
  const delivered=await runAgentTaskStep({id:task.id,ownerScope:owner},f.env,{store:f.store,callModel:f.callModel});
  assert.equal(delivered.stage,'finished');assert.equal(delivered.error,null);assert.equal(delivered.sceneHash,sceneHash);assert.ok(delivered.artifacts.length);
  assert.equal(f.calls.length,modelCalls);assert.equal(f.executions.length,executions);assert.equal((await f.store.getVersion(owner,task.id,1)).sceneHash,sceneHash);
});
