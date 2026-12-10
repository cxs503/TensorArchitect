/** Current-project structural workflow UI adapter. Uses the existing production
 * controller/session; preview and file staging never replace project inputs.
 */
import {createDesignProduction,normalizeDesignProduction,createProductionTask} from './core/design-production.js';
import {normalizeBuildingProject} from './core/building-project.js';
import {listBimObjects} from './core/bim-model.js';
import {inspectRectangularPlateObject} from './core/structural/bim-rectangular-plate.js';
import {geometricTorsionReference} from './core/structural/geometric-torsion-reference.js';
import {previewStructuralWorkflow,applyStructuralWorkflow} from './core/project-structural-workflow.js';
import {checkJSON,plain,id,text,rows,unique,clone,hashJSON,sha256,utf8,escapeHTML} from './core/production-data.js';

export const STRUCTURAL_CONDITIONS_FORMAT='tensorarchitect-project-structural-conditions';
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const same=async(a,b)=>await hashJSON(a)===await hashJSON(b);

/** Verify the real selected library record and the full current model bytes. */
export async function assertCurrentStructuralModel(workspace,records){
  const w=normalizeDesignProduction(workspace),{projectId,selectedBuildingId=null,platformProject,buildingRecord}=records??{};
  if(!projectId||!platformProject||platformProject.id!==projectId)fail('PROJECT_REQUIRED','请先进入当前工程项目，再从该项目建立专业任务。');
  checkJSON(platformProject);if(buildingRecord)checkJSON(buildingRecord);
  if(platformProject.format!=='tensorarchitect-platform-project'||platformProject.schemaVersion!==1||!Number.isSafeInteger(platformProject.revision)||platformProject.revision<1||!Array.isArray(platformProject.aliases))fail('PROJECT_SOURCE_INVALID','当前工程项目的保存来源不完整，请重新读取。');
  const aliases=platformProject.aliases.filter(a=>a.kind==='building'&&a.scope==='local');
  if(selectedBuildingId===null&&aliases.length>1)fail('MODEL_SELECTION_REQUIRED','当前工程关联多个模型，请先明确选择本次分析模型。');
  const selected=selectedBuildingId??aliases[0]?.id??null;
  if(!selected||!aliases.some(a=>a.id===selected)||!buildingRecord||buildingRecord.id!==selected)fail('MODEL_REQUIRED','当前工程没有可核验的已选 BIM 模型，请在模型工作区保存并关联。');
  if(!Number.isSafeInteger(buildingRecord.revision)||buildingRecord.revision<1||!digest(buildingRecord.sha256))fail('MODEL_SOURCE_INVALID','当前 BIM 保存版本或摘要不完整。');
  const saved=normalizeBuildingProject(buildingRecord.project),serialized=JSON.stringify(saved);
  if(utf8.encode(serialized).length!==buildingRecord.bytes||await sha256(serialized)!==buildingRecord.sha256)fail('MODEL_SOURCE_INVALID','已保存 BIM 的实际内容与来源摘要不符，当前输入保持不变。');
  if(!w.project||await sha256(JSON.stringify(normalizeBuildingProject(w.project)))!==buildingRecord.sha256)fail('STRUCTURE_MODEL_STALE','生产输入与当前项目 BIM 的完整内容不同。请明确点击“重新绑定当前模型”，核对条件后重新预览；现有任务保持不变。');
  return {projectId:id(projectId),projectRevision:platformProject.revision,projectSHA256:await hashJSON(platformProject),selectedBuildingId:selected,
    documentRevision:buildingRecord.revision,documentSHA256:buildingRecord.sha256,modelSHA256:await hashJSON(saved)};
}

/** Presentation-only reference: does not change the preview hash or existing task identity. */
export function candidateTorsionReference(candidate){
  const g=candidate?.geometry;
  if(!g||!['beam','column'].includes(candidate.category))return null;
  if(g.kind==='segment')return geometricTorsionReference(g);
  if(g.kind==='box'&&candidate.category==='column')return geometricTorsionReference({section:'rectangle',width:g.width,height:g.depth});
  return null;
}
export function createStructuralConditionsDocument(preview,conditions=null){
  if(!preview?.canApply||!digest(preview.project?.sha256))throw new TypeError('请先取得当前模型的有效梁柱预览');
  return {format:STRUCTURAL_CONDITIONS_FORMAT,schemaVersion:1,projectSHA256:preview.project.sha256,objectIds:[...preview.selection.objectIds],
    conditions:conditions===null?Object.fromEntries(preview.conditions.map(field=>[field.key,{value:null,status:'missing',source:'',confirmedBy:''}])):clone(conditions),
    geometryReference:{purpose:'仅为当前模型实际几何参考；未确认节点连接，未填支座、材料、荷载或有效 J。几何 J 参考不得自动作为分析输入。',...clone(preview.geometryDraft),geometricTorsionReferences:preview.candidates.map(c=>({objectId:c.objectId,reference:candidateTorsionReference(c)}))}};
}

export function readStructuralConditionsDocument(raw,preview){
  if(typeof raw!=='string'||utf8.encode(raw).length>16*1024*1024)throw new TypeError('工程条件文件须为不超过16 MiB的 UTF-8 JSON');
  const value=JSON.parse(raw);checkJSON(value);plain(value,['format','schemaVersion','projectSHA256','objectIds','conditions','geometryReference'],'结构条件文件');
  if(value.format!==STRUCTURAL_CONDITIONS_FORMAT||value.schemaVersion!==1)throw new TypeError('条件文件格式不支持，请先下载当前模型的条件模板');
  if(value.projectSHA256!==preview.project.sha256)fail('CONDITION_SOURCE_STALE','条件文件不属于当前模型完整版本，请核对来源并使用当前预览模板。');
  if(value.objectIds!==undefined){const ids=unique(rows(value.objectIds,'条件对象范围',400).map(v=>id(v)),'条件对象范围').sort();if(JSON.stringify(ids)!==JSON.stringify([...preview.selection.objectIds].sort()))fail('CONDITION_SCOPE_MISMATCH','条件文件选定的构件范围与当前预览不同。');}
  plain(value.conditions,preview.conditions.map(f=>f.key),'结构条件');
  return clone(value.conditions);
}

function chainMode(workspace,preview){
  const present=Object.values(preview.taskIds).filter(taskId=>workspace.tasks.some(t=>t.id===taskId));
  if(present.length===0)return 'add';if(present.length===2)return 'update';
  fail('STRUCTURE_CHAIN_CHANGED','已有结构链不完整，保留现有任务；请在任务编辑区核对后继续。');
}
function effectiveConditions(workspace,preview,conditions){
  const combined={};
  for(const field of preview.conditions){
    const parameterId=preview.parameterPrefix+'-condition-'+field.key,p=workspace.parameters.find(row=>row.id===parameterId);
    if(p){
      if(p.kind!==field.kind||p.unit!==field.unit||p.discipline!=='structure')fail('STRUCTURE_CHAIN_CHANGED','已有结构条件的单位或类型已改变，请在参数区核对，未自动覆盖。');
      combined[field.key]={value:clone(p.value),status:p.status,source:p.source,confirmedBy:p.confirmedBy};
    }
  }
  return {...combined,...clone(conditions)};
}

/** Staging owns no persisted project store. Every committed change goes through
 * controller.edit, so existing input history, invalidation and save paths apply.
 */
export function createStructuralWorkflowController(controller,{readCurrent,onChange=()=>{}}){
  if(typeof readCurrent!=='function')throw new TypeError('需要当前项目模型的实际读取函数');
  let preview=null,source=null,conditions={},conditionFile=null,ticket=null,phase='empty',busy=false,sequence=0,lastError='';
  const state=()=>{
    const c=controller.state(),stale=!!preview&&(!ticket||!controller.canReplace(ticket));let mode='add';
    if(preview)try{mode=chainMode(c.workspace,preview);}catch{mode='conflict';}
    return {preview:clone(preview),source:clone(source),conditions:clone(conditions),conditionFile:clone(conditionFile),phase:stale?'stale':phase,busy,stale,error:lastError,mode,
      canApply:!!preview?.canApply&&!stale&&!busy&&!c.busy&&!c.exporting&&!c.invalidCount&&phase!=='error'&&(mode==='add'||mode==='update'&&conditionFile!==null)};
  };
  const notify=()=>onChange(state());
  function available(){const s=controller.state();if(s.busy||s.exporting)throw new Error('请等待当前计算或交付完成');if(s.invalidCount)throw new Error('请先修正当前生产工作区的 JSON 编辑');return s;}
  function begin({needsPreview=false}={}){
    available();if(needsPreview&&(!preview||!ticket||!controller.canReplace(ticket)))fail('STRUCTURE_PREVIEW_STALE','请重新预览当前模型；预览后的工作区修改已保留。');
    const operation=++sequence;ticket=controller.beginReplacement();busy=true;lastError='';notify();return {operation,ticket};
  }
  function current(operation){if(operation.operation!==sequence||!controller.canReplace(operation.ticket))fail('STRUCTURE_OPERATION_STALE','读取或核对期间输入已变化，当前工作保持不变，请重新预览。');}
  async function read(operation,workspace){
    const records=await readCurrent();current(operation);const result=await assertCurrentStructuralModel(workspace,records);current(operation);return result;
  }
  async function stillSame(operation,workspace,expected){const fresh=await read(operation,workspace);if(!await same(fresh,expected))fail('STRUCTURE_SOURCE_CHANGED','核对期间项目、所选模型或保存版本已变化，当前输入保持不变，请重新绑定并预览。');current(operation);return fresh;}
  async function operate(operation,action){
    try{return await action();}catch(error){if(operation.operation===sequence){lastError=error.message??String(error);phase='error';}throw error;}
    finally{if(operation.operation===sequence){busy=false;notify();}}
  }
  async function prepare(){
    const operation=begin(),workspace=controller.state().workspace;
    return operate(operation,async()=>{
      const before=await read(operation,workspace),result=await previewStructuralWorkflow(workspace);current(operation);
      await stillSame(operation,workspace,before);preview=result;source=before;conditions={};conditionFile=null;phase='ready';
      return state();
    });
  }
  async function loadConditionsFile(file){
    const operation=begin({needsPreview:true}),workspace=controller.state().workspace;
    return operate(operation,async()=>{
      if(!file||typeof file.text!=='function'||!Number.isFinite(file.size)||file.size<0||file.size>16*1024*1024)throw new TypeError('请选择不超过16 MiB的工程条件 JSON 文件');
      await stillSame(operation,workspace,source);
      const raw=await file.text();current(operation);if(utf8.encode(raw).length!==file.size)throw new TypeError('条件文件须为无 BOM 的完整 UTF-8 JSON，读取字节数不一致，未应用输入');
      const parsed=readStructuralConditionsDocument(raw,preview),combined=chainMode(workspace,preview)==='update'?effectiveConditions(workspace,preview,parsed):parsed;
      // Existing core validates explicit sources, object coverage and full models.
      await applyStructuralWorkflow(createDesignProduction({project:workspace.project,name:workspace.name}),preview,{conditions:combined});current(operation);
      await stillSame(operation,workspace,source);
      conditions=parsed;conditionFile={name:text(file.name??'structure-conditions.json','条件文件名',500),sha256:await sha256(raw),bytes:utf8.encode(raw).length,fieldCount:Object.keys(parsed).length};current(operation);phase='ready';return state();
    });
  }
  async function apply(){
    const initial=state();if(!initial.canApply)throw new Error(initial.mode==='update'&&!conditionFile?'本范围已有结构链，请载入明确条件后更新；原任务不会重复创建。':'请先取得当前模型预览并核对工程条件');
    const operation=begin({needsPreview:true}),workspace=controller.state().workspace,mode=chainMode(workspace,preview);
    return operate(operation,async()=>{
      await stillSame(operation,workspace,source);
      let next;
      if(mode==='add')next=await applyStructuralWorkflow(workspace,preview,{conditions});
      else{
        const combined=effectiveConditions(workspace,preview,conditions),validated=await applyStructuralWorkflow(createDesignProduction({project:workspace.project,name:workspace.name}),preview,{conditions:combined});
        current(operation);
        for(const expected of validated.tasks){
          const actual=workspace.tasks.find(t=>t.id===expected.id),fields=['toolId','input','projectKey','objectIds','spaceIds','dependsOn','bindings'];
          if(!actual||!await same(Object.fromEntries(fields.map(k=>[k,actual[k]])),Object.fromEntries(fields.map(k=>[k,expected[k]]))))fail('STRUCTURE_CHAIN_CHANGED','已有结构链的输入或绑定已被修改，当前任务保持不变；请在参数与任务编辑区核对。');
        }
        next=clone(workspace);
        for(const field of preview.conditions){
          if(!Object.hasOwn(conditions,field.key))continue;
          const parameterId=preview.parameterPrefix+'-condition-'+field.key,i=next.parameters.findIndex(p=>p.id===parameterId),value=validated.parameters.find(p=>p.id===parameterId);
          if(i<0)fail('STRUCTURE_CHAIN_CHANGED','已有结构链缺少参数登记，未自动覆盖或补造。');
          next.parameters[i]={...next.parameters[i],value:clone(value.value),status:value.status,source:value.source,confirmedBy:value.confirmedBy};
        }
        next=normalizeDesignProduction(next);
      }
      current(operation);
      if(conditionFile){const sourceId='structure-conditions-'+conditionFile.sha256;if(!next.sources.some(s=>s.id===sourceId))next.sources.push({id:sourceId,name:conditionFile.name,format:STRUCTURAL_CONDITIONS_FORMAT,version:'1',sha256:conditionFile.sha256,status:'received',note:'显式读取的条件 JSON；绑定模型 '+preview.project.sha256+'。实际参数和逐项来源保存在本工作区。'});}
      await stillSame(operation,workspace,source);current(operation);
      controller.edit(w=>{const revision=w.revision;Object.assign(w,next);w.revision=revision;},{clearEditors:['parameters','sources']});
      ticket=controller.beginReplacement();phase='applied';conditionFile=null;conditions={};
      return {mode,taskIds:clone(preview.taskIds),missingConditionCount:controller.state().workspace.parameters.filter(p=>p.id.startsWith(preview.parameterPrefix+'-condition-')&&p.status==='missing').length};
    });
  }
  function conditionsDocument(){
    if(!preview||!ticket||!controller.canReplace(ticket)||phase==='error')throw new Error('请先重新预览当前模型再下载条件模板');
    return createStructuralConditionsDocument(preview);
  }
  return {state,preview:prepare,loadConditionsFile,apply,conditionsDocument};
}

function torsionReferenceHTML(candidate){
  const ref=candidateTorsionReference(candidate);
  return ref?'<br><small>未确认几何 J 参考：'+escapeHTML(display(ref.geometricJm4))+' m⁴（不进入求解）</small>':'<br><small>此截面无支持的闭式 J 参考</small>';
}
function display(value){return Array.isArray(value)?'['+value.map(v=>Number(v.toPrecision(9))).join(', ')+']':typeof value==='number'?String(Number(value.toPrecision(9))):String(value??'待补');}
export function structuralWorkflowPreviewHTML(s){
  const e=escapeHTML,p=s.preview;if(!p)return '<p class="muted">读取当前项目已保存的 BIM，预览实际梁柱和需要补充的分析条件。</p>';
  const candidates=p.candidates.map(c=>'<tr><td>'+e(c.name)+'<br><small>'+e(c.objectId)+'</small></td><td>'+e(c.category)+'<br>'+e(c.axis.method)+'</td><td>'+e(display(c.axis.start))+'<br>→ '+e(display(c.axis.end))+'</td><td>'+e(display(c.axis.lengthM))+'</td><td>A '+e(display(c.geometricSection.A))+' m²<br>Iy '+e(display(c.geometricSection.Iy))+' m⁴<br>Iz '+e(display(c.geometricSection.Iz))+' m⁴<br>J 待确定'+torsionReferenceHTML(c)+'</td></tr>').join('');
  const excluded=p.unsupported.map(o=>'<li><strong>'+e(o.name)+'</strong> · '+e(o.category)+' · '+e(o.objectId)+'：'+e(o.reason)+'</li>').join('');
  const conditions=p.conditions.map(f=>{const v=s.conditions[f.key];return '<tr><td>'+e(f.label)+'</td><td>'+e(f.unit)+'</td><td>'+(!v||v.value===null?'待补':v.status==='confirmed'?'已有确认记录':'显式暂定')+'</td><td>'+e(v?.source??'')+'</td></tr>';}).join('');
  return '<div class="production-structure-summary"><strong>'+e(p.project.name)+'</strong> · 模型修订 '+p.project.revision+' · 支持梁柱 '+p.candidates.length+' 个 · 本次范围外 '+p.unsupported.length+' 个<p>仅建立所选梁柱的线性杆系阶段任务；墙板、基础、整体抗震和完整构件设计另行处理。</p></div>'+
    (s.stale?'<p class="production-warning">预览后输入已变化，请重新读取预览；尚未覆盖任何当前输入。</p>':'')+
    '<div class="production-table-scroll"><table><thead><tr><th>实际构件</th><th>类别 / 轴线</th><th>世界端点 m</th><th>长度 m</th><th>几何截面候选</th></tr></thead><tbody>'+candidates+'</tbody></table></div>'+
    '<details class="production-structure-exclusions"'+(p.unsupported.length?' open':'')+'><summary>未纳入本次杆系的对象 · '+p.unsupported.length+' 个</summary><ul>'+excluded+'</ul></details>'+
    '<h3>需要明确的工程条件</h3><p>几何候选没有自动转成分析输入。材料、支座、荷载、连接、有效截面和组合均须填写来源；缺项仍可建立任务并保持阻断。</p>'+
    '<div class="production-table-scroll"><table><thead><tr><th>条件</th><th>单位 / 数据</th><th>本次载入</th><th>来源</th></tr></thead><tbody>'+conditions+'</tbody></table></div>'+
    (s.conditionFile?'<p class="production-structure-file">已读取 '+e(s.conditionFile.name)+' · '+s.conditionFile.fieldCount+' 类条件；点击应用后进入当前工作区。</p>':'')+
    '<details><summary>实际几何参考与来源摘要</summary><p>模型 SHA-256：'+e(p.project.sha256)+'</p><p>完全重合的端点组 '+p.geometryDraft.coincidentEndpointGroups.length+' 个，尚未合并。有效截面 J、节点支承和材料均保持待补。闭式几何 J 仅适用于实心矩形、圆及同心圆环，不能代替有效抗扭刚度。</p><pre class="production-code">'+e(JSON.stringify(p.geometryDraft,null,2))+'</pre></details>';
}

/** Stage one explicitly selected rectangular plate in the existing workbench.
 * No synthetic engineering conditions, no new store, no implicit rebind.
 */
export function createPlateWorkflowController(controller,{readCurrent,onChange=()=>{}}){
  if(typeof readCurrent!=='function')throw new TypeError('需要当前模型读取函数');
  let ticket=null,source=null,candidates=[],excluded=[],busy=false,error='',phase='empty',sequence=0;
  const state=()=>{
    const c=controller.state(),stale=!!source&&(!ticket||!controller.canReplace(ticket));
    return {source:clone(source),candidates:clone(candidates),excluded:clone(excluded),busy,error,phase:stale?'stale':phase,stale,
      canApply:!!source&&!stale&&!busy&&!c.busy&&!c.exporting&&!c.invalidCount&&phase==='ready'&&candidates.length>0};
  };
  const notify=()=>onChange(state());
  function available(){const c=controller.state();if(busy||c.busy||c.exporting||c.invalidCount)throw new Error('请先完成当前操作并修正无效输入');return c;}
  function current(op){if(op.seq!==sequence||!controller.canReplace(op.ticket))fail('PLATE_PREVIEW_STALE','读取期间输入已改变，请重新预览；未覆盖现有工作。');}
  async function read(op,w){const records=await readCurrent();current(op);const result=await assertCurrentStructuralModel(w,records);current(op);return result;}
  async function operation(action){
    const w=available().workspace,op={seq:++sequence,ticket:controller.beginReplacement()};ticket=op.ticket;busy=true;error='';notify();
    try{return await action(op,w);}catch(e){if(op.seq===sequence){phase='error';error=e.message??String(e);}throw e;}
    finally{if(op.seq===sequence){busy=false;notify();}}
  }
  async function preview(){
    return operation(async(op,w)=>{
      const before=await read(op,w),p=normalizeBuildingProject(w.project),ok=[],no=[];
      for(const o of listBimObjects(p).filter(o=>['slab','foundation'].includes(o.category))){
        const info={objectId:o.id,name:o.name,category:o.category,levelId:o.levelId};
        try{const g=inspectRectangularPlateObject(p,o);
          const existing=w.tasks.some(t=>t.toolId==='structure.plate.bim'&&(t.objectIds.includes(o.id)||t.input.objectId===o.id));
          if(existing)no.push({...info,reason:'已有该对象的板分析任务；在统一任务区核对，禁止重复或隐式替换。'});
          else ok.push({...info,lengthM:g.a,widthM:g.b,thicknessM:g.t,origin:[g.building.x+g.corner[0],g.building.y+g.corner[1],g.level.elevation+g.z+g.t/2]});
        }catch(e){no.push({...info,reason:e.message});}
      }
      const after=await read(op,w);if(!await same(before,after))fail('PLATE_SOURCE_CHANGED','读取期间已保存的项目或模型发生变化，请重新预览。');current(op);
      source=before;candidates=ok;excluded=no;phase='ready';return {candidates:clone(ok),excluded:clone(no),source:clone(before)};
    });
  }
  async function apply(objectId,geometrySource){
    if(!state().canApply)fail('PLATE_PREVIEW_STALE','请先取得当前模型板候选预览。');
    const selection=id(objectId,'板对象ID'),basis=text(geometrySource,'几何及结构用途依据',2500);
    if(!candidates.some(c=>c.objectId===selection))fail('PLATE_SCOPE','所选对象未通过本次矩形板几何预览。');
    return operation(async(op,w)=>{
      const fresh=await read(op,w);if(!await same(fresh,source))fail('PLATE_SOURCE_CHANGED','已保存的工程来源改变，请重新预览。');current(op);
      const p=normalizeBuildingProject(w.project),o=listBimObjects(p).find(x=>x.id===selection);
      inspectRectangularPlateObject(p,o);
      if(w.tasks.some(t=>t.toolId==='structure.plate.bim'&&(t.objectIds.includes(selection)||t.input.objectId===selection)))fail('PLATE_DUPLICATE','已有该对象的板任务，原任务保持不变。');
      const taskId='project-plate-'+(await hashJSON({projectSHA256:fresh.modelSHA256,objectId:selection})).slice(0,24);
      if(w.tasks.some(t=>t.id===taskId))fail('PLATE_DUPLICATE','板任务 ID 冲突，未自动覆盖。');
      const task=createProductionTask('structure.plate.bim',{taskId,project:p});
      task.objectIds=[selection];Object.assign(task.input,{objectId:selection,expectedProjectSHA256:fresh.modelSHA256,geometrySource:basis});
      // createProductionTask's generic blank array retains one item; preserve all three explicit DOFs.
      for(const edge of Object.values(task.input.edgeRestraints))edge.fixed=[null,null,null];
      task.basis={status:'provisional',source:'所选模型 '+fresh.modelSHA256+' / '+selection+'；几何及结构用途依据：'+basis+'；材料、压力、支承、地基和网格待补。'};
      const next=normalizeDesignProduction({...w,tasks:[...w.tasks,task]});
      const last=await read(op,w);if(!await same(last,fresh))fail('PLATE_SOURCE_CHANGED','应用前工程来源发生变化，现有任务保持不变。');current(op);
      controller.edit(workspace=>{const revision=workspace.revision;Object.assign(workspace,next);workspace.revision=revision;});
      phase='applied';ticket=controller.beginReplacement();return {taskId,objectId:selection};
    });
  }
  return {state,preview,apply};
}
export function plateWorkflowPreviewHTML(s){
  const e=escapeHTML;
  if(!s.source)return '<p class="muted">先核对本项目已保存模型，再选择矩形板。</p>';
  const rows=s.candidates.map(c=>'<tr><td>'+e(c.name)+'<br><small>'+e(c.objectId)+'</small></td><td>'+e(c.category)+' · '+e(c.levelId)+'</td><td>'+e(display(c.lengthM))+' × '+e(display(c.widthM))+' × '+e(display(c.thicknessM))+'</td><td>'+e(display(c.origin))+'</td></tr>').join('');
  return '<p>当前模型完整摘要：'+e(s.source.modelSHA256)+'。仅几何筛查；结构用途及条件须另行复核。</p>'+
    '<div class="production-table-scroll"><table><thead><tr><th>候选对象</th><th>类别 / 楼层</th><th>长×宽×厚 (m)</th><th>中面原点 (m)</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
    '<details'+(s.excluded.length?' open':'')+'><summary>不纳入此批 · '+s.excluded.length+'</summary><ul>'+s.excluded.map(c=>'<li>'+e(c.name)+' · '+e(c.objectId)+'：'+e(c.reason)+'</li>').join('')+'</ul></details>';
}
