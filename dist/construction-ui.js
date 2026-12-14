import {browserUUID} from './core/browser-ids.js';
import {createSketchCandidate,normalizeSketchCandidate,parseSketchDXF,createBuildingFromSketch,sketchSHA256,SKETCH_MAX_IMAGE_BYTES} from './core/sketch-intake.js';
import {CONSTRUCTION_DISCIPLINES,createConstructionContext,analyzeConstructionWorkflow,createConstructionPackage,exportConstructionBudgetCSV} from './core/construction-workflow.js';
import {createConstructionWorkspace,normalizeConstructionWorkspace,parseConstructionWorkspace,serializeConstructionWorkspace,verifyConstructionSources,constructionDataURLBytes,replaceConstructionCandidate,acceptConstructionRecognition,attachConstructionProject,isConstructionModelCurrent,constructionReviewKey,constructionNumber,openConstructionWorkspaceStore,CONSTRUCTION_WORKSPACE_FORMAT,CONSTRUCTION_WORKSPACE_MAX_BYTES} from './core/construction-session.js';
import {buildingProjectKey,SPACE_KINDS} from './core/building-project.js';
import {parseBuildingProject,serializeBuildingProject} from './core/building-io.js';
import {listBimObjects} from './core/bim-model.js';
import {openBuildingLibrary} from './core/building-library.js';
import {BimViewer} from './bim-viewer.js';
import {readPlatformProjectContext} from './core/platform-project.js';
import {adoptLocalWorkspace,getPlatformLibrary,loadProjectModel,projectBuildingId,projectHref,setProjectContext,registerProjectNavigationGuard,prepareProjectNavigation,announceProjectSave} from './core/project/browser-context.js';

export {isConstructionModelCurrent,acceptConstructionRecognition,constructionNumber,parseConstructionWorkspace,serializeConstructionWorkspace};
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const uid=prefix=>prefix+'-'+browserUUID();
const clone=value=>structuredClone(value);
const activeStorageKey='tensorarchitect-construction-active-workspace-v1';
const labels=Object.fromEntries(CONSTRUCTION_DISCIPLINES.map(row=>[row.id,row.label]));
const stateLabels={'pass':'已记录 / 通过本项','fail':'需处理','failed':'计算失败','invalid':'输入无效','stale':'版本已变化','pending':'待补充','unsupported':'待专业深化','warning':'需复核','partial':'部分实现','not-required':'未纳入本次范围','not-configured':'未配置','not-implemented':'待专业设计','incomplete':'费用未齐','over-budget':'已超控制上限','within-budget':'明示范围内未超限','no-limit':'未设控制上限','priced':'有完整报价','complete':'完整','unknown':'未知','geometry-calculated':'已计算几何','geometry-invalid':'几何需修正','requires-review':'需专业复核','current':'当前版本'};
const stateLabel=status=>stateLabels[status]??status??'待确认';
const badge=status=>'<span class="status-badge" data-status="'+escapeHTML(status)+'">'+escapeHTML(stateLabel(status))+'</span>';
const money=(value,currency='CNY')=>value==null?'未知':new Intl.NumberFormat('zh-CN',{style:'currency',currency,maximumFractionDigits:2}).format(value);
const optionList=(rows,current)=>rows.map(([value,label])=>'<option value="'+escapeHTML(value)+'"'+(value===current?' selected':'')+'>'+escapeHTML(label)+'</option>').join('');
const field=(label,name,value,{type='text',placeholder='',min='',step='',span=''}={})=>'<label class="field '+span+'"><span>'+escapeHTML(label)+'</span><input name="'+name+'" type="'+type+'" value="'+escapeHTML(value)+'"'+(placeholder?' placeholder="'+escapeHTML(placeholder)+'"':'')+(min!==''?' min="'+min+'"':'')+(step?' step="'+step+'"':'')+'></label>';
const selectField=(label,name,value,rows,span='')=>'<label class="field '+span+'"><span>'+escapeHTML(label)+'</span><select name="'+name+'">'+optionList(rows,value)+'</select></label>';
const formatPoint=p=>p.map(value=>Number(value.toFixed(3))).join(', ');
const fileName=name=>(name||'工程成果').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').slice(0,100);
const dataURL=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
const blobFromDataURL=url=>{const bytes=constructionDataURLBytes(url);return new Blob([bytes],{type:url.slice(5,url.indexOf(';'))});};

/** Read one explicit project. A legacy global-active preference is never consulted here. */
export async function readConstructionProject({project,platformLibrary,legacyStore=null,modelRecord=null}){
  if(!project)throw new Error('工程项目不存在，未打开其他草图。');
  if(modelRecord)projectBuildingId(project,modelRecord.id);
  const snapshot=await platformLibrary.getWorkspace(project.id,'construction');
  let workspace=snapshot?.payload??null,legacyId=null;
  if(!workspace){
    const aliases=project.aliases.filter(a=>a.kind==='construction'&&a.scope==='local');
    if(aliases.length>1)throw new Error('此项目关联多份旧草图档案，请明确选择后再继续。');
    if(aliases.length){
      legacyId=aliases[0].id;
      workspace=await legacyStore?.get(legacyId);
      if(!workspace)throw new Error('关联的草图原档案不存在，未替换成其他工作。');
    }else if(modelRecord&&legacyStore){
      const matches=(await legacyStore.list()).filter(row=>row.libraryDocumentId===modelRecord.id);
      if(matches.length>1)throw new Error('此模型有多份旧草图工作，请在恢复列表中明确选择。');
      if(matches.length){legacyId=matches[0].id;workspace=await legacyStore.get(legacyId);if(!workspace)throw new Error('草图原档案读取未完成。');}
    }
  }
  workspace=await verifyConstructionSources(normalizeConstructionWorkspace(workspace??createConstructionWorkspace()));
  if(workspace.libraryDocumentId){
    projectBuildingId(project,workspace.libraryDocumentId);
    if(modelRecord&&workspace.libraryDocumentId!==modelRecord.id)throw new Error('这份草图属于项目中的另一模型，请明确选择对应模型。');
  }
  const source={...(snapshot?.source??{}),workspaceId:workspace.id,legacyId:snapshot?.source?.legacyId??legacyId,model:snapshot?.source?.model??null};
  let modelConflict=false;
  if(modelRecord){
    const latestKey=buildingProjectKey(modelRecord.project),localKey=workspace.project?buildingProjectKey(workspace.project):null;
    if(!workspace.project||localKey===latestKey){
      if(!workspace.project)workspace=attachConstructionProject(workspace,modelRecord.project,{origin:'project',libraryDocumentId:modelRecord.id});
      workspace.libraryDocumentId=modelRecord.id;
      source.model={id:modelRecord.id,revision:modelRecord.revision,key:latestKey};
    }else if(source.model?.id===modelRecord.id&&source.model.revision!==modelRecord.revision&&localKey===source.model.key){
      workspace=attachConstructionProject(workspace,modelRecord.project,{origin:'project',libraryDocumentId:modelRecord.id});
      source.model={id:modelRecord.id,revision:modelRecord.revision,key:latestKey};
    }else if(source.model?.id!==modelRecord.id||source.model.revision!==modelRecord.revision){
      modelConflict=true; // Both sources remain intact until a deliberate reconciliation.
    }
    if(!workspace.geometry.name)workspace.geometry.name=modelRecord.project.name;
    if(!workspace.source)workspace.source={kind:'project',name:modelRecord.project.name};
  }
  return {workspace,snapshot,source,modelConflict};
}

/** Serialized local saves retain the caller's expected revision after any conflict. */
export class ConstructionProjectSession {
  constructor(platformLibrary,projectId,{snapshot=null,source=null}={}){
    this.library=platformLibrary;this.projectId=projectId;this.revision=snapshot?.revision??0;
    this.source=source;this.error=null;this.pending=null;this.running=null;
    this.savedText=snapshot?JSON.stringify(normalizeConstructionWorkspace(snapshot.payload)):null;
    this.savedSourceText=snapshot?JSON.stringify(snapshot.source):null;
  }
  async save(input){
    const workspace=normalizeConstructionWorkspace(input),text=JSON.stringify(workspace),source=clone(this.source),sourceText=JSON.stringify(source);
    this.pending=workspace;
    const previous=this.running;
    const work=async()=>{
      if(this.error)throw this.error;
      if(text===this.savedText&&sourceText===this.savedSourceText){if(this.pending===workspace)this.pending=null;return {revision:this.revision,payload:workspace};}
      try{
        const saved=await this.library.saveWorkspace(this.projectId,'construction',workspace,{expectedRevision:this.revision,source,
          ...(this.revision===0&&source?.legacyId?{migrationKey:'construction:'+source.legacyId}:{})});
        this.revision=saved.revision;this.savedText=text;this.savedSourceText=sourceText;if(this.pending===workspace)this.pending=null;return saved;
      }catch(error){this.error=error;throw error;}
    };
    const running=(previous?previous.catch(()=>{}):Promise.resolve()).then(work);
    this.running=running;
    try{return await running;}finally{if(this.running===running)this.running=null;}
  }
}

/** Associate explicit source identities; names are display metadata only. */
export async function connectConstructionProject({workspace,platformLibrary,projectId=null}){
  const alias={kind:'construction',id:workspace.id,scope:'local'};
  const owner=await platformLibrary.findByAlias(alias);
  let project=projectId?await platformLibrary.get(projectId):owner;
  if(projectId&&!project)throw new Error('工程项目不存在，草图未写入其他项目。');
  if(project&&owner&&owner.id!==project.id)throw Object.assign(new Error('这份草图已属于另一工程项目，请从其原项目继续。'),{code:'ALIAS_CONFLICT'});
  if(project&&workspace.libraryDocumentId){
    const modelOwner=await platformLibrary.findByAlias({kind:'building',id:workspace.libraryDocumentId,scope:'local'});
    if(modelOwner&&modelOwner.id!==project.id)throw Object.assign(new Error('此草图引用了另一工程项目的模型，原始关联保持原样。'),{code:'ALIAS_CONFLICT'});
  }
  if(!project&&workspace.libraryDocumentId){
    project=await platformLibrary.ensureProjectForAlias({kind:'building',id:workspace.libraryDocumentId,scope:'local'},{name:workspace.project?.name||workspace.geometry.name||'草图深化项目'});
  }
  project??=await platformLibrary.ensureProjectForAlias(alias,{name:workspace.project?.name||workspace.geometry.name||'草图深化项目'});
  if(!project.aliases.some(a=>a.kind==='construction'&&a.scope==='local'&&a.id===workspace.id))project=await platformLibrary.linkAlias(project.id,alias,{expectedRevision:project.revision});
  if(workspace.libraryDocumentId&&!project.aliases.some(a=>a.kind==='building'&&a.scope==='local'&&a.id===workspace.libraryDocumentId)){
    project=await platformLibrary.linkAlias(project.id,{kind:'building',id:workspace.libraryDocumentId,scope:'local'},{expectedRevision:project.revision});
  }
  return project;
}

/** Continue the same model, comparing its original library revision before any write. */
export async function commitConstructionModel({workspace,source,project,platformLibrary,buildingLibrary}){
  if(!isConstructionModelCurrent(workspace))throw new Error('请先确认并建立当前草图模型。');
  project=await platformLibrary.get(project.id);
  if(!project)throw new Error('工程项目不存在，模型未写入其他项目。');
  const linked=projectBuildingId(project,workspace.libraryDocumentId);
  if(linked){
    if(workspace.libraryDocumentId!==linked||source?.model?.id!==linked||!Number.isSafeInteger(source.model.revision))throw new Error('原模型版本尚未核对，请先恢复对应模型后再继续 BIM。');
    const record=await buildingLibrary.get(linked);
    if(!record)throw new Error('原模型文档不存在，未自动创建替代模型。');
    if(record.revision!==source.model.revision)throw Object.assign(new Error('BIM 模型已有新修订，草图输入已保留，请先核对两边修改后继续。'),{code:'REVISION_CONFLICT',expectedRevision:source.model.revision,actualRevision:record.revision});
    return buildingProjectKey(record.project)===buildingProjectKey(workspace.project)?record:buildingLibrary.save(linked,workspace.project,{expectedRevision:source.model.revision});
  }
  const record=await buildingLibrary.create(workspace.project);
  await platformLibrary.linkAlias(project.id,{kind:'building',id:record.id,scope:'local'},{expectedRevision:project.revision});
  return record;
}

/** Exact submitted image is used for both recognition and tracing. Original bytes are retained separately. */
export async function prepareConstructionImage(blob,{name,originalSHA256}={}){
  const raw=new Uint8Array(await blob.arrayBuffer());
  const png=raw[0]===137&&raw[1]===80&&raw[2]===78&&raw[3]===71;
  const jpeg=raw[0]===255&&raw[1]===216&&raw[2]===255;
  if(!png&&!jpeg)throw new TypeError('请选择有效的 PNG 或 JPEG 图像');
  const mime=png?'image/png':'image/jpeg';const originalHash=originalSHA256??await sketchSHA256(raw);
  const imageBlob=new Blob([raw],{type:mime});
  const bitmap=await createImageBitmap(imageBlob);
  try{
    if(bitmap.width*bitmap.height>100000000)throw new RangeError('图像像素过多，请裁剪为单张平面图');
    let width=bitmap.width,height=bitmap.height,out=imageBlob;
    if(width>4096||height>4096||out.size>SKETCH_MAX_IMAGE_BYTES){
      let scale=Math.min(1,2048/Math.max(width,height));
      const canvas=document.createElement('canvas'),context=canvas.getContext('2d');
      for(let attempt=0;attempt<8;attempt++){
        width=Math.max(1,Math.round(bitmap.width*scale));height=Math.max(1,Math.round(bitmap.height*scale));
        canvas.width=width;canvas.height=height;context.fillStyle='white';context.fillRect(0,0,width,height);context.drawImage(bitmap,0,0,width,height);
        out=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',attempt<3?.88-attempt*.12:.68));
        if(out&&out.size<=SKETCH_MAX_IMAGE_BYTES)break;scale*=.78;
      }
      if(!out||out.size>SKETCH_MAX_IMAGE_BYTES)throw new RangeError('图像仍超过识别大小，请裁剪后重新导入');
    }
    const bytes=new Uint8Array(await out.arrayBuffer()),sha256=await sketchSHA256(bytes);
    return {blob:out,dataURL:await dataURL(out),source:{name:name??'草图.png',mime:out.type,sha256,originalSHA256:originalHash,width,height,units:'px'}};
  }finally{bitmap.close();}
}

export async function initConstructionUI(){
  const $=id=>document.getElementById(id),$$=selector=>Array.from(document.querySelectorAll(selector));
  let state=createConstructionWorkspace(),store=null,library=null,saveTimer=null,viewer=null,busy=false,selectedWall=null,traceMode='select',traceStart=null,traceHistory=[],viewBox=null,showingModel=false,reportKey=null,selectedSheet=0,pdfFile=null,recognitionController=null,recognitionCancelled=false,platformLibrary=null,platformProject=null,projectSession=null,modelConflict=false,initialized=false,navigatingWorkspace=false;
  $('main').inert=true;
  const showError=error=>{$('construction-error').textContent=error?.message??String(error);$('construction-error').hidden=false;$('construction-notice').hidden=true;};
  const notice=message=>{$('construction-notice').textContent=message;$('construction-notice').hidden=!message;};
  const clearError=()=>{$('construction-error').hidden=true;};
  const guarded=fn=>async event=>{try{if(!initialized)throw new Error('当前项目尚未载入，请先恢复对应档案。');clearError();await fn(event);}catch(error){showError(error);}};
  const hasReport=()=>!!state.report&&reportKey===constructionReviewKey(state);
  function showTab(name){for(const tab of $$('[data-tab]')){const active=tab.dataset.tab===name;tab.classList.toggle('is-active',active);tab.setAttribute('aria-selected',String(active));}for(const panel of $$('[data-panel]'))panel.hidden=panel.dataset.panel!==name;if(name==='sketch'&&showingModel)requestAnimationFrame(()=>viewer?.resize());}
  function queueSave(){
    clearTimeout(saveTimer);$('autosave-status').textContent='正在保存当前工作…';
    saveTimer=setTimeout(()=>persist().catch(error=>{$('autosave-status').textContent=error.message;}),450);
  }
  async function persist(){
    clearTimeout(saveTimer);saveTimer=null;const snapshot=normalizeConstructionWorkspace(state);
    if(!projectSession)throw new Error('本机项目存储尚未就绪，请下载工作档案保存。');
    try{
      const saved=await projectSession.save(snapshot);
      $('autosave-status').textContent='已保存于本机当前项目 · 草图修订 '+saved.revision+' · 重要成果请下载档案';
      announceProjectSave('construction',saved.revision);return saved;
    }catch(error){$('autosave-status').textContent='当前输入尚未保存：'+error.message;throw error;}
  }
  function invalidateReport(){state.report=null;reportKey=null;renderSummary();renderReview();renderDrawings();}
  function dirtyGeometry(){state.inputRevision++;state.modelOrigin='sketch';state.geometry.geometryConfirmed=false;invalidateReport();queueSave();}
  function replaceCandidate(candidate,{record=true,clearWallDraft=false}={}){
    const nextState=replaceConstructionCandidate(state,candidate);
    if(clearWallDraft){nextState.drafts={...nextState.drafts};delete nextState.drafts.wall;}
    if(record&&state.candidate){traceHistory.push(clone(state.candidate));if(traceHistory.length>30)traceHistory.shift();}
    state=nextState;traceStart=null;reportKey=null;renderGeometry();renderSketch();renderWallList();renderCandidates();renderSummary();renderReview();renderDrawings();queueSave();
  }
  function requireModel(){if(!isConstructionModelCurrent(state))throw new Error(state.project?'草图或尺寸已修改，请先重新确认并建立模型。':'请先导入项目，或从已确认草图建立模型。');}
  function renderSummary(){
    const current=isConstructionModelCurrent(state),ready=hasReport();
    $('source-summary').textContent=state.source?.name??(state.project?state.project.name:'等待导入');
    $('geometry-summary').textContent=state.project?(current?'模型已建立':'输入已修改，待重新建模'):state.candidate?(state.geometry.scaleConfirmed?'比例已确认，待建模':'等待核对尺寸'):'尚未确认';
    $('engineering-summary').textContent=ready?state.report.summary.pendingCount+' 项待补，'+state.report.summary.blockingCount+' 项需处理':current?'可以继续专业深化':'等待模型';
    $('delivery-summary').textContent=ready?state.report.summary.drawingSheetCount+' 张协调草图 · 待专业审校':'未生成当前版本成果';
    for(const id of ['run-review','refresh-review','generate-drawings','continue-bim','download-project'])$(id).disabled=!current||busy;
    for(const id of ['download-budget','download-package','print-book'])$(id).disabled=!ready||busy;
    $('show-model').disabled=!state.project||busy;$('build-from-sketch').disabled=!state.candidate||busy;
    for(const control of $('geometry-form').querySelectorAll('input,select,button'))control.disabled=!state.candidate||busy;
    $('recognize-sketch').disabled=!state.source?.imageDataURL||busy;
    $('source-file').disabled=busy;$('new-blank').disabled=busy;$('load-pdf-page').disabled=busy;
    $('restore-workspace').disabled=busy;$('import-workspace').disabled=busy;
    $('undo-trace').disabled=!traceHistory.length||busy;$('apply-wall-kind').disabled=!state.candidate?.walls.some(w=>w.selected)||busy;
    $('add-cost-item').disabled=!current||busy;
    $('download-dxf').disabled=!ready||!state.report?.drawings.sheets[selectedSheet]||busy;$('download-svg').disabled=$('download-dxf').disabled;
    for(const button of $$('[data-trace-mode]'))button.disabled=!state.candidate||busy;
    if(state.project&&!current)notice('草图或尺寸已有修改。当前三维模型为修改前版本，重新建立模型后才能导出本次成果。');
  }
  function renderGeometry(){
    const g=state.geometry;for(const [id,key]of [['project-name','name'],['scale-mode','scaleMode'],['coordinate-unit','unit'],['calibration-metres','metres'],['level-height','levelHeight'],['wall-thickness','wallThickness'],['slab-thickness','slabThickness']])$(id).value=g[key]??'';
    $('scale-confirmed').checked=g.scaleConfirmed;$('geometry-confirmed').checked=g.geometryConfirmed;
    $('point-calibration').hidden=g.scaleMode==='unit';$('unit-calibration').hidden=g.scaleMode!=='unit';
    $('scale-mode').querySelector('[value="unit"]').disabled=state.candidate?.coordinates==='image-pixels-top-left';
    $('calibration-points').textContent=g.calibrationPoints.length===2?'已选：('+formatPoint(g.calibrationPoints[0])+') → ('+formatPoint(g.calibrationPoints[1])+')':'选择「两点定标」，点击图上一段已知长度的两个端点。';
    $('sketch-brief').value=state.brief;
  }
  function candidateBounds(){
    const c=state.candidate;if(!c)return [0,0,1000,700];
    if(c.coordinates==='image-pixels-top-left')return [0,0,c.source.width,c.source.height];
    const points=[...(c.source.bounds?[c.source.bounds.min,c.source.bounds.max]:[[0,0],[c.source.width,c.source.height]]),...c.walls.flatMap(w=>[w.start,w.end]),...c.spaces.flatMap(s=>s.polygon),...c.outline];
    const xs=points.map(p=>p[0]),ys=points.map(p=>-p[1]);const minX=Math.min(...xs),minY=Math.min(...ys),width=Math.max(1,Math.max(...xs)-minX),height=Math.max(1,Math.max(...ys)-minY),margin=Math.max(width,height)*.045;
    return [minX-margin,minY-margin,width+margin*2,height+margin*2];
  }
  const displayPoint=p=>[p[0],state.candidate?.coordinates==='cad-xy'?-p[1]:p[1]];
  function renderSketch(){
    const c=state.candidate,svg=$('sketch-canvas');viewBox??=candidateBounds();svg.setAttribute('viewBox',viewBox.join(' '));svg.dataset.mode=traceMode;
    $('sketch-empty').hidden=!!c||showingModel;$('sketch-canvas').toggleAttribute('hidden',showingModel);$('construction-model').hidden=!showingModel;$('trace-tools').hidden=showingModel;
    $('show-model').classList.toggle('is-active',showingModel);$('show-sketch').classList.toggle('is-active',!showingModel);
    $('pdf-controls').hidden=state.source?.kind!=='pdf';
    if(!c){svg.replaceChildren();$('canvas-count').textContent=state.project?'已导入工程模型，点击三维模型查看':'尚无几何';$('source-diagnostics').replaceChildren();$('source-details').textContent=state.project?'已载入原生工程模型，保留实际构件与工程信息。':'PDF 在本机转为所选页图片。DWG 请另存为 DXF。';return;}
    const size=Math.max(viewBox[2],viewBox[3])/250,fragments=[];
    if(state.source?.imageDataURL)fragments.push('<image x="0" y="0" width="'+c.source.width+'" height="'+c.source.height+'" href="'+state.source.imageDataURL+'"/>');
    for(const space of c.spaces){const points=space.polygon.map(p=>displayPoint(p).join(',')).join(' ');fragments.push('<polygon points="'+points+'" fill="'+(space.selected?'#4d976e':'#8b9790')+'" fill-opacity=".12" stroke="'+(space.selected?'#438564':'#94a39a')+'" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>');}
    if(c.outline.length)fragments.push('<polygon points="'+c.outline.map(p=>displayPoint(p).join(',')).join(' ')+'" fill="none" stroke="#6a7fbd" stroke-width="2" stroke-dasharray="8 5" vector-effect="non-scaling-stroke"/>');
    for(const wall of c.walls){const [x1,y1]=displayPoint(wall.start),[x2,y2]=displayPoint(wall.end),color=wall.id===selectedWall?'#c27b25':wall.selected?'#14744f':'#8d9f96';fragments.push('<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+color+'" stroke-width="'+(wall.selected?3:1.5)+'" vector-effect="non-scaling-stroke"/><line data-wall-id="'+escapeHTML(wall.id)+'" x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="transparent" stroke-width="16" vector-effect="non-scaling-stroke"><title>'+escapeHTML(wall.id+' · '+({unknown:'待判断',external:'外墙',internal:'内墙'}[wall.kind]))+'</title></line>');if(wall.id===selectedWall)for(const [x,y]of [[x1,y1],[x2,y2]])fragments.push('<circle cx="'+x+'" cy="'+y+'" r="'+size+'" fill="#fff" stroke="'+color+'" stroke-width="2" vector-effect="non-scaling-stroke"/>');}
    for(const opening of c.openings.filter(o=>o.selected)){const w=c.walls.find(w=>w.id===opening.wallId),length=Math.hypot(w.end[0]-w.start[0],w.end[1]-w.start[1]),at=distance=>displayPoint(w.start.map((v,i)=>v+(w.end[i]-v)*distance/length)),a=at(opening.offset),b=at(opening.offset+opening.width);fragments.push('<line x1="'+a[0]+'" y1="'+a[1]+'" x2="'+b[0]+'" y2="'+b[1]+'" stroke="'+(opening.kind==='door'?'#d8964f':'#3f8eb8')+'" stroke-width="6" vector-effect="non-scaling-stroke"><title>'+escapeHTML(opening.id)+'</title></line>');}
    const calibration=state.geometry.calibrationPoints.map(displayPoint);if(calibration.length===2)fragments.push('<line x1="'+calibration[0][0]+'" y1="'+calibration[0][1]+'" x2="'+calibration[1][0]+'" y2="'+calibration[1][1]+'" stroke="#7342a2" stroke-dasharray="6 4" stroke-width="2" vector-effect="non-scaling-stroke"/>');
    for(const p of [...calibration,...(traceStart?[displayPoint(traceStart)]:[])])fragments.push('<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+size*1.5+'" fill="#fff" stroke="#7342a2" stroke-width="2" vector-effect="non-scaling-stroke"/>');
    svg.innerHTML=fragments.join('');
    $('canvas-count').textContent=c.walls.filter(w=>w.selected).length+' / '+c.walls.length+' 条墙线已选 · '+c.spaces.filter(s=>s.selected).length+' 个空间 · '+c.openings.filter(o=>o.selected).length+' 个门窗';
    $('source-diagnostics').innerHTML=c.diagnostics.map(row=>'<p>'+escapeHTML(row.message)+'</p>').join('');
    $('source-details').textContent=c.source.name+' · '+(c.coordinates==='image-pixels-top-left'?c.source.width+' × '+c.source.height+' 像素':'CAD 坐标 · '+c.source.units)+' · '+c.source.sha256.slice(0,12);
    $('pdf-controls').hidden=state.source?.kind!=='pdf';if(state.source?.kind==='pdf'){$('pdf-page').value=state.source.pageNumber;$('pdf-page').max=state.source.pageCount;$('pdf-pages').textContent='共 '+state.source.pageCount+' 页，当前保留第 '+state.source.pageNumber+' 页';}
  }
  function renderWallList(){
    const walls=state.candidate?.walls??[];$('wall-count').textContent=walls.length+' 条';
    const layers=[...new Set(walls.map(w=>w.layer??'手工 / 识别'))];
    $('layer-selection').innerHTML=layers.map((layer,index)=>{const rows=walls.filter(w=>(w.layer??'手工 / 识别')===layer);return '<label class="layer-option"><input type="checkbox" data-layer-index="'+index+'"'+(rows.every(w=>w.selected)?' checked':'')+'><span>'+escapeHTML(layer)+' ('+rows.length+')</span></label>';}).join('');
    $('layer-selection').querySelectorAll('input').forEach(input=>{const layer=layers[Number(input.dataset.layerIndex)],rows=walls.filter(w=>(w.layer??'手工 / 识别')===layer);input.indeterminate=rows.some(w=>w.selected)&&!rows.every(w=>w.selected);input.addEventListener('change',guarded(()=>{const next=clone(state.candidate);for(const wall of next.walls)if((wall.layer??'手工 / 识别')===layer)wall.selected=input.checked;replaceCandidate(next);}));});
    $('wall-list').innerHTML=walls.length?walls.map(w=>'<div class="wall-row '+(w.id===selectedWall?'is-selected':'')+'"><input type="checkbox" data-wall-check="'+escapeHTML(w.id)+'" aria-label="将 '+escapeHTML(w.id)+' 作为墙体"'+(w.selected?' checked':'')+'><button type="button" data-wall-select="'+escapeHTML(w.id)+'">'+escapeHTML(w.id)+' · '+escapeHTML({unknown:'待判断',external:'外墙',internal:'内墙'}[w.kind])+'</button></div>').join(''):'<p class="muted">尚无墙线。请选择描墙，在原图点击墙中心线的两个端点。</p>';
    const wall=walls.find(w=>w.id===selectedWall);$('wall-form').hidden=!wall;
    if(wall){$('wall-name').value=wall.id;$('wall-x1').value=wall.start[0];$('wall-y1').value=wall.start[1];$('wall-x2').value=wall.end[0];$('wall-y2').value=wall.end[1];$('wall-selected').checked=wall.selected;$('wall-kind').value=wall.kind;
      if(state.drafts.wall?.id===wall.id)for(const [id,value]of Object.entries(state.drafts.wall.values)){if(id==='wall-selected')$(id).checked=value;else $(id).value=value;}
    }
  }
  function renderCandidates(){
    const c=state.candidate;if(!c){$('candidate-details').innerHTML='<p class="muted">识别的空间和门窗将在这里列出。</p>';return;}
    const spaces=c.spaces.map(s=>'<div class="candidate-row"><label class="check-field"><input type="checkbox" data-space-id="'+escapeHTML(s.id)+'"'+(s.selected?' checked':'')+'><span>'+escapeHTML(s.name)+' · '+s.polygon.length+' 个轮廓点</span></label><small>'+escapeHTML(s.evidence??'轮廓保留原始坐标，可在模型建立后继续编辑。')+'</small></div>').join('');
    const openings=c.openings.map(o=>{const height=state.geometry.openingHeights[o.id]??{};return '<div class="candidate-row"><label class="check-field"><input type="checkbox" data-opening-id="'+escapeHTML(o.id)+'"'+(o.selected?' checked':'')+'><span>'+escapeHTML(o.id)+' · '+(o.kind==='door'?'门':'窗')+'</span></label><small>宿主 '+escapeHTML(o.wallId)+'，原图宽度 '+o.width+'；请明确竖向尺寸。</small><div class="form-two"><label class="field"><span>洞口高度 / m</span><input data-opening-height="'+escapeHTML(o.id)+'" data-dimension="height" type="number" min="0.2" step="any" value="'+escapeHTML(height.height??'')+'" placeholder="待确认"></label><label class="field"><span>窗台 / 门槛 / m</span><input data-opening-height="'+escapeHTML(o.id)+'" data-dimension="sill" type="number" min="0" step="any" value="'+escapeHTML(height.sill??'')+'" placeholder="门需填写 0"></label></div></div>';}).join('');
    $('candidate-details').innerHTML=(spaces||openings?spaces+openings:'<p class="muted">当前没有空间或门窗候选。可先建墙，再到 BIM 工作台补充门窗与房间。</p>')+'<p class="field-help">'+(c.outline.length?'图中已提供楼板边界；请随其他几何一并核对。':'当前没有已确认的楼板外轮廓，不自动补造楼板。')+'</p>';
  }
  function contextDraft(){return state.drafts.context??null;}
  function renderContext(){
    const c=state.context,draft=contextDraft();$('project-location').value=draft?.location??c?.location??'';
    $('building-use').value=draft?.use??c?.conditions.find(row=>row.id==='project-use')?.value??'';
    const supplemental=c?.conditions.filter(row=>row.id.startsWith('note-'))??[];
    $('project-conditions').value=draft?.notes??supplemental.map(row=>row.value).join('\n');
    $('project-standards').value=draft?.standards??(c?.standards??[]).map(row=>row.title).join('\n');
    $('project-decisions').value=draft?.decisions??(c?.decisions??[]).map(row=>row.title).join('\n');
    $('known-conditions').innerHTML=!c?'<p class="field-help">先建立或导入模型，再登记与此项目关联的工程条件。表单中提前填写的说明会保留。</p>':'<p class="field-help">填写条件值、来源及确认人后，逐项确认。保存记录不代替专业计算。</p>'+c.conditions.filter(row=>!row.id.startsWith('note-')).map(row=>{const value=draft?.conditions?.[row.id]??row;return '<details class="condition-card"><summary>'+escapeHTML(row.name)+' '+badge(value.status==='confirmed'?'pass':'pending')+'</summary><div data-condition-id="'+escapeHTML(row.id)+'">'+field('条件值','value',value.value,{placeholder:'待补充'})+field('依据 / 来源','source',value.source)+field('确认人','confirmedBy',value.confirmedBy)+'<label class="check-field"><input name="confirmed" type="checkbox"'+(value.status==='confirmed'?' checked':'')+'><span>已核对本项工程条件</span></label></div></details>';}).join('');
    if(c){
      const standardDetails=c.standards.map(item=>{const row={...item,...draft?.standardDetails?.[item.id]};return '<details class="condition-card"><summary>规范 · '+escapeHTML(item.title)+'</summary><div data-standard-id="'+escapeHTML(item.id)+'">'+field('标准编号','code',row.code)+field('版本','version',row.version)+field('适用地区','region',row.region)+field('原文链接 / 来源','source',row.source)+field('适用性确认人','confirmedBy',row.confirmedBy)+selectField('适用性','applicability',row.applicability,[['unconfirmed','待确认'],['applicable','本项目适用'],['not-applicable','不适用，已有核对依据']])+'</div></details>';}).join('');
      const decisionDetails=c.decisions.map(item=>{const row={...item,...draft?.decisionDetails?.[item.id]};return '<details class="condition-card"><summary>决定 / 待决 · '+escapeHTML(item.title)+'</summary><div data-decision-id="'+escapeHTML(item.id)+'">'+field('决定依据 / 说明','note',row.note)+field('确认人','decidedBy',row.decidedBy)+selectField('状态','status',row.status,[['open','待解决 / 未确认'],['resolved','已解决并核对依据']])+(item.sourceProjectKey!==buildingProjectKey(state.project)?'<button type="button" class="button small secondary" data-confirm-decision="'+escapeHTML(item.id)+'">已重新核对本项决定</button>':'')+'</div></details>';}).join('');
      $('known-conditions').insertAdjacentHTML('beforeend',standardDetails+decisionDetails+(c.sourceProjectKey!==buildingProjectKey(state.project)?'<p class="field-help">模型已变化，旧工程条件与规范适用性确认保持待复核。逐项核对后，可明确重新绑定当前版本。</p><button type="button" id="confirm-current-context" class="button secondary">已逐项重新核对当前工程条件</button>':''));
      $('confirm-current-context')?.addEventListener('click',guarded(()=>{commitContext();state.context.sourceProjectKey=buildingProjectKey(state.project);invalidateReport();renderContext();queueSave();notice('工程条件与规范适用性已按你的确认绑定当前模型；各预算数量仍单独核对。');}));
      for(const button of $$('[data-confirm-decision]'))button.addEventListener('click',guarded(()=>{commitContext();const row=state.context.decisions.find(item=>item.id===button.dataset.confirmDecision);if(!row?.note||!row.decidedBy)throw new Error('请先补充本项决定的依据与确认人');row.sourceProjectKey=buildingProjectKey(state.project);row.status='resolved';invalidateReport();renderContext();queueSave();}));
    }
    const budget=state.drafts.budget??c?.budget??{};$('budget-stage').value=budget.stage??'drawing-budget';$('budget-currency').value=budget.currency??'CNY';$('budget-limit').value=budget.limit??'';$('budget-scope').value=budget.scope??'';$('budget-complete').checked=budget.scopeDeclaredComplete===true;
    $('confirm-current-budget')?.remove();if(c&&c.budget.sourceProjectKey!==buildingProjectKey(state.project)){$('budget-form').insertAdjacentHTML('beforeend','<button id="confirm-current-budget" type="button" class="button secondary">已重新核对当前费用范围</button>');$('confirm-current-budget').addEventListener('click',guarded(()=>{commitBudget();if(!state.context.budget.scopeDeclaredComplete)throw new Error('请先核对并勾选费用清单范围无遗漏');state.context.budget.sourceProjectKey=buildingProjectKey(state.project);invalidateReport();renderContext();queueSave();notice('费用范围声明已绑定当前模型，各项人工数量仍单独核对。');}));}
  }
  function readContextDraft(){const conditions={},standardDetails={},decisionDetails={};for(const node of $$('[data-condition-id]'))conditions[node.dataset.conditionId]={value:node.querySelector('[name="value"]').value,source:node.querySelector('[name="source"]').value,confirmedBy:node.querySelector('[name="confirmedBy"]').value,status:node.querySelector('[name="confirmed"]').checked?'confirmed':'unconfirmed'};for(const node of $$('[data-standard-id]'))standardDetails[node.dataset.standardId]=readCostForm(node);for(const node of $$('[data-decision-id]'))decisionDetails[node.dataset.decisionId]=readCostForm(node);return {location:$('project-location').value,use:$('building-use').value,notes:$('project-conditions').value,standards:$('project-standards').value,decisions:$('project-decisions').value,conditions,standardDetails,decisionDetails};}
  function readBudgetDraft(){return {stage:$('budget-stage').value,currency:$('budget-currency').value,limit:$('budget-limit').value,scope:$('budget-scope').value,scopeDeclaredComplete:$('budget-complete').checked};}
  function commitContext(){
    if(!state.project)return;const c=clone(state.context),draft=readContextDraft(),lines=value=>value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
    c.location=draft.location;c.conditions=c.conditions.filter(row=>!row.id.startsWith('note-')).map(row=>({...row,...(draft.conditions[row.id]??{}),...(row.id==='project-use'?{value:draft.use}:{}),...(row.id==='project-location'?{value:draft.location}:{})}));
    for(const [i,value]of lines(draft.notes).entries())c.conditions.push({id:'note-'+i,name:'补充条件 '+(i+1),discipline:'general',value,unit:'',source:'',status:'unconfirmed',confirmedBy:'',objectIds:[]});
    c.standards=lines(draft.standards).map(title=>{const existing=c.standards.find(row=>row.title===title);return existing?{...existing,...draft.standardDetails[existing.id]}:{id:uid('standard'),title,code:'',version:'',region:'',source:'',effectiveDate:null,discipline:'general',applicability:'unconfirmed',confirmedBy:''};});
    c.decisions=lines(draft.decisions).map(title=>{const existing=c.decisions.find(row=>row.title===title);if(!existing)return {id:uid('decision'),title,discipline:'general',status:'open',note:'',decidedBy:'',objectIds:[],sourceProjectKey:buildingProjectKey(state.project)};const values=draft.decisionDetails[existing.id]??{};return {...existing,...values,...(existing.status!=='resolved'&&values.status==='resolved'?{sourceProjectKey:buildingProjectKey(state.project)}:{})};});
    state.context=createConstructionContext(state.project,c);delete state.drafts.context;
  }
  function commitBudget(){if(!state.project)return;const draft=readBudgetDraft(),budget={...state.context.budget,...draft,limit:constructionNumber(draft.limit,'造价控制上限',{nullable:true})};if(draft.scopeDeclaredComplete&&!state.context.budget.scopeDeclaredComplete)budget.sourceProjectKey=buildingProjectKey(state.project);state.context=createConstructionContext(state.project,{...state.context,budget});delete state.drafts.budget;}
  function readCostForm(form){const values={};for(const input of form.querySelectorAll('[name]'))values[input.name]=input.multiple?Array.from(input.selectedOptions).map(o=>o.value):input.value;return values;}
  function renderCosts(){
    const items=state.context?.budget.items??[],objects=state.project?listBimObjects(state.project):[];
    $('cost-items').innerHTML=items.length?items.map(item=>{const row={...item,...(state.drafts.costs?.[item.id]??{})};const stale=item.sourceProjectKey!==buildingProjectKey(state.project);return '<form class="cost-card" data-cost-id="'+escapeHTML(item.id)+'"><div class="cost-card-header"><strong>'+escapeHTML(item.name)+'</strong><button type="button" data-remove-cost="'+escapeHTML(item.id)+'" class="button small secondary">移除此项</button></div><div class="cost-card-fields">'+field('清单名称','name',row.name,{span:'span-2'})+selectField('专业','discipline',row.discipline,CONSTRUCTION_DISCIPLINES.map(d=>[d.id,d.label]))+selectField('费用类别','kind',row.kind,[['material','材料 / 综合项目'],['labor','人工'],['plant','机械'],['other','其他']])+selectField('数量来源','quantitySource',row.quantitySource,[['manual','人工核定'],['count','所选构件数量'],['length','所选构件长度'],['area','所选构件面积'],['netVolume','所选构件净体积'],['mass','所选构件质量']])+field('人工数量','quantity',row.quantity,{type:'number',min:0,step:'any',placeholder:'未知留空'})+field('单位','unit',row.unit)+field('单价','unitRate',row.unitRate,{type:'number',min:0,step:'any',placeholder:'未报价留空'})+selectField('币种','currency',row.currency,[['CNY','人民币 CNY'],['USD','美元 USD'],['EUR','欧元 EUR'],['GBP','英镑 GBP'],['JPY','日元 JPY'],['HKD','港元 HKD']])+field('数量系数','factor',row.factor,{type:'number',min:0,step:'any'})+field('报价日期','priceDate',row.priceDate,{type:'date'})+field('报价依据 / 来源','priceSource',row.priceSource)+field('计量口径 / 测算依据','measurementBasis',row.measurementBasis,{span:'span-2'})+'<label class="field span-2"><span>关联模型构件（可多选）</span><select name="objectIds" multiple size="3">'+objects.map(object=>'<option value="'+escapeHTML(object.id)+'"'+((row.objectIds??[]).includes(object.id)?' selected':'')+'>'+escapeHTML((object.name??object.id)+' · '+object.id)+'</option>').join('')+'</select></label></div><div class="cost-card-footer"><p>'+(stale?'人工数量或范围来自旧版本 / 未确认，请核对后明确确认。':'数量关联当前模型；自动工程量使用原始几何口径。')+'</p><div class="action-row"><button class="button small secondary" type="submit">保存此项</button><button class="button small secondary" type="button" data-confirm-cost="'+escapeHTML(item.id)+'">已核对当前数量</button></div></div></form>';}).join(''):'<p class="muted">尚无费用项。没有报价时，预算总额保持未知。</p>';
  }
  function commitCosts({confirmId=null}={}){
    if(!state.context)return;const items=clone(state.context.budget.items);
    for(const form of $$('[data-cost-id]')){const row=items.find(i=>i.id===form.dataset.costId),values=readCostForm(form);if(!row)continue;const quantity=constructionNumber(values.quantity,'人工数量',{nullable:true}),rate=constructionNumber(values.unitRate,'单价',{nullable:true});const previousQuantity=row.quantity;Object.assign(row,values,{quantity,unitRate:rate,factor:constructionNumber(values.factor,'数量系数'),priceDate:values.priceDate||null});if(confirmId===row.id||row.sourceProjectKey===null&&quantity!==null||previousQuantity!==quantity&&quantity!==null)row.sourceProjectKey=buildingProjectKey(state.project);}
    state.context=createConstructionContext(state.project,{...state.context,budget:{...state.context.budget,items}});delete state.drafts.costs;
  }
  function commitAll(){commitContext();commitBudget();commitCosts();}
  function renderReview(){
    const report=hasReport()?state.report:null;
    if(!report){$('review-summary').replaceChildren();$('discipline-status').replaceChildren();$('review-issues').innerHTML='<p class="muted">'+(state.project?'请对当前模型运行检查。未运行的项目保留为待确认。':'建立或导入模型后即可查看待补事项。')+'</p>';$('budget-result').innerHTML='<p class="muted">尚未运行当前版本的费用核对。</p>';$('review-description').textContent='工程条件、实际计算与专业能力缺项分别记录。';return;}
    $('review-description').textContent='当前模型第 '+report.projectRevision+' 版 · '+new Date(report.createdAt).toLocaleString('zh-CN')+' · 施工深化协调草案，待专业审校';
    $('review-summary').innerHTML=[['需要处理',report.summary.blockingCount],['需要补充 / 专业深化',report.summary.pendingCount],['需复核',report.summary.warningCount],['当前图纸',report.summary.drawingSheetCount]].map(([label,value])=>'<div><span>'+escapeHTML(label)+'</span><strong>'+value+'</strong></div>').join('');
    $('discipline-status').innerHTML=report.disciplines.map(d=>'<section class="discipline-card"><h3>'+escapeHTML(d.label)+' '+badge(d.status)+'</h3><p>当前计算：'+escapeHTML(stateLabel(d.calculationStatus))+'</p><details><summary>当前支持的工作</summary><ul>'+d.implemented.map(v=>'<li>'+escapeHTML(v)+'</li>').join('')+'</ul></details><p><strong>还需完成</strong></p><ul>'+d.missing.map(v=>'<li>'+escapeHTML(v)+'</li>').join('')+'</ul></section>').join('');
    const issues=[...report.pendingItems].sort((a,b)=>{const ranks={fail:0,stale:1,warning:2,pending:3,unsupported:4};return(ranks[a.status]??5)-(ranks[b.status]??5);});
    $('review-issues').innerHTML=issues.length?issues.map(row=>'<article class="issue-row"><h3>'+badge(row.status)+' '+escapeHTML((labels[row.discipline]??row.discipline)+' · '+row.title)+'</h3><p>'+escapeHTML(row.message)+'</p>'+(row.objectIds?.length?'<p>关联构件：'+escapeHTML(row.objectIds.join('、'))+'</p>':'')+'</article>').join(''):'<p>本次已实现的检查未列出待处理项。仍需按各专业能力范围完成审校。</p>';
    const b=report.budget;$('budget-result').innerHTML=badge(b.status)+'<div class="budget-metric"><span>已计算小计</span><strong>'+money(b.knownCost,b.currency)+'</strong></div><div class="budget-metric"><span>完整范围总额</span><strong>'+money(b.totalCost,b.currency)+'</strong></div><div class="budget-metric"><span>控制上限</span><strong>'+money(b.limit,b.currency)+'</strong></div><div class="budget-metric"><span>完整范围剩余额度</span><strong>'+money(b.remaining,b.currency)+'</strong></div><table class="budget-table"><thead><tr><th>专业</th><th>已计算小计</th><th>状态</th></tr></thead><tbody>'+b.byDiscipline.map(row=>'<tr><td>'+escapeHTML(labels[row.id])+'</td><td>'+(row.rowCount?money(row.knownCost,b.currency):'尚无清单')+'</td><td>'+escapeHTML(stateLabel(row.status))+'</td></tr>').join('')+'</tbody></table><p class="field-help">已计算小计只含明确数量与单价；范围或价格未齐时，总额与余额保持未知。预算结果不代表工程合规。</p>';
  }
  function renderDrawings(){
    const drawings=hasReport()?state.report.drawings:null;
    if(!drawings){$('drawing-list').innerHTML='<p class="muted">生成当前图册后可预览。</p>';$('drawing-preview').hidden=true;$('drawing-preview').removeAttribute('srcdoc');$('drawing-empty').hidden=false;return;}
    if(selectedSheet>=drawings.sheets.length)selectedSheet=0;
    const missing=drawings.index.omittedViews?.length??0;
    $('drawing-description').textContent=drawings.sheets.length+' 张图纸来自当前模型。'+(missing?'有 '+missing+' 个预设视图未截取到实体，详见检查事项。':'')+'完整结构配筋、机电系统图与构造节点仍须专业深化。';
    $('drawing-list').innerHTML=drawings.sheets.map((sheet,index)=>'<button type="button" data-sheet-index="'+index+'" class="'+(index===selectedSheet?'is-active':'')+'">'+escapeHTML(sheet.title??sheet.id)+'<small>'+escapeHTML(sheet.id)+' · '+escapeHTML(sheet.paper??'A3')+' · 1:'+sheet.scale+'</small></button>').join('');
    const sheet=drawings.sheets[selectedSheet];if(sheet){$('drawing-preview').hidden=false;$('drawing-empty').hidden=true;$('drawing-preview').srcdoc='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:"><style>html,body{margin:0;background:white;}svg{display:block;width:100%;height:auto;}</style><body>'+sheet.svg+'</body></html>';}else{$('drawing-preview').hidden=true;$('drawing-preview').removeAttribute('srcdoc');$('drawing-empty').hidden=false;}
    $('package-note').textContent='交付包保留 '+state.report.summary.pendingCount+' 项待补、'+state.report.summary.blockingCount+' 项需处理事项，包含当前图纸、模型、有限范围计算与费用。原图和编辑输入另存于工作档案。';
  }
  function renderAll(){renderGeometry();renderSketch();renderWallList();renderCandidates();renderContext();renderCosts();renderReview();renderDrawings();renderSummary();}
  function captureDrafts(){
    state.drafts.context=readContextDraft();state.drafts.budget=readBudgetDraft();
    const costs={};for(const form of $$('[data-cost-id]'))costs[form.dataset.costId]=readCostForm(form);if(Object.keys(costs).length)state.drafts.costs=costs;
  }
  async function installWorkspace(next,{message='已载入工作，可以继续确认与编辑。',initial=false,existing=false,independent=false}={}){
    next=await verifyConstructionSources(normalizeConstructionWorkspace(next));
    if(!initial){
      navigatingWorkspace=true;
      try{await prepareProjectNavigation('./construction.html');}finally{navigatingWorkspace=false;}
      const imported={workspaceId:next.id,buildingDocumentId:next.libraryDocumentId};
      if(!existing&&(next.libraryDocumentId||await platformLibrary.findByAlias({kind:'construction',id:next.id,scope:'local'}))){next={...next,id:uid('workspace'),libraryDocumentId:null};}
      const currentIsEmpty=!state.source&&!state.candidate&&!state.project&&!state.brief&&!state.geometry.name;
      const target=await connectConstructionProject({workspace:next,platformLibrary,projectId:!existing&&!independent&&currentIsEmpty?platformProject.id:null});
      const previous=await platformLibrary.getWorkspace(target.id,'construction');
      if(!existing||!previous){
        const source={workspaceId:next.id,legacyId:existing?next.id:null,model:null,...(!existing&&imported.workspaceId!==next.id?{imported}:{} )};
        const nextSession=new ConstructionProjectSession(platformLibrary,target.id,{snapshot:previous,source});
        await nextSession.save(next);
      }
      location.assign(projectHref('./construction.html',target,{buildingDocumentId:next.libraryDocumentId}));
      return;
    }
    state=next;selectedWall=state.drafts.wall?.id??null;traceStart=null;traceHistory=[];viewBox=null;showingModel=false;reportKey=null;selectedSheet=0;pdfFile=null;renderAll();showTab('sketch');notice(message);
  }
  async function importImage(file,{originalFile=file,pdf=null}={}){
    if(originalFile.size>20*1024*1024)throw new RangeError('原始文件请控制在 20 MiB 内，或拆分为单张平面图');
    const originalBytes=new Uint8Array(await originalFile.arrayBuffer()),originalSHA256=pdf?.originalSHA256??await sketchSHA256(originalBytes),prepared=await prepareConstructionImage(file,{name:pdf?.sourceName??originalFile.name,originalSHA256});
    const next=createConstructionWorkspace();next.source={kind:pdf?'pdf':'image',name:originalFile.name,originalDataURL:await dataURL(new Blob([originalBytes],{type:pdf?'application/pdf':prepared.source.mime.startsWith('image/')?(originalBytes[0]===137?'image/png':'image/jpeg'):originalFile.type})),originalSHA256,imageDataURL:prepared.dataURL,imageSHA256:prepared.source.sha256,width:prepared.source.width,height:prepared.source.height,...(pdf?{pageNumber:pdf.pageNumber,pageCount:pdf.pageCount}:{})};
    next.candidate=createSketchCandidate(prepared.source);next.geometry.name=originalFile.name.replace(/\.[^.]+$/,'')+(pdf?' · 第 '+pdf.pageNumber+' 页':'');
    await installWorkspace(next,{message:'原图已保留。可手工描绘墙中心线，或点击识别生成候选，再核对线条与尺寸。'});if(pdf)pdfFile=originalFile;
  }
  async function importPDF(file,pageNumber=1){const {convertPDFPageToSketch}=await import('./core/sketch-pdf.js');const converted=await convertPDFPageToSketch(file,{pageNumber});await importImage(converted.blob,{originalFile:file,pdf:converted});}
  async function importSource(file){
    if(!file)return;if(busy)throw new Error('当前操作尚未完成，请等待或先取消识别');if(file.size>CONSTRUCTION_WORKSPACE_MAX_BYTES)throw new RangeError('文件超过 48 MiB，请拆分后导入');
    captureDrafts();await persist();busy=true;renderSummary();
    try{
      const ext=file.name.split('.').at(-1).toLowerCase();
      if(['png','jpg','jpeg'].includes(ext)||['image/png','image/jpeg'].includes(file.type))await importImage(file);
      else if(ext==='pdf'||file.type==='application/pdf')await importPDF(file);
      else if(ext==='dxf'){
        if(file.size>1024*1024)throw new RangeError('DXF 请控制在 1 MiB 内，按楼层或图层拆分');
        const text=await file.text(),sha256=await sketchSHA256(text),candidate=parseSketchDXF(text,{name:file.name,sha256});const next=createConstructionWorkspace();next.source={kind:'dxf',name:file.name,mime:'application/dxf',text,originalSHA256:sha256};next.candidate=candidate;next.geometry.name=file.name.replace(/\.dxf$/i,'');next.geometry.scaleMode='unit';next.geometry.unit=candidate.source.units==='unknown'?'':candidate.source.units;
        await installWorkspace(next,{message:'DXF 原始线条已载入。先按图层或逐条选择墙中心线，明确内外墙，再确认 CAD 单位。'});
      }else if(ext==='json'){
        const text=await file.text(),value=JSON.parse(text);
        if(value.format===CONSTRUCTION_WORKSPACE_FORMAT)await installWorkspace(await verifyConstructionSources(parseConstructionWorkspace(text)),{message:'工作档案已恢复，原图、尺寸、工程条件和费用输入均已保留。'});
        else if(value.format==='tensorarchitect-building'){
          const project=parseBuildingProject(text);const next=attachConstructionProject(createConstructionWorkspace(),project,{origin:'project'});next.source={kind:'project',name:file.name,text,mime:'application/json'};next.geometry.name=project.name;await installWorkspace(next,{message:'已导入实际工程模型，可直接继续专业检查与图册生成。'});showModel();
        }else if(value.format==='tensorarchitect-construction-context'){
          requireModel();state.context=createConstructionContext(state.project,value);state.drafts={};invalidateReport();renderContext();renderCosts();notice('工程条件侧车已恢复；旧版本的确认和人工数量保持待复核状态。');queueSave();showTab('engineering');
        }else throw new TypeError('仅支持原生 building 项目、工程条件侧车或草图深化工作档案 JSON');
      }else throw new TypeError('请导入 PNG、JPEG、PDF、ASCII DXF 或原生项目 JSON');
    }finally{busy=false;renderSummary();$('source-file').value='';}
  }
  async function recognize(){
    if(!state.source?.imageDataURL)throw new Error('先导入 PNG、JPEG 或 PDF 页面');
    const expected={sourceSHA256:state.candidate.source.sha256,inputRevision:state.inputRevision,brief:state.brief};
    const image=state.candidate.source;busy=true;renderSummary();notice('正在识别这张图片。结果将作为候选保留，比例与构件由你确认。');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),130000);recognitionController=controller;recognitionCancelled=false;$('cancel-recognition').hidden=false;
    try{
      const response=await fetch('/api/sketch/recognize',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,body:JSON.stringify({image:{name:image.name,mime:image.mime,sha256:image.sha256,...(image.originalSHA256?{originalSHA256:image.originalSHA256}:{}),base64:state.source.imageDataURL.split(',')[1]},brief:state.brief})});
      const result=await response.json().catch(()=>({error:{message:'识别服务未返回有效结果'}}));
      if(!response.ok){const error=result.error;throw new Error(typeof error==='string'?error:error?.message??result.message??('识别服务暂不可用（'+response.status+'），仍可在原图手工描线。'));}
      const prior=clone(state.candidate);state=acceptConstructionRecognition(state,result.candidate,expected);traceHistory.push(prior);selectedWall=null;traceStart=null;reportKey=null;renderAll();
      const count=state.candidate.walls.length;notice(count?'已收到 '+count+' 条候选墙线。请逐条核对、确认内外墙，再输入比例和尺寸。':'本图未得到可建模墙线。请查看下方识别说明，可继续手工描线或更换清晰平面图。');queueSave();
    }catch(error){if(error.name==='AbortError'){if(recognitionCancelled){notice('已取消识别，当前草图与手工输入已保留。');return;}throw new Error('识别等待超时。当前草图与手工输入已保留，可稍后重试。');}throw error;}finally{clearTimeout(timer);recognitionController=null;$('cancel-recognition').hidden=true;busy=false;renderSummary();}
  }
  function showModel(){
    if(!state.project)return;showingModel=true;renderSketch();
    requestAnimationFrame(()=>{try{viewer??=new BimViewer($('construction-model'),{onSelect:()=>{}});viewer.setProject(state.project,{objects:listBimObjects(state.project),levelId:state.project.levels[0]?.id});viewer.resize();viewer.reset();}catch(error){showError(new Error('三维视图未能打开：'+error.message+'。项目与图纸仍可继续处理。'));}});
  }
  async function buildModel(event){
    event.preventDefault();if(!state.candidate)return;
    const g=state.geometry;if(!g.scaleConfirmed)throw new Error('请核对比例并勾选确认');if(!g.geometryConfirmed)throw new Error('请核对墙线、空间和尺寸，并勾选建模依据确认');
    const calibration=g.scaleMode==='unit'?{unit:g.unit,confirmed:true}:{start:g.calibrationPoints[0],end:g.calibrationPoints[1],metres:constructionNumber(g.metres,'两点实际距离',{min:.001,max:10000}),confirmed:true};
    if(g.scaleMode==='points'&&g.calibrationPoints.length!==2)throw new Error('请先选择「两点定标」，点击图上的两个已知长度端点');
    const openingHeights={};for(const opening of state.candidate.openings.filter(o=>o.selected)){const heights=g.openingHeights[opening.id]??{};openingHeights[opening.id]={height:constructionNumber(heights.height,opening.id+' 高度',{min:.2,max:20}),sill:constructionNumber(heights.sill,opening.id+' 窗台 / 门槛高度',{min:0,max:20})};}
    captureDrafts();const project=createBuildingFromSketch(state.candidate,{name:g.name,calibration,levelHeight:constructionNumber(g.levelHeight,'层高',{min:.5,max:30}),wallThickness:constructionNumber(g.wallThickness,'墙厚',{min:.02,max:2}),slabThickness:constructionNumber(g.slabThickness,'板厚',{min:.02,max:2}),geometryConfirmed:true,openingHeights});
    state=attachConstructionProject(state,project);reportKey=null;renderAll();showModel();notice('已按已确认线条与尺寸建立单层模型。接下来补充工程条件和费用，再生成当前图册。');await persist();
  }
  async function runReview({tab='review'}={}){
    requireModel();commitAll();busy=true;renderSummary();notice('正在计算当前模型的图纸、检查与费用…');
    try{await new Promise(resolve=>requestAnimationFrame(()=>resolve()));const report=analyzeConstructionWorkflow(state.project,state.context);state.context=report.context;state.report=report;reportKey=constructionReviewKey(state);renderContext();renderCosts();renderReview();renderDrawings();showTab(tab);notice('当前版本已生成 '+report.drawings.sheets.length+' 张协调图。请依据专业缺项继续深化；成果状态保留待审校。');queueSave();}finally{busy=false;renderSummary();}
  }
  function download(content,name,type='application/octet-stream'){
    const blob=content instanceof Blob?content:new Blob([content],{type}),url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=fileName(name);document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  async function saveArchive(){captureDrafts();let failed=false;try{await persist();}catch(error){failed=true;showError(error);}download(serializeConstructionWorkspace(state),fileName(state.project?.name??state.geometry.name??'草图工作')+'.construction-workspace.json','application/json');notice('工作档案已下载，包含原图、候选线条、模型、工程条件和输入草稿。'+(failed?'本机保存仍未完成，下载文件保留了当前输入。':''));}
  async function continueBim(){
    requireModel();if(modelConflict)throw new Error('草图保存的模型与 BIM 当前模型不同，当前输入已保留。请先核对两份模型后继续。');commitAll();captureDrafts();await persist();await prepareProjectNavigation('./bim.html');
    library??=await openBuildingLibrary();const record=await commitConstructionModel({workspace:state,source:projectSession.source,project:platformProject,platformLibrary,buildingLibrary:library});
    state.libraryDocumentId=record.id;projectSession.source={...projectSession.source,model:{id:record.id,revision:record.revision,key:buildingProjectKey(record.project)}};
    await persist();platformProject=await platformLibrary.get(platformProject.id);
    location.assign(projectHref('./bim.html',platformProject,{buildingDocumentId:record.id}));
  }
  async function downloadPackage(){
    requireModel();if(!hasReport())throw new Error('请先生成当前版本的检查与图册');const key=constructionReviewKey(state),project=clone(state.project),context=clone(state.context);busy=true;renderSummary();
    try{notice('正在整理当前版本的图纸、预算和审查资料…');const result=await createConstructionPackage(project,context);if(key!==constructionReviewKey(state))throw new Error('整理期间输入已变化，请重新生成当前版本交付包');download(result.bytes,fileName(project.name)+'-工程协调包.zip','application/zip');notice('工程交付包已下载。原图和全部编辑输入可通过「保存工作档案」一并留档。');}finally{busy=false;renderSummary();}
  }
  async function showSaved(){
    $('restore-panel').hidden=!$('restore-panel').hidden;if($('restore-panel').hidden)return;
    const projects=await platformLibrary.list(),current=await Promise.all(projects.map(async project=>({project,snapshot:await platformLibrary.getWorkspace(project.id,'construction')})));
    const known=new Set(current.filter(row=>row.snapshot).map(row=>row.snapshot.payload.id)),rows=store?(await store.list()).filter(row=>!known.has(row.id)):[];
    $('saved-workspaces').innerHTML=current.filter(row=>row.snapshot).map(({project,snapshot})=>'<article class="saved-workspace"><div><strong>'+escapeHTML(project.name)+'</strong><p>本机项目 · 草图修订 '+snapshot.revision+'</p></div><button class="button secondary" type="button" data-restore-project="'+escapeHTML(project.id)+'">继续此项目</button></article>').join('')+rows.map(row=>'<article class="saved-workspace"><div><strong>'+escapeHTML(row.name||row.sourceName||'未命名工作')+'</strong><p>旧档案 · '+escapeHTML(row.sourceName)+' · '+new Date(row.updatedAt).toLocaleString('zh-CN')+'</p></div><button class="button secondary" type="button" data-restore-id="'+escapeHTML(row.id)+'">接续这份旧工作</button></article>').join('');
    if(!$('saved-workspaces').innerHTML)$('saved-workspaces').innerHTML='<p class="muted">尚无本机保存的工作，可以导入工作档案恢复。</p>';
    $('restore-panel').scrollIntoView({behavior:'smooth',block:'start'});
  }
  function pointerPoint(event){
    const svg=$('sketch-canvas'),matrix=svg.getScreenCTM();if(!matrix)throw new Error('草图视图未就绪');const point=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());let result=[point.x,state.candidate.coordinates==='cad-xy'?-point.y:point.y];
    if(state.candidate.coordinates==='image-pixels-top-left')result=[Math.max(0,Math.min(state.candidate.source.width,result[0])),Math.max(0,Math.min(state.candidate.source.height,result[1]))];
    const snapDistance=9/Math.max(Math.abs(matrix.a),1e-10);let nearest=snapDistance;for(const endpoint of state.candidate.walls.flatMap(w=>[w.start,w.end])){const distance=Math.hypot(endpoint[0]-result[0],endpoint[1]-result[1]);if(distance<nearest){result=[...endpoint];nearest=distance;}}
    return result.map(v=>Number(v.toFixed(6)));
  }
  function setTraceMode(mode){traceMode=mode;traceStart=null;showingModel=false;for(const button of $$('[data-trace-mode]')){button.classList.toggle('is-active',button.dataset.traceMode===mode);button.setAttribute('aria-pressed',String(button.dataset.traceMode===mode));}$('sketch-instruction').textContent=mode==='wall'?'依次点击墙中心线的起点与终点。新线条需确认内墙或外墙。':mode==='calibrate'?'点击同一条已知尺寸的两个端点，然后填写这段实际距离。':'点击墙线或右侧列表检查坐标。滚轮缩放；Shift 拖动平移。';renderSketch();}
  let pan=null;
  $('sketch-canvas').addEventListener('pointerdown',event=>{if(event.shiftKey&&state.candidate){pan={x:event.clientX,y:event.clientY,box:[...viewBox]};$('sketch-canvas').setPointerCapture(event.pointerId);}});
  $('sketch-canvas').addEventListener('pointermove',event=>{if(!pan)return;const rect=$('sketch-canvas').getBoundingClientRect(),scale=Math.max(pan.box[2]/rect.width,pan.box[3]/rect.height);viewBox=[pan.box[0]-(event.clientX-pan.x)*scale,pan.box[1]-(event.clientY-pan.y)*scale,pan.box[2],pan.box[3]];$('sketch-canvas').setAttribute('viewBox',viewBox.join(' '));});
  $('sketch-canvas').addEventListener('pointerup',()=>{if(pan)setTimeout(()=>{pan=null;},0);});
  $('sketch-canvas').addEventListener('click',guarded(event=>{
    if(!state.candidate||busy||event.shiftKey||pan)return;
    if(traceMode==='select'){selectedWall=event.target.closest('[data-wall-id]')?.dataset.wallId??null;renderSketch();renderWallList();return;}
    const point=pointerPoint(event);if(!traceStart){traceStart=point;renderSketch();return;}
    if(Math.hypot(point[0]-traceStart[0],point[1]-traceStart[1])<1e-6)throw new Error('两个端点不能重合');
    if(traceMode==='calibrate'){state.geometry.calibrationPoints=[traceStart,point];state.geometry.scaleMode='points';state.geometry.scaleConfirmed=false;traceStart=null;dirtyGeometry();renderGeometry();renderSketch();$('calibration-metres').focus();}
    else{const next=clone(state.candidate),id=uid('trace');next.walls.push({id,start:traceStart,end:point,kind:'unknown',selected:true,evidence:'在原图上人工描绘的墙中心线，待明确内外墙。'});selectedWall=id;replaceCandidate(next);}
  }));
  $('sketch-canvas').addEventListener('wheel',event=>{if(!state.candidate||showingModel)return;event.preventDefault();const box=viewBox,ratio=event.deltaY>0?1.15:1/1.15,bounds=candidateBounds();if(box[2]*ratio<bounds[2]/40||box[2]*ratio>bounds[2]*5)return;const matrix=$('sketch-canvas').getScreenCTM();if(!matrix)return;const point=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());viewBox=[point.x-(point.x-box[0])*ratio,point.y-(point.y-box[1])*ratio,box[2]*ratio,box[3]*ratio];renderSketch();},{passive:false});
  $('sketch-canvas').addEventListener('keydown',guarded(event=>{if(event.key==='Escape'){traceStart=null;setTraceMode('select');}if((event.key==='Delete'||event.key==='Backspace')&&selectedWall){event.preventDefault();removeWall();}}));
  function removeWall(){if(!selectedWall)return;const next=clone(state.candidate);next.walls=next.walls.filter(w=>w.id!==selectedWall);next.openings=next.openings.filter(o=>o.wallId!==selectedWall);selectedWall=null;replaceCandidate(next);}
  for(const tab of $$('[data-tab]'))tab.addEventListener('click',()=>showTab(tab.dataset.tab));
  for(const button of $$('[data-trace-mode]'))button.addEventListener('click',()=>setTraceMode(button.dataset.traceMode));
  $('show-model').addEventListener('click',showModel);$('show-sketch').addEventListener('click',()=>{showingModel=false;renderSketch();});
  $('fit-sketch').addEventListener('click',()=>{viewBox=candidateBounds();renderSketch();});
  $('undo-trace').addEventListener('click',guarded(()=>{const previous=traceHistory.pop();if(previous)replaceCandidate(previous,{record:false});}));
  $('wall-list').addEventListener('click',event=>{const button=event.target.closest('[data-wall-select]');if(button){selectedWall=button.dataset.wallSelect;renderWallList();renderSketch();}});
  $('wall-list').addEventListener('change',guarded(event=>{const input=event.target.closest('[data-wall-check]');if(!input)return;const next=clone(state.candidate);next.walls.find(w=>w.id===input.dataset.wallCheck).selected=input.checked;replaceCandidate(next);}));
  $('wall-form').addEventListener('input',()=>{if(!selectedWall)return;state.drafts.wall={id:selectedWall,values:Object.fromEntries(['wall-x1','wall-y1','wall-x2','wall-y2','wall-kind','wall-selected'].map(id=>[id,id==='wall-selected'?$(id).checked:$(id).value]))};queueSave();});
  $('wall-form').addEventListener('submit',guarded(event=>{event.preventDefault();const next=clone(state.candidate),wall=next.walls.find(w=>w.id===selectedWall);if(!wall)return;const coord=id=>constructionNumber($(id).value,'墙线坐标',{min:-1e7,max:1e7});wall.start=[coord('wall-x1'),coord('wall-y1')];wall.end=[coord('wall-x2'),coord('wall-y2')];wall.kind=$('wall-kind').value;wall.selected=$('wall-selected').checked;replaceCandidate(next,{clearWallDraft:true});}));
  $('delete-wall').addEventListener('click',guarded(removeWall));
  $('apply-wall-kind').addEventListener('click',guarded(()=>{const next=clone(state.candidate);for(const wall of next.walls)if(wall.selected)wall.kind=$('bulk-wall-kind').value;replaceCandidate(next);}));
  $('candidate-details').addEventListener('change',guarded(event=>{
    const target=event.target;if(target.dataset.spaceId||target.dataset.openingId){const next=clone(state.candidate);const list=target.dataset.spaceId?next.spaces:next.openings;list.find(row=>row.id===(target.dataset.spaceId??target.dataset.openingId)).selected=target.checked;replaceCandidate(next);}
    if(target.dataset.openingHeight){const id=target.dataset.openingHeight;state.geometry.openingHeights[id]??={height:'',sill:''};state.geometry.openingHeights[id][target.dataset.dimension]=target.value;dirtyGeometry();renderGeometry();}
  }));
  const geometryFields={'project-name':'name','scale-mode':'scaleMode','coordinate-unit':'unit','calibration-metres':'metres','scale-confirmed':'scaleConfirmed','level-height':'levelHeight','wall-thickness':'wallThickness','slab-thickness':'slabThickness','geometry-confirmed':'geometryConfirmed'};
  $('geometry-form').addEventListener('input',event=>{const key=geometryFields[event.target.id];if(!key)return;const value=event.target.type==='checkbox'?event.target.checked:event.target.value;if(state.geometry[key]===value)return;state.geometry[key]=value;if(key!=='geometryConfirmed'){state.inputRevision++;state.modelOrigin='sketch';state.geometry.geometryConfirmed=false;$('geometry-confirmed').checked=false;}if(['scaleMode','unit','metres'].includes(key)){state.geometry.scaleConfirmed=false;$('scale-confirmed').checked=false;}invalidateReport();queueSave();if(key==='scaleMode'){renderGeometry();renderSketch();}renderSummary();});
  $('geometry-form').addEventListener('submit',guarded(buildModel));
  $('sketch-brief').addEventListener('input',event=>{state.brief=event.target.value;queueSave();});
  $('context-form').addEventListener('input',()=>{state.drafts.context=readContextDraft();invalidateReport();queueSave();});
  $('budget-form').addEventListener('input',()=>{state.drafts.budget=readBudgetDraft();invalidateReport();queueSave();});
  $('context-form').addEventListener('submit',guarded(event=>{event.preventDefault();requireModel();commitContext();invalidateReport();renderContext();queueSave();notice('工程条件已记录。还需按各专业要求补充来源、确认人与实际计算。');}));
  $('budget-form').addEventListener('submit',guarded(event=>{event.preventDefault();requireModel();commitBudget();invalidateReport();renderContext();queueSave();notice('造价目标与范围已保存，缺价项目仍保留为未知。');}));
  $('cost-items').addEventListener('input',event=>{const form=event.target.closest('[data-cost-id]');if(!form)return;state.drafts.costs??={};state.drafts.costs[form.dataset.costId]=readCostForm(form);invalidateReport();queueSave();});
  $('cost-items').addEventListener('submit',guarded(event=>{event.preventDefault();requireModel();commitCosts();invalidateReport();renderCosts();queueSave();notice('费用项已保存；运行费用核对查看缺项和控制上限。');}));
  $('cost-items').addEventListener('click',guarded(event=>{const remove=event.target.closest('[data-remove-cost]'),confirm=event.target.closest('[data-confirm-cost]');if(remove){state.context.budget.items=state.context.budget.items.filter(row=>row.id!==remove.dataset.removeCost);if(state.drafts.costs)delete state.drafts.costs[remove.dataset.removeCost];invalidateReport();renderCosts();queueSave();}if(confirm){commitCosts({confirmId:confirm.dataset.confirmCost});invalidateReport();renderCosts();queueSave();notice('已将此项人工数量核对记录绑定到当前模型。');}}));
  $('add-cost-item').addEventListener('click',guarded(()=>{requireModel();captureDrafts();const item={id:uid('cost'),name:'费用项 '+(state.context.budget.items.length+1),discipline:'architecture',objectIds:[],unit:'项',quantitySource:'manual',quantity:null,unitRate:null,currency:state.context.budget.currency,kind:'material',factor:1,priceSource:'',priceDate:null,measurementBasis:'',sourceProjectKey:null};state.context.budget.items.push(item);invalidateReport();renderCosts();queueSave();}));
  $('run-review').addEventListener('click',guarded(()=>runReview()));$('refresh-review').addEventListener('click',guarded(()=>runReview()));$('generate-drawings').addEventListener('click',guarded(()=>runReview({tab:'drawings'})));$('continue-bim').addEventListener('click',guarded(continueBim));
  $('drawing-list').addEventListener('click',event=>{const button=event.target.closest('[data-sheet-index]');if(button){selectedSheet=Number(button.dataset.sheetIndex);renderDrawings();renderSummary();}});
  $('download-dxf').addEventListener('click',guarded(()=>{if(!hasReport())throw new Error('请重新生成当前图册');const sheet=state.report.drawings.sheets[selectedSheet];download(sheet.dxf,sheet.dxfFilename,'application/dxf');}));
  $('download-svg').addEventListener('click',guarded(()=>{if(!hasReport())throw new Error('请重新生成当前图册');const sheet=state.report.drawings.sheets[selectedSheet];download(sheet.svg,sheet.filename,'image/svg+xml');}));
  $('print-book').addEventListener('click',guarded(()=>{if(!hasReport())throw new Error('请重新生成当前图册');const url=URL.createObjectURL(new Blob([state.report.drawings.html],{type:'text/html'}));const tab=window.open(url,'_blank');if(!tab){URL.revokeObjectURL(url);throw new Error('浏览器阻止打开图册，请允许本页弹出窗口后重试');}tab.opener=null;setTimeout(()=>URL.revokeObjectURL(url),60000);notice('已打开完整打印图册，可打印或选择「保存为 PDF」。');}));
  $('download-project').addEventListener('click',guarded(()=>{requireModel();download(serializeBuildingProject(state.project),fileName(state.project.name)+'.tensorarchitect-building.json','application/json');}));
  $('download-budget').addEventListener('click',guarded(()=>{if(!hasReport())throw new Error('请重新运行费用核对');download(exportConstructionBudgetCSV(state.report.budget),fileName(state.project.name)+'-分专业费用.csv','text/csv');}));
  $('download-package').addEventListener('click',guarded(downloadPackage));$('save-workspace').addEventListener('click',guarded(saveArchive));$('restore-workspace').addEventListener('click',guarded(showSaved));
  $('import-workspace').addEventListener('click',()=>$('restore-file').click());$('restore-file').addEventListener('change',guarded(async event=>{await importSource(event.target.files[0]);event.target.value='';}));
  $('saved-workspaces').addEventListener('click',guarded(async event=>{const button=event.target.closest('[data-restore-id],[data-restore-project]');if(!button)return;if(busy)throw new Error('当前操作尚未完成，请等待或先取消识别');captureDrafts();await persist();if(button.dataset.restoreProject){const target=await platformLibrary.get(button.dataset.restoreProject);if(!target)throw new Error('工程项目不存在');const href=projectHref('./construction.html',target);await prepareProjectNavigation(href);location.assign(href);return;}const saved=await store.get(button.dataset.restoreId);if(!saved)throw new Error('这份本机工作不存在');await installWorkspace(await verifyConstructionSources(saved),{existing:true});}));
  $('source-file').addEventListener('change',guarded(event=>importSource(event.target.files[0])));
  $('recognize-sketch').addEventListener('click',guarded(recognize));
  $('cancel-recognition').addEventListener('click',()=>{recognitionCancelled=true;recognitionController?.abort();});
  $('new-blank').addEventListener('click',guarded(async()=>{captureDrafts();await persist();const next=createConstructionWorkspace(),name='手工草图',text='Manual canvas '+next.id,sha256=await sketchSHA256(text);next.source={kind:'manual',name,mime:'text/plain',text,originalSHA256:sha256};next.candidate=createSketchCandidate({name,mime:'text/plain',sha256,width:1000,height:700,units:'unknown',bounds:{min:[0,0],max:[1000,700]}});next.geometry.name=name;await installWorkspace(next,{independent:true,message:'空白草图已建立。请描绘实际墙中心线，再通过已知长度确定比例。'});}));
  $('load-pdf-page').addEventListener('click',guarded(async()=>{if(state.source?.kind!=='pdf')return;const pageNumber=constructionNumber($('pdf-page').value,'PDF 页码',{min:1,max:state.source.pageCount});if(!Number.isInteger(pageNumber))throw new Error('PDF 页码须为整数');const file=pdfFile??new File([blobFromDataURL(state.source.originalDataURL)],state.source.name,{type:'application/pdf'});captureDrafts();await persist();busy=true;renderSummary();try{await importPDF(file,pageNumber);}finally{busy=false;renderSummary();}}));
  $('upload-zone').addEventListener('dragover',event=>{event.preventDefault();$('upload-zone').classList.add('is-dragging');});$('upload-zone').addEventListener('dragleave',()=>$('upload-zone').classList.remove('is-dragging'));
  $('upload-zone').addEventListener('drop',guarded(async event=>{event.preventDefault();$('upload-zone').classList.remove('is-dragging');if(busy)return;if(event.dataTransfer.files.length!==1)throw new Error('每次请导入一个楼层或一张草图');await importSource(event.dataTransfer.files[0]);}));
  const unregisterNavigation=registerProjectNavigationGuard(async()=>{
    if(!initialized)throw new Error('当前工程项目尚未载入，原档案仍保留。');
    if(busy&&!navigatingWorkspace)throw new Error('当前草图操作尚未完成，请先等待或取消识别再切换。');
    captureDrafts();await persist();
  });
  window.addEventListener('beforeunload',event=>{if(saveTimer||projectSession?.pending||projectSession?.running||projectSession?.error){event.preventDefault();event.returnValue='';}});
  document.addEventListener('visibilitychange',()=>{if(initialized&&document.visibilityState==='hidden'){captureDrafts();persist().catch(showError);}});
  try{
    const context=readPlatformProjectContext();platformLibrary=await getPlatformLibrary();
    try{store=await openConstructionWorkspaceStore();}catch(error){$('autosave-status').textContent='旧草图库暂不可用：'+error.message;}
    let modelRecord=await loadProjectModel(context.projectId),loaded=null;
    if(context.projectId){platformProject=await platformLibrary.get(context.projectId);if(!platformProject)throw new Error('工程项目不存在，未打开其他工作。');}
    else if(modelRecord)platformProject=await adoptLocalWorkspace('building',modelRecord.id,{name:modelRecord.project.name});
    else{
      let active=null;try{active=localStorage.getItem(activeStorageKey);}catch{}
      const legacy=active&&store?await store.get(active):null;
      if(legacy){platformProject=await connectConstructionProject({workspace:await verifyConstructionSources(legacy),platformLibrary});setProjectContext(platformProject,{buildingDocumentId:legacy.libraryDocumentId});modelRecord=await loadProjectModel(platformProject.id);}
      else{platformProject=await connectConstructionProject({workspace:state,platformLibrary});loaded={workspace:state,snapshot:null,source:{workspaceId:state.id,legacyId:null,model:null},modelConflict:false};}
    }
    loaded??=await readConstructionProject({project:platformProject,platformLibrary,legacyStore:store,modelRecord});
    platformProject=await connectConstructionProject({workspace:loaded.workspace,platformLibrary,projectId:platformProject.id});
    setProjectContext(platformProject,{buildingDocumentId:modelRecord?.id??loaded.workspace.libraryDocumentId});
    projectSession=new ConstructionProjectSession(platformLibrary,platformProject.id,{snapshot:loaded.snapshot,source:loaded.source});modelConflict=loaded.modelConflict;
    await installWorkspace(loaded.workspace,{initial:true,message:modelConflict?'草图保存的模型与 BIM 当前模型不同，已保留当前草图与工程输入；继续 BIM 前需要核对两份模型。':'已载入本项目草图、工程条件及未应用输入。'});
    initialized=true;$('main').inert=false;await persist();if(state.project)showModel();
  }catch(error){showError(error);if(!initialized){unregisterNavigation();return {error};}}
  fetch('/api/sketch/status').then(async response=>{if(!response.ok)throw new Error('unavailable');return response.json();}).then(result=>{const configured=result.configured??result.available??result.vision?.configured??false;$('vision-status').textContent=configured?'图像识别可用':'可先手工描线 · 图像识别待配置';}).catch(()=>{$('vision-status').textContent='可先手工描线 · 图像识别服务未连接';});
  return {getState:()=>clone(state),persist,destroy(){unregisterNavigation();clearTimeout(saveTimer);viewer?.destroy();store?.close();library?.close();}};
}

if(typeof document!=='undefined'&&document.querySelector('[data-construction-workspace]'))initConstructionUI().catch(error=>{const node=document.getElementById('construction-error');if(node){node.textContent='工作台未能启动：'+error.message;node.hidden=false;}});
