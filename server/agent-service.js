/** Agent-facing API: discover tools, create goals, reuse modules, retrieve versioned results. */
import {authorizedMissionScope} from './mission-service.js';
import {modelConfiguration} from './model-client.js';
import {agentModuleRuntimeConfiguration,prepareAgentModuleExecution,executeAgentModule} from './agent-module-runtime.js';
import {agentRuntimeCheck} from './agent-runtime-check.js';
import {AgentError,AGENT_MAX_BODY,agentKeys,agentText,normalizeAgentProjectBasis,normalizeAgentRequirements,validateAgentInputSchema,validateAgentModuleInput,taskPublicView,modulePublicView,hashAgentValue} from './agent-contract.js';
import {createAgentStore,requireAgentTaskId} from './agent-store.js';
import {AGENT_SCENE_VALIDATION_VERSION} from './agent-runner.js';
import {AGENT_MODULE_RUNTIME_VERSION} from './agent-module-runtime.js';
import {listAgentTools,executeAgentTool} from '../dist/core/agent-tool-catalog.js';
import {exportAgentSceneSVG,exportAgentSceneOBJ} from '../dist/core/agent-scene.js';
import {exportAgentSceneBlender} from '../dist/core/agent-blender.js';
import {isPublicMissionScope} from './public-visitor-budget.js';
const json=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
async function bodyJSON(request) {
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))throw new AgentError('json_required','请求须为 JSON。',415);
  const reader=request.body?.getReader();if(!reader)throw new AgentError('body_required','请求内容为空。');let length=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>AGENT_MAX_BODY){await reader.cancel();throw new AgentError('input_too_large','请求超过 1 MiB。',413);}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(length);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new AgentError('invalid_json','请求不是有效 JSON。');}
}
export function agentServiceStatus(env) {
  const model=modelConfiguration(env),runtime={...agentModuleRuntimeConfiguration(env),verification:agentRuntimeCheck.verification(env)},storage=typeof env.MISSION_DB?.prepare==='function'&&typeof env.MISSION_DB?.batch==='function',durable=typeof env.AGENT_COORDINATOR?.getByName==='function';
  const executionReasons=[...(!runtime.configured?['模块隔离执行尚未连接。']:[]),...(!storage?['任务与工具库尚未连接。']:[]),...(!durable?['持久任务执行尚未连接。']:[])];
  const reasons=[...(!model.configured?['任务规划模型尚未连接。']:[]),...executionReasons];
  const readiness=reasons=>({configured:reasons.length===0,reasons:[...reasons]});
  // Keep capability support flags compatible. Admission uses the operation's
  // actual prerequisites: supplied/reused modules do not require model access.
  const operations={createGoal:readiness(reasons),submitModule:readiness(executionReasons),runModule:readiness(executionReasons),continueTask:readiness(reasons),executeBuiltinTool:readiness([])};
  return {apiVersion:1,configured:!reasons.length,release:{version:env.AGENT_PLATFORM_VERSION||null,sourceRevision:env.DESIGN_SOURCE_REVISION||null,kernelSHA256:env.AGENT_KERNEL_SHA256||null},model:{configured:model.configured,provider:model.provider,name:model.model},runtime,storage:{configured:storage,backend:'d1'},capabilities:{goalTasks:true,toolDiscovery:true,onDemandModuleDevelopment:runtime.configured,externalModuleSubmission:runtime.configured&&storage&&durable,moduleReuse:true,sceneGeometry:true,versionedArtifacts:true,blenderScript:true,blenderRendering:false,engineeringApproved:false},operations,reasons};
}
function requireModuleRuntime(env,options) {
  // A dispatcher alone only promises to queue work. Custom hosts must also
  // explicitly provide the executor that their injected dispatcher will use.
  const custom=typeof options.dispatch==='function'&&(
    typeof options.executeModule==='function'&&options.executeModule!==executeAgentModule||
    typeof options.localExecutor==='function');
  if(!agentModuleRuntimeConfiguration(env).configured&&!custom)throw new AgentError('module_runtime_unconfigured','模块隔离执行尚未连接，本次未启动新的执行任务。已有任务和成果仍可查看。',503);
}
async function dispatch(task,env,options) {
  const ref={id:task.id,ownerScope:task.ownerScope};
  if(options.dispatch)return options.dispatch(ref);
  if(!env.AGENT_COORDINATOR?.getByName)throw new AgentError('agent_execution_unconfigured','持久 Agent 执行器尚未连接。',503);
  return env.AGENT_COORDINATOR.getByName(`agent-task:${task.id}`).start(ref);
}
export async function reconcileAgentTasks(env,{limit=10}={}) {
  if(!env.MISSION_DB?.prepare||!env.AGENT_COORDINATOR?.getByName)return {dispatched:0,unconfigured:true};
  const rows=(await env.MISSION_DB.prepare("SELECT id, owner_scope FROM agent_tasks WHERE status IN ('queued','running') ORDER BY updated_at LIMIT ?").bind(Math.max(1,Math.min(50,limit))).all()).results||[];
  let count=0;for(const row of rows){try{await env.AGENT_COORDINATOR.getByName(`agent-task:${row.id}`).start({id:row.id,ownerScope:row.owner_scope});count++;}catch{}}
  return {dispatched:count};
}
function snapshotReport(task) {
  return {format:'tensorarchitect-agent-delivery',version:1,taskId:task.id,iteration:task.iteration,revision:task.revision,title:task.title,brief:task.brief,...(task.projectBasis?{projectBasis:task.projectBasis}:{}),status:task.status,stage:task.stage,error:task.error||null,requirements:task.requirements,requirementsHash:task.requirementsHash,plan:task.plan,sceneHash:task.sceneHash,analysis:task.analysis,module:task.module?modulePublicView(task.module):null,unverifiedModule:task.execution?.draftModule?{...modulePublicView(task.execution.draftModule,{source:true}),status:'unverified'}:null,execution:task.execution?.lastRun||null,executionFailure:task.execution?.lastExecutionFailure||null,rejectedOutput:task.execution?.rejectedOutput||null,modelRuns:task.modelRuns,events:task.events,engineeringApproved:false};
}
export async function agentTaskArtifact(task,format) {
  if(['json','svg','obj','blender'].includes(format)&&!task.scene)throw new AgentError('artifact_unavailable','任务还没有可导出的场景成果。',409);
  const sceneHash=task.scene?await hashAgentValue(task.scene):null;if(task.scene&&task.sceneHash!==sceneHash)throw new AgentError('artifact_integrity','成果版本摘要不一致。',409);
  let body,mime,extension;
  if(format==='json'){body=JSON.stringify({scene:task.scene,report:snapshotReport(task)},null,2);mime='application/json';extension='json';}
  else if(format==='svg'){body=exportAgentSceneSVG(task.scene);mime='image/svg+xml';extension='svg';}
  else if(format==='obj'){body=exportAgentSceneOBJ(task.scene);mime='text/plain';extension='obj';}
  else if(format==='module'){if(!task.module?.source)throw new AgentError('module_unavailable','尚无验证后的可复用模块。',409);body=task.module.source;mime='text/plain';extension='js';}
  else if(format==='module-bundle'){if(!task.module?.source)throw new AgentError('module_unavailable','尚无验证后的可复用模块。',409);body=JSON.stringify({...task.module,ownerScope:undefined},null,2);mime='application/json';extension='module.json';}
  else if(format==='report'){body=JSON.stringify(snapshotReport(task),null,2);mime='application/json';extension='report.json';}
  else if(format==='blender'){body=exportAgentSceneBlender(task.scene,{sourceHash:sceneHash});mime='text/plain';extension='py';}
  else throw new AgentError('artifact_not_found','成果格式不存在。',404);
  return new Response(body,{headers:{'content-type':mime+'; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"sandbox; default-src 'none'",'content-disposition':`attachment; filename="${task.id}-v${task.iteration}.${extension}"`,...(sceneHash?{'x-agent-scene-sha256':sceneHash}:{})}});
}
export async function handleAgentRequest(request,env={},ctx={},options={}) {
  let store,owner,id;
  try {
    owner=await(options.authorize||authorizedMissionScope)(request,env);
    const url=new URL(request.url),path=url.pathname.replace(/\/$/,''),method=request.method;
    if(path==='/api/agent/status'&&method==='GET')return json({...agentServiceStatus(env),publicAccess:isPublicMissionScope(owner)});
    if(path==='/api/agent/runtime-check'){
      if(method!=='GET')throw new AgentError('method_not_allowed','运行核验只接受 GET。',405);
      if(url.search||url.pathname!==path)throw new AgentError('runtime_check_input','运行核验使用固定样例，不接受参数或路径别名。',400);
      const result=await agentRuntimeCheck.run(env);return json(result,result.status==='passed'?200:503);
    }
    if(path==='/api/agent/tools'&&method==='GET')return json({tools:listAgentTools(url.searchParams.get('q')||'')});
    const toolMatch=/^\/api\/agent\/tools\/([a-z0-9.-]+)$/.exec(path);
    if(toolMatch&&method==='POST'){const input=await bodyJSON(request);agentKeys(input,['input'],'工具调用');return json({result:await executeAgentTool(toolMatch[1],input.input)});}
    store=options.store||createAgentStore(env);
    if(path==='/api/agent/modules'&&method==='GET')return json({modules:(await store.listModules(owner)).map(m=>modulePublicView(m)),tools:listAgentTools()});
    if(path==='/api/agent/modules'&&method==='POST'){
      requireModuleRuntime(env,options);
      const input=await bodyJSON(request);agentKeys(input,['name','description','source','inputSchema','input','testCases','requirements','dependencyIds','idempotencyKey','projectBasis','goalTaskId'],'Agent 模块提交');
      const name=agentText(input.name,'模块名称',120),description=agentText(input.description,'模块说明',2000),source=agentText(input.source,'模块源码',70000);
      validateAgentInputSchema(input.inputSchema);if(input.inputSchema.type!=='object')throw new AgentError('invalid_schema','模块参数接口必须是对象。');validateAgentModuleInput(input.input,input.inputSchema);
      if(!Array.isArray(input.testCases)||input.testCases.length<1||input.testCases.length>3)throw new AgentError('module_coverage','请提交 1–3 份不同合法输入，用于平台实际执行验证。');
      const testCases=input.testCases.map(item=>{agentKeys(item,['name','input'],'模块测试输入');validateAgentModuleInput(item.input,input.inputSchema);return {name:agentText(item.name,'测试名称',120),input:item.input};});
      const dependencyIds=input.dependencyIds||[];if(!Array.isArray(dependencyIds)||dependencyIds.length>3||new Set(dependencyIds).size!==dependencyIds.length)throw new AgentError('invalid_dependencies','依赖须为最多三个不同的既有模块 ID。');
      const dependencies=[];
      for(const id of dependencyIds){const dependency=await store.getModule(owner,id);if(dependency.validation.kernelVersion!==AGENT_SCENE_VALIDATION_VERSION||dependency.validation.runtimeVersion!==AGENT_MODULE_RUNTIME_VERSION)throw new AgentError('module_revalidation_required','依赖需要在当前版本重新验证。',422);if(dependency.dependencies?.length)throw new AgentError('dependency_depth','当前可组合无嵌套依赖的基础模块。',422);dependencies.push({id,specifier:`deps/${id}.js`,source:dependency.source,codeHash:dependency.codeHash,description:dependency.description,inputSchema:dependency.inputSchema});}
      const requirements=normalizeAgentRequirements(input.requirements||{intent:description,assumptions:[],criteria:[],manualChecks:['由调用 Agent 或项目人员核对设计目标及专业适用性。']});
      let goalLink={};
      if(input.goalTaskId!==undefined){
        const parent=await store.get(owner,requireAgentTaskId(input.goalTaskId));
        const basis=normalizeAgentProjectBasis(input.projectBasis);
        if(!parent.projectBasis||await hashAgentValue(parent.projectBasis)!==await hashAgentValue(basis))
          throw new AgentError('project_basis_mismatch','开发模块须与原委托使用同一项目资料版本。',409);
        goalLink={goalTaskId:parent.id};
      }
      const draftModule={name,description,source,inputSchema:input.inputSchema,usage:description,limitations:['由外部 Agent 提交；入库只覆盖平台实际执行与所列验证输入。'],dependencies,testCases,capabilities:['scene.geometry'],createdBy:{kind:'agent-supplied',...goalLink}};
      const prepared=await prepareAgentModuleExecution(draftModule,{input:input.input});
      const initialState={requirements,requirementsHash:await hashAgentValue(requirements),module:null,draftModule,plan:{summary:'直接执行调用 Agent 提交的模块，独立检查后保存可复用版本。',capabilities:draftModule.capabilities,gaps:[],moduleStrategy:'develop',moduleId:'',input:input.input,inputSchema:input.inputSchema,moduleName:name,moduleDescription:description,dependencyIds}};
      const creation=await store.create(owner,{brief:requirements.intent,title:name,idempotencyKey:input.idempotencyKey,projectBasis:input.projectBasis,requestIdentity:{type:'agent-module-submission',...goalLink,name,description,codeHash:prepared.receipt.codeHash,dependencyHash:prepared.receipt.dependencyHash,inputSchema:input.inputSchema,input:input.input,testCases,requirements}},{initialState});
      await dispatch(creation.task,env,options);return json({task:taskPublicView(creation.task)},creation.created?202:200);
    }
    const moduleMatch=/^\/api\/agent\/modules\/(mod_[a-f0-9]{32})(?:\/(run))?$/.exec(path);
    if(moduleMatch){
      const module=await store.getModule(owner,moduleMatch[1]);
      if(method==='GET'&&!moduleMatch[2])return json({module:modulePublicView(module,{source:true})});
      if(method!=='POST'||moduleMatch[2]!=='run')throw new AgentError('method_not_allowed','此工具接口不支持该请求方法。',405);
      if(module.validation?.runtimeVersion!==AGENT_MODULE_RUNTIME_VERSION||module.validation?.kernelVersion!==AGENT_SCENE_VALIDATION_VERSION)throw new AgentError('module_revalidation_required','模块需要在当前执行版本重新验证。',422);
      const input=await bodyJSON(request);agentKeys(input,['input','title','requirements','idempotencyKey','projectBasis'],'模块复用');validateAgentModuleInput(input.input,module.inputSchema);
      requireModuleRuntime(env,options);
      const requirements=normalizeAgentRequirements(input.requirements||{intent:input.title||`复用 ${module.name}`,assumptions:[],criteria:[],manualChecks:['核对本次成果是否满足实际任务。']});
      const initialState={requirements,requirementsHash:await hashAgentValue(requirements),plan:{summary:'由调用方指定参数直接复用已经验证的模块。',capabilities:module.capabilities||[],gaps:[],moduleStrategy:'reuse',moduleId:module.id,input:input.input,inputSchema:module.inputSchema,moduleName:module.name,moduleDescription:module.description,dependencyIds:[]},module:{...module,reused:true}};
      const creation=await store.create(owner,{brief:requirements.intent,title:input.title||module.name,idempotencyKey:input.idempotencyKey,projectBasis:input.projectBasis,requestIdentity:{type:'module-run',moduleId:module.id,assetHash:module.assetHash,input:input.input,requirements}},{initialState});const task=creation.task;
      await dispatch(task,env,options);return json({task:taskPublicView(task)},creation.created?202:200);
    }
    if(path==='/api/agent/tasks'&&method==='GET')return json({tasks:await store.list(owner)});
    if(path==='/api/agent/tasks'&&method==='POST'){
      requireModuleRuntime(env,options);
      const input=await bodyJSON(request);agentKeys(input,['brief','title','idempotencyKey','projectBasis'],'任务');
      const created=await store.create(owner,input);
      try{await dispatch(created.task,env,options);}catch(error){if(error.code==='agent_execution_unconfigured')throw error;/* Persisted queued task is retried by reconciliation. */}
      return json({task:taskPublicView(created.task)},created.created?202:200);
    }
    const match=/^\/api\/agent\/tasks\/(a_[a-f0-9-]{36})(?:\/(continue|artifacts)(?:\/([a-z-]+))?)?$/.exec(path);
    if(!match)throw new AgentError('not_found','Agent 接口不存在。',404);
    id=requireAgentTaskId(match[1]);let task=await store.get(owner,id);
    if(method==='GET'){
      if(match[2]&&match[2]!=='artifacts')throw new AgentError('method_not_allowed','该操作需要提交请求。',405);
      const iteration=url.searchParams.get('iteration');if(iteration!==null)task=await store.getVersion(owner,id,Number(iteration));
      if(url.searchParams.has('projectId')&&task.projectBasis?.projectId!==url.searchParams.get('projectId'))throw new AgentError('not_found','当前项目中没有此任务。',404);
      const revision=url.searchParams.get('revision');if(revision!==null&&Number(revision)!==task.revision)throw new AgentError('revision_conflict','页面与成果版本不一致，请刷新后下载。',409);
      if(match[2]==='artifacts'){if(!match[3])throw new AgentError('artifact_required','请选择成果格式。');if(['module','module-bundle'].includes(match[3])&&task.module?.id&&!task.module.source)task={...task,module:await store.getModule(owner,task.module.id)};return await agentTaskArtifact(task,match[3]);}
      return json({task:taskPublicView(task)});
    }
    if(method!=='POST'||match[2]!=='continue'||match[3])throw new AgentError('method_not_allowed','该任务接口不支持此请求方法。',405);
    const input=await bodyJSON(request);agentKeys(input,['feedback','expectedRevision','idempotencyKey'],'反馈');
    const feedback=agentText(input.feedback,'后续要求',6000),key=agentText(input.idempotencyKey,'提交标识',160,true),feedbackHash=await hashAgentValue(feedback);
    if(key&&task.execution?.continueKey===key){if(task.execution.feedbackHash!==feedbackHash)throw new AgentError('idempotency_conflict','提交标识已经用于不同反馈。',409);return json({task:taskPublicView(task)});}
    if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision!==task.revision)throw new AgentError('revision_conflict','任务已有更新，请重新读取后继续。',409);
    if(['queued','running'].includes(task.status))throw new AgentError('task_running','请等待本轮执行结束后再继续。',409);
    if(task.iteration>=task.budget.maxRounds)throw new AgentError('round_limit','本任务已达到迭代额度，可下载成果或建立新的复用任务。',409);
    if(task.budget.modelCalls>=task.budget.maxModelCalls)throw new AgentError('budget_exhausted','本任务的模型调用额度已用完。现有工具与成果仍可复用。',409);
    requireModuleRuntime(env,options);
    await store.archive(task);
    task.iterations.push({iteration:task.iteration,revision:task.revision,title:task.title,sceneHash:task.sceneHash||null,moduleId:task.module?.id||null,status:task.status,counts:task.analysis?.counts||null,feedback:task.execution.feedback||null});
    task.iteration++;task.status='queued';task.stage='planning';task.error=null;task.artifacts=[];task.budget.moduleAttempts=0;
    task.scene=null;task.analysis=null;task.sceneHash=null;task.requirements=null;task.requirementsHash=null;task.plan=null;
    task.execution={step:'plan',feedback,feedbackHistory:[...(task.execution.feedbackHistory||[]),feedback],continueKey:key||null,feedbackHash,lastError:null};
    // Completed and interrupted attempts are retained, and never charged as a fresh unrecorded run.
    for(const run of task.modelRuns)if(run.status==='running'){run.status='interrupted';run.outcome='unknown';}
    task=await store.save(task,{type:'task.continued',message:'反馈已保存，前一版本保留；Agent 将复用能力并生成新的成果版本。',data:{iteration:task.iteration,feedback}});
    await dispatch(task,env,options);return json({task:taskPublicView(task)},202);
  }catch(error){
    const known=error instanceof AgentError||error.name==='MissionError'||error instanceof RangeError||error instanceof TypeError;
    const payload={error:{code:error.code||'agent_service_error',message:known?String(error.message).slice(0,1200):'Agent 服务暂时不可用，已有任务会保留。'}};
    if(error.code==='revision_conflict'&&store&&owner&&id){try{payload.task=taskPublicView(await store.get(owner,id));}catch{}}
    return json(payload,error.status||(known?400:503));
  }
}
