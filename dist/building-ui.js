import {
  createBuildingProject,normalizeBuildingProject,analyzeBuildingProject,buildingProjectKey,
  generateBuildingAlternatives,applyBuildingAlternative,applyBuildingCommands,
  saveBuildingVersion,restoreBuildingVersion,SPACE_KINDS,BUILDING_PROJECT_VERSION,
} from './core/building-project.js';
import {
  serializeBuildingProject,parseBuildingProject,exportBuildingPlanSVG,exportBuildingElevationSVG,
  exportBuildingSectionSVG,exportBuildingOBJ,exportBuildingIFC,exportBuildingSpacesCSV,
  exportBuildingOpeningsCSV,createBuildingDelivery,BUILDING_PROJECT_MAX_BYTES,
  exportBuildingDXF,exportBuildingDrawingSVG,createBuildingDrawingSet,
} from './core/building-io.js';
import {BUILDING_LAUNCH_KEY,parseBuildingLaunch,readBuildingLaunchBackup} from './core/building-launch.js';
import {openBuildingLibrary} from './core/building-library.js';
import {BuildingSession,createBuildingCloudClient} from './core/building-session.js';
import {previewPartitionMove,applyPartitionMove} from './core/building-editing.js';
import {getBuildingType,resolveBuildingProfile,evaluateTypeRequirements,buildTypeBrief} from './core/building-types.js';
import {evaluateDesignWorkflow} from './core/building-workflow.js';
import {analyzeBuildingDesignQuality} from './core/building-quality.js';
import {BuildingViewer,SPACE_COLOURS} from './building-viewer.js';
import {readPlatformProjectContext} from './core/platform-project.js';
import {adoptLocalWorkspace,getPlatformLibrary,loadProjectModel,projectHref,registerProjectNavigationGuard,prepareProjectNavigation,requireModelConnection,announceProjectSave} from './core/project/browser-context.js';

const clone=value=>structuredClone(value);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(value,digits=2)=>Number.isFinite(value)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:digits}).format(value):'—';
const uid=prefix=>prefix+'-'+crypto.randomUUID().slice(0,8);
const kindLabels={office:'办公',meeting:'会议',lobby:'门厅 / 公共',service:'服务',circulation:'交通',stair:'楼梯预留',lift:'电梯预留',residential:'居住',storage:'储藏',other:'其他'};
const collectionLabels={site:'场地',buildings:'建筑',levels:'楼层',spaces:'空间',walls:'墙',openings:'门窗'};
const STORAGE_KEY='tensorarchitect-building-project-v1';
const ACTIVE_DOCUMENT_KEY='tensorarchitect-building-active-document-v1';
const statusLabels={pass:'通过',fail:'未通过',warning:'需协调',pending:'待核验'};
const sourceLabels={geometry:'几何检查','project-requirement':'项目自定要求','unconfigured-professional-review':'专业审查待核验','stair-geometry':'楼梯几何','design-target-fit':'空间目标拟合'};
const safeName=text=>String(text||'building').replace(/[^\p{L}\p{N}_.-]/gu,'_').slice(0,90)||'building';
export function parseProjectFileForBuilding(text){
  const raw=JSON.parse(text);
  if(raw?.format!=='tensorarchitect-building')throw new Error(raw?.schemaVersion===2||raw?.current?.facade?'这是立面专项项目，请从「立面专项 → 打开项目」载入。当前文件未被转换或覆盖。':'请选择 TensorArchitect 建筑项目 JSON 文件。');
  return parseBuildingProject(text);
}
/** Validate candidate origin, locks and geometry before showing an enabled adoption action. */
export function inspectBuildingAlternatives(project,payload){
  if(!Array.isArray(payload?.alternatives)||payload.alternatives.length!==3)throw new Error('服务必须返回恰好三套建筑候选方案');
  const seen=new Set(),keys=new Set();
  const alternatives=payload.alternatives.map(a=>{
    if(!a||typeof a.id!=='string'||!a.id||seen.has(a.id))throw new Error('候选 ID 缺失或重复');seen.add(a.id);
    if(!a.project&&a.applicable===false&&typeof a.blockedReason==='string'){if(a.baseKey!==buildingProjectKey(project))throw new Error('返回方案的设计起点已过期');return {...a,project:null,analysis:null,applicable:false,adoptionError:a.blockedReason};}
    const checked=normalizeBuildingProject(a.project);
    const next={...a,project:checked,analysis:analyzeBuildingProject(checked),designQuality:analyzeBuildingDesignQuality(checked)};
    if(a.baseKey!==buildingProjectKey(project))throw new Error('返回方案的设计起点已过期');
    let problem='';try{applyBuildingAlternative(project,next);if(!next.designQuality.readyForDesignReview)throw new Error('实际空间未满足任务书目标，须调整后再采用。');}catch(error){problem=error.message;}
    const signature=JSON.stringify([checked.spaces,checked.walls,checked.openings,checked.appearance]);keys.add(signature);
    return {...next,applicable:!problem,adoptionError:problem};
  });
  if(alternatives.every(a=>a.project)&&keys.size!==3)throw new Error('返回的三套候选没有实际几何或外观差异，请重新生成');
  return alternatives;
}
/** Model requests contain the active model, never version snapshots or prior conversation history. */
export function buildingModelSnapshot(project){const snapshot=normalizeBuildingProject(project);snapshot.versions=[];snapshot.designRuns=[];snapshot.issues=[];return snapshot;}
export function candidateMatchesProject(project,candidate){return Boolean(candidate?.baseKey&&candidate.baseKey===buildingProjectKey(project));}

/** Floor counts are per building; a multi-wing project is not a taller tower. */
export function buildingLaunchDetails(input){
  const p=normalizeBuildingProject(input),maximumFloors=Math.max(...p.buildings.map(b=>p.levels.filter(l=>l.buildingId===b.id).length));
  return {description:`待导入：${p.name}，${p.buildings.length} 栋、最高 ${maximumFloors} 层、${p.spaces.length} 个空间。当前项目仍在工作台中。载入前保存当前项目，并将导入内容建立为独立项目。`,
    conversion:['massing-envelope-translation','massing-orthogonal-blocks'].includes(p.provenance.kind)?p.provenance.note:'类型模板使用假设场地与概念空间需求，请继续补充项目依据。'};
}

/** Keep recomputed measurements distinct from free-form model design intent. */
export function renderCandidateDesignQuality(project){
  const quality=analyzeBuildingDesignQuality(project),range=(min,max,digits=1)=>min===null?'—':fmt(min,digits)+'–'+fmt(max,digits);
  const status=quality.status==='pass'?'目标面积与数量通过':quality.status==='not-evaluated'?'尚无可验收的空间需求':'空间目标需要调整';
  return `<section class="candidate-quality" aria-label="从候选几何重算的设计比较"><h3>实际几何测量 · 设计比较</h3><p class="quality-headline"><span class="status-badge ${quality.status==='pass'?'':'fail'}">${status}</span> 平均面积绝对偏差 <strong>${quality.averageAbsoluteRelativeDeviationPercent===null?'未有对应房间':fmt(quality.averageAbsoluteRelativeDeviationPercent,1)+'%'}</strong></p><p class="quality-scope">逐房核对数量、用途、最低面积和目标面积；目标拟合容差为 ±${fmt(quality.areaTolerancePercent??1,1)}%（软件设计验收策略），不构成规范合格判定。</p><div class="quality-allocation"><span>备用净面积 <strong>${fmt(quality.reserveAreaM2??0,1)} m²</strong></span><span>未关联任务书的净面积 <strong>${fmt(quality.unassignedAreaM2??0,1)} m²</strong></span></div><details open><summary>逐类房间面积与长宽比</summary><div class="quality-table-scroll"><table><thead><tr><th>空间需求 / 实际数量</th><th>单间目标 / m²</th><th>实际单间最小–最大 / m²</th><th>平均绝对偏差</th><th>实际长边 / 短边</th></tr></thead><tbody>${quality.programs.map(program=>`<tr><td>${escape(program.name)}<small>实际 ${program.actualCount} / 目标 ${program.requestedCount} 间</small></td><td>${fmt(program.targetArea,1)}</td><td>${range(program.areaMin,program.areaMax)}</td><td>${program.averageAbsoluteRelativeDeviationPercent===null?'无对应房间':fmt(program.averageAbsoluteRelativeDeviationPercent,1)+'%'}</td><td>${range(program.aspectRatioMin,program.aspectRatioMax,2)}</td></tr>`).join('')}</tbody></table></div><p class="quality-formula">平均绝对偏差＝各房间 |实际净面积−单间目标| ÷ 单间目标的平均值。仅统计关联空间需求的 ${quality.matchedRoomCount} 间；未关联空间 ${quality.unassignedSpaceCount} 个。备用空间和交通空间单列，不计入已满足的需求面积。</p></details></section>`;
}

if(typeof document!=='undefined'&&document.getElementById('building-canvas'))bootBuildingWorkbench().catch(error=>{const el=document.getElementById('project-error');if(el){el.hidden=false;el.textContent='工作台载入失败：'+error.message;}});

export async function bootBuildingWorkbench(){
  const $=id=>document.getElementById(id);
  $('workspace-main').inert=true;
  const state={project:null,analysis:null,history:[],page:'model',kind:'spaces',selection:null,levelId:null,alternatives:[],preview:null,connection:null,busy:false,abort:null,sequence:0,persistenceBlocked:false,recoveryText:null,documentBusy:false,nameDirty:false,historyDocumentId:null,partitionPreview:null,cloudAvailable:false,cloudBusy:false,cloudBinding:null,cloudConflict:null};
  let library=null,session=null,channel=null,librarySequence=0,draftTimer=null,draftWrite=Promise.resolve(),staleFormDraft=null,draftGeneration=0,draftPersistedGeneration=0,platformProject=null,activeDocumentId=null,navigatingRecord=false;
  const archivedFormDrafts=new WeakSet();
  let tabId;try{tabId=sessionStorage.getItem('tensorarchitect-building-tab-v1');if(!tabId){tabId='tab-'+crypto.randomUUID();sessionStorage.setItem('tensorarchitect-building-tab-v1',tabId);}}catch{tabId='tab-'+crypto.randomUUID();}
  const cloud=createBuildingCloudClient();
  let toastTimer;
  function showError(message=''){const el=$('project-error');el.textContent=message;el.hidden=!message;}
  function toast(message){clearTimeout(toastTimer);$('toast').textContent=message;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,4000);}
  function persistenceChanged(status){
    const labels={saved:'已保存到本机项目库 · 修订 '+status.revision,saving:'正在保存到本机项目库…',conflict:'发现新修订 · 当前输入已保留',error:'本机保存未完成',unavailable:'项目库不可用 · 请保存文件'};
    $('autosave-status').textContent=labels[status.state];
    const problem=['conflict','error','unavailable'].includes(status.state);$('storage-warning').hidden=!problem;
    $('storage-warning-text').textContent=status.error?.message||'当前编辑尚未写入本机项目库。可下载项目文件保留完整内容。';
    $('storage-fork').disabled=!library;$('storage-reload').disabled=!library||!status.id;$('storage-retry').disabled=!library||!status.id||status.state==='conflict';
    if(status.record)state.cloudBinding=status.record.cloud||null;
    refreshCloudLabel();
  }
  function refreshCloudLabel(){
    const b=state.cloudBinding;
    $('cloud-save-status').textContent=state.cloudBusy?'正在提交云端…':state.cloudConflict?'云端有新版本，请打开项目库核对或另存副本':b?`关联云端修订 ${b.revision} · 本机修改需主动提交`:state.cloudAvailable?'云端可用 · 当前项目尚未提交':'本机项目可用 · 云端状态见项目库';
    $('cloud-save-status').classList.toggle('cloud-conflict',Boolean(state.cloudConflict));
    $('save-cloud').disabled=state.cloudBusy||state.documentBusy||!state.cloudAvailable;
    $('cloud-save-copy').disabled=state.cloudBusy||state.documentBusy||!state.cloudAvailable;
  }
  function persist(){if(session)session.enqueue(state.project);else persistenceChanged({state:'unavailable',error:new Error('本机项目库暂不可用；当前修改仍在内存，请下载项目文件。')});}
  function download(name,content,type='application/octet-stream'){const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  let legacyRaw=null;
  try{legacyRaw=localStorage.getItem(STORAGE_KEY);}catch{/* File export remains available without browser preferences. */}
  try{
    const context=readPlatformProjectContext();
    library=await openBuildingLibrary();
    let record=await loadProjectModel(context.projectId);
    if(context.projectId&&!record){requireModelConnection();library.close();return {needsModel:true};}
    let migrated=null;
    if(!record&&legacyRaw!==null){const result=await library.migrateLegacy(legacyRaw,{source:STORAGE_KEY});migrated=result.record;if(result.error){state.recoveryText=legacyRaw;$('recovery-note').hidden=false;showError('旧存档无法解析，已保留原始备份：'+(result.error.message||result.error));}}
    let preferred=null;
    if(!record)try{preferred=localStorage.getItem(ACTIVE_DOCUMENT_KEY);}catch{}
    if(!record&&preferred)record=await library.get(preferred);
    if(!record){const documents=await library.list();record=migrated||(documents[0]?await library.get(documents[0].id):null)||await library.create(createBuildingProject());}
    platformProject=context.projectId?await(await getPlatformLibrary()).get(context.projectId):await adoptLocalWorkspace('building',record.id,{name:record.project.name});
    activeDocumentId=record.id;
    state.project=normalizeBuildingProject(record.project);
    session=new BuildingSession(library,{onChange:persistenceChanged,onCommit:record=>{scheduleFormDraft();announceProjectSave('building',record.revision);channel?.postMessage({id:record.id,revision:record.revision});if(state.page==='library')refreshLibrary().catch(error=>showError(error.message));}});
    session.attach(record);rememberDocument(record.id);
    if(typeof BroadcastChannel!=='undefined'){channel=new BroadcastChannel('tensorarchitect-building-documents');channel.onmessage=event=>{if(event.data?.id===session.record?.id&&event.data.revision>session.record.revision)session.inspectExternalChange().catch(error=>showError(error.message));};}
  }catch(error){
    state.persistenceBlocked=true;
    persistenceChanged({state:'error',error});
    showError('原项目读取未完成：'+error.message+'。原存档及历史保持原样，请重新选择或恢复这份项目。');
    library?.close();return {error};
  }
  if(session&&!channel&&typeof BroadcastChannel!=='undefined'){channel=new BroadcastChannel('tensorarchitect-building-documents');channel.onmessage=event=>{if(event.data?.id===session.record?.id&&event.data.revision>session.record.revision)session.inspectExternalChange().catch(error=>showError(error.message));};}
  state.levelId=state.project.levels[0]?.id;state.selection={kind:'spaces',id:state.project.spaces.find(s=>s.levelId===state.levelId)?.id};
  const viewer=new BuildingViewer($('building-canvas'),{onSelect:(kind,id)=>attempt(()=>{flushDrafts();select(kind,id);})});
  function viewProject(){return state.partitionCandidate||state.alternatives.find(a=>a.id===state.preview)?.project||state.project;}
  function activeLevel(project=state.project){return project.levels.find(l=>l.id===state.levelId)||project.levels[0];}
  function activeBuilding(project=state.project){const l=activeLevel(project);return project.buildings.find(b=>b.id===l?.buildingId)||project.buildings[0];}
  function inheritedLock(kind,obj,p=state.project){if(!obj)return false;if(kind==='site')return false;if(kind==='buildings')return false;const level=kind==='levels'?obj:p.levels.find(l=>l.id===(obj.levelId||p.walls.find(w=>w.id===obj.wallId)?.levelId));const building=p.buildings.find(b=>b.id===level?.buildingId);return Boolean(building?.locked||(kind!=='levels'&&level?.locked));}
  function selectedObject(){return state.selection?.kind==='site'?state.project.site:state.project[state.selection?.kind]?.find(o=>o.id===state.selection.id);}
  function locate(id){if(id===state.project.site.id)return {kind:'site',id};for(const kind of ['buildings','levels','spaces','walls','openings','program'])if(state.project[kind].some(o=>o.id===id))return {kind,id};return null;}
  function ensureSelection(){if(!state.project.levels.some(l=>l.id===state.levelId))state.levelId=state.project.levels[0]?.id;if(!selectedObject()){const objects=objectsFor(state.kind);state.selection=objects[0]?{kind:state.kind,id:objects[0].id}:null;}}
  function updateProject(next,message,{geometry=true,history=true,keepRevision=false}={}){
    if(state.documentBusy)throw new Error('正在切换或提交项目，请等待完成。');
    const previous=state.project;let normalized=normalizeBuildingProject(next);
    if(!keepRevision)normalized.revision=Math.max(previous.revision+1,normalized.revision);
    if(geometry)normalized.provenance.geometryReviewed=false;
    normalized=normalizeBuildingProject(normalized);
    if(history)state.history.push(serializeBuildingProject(previous));if(state.history.length>30)state.history.shift();
    state.project=normalized;state.preview=null;state.partitionPreview=null;state.partitionCandidate=null;ensureSelection();showError();persist();render();if(message)toast(message);
  }
  function metadata(change,message,{geometry=false,keepRevision=false}={}){const next=clone(state.project);change(next);updateProject(next,message,{geometry,keepRevision});}
  function commands(list,message,{allowUnlock=false}={}){const next=applyBuildingCommands(state.project,list,{expectedKey:buildingProjectKey(state.project),allowUnlock});updateProject(next,message);}
  function rememberDocument(id){
    try{localStorage.setItem(ACTIVE_DOCUMENT_KEY,id);}catch{}
    history.replaceState(history.state,'',projectHref(location.href,platformProject,{buildingDocumentId:id}));
  }
  const displayTime=value=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
  function clearDrafts(){state.nameDirty=false;for(const id of ['object-form','brief-form','constraint-form','provenance-form'])$(id).dataset.dirty='false';}
  async function useStoredDocument(record,{destination='./building.html',beforeNavigate=null}={}){
    if(!record)throw new Error('项目记录不存在。');
    if(record.id!==activeDocumentId){
      navigatingRecord=true;
      try{await prepareProjectNavigation(destination);}finally{navigatingRecord=false;}
      const project=await adoptLocalWorkspace('building',record.id,{name:record.project.name,preferCurrent:false,activate:false});
      const href=projectHref(destination,project,{buildingDocumentId:record.id});
      const undo=beforeNavigate?.();
      try{location.assign(href);}catch(error){undo?.();throw error;}
      return;
    }
    state.project=normalizeBuildingProject(record.project);session.attach(record);state.persistenceBlocked=false;
    state.history=[];state.historyDocumentId=null;state.preview=null;state.partitionPreview=null;state.partitionCandidate=null;state.alternatives=[];state.cloudConflict=null;staleFormDraft=null;$('form-draft-note').hidden=true;
    state.levelId=state.project.levels[0]?.id;state.kind='spaces';state.selection=null;clearDrafts();ensureSelection();rememberDocument(record.id);resetDesignContext();render();await restoreFormDraft();
  }
  async function documentOperation(action,{allowConflict=false}={}){
    if(state.documentBusy)throw new Error('另一个项目操作正在进行，请稍候。');
    if(!library||!session)throw new Error('本机项目库不可用，请先下载当前项目文件后重新打开工作台。');
    flushDrafts();cancelDesign('项目操作期间已取消等待；现有设计记录保留。');
    state.documentBusy=true;$('workspace-main').inert=true;refreshCloudLabel();
    try{if(allowConflict){if(session.running)await session.running;}else await session.flush();await writeFormDraft();return await action();}
    finally{state.documentBusy=false;$('workspace-main').inert=false;renderBusy();refreshCloudLabel();}
  }
  async function refreshLibrary(){
    if(!library){$('local-project-list').textContent='本机项目库暂不可用，请保存项目文件。';return;}
    const sequence=++librarySequence,id=session?.record?.id,historyId=state.historyDocumentId||id;
    const [documents,revisions,backups]=await Promise.all([library.list(),historyId?library.revisions(historyId):[],library.listBackups()]);
    if(sequence!==librarySequence||id!==session?.record?.id)return;
    $('library-current').textContent=id?`当前项目：${state.project.name} · 本机修订 ${session.record.revision}。打开另一项目前会先保存当前有效输入。`:'尚未选择项目';
    $('local-project-list').innerHTML=documents.map(record=>`<article class="library-row ${record.id===id?'current':''}"><div><strong>${escape(record.name)}</strong><small>本机修订 ${record.revision} · ${escape(displayTime(record.updatedAt))}<br>${fmt(record.bytes/1024,1)} KiB${record.cloud?' · 已关联云端':''}</small></div><div class="row-actions"><button class="button" data-open-document="${escape(record.id)}" ${record.id===id?'disabled':''}>打开</button><button class="button" data-local-history="${escape(record.id)}">历史</button><button class="button" data-export-document="${escape(record.id)}">下载</button></div></article>`).join('')||'<p class="no-data">尚无已提交的本机项目。</p>';
    $('local-revision-title').textContent=historyId===id?'当前项目的自动修订':'历史修订 · '+(documents.find(d=>d.id===historyId)?.name||historyId);
    $('local-revision-list').innerHTML=revisions.map(record=>`<article class="library-row"><div><strong>本机修订 ${record.revision} · ${escape(record.name)}</strong><small>${escape(displayTime(record.updatedAt||record.createdAt))} · 模型版本 ${record.projectRevision}${String(record.reason).startsWith('restore:')?' · 来自恢复操作':''}</small></div>${historyId===id?`<button class="button" data-restore-document-revision="${record.revision}" ${record.revision===session.record.revision?'disabled':''}>恢复为新修订</button>`:`<button class="button" data-recover-document-id="${escape(historyId)}" data-recover-document-revision="${record.revision}">另开恢复副本</button>`}</article>`).join('')||'<p class="no-data">第一次提交完成后即可看到修订。</p>';
    $('raw-backup-list').innerHTML=backups.map(record=>`<article class="library-row"><div><strong>${escape(record.reason)}</strong><small>${escape(displayTime(record.createdAt))} · ${fmt(record.bytes/1024,1)} KiB<br>${escape(record.source||record.id)}</small></div><button class="button" data-export-backup="${escape(record.id)}">下载原文</button></article>`).join('')||'<p class="no-data">目前没有原始恢复备份。</p>';
  }
  async function refreshCloudLibrary(){
    try{
      const status=await cloud.status();state.cloudAvailable=Boolean(status.configured&&status.available);
      if(!state.cloudAvailable)throw new Error('云端项目库尚未配置。本机保存和项目文件仍可使用。');
      const records=await cloud.list();
      $('cloud-library-status').textContent=`云端数据库已连接。当前登录者可读取 ${records.length} 个项目；每次提交生成独立修订。`;
      $('cloud-project-list').innerHTML=records.map(record=>`<article class="library-row"><div><strong>${escape(record.name)}</strong><small>云端修订 ${record.revision} · ${escape(displayTime(record.updatedAt))}<br>${fmt(record.bytes/1024,1)} KiB</small></div><div class="row-actions"><button class="button" data-open-cloud="${escape(record.id)}">打开本机副本</button><button class="button" data-cloud-history="${escape(record.id)}">历史</button></div></article>`).join('')||'<p class="no-data">尚无云端项目，可提交当前项目。</p>';
    }catch(error){
      state.cloudAvailable=false;$('cloud-library-status').textContent=error.status===401?'请在正式站点登录后使用个人云端项目。本机保存、版本与文件交付可继续使用。':error.message;
      $('cloud-project-list').innerHTML='';
    }finally{refreshCloudLabel();}
  }
  async function saveCloud({asCopy=false}={}){
    await documentOperation(async()=>{
      state.cloudBusy=true;refreshCloudLabel();
      try{
        const id=session.record.id,project=clone(state.project),binding=await library.getCloudBinding(id);
        const saved=asCopy||!binding?await cloud.create(project):await cloud.save(binding.id,project,{expectedRevision:binding.revision});
        const association={id:saved.id,revision:saved.revision,sha256:saved.sha256};
        await library.setCloudBinding(id,association,{expectedRevision:session.record.revision});
        session.record.cloud=association;state.cloudBinding=association;state.cloudConflict=null;
        $('cloud-library-status').textContent='已提交云端修订 '+saved.revision+'，本机存档继续保留。';
        toast('已保存到云端 · 修订 '+saved.revision);await refreshCloudLibrary();await refreshLibrary();
      }catch(error){state.cloudConflict=error.code==='REVISION_CONFLICT'?error.current||true:null;$('cloud-library-status').textContent=error.message;throw error;}
      finally{state.cloudBusy=false;refreshCloudLabel();}
    });
  }
  async function openCloudDocument(id,revision=null){
    await documentOperation(async()=>{
      const remote=revision===null?await cloud.get(id):await cloud.getRevision(id,revision);
      const record=await library.create(remote.project);
      // A historical revision opens as an independent project, never as a silent cloud rollback.
      if(revision===null){record.cloud={id:remote.id,revision:remote.revision,sha256:remote.sha256};await library.setCloudBinding(record.id,record.cloud,{expectedRevision:record.revision});}
      await useStoredDocument(record);page('model');toast(revision===null?'已打开云端项目的本机副本':'已将云端历史打开为独立本机项目');
    });
  }
  async function showCloudHistory(id){
    const records=await cloud.revisions(id);$('cloud-revision-section').hidden=false;
    $('cloud-revision-list').innerHTML=records.map(record=>`<article class="library-row"><div><strong>云端修订 ${record.revision} · ${escape(record.name)}</strong><small>${escape(displayTime(record.updatedAt||record.createdAt))}</small></div><button class="button" data-cloud-revision="${record.revision}" data-cloud-id="${escape(id)}">另开本机项目</button></article>`).join('');
  }
  function attempt(fn){try{const result=fn();if(result?.catch)result.catch(error=>showError(error.message));}catch(error){showError(error.message);}}
  function page(name){state.page=name;document.querySelectorAll('.workspace-page').forEach(el=>el.hidden=el.id!=='page-'+name);document.querySelectorAll('[data-page]').forEach(el=>el.setAttribute('aria-current',el.dataset.page===name?'page':'false'));if(name==='model')requestAnimationFrame(()=>viewer.resize());if(name==='library')refreshLibrary().catch(error=>showError(error.message));window.scrollTo({top:0,behavior:'instant'});}
  function select(kind,id){state.partitionPreview=null;state.partitionCandidate=null;if(state.preview){state.preview=null;toast('已返回当前项目，候选尚未采用');}if(kind==='program'){page('brief');return;}state.kind=kind;state.selection={kind,id};const obj=kind==='site'?state.project.site:state.project[kind]?.find(o=>o.id===id);const levelId=kind==='levels'?id:obj?.levelId||state.project.walls.find(w=>w.id===obj?.wallId)?.levelId;if(levelId)state.levelId=levelId;else if(kind==='buildings')state.levelId=state.project.levels.find(l=>l.buildingId===id)?.id||state.levelId;renderModel();}
  function objectsFor(kind){if(kind==='site')return[state.project.site];if(['buildings','levels'].includes(kind))return state.project[kind];if(kind==='openings'){const walls=new Set(state.project.walls.filter(w=>w.levelId===state.levelId).map(w=>w.id));return state.project.openings.filter(o=>walls.has(o.wallId));}return state.project[kind].filter(o=>o.levelId===state.levelId);}
  function renderBimNotice(){
    let notice=$('bim-handoff-notice');
    if(!notice){notice=document.createElement('section');notice.id='bim-handoff-notice';notice.className='storage-warning';notice.setAttribute('aria-label','完整 BIM 模型入口');document.querySelector('.project-storage-bar').after(notice);}
    notice.hidden=!state.project.bim;
    if(state.project.bim){notice.replaceChildren();const text=document.createElement('p');text.textContent='此项目包含 BIM 构件与信息。本页显示和编辑基础建筑；完整结构、机电、材料、工程量和协调交付请进入 BIM 工作台。';const link=document.createElement('a');link.className='button primary';link.textContent='继续编辑同一 BIM 项目';link.href=projectHref('./bim.html',platformProject,{buildingDocumentId:activeDocumentId});notice.append(text,link);}
  }
  function render(){renderBimNotice();state.analysis=analyzeBuildingProject(state.project);$('building-project-name').value=state.project.name;$('revision-label').textContent='版本 '+state.project.revision;$('source-label').textContent=state.project.provenance.kind==='validation-example'?'尺寸验证样例':'项目输入';$('undo-project').disabled=!state.history.length||state.busy;$('nav-issue-count').textContent=state.analysis.summary.errorCount+state.analysis.summary.warningCount;renderModel();renderBrief();renderTypeProfile();renderAlternatives();renderChecks();renderWorkflow();renderDelivery();renderBusy();}
  function renderModel(){const p=viewProject(),level=activeLevel(p),building=activeBuilding(p);$('active-level').innerHTML=state.project.levels.map(l=>`<option value="${escape(l.id)}" ${l.id===state.levelId?'selected':''}>${escape(l.name)} · ${fmt(l.elevation)} m</option>`).join('');document.querySelectorAll('[data-object-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.objectKind===state.kind)));const objects=objectsFor(state.kind);$('object-total').textContent=objects.length+' 项';$('object-list').innerHTML=objects.length?objects.map(o=>{let note=o.id;if(state.kind==='spaces')note=`${kindLabels[o.kind]} · ${fmt(o.width*o.depth)} m²`;if(state.kind==='levels')note=`标高 ${fmt(o.elevation)} m · 层高 ${fmt(o.height)} m`;if(state.kind==='walls')note=`${o.kind==='external'?'外墙':'内墙'} · ${fmt(Math.hypot(o.x2-o.x1,o.y2-o.y1))} m`;if(state.kind==='openings')note=`${o.kind==='door'?'门':'窗'} · ${fmt(o.width)} × ${fmt(o.height)} m`;return `<button class="object-row ${state.selection?.id===o.id?'selected':''}" data-select-kind="${escape(state.kind)}" data-select-id="${escape(o.id)}"><i class="swatch" style="background:${state.kind==='spaces'?SPACE_COLOURS[o.kind]||SPACE_COLOURS.other:'#dce5d8'}"></i><span><strong>${escape(o.name)}</strong><small>${escape(note)}</small></span>${o.locked?'<span class="row-end">锁定</span>':''}</button>`;}).join(''):'<p class="no-data">当前楼层暂无此类对象。</p>';$('add-object').hidden=state.kind==='site';$('add-object').textContent='＋ 添加'+collectionLabels[state.kind];$('add-object').disabled=state.busy||Boolean(inheritedLock(state.kind,{levelId:state.levelId},state.project));
    viewer.setProject(p,{levelId:state.levelId,selection:state.preview?null:state.selection});$('preview-ribbon').hidden=!state.preview&&!state.partitionCandidate;$('preview-ribbon').textContent=state.partitionCandidate?'隔墙联动预览 · 尚未应用':'候选预览 · 尚未采用';$('model-caption').textContent=(state.partitionCandidate?'联动预览 · ':state.preview?'候选 · ':'')+(building?.name||'')+' / '+(level?.name||'');$('model-help').textContent=state.partitionCandidate?'当前项目未变；可在右侧应用联动修改':state.preview?'当前项目尚未改变，返回方案比选可采用':viewer.mode==='3d'?'拖动旋转 · 滚轮缩放 · 0 复位':'点击对象选择 · 拖动平移 · 单位 m';const a=state.partitionCandidate?state.partitionPreview.analysis:state.preview?analyzeBuildingProject(p):state.analysis;const m=a.summary;const metrics=[['几何楼层总面积',m.grossFloorArea,'m²'],['空间净面积',m.netSpaceArea,'m²'],['空间 / 楼层',`${m.spaceCount} / ${m.levelCount}`,''],['未通过项',m.errorCount,'项']];$('model-stats').innerHTML=metrics.map(([n,v,u])=>`<div><span>${n}</span><strong>${typeof v==='number'?fmt(v,1):v}<small>${u}</small></strong></div>`).join('');const spaces=p.spaces.filter(s=>s.levelId===level?.id);$('schedule-summary').textContent=`${spaces.length} 个空间 · 净面积 ${fmt(spaces.reduce((sum,s)=>sum+s.width*s.depth,0))} m²`;$('space-schedule').innerHTML=spaces.map(s=>`<tr data-select-kind="spaces" data-select-id="${escape(s.id)}" class="${!state.preview&&state.selection?.id===s.id?'selected':''}" tabindex="0"><td class="cell-name">${escape(s.name)}<small>${escape(s.id)}</small></td><td>${kindLabels[s.kind]}</td><td>${fmt(s.width)} × ${fmt(s.depth)}</td><td>${fmt(s.width*s.depth)}</td><td>${escape(p.program.find(q=>q.id===s.programId)?.name||'未关联')}</td></tr>`).join('')||'<tr><td colspan="5">本层暂无净空间</td></tr>';renderInspector();renderPartitionEditor();}
  const numberField=(name,label,value,{min,step=.1,disabled=false}={})=>`<label class="field"><span>${label}</span><input name="${name}" type="number" value="${value}" ${min!==undefined?`min="${min}"`:''} step="${step}" ${disabled?'disabled':''} required></label>`;
  const textField=(name,label,value,{disabled=false,max=200}={})=>`<label class="field"><span>${label}</span><input name="${name}" value="${escape(value)}" maxlength="${max}" ${disabled?'disabled':''} required></label>`;
  const selectField=(name,label,value,options,{disabled=false}={})=>`<label class="field"><span>${label}</span><select name="${name}" ${disabled?'disabled':''}>${options.map(([id,title])=>`<option value="${escape(id)}" ${id===value?'selected':''}>${escape(title)}</option>`).join('')}</select></label>`;
  function renderPartitionEditor(){
    const wall=state.selection?.kind==='walls'?selectedObject():null,visible=Boolean(wall?.kind==='internal'&&!state.preview);
    $('partition-editor').hidden=!visible;if(!visible)return;
    const axis=Math.abs(wall.x1-wall.x2)<1e-7?'X':'Y';$('partition-axis').textContent=`正值沿局部 ${axis} 正方向移动，负值沿反方向；墙端点顺序不改变位移方向。`;
    const disabled=state.busy||wall.locked||inheritedLock('walls',wall);$('preview-partition').disabled=disabled;$('partition-offset').disabled=disabled;
    const preview=state.partitionPreview?.wallId===wall.id?state.partitionPreview:null;
    $('apply-partition').hidden=!preview?.canApply;$('apply-partition').disabled=disabled;
    if(!preview){$('partition-preview').innerHTML='<p>先查看两侧净尺寸、接墙及门窗影响，再一次应用。锁定对象、歧义连接或新增几何问题会阻止修改。</p>';return;}
    const changes=preview.changes||[];
    $('partition-preview').innerHTML=(preview.blockers.length?`<p class="partition-blocker"><strong>本次移动暂不可应用</strong></p><ul>${preview.blockers.map(b=>`<li>${escape(b.message)}${b.objectIds?.length?'<br>'+b.objectIds.map(id=>`<button class="object-link" data-locate-id="${escape(id)}">${escape(id)}</button>`).join(''):''}</li>`).join('')}</ul>`:`<p><strong>可同时应用 ${changes.length} 个对象的联动修改</strong></p><p>移动 ${axis} ${fmt(preview.offset,3)} m；两侧空间 ${preview.summary.spaces} 个，受影响墙 ${preview.summary.walls} 段，需调整定位的门窗 ${preview.summary.openings} 个。</p>`)+
      (changes.length?`<ul>${changes.map(change=>`<li><strong>${escape(change.name||change.id)}</strong><br>${escape(collectionLabels[change.collection]||change.collection)} · ${escape(change.id)}${change.collection==='spaces'?`<br><span class="area-change">${fmt(change.areaBefore,3)} → ${fmt(change.areaAfter,3)} m²</span>`:''}</li>`).join('')}</ul>`:'')+
      (preview.analysis?`<p>应用后 ${preview.analysis.summary.errorCount} 项未通过、${preview.analysis.summary.pendingCount} 项待核验。任务书目标和专业待核验状态继续保留。</p>`:'');
  }
  function renderInspector(){if($('object-form').dataset.dirty==='true')return;const o=selectedObject(),kind=state.selection?.kind;if(!o){$('object-form').innerHTML='<p class="no-data">在图面或对象列表中选择一个对象。</p>';$('delete-object').hidden=true;$('selected-checks').innerHTML='';return;}$('inspector-title').textContent=collectionLabels[kind]+'属性';$('selected-object-id').textContent=o.id;const parentLocked=inheritedLock(kind,o),disabled=state.busy||Boolean(o.locked)||parentLocked,fields=[];fields.push(textField('name','名称',o.name,{disabled}));
    if(kind==='site'){fields.push('<div class="field-grid">',numberField('width','场地宽 / m',o.width,{min:2,disabled}),numberField('depth','场地深 / m',o.depth,{min:2,disabled}),numberField('northDegrees','真北偏角 / °',o.northDegrees,{min:0,step:1,disabled}),'</div>','<h3>项目输入退界</h3><div class="field-grid">',...['north','south','east','west'].map(side=>numberField('setback_'+side,{north:'北侧 / m',south:'南侧 / m',east:'东侧 / m',west:'西侧 / m'}[side],o.setbacks[side],{min:0,disabled})),'</div>');}
    if(kind==='buildings'){fields.push('<div class="field-grid">',...['x','y','width','depth'].map(k=>numberField(k,{x:'场地 X / m',y:'场地 Y / m',width:'建筑宽 / m',depth:'建筑深 / m'}[k],o[k],{min:k==='x'||k==='y'?0:2,disabled})),'</div>');}
    if(kind==='levels'){fields.push(selectField('buildingId','所属建筑',o.buildingId,state.project.buildings.map(b=>[b.id,b.name]),{disabled}),'<div class="field-grid">',numberField('elevation','楼面标高 / m',o.elevation,{disabled}),numberField('height','层高 / m',o.height,{min:2,disabled}),numberField('slabThickness','楼板厚 / m',o.slabThickness,{min:.05,step:.01,disabled}),'</div>','<p class="field-note">层高调整不会缩放已有墙；墙顶与楼板关系需要核对。</p>');}
    if(kind==='spaces'){fields.push(selectField('kind','空间用途',o.kind,SPACE_KINDS.map(k=>[k,kindLabels[k]]),{disabled}),selectField('programId','关联需求',o.programId||'',[['','不关联'],...state.project.program.map(q=>[q.id,q.name])],{disabled}),selectField('levelId','所属楼层',o.levelId,state.project.levels.map(l=>[l.id,l.name]),{disabled}),'<div class="field-grid">',...['x','y','width','depth'].map(k=>numberField(k,{x:'局部 X / m',y:'局部 Y / m',width:'空间净宽 / m',depth:'空间净深 / m'}[k],o[k],{min:k==='x'||k==='y'?0:.2,disabled})),'</div>',`<p class="field-note">净面积 ${fmt(o.width*o.depth)} m² · 房间调整后核对相邻墙、门位与交通连接。</p>`);}
    if(kind==='walls'){fields.push(selectField('kind','墙类型',o.kind,[['external','外墙'],['internal','内墙']],{disabled}),selectField('levelId','所属楼层',o.levelId,state.project.levels.map(l=>[l.id,l.name]),{disabled}),'<div class="field-grid">',...['x1','y1','x2','y2','thickness','height'].map(k=>numberField(k,{x1:'起点 X / m',y1:'起点 Y / m',x2:'终点 X / m',y2:'终点 Y / m',thickness:'墙厚 / m',height:'墙高 / m'}[k],o[k],{min:k==='thickness'?.05:0,step:k==='thickness'?.01:.1,disabled})),'</div>','<p class="field-note">当前支持正交墙段；门窗相对墙起点定位。</p>');}
    if(kind==='openings'){const level=state.project.walls.find(w=>w.id===o.wallId)?.levelId;fields.push(selectField('kind','对象类型',o.kind,[['door','门'],['window','窗']],{disabled}),selectField('wallId','宿主墙',o.wallId,state.project.walls.filter(w=>w.levelId===level).map(w=>[w.id,w.name+' · '+w.id]),{disabled}),'<div class="field-grid">',...['offset','width','height','sill'].map(k=>numberField(k,{offset:'距墙起点 / m',width:'洞口宽 / m',height:'洞口高 / m',sill:'洞口底标高 / m'}[k],o[k],{min:0,disabled})),'</div>','<p class="field-note">门底标高须为 0。改变类型时请同时填写正确底标高。</p>');}
    if('locked'in o)fields.push(`<label class="check-label"><input name="locked" type="checkbox" ${o.locked?'checked':''} ${state.busy||parentLocked?'disabled':''}> 锁定此对象</label>`);if(parentLocked)fields.push('<p class="field-help">所属建筑或楼层已锁定，请先在父对象上明确解锁。</p>');fields.push(`<div class="form-actions"><button class="button primary" type="submit" ${state.busy||parentLocked?'disabled':''}>应用修改</button>${['buildings','levels'].includes(kind)?`<button class="button" type="button" data-reconfigure-layout ${disabled?'disabled':''}>应用并重新布局</button>`:''}</div>`);if(['buildings','levels'].includes(kind))fields.push('<p class="field-help">普通应用保留已有构件。重新布局会按空间需求重建未锁定的空间、墙和门窗，适用于调整建筑宽深或层高；失败时保留原项目。</p>');$('object-form').innerHTML=fields.join('');$('delete-object').hidden=kind==='site';$('delete-object').disabled=disabled;$('selected-checks').innerHTML=state.analysis.issues.filter(i=>i.objectIds.includes(o.id)).slice(0,4).map(i=>`<p>${escape(i.message)}</p>`).join('');}
  function renderBrief(){const p=state.project;for(const key of ['use','location','intent'])$('brief-form').elements[key].value=p.brief[key];$('constraint-form').innerHTML=[['maxHeight','建筑高度上限 / m',.1],['maxFloorAreaRatio','几何容积率代理上限',.01],['maxCoverage','几何覆盖率上限 0–1',.01],['minCorridorWidth','交通净宽目标 / m',.1]].map(([k,label,step])=>numberField(k,label,p.constraints[k],{min:0,step,disabled:state.busy})).join('')+'<button class="button span-2" type="submit">保存控制值</button>';$('appearance-fields').innerHTML=Object.entries({wall:'墙面',roof:'楼板 / 屋面',glazing:'玻璃',accent:'强调色'}).map(([k,n])=>`<label><span>${n}</span><input type="color" data-colour="${k}" value="${p.appearance[k]}" aria-label="${n}颜色"><small>${p.appearance[k]}</small></label>`).join('');$('programme-table').innerHTML=p.program.map(q=>`<tr data-program-id="${escape(q.id)}"><td><input data-program-field="name" value="${escape(q.name)}" aria-label="${escape(q.name)}名称" maxlength="120"><select data-program-field="kind" aria-label="${escape(q.name)}用途">${SPACE_KINDS.map(k=>`<option value="${k}" ${q.kind===k?'selected':''}>${kindLabels[k]}</option>`).join('')}</select></td><td><input data-program-field="count" type="number" min="0" step="1" value="${q.count}" aria-label="${escape(q.name)}数量"></td><td><input data-program-field="targetArea" type="number" min="1" step="1" value="${q.targetArea}" aria-label="${escape(q.name)}目标面积"></td><td><input data-program-field="minArea" type="number" min="0.5" step="1" value="${q.minArea}" aria-label="${escape(q.name)}最低面积"></td><td><button class="button danger" data-remove-program="${escape(q.id)}" aria-label="删除${escape(q.name)}需求">删除</button></td></tr>`).join('');const target=p.program.reduce((a,q)=>a+q.targetArea*q.count,0),count=p.program.reduce((a,q)=>a+q.count,0);$('programme-summary').textContent=`需求 ${count} 间 · 目标净面积合计 ${fmt(target)} m² · 当前已布置净空间 ${fmt(state.analysis.summary.netSpaceArea)} m²。交通、楼梯及未关联空间会单独计入模型。`;if(!$('design-brief').value)$('design-brief').value=p.brief.intent;for(const name of ['reference','note'])$('provenance-form').elements[name].value=p.provenance[name];$('provenance-form').elements.geometryReviewed.checked=p.provenance.geometryReviewed;}
  function renderAlternatives(){const m=state.analysis.summary;$('design-context').innerHTML=`<dl><div><dt>建筑</dt><dd>${m.buildingCount}</dd></div><div><dt>楼层</dt><dd>${m.levelCount}</dd></div><div><dt>空间需求</dt><dd>${state.project.program.reduce((s,q)=>s+q.count,0)}</dd></div><div><dt>净空间</dt><dd>${m.spaceCount}</dd></div></dl><div class="context-note">${escape(state.project.brief.use)} · ${escape(state.project.brief.location||'地点待补充')}</div><div class="context-note">${state.project.spaces.filter(s=>s.locked).length} 个锁定空间 · ${state.project.walls.filter(w=>w.locked).length} 段锁定墙 · 当前版本 ${state.project.revision}</div>`;
    if(!state.alternatives.length){$('alternative-list').innerHTML='<div class="empty-state"><h2>准备好任务书后生成三套方案。</h2><p>候选的面积和问题由实际模型计算，不预填合格状态。</p></div>';return;}
    $('alternative-list').innerHTML=state.alternatives.map((a,i)=>{if(!a.project)return `<article class="alternative-card"><div class="alternative-body"><span class="status-badge fail">布局受约束阻止</span><h2>${escape(a.name)}</h2><p>${escape(a.adoptionError||a.blockedReason)}</p><p>当前项目保持原样。请先处理对应约束，再重新生成。</p></div></article>`;const m=a.analysis.summary,current=candidateMatchesProject(state.project,a),good=current&&a.applicable,level=a.project.levels.find(l=>l.id===state.levelId)||a.project.levels[0];let preview='';try{preview=exportBuildingPlanSVG(a.project,level.id);}catch{}const problems=a.analysis.issues.filter(c=>c.status==='fail'||c.status==='warning');return `<article class="alternative-card ${a.id===state.preview?'previewing':''}"><div class="alternative-preview">${preview}<span class="scheme-label">0${i+1} · ${a.source==='model-generated'?'真实模型':'参数化布局'}</span></div><div class="alternative-body"><span class="status-badge ${!a.applicable?'fail':m.errorCount?'pending':''}">${!a.applicable?'设计条件需处理':m.errorCount?'项目要求待协调':'空间目标与几何通过'}</span><h2>${escape(a.name)}</h2><div class="candidate-intent"><strong>${a.source==='model-generated'?'模型设计意向 · 数值和性能表述待复核':'参数化设计意向 · 实际测量见下方'}</strong><p>${escape(a.intent)}</p></div><div class="mini-metrics"><div><span>净空间面积</span><strong>${fmt(m.netSpaceArea,1)} <small>m²</small></strong></div><div><span>交通面积</span><strong>${fmt(m.circulationArea,1)} <small>m²</small></strong></div><div><span>空间 / 门窗</span><strong>${m.spaceCount} / ${m.doorCount+m.windowCount}</strong></div><div><span>问题 / 专业待核验</span><strong>${m.errorCount+m.warningCount} / ${m.pendingCount}</strong></div></div>${renderCandidateDesignQuality(a.project)}${a.adoptionError?`<p class="draw-warning">${escape(a.adoptionError)}</p>`:''}<details><summary>查看校核与设计取舍</summary><p class="candidate-prose-note">设计取舍与未核验说明保留生成来源；其中数值与性能表述需对照实际测量和专业复核。</p><ul>${(a.tradeoffs||[]).map(t=>`<li>${escape(t)}</li>`).join('')}${problems.slice(0,12).map(c=>`<li>${escape(c.message)}</li>`).join('')}${(a.unverified||[]).map(t=>`<li>${escape(t)}</li>`).join('')}</ul><p>专业待核验项目 ${m.pendingCount} 项，详见采用后的校核清单。</p></details>${!current?'<p class="draw-warning">项目起点已变化，请重新生成后采用。</p>':''}<div class="alternative-actions"><button class="button" data-preview-alternative="${escape(a.id)}">预览模型</button><button class="button primary" data-adopt-alternative="${escape(a.id)}" ${!good||state.busy?'disabled':''}>${m.errorCount?'采用为待协调草案':'采用并编辑'}</button></div></div></article>`;}).join('');}
  function renderChecks(){const a=state.analysis,m=a.summary;const summary=[['未通过',m.errorCount,'error'],['需要协调',m.warningCount,''],['专业 / 输入待核验',m.pendingCount,'pending'],['已通过的软件检查',a.checks.filter(c=>c.status==='pass').length,'']];$('check-summary').innerHTML=summary.map(([n,v,c])=>`<div class="${c}"><span>${n}</span><strong>${v}</strong></div>`).join('');const filter=$('check-filter').value,checks=a.checks.filter(c=>filter==='all'||filter==='issues'&&c.status!=='pass'||c.status===filter);$('check-list').innerHTML=checks.map(c=>`<article class="check-row"><span class="status-badge ${c.status==='fail'?'fail':c.status==='pass'?'':c.status==='pending'?'pending':'neutral'}">${statusLabels[c.status]}</span><div class="check-content"><h3>${escape(c.title)}</h3><p>${escape(c.message)}</p><span class="check-origin">${escape(sourceLabels[c.source]||c.source)}</span><div>${c.objectIds.map(id=>`<button class="object-link" data-locate-id="${escape(id)}">${escape(id)}</button>`).join('')}</div></div></article>`).join('')||'<p class="no-data">此筛选条件下没有检查项。</p>';$('manual-issue-list').innerHTML=state.project.issues.map(i=>`<article class="manual-issue ${i.status==='resolved'?'resolved':''}"><strong>${escape(i.title)}</strong><p>${escape(i.note)}</p><span class="status-badge ${i.status==='resolved'?'':'pending'}">${i.status==='resolved'?'已解决':'待协调'}</span> <button class="text-button" data-toggle-issue="${escape(i.id)}">${i.status==='resolved'?'重新打开':'标记已解决'}</button></article>`).join('');}
  function renderTypeProfile(){
    const panel=$('type-profile'),tasks=$('type-workflow'),profile=state.project.designProfile;panel.hidden=tasks.hidden=!profile;if(!profile)return;
    try{const resolved=resolveBuildingProfile(profile),type=getBuildingType(resolved.typeId),brief=buildTypeBrief(resolved),evaluation=evaluateTypeRequirements(resolved,state.project);
      panel.innerHTML=`<span class="eyebrow">TYPE-SPECIFIC BRIEF</span><h2>${escape(type.name||type.label||resolved.typeId)} · 类型任务书</h2><p>类型输入随项目保存并参与 agent 规划。空间需求表可继续编辑；专业任务的完成状态须由实际证据确认。</p><details><summary>查看类型输入与设计要点</summary><pre>${escape(typeof brief==='string'?brief:JSON.stringify(brief,null,2))}</pre></details><a class="text-button" href="./#needs">从建筑谱系启动另一个类型项目</a>`;
      const checks=Array.isArray(evaluation)?evaluation:(evaluation.checks||[]);tasks.innerHTML=`<h2>${escape(type.name||type.label||resolved.typeId)} · 专属要求</h2><p>以下状态来自当前类型输入和空间草案；专项专业判断保持待核验。</p><ul>${checks.map(c=>`<li><strong>${escape(c.title||c.name||c.code||c.id)}</strong> · ${escape(statusLabels[c.status]||c.status||'待核验')}<br>${escape(c.message||c.detail||c.note||'')}</li>`).join('')}</ul>`;
    }catch(error){panel.textContent='类型任务书保留在项目中，但当前目录无法解释：'+error.message;tasks.textContent='请校对类型输入后重新评估专属要求。';}
  }
  function resetDesignContext(){ $('design-brief').value=state.project.brief.intent;$('design-feedback').value=''; }
  function reviewLaunch(){
    if(new URLSearchParams(location.search).get('launch')!=='1')return;
    let raw,preparedRecord=null;try{raw=sessionStorage.getItem(BUILDING_LAUNCH_KEY);if(!raw){showError('未找到待导入草案；当前项目保持原样。');return;}const transfer=parseBuildingLaunch(raw);const details=buildingLaunchDetails(transfer.project);$('launch-title').textContent=transfer.source.label;$('launch-description').textContent=details.description;$('launch-conversion').textContent=details.conversion;$('launch-review').hidden=false;
      $('launch-accept').onclick=()=>attempt(()=>documentOperation(async()=>{
        if(sessionStorage.getItem(BUILDING_LAUNCH_KEY)!==raw)throw new Error('待导入项目已被另一个页面更新，请重新审阅。');
        const transfer=parseBuildingLaunch(raw),previousId=session.record.id;
        await library.backupRaw(serializeBuildingProject(state.project),{reason:'载入类型草案前保留当前项目',source:previousId});
        preparedRecord??=await library.create(transfer.project);
        await useStoredDocument(preparedRecord,{destination:'./building.html?page=brief',beforeNavigate:()=>{
          if(sessionStorage.getItem(BUILDING_LAUNCH_KEY)!==raw)return null;
          sessionStorage.removeItem(BUILDING_LAUNCH_KEY);
          return ()=>{if(sessionStorage.getItem(BUILDING_LAUNCH_KEY)===null)sessionStorage.setItem(BUILDING_LAUNCH_KEY,raw);};
        }});
      }));
      $('launch-dismiss').onclick=()=>{if(sessionStorage.getItem(BUILDING_LAUNCH_KEY)===raw)sessionStorage.removeItem(BUILDING_LAUNCH_KEY);$('launch-review').hidden=true;const url=new URL(location.href);url.searchParams.delete('launch');history.replaceState(null,'',url.pathname+url.search);toast('已保留当前项目');};
    }catch(error){showError('草案导入被阻止：'+error.message+'。当前项目和待导入原始数据已保留。');}
  }
  function renderWorkflow(){const f=evaluateDesignWorkflow(state.project,state.analysis);$('workflow-summary').innerHTML=[['设计任务域',f.summary.stages],['可用能力',f.summary.implemented],['部分覆盖',f.summary.partial],['待开发能力',f.summary.planned]].map(([n,v])=>`<div><span>${n}</span><strong>${v}</strong></div>`).join('');const labels={implemented:'可用能力',partial:'部分覆盖',planned:'待开发'};$('workflow-catalog').innerHTML=f.stages.map((s,i)=>`<details class="workflow-stage" ${i<2?'open':''}><summary><span>${String(i+1).padStart(2,'0')} · ${escape(s.title)}</span><small>${s.implemented} 可用 / ${s.partial} 部分 / ${s.planned} 待开发</small></summary>${s.tasks.map(t=>`<article class="workflow-task"><h3><span>${escape(t.title)}</span><span class="status-badge ${t.implementation==='implemented'?'':t.implementation==='partial'?'pending':'neutral'}">${labels[t.implementation]}</span></h3><dl><dt>输入</dt><dd>${escape(t.input)}</dd><dt>输出</dt><dd>${escape(t.output)}</dd><dt>验收</dt><dd>${escape(t.acceptance)}</dd></dl></article>`).join('')}</details>`).join('');}
  function renderDelivery(){const p=state.project;$('drawing-level').innerHTML=p.levels.map(l=>`<option value="${escape(l.id)}" ${l.id===state.levelId?'selected':''}>${escape(l.name)}</option>`).join('');$('drawing-building').innerHTML=p.buildings.map(b=>`<option value="${escape(b.id)}">${escape(b.name)}</option>`).join('');$('version-list').innerHTML=p.versions.length?[...p.versions].reverse().map(v=>`<div class="version-row"><div><strong>${escape(v.name)}</strong><small>${escape(new Date(v.createdAt).toLocaleString('zh-CN'))} · 来源版本 ${v.sourceRevision}</small></div><button class="button" data-restore-version="${escape(v.id)}">恢复</button></div>`).join(''):'<p class="no-data">保存一个可恢复的设计版本，再继续修改。</p>';$('design-run-list').innerHTML=p.designRuns.length?[...p.designRuns].reverse().map(r=>`<article class="run-row"><strong>${escape(r.brief||r.name||'设计记录')}</strong><small>${r.source==='model-generated'?'真实模型调用':'参数化布局'} · ${escape(r.run?.provider||'本地计算')}${r.run?.model?' / '+escape(r.run.model):''}</small><small>${escape(new Date(r.createdAt||r.run?.completedAt||Date.now()).toLocaleString('zh-CN'))}${r.run?.id?' · '+escape(r.run.id):''}</small></article>`).join(''):'<p class="no-data">完成一轮设计后保存真实来源与本轮任务。</p>';}
  function renderBusy(){for(const id of ['generate-parametric','design-brief','design-feedback','building-project-name','new-project','open-project','add-program'])$(id).disabled=state.busy;$('generate-ai').disabled=state.busy||!state.connection?.configured;$('cancel-design').hidden=!state.busy;document.querySelectorAll('#brief-form input,#brief-form textarea,#brief-form button,#programme-table input,#programme-table select,#programme-table button,#appearance-fields input,#constraint-form input,#constraint-form button').forEach(el=>el.disabled=state.busy);$('undo-project').disabled=state.busy||!state.history.length;document.querySelectorAll('[data-adopt-alternative]').forEach(button=>{const candidate=state.alternatives.find(a=>a.id===button.dataset.adoptAlternative);button.disabled=state.busy||!candidate?.applicable||!candidateMatchesProject(state.project,candidate);});renderPartitionEditor();}
  function inputNumber(value,label){if(value===null||String(value).trim()==='')throw new Error(label+' 不能为空');const n=Number(value);if(!Number.isFinite(n))throw new Error(label+' 必须是有效数字');return n;}
  function objectDraft(){const object=selectedObject(),kind=state.selection?.kind;if(!object)return null;const form=$('object-form'),data=new FormData(form),changes={};const numeric=['x','y','width','depth','elevation','height','slabThickness','x1','y1','x2','y2','thickness','offset','sill','northDegrees'];for(const [name,value] of data){if(name==='locked')continue;if(name.startsWith('setback_')){changes.setbacks={...(changes.setbacks||object.setbacks),[name.slice(8)]:inputNumber(value,name)};}else if(numeric.includes(name))changes[name]=inputNumber(value,name);else changes[name]=name==='programId'&&value===''?null:value;}if('locked'in object&&!form.elements.locked.disabled)changes.locked=form.elements.locked.checked;return {kind,id:object.id,changes};}
  function flushDrafts(){let next=clone(state.project),changed=false,geometry=false;const dirty=id=>$(id).dataset.dirty==='true';
    if($('building-project-name').value!==next.name){next.name=$('building-project-name').value;changed=true;}
    if(dirty('object-form')){const d=objectDraft();if(d){if(d.kind==='site')Object.assign(next.site,d.changes);else next=applyBuildingCommands(next,[{op:'update',collection:d.kind,id:d.id,changes:d.changes}],{expectedKey:buildingProjectKey(next),allowUnlock:true});geometry=true;changed=true;}}
    if(dirty('brief-form')){const f=$('brief-form');next.brief={use:f.elements.use.value,intent:f.elements.intent.value,location:f.elements.location.value};changed=true;}
    if(dirty('constraint-form')){for(const k of Object.keys(next.constraints))next.constraints[k]=inputNumber($('constraint-form').elements[k].value,k);changed=true;}
    if(dirty('provenance-form')){const f=$('provenance-form');next.provenance={...next.provenance,reference:f.elements.reference.value,note:f.elements.note.value,geometryReviewed:f.elements.geometryReviewed.checked};changed=true;}
    if(!changed)return;next=normalizeBuildingProject(next);state.nameDirty=false;for(const id of ['object-form','brief-form','constraint-form','provenance-form'])$(id).dataset.dirty='false';updateProject(next,'已应用当前输入',{geometry});
  }
  function recordDesign(brief,source,run,alternatives){const next=clone(state.project),record={id:uid('design'),brief,source,alternativeIds:alternatives.map(a=>a.id),createdAt:new Date().toISOString()};if(run)record.run=run;next.designRuns=[...next.designRuns,record].slice(-30);state.project=normalizeBuildingProject(next);persist();}
  function cancelDesign(message='已取消等待。已开始的模型推理是否停止由提供方决定。'){state.sequence++;state.abort?.abort();state.abort=null;state.busy=false;$('design-progress').textContent=message;renderBusy();renderInspector();}
  async function refreshConnection(){try{const response=await fetch('/api/building/status',{credentials:'same-origin',cache:'no-store'});if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))throw new Error('当前部署未提供建筑模型服务');const value=await response.json();if(value.configured&&value.kernelVersion!==BUILDING_PROJECT_VERSION)throw new Error('模型执行器版本与本工作台不一致，请刷新或等待服务同步');state.connection=value;$('model-connection').className='status-badge '+(value.configured?'':'pending');$('model-connection').textContent=value.configured?`${value.provider} · ${value.model}`:'模型尚未连接';$('connection-detail').textContent=value.message||(value.configured?'服务端已配置模型；实际设计完成后记录请求来源。':'参数化布局与手工建模仍可使用。');}catch(error){state.connection={configured:false};$('model-connection').className='status-badge pending';$('model-connection').textContent='模型暂不可用';$('connection-detail').textContent=error.message+'。参数化布局与手工建模仍可使用。';}renderBusy();}
  async function generate(source){flushDrafts();if(state.busy)return;showError();const brief=[$('design-brief').value.trim()||state.project.brief.intent,$('design-feedback').value.trim()?'本轮修改意见：'+$('design-feedback').value.trim():''].filter(Boolean).join('\n\n');if(source==='model-generated'&&!brief)throw new Error('请先填写本轮设计指令');const project=clone(state.project),expected=buildingProjectKey(project),sequence=++state.sequence;state.busy=true;state.preview=null;state.partitionPreview=null;state.partitionCandidate=null;renderBusy();renderInspector();$('design-progress').textContent=source==='model-generated'?'设计 agent 正在读取空间任务和控制条件，生成可执行方案…':'正在生成三种实际布局并逐套校核…';try{let payload;if(source==='model-generated'){const controller=new AbortController();state.abort=controller;const timer=setTimeout(()=>controller.abort(),155000);let response;try{response=await fetch('/api/building/generate',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({project:buildingModelSnapshot(project),brief}),signal:controller.signal});}finally{clearTimeout(timer);}if(!response.headers.get('content-type')?.includes('application/json'))throw new Error('模型服务没有返回有效 JSON');payload=await response.json();if(!response.ok)throw new Error(payload.error?.message||'模型请求失败（'+response.status+'）');}else{await new Promise(resolve=>requestAnimationFrame(resolve));payload={alternatives:generateBuildingAlternatives(project)};}
      if(sequence!==state.sequence)return;if(buildingProjectKey(state.project)!==expected)throw new Error('生成期间项目已变化，本轮响应未写入项目，请按当前输入重新生成');const alternatives=inspectBuildingAlternatives(project,payload);state.alternatives=alternatives;recordDesign(brief,source,payload.run,alternatives);$('design-progress').textContent=`已完成三套${source==='model-generated'?'真实模型':'参数化'}方案与实际校核。${alternatives.filter(a=>a.applicable).length} 套可采用；专业待核验事项会保留。`;state.preview=null;render();
    }catch(error){if(sequence!==state.sequence)return;showError(error.name==='AbortError'?'模型请求已取消或等待超时；当前项目保持原样。':error.message);$('design-progress').textContent='本轮未完成，当前项目保持原样。';}finally{if(sequence===state.sequence){state.busy=false;state.abort=null;renderBusy();renderInspector();renderAlternatives();}}}
  async function applyEnvelopeAndRelayout(){
    if(state.busy)throw new Error('请先等待或取消本轮模型请求');
    const originalKey=buildingProjectKey(state.project),draft=objectDraft();if(!draft||!['buildings','levels'].includes(draft.kind))throw new Error('请选择建筑或楼层对象');
    const original=selectedObject(),changes={...draft.changes};
    if('locked'in changes&&changes.locked!==original.locked)throw new Error('请先使用普通应用修改锁定状态，再调整包络并重新布局');delete changes.locked;
    if('buildingId'in changes){if(changes.buildingId!==original.buildingId)throw new Error('重新布局不能同时更换所属建筑，请先完成楼层归属调整');delete changes.buildingId;}
    const base=clone(state.project);
    if($('brief-form').dataset.dirty==='true'){const f=$('brief-form');base.brief={use:f.elements.use.value,intent:f.elements.intent.value,location:f.elements.location.value};}
    if($('constraint-form').dataset.dirty==='true')for(const key of Object.keys(base.constraints))base.constraints[key]=inputNumber($('constraint-form').elements[key].value,key);
    if($('provenance-form').dataset.dirty==='true'){const f=$('provenance-form');base.provenance={...base.provenance,reference:f.elements.reference.value,note:f.elements.note.value,geometryReviewed:f.elements.geometryReviewed.checked};}
    const checked=normalizeBuildingProject(base),{reconfigureBuildingLayout}=await import('./core/building-project.js');
    if(typeof reconfigureBuildingLayout!=='function')throw new Error('本轮建筑重排接口尚未就绪，请稍后刷新');
    if(buildingProjectKey(state.project)!==originalKey)throw new Error('包络重排期间项目已变化，请重新应用当前输入');
    const next=reconfigureBuildingLayout(checked,{[draft.kind==='buildings'?'buildingUpdates':'levelUpdates']:[{id:draft.id,changes}],expectedKey:buildingProjectKey(checked)});
    for(const id of ['object-form','brief-form','constraint-form','provenance-form'])$(id).dataset.dirty='false';
    updateProject(next,'已应用包络调整并按空间需求重新布局；请查看校核清单');
  }
  function addObject(){flushDrafts();const kind=state.kind,p=state.project,l=activeLevel(),b=activeBuilding();if(kind==='site')return;const inherited=inheritedLock(kind,{levelId:l.id});if(inherited)throw new Error('所属建筑或楼层已锁定，请先明确解锁');let value,list=[];
    if(kind==='spaces'){let position=null;const w=Math.min(3,b.width-1),d=Math.min(3,b.depth-1),spaces=p.spaces.filter(s=>s.levelId===l.id);for(let y=.3;y+d<b.depth-.1&&!position;y+=.5)for(let x=.3;x+w<b.width-.1&&!position;x+=.5)if(!spaces.some(s=>Math.min(x+w,s.x+s.width)-Math.max(x,s.x)>1e-8&&Math.min(y+d,s.y+s.depth)-Math.max(y,s.y)>1e-8))position={x,y};value={id:uid('space'),levelId:l.id,programId:null,name:'新增空间',kind:'other',x:position?.x??.3,y:position?.y??.3,width:w,depth:d,locked:false};list=[{op:'add',collection:kind,id:value.id,value}];}
    if(kind==='walls'){value={id:uid('wall'),levelId:l.id,name:'新增内墙',x1:.3,y1:Math.round(b.depth/2*100)/100,x2:Math.min(4.3,b.width-.3),y2:Math.round(b.depth/2*100)/100,thickness:.15,height:l.height-l.slabThickness,kind:'internal',locked:false};list=[{op:'add',collection:kind,id:value.id,value}];}
    if(kind==='openings'){const walls=p.walls.filter(w=>w.levelId===l.id&&!w.locked);let chosen;for(const wall of walls){const length=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1);const existing=p.openings.filter(o=>o.wallId===wall.id).sort((a,b)=>a.offset-b.offset);let offset=.3;for(const o of existing){if(offset+1<=o.offset-.1)break;offset=Math.max(offset,o.offset+o.width+.1);}if(offset+1<length-.1&&wall.height>=2.2){chosen={wall,offset};break;}}if(!chosen)throw new Error('当前楼层没有可容纳新洞口的未锁定墙段，请先调整墙或已有门窗');value={id:uid('opening'),wallId:chosen.wall.id,name:'新增窗',kind:'window',offset:chosen.offset,width:1,height:1.2,sill:.9,locked:false};list=[{op:'add',collection:kind,id:value.id,value}];}
    if(kind==='levels'){if(b.locked)throw new Error('建筑已锁定');const top=Math.max(...p.levels.filter(v=>v.buildingId===b.id).map(v=>v.elevation+v.height));value={id:uid('level'),buildingId:b.id,name:`${p.levels.filter(v=>v.buildingId===b.id).length+1} 层`,elevation:top,height:l.height,slabThickness:l.slabThickness,locked:false};list=[{op:'add',collection:'levels',id:value.id,value}];const remap=new Map();for(const collection of ['spaces','walls'])for(const object of p[collection].filter(v=>v.levelId===l.id)){const copy={...clone(object),id:uid(collection==='spaces'?'space':'wall'),levelId:value.id,locked:false};remap.set(object.id,copy.id);list.push({op:'add',collection,id:copy.id,value:copy});}for(const o of p.openings.filter(o=>remap.has(o.wallId))){const copy={...clone(o),id:uid('opening'),wallId:remap.get(o.wallId),locked:false};list.push({op:'add',collection:'openings',id:copy.id,value:copy});}}
    if(kind==='buildings'){let position=null,w=Math.min(12,p.site.width-p.site.setbacks.west-p.site.setbacks.east),d=Math.min(10,p.site.depth-p.site.setbacks.south-p.site.setbacks.north);for(let y=p.site.setbacks.south;y+d<=p.site.depth-p.site.setbacks.north&&!position;y+=1)for(let x=p.site.setbacks.west;x+w<=p.site.width-p.site.setbacks.east&&!position;x+=1)if(!p.buildings.some(a=>Math.min(x+w,a.x+a.width)-Math.max(x,a.x)>-.5&&Math.min(y+d,a.y+a.depth)-Math.max(y,a.y)>-.5))position={x,y};if(!position)throw new Error('当前场地没有足够空间放置默认新建筑，请先调整场地或已有体量');value={id:uid('building'),name:'新增建筑',...position,width:w,depth:d,locked:false};const level={id:uid('level'),buildingId:value.id,name:'首层',elevation:0,height:3.6,slabThickness:.2,locked:false};list=[{op:'add',collection:'buildings',id:value.id,value},{op:'add',collection:'levels',id:level.id,value:level}];}
    if(!value)return;commands(list,'已新增'+collectionLabels[kind]+'，请检查定位与相关问题');state.selection={kind,id:value.id};if(kind==='levels')state.levelId=value.id;renderModel();}
  function removeObject(){flushDrafts();const {kind,id}=state.selection||{},o=selectedObject();if(!o||kind==='site')return;if(o.locked||inheritedLock(kind,o))throw new Error('对象或其父对象已锁定');const ids=new Set([id]);if(kind==='buildings')for(const l of state.project.levels.filter(l=>l.buildingId===id))ids.add(l.id);if(['buildings','levels'].includes(kind))for(const c of ['spaces','walls'])for(const item of state.project[c].filter(v=>ids.has(v.levelId)))ids.add(item.id);for(const opening of state.project.openings.filter(v=>ids.has(v.wallId)))ids.add(opening.id);const list=[];for(const c of ['openings','spaces','walls','levels','buildings'])for(const item of state.project[c].filter(v=>ids.has(v.id)))list.push({op:'remove',collection:c,id:item.id});commands(list,'已删除对象及其所属构件；可撤销恢复');}
  async function exportDelivery(){flushDrafts();const project=clone(state.project),analysis=analyzeBuildingProject(project);$('delivery-status').textContent='正在生成实际模型、图纸、校核记录与文件清单…';const result=await createBuildingDelivery(project,{drawingOptions:drawingOptions()});download(safeName(project.name)+'-协调草案.zip',result.bytes||result.zip,'application/zip');$('delivery-status').textContent=`已生成版本 ${project.revision} 的协调草案。${analysis.summary.errorCount} 项未通过、${analysis.summary.pendingCount} 项待核验均随包保留。`;toast('已下载协调草案包');}
  const captureDrafts=()=>['object-form','brief-form','constraint-form','provenance-form'].flatMap(id=>{const f=$(id);return f.dataset.dirty==='true'?[{id,values:[...f.elements].filter(e=>e.name).map(e=>({name:e.name,value:e.value,checked:e.checked}))}]:[];});
  const restoreDrafts=drafts=>{for(const d of drafts){const f=$(d.id);for(const v of d.values){const el=f.elements[v.name];if(el){el.value=v.value;if(el.type==='checkbox')el.checked=v.checked;}}f.dataset.dirty='true';}};
  function scheduleFormDraft(){draftGeneration++;clearTimeout(draftTimer);draftTimer=setTimeout(()=>writeFormDraft().catch(error=>{showError('输入草稿尚未保存：'+error.message+'。请保留页面或下载原始输入。');}),400);}
  async function writeFormDraft(){
    clearTimeout(draftTimer);if(!library||!session?.record)return;
    const documentId=session.record.id,generation=draftGeneration;
    // Capture immediately; a later document switch must not change the queued draft's identity.
    const forms=captureDrafts();const value={baseRevision:session.record.revision,forms,projectName:$('building-project-name').value,designBrief:$('design-brief').value,designFeedback:$('design-feedback').value,selection:state.selection?clone(state.selection):undefined,levelId:state.levelId};
    if(!value.selection)delete value.selection;if(!value.levelId)delete value.levelId;
    const empty=!forms.length&&value.projectName===state.project.name&&value.designBrief===state.project.brief.intent&&!value.designFeedback;
    const oldDraft=staleFormDraft?.documentId===documentId?staleFormDraft:null;
    const work=async()=>{if(oldDraft){if(empty)return;await archiveFormDraft(oldDraft);}return empty?library.deleteDraft(documentId,tabId):library.saveDraft(documentId,tabId,value);};
    // The draft queue is independent of model transactions and preserves input ordering.
    draftWrite=draftWrite.catch(()=>{}).then(work);await draftWrite;draftPersistedGeneration=Math.max(draftPersistedGeneration,generation);
  }
  async function archiveFormDraft(draft){
    if(archivedFormDrafts.has(draft))return;
    await library.backupRaw(JSON.stringify(draft,null,2)+'\n',{reason:'保留旧修订未应用输入',source:draft.documentId});archivedFormDrafts.add(draft);
  }
  function fillFormDraft(draft){
    if(draft.levelId&&state.project.levels.some(l=>l.id===draft.levelId))state.levelId=draft.levelId;
    if(draft.selection){const found=locate(draft.selection.id);if(!found||found.kind!==draft.selection.kind)throw new Error('输入草稿的目标对象已不存在，原始输入仍可下载。');state.selection=draft.selection;state.kind=draft.selection.kind;}
    render();restoreDrafts(draft.forms);if(draft.projectName!==undefined){$('building-project-name').value=draft.projectName;state.nameDirty=draft.projectName!==state.project.name;}if(draft.designBrief!==undefined)$('design-brief').value=draft.designBrief;if(draft.designFeedback!==undefined)$('design-feedback').value=draft.designFeedback;
    if(draft.forms.length)$('autosave-status').textContent='已恢复输入草稿 · 待应用';
  }
  async function restoreFormDraft(){
    if(!library||!session?.record)return;const documentId=session.record.id,generation=draftGeneration,draft=await library.getDraft(documentId,tabId);
    if(!draft||session.record.id!==documentId)return;
    const newerInput=draftGeneration!==generation;
    if(!newerInput&&draft.baseRevision===session.record.revision){try{fillFormDraft(draft);return;}catch(error){$('form-draft-message').textContent=error.message;}}
    staleFormDraft=draft;$('form-draft-note').hidden=false;$('form-draft-recover').hidden=false;$('form-draft-message').textContent=`存在基于本机修订 ${draft.baseRevision} 的未应用输入。当前为修订 ${session.record.revision}，输入不会直接覆盖当前模型。可从原修订恢复独立副本，或下载原文。`;
    if(newerInput){$('form-draft-message').textContent='已保留你刚输入的内容。读取到的旧草稿可下载或在独立副本中恢复。';draftWrite=draftWrite.catch(()=>{}).then(()=>archiveFormDraft(draft));await draftWrite;}
  }
  $('form-draft-download').onclick=()=>{const draft=staleFormDraft||{documentId:session?.record?.id,baseRevision:session?.record?.revision,forms:captureDrafts(),projectName:$('building-project-name').value,selection:state.selection,levelId:state.levelId,designBrief:$('design-brief').value,designFeedback:$('design-feedback').value};download('建筑项目-未应用输入.json',JSON.stringify(draft,null,2)+'\n','application/json');};
  $('form-draft-recover').onclick=()=>attempt(()=>documentOperation(async()=>{
    const draft=staleFormDraft;if(!draft)throw new Error('尚无待恢复的旧修订输入。');const original=await library.getRevision(draft.documentId,draft.baseRevision);if(!original)throw new Error('输入对应的原修订不存在，请下载原始输入。');
    const project=original.project;project.name=project.name.slice(0,105)+' · 输入恢复';const record=await library.create(project);const {documentId,tabId:sourceTab,updatedAt,...input}=draft;await library.saveDraft(record.id,tabId,{...input,baseRevision:record.revision});await useStoredDocument(record);
  }));
  const unregisterNavigation=registerProjectNavigationGuard(async()=>{
    if(state.documentBusy&&!navigatingRecord)throw new Error('正在处理建筑项目文件，请等待完成后切换。');
    if(state.busy)throw new Error('设计请求仍在进行，请先等待或取消，再切换项目。');
    if(!session||state.persistenceBlocked)throw new Error('当前建筑输入尚未安全保存，请先下载文件。');
    await session.flush();if(session.record.id===activeDocumentId)await writeFormDraft();
  });
  for(const id of ['design-brief','design-feedback'])$(id).addEventListener('input',scheduleFormDraft);
  window.addEventListener('beforeunload',event=>{if(!session||state.persistenceBlocked||session.status.dirty||draftGeneration>draftPersistedGeneration){event.preventDefault();event.returnValue='';}});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')writeFormDraft().catch(()=>{});});
  window.addEventListener('focus',()=>session?.inspectExternalChange().catch(error=>showError(error.message)));
  // Keep unsaved form input visible through unrelated renders; explicit commands flush atomically.
  const fullRender=render;render=()=>{const drafts=captureDrafts(),draftName=state.nameDirty?$('building-project-name').value:null;fullRender();restoreDrafts(drafts);if(draftName!==null)$('building-project-name').value=draftName;};
  document.addEventListener('click',event=>{const button=event.target.closest('button');if(!button)return;if(button.hasAttribute('data-reconfigure-layout')){attempt(applyEnvelopeAndRelayout);return;}if(button.dataset.page){attempt(()=>{flushDrafts();page(button.dataset.page);});return;}if(button.dataset.selectId){attempt(()=>{flushDrafts();select(button.dataset.selectKind,button.dataset.selectId);});return;}if(button.dataset.objectKind){attempt(()=>{flushDrafts();state.partitionPreview=null;state.partitionCandidate=null;state.kind=button.dataset.objectKind;const list=objectsFor(state.kind);state.selection=list[0]?{kind:state.kind,id:list[0].id}:null;renderModel();});return;}if(button.dataset.view){viewer.setMode(button.dataset.view);document.querySelectorAll('[data-view]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.view===button.dataset.view)));renderModel();return;}if(button.dataset.locateId){attempt(()=>{flushDrafts();const target=locate(button.dataset.locateId);if(!target){toast('对象已不存在');return;}select(target.kind,target.id);page(target.kind==='program'?'brief':'model');});return;}if(button.dataset.previewAlternative){attempt(()=>{flushDrafts();const a=state.alternatives.find(a=>a.id===button.dataset.previewAlternative);if(!a)return;state.partitionPreview=null;state.partitionCandidate=null;state.preview=a.id;page('model');renderModel();});return;}if(button.dataset.adoptAlternative){attempt(()=>{if(state.busy)throw new Error('正在生成新方案，请先取消本轮或等待完成');flushDrafts();const a=state.alternatives.find(a=>a.id===button.dataset.adoptAlternative);if(!a)return;const next=applyBuildingAlternative(state.project,a);updateProject(next,'已采用 '+a.name+'，可继续编辑');page('model');});return;}if(button.dataset.restoreVersion){attempt(()=>{flushDrafts();updateProject(restoreBuildingVersion(state.project,button.dataset.restoreVersion),'已恢复设计版本');page('model');});return;}if(button.dataset.removeProgram){attempt(()=>{flushDrafts();const id=button.dataset.removeProgram,updates=state.project.spaces.filter(s=>s.programId===id).map(s=>({op:'update',collection:'spaces',id:s.id,changes:{programId:null}}));commands([...updates,{op:'remove',collection:'program',id}],'已删除需求并解除关联');});return;}if(button.dataset.toggleIssue){attempt(()=>{flushDrafts();const issue=state.project.issues.find(i=>i.id===button.dataset.toggleIssue);commands([{op:'update',collection:'issues',id:issue.id,changes:{status:issue.status==='resolved'?'open':'resolved'}}],'已更新协调问题');});}});
  $('space-schedule').addEventListener('click',event=>{const row=event.target.closest('[data-select-id]');if(row)attempt(()=>{flushDrafts();select(row.dataset.selectKind,row.dataset.selectId);});});$('space-schedule').addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.target.click();}});
  for(const id of ['object-form','brief-form','constraint-form','provenance-form']){$(id).addEventListener('input',()=>{$(id).dataset.dirty='true';$('autosave-status').textContent='输入待应用';scheduleFormDraft();});$(id).addEventListener('change',()=>{$(id).dataset.dirty='true';scheduleFormDraft();});$(id).addEventListener('submit',event=>{event.preventDefault();attempt(flushDrafts);});}
  $('building-project-name').addEventListener('input',()=>{state.nameDirty=true;scheduleFormDraft();});$('building-project-name').addEventListener('change',()=>attempt(flushDrafts));
  $('active-level').addEventListener('change',()=>attempt(()=>{const value=$('active-level').value;flushDrafts();state.levelId=value;state.preview=null;state.partitionPreview=null;state.partitionCandidate=null;const list=objectsFor(state.kind);state.selection=list[0]?{kind:state.kind,id:list[0].id}:null;renderModel();renderDelivery();}));
  $('cutaway-view').addEventListener('change',()=>{viewer.cutaway=$('cutaway-view').checked;if(viewer.cutaway&&viewer.mode!=='3d'){viewer.setMode('3d');document.querySelectorAll('[data-view]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.view==='3d')));}viewer.draw();});$('show-labels').addEventListener('change',()=>{viewer.labels=$('show-labels').checked;viewer.draw();});$('reset-view').onclick=()=>viewer.reset();
  $('add-object').onclick=()=>attempt(addObject);$('delete-object').onclick=()=>attempt(removeObject);
  $('open-library').onclick=()=>attempt(()=>{flushDrafts();page('library');refreshCloudLibrary();});
  $('refresh-library').onclick=()=>attempt(async()=>{await refreshLibrary();await refreshCloudLibrary();});
  $('duplicate-project').onclick=()=>attempt(()=>documentOperation(async()=>{
    const project=clone(state.project);project.name=project.name.slice(0,110)+' · 副本';
    await useStoredDocument(await library.create(project));toast('已保存独立项目副本');
  }));
  $('save-cloud').onclick=()=>attempt(()=>saveCloud());$('cloud-save-copy').onclick=()=>attempt(()=>saveCloud({asCopy:true}));
  $('storage-fork').onclick=()=>attempt(()=>documentOperation(async()=>{
    const project=clone(state.project);project.name=project.name.slice(0,105)+' · 恢复副本';
    await useStoredDocument(await session.fork(project));toast('当前输入已另存为独立副本，另一份存档保持原样');
  },{allowConflict:true}));
  $('storage-reload').onclick=()=>attempt(()=>documentOperation(async()=>{await useStoredDocument(await session.loadLatest(state.project));toast('已备份当前输入并载入最新存档');},{allowConflict:true}));
  $('storage-retry').onclick=()=>attempt(async()=>{flushDrafts();await session.retry();toast('本机项目保存已完成');});
  $('storage-export').onclick=()=>$('save-project').click();
  $('page-library').addEventListener('click',event=>{
    const button=event.target.closest('button');if(!button)return;
    if(button.dataset.openDocument)attempt(()=>documentOperation(async()=>{const record=await library.get(button.dataset.openDocument);if(!record)throw new Error('项目不存在');await useStoredDocument(record);page('model');toast('已打开项目');}));
    if(button.dataset.localHistory)attempt(async()=>{state.historyDocumentId=button.dataset.localHistory;await refreshLibrary();});
    if(button.dataset.recoverDocumentId)attempt(()=>documentOperation(async()=>{const old=await library.getRevision(button.dataset.recoverDocumentId,Number(button.dataset.recoverDocumentRevision));if(!old)throw new Error('此历史版本不存在');await useStoredDocument(await library.create(old.project));page('model');toast('已从历史修订打开独立恢复副本');}));
    if(button.dataset.exportDocument)attempt(async()=>{if(button.dataset.exportDocument===session.record?.id){flushDrafts();await session.flush();}const record=await library.get(button.dataset.exportDocument);if(!record)throw new Error('项目不存在');download(safeName(record.name)+'.tensorarchitect-building.json',serializeBuildingProject(record.project),'application/json');});
    if(button.dataset.restoreDocumentRevision)attempt(()=>documentOperation(async()=>{const previous=serializeBuildingProject(state.project),record=await library.restore(session.record.id,Number(button.dataset.restoreDocumentRevision),{expectedRevision:session.record.revision});await useStoredDocument(record);state.history=[previous];render();toast('已恢复为新的本机修订，恢复前的版本仍保留');}));
    if(button.dataset.exportBackup)attempt(async()=>{const backup=await library.getBackup(button.dataset.exportBackup);if(!backup)throw new Error('原始备份不存在');download('原始备份-'+backup.id+'.json',backup.raw,'application/json');});
    if(button.dataset.openCloud)attempt(()=>openCloudDocument(button.dataset.openCloud));
    if(button.dataset.cloudHistory)attempt(()=>showCloudHistory(button.dataset.cloudHistory));
    if(button.dataset.cloudRevision)attempt(()=>openCloudDocument(button.dataset.cloudId,Number(button.dataset.cloudRevision)));
  });
  $('preview-partition').onclick=()=>attempt(()=>{
    const wallId=state.selection?.kind==='walls'?state.selection.id:null,offset=inputNumber($('partition-offset').value,'隔墙位移');flushDrafts();
    const preview=previewPartitionMove(state.project,{wallId,offset});state.partitionPreview=preview;state.partitionCandidate=preview.canApply?applyPartitionMove(state.project,preview):null;state.preview=null;renderModel();
  });
  $('apply-partition').onclick=()=>attempt(()=>{const preview=state.partitionPreview;flushDrafts();const next=applyPartitionMove(state.project,preview);updateProject(next,'已应用隔墙与邻接空间联动，可一次撤销');});
  $('partition-offset').oninput=()=>{state.partitionPreview=null;state.partitionCandidate=null;renderModel();};
  $('undo-project').onclick=()=>attempt(()=>{flushDrafts();if(!state.history.length)return;cancelDesign('已撤销；请按当前设计起点生成新方案。');const previous=parseBuildingProject(state.history.pop());clearDrafts();updateProject(previous,'已撤销上一步',{history:false});resetDesignContext();});
  $('new-project').onclick=()=>attempt(()=>documentOperation(async()=>{await useStoredDocument(await library.create(createBuildingProject()));page('model');toast('已新建独立样例项目，原项目仍保留在项目库');}));
  $('open-project').onclick=()=>$('building-project-file').click();
  $('building-project-file').onchange=event=>attempt(async()=>{
    const file=event.target.files?.[0];if(!file)return;
    try{
      if(file.size>BUILDING_PROJECT_MAX_BYTES)throw new Error('项目文件超过 32 MiB 上限。当前项目保持原样，请保留原始文件。');
      const raw=await file.text();let next;
      try{next=parseProjectFileForBuilding(raw);}catch(error){if(library)await library.backupRaw(raw,{reason:'导入未成功：'+file.name.slice(0,180),source:'file-import'});throw error;}
      await documentOperation(async()=>{await library.backupRaw(raw,{reason:'导入项目原文：'+file.name.slice(0,180),source:'file-import'});await useStoredDocument(await library.create(next));page('model');toast('已打开为独立项目，原项目及原始文件均已保留');});
    }finally{event.target.value='';}
  });
  $('save-project').onclick=()=>attempt(()=>{
    let inputError=null;try{flushDrafts();}catch(error){inputError=error;}
    download(safeName(state.project.name)+'.tensorarchitect-building.json',serializeBuildingProject(state.project),'application/json');
    if(inputError){$('form-draft-note').hidden=false;$('form-draft-message').textContent='已下载当前有效模型。尚未应用的输入不符合模型格式：'+inputError.message+'。请下载原始输入或继续修正后应用。';$('form-draft-recover').hidden=!staleFormDraft;toast('已下载当前有效模型；未应用输入可另行下载');}
    else toast('已生成可恢复的项目文件下载');
  });document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();$('save-project').click();}});
  $('download-recovery').onclick=()=>download('TensorArchitect-原始恢复文件.json',state.recoveryText||'','application/json');
  $('brief-to-design').onclick=()=>attempt(()=>{flushDrafts();$('design-brief').value=state.project.brief.intent;page('alternatives');});
  $('programme-table').addEventListener('change',event=>attempt(()=>{const input=event.target.closest('[data-program-field]'),row=input?.closest('[data-program-id]');if(!row)return;const field=input.dataset.programField,value=['count','targetArea','minArea'].includes(field)?inputNumber(input.value,field):input.value;flushDrafts();commands([{op:'update',collection:'program',id:row.dataset.programId,changes:{[field]:value}}],'已更新空间需求');}));
  $('add-program').onclick=()=>attempt(()=>{flushDrafts();const value={id:uid('program'),name:'新增需求',kind:'office',count:1,targetArea:24,minArea:16};commands([{op:'add',collection:'program',id:value.id,value}],'已新增空间需求');});
  $('appearance-fields').addEventListener('change',event=>attempt(()=>{const key=event.target.dataset.colour;if(!key)return;const value=event.target.value;flushDrafts();metadata(p=>p.appearance[key]=value,'已更新外观意向');}));
  $('generate-parametric').onclick=()=>attempt(()=>generate('deterministic-layout'));$('generate-ai').onclick=()=>attempt(()=>generate('model-generated'));$('cancel-design').onclick=()=>cancelDesign();$('check-model-connection').onclick=()=>refreshConnection();
  $('recheck-project').onclick=()=>attempt(()=>{flushDrafts();state.analysis=analyzeBuildingProject(state.project);renderChecks();renderWorkflow();toast('已按当前项目重新校核');});$('check-filter').onchange=renderChecks;
  $('issue-form').onsubmit=event=>{event.preventDefault();attempt(()=>{flushDrafts();const form=$('issue-form'),ids=form.elements.objectIds.value.split(/[,，\s]+/).map(v=>v.trim()).filter(Boolean);for(const id of ids)if(!locate(id))throw new Error('关联对象不存在：'+id);const value={id:uid('issue'),title:form.elements.title.value,discipline:'architecture',status:'open',note:form.elements.message.value,objectIds:ids};commands([{op:'add',collection:'issues',id:value.id,value}],'已记录协调问题');form.reset();});};
  $('save-version').onclick=()=>attempt(async()=>{flushDrafts();const name=$('version-name').value.trim()||'设计版本 '+state.project.revision;updateProject(saveBuildingVersion(state.project,name),'已添加命名版本，正在保存',{geometry:false,keepRevision:true});$('version-name').value='';if(!session)throw new Error('命名版本尚未持久保存，请下载当前项目文件。');await session.flush();toast('命名版本已写入本机项目库');});
  $('top-delivery').onclick=()=>attempt(exportDelivery);$('export-delivery').onclick=()=>attempt(exportDelivery);
  const drawingOptions=()=>({cutHeight:inputNumber($('drawing-cut-height').value,'平面切高'),preferredScale:inputNumber($('drawing-scale').value,'图纸比例')});
  $('export-drawing-book').onclick=()=>attempt(()=>{flushDrafts();const set=createBuildingDrawingSet(state.project,drawingOptions());download(safeName(state.project.name)+'-A3图册.html',set.html,'text/html;charset=utf-8');$('delivery-status').textContent=`已生成 ${set.sheets.length} 页 A3 图册，实际比例逐页标注。打印使用 A3、100% 实际尺寸。`;});
  $('export-dxf-site').onclick=()=>attempt(()=>{flushDrafts();download('总图.dxf',exportBuildingDXF(state.project,{kind:'site',...drawingOptions()}),'application/dxf');});
  $('export-dxf-plan').onclick=()=>attempt(()=>{const levelId=$('drawing-level').value;flushDrafts();download('平面-'+levelId+'.dxf',exportBuildingDXF(state.project,{kind:'plan',levelId,...drawingOptions()}),'application/dxf');});
  $('export-dxf-elevation').onclick=()=>attempt(()=>{const buildingId=$('drawing-building').value,side=$('drawing-side').value;flushDrafts();download('立面-'+side+'.dxf',exportBuildingDXF(state.project,{kind:'elevation',buildingId,side,...drawingOptions()}),'application/dxf');});
  $('export-dxf-section').onclick=()=>attempt(()=>{const options={kind:'section',buildingId:$('drawing-building').value,axis:$('section-axis').value,position:inputNumber($('section-position').value,'剖切位置'),...drawingOptions()};flushDrafts();download('剖面-'+options.axis+'.dxf',exportBuildingDXF(state.project,options),'application/dxf');});
  $('export-plan').onclick=()=>attempt(()=>{const levelId=$('drawing-level').value;flushDrafts();download('平面-'+levelId+'.svg',exportBuildingDrawingSVG(state.project,{kind:'plan',levelId,...drawingOptions()}),'image/svg+xml');});
  $('export-elevation').onclick=()=>attempt(()=>{const side=$('drawing-side').value,buildingId=$('drawing-building').value;flushDrafts();download('立面-'+side+'.svg',exportBuildingDrawingSVG(state.project,{kind:'elevation',buildingId,side,...drawingOptions()}),'image/svg+xml');});
  $('export-section').onclick=()=>attempt(()=>{const options={buildingId:$('drawing-building').value,axis:$('section-axis').value,position:inputNumber($('section-position').value,'剖切位置')};flushDrafts();download('剖面.svg',exportBuildingDrawingSVG(state.project,{kind:'section',...options,...drawingOptions()}),'image/svg+xml');});
  $('export-ifc').onclick=()=>attempt(()=>{flushDrafts();download(safeName(state.project.name)+'.ifc',exportBuildingIFC(state.project),'application/x-step');});$('export-obj').onclick=()=>attempt(()=>{flushDrafts();download(safeName(state.project.name)+'.obj',exportBuildingOBJ(state.project),'text/plain');});
  $('export-space-csv').onclick=()=>attempt(()=>{flushDrafts();download('空间明细.csv',exportBuildingSpacesCSV(state.project),'text/csv;charset=utf-8');});$('export-opening-csv').onclick=()=>attempt(()=>{flushDrafts();download('门窗明细.csv',exportBuildingOpeningsCSV(state.project),'text/csv;charset=utf-8');});$('export-analysis').onclick=()=>attempt(()=>{flushDrafts();download('建筑校核记录.json',JSON.stringify(analyzeBuildingProject(state.project),null,2)+'\n','application/json');});
  $('facade-extract-form').onsubmit=event=>{event.preventDefault();attempt(async()=>{const form=$('facade-extract-form'),buildingId=$('drawing-building').value,side=$('drawing-side').value;const date=form.elements.date.value.split('-').map(Number);if(date.length!==3||date.some(n=>!Number.isInteger(n)))throw new Error('请填写有效的设计日');const location={latitude:inputNumber(form.elements.latitude.value,'纬度'),longitude:inputNumber(form.elements.longitude.value,'经度'),timezone:inputNumber(form.elements.timezone.value,'时区')};const scenario={year:date[0],month:date[1],day:date[2]};for(const k of ['startHour','endHour','stepMinutes','dni'])scenario[k]=inputNumber(form.elements[k].value,k);const glassSHGC=inputNumber(form.elements.glassSHGC.value,'玻璃 SHGC');flushDrafts();const project=clone(state.project);const [{createFacadeFromBuilding},{serializeFacadeProject}]=await Promise.all([import('./core/building-facade.js'),import('./core/facade-io.js')]);const facade=createFacadeFromBuilding(project,{buildingId,side,location,scenario,glassSHGC});download(safeName(project.name)+'-'+side+'.tensorarchitect.json',serializeFacadeProject(facade),'application/json');$('delivery-status').textContent='已按实际外墙窗洞提取立面项目。请进入「立面专项 → 打开项目」载入，并确认假设工况后计算。';toast('已导出立面专项项目，物理工况需项目确认');});};
  try{$('download-launch-backup').hidden=!readBuildingLaunchBackup(localStorage);}catch{$('download-launch-backup').hidden=true;}
  $('download-launch-backup').onclick=()=>attempt(()=>{const backup=readBuildingLaunchBackup(localStorage);if(!backup)throw new Error('尚无载入前备份');download('载入前原始项目-'+backup.createdAt.replace(/[:.]/g,'-')+'.json',backup.raw,'application/json');});
  const params=new URLSearchParams(location.search);const initialPage=['model','brief','alternatives','workflow','checks','delivery','library'].includes(params.get('page'))?params.get('page'):'model';render();page(initialPage);reviewLaunch();refreshConnection();refreshCloudLibrary();await restoreFormDraft();$('workspace-main').inert=false;
  return {get state(){return state;},get session(){return session;},destroy(){unregisterNavigation();viewer.destroy();channel?.close();library?.close();}};
}
