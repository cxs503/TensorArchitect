import {normalizeBuildingProject, applyBuildingCommands, saveBuildingVersion, restoreBuildingVersion} from './core/building-project.js';
import {parseBuildingProject, serializeBuildingProject} from './core/building-io.js';
import {openBuildingLibrary} from './core/building-library.js';
import {BuildingSession} from './core/building-session.js';
import {BIM_CATEGORIES} from './core/bim-schema.js';
import {enableBimProject, createBimProject, createBimDemoProject, applyBimCommands, listBimObjects, bimQuantities,
  runBimChecks, createBimIssueFromClash, compareBimProjects, exportBimQuantitiesCSV} from './core/bim-model.js';
import {browserSHA256} from './core/browser-ids.js';
import * as BIMExchange from './core/bim-exchange.js';
import {BimViewer, BIM_DISCIPLINE_COLOURS, matchesBimFilters} from './bim-viewer.js';
import {installBimWorkspace} from './bim-workspace-ui.js';
import {federationObjects} from './core/bim-federation.js';
import {readPlatformProjectContext} from './core/platform-project.js';
import {adoptLocalWorkspace, getPlatformLibrary, loadProjectModel, projectHref, registerProjectNavigationGuard, prepareProjectNavigation, requireModelConnection, announceProjectSave} from './core/project/browser-context.js';

const ACTIVE_DOCUMENT_KEY = 'tensorarchitect-building-active-document-v1';
const clone = value => structuredClone(value);
const html = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const uid = prefix => prefix + '-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(0, 32);
const number = (value, digits = 2) => Number.isFinite(value) ? new Intl.NumberFormat('zh-CN', {maximumFractionDigits: digits}).format(value) : '—';
const date = value => new Intl.DateTimeFormat('zh-CN', {dateStyle: 'short', timeStyle: 'short', timeZone:'Asia/Shanghai'}).format(new Date(value));
const CATEGORY = Object.fromEntries(BIM_CATEGORIES.map(value => [value.id, value]));
const DISCIPLINES = {architecture: '建筑', structure: '结构', structural: '结构', mechanical: '暖通', electrical: '电气', plumbing: '给排水', coordination: '综合协调', other: '其他'};
const PHASES = {new: '新建', existing: '现状', demolished: '拆除'};
const ISSUE_STATUSES = {open: '待处理', 'in-progress': '处理中', resolved: '已解决', accepted: '已接受'};
const AUTHORED_CATEGORIES = ['column','beam','foundation','rebar','pipe','duct','cabletray','equipment','railing','furniture','slab','roof'];
const BASE_COLLECTIONS = {wall:'walls', door:'openings', window:'openings', space:'spaces'};
const option = (value, label, selected) => `<option value="${html(value)}"${String(value) === String(selected) ? ' selected' : ''}>${html(label)}</option>`;
const options = (items, selected, empty = null) => (empty === null ? '' : option('', empty, selected)) + items.map(item => option(item.id, item.name || item.label || item.id, selected)).join('');
const field = (name, label, value = '', {type = 'text', step = 'any', required = false, disabled = false, maxLength = 120, span = false} = {}) => `<label class="field${span ? ' span-2' : ''}"><span>${html(label)}</span><input name="${html(name)}" type="${type}" value="${html(value ?? '')}"${type === 'number' ? ` step="${step}"` : ` maxlength="${maxLength}"`}${required ? ' required' : ''}${disabled ? ' disabled' : ''}></label>`;
const selectField = (name, label, contents) => `<label class="field"><span>${html(label)}</span><select name="${name}">${contents}</select></label>`;
const textField = (name, label, value = '', rows = 3, maxLength = 4000) => `<label class="field"><span>${html(label)}</span><textarea name="${name}" rows="${rows}" maxlength="${maxLength}">${html(value)}</textarea></label>`;

/** Whole-document history uses the canonical validator and leaves revision
 * numbers monotonic. Failed edits never enter either history stack. */
export function createBimHistory(initial, {limit = 40, normalize = normalizeBuildingProject} = {}) {
  let current = normalize(initial), undo = [], redo = [];
  const install = value => {
    const next = normalize(value);
    next.revision = Math.max(current.revision + 1, next.revision);
    current = normalize(next);
    return clone(current);
  };
  return {
    get project() { return clone(current); },
    get canUndo() { return undo.length > 0; },
    get canRedo() { return redo.length > 0; },
    replace(value) {
      const next = normalize(value);
      if (JSON.stringify(next) === JSON.stringify(current)) return clone(current);
      undo.push(clone(current)); if (undo.length > limit) undo.shift();
      redo = [];
      return install(next);
    },
    undo() {
      if (!undo.length) return clone(current);
      const previous = undo.pop(); redo.push(clone(current));
      return install(previous);
    },
    redo() {
      if (!redo.length) return clone(current);
      const next = redo.pop(); undo.push(clone(current));
      return install(next);
    },
    reset(value) { current = normalize(value); undo = []; redo = []; return clone(current); },
  };
}

function numeric(value, label) {
  if (typeof value === 'string' && value.trim() === '') throw new Error(label + '不能为空。');
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error(label + '需要有限数值。');
  return result;
}

function ringFromText(value) {
  return value.trim().split(/\n+/).map((line, index) => {
    const values = line.trim().split(/[,，\s]+/);
    if (values.length !== 2) throw new Error('轮廓第 ' + (index + 1) + ' 行需要 X、Y 两个坐标。');
    return values.map(part => numeric(part, '轮廓坐标'));
  });
}

export function parseBimGeometryForm(values) {
  const get = (key, label = key) => numeric(values[key], label);
  if (values.geometryKind === 'box') return {kind: 'box', x:get('x'), y:get('y'), z:get('z'), width:get('width','宽度'), depth:get('depth','进深'), height:get('height','高度'), rotation:get('rotation','旋转角度')};
  if (values.geometryKind === 'extrusion') return {kind:'extrusion', profile:ringFromText(values.profile || ''), holes:(values.holes || '').trim() ? values.holes.trim().split(/\n\s*\n/).map(ringFromText) : [], z:get('extrusionZ','底标高'), height:get('extrusionHeight','拉伸高度')};
  if (values.geometryKind === 'segment') {
    const result = {kind:'segment', start:['sx','sy','sz'].map(key=>get(key)), end:['ex','ey','ez'].map(key=>get(key)), section:values.section, wallThickness:get('wallThickness','壁厚')};
    if (values.section === 'circle') result.diameter=get('diameter','外径');
    else if (values.section === 'rectangle') Object.assign(result,{width:get('segmentWidth','截面宽度'),height:get('segmentHeight','截面高度')});
    else throw new Error('请选择圆形或矩形截面。');
    if(values.transverseBores?.trim()){
      result.transverseBores=values.transverseBores.trim().split(/\r?\n/).map(line=>{
        const fields=line.split(/[,，]/u).map(value=>value.trim());
        if(fields.length!==4)throw new Error('每个横孔须填写编号、轴向里程、孔心高差和直径');
        return {id:fields[0],station:numeric(fields[1],'轴向里程'),offsetZ:numeric(fields[2],'孔心高差'),diameter:numeric(fields[3],'孔径')};
      });
    }
    return result;
  }
  throw new Error('请选择支持的几何类型。');
}

export function defaultBimElement(project, category, {levelId = project.levels[0]?.id, id = uid('E')} = {}) {
  if (!AUTHORED_CATEGORIES.includes(category)) throw new Error('此类别请在建筑工作台中编辑。');
  const level = project.levels.find(value => value.id === levelId) || project.levels[0];
  const heights = Math.max(2, level.height - level.slabThickness);
  const box = {kind:'box',x:2,y:2,z:0,width:.4,depth:.4,height:heights,rotation:0};
  let geometry = box;
  if (category === 'beam') geometry = {kind:'segment',start:[2,2,heights-.35],end:[8,2,heights-.35],section:'rectangle',width:.3,height:.5,wallThickness:0};
  if (category === 'rebar') geometry = {kind:'segment',start:[2,2,heights-.5],end:[8,2,heights-.5],section:'circle',diameter:.02,wallThickness:0};
  if (category === 'foundation') geometry = {...box,x:1.5,y:1.5,z:-.6,width:1.4,depth:1.4,height:.6};
  if (category === 'pipe') geometry = {kind:'segment',start:[2,3,2.5],end:[9,3,2.5],section:'circle',diameter:.15,wallThickness:.01};
  if (category === 'duct') geometry = {kind:'segment',start:[2,3,2.7],end:[9,3,2.7],section:'rectangle',width:.6,height:.3,wallThickness:.01};
  if (category === 'cabletray') geometry = {kind:'segment',start:[2,4,2.4],end:[9,4,2.4],section:'rectangle',width:.3,height:.1,wallThickness:.005};
  if (category === 'equipment') geometry = {...box,width:1.4,depth:.8,height:1.3};
  if (category === 'railing') geometry = {kind:'segment',start:[2,2,.55],end:[6,2,.55],section:'rectangle',width:.05,height:1.1,wallThickness:0};
  if (category === 'furniture') geometry = {...box,width:1.2,depth:.7,height:.75};
  if (category === 'slab' || category === 'roof') geometry = {kind:'extrusion',profile:[[2,2],[8,2],[8,6],[2,6]],holes:[],z:category === 'roof'?heights:0,height:.2};
  return {id,name:(CATEGORY[category]?.label || category) + ' ' + (project.bim?.elements.filter(value=>value.category===category).length + 1 || 1),category,levelId:level.id,
    typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'',classification:null,properties:[],geometry};
}

function authoredData(project, object) {
  if (object.source === 'bim') return project.bim.elements.find(value => value.id === object.id);
  return project.bim?.assignments.find(value => value.objectId === object.id) || {objectId:object.id,typeId:null,materialId:null,systemId:null,phase:'new',classification:null,properties:[]};
}

export function bimPropertyValue(type, value) {
  if (type === 'number') return numeric(value, '属性值');
  if (type === 'boolean') {
    if (['true','1','是'].includes(String(value).trim().toLowerCase())) return true;
    if (['false','0','否'].includes(String(value).trim().toLowerCase())) return false;
    throw new Error('布尔属性请输入 true / false 或 是 / 否。');
  }
  return String(value);
}

export async function bootBimWorkbench(documentRoot = document) {
  const $ = id => documentRoot.getElementById(id);
  $('main').inert=true;
  const state = {project:null,objects:[],quantities:null,checks:null,selection:null,page:'model',filters:{levelId:'',discipline:'',category:'',search:''},
    materialId:null,typeId:null,documentBusy:false,checking:false,history:null,versionId:'',dirtyForms:false,formDrafts:new Map()};
  let library = null, session = null, channel = null, toastTimer, workspace = null, platformProject = null, activeDocumentId = null, navigatingRecord = false;
  const showError = error => { $('error-banner').textContent = error?.message || String(error || ''); $('error-banner').hidden = !error; };
  const toast = message => { clearTimeout(toastTimer);$('toast').textContent=message;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,4200); };
  const attempt = task => Promise.resolve().then(()=>{showError(null);return task();}).catch(showError);
  const requireBim = () => {if (!state.project.bim) throw new Error('请先为此建筑项目启用 BIM。');};
  const download = (name, content, mime = 'application/octet-stream') => {
    const blob = new Blob([content], {type:mime}), url = URL.createObjectURL(blob), a = documentRoot.createElement('a');
    a.href=url;a.download=name;documentRoot.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const filename = extension => (state.project.name.replace(/[\\/:*?"<>|]/g,'_').slice(0,70) || 'BIM-project') + extension;
  const saveJson = () => download(filename('.json'),serializeBuildingProject(state.project),'application/json');
  function captureForm(form) {
    if(!form?.dataset.draftKey || form.dataset.dirty!=='true')return;
    state.formDrafts.set(form.dataset.draftKey,{markup:form.innerHTML,values:[...form.elements].filter(input=>input.name).map(input=>({name:input.name,value:input.value,checked:input.checked}))});
    state.dirtyForms=true;
  }
  function restoreForm(form,key) {
    form.dataset.draftKey=key;form.dataset.dirty='false';
    const draft=state.formDrafts.get(key);if(!draft)return;
    if(key.startsWith('type:') || form.dataset.restoreMarkup==='true')form.innerHTML=draft.markup;
    for(const item of draft.values){const input=form.elements.namedItem(item.name);if(!input||!('value' in input))continue;input.value=item.value;if(input.type==='checkbox')input.checked=item.checked;}
    if(form.elements.geometryKind)for(const group of form.querySelectorAll('[data-geometry-fields]'))group.hidden=group.dataset.geometryFields!==form.elements.geometryKind.value;
    form.dataset.dirty='true';state.dirtyForms=true;
  }
  function clearFormDraft(form) {
    if(form.dataset.draftKey)state.formDrafts.delete(form.dataset.draftKey);
    form.dataset.dirty='false';state.dirtyForms=state.formDrafts.size>0;
  }
  function persistenceChanged(status) {
    const labels={saved:'已保存到本机 · 修订 '+status.revision,saving:'正在保存到本机…',conflict:'存在其他标签的新修订',error:'当前修改尚未保存',unavailable:'当前修改仅在本页 · 请下载文件'};
    $('save-status').textContent=labels[status.state] || labels.unavailable;
    $('storage-warning').hidden=!['conflict','error','unavailable'].includes(status.state);
    $('storage-warning-message').textContent=status.error?.message || '项目库不可用。当前内容保留在页面内，可下载完整项目文件。';
    $('storage-fork').disabled=!library;$('storage-reload').disabled=!status.id;$('storage-retry').disabled=!status.id || status.state==='conflict';
  }
  function remember(record) {
    try {localStorage.setItem(ACTIVE_DOCUMENT_KEY,record.id);} catch {}
    $('building-link').href=projectHref('./building.html',platformProject,{buildingDocumentId:record.id});
    $('construction-link').href=projectHref('./construction.html',platformProject,{buildingDocumentId:record.id});
  }
  function createSession(record) {
    $('import-report').replaceChildren();$('import-report').hidden=true;
    session=new BuildingSession(library,{onChange:persistenceChanged,onCommit:committed=>{
      channel?.postMessage({id:committed.id,revision:committed.revision});
      announceProjectSave('building',committed.revision);
      if(state.page==='library')refreshLibrary().catch(showError);
    }});
    session.attach(record);remember(record);
  }
  async function openRecord(record,beforeNavigate) {
    if (!record) throw new Error('项目记录不存在。');
    if (record.id !== activeDocumentId) {
      navigatingRecord=true;
      try{await prepareProjectNavigation('./bim.html');}finally{navigatingRecord=false;}
      const project=await adoptLocalWorkspace('building',record.id,{name:record.project.name,preferCurrent:false,activate:false});
      beforeNavigate?.(record.id);
      location.assign(projectHref('./bim.html',project,{buildingDocumentId:record.id}));
      return;
    }
    state.project=normalizeBuildingProject(record.project);state.history=createBimHistory(state.project);
    state.selection=null;state.checks=null;state.versionId='';state.filters={levelId:'',discipline:'',category:'',search:''};state.dirtyForms=false;state.formDrafts.clear();
    for(const form of documentRoot.querySelectorAll('form[data-draft-key]'))form.dataset.dirty='false';
    session ? session.attach(record) : createSession(record);remember(record);render();
  }
  async function documentOperation(task) {
    if (state.documentBusy) throw new Error('正在处理项目文件，请稍候。');
    assertAppliedForms();
    state.documentBusy=true;
    try {if(session?.status.dirty)await session.flush();return await task();}
    finally {state.documentBusy=false;}
  }
  function assertAppliedForms() {
    if(state.dirtyForms || state.formDrafts.size || (state.project && $('project-name').value!==state.project.name)) {
      throw Object.assign(new Error('当前 BIM 表单仍有未应用输入，请先应用或重置表单后再切换项目或入口。'),{code:'UNSAVED_PROJECT_WORK'});
    }
  }
  function updateProject(next, message = '已更新项目') {
    if (state.documentBusy) throw new Error('正在切换项目，请等待文件操作完成。');
    state.project=state.history.replace(next);state.checks=null;state.dirtyForms=state.formDrafts.size>0;
    session ? session.enqueue(state.project) : persistenceChanged({state:'unavailable'});
    showError(null);render();if(message)toast(message);
  }
  const bimCommands = (commands, message) => {requireBim();updateProject(applyBimCommands(state.project,commands,{expectedRevision:state.project.revision,allowUnlock:true}),message);};
  const currentObject = () => state.objects.find(value=>value.id===state.selection);
  function selectObject(id, showModel = false) {
    if (!state.objects.some(value=>value.id===id)) throw new Error('此对象当前不存在。');
    state.selection=id;state.dirtyForms=state.formDrafts.size>0;
    if(showModel){state.filters={levelId:'',discipline:'',category:'',search:''};page('model');}
    renderModel();
  }
  function page(name) {
    state.page=name;
    for(const section of documentRoot.querySelectorAll('.workspace-page'))section.hidden=section.id!=='page-'+name;
    for(const button of documentRoot.querySelectorAll('[data-page]'))button.setAttribute('aria-current',button.dataset.page===name?'page':'false');
    if(name==='coordination')renderChecks();
    if(name==='library')refreshLibrary().catch(showError);
    if(name==='model')viewer.resize();
  }

  try {
    const context=readPlatformProjectContext();
    library=await openBuildingLibrary();
    let record=await loadProjectModel(context.projectId);
    if(context.projectId&&!record){requireModelConnection();library.close();return {needsModel:true};}
    let preferred=null;
    if(!record)try {preferred=localStorage.getItem(ACTIVE_DOCUMENT_KEY);}catch{}
    if(!record&&preferred)record=await library.get(preferred);
    if(!record){const all=await library.list();record=all[0]?await library.get(all[0].id):await library.create(createBimDemoProject());}
    platformProject=context.projectId?await(await getPlatformLibrary()).get(context.projectId):await adoptLocalWorkspace('building',record.id,{name:record.project.name});
    activeDocumentId=record.id;
    state.project=normalizeBuildingProject(record.project);state.history=createBimHistory(state.project);createSession(record);
  } catch(error) {
    persistenceChanged({state:'error',error});showError(new Error('项目载入未完成，原始存档保持原样。'+error.message));
    library?.close();return {error};
  }
  const unregisterNavigation=registerProjectNavigationGuard(async()=>{
    if(state.documentBusy&&!navigatingRecord)throw new Error('正在处理 BIM 项目文件，请等待完成后切换。');
    assertAppliedForms();
    if(!session)throw new Error('当前 BIM 内容尚未写入本机，请先下载项目文件。');
    await session.flush();
  });
  if(typeof BroadcastChannel!=='undefined'){
    channel=new BroadcastChannel('tensorarchitect-building-documents');
    channel.onmessage=event=>{if(event.data?.id===session?.record?.id&&event.data.revision>session.record.revision)session.inspectExternalChange().catch(showError);};
  }
  const viewer=new BimViewer($('bim-canvas'),{onSelect:(_kind,id)=>attempt(()=>selectObject(id)),onVisibleCount:count=>{$('viewer-empty').hidden=count>0;$('view-caption').textContent=(state.project.bim?'建筑 · 结构 · 机电':'建筑模型')+' / '+count+' 个视图对象';}});
  const disciplineItems=Array.from(new Set(BIM_CATEGORIES.map(value=>value.discipline))).map(id=>({id,name:DISCIPLINES[id]||id}));
  $('discipline-filter').innerHTML=options(disciplineItems,'','全部专业');
  $('category-filter').innerHTML=options(BIM_CATEGORIES,'','全部类别');
  $('quantity-category').innerHTML=options(BIM_CATEGORIES,'','全部类别');
  $('add-kind').innerHTML=options(AUTHORED_CATEGORIES.map(id=>({id,name:CATEGORY[id]?.label||id})),'column');
  $('issue-form').elements.discipline.innerHTML=options([{id:'coordination',name:'综合协调'},...disciplineItems],'coordination');
  $('property-form').elements.type.querySelector('[value="string"]').value='text';
  $('issue-filter').insertAdjacentHTML('beforeend',option('in-progress','处理中',''));
  const exchangeHelp='原生 IFC 支持受检往返；第三方 IFC 请在“外部模型”中导入为保留原始 GUID 与属性的参考模型。BCF 2.1 支持原生和参考模型的问题引用。';
  $('exchange-capabilities').textContent=exchangeHelp;

  function refreshData() {
    state.objects=[...listBimObjects(state.project),...federationObjects(state.project)];state.quantities=bimQuantities(state.project);
    if(!state.objects.some(value=>value.id===state.selection))state.selection=state.objects[0]?.id || null;
  }
  function render() {
    refreshData();$('project-name').value=state.project.name;$('revision-label').textContent='模型修订 '+state.project.revision;
    $('schema-badge').textContent=(state.project.bim?'BIM':'建筑')+(['validation-example','bim-demonstrator'].includes(state.project.provenance.kind)?' · 验证示例':' · 项目输入');$('upgrade-banner').hidden=Boolean(state.project.bim);
    $('undo').disabled=!state.history.canUndo;$('redo').disabled=!state.history.canRedo;
    for(const id of ['add-element','new-material','new-type','run-checks','export-bcf','export-bundle'])$(id).disabled=!state.project.bim;
    renderModel();renderInformation();renderQuantities();renderVersions();
    if(state.page==='coordination')renderChecks();
    const openIssues=state.project.bim?.issues.filter(value=>!['resolved','accepted'].includes(value.status)).length || 0;
    $('nav-issue-count').textContent=openIssues;workspace?.render();
  }
  function stat(label,value,unit='',detail='') {return `<div class="stat"><span class="stat-label">${html(label)}</span><strong class="stat-value">${html(value)}${unit?`<small>${html(unit)}</small>`:''}</strong>${detail?`<span class="stat-detail">${html(detail)}</span>`:''}</div>`;}
  function renderModel() {
    $('level-filter').innerHTML=options(state.project.levels,state.filters.levelId,'全部楼层');
    $('discipline-filter').value=state.filters.discipline;$('category-filter').value=state.filters.category;$('object-search').value=state.filters.search;
    const filtered=state.objects.filter(value=>matchesBimFilters(value,state.filters));
    $('object-count').textContent=filtered.length+' / '+state.objects.length;
    const groups=state.project.levels.map(level=>({level,objects:filtered.filter(value=>value.levelId===level.id&&value.source!=='ifc-reference')})).filter(group=>group.objects.length);
    for(const model of state.project.bim?.federation?.models??[]){const objects=filtered.filter(o=>o.sourceModelId===model.id);if(objects.length)groups.push({level:{id:model.id,name:'IFC · '+model.name},objects});}
    $('object-tree').innerHTML=groups.map(group=>`<details class="tree-group" open><summary><span>${html(group.level.name)}</span><span>${group.objects.length}</span></summary>${group.objects.map(object=>`<button class="tree-object" data-select-object="${html(object.id)}" aria-pressed="${object.id===state.selection}"><i class="object-dot" style="background:${BIM_DISCIPLINE_COLOURS[object.discipline]||'#aebda0'}"></i><span class="tree-object-name">${html(object.name)}</span><small>${html(CATEGORY[object.category]?.label||object.category)}</small></button>`).join('')}</details>`).join('')||'<div class="empty-state">没有匹配对象。调整筛选或添加构件。</div>';
    const physical=state.objects.filter(value=>value.category!=='space'&&!value.assembly);
    const disciplines=new Set(physical.map(value=>value.discipline));
    $('model-stats').innerHTML=stat('模型构件',number(physical.length),'个')+stat('楼层',number(state.project.levels.length),'层')+stat('模型净体积',number(state.quantities.totals.netVolume),'m³','各构件独立计量')+stat('参与专业',disciplines.size,'类');
    $('view-caption').textContent=(state.project.bim?'建筑 · 结构 · 机电':'建筑模型')+' / '+filtered.length+' 个可见对象';
    viewer.setProject(state.project,{objects:state.objects,filters:state.filters,selection:state.selection,levelId:state.filters.levelId});
    renderInspector();
  }

  function geometryFields(geometry,category) {
    const box=geometry.kind==='box'?geometry:{x:2,y:2,z:0,width:1,depth:1,height:1,rotation:0};
    const segment=geometry.kind==='segment'?geometry:{start:[2,2,1],end:[7,2,1],section:'rectangle',width:.3,height:.3,diameter:.2,wallThickness:0};
    const extrusion=geometry.kind==='extrusion'?geometry:{profile:[[2,2],[6,2],[6,5],[2,5]],holes:[],z:0,height:.2};
    return selectField('geometryKind','几何形式',options([{id:'box',name:'矩形实体（可旋转）'},{id:'segment',name:'直线构件（可倾斜 / 中空）'},{id:'extrusion',name:'多边形拉伸（可含孔洞）'}],geometry.kind))+
      `<div data-geometry-fields="box"${geometry.kind==='box'?'':' hidden'}><div class="field-grid">${[['x','X / m'],['y','Y / m'],['z','底标高 Z / m'],['rotation','旋转 / °'],['width','宽度 / m'],['depth','进深 / m'],['height','高度 / m']].map(([key,label])=>field(key,label,box[key],{type:'number'})).join('')}</div></div>`+
      `<div data-geometry-fields="segment"${geometry.kind==='segment'?'':' hidden'}><div class="field-grid">${['x','y','z'].flatMap((axis,index)=>[field('s'+axis,'起点 '+axis.toUpperCase()+' / m',segment.start[index],{type:'number'}),field('e'+axis,'终点 '+axis.toUpperCase()+' / m',segment.end[index],{type:'number'})]).join('')}</div>${selectField('section','截面',options([{id:'rectangle',name:'矩形'},{id:'circle',name:'圆形'}],segment.section))}<div class="field-grid">${field('segmentWidth','截面宽 / m',segment.width??.3,{type:'number'})}${field('segmentHeight','截面高 / m',segment.height??.3,{type:'number'})}${field('diameter','外径 / m',segment.diameter??.2,{type:'number'})}${field('wallThickness','壁厚 / m（0 为实心）',segment.wallThickness??0,{type:'number'})}</div>${category==='beam'?textField('transverseBores','水平实心矩形梁的横向圆孔（每行编号、距起点里程 m、相对梁轴高差 m、直径 m）',(segment.transverseBores??[]).map(b=>[b.id,b.station,b.offsetZ,b.diameter].join(', ')).join('\n'),3):''}</div>`+
      `<div data-geometry-fields="extrusion"${geometry.kind==='extrusion'?'':' hidden'}><div class="field-grid">${field('extrusionZ','底标高 / m',extrusion.z,{type:'number'})}${field('extrusionHeight','拉伸高度 / m',extrusion.height,{type:'number'})}</div>${textField('profile','外轮廓（每行 X, Y）',extrusion.profile.map(value=>value.join(', ')).join('\n'),5)}${textField('holes','孔洞轮廓（各孔以空行分开）',extrusion.holes.map(ring=>ring.map(value=>value.join(', ')).join('\n')).join('\n\n'),4)}<p class="field-help">轮廓首尾自动闭合；孔洞位于外轮廓内。坐标相对本建筑。</p></div>`;
  }

  function renderInspector() {
    const object=currentObject(),form=$('object-form');
    captureForm(form);
    $('inspector-empty').hidden=Boolean(object);form.hidden=!object;
    $('property-form').hidden=!object||!state.project.bim;$('delete-element').hidden=object?.source!=='bim';$('duplicate-element').hidden=object?.source!=='bim';
    $('selection-kind').textContent=object?(CATEGORY[object.category]?.label||object.category):'未选择';$('selection-id').textContent=object?.id||'';
    if(!object){form.innerHTML='';$('property-list').innerHTML='';$('object-quantities').innerHTML='';return;}
    if(object.source==='ifc-reference'||object.source==='authoring'){
      $('property-form').hidden=true;
      form.innerHTML=field('readonlyName','构件名称',object.name,{disabled:true})+'<p class="field-help">'+(object.source==='ifc-reference'?'外部参考模型 · 保留原始属性与 GUID；受控转换在外部模型页执行。':'自由平面关联对象 · 几何由节点、宿主和构造类型共同生成。')+'</p>'+(object.source==='authoring'?'<button type="button" class="button primary full" id="edit-authoring-object">编辑关联对象</button>':'<p class="mono">IFC GUID: '+html(object.ifcGuid||'—')+'</p>');
      if(object.source==='authoring')$('edit-authoring-object').onclick=()=>workspace?.editAuthoringObject(object.id);
      const q=object.quantities;$('object-quantities').innerHTML=q?'<dl>'+[['净体积',q.netVolume,'m³'],['面积',q.area,'m²'],['长度',q.length,'m']].map(([label,value,unit])=>'<dt>'+label+'</dt><dd>'+number(value,3)+' '+unit+'</dd>').join('')+'</dl>':'';
      $('property-list').innerHTML=(object.properties||[]).map(p=>'<div class="property-row"><span>'+html(p.set+'.'+p.name)+'</span><span>'+html(p.value)+' '+html(p.unit||'')+'</span></div>').join('');return;
    }
    const metadata=authoredData(state.project,object),base=state.project[BASE_COLLECTIONS[object.category]]?.find(value=>value.id===object.id);
    const isBim=object.source==='bim',isEditable=Boolean(isBim||base);
    let content=object.locked?'<p class="locked-note">此构件或其父对象已锁定。先显式解锁再修改；父级锁定需在建筑工作台处理。</p>':'';
    content+=field('name','构件名称',object.name,{required:true,disabled:!isEditable});
    if(isBim){
      content+='<div class="field-grid">'+selectField('category','类别',options(AUTHORED_CATEGORIES.map(id=>({id,name:CATEGORY[id]?.label||id})),object.category))+selectField('levelId','所属楼层',options(state.project.levels,object.levelId))+'</div>';
      content+=geometryFields(metadata.geometry,object.category);
    }else if(base){
      const names={x:'X / m',y:'Y / m',width:'宽度 / m',depth:'进深 / m',x1:'起点 X / m',y1:'起点 Y / m',x2:'终点 X / m',y2:'终点 Y / m',thickness:'厚度 / m',height:'高度 / m',offset:'墙上偏移 / m',sill:'窗台高 / m'};
      content+='<div class="field-grid">'+Object.keys(names).filter(key=>key in base).map(key=>field(key,names[key],base[key],{type:'number'})).join('')+'</div>';
      if(base.levelId)content+=selectField('levelId','所属楼层',options(state.project.levels,base.levelId));
      if(base.wallId)content+=selectField('wallId','宿主墙',options(state.project.walls,base.wallId));
    }else content+='<p class="field-help">此对象由楼层或楼梯生成，几何随建筑模型更新；可在这里关联材料和信息。</p>';
    if(state.project.bim&&object.source==='base'&&object.id.startsWith('slab-'))content+='<button type="button" class="button full" data-replace-slab>转换为可编辑楼板 / 屋面</button><p class="field-help">保留当前位置、材料和属性，原派生板停用。承载楼梯洞口或存在问题引用时需先处理宿主关系。</p>';
    if(state.project.bim){
      const compatibleTypes=state.project.bim.types.filter(value=>value.category===object.category);
      content+=selectField('typeId','构件类型',options(compatibleTypes,metadata.typeId,'未关联类型'));
      content+=selectField('materialId','实例材料',options(state.project.bim.materials,metadata.materialId,'使用类型材料 / 未设置'));
      content+='<div class="field-grid">'+selectField('phase','施工阶段',options(Object.entries(PHASES).map(([id,name])=>({id,name})),metadata.phase))+selectField('systemId','机电系统',options(state.project.bim.systems,metadata.systemId,'未关联系统'))+'</div>';
      content+='<div class="field-grid">'+field('classificationSystem','分类体系',metadata.classification?.system||'')+field('classificationCode','分类编码',metadata.classification?.code||'')+'</div>';
      content+=field('classificationName','分类名称',metadata.classification?.name||'');
      if(isBim)content+=textField('description','构件说明',metadata.description||'',2);
    }
    if(isEditable)content+=`<label class="check-field"><input name="locked" type="checkbox"${(isBim?metadata.locked:base.locked)?' checked':''}> 锁定此构件</label>`;
    content+='<button class="button primary full" type="submit">应用属性修改</button>';
    form.innerHTML=content;
    restoreForm(form,'object:'+state.project.id+':'+object.id);
    const quantity=state.quantities.rows.find(value=>value.id===object.id);
    $('object-quantities').innerHTML=quantity?'<dl>'+[['净体积',quantity.netVolume,'m³'],['面积',quantity.area,'m²'],['长度',quantity.length,'m'],['质量',quantity.mass,'kg']].map(([label,value,unit])=>`<dt>${label}</dt><dd>${value===null?'未设密度':number(value,3)+' '+unit}</dd>`).join('')+'</dl>':'';
    const grouped=new Map();for(const property of object.properties||[]){if(!grouped.has(property.set))grouped.set(property.set,[]);grouped.get(property.set).push(property);}
    $('property-list').innerHTML=[...grouped].map(([set,properties])=>`<section class="property-group"><h4>${html(set)}</h4>${properties.map(property=>{const own=metadata.properties?.some(value=>value.set===property.set&&value.name===property.name);return `<div class="property-row"><span>${html(property.name)}</span><span class="property-value">${html(property.value)} ${html(property.unit||'')}${own?'':' <small>类型</small>'}</span>${own?`<button type="button" data-remove-property="${html(property.name)}" data-property-set="${html(set)}" aria-label="删除 ${html(property.name)} 属性">×</button>`:''}</div>`;}).join('')}</section>`).join('');
    $('model-summary-title').textContent=object.name;
    $('model-summary-description').textContent=(CATEGORY[object.category]?.label||object.category)+' · '+(DISCIPLINES[object.discipline]||object.discipline)+' · '+(state.project.levels.find(value=>value.id===object.levelId)?.name||'')+'。几何、属性与计量共用稳定构件 ID。';
  }

  function assignmentCommand(object, changes) {
    if(object.source==='bim')return {op:'update',collection:'elements',id:object.id,changes};
    const existing=state.project.bim.assignments.find(value=>value.objectId===object.id);
    return existing?{op:'update',collection:'assignments',id:object.id,changes}:{op:'add',collection:'assignments',value:{...authoredData(state.project,object),...changes}};
  }
  $('object-form').addEventListener('change',event=>{
    state.dirtyForms=true;
    if(event.target.name==='geometryKind')for(const group of $('object-form').querySelectorAll('[data-geometry-fields]'))group.hidden=group.dataset.geometryFields!==event.target.value;
  });
  $('object-form').onclick=event=>{if(event.target.closest('[data-replace-slab]'))attempt(()=>{
    const object=currentObject(),level=state.project.levels.find(value=>value.id===object.levelId),building=state.project.buildings.find(value=>value.id===level.buildingId),data=authoredData(state.project,object),id=uid('SLAB');
    const value={id,name:object.name,category:object.category,levelId:level.id,typeId:data.typeId,materialId:data.materialId,systemId:null,phase:data.phase,classification:data.classification,properties:data.properties,locked:false,description:'由楼层派生板转换为独立可编辑构件。',geometry:{kind:'extrusion',profile:[[0,0],[building.width,0],[building.width,building.depth],[0,building.depth]],holes:[],z:level.height-level.slabThickness,height:level.slabThickness}};
    const commands=[];if(state.project.bim.assignments.some(item=>item.objectId===object.id))commands.push({op:'remove',collection:'assignments',id:object.id});
    commands.push({op:'suppress',id:object.id,value:true},{op:'add',collection:'elements',value});
    const next=applyBimCommands(state.project,commands);clearFormDraft($('object-form'));state.selection=id;updateProject(next,'已转换为独立楼板，轮廓与孔洞可直接编辑');
  });};
  $('object-form').onsubmit=event=>{event.preventDefault();const form=event.currentTarget;attempt(()=>{
    const object=currentObject(),values=Object.fromEntries(new FormData(form));let next=state.project;
    const classification=values.classificationSystem||values.classificationCode?{system:values.classificationSystem,code:values.classificationCode,name:values.classificationName||''}:null;
    const info={typeId:values.typeId||null,materialId:values.materialId||null,systemId:values.systemId||null,phase:values.phase||'new',classification};
    if(object.source==='bim'){
      next=applyBimCommands(next,[{op:'update',collection:'elements',id:object.id,changes:{...info,name:values.name,category:values.category,levelId:values.levelId,description:values.description||'',locked:values.locked==='on',geometry:parseBimGeometryForm(values)}}],{allowUnlock:true});
    }else{
      const collection=BASE_COLLECTIONS[object.category],base=next[collection]?.find(value=>value.id===object.id);
      if(base){const changes={name:values.name,locked:values.locked==='on'};for(const key of ['x','y','width','depth','x1','y1','x2','y2','thickness','height','offset','sill'])if(key in base)changes[key]=numeric(values[key],key);for(const key of ['levelId','wallId'])if(key in base)changes[key]=values[key];next=applyBuildingCommands(next,[{op:'update',collection,id:object.id,changes}],{allowUnlock:true});}
      if(next.bim)next=applyBimCommands(next,[assignmentCommand(object,info)],{allowUnlock:true});
    }
    clearFormDraft(form);updateProject(next,'构件属性已应用；数量与检查基于新模型');
  });};
  $('property-form').onsubmit=event=>{event.preventDefault();const form=event.currentTarget;attempt(()=>{
    requireBim();const values=Object.fromEntries(new FormData(form)),object=currentObject(),data=authoredData(state.project,object);
    const property={set:values.setName,name:values.name,type:values.type,value:bimPropertyValue(values.type,values.value),unit:values.unit||''};
    const properties=[...(data.properties||[]).filter(value=>!(value.set===property.set&&value.name===property.name)),property];
    bimCommands([assignmentCommand(object,{properties})],'信息属性已保存');form.reset();
  });};
  $('property-list').onclick=event=>{const button=event.target.closest('[data-remove-property]');if(button)attempt(()=>{const object=currentObject(),data=authoredData(state.project,object);bimCommands([assignmentCommand(object,{properties:data.properties.filter(value=>!(value.name===button.dataset.removeProperty&&value.set===button.dataset.propertySet))})],'已移除实例属性');});};
  $('add-element').onclick=()=>attempt(()=>{requireBim();const value=defaultBimElement(state.project,$('add-kind').value,{levelId:state.filters.levelId||state.project.levels[0].id});state.selection=value.id;bimCommands([{op:'add',collection:'elements',value}],'已添加构件，可在右侧设置坐标和尺寸');});
  $('duplicate-element').onclick=()=>attempt(()=>{const object=currentObject(),value=clone(authoredData(state.project,object));value.id=uid('E');value.name+=' · 副本';value.locked=false;if(value.geometry.kind==='box')value.geometry.x+=1;else if(value.geometry.kind==='segment'){value.geometry.start[0]+=1;value.geometry.end[0]+=1;}else{value.geometry.profile.forEach(point=>point[0]+=1);value.geometry.holes.forEach(ring=>ring.forEach(point=>point[0]+=1));}state.selection=value.id;bimCommands([{op:'add',collection:'elements',value}],'已复制构件并沿 X 移动 1 m');});
  $('delete-element').onclick=()=>attempt(()=>{const object=currentObject();bimCommands([{op:'remove',collection:'elements',id:object.id}],'构件已删除，可撤销恢复');});

  function propertyEditor(properties = []) {
    return `<div data-type-property-list>${properties.map((property,index)=>`<div class="type-property-row" data-type-property-row><div class="field-grid">${field('pset-'+index,'属性集',property.set)}${field('pname-'+index,'属性名称',property.name)}${selectField('ptype-'+index,'值类型',options([{id:'text',name:'文本'},{id:'number',name:'数值'},{id:'boolean',name:'布尔'}],property.type))}${field('pvalue-'+index,'值',property.value)}${field('punit-'+index,'单位',property.unit||'')}</div><button class="text-button" type="button" data-remove-type-property>移除此属性</button><div class="divider"></div></div>`).join('')}</div><button type="button" class="button" data-add-type-property>＋ 类型信息属性</button>`;
  }
  function renderInformation() {
    captureForm($('material-form'));captureForm($('type-form'));
    const bim=state.project.bim;
    if(!bim){$('material-list').innerHTML=$('type-list').innerHTML='<div class="empty-state">启用 BIM 后编辑类型与材料。</div>';$('material-form').innerHTML=$('type-form').innerHTML='';return;}
    if(!bim.materials.some(value=>value.id===state.materialId))state.materialId=bim.materials[0]?.id||null;
    if(!bim.types.some(value=>value.id===state.typeId))state.typeId=bim.types[0]?.id||null;
    $('material-list').innerHTML=bim.materials.map(material=>`<button class="catalog-card" data-select-material="${html(material.id)}" aria-pressed="${material.id===state.materialId}"><i class="material-swatch" style="background:${material.color}"></i><span class="catalog-meta"><strong>${html(material.name)}</strong><small>${material.density===null?'密度待补充':number(material.density)+' kg/m³'} · ${material.unitCost===null?'未计价':number(material.unitCost)+' '+html(bim.settings.currency)+'/m³'}</small></span></button>`).join('')||'<div class="empty-state">添加材料后关联到类型或构件。</div>';
    const material=bim.materials.find(value=>value.id===state.materialId);
    $('material-form').innerHTML=material?field('name','材料名称',material.name,{required:true})+'<div class="field-grid">'+field('color','模型颜色',material.color,{type:'color'})+field('density','密度 / kg/m³',material.density,{type:'number'})+field('unitCost','材料单价 / '+bim.settings.currency+'/m³',material.unitCost,{type:'number'})+field('carbonFactor','排放因子 / kgCO₂e/kg',material.carbonFactor,{type:'number'})+'</div>'+textField('description','材料说明与输入依据',material.description,4)+'<p class="field-help">留空表示未知。密度、价格和排放因子由项目输入；修改后更新所有关联此材料的构件。</p><div class="inline-actions"><button class="button primary" type="submit">保存材料</button><button class="button danger" type="button" data-delete-material>删除</button></div>':'<p class="field-help">请选择或创建材料。</p>';
    $('type-list').innerHTML=bim.types.map(type=>`<button class="catalog-card" data-select-type="${html(type.id)}" aria-pressed="${type.id===state.typeId}"><span class="catalog-meta"><strong>${html(type.name)}</strong><small>${html(CATEGORY[type.category]?.label||type.category)} · ${html(bim.materials.find(value=>value.id===type.materialId)?.name||'材料未关联')}</small></span></button>`).join('')||'<div class="empty-state">类型可复用材料、分类和信息属性。</div>';
    const type=bim.types.find(value=>value.id===state.typeId);
    $('type-form').innerHTML=type?field('name','类型名称',type.name,{required:true})+selectField('category','适用类别',options(BIM_CATEGORIES,type.category))+selectField('materialId','类型材料',options(bim.materials,type.materialId,'未关联材料'))+textField('description','类型说明',type.description,2)+'<div class="field-grid">'+field('classificationSystem','分类体系',type.classification?.system||'')+field('classificationCode','分类编码',type.classification?.code||'')+'</div>'+field('classificationName','分类名称',type.classification?.name||'')+propertyEditor(type.properties)+'<div class="divider"></div><div class="inline-actions"><button class="button primary" type="submit">保存类型</button><button class="button danger" type="button" data-delete-type>删除</button></div>':'<p class="field-help">请选择或创建类型。</p>';
    restoreForm($('material-form'),'material:'+state.project.id+':'+state.materialId);
    restoreForm($('type-form'),'type:'+state.project.id+':'+state.typeId);
    renderSystems();
  }
  function renderSystems() {
    let panel=$('system-panel');
    if(!panel){panel=documentRoot.createElement('section');panel.id='system-panel';panel.className='panel system-panel';panel.style.marginTop='18px';$('page-information').append(panel);}
    const systems=state.project.bim?.systems||[];
    panel.innerHTML='<div class="panel-heading"><h2>机电系统</h2><span class="muted">系统关联用于分组和信息协调</span></div><div class="form-panel"><div id="system-list">'+systems.map(system=>`<form data-system-id="${html(system.id)}" class="system-row"><div class="field-grid">${field('name','系统名称',system.name,{required:true})}${selectField('discipline','专业',options(['mechanical','electrical','plumbing'].map(id=>({id,name:DISCIPLINES[id]})),system.discipline))}</div>${field('description','系统说明',system.description||'',{maxLength:2000})}<div class="inline-actions"><button class="button" type="submit">保存系统</button><button class="button danger" data-delete-system="${html(system.id)}" type="button">删除</button></div><div class="divider"></div></form>`).join('')+'</div><form id="new-system-form" class="inline-form"><input name="name" aria-label="新系统名称" placeholder="新系统名称" maxlength="120" required><select name="discipline" aria-label="新系统专业">'+options(['mechanical','electrical','plumbing'].map(id=>({id,name:DISCIPLINES[id]})),'mechanical')+'</select><button class="button" type="submit">＋ 添加系统</button></form></div>';
    panel.onsubmit=event=>{event.preventDefault();attempt(()=>{const form=event.target,values=Object.fromEntries(new FormData(form));bimCommands([form.dataset.systemId?{op:'update',collection:'systems',id:form.dataset.systemId,changes:values}:{op:'add',collection:'systems',value:{id:uid('SYS'),name:values.name,discipline:values.discipline,description:''}}],'机电系统已保存');});};
    const suppressed=state.project.bim?.suppressedDerivedIds||[];
    if(suppressed.length)panel.insertAdjacentHTML('beforeend','<div class="form-panel"><h3>已停用的派生板</h3><p class="field-help">恢复派生板会重新生成默认楼层板；请检查是否与独立楼板重叠。</p>'+suppressed.map(id=>`<button class="button" data-restore-slab="${html(id)}">恢复 ${html(id)}</button>`).join(' ')+'</div>');
    panel.onclick=event=>{const button=event.target.closest('[data-delete-system]'),restore=event.target.closest('[data-restore-slab]');if(button)attempt(()=>bimCommands([{op:'remove',collection:'systems',id:button.dataset.deleteSystem}],'机电系统已删除'));if(restore)attempt(()=>bimCommands([{op:'suppress',id:restore.dataset.restoreSlab,value:false}],'派生楼板已恢复，请检查与独立楼板的关系'));};
  }
  $('material-form').onsubmit=event=>{event.preventDefault();const form=event.currentTarget;attempt(()=>{const values=Object.fromEntries(new FormData(form));for(const key of ['density','unitCost','carbonFactor'])values[key]=values[key].trim()===''?null:numeric(values[key],key);const next=applyBimCommands(state.project,[{op:'update',collection:'materials',id:state.materialId,changes:values}]);clearFormDraft(form);updateProject(next,'材料已保存，关联构件数量与计价已重算');});};
  $('type-form').onsubmit=event=>{event.preventDefault();const form=event.currentTarget;attempt(()=>{const values=Object.fromEntries(new FormData(form)),properties=[];for(const row of form.querySelectorAll('[data-type-property-row]')){const inputs=[...row.querySelectorAll('input,select')],find=prefix=>inputs.find(input=>input.name.startsWith(prefix))?.value||'';properties.push({set:find('pset-'),name:find('pname-'),type:find('ptype-'),value:bimPropertyValue(find('ptype-'),find('pvalue-')),unit:find('punit-')});}const changes={name:values.name,category:values.category,materialId:values.materialId||null,description:values.description||'',classification:values.classificationSystem||values.classificationCode?{system:values.classificationSystem,code:values.classificationCode,name:values.classificationName||''}:null,properties};const next=applyBimCommands(state.project,[{op:'update',collection:'types',id:state.typeId,changes}]);clearFormDraft(form);updateProject(next,'构件类型已保存');});};
  $('new-material').onclick=()=>attempt(()=>{const value={id:uid('MAT'),name:'新材料',color:'#b4bdb0',density:null,unitCost:null,carbonFactor:null,description:''};state.materialId=value.id;bimCommands([{op:'add',collection:'materials',value}],'已创建材料，请补充项目输入');});
  $('new-type').onclick=()=>attempt(()=>{const value={id:uid('TYPE'),name:'新构件类型',category:currentObject()?.category||'column',materialId:null,description:'',classification:null,properties:[]};state.typeId=value.id;bimCommands([{op:'add',collection:'types',value}],'已创建类型');});
  $('material-list').onclick=event=>{const button=event.target.closest('[data-select-material]');if(button){state.materialId=button.dataset.selectMaterial;renderInformation();}};
  $('type-list').onclick=event=>{const button=event.target.closest('[data-select-type]');if(button){state.typeId=button.dataset.selectType;renderInformation();}};
  $('material-form').onclick=event=>{if(event.target.closest('[data-delete-material]'))attempt(()=>bimCommands([{op:'remove',collection:'materials',id:state.materialId}],'材料已删除'));};
  $('type-form').onclick=event=>{
    if(event.target.closest('[data-delete-type]'))attempt(()=>bimCommands([{op:'remove',collection:'types',id:state.typeId}],'类型已删除'));
    if(event.target.closest('[data-remove-type-property]'))event.target.closest('[data-type-property-row]').remove();
    if(event.target.closest('[data-add-type-property]')){const holder=$('type-form').querySelector('[data-type-property-list]'),index=Date.now();const temporary=documentRoot.createElement('div');temporary.innerHTML=propertyEditor([{set:'TA_TypeInformation',name:'',type:'text',value:'',unit:''}]);const row=temporary.querySelector('[data-type-property-row]');for(const input of row.querySelectorAll('[name]'))input.name=input.name.replace(/-\d+$/,'-'+index);holder.append(row);}
  };

  function ensureChecks() {if(!state.checks&&state.project.bim)state.checks=runBimChecks(state.project);return state.checks;}
  function renderChecks() {
    const result=ensureChecks(),issues=state.project.bim?.issues||[];
    if(!result){$('check-list').innerHTML='<div class="empty-state">启用 BIM 后检查完整模型。</div>';$('issue-list').innerHTML='';return;}
    $('coordination-settings').elements.clashTolerance.value=state.project.bim.settings.clashTolerance;
    $('coordination-settings').elements.clearance.value=state.project.bim.settings.clearance;
    const {summary}=result;
    $('check-stats').innerHTML=stat('实际穿透碰撞',summary.hardClashes,'处')+stat('净距候选',summary.clearanceCandidates,'处','候选需按专业要求复核')+stat('材料信息缺项',summary.missingMaterials,'项')+stat('未闭合问题',summary.openIssues,'项');
    const filter=$('check-filter').value;
    let content='';
    if(filter!=='information')content+=(result.clashes||[]).map(clash=>{const a=state.objects.find(value=>value.id===clash.aId),b=state.objects.find(value=>value.id===clash.bId);return `<article class="check-card"><div class="card-title"><i class="status-dot ${clash.kind==='hard'?'clash':''}"></i><h3>${clash.kind==='hard'?'构件穿透':'净距候选'} · ${html(a?.name||clash.aId)} / ${html(b?.name||clash.bId)}</h3></div><p>${clash.kind==='hard'?'穿透量 '+number(clash.penetration,4)+' m':'间距 '+number(clash.distance,4)+' m'} · ${html(clash.method||result.method)}</p><div class="card-actions"><button class="button" data-locate-object="${html(clash.aId)}">定位构件</button><button class="button" data-clash-issue="${html(clash.id)}">转为问题单</button></div></article>`;}).join('');
    if(filter!=='clash')content+=(result.checks||[]).filter(check=>!['pass','ok'].includes(check.status)&&!['bim-hard','bim-clearance'].includes(check.code)).map(check=>`<article class="check-card"><div class="card-title"><i class="status-dot ${html(check.status)}"></i><h3>${html(check.title)}</h3></div><p>${html(check.message)}</p><div class="card-actions">${check.objectIds?.[0]?`<button class="button" data-locate-object="${html(check.objectIds[0])}">定位对象</button>`:''}</div></article>`).join('');
    $('check-list').innerHTML=(summary.truncated?'<p class="warning-banner">检查达到计算上限，结果不代表完整通过。请缩小模型或分批协调。</p>':'')+(content||'<div class="empty-state">当前检查未发现所选类别的问题。</div>');
    const status=$('issue-filter').value;
    $('issue-list').innerHTML=issues.filter(issue=>!status||issue.status===status).map(issue=>`<article class="issue-card"><div class="card-title"><i class="status-dot ${html(issue.status)}"></i><h3>${html(issue.title)}</h3></div><p>${html(issue.description)}</p><div class="issue-object-links">${issue.elementIds.map(id=>`<button data-locate-object="${html(id)}">${html(state.objects.find(value=>value.id===id)?.name||id)}</button>`).join('')}</div><div class="card-actions">${issue.elementIds.length?'<button class="button" data-issue-drawing="'+html(issue.id)+'">下载构件定位图</button>':''}<select data-issue-status="${html(issue.id)}" aria-label="${html(issue.title)} 的状态">${options(Object.entries(ISSUE_STATUSES).map(([id,name])=>({id,name})),issue.status)}</select><select data-issue-field="priority" data-issue-id="${html(issue.id)}" aria-label="问题优先级">${options([{id:'low',name:'低'},{id:'normal',name:'普通'},{id:'high',name:'高'},{id:'critical',name:'紧急'}],issue.priority)}</select><input data-issue-field="assignedTo" data-issue-id="${html(issue.id)}" value="${html(issue.assignedTo)}" aria-label="问题负责人" placeholder="负责人" maxlength="200" style="width:110px;font-size:10px;padding:5px;border:1px solid #dce4d4;border-radius:4px"><span class="muted">${html(issue.assignedTo||'未指派')} · ${html(date(issue.modifiedAt))}</span></div>${issue.comments.length?`<details class="issue-comments"><summary>${issue.comments.length} 条处理记录</summary>${issue.comments.map(comment=>`<p><strong>${html(comment.author||'操作者')}</strong> · ${html(comment.text)}</p>`).join('')}</details>`:''}<form data-comment-issue="${html(issue.id)}" class="inline-form"><input name="text" aria-label="${html(issue.title)} 的处理记录" placeholder="补充处理记录" maxlength="4000" required><button class="button" type="submit">添加</button></form></article>`).join('')||'<div class="empty-state">暂无此状态的问题。可从碰撞创建，或手动记录。</div>';
  }
  $('run-checks').onclick=()=>attempt(()=>{requireBim();state.checks=runBimChecks(state.project);renderChecks();toast('已按当前模型重新执行协调检查');});
  $('coordination-settings').onsubmit=event=>{event.preventDefault();const form=event.currentTarget;attempt(()=>bimCommands([{op:'settings',changes:{clashTolerance:numeric(form.elements.clashTolerance.value,'穿透容差'),clearance:numeric(form.elements.clearance.value,'净距阈值')}}],'检查阈值已保存并重新计算'));};
  $('check-filter').onchange=renderChecks;$('issue-filter').onchange=renderChecks;
  $('check-list').onclick=event=>{const locate=event.target.closest('[data-locate-object]'),issue=event.target.closest('[data-clash-issue]');if(locate)attempt(()=>selectObject(locate.dataset.locateObject,true));if(issue)attempt(()=>updateProject(createBimIssueFromClash(state.project,state.checks.clashes.find(value=>value.id===issue.dataset.clashIssue)),'碰撞已关联到问题单'));};
  $('issue-list').onclick=event=>{
    const locate=event.target.closest('[data-locate-object]');
    if(locate)attempt(()=>selectObject(locate.dataset.locateObject,true));
    const button=event.target.closest('[data-issue-drawing]');
    if(button)attempt(async()=>{
      const project=state.project,id=button.dataset.issueDrawing,documentId=activeDocumentId;
      const {createBimIssueDrawing}=await import('./core/bim-drawings.js');
      if(project!==state.project)throw new Error('出图期间项目版本已变化，请重新选择议题。');
      const {svg,dxf,registerHTML,index}=createBimIssueDrawing(project,id);
      const files=[{name:'issue-plan.svg',content:svg},{name:'issue-plan.dxf',content:dxf},{name:'object-register.html',content:registerHTML}];
      index.files=await Promise.all(files.map(async file=>{
        const bytes=new TextEncoder().encode(file.content);
        return {name:file.name,bytes:bytes.length,sha256:await browserSHA256(bytes)};
      }));
      const saved=session?await session.flush():null;
      if(project!==state.project || documentId!==activeDocumentId || (saved && saved.project.revision!==project.revision))throw new Error('出图期间项目版本已变化，请重新选择议题。');
      index.platformProjectId=platformProject?.id??null;
      index.documentId=documentId;
      index.savedDocumentRevision=saved?.revision??null;
      files.push({name:'drawing-index.json',content:JSON.stringify(index,null,2)});
      download(filename('-'+id+'-r'+project.revision+'-issue-plan.zip'),BIMExchange.createBCFArchive(files),'application/zip');
    });
  };
  $('issue-list').onchange=event=>{if(event.target.dataset.issueStatus)attempt(()=>bimCommands([{op:'update',collection:'issues',id:event.target.dataset.issueStatus,changes:{status:event.target.value,modifiedAt:new Date().toISOString()}}],'问题状态已更新'));if(event.target.dataset.issueField)attempt(()=>bimCommands([{op:'update',collection:'issues',id:event.target.dataset.issueId,changes:{[event.target.dataset.issueField]:event.target.value,modifiedAt:new Date().toISOString()}}],'问题属性已更新'));};
  $('issue-list').onsubmit=event=>{event.preventDefault();attempt(()=>{const form=event.target,issue=state.project.bim.issues.find(value=>value.id===form.dataset.commentIssue),now=new Date().toISOString();bimCommands([{op:'update',collection:'issues',id:issue.id,changes:{modifiedAt:now,comments:[...issue.comments,{id:uid('COMMENT'),author:'项目操作者',text:new FormData(form).get('text'),createdAt:now}]}}],'处理记录已保存');});};
  $('issue-form').onsubmit=event=>{event.preventDefault();const form=event.currentTarget;attempt(()=>{const values=Object.fromEntries(new FormData(form)),now=new Date().toISOString();bimCommands([{op:'add',collection:'issues',value:{id:uid('ISSUE'),title:values.title,status:'open',priority:values.priority||'normal',discipline:values.discipline,assignedTo:values.assignedTo||'',description:values.note||'',elementIds:values.objectIds.split(/[,，\s]+/).filter(Boolean),createdAt:now,modifiedAt:now,comments:[],viewpoint:null}}],'问题单已建立');form.reset();});};

  function renderQuantities() {
    const quantities=state.quantities,totals=quantities.totals,currency=quantities.currency;
    $('quantity-stats').innerHTML=stat('构件独立净体积',number(totals.netVolume),'m³','构件交接未合并扣重')+stat('已知材料质量',number(totals.knownMass),'kg',totals.unknownMassCount+' 项未设密度')+stat('按输入单价估算',number(totals.knownCost),currency,totals.unpricedCount+' 项未计价')+stat('已知材料排放',number(totals.knownCarbon),'kgCO₂e',totals.unknownCarbonCount+' 项输入不完整');
    $('cost-currency').value=currency;const category=$('quantity-category').value;
    $('quantity-table').innerHTML=quantities.rows.filter(row=>!category||row.category===category).map(row=>{const material=state.project.bim?.materials.find(value=>value.id===row.materialId);return `<tr><td><button class="text-button" data-locate-object="${html(row.id)}"><strong>${html(row.name)}</strong></button><small>${html(material?.name||'材料未关联')}</small></td><td>${html(state.project.levels.find(value=>value.id===row.levelId)?.name||'—')}<small>${html(CATEGORY[row.category]?.label||row.category)}</small></td><td>${number(row.length,3)}</td><td>${number(row.area,3)}</td><td>${number(row.netVolume,4)}</td><td>${row.physical?'m³':'不计实体量'}</td><td>${material&&row.physical?`<input type="number" min="0" step="any" data-material-price="${html(material.id)}" value="${material.unitCost===null?'':material.unitCost}" placeholder="未输入" aria-label="${html(material.name)} 材料单价，每立方米">`:'<span class="muted">先关联材料</span>'}</td><td>${row.cost===null?'未计价':number(row.cost)}</td></tr>`;}).join('');
    $('quantity-note').textContent='单价单位为 '+currency+'/m³，同一材料的价格共用。改变币种只修改标记，不进行汇率换算。工程量按构件分别计算，不作为建筑面积或规范清单计量结论。'+(quantities.assumptions||[]).join(' ');
  }
  $('quantity-category').onchange=renderQuantities;
  $('quantity-table').onchange=event=>{if(event.target.dataset.materialPrice)attempt(()=>bimCommands([{op:'update',collection:'materials',id:event.target.dataset.materialPrice,changes:{unitCost:event.target.value.trim()===''?null:numeric(event.target.value,'材料单价')}}],'已更新共享材料单价'));};
  $('quantity-table').onclick=event=>{const button=event.target.closest('[data-locate-object]');if(button)attempt(()=>selectObject(button.dataset.locateObject,true));};
  $('cost-currency').onchange=event=>attempt(()=>bimCommands([{op:'settings',changes:{currency:event.target.value}}],'计价币种标记已更新；已有单价未换算'));
  $('export-quantities').onclick=()=>attempt(()=>download(filename('-quantities.csv'),exportBimQuantitiesCSV(state.project),'text/csv;charset=utf-8'));

  function renderVersions() {
    $('version-list').innerHTML=state.project.versions.map(version=>`<article class="version-row"><div><strong>${html(version.name)}</strong><small>${html(date(version.createdAt))} · 模型修订 ${version.sourceRevision}</small></div><div class="inline-actions"><button class="button" data-compare-version="${html(version.id)}">对比</button><button class="button" data-restore-version="${html(version.id)}">恢复</button></div></article>`).join('')||'<div class="empty-state">保存当前状态作为命名版本。</div>';
    $('compare-version').innerHTML=options(state.project.versions,state.versionId,'选择已保存版本');renderVersionDiff();
  }
  function renderVersionDiff() {
    const version=state.project.versions.find(value=>value.id===state.versionId);
    if(!version){$('version-diff').innerHTML='<p>选择一个基线版本，查看新增、删除与修改的构件。</p>';return;}
    const diff=compareBimProjects(version.snapshot,state.project);
    $('version-diff').innerHTML=`<p>新增 ${diff.summary.added} · 删除 ${diff.summary.removed} · 修改 ${diff.summary.modified}<br>净体积变化 ${number(diff.quantityDelta.netVolume,3)} m³ · 已知估算变化 ${number(diff.quantityDelta.knownCost)} ${html(state.quantities.currency)}</p>`+
      [...diff.added.map(value=>({...value,status:'added',label:'新增'})),...diff.removed.map(value=>({...value,status:'removed',label:'删除'})),...diff.modified.map(value=>({...value,status:'changed',label:'修改'}))].map(value=>`<div class="diff-row"><b class="diff-badge ${value.status}">${value.label}</b><span>${html(value.name||value.id)}${value.fields?.length?'<small> · '+html(value.fields.join('、'))+'</small>':''}</span>${value.status!=='removed'?`<button class="text-button" data-locate-object="${html(value.id)}">定位</button>`:''}</div>`).join('');
  }
  $('version-form').onsubmit=event=>{event.preventDefault();attempt(()=>{updateProject(saveBuildingVersion(state.project,$('version-name').value),'当前模型已保存为命名版本');$('version-name').value='';});};
  $('compare-version').onchange=event=>{state.versionId=event.target.value;renderVersionDiff();};
  $('version-list').onclick=event=>{const compare=event.target.closest('[data-compare-version]'),restore=event.target.closest('[data-restore-version]');if(compare){state.versionId=compare.dataset.compareVersion;renderVersions();}if(restore)attempt(()=>updateProject(enableBimProject(restoreBuildingVersion(state.project,restore.dataset.restoreVersion)),'模型、材料与 BIM 问题已随快照恢复，可撤销返回'));};
  $('version-diff').onclick=event=>{const button=event.target.closest('[data-locate-object]');if(button)attempt(()=>selectObject(button.dataset.locateObject,true));};

  async function refreshLibrary() {
    if(!library){$('project-list').innerHTML='<div class="empty-state">本机项目库不可用，当前项目可下载保存。</div>';return;}
    const records=await library.list();
    $('project-list').innerHTML=records.map(record=>`<button class="catalog-card" data-open-document="${html(record.id)}" aria-pressed="${record.id===session?.record?.id}"><span class="catalog-meta"><strong>${html(record.name)}</strong><small>存档修订 ${record.revision} · ${html(date(record.updatedAt))}</small></span></button>`).join('');
    const revisions=session?.record?await library.revisions(session.record.id):[];
    $('revision-list').innerHTML=revisions.slice(0,80).map(record=>`<article class="version-row"><div><strong>存档修订 ${record.revision}</strong><small>${html(date(record.updatedAt))} · 模型修订 ${record.projectRevision}</small></div><button class="button" data-restore-revision="${record.revision}">恢复为新修订</button></article>`).join('');
  }
  $('project-list').onclick=event=>{const button=event.target.closest('[data-open-document]');if(button)attempt(()=>documentOperation(async()=>{await openRecord(await library.get(button.dataset.openDocument));page('model');toast('已打开本机项目');}));};
  $('revision-list').onclick=event=>{const button=event.target.closest('[data-restore-revision]');if(button)attempt(async()=>{const record=await library.getRevision(session.record.id,Number(button.dataset.restoreRevision));updateProject(record.project,'已恢复历史内容为新修订');});};
  $('refresh-library').onclick=()=>attempt(refreshLibrary);
  const fork=()=>attempt(async()=>{assertAppliedForms();if(!library)throw new Error('项目库不可用，请下载 JSON 保存当前内容。');const record=session?await session.fork(state.project):await library.create(state.project);await openRecord(record);toast('已保存独立文档副本');});
  $('fork-project').onclick=fork;$('storage-fork').onclick=fork;
  $('storage-reload').onclick=()=>attempt(async()=>{assertAppliedForms();const record=await session.loadLatest(state.project);await openRecord(record);toast('已备份当前内容并载入最新修订');});
  $('storage-retry').onclick=()=>attempt(async()=>{await session.retry();toast('本机保存已完成');});
  $('storage-download').onclick=saveJson;
  $('new-project').onclick=()=>attempt(()=>documentOperation(async()=>{if(!library)throw new Error('请先下载当前项目。本机项目库不可用，无法安全切换文档。');await openRecord(await library.create(createBimProject()));page('model');toast('已新建 BIM 项目');}));
  $('enable-bim').onclick=()=>attempt(()=>updateProject(enableBimProject(state.project),'已启用 BIM，建筑几何和历史版本已保留'));
  $('project-name').onchange=event=>attempt(()=>updateProject({...state.project,name:event.target.value},'项目名称已保存'));
  function travel(direction) {
    const can=direction==='undo'?state.history.canUndo:state.history.canRedo;if(!can)return;
    state.project=state.history[direction]();state.checks=null;state.dirtyForms=false;state.formDrafts.clear();for(const form of documentRoot.querySelectorAll('form[data-draft-key]'))form.dataset.dirty='false';session?.enqueue(state.project);render();toast(direction==='undo'?'已撤销修改':'已重做修改');
  }
  $('undo').onclick=()=>attempt(()=>travel('undo'));$('redo').onclick=()=>attempt(()=>travel('redo'));
  async function revisionStorage(receipt){
    const active=session,saved=active?await active.flush():null;
    const storage={platformProjectId:platformProject?.id??null,documentId:saved?.id??null,
      observedDocumentRevision:saved?.revision??null,beforeDocumentRevision:null,afterDocumentRevision:null};
    if(!saved||!library)return storage;
    const records=await library.revisions(saved.id),byRevision=new Map(records.map(r=>[r.revision,r]));
    for(const next of records){
      const prior=byRevision.get(next.revision-1);
      if(next.projectRevision!==receipt.afterRevision||prior?.projectRevision!==receipt.beforeRevision)continue;
      const [a,b]=await Promise.all([library.getRevision(saved.id,prior.revision),library.getRevision(saved.id,next.revision)]);
      if(a?.project.id!==receipt.projectId||b?.project.id!==receipt.projectId)continue;
      const previous=a.project.bim?.federation?.models.find(m=>m.id===receipt.previous.id);
      const current=b.project.bim?.federation?.models.find(m=>m.id===receipt.current.id);
      if(previous?.sourceSHA256===receipt.previous.sha256&&current?.sourceSHA256===receipt.current.sha256&&current.revisionChange?.previousSHA256===previous.sourceSHA256){
        Object.assign(storage,{beforeDocumentRevision:prior.revision,afterDocumentRevision:next.revision,
          beforeDocumentSHA256:a.sha256,afterDocumentSHA256:b.sha256});break;
      }
    }
    return storage;
  }
  workspace=installBimWorkspace({documentRoot,state,updateProject,page,download,toast,attempt,selectObject,clearFormDraft,captureForm,restoreForm,viewer,revisionStorage,flushSavedDocument:()=>session?.flush(),getDocumentId:()=>session?.record?.id||state.project?.id,
    openExample:(project,{guard=()=>true,beforeNavigate}={})=>documentOperation(async()=>{const verify=()=>{if(!guard())throw new Error('打开请求的目标已变化，较早返回的项目未替换当前文档。');};verify();if(library){const record=await library.create(project);verify();await openRecord(record,id=>{verify();beforeNavigate?.(id);});}else{verify();state.project=normalizeBuildingProject(project);state.history=createBimHistory(state.project);state.selection=null;render();}page('model');toast('项目已打开，原项目记录已保留');})});
  for(const button of documentRoot.querySelectorAll('[data-page]'))button.onclick=()=>page(button.dataset.page);
  $('open-library').onclick=()=>page('library');$('open-checks').onclick=()=>page('coordination');$('top-export').onclick=()=>page('delivery');
  $('save-project').onclick=saveJson;$('export-json').onclick=saveJson;
  $('export-ifc').onclick=()=>attempt(()=>download(filename('.ifc'),BIMExchange.exportBIMIFC(state.project),'application/x-step'));
  $('export-bcf').onclick=()=>attempt(()=>{requireBim();download(filename('.bcfzip'),BIMExchange.exportBIMBCF(state.project),'application/zip');});
  $('export-bundle').onclick=()=>attempt(async()=>{requireBim();$('export-bundle').disabled=true;try{download(filename('-bim-delivery.zip'),await BIMExchange.createBimDelivery(state.project),'application/zip');toast('交付包已生成');}finally{$('export-bundle').disabled=false;}});
  function drawingOptions() {
    const level=state.project.levels.find(value=>value.id===(state.filters.levelId||viewer.levelId))||state.project.levels[0];
    if(viewer.mode==='plan'||(viewer.mode==='section'&&viewer.section.axis==='z'))return {kind:'plan',levelId:level.id,cutHeight:viewer.mode==='section'?viewer.section.position-level.elevation:1.2,scale:100};
    if(viewer.mode==='section')return {kind:'section',levelId:level.id,axis:viewer.section.axis,position:viewer.section.position,scale:100};
    return {kind:'elevation',levelId:level.id,axis:'y',scale:100};
  }
  $('export-drawing-svg').onclick=()=>attempt(async()=>{const {exportBimDrawingSVG}=await import('./core/bim-drawings.js');download(filename('-'+drawingOptions().kind+'.svg'),exportBimDrawingSVG(state.project,drawingOptions()),'image/svg+xml');});
  $('export-drawing-dxf').onclick=()=>attempt(async()=>{const {exportBimDrawingDXF}=await import('./core/bim-drawings.js');download(filename('-'+drawingOptions().kind+'.dxf'),exportBimDrawingDXF(state.project,drawingOptions()),'application/dxf');});
  const chooseFile=()=>{$('file-input').value='';$('file-input').click();};
  $('import-project').onclick=chooseFile;$('delivery-import').onclick=chooseFile;
  let fileReadSequence=0;
  $('file-input').onchange=event=>attempt(async()=>{
    const file=event.target.files?.[0];event.target.value='';if(!file)return;if(file.size>32*1024*1024)throw new Error('文件超过本地 32 MiB 导入上限。');
    const sequence=++fileReadSequence;
    $('import-report').replaceChildren();$('import-report').hidden=true;
    let diagnostics=[],receipt;
    if(/\.bcf(zip)?$/i.test(file.name)){
      requireBim();
      const source=state.project,documentId=activeDocumentId;
      const bytes=new Uint8Array(await file.arrayBuffer());
      const [result,sha256]=await Promise.all([BIMExchange.prepareBIMBCFImport(bytes,source),browserSHA256(bytes)]);
      if(sequence!==fileReadSequence)return;
      if(state.project!==source || activeDocumentId!==documentId)throw new Error('读取 BCF 期间项目版本已变化，请重新导入。');
      diagnostics=result.diagnostics;
      if(result.commands.length)updateProject(result.project,'已接收 '+result.commands.length+' 个协调问题的变动');
      else toast(result.topicCount?'本次收件未更改当前议题':'文件中没有可导入的问题');
      const received=state.project,saved=session?await session.flush():null;
      if(sequence!==fileReadSequence || activeDocumentId!==documentId)return;
      if(state.project!==received || (saved && saved.project.revision!==received.revision))
        throw new Error('收件保存期间出现新版本，请核对当前文档。');
      receipt={format:'tensorarchitect-bcf-receiving',schemaVersion:1,receivedAt:new Date().toISOString(),
        documentId,platformProjectId:platformProject?.id??null,savedDocumentRevision:saved?.revision??null,projectId:source.id,inputFile:file.name,inputBytes:bytes.length,inputSHA256:sha256,
        beforeRevision:source.revision,afterRevision:state.project.revision,topics:result.outcomes,
        diagnostics,engineeringApproved:false};
    }else{
      const raw=await file.text();let project;
      if(/\.ifc$/i.test(file.name)){const result=BIMExchange.importBIMIFC(raw);project=result.project;diagnostics=result.diagnostics||[];if(!project)throw new Error('IFC 未产生可编辑项目。'+diagnostics.map(value=>typeof value==='string'?value:value.message||value.code).join(' '));}
      else project=parseBuildingProject(raw);
      await documentOperation(async()=>{if(!library)throw new Error('项目库不可用，导入未替换当前项目。请先下载当前内容。');await openRecord(await library.create(project));});
      toast('导入项目已另存为独立文档');
    }
    $('import-report').hidden=false;$('import-report').innerHTML='<strong>'+html(file.name)+' · 导入完成</strong>'+(diagnostics.length?'<ul>'+diagnostics.map(value=>'<li>'+html(typeof value==='string'?value:value.message||value.code||JSON.stringify(value))+'</li>').join('')+'</ul>':'<p>已通过本地数据契约校验。</p>');
    if(receipt){
      const button=documentRoot.createElement('button');button.type='button';button.className='button';
      button.id='download-bcf-receipt';button.textContent='下载本次 BCF 收件记录';
      button.onclick=()=>download(file.name+'-收件记录.json',JSON.stringify(receipt,null,2)+'\n','application/json');
      $('import-report').append(button);
    }
    page('delivery');
  });
  $('object-tree').onclick=event=>{const button=event.target.closest('[data-select-object]');if(button)attempt(()=>selectObject(button.dataset.selectObject));};
  for(const [id,key] of [['level-filter','levelId'],['discipline-filter','discipline'],['category-filter','category']])$(id).onchange=event=>{state.filters[key]=event.target.value;renderModel();};
  $('object-search').oninput=event=>{state.filters.search=event.target.value;renderModel();};
  for(const button of documentRoot.querySelectorAll('[data-view]'))button.onclick=()=>{
    for(const item of documentRoot.querySelectorAll('[data-view]'))item.setAttribute('aria-pressed',String(item===button));
    $('section-tools').hidden=button.dataset.view!=='section';viewer.setMode(button.dataset.view);
    $('view-help').textContent=button.dataset.view==='3d'?'拖动旋转 · Shift 平移 · 滚轮缩放 · 点击选中':'拖动平移 · 滚轮缩放 · 点击选中';configureSection();
  };
  function configureSection() {
    const axis=$('section-axis').value,index={x:0,y:1,z:2}[axis],bounds=state.objects.filter(value=>value.bounds).map(value=>value.bounds);
    const min=Math.min(0,...bounds.map(value=>value.min[index])),max=Math.max(1,...bounds.map(value=>value.max[index]));
    const slider=$('section-position');slider.min=min;slider.max=max;
    let position=Number(slider.value);if(position<min||position>max)position=(min+max)/2;slider.value=position;
    $('section-value').textContent=number(position,2)+' m';viewer.setOptions({section:{axis,position}});
  }
  $('section-axis').onchange=configureSection;$('section-position').oninput=configureSection;
  $('show-spaces').onchange=event=>viewer.setOptions({showSpaces:event.target.checked});
  $('colour-discipline').onchange=event=>viewer.setOptions({colourByDiscipline:event.target.checked});
  $('reset-view').onclick=()=>viewer.reset();
  documentRoot.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'&&!['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName)){event.preventDefault();attempt(()=>travel(event.shiftKey?'redo':'undo'));}
  });
  for(const eventName of ['input','change'])documentRoot.addEventListener(eventName,event=>{const form=event.target.closest('form');if(form){state.dirtyForms=true;form.dataset.dirty='true';captureForm(form);}});
  globalThis.addEventListener('beforeunload',event=>{if(session?.status.dirty||state.dirtyForms){event.preventDefault();event.returnValue='';}});
  globalThis.addEventListener('focus',()=>session?.inspectExternalChange().catch(showError));
  render();configureSection();$('main').inert=false;
  if(location.hash.startsWith('#maintenance-object?')) {
    try {
      const {readLocatorFragment,verifyMaintenanceLocator}=await import('./core/project/maintenance-locator.js');
      const pin=readLocatorFragment(location.hash),context=readPlatformProjectContext();
      const record=await loadProjectModel(context.projectId);
      const id=await verifyMaintenanceLocator(pin,context,record);
      await verifyMaintenanceLocator(pin,readPlatformProjectContext(),session.record);
      if(state.project.revision!==pin.modelRevision||session.status.dirty)throw new Error('模型已改变，请重新核查交付包。');
      selectObject(id,true);toast('已定位同版 BIM 对象；未自动修改或批准校审结果。');
    } catch(error){showError(error);}
  }
  return {state,viewer,get session(){return session;},get library(){return library;},updateProject,selectObject,page,flush:()=>session?.flush(),destroy(){unregisterNavigation();workspace?.destroy();viewer.destroy();channel?.close();library?.close();}};
}

if(typeof document!=='undefined'&&document.getElementById('bim-canvas'))bootBimWorkbench().catch(error=>{
  const element=document.getElementById('error-banner');element.textContent='BIM 工作台载入失败：'+error.message;element.hidden=false;
});
