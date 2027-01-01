import {checkSlabPenetrations} from './core/mep-layout/slab-penetration.js';
import {mountCurrentFinishArchive} from './core/project-delivery/current-finish-archive.js';
import {MIXED_MAINTENANCE_TOOL,mixedMaintenanceRefs} from './core/project-tasks/mixed-maintenance-production.js';
import {renderImpactPanel,selectableImpactTask,hasCalculationSource,applyTaskSource} from './project/model-impact-ui.js';
import {CROSS_SERVICE_TOOL,crossServiceObjectIds} from './core/project-tasks/cross-service-production.js';
import {mountWholeBuildingReview} from './project/whole-building-ui.js';
import {mountDeliveryReview} from './project/delivery-review-ui.js';
import * as engine from './core/design-production.js';
import {buildingProjectKey} from './core/building-project.js';
import {listBimObjects,compareBimProjects} from './core/bim-model.js';
import {createProductionCloudController} from './core/production-cloud.js';
import {ENGINEERING_DISCIPLINES} from './core/engineering-delivery.js';
import {clone,checkJSON,escapeHTML,readPath,writePath,sha256,hashJSON,utf8,json as prettyJSON} from './core/production-data.js';
import {previewEngineeringMigration,applyEngineeringMigration,rollbackEngineeringMigration,engineeringProjectSnapshotSource} from './core/project-migration/engineering-production.js';
import {readEngineeringSource,verifyEngineeringImports} from './core/project-migration/engineering-evidence.js';
import {readPlatformProjectContext} from './core/platform-project.js';
import {captureProductionBaseline,assertProductionBaselineCurrent,productionDeliveryIndexHTML} from './core/project-delivery/production-baseline.js';
import {createStructuralWorkflowController,structuralWorkflowPreviewHTML,createPlateWorkflowController,plateWorkflowPreviewHTML} from './project-structural-workflow-ui.js';
import {createDrainageWorkflow, drainageCandidateText, drainageInputForm} from './project-drainage-workflow-ui.js';
import {listHorizontalFinishRooms} from './core/interiors/room-horizontal-finishes.js';
import {emptyHorizontalFinishInput} from './core/interiors/horizontal-finish-production.js';
import {GRAVITY_DRAINAGE_TOOL} from './core/project-tasks/gravity-drainage-production.js';
import {readDxfFootprintReview, footprintReviewSummary, stageFootprintReview, verifyCurrentIntakeSources} from './core/project-tasks/dxf-footprint-review.js';
import {createReviewedFloorWorkbench} from './core/project-tasks/reviewed-floor-workbench.js';
const SESSION_FORMAT='tensorarchitect-production-session';
const modelLinkedTask=t=>t.projectKey!==null||t.objectIds.length||t.spaceIds.length||t.bindings.some(b=>b.source.kind==='project');
// Explicit selection is intentionally conservative: existence is not evidence of engineering equivalence.
function applySelectedProductionRebind(workspace,taskIds){
 if(!workspace.project)throw new Error('请先导入当前模型');
 if(taskIds===null)taskIds=workspace.tasks.filter(modelLinkedTask).map(t=>t.id);
 else if(!Array.isArray(taskIds)||!taskIds.length||new Set(taskIds).size!==taskIds.length)throw new Error('请选择唯一的待重绑任务');
 if(!taskIds.length)return;
 const tasks=new Map(workspace.tasks.map(t=>[t.id,t])),objects=new Map(listBimObjects(workspace.project).map(o=>[o.id,o]));
 const selected=taskIds.map(id=>{const t=tasks.get(id);if(!t||!modelLinkedTask(t))throw new Error('任务不存在或不依赖模型：'+id);
  const missing=t.objectIds.find(id=>!objects.has(id))??t.spaceIds.find(id=>objects.get(id)?.category!=='space');
  if(missing)throw new Error('任务 '+id+' 的模型对象或空间引用无效：'+missing+'；请先修订任务，或单独重绑其他有效任务');return t;});
 const key=buildingProjectKey(workspace.project);
 for(const t of selected){t.projectKey=key;t.basis.status='provisional';}
}

// Keep valid large workspaces and editors within the same raw-byte intake budget.
const json=value=>{const compact=JSON.stringify(value);return compact.length>256*1024?compact+'\n':prettyJSON(value);};
/** Explicit current-project service task preparation; never infer allowances. */
export async function prepareCurrentCrossServiceTask(controller,{readCurrent,readSelection=readPlatformProjectContext,confirmRemoval=async()=>false}){
 const start=controller.state(),ticket=controller.beginReplacement(),selected=clone(readSelection());
 if(!selected.projectId||!start.workspace.project||start.invalidCount||start.busy||start.exporting)throw new Error('请先选择当前已保存工程模型并完成编辑。');
 const guard=()=>{const now=readSelection(),state=controller.state();if(!controller.canReplace(ticket)||now.projectId!==selected.projectId||now.buildingDocumentId!==selected.buildingDocumentId||state.busy||state.exporting)throw new Error('工程、模型或输入已变化，请重新选择。');};
 const previous=start.workspace.project,previousDigest=await hashJSON(previous);guard();
 async function read(){const x=await readCurrent(),r=x.buildingRecord;guard();if(x.projectId!==selected.projectId||!r||selected.buildingDocumentId&&r.id!==selected.buildingDocumentId)throw new Error('当前工程模型不符。');const model=engine.createDesignProduction({project:r.project}).project,bytes=JSON.stringify(model),digest=await hashJSON(model);if(r.bytes!==utf8.encode(bytes).length||r.sha256!==await sha256(bytes))throw new Error('已保存模型摘要不符。');if(model.id!==previous.id||model.revision<previous.revision||model.revision===previous.revision&&digest!==previousDigest)throw new Error('模型标识、修订或同版内容冲突。');guard();return {r,model,digest};}
 const same=(a,b)=>a.r.id===b.r.id&&a.r.revision===b.r.revision&&a.r.sha256===b.r.sha256&&a.digest===b.digest;
 const first=await read(),fresh=await read();guard();if(!same(first,fresh))throw new Error('保存模型已变化。');
 const objectIds=crossServiceObjectIds(fresh.model);if(!objectIds.length)throw new Error('当前模型没有在用风水电管线。');
 const existing=start.workspace.tasks.filter(t=>t.toolId===CROSS_SERVICE_TOOL);if(existing.length>1)throw new Error('已有多个协调任务，请先核对任务范围。');
 const old=existing[0],ids=new Set(start.workspace.tasks.map(t=>t.id));let n=1;while(ids.has('task-'+n))n++;const taskId=old?.id??'task-'+n;
 if(old&&(!old.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||!Array.isArray(old.input.allowances)))throw new Error('原任务模型绑定或条件格式不符，请先修正。');
 const priorIds=new Set(old?.objectIds??[]),activeIds=new Set(objectIds),allowances=old?.input.allowances??[],seen=new Set();
 for(const a of allowances){if(!a||!priorIds.has(a.objectId)||seen.has(a.objectId))throw new Error('原任务存在未知或重复管线条件，请先修正。');seen.add(a.objectId);}
 const removedObjectIds=[...priorIds].filter(id=>!activeIds.has(id)),removedAllowanceCount=allowances.filter(a=>!activeIds.has(a.objectId)).length;
 if(removedObjectIds.length){const accepted=await confirmRemoval({removedObjectIds:clone(removedObjectIds),removedAllowanceCount});guard();if(accepted!==true)return {discarded:true};const after=await read();if(!same(fresh,after))throw new Error('保存模型已变化。');}
 const next=attachProductionProjectModel(start.workspace,fresh.r,{projectId:selected.projectId});
 if(old&&JSON.stringify(next)===JSON.stringify(start.workspace)&&old.projectKey===buildingProjectKey(next.project)&&old.input.expectedProjectSHA256===fresh.digest&&!old.spaceIds.length&&JSON.stringify(old.objectIds)===JSON.stringify(objectIds)){guard();return {taskId,objectCount:objectIds.length,retainedAllowanceCount:allowances.length,removedObjectIds,removedAllowanceCount};}
 const t=old?next.tasks.find(t=>t.id===taskId):engine.createProductionTask(CROSS_SERVICE_TOOL,{taskId,project:next.project});t.projectKey=buildingProjectKey(next.project);t.objectIds=objectIds;t.spaceIds=[];t.input.expectedProjectSHA256=fresh.digest;t.input.allowances=allowances.filter(a=>activeIds.has(a.objectId));t.basis.status='provisional';if(!old)next.tasks.push(t);
 const candidate=engine.normalizeDesignProduction(next);guard();controller.edit(w=>Object.assign(w,candidate),{clearEditors:['task:'+taskId+':input']});
 return {taskId,objectCount:objectIds.length,retainedAllowanceCount:t.input.allowances.length,removedObjectIds,removedAllowanceCount};
}
/** Candidate selection only; actual geometry, overlap and source checks remain in the production solver. */
export function currentHorizontalFinishRoomChoices(project){
 const legacy=listHorizontalFinishRooms(project),byId=new Map(legacy.map(room=>[room.id,{...room,geometryMode:null}]));
 const phase=o=>project.bim.assignments.find(a=>a.objectId===o.id)?.phase??o.phase??'new';
 for(const room of project.bim?.authoring?.rooms??[]){
  if(byId.has(room.id)||phase(room)==='demolished'||['stair','lift'].includes(room.kind))continue;
  byId.set(room.id,{...room,geometryMode:'authored-polygon'});
 }
 return [...byId.values()];
}
/** Prepare one room's horizontal finish task from the current saved model.
 * Old measurement, elevation and pricing conditions are not approved for a new
 * revision by changing their hash. The caller must save the old workspace and
 * explicitly confirm a reset before the task is prepared for new inputs. */
export async function prepareCurrentHorizontalFinishTask(controller,{spaceId,readCurrent,readSelection=readPlatformProjectContext,confirmReset=async()=>false}){
 const start=controller.state(),ticket=controller.beginReplacement(),selected=clone(readSelection());
 if(!spaceId||!selected.projectId||!start.workspace.project||start.invalidCount||start.busy||start.exporting)throw new Error('请先选择已保存工程的房间并完成编辑。');
 const guard=()=>{const now=readSelection(),state=controller.state();if(!controller.canReplace(ticket)||now.projectId!==selected.projectId||now.buildingDocumentId!==selected.buildingDocumentId||state.busy||state.exporting)throw new Error('工程、模型或输入已变化，请重新选择。');};
 const previous=start.workspace.project,previousDigest=await hashJSON(previous);guard();
 async function read(){
  const x=await readCurrent(),r=clone(x.buildingRecord);guard();
  if(x.projectId!==selected.projectId||!r||selected.buildingDocumentId&&r.id!==selected.buildingDocumentId)throw new Error('当前工程模型不符。');
  const next=attachProductionProjectModel(start.workspace,r,{projectId:selected.projectId}),model=next.project,raw=JSON.stringify(model),digest=await hashJSON(model);
  if(r.bytes!==utf8.encode(raw).length||r.sha256!==await sha256(raw))throw new Error('已保存模型摘要不符。');
  if(model.id!==previous.id||model.revision<previous.revision||model.revision===previous.revision&&digest!==previousDigest)throw new Error('模型标识、修订或同版内容冲突。');
  guard();return {r,next,model,digest};
 }
 const same=(a,b)=>a.r.id===b.r.id&&a.r.revision===b.r.revision&&a.r.sha256===b.r.sha256&&a.digest===b.digest;
 const first=await read(),fresh=await read();if(!same(first,fresh))throw new Error('保存模型已变化。');
 const room=currentHorizontalFinishRoomChoices(fresh.model).find(r=>r.id===spaceId);if(!room)throw new Error('当前房间已删除、拆除或不支持完成面计量，请核对模型。');
 const matches=start.workspace.tasks.filter(t=>t.toolId==='interiors.finishes'&&t.input.horizontalFinish&&t.spaceIds.includes(spaceId));
 if(matches.length>1)throw new Error('此房间有多个完成面任务，请先核对任务。');
 const old=matches[0],key=buildingProjectKey(fresh.model),prior=old?.input.horizontalFinish;
 if(old&&(old.spaceIds.length!==1||old.objectIds.length||prior?.selections?.length!==1||prior.selections[0]?.spaceId!==spaceId||old.bindings.length!==1||old.bindings[0].source.kind!=='project'||old.bindings[0].targetPath.join('.')!=='project'))throw new Error('原完成面任务的对象、条件或参数绑定不符；请先核对，不能自动重置。');
 const authored=fresh.model.bim?.authoring?.rooms?.find(r=>r.id===spaceId);
 const mode=room.geometryMode??(authored&&prior?.geometryMode==='authored-polygon'?'authored-polygon':null);
 const current=old&&old.projectKey===key&&prior.expectedProjectSHA256===fresh.digest&&prior.expectedRevision===fresh.model.revision&&(prior.geometryMode??null)===mode;
 if(current){if(previousDigest!==fresh.digest)throw new Error('旧工作与当前任务模型版本不一致，请先核对。');return {taskId:old.id,reset:false};}
 if(old&&!current){
  const accepted=await confirmReset({taskId:old.id,spaceId,previousRevision:prior.expectedRevision,currentRevision:fresh.model.revision});guard();
  if(accepted!==true)return {discarded:true};
  const after=await read();if(!same(fresh,after))throw new Error('保存模型已变化。');
 }
 const next=fresh.next,ids=new Set(next.tasks.map(t=>t.id));let n=1;while(ids.has('task-'+n))n++;
 const taskId=old?.id??'task-'+n,t=old?next.tasks.find(t=>t.id===taskId):engine.createProductionTask('interiors.finishes',{taskId,project:fresh.model});
 t.title=(room.name+' · 楼地面与吊顶').slice(0,500);t.spaceIds=[spaceId];t.projectKey=key;
 if(!current){t.input=emptyHorizontalFinishInput(fresh.model,fresh.digest,spaceId);if(mode)t.input.horizontalFinish.geometryMode=mode;t.basis={status:'provisional',source:''};}
 if(!old)next.tasks.push(t);
 const candidate=engine.normalizeDesignProduction(next);guard();controller.edit(w=>Object.assign(w,candidate),{clearEditors:['task:'+taskId+':input']});
 return {taskId,reset:!!old&&!current};
}
export function createProductionController(api=engine,{onChange=()=>{}}={}){
 let workspace=api.createDesignProduction(),report=null,generation=0,busy=false,exporting=false,token=0,replacementIntent=0,synthetic=false,editTexts={};
 const invalid=()=>Object.values(editTexts).filter(v=>v.error);
 const state=()=>({workspace:clone(workspace),report:clone(report),generation,busy,exporting,synthetic,editTexts:clone(editTexts),invalidCount:invalid().length,canExport:!!report&&!busy&&!exporting&&!invalid().length});
 const notify=()=>onChange(state());
 function invalidate(){generation++;report=null;}
 function edit(change,{clearEditors=[]}={}){const next=clone(workspace);invalidate();try{change(next);next.revision++;workspace=api.normalizeDesignProduction(next);for(const key of clearEditors)delete editTexts[key];return state();}finally{notify();}}
 function load(input,{isSynthetic=false}={}){workspace=api.normalizeDesignProduction(input);replacementIntent++;synthetic=isSynthetic;report=null;editTexts={};busy=false;exporting=false;token++;invalidate();notify();return state();}
 function setJSON(key,raw,change){
  if(typeof raw!=='string')throw new TypeError('编辑内容须为文字');invalidate();let error=null;
  try{if(new TextEncoder().encode(raw).length>api.PRODUCTION_MAX_BYTES)throw new RangeError('编辑内容超过16 MiB');const parsed=JSON.parse(raw),next=clone(workspace);change(next,parsed);next.revision++;workspace=api.normalizeDesignProduction(next);}catch(e){error=e.message;}
  editTexts[key]={raw,error};notify();return state();
 }
 function currentInput(){if(invalid().length)throw new TypeError('有尚未修正的 JSON 编辑，请先检查红色提示');return api.normalizeDesignProduction(workspace);}
 async function run(options={}){
  if(busy)throw new Error('当前任务尚未完成');const input=currentInput(),start=generation,current=++token;report=null;busy=true;notify();
  try{const result=await api.runDesignProduction(input,options);if(start!==generation||current!==token)return {discarded:true};workspace=input;report=result;return {discarded:false,report:clone(result)};}finally{if(current===token){busy=false;notify();}}
 }
 async function delivery(options={}){
  if(!state().canExport)throw new Error('请先运行当前输入，再导出对应成果');const input=currentInput(),start=generation,current=token;exporting=true;notify();
  try{const result=await api.createProductionDelivery(input,options);if(start!==generation||current!==token||!report)throw new Error('生成期间输入已变更，旧成果已撤销；请重新运行');if(!(result.bytes instanceof Uint8Array)||!result.bytes.length)throw new Error('没有生成有效交付包');return result;}finally{if(current===token){exporting=false;notify();}}
 }
 function rebind(taskIds=null){if(invalid().length)throw new Error('请先修正未完成的 JSON 编辑');const next=clone(workspace);applySelectedProductionRebind(next,taskIds);return edit(w=>Object.assign(w,next));}
 function session(){return {format:SESSION_FORMAT,schemaVersion:1,workspace:clone(workspace),editTexts:clone(Object.fromEntries(Object.entries(editTexts).filter(([,v])=>v.error!==null))),synthetic};}
 function restore(value){
  checkJSON(value);if(value?.format!==SESSION_FORMAT||value.schemaVersion!==1)throw new TypeError('本机工作格式不支持');
  // Validate the whole session before replacing the current input. A malformed
  // retained draft must not leave half of a different workspace loaded.
  const normalized=api.normalizeDesignProduction(value.workspace),edits=Object.entries(value.editTexts??{});
  for(const [key,edit] of edits){if(typeof edit?.raw!=='string')throw new TypeError('保存的编辑状态无效');const match=/^task:(.*):(input|bindings)$/.exec(key);if(!['parameters','sources','reviews'].includes(key)&&!(match&&normalized.tasks.some(t=>t.id===match[1])))throw new TypeError('保存的编辑字段不存在');}
  load(normalized,{isSynthetic:value.synthetic===true});
  for(const [key,edit] of edits){const match=/^task:(.*):(input|bindings)$/.exec(key);if(['parameters','sources','reviews'].includes(key))setJSON(key,edit.raw,(w,v)=>w[key]=v);else setJSON(key,edit.raw,(w,v)=>w.tasks.find(t=>t.id===match[1])[match[2]]=v);}notify();return state();
 }
 function serialize(){return json(currentInput());}
 function beginReplacement(){return {intent:++replacementIntent,generation};}
 function canReplace(ticket){return !!ticket&&ticket.intent===replacementIntent&&ticket.generation===generation;}
 async function previewEngineering(sourceText,options={}){const ticket=beginReplacement(),preview=await previewEngineeringMigration(sourceText,{...options,target:currentInput()});return canReplace(ticket)?{discarded:false,preview,ticket}:{discarded:true};}
 async function applyEngineering(preview){const ticket=beginReplacement(),result=await applyEngineeringMigration(currentInput(),preview);if(!canReplace(ticket))throw new Error('迁移期间输入已变化，当前工作保留，请重新预览');if(result.status==='imported')load(result.workspace,{isSynthetic:synthetic});return result;}
 async function rollbackEngineering(recordId){const ticket=beginReplacement(),result=await rollbackEngineeringMigration(currentInput(),recordId);if(!canReplace(ticket))throw new Error('撤销期间输入已变化，当前工作保留');if(result.status==='rolled-back')load(result.workspace,{isSynthetic:synthetic});return result;}
 return {state,edit,load,setJSON,run,delivery,rebind,session,restore,serialize,beginReplacement,canReplace,previewEngineering,applyEngineering,rollbackEngineering};
}
/** Compatibility reader for the former single slot; new UI saves use project IDs. */
export async function openProductionStore(indexedDB=globalThis.indexedDB){
 if(!indexedDB)throw new Error('当前环境不支持本机保存，请下载工作区');
 const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('tensorarchitect-design-production-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('work');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(new Error('存储升级被其他页面占用'));});
 const tx=(mode,value)=>new Promise((resolve,reject)=>{const t=db.transaction('work',mode),s=t.objectStore('work'),r=mode==='readonly'?s.get('current'):s.put(value,'current');t.oncomplete=()=>resolve(r.result??null);t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error??new Error('存储中断'));});
 return {load:()=>tx('readonly'),save:value=>tx('readwrite',value),close:()=>db.close()};
}
/** Compare-and-swap snapshots in the shared project library, never a global slot. */
export function createProductionProjectStore(library,projectId){
 if(typeof projectId!=='string'||!projectId)throw new TypeError('请先选择项目');
 let revision=null;
 async function checkedSession(value){const probe=createProductionController();probe.restore(value);await verifyEngineeringImports(probe.state().workspace.engineeringImports??[]);return probe.session();}
 return {
  projectId,
  async load(){const record=await library.getWorkspace(projectId,'production');if(!record){revision=0;return null;}const value=await checkedSession(record.payload);revision=record.revision;return value;},
  async save(value){
   const payload=await checkedSession(value);
   if(revision===null){const existing=await library.getWorkspace(projectId,'production');if(existing)throw new Error('该项目已有生产工作，请先恢复其当前版本再保存，避免覆盖未读取的输入');revision=0;}
   const record=await library.saveWorkspace(projectId,'production',payload,{expectedRevision:revision,source:{page:'design-production',format:SESSION_FORMAT,engineeringImports:(payload.workspace.engineeringImports??[]).map(row=>({id:row.id,sourceSHA256:row.sourceSHA256,status:row.status}))}});
   revision=record.revision;return record;
  },
  async saveReviewedFloorPair(change,assertCurrent){
   if(revision===null||revision!==change.expected.productionRevision)throw new Error('当前生产保存版本已变化，请恢复本项目工作后重新审核。');
   const saved=await library.saveReviewedFloorPair(projectId,change,{assertCurrent});revision=saved.productionRecord.revision;return saved;
  },
  revision:()=>revision,
 };
}
// Model replacement must preserve the lineage of already-bound professional tasks.
function assertProductionModelSuccessor(workspace,project){
 if(!workspace.project&&workspace.tasks.some(t=>t.projectKey!==null))throw new Error('缺少旧任务的原模型，请先恢复来源模型再重新绑定。');
 if(!workspace.project||!workspace.tasks.some(modelLinkedTask))return;
 if(workspace.project.id!==project.id)throw new Error('当前 BIM 项目标识变化，不能重绑旧任务');
 if(project.revision<workspace.project.revision)throw new Error('模型修订已过期，不能重绑旧任务');
 if(project.revision===workspace.project.revision&&buildingProjectKey(project)!==buildingProjectKey(workspace.project))throw new Error('同一模型修订内容冲突，请先保存新的模型修订');
}
export function replaceProductionProjectModel(controller,input){
 const start=controller.state();if(start.invalidCount)throw new Error('请先修正未完成的 JSON 编辑');
 const project=engine.createDesignProduction({project:input}).project;
 assertProductionModelSuccessor(start.workspace,project);
 return controller.edit(w=>w.project=project);
}
export function attachProductionProjectModel(workspace,record,{projectId=null}={}){
 const next=engine.normalizeDesignProduction(workspace),project=engine.createDesignProduction({project:record.project}).project;
 if(typeof record.id!=='string'||!Number.isSafeInteger(record.revision)||!/^[a-f0-9]{64}$/.test(record.sha256))throw new TypeError('项目模型版本来源不完整');
 assertProductionModelSuccessor(next,project);
 next.project=project;
 const sourceId='building-source-'+record.sha256.slice(0,16)+'-'+record.revision+'-'+record.id.slice(-64);
 if(!next.sources.some(source=>source.id===sourceId))next.sources.push({id:sourceId,name:('项目 BIM · '+project.name).slice(0,500),format:'tensorarchitect-building',version:(record.id+'@'+record.revision).slice(0,200),sha256:record.sha256,status:'selected',note:'统一项目 '+(projectId??'未指定')+'；模型文档 '+record.id+'；文档版次 '+record.revision+'；模型修订 '+project.revision+'。旧任务绑定不自动改变。'});
 return engine.normalizeDesignProduction(next);
}
// Read-only, conservative impact witness; declared references are not a complete dependency proof.
export function productionModelImpact(workspace,project){
 const w=engine.normalizeDesignProduction(workspace),next=engine.createDesignProduction({project}).project;
 if(!w.project)throw new Error('请先恢复原生产模型，再比较新旧模型。');
 if(w.project.id!==next.id)throw new Error('当前 BIM 项目标识变化，不能比较不同工程');
 if(next.revision<w.project.revision||next.revision===w.project.revision&&buildingProjectKey(next)!==buildingProjectKey(w.project))throw new Error('模型修订已过期或同版内容冲突');
 assertProductionModelSuccessor(w,next);
 const previous=w.project,key=buildingProjectKey(next),oldKey=buildingProjectKey(previous),diff=compareBimProjects(previous,next);
 const changes=new Map([...diff.added.map(o=>[o.id,{id:o.id,kind:'added',fields:[]}]),...diff.removed.map(o=>[o.id,{id:o.id,kind:'removed',fields:[]}]),...diff.modified.map(o=>[o.id,{id:o.id,kind:'modified',fields:o.fields}])]);
 // The existing geometry comparison omits some source attributes (e.g. space use).
 for(const collection of ['spaces','walls','openings','levels','buildings']){
  const a=new Map(previous[collection].map(o=>[o.id,o])),b=new Map(next[collection].map(o=>[o.id,o]));
  for(const id of new Set([...a.keys(),...b.keys()]))if(JSON.stringify(a.get(id))!==JSON.stringify(b.get(id))){
   const row=changes.get(id)??{id,kind:a.has(id)?b.has(id)?'modified':'removed':'added',fields:[]};row.fields=[...new Set([...row.fields,'source:'+collection])];changes.set(id,row);
  }
 }
 const objects=new Map(listBimObjects(next).map(o=>[o.id,o])),oldObjects=new Map(listBimObjects(previous).map(o=>[o.id,o]));
 const stale=new Set(w.tasks.filter(t=>modelLinkedTask(t)&&t.projectKey!==key).map(t=>t.id));
 const roots=new Map(w.tasks.map(t=>[t.id,new Set(stale.has(t.id)?[t.id]:[])]));
 // Normalization has already rejected cycles and unknown task IDs.
 for(let i=0;i<w.tasks.length;i++){let changed=false;for(const t of w.tasks){const r=roots.get(t.id);for(const dep of [...t.dependsOn,...t.bindings.filter(b=>b.source.kind==='task').map(b=>b.source.id)])for(const root of roots.get(dep))if(!r.has(root)){r.add(root);changed=true;}}if(!changed)break;}
 const tasks=w.tasks.map(t=>{const refs=[...new Set([...t.objectIds,...t.spaceIds])];return {id:t.id,enabled:t.enabled,modelLinked:!!modelLinkedTask(t),versionStale:stale.has(t.id),changedRefs:refs.filter(id=>changes.has(id)),changedLevelRefs:refs.filter(id=>[objects.get(id),oldObjects.get(id)].some(o=>o&&changes.has(o.levelId))),changedBuildingRefs:refs.filter(id=>[objects.get(id),oldObjects.get(id)].some(o=>o&&changes.has(o.buildingId))),missingRefs:refs.filter(id=>!objects.has(id)||t.spaceIds.includes(id)&&objects.get(id)?.category!=='space'),upstreamStaleIds:[...roots.get(t.id)].filter(id=>id!==t.id).sort()};});
 return {format:'tensorarchitect-production-model-impact',schemaVersion:1,modelId:next.id,previousRevision:previous.revision,currentRevision:next.revision,previousProjectKey:oldKey,currentProjectKey:key,changes:[...changes.values()].sort((a,b)=>a.id.localeCompare(b.id)),tasks,engineeringApproved:false,automaticReuseAllowed:false,limitation:'仅为模型差异与声明依赖提示；没有命中对象不证明输入等价，所有旧版绑定仍须核对重算。未校验规范、价格或专业签审。'};
}
const impactTickets=new WeakMap();
/** An explicit rebind may replace model inputs only while the selected document
 * and its actual saved bytes remain the ones the user asked to read. */
export async function rebindCurrentProductionModel(controller,{loadProjectModel,readSelection=readPlatformProjectContext,taskIds=null,previewOnly=false,reviewedPreview=null}){
 if(typeof loadProjectModel!=='function')throw new TypeError('需要当前项目模型读取函数');
 const start=controller.state();
 if(start.invalidCount)throw new Error('请先修正未完成的 JSON 编辑');
 if(!start.workspace.project&&start.workspace.tasks.some(t=>t.projectKey!==null))throw new Error('缺少旧任务的原模型，请先恢复来源模型再重新绑定。');
 const taskSelection=taskIds===null?null:clone(taskIds);
 const review=impactTickets.get(reviewedPreview);
 if(reviewedPreview!==null){
  if(previewOnly||!review||review.controller!==controller||!controller.canReplace(review.ticket))throw new Error('原预览已失效，请重新预览。');
  if(!Array.isArray(taskSelection)||!taskSelection.length||new Set(taskSelection).size!==taskSelection.length||taskSelection.some(id=>!review.eligible.has(id)))throw new Error('请选择预览中可重绑的任务，不能重复或包含缺失引用。');
 }
 if(start.busy||start.exporting)throw new Error('请先完成当前运行或交付。');
 const ticket=controller.beginReplacement(),selected=clone(readSelection());
 if(review&&(review.projectId!==selected.projectId||review.documentId!==selected.buildingDocumentId))throw new Error('预览后工程或模型选择已变化，请重新预览。');
 const current=()=>{
  const after=readSelection();
  if(after.projectId!==selected.projectId||after.buildingDocumentId!==selected.buildingDocumentId)throw new Error('重新绑定期间工程或模型选择已变化，当前输入保持不变，请重新绑定。');
  const state=controller.state();
  return !state.busy&&!state.exporting&&controller.canReplace(ticket);
 };
 if(!selected.projectId){if(!current())return {discarded:true};if(previewOnly)throw new Error('请先选择当前工程及已保存模型。');controller.rebind(taskSelection);return {discarded:false,record:null};}
 const record=await loadProjectModel(selected.projectId);if(!current())return {discarded:true};
 if(!record)throw new Error('当前工程尚未关联 BIM，请先保存并关联实际模型。');
 if(review&&['id','revision','sha256','bytes'].some(k=>review[k]!==record[k]))throw new Error('预览后模型保存版本已变化，请重新预览。');
 if(selected.buildingDocumentId!==null&&record.id!==selected.buildingDocumentId)throw new Error('读取的 BIM 与当前选定文档不同，当前输入保持不变。');
 const workspace=controller.state().workspace,next=attachProductionProjectModel(workspace,record,{projectId:selected.projectId}),serialized=JSON.stringify(next.project);
 if(utf8.encode(serialized).length!==record.bytes||await sha256(serialized)!==record.sha256)throw new Error('BIM 保存内容与来源摘要不符，当前输入保持不变。');
 if(!current())return {discarded:true};
 const fresh=await loadProjectModel(selected.projectId);if(!current())return {discarded:true};
 if(!fresh||fresh.id!==record.id||fresh.revision!==record.revision||fresh.sha256!==record.sha256||fresh.bytes!==record.bytes||await sha256(JSON.stringify(engine.createDesignProduction({project:fresh.project}).project))!==record.sha256)throw new Error('重新绑定期间 BIM 保存版本已变化，当前输入保持不变，请重新读取。');
 if(!current())return {discarded:true};
 if(previewOnly){
  const impact=productionModelImpact(workspace,next.project);
  if(!current())return {discarded:true};
  const result={discarded:false,record:clone(record),impact};
  impactTickets.set(result,{controller,ticket,projectId:selected.projectId,documentId:selected.buildingDocumentId,
   id:record.id,revision:record.revision,sha256:record.sha256,bytes:record.bytes,
   eligible:new Set(impact.tasks.filter(selectableImpactTask).map(t=>t.id))});
  return result;
 }
 // Validate every selected reference on the candidate before committing any model/source change.
 applySelectedProductionRebind(next,taskSelection);controller.edit(w=>Object.assign(w,next));
 return {discarded:false,record:clone(record)};
}
/** The caller supplies actual current-library reads. No result is returned until the second read still matches. */
/** Read explicit room conditions for this exact executed workspace. Never rebind old pins or infer values. */
export async function readRoomCoordinationExportRequest(file,state){
 if(!file)return undefined;
 if(file.size>engine.PRODUCTION_MAX_BYTES)throw new Error('房间复核条件 JSON 超过 16 MiB。');
 if(!state.canExport||!state.workspace.project||!state.report)throw new Error('请先运行本项目当前 BIM 与门窗表任务。');
 const request=checkJSON(JSON.parse(await file.text()));
 const workspace=engine.normalizeDesignProduction(state.workspace),digest=await hashJSON(workspace);
 if(request?.expectedWorkspaceSHA256!==digest||state.report.workspaceSHA256!==digest||
   request?.mechanical?.expectedProjectSHA256!==await hashJSON(workspace.project))throw new Error('房间复核条件与当前工作区或模型版本不一致；请核对原条件，不自动重绑。');
 const task=state.report.tasks.find(t=>t.id===request.scheduleTaskId);
 if(task?.toolId!=='architecture.schedules'||task.status!=='calculated')throw new Error('房间复核须引用本版已计算的门窗表任务。');
 return request;
}
/** Save only applied conditions, using the same version and task gate as delivery. */
export async function serializeRoomCoordinationRequest(request,state){
 const text=JSON.stringify(checkJSON(request),null,2)+'\n';
 const validated=await readRoomCoordinationExportRequest(new File([text],'room-request.json',{type:'application/json'}),state);
 return {text,requestSHA256:await hashJSON(validated)};
}
/** Reuse the existing mapped hydronic stage, without silently adopting old pins. */
export async function readMappedPipeStageExportRequest(file,state){
 if(!file)return undefined;
 if(file.size>engine.PRODUCTION_MAX_BYTES)throw new Error('管段复算条件 JSON 超过 16 MiB。');
 if(!state.canExport||!state.workspace.project||!state.report)throw new Error('请先运行当前项目模型与专业任务。');
 const request=checkJSON(JSON.parse(await file.text()));
 const workspace=engine.normalizeDesignProduction(state.workspace),digest=await hashJSON(workspace);
 if(request?.expectedWorkspaceSHA256!==digest||state.report.workspaceSHA256!==digest||(request.kind==='room-drainage'?request.raw?.expectedProjectSHA256:request.raw?.pressureInput?.batchInput?.expectedProjectSHA256)!==await hashJSON(workspace.project))throw new Error('管段复算条件与当前工作区或模型版本不一致；请重新获取专业回执，不自动重绑。');
 return request;
}
/** Adopt an explicitly supplied, replayed request into the existing task/review store. */
export async function prepareMappedPipeProductionTask(file,controller,{taskId,confirmReplace=async()=>false,assertCurrent=()=>{}}){
 const state=controller.state(),ticket=controller.beginReplacement();
 const guard=()=>{assertCurrent();if(!controller.canReplace(ticket)||!controller.state().canExport)throw new Error('当前工程或任务已变化，未采纳旧输入。');};
 const request=await readMappedPipeStageExportRequest(file,state);guard();if(!request)throw new Error('请先选择同版管段请求。');
 if(request.nativeMepBudget!==undefined)throw new Error('原生机电量价附件仅用于同版交付预览与导出；采纳专业任务请先选择不含附件的请求。');
 const {expectedWorkspaceSHA256,productionTaskId,...taskRequest}=request;
 const {MAPPED_PIPE_TOOL,runMappedPipeProductionTool,mappedPipeObjectIds,mappedPipeSpaceIds,mappedPipeAdoptionTitle}=await import('./core/project-delivery/mapped-pipe-stage.js');
 const input={project:state.workspace.project,request:taskRequest},result=await runMappedPipeProductionTool(MAPPED_PIPE_TOOL,input);guard();
 const refs=mappedPipeObjectIds(input),spaces=mappedPipeSpaceIds(input);if(!refs.length||new Set(refs).size!==refs.length)throw new Error('必须有明确且唯一的映射管段。');
 const next=clone(state.workspace),old=next.tasks.find(t=>t.id===taskId);
 if(old){if(old.toolId!==MAPPED_PIPE_TOOL||old.bindings.length!==1||old.bindings[0].source.kind!=='project'||old.bindings[0].targetPath.join('.')!=='project')throw new Error('已有任务类型或输入绑定不符，不自动覆盖。');
  if(await confirmReplace({taskId,objectIds:refs})!==true)return {discarded:true};guard();}
 const task=old??engine.createProductionTask(MAPPED_PIPE_TOOL,{taskId,project:next.project});
 task.title=mappedPipeAdoptionTitle(task.title,taskRequest.kind);
 task.projectKey=buildingProjectKey(next.project);task.objectIds=refs;task.spaceIds=spaces;task.enabled=true;task.input={project:null,request:taskRequest};task.basis={status:'provisional',source:taskRequest.kind==='room-drainage'?'Explicit specialist drainage request; room, hydraulic, quantity and price evidence retained; not professional approval.':'Explicit specialist request; replayed hydronic receipt and price sources retained; not professional approval.'};
 if(!old)next.tasks.push(task);const candidate=engine.normalizeDesignProduction(next);guard();controller.edit(w=>Object.assign(w,candidate),{clearEditors:['task:'+taskId+':input']});
 return {taskId,objectCount:refs.length,knownCost:result.results.binding.knownCost,replaced:!!old};
}
/** Downloadable request is regenerated only from a currently executed, model-bound task. */
export async function mappedPipeRequestFromTask(state,taskId){
 const {MAPPED_PIPE_TOOL}=await import('./core/project-delivery/mapped-pipe-stage.js');
 if(!state.canExport||!state.workspace.project||!state.report)throw new Error('请先运行当前生产任务。');
 const workspace=engine.normalizeDesignProduction(state.workspace),digest=await hashJSON(workspace),r=state.report.tasks.find(t=>t.id===taskId);
 if(digest!==state.report.workspaceSHA256||r?.toolId!==MAPPED_PIPE_TOOL||r.association!=='current-reference'||!['calculated','requires-correction'].includes(r.status)||!r.result||!r.input?.request||await hashJSON(r.input.project)!==await hashJSON(workspace.project))throw new Error('管段生产任务缺少当前成果。');
 return {...clone(r.input.request),expectedWorkspaceSHA256:digest,productionTaskId:taskId};
}
/** Actual read-only replay, with the same producer as the final delivery. */
export async function previewMappedPipeStage(file,state){
 const snapshot=clone(state),request=await readMappedPipeStageExportRequest(file,snapshot);
 if(!request)throw new Error('请先选择同版管段复算请求。');
 const workspace=engine.normalizeDesignProduction(snapshot.workspace),{addMappedPipeStage}=await import('./core/project-delivery/mapped-pipe-stage.js');
 let fileCount=0,bytes=0,budget;
 const binding=await addMappedPipeStage(workspace,snapshot.report,request,(name,content)=>{
  fileCount++;bytes+=typeof content==='string'?utf8.encode(content).length:content.length;
  if(bytes>128*1024*1024)throw new RangeError('管段复算预览超过 128 MiB。');
  if(name==='mapped-pipe-stage/budget.json')budget=JSON.parse(content);
 });
 return {binding,lines:budget.lines,fileCount,bytes,previewOnly:true,liveWorkspaceVerified:false,engineeringApproved:false};
}
/** Run the actual optional room supplement without assembling a full delivery archive.
 * This previews the executed workspace, not a fresh saved-library read or a receipt. */
export async function previewRoomCoordination(request,state){
 const snapshot=clone(state),saved=await serializeRoomCoordinationRequest(request,snapshot);
 const validated=JSON.parse(saved.text),workspace=engine.normalizeDesignProduction(snapshot.workspace);
 const {addRoomCoordination}=await import('./core/project-tasks/room-opening-coordination.js');
 let bytes=0,fileCount=0,mechanical;
 const binding=await addRoomCoordination(workspace,snapshot.report,validated,(name,content)=>{
  bytes+=typeof content==='string'?utf8.encode(content).length:content.length;fileCount++;
  if(bytes>128*1024*1024)throw new RangeError('房间复核预览超过 128 MiB。');
  if(name==='room-coordination/mechanical.json')mechanical=JSON.parse(content);
 },snapshot.workspace.project?.bim?.authoring?.openings??[]);
 return {binding,fileCount,bytes,issues:mechanical.rooms.map(r=>({spaceId:r.spaceId,issues:r.issues})),
  previewOnly:true,liveWorkspaceVerified:false,engineeringApproved:false};
}
/** Explicit numeric fields supported by the existing room HVAC producer. */
const roomFields=[['envelope','uWM2K','传热系数 W/(m²·K)',Number.MIN_VALUE,100,false],['design','temperatureC','室内温度 °C',0,60,false],['design','relativeHumidity','相对湿度 0–1',0,1,false],['use','occupants','人数',0,100000,true],['design','minimumSupplyM3S','最小送风量 m³/s',0,1000,false],['design','outdoorM3SPerPerson','人均新风量 m³/(s·人)',0,10,false],['design','outdoorM3SPerM2','单位面积新风量 m³/(s·m²)',0,10,false],['use','sensibleWPerPerson','人均显热 W/人',0,10000,false],['use','moistureKgSPerPerson','人均散湿 kg/(s·人)',0,.001,false],['use','otherSensibleW','其他显热 W',0,100000000,false],['use','otherMoistureKgS','其他散湿 kg/s',0,100,false]];
const validRoomValue=(v,s)=>typeof v==='number'&&Number.isFinite(v)&&v>=s[3]&&v<=s[4]&&(!s[5]||Number.isInteger(v));
const validRoomSource=v=>typeof v==='string'&&v.trim()&&v.length<=500&&!/[\x00-\x1f\x7f]/.test(v);
export function roomConditionTargets(request,{includeConfirmed=false}={}){
 const out=[];
 for(const r of request.mechanical?.rooms??[])for(const spec of roomFields){
  const [group,field,label]=spec,g=r[group];
  if(g?.confirmed!==true||!validRoomSource(g.source))continue;
  const records=group==='envelope'?g.components??[]:[g];
  for(const c of records){
   const existing=validRoomValue(c[field],spec);
   if(!existing||includeConfirmed)out.push({spaceId:r.spaceId,objectId:group==='envelope'?c.objectId:r.spaceId,group,field,label,...(existing?{replaceExisting:true,expectedValue:c[field]}:{})});
  }
 }
 return out;
}
export function fillRoomCondition(request,{spaceId,objectId,group,field,value,source,confirmed,replaceExisting=false,expectedValue}){
 const next=clone(checkJSON(request)),spec=roomFields.find(s=>s[0]===group&&s[1]===field);
 const rooms=next.mechanical?.rooms?.filter(r=>r.spaceId===spaceId)??[];
 const g=rooms.length===1&&spec?rooms[0][group]:null;
 const records=group==='envelope'?(g?.components?.filter(c=>c.objectId===objectId)??[]):g&&objectId===spaceId?[g]:[];
 if(!spec||records.length!==1)throw new Error('仅允许修改唯一且已支持的条件。');
 const existing=validRoomValue(records[0][field],spec);
 if(existing?(replaceExisting!==true||expectedValue!==records[0][field]||value===expectedValue):replaceExisting!==false)throw new Error('条件已变化、未显式选择变更或数值未变化；请重新选择。');
 if(!validRoomValue(value,spec)||!validRoomSource(source)||confirmed!==true||g.confirmed!==true||!validRoomSource(g.source))throw new Error('请提供有效数值、来源，并确认原专业条件及新增依据；未确认组须先专业复核。');
 const combined=existing?g.source+'; '+field+' '+objectId+' '+expectedValue+' → '+value+': '+source.trim():g.source===source.trim()?g.source:g.source+'; '+field+' '+objectId+': '+source.trim();
 if(!validRoomSource(combined))throw new Error('来源超限，请先整理专业依据。');
 records[0][field]=value;g.source=combined;
 return checkJSON(next);
}
export function fillRoomEnvelopeU(request,edit){return fillRoomCondition(request,{...edit,group:'envelope',field:'uWM2K'});}
/** Build a version-pinned selected crossing request, not an opening approval. */
export async function previewSlabStageBatchForm(state,fieldsList){
 const w=state.workspace,p=w.project;if(!state.canExport||!p||state.invalidCount)throw new Error('请先运行当前模型和任务');
 if(!Array.isArray(fieldsList)||!fieldsList.length||fieldsList.length>200)throw new Error('请选择 1–200 个穿板对');
 const workspaceSHA256=await hashJSON(w),projectSHA256=await hashJSON(p);
 if(state.report?.workspaceSHA256!==workspaceSHA256)throw new Error('计算结果已过期');
 const explicit=(v,label)=>{if(typeof v!=='string'||!v.trim())throw new Error('缺少 '+label);return v.trim();};
 const number=(v,label,max)=>{const n=Number(explicit(v,label));if(!Number.isFinite(n)||n<0||n>max)throw new Error(label+' 数值超限');return n;};
 const crossings=[],rateMap=new Map(),keys=new Set();let currency;
 for(const fields of fieldsList){
  const crossing={pipeId:explicit(fields.pipeId,'管段'),slabId:explicit(fields.slabId,'楼板'),geometrySource:explicit(fields.geometrySource,'几何依据'),insulationM:number(fields.insulationM,'保温厚度',10),insulationSource:explicit(fields.insulationSource,'保温依据'),radialAllowanceM:number(fields.radialAllowanceM,'径向净空',10),allowanceSource:explicit(fields.allowanceSource,'净空依据')};
  const key=JSON.stringify([crossing.pipeId,crossing.slabId]);if(keys.has(key))throw new Error('重复穿板对');keys.add(key);crossings.push(crossing);
  const code=explicit(fields.currency,'币种');if(!/^[A-Z]{3}$/.test(code))throw new Error('币种须为三位大写代码');if(currency&&currency!==code)throw new Error('同一交付批次须使用同一币种');currency=code;
  if([fields.unitRate,fields.priceSource,fields.priceDate].some(v=>String(v??'').trim())){
   const unitRate=number(fields.unitRate,'楼板单价',1e12),priceSource=explicit(fields.priceSource,'报价依据'),priceDate=explicit(fields.priceDate,'报价日期');
   if(!/^\d{4}-\d{2}-\d{2}$/.test(priceDate)||!Number.isFinite(Date.parse(priceDate))||new Date(priceDate).toISOString().slice(0,10)!==priceDate)throw new Error('报价日期无效');
   const host=p.bim.elements.find(e=>e.id===crossing.slabId);if(!host)throw new Error('宿主楼板不存在');
   const rate={objectId:host.id,objectSHA256:await hashJSON(host),unitRate,priceSource,priceDate},prior=rateMap.get(host.id);
   if(prior&&JSON.stringify(prior)!==JSON.stringify(rate))throw new Error('同一宿主楼板报价冲突');rateMap.set(host.id,rate);
  }
 }
 const preflight=await checkSlabPenetrations({project:p,expectedProjectSHA256:projectSHA256,crossings});
 return {request:{expectedWorkspaceSHA256:workspaceSHA256,expectedProjectSHA256:projectSHA256,crossings,currency,rates:[...rateMap.values()]},preflight};
}
/** Remove exactly one explicit crossing, rebuilding host rates from the remaining entries. */
export async function removeSlabStageBatchPair(state,fieldsList,pipeId,slabId){
 if(!Array.isArray(fieldsList)||fieldsList.filter(e=>e.pipeId===pipeId&&e.slabId===slabId).length!==1)throw new Error('穿板对不存在或不唯一');
 const entries=fieldsList.filter(e=>e.pipeId!==pipeId||e.slabId!==slabId);
 // Even the last removal must not adopt a stale calculation or workspace.
 if(!state.canExport||!state.workspace.project||state.invalidCount||state.report?.workspaceSHA256!==await hashJSON(state.workspace))throw new Error('计算结果已过期');
 return {entries,...(entries.length?await previewSlabStageBatchForm(state,entries):{request:undefined,preflight:null})};
}
export async function previewSlabStageForm(state,fields){return previewSlabStageBatchForm(state,[fields]);}
export async function prepareSlabStageForm(state,fields){return (await previewSlabStageForm(state,fields)).request;}
export async function exportCurrentProjectProduction(controller,{saveCurrent,readCurrent,options={}}){
 const start=controller.state();if(!start.canExport)throw new Error('请先运行当前输入，再生成项目成果');
 const unchanged=()=>{if(controller.state().generation!==start.generation)throw new Error('准备或核验交付期间输入已变化，旧包未下载；请重新运行当前输入');};
 await saveCurrent();unchanged();
 const initial=await readCurrent();unchanged();
 await verifyCurrentIntakeSources(start.workspace.sources,initial.platformProject.id,initial.intake);unchanged();
 const baseline=await captureProductionBaseline({...initial,workspace:start.workspace});unchanged();
 const result=await controller.delivery({...options,projectBaseline:baseline});unchanged();
 const current=await readCurrent();unchanged();
 await verifyCurrentIntakeSources(start.workspace.sources,current.platformProject.id,current.intake);unchanged();
 await assertProductionBaselineCurrent(baseline,{...current,workspace:controller.state().workspace});unchanged();
 return result;
}
const names={basis:'依据',source:'来源',id:'编号',name:'名称',units:'单位',project:'关联模型',modelId:'分析模型编号',memberId:'构件编号',section:'截面',widthMm:'宽度 mm',heightMm:'高度 mm',coverMm:'保护层 mm',momentDesignKNm:'设计弯矩 kN·m',occupants:'人数',areaM2:'面积 m²',voltageV:'电压 V',powerFactor:'功率因数',demandFactor:'需用系数',diameterM:'内径 m',lengthM:'长度 m',flowM3S:'流量 m³/s',pressurePa:'压力 Pa',requiredPressurePa:'所需压力 Pa',roomId:'房间编号',sourceNodeId:'源节点',temperatureC:'温度 °C',indoorTemperatureC:'室内温度 °C',source:'来源',unit:'单位',value:'值',start:'开始时间',end:'结束时间',floorAreaM2:'建筑面积 m²',sourcePressurePa:'源压力 Pa',densityKgM3:'密度 kg/m³',installedRealPowerW:'设备有功输入 W',currentA:'电流 A'};
const statusNames={calculated:'已计算',prepared:'已建模 / 已准备',imported:'已校验导入',blocked:'待补输入 / 上游阻断',stale:'模型版本待重绑',disabled:'未启用','requires-correction':'需要修正','awaiting-external':'待外部计算'};
const e=escapeHTML;
function leaves(value,path=[],out=[]){if(out.length>=120)return out;if(value!==null&&typeof value==='object'){if(path.at(-1)==='project'||path.at(-1)==='model'&&Object.keys(value).length>12)return out;for(const [key,v] of Object.entries(value))leaves(v,[...path,key],out);}else out.push({path,value});return out;}
function formatValue(value){return typeof value==='object'?JSON.stringify(value):String(value??'');}
function taskResultDetails(task){
 const value={inputSHA256:task.inputSHA256,resultSHA256:task.resultSHA256,result:task.result},compact=JSON.stringify(value);
 return compact.length<=1024*1024?'<pre>'+e(json(value))+'</pre>':'<p>完整结果较大，包含全部时段和计算记录。请下载完整 JSON；交付包同时保留全量结果、CSV 与计算书。</p><p>成果 SHA-256：'+e(task.resultSHA256)+'</p><button class="button secondary" data-download-task-result="'+e(task.id)+'">下载完整计算结果</button>';
}
function tableHTML(table,max=40){return '<div class="production-table-scroll"><table><thead><tr>'+table.columns.map(c=>'<th>'+e(c.label)+(c.unit?' / '+e(c.unit):'')+'</th>').join('')+'</tr></thead><tbody>'+table.rows.slice(0,max).map(r=>'<tr>'+table.columns.map(c=>'<td>'+e(formatValue(r[c.key]))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+(table.rows.length>max?'<p class="field-help">页面预览前 '+max+' 行，交付包包含全部 '+table.rows.length+' 行。</p>':'');}
function download(name,content,mime='application/json'){const url=URL.createObjectURL(new Blob([content],{type:mime})),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000);}
function launch(){
 const $=id=>document.getElementById(id);let controller,cloud=null,structural=null,plate=null,storePromise=null,lastGeneration=-1,toolFilter='all',invalidWarning=false,projectStore=null,savedGeneration=0,latestModel=null,pendingMigration=null,saveOperation=null,projectExportPending=false,currentTaskPending=false;
 let drainagePreview=null, drainageBusy=false, wholeBuilding=null, finishBatch=null;
 const impactButton=document.createElement('button'),impactSummary=document.createElement('pre');
 impactButton.type='button';impactButton.id='production-impact-preview';impactButton.className='button secondary';impactButton.textContent='预览模型变更影响';
 impactSummary.id='production-impact-summary';impactSummary.className='production-code';impactSummary.setAttribute('role','status');impactSummary.hidden=true;
 const impactPanel=document.createElement('section'),impactDetails=document.createElement('details'),caption=document.createElement('summary');
 impactPanel.className='production-impact';impactPanel.setAttribute('aria-labelledby','impact-title');impactPanel.hidden=impactDetails.hidden=true;
 caption.textContent='查看模型来源与全部任务状态';impactDetails.append(caption,impactSummary);
 $('production-rebind').before(impactButton);$('production-rebind').parentElement.after(impactPanel,impactDetails);
 let impactEpoch=0;const clearImpact=()=>{impactEpoch++;impactDetails.open=false;impactDetails.hidden=impactPanel.hidden=impactSummary.hidden=true;impactSummary.textContent='';impactPanel.replaceChildren();};
 const deliveryReview=mountDeliveryReview(document,download);
 const mappedPanel=document.createElement('details');mappedPanel.id='production-mapped-pipe-stage';
 mappedPanel.innerHTML='<summary>附入同版冷冻水或排水管段计量与预算（可选）</summary><p>选择专业计算已生成的映射管段复算请求 JSON，包含实际专业输入、回执及明确报价。随当前项目交付复算；未报价或未映射范围不补零，不是全网预算或签审。排水请求可纳入当前生产任务，保留历史校审及缺参、错版拒收。排水交付请求可选 nativeMepBudget（raw 和 receipt；coverageVersion: 1 可附全部原生机电对象覆盖及缺项），复算并归集原生机电量价，不再叠加映射管段小计；该附件只用于交付预览及导出。</p><label>管段复算请求 JSON <input id="production-mapped-pipe-request" type="file" accept=".json,application/json"></label><button type="button" class="button secondary" id="production-mapped-pipe-preview">复算并核对映射管段与报价</button><label>生产任务 ID <input id="production-mapped-pipe-task-id" value="mapped-pipe-review"></label><button type="button" class="button secondary" id="production-mapped-pipe-adopt">纳入当前生产任务</button><button type="button" class="button secondary" id="production-mapped-pipe-task-request">下载当前任务同版交付请求</button><pre id="production-mapped-pipe-preview-result" class="production-code" role="status"></pre>';
 $('production-files').before(mappedPanel);const mappedPipeFile=$('production-mapped-pipe-request');let mappedPipeEpoch=0,mappedPreviewTurn=0;
 const clearMappedPreview=()=>{mappedPreviewTurn++;$('production-mapped-pipe-preview-result').textContent='';};
 const invalidateMappedPipe=()=>{mappedPipeEpoch++;clearMappedPreview();deliveryReview.invalidateExport();$('production-files').replaceChildren();};
 $('production-mapped-pipe-preview').onclick=async()=>{
  clearMappedPreview();const turn=mappedPreviewTurn,epoch=mappedPipeEpoch,state=controller.state(),file=mappedPipeFile.files[0],selection=readPlatformProjectContext();
  const current=()=>turn===mappedPreviewTurn&&epoch===mappedPipeEpoch&&state.generation===controller.state().generation&&controller.state().canExport&&file===mappedPipeFile.files[0]&&selection.projectId===readPlatformProjectContext().projectId&&selection.buildingDocumentId===readPlatformProjectContext().buildingDocumentId;
  try{
   if(!selection.projectId)throw new Error('请选择当前工程后复算。');
   const result=await previewMappedPipeStage(file,state);if(!current())return;
   const b=result.binding,lines=result.lines.map(r=>r.objectId+' / '+r.systemId+'：'+(r.quantityM??'待补')+' m；单价 '+(r.unitRate??'未报价')+'；金额 '+(r.amount??'未知')+' '+b.currency+'；'+r.status);
   $('production-mapped-pipe-preview-result').textContent=['本次实际复算（当前已执行工作区，非正式接收或签审）','已映射 '+b.mappedCount+' 段；未计价 '+b.unpricedCount+' 段；已知小计 '+(b.knownCost??'未知')+' '+b.currency+'；完整管网总价未知','请求 SHA-256：'+b.requestSHA256,...(b.nativeMepBudget?['原生机电候选清单 '+b.nativeMepBudget.rowCount+' 项；未计价 '+b.nativeMepBudget.unpricedCount+' 项；映射管段去重 '+b.nativeMepBudget.mappedReconciledCount+' 段；阻断 '+b.nativeMepBudget.blockedMappedCount+' 段；已知小计 '+(b.nativeMepBudget.knownSubtotal??'未知')+' '+b.nativeMepBudget.currency+'（已含映射管段，不重复相加；整栋预算未知）']:[]),...(b.nativeMepBudget?.coverage?['原生对象覆盖 '+b.nativeMepBudget.coverage.inventoryCount+' 项；计价 '+b.nativeMepBudget.coverage.pricedCount+'，缺价 '+b.nativeMepBudget.coverage.unpricedCount+'，未纳入预算 '+b.nativeMepBudget.coverage.omittedCount+'；交付包保留逐对象缺项 CSV/JSON']:[]),...lines].join('\n');
  }catch(err){if(current())$('production-mapped-pipe-preview-result').textContent=err.message??String(err);}
 };
 $('production-mapped-pipe-adopt').onclick=async()=>{
  const file=mappedPipeFile.files[0],taskId=$('production-mapped-pipe-task-id').value.trim(),selection=readPlatformProjectContext(),epoch=mappedPipeEpoch;
  const assertCurrent=()=>{const now=readPlatformProjectContext();if(!selection.projectId||now.projectId!==selection.projectId||now.buildingDocumentId!==selection.buildingDocumentId||epoch!==mappedPipeEpoch||file!==mappedPipeFile.files[0])throw new Error('当前工程或文件已变化。');};
  try{const result=await prepareMappedPipeProductionTask(file,controller,{taskId,assertCurrent,confirmReplace:async()=>globalThis.confirm('替换该管段任务条件并保留历史校审？')});if(!result.discarded){renderAll();notice('已纳入任务 '+result.taskId+'，请运行并重新送审。');}}catch(err){error(err.message??String(err));}
 };
 $('production-mapped-pipe-task-request').onclick=async()=>{
  const state=controller.state(),taskId=$('production-mapped-pipe-task-id').value.trim(),selection=readPlatformProjectContext();
  try{const request=await mappedPipeRequestFromTask(state,taskId),now=readPlatformProjectContext();if(!selection.projectId||selection.projectId!==now.projectId||selection.buildingDocumentId!==now.buildingDocumentId||controller.state().generation!==state.generation||!controller.state().canExport)throw new Error('当前工程或任务已变化。');download('TensorArchitect-mapped-pipe-task-request.json',json(request));notice('已下载当前任务绑定的同版交付请求；重新选择此文件进行复算和交付。');}catch(err){error(err.message??String(err));}
 };
 mappedPipeFile.addEventListener('change',invalidateMappedPipe);
 document.addEventListener('tensorarchitect:project-context',()=>{mappedPipeFile.value='';invalidateMappedPipe();});
 const footingPanel=document.createElement('details');footingPanel.id='production-footing-stage';
 footingPanel.innerHTML='<summary>附入同版墙板及基础钢筋候选（可选）</summary><p>选择绑定当前工作区、明确分析组合及材料来源的基础复算请求 JSON。可选 surfaceReference 绑定同一模型和组合，联合墙板及基础候选；按现有 300 项命令分批生成单独 IFC，未采纳、未计价或签审。</p><label>结构候选复算请求 JSON <input id="production-footing-request" type="file" accept=".json,application/json"></label>';
 $('production-files').before(footingPanel);const footingFileInput=$('production-footing-request');let footingEpoch=0;
 const invalidateFooting=()=>{footingEpoch++;deliveryReview.invalidateExport();$('production-files').replaceChildren();};
 footingFileInput.addEventListener('change',invalidateFooting);
 document.addEventListener('tensorarchitect:project-context',()=>{footingFileInput.value='';invalidateFooting();});
 const slabPanel=document.createElement('details');slabPanel.id='production-slab-crossing-stage';
 slabPanel.innerHTML='<summary>附入同版穿板洞口协调图与楼板净量（可选）</summary><p>选择当前工程、工作区摘要绑定的穿板请求 JSON，含明确管段、宿主板、保温及净空来源、币种及可选报价。仅复算选定穿板对和宿主几何净量，不自动开洞、签审或代替全专业预算。</p><label>穿板复算请求 JSON <input id="production-slab-crossing-request" type="file" accept=".json,application/json"></label>';
 $('production-files').before(slabPanel);const slabFileInput=$('production-slab-crossing-request');let slabEpoch=0;
 const invalidateSlab=()=>{slabEpoch++;deliveryReview.invalidateExport();$('production-files').replaceChildren();};
 slabFileInput.addEventListener('change',invalidateSlab);
 document.addEventListener('tensorarchitect:project-context',()=>{slabFileInput.value='';invalidateSlab();});
 const slabForm=document.createElement('div');slabPanel.append(slabForm);
 slabForm.innerHTML='<p><label><input type="checkbox" id="slab-form-use"> 使用当前工作台表单（多穿板对）</label></p><label>管段 <select id="slab-form-pipeId"></select></label><label>宿主楼板 <select id="slab-form-slabId"></select></label>'+[['geometrySource','几何依据'],['insulationM','保温厚度 m'],['insulationSource','保温依据'],['radialAllowanceM','径向净空 m'],['allowanceSource','净空依据'],['currency','币种（例如 CNY）'],['unitRate','可选楼板单价 / m³'],['priceSource','报价依据'],['priceDate','报价日期 YYYY-MM-DD']].map(([id,label])=>'<label>'+label+' <input id="slab-form-'+id+'"></label>').join('')+'<button type="button" class="button secondary" id="slab-form-prepare">核对并加入/更新所选穿板对</button><button type="button" class="button secondary" id="slab-form-clear">清空穿板列表</button><p id="slab-form-status" role="status"></p><ul id="slab-form-pairs"></ul>';
 const slabFields=['pipeId','slabId','geometrySource','insulationM','insulationSource','radialAllowanceM','allowanceSource','currency','unitRate','priceSource','priceDate'];let preparedSlab,slabFormEntries=[],slabFormModel='',slabFormGeneration=-1;
 const resetSlabForm=()=>{preparedSlab=undefined;$('slab-form-status').textContent='请核对并绑定当前版本；未提交的编辑不能导出。';invalidateSlab();};
 const clearSlabForm=()=>{slabFormEntries=[];for(const id of slabFields)$('slab-form-'+id).value='';$('slab-form-pairs').replaceChildren();resetSlabForm();};
 $('slab-form-clear').onclick=clearSlabForm;
 slabFileInput.addEventListener('change',clearSlabForm);
 slabForm.addEventListener('input',resetSlabForm);slabForm.addEventListener('change',resetSlabForm);
 document.addEventListener('tensorarchitect:project-context',()=>{slabFormModel='';slabFormGeneration=-1;clearSlabForm();});
 const renderSlabForm=s=>{if(slabFormGeneration===s.generation)return;slabFormGeneration=s.generation;clearSlabForm();const p=s.workspace.project,model=JSON.stringify(p??null);if(model===slabFormModel)return;slabFormModel=model;
  for(const [field,category] of [['pipeId','pipe'],['slabId','slab']]){const select=$('slab-form-'+field);select.replaceChildren();const first=document.createElement('option');first.value='';first.textContent='请选择';select.append(first);for(const o of p?.bim?.elements??[]){if(o.category!==category||o.phase==='demolished')continue;const opt=document.createElement('option');opt.value=o.id;opt.textContent=o.name+' / '+o.id+' / '+o.levelId;select.append(opt);}}
 };
 const showSlabBatch=(entries,request,preflight)=>{
  slabFormEntries=entries;preparedSlab=request;const list=$('slab-form-pairs');list.replaceChildren();
  for(const check of preflight?.checks??[]){const row=document.createElement('li'),margin=check.bestInstallationMarginM;row.textContent=check.pipeId+' / '+check.slabId+'：'+check.status+'；'+(margin===null?'无已建洞口':'安装净空余量 '+(margin*1000).toFixed(3)+' mm');
   const remove=document.createElement('button');remove.type='button';remove.className='button secondary';remove.textContent='移除此穿板对';remove.onclick=()=>changeSlabBatch({pipeId:check.pipeId,slabId:check.slabId});row.append(remove);list.append(row);}
  $('slab-form-status').textContent=request?'已绑定当前工作区与模型；'+request.crossings.length+' 对，'+request.rates.length+' 个宿主有明确报价。'+(preflight.scopeClear?'所选穿板几何净空通过。':'存在须复核的穿板对。')+'缺价保持未知，仅为几何预检，不是结构或施工批准；交付时实际复算。':'已移除最后一个穿板对；请重新选择，或关闭可选穿板表单。';
  for(const id of slabFields)$('slab-form-'+id).value='';
 };
 const changeSlabBatch=async removal=>{try{
  resetSlabForm();const state=controller.state(),turn=slabEpoch,selection=readPlatformProjectContext();if(!selection.projectId||!$('slab-form-use').checked||slabFileInput.files[0])throw new Error('请选择当前工程、启用表单并移除外部请求文件');
  let outcome;
  if(removal)outcome=await removeSlabStageBatchPair(state,slabFormEntries,removal.pipeId,removal.slabId);
  else{const fields=Object.fromEntries(slabFields.map(id=>[id,$('slab-form-'+id).value])),entries=slabFormEntries.filter(e=>e.pipeId!==fields.pipeId||e.slabId!==fields.slabId).concat(fields);outcome={entries,...await previewSlabStageBatchForm(state,entries)};}
  if(turn!==slabEpoch||controller.state().generation!==state.generation||readPlatformProjectContext().projectId!==selection.projectId)throw new Error('准备期间条件或项目已变化');
  showSlabBatch(outcome.entries,outcome.request,outcome.preflight);
 }catch(err){$('slab-form-status').textContent=err.message??String(err);}};
 $('slab-form-prepare').onclick=()=>changeSlabBatch(null);
 const roomRequestFile=$('production-room-request'),roomTarget=$('production-room-u-target'),roomEditorStatus=$('production-room-u-status'),roomReplace=$('production-room-replace');let roomRequestEpoch=0,editedRoomRequest,roomTargets=[],roomPreviewTurn=0;
 const clearRoomPreview=()=>{roomPreviewTurn++;$('production-room-preview-result').textContent='';};
 const invalidateRoom=()=>{roomRequestEpoch++;clearRoomPreview();deliveryReview.invalidateExport();$('production-files').replaceChildren();};
 const clearRoomFields=()=>{$('production-room-u-value').value='';$('production-room-u-source').value='';$('production-room-u-confirm').checked=false;};
 const refreshRoomTargets=()=>{roomTargets=editedRoomRequest?roomConditionTargets(editedRoomRequest,{includeConfirmed:roomReplace.checked}):[];roomTarget.replaceChildren();clearRoomFields();for(const [i,target] of roomTargets.entries()){const option=document.createElement('option');option.value=String(i);option.textContent=target.spaceId+' / '+target.objectId+' / '+target.label+(target.replaceExisting?'（当前 '+target.expectedValue+'）':'（待补）');roomTarget.append(option);}$('production-room-u-apply').disabled=!roomTargets.length;};
 const resetRoom=()=>{roomReplace.checked=false;editedRoomRequest=undefined;roomTargets=[];roomTarget.replaceChildren();clearRoomFields();$('production-room-u-apply').disabled=true;$('production-room-request-save').disabled=true;$('production-room-preview').disabled=true;roomEditorStatus.textContent='';invalidateRoom();};
 roomRequestFile.addEventListener('change',resetRoom);
 roomReplace.addEventListener('change',()=>{roomRequestEpoch++;refreshRoomTargets();});
 roomTarget.addEventListener('change',()=>{clearRoomFields();roomRequestEpoch++;});
 for(const id of ['production-room-u-value','production-room-u-source','production-room-u-confirm'])$(id).addEventListener('input',()=>{roomRequestEpoch++;});
 document.addEventListener('tensorarchitect:project-context',()=>{roomRequestFile.value='';resetRoom();});
 $('production-room-u-load').onclick=async()=>{try{
  const file=roomRequestFile.files[0],epoch=roomRequestEpoch,state=controller.state();if(!file)throw new Error('请先选择同版条件文件。');
  const request=await readRoomCoordinationExportRequest(file,state);
  if(epoch!==roomRequestEpoch||state.generation!==controller.state().generation)throw new Error('输入已变化，请重新载入。');
  editedRoomRequest=request;refreshRoomTargets();
  $('production-room-u-apply').disabled=!roomTargets.length;$('production-room-request-save').disabled=false;$('production-room-preview').disabled=false;roomEditorStatus.textContent='已载入 '+roomTargets.length+' 项可选专业条件；仅应用明确条件，不修改 BIM。';invalidateRoom();
 }catch(err){roomEditorStatus.textContent=err.message??String(err);}};
 $('production-room-u-apply').onclick=async()=>{try{
  const target=roomTargets[Number(roomTarget.value)],state=controller.state(),epoch=roomRequestEpoch;if(!target||!editedRoomRequest)throw new Error('请先载入条件并选择构件。');
  const raw=$('production-room-u-value').value.trim(),source=$('production-room-u-source').value,confirmed=$('production-room-u-confirm').checked;
  if(!raw)throw new Error('请输入所选条件的数值。');
  const candidate=fillRoomCondition(editedRoomRequest,{...target,value:Number(raw),source,confirmed});
  await readRoomCoordinationExportRequest(new File([JSON.stringify(candidate)],'room-request.json'),state);
  if(epoch!==roomRequestEpoch||state.generation!==controller.state().generation)throw new Error('输入已变化，请重新载入。');
  editedRoomRequest=candidate;invalidateRoom();refreshRoomTargets();
  $('production-room-u-apply').disabled=!roomTarget.options.length;roomEditorStatus.textContent='已应用 '+target.spaceId+' / '+target.objectId+' 的条件；生成交付包时实际复算，原文件不变。';
 }catch(err){roomEditorStatus.textContent=err.message??String(err);}};
 $('production-room-request-save').onclick=async()=>{try{
  const state=controller.state(),epoch=roomRequestEpoch,request=editedRoomRequest;
  if(!request)throw new Error('请先载入同版房间条件。');
  const saved=await serializeRoomCoordinationRequest(request,state);
  if(epoch!==roomRequestEpoch||state.generation!==controller.state().generation||request!==editedRoomRequest)throw new Error('条件或任务已变化，未下载旧文件。');
  download('TensorArchitect-room-request.json',saved.text);
  roomEditorStatus.textContent='已下载已应用的条件 JSON；原文件不变。重新载入时仍校验工作区、模型和门窗表任务。SHA-256：'+saved.requestSHA256;
 }catch(err){roomEditorStatus.textContent=err.message??String(err);}};
 $('production-room-preview').onclick=async()=>{
  clearRoomPreview();const turn=roomPreviewTurn,state=controller.state(),epoch=roomRequestEpoch,request=editedRoomRequest;
  const current=()=>turn===roomPreviewTurn&&epoch===roomRequestEpoch&&state.generation===controller.state().generation&&request===editedRoomRequest;
  try{
   if(!request)throw new Error('请先载入同版房间条件。');
   const result=await previewRoomCoordination(request,state);if(!current())return;
   const lines=result.binding.rooms.map(r=>r.spaceId+' / '+r.levelId+'：显热 '+(r.sensibleW??'待补')+' W；送风 '+(r.requiredFlowM3S??'待补')+' m³/s；问题 '+r.mechanicalIssueCount+' 项');
   for(const room of result.issues)for(const issue of room.issues)lines.push(room.spaceId+' / '+[issue.owner,issue.objectId,issue.field,issue.code].filter(Boolean).join(' / '));
   $('production-room-preview-result').textContent=['本次实际复算（当前已执行工作区，非交付收件或签审）','条件 SHA-256：'+result.binding.requestSHA256,...lines].join('\n');
  }catch(err){if(current())$('production-room-preview-result').textContent=err.message??String(err);}
 };
 const contextPromise=import('./core/project/browser-context.js');
 const notice=message=>{$('production-notice').textContent=message;$('production-notice').hidden=!message;};
 const error=message=>{$('production-error').textContent=message;$('production-error').hidden=!message;};
 const guarded=fn=>async(...args)=>{error('');try{return await fn(...args);}catch(err){error(err.message??String(err));}};
 function renderMeta(s){
  $('production-name').textContent=s.workspace.name;$('production-count').textContent=s.workspace.tasks.length+' 项';$('production-missing').textContent=s.workspace.parameters.filter(p=>p.status==='missing').length+' 项';
  $('production-state').textContent=s.busy?'正在运行':s.report?'已执行 '+s.report.summary.executedCount+' 项':'输入已更新，待运行';$('production-synthetic').hidden=!s.synthetic;
  $('production-model').textContent=s.workspace.project?s.workspace.project.name+' · 模型版次 '+s.workspace.project.revision+' · 工作区版次 '+s.workspace.revision:'尚未关联 BIM，可先运行独立专业计算。';
  if(latestModel&&(!s.workspace.project||buildingProjectKey(latestModel.project)!==buildingProjectKey(s.workspace.project)))$('production-model').textContent+=' · 当前项目模型已有其他版本；查看来源后，可点“重新绑定当前模型”接续并使旧成果失效。';
  $('production-rebind').disabled=!s.workspace.project&&!latestModel;impactButton.disabled=currentTaskPending||projectExportPending||!s.workspace.project||s.invalidCount>0||s.busy||s.exporting;$('production-run').disabled=s.busy||s.exporting||projectExportPending||currentTaskPending||s.invalidCount>0;$('production-run').textContent=s.busy?'运行中…':'运行当前设计';
  $('production-export').disabled=!s.canExport||projectExportPending||currentTaskPending;$('production-export').textContent=s.exporting||projectExportPending?'正在生成并核对基线…':'生成 CAD / BIM 交付包';$('production-report').disabled=!s.report;
  renderSlabForm(s);
  $('production-mapped-pipe-preview').disabled=!s.canExport||projectExportPending||currentTaskPending;
  $('production-mapped-pipe-adopt').disabled=$('production-mapped-pipe-task-request').disabled=$('production-mapped-pipe-preview').disabled;
  if(!s.report)clearMappedPreview();
  if(lastGeneration!==s.generation){clearImpact();clearRoomPreview();clearMappedPreview();deliveryReview.invalidateExport();$('production-files').replaceChildren();lastGeneration=s.generation;}
  if(s.invalidCount){error('有 '+s.invalidCount+' 处 JSON 编辑无效；修改后再运行，旧成果已撤销。');invalidWarning=true;}else if(invalidWarning){error('');invalidWarning=false;}
  for(const t of s.workspace.tasks){const label=document.querySelector('[data-task-status="'+CSS.escape(t.id)+'"]');if(label){const r=s.report?.tasks.find(x=>x.id===t.id);label.textContent=r?statusNames[r.status]??r.status:'尚未运行';}}
  renderResults(s);renderCloud();renderStructural();renderPlate();renderDrainage(s);wholeBuilding?.render(s,projectExportPending);finishBatch?.render(s);
 }
 function renderStructural(){
  if(!structural||!$('production-structure-preview-result'))return;
  const s=structural.state(),c=controller.state(),host=$('production-structure-preview-result');
  host.dataset.structureState=s.busy?'working':s.phase;host.dataset.structureMode=s.mode;host.innerHTML=structuralWorkflowPreviewHTML(s);
  $('production-structure-preview').disabled=s.busy||c.busy||c.exporting||projectExportPending||c.invalidCount>0;
  $('production-structure-conditions').disabled=!s.preview?.canApply||s.stale||s.busy||s.phase==='error'||c.busy||c.exporting||projectExportPending;
  $('production-structure-download').disabled=!s.preview?.canApply||s.stale||s.busy||s.phase==='error';
  $('production-structure-apply').disabled=!s.canApply||projectExportPending;
  $('production-structure-apply').textContent=s.mode==='update'?'更新本次结构条件':s.mode==='conflict'?'请先核对已有结构链':'建立当前项目结构任务';
  $('production-structure-status').textContent=s.busy?'正在读取并核对当前项目模型与条件…':s.error?s.error:s.stale?'预览后输入已改变，请重新预览；当前工作保持原样。':s.phase==='applied'?'结构任务和条件已进入当前工作区。可运行检查结果，再保存当前项目。':s.preview?s.mode==='update'?'本范围已有结构链。可载入工程条件更新参数，或在下方统一参数区继续编辑。':'预览已就绪；可载入明确条件，或先建立待补任务。':'先预览当前模型，再载入有来源的条件，或先建立待补任务。';
 }
 function renderPlate(){
  if(!plate||!$('production-plate-result'))return;
  const s=plate.state(),c=controller.state(),select=$('production-plate-object'),source=$('production-plate-source');
  $('production-plate-result').innerHTML=plateWorkflowPreviewHTML(s);
  $('production-plate-preview').disabled=s.busy||c.busy||c.exporting||projectExportPending||c.invalidCount>0;
  $('production-plate-status').textContent=s.busy?'正在核对当前模型…':s.error?s.error:s.stale?'输入已改变，请重新预览。':s.phase==='applied'?'已加入待补板任务；在下方填写实际条件后计算并保存。':s.source?'已读取 '+s.candidates.length+' 个几何候选，须明确选择对象及来源。':'尚未预览';
  const selected=select.value;
  const signature=JSON.stringify([s.source?.modelSHA256??null,s.candidates.map(x=>[x.objectId,x.name])]);
  if(select.dataset.signature!==signature){
    select.replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent='请选择板对象';select.append(empty);
    for(const v of s.candidates){const option=document.createElement('option');option.value=v.objectId;option.textContent=v.name+' · '+v.objectId;select.append(option);}
    if(s.candidates.some(v=>v.objectId===selected))select.value=selected;
    select.dataset.signature=signature;source.value='';
  }
  const disabled=!s.canApply||projectExportPending;
  select.disabled=disabled;source.disabled=disabled;
  $('production-plate-apply').disabled=disabled||!select.value||!source.value.trim();
 }
 function renderDrainage(state) {
  const select=$('production-drainage-object'), apply=$('production-drainage-apply');
  const locked=drainageBusy||state.busy||state.exporting||projectExportPending||state.invalidCount>0;
  const current=drainagePreview&&controller.canReplace(drainagePreview.ticket);
  const selected=current&&drainagePreview.candidates.find(c=>c.objectId===select.value);
  $('production-drainage-preview').disabled=locked;
  select.disabled=locked||!current||!drainagePreview.candidates.length;
  $('production-drainage-geometry').textContent=drainageCandidateText(selected);
  $('production-drainage-confirm-label').hidden=selected?.mode!=='update';
  $('production-drainage-confirm').disabled=locked||selected?.mode!=='update';
  apply.disabled=locked||!selected||selected.mode==='conflict'||selected.mode==='update'&&!$('production-drainage-confirm').checked;
  apply.textContent=selected?.mode==='update'?'绑定新版管段':selected?.mode==='current'?'查看已有排水任务':'建立排水任务';
  if(drainagePreview&&!current)$('production-drainage-status').textContent='工作区已改变，请重新读取当前管段。';
 }
 function horizontalRoomPicker(){
  const project=controller.state().workspace.project;
  if(!project)return '';
  const choices=currentHorizontalFinishRoomChoices(project).map(room=>
   '<option value="'+e(room.id)+'">'+e(room.name)+' · '+e(room.levelId)+' · '+e(room.id)+(room.geometryMode?' · 多边形候选':' · 矩形候选')+'</option>');
  if(!choices.length)return '<p>当前模型没有可选的完成面房间。</p>';
  return '<label class="field"><span>楼地面与吊顶算量房间</span><select id="finish-room-choice"><option value="">请选择房间</option>'+choices.join('')+
   '</select></label><button class="button secondary" data-room-finish>按当前模型建立或更新算量</button>';
 }
 function renderTools(){const tools=engine.listProductionTools().filter(t=>toolFilter==='all'||t.discipline===toolFilter);$('production-tools').innerHTML=tools.map(t=>'<article class="production-tool"><h3>'+e(t.name)+'</h3><p>'+e(t.description)+'</p><div class="action-row"><button class="button secondary" data-add-tool="'+e(t.id)+'">添加任务</button><button class="button secondary" data-example-tool="'+e(t.id)+'">算例</button></div>'+ (t.id==='interiors.finishes'?horizontalRoomPicker():'')+'</article>').join('');}
 function inputForm(task){if(task.toolId===MIXED_MAINTENANCE_TOOL)return '<p>填写当前版房间完成面、路线、末端与设备选择、检修盒和障碍物的完整输入 JSON。模型由当前工作区绑定；输入摘要和修订须与当前模型一致。保存输入时同步明确引用，不自动确认旧参数。可显式设置 includeOrthographicViews 为 true，在交付包中生成所选矩形管线的三向 1:1 mm 检修参考 DXF；不代表检修通道批准。</p>';if(task.toolId==='interiors.finishes'&&Object.hasOwn(task.input,'horizontalFinish')){
  return '<p>请在完整输入 JSON 填写币种、净高目标及来源，并分别填写楼地面和吊顶的标高偏移（m）、测量与做法来源。'+(task.input.horizontalFinish?.geometryMode==='authored-polygon'?'多边形扣除区 exclusions 沿建筑 XY 轴，从房间实际外环最小 x/y 起算（m）；模型内洞由求解器单独扣除，不得重复登记。可选材料构造 materialLayers 和墙面 wallFinish 须使用当前版本及显式来源。':'exclusions 使用房间局部米坐标。')+' 每项填写 id、x、y、width、depth、source，无扣除时填 []。单价 rate 填写 value、source、region、date（年-月-日），待询价时保留 null。</p>';
 }if(task.toolId===GRAVITY_DRAINAGE_TOOL)return drainageInputForm(task);const descriptor=engine.listProductionTools().find(t=>t.id===task.toolId);return '<div class="production-form">'+leaves(task.input).filter(v=>!(hasCalculationSource(task)&&v.path.length===2&&v.path[0]==='basis'&&v.path[1]==='source')&&v.path[0]!=='project'&&v.path[0]!=='units'&&!['format','schemaVersion'].includes(v.path[0])).map(v=>{
  const sample=readPath(descriptor.inputExample??{},v.path).value,kind=typeof(v.value??sample),path=v.path.join('.'),label=v.path.map(k=>names[k]??k).join(' / '),attrs=' data-input-task="'+e(task.id)+'" data-input-path="'+e(JSON.stringify(v.path))+'" data-input-kind="'+e(kind)+'"';
  if(kind==='boolean')return '<label>'+e(label)+'<select'+attrs+'><option value=""'+(v.value===null?' selected':'')+'>待填写</option><option value="true"'+(v.value===true?' selected':'')+'>是 / true</option><option value="false"'+(v.value===false?' selected':'')+'>否 / false</option></select></label>';
  if(v.value===null&&typeof sample==='object')return '';
  return '<label title="'+e(path)+'">'+e(label)+'<input'+attrs+' type="'+(kind==='number'?'number':'text')+'"'+(kind==='number'?' step="any"':'')+' value="'+e(v.value??'')+'" placeholder="待填写"></label>';
 }).join('')+'</div><p class="production-form-note">表单展示前 120 个标量字段；增删房间、构件与系统行，使用下方完整输入编辑区。</p>';}
 function calculationSource(t){
  if(!hasCalculationSource(t))return '';
  const id=e(t.id),path=e(JSON.stringify(['basis','source']));
  return '<div class="production-basis"><label class="field"><span>计算依据来源</span><input data-input-task="'+id+'" data-input-path="'+path+'" data-input-kind="string" value="'+e(t.input.basis.source??'')+'" placeholder="填写计算所用的资料及版次"></label>'+
   '<button type="button" class="button secondary" data-copy-basis="'+id+'">沿用任务来源</button></div><small>计算使用此栏。两项依据一致时可手动沿用，已有内容不会被覆盖。</small>';
 }
 function renderTasks(){const s=controller.state();$('production-tasks').innerHTML=s.workspace.tasks.length?s.workspace.tasks.map(t=>{
  const inputKey='task:'+t.id+':input',bindKey='task:'+t.id+':bindings';
  return '<article class="production-task" data-task="'+e(t.id)+'"><div class="production-task-head"><div><h3>'+e(t.title)+'</h3><small>'+e(t.id)+' · '+e(t.toolId)+'</small><span class="production-badge" data-task-status="'+e(t.id)+'">尚未运行</span></div><div class="production-task-actions"><label><input type="checkbox" data-enable-task="'+e(t.id)+'"'+(t.enabled?' checked':'')+'> 启用</label>'+(modelLinkedTask(t)?'<button class="button secondary" data-rebind-task="'+e(t.id)+'" title="核对本任务对象、输入依据后接续当前模型，其他任务保留原绑定">重绑本任务</button>':'')+'<button class="button secondary" data-remove-task="'+e(t.id)+'">移除</button></div></div><label class="field"><span>'+(hasCalculationSource(t)?'任务来源（记录用）':'输入来源')+'</span><input data-basis-task="'+e(t.id)+'" value="'+e(t.basis.source)+'" placeholder="资料版本或暂定依据"></label>'+calculationSource(t)+'<details><summary>参数表单</summary>'+inputForm(t)+'</details><details><summary>完整计算输入 JSON</summary><textarea class="production-code" rows="12" data-task-json="'+e(t.id)+'" data-task-field="input">'+e(s.editTexts[inputKey]?.raw??json(t.input))+'</textarea></details><details><summary>前置依赖与输入绑定</summary><label class="field"><span>前置任务 ID，以逗号分隔</span><input data-dependencies-task="'+e(t.id)+'" value="'+e(t.dependsOn.join(','))+'"></label><p class="field-help">参数绑定例：targetPath ["flowM3S"]，source {"kind":"parameter","id":"design-flow"}，targetUnit "m³/s"。上游结果绑定须有已实现的单位映射。需要换算时显式填写 conversion，例如 W-to-kW；平台记录来源值、换算系数和成果摘要。</p><textarea class="production-code" rows="5" data-task-json="'+e(t.id)+'" data-task-field="bindings">'+e(s.editTexts[bindKey]?.raw??json(t.bindings))+'</textarea></details></article>';
 }).join(''):'<p class="production-empty">从左侧添加专业任务，或显式载入合成算例。</p>';renderMeta(controller.state());}
 function renderParameters(){const s=controller.state();$('production-parameters').innerHTML=s.workspace.parameters.length?s.workspace.parameters.map(p=>'<div class="production-parameter"><h3>'+e(p.label)+' <small>'+e(p.id)+'</small></h3><div class="production-form"><label>参数值 / '+e(p.unit)+'<input data-param="'+e(p.id)+'" data-param-field="value" value="'+e(p.value===null?'':formatValue(p.value))+'" placeholder="留空为待补"></label><label>状态<select data-param="'+e(p.id)+'" data-param-field="status">'+[['missing','待补'],['provisional','暂定'],['confirmed','已有确认记录']].map(([v,n])=>'<option value="'+v+'"'+(p.status===v?' selected':'')+'>'+n+'</option>').join('')+'</select></label><label>来源<input data-param="'+e(p.id)+'" data-param-field="source" value="'+e(p.source)+'"></label><label>确认记录人<input data-param="'+e(p.id)+'" data-param-field="confirmedBy" value="'+e(p.confirmedBy)+'"></label></div></div>').join(''):'<p class="muted">尚未登记统一参数。名称、类型、单位及专业可在 JSON 中编辑。</p>';$('production-parameters-json').value=s.editTexts.parameters?.raw??json(s.workspace.parameters);}
 function renderResults(s){
  if(!s.report){$('production-results').innerHTML='<p class="muted">当前输入尚无有效执行结果。</p>';$('production-coverage').replaceChildren();$('production-issues').innerHTML='<p class="muted">运行后集中显示待补与复核事项。</p>';return;}
  $('production-results').innerHTML=s.report.tasks.map(t=>'<article class="production-result"><h3>'+e(t.title)+' <span class="production-badge '+(['blocked','stale','requires-correction'].includes(t.status)?'bad':'')+'">'+e(statusNames[t.status]??t.status)+'</span></h3><p>'+e(t.error?.message??'输入依据：'+t.basis.status+' · 项目关联：'+t.association)+'</p>'+(t.result?(t.result.results?.generatedProject&&t.status==='calculated'?'<p><button class="button secondary" data-download-generated-model="'+e(t.id)+'">下载含钢筋的 BIM</button></p>':'')+(t.result.tables??[]).map(tab=>'<details><summary>'+e(tab.title)+' · '+tab.rows.length+' 行</summary>'+tableHTML(tab)+'</details>').join('')+'<details><summary>完整结果与成果摘要</summary>'+taskResultDetails(t)+'</details>':'')+'</article>').join('');
  $('production-coverage').innerHTML=s.report.coverage.map(c=>'<article class="engineering-coverage-card"><h3>'+e(c.label)+'</h3><p>计算 '+c.calculatedCount+' / 任务 '+c.taskCount+' · 可用工具 '+c.availableTools.length+'</p><p class="production-coverage-note">待执行：'+e(c.missingConfiguredTools.join('、')||'本轮已配置执行')+'</p><p class="production-coverage-note">完整专业范围：'+e(c.remainingScope.join('；'))+'</p></article>').join('');
  $('production-issues').innerHTML=s.report.issues.length?s.report.issues.map(i=>'<div class="production-issue"><strong>'+e(i.taskId??i.parameterId??i.sourceId??i.kind)+'</strong> · '+e(i.message)+'</div>').join(''):'<p>本次已登记输入与支持的计算未发现阻断项，完整专业设计范围仍见上表。</p>';
 }
 function renderMigrationHistory(){
  const host=$('production-migration-history');if(!host)return;
  const records=controller.state().workspace.engineeringImports??[];
  host.innerHTML=records.length?records.map(record=>{
   const snapshot=readEngineeringSource(record.sourceText),r=record.report;
   return '<article class="production-result"><h3>'+e(record.sourceName)+' · '+(record.status==='active'?'已导入':'已撤销，来源保留')+'</h3><p>原任务映射 '+r.mappedJobs.length+' 项 · 资料档案 '+r.dossierDocumentCount+' 份文件记录 · 原数值检查 '+r.numericChecksCount+' 项（未在本轮执行）</p>'+(record.sourceReference?'<p>来源为本项目已保存工程快照第 '+record.sourceReference.revision+' 版，包含原编辑草稿；不表示取得了原始上传文件。</p>':'')+'<p>来源 SHA-256：'+e(record.sourceSHA256)+'</p><details><summary>查看完整资料档案</summary><pre>'+e(json(snapshot.dossier??null))+'</pre></details><details><summary>查看原数值检查及标准来源</summary><pre>'+e(json(snapshot.design?.numericChecks??[]))+'</pre></details><details><summary>迁移映射、未映射字段与范围</summary><pre>'+e(json(r))+'</pre></details><div class="action-row"><button class="button secondary" data-legacy-source="'+e(record.id)+'">'+(record.sourceReference?'下载完整来源快照':'下载原始工程文件')+'</button><button class="button secondary" data-legacy-report="'+e(record.id)+'">下载迁移报告</button>'+(record.status==='active'?'<button class="button secondary" data-legacy-rollback="'+e(record.id)+'">撤销此次导入</button>':'')+'</div></article>';
  }).join(''):'<p class="muted">工程文件导入后，原始档案、数值检查和未映射字段在此保留。</p>';
 }
 function renderAll(){const s=controller.state();$('production-sources').value=s.editTexts.sources?.raw??json(s.workspace.sources);$('production-reviews').value=s.editTexts.reviews?.raw??json(s.workspace.reviews);renderTools();renderTasks();renderParameters();renderMeta(s);renderMigrationHistory();}
 controller=createProductionController(engine,{onChange:renderMeta});
 const readCurrentModel=async()=>{
  const selected=readPlatformProjectContext(),context=await contextPromise;
  if(!selected.projectId)throw new Error('请先从项目列表进入当前工程，再读取该项目实际模型。');
  const library=await context.getPlatformLibrary(),platformProject=await library.get(selected.projectId),buildingRecord=await context.loadProjectModel(selected.projectId),after=readPlatformProjectContext();
  if(after.projectId!==selected.projectId||after.buildingDocumentId!==selected.buildingDocumentId)throw new Error('读取期间工程或模型选择已变化，当前输入保持不变。');
  latestModel=buildingRecord;return {projectId:selected.projectId,selectedBuildingId:selected.buildingDocumentId,platformProject,buildingRecord};
 };
 finishBatch=mountCurrentFinishArchive({document,controller,download,runExclusive:withCurrentTaskPreparation,readCurrent:async()=>{
  const selected=readPlatformProjectContext(),current=await readCurrentModel(),context=await contextPromise,library=await context.getPlatformLibrary();
  const productionRecord=await library.getWorkspace(selected.projectId,'production'),intake=controller.state().workspace.sources.some(s=>s.intakeRef)?await context.loadProjectIntake(selected.projectId):null,after=readPlatformProjectContext();
  if(after.projectId!==selected.projectId||after.buildingDocumentId!==selected.buildingDocumentId)throw new Error('当前工程已变化。');
  return {...current,productionRecord,intake};
 }});
 wholeBuilding=mountWholeBuildingReview({document,controller,readCurrent:readCurrentModel,download,
  invalidateExport:()=>{deliveryReview.invalidateExport();$('production-files').replaceChildren();}});
 structural=createStructuralWorkflowController(controller,{onChange:renderStructural,readCurrent:readCurrentModel});
 plate=createPlateWorkflowController(controller,{onChange:renderPlate,readCurrent:readCurrentModel});
 const drainage=createDrainageWorkflow(controller,readCurrentModel);
 const floorWorkbench=createReviewedFloorWorkbench(controller,{readSelection:readPlatformProjectContext,readCurrent:async projectId=>{
  const context=await contextPromise,library=await context.getPlatformLibrary(),store=await getProjectStore();
  if(store.projectId!==projectId)throw new Error('当前工程已变化。');
  const [platform,intake,buildingRecord,production]=await Promise.all([library.get(projectId),context.loadProjectIntake(projectId),context.loadProjectModel(projectId),library.getWorkspace(projectId,'production')]);
  if(!platform||!buildingRecord||store.revision()!==(production?.revision??0))throw new Error('请先恢复本项目最新生产输入和 BIM 后重新审核。');
  return {intake,buildingRecord,expected:{projectRevision:platform.revision,buildingId:buildingRecord.id,buildingRevision:buildingRecord.revision,buildingSHA256:buildingRecord.sha256,buildingBytes:buildingRecord.bytes,productionRevision:production?.revision??0,productionSHA256:production?.sha256??null}};
 },persist:async(projectId,change,assertCurrent)=>{
  const store=await getProjectStore();if(store.projectId!==projectId)throw new Error('当前工程已变化。');assertCurrent();
  return store.saveReviewedFloorPair(change,assertCurrent);
 }});
 const floorProject=$('production-floor-project'),floorBindings=$('production-floor-bindings'),floorSummary=$('production-floor-summary'),floorApply=$('production-floor-apply');let floorPreview=null;
 const clearFloor=()=>{floorWorkbench.cancel();floorPreview=null;floorApply.disabled=true;floorSummary.textContent='尚未预览';};
 floorProject.onchange=clearFloor;floorBindings.onchange=clearFloor;
 $('production-floor-preview').onclick=guarded(async()=>{clearFloor();const a=floorProject.files[0],b=floorBindings.files[0];if(!a||!b||a.size>engine.PRODUCTION_MAX_BYTES||b.size>engine.PRODUCTION_MAX_BYTES)throw new Error('请选择准入绑定中的原始模型和绑定 JSON（每份不超过16 MiB）。');const ticket=controller.beginReplacement(),selected=readPlatformProjectContext();const [projectText,bindingsText]=await Promise.all([a.text(),b.text()]);const now=readPlatformProjectContext();if(!controller.canReplace(ticket)||now.projectId!==selected.projectId||now.buildingDocumentId!==selected.buildingDocumentId)throw new Error('读取期间工程或输入变化，请重新选择。');const p=await floorWorkbench.preview(projectText,bindingsText);floorPreview=p;floorSummary.textContent=json(p);floorApply.disabled=false;});
 floorApply.onclick=guarded(async()=>{const p=floorPreview;floorPreview=null;floorApply.disabled=true;if(!p)throw new Error('请先预览。');const result=await floorWorkbench.apply(p.previewSHA256);if(result.discarded){floorSummary.textContent='原工程同版输入已保存，但期间当前编辑或工程已变化；保留当前工作，请恢复原工程核对。';notice(floorSummary.textContent);return;}latestModel=result.saved.buildingRecord;savedGeneration=controller.state().generation;cloud.detach();renderAll();download('reviewed-floor-stage.zip',result.archive,'application/zip');$('production-save-state').textContent='已保存同版 BIM '+latestModel.revision+' / 生产输入 '+result.saved.productionRecord.revision;floorSummary.textContent='已在同一事务保存当前 BIM 与生产输入，并下载阶段交付。历史版本保留，旧模型绑定待重新核对。';(await contextPromise).announceProjectSave('production',result.saved.productionRecord.revision);notice('同版 BIM 已保存。请核对旧专业任务、重新绑定并按实际条件计算；未批准施工。');});
 $('production-floor-cancel').onclick=clearFloor;

 const pipeSelect=$('production-drainage-object'),pipeConfirm=$('production-drainage-confirm');
 pipeSelect.onchange=()=>{pipeConfirm.checked=false;renderDrainage(controller.state());};
 pipeConfirm.onchange=()=>renderDrainage(controller.state());
 $('production-drainage-preview').onclick=guarded(async()=>{
  drainageBusy=true;drainagePreview=null;pipeConfirm.checked=false;
  pipeSelect.replaceChildren(new Option('请选择管段',''));renderDrainage(controller.state());
  try{
   drainagePreview=await drainage.prepare();
   for(const c of drainagePreview.candidates)pipeSelect.add(new Option(c.name+' · '+c.objectId,c.objectId));
   $('production-drainage-status').textContent='可选管段 '+drainagePreview.candidates.length+' 个。'+drainagePreview.excluded.map(x=>x.objectId+'：'+x.reason).join('；');
  }finally{drainageBusy=false;renderDrainage(controller.state());}
 });
 $('production-drainage-apply').onclick=guarded(async()=>{
  drainageBusy=true;renderDrainage(controller.state());
  try{
   const {taskId,mode}=await drainage.apply(pipeSelect.value,pipeConfirm.checked);
   drainagePreview=null;pipeConfirm.checked=false;pipeSelect.replaceChildren(new Option('请选择管段',''));renderAll();
   const article=$('production-tasks').querySelector('[data-task="'+CSS.escape(taskId)+'"]');
   article.querySelector('details').open=true;
   article.scrollIntoView({block:'nearest'});
   $('production-drainage-status').textContent=mode==='current'?'已打开同版任务。':'已绑定当前管段。请核对流向、流量和来源后运行。';
  }finally{drainageBusy=false;renderDrainage(controller.state());}
 });
 $('production-structure-preview').onclick=guarded(async()=>{await structural.preview();notice('已读取当前项目实际梁柱及完整模型来源。缺少的分析条件继续保持待补。');});
 $('production-structure-conditions').onchange=guarded(async()=>{
  const input=$('production-structure-conditions'),file=input.files[0];if(!file)return;
  try{await structural.loadConditionsFile(file);notice('已核对工程条件来源与当前模型。请查看预览后点击应用；当前工作区尚未改变。');}finally{input.value='';}
 });
 $('production-structure-download').onclick=guarded(()=>download('project-structural-conditions.json',json(structural.conditionsDocument())));
 $('production-structure-apply').onclick=guarded(async()=>{
  const result=await structural.apply();renderAll();notice((result.mode==='update'?'已更新':'已建立')+'当前项目结构链，待补条件 '+result.missingConditionCount+' 项。实际计算与成果由下方“运行当前设计”生成；请保存当前项目。');
 });
 $('production-plate-preview').onclick=guarded(async()=>{
  $('production-plate-source').value='';$('production-plate-object').value='';
  await plate.preview();renderPlate();notice('已核对当前模型板候选；请选择对象并填写几何及结构用途来源。');
 });
 $('production-plate-object').onchange=()=>{$('production-plate-source').value='';renderPlate();};
 $('production-plate-source').oninput=renderPlate;
 $('production-plate-apply').onclick=guarded(async()=>{
  const result=await plate.apply($('production-plate-object').value,$('production-plate-source').value);
  renderAll();notice('已建立待补板任务 '+result.taskId+'；请在统一任务区填写条件并实际运行。');
 });
 function renderCloud(){
  if(!cloud)return;const s=cloud.state(),p=controller.state(),list=$('production-cloud-list'),selected=list.value,revision=$('production-cloud-revisions').value;
  $('production-cloud-status').textContent=s.busy?'正在处理云端工作…':s.available===true?'云端可用 · 各访客的输入与历史版本相互隔离':s.available===false?'云端暂不可用；本机工作仍可使用，请点击刷新重试。':'尚未读取云端状态。';
  $('production-cloud-current').textContent=s.binding?s.binding.name+' · 当前云端基线第 '+s.binding.revision+' 版'+(s.binding.loadedRevision!==s.binding.revision?' · 本机载入第 '+s.binding.loadedRevision+' 版':'')+(s.dirty?' · 本机输入尚未保存到该版本':' · 当前输入已保存'):'当前输入尚未关联云端工作区。';
  list.replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent=s.workspaces.length?'请选择工作区':'当前会话尚无云端工作区';list.append(empty);
  for(const r of s.workspaces){const o=document.createElement('option');o.value=r.id;o.textContent=r.name+' · 第 '+r.revision+' 版'+(r.synthetic?' · 合成算例':'');list.append(o);}
  list.value=s.workspaces.some(r=>r.id===selected)?selected:s.binding?.id??'';
  const select=$('production-cloud-revisions');select.replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent='选择一个历史版本';select.append(blank);
  for(const r of s.history.filter(r=>r.id===list.value)){const o=document.createElement('option');o.value=String(r.revision);o.textContent='第 '+r.revision+' 版 · '+new Date(r.createdAt).toLocaleString('zh-CN')+(r.synthetic?' · 合成算例':'');select.append(o);}
  if([...select.options].some(o=>o.value===revision))select.value=revision;
  $('production-cloud-refresh').disabled=s.busy;list.disabled=s.busy;select.disabled=s.busy;
  $('production-cloud-save-copy').disabled=s.busy||s.available===false||p.invalidCount>0;
  $('production-cloud-save').disabled=s.busy||s.available===false||!s.binding||p.invalidCount>0;
  $('production-cloud-load').disabled=s.busy||!list.value;
  $('production-cloud-load-revision').disabled=s.busy||!list.value||!select.value;
 }
 async function readCloudHistory(){const documentId=$('production-cloud-list').value;if(!documentId){renderCloud();return;}await cloud.revisions(documentId);renderCloud();}
 cloud=createProductionCloudController(controller,{onChange:renderCloud});
 $('production-cloud-refresh').onclick=guarded(async()=>{await cloud.refresh();if($('production-cloud-list').value)await readCloudHistory();notice('已读取当前访客会话的云端工作区。');});
 $('production-cloud-list').onchange=guarded(readCloudHistory);
 $('production-cloud-revisions').onchange=renderCloud;
 async function loadCloud(revision){const documentId=$('production-cloud-list').value;if(!documentId)throw new Error('请先选择云端工作区');const result=await cloud.load(documentId,revision);if(result.discarded){notice('云端读取已取消，当前输入保留。');return;}$('production-cloud-list').value=result.record.id;renderAll();await readCloudHistory();notice('已载入云端第 '+result.record.revision+' 版输入，计算成果需重新生成。');}
 $('production-cloud-load').onclick=guarded(()=>loadCloud());
 $('production-cloud-load-revision').onclick=guarded(()=>loadCloud(Number($('production-cloud-revisions').value)));
 async function saveCloud(copy){const result=await cloud.save({copy});if(result.discarded){notice(result.record?'提交时的输入已保存，但当前工作区已更换；可在云端列表查看。':'云端操作已取消，当前输入保留。');return;}$('production-cloud-list').value=result.record.id;await readCloudHistory();notice('已保存云端第 '+result.record.revision+' 版'+(result.changedDuringSave?'；保存期间的新编辑仍在本机，尚未上传。':'；输入与历史版本可从列表读取。'));}
 $('production-cloud-save-copy').onclick=guarded(()=>saveCloud(true));
 $('production-cloud-save').onclick=guarded(()=>saveCloud(false));

 for(const d of ENGINEERING_DISCIPLINES){const o=document.createElement('option');o.value=d.id;o.textContent=d.label;$('production-filter').append(o);}
 $('production-filter').onchange=()=>{toolFilter=$('production-filter').value;renderTools();};
 $('production-results').onclick=guarded(event=>{const resultButton=event.target.closest('[data-download-task-result]');if(resultButton){const task=controller.state().report?.tasks.find(t=>t.id===resultButton.dataset.downloadTaskResult);if(!task?.result)throw new Error('当前成果已失效，请重新运行');download(task.id+'-complete-result.json',JSON.stringify({inputSHA256:task.inputSHA256,resultSHA256:task.resultSHA256,result:task.result})+'\n');return;}const button=event.target.closest('[data-download-generated-model]');if(!button)return;const task=controller.state().report?.tasks.find(t=>t.id===button.dataset.downloadGeneratedModel);if(task?.status!=='calculated'||!task.result?.results?.generatedProject)throw new Error('该任务没有当前可用的生成模型，请重新运行');download(task.id+'-generated-model.tensorarchitect-building.json',json(task.result.results.generatedProject));notice('已下载本次计算关联的钢筋 BIM。可在 BIM 工作台导入继续编辑；交付包同时包含该模型的 IFC。');});
 async function openHorizontalRoomTask(spaceId){
  if(projectExportPending||saveOperation)throw new Error('请先完成当前保存或交付。');
  const result=await prepareCurrentHorizontalFinishTask(controller,{spaceId,readCurrent:readCurrentModel,confirmReset:async diff=>{
   if(!globalThis.confirm('房间 '+diff.spaceId+' 的模型版本或计量模式已变化。将先保存旧任务条件，再清空本任务的标高、扣减、净高目标和量价条件以便重新确认；其他任务保留。继续？'))return false;
   await saveProjectInput();return true;
  }});
  if(result.discarded){notice('取消变更，原工作保留。');return;}
  renderAll();const article=$('production-tasks').querySelector('[data-task="'+CSS.escape(result.taskId)+'"]');
  article.querySelector('details').open=true;article.querySelector('[data-task-field="input"]').closest('details').open=true;article.scrollIntoView({block:'nearest'});
  notice(result.reset?'已保留旧版输入，当前任务待补新版条件；填写来源后重算。':'已打开房间完成面任务。请核对当前版的扣减、标高和价格来源后重算。');
 }
 function nextTaskId(tasks){
  const ids=new Set(tasks.map(task=>task.id));let n=1;
  while(ids.has('task-'+n))n++;
  return 'task-'+n;
 }
 async function withCurrentTaskPreparation(action){
  if(currentTaskPending||projectExportPending||saveOperation)throw new Error('请先完成当前任务准备、保存或交付。');
  currentTaskPending=true;notice('正在核对当前已保存模型与任务条件…');
  try{renderMeta(controller.state());return await action();}finally{currentTaskPending=false;renderMeta(controller.state());}
 }
 $('production-tools').onclick=guarded(event=>{const button=event.target.closest('button');if(!button)return;if(button.hasAttribute('data-room-finish'))return withCurrentTaskPreparation(()=>openHorizontalRoomTask($('finish-room-choice').value));const toolId=button.dataset.addTool??button.dataset.exampleTool;if(!toolId)return;if(toolId===CROSS_SERVICE_TOOL)return withCurrentTaskPreparation(()=>prepareCurrentCrossServiceTask(controller,{readCurrent:readCurrentModel,confirmRemoval:async diff=>{if(!globalThis.confirm("当前模型移除了 "+diff.removedObjectIds.join("、")+"，将先保存旧工作，再移除本任务的 "+diff.removedAllowanceCount+" 条历史条件。继续？"))return false;await saveProjectInput();return true;}}).then(r=>{if(r.discarded){notice("取消变更，原工作保留。");return;}renderAll();const article=$('production-tasks').querySelector('[data-task="'+CSS.escape(r.taskId)+'"]');article?.querySelector('[data-task-field="input"]')?.closest('details')?.setAttribute('open','');article?.scrollIntoView({block:'nearest'});notice('已绑定 '+r.objectCount+' 个当前管线。运行后查看当前对象摘要与缺项，显式补录增量及来源；历史条件不会自动确认。');}));controller.edit(w=>w.tasks.push(engine.createProductionTask(toolId,{taskId:nextTaskId(w.tasks),project:w.project,example:!!button.dataset.exampleTool})));renderTasks();if(button.dataset.exampleTool)notice('该任务载入了明确标记的合成参数。用于实际设计前请替换输入来源与数值。');});
 $('production-tasks').addEventListener('input',guarded(event=>{
  const el=event.target;if(el.dataset.taskJson){const id=el.dataset.taskJson,key=el.dataset.taskField;controller.setJSON('task:'+id+':'+key,el.value,(w,v)=>{const task=w.tasks.find(t=>t.id===id);task[key]=v;if(key==='input'&&task.toolId===MIXED_MAINTENANCE_TOOL)Object.assign(task,mixedMaintenanceRefs(v));task.basis.status='provisional';});return;}
  if(el.dataset.inputTask){const id=el.dataset.inputTask,path=JSON.parse(el.dataset.inputPath),kind=el.dataset.inputKind,value=el.value===''?null:kind==='number'?Number(el.value):kind==='boolean'?el.value==='true':el.value;controller.edit(w=>{const task=w.tasks.find(t=>t.id===id);writePath(task.input,path,value);task.basis.status='provisional';},{clearEditors:['task:'+id+':input']});const input=$('production-tasks').querySelector('[data-task-json="'+CSS.escape(id)+'"][data-task-field="input"]');input.value=json(controller.state().workspace.tasks.find(t=>t.id===id).input);return;}
  if(el.dataset.basisTask)controller.edit(w=>{const t=w.tasks.find(t=>t.id===el.dataset.basisTask);t.basis.source=el.value;t.basis.status='provisional';});
  if(el.dataset.dependenciesTask)controller.edit(w=>w.tasks.find(t=>t.id===el.dataset.dependenciesTask).dependsOn=el.value.split(',').map(v=>v.trim()).filter(Boolean));
 }));
 $('production-tasks').addEventListener('change',guarded(event=>{const el=event.target;if(el.dataset.taskJson&&!controller.state().invalidCount){renderTasks();return;}if(el.dataset.enableTask)controller.edit(w=>w.tasks.find(t=>t.id===el.dataset.enableTask).enabled=el.checked);}));
 $('production-tasks').addEventListener('click',guarded(async event=>{const copy=event.target.closest('[data-copy-basis]');
  if(copy){applyTaskSource(controller,copy.dataset.copyBasis);renderTasks();notice('任务来源已写入本项计算依据，状态为暂定。请核对后运行。');return;}
  const selected=event.target.closest('[data-rebind-task]');if(selected){const context=await contextPromise,result=await rebindCurrentProductionModel(controller,{loadProjectModel:context.loadProjectModel,taskIds:[selected.dataset.rebindTask]});if(result.discarded){notice('读取模型期间输入已变化，当前工作保留。');return;}if(result.record)latestModel=result.record;renderAll();notice('仅所选任务已接续当前模型，依据恢复为暂定；其余任务保留原绑定。请复核实际条件后重新计算。');return;}const b=event.target.closest('[data-remove-task]');if(b){controller.edit(w=>{w.tasks=w.tasks.filter(t=>t.id!==b.dataset.removeTask);w.reviews=w.reviews.filter(r=>r.taskId!==b.dataset.removeTask);});renderTasks();}}));
 $('production-parameters-json').addEventListener('change',()=>{if(!controller.state().invalidCount)renderParameters();});
 for(const key of ['sources','reviews','parameters']){const element=$(key==='parameters'?'production-parameters-json':'production-'+key);element.addEventListener('input',()=>controller.setJSON(key,element.value,(w,v)=>w[key]=v));}
 $('production-add-parameter').onclick=guarded(()=>{controller.edit(w=>{let n=w.parameters.length+1;while(w.parameters.some(p=>p.id==='parameter-'+n))n++;w.parameters.push({id:'parameter-'+n,label:'待补设计参数 '+n,discipline:toolFilter==='all'?'architecture':toolFilter,kind:'number',unit:'请填写单位',value:null,status:'missing',source:'',confirmedBy:'',note:''});});renderParameters();});
 $('production-parameters').addEventListener('change',guarded(event=>{const el=event.target;if(!el.dataset.param)return;controller.edit(w=>{const p=w.parameters.find(p=>p.id===el.dataset.param),key=el.dataset.paramField;if(key==='value'){p.value=el.value===''?null:p.kind==='number'?Number(el.value):p.kind==='boolean'?JSON.parse(el.value):p.kind==='json'?JSON.parse(el.value):el.value;p.status=p.value===null?'missing':'provisional';p.confirmedBy='';}else{p[key]=el.value;if(key==='status'&&p.status==='missing')p.value=null;}},{clearEditors:['parameters']});renderParameters();}));
 function clearMigration(){pendingMigration=null;if($('production-migration'))$('production-migration').hidden=true;}
 function showMigration(pending){
  if(!$('production-migration'))throw new Error('迁移预览界面尚未就绪，当前工作未改变');
  pendingMigration=pending;$('production-migration').hidden=false;
  if(pending.kind==='engineering'){
   const p=pending.preview,r=p.record.report;
   $('production-migration-summary').textContent=p.status==='already-imported'?'该原始文件已经导入；重复确认不会新增任务或覆盖后续编辑。':'预览：映射 '+r.mappedJobs.length+' 项任务，保留 '+r.dossierDocumentCount+' 份档案记录、'+r.numericChecksCount+' 项旧数值检查和 '+r.retainedOnly.length+' 处未映射字段。确认后旧结果仍需重新计算。';
   $('production-migration-details').textContent=json({sourceName:p.record.sourceName,sourceSHA256:p.sourceSHA256,sourceReference:p.record.sourceReference,status:p.status,report:r,errors:p.errors});$('production-migration-apply').disabled=p.status==='blocked';
  }else{
   $('production-migration-summary').textContent='旧版本机单槽：'+pending.value.workspace.name+'，'+pending.value.workspace.tasks.length+' 项任务。确认后替换当前输入，原单槽保持不变；保存到项目需要再次点击“保存到本机”。';
   $('production-migration-details').textContent=json({format:pending.value.format,workspaceName:pending.value.workspace.name,taskCount:pending.value.workspace.tasks.length,revision:pending.value.workspace.revision,unfinishedEditors:Object.keys(pending.value.editTexts??{}),currentResultsRestored:false});$('production-migration-apply').disabled=false;
  }
 }
 if($('production-migration-cancel'))$('production-migration-cancel').onclick=()=>{clearMigration();notice('已取消预览，当前输入保持不变。');};
 if($('production-migration-apply'))$('production-migration-apply').onclick=guarded(async()=>{
  const pending=pendingMigration;if(!pending)throw new Error('请先预览迁移');if(!controller.canReplace(pending.ticket))throw new Error('预览后当前输入已改变，请重新预览');
  if(pending.kind==='engineering'){const result=await controller.applyEngineering(pending.preview);notice(result.status==='already-imported'?'该来源已导入，未重复创建任务。':'已导入任务并保留完整原件、档案和数值检查。请核对未映射字段，再保存当前项目。');}
  else{
   if(controller.state().generation!==savedGeneration)await saveProjectInput();
   if(!controller.canReplace(pending.ticket))throw new Error('保存当前工作期间又有新输入，旧单槽尚未替换当前工作，请重新预览');
   controller.restore(pending.value);notice('旧版本机输入已载入；先前未保存输入已保存为项目版本，原单槽未改动。请核对后保存到当前项目。');
  }
  clearMigration();cloud.detach();renderAll();
 });
 if($('production-migration-history'))$('production-migration-history').onclick=guarded(async event=>{
  const source=event.target.closest('[data-legacy-source]'),report=event.target.closest('[data-legacy-report]'),rollback=event.target.closest('[data-legacy-rollback]'),recordId=source?.dataset.legacySource??report?.dataset.legacyReport??rollback?.dataset.legacyRollback;if(!recordId)return;
  const record=controller.state().workspace.engineeringImports?.find(row=>row.id===recordId);if(!record)throw new Error('迁移记录已变化，请刷新当前工作区');await verifyEngineeringImports([record]);
  if(source)download(record.id+(record.sourceReference?'-saved-snapshot.json':'-original.json'),record.sourceText);
  else if(report)download(record.id+'-migration.json',json({sourceName:record.sourceName,sourceSHA256:record.sourceSHA256,sourceReference:record.sourceReference,status:record.status,...record.report}));
  else{await controller.rollbackEngineering(recordId);cloud.detach();renderAll();notice('已撤销此次任务导入，原始工程文件与迁移历史仍保留。请保存当前项目。');}
 });
 $('production-import').onchange=guarded(async()=>{
  const file=$('production-import').files[0];if(!file)return;
  try{
   if(file.size>engine.PRODUCTION_MAX_BYTES)throw new Error('输入文件超过16 MiB');const replacement=controller.beginReplacement(),raw=await file.text();
   if(!controller.canReplace(replacement)){notice('文件读取已被较新的输入操作取代，当前工作保留。');return;}
   const value=JSON.parse(raw);
   if(value.format===engine.PRODUCTION_FORMAT){await verifyEngineeringImports(value.engineeringImports??[]);if(!controller.canReplace(replacement)){notice('文件读取期间输入已改变，当前工作保留。');return;}controller.load(value);clearMigration();cloud.detach();}
   else if(['tensorarchitect-engineering-workspace','tensorarchitect-engineering-ui-session'].includes(value.format)||value.format==='tensorarchitect-platform-workspace'&&value.kind==='engineering'){const result=await controller.previewEngineering(raw,{sourceName:file.name});if(result.discarded){notice('预览期间输入已改变，当前工作保留。');return;}showMigration({kind:'engineering',...result});notice('请查看迁移预览；确认之前当前工作区保持不变。');return;}
   else{replaceProductionProjectModel(controller,value);clearMigration();notice('已替换当前模型。原任务保留旧版本绑定，核对后可重新绑定。');}
   renderAll();
  }finally{$('production-import').value='';}
 });
 $('production-new').onclick=guarded(()=>{controller.load(engine.createDesignProduction());clearMigration();cloud.detach();renderAll();notice('当前项目已开始空白生产输入；保存后会留下新的项目版本。');});
 $('production-example').onclick=guarded(()=>{controller.beginReplacement();controller.load(engine.createProductionExample(),{isSynthetic:true});clearMigration();cloud.detach();renderAll();notice('已从当前工具目录建立全专业公共合成流程，可运行并检查实际生成的表格、系统图和交付包。');});
 impactButton.onclick=guarded(async()=>{
  clearImpact();const epoch=impactEpoch,context=await contextPromise;if(epoch!==impactEpoch)return;
  const result=await rebindCurrentProductionModel(controller,{loadProjectModel:context.loadProjectModel,previewOnly:true});if(epoch!==impactEpoch||result.discarded)return;
  const p=result.impact,lines=[`读取快照：${result.record.id}@${result.record.revision} · SHA-256 ${result.record.sha256}`,`模型修订 ${p.previousRevision} → ${p.currentRevision}；差异对象/源记录 ${p.changes.length} 项`,p.limitation,...p.changes.slice(0,60).map(c=>`${c.kind} ${c.id} ${c.fields.join(', ')}`),...(p.changes.length>60?['仅显示前60项对象/源记录差异；下方任务引用检查覆盖全量。']:[]),...p.tasks.map(t=>`${t.id} · ${!t.enabled?'停用':t.versionStale?'旧版待重绑':t.upstreamStaleIds.length?'上游待重算':t.modelLinked?'当前绑定待核查':'未发现声明关联'} · 变更引用 ${t.changedRefs.join(', ')||'无'} · 楼层影响 ${t.changedLevelRefs.join(', ')||'无'} · 所属建筑影响 ${t.changedBuildingRefs.join(', ')||'无'} · 缺失引用 ${t.missingRefs.join(', ')||'无'} · 上游 ${t.upstreamStaleIds.join(', ')||'无'}`)];
  impactSummary.textContent=lines.join('\n');impactSummary.hidden=impactDetails.hidden=false;
  renderImpactPanel(document,impactPanel,{preview:result,workspace:controller.state().workspace,
   onDownload:()=>{const {id,revision,bytes,sha256}=result.record;download('model-impact-'+sha256.slice(0,12)+'.json',json({...p,document:{id,revision,bytes,sha256}}));},
   onApply:guarded(async ids=>{
    if(epoch!==impactEpoch)throw new Error('预览已过期，请重新预览。');
    try{
     await withCurrentTaskPreparation(async()=>{
      const applied=await rebindCurrentProductionModel(controller,{loadProjectModel:context.loadProjectModel,taskIds:ids,reviewedPreview:result});
      if(applied.discarded){notice('读取期间输入或运行状态变化，未应用本次选择。请重新预览。');return;}
      latestModel=applied.record;renderAll();notice('已重绑 '+ids.length+' 项，正在运行当前设计…');
      const run=await controller.run();
      notice(run.discarded?'运行期间输入已变更，旧结果已撤销。':'已重绑 '+ids.length+' 项，执行 '+run.report.summary.executedCount+' 项。请检查过期、受阻任务与校审状态。');
     });
    }catch(err){notice('请核对当前输入及运行状态后重新预览。');throw err;}
    finally{if(epoch===impactEpoch)clearImpact();}
   })
  });
  notice('只读预览完成，未修改任务、旧成果或校审。勾选前请核对模型及任务引用。');
 });
 $('production-rebind').onclick=guarded(async()=>{
  const context=await contextPromise,result=await rebindCurrentProductionModel(controller,{loadProjectModel:context.loadProjectModel});
  if(result.discarded){notice('读取模型期间输入已变化，当前工作保留。');return;}
  if(result.record)latestModel=result.record;
  renderAll();notice('相关任务已显式接续当前项目模型版本，输入依据恢复为暂定；请重新计算。');
 });
 $('production-run').onclick=guarded(async()=>{if(currentTaskPending)throw new Error('请先完成当前任务准备。');notice('正在执行当前设计…');const result=await controller.run();if(result.discarded)notice('运行期间输入已变更，旧结果已撤销。');else notice('已执行 '+result.report.summary.executedCount+' 项任务；待补或修正项见下方清单。');});
 const receiveFile=$('stage-receive-file'), receiveHash=$('stage-receive-hash'), receiveCheck=$('stage-receive-check');
 const receiveSave=$('stage-receive-save'), receiveStatus=$('stage-receive-status');
 let receipt=null, receiveGeneration=0;
 function resetReceipt(){
  receiveGeneration++;receipt=null;receiveSave.disabled=true;receiveCheck.disabled=!receiveFile.files.length;receiveStatus.textContent='';
 }
 receiveFile.onchange=resetReceipt;
 receiveHash.oninput=resetReceipt;
 document.addEventListener('tensorarchitect:project-context',resetReceipt);
 receiveCheck.onclick=async()=>{
  resetReceipt();const generation=receiveGeneration,file=receiveFile.files[0],expectedSHA256=receiveHash.value;
  if(!file)return;
  receiveCheck.disabled=true;receiveStatus.textContent='正在核对冻结基线、文件和任务版本…';
  try{
   const {receiveStageDelivery,STAGE_ARCHIVE_MAX_BYTES}=await import('./core/project-delivery/stage-receipt.js');
   if(file.size>STAGE_ARCHIVE_MAX_BYTES)throw new Error('阶段交付 ZIP 超过 128 MiB。');
   const result=await receiveStageDelivery(new Uint8Array(await file.arrayBuffer()),{expectedSHA256});
   if(generation!==receiveGeneration)return;
   receipt=result;receiveSave.disabled=false;
   const version=result.expectedSHA256?'与发布方提供的 ZIP 摘要一致。':'已核对包内一致性，发布方版本待核对。';
   const model=result.model?.included?'，模型存档修订 '+result.model.revision:'';
   const corrections=result.tasks.filter(task=>task.status==='requires-correction').length;
   const requests=result.reviews.filter(row=>row.status==='current-record'&&row.decision==='changes-requested').length;
   const register=result.drawingRegister,structure=result.wholeBuilding;
   const replay=(register?'已按本版重建 '+register.disciplineCount+' 个专业的图纸清单，'+register.missingDeliverableCount+' 类待补。':'该旧包未核对全专业应交图纸。')+
    (structure?'结构复算一致，'+structure.caseCount+' 个组合，'+structure.gapCount+' 项待核。':'无整栋复算附件。');
   const reviewSource=result.indexedReviews?'':'旧版目录未列校审意见，已核对包内生产报告。';
   receiveStatus.textContent=result.project.name+' · 生产修订 '+result.production.revision+model+'。'+version+
    '已核对 '+result.memberCount+' 个文件、'+result.tasks.length+' 项任务和 '+result.drawingCount+' 张生产图。需修正的任务 '+corrections+' 项，本版要求修改的意见 '+requests+' 条。'+reviewSource+replay+'专业签收待登记。';
  }catch(err){if(generation===receiveGeneration)receiveStatus.textContent=err.message??String(err);}
  finally{if(generation===receiveGeneration)receiveCheck.disabled=false;}
 };
 receiveSave.onclick=()=>{if(receipt)download('stage-receipt-'+receipt.archiveSHA256.slice(0,16)+'.json',json(receipt));};
 $('production-json').onclick=guarded(()=>download('design-production.json',controller.serialize()));
 $('production-report').onclick=guarded(()=>{const r=controller.state().report;if(r)download('production-report.html',r.html,'text/html');});
 $('production-export').onclick=guarded(async()=>{
  if(projectExportPending)throw new Error('当前交付仍在核验，请等待完成');
  projectExportPending=true;renderMeta(controller.state());
  try{
  const context=await contextPromise,projectId=context.currentProjectId();
  const readCurrent=async()=>{
   const selection=readPlatformProjectContext();
   if(selection.projectId!==projectId)throw new Error('当前工程项目已切换，旧成果未下载');
   const library=await context.getPlatformLibrary(),platformProject=await library.get(projectId),buildingRecord=await context.loadProjectModel(projectId),productionRecord=await library.getWorkspace(projectId,'production');
   const intake=controller.state().workspace.sources.some(s=>s.intakeRef)?await context.loadProjectIntake(projectId):null;
   const after=readPlatformProjectContext();
   if(after.projectId!==projectId||after.buildingDocumentId!==selection.buildingDocumentId)throw new Error('读取期间项目或模型选择已变化，旧成果未下载');
   return {platformProject,selectedBuildingId:selection.buildingDocumentId,buildingRecord,productionRecord,intake};
  };
  const attachment=wholeBuilding.capture(),roomTurn=roomRequestEpoch,roomFile=roomRequestFile.files[0],roomState=controller.state();
  const checkRoom=()=>{if(roomTurn!==roomRequestEpoch||roomFile!==roomRequestFile.files[0]||roomState.generation!==controller.state().generation||context.currentProjectId()!==projectId)throw new Error('房间条件、工程或任务已变化，旧成果未下载。');};
  if(roomFile&&!projectId)throw new Error('房间复核附件须在已选择的项目中导出。');
  const roomRequest=await readRoomCoordinationExportRequest(editedRoomRequest?new File([JSON.stringify(editedRoomRequest)],'room-request.json'):roomFile,roomState);checkRoom();
  const mappedFile=mappedPipeFile.files[0],mappedTurn=mappedPipeEpoch;
  const checkMapped=()=>{if(mappedTurn!==mappedPipeEpoch||mappedFile!==mappedPipeFile.files[0]||roomState.generation!==controller.state().generation||context.currentProjectId()!==projectId)throw new Error('管段条件、工程或任务已变化，旧成果未下载。');};
  if(mappedFile&&(!projectId||mappedFile.size>16*1024*1024))throw new Error('管段复算附件须绑定当前工程且不超过16 MiB。');
  const mappedRequest=await readMappedPipeStageExportRequest(mappedFile,roomState);checkMapped();
  const slabFile=slabFileInput.files[0],slabTurn=slabEpoch;
  const checkSlab=()=>{if(slabTurn!==slabEpoch||slabFile!==slabFileInput.files[0]||roomState.generation!==controller.state().generation||context.currentProjectId()!==projectId)throw new Error('穿板条件、工程或任务已变化，旧成果未下载。');};
  if(slabFile&&(!projectId||slabFile.size>16*1024*1024))throw new Error('穿板复算附件须绑定当前工程且不超过16 MiB。');
  const useSlabForm=$('slab-form-use').checked;
  if(useSlabForm&&(!projectId||slabFile||!preparedSlab))throw new Error('请先核对并绑定当前穿板表单，不能同时使用外部文件');
  const slabRequest=useSlabForm?clone(preparedSlab):slabFile?checkJSON(JSON.parse(await slabFile.text())):undefined;checkSlab();
  const footingFile=footingFileInput.files[0],footingTurn=footingEpoch;
  const checkFooting=()=>{if(footingTurn!==footingEpoch||footingFile!==footingFileInput.files[0]||roomState.generation!==controller.state().generation||context.currentProjectId()!==projectId)throw new Error('基础条件、工程或任务已变化，旧成果未下载。');};
  if(footingFile&&(!projectId||footingFile.size>16*1024*1024))throw new Error('基础复算附件须绑定当前工程且不超过16 MiB。');
  const footingRequest=footingFile?checkJSON(JSON.parse(await footingFile.text())):undefined;checkFooting();
  const options={...attachment.options,...(footingRequest===undefined?{}:{footingStage:footingRequest}),...(slabRequest===undefined?{}:{slabCrossingStage:slabRequest}),...(roomRequest===undefined?{}:{roomCoordination:roomRequest}),...(mappedRequest===undefined?{}:{mappedPipeStage:mappedRequest})};
  const d=projectId?await exportCurrentProjectProduction(controller,{saveCurrent:saveProjectInput,readCurrent,options}):await controller.delivery();
  checkRoom();checkMapped();checkSlab();checkFooting();attachment.check(d.projectBaseline);
  download('TensorArchitect-Design-Production.zip',d.bytes,'application/zip');
  if(projectId)deliveryReview.setExport(d.bytes);
  const batches=d.cadBatches?.batches??[];
  $('production-files').innerHTML='<div class="production-file-summary">已生成 '+d.files.length+' 个文件，其中生产图 '+d.sheets.length+' 张，ZIP '+(d.bytes.length/1024/1024).toFixed(2)+' MiB。<br>SHA-256：'+e(d.zipSHA256)+'</div>'+(d.deliveryIndex?productionDeliveryIndexHTML(d.deliveryIndex,{links:false}):'')+(batches.length?'<h3>原生 DWG 转换分包</h3><p>按转换器容量生成 '+batches.length+' 个 CAD 分包，每包保留对应 DXF、SVG、目录和摘要。在<a href="/native-dwg.html" target="_blank" rel="noopener">原生 DWG 工作台</a>逐包导入并执行转换；转换结果会记录实际回读状态。</p><div class="action-row">'+batches.map((batch,i)=>'<button class="button secondary" data-download-cad-batch="'+i+'">下载第 '+batch.batchNumber+' / '+batch.batchTotal+' 包 · '+batch.drawingCount+' 张 · '+(batch.bytes/1024/1024).toFixed(2)+' MiB</button>').join('')+'</div>':'')+(d.cadBatchIssues?.length?'<h3>需处理的分包图纸</h3>'+d.cadBatchIssues.map(issue=>'<p>'+e(issue.drawingId)+'：'+e(issue.message)+'</p>').join(''):'');
  for(const button of $('production-files').querySelectorAll('[data-download-cad-batch]'))button.onclick=guarded(()=>{const batch=batches[Number(button.dataset.downloadCadBatch)],file=d.files.find(f=>f.name===batch.name);if(!file)throw new Error('CAD 分包文件缺失，请重新生成');download(batch.name.split('/').at(-1),file.content,'application/zip');});
  }finally{projectExportPending=false;renderMeta(controller.state());}
 });
 const getLegacyStore=()=>storePromise??=openProductionStore();
 async function getProjectStore({create=false,forRestore=false}={}){
  const context=await contextPromise;let projectId=context.currentProjectId();
  if(!projectId&&create)projectId=(await context.ensureProjectContext({name:controller.state().workspace.name,stage:'S0'})).id;
  if(!projectId)throw new Error('请先选择项目；旧版本机工作可从“查看旧版本机工作”预览');
  // Loading sets the store's expected revision. Only adopt that revision once
  // this read has actually won and its snapshot has been applied to the editor.
  if(forRestore)return createProductionProjectStore(await context.getPlatformLibrary(),projectId);
  if(!projectStore||projectStore.projectId!==projectId)projectStore=createProductionProjectStore(await context.getPlatformLibrary(),projectId);
  return projectStore;
 }
 function saveProjectInput(){
  if(saveOperation)return saveOperation;
  saveOperation=(async()=>{
   const start=controller.state().generation,input=controller.session(),store=await getProjectStore({create:true}),record=await store.save(input);
   if(controller.state().generation===start)savedGeneration=start;
   $('production-save-state').textContent='已保存到项目 '+store.projectId+' · 生产输入第 '+record.revision+' 版';
   (await contextPromise).announceProjectSave('production',record.revision);
   notice(controller.state().generation===start?'当前项目的输入和未完成编辑已保存；计算成果恢复后需重新生成。':'提交时的输入已保存；保存期间的新编辑仍在本机，请再次保存。');
   return record;
  })().finally(()=>{saveOperation=null;});return saveOperation;
 }
 $('production-save').onclick=guarded(saveProjectInput);
 $('production-restore').onclick=guarded(async()=>{
  const replacement=controller.beginReplacement(),store=await getProjectStore({forRestore:true}),value=await store.load();
  if(!controller.canReplace(replacement)||readPlatformProjectContext().projectId!==store.projectId)return;
  if(!value)throw new Error('当前项目尚无生产输入快照；旧单槽可从“查看旧版本机工作”预览');controller.restore(value);projectStore=store;savedGeneration=controller.state().generation;clearMigration();cloud.detach();renderAll();
  $('production-save-state').textContent='已恢复本项目生产输入 · 修订 '+store.revision()+'；计算结果待重新生成';notice('已恢复当前项目输入，计算成果需重新生成。');
 });
 if($('production-restore-legacy'))$('production-restore-legacy').onclick=guarded(async()=>{
  const ticket=controller.beginReplacement(),store=await getLegacyStore(),value=await store.load();
  if(!controller.canReplace(ticket)){notice('旧工作读取已被较新的输入操作取代，当前工作保留。');return;}
  if(!value)throw new Error('没有旧版本机单槽记录');const probe=createProductionController();probe.restore(value);await verifyEngineeringImports(probe.state().workspace.engineeringImports??[]);
  if(!controller.canReplace(ticket)){notice('读取期间输入已改变，当前工作保留。');return;}showMigration({kind:'legacy-session',value,ticket});
 });
 if($('production-migrate-project-engineering'))$('production-migrate-project-engineering').onclick=guarded(async()=>{
  const ticket=controller.beginReplacement(),context=await contextPromise,projectId=context.currentProjectId();if(!projectId)throw new Error('请先选择当前工程项目');
  const record=await (await context.getPlatformLibrary()).getWorkspace(projectId,'engineering');
  if(!controller.canReplace(ticket)){notice('项目工程快照读取期间输入已改变，当前工作保留。');return;}
  if(!record)throw new Error('当前项目还没有已保存的工程工作，请先在工程页保存');
  const source=await engineeringProjectSnapshotSource(record);if(!controller.canReplace(ticket)){notice('快照校验期间输入已改变，当前工作保留。');return;}
  const result=await controller.previewEngineering(source.sourceText,{sourceName:source.sourceName,sourceReference:source.sourceReference});
  if(result.discarded){notice('快照预览期间输入已改变，当前工作保留。');return;}showMigration({kind:'engineering',...result});notice('正在预览本项目已保存的工程快照；完整编辑草稿保留，只有已应用到工程工作区的任务参与映射。');
 });
 void contextPromise.then(context=>context.registerProjectNavigationGuard(async()=>{
  if(controller.state().generation===savedGeneration)return;
  try{await saveProjectInput();if(controller.state().generation!==savedGeneration)throw new Error('保存期间又有新编辑，请完成保存后再切换页面。');}
  catch(cause){notice('当前工作仍保留在本页；保存未完成，已停止切换。');throw cause;}
 })).catch(cause=>error(cause.message));
 document.addEventListener('tensorarchitect:project-before-navigate',event=>{if(controller.state().generation!==savedGeneration){event.preventDefault();notice('当前生产输入尚未保存，请先保存当前项目或下载工作区，再切换页面。');}});
 globalThis.addEventListener?.('beforeunload',event=>{if(controller.state().generation!==savedGeneration){event.preventDefault();event.returnValue='';}});
 document.addEventListener('tensorarchitect:project-context',()=>{clearImpact();renderMeta(controller.state());});
 renderAll();
 void guarded(async()=>{
  const replacement=controller.beginReplacement(),context=await contextPromise,projectId=context.currentProjectId();if(!projectId)return;
  const library=await context.getPlatformLibrary(),project=await library.get(projectId),store=createProductionProjectStore(library,projectId),value=await store.load(),model=await context.loadProjectModel(projectId);
  if(!controller.canReplace(replacement)||context.currentProjectId()!==projectId)return;
  latestModel=model;
  if(value){controller.restore(value);savedGeneration=controller.state().generation;$('production-save-state').textContent='已恢复本项目生产输入 · 修订 '+store.revision()+'；计算结果待重新生成';notice('已载入当前项目保存的生产输入；旧计算结果需重新生成。');}
  else if(model){controller.load(attachProductionProjectModel(engine.createDesignProduction({name:project.name}),model,{projectId}));savedGeneration=controller.state().generation;notice('已接入当前项目 BIM 文档第 '+model.revision+' 版。新增任务后请保存当前项目。');}
  else{controller.load(engine.createDesignProduction({name:project.name}));savedGeneration=controller.state().generation;notice('已进入“'+project.name+'”。本项目尚未关联模型，可先安排独立专业任务。');}
  projectStore=store;renderAll();
  const prefix='#dxf-review?';
  if(location.hash.startsWith(prefix)){
   const params=new URLSearchParams(location.hash.slice(prefix.length));
   const intakeId=params.get('intake'),revision=Number(params.get('revision')),sourceId=params.get('source'),packetId=params.get('packet');
   const panel=$('production-footprint-review'),summary=$('production-footprint-summary'),add=$('production-footprint-add');
   panel.hidden=false;
   const readCurrent=async()=>{
    if(context.currentProjectId()!==projectId)throw new Error('工程已切换，请返回资料页重新核对。');
    const intake=await context.loadProjectIntake(projectId);
    if(context.currentProjectId()!==projectId||intake?.id!==intakeId||intake?.storageRevision!==revision)throw new Error('资料修订已变化，请返回资料页重新核对。');
    return {projectId,intake};
   };
   const {intake}=await readCurrent();
   const review=await readDxfFootprintReview(intake,sourceId,packetId);
   summary.textContent=footprintReviewSummary(review);add.disabled=!review.input;
   add.onclick=guarded(async()=>{
    add.disabled=true;
    try{
     const result=await stageFootprintReview(controller,{projectId,sourceId,packetId,intakeId,revision,readCurrent});
     renderAll();notice(result.added?'已添加待审面积任务。运行后可查看平面复算与待核对项。':'已有同一来源任务，已保留原编辑。');
     $('production-tasks').querySelector('[data-task="'+CSS.escape(result.taskId)+'"]')?.scrollIntoView({block:'nearest'});
    }finally{add.disabled=false;}
   });
  }
 })();
 void cloud.refresh().catch(()=>renderCloud());
}
if(typeof document!=='undefined'&&document.body?.hasAttribute('data-design-production'))launch();
