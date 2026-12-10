/** Goal-directed agent work: discover, reuse, develop in isolation, check, and retain assets. */
import {callStructuredModel,parseModelJSON} from './model-client.js';
import {AgentError,agentObject,agentText,hashAgentValue,parseAgentJSON,normalizeAgentRequirements,validateAgentInputSchema,validateAgentModuleInput} from './agent-contract.js';
import {createAgentStore} from './agent-store.js';
import {missionSHA256} from './mission-store.js';
import {executeAgentModule,AGENT_MODULE_RUNTIME_VERSION,AGENT_MODULE_LIMITS,agentModuleRuntimeConfiguration} from './agent-module-runtime.js';
import {isPublicMissionScope,PUBLIC_AGENT_STORAGE_LIMITS} from './public-visitor-budget.js';
import {normalizeAgentScene,analyzeAgentScene} from '../dist/core/agent-scene.js';
import {listAgentTools} from '../dist/core/agent-tool-catalog.js';

export const AGENT_SCENE_VALIDATION_VERSION='1.0.0';
const strings={type:'array',items:{type:'string'}};
export const AGENT_PLAN_SCHEMA={type:'object',additionalProperties:false,required:['title','intent','summary','assumptions','criteriaJSON','manualChecks','capabilities','gaps','moduleStrategy','moduleId','inputJSON','moduleName','moduleDescription','inputSchemaJSON','dependencyIds'],properties:{title:{type:'string'},intent:{type:'string'},summary:{type:'string'},assumptions:strings,criteriaJSON:{type:'string'},manualChecks:strings,capabilities:strings,gaps:strings,moduleStrategy:{type:'string',enum:['reuse','develop']},moduleId:{type:'string'},inputJSON:{type:'string'},moduleName:{type:'string'},moduleDescription:{type:'string'},inputSchemaJSON:{type:'string'},dependencyIds:strings}};
export const AGENT_CODE_SCHEMA={type:'object',additionalProperties:false,required:['source','usage','limitations','testCases'],properties:{source:{type:'string'},usage:{type:'string'},limitations:strings,testCases:{type:'array',items:{type:'object',additionalProperties:false,required:['name','inputJSON'],properties:{name:{type:'string'},inputJSON:{type:'string'}}}}}};
const SCENE_CONTRACT=`工具输出 scene={format:'tensorarchitect-agent-scene',version:1,name,units:'m',site:{boundary:[[x,y],...]},objects:[{id,name,kind,geometry,material:{color:'#rrggbb'}}],assumptions:[string]}。
坐标x/y在地面，z竖直，米制；kind为真实用途的自由标签，可用英文稳定词；id唯一。geometry只支持以下类型：
polygon{type:'polygon',points:[[x,y],...],holes?:[ring],z:0,height:0.1}；path{type:'path',points:[[x,y],...],width:3,z:0.1,height:0.08,closed:false}；box{type:'box',x,y,z:0,width,depth,height,rotation:0}，x/y是盒子基点，rotation为角度；cylinder{type:'cylinder',x,y,z:0,radius,height}，x/y中心z底面；sphere{type:'sphere',x,y,z,radius}，x/y/z中心。
所有数字有限，尺寸为正，最多500对象。环不重复末点，自交和退化多边形无效。所有实体及路径宽度须在site边界内；给边界足够余量，树冠和圆柱半径也需计入。不用任意额外的形状类型。输出是可检查的概念空间模型，并非已经完成工程审查。`;
const PLAN_PROMPT=`你是TensorArchitect的任务Agent。平台是你可以复用、组合和扩展的工具与成果基础设施。先理解用户目标，再检索提供的工具/模块；能力不足时规划开发一个可复用的JavaScript工具，实际隔离运行后由独立几何工具验收。不要把新任务套进庭院教学楼。不得因为没有某个类型模板而拒绝任务。
当前这条执行通路面向建筑、景观和空间设计，交付真实可编辑场景、平面与三维几何；没有实跑的专业计算/Blender渲染不得称完成。仅有简单委托时采用合理的概念设计假设并明确记录，不假装有真实测绘或现场资料。
优先选择适用的已有模块，moduleStrategy='reuse'且moduleId必须来自提供的模块目录，其inputJSON必须符合该模块inputSchema。复用时允许不同输入，不能偷换用户要求。已有模块不能完成时选择'develop'，moduleId为空；给出可复用的模块名称、说明及参数schema（JSON文本）。inputSchema只支持type/properties/required/additionalProperties/items/enum/minimum/maximum/minItems/maxItems/minLength/maxLength/description/default；对象参数名用英文，additionalProperties=false，明确有限范围。参数需包含实际可改变的尺寸/数量等，源程序不能把本次尺寸写死。
criteriaJSON是需要在本次模型上执行的检查数组，支持：object-count{type,kind,min,max?}、area{type,kind,min,max?}（平方米）、area-ratio{type,kind,min,max?}（0-1比率）、path-connected{type,kind?}、path-width{type,kind?,min}、within-site{type,kind?}；每项有id/description。kind与实际产出一致。只有可由这些检查证明的要求放criteriaJSON，其他要求逐项放manualChecks，不能遗漏美学、舒适性或专业待验要求，也不能把用户明确的数值改低。任务的原始文字会与输出一起保留。
capabilities列出需要的能力；gaps说明本次具体新增能力；依赖已有模块时dependencyIds最多3项、必须来自目录。已有模块可以作为纯JS依赖组合，每项依赖提供默认函数(input)。每条假设、人工核对或缺口只写一次；仅列与本任务有关的项目。只输出符合schema的JSON，不输出实际场景、不声称通过检查。
${SCENE_CONTRACT}`;
const CODE_PROMPT=`你为TensorArchitect现场开发一个可复用的纯JavaScript工具模块。只输出JSON，其中source是一份可执行的ES module源码，export default function(input){...return scene}，不得输出Markdown围栏。使用参数化算法生成场景，始终读取输入尺寸与数量；不要写死本次场地、对象位置或单一成果。只允许普通同步JS/Math/数组对象，不使用Date、随机数、fetch、网络、计时器、eval、Function、文件、运行环境、外部库或模型自报检查。
可import给定依赖的相对路径'./deps/<id>.js'；未给定依赖时source自包含。每个依赖都默认导出函数(input)并返回scene；可以组合其对象但需要稳定唯一id及合理坐标变换。不要把整个应用复制为模块。
根据任务语义设计清晰的空间组织与功能分区；对象的kind须与检查匹配。path-connected要求相应路径真实相交/接续；闭合环路用closed:true，入口支路应连到环路。避免水体与陆上主要活动区域重叠，不用覆盖全场的大底板伪称绿地。自然树木可用树干cylinder+树冠sphere，物体数量适度，不靠几百个装饰掩盖设计缺失。盒子x/y为基点，旋转通常0；场地内至少留出树冠半径/路径半宽余量。
testCases提供1–3份与主任务不同的合法输入（JSON文本），测试参数化；由平台实际运行并检查，模型不能提供通过分数。usage说明参数作用，limitations明确边界。
${SCENE_CONTRACT}`;

function listText(value,label,max=30){if(!Array.isArray(value)||value.length>max)throw new AgentError('invalid_plan',`${label}数量无效。`);return value.map(v=>agentText(v,label,1000));}
function normalizePlan(raw) {
  agentObject(raw,'任务规划');
  const requirements=normalizeAgentRequirements({intent:raw.intent,assumptions:raw.assumptions,criteria:parseAgentJSON(raw.criteriaJSON,'检查定义',16000),manualChecks:raw.manualChecks});
  if(!['reuse','develop'].includes(raw.moduleStrategy))throw new AgentError('invalid_plan','规划需要明确复用或开发工具。');
  const input=parseAgentJSON(raw.inputJSON,'工具输入'),inputSchema=parseAgentJSON(raw.inputSchemaJSON,'输入schema',30000);validateAgentInputSchema(inputSchema);
  if(inputSchema.type!=='object')throw new AgentError('invalid_plan','工具输入必须是参数对象。');
  if(raw.moduleStrategy==='develop')validateAgentModuleInput(input,inputSchema);
  return {title:agentText(raw.title,'名称',120),requirements,summary:agentText(raw.summary,'计划',3000),capabilities:listText(raw.capabilities,'能力'),gaps:listText(raw.gaps,'缺口'),moduleStrategy:raw.moduleStrategy,moduleId:agentText(raw.moduleId,'模块ID',100,true),input,moduleName:agentText(raw.moduleName,'工具名',120),moduleDescription:agentText(raw.moduleDescription,'工具说明',2000),inputSchema,dependencyIds:listText(raw.dependencyIds||[],'依赖',3)};
}
function reusable(module) {return module.validation?.status==='contract-verified'&&module.validation?.runtimeVersion===AGENT_MODULE_RUNTIME_VERSION&&module.validation?.kernelVersion===AGENT_SCENE_VALIDATION_VERSION;}
// Keep the entire tool index discoverable while spending the project planning
// context on descriptions relevant to this brief, including unsegmented Chinese.
function projectToolContext(tools,brief) {
  const terms=text=>{
    const result=new Set((text.toLowerCase().match(/[a-z]{2,}[a-z0-9]*/g)||[]));
    for(const word of text.match(/\p{Script=Han}+/gu)||[]){
      const characters=[...word];
      for(let i=1;i<characters.length;i++)result.add(characters[i-1]+characters[i]);
    }
    return result;
  };
  const query=terms(brief),frequency=new Map();
  const matches=tools.map(tool=>{
    const matching=[...terms([tool.id,tool.description,tool.scope].join(' '))].filter(term=>query.has(term));
    for(const term of matching)frequency.set(term,(frequency.get(term)||0)+1);
    return {tool,matching};
  });
  const score=entry=>entry.matching.reduce((total,term)=>total+Math.log1p(tools.length/frequency.get(term)),0);
  return {availableToolIds:tools.map(tool=>tool.id),tools:matches.map(entry=>({tool:entry.tool,score:score(entry)}))
    .filter(entry=>entry.score>0).sort((a,b)=>b.score-a.score).slice(0,8).map(entry=>entry.tool)};
}
// A project module's own registration proves the scope of its geometry and
// checks. One numeric parameter can be selected without re-encoding those
// checks or the source coordinates as model-generated JSON strings.
async function projectParameterCandidates(task,library,store) {
  if(!task.projectBasis||task.brief.length>3000||task.iteration!==1||task.execution.projectSelectionChecked||
     task.execution.modelResponse?.kind==='plan'||(task.execution.modelResponse?.kind!=='select'&&task.budget.maxModelCalls-task.budget.modelCalls<2))return [];
  const candidates=[];
  for(const module of library.filter(item=>item.createdBy?.kind==='agent-supplied').slice(0,5)){
    const schema=module.inputSchema,keys=Object.keys(schema?.properties||{});
    if(keys.length!==1||schema.required?.length!==1||schema.required[0]!==keys[0]||
       !['number','integer'].includes(schema.properties[keys[0]].type)||!module.createdBy.taskId)continue;
    let origin;
    try{origin=await store.get(task.ownerScope,module.createdBy.taskId);}catch(error){if(error.code==='task_not_found')continue;throw error;}
    const basis=origin.projectBasis;
    if(!basis||['projectId','dossierId','sourceRevision','briefSHA256'].some(key=>basis[key]!==task.projectBasis[key])||
       origin.module?.id!==module.id||!origin.requirements||!origin.sceneHash||origin.analysis?.counts?.fail!==0)continue;
    let instruction=task.brief;
    const original=origin.requirements.intent;
    if(task.brief.startsWith(original)&&await missionSHA256(original)===basis.briefSHA256)
      instruction=task.brief.slice(original.length).trim();
    const literals=instruction.normalize('NFKC').match(/[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?/g)||[];
    const values=[...new Set(literals.map(Number))];
    if(values.length!==1||!Number.isFinite(values[0]))continue;
    candidates.push({module,parameter:keys[0],origin,instruction,explicitValue:values[0]});
  }
  return candidates;
}

async function selectProjectParameter(task,candidates,store,env,options) {
  const ids=candidates.map(item=>item.module.id);
  const schema={type:'object',additionalProperties:false,required:['selectedModule','value','reason'],
    properties:{selectedModule:{type:'string',enum:['none',...ids]},value:{type:'number'},reason:{type:'string'}}};
  const descriptions=candidates.map(({module,origin,instruction})=>({id:module.id,name:module.name,description:module.description,
    inputSchema:module.inputSchema,registeredChecks:origin.requirements.criteria,manualChecks:origin.requirements.manualChecks,currentInstruction:instruction}));
  const messages=[{role:'system',content:'Choose a listed module only if this round asks for one explicit numeric parameter on the same project and the registered checks and geometry still apply. Return none for ambiguity, multiple requested outputs, new checks or changes outside that scope. Use the number in currentInstruction for the input. The acceptance threshold is separate and may exceed the requested value. A deliberately failing design is valid. Give one brief reason.'},
    {role:'user',content:JSON.stringify({verifiedModules:descriptions})}];
  const result=await modelStep(task,store,env,options,'select',messages,schema);
  task=result.task;delete task.execution.modelResponse;task.execution.projectSelectionChecked=true;
  const raw=result.raw,selected=candidates.find(item=>item.module.id===raw.selectedModule);
  let input;
  if(selected&&raw.value===selected.explicitValue){
    input={[selected.parameter]:raw.value};
    try{validateAgentModuleInput(input,selected.module.inputSchema);}catch{input=null;}
  }
  if(!input)return store.save(task,{type:'module.project_selection_deferred',message:'原项目资产或参数不足以直接执行，继续按委托进行完整规划。',data:{candidateIds:ids}});
  const {module,origin}=selected;
  const manual='核对本轮委托与沿用的项目检查条件一致。';
  // Keep every original manual review. If the source is at the contract limit,
  // defer to the full planner, which can explicitly reconcile all requirements.
  const manualChecks=[...new Set([...origin.requirements.manualChecks,manual])];
  if(manualChecks.length>30)return store.save(task,{type:'module.project_selection_deferred',message:'需完整核对此次人工检查范围。',data:{candidateIds:ids}});
  const requirements=normalizeAgentRequirements({...origin.requirements,intent:task.brief,manualChecks});
  task.requirements=requirements;task.requirementsHash=await hashAgentValue({brief:task.brief,requirements});
  task.plan={title:task.title,summary:'按本轮委托复用同一任务书版本的验证资产，并重新运行原检查。',requirements,
    moduleStrategy:'reuse',moduleId:module.id,moduleName:module.name,moduleDescription:module.description,inputSchema:module.inputSchema,
    input,capabilities:module.capabilities||[],gaps:[],dependencyIds:[],criteriaSource:{taskId:origin.id,revision:origin.revision,requirementsHash:origin.requirementsHash}};
  task.module={...module,reused:true};task.execution.step='execute';task.stage='executing';
  return store.save(task,{type:'module.selected',message:'已按本轮参数选中原项目模块，沿用的原检查条件和本轮执行将分别留存。',
    data:{moduleId:module.id,codeHash:module.codeHash,sourceTask:origin.id,parameter:selected.parameter,instruction:selected.instruction}});
}

function moduleDescriptor(m){return {id:m.id,name:m.name,description:m.description,inputSchema:m.inputSchema,version:m.version,validation:m.validation?.scope,reuseCount:m.reuseCount,dependencies:(m.dependencies||[]).map(d=>({id:d.id,specifier:d.specifier}))};}
function knownFailures(analysis) {return (analysis?.checks||[]).filter(c=>c.status==='fail').map(c=>({code:c.code||c.id,message:c.message||c.description||c.title,objectIds:c.objectIds}));}
function checkEvidence(scene,analysis,execution,name){return {name,inputHash:execution.inputHash,outputHash:execution.outputHash,executionFingerprint:execution.executionFingerprint,codeHash:execution.codeHash,dependencyHash:execution.dependencyHash,wrapperHash:execution.wrapperHash,objectCount:scene.objects.length,checks:analysis.checks.map(c=>({id:c.id||c.code,status:c.status,message:c.message||c.title})),runtime:execution.runtime,executed:true};}
function alternativeInput(input,schema) {
  const copy=structuredClone(input),preferred=Object.keys(schema.properties||{}).sort((a,b)=>Number(/width|depth|length|radius|size|count/i.test(b))-Number(/width|depth|length|radius|size|count/i.test(a)));
  for(const key of preferred){const s=schema.properties[key],v=copy[key];if(typeof v!=='number'||!['number','integer'].includes(s.type))continue;const step=s.type==='integer'?Math.max(1,Math.round(Math.abs(v)*.1)):Math.max(.1,Math.abs(v)*.1);for(const candidate of [v+step,v-step]){copy[key]=candidate;try{validateAgentModuleInput(copy,schema);return copy;}catch{}}copy[key]=v;}
  return null;
}
async function reserveModel(task,store,kind,prompt) {
  if(task.budget.modelCalls>=task.budget.maxModelCalls)throw new AgentError('budget_exhausted','本任务的模型调用额度已用完，已产生的成果和工具均已保留。',409);
  if(task.modelRuns.some(r=>r.status==='running'))throw new AgentError('model_outcome_unknown','上次模型调用尚无持久结果，已停止自动重复调用。可在保留成果上提交后续任务。',409);
  // A rejected reservation has not called the provider and must not be charged.
  task=structuredClone(task);
  task.budget.modelCalls++;if(kind==='develop')task.budget.moduleAttempts++;
  task.modelRuns.push({id:'run_'+crypto.randomUUID(),iteration:task.iteration,kind,status:'running',startedAt:store.now(),promptHash:await hashAgentValue(prompt)});
  return await store.save(task,{type:'model.started',message:kind!=='develop'?'正在理解目标并检索已有工具。':'正在为具体能力缺口编写或修正工具模块。',data:{kind,modelCalls:task.budget.modelCalls}});
}
async function modelStep(task,store,env,options,kind,messages,schema) {
  const saved=task.execution.modelResponse;
  if(saved?.iteration===task.iteration&&saved.kind===kind)return {task,raw:saved.raw};
  task=await reserveModel(task,store,kind,messages);
  try {
    const response=await(options.callModel||callStructuredModel)(env,{messages,schema,schemaName:kind==='select'?'agent_project_module_selection':kind==='plan'?'agent_task_plan':'agent_tool_source',maxTokens:11000,timeoutMs:65000},options.fetchImpl);
    const run=task.modelRuns.at(-1);Object.assign(run,{provider:response.provider,model:response.model,requestId:response.requestId||null,usage:response.usage||null,responseHash:await hashAgentValue(response.content),executed:true});
    const raw=parseModelJSON(response.content);run.status='completed';run.completedAt=store.now();
    task.execution.modelResponse={kind,iteration:task.iteration,runId:run.id,raw};
    task=await store.save(task,{type:'model.completed',message:kind!=='develop'?'任务规划已返回，正在核对可执行接口。':'模块源码已返回，接下来实际执行与验证。',data:{kind,runId:run.id}});
    return {task,raw};
  } catch(error) {
    if(error.code==='revision_conflict')throw error;
    // The provider did return. Keep its completed run and response digest even
    // when its body cannot fit in the durable task; never reissue that call.
    if(error.code==='task_capacity'){error.agentTask=task;throw error;}
    const run=task.modelRuns.at(-1);run.status='failed';run.completedAt=store.now();run.error=String(error.message).slice(0,1000);
    task=await store.save(task,{type:'model.failed',message:'本次模型调用未形成可用结果。',data:{code:error.code||'model_failed'}});
    error.agentTask=task;throw error;
  }
}
/** A capacity failure retains evidence and source, never a truncated scene. */
async function stopForCapacity(task,store,error) {
  const next=structuredClone(task),execution=next.execution||(next.execution={}),pending=execution.modelResponse;
  const draft=pending?.kind==='develop'&&typeof pending.raw?.source==='string'
    ? {...execution.draftModule,source:pending.raw.source,name:next.plan?.moduleName,createdBy:{kind:'unverified-model-response',runId:pending.runId}}
    : execution.draftModule;
  const inputHash=execution.lastRun?.inputHash||(next.plan?.input===undefined?null:await hashAgentValue(next.plan.input));
  const inputSchema=draft?.inputSchema||next.plan?.inputSchema||next.module?.inputSchema;
  const inputSchemaHash=inputSchema?await hashAgentValue(inputSchema):null;
  const sourceHash=typeof draft?.source==='string'?await hashAgentValue(draft.source):next.module?.codeHash||null;
  const omitted=['scene','analysis','plan.input','requirements','plan.capabilities','plan.gaps','execution.modelResponse','execution.draftModule.testCases'];
  execution.rejectedOutput={code:'task_capacity',outputHash:execution.lastRun?.outputHash||null,sceneHash:next.sceneHash||null,inputHash,inputSchemaHash,codeHash:sourceHash,objectCount:next.scene?.objects?.length??null,checkCounts:next.analysis?.counts||null,checks:(next.analysis?.checks||[]).map(c=>({id:c.id||c.code,status:c.status})),omittedFields:omitted,scope:'成果或模型响应超过任务存储上限；未截短场景冒充交付。保留摘要、实际执行记录与可保存的源码，已验证模块仍可按 ID 获取。'};
  if(pending)execution.rejectedOutput.modelResponse={kind:pending.kind,runId:pending.runId,responseHash:next.modelRuns.find(run=>run.id===pending.runId)?.responseHash||null,stored:false};
  delete execution.operation;delete execution.modelResponse;
  if(draft){
    const sourceBytes=typeof draft.source==='string'?new TextEncoder().encode(draft.source).byteLength:0;
    execution.draftModule={name:draft.name||next.plan?.moduleName||'未完成模块',codeHash:sourceHash,inputSchemaHash,dependencies:(draft.dependencies||[]).map(d=>({id:d.id,specifier:d.specifier,codeHash:d.codeHash})),createdBy:draft.createdBy};
    if(typeof draft.source==='string'&&sourceBytes<=AGENT_MODULE_LIMITS.sourceBytes)execution.draftModule.source=draft.source;
    else {execution.rejectedOutput.sourceOmitted={codeHash:sourceHash,bytes:sourceBytes,reason:'源码本身超过隔离运行器允许的字节上限，未被注册或执行为有效模块。'};omitted.push('execution.draftModule.source');}
    if(inputSchema)execution.draftModule.inputSchema=inputSchema;
    omitted.push('execution.draftModule.dependencies.source');
  }
  if(next.module?.id){
    const module=next.module;
    next.module={id:module.id,name:module.name,version:module.version,codeHash:module.codeHash,assetHash:module.assetHash,reused:module.reused,sourceAvailableAt:`/api/agent/modules/${module.id}`};
    omitted.push('module.source','module.dependencies','module.validation');
  }
  next.scene=null;next.analysis=null;next.sceneHash=null;next.requirements=null;next.artifacts=[];
  if(next.plan)next.plan={summary:String(next.plan.summary||'').slice(0,500),moduleStrategy:next.plan.moduleStrategy,moduleId:next.plan.moduleId,moduleName:next.plan.moduleName,inputHash,inputSchemaHash};
  // Full user feedback remains in its archived iteration. Event payloads can
  // contain large failure bodies; preserve their identity and explicitly note
  // that diagnostics were compacted for this failure record.
  next.events=(next.events||[]).map(event=>({...event,message:String(event.message||'').slice(0,200),data:Object.fromEntries(Object.entries(event.data||{}).filter(([key,value])=>['code','kind','runId','moduleId','sceneHash','reused','modelCalls'].includes(key)&&['string','number','boolean'].includes(typeof value)))}));
  omitted.push('events.largePayloads');
  next.status='failed';next.stage='finished';execution.step='done';execution.completedAt=store.now();
  next.error={code:'task_capacity',message:'本轮结果超过存储上限，未作为完整成果交付。实际执行摘要与源码引用已保留；请减少对象说明、对象数量或拆分任务。'};
  const maximum=isPublicMissionScope(next.ownerScope)?PUBLIC_AGENT_STORAGE_LIMITS.taskSnapshotBytes:1750000;
  const bytes=()=>new TextEncoder().encode(JSON.stringify(next)).byteLength;
  if(bytes()>maximum-4096){delete execution.feedbackHistory;omitted.push('execution.feedbackHistory');}
  if(bytes()>maximum-4096&&execution.draftModule?.inputSchema){delete execution.draftModule.inputSchema;omitted.push('execution.draftModule.inputSchema');}
  if(bytes()>maximum-4096){next.events=next.events.slice(-20);omitted.push('events.olderEntries');next.iterations=(next.iterations||[]).map(({feedback,...iteration})=>iteration);}
  return await store.save(next,{type:'task.capacity_stopped',message:next.error.message,data:{code:'task_capacity',outputHash:execution.rejectedOutput.outputHash,objectCount:execution.rejectedOutput.objectCount}});
}
async function dependenciesFor(task,store) {
  const deps=[];
  for(const id of task.plan.dependencyIds){const m=await store.getModule(task.ownerScope,id);if(!reusable(m))throw new AgentError('dependency_unverified','依赖模块需要重新验证。',422);if(m.dependencies?.length)throw new AgentError('dependency_depth','本轮只组合无嵌套依赖的工具，请选取基础模块。',422);deps.push({id:m.id,specifier:`deps/${m.id}.js`,source:m.source,codeHash:m.codeHash,description:m.description,inputSchema:m.inputSchema});}
  return deps;
}
async function requestRepair(task,store,error) {
  if(error.code==='revision_conflict')throw error;
  if(error.code==='task_capacity')return await stopForCapacity(task,store,error);
  delete task.execution.operation;delete task.execution.modelResponse;
  const reason=String(error.message||error).slice(0,8000);task.execution.lastError=reason;
  if(error.execution)task.execution.lastExecutionFailure=error.execution;
  const runtimeMissing=error.code==='module_runtime_unconfigured';
  // The caller selected a specific asset and input. A failing check belongs to
  // that version. Only a new feedback round may request another implementation.
  const fixedRun=task.iteration===1&&(task.plan?.criteriaSource||task.events.some(event=>event.type==='module.direct_reuse'));
  if(!fixedRun&&!runtimeMissing&&task.budget.moduleAttempts<task.budget.maxModuleAttempts&&task.budget.modelCalls<task.budget.maxModelCalls){task.plan.moduleStrategy='develop';task.plan.moduleId='';task.execution.step='develop';task.stage='developing';task.status='running';return await store.save(task,{type:'module.repair_requested',message:'实际执行或检查发现问题，Agent 将修正模块后重跑。',data:{reason}});}
  task.status=task.scene?'needs-review':'failed';task.stage='finished';task.error={code:error.code||'validation_failed',message:reason};task.execution.step='done';
  task=await store.save(task,{type:'task.stopped',message:runtimeMissing?'模块隔离执行尚未连接，本轮已停止；源码与已有成果保留。':fixedRun?'指定模块与参数的实际检查已保留，可查看未通过项。':'本轮已达到修正额度，实际成果与未解决问题均已保留。',data:{reason}});await store.archive(task);return task;
}
export async function runAgentTaskStep(ref,env,options={}) {
  const store=options.store||createAgentStore(env),execute=options.executeModule||executeAgentModule;
  let task=await store.get(ref.ownerScope,ref.id);
  if(!['queued','running'].includes(task.status))return task;
  try {
    const activeModel=task.modelRuns.find(run=>run.status==='running'),operation=task.execution.operation;
    if(activeModel||operation?.status==='running') {
      const active=activeModel||operation,age=Date.parse(store.now())-Date.parse(active.startedAt);
      if(Number.isFinite(age)&&age<90000)return task;
      throw new AgentError(activeModel?'model_outcome_unknown':'module_outcome_unknown','上次执行已中断且没有持久结果；已保留执行记录，不会自动重复计费或采用未知成果。',409);
    }
    // All current goal plans need a module. Stop before any paid model call;
    // already computed deliveries and explicit host/test executors remain usable.
    const customExecutor=typeof execute==='function'&&execute!==executeAgentModule||typeof options.localExecutor==='function';
    if(['plan','develop','execute'].includes(task.execution.step)&&!customExecutor&&!agentModuleRuntimeConfiguration(env).configured)throw new AgentError('module_runtime_unconfigured','模块隔离执行尚未连接，本轮没有继续调用模型或运行模块。已有源码与成果已保留。',503);
    if(task.execution.step==='plan') {
      task.status='running';task.stage='planning';
      const library=(await store.listModules(task.ownerScope)).filter(reusable).slice(0,30);
      if(task.projectBasis&&!library.length&&!task.execution.inventoryGapRecorded){
        task.execution.inventoryGapRecorded=true;
        return store.save(task,{type:'capability.inventory_empty',message:'已检查当前任务空间，没有可执行的已验证模块。原始委托保留，可继续规划开发或接收外部模块。',
          data:{verifiedModuleCount:0,projectBasis:task.projectBasis}});
      }
      const candidates=await projectParameterCandidates(task,library,store);
      if(candidates.length)return await selectProjectParameter(task,candidates,store,env,options);
      const tools=listAgentTools().map(t=>({id:t.id,description:t.description,availability:t.availability,scope:t.verification?.scope}));
      const discovery=task.projectBasis?{projectBasis:task.projectBasis,...projectToolContext(tools,task.brief+' '+(task.execution.feedback||''))}:{tools};
      const context={prior:task.iterations.at(-1)||null,currentModule:task.module?moduleDescriptor(task.module):null,storage:isPublicMissionScope(task.ownerScope)?{taskSnapshotBytes:PUBLIC_AGENT_STORAGE_LIMITS.taskSnapshotBytes,guidance:'公开成果包含场景、检查和执行记录；优先适量实体，省略重复对象说明，超大范围应拆分任务。'}:null,...discovery,modules:library.map(moduleDescriptor),brief:task.brief,feedback:task.execution.feedback,feedbackHistory:task.execution.feedbackHistory||[]};
      // Only the listed assets have passed validation for this runtime and owner.
      const schema={...AGENT_PLAN_SCHEMA,properties:{...AGENT_PLAN_SCHEMA.properties,
        moduleStrategy:{type:'string',enum:library.length?['reuse','develop']:['develop']},
        moduleId:{type:'string',enum:['',...library.map(module=>module.id)]}}};
      const result=await modelStep(task,store,env,options,'plan',[{role:'system',content:PLAN_PROMPT},{role:'user',content:JSON.stringify(context)}],schema);task=result.task;
      delete task.execution.modelResponse;
      let plan;
      try{plan=normalizePlan(result.raw);}catch(error){task.execution.planErrors=(task.execution.planErrors||0)+1;if(task.execution.planErrors<2&&task.budget.modelCalls<task.budget.maxModelCalls){task.execution.feedback=(task.execution.feedback||'')+'\n规划接口错误，须修正：'+error.message;return await store.save(task,{type:'plan.rejected',message:'规划接口未通过，正在按原始目标修正。',data:{reason:error.message}});}throw error;}
      task.requirements=plan.requirements;task.plan=plan;task.title=plan.title;task.requirementsHash=await hashAgentValue({brief:task.brief,feedback:task.execution.feedback,requirements:task.requirements});
      task.execution.planErrors=0;
      if(plan.moduleStrategy==='reuse') {
        const module=await store.getModule(task.ownerScope,plan.moduleId);if(!reusable(module))throw new AgentError('module_revalidation_required','选择的模块版本需要重新验证。',422);
        validateAgentModuleInput(plan.input,module.inputSchema);task.plan.inputSchema=module.inputSchema;task.module={...module,reused:true};task.execution.step='execute';task.stage='executing';
        return await store.save(task,{type:'module.selected',message:'已找到经过验证的工具版本，将复用源码并检查本次新输入和成果。',data:{moduleId:module.id,codeHash:module.codeHash}});
      }
      task.execution.step='develop';task.stage='developing';task.module=null;
      return await store.save(task,{type:'capability.development',message:'已有模块尚不能完整解决目标，已建立工具开发子任务。',data:{capabilities:plan.capabilities,gaps:plan.gaps}});
    }
    if(task.execution.step==='develop') {
      task.status='running';task.stage='developing';
      const dependencies=await dependenciesFor(task,store),context={originalBrief:task.brief,feedback:task.execution.feedback,requirements:task.requirements,plan:task.plan,storage:isPublicMissionScope(task.ownerScope)?{taskSnapshotBytes:PUBLIC_AGENT_STORAGE_LIMITS.taskSnapshotBytes,moduleBytes:PUBLIC_AGENT_STORAGE_LIMITS.moduleBytes,guidance:'场景还要连同检查记录持久化。保持对象数量适量，不为每个对象重复长说明；大任务应分解。'}:null,dependencies:dependencies.map(d=>({specifier:d.specifier,description:d.description,inputSchema:d.inputSchema})),previousSource:task.execution.draftModule?.source||task.module?.source||null,actualFailure:task.execution.lastError||null};
      const result=await modelStep(task,store,env,options,'develop',[{role:'system',content:CODE_PROMPT},{role:'user',content:JSON.stringify(context)}],AGENT_CODE_SCHEMA);task=result.task;
      delete task.execution.modelResponse;
      try {
        const raw=result.raw,source=agentText(raw.source,'工具源码',70000),testCases=Array.isArray(raw.testCases)?raw.testCases.slice(0,3).map(t=>({name:agentText(t.name,'测试名',120),input:parseAgentJSON(t.inputJSON,'测试输入')})):[];
        for(const item of testCases)validateAgentModuleInput(item.input,task.plan.inputSchema);
        task.execution.draftModule={name:task.plan.moduleName,description:task.plan.moduleDescription,source,inputSchema:task.plan.inputSchema,usage:agentText(raw.usage,'使用说明',4000),limitations:listText(raw.limitations||[],'限制',20),dependencies,testCases,capabilities:task.plan.capabilities,createdBy:{kind:'agent-generated',taskId:task.id,runId:task.modelRuns.at(-1).id}};
      }catch(error){return await requestRepair(task,store,error);}
      task.execution.step='execute';task.stage='executing';
      return await store.save(task,{type:'module.source_ready',message:'新工具源码已保存，准备在隔离运行环境中执行。',data:{codeHash:await hashAgentValue(task.execution.draftModule.source),dependencies:dependencies.map(d=>d.id)}});
    }
    if(task.execution.step==='execute') {
      const fresh=!!task.execution.draftModule,module=task.execution.draftModule||task.module;
      if(!module)throw new AgentError('module_missing','任务缺少可执行模块。',422);
      validateAgentModuleInput(task.plan.input,module.inputSchema);
      task.status='running';task.stage='checking';
      task.execution.operation={id:'exec_'+crypto.randomUUID(),kind:'execute',status:'running',startedAt:store.now()};
      task=await store.save(task,{type:'module.execution_started',message:fresh?'正在隔离执行新模块并进行独立检查。':'正在执行复用模块，并检查本次实际成果。',data:{reused:!fresh}});
      try {
        const run=await execute(module,{input:task.plan.input,env,localExecutor:options.localExecutor});
        task.execution.lastRun=run.execution;
        const scene=normalizeAgentScene(run.output),analysis=analyzeAgentScene(scene,task.requirements);
        task.scene=scene;task.analysis=analysis;task.sceneHash=await hashAgentValue(scene);task.execution.lastRun=run.execution;
        if(knownFailures(analysis).length)throw new AgentError('scene_checks_failed',JSON.stringify(knownFailures(analysis)),422);
        if(fresh) {
          const second=await execute(module,{input:task.plan.input,env,localExecutor:options.localExecutor});
          if(second.execution.outputHash!==run.execution.outputHash)throw new AgentError('module_nondeterministic','同一输入的两次实际执行结果不同，需要稳定的可复现算法。',422);
          const cases=[checkEvidence(scene,analysis,run.execution,'current-task')];
          const otherInputs=module.testCases?.map(t=>({name:t.name,input:t.input}))||[],alternative=alternativeInput(task.plan.input,module.inputSchema);
          if(alternative)otherInputs.unshift({name:'platform-parameter-variation',input:alternative});
          const seen=new Set([run.execution.inputHash]);
          for(const item of otherInputs.slice(0,3)){
            validateAgentModuleInput(item.input,module.inputSchema);const inputHash=await hashAgentValue(item.input);if(seen.has(inputHash))continue;seen.add(inputHash);
            const trial=await execute(module,{input:item.input,env,localExecutor:options.localExecutor}),trialScene=normalizeAgentScene(trial.output),trialAnalysis=analyzeAgentScene(trialScene,{criteria:[],manualChecks:[]});
            if(knownFailures(trialAnalysis).length)throw new AgentError('module_fixture_failed',`${item.name}: ${JSON.stringify(knownFailures(trialAnalysis))}`,422);
            if(item.name==='platform-parameter-variation'&&trial.execution.outputHash===run.execution.outputHash)throw new AgentError('module_ignores_input','平台改变了声明的尺寸或数量参数，但模块输出完全相同；请实现实际参数化。',422);
            cases.push(checkEvidence(trialScene,trialAnalysis,trial.execution,item.name));
          }
          if(cases.length<2)throw new AgentError('module_coverage','新模块至少需要两份不同合法输入的实际执行证据。',422);
          const validation={status:'contract-verified',codeHash:run.execution.codeHash,dependencyHash:run.execution.dependencyHash,wrapperHash:run.execution.wrapperHash,inputSchemaHash:await hashAgentValue(module.inputSchema),runtimeVersion:AGENT_MODULE_RUNTIME_VERSION,kernelVersion:AGENT_SCENE_VALIDATION_VERSION,deterministic:true,executed:true,validatedAt:store.now(),cases,repeat:checkEvidence(scene,analysis,second.execution,'deterministic-repeat'),scope:'已实际检查所列输入的场景格式、几何基础条件、确定性与参数响应；本任务可计算要求另按每次输出检查。未证明任意输入、美学或工程适用性。'};
          const {testCases,...persisted}=module;task.module={...await store.registerModule(task.ownerScope,{...persisted,validation}),reused:false};
          delete task.execution.draftModule;
        }
        delete task.execution.operation;task.execution.step='deliver';task.stage='delivering';task.error=null;
        return await store.save(task,{type:fresh?'module.retained':'module.reused',message:fresh?'工具通过实际执行验证，已保存为可复用能力。':'已复用既有验证资产，并完成本次新成果检查。',data:{moduleId:task.module.id,codeHash:task.module.codeHash,reuseCount:task.module.reuseCount,sceneHash:task.sceneHash,checks:task.analysis.counts}});
      }catch(error){return await requestRepair(task,store,error);}
    }
    if(task.execution.step==='deliver') {
      task.status=task.analysis.counts?.fail||task.analysis.counts?.unknown?'needs-review':'completed';task.stage='finished';task.execution.step='done';task.execution.completedAt=store.now();
      const sourceRevision=task.revision+1;
      task.artifacts=['json','svg','obj','module','report','blender'].map(format=>({format,filename:`${task.id}-v${task.iteration}.${({json:'json',svg:'svg',obj:'obj',module:'js',report:'report.json',blender:'py'})[format]}`,url:`/api/agent/tasks/${task.id}/artifacts/${format}?iteration=${task.iteration}`,sourceHash:task.sceneHash,sourceRevision}));
      task=await store.save(task,{type:'task.delivered',message:'本轮可编辑成果、工具源码与检查记录已保存，可继续反馈和复用。',data:{formats:task.artifacts.map(a=>a.format),engineeringApproved:false}});await store.archive(task);return task;
    }
    throw new AgentError('invalid_stage','Agent 任务阶段无效。',500);
  }catch(error) {
    if(error.code==='revision_conflict')throw error;
    if(error.code==='task_capacity')return await stopForCapacity(error.agentTask||task,store,error);
    task=error.agentTask||await store.get(ref.ownerScope,ref.id);
    if(!['queued','running'].includes(task.status))return task;
    if(error.code==='model_outcome_unknown'){
      const interrupted=task.modelRuns.find(run=>run.status==='running');
      if(interrupted){interrupted.status='interrupted';interrupted.outcome='unknown';interrupted.detectedAt=store.now();}
    }
    if(error.code==='module_outcome_unknown'&&task.execution.operation){
      task.execution.operation.status='interrupted';task.execution.operation.outcome='unknown';task.execution.operation.detectedAt=store.now();
    }
    task.status=task.scene?'needs-review':'failed';task.stage='finished';task.execution.step='done';task.error={code:error.code||'agent_execution_failed',message:String(error.message||'执行失败').slice(0,1200)};
    task=await store.save(task,{type:'task.failed',message:'任务保留了已执行的记录和可用成果。',data:task.error});await store.archive(task);return task;
  }
}
