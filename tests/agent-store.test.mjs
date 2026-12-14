import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {createAgentStore} from '../server/agent-store.js';
import {
  hashAgentValue, modulePublicView, taskPublicView,
  validateAgentInputSchema, validateAgentModuleInput,
} from '../server/agent-contract.js';
import {AGENT_MODULE_RUNTIME_VERSION, executeAgentModule} from '../server/agent-module-runtime.js';
import {createLocalAgentModuleExecutor} from '../scripts/agent-module-local-worker.mjs';
import {normalizeAgentScene, analyzeAgentScene} from '../dist/core/agent-scene.js';

const owner='site:'+'a'.repeat(64), other='site:'+'b'.repeat(64);
const schema={type:'object',additionalProperties:false,required:['width'],properties:{width:{type:'number',minimum:20,maximum:200}}};
const source=`export default function(input) {
  const width=input.width;
  return {format:'tensorarchitect-agent-scene',version:1,name:'Storage test fixture',units:'m',
    site:{boundary:[[0,0],[width,0],[width,20],[0,20]]},assumptions:['Reviewed local test fixture'],
    objects:[{id:'lawn',name:'Lawn',kind:'green',geometry:{type:'box',x:2,y:2,z:0,width:width-4,depth:16,height:.1},material:{color:'#337755'}}]};
}`;
const localExecutor=createLocalAgentModuleExecutor({allowTrustedFixtures:true});
let verifiedFixture;

// These are real workerd executions of reviewed fixtures, never a live model call.
// The store assertions exercise persistence; runner tests cover the full lifecycle.
async function verifiedModule(moduleSource=source,dependencies=[]) {
  const module={name:'Parameterized fixture',description:'A source-bound storage test tool',source:moduleSource,inputSchema:structuredClone(schema),usage:'width in metres',limitations:['A reviewed test fixture only'],capabilities:['scene.geometry'],dependencies};
  const runs=[];
  for(const input of [{width:40},{width:40},{width:50}])runs.push(await executeAgentModule(module,{input,localExecutor}));
  assert.equal(runs[0].execution.outputHash,runs[1].execution.outputHash);
  const cases=[runs[0],runs[2]].map((run,index)=>{
    const scene=normalizeAgentScene(run.output),analysis=analyzeAgentScene(scene);
    assert.equal(analysis.counts.fail,0);
    return {name:`fixture-${index}`,inputHash:run.execution.inputHash,outputHash:run.execution.outputHash,executionFingerprint:run.execution.executionFingerprint,codeHash:run.execution.codeHash,dependencyHash:run.execution.dependencyHash,wrapperHash:run.execution.wrapperHash,objectCount:scene.objects.length,checks:analysis.checks.map(c=>({id:c.id,status:c.status,message:c.message})),runtime:run.execution.runtime,executed:true};
  });
  module.validation={status:'contract-verified',runtimeVersion:AGENT_MODULE_RUNTIME_VERSION,kernelVersion:'1.0.0',codeHash:runs[0].execution.codeHash,dependencyHash:runs[0].execution.dependencyHash,wrapperHash:runs[0].execution.wrapperHash,inputSchemaHash:await hashAgentValue(module.inputSchema),repeat:structuredClone(runs[1].execution),cases,executed:true,deterministic:true,validatedAt:'2026-12-07T00:00:00.000Z',scope:'Only the explicitly listed local fixture executions and independent geometry checks.'};
  return module;
}
async function validModule() {verifiedFixture??=verifiedModule();return structuredClone(await verifiedFixture);}
function fixture(t,{now}={}) {
  const db=openCdeD1(':memory:',{migrate:false});
  db.sqlite.exec(fs.readFileSync(new URL('../server/agent-migrations.sql',import.meta.url),'utf8'));
  t.after(()=>db.close());
  let tick=0;
  const store=createAgentStore({MISSION_DB:db},{now:now||(()=>new Date(Date.UTC(2026,11,7,0,0,tick++)).toISOString())});
  return {db,store};
}
function readRecord(db,scope,id) {return JSON.parse(db.sqlite.prepare('SELECT module_json FROM agent_modules WHERE owner_scope = ? AND id = ?').get(scope,id).module_json);}
function corruptRecord(db,scope,id,value) {db.sqlite.prepare('UPDATE agent_modules SET module_json = ? WHERE owner_scope = ? AND id = ?').run(JSON.stringify(value),scope,id);}
const integrityError=error=>['module_integrity','module_evidence','module_hash_mismatch','module_revalidation_required'].includes(error.code);

test('agent create is atomic, owner-scoped and idempotent under concurrent retries',async t=>{
  const {store,db}=fixture(t),input={brief:'Design a neighborhood park',title:'Park',idempotencyKey:'same-request'};
  const [one,two]=await Promise.all([store.create(owner,input),store.create(owner,input)]);
  assert.equal(one.task.id,two.task.id);assert.equal(Number(one.created)+Number(two.created),1);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM agent_tasks').get().n,1);
  assert.equal(one.task.budget.modelCalls,0);assert.equal(one.task.budget.moduleAttempts,0);
  const replay=await store.create(owner,input);assert.equal(replay.created,false);assert.equal(replay.task.revision,1);
  await assert.rejects(store.create(owner,{...input,brief:'A different goal'}),{code:'idempotency_conflict'});
  const separate=await store.create(other,input);assert.notEqual(separate.task.id,one.task.id);
  await assert.rejects(store.get(other,one.task.id),{code:'task_not_found'});
  assert.deepEqual((await store.list(other)).map(task=>task.id),[separate.task.id]);
});

test('store reads are detached, read-only snapshots and saves use revision compare-and-swap',async t=>{
  const {store}=fixture(t),{task}=await store.create(owner,{brief:'A small public space'});
  const one=await store.get(owner,task.id),stale=await store.get(owner,task.id);
  one.title='Accepted update';const saved=await store.save(one,{type:'fixture.updated',message:'Reviewed test event'});
  stale.title='Must not overwrite';await assert.rejects(store.save(stale),{code:'revision_conflict'});
  const read=await store.get(owner,task.id);assert.equal(read.title,'Accepted update');assert.equal(read.revision,2);
  read.title='Only local mutation';read.budget.modelCalls=99;
  await store.list(owner);const again=await store.get(owner,task.id);
  assert.equal(again.title,'Accepted update');assert.equal(again.revision,saved.revision);assert.equal(again.budget.modelCalls,0);
  assert.equal(again.events.length,2);assert.equal(again.events.at(-1).type,'fixture.updated');
  assert.equal(one.revision,1,'save returns a new snapshot without mutating its caller');
});

test('public task capacity admits a bounded number without charging model budget',async t=>{
  const {store,db}=fixture(t),scope='public:'+'c'.repeat(64);
  for(let i=0;i<20;i++){
    const {task}=await store.create(scope,{brief:`Public fixture ${i}`,idempotencyKey:`public-${i}`});
    assert.equal(task.budget.maxModelCalls,6);assert.equal(task.budget.maxRounds,3);assert.equal(task.budget.modelCalls,0);
  }
  await assert.rejects(store.create(scope,{brief:'Over capacity',idempotencyKey:'public-over'}),{code:'task_limit'});
  const replay=await store.create(scope,{brief:'Public fixture 0',idempotencyKey:'public-0'});assert.equal(replay.created,false);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM agent_tasks').get().n,20);
});

test('public and private task snapshot limits count actual UTF-8 bytes and reject one extra byte without mutation',async t=>{
  const instant='2026-12-07T00:00:00.000Z',{store}=fixture(t,{now:()=>instant}),event={type:'fixture.capacity',message:'Capacity boundary'};
  for(const [scope,maximum] of [['public:'+'f'.repeat(64),350000],[owner,1750000]]){
    let {task}=await store.create(scope,{brief:'Exact UTF-8 storage boundary'});task.fixturePadding='';
    const padded=(value,target)=>{
      const candidate=structuredClone(value);candidate.fixturePadding='';
      const next={...candidate,revision:candidate.revision+1,updatedAt:instant,events:[...candidate.events,{...event,createdAt:instant,data:{}}]};
      const padding=target-Buffer.byteLength(JSON.stringify(next));candidate.fixturePadding='中'+'x'.repeat(padding-3);return candidate;
    };
    task=await store.save(padded(task,maximum),event);assert.equal(Buffer.byteLength(JSON.stringify(task)),maximum);
    await assert.rejects(store.save(padded(task,maximum+1),event),{code:'task_capacity'});
    const unchanged=await store.get(scope,task.id);assert.equal(unchanged.revision,task.revision);assert.equal(Buffer.byteLength(JSON.stringify(unchanged)),maximum);
  }
});

test('archive is immutable per iteration, survives a newer result and cannot cross owner',async t=>{
  const {store}=fixture(t);let {task}=await store.create(owner,{brief:'Retain previous results'});
  task.scene={name:'first result'};task.sceneHash=await hashAgentValue(task.scene);task.status='needs-review';task=await store.save(task);await store.archive(task);
  const first=await store.getVersion(owner,task.id,1);
  const same=structuredClone(task);same.title='Attempt to replace old archive';await store.archive(same);
  assert.equal((await store.getVersion(owner,task.id,1)).title,first.title);
  task.iteration=2;task.scene={name:'second result'};task.sceneHash=await hashAgentValue(task.scene);task=await store.save(task);await store.archive(task);
  assert.equal((await store.getVersion(owner,task.id,1)).scene.name,'first result');
  assert.equal((await store.getVersion(owner,task.id,2)).scene.name,'second result');
  await assert.rejects(store.getVersion(other,task.id,1),{code:'task_not_found'});
  await assert.rejects(store.getVersion(owner,task.id,0),{code:'invalid_version'});
});

test('verified tool registration is content-addressed, owner-scoped and repeatable',async t=>{
  const {store,db}=fixture(t),module=await validModule();
  const a=await store.registerModule(owner,module),b=await store.registerModule(owner,module);
  assert.equal(a.id,b.id);assert.equal(a.codeHash,await hashAgentValue(module.source));assert.equal(a.reuseCount,0);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM agent_modules').get().n,1);
  await assert.rejects(store.getModule(other,a.id),{code:'module_not_found'});
  assert.deepEqual(await store.listModules(other),[]);
  const privateCopy=await store.registerModule(other,module);assert.equal(privateCopy.id,a.id);
  const reused=await store.recordReuse(owner,a.id);assert.equal(reused.reuseCount,1);
  assert.equal((await store.getModule(other,a.id)).reuseCount,0);
  const retry=await store.registerModule(owner,module);assert.equal(retry.reuseCount,1);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM agent_modules').get().n,2);
});

test('verified module byte ceilings differ for public and private owners and include UTF-8 metadata',async t=>{
  const {store,db}=fixture(t,{now:()=> '2026-12-07T00:00:00.000Z'});
  for(const [scope,maximum] of [['public:'+'f'.repeat(64),180000],[owner,780000]]){
    const module=await validModule();module.fixturePadding='';
    const small=await store.registerModule(scope,module),baseBytes=Buffer.byteLength(JSON.stringify(small));
    db.sqlite.prepare('DELETE FROM agent_modules WHERE owner_scope = ? AND id = ?').run(scope,small.id);
    module.fixturePadding='中'+'x'.repeat(maximum-baseBytes-3);
    const stored=await store.registerModule(scope,module);assert.equal(Buffer.byteLength(JSON.stringify(stored)),maximum);
    await assert.rejects(store.registerModule(scope,{...module,fixturePadding:module.fixturePadding+'x'}),{code:'module_capacity'});
    assert.equal(Buffer.byteLength(JSON.stringify(await store.getModule(scope,stored.id))),maximum);
  }
});

test('module registration rejects claimed success without source-bound execution cases',async t=>{
  const {store}=fixture(t),good=await validModule();
  for(const patch of [
    {status:'draft'}, {codeHash:'0'.repeat(64)}, {executed:false}, {deterministic:false},
    {cases:[]}, {cases:good.validation.cases.slice(0,1)}, {repeat:null},
    {wrapperHash:'3'.repeat(64)}, {inputSchemaHash:'4'.repeat(64)},
    {repeat:{...good.validation.repeat,outputHash:'5'.repeat(64)}},
    {cases:good.validation.cases.map(c=>({...c,executed:false}))},
    {cases:good.validation.cases.map(c=>({...c,codeHash:'1'.repeat(64)}))},
    {cases:good.validation.cases.map(c=>({...c,dependencyHash:'2'.repeat(64)}))},
    {cases:good.validation.cases.map(c=>({...c,checks:[{id:'geometry',status:'fail'}]}))},
  ]){
    await assert.rejects(store.registerModule(owner,{...good,validation:{...good.validation,...patch}}),integrityError,`invalid evidence must be rejected: ${JSON.stringify(patch)}`);
  }
  assert.deepEqual(await store.listModules(owner),[]);
});

test('changing source and its advertised hash cannot reuse earlier execution evidence',async t=>{
  const {store,db}=fixture(t),record=await store.registerModule(owner,await validModule());
  const modified=readRecord(db,owner,record.id);modified.source+='\n// changed source';modified.codeHash=await hashAgentValue(modified.source);
  corruptRecord(db,owner,record.id,modified);
  await assert.rejects(store.getModule(owner,record.id),integrityError);
});

test('changing a dependency and its advertised hash invalidates the retained evidence',async t=>{
  const {store,db}=fixture(t),dependency={specifier:'deps/width.js',source:'export const identity=value=>value;'};
  dependency.codeHash=await hashAgentValue(dependency.source);
  const module=await verifiedModule("import {identity} from './deps/width.js';\n"+source.replace('const width=input.width;','const width=identity(input.width);'),[dependency]);
  const wrong=structuredClone(module);wrong.dependencies[0].source='export const identity=value=>value+1;';wrong.dependencies[0].codeHash=await hashAgentValue(wrong.dependencies[0].source);
  await assert.rejects(store.registerModule(owner,wrong),integrityError);
  const record=await store.registerModule(owner,module),changed=readRecord(db,owner,record.id);
  changed.dependencies=wrong.dependencies;corruptRecord(db,owner,record.id,changed);
  await assert.rejects(store.getModule(owner,record.id),integrityError);
});

test('module source corruption fails closed even when a record can still be located by ID',async t=>{
  const {store,db}=fixture(t),record=await store.registerModule(owner,await validModule());
  const altered=readRecord(db,owner,record.id);altered.source='export default () => ({forged:true});';corruptRecord(db,owner,record.id,altered);
  await assert.rejects(store.getModule(owner,record.id),integrityError);
  await assert.rejects(store.getModule(owner,'../../other-owner'),{code:'module_not_found'});
});

test('the saved parameter schema and wrapper version cannot expand the scope of previous evidence',async t=>{
  const {store}=fixture(t),module=await validModule();
  const wider=structuredClone(module);wider.inputSchema.properties.width.maximum=10000;
  await assert.rejects(store.registerModule(owner,wider),integrityError);
  const oldWrapper=structuredClone(module);oldWrapper.validation.wrapperHash='6'.repeat(64);
  await assert.rejects(store.registerModule(owner,oldWrapper),integrityError);
  const oldRuntime=structuredClone(module);oldRuntime.validation.runtimeVersion='0.0.0';
  await assert.rejects(store.registerModule(owner,oldRuntime),integrityError);
});

test('public contracts omit internal owner, scheduling, and dependency source material',async t=>{
  const {store}=fixture(t),{task}=await store.create(owner,{brief:'Public serialization'}),module=await validModule();
  module.ownerScope=owner;module.dependencies=[{id:'mod_'+'f'.repeat(32),specifier:'deps/helper.js',source:'secret test source',codeHash:'e'.repeat(64)}];
  task.module=module;task.execution.secret='private scheduler data';
  const visible=taskPublicView(task);assert.equal(visible.ownerScope,undefined);assert.equal(visible.execution,undefined);assert.equal(visible.requestHash,undefined);assert.equal(visible.createKey,undefined);assert.equal(visible.module.dependencies,undefined);assert.equal(visible.module.ownerScope,undefined);
  const brief=modulePublicView(module);assert.equal(brief.ownerScope,undefined);assert.equal(brief.source,undefined);assert.equal(brief.dependencies[0].source,undefined);
  assert.equal(modulePublicView(module,{source:true}).source,module.source);
  assert.equal(task.execution.secret,'private scheduler data','serialization must not mutate stored state');
});

test('parameter schemas enforce supported bounds and reject undeclared or unsafe parameters',()=>{
  assert.deepEqual(validateAgentModuleInput({width:40},schema),{width:40});
  for(const input of [{width:19},{width:201},{width:Infinity},{width:'40'},{}, {width:40,extra:1}])assert.throws(()=>validateAgentModuleInput(input,schema),{code:'invalid_input'});
  const integer={type:'object',properties:{count:{type:'integer',minimum:1,maximum:5}},required:['count'],additionalProperties:false};
  assert.throws(()=>validateAgentModuleInput({count:2.5},integer),{code:'invalid_input'});
  assert.throws(()=>validateAgentInputSchema({...schema,patternProperties:{'.*':{type:'number'}}}),{code:'invalid_schema'});
  assert.throws(()=>validateAgentInputSchema({type:'number',minimum:5,maximum:4}),{code:'invalid_schema'});
  assert.throws(()=>validateAgentInputSchema({type:'object',properties:{constructor:{type:'string'}}}),{code:'invalid_schema'});
});

test('the original dossier version follows the goal and changes its retry identity', async t=>{
  const db=openCdeD1(':memory:',{migrate:false});
  db.sqlite.exec(fs.readFileSync(new URL('../server/agent-migrations.sql',import.meta.url),'utf8'));t.after(()=>db.close());
  const store=createAgentStore({MISSION_DB:db});
  const basis={projectId:'park-project',dossierId:'park-dossier',sourceRevision:7,briefSHA256:await hashAgentValue('Original park brief')};
  const input={brief:'Edited park goal',idempotencyKey:'park-run',projectBasis:basis};
  const {task}=await store.create('private-team',input);
  assert.deepEqual(taskPublicView(task).projectBasis,basis);
  assert.deepEqual((await store.list('private-team'))[0].projectBasis,basis);
  assert.equal((await store.create('private-team',input)).created,false);
  await assert.rejects(store.create('private-team',{...input,projectBasis:{...basis,sourceRevision:8}}),{code:'idempotency_conflict'});
  await assert.rejects(store.create('private-team',{...input,projectBasis:{...basis,briefSHA256:'invalid'}}),{code:'invalid_project_basis'});
});
