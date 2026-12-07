import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_MODULE_RUNTIME_VERSION, executeAgentModule, prepareAgentModuleExecution,
  agentModuleSHA256, agentModuleRuntimeConfiguration,
} from '../server/agent-module-runtime.js';
import {createLocalAgentModuleExecutor, localAgentWorkerdAvailable} from '../scripts/agent-module-local-worker.mjs';

const localExecutor = createLocalAgentModuleExecutor({allowTrustedFixtures:true});
const execute = (source,input={},options={}) => executeAgentModule({source},{input,localExecutor,...options});

test('generated modules require a real runtime; code is never evaluated as a fallback', async () => {
  assert.equal(agentModuleRuntimeConfiguration({}).configured,false);
  let called=false;
  await assert.rejects(executeAgentModule({source:'export default () => ({ok:true});'},{input:{}}),error=>error.code==='module_runtime_unconfigured');
  await assert.rejects(executeAgentModule({source:'export default () => ({ok:true});',codeHash:'0'.repeat(64)},
    {localExecutor:async()=>{called=true;}}),error=>error.code==='module_hash_mismatch');
  assert.equal(called,false);
});

test('exact module, dependency, input, wrapper and limits are bound to execution identity',async()=>{
  const module={source:"import {double} from './deps/math.js'; export default input => ({value:double(input.value)});",
    dependencies:[{specifier:'deps/math.js',source:'export const double = value => value * 2;'}]};
  const a=await prepareAgentModuleExecution(module,{input:{value:3,name:'a'}});
  const reordered=await prepareAgentModuleExecution(module,{input:{name:'a',value:3}});
  assert.equal(a.receipt.inputHash,reordered.receipt.inputHash);
  assert.equal(a.receipt.executionFingerprint,reordered.receipt.executionFingerprint);
  assert.equal(a.receipt.version,AGENT_MODULE_RUNTIME_VERSION);
  assert.equal(a.receipt.codeHash,await agentModuleSHA256(module.source));
  const changedInput=await prepareAgentModuleExecution(module,{input:{value:4,name:'a'}});
  assert.equal(a.receipt.codeHash,changedInput.receipt.codeHash);
  assert.notEqual(a.receipt.executionFingerprint,changedInput.receipt.executionFingerprint);
  const changedDependency=await prepareAgentModuleExecution({...module,dependencies:[{specifier:'deps/math.js',source:'export const double = value => value * 3;'}]},{input:{value:3,name:'a'}});
  assert.equal(a.receipt.codeHash,changedDependency.receipt.codeHash);
  assert.notEqual(a.receipt.dependencyHash,changedDependency.receipt.dependencyHash);
  assert.notEqual(a.receipt.executionFingerprint,changedDependency.receipt.executionFingerprint);
  assert.deepEqual(a.workerCode.env,{});
  assert.equal(a.workerCode.globalOutbound,null);
  assert.equal(a.workerCode.limits.subRequests,0);
});

test('dependency mounting rejects traversal, duplicates, wrong hashes and unbounded lists',async()=>{
  const base={source:'export default () => ({value:1});'},dependency={specifier:'deps/valid.js',source:'export const value=1;'};
  for(const specifier of ['../module.js','module.js','runner.js','deps/../escape.js','https://example.com/remote.js','deps/name/child.js']) {
    await assert.rejects(prepareAgentModuleExecution({...base,dependencies:[{...dependency,specifier}]}),error=>error.code==='module_dependency_path');
  }
  await assert.rejects(prepareAgentModuleExecution({...base,dependencies:[dependency,dependency]}),error=>error.code==='module_dependency_path');
  await assert.rejects(prepareAgentModuleExecution({...base,dependencies:[{...dependency,codeHash:'0'.repeat(64)}]}),error=>error.code==='module_hash_mismatch');
  await assert.rejects(prepareAgentModuleExecution({...base,dependencies:Array.from({length:7},(_,i)=>({...dependency,specifier:`deps/x${i}.js`}))}),error=>error.code==='module_dependencies_invalid');
});

test('input and source bounds reject invalid work before launching a runtime',async()=>{
  const module={source:'export default input => input;'};
  await assert.rejects(prepareAgentModuleExecution(module,{input:{value:Infinity}}),error=>error.code==='module_json_invalid');
  await assert.rejects(prepareAgentModuleExecution(module,{input:{value:undefined}}),error=>error.code==='module_json_invalid');
  await assert.rejects(prepareAgentModuleExecution(module,{input:{value:'x'.repeat(1024*1024)}}),error=>error.code==='module_input_large');
  await assert.rejects(prepareAgentModuleExecution({source:'x'.repeat(129*1024)}),error=>error.code==='module_source_invalid');
  await assert.rejects(prepareAgentModuleExecution(module,{cpuMs:100000}),error=>error.code==='module_limit_invalid');
});

test('local fixture execution cannot be silently enabled',()=>{
  assert.throws(()=>createLocalAgentModuleExecutor(),error=>error.code==='local_fixture_opt_in');
});

test('production loader receives isolated immutable sources and an empty environment',async()=>{
  let observed;
  const env={SECRET:'never forwarded',AGENT_MODULE_LOADER:{
    load(workerCode){
      observed=workerCode;
      return {getEntrypoint(name,options){
        assert.equal(name,null);assert.deepEqual(options.limits,workerCode.limits);
        return {async fetch(request){
          assert.deepEqual(await request.json(),{value:7});
          return Response.json({output:{value:14}});
        }};
      }};
    }
  }};
  const result=await executeAgentModule({source:'export default input => ({value: input.value * 2});'},{input:{value:7},env});
  assert.deepEqual(observed.env,{});
  assert.equal(observed.globalOutbound,null);
  assert.equal(observed.compatibilityFlags,undefined);
  assert.equal(observed.modules['module.js'].includes('SECRET'),false);
  assert.equal(result.execution.runtime,'cloudflare-dynamic-worker');
  assert.equal(result.execution.executed,true);
  assert.equal(result.execution.outputHash,await agentModuleSHA256('{"value":14}'));
});

test('production host bounds output independently of generated wrapper behavior',async()=>{
  const env={AGENT_MODULE_LOADER:{load(){return {getEntrypoint(){return {fetch(){return new Response('x'.repeat(3000));}};}};}}};
  await assert.rejects(executeAgentModule({source:'export default input=>input;'},{env,maxOutputBytes:512}),error=>error.code==='module_output_large');
});

test('workerd dependency is installed for actual isolate tests',async()=>{
  assert.equal(await localAgentWorkerdAvailable(),true,'Install the pinned workerd devDependency; these tests must execute actual modules.');
});

test('actual workerd executes default and named module entrypoints',async()=>{
  const first=await execute('export default input => ({value: input.value * 2});',{value:21});
  assert.deepEqual(first.output,{value:42});
  assert.equal(first.execution.runtime,'workerd-local');
  assert.equal(first.execution.executed,true);
  assert.match(first.execution.outputHash,/^[a-f0-9]{64}$/);
  const second=await execute('export function run(input){ return {area:input.width*input.height}; }',{width:8,height:9});
  assert.deepEqual(second.output,{area:72});
});

test('actual workerd composes explicit hashed dependencies',async()=>{
  const source="import {rectangleArea} from './deps/geometry.js'; export default input => ({area:rectangleArea(input.width,input.height)});";
  const dependency={specifier:'deps/geometry.js',source:'export const rectangleArea=(width,height)=>width*height;'};
  dependency.codeHash=await agentModuleSHA256(dependency.source);
  const result=await executeAgentModule({source,dependencies:[dependency]},{input:{width:10,height:7},localExecutor});
  assert.equal(result.output.area,70);
  assert.equal(result.execution.dependencies[0].codeHash,dependency.codeHash);
  const changed=await executeAgentModule({source,dependencies:[{...dependency,source:'export const rectangleArea=(width,height)=>2*(width+height);',codeHash:undefined}]},{input:{width:10,height:7},localExecutor});
  assert.equal(changed.output.area,34);
  assert.notEqual(changed.execution.dependencyHash,result.execution.dependencyHash);
});

test('actual workerd prevents state leakage between separate module invocations',async()=>{
  const source='let counter=0; export default () => ({counter:++counter});';
  const a=await execute(source),b=await execute(source);
  assert.deepEqual(a.output,{counter:1}); assert.deepEqual(b.output,{counter:1});
  assert.equal(a.execution.executionFingerprint,b.execution.executionFingerprint);
  assert.equal(a.execution.outputHash,b.execution.outputHash);
});

test('actual workerd denies generated-module network access and exposes no application bindings',async()=>{
  const network=await execute("export default async()=>{try{await fetch('https://example.com/');return {network:'allowed'};}catch{return {network:'denied'};}};");
  assert.deepEqual(network.output,{network:'denied'});
  const environment=await execute("import {env} from 'cloudflare:workers'; export default ()=>({keys:Object.keys(env),processEnv:Object.keys(globalThis.process?.env||{})});");
  assert.deepEqual(environment.output,{keys:[],processEnv:[]});
  await assert.rejects(execute("import fs from 'node:fs'; export default ()=>({data:fs.readFileSync('/etc/passwd','utf8')});"),error=>['module_runtime_failed','module_execution_failed'].includes(error.code));
});

test('actual workerd refuses imports that were not explicitly mounted',async()=>{
  await assert.rejects(execute("import value from './deps/missing.js'; export default ()=>({value});"),error=>error.code==='module_runtime_failed');
});

test('actual workerd preserves syntax, missing-entrypoint and runtime failures',async()=>{
  await assert.rejects(execute('export default function( {'),error=>error.code==='module_runtime_failed');
  await assert.rejects(execute('export const value=1;'),error=>error.code==='module_entrypoint');
  await assert.rejects(execute("export default ()=>{throw new Error('fixture failure')};"),error=>error.code==='module_execution_failed'&&/fixture failure/.test(error.message));
});

test('actual workerd bounds outputs and rejects non-JSON results',async()=>{
  await assert.rejects(execute("export default ()=>({value:'x'.repeat(4096)});",{}, {maxOutputBytes:512}),error=>error.code==='module_output_large');
  await assert.rejects(execute('export default ()=>[1,2,3];'),error=>error.code==='module_output_invalid');
  await assert.rejects(execute('export default ()=>({value:Infinity});'),error=>error.code==='module_execution_failed');
});

test('actual workerd infinite computation is terminated without keeping the caller alive',async()=>{
  const started=Date.now();
  await assert.rejects(execute('export default ()=>{while(true){} };',{}, {timeoutMs:700,cpuMs:50}),
    error=>['module_timeout','module_runtime_failed'].includes(error.code));
  assert.ok(Date.now()-started<5000);
});

test('an already cancelled module request starts no runtime',async()=>{
  const controller=new AbortController();controller.abort();let invoked=false;
  await assert.rejects(executeAgentModule({source:'export default ()=>({value:1});'},
    {signal:controller.signal,localExecutor:async()=>{invoked=true;return Response.json({output:{}});}}),error=>error.code==='module_cancelled');
  assert.equal(invoked,false);
});
