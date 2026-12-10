import {PHOTO_DRAWING_WORKSPACE_FORMAT, PHOTO_DRAWING_REVISION_LIMIT, parsePhotoProjectFile, photoDrawingParameterChanges, normalizePhotoDrawingWorkspace, parsePhotoDrawingWorkspaceFile, nextPhotoDrawingSettings, capturePhotoDrawingRevision, LABELS, snapshot, WORKSPACE_BYTES, normalizedRevisions} from './core/project-migration/photo-workspace.js';
export {PHOTO_DRAWING_WORKSPACE_FORMAT, PHOTO_DRAWING_REVISION_LIMIT, parsePhotoProjectFile, photoDrawingParameterChanges, normalizePhotoDrawingWorkspace, parsePhotoDrawingWorkspaceFile, nextPhotoDrawingSettings, capturePhotoDrawingRevision};
import {createPhotoStairProject,normalizePhotoStairProject,buildPhotoStairModel,exportPhotoStairSVG,exportPhotoStairDXF,exportPhotoStairOBJ,exportPhotoStairDAE,photoStairReview} from './core/photo-reconstruction.js';
import {PhotoStairViewer} from './photo-reconstruction-viewer.js';
import {normalizePhotoDrawingSettings,buildPhotoDrawingSet,exportPhotoDrawingDXF} from './core/photo-drawing-set.js';
import {getPlatformLibrary,currentProjectId,adoptLocalWorkspace,setProjectContext,registerProjectNavigationGuard,prepareProjectNavigation,projectHref,announceProjectSave} from './core/project/browser-context.js';

const STORAGE_KEY='tensorarchitect-photo-stair-workspace-v1',DB_NAME='tensorarchitect-photo-evidence-v1';
export const PHOTO_UPLOAD_LIMITS=Object.freeze({fileBytes:20*1024*1024,files:40,visionFiles:6,visionBytes:512*1024,projectBytes:1024*1024});
const STATUSES={'assumed':'暂定 / 待核定','photo-estimated':'照片估读','measured':'现场实测'};
const CATEGORIES=['未分类','整体空间','梯段与平台','栏杆与扶手','尺量细节','连接节点','现场测量'];
const VIEW_LABELS={model:'三维模型',plan:'平面',elevation:'立面',section:'剖面',railing:'栏杆详图'};
const safeName=name=>(name||'photo-stair').replace(/[^\p{L}\p{N}_.-]+/gu,'_').slice(0,100);
export function editPhotoParameters(input,updates){
  const project=normalizePhotoStairProject(input),next=structuredClone(project);
  if(!updates||typeof updates!=='object'||Array.isArray(updates))throw new TypeError('尺寸更新必须为字段对象');
  for(const [key,p] of Object.entries(updates)){if(!Object.hasOwn(next.parameters,key))throw new RangeError('未知尺寸参数 '+key);if(!p||typeof p!=='object'||Array.isArray(p))throw new TypeError('尺寸参数记录无效');next.parameters[key]={...next.parameters[key],...p};}
  return normalizePhotoStairProject(next);
}
export function removePhotoEvidence(input,id){
  const next=structuredClone(normalizePhotoStairProject(input));next.evidence=next.evidence.filter(e=>e.id!==id);
  for(const p of Object.values(next.parameters))if(p.evidenceIds.includes(id)){p.evidenceIds=p.evidenceIds.filter(x=>x!==id);p.status='assumed';p.source=('原引用证据已移除，待重新复测。'+p.source).slice(0,500);}
  return normalizePhotoStairProject(next);
}
export function classifyPhotoDescription(description){const match=String(description).match(/^【([^】]+)】\s*([\s\S]*)$/);return match&&CATEGORIES.includes(match[1])?{category:match[1],note:match[2]}:{category:'未分类',note:String(description)};}
export function encodePhotoDescription(category,note){if(!CATEGORIES.includes(category))throw new RangeError('照片类别无效');const safe=String(note).replace(/[\r\n\t]+/g,' / ').trim();return category==='未分类'?safe:`【${category}】${safe}`;}
export async function photoSHA256(bytes){if(!(bytes instanceof Uint8Array)&&!(bytes instanceof ArrayBuffer))throw new TypeError('摘要输入必须为文件字节');const digest=await crypto.subtle.digest('SHA-256',bytes);return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');}
export function photoVisionIsStale(project,snapshot){return JSON.stringify(normalizePhotoStairProject(project))!==snapshot;}


function database(){return new Promise((resolve,reject)=>{if(!globalThis.indexedDB){reject(new Error('浏览器未提供本机照片存储；可继续编辑参数并下载项目。'));return;}const request=indexedDB.open(DB_NAME,1);request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('files'))request.result.createObjectStore('files',{keyPath:'sha256'});};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}
async function fileStore(method,value){const db=await database();try{return await new Promise((resolve,reject)=>{const transaction=db.transaction('files',method==='get'?'readonly':'readwrite'),store=transaction.objectStore('files'),request=store[method](value);let result;request.onsuccess=()=>{result=request.result;};request.onerror=()=>reject(request.error);transaction.oncomplete=()=>resolve(result);transaction.onerror=()=>reject(transaction.error);transaction.onabort=()=>reject(transaction.error??new Error('本机照片保存中断'));});}finally{db.close();}}
// Store all verified, content-addressed originals before publishing references to them.
async function storeArchiveOriginals(photos){
  if(!photos.length)return;
  const db=await database();
  try{
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('files','readwrite'), store=tx.objectStore('files');
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error??new Error('照片原件未写入。'));
      for(const photo of photos){
        const get=store.get(photo.sha256);
        get.onsuccess=()=>store.put({...photo,fileName:get.result?.fileName??photo.fileName});
      }
    });
  }finally{db.close();}
}

function dom(tag,attributes={},text){const e=document.createElement(tag);for(const [key,value]of Object.entries(attributes)){if(key==='class')e.className=value;else if(key==='dataset')Object.assign(e.dataset,value);else if(key in e)e[key]=value;else e.setAttribute(key,value);}if(text!==undefined)e.textContent=text;return e;}
const $=id=>document.getElementById(id);
function download(name,content,type){const url=URL.createObjectURL(content instanceof Blob?content:new Blob([content],{type})),a=dom('a',{href:url,download:name});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function imageFromBlob(blob){return new Promise((resolve,reject)=>{const url=URL.createObjectURL(blob),image=new Image();image.onload=()=>{URL.revokeObjectURL(url);resolve(image);};image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('无法解码照片，请改用有效的 JPEG、PNG 或 WebP。'));};image.src=url;});}
async function visionImage(record){const image=await imageFromBlob(record.blob);let size=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight)),quality=.84,blob;
  for(let attempt=0;attempt<8;attempt++){const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*size));canvas.height=Math.max(1,Math.round(image.naturalHeight*size));const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(blob&&blob.size<=480*1024)break;quality=Math.max(.45,quality-.09);size*=.8;}
  if(!blob||blob.size>480*1024)throw new RangeError('照片压缩后仍大于 512 KB，请裁剪后重新选择。');
  const bytes=new Uint8Array(await blob.arrayBuffer()),sha256=await photoSHA256(bytes);let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return {name:record.fileName.replace(/\.[^.]+$/,'')+'.jpg',mime:'image/jpeg',base64:btoa(binary),sha256,originalSHA256:record.sha256};
}

async function init(){
  if(!$('photo-main'))return;
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  let project={...createPhotoStairProject(),name:'既有楼梯 · 建筑施工图初稿'},model,viewer,view='model',dirty=false,restoring=null,vision=null,visionConfigured=false,visionAbort=null,storageFailed=false;
  let drawingSettings=normalizePhotoDrawingSettings({issueDate:today}),revisions=[],drawingSet=null,drawingError=null,activeSheetId=null,settingsDirty=false;
  let previewEpoch=0,restoringPhotos=[],applyingRestore=false;
  let workspaceBinding=null,restoringBinding=null,pendingSaves=0,saveTail=Promise.resolve(),saveFailure=null,activeOperations=0,navigationAfterSave=null,lastNotice=null;
  const records=new Map(),urls=new Map(),selected=new Set();let evidenceEpoch=0;
  const notice=(message,error=false)=>{lastNotice={message,error};const box=$('photo-notice');box.textContent=message+(!error&&saveFailure?' 项目快照未保存：'+saveFailure.message+'；当前内存和原件仍保留，请下载图册项目备份。':!error&&pendingSaves?'（正在保存到当前工程项目。）':'');box.classList.toggle('error',error||Boolean(saveFailure));};
  const freshProject=name=>{const next=createPhotoStairProject();next.id='photo-stair-'+crypto.randomUUID();next.name=name.slice(0,180);next.evidence=[];for(const parameter of Object.values(next.parameters)){parameter.status='assumed';parameter.source='本项目的暂定建模初值，待照片审阅和现场复测。';parameter.evidenceIds=[];}return normalizePhotoStairProject(next);};
  const platformId=currentProjectId();
  if(platformId){
    const library=await getPlatformLibrary(),owner=await library.get(platformId);if(!owner)throw new Error('当前工程项目不存在，未载入其他案例。');
    const aliases=owner.aliases.filter(alias=>alias.kind==='photo'&&alias.scope==='local'),saved=await library.getWorkspace(platformId,'photo');
    if(aliases.length>1)throw new Error('当前工程项目关联多个照片案例，请明确选择来源，未载入默认案例。');
    if(saved){
      const value=saved.payload,restored=normalizePhotoStairProject(value.project);
      if(aliases.length!==1||aliases[0].id!==restored.id)throw new Error('照片快照与当前工程项目的原身份不一致，未载入其他案例。');
      project=restored;vision=value.vision??null;drawingSettings=normalizePhotoDrawingSettings(value.drawingSettings);revisions=normalizedRevisions(value.revisions??[],project.id);
      workspaceBinding={projectId:platformId,photoId:project.id,revision:saved.revision};notice('已恢复当前工程项目的照片参数、图纸设置与历史。原图按摘要从本机关联。');
    }else{
      if(aliases.length)throw new Error('此项目的照片身份已登记，但快照缺失；请恢复原图册 JSON，未载入旧版全局案例。');
      project=freshProject(owner.name+' · 照片建模');workspaceBinding={projectId:platformId,photoId:project.id,revision:0};notice('当前项目尚无照片案例。显示本项目独立的暂定参数，旧版案例与原图未迁入。');
    }
  }else{
    try{const raw=localStorage.getItem(STORAGE_KEY);if(raw){const value=JSON.parse(raw);project=normalizePhotoStairProject(value.project??value);vision=value.vision??null;if(value.drawingSettings)drawingSettings=normalizePhotoDrawingSettings(value.drawingSettings);revisions=normalizedRevisions(value.revisions??[],project.id);notice('已打开旧版照片案例。首次保存将按原身份关联平台项目，旧版存储保留用于恢复。');}else{project=freshProject('照片建模 · 暂定草案');notice('可建立独立照片案例，按暂定尺寸出图后逐项复核。');}}
    catch(error){storageFailed=true;saveFailure=error;notice('旧版案例未能读取，原存储未覆盖。请保留原数据并恢复有效图册 JSON。'+error.message,true);}
  }
  async function flushSaves(){let tail;do{tail=saveTail;await tail;}while(tail!==saveTail);if(saveFailure)throw new Error('项目快照未保存：'+saveFailure.message+'。当前修改仍在内存，请下载图册项目后重新打开。');}
  async function maybeNavigate(){if(!navigationAfterSave||pendingSaves||activeOperations||saveFailure)return;const href=navigationAfterSave;navigationAfterSave=null;try{await prepareProjectNavigation(href);location.assign(href);}catch(error){notice(error.message,true);}}
  function queuePhotoSave(payload,{restoreTarget=null,photos=[]}={}){
    const value=structuredClone(payload);pendingSaves++;
    const operation=saveTail.then(async()=>{
      if(saveFailure)throw saveFailure;
      const library=await getPlatformLibrary(),knownOwner=await library.findByAlias({kind:'photo',id:value.project.id,scope:'local'});
      const known=knownOwner?await library.getWorkspace(knownOwner.id,'photo'):null;
      if(known&&known.payload?.project?.id!==value.project.id)throw new Error('照片原身份与已有项目快照不一致，未覆盖其他案例。');
      let expectedRevision;
      if(restoreTarget){
        if(restoreTarget.photoId!==value.project.id||(knownOwner?.id??null)!==restoreTarget.projectId)throw new Error('恢复预览后照片案例的项目归属已变化，请重新预览，未覆盖已有工作区。');
        if((known?.revision??0)!==restoreTarget.revision)throw new Error('预览后图册已有新版本，请重新读取文件。');
        expectedRevision=restoreTarget.revision;
      }else if(workspaceBinding?.photoId===value.project.id&&(!knownOwner||workspaceBinding.projectId===knownOwner.id))expectedRevision=workspaceBinding.revision;
      else if(known)throw new Error('此照片原身份已有平台快照，请从所属项目打开最新版本，或通过恢复预览明确导入。');
      else expectedRevision=0;
      if(photos.length)await storeArchiveOriginals(photos);
      const previousProject=currentProjectId(),owner=await adoptLocalWorkspace('photo',value.project.id,{name:value.project.name,stage:'S1',activate:false});
      if(knownOwner&&knownOwner.id!==owner.id)throw new Error('照片案例的项目归属发生变化，未保存当前修改。');
      const saved=await library.saveWorkspace(owner.id,'photo',value,{expectedRevision,source:{kind:'photo',scope:'local',id:value.project.id,originalFiles:'tensorarchitect-photo-evidence-v1/files-by-sha256'}});
      workspaceBinding={projectId:owner.id,photoId:value.project.id,revision:saved.revision};storageFailed=false;setProjectContext(owner);announceProjectSave('photo',saved.revision);
      if(previousProject!==owner.id)navigationAfterSave=projectHref(location.href,owner);
      return saved;
    });
    saveTail=operation.then(()=>{},error=>{if(restoreTarget){notice('恢复未保存：'+error.message,true);return;}saveFailure=error;storageFailed=true;notice('项目快照保存失败：'+error.message+'。当前参数、历史和原图仍保留，请下载图册项目备份。',true);}).finally(()=>{pendingSaves--;if(!pendingSaves&&lastNotice)notice(lastNotice.message,lastNotice.error);void maybeNavigate();});
    return operation;
  }
  function persist(){return queuePhotoSave({project,vision,drawingSettings,revisions});}
  registerProjectNavigationGuard(async()=>{if(activeOperations||visionAbort)throw new Error('照片文件或分析仍在处理中，请等待完成或取消分析后切换。');await flushSaves();if(dirty||settingsDirty)throw new Error('照片参数或图纸设置有未应用修改，请先应用并保存，再切换工程项目。');if(restoring)throw new Error('照片图册仍在恢复预览中，请先确认恢复或取消预览。');});
  const preserveDraft=()=>{const map={};for(const field of document.querySelectorAll('[data-parameter-key]')){const key=field.dataset.parameterKey;map[key]={value:field.querySelector('[data-field=value]').value,status:field.querySelector('[data-field=status]').value,source:field.querySelector('[data-field=source]').value,evidenceIds:[...field.querySelector('[data-field=evidenceIds]').selectedOptions].map(o=>o.value)};}return map;};
  function renderParameters(keepDraft=false){const previous=keepDraft&&dirty?preserveDraft():null,list=$('photo-parameters-list');list.replaceChildren();
    for(const [key,p]of Object.entries(project.parameters)){const draft=previous?.[key],section=dom('div',{class:'photo-parameter',dataset:{parameterKey:key}}),title=dom('div',{class:'photo-parameter-title'});title.append(dom('span',{},LABELS[key]??key),dom('span',{class:'photo-source-badge'},STATUSES[p.status]));section.append(title);const fields=dom('div',{class:'photo-parameter-fields'}),valueLabel=dom('label',{},key.startsWith('riserCount')?'数值 / 级':'数值 / mm'),input=dom('input',{type:'number',required:true,step:key.startsWith('riserCount')?'1':'any',value:draft?.value??p.value,dataset:{field:'value'},'aria-label':LABELS[key]??key});valueLabel.append(input);const statusLabel=dom('label',{},'证据状态'),status=dom('select',{dataset:{field:'status'},'aria-label':(LABELS[key]??key)+'证据状态'});for(const [id,label]of Object.entries(STATUSES))status.append(dom('option',{value:id},label));status.value=draft?.status??p.status;statusLabel.append(status);fields.append(valueLabel,statusLabel);section.append(fields);const sourceLabel=dom('label',{class:'photo-parameter-note'},'出处 / 测量备注'),source=dom('input',{type:'text',maxLength:500,required:true,value:draft?.source??p.source,dataset:{field:'source'}});sourceLabel.append(source);section.append(sourceLabel);
      const detail=dom('details',{class:'photo-param-evidence'}),sum=dom('summary',{},'引用证据（'+(draft?.evidenceIds??p.evidenceIds).length+'）'),label=dom('label',{},'可多选；实测须引用已确认部位的现场记录'),refs=dom('select',{multiple:true,size:3,dataset:{field:'evidenceIds'},'aria-label':(LABELS[key]??key)+'引用证据'});for(const e of project.evidence){const option=dom('option',{value:e.id},`${e.id} · ${e.kind==='measurement'?'实测':'照片'} · ${e.fileName}`);option.selected=(draft?.evidenceIds??p.evidenceIds).includes(e.id);refs.append(option);}label.append(refs);detail.append(sum,label);section.append(detail);list.append(section);
    }
  }
  function renderReview(){const review=photoStairReview(project),target=$('photo-review-summary');target.replaceChildren();const statuses=Object.values(project.parameters),measured=statuses.filter(p=>p.status==='measured').length,estimated=statuses.filter(p=>p.status==='photo-estimated').length;$('phase-dimensions').textContent=`${measured} 项实测 / ${statuses.length} 项参数`;$('photo-model-status').textContent=measured===statuses.length?'待专业复核':'待复测';
    for(const [title,text]of [['参数出处',`${measured} 项现场实测，${estimated} 项照片估读，${statuses.length-measured-estimated} 项推定。`],['形体依据','双跑折返、平台、中央墙与密竖杆栏杆来自照片审阅；未执行摄影测量或点云配准。'],['图纸深化','尺寸可暂定并重复出图；材料、连接和隐蔽节点随专业设计逐项核定。']]){const row=dom('div',{class:'photo-review-row'});row.append(dom('strong',{},title),dom('p',{},text));target.append(row);}
    const diagnostics=review.checks??review.issues??review.blockers??[];for(const item of diagnostics.slice(0,12)){const message=typeof item==='string'?item:item.message??item.title??item.code;if(message){const row=dom('div',{class:'photo-review-row'});row.append(dom('p',{},message));target.append(row);}}
  }
  const drawingFieldMap={projectNumber:'project-number',drawingPrefix:'prefix',revision:'revision',issueDate:'date',revisionNote:'note',mainScale:'main-scale',detailScale:'detail-scale'};
  function renderDrawingForm(){for(const [key,suffix]of Object.entries(drawingFieldMap))$('photo-drawing-'+suffix).value=String(drawingSettings[key]??'');}
  function readDrawingForm(){const raw={};for(const [key,suffix]of Object.entries(drawingFieldMap)){const value=$('photo-drawing-'+suffix).value;raw[key]=key.endsWith('Scale')&&value!=='auto'?Number(value):value;}return normalizePhotoDrawingSettings(raw);}
  function selectedRevision(){return revisions.find(r=>r.id===$('photo-revision-select').value)??null;}
  function renderRevisionDetails(){const target=$('photo-revision-details');target.replaceChildren();const record=selectedRevision();$('photo-restore-revision').disabled=!record;$('photo-download-revision').disabled=!record;if(!record){target.append(dom('p',{},'尚未保存版本。按暂定尺寸生成第一版，之后的修改可以单独保存。'));return;}target.append(dom('strong',{},`${record.drawingSettings.revision} · ${record.project.name}`),dom('p',{},`${record.drawingSettings.issueDate} · ${record.drawingSettings.revisionNote||'未填写版本说明'}`));const changes=record.changedParameters;if(!changes.length)target.append(dom('p',{},'此版无参数变化，或为保留的最早版本。'));else{const list=dom('ul');for(const change of changes)list.append(dom('li',{},`${change.label}：${change.from} → ${change.to}${change.fromStatus!==change.toStatus?'；'+STATUSES[change.fromStatus]+' → '+STATUSES[change.toStatus]:''}${change.sourceChanged?'；出处已调整':''}`));target.append(list);}}
  function renderRevisions(selectedId){const select=$('photo-revision-select'),old=selectedId??select.value;select.replaceChildren();if(!revisions.length)select.append(dom('option',{value:''},'尚无已保存版本'));for(const r of [...revisions].reverse())select.append(dom('option',{value:r.id},`${r.drawingSettings.revision} · ${r.drawingSettings.issueDate} · ${r.drawingSettings.revisionNote||r.project.name}`));if(revisions.some(r=>r.id===old))select.value=old;else if(revisions.length)select.value=revisions.at(-1).id;$('photo-revision-count').textContent=`${revisions.length} / 20`;renderRevisionDetails();}
  function renderDrawingState(){const saved=revisions.find(r=>snapshot(project,drawingSettings)===snapshot(r.project,r.drawingSettings)),state=$('photo-drawing-version-state');state.textContent=drawingError?'图纸未更新：'+drawingError:settingsDirty?'图纸设置有未应用修改':`${drawingSettings.revision} · ${saved?'已保存，可重复出图':'未保存，已按当前参数更新'}`;state.classList.toggle('error',Boolean(drawingError));}
  function refreshDrawingSet(){const previous=drawingSettings.revision;drawingSettings=nextPhotoDrawingSettings(project,drawingSettings,revisions);if(previous!==drawingSettings.revision&&!settingsDirty)renderDrawingForm();try{drawingSet=buildPhotoDrawingSet(project,drawingSettings);drawingError=null;}catch(error){drawingSet=null;drawingError=error.message;}const select=$('photo-sheet-select');select.replaceChildren();for(const sheet of drawingSet?.sheets??[])select.append(dom('option',{value:sheet.id},`${sheet.id} · ${sheet.title} · ${sheet.scaleLabel??(sheet.scale?'1:'+sheet.scale:'—')}`));if(!drawingSet?.sheets.some(sheet=>sheet.id===activeSheetId))activeSheetId=drawingSet?.sheets[0]?.id??null;select.value=activeSheetId??'';renderDrawingState();}
  function applyDrawingSettings(){const next=nextPhotoDrawingSettings(project,readDrawingForm(),revisions);buildPhotoDrawingSet(project,next);drawingSettings=next;settingsDirty=false;renderDrawingForm();refreshDrawingSet();renderDrawing();persist();}
  function saveDrawingVersion(){if(!ensureApplied())return null;applyDrawingSettings();if(!drawingSet)throw new Error(drawingError||'图册尚未生成');const result=capturePhotoDrawingRevision(project,drawingSettings,revisions);drawingSettings=result.drawingSettings;revisions=result.revisions;renderDrawingForm();refreshDrawingSet();renderRevisions(result.record.id);persist();return result;}
  function drawingWorkspace(p=project,settings=drawingSettings,history=revisions){return normalizePhotoDrawingWorkspace({format:PHOTO_DRAWING_WORKSPACE_FORMAT,version:1,project:p,drawingSettings:settings,revisions:history});}
  function currentSheet(){return drawingSet?.sheets.find(s=>s.id===activeSheetId)??drawingSet?.sheets[0];}
  function renderDrawing(){const isModel=view==='model';$('photo-model-stage').hidden=!isModel;$('photo-drawing-stage').hidden=isModel;$('photo-model-controls').hidden=!isModel;$('photo-sheet-toolbar').hidden=isModel;for(const b of document.querySelectorAll('[data-photo-view]')){const active=b.dataset.photoView===view;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));}if(isModel){viewer?.schedule();return;}if(view!=='drawings'){const sheet=drawingSet?.sheets.find(s=>s.view===view);if(sheet)activeSheetId=sheet.id;}const sheet=currentSheet();$('photo-sheet-select').value=sheet?.id??'';$('photo-sheet-meta').textContent=sheet?`${drawingSettings.revision} · A3 · ${sheet.scaleLabel??(sheet.scale?'1:'+sheet.scale:'说明页')}`:'';if(sheet)$('photo-drawing-stage').innerHTML=sheet.svg;else{$('photo-drawing-stage').replaceChildren(dom('p',{class:'photo-drawing-error'},drawingError||'图册尚未生成。'));}}
  function renderModel(){model=buildPhotoStairModel(project);viewer?.setModel(model);$('photo-model-objects').textContent=String(model.objects.length);$('photo-model-height').textContent=project.parameters.totalRise.value.toLocaleString('zh-CN');$('photo-model-risers').textContent=`${project.parameters.riserCount1.value} + ${project.parameters.riserCount2.value}`;refreshDrawingSet();renderDrawing();renderReview();}

  function commit(next,{form=true,evidence=false}={}){const normalized=normalizePhotoStairProject(next);buildPhotoStairModel(normalized);project=normalized;$('photo-project-name').value=project.name;renderModel();if(form)renderParameters();if(evidence)void renderEvidence();renderVision();return persist();}
  async function installWorkspace(value){project=normalizePhotoStairProject(value.project);vision=value.vision??null;drawingSettings=normalizePhotoDrawingSettings(value.drawingSettings);revisions=normalizedRevisions(value.revisions??[],project.id);selected.clear();dirty=false;settingsDirty=false;storageFailed=false;activeSheetId=null;$('photo-project-name').value=project.name;renderDrawingForm();renderParameters();renderModel();renderVision();renderRevisions();await renderEvidence();$('photo-parameter-dirty').textContent='';}
  async function requireSavedBeforeReplacement(){await flushSaves();if(activeOperations||visionAbort)throw new Error('照片文件或分析仍在处理中，请等待完成或取消后再更换案例。');if(dirty||settingsDirty)throw new Error('当前参数或图纸设置有未应用修改，请先应用并保存，再更换案例。');}
  function ensureApplied(){if(dirty){notice('尺寸表中有未应用的修改。请先点击“应用尺寸并更新图纸”，再导出或执行照片分析。',true);return false;}return true;}
  function markDirty(){dirty=true;$('photo-parameter-dirty').textContent='有未应用的尺寸或出处修改';}
  function renderVision(){const target=$('photo-vision-result');target.replaceChildren();target.hidden=!vision;if(!vision)return;target.className='photo-vision-result';target.append(dom('h3',{},'照片分析候选 · 尚未应用'));
    const stale=photoVisionIsStale(project,vision.snapshot);target.append(dom('p',{},stale?'候选生成后项目已变化，请重新核对来源和当前参数。':'候选与分析时项目对应，仍需人工核对。'));
    const c=vision.response?.candidate;if(!c){target.append(dom('p',{},'保存的候选缺少有效内容，请重新分析。'));return;}
    target.append(dom('p',{},`识别状态：${c.status}；拓扑候选：${c.topology}。`));
    const list=dom('ul');for(const item of c.observations??[])list.append(dom('li',{},`${item.imageIds?.join('、')??''}：${item.text}`));for(const p of c.suggestedParameters??[])list.append(dom('li',{},`${LABELS[p.key]??p.key}：${p.value} ${p.unit}（照片估读）。依据：${p.basis}；图号：${p.imageIds?.join('、')??''}`));target.append(list);
    if(c.missingMeasurements?.length){target.append(dom('strong',{},'仍需补测'));const missing=dom('ul');for(const text of c.missingMeasurements)missing.append(dom('li',{},text));target.append(missing);}for(const r of c.imageRelations??[])target.append(dom('p',{},`${r.imageIds?.join('、')??''}：${r.relation}；${r.note}`));
    const button=dom('button',{type:'button',class:'photo-text-button'},'下载分析候选 JSON');button.addEventListener('click',()=>download('photo-analysis-candidate.json',JSON.stringify(vision.response,null,2),'application/json'));target.append(button);
  }
  async function renderEvidence(){const epoch=++evidenceEpoch,list=$('photo-evidence-list');list.replaceChildren();for(const url of urls.values())URL.revokeObjectURL(url);urls.clear();records.clear();let photoCount=0,loaded=0;
    for(const evidence of project.evidence){if(epoch!==evidenceEpoch)return;const e=structuredClone(evidence),card=dom('article',{class:'photo-evidence-card'}),top=dom('div',{class:'photo-evidence-top'}),info=dom('div'),preview=dom('span',{class:'photo-evidence-image photo-evidence-placeholder'},e.kind==='measurement'?'实测\n记录':'请关联\n原图');let record;
      if(e.kind==='photo'){photoCount++;if(e.sha256)try{record=await fileStore('get',e.sha256);}catch(error){notice('照片原件暂未读取：'+error.message+'。证据登记与原存储仍保留，可重新关联原图。',true);}if(epoch!==evidenceEpoch)return;if(record){loaded++;records.set(e.id,record);const url=URL.createObjectURL(record.blob);urls.set(e.id,url);const image=dom('img',{class:'photo-evidence-image',src:url,alt:e.description||e.fileName});image.addEventListener('click',()=>window.open(url,'_blank','noopener'));top.append(image);}else top.append(preview);}else top.append(preview);
      info.append(dom('p',{class:'photo-evidence-title'},e.fileName),dom('span',{class:'photo-evidence-id'},e.id));if(e.sha256)info.append(dom('span',{class:'photo-evidence-id',title:e.sha256},'SHA256 '+e.sha256.slice(0,16)+'…'));top.append(info);card.append(top);
      if(record){const selectLabel=dom('label',{class:'photo-check-label'}),select=dom('input',{type:'checkbox',checked:selected.has(e.id),'aria-label':'选择 '+e.fileName+' 用于照片分析'});select.addEventListener('change',()=>{if(select.checked)selected.add(e.id);else selected.delete(e.id);});selectLabel.append(select,dom('span',{},'选择用于照片分析'));card.append(selectLabel);}
      const details=classifyPhotoDescription(e.description),categoryLabel=dom('label',{},'拍摄部位 / 类别'),category=dom('select',{'aria-label':e.fileName+'类别'});for(const value of CATEGORIES)category.append(dom('option',{value},value));category.value=e.kind==='measurement'?'现场测量':details.category;category.disabled=e.kind==='measurement';categoryLabel.append(category);const noteLabel=dom('label',{},'观察与对应说明'),note=dom('textarea',{rows:2,maxLength:1400,value:details.note,'aria-label':e.fileName+'观察备注'});noteLabel.append(note);const affiliation=dom('label',{class:'photo-check-label'}),check=dom('input',{type:'checkbox',checked:e.locationVerified,'aria-label':e.fileName+'部位对应已核实'});affiliation.append(check,dom('span',{},'部位对应已核实'));
      const update=()=>{try{const next=structuredClone(project),item=next.evidence.find(v=>v.id===e.id);if(!item)return;item.description=encodePhotoDescription(category.value,note.value.trim());item.locationVerified=check.checked;commit(next,{form:false});renderParameters(true);notice('已更新证据说明；尺寸仍以已应用的参数为准。');}catch(error){check.checked=project.evidence.find(v=>v.id===e.id)?.locationVerified??false;notice(error.message,true);}};category.addEventListener('change',update);note.addEventListener('change',update);check.addEventListener('change',update);card.append(categoryLabel,noteLabel,affiliation);
      const controls=dom('div',{class:'photo-evidence-controls'});controls.append(dom('span',{},record?'原始照片已关联':e.kind==='measurement'?'人工登记的测量记录':'仅有登记，原始照片未关联'));const remove=dom('button',{type:'button',class:'photo-text-button danger'},'移除');remove.addEventListener('click',()=>{if(!window.confirm('移除此项证据？引用该证据的尺寸将恢复为推定。'))return;try{selected.delete(e.id);commit(removePhotoEvidence(project,e.id),{form:false,evidence:true});renderParameters(true);notice('已移除证据登记，相关尺寸已降为推定。');}catch(error){notice(error.message,true);}});controls.append(remove);card.append(controls);list.append(card);
    }
    if(!project.evidence.length)list.append(dom('p',{class:'photo-empty'},'尚未登记资料。上传照片后先核对楼梯拓扑，再复测关键尺寸。'));$('photo-evidence-count').textContent=`${loaded} / ${photoCount} 张已关联`;
  }
  try{viewer=new PhotoStairViewer($('photo-model-canvas'));viewer.setHideWall($('photo-hide-wall').checked);}catch(error){notice(error.message,true);}
  $('photo-project-name').value=project.name;renderDrawingForm();renderParameters();renderModel();renderVision();renderRevisions();await renderEvidence();
  $('photo-project-name').addEventListener('change',()=>{try{commit({...project,name:$('photo-project-name').value.trim()},{form:false});notice('已更新案例名称。');}catch(error){$('photo-project-name').value=project.name;notice(error.message,true);}});
  for(const button of document.querySelectorAll('[data-photo-tab]'))button.addEventListener('click',()=>{for(const tab of document.querySelectorAll('[data-photo-tab]')){const active=tab===button;tab.classList.toggle('active',active);tab.setAttribute('aria-pressed',String(active));$('photo-panel-'+tab.dataset.photoTab).hidden=!active;}});
  for(const button of document.querySelectorAll('[data-photo-view]'))button.addEventListener('click',()=>{view=button.dataset.photoView;renderDrawing();});
  $('photo-hide-wall').addEventListener('change',()=>viewer?.setHideWall($('photo-hide-wall').checked));$('photo-reset-camera').addEventListener('click',()=>viewer?.reset());
  $('photo-parameters-form').addEventListener('input',markDirty);$('photo-parameters-form').addEventListener('change',markDirty);
  $('photo-parameters-form').addEventListener('submit',e=>{e.preventDefault();try{const updates=preserveDraft();for(const p of Object.values(updates)){if(p.value.trim()==='')throw new RangeError('每个尺寸都需要明确数值');p.value=Number(p.value);}commit(editPhotoParameters(project,updates));dirty=false;$('photo-parameter-dirty').textContent='';notice('尺寸与出处已应用，三维模型和二维图纸已同步更新。');}catch(error){notice('未应用修改：'+error.message,true);}});
  $('photo-files').addEventListener('change',async e=>{const files=[...e.target.files];e.target.value='';if(files.length>PHOTO_UPLOAD_LIMITS.files){notice('每次最多选择 40 张照片。',true);return;}$('photo-files').disabled=true;activeOperations++;let added=0;try{for(const file of files){if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>PHOTO_UPLOAD_LIMITS.fileBytes)throw new RangeError(file.name+' 须为不超过 20 MB 的 JPEG、PNG 或 WebP');const bytes=new Uint8Array(await file.arrayBuffer()),sha256=await photoSHA256(bytes);await imageFromBlob(file);const next=structuredClone(project),existing=next.evidence.find(x=>x.kind==='photo'&&(x.sha256===sha256||x.fileName===file.name&&!x.sha256));let id=existing?.id??'PHOTO-'+sha256.slice(0,12);if(existing)existing.sha256=sha256;else next.evidence.push({id,fileName:file.name,kind:'photo',description:'新上传照片；拍摄部位和楼梯对应关系待核实。',locationVerified:false,sha256});const normalized=normalizePhotoStairProject(next);await fileStore('put',{sha256,fileName:file.name,mime:file.type,blob:file});project=normalized;added++;if(selected.size<6)selected.add(id);await persist();notice(`已关联 ${added} / ${files.length} 张照片。`);}await commit(project,{form:false,evidence:true});renderParameters(true);notice(`已关联 ${added} 张照片。模型仍为当前参数；可选择照片分析或进入尺寸复核。`);}catch(error){commit(project,{form:false,evidence:true});renderParameters(true);notice(`已保留 ${added} 张照片原件及当前登记。${error.message}`,true);}finally{activeOperations--;$('photo-files').disabled=false;void maybeNavigate();}});
  $('photo-measurement-form').addEventListener('submit',e=>{e.preventDefault();try{if(!$('photo-measurement-location').checked)throw new Error('请核实实测记录对应部位');const next=structuredClone(project),id='MEASURE-'+crypto.randomUUID().slice(0,12);next.evidence.push({id,fileName:$('photo-measurement-name').value.trim(),kind:'measurement',description:encodePhotoDescription('现场测量',$('photo-measurement-description').value.trim()),locationVerified:true});commit(next,{form:false,evidence:true});renderParameters(true);e.target.reset();notice('实测记录已登记。请在对应尺寸中录入数值，并选择这项证据。');}catch(error){notice(error.message,true);}});
  $('photo-clear-files').textContent='清空本案例证据登记';
  $('photo-clear-files').addEventListener('click',async()=>{if(!window.confirm('清空本案例证据登记？相关尺寸会恢复为推定；原图仍保留，供其他项目和历史版本恢复。'))return;try{let next=project;for(const e of [...project.evidence])next=removePhotoEvidence(next,e.id);vision=null;selected.clear();await commit(next,{form:false,evidence:true});renderParameters(true);notice('本案例证据登记已清空，原图和历史仍保留；当前几何参数已标为推定。');}catch(error){notice('当前登记保留在内存，项目快照未保存：'+error.message,true);}});
  $('photo-save-project').addEventListener('click',()=>{if(!ensureApplied())return;download(safeName(project.name)+'.photo-stair.json',JSON.stringify(project,null,2),'application/json');notice('已下载模型参数与证据登记。图册 JSON 可保留出图设置和历史；图册 ZIP 还可携带引用的原图。');});
  function clearRestorePreview(){
    restoring=null;restoringBinding=null;restoringPhotos=[];$('photo-restore-preview').hidden=true;
  }
  $('photo-restore-project').addEventListener('change',async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file||applyingRestore)return;
    const epoch=++previewEpoch;clearRestorePreview();activeOperations++;
    try{
      let candidate,photos=[],summary='该 JSON 只携带证据登记。';
      const first=new Uint8Array(await file.slice(0,4).arrayBuffer());
      if(first[0]===80&&first[1]===75||/\.zip$/i.test(file.name)){
        const {INTAKE_ARCHIVE_LIMITS}=await import('./core/project-intake-archive.js');
        if(file.size>INTAKE_ARCHIVE_LIMITS.archiveBytes)throw new RangeError('图册 ZIP 超过 196 MiB。');
        const {readPhotoEvidenceArchive}=await import('./core/project-migration/photo-evidence-archive.js');
        const packet=await readPhotoEvidenceArchive(new Uint8Array(await file.arrayBuffer()));
        candidate=packet.workspace;photos=packet.photos;
        for(const photo of photos){if(epoch!==previewEpoch)return;await imageFromBlob(photo.blob);}
        const missing=packet.manifest.references.filter(ref=>ref.status!=='included').length;
        summary='已核对 '+photos.length+' 份不同的原图，当前与历史版本累计 '+missing+' 处照片引用缺少包内原件。';
      }else{
        if(file.size>WORKSPACE_BYTES)throw new RangeError('图册项目 JSON 超过4 MB');
        candidate=parsePhotoDrawingWorkspaceFile(await file.text());
      }
      const library=await getPlatformLibrary();
      const owner=await library.findByAlias({kind:'photo',scope:'local',id:candidate.project.id});
      const saved=owner?await library.getWorkspace(owner.id,'photo'):null;
      if(epoch!==previewEpoch)return;
      restoring=candidate;restoringPhotos=photos;
      restoringBinding={projectId:owner?.id??null,photoId:candidate.project.id,revision:saved?.revision??0};
      $('photo-restore-description').textContent='将恢复“'+candidate.project.name+'”，含 '+Object.keys(candidate.project.parameters).length+' 项参数、'+candidate.project.evidence.length+' 项证据及 '+candidate.revisions.length+' 个出图版本。'+summary+(owner?'按原身份恢复到工程项目“'+owner.name+'”。':'此来源将在本机建立项目关联。');
      $('photo-restore-preview').hidden=false;$('photo-restore-preview').scrollIntoView({behavior:'smooth',block:'center'});
    }catch(error){if(epoch===previewEpoch){clearRestorePreview();notice('项目未替换：'+error.message,true);}}
    finally{activeOperations--;void maybeNavigate();}
  });
  $('photo-restore-cancel').addEventListener('click',()=>{if(!applyingRestore){previewEpoch++;clearRestorePreview();}});
  $('photo-restore-commit').addEventListener('click',async()=>{
    if(!restoring||applyingRestore)return;
    applyingRestore=true;const candidate=restoring,photos=restoringPhotos,binding=restoringBinding;
    $('photo-main').inert=true;
    try{
      await requireSavedBeforeReplacement();
      if(candidate!==restoring)throw new Error('所选图册已改变，请重新预览。');
      activeOperations++;
      try{
        const value={project:candidate.project,vision:null,drawingSettings:candidate.drawingSettings,revisions:candidate.revisions};
        await queuePhotoSave(value,{restoreTarget:binding,photos});await installWorkspace(value);clearRestorePreview();
        notice('项目已按原身份恢复并保存。已接收 '+photos.length+' 份包内原图。');
      }finally{activeOperations--;void maybeNavigate();}
    }catch(error){notice('恢复未完成：'+error.message,true);}
    finally{applyingRestore=false;$('photo-main').inert=false;}
  });
  $('photo-new-case').addEventListener('click',async()=>{try{await requireSavedBeforeReplacement();if(!window.confirm('新建独立楼梯案例？已保存的项目、旧版数据和原图仍保留。新案例尺寸均为暂定，不会带入旧证据。'))return;activeOperations++;try{const value={project:freshProject('双跑折返楼梯 · 建筑施工图初稿'),vision:null,drawingSettings:normalizePhotoDrawingSettings({issueDate:today}),revisions:[]};await queuePhotoSave(value);await installWorkspace(value);notice('独立照片案例已建立并保存，旧案例和图册历史仍在原项目中。');}finally{activeOperations--;void maybeNavigate();}}catch(error){notice('新案例未替换当前工作区：'+error.message,true);}});
  $('photo-drawing-settings-form').addEventListener('input',()=>{settingsDirty=true;renderDrawingState();});
  $('photo-drawing-settings-form').addEventListener('change',()=>{settingsDirty=true;renderDrawingState();});
  $('photo-drawing-settings-form').addEventListener('submit',e=>{e.preventDefault();try{const saved=saveDrawingVersion();if(!saved)return;view='drawings';renderDrawing();notice(saved.created?`已保存 ${saved.drawingSettings.revision}，整套图纸使用同一参数快照。`:`${saved.drawingSettings.revision} 已保存，未重复增加相同版本，可继续下载或打印。`);}catch(error){notice('图纸未保存：'+error.message,true);}});
  $('photo-sheet-select').addEventListener('change',()=>{activeSheetId=$('photo-sheet-select').value;view='drawings';renderDrawing();});
  $('photo-revision-select').addEventListener('change',renderRevisionDetails);
  $('photo-restore-revision').addEventListener('click',()=>{const record=selectedRevision();if(!record)return;if((dirty||settingsDirty)&&!window.confirm('放弃尚未应用的修改，恢复选中的出图版本？'))return;try{vision=null;dirty=false;settingsDirty=false;drawingSettings=normalizePhotoDrawingSettings(record.drawingSettings);renderDrawingForm();commit(record.project,{evidence:true});$('photo-parameter-dirty').textContent='';renderRevisions(record.id);view='drawings';renderDrawing();notice(`已恢复 ${record.drawingSettings.revision} 的尺寸和图纸设置。同案例其他版本仍保留。`);}catch(error){notice(error.message,true);}});
  $('photo-download-revision').addEventListener('click',()=>{const record=selectedRevision();if(!record)return;const workspace=drawingWorkspace(record.project,record.drawingSettings,[record]);download(safeName(record.project.name)+'-'+safeName(record.drawingSettings.revision)+'.photo-drawings.json',JSON.stringify(workspace,null,2),'application/json');notice(`已下载 ${record.drawingSettings.revision} 的独立参数与图纸设置。`);});
  $('photo-download-workspace').addEventListener('click',()=>{try{if(!ensureApplied())return;applyDrawingSettings();download(safeName(project.name)+'.photo-drawings.json',JSON.stringify(drawingWorkspace(),null,2),'application/json');notice(`已下载当前图册项目及 ${revisions.length} 个历史版本，原照片请另行保留。`);}catch(error){notice(error.message,true);}});
  $('photo-download-archive').addEventListener('click',async()=>{
    if(!ensureApplied()||activeOperations)return;
    const button=$('photo-download-archive');button.disabled=true;activeOperations++;
    try{
      applyDrawingSettings();const frozen=drawingWorkspace(), stamp=JSON.stringify(frozen);
      const {createPhotoEvidenceArchive}=await import('./core/project-migration/photo-evidence-archive.js');
      const packet=await createPhotoEvidenceArchive(frozen,hash=>fileStore('get',hash));
      if(dirty||settingsDirty||stamp!==JSON.stringify(drawingWorkspace()))throw new Error('整理原图期间图册已改变，请重新下载当前版本。');
      download(safeName(frozen.project.name)+'.photo-drawings.zip',packet.bytes,'application/zip');
      const missing=packet.manifest.references.filter(ref=>ref.status!=='included').length;
      notice('已下载 '+frozen.revisions.length+' 个历史版本及 '+packet.manifest.originals.length+' 份不同的原图。当前与历史累计 '+missing+' 处引用缺少包内原件。');
    }catch(error){notice('图册 ZIP 未下载：'+error.message,true);}
    finally{activeOperations--;button.disabled=false;void maybeNavigate();}
  });
  for(const button of document.querySelectorAll('[data-photo-export]'))button.addEventListener('click',()=>{if(!ensureApplied())return;try{const format=button.dataset.photoExport;if(format==='dxf'||format==='svg'){if(!saveDrawingVersion())return;}const sheet=currentSheet(),text=format==='obj'?exportPhotoStairOBJ(project):format==='dae'?exportPhotoStairDAE(project):format==='dxf'?exportPhotoDrawingDXF(project,drawingSettings):sheet?.svg;if(!text)throw new Error('当前图纸尚未生成');download(safeName(project.name)+'-'+safeName(drawingSettings.revision)+(format==='svg'?'-'+safeName(sheet.id):'')+'.'+format,text,format==='svg'?'image/svg+xml':format==='dae'?'model/vnd.collada+xml':format==='dxf'?'application/dxf':'text/plain');renderDrawing();notice(`已生成 ${drawingSettings.revision} ${format.toUpperCase()}，尺寸与当前模型一致。`);}catch(error){notice(error.message,true);}});
  $('photo-download-takeoff').addEventListener('click',async()=>{
    if(activeOperations)return;
    const button=$('photo-download-takeoff');
    button.disabled=true;activeOperations++;
    try{
      const saved=saveDrawingVersion();
      if(!saved)return;
      const takeoff=drawingSet.stoneTakeoff, record=saved.record;
      const {hashJSON}=await import('./core/production-data.js');
      const sourceSHA256=await hashJSON({project:record.project,drawingSettings:record.drawingSettings});
      await flushSaves();
      if(dirty||settingsDirty||snapshot(project,drawingSettings)!==snapshot(record.project,record.drawingSettings))
        throw new Error('整理工程量期间图册已改变，请重新选择当前版本。');
      const issued={...takeoff,sourceRevisionId:record.id,sourceSHA256};
      download(safeName(record.project.name)+'-'+safeName(takeoff.revision)+'-stone-takeoff.json',JSON.stringify(issued,null,2),'application/json');
      notice('已下载 '+takeoff.revision+' 踏面与中间平台面层工程量，含逐构件面积及尺寸依据。');
    }catch(error){notice('面层工程量未导出：'+error.message,true);}
    finally{button.disabled=false;activeOperations--;void maybeNavigate();}
  });
  $('photo-print').addEventListener('click',()=>{if(!ensureApplied())return;try{if(!saveDrawingVersion())return;const pages=$('photo-print-pages');pages.replaceChildren();for(const sheet of drawingSet.sheets){const section=dom('section',{dataset:{sheetId:sheet.id,revision:drawingSettings.revision}});section.innerHTML=sheet.svg;pages.append(section);}renderDrawing();notice(`已准备 ${drawingSettings.revision} 共 ${drawingSet.sheets.length} 张 A3 图纸。打印请选择实际大小 / 100%，关闭页眉页脚。`);window.print();}catch(error){notice(error.message,true);}});
  $('photo-vision-cancel').addEventListener('click',()=>visionAbort?.abort());
  $('photo-vision-run').addEventListener('click',async()=>{if(!ensureApplied())return;const ids=[...selected].filter(id=>records.has(id));if(!ids.length||ids.length>6){notice('请选择 1–6 张已关联原图的照片。',true);return;}const snapshot=JSON.stringify(normalizePhotoStairProject(project));visionAbort=new AbortController();$('photo-vision-run').disabled=true;$('photo-vision-cancel').hidden=false;$('photo-vision-state').textContent='正在准备并分析所选照片；现有模型保持可编辑。';let timer;
    try{const images=[];for(const id of ids){if(visionAbort.signal.aborted)throw new DOMException('已取消','AbortError');images.push({id,image:await visionImage(records.get(id))});}timer=setTimeout(()=>visionAbort?.abort(),115000);const response=await fetch('/api/photo-reconstruction/recognize',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({images,brief:'请识别这组楼梯照片的可见构造、图像对应关系与可读局部尺寸。未知尺寸留空。'}),signal:visionAbort.signal});const result=await response.json();if(!response.ok)throw new Error(result.error?.message??result.message??'照片识别服务未完成请求');if(!result.candidate||!Array.isArray(result.candidate.observations))throw new Error('照片识别响应缺少候选记录');vision={snapshot,response:result};renderVision();persist();$('photo-vision-state').textContent='已取得照片分析候选；尚未应用到模型，尺寸和构造需逐项审阅。';notice('已完成照片分析。候选独立显示，没有覆盖现有参数。');}
    catch(error){$('photo-vision-state').textContent=error.name==='AbortError'?'照片分析已取消或超时；没有接受替代结果。':'照片分析未完成：'+error.message;notice($('photo-vision-state').textContent,true);}finally{clearTimeout(timer);visionAbort=null;$('photo-vision-cancel').hidden=true;$('photo-vision-run').disabled=!visionConfigured;}
  });
  try{const response=await fetch('/api/photo-reconstruction/status',{credentials:'same-origin'});if(response.ok){const status=await response.json();visionConfigured=status.configured===true||status.vision?.configured===true;$('photo-vision-run').disabled=!visionConfigured;$('photo-vision-state').textContent=visionConfigured?'已配置照片分析接口，识别结果以实际调用为准。尺寸建模和图册生成可直接使用；原图保留在本机。':status.reason??status.vision?.reason??'尚未配置在线照片分析，可继续人工审阅和参数建模。';}else $('photo-vision-state').textContent='在线照片分析尚不可用，可继续人工审阅和参数建模。';}catch{$('photo-vision-state').textContent='未连接在线照片分析；本机参数建模与出图仍可使用。';}
  window.addEventListener('beforeunload',e=>{if(dirty||settingsDirty||visionAbort||pendingSaves||saveFailure||activeOperations||restoring){e.preventDefault();e.returnValue='';}});
}
if(typeof document!=='undefined')void init().catch(error=>{const note=$('photo-notice');if(note){note.textContent='工作台初始化失败：'+error.message;note.classList.add('error');}});
