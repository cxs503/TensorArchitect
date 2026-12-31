import {ROOM_MEP_TOOL,roomMepRefs} from './project-tasks/room-mep-production.js';
import {MAPPED_PIPE_TOOL,mappedPipeObjectIds,mappedPipeSpaceIds} from './project-delivery/mapped-pipe-stage.js';
import {MIXED_MAINTENANCE_TOOL,mixedMaintenanceRefs} from './project-tasks/mixed-maintenance-production.js';
import {CROSS_SERVICE_TOOL,crossServiceObjectIds,crossServiceModelspaceDelivery} from './project-tasks/cross-service-production.js';
import {MULTI_SURFACE_BIM_TOOL,multiSurfaceBimRefs} from './project-tasks/multi-surface-bim-production.js';
import {ROOM_AIR_SYSTEM_TOOL,roomAirSystemRefs} from './project-tasks/room-air-system-production.js';
import {FOOTING_RC_TOOL,FOOTING_LONGITUDINAL_TOOL,FOOTING_OPEN_CAGE_TOOL,FOOTING_SHEAR_PITCH_TOOL,FOOTING_CLOSED_CAGE_TOOL,footingRcObjectIds} from './project-tasks/footing-rc-production.js';
import {FINISH_BUDGET_TOOL,finishBudgetSpaceIds} from './project-tasks/finish-budget-production.js';
import {FINISH_VARIATION_TOOL,finishVariationSpaceIds} from './project-tasks/finish-variation-production.js';
import {CEILING_OPENING_TOOL,ceilingOpeningRefs,ceilingModelspaceDelivery} from './project-tasks/ceiling-opening-production.js';
import {parallelPumpObjectIds} from './project-tasks/parallel-pump-production.js';
import {ROOM_FAN_TOOL,roomFanRefs} from './project-tasks/room-fan-production.js';
import {RADIAL_LOAD_TOOL,radialLoadObjectIds} from './project-tasks/radial-load-production.js';
import {TANK_PUMP_ELECTRIC_TOOL,PARALLEL_TANK_TOOL,parallelTankObjectIds} from './project-tasks/tank-pump-production.js';
/** Versioned design production: missing inputs, executable dependencies, drawings, review and delivery. */
import {normalizeBuildingProject,buildingProjectKey} from './building-project.js';
import {createBimDemoProject,listBimObjects} from './bim-model.js';
import {ENGINEERING_DISCIPLINES,createEngineeringWorkspace,createEngineeringDelivery} from './engineering-delivery.js';
import {buildingDrawingFileId} from './building-drawings.js';
import {exportBuildingIFC} from './building-io.js';
import {createDesignArchive} from './bim-exchange.js';
import {listProductionTools,runProductionTool,productionCalculationBook,productionOutputUnit,productionInputUnit} from './production-tools.js';
import {createProductionSheets,productionSheetFiles} from './production-drawings.js';
import {createProductionCadBatches} from './production-cad-batches.js';
import {PRODUCTION_UNIT_CONVERSIONS,validateProductionConversion,convertProductionBinding} from './production-unit-conversion.js';
import {normalizeEngineeringImports,verifyEngineeringImports,readEngineeringSource} from './project-migration/engineering-evidence.js';
import {currentReviewIssues, missingAndReviewCSV} from './project-delivery/production-reviews.js';
import {buildWholeBuildingAttachment} from './project-delivery/whole-building.js';
import {validateProductionBaseline,createProductionDeliveryIndex,renderProductionDeliveryIndex} from './project-delivery/production-baseline.js';
import {assembleStraightRebarCandidate} from './project-delivery/reinforcement-candidate.js';
import {importBIMIFC} from './bim-exchange.js';
import {createConstructionPackage} from './construction-workflow.js';
import {PRODUCTION_MAX_BYTES,checkJSON,plain,text,id,choice,rows,unique,finite,pathParts,readPath,writePath,clone,json,hashJSON,taskInputSHA256,declaredPrerequisiteEvidence,sha256,utf8,escapeHTML,csv,validateFileNames,validTime} from './production-data.js';
export {listProductionTools,PRODUCTION_MAX_BYTES};
export {PRODUCTION_UNIT_CONVERSIONS};
export const PRODUCTION_FORMAT='tensorarchitect-design-production';
const deliveryJSON=value=>{const compact=JSON.stringify(value);return utf8.encode(compact).length>256*1024?compact+'\n':json(value);};
const disciplineIds=ENGINEERING_DISCIPLINES.map(d=>d.id);
const hashPattern=/^[a-f0-9]{64}$/;
export const PRODUCTION_SCOPE_REQUIREMENTS=Object.freeze([
 {discipline:'site',tools:['site.grading'],remaining:['经确认的红线、地形、市政接口与场地消防设计','室外综合管线施工设计']},
 {discipline:'architecture',tools:['architecture.schedules','architecture.egress'],remaining:['项目防火与无障碍条文适用性','围护、防水、门窗及楼梯全套施工节点']},
 {discipline:'structure',tools:['structure.model.from-bim','structure.frame3d.combinations','structure.frame3d.modal','structure.frame3d.response-spectrum','structure.frame3d.buckling','structure.plane-stress.cst','structure.plane-stress.wall','structure.plate.rectangular','structure.plate.bim','structure.plate.mesh','structure.plate.bim-mesh','structure.rc.rectangular-flexure','structure.rc.detailing.straight'],remaining:['板壳、剪力墙、非线性二阶及地基基础专项求解','项目抗震组合、完整构件验算、锚固箍筋节点与结构校审']},
 {discipline:'hvac',tools:['hvac.room-load-series','hvac.building-thermal.simulate','hvac.fan-supply-tree.bim',ROOM_FAN_TOOL,ROOM_AIR_SYSTEM_TOOL],remaining:['实际围护气象、湿负荷与完整空气系统及设备性能','系统水力、阻力、设备安装及防排烟专项']},
 {discipline:'plumbing',tools:['plumbing.pressure-tree','plumbing.hydraulic-network','plumbing.gravity-drainage.bim','plumbing.parallel-pump-duty.bim'],remaining:['项目生活与消防用水条件','排水通气、热水、提升及机房详图']},
 {discipline:'fire',tools:['fire.cause-effect','fire.tank-pump-npsh.bim',TANK_PUMP_ELECTRIC_TOOL,PARALLEL_TANK_TOOL],remaining:['防火分区、疏散容量与消防系统设计条件','消防水、防排烟设计与联动专业会签']},
 {discipline:'electrical',tools:['electrical.distribution-tree','electrical.short-circuit-coordination',RADIAL_LOAD_TOOL],remaining:['接地故障、短时耐受、厂家选择性及接地专项','照明、防雷、应急系统及安装节点']},
 {discipline:'intelligent',tools:['intelligent.network-capacity'],remaining:['项目点位与设备接口协议','空间布点、机柜配线与安装节点']},
 {discipline:'interiors',tools:['interiors.finishes',CEILING_OPENING_TOOL],remaining:['材料性能及房间实际构造做法','施工细部、检修与末端综合协调']},
 {discipline:'energy',tools:['energy.operational.calculate','energy.building-thermal.account'],remaining:['项目全年气象、需求与设备曲线','当地节能判定、隐含碳及生命周期边界']},
]);
function hash(value,label,nullable=false){if(nullable&&value===null)return null;if(typeof value!=='string'||!hashPattern.test(value))throw new TypeError(label+' 必须为 SHA-256');return value;}
function refs(value,label){return unique(rows(value??[],label,5000).map(v=>id(v,label)),label);}
function inputBasis(value){plain(value,['status','source'],'输入依据');const b={status:choice(value.status,['provisional','confirmed'],'输入状态'),source:text(value.source,'输入来源',4000,true)};if(b.status==='confirmed'&&!b.source)throw new TypeError('明确输入须有来源记录');return b;}
export function createDesignProduction({project=null,name='全专业设计生产工作区'}={}){
 return normalizeDesignProduction({format:PRODUCTION_FORMAT,schemaVersion:1,name,revision:1,project,sources:[],parameters:[],tasks:[],reviews:[],requiredDisciplines:[...disciplineIds]});
}
export const PRODUCTION_TASK_BATCH_LIMIT=64;
// A larger catalog is a planning input only; existing workspace, storage, execution and byte limits remain unchanged.
export const PRODUCTION_TASK_CATALOG_LIMIT=512;
export function normalizeDesignProduction(input){return normalizeProductionCatalog(input,PRODUCTION_TASK_BATCH_LIMIT);}
function normalizeProductionCatalog(input,taskLimit){
 checkJSON(input);plain(input,['format','schemaVersion','name','revision','project','sources','parameters','tasks','reviews','requiredDisciplines','engineeringImports'],'设计生产工作区');
 if(input.format!==PRODUCTION_FORMAT||input.schemaVersion!==1)throw new TypeError('设计生产文件格式或版本不支持');if(!Number.isSafeInteger(input.revision)||input.revision<1)throw new TypeError('工作区修订须为正整数');
 const project=input.project===null?null:normalizeBuildingProject(input.project),requiredDisciplines=unique(rows(input.requiredDisciplines,'专业范围',10).map(v=>choice(v,disciplineIds,'专业')),'专业');if(!requiredDisciplines.length)throw new TypeError('至少选择一个专业');
 const sources=rows(input.sources,'资料来源',1000).map(s=>{
  plain(s,['id','name','format','version','sha256','status','note','intakeRef'],'资料');
  const source={id:id(s.id),name:text(s.name,'资料名称',500),format:text(s.format,'资料格式',100),version:text(s.version,'资料版本',200,true),sha256:hash(s.sha256,'资料摘要',true),status:choice(s.status,['pending','received','selected','superseded'],'资料状态'),note:text(s.note??'','资料说明',4000,true)};
  if(s.intakeRef!==undefined){
   const r=s.intakeRef;plain(r,['projectId','intakeId','documentId'],'项目资料引用');
   source.intakeRef={projectId:id(r.projectId),intakeId:id(r.intakeId),documentId:id(r.documentId)};
   hash(source.sha256,'项目资料原件摘要');
  }
  return source;
 });unique(sources.map(s=>s.id),'资料ID');
 const parameters=rows(input.parameters,'参数登记',3000).map(p=>{
  plain(p,['id','label','discipline','kind','unit','value','status','source','confirmedBy','note'],'参数');const kind=choice(p.kind,['number','string','boolean','json'],'参数类型'),status=choice(p.status,['missing','provisional','confirmed'],'参数状态');
  if(status==='missing'&&p.value!==null)throw new TypeError('缺失参数必须为空值');if(status!=='missing'&&(p.value===null||kind!=='json'&&typeof p.value!==kind))throw new TypeError('参数值与类型不匹配');
  const source=text(p.source??'','参数来源',4000,true),confirmedBy=text(p.confirmedBy??'','确认记录人',200,true);if(status==='confirmed'&&(!source||!confirmedBy))throw new TypeError('确认参数须有来源与记录人');
  return {id:id(p.id),label:text(p.label,'参数名称',500),discipline:choice(p.discipline,disciplineIds,'参数专业'),kind,unit:text(p.unit,'参数单位',80),value:clone(p.value),status,source,confirmedBy,note:text(p.note??'','参数说明',4000,true)};
 });unique(parameters.map(p=>p.id),'参数ID');const parameterMap=new Map(parameters.map(p=>[p.id,p])),tools=new Map(listProductionTools().map(t=>[t.id,t]));
 const tasks=rows(input.tasks,'专业任务',taskLimit).map(t=>{
  plain(t,['id','title','toolId','enabled','input','basis','projectKey','objectIds','spaceIds','dependsOn','bindings','intakeSourceIds'],'任务');const toolId=text(t.toolId,'工具ID',160);if(!tools.has(toolId))throw new TypeError('尚未实现的任务工具 '+toolId);if(typeof t.enabled!=='boolean')throw new TypeError('任务启用状态须为布尔值');
  if(!t.input||typeof t.input!=='object'||Array.isArray(t.input))throw new TypeError('任务输入须为对象');
  const bindings=rows(t.bindings??[],'输入绑定',500).map(b=>{
   plain(b,['targetPath','source','targetUnit','conversion'],'输入绑定');const targetPath=pathParts(b.targetPath,'输入路径');plain(b.source,['kind','id','path','unit'],'输入来源');const kind=choice(b.source.kind,['parameter','task','project'],'绑定来源');
   const source={kind};if(kind!=='project')source.id=id(b.source.id,'来源ID');if(kind==='task'){source.path=pathParts(b.source.path,'来源结果路径');source.unit=text(b.source.unit,'声明的结果单位',80);}
   if(kind==='parameter'&&!parameterMap.has(source.id))throw new TypeError('绑定参数不存在 '+source.id);
   const targetUnit=text(b.targetUnit,'目标单位',80);if(kind==='project'&&(targetUnit!=='project'||b.conversion!==undefined))throw new TypeError('模型绑定单位须为 project 且不能换算');
   if(kind==='parameter')validateProductionConversion(parameterMap.get(source.id).unit,targetUnit,b.conversion);
   if(kind==='task')validateProductionConversion(source.unit,targetUnit,b.conversion);
   return {targetPath,source,targetUnit,...(b.conversion!==undefined?{conversion:b.conversion}:{})};
  });
  for(let a=0;a<bindings.length;a++)for(let b=0;b<a;b++){const x=bindings[a].targetPath,y=bindings[b].targetPath;if(x.slice(0,Math.min(x.length,y.length)).every((p,i)=>p===y[i]))throw new TypeError('任务绑定路径重复或相互覆盖');}
  const intakeSourceIds=t.intakeSourceIds===undefined?null:refs(t.intakeSourceIds,'项目资料来源引用');
  if(intakeSourceIds&&(!intakeSourceIds.length||intakeSourceIds.some(key=>!sources.find(s=>s.id===key)?.intakeRef)))
   throw new TypeError('任务引用的项目资料已缺失，请重新核对。');
  return {...(intakeSourceIds?{intakeSourceIds}:{}),id:id(t.id),title:text(t.title,'任务名称',500),toolId,enabled:t.enabled,input:clone(t.input),basis:inputBasis(t.basis),projectKey:t.projectKey===null?null:text(t.projectKey,'绑定模型版本',500),objectIds:refs(t.objectIds,'对象引用'),spaceIds:refs(t.spaceIds,'空间引用'),dependsOn:refs(t.dependsOn,'前置任务'),bindings};
 });unique(tasks.map(t=>t.id),'任务ID');const taskIds=new Set(tasks.map(t=>t.id));
 for(const t of tasks){const deps=unique([...new Set([...t.dependsOn,...t.bindings.filter(b=>b.source.kind==='task').map(b=>b.source.id)])],'前置任务');for(const dep of deps)if(dep===t.id||!taskIds.has(dep))throw new TypeError('任务依赖无效 '+t.id+' → '+dep);}
 topological(tasks);
 const reviews=rows(input.reviews,'校审记录',1000).map(r=>{plain(r,['id','taskId','role','reviewer','date','decision','resultSHA256','note'],'校审记录');const taskId=id(r.taskId);if(!taskIds.has(taskId))throw new TypeError('校审任务不存在');return {id:id(r.id),taskId,role:choice(r.role,['designer','checker','reviewer'],'校审角色'),reviewer:text(r.reviewer,'记录人',200),date:validTime(r.date),decision:choice(r.decision,['accepted','changes-requested'],'校审决定'),resultSHA256:hash(r.resultSHA256,'校审成果摘要'),note:text(r.note??'','校审说明',4000,true)};});unique(reviews.map(r=>r.id),'校审ID');
 return {format:PRODUCTION_FORMAT,schemaVersion:1,name:text(input.name,'项目名称',500),revision:input.revision,project,sources,parameters,tasks,reviews,requiredDisciplines,
  ...(input.engineeringImports!==undefined?{engineeringImports:normalizeEngineeringImports(input.engineeringImports)}:{})};
}
function dependencies(t){return [...new Set([...t.dependsOn,...t.bindings.filter(b=>b.source.kind==='task').map(b=>b.source.id)])];}
function topological(tasks){const visited=new Set(),active=new Set(),out=[],map=new Map(tasks.map(t=>[t.id,t]));function visit(t){if(active.has(t.id))throw new TypeError('专业任务依赖存在环');if(visited.has(t.id))return;active.add(t.id);for(const dep of dependencies(t))visit(map.get(dep));active.delete(t.id);visited.add(t.id);out.push(t);}tasks.forEach(visit);return out;}
/** Select an explicit dependency-closed batch from one versioned catalog. No prior result is imported. */
export async function prepareProductionTaskBatch(input,selectedIds){
 const catalog=normalizeProductionCatalog(input,PRODUCTION_TASK_CATALOG_LIMIT);
 const selected=unique(rows(selectedIds,'选择的任务',PRODUCTION_TASK_BATCH_LIMIT).map(v=>id(v,'任务ID')),'选择的任务');
 if(!selected.length)throw new TypeError('至少选择一个生产任务');
 const map=new Map(catalog.tasks.map(t=>[t.id,t])),included=new Set();
 function include(taskId){
  if(included.has(taskId))return;
  const task=map.get(taskId);if(!task)throw new TypeError('选择的任务不存在 '+taskId);
  if(included.size>=PRODUCTION_TASK_BATCH_LIMIT)throw new RangeError('任务依赖闭包超过单批64项；不能截断或复用未经核验的旧结果');
  included.add(taskId);for(const dep of dependencies(task))include(dep);
 }
 selected.forEach(include);
 const workspace=normalizeDesignProduction({...catalog,tasks:catalog.tasks.filter(t=>included.has(t.id)),reviews:catalog.reviews.filter(r=>included.has(r.taskId))});
 const selectedSet=new Set(selected),catalogSHA256=await hashJSON(catalog);
 const receipt={format:'tensorarchitect-production-task-batch',schemaVersion:1,catalogSHA256,catalogRevision:catalog.revision,catalogTaskCount:catalog.tasks.length,
  projectKey:catalog.project?buildingProjectKey(catalog.project):null,projectSHA256:catalog.project?await hashJSON(catalog.project):null,
  workspaceSHA256:await hashJSON(workspace),selectedTaskIds:workspace.tasks.filter(t=>selectedSet.has(t.id)).map(t=>t.id),dependencyOnlyTaskIds:workspace.tasks.filter(t=>!selectedSet.has(t.id)).map(t=>t.id),excludedTaskIds:catalog.tasks.filter(t=>!included.has(t.id)).map(t=>t.id),
  completeCatalogScope:included.size===catalog.tasks.length,engineeringApproved:false,readyForConstruction:false};
 return {workspace,receipt:{...receipt,selectionSHA256:await hashJSON(receipt)}};
}
/** Revalidate the entire catalog and execute a fresh closed batch against the explicitly previewed version. */
export async function runProductionTaskBatch(input,selectedIds,{expectedCatalogSHA256,expectedSelectionSHA256,createdAt=new Date().toISOString()}={}){
 hash(expectedSelectionSHA256,'生产批次预览摘要');
 hash(expectedCatalogSHA256,'生产目录预览摘要');
 const batch=await prepareProductionTaskBatch(input,selectedIds);
 if(batch.receipt.catalogSHA256!==expectedCatalogSHA256)throw new TypeError('生产目录已变更；请重新预览任务和依赖');
 if(batch.receipt.selectionSHA256!==expectedSelectionSHA256)throw new TypeError('生产批次选择已变更；请重新预览任务和依赖');
 const report=await runDesignProduction(batch.workspace,{createdAt});
 if(report.workspaceSHA256!==batch.receipt.workspaceSHA256||report.projectKey!==batch.receipt.projectKey)throw new Error('生产批次执行版本不一致');
 return {...batch,report,receipt:{...batch.receipt,reportSHA256:await hashJSON(report),executedAt:report.createdAt}};
}
function blank(value,key=''){
 if(value===null)return null;if(typeof value!=='object')return key==='format'||key==='schemaVersion'?value:null;
 if(Array.isArray(value))return value.length?[blank(value[0])]:[];return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,k==='units'?clone(v):blank(v,k)]));
}
export function createProductionTask(toolId,{taskId='task-1',project=null,example=false}={}){
 const descriptor=listProductionTools().find(t=>t.id===toolId);if(!descriptor)throw new RangeError('工具不存在');
 const input=example?clone(descriptor.inputExample??{}):blank(descriptor.inputExample??{}),bindings=[];
 if(Object.hasOwn(input,'project'))bindings.push({targetPath:['project'],source:{kind:'project'},targetUnit:'project'});
 const projectRefs=toolId===ROOM_MEP_TOOL&&project?.schemaVersion===2?roomMepRefs({project}):{objectIds:[],spaceIds:[]};
 return {id:id(taskId),title:descriptor.name,toolId,enabled:true,input,basis:{status:'provisional',source:example?'公共合成软件验证算例；不是实际项目条件':''},projectKey:project?buildingProjectKey(project):null,...projectRefs,dependsOn:[],bindings};
}
export function createProductionExample(){
 const w=createDesignProduction({project:createBimDemoProject(),name:'全专业生产流程合成验证（非委托项目）'});
 // Explicit plate, coupling and drainage inputs have separate regressions; retain the historical sample's declared scope.
 for(const tool of listProductionTools().filter(t=>![MAPPED_PIPE_TOOL,'structure.rc.biaxial-strain','structure.model.from-bim','structure.external.prepare','structure.external.import','structure.plate.rectangular','structure.plate.bim','structure.plate.mesh','structure.plate.bim-mesh','structure.plate-frame.coupled','structure.wall-plate-frame.coupled','plumbing.gravity-drainage.bim','hvac.fan-supply-tree.bim',ROOM_FAN_TOOL,ROOM_AIR_SYSTEM_TOOL,ROOM_MEP_TOOL,CROSS_SERVICE_TOOL,RADIAL_LOAD_TOOL,'fire.tank-pump-npsh.bim',TANK_PUMP_ELECTRIC_TOOL,PARALLEL_TANK_TOOL,'plumbing.parallel-pump-duty.bim',CEILING_OPENING_TOOL,MIXED_MAINTENANCE_TOOL,FINISH_VARIATION_TOOL,FINISH_BUDGET_TOOL,FOOTING_RC_TOOL,FOOTING_LONGITUDINAL_TOOL,FOOTING_OPEN_CAGE_TOOL,FOOTING_SHEAR_PITCH_TOOL,FOOTING_CLOSED_CAGE_TOOL,MULTI_SURFACE_BIM_TOOL].includes(t.id))){const task=createProductionTask(tool.id,{taskId:'sample-'+String(w.tasks.length+1).padStart(2,'0'),project:Object.hasOwn(tool.inputExample??{},'project')?w.project:null,example:true});w.tasks.push(task);}
 return normalizeDesignProduction(w);
}
function issue(kind,message,extra={}){return {id:kind+'-'+(extra.taskId??extra.parameterId??'project'),kind,message,...extra};}
export async function runDesignProduction(input,{createdAt=new Date().toISOString()}={}){
 const w=normalizeDesignProduction(input),time=validTime(createdAt),projectKey=w.project?buildingProjectKey(w.project):null,objects=w.project?listBimObjects(w.project):[],objectMap=new Map(objects.map(o=>[o.id,o])),params=new Map(w.parameters.map(p=>[p.id,p])),completed=new Map(),tools=new Map(listProductionTools().map(t=>[t.id,t])),issues=[];
 const engineeringImports=await verifyEngineeringImports(w.engineeringImports??[]);
 for(const record of engineeringImports.filter(row=>row.status==='active')){
  if(record.report.numericChecksCount)issues.push({id:'legacy-numeric-checks-'+record.id,kind:'legacy-numeric-checks',sourceId:record.id,message:record.sourceName+' 的 '+record.report.numericChecksCount+' 项旧数值检查已完整保留，尚未针对当前生产结果重新执行；不能视为本轮通过。'});
  if(record.report.retainedOnly.length)issues.push({id:'legacy-unmapped-'+record.id,kind:'legacy-unmapped',sourceId:record.id,message:record.sourceName+' 有 '+record.report.retainedOnly.length+' 处来源字段仅保留原值，详见迁移报告；相关未知任务扩展须复核后启用。'});
 }
 for(const p of w.parameters)if(p.status==='missing')issues.push(issue('missing-parameter',p.label+' 尚未提供',{parameterId:p.id,discipline:p.discipline,unit:p.unit,source:p.source}));
 for(const s of w.sources)if(s.status==='pending')issues.push(issue('missing-source',s.name+' 待接收',{sourceId:s.id}));
 for(const t of topological(w.tasks)){
  const descriptor=tools.get(t.toolId),r={id:t.id,title:t.title,toolId:t.toolId,discipline:descriptor.discipline,status:'pending',basis:clone(t.basis),association:'independent',input:null,inputSHA256:null,result:null,resultSHA256:null,usedParameters:[],upstream:[],error:null,issues:[]};
  completed.set(t.id,r);if(!t.enabled){r.status='disabled';continue;}
  const fail=(status,message)=>{r.status=status;r.error={message};issues.push(issue(status,message,{taskId:t.id,discipline:r.discipline}));};
  const usesProject=t.projectKey!==null||t.objectIds.length||t.spaceIds.length||t.bindings.some(b=>b.source.kind==='project');
  if(usesProject&&(!projectKey||t.projectKey!==projectKey)){fail('stale','任务未绑定当前模型版本；请核对后重新绑定');continue;}
  if(usesProject){r.association='current-reference';const missing=t.objectIds.find(x=>!objectMap.has(x))??t.spaceIds.find(x=>objectMap.get(x)?.category!=='space');if(missing){fail('blocked','模型对象或空间引用无效 '+missing);continue;}}
  const dep=dependencies(t).find(x=>{const state=completed.get(x)?.status;return !['calculated','prepared','imported'].includes(state)&&!(state==='awaiting-external'&&t.toolId==='structure.external.import'&&t.bindings.some(b=>b.source.kind==='task'&&b.source.id===x&&b.source.path.join('.')==='results.task'));});if(dep){fail('blocked','上游任务 '+dep+' 没有当前可用结果');continue;}
  const resolved=clone(t.input);let bindingError=null;
  try{for(const b of t.bindings){
   if(b.source.kind==='project'){if(b.targetPath.join('.')!=='project'||!Object.hasOwn(descriptor.inputExample??{},'project')){bindingError='模型只能绑定到明确支持的 project 输入';break;}writePath(resolved,b.targetPath,w.project);continue;}
   const targetUnit=productionInputUnit(t.toolId,b.targetPath);if(!targetUnit||targetUnit!==b.targetUnit){bindingError='目标输入的实际单位没有映射或与绑定单位不一致 '+b.targetPath.join('.');break;}
   if(b.source.kind==='parameter'){const p=params.get(b.source.id);if(p.status==='missing'){bindingError='缺少参数 '+p.label+'（'+p.id+'）';break;}writePath(resolved,b.targetPath,convertProductionBinding(p.value,p.unit,targetUnit,b.conversion));r.usedParameters.push({id:p.id,status:p.status,source:p.source,unit:p.unit,...(b.conversion?{targetUnit,conversion:clone(validateProductionConversion(p.unit,targetUnit,b.conversion))}:{})});}
   else{const up=completed.get(b.source.id),actualUnit=productionOutputUnit(up.toolId,b.source.path),v=readPath(up.result,b.source.path);if(!actualUnit||actualUnit!==b.source.unit){bindingError='上游结果的实际单位没有映射或与绑定单位不一致 '+b.source.path.join('.');break;}if(!v.found||v.value===null){bindingError='上游结果路径不存在或为空 '+b.source.path.join('.');break;}writePath(resolved,b.targetPath,convertProductionBinding(v.value,actualUnit,targetUnit,b.conversion));r.upstream.push({taskId:up.id,resultSHA256:up.resultSHA256,path:b.source.path,unit:actualUnit,unitCompatibility:b.conversion?'tool-result-path-verified-explicit-conversion':'tool-result-path-verified-no-conversion',...(b.conversion?{targetUnit,conversion:clone(validateProductionConversion(actualUnit,targetUnit,b.conversion))}:{})});}
  }
  }catch(e){bindingError=e.message;}
  if(bindingError){fail('blocked',bindingError);continue;}
  if(['structure.plate.bim','structure.plate.bim-mesh'].includes(t.toolId)&&(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!t.objectIds.includes(resolved.objectId))){fail('blocked','BIM板分析必须关联当前项目、项目绑定和明确对象ID');continue;}
  if(t.toolId===MAPPED_PIPE_TOOL){const refs=mappedPipeObjectIds(resolved),spaces=mappedPipeSpaceIds(resolved);if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!refs.length||refs.length!==t.objectIds.length||new Set(refs).size!==refs.length||refs.some(x=>!t.objectIds.includes(x))||spaces.length!==t.spaceIds.length||new Set(spaces).size!==spaces.length||spaces.some(x=>!t.spaceIds.includes(x))){fail('blocked','管段量价须绑定当前模型、全部映射管段及声明房间范围');continue;}}
  if(t.toolId==='plumbing.gravity-drainage.bim'&&(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!t.objectIds.includes(resolved.objectId))){fail('blocked','BIM排水分析必须关联当前项目、项目绑定和明确对象ID');continue;}
  if(t.toolId==='interiors.finishes'&&Object.hasOwn(resolved,'horizontalFinish')){
   const selections=resolved.horizontalFinish?.selections;
   if(!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||t.spaceIds.length!==1||
      !Array.isArray(selections)||selections.length!==1||selections[0]?.spaceId!==t.spaceIds[0]){
    fail('blocked','房间完成面必须绑定当前模型与选定的同一空间');continue;
   }
  }
  if(t.toolId==='hvac.fan-supply-tree.bim'){const refs=[resolved.fan?.objectId,...(Array.isArray(resolved.ducts)?resolved.ducts.map(d=>d?.id):[]),...(Array.isArray(resolved.terminals)?resolved.terminals.map(d=>d?.id):[])];if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||new Set(refs).size!==refs.length||refs.length!==t.objectIds.length||refs.some(x=>!t.objectIds.includes(x))){fail('blocked','BIM送风分析必须关联当前项目和全部所选对象ID');continue;}}
  if(t.toolId===RADIAL_LOAD_TOOL){const refs=radialLoadObjectIds(resolved);if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!refs.length||new Set(refs).size!==refs.length||refs.length!==t.objectIds.length||refs.some(x=>!t.objectIds.includes(x))||t.spaceIds.length){fail('blocked','电气线路须关联当前项目及全部声明设备与桥架对象');continue;}}
  if([ROOM_FAN_TOOL,ROOM_AIR_SYSTEM_TOOL].includes(t.toolId)){const refs=t.toolId===ROOM_AIR_SYSTEM_TOOL?roomAirSystemRefs(resolved):roomFanRefs(resolved),same=(a,b)=>a.length>0&&a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!same(refs.objectIds,t.objectIds)||!same(refs.spaceIds,t.spaceIds)){fail('blocked','房间送风服务须绑定当前项目、全部设备管段及房间');continue;}}
  if(t.toolId===ROOM_MEP_TOOL){const same=(a,b)=>a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));if(!usesProject||!w.project||w.project.schemaVersion!==2||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')){fail('blocked','房间机电覆盖须绑定当前 BIM');continue;}const refs=roomMepRefs({project:w.project});if(!refs.spaceIds.length||!same(refs.spaceIds,t.spaceIds)||!same(refs.objectIds,t.objectIds)){fail('blocked','房间机电覆盖须绑定全部在用房间及声明 BIM 构件');continue;}}
  if(t.toolId===CROSS_SERVICE_TOOL){const refs=crossServiceObjectIds(w.project);if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!refs.length||refs.length!==t.objectIds.length||refs.some(x=>!t.objectIds.includes(x))||t.spaceIds.length){fail('blocked','管线协调须绑定当前完整模型及全部在用风水电管线对象');continue;}}
  if(t.toolId===MIXED_MAINTENANCE_TOOL){const refs=mixedMaintenanceRefs(resolved),same=(a,b)=>a.length>0&&a.length===b.length&&a.every(x=>b.includes(x));if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!same(refs.spaceIds,t.spaceIds)||!same(refs.objectIds,t.objectIds)){fail('blocked','检修校核须绑定当前模型与全部声明房间及对象');continue;}}
  if(t.toolId===CEILING_OPENING_TOOL){const refs=ceilingOpeningRefs(resolved),same=(a,b)=>a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!same(refs.spaceIds,t.spaceIds)||!same(refs.objectIds,t.objectIds)){fail('blocked','吊顶协调必须关联当前项目、全部所选房间与设备');continue;}}
  if(t.toolId==='plumbing.parallel-pump-duty.bim'){const refs=parallelPumpObjectIds(resolved);if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||new Set(refs).size!==refs.length||refs.length!==t.objectIds.length||refs.some(x=>!t.objectIds.includes(x))){fail('blocked','并联泵任务必须关联当前项目和全部所选对象');continue;}}
  if(t.toolId===PARALLEL_TANK_TOOL){const refs=parallelTankObjectIds(resolved);if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||new Set(refs).size!==refs.length||refs.length!==t.objectIds.length||refs.some(x=>!t.objectIds.includes(x))){fail('blocked','并联供水任务必须关联当前项目和全部所选对象');continue;}}
  if(['fire.tank-pump-npsh.bim',TANK_PUMP_ELECTRIC_TOOL].includes(t.toolId)){const refs=[resolved.tank?.objectId,resolved.pump?.objectId,resolved.outlet?.objectId,resolved.suctionPipeId,resolved.deliveryPipeId];if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||new Set(refs).size!==5||t.objectIds.length!==5||refs.some(x=>!t.objectIds.includes(x))){fail('blocked','供水任务必须关联当前项目和全部五个对象');continue;}}
  if(t.toolId===MULTI_SURFACE_BIM_TOOL){const refs=multiSurfaceBimRefs(resolved);if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!refs.length||refs.length!==t.objectIds.length||new Set(refs).size!==refs.length||refs.some(x=>!t.objectIds.includes(x))||t.spaceIds.length){fail('blocked','耦合静力必须绑定当前模型及全部声明梁柱、板、墙和基础对象');continue;}}
  if(t.toolId===FINISH_BUDGET_TOOL){const refs=finishBudgetSpaceIds(resolved);if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!refs.length||refs.length!==t.spaceIds.length||new Set(refs).size!==refs.length||refs.some(x=>!t.spaceIds.includes(x))||t.objectIds.length){fail('blocked','装修预算须绑定当前项目及全部所选房间');continue;}}
  if([FOOTING_RC_TOOL,FOOTING_LONGITUDINAL_TOOL,FOOTING_OPEN_CAGE_TOOL,FOOTING_SHEAR_PITCH_TOOL,FOOTING_CLOSED_CAGE_TOOL].includes(t.toolId)){const refs=footingRcObjectIds(resolved);if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!refs.length||refs.length!==t.objectIds.length||new Set(refs).size!==refs.length||refs.some(x=>!t.objectIds.includes(x))||t.spaceIds.length){fail('blocked','地基截面见证须绑定当前模型及全部声明杆件和基础对象');continue;}}
  let historySource=null;
  if(t.toolId===FINISH_VARIATION_TOOL){
   const refs=finishVariationSpaceIds(resolved),h=resolved.history;
   if(!usesProject||!t.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!refs.length||refs.length!==t.spaceIds.length||new Set(refs).size!==refs.length||refs.some(x=>!t.spaceIds.includes(x))||t.objectIds.length){fail('blocked','装修变更须绑定当前项目与全部已选房间');continue;}
   historySource=w.sources.find(s=>s.id===h?.sourceId)??null;
   if(!historySource||!['received','selected','superseded'].includes(historySource.status)||!historySource.sha256||historySource.sha256!==h?.sha256){fail('blocked','历史快照来源记录、状态或SHA-256不符');continue;}
  }
  let footprintSource=null;
  if(t.toolId==='architecture.schedules'&&Object.hasOwn(resolved,'sourceFootprint')){
   const f=resolved.sourceFootprint;
   if(usesProject){fail('blocked','来源平面候选尚非原生 BIM 对象，不允许绑定模型对象或项目输入');continue;}
   footprintSource=w.sources.find(s=>s.id===f?.sourceId)??null;
   if(!footprintSource||!['received','selected'].includes(footprintSource.status)||!footprintSource.sha256||footprintSource.sha256!==f?.sourceSHA256){fail('blocked','来源平面候选的登记资料、状态或 SHA-256 不匹配；请重新核对来源版本');continue;}
   if(t.basis.status!=='provisional'){fail('blocked','来源平面候选只能作为暂定面积，不能自动声明工程条件已确认');continue;}
  }
  r.upstream.push(...declaredPrerequisiteEvidence(t,completed));
  r.input=resolved;r.inputSHA256=await taskInputSHA256(t,r,r.usedParameters.map(p=>params.get(p.id)),usesProject?projectKey:null,footprintSource,historySource);
  try{
   const result=await runProductionTool(t.toolId,resolved);
   // Keep failed numerical output and its digest for inspection. Downstream tasks
   // still require an eligible successful state; a report is not an acceptance.
   r.result=result;r.resultSHA256=await hashJSON({inputSHA256:r.inputSHA256,result});r.status=result.status==='failed'||result.results?.converged===false||result.status==='requires-correction'||result.issues?.some(i=>i.severity==='error')?'requires-correction':t.toolId==='structure.external.prepare'?'awaiting-external':t.toolId==='structure.external.import'?'imported':t.toolId==='structure.model.from-bim'?'prepared':'calculated';r.issues=clone(result.issues??[]);
   if(r.status==='requires-correction')issues.push(issue('requires-correction','任务已执行，但结果需要修正；依赖任务保持阻断',{taskId:t.id,discipline:r.discipline,severity:'error'}));
   for(const e of r.issues)issues.push(issue('calculation-review',e.message??e.note??String(e),{taskId:t.id,discipline:r.discipline,severity:e.severity??'review'}));
  }catch(e){fail('blocked',e.message);r.result=null;r.resultSHA256=null;}
 }
 const tasks=w.tasks.map(t=>completed.get(t.id));
 const reviews=w.reviews.map(r=>({...r,status:completed.get(r.taskId).resultSHA256===r.resultSHA256?'current-record':'stale-record',identityVerified:false,professionalSignoff:false}));
 issues.push(...currentReviewIssues(reviews, completed));
 const coverage=w.requiredDisciplines.map(d=>{const req=PRODUCTION_SCOPE_REQUIREMENTS.find(s=>s.discipline===d),runs=tasks.filter(t=>t.discipline===d),calculated=runs.filter(t=>t.status==='calculated');return {id:d,label:ENGINEERING_DISCIPLINES.find(s=>s.id===d).label,availableTools:[...tools.values()].filter(t=>t.discipline===d).map(t=>t.id),taskCount:runs.length,calculatedCount:calculated.length,projectLinkedCount:calculated.filter(t=>t.association==='current-reference').length,missingConfiguredTools:req.tools.filter(id=>!runs.some(t=>t.toolId===id&&['calculated','prepared','imported'].includes(t.status))),remainingScope:[...req.remaining],readyForConstruction:false};});
 const report={format:'tensorarchitect-design-production-report',schemaVersion:1,dependencyEvidenceVersion:1,name:w.name,revision:w.revision,createdAt:time,workspaceSHA256:await hashJSON(w),projectKey,parameters:clone(w.parameters),sources:clone(w.sources),tasks,reviews,coverage,issues,summary:{taskCount:tasks.length,executedCount:tasks.filter(t=>t.result!==null).length,preparedCount:tasks.filter(t=>t.status==='prepared').length,waitingExternalCount:tasks.filter(t=>t.status==='awaiting-external').length,importedCount:tasks.filter(t=>t.status==='imported').length,correctionCount:tasks.filter(t=>t.status==='requires-correction').length,calculatedCount:tasks.filter(t=>t.status==='calculated').length,blockedCount:tasks.filter(t=>t.status==='blocked').length,staleCount:tasks.filter(t=>t.status==='stale').length,disabledCount:tasks.filter(t=>t.status==='disabled').length,missingParameterCount:w.parameters.filter(p=>p.status==='missing').length,provisionalParameterCount:w.parameters.filter(p=>p.status==='provisional').length,reviewIssueCount:issues.filter(i=>i.kind==='calculation-review').length,disciplineCount:coverage.length,professionalSignoff:false,readyForConstruction:false},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 report.html=renderProductionReport(report);return report;
}
export function renderProductionReport(r){
 const e=escapeHTML,table=(head,data)=>'<table><thead><tr>'+head.map(x=>'<th>'+e(x)+'</th>').join('')+'</tr></thead><tbody>'+data.map(row=>'<tr>'+row.map(x=>'<td>'+e(x)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
 return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+e(r.name)+'</title><style>body{font:14px/1.65 system-ui;max-width:1200px;margin:32px auto;padding:20px;color:#203b31}table{width:100%;border-collapse:collapse;margin:16px 0}td,th{border:1px solid #c7d5cd;padding:7px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eff4f0}code{overflow-wrap:anywhere}@media print{body{font-size:9pt}tr{break-inside:avoid}}</style><h1>'+e(r.name)+'</h1><p>版次 '+r.revision+' · '+e(r.createdAt)+' · 当前计算 '+r.summary.calculatedCount+'/'+r.summary.taskCount+'</p><p>输入摘要 <code>'+r.workspaceSHA256+'</code></p><h2>专业任务及实际结果</h2>'+table(['任务','工具','执行','项目关联','问题'],r.tasks.map(t=>[t.title,t.toolId,t.status,t.association,t.error?.message??t.issues.map(i=>i.message??'待复核').join('；')]))+'<h2>参数与补录清单</h2>'+table(['参数','专业','值','单位','状态','来源'],r.parameters.map(p=>[p.label,p.discipline,JSON.stringify(p.value),p.unit,p.status,p.source]))+'<h2>需要补齐的资料或处理项</h2>'+table(['类型','任务 / 参数','说明'],r.issues.map(i=>[i.kind,i.taskId??i.parameterId??i.sourceId??'',i.message]))+'<h2>专业设计范围</h2>'+table(['专业','当前计算','未执行的配置任务','尚需完整专业设计'],r.coverage.map(c=>[c.label,c.calculatedCount+'/'+c.taskCount,c.missingConfiguredTools.join('、'),c.remainingScope.join('；')]))+'<h2>校审记录</h2>'+table(['任务','角色','记录人','决定','版本状态','说明','记录时间','所审成果 SHA-256'],r.reviews.map(v=>[v.taskId,v.role,v.reviewer,v.decision,v.status,v.note,v.date,v.resultSHA256]))+'<p>工作区允许暂定参数先行计算并保留来源，缺项只阻断依赖任务。任务、表格与系统图绑定同一输入，后续补录后重新计算。输入和校审记录不等于实名签章；完整工程合规及施工签发仍需相应专业能力、实际项目条件和审查。</p></html>';
}
export async function createProductionDelivery(input,options={}){
 const packet=options.wholeBuildingPacket===undefined?undefined:structuredClone(checkJSON(options.wholeBuildingPacket));
 const expected=options.expectedWholeBuildingReportSHA256;
 if(packet!==undefined&&!options.projectBaseline)throw new Error('整栋结构成果需要冻结项目基线。');
 if(expected!==undefined&&packet===undefined)throw new Error('缺少整栋结构复算条件。');
 const roomRequest=options.roomCoordination===undefined?undefined:structuredClone(checkJSON(options.roomCoordination));
 const mappedPipeRequest=options.mappedPipeStage===undefined?undefined:structuredClone(checkJSON(options.mappedPipeStage));
 if(mappedPipeRequest!==undefined&&!options.projectBaseline)throw new Error('Mapped pipe stage requires frozen project baseline');
 const footingRequest=options.footingStage===undefined?undefined:structuredClone(checkJSON(options.footingStage));
 if(footingRequest!==undefined&&!options.projectBaseline)throw new Error('Footing stage requires frozen project baseline');
 const slabRequest=options.slabCrossingStage===undefined?undefined:structuredClone(checkJSON(options.slabCrossingStage));
 if(slabRequest!==undefined&&!options.projectBaseline)throw new Error('Slab crossing stage requires frozen project baseline');
 const w=normalizeDesignProduction(input);
 const rawApertures=roomRequest===undefined?null:structuredClone(input.project?.bim?.authoring?.openings??[]);
 const baseline=options.projectBaseline===undefined?null:await validateProductionBaseline(w,options.projectBaseline),r=await runDesignProduction(w,options),files=[],sheetIndex=[];let total=0,modelspaceCount=0;
 const add=(name,content,mime='application/json')=>{const size=typeof content==='string'?utf8.encode(content).length:content.length;total+=size;if(total>128*1024*1024)throw new RangeError('生产交付包超过128 MiB，请拆分任务');files.push({name,content,mime});};
 let roomCoordination;
 if(roomRequest!==undefined){
  const {addRoomCoordination}=await import('./project-tasks/room-opening-coordination.js');
  roomCoordination=await addRoomCoordination(w,r,roomRequest,add,rawApertures);
 }
 let mappedPipeStage;
 if(mappedPipeRequest!==undefined){const {addMappedPipeStage}=await import('./project-delivery/mapped-pipe-stage.js');mappedPipeStage=await addMappedPipeStage(w,r,mappedPipeRequest,add);}
 let slabCrossingStage;
 if(slabRequest!==undefined){const {addSlabCrossingStage}=await import('./project-delivery/slab-crossing-stage.js');slabCrossingStage=await addSlabCrossingStage(w,r,slabRequest,add);}
 let footingStage;
 if(footingRequest!==undefined){const {addFootingStage}=await import('./project-delivery/footing-stage.js');footingStage=await addFootingStage(w,r,footingRequest,add);}
 let finishCostStage;
 if(baseline&&w.project&&w.tasks.some(t=>t.enabled&&t.toolId==='interiors.finishes'&&t.input?.horizontalFinish?.geometryMode==='authored-polygon')){const {addStageFinishCost}=await import('./project-delivery/finish-cost-stage.js');finishCostStage=await addStageFinishCost(w,r,add);}
 add('design-production.json',deliveryJSON(w));const {html,...report}=r;add('production-report.json',deliveryJSON(report));add('production-report.html',html,'text/html');
 for(const record of w.engineeringImports??[]){
  const stem='legacy-engineering/'+buildingDrawingFileId(record.id),source=readEngineeringSource(record.sourceText);
  add(stem+'/source-workspace.json',record.sourceText);
  add(stem+'/migration-report.json',json({id:record.id,status:record.status,sourceName:record.sourceName,sourceSHA256:record.sourceSHA256,sourceReference:record.sourceReference,importedAt:record.importedAt,...record.report}));
  if(source.dossier!=null)add(stem+'/dossier.json',deliveryJSON(source.dossier));
  if(source.design?.numericChecks!==undefined)add(stem+'/numeric-checks.json',deliveryJSON(source.design.numericChecks));
 }
 add('missing-and-review.csv',missingAndReviewCSV(r),'text/csv');
 add('parameters.csv',csv([['ID','名称','专业','值','单位','状态','来源'],...w.parameters.map(p=>[p.id,p.label,p.discipline,JSON.stringify(p.value),p.unit,p.status,p.source])]),'text/csv');
 for(const task of r.tasks){
  const stem='tasks/'+buildingDrawingFileId(task.id);add(stem+'/execution.json',deliveryJSON(task));if(task.input)add(stem+'/resolved-input.json',deliveryJSON(task.input));if(task.result===null)continue;
  const tablesIndex=[];
  for(const table of task.result.tables??[]){
   const filename='tables/'+buildingDrawingFileId(table.id)+'.csv';
   add(stem+'/'+filename,csv([table.columns.map(c=>c.label+(c.unit?' / '+c.unit:'')),...table.rows.map(row=>table.columns.map(c=>typeof row[c.key]==='object'&&row[c.key]!==null?JSON.stringify(row[c.key]):row[c.key]))]),'text/csv');
   tablesIndex.push({id:table.id,title:table.title,file:filename,rowCount:table.rows.length,columns:clone(table.columns),drawingPolicy:table.drawingPolicy??'sheet',drawingReason:table.drawingReason??null});
  }
  add(stem+'/tables-index.json',json(tablesIndex));
  add(stem+'/calculation-book.html',productionCalculationBook(task.toolId,task.input,task.result,{taskId:task.id,inputSHA256:task.inputSHA256,resultSHA256:task.resultSHA256,createdAt:r.createdAt,dataFiles:{input:'resolved-input.json',execution:'execution.json',tables:'tables-index.json'}}),'text/html');
  if(task.status==='calculated'&&task.result.results?.generatedProject){
   const generated=normalizeBuildingProject(task.result.results.generatedProject);
   add(stem+'/generated-model.tensorarchitect-building.json',json(generated));
   add(stem+'/generated-model.ifc',exportBuildingIFC(generated,{createdAt:r.createdAt}),'application/x-step');
  }
  if(task.toolId===FOOTING_LONGITUDINAL_TOOL&&task.status==='calculated'){
   const solids=task.result.results.analysis.selectedSolids,lines=['# Units: mm; reference straight bar meshes, not construction-ready reinforcement.'];let offset=1;
   for(const b of solids.solids){lines.push('o '+b.id);for(const v of b.mesh.verticesMm)lines.push('v '+v.join(' '));for(const f of b.mesh.triangles)lines.push('f '+f.map(i=>i+offset).join(' '));offset+=b.mesh.verticesMm.length;}
   add(stem+'/reference-longitudinal-bars.obj',lines.join('\n')+'\n','text/plain');
  }
  if([FOOTING_OPEN_CAGE_TOOL,FOOTING_SHEAR_PITCH_TOOL].includes(task.toolId)&&task.status==='calculated'){
   const g=(task.toolId===FOOTING_SHEAR_PITCH_TOOL?task.result.results.analysis.selectedCage:task.result.results.analysis).geometry,lines=['# Units: mm; nominal straight bars and open U-links; not construction-ready reinforcement.'];let offset=1;
   for(const [prefix,bars] of [['longitudinal',g.longitudinal],['open-link',g.transverse]])for(const b of bars){lines.push('o '+prefix+'-'+b.id);for(const v of b.mesh.verticesMm)lines.push('v '+v.join(' '));for(const f of b.mesh.triangles)lines.push('f '+f.map(i=>i+offset).join(' '));offset+=b.mesh.verticesMm.length;}
   add(stem+'/reference-open-cage.obj',lines.join('\n')+'\n','text/plain');
  }
  if(task.toolId===FOOTING_CLOSED_CAGE_TOOL&&task.status==='calculated'){
   const g=task.result.results.analysis.geometry,lines=['# Units: mm; nominal closed hoop reference meshes; no force transfer or construction approval.'];let offset=1;
   for(const [prefix,bars] of [['longitudinal',g.longitudinal],['hoop',g.transverse]])for(const b of bars){lines.push('o '+prefix+'-'+b.id);for(const v of b.mesh.verticesMm)lines.push('v '+v.join(' '));for(const f of b.mesh.triangles)lines.push('f '+f.map(i=>i+offset).join(' '));offset+=b.mesh.verticesMm.length;}
   add(stem+'/reference-closed-cage.obj',lines.join('\n')+'\n','text/plain');
  }
  if(task.toolId===FINISH_VARIATION_TOOL){
   if(await sha256(task.input.history.text)!==task.result.results.association.historySourceSHA256)throw new RangeError('交付历史原文摘要不符');
   add(stem+'/historical-snapshot.json',task.input.history.text);
  }
  if(task.toolId===CROSS_SERVICE_TOOL){
   const plan=await crossServiceModelspaceDelivery(task);
   modelspaceCount+=plan.files.filter(f=>f.name.endsWith('.dxf')).length;
   add(stem+'/cross-service-modelspace/manifest.json',json(plan.manifest));
   for(const f of plan.files)add(stem+'/cross-service-modelspace/'+f.name,f.content,f.mime);
  }
  if(task.toolId===ROOM_MEP_TOOL){for(const f of task.result.results.serviceFiles){if(await sha256(f.content)!==f.sha256)throw new RangeError('机电专业成果摘要不符');if(f.name.endsWith('.dxf'))modelspaceCount++;add(stem+'/room-mep-service/'+f.name,f.content,f.mime);}}
  if(task.toolId===MIXED_MAINTENANCE_TOOL){for(const f of task.result.results.reviewFiles){if(await sha256(f.content)!==f.sha256)throw new RangeError('检修校核文件摘要不符');add(stem+'/maintenance-review/'+f.name,f.content,f.mime);}}
  if(task.toolId===CEILING_OPENING_TOOL){
   const plan=await ceilingModelspaceDelivery(task);
   modelspaceCount+=plan.files.length;
   add(stem+'/ceiling-modelspace/manifest.json',json(plan.manifest));
   for(const f of plan.files)add(stem+'/ceiling-modelspace/'+f.name,f.content,f.mime);
  }
  const sheets=createProductionSheets(task.result,{projectName:w.name,discipline:task.discipline,taskId:buildingDrawingFileId(task.id),revision:w.revision,inputSHA256:task.inputSHA256});
  if(sheetIndex.length+sheets.length+modelspaceCount>600)throw new RangeError('本次交付超过600张生产图，请拆分任务');
  for(const f of productionSheetFiles(sheets,'drawings/'+task.discipline))add(f.name,f.content,f.mime);
  for(const s of sheets){const {primitives,...info}=s;sheetIndex.push({...info,dxf:'drawings/'+task.discipline+'/'+s.id+'.dxf',svg:'drawings/'+task.discipline+'/'+s.id+'.svg',primitiveCount:primitives.length});}
 }
 if(w.project){const engineering=createEngineeringWorkspace({project:w.project,name:w.name});engineering.design.requiredDisciplines=[...w.requiredDisciplines];const base=await createEngineeringDelivery(engineering,{createdAt:r.createdAt});for(const f of base.files)add('bim-and-coordination/'+f.name,f.content,f.mime);}
 const rebarCandidate=await assembleStraightRebarCandidate(w,r);
 if(rebarCandidate){
  const stem='bim-and-coordination/reinforcement-candidate/';
  if(rebarCandidate.project){
   const candidate=await createConstructionPackage(rebarCandidate.project,{}, {createdAt:r.createdAt});
   const native=importBIMIFC(candidate.files.find(f=>f.name==='model.ifc').content);
   if(native.validation.status!=='passed'||await hashJSON(native.project)!==rebarCandidate.receipt.candidateProjectSHA256)throw new RangeError('钢筋协调候选 IFC 实际实体回读与候选模型不符');
   for(const f of candidate.files)add(stem+f.name,f.content,f.mime);
   rebarCandidate.receipt.nativeIFCReadback=native.validation;
   rebarCandidate.receipt.coordinationManifestSHA256=await sha256(candidate.files.find(f=>f.name==='manifest.json').content);
  }
  add(stem+'source-receipt.json',json(rebarCandidate.receipt));
 }
 add('drawing-index.json',json(sheetIndex));
 const cad=await createProductionCadBatches({files,drawingIndex:sheetIndex,workspaceSHA256:r.workspaceSHA256,projectKey:r.projectKey,createdAt:r.createdAt});
 for(const file of cad.files)add(file.name,file.content,file.mime);
 add('cad-batches/index.json',json(cad.index));add('cad-batches/issues.json',json(cad.issues));
 add('README.txt','TensorArchitect 全专业设计生产阶段成果\n\n从 design-production.json 本次重算。production-report.html 汇总执行与补录清单，tasks 包含实际输入、结果和计算书，drawings 包含同源 A3 明细表、系统图及明确比例的已提供几何图。bim-and-coordination 保留当前实际 BIM 及平立剖/专业参考投影，不从计算表伪造未建模构件。reinforcement-candidate（若存在）为本次明确宿主、输入与结果摘要绑定的直筋整模协调候选，独立源回执；未替换已保存当前模型或签发工程量。\n\n输入暂定、计算完成、设计范围、专业校审分别记录；整包并不等于完整施工签发。cad-batches/index.json 记录逐批图纸数量、摘要和不可转换项；每个 CAD 分包可在原生 DWG 工作台导入、实际转换并回读。DWG 需经真实 CAD 执行器转换与回读，不能修改扩展名。原生 SKP/RVT 需要相应软件接入。manifest.json 逐文件绑定 SHA-256，清单自身不参与自己的哈希。\n'+(modelspaceCount?'\n专业模型空间参考图：'+modelspaceCount+' 张，位于对应 tasks/*/ceiling-modelspace/、tasks/*/cross-service-modelspace/ 或 tasks/*/room-mep-service/，包含待审来源清单及明确坐标/单位的专业参考图。不纳入原有 A3 图纸计数和自动 DWG 分包，未验收原生 DWG 或打印。\n':''),'text/plain');
 let deliveryIndex=null;
 if(baseline){
  add('project-baseline.json',json(baseline));
  const structure=packet===undefined?null:await buildWholeBuildingAttachment(w,baseline,packet,expected);
  if(structure)for(const f of structure.attachments)add(f.name,f.content,f.mime);
  deliveryIndex=await createProductionDeliveryIndex({baseline,report:r,sheets:sheetIndex,files,cadBatches:cad.index});
  if(structure)deliveryIndex.wholeBuilding=structure.entry;
  if(mappedPipeStage)deliveryIndex.mappedPipeStage=mappedPipeStage;
  if(slabCrossingStage)deliveryIndex.slabCrossingStage=slabCrossingStage;
  if(footingStage)deliveryIndex.footingStage=footingStage;
  if(finishCostStage)deliveryIndex.finishCostStage=finishCostStage;
  add('delivery-index.json',deliveryJSON(deliveryIndex));add('delivery-index.html',renderProductionDeliveryIndex(deliveryIndex),'text/html');
 }
 validateFileNames(files);const manifest={format:'tensorarchitect-production-delivery',schemaVersion:1,createdAt:r.createdAt,workspaceSHA256:r.workspaceSHA256,projectKey:r.projectKey,summary:r.summary,drawingCount:sheetIndex.length,...(modelspaceCount?{modelspacePlanCount:modelspaceCount}:{}),cadBatchCount:cad.index.batchCount,unconvertibleDrawingCount:cad.index.unconvertibleDrawingCount,engineeringApproved:false,readyForConstruction:false,...(baseline?{projectBaseline:{path:'project-baseline.json',sha256:await sha256(json(baseline)),projectId:baseline.project.id,productionRevision:baseline.production.revision},deliveryIndex:'delivery-index.json'}:{}),files:[]};
 if(baseline)manifest.drawingRegisterVersion=1;
 if(mappedPipeStage)manifest.mappedPipeStage=mappedPipeStage;
 if(slabCrossingStage)manifest.slabCrossingStage=slabCrossingStage;
 if(footingStage)manifest.footingStage=footingStage;
 if(finishCostStage)manifest.finishCostStage=finishCostStage;
 if(deliveryIndex?.wholeBuilding)manifest.wholeBuilding={schemaVersion:deliveryIndex.wholeBuilding.schemaVersion,reportSHA256:deliveryIndex.wholeBuilding.reportSHA256};
 for(const f of files){const bytes=typeof f.content==='string'?utf8.encode(f.content):f.content;manifest.files.push({name:f.name,mime:f.mime,bytes:bytes.length,sha256:await sha256(bytes)});}add('manifest.json',json(manifest));const bytes=createDesignArchive(files);return {files,bytes,manifest,report:r,...(roomCoordination?{roomCoordination}:{}),sheets:sheetIndex,cadBatches:cad.index,cadBatchIssues:cad.issues,zipSHA256:await sha256(bytes),...(baseline?{projectBaseline:baseline,deliveryIndex}:{})};
}
