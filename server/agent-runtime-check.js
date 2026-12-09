/** A fixed, bounded execution probe. It never accepts caller code or input and
 * never opens a project, database, durable task, model or saved module library.
 * Status/configuration checks remain passive; this separate route runs a probe.
 */
import {agentModuleRuntimeConfiguration, executeAgentModule} from './agent-module-runtime.js';

export const AGENT_RUNTIME_CHECK_CACHE_MS = 60000;
const fixture = Object.freeze({
  source: `import {env} from 'cloudflare:workers';
import {rectangleArea} from './deps/geometry.js';
let calls = 0;
export default async input => {
  let globalFetchRejected = false;
  try { await fetch('https://example.com/tensorarchitect-runtime-check'); }
  catch { globalFetchRejected = true; }
  return {area:rectangleArea(input.width,input.height),calls:++calls,
    environmentKeys:Object.keys(env),processEnvironmentKeys:Object.keys(globalThis.process?.env||{}),
    globalFetchRejected};
};`,
  dependencies: Object.freeze([Object.freeze({specifier:'deps/geometry.js', source:'export const rectangleArea = (width,height) => width * height;'})]),
});
const inputs = Object.freeze([Object.freeze({width:6,height:7}), Object.freeze({width:8,height:7})]);
const limits = Object.freeze({cpuMs:25,timeoutMs:1000,maxOutputBytes:2048});
const empty = value => Array.isArray(value) && value.length === 0;
const release = env => ({version:env.AGENT_PLATFORM_VERSION||null,sourceRevision:env.DESIGN_SOURCE_REVISION||null,kernelSHA256:env.AGENT_KERNEL_SHA256||null});

/** Injection exists only for reviewed tests. The service uses the default
 * instance below and passes only its trusted server environment.
 */
export function createAgentRuntimeCheck({executeModule=executeAgentModule,now=Date.now}={}) {
  const cache = new WeakMap();
  function verification(env={}) {
    const loader=env.AGENT_MODULE_LOADER,record=loader&&cache.get(loader);
    if(!record)return {status:'not-run',cached:false};
    if(record.pending)return {status:'running',cached:false};
    if(record.expiresAt<=now())return {status:'expired',cached:false,lastStatus:record.result.status,checkedAt:record.result.completedAt};
    return {status:record.result.status,cached:true,checkedAt:record.result.completedAt,expiresAt:new Date(record.expiresAt).toISOString(),scope:'fixed-runtime-fixture-only'};
  }
  async function run(env={}) {
    const configuration=agentModuleRuntimeConfiguration(env);
    const base={format:'tensorarchitect-agent-runtime-check',schemaVersion:1,release:release(env),
      bindingConfigured:configuration.configured,runtime:configuration.runtime,
      requiredBinding:{name:'AGENT_MODULE_LOADER',type:'worker_loader'},
      scope:'Fixed public synthetic runtime fixture only; no goal, model inference, saved module, storage write or engineering acceptance.',
      limits:{...limits,invocations:2},modelInvoked:false,persistenceAccessed:false,engineeringApproved:false};
    if(!configuration.configured)return {...base,status:'unconfigured',executed:false,checks:[],executions:[],error:{code:'module_runtime_unconfigured',message:'模块隔离执行尚未连接。'},cache:{hit:false,ttlMs:AGENT_RUNTIME_CHECK_CACHE_MS}};
    const loader=env.AGENT_MODULE_LOADER,prior=cache.get(loader);
    if(prior&&(prior.pending||prior.expiresAt>now()))return {...await(prior.pending||prior.result),cache:{hit:true,ttlMs:AGENT_RUNTIME_CHECK_CACHE_MS}};
    const record={pending:null,result:null,expiresAt:0};
    record.pending=(async()=>{
      const startedAt=new Date(now()).toISOString(),results=[];
      try {
        for(const input of inputs)results.push(await executeModule(fixture,{input,env,...limits}));
        const receipts=results.map(result=>result.execution),outputs=results.map(result=>result.output);
        const checks=[
          {name:'two-actual-executions',passed:receipts.every(item=>item?.executed===true)},
          {name:'explicit-dependency-and-distinct-inputs',passed:outputs[0]?.area===42&&outputs[1]?.area===56&&receipts.every(item=>item?.dependencies?.length===1&&item.dependencies[0].specifier==='deps/geometry.js')},
          {name:'separate-invocation-state',passed:outputs.every(item=>item?.calls===1)},
          {name:'empty-child-bindings',passed:outputs.every(item=>empty(item?.environmentKeys)&&empty(item?.processEnvironmentKeys))},
          {name:'global-fetch-rejected',passed:outputs.every(item=>item?.globalFetchRejected===true)&&receipts.every(item=>item?.network==='denied')},
          {name:'source-and-input-receipts',passed:receipts[0]?.codeHash===receipts[1]?.codeHash&&receipts[0]?.dependencyHash===receipts[1]?.dependencyHash&&receipts[0]?.inputHash!==receipts[1]?.inputHash&&receipts[0]?.outputHash!==receipts[1]?.outputHash},
        ];
        return {...base,runtime:receipts[0]?.runtime||configuration.runtime,startedAt,completedAt:new Date(now()).toISOString(),
          status:checks.every(check=>check.passed)?'passed':'failed',executed:receipts.every(item=>item?.executed===true),checks,executions:receipts,
          observations:outputs.map(output=>({area:output?.area,invocations:output?.calls,environmentKeyCount:output?.environmentKeys?.length,processEnvironmentKeyCount:output?.processEnvironmentKeys?.length,globalFetchRejected:output?.globalFetchRejected})),
          cache:{hit:false,ttlMs:AGENT_RUNTIME_CHECK_CACHE_MS}};
      } catch(error) {
        return {...base,startedAt,completedAt:new Date(now()).toISOString(),status:'failed',executed:false,
          checks:[],executions:results.map(result=>result.execution),error:{code:typeof error?.code==='string'?error.code:'module_runtime_failed',message:'固定模块运行核验未通过；未创建任务或采用任何成果。'},
          ...(error?.execution?{failedExecution:error.execution}:{}),cache:{hit:false,ttlMs:AGENT_RUNTIME_CHECK_CACHE_MS}};
      }
    })();
    cache.set(loader,record);
    const result=await record.pending;
    record.result=result;record.expiresAt=now()+AGENT_RUNTIME_CHECK_CACHE_MS;record.pending=null;
    return result;
  }
  return {run,verification};
}

export const agentRuntimeCheck = createAgentRuntimeCheck();
