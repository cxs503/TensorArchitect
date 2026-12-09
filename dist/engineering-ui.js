/** Browser workflow for version-bound engineering calculations. No automatic examples or inference requests. */
import {getPlatformLibrary,currentProjectId,ensureProjectContext,loadProjectModel,loadProjectIntake,registerProjectNavigationGuard,announceProjectSave} from './core/project/browser-context.js';
export const ENGINEERING_UI_FORMAT='tensorarchitect-engineering-ui-session';
export const ENGINEERING_WORKSPACE_FORMAT='tensorarchitect-engineering-workspace';
export const ENGINEERING_UI_MAX_BYTES=16*1024*1024;
export const ENGINEERING_DISCIPLINES=Object.freeze([
  ['site','总图'],['architecture','建筑'],['structure','结构'],['hvac','暖通'],['plumbing','给排水'],
  ['fire','消防'],['electrical','强电'],['intelligent','弱电与智能化'],['interiors','精装修'],['energy','节能与低碳']
].map(row=>Object.freeze(row)));
const clone=value=>structuredClone(value);
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={calculated:'计算已完成',failed:'计算失败',stale:'版本已变化',partial:'部分覆盖',missing:'待补齐',generated:'已生成单项',pass:'本项通过',fail:'需处理',blocked:'条件未齐'};
const badge=status=>'<span class="status-badge" data-status="'+escapeHTML(status)+'">'+escapeHTML(labels[status]??'待核对')+'</span>';
const stringify=value=>JSON.stringify(value,null,2);
const workspaceName=workspace=>workspace.name??workspace.project?.name??workspace.dossier?.name??workspace.design?.id??'工程工作区';
const fileName=name=>String(name||'工程工作区').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').slice(0,100);
const textBytes=text=>new TextEncoder().encode(text).byteLength;
function parseJSON(text,label='JSON 文件'){
  if(typeof text!=='string'||textBytes(text)>ENGINEERING_UI_MAX_BYTES)throw new RangeError(label+' 超过 16 MiB 的本机处理范围');
  try{return JSON.parse(text);}catch{throw new SyntaxError(label+' 不是有效 JSON，请检查逗号、引号和括号');}
}

/** Model replacement clears prior jobs. Dossier intake retains only the current model, not its old calculations. */
export function parseEngineeringImport(text,current,engine){
  const input=parseJSON(text);
  if(input?.format===ENGINEERING_WORKSPACE_FORMAT)return engine.normalizeEngineeringWorkspace(input);
  if(input?.format==='tensorarchitect-building')return engine.createEngineeringWorkspace({project:input,name:input.name});
  if(input?.format==='tensorarchitect-project-dossier')return engine.createEngineeringWorkspace({project:current?.project??null,dossier:input,name:input.name});
  throw new TypeError('请选择工程工作区、TensorArchitect 建筑项目或资料档案 JSON；不会将其他文件自动当作工程输入');
}

const draftFor=workspace=>({
  basisStatus:workspace.design.basis?.status??'provisional',
  basisSource:workspace.design.basis?.source??'',
  confirmedBy:workspace.design.basis?.confirmedBy??'',
  requiredDisciplines:[...(workspace.design.requiredDisciplines??[])],
  jobs:stringify(workspace.design.jobs??[]),
  numericChecks:stringify(workspace.design.numericChecks??[])
});
const validateDraft=(draft,{checkSize=true}={})=>{
  if(!draft||typeof draft!=='object'||Array.isArray(draft))throw new TypeError('工作输入草稿无效');
  for(const key of ['basisStatus','basisSource','confirmedBy','jobs','numericChecks'])if(typeof draft[key]!=='string')throw new TypeError('工作输入草稿缺少 '+key);
  if(!['provisional','confirmed'].includes(draft.basisStatus))throw new TypeError('设计依据状态无效');
  if(!Array.isArray(draft.requiredDisciplines)||draft.requiredDisciplines.some(id=>!ENGINEERING_DISCIPLINES.some(row=>row[0]===id)))throw new TypeError('专业范围无效');
  if(checkSize&&textBytes(stringify(draft))>ENGINEERING_UI_MAX_BYTES)throw new RangeError('输入草稿超过 16 MiB 的本机处理范围');
  return clone(draft);
};

/** Testable interaction state. Every edit revokes exports before JSON validation or asynchronous work finishes. */
export function createEngineeringController(engine,{onChange=()=>{}}={}){
  let workspace=engine.createEngineeringWorkspace(),draft=draftFor(workspace),report=null;
  let generation=0,reportGeneration=-1,runToken=0,exportToken=0,busy=false,exporting=false,dirty=false,synthetic=false;
  const current=()=>report!==null&&reportGeneration===generation&&!dirty;
  const state=()=>({workspace:clone(workspace),draft:clone(draft),report:clone(report),generation,reportGeneration,busy,exporting,dirty,synthetic,canExport:current()&&!busy&&!exporting});
  const notify=()=>onChange(state());
  const invalidate=()=>{generation++;report=null;reportGeneration=-1;};
  function updateDraft(changes){
    const next=validateDraft({...draft,...changes},{checkSize:false});
    if(JSON.stringify(next)===JSON.stringify(draft))return state();
    draft=next;dirty=true;invalidate();notify();return state();
  }
  function applyDraft(){
    validateDraft(draft);
    const jobs=parseJSON(draft.jobs,'计算任务'),numericChecks=parseJSON(draft.numericChecks,'数值检查');
    if(!Array.isArray(jobs)||!Array.isArray(numericChecks))throw new TypeError('计算任务和数值检查必须是 JSON 数组');
    const next=clone(workspace);
    next.design={...next.design,basis:{...next.design.basis,status:draft.basisStatus,source:draft.basisSource,confirmedBy:draft.confirmedBy},requiredDisciplines:[...draft.requiredDisciplines],jobs,numericChecks};
    if(dirty&&Number.isInteger(next.design.revision))next.design.revision++;
    workspace=engine.normalizeEngineeringWorkspace(next);dirty=false;
    return clone(workspace);
  }
  function load(input,{isSynthetic=false}={}){
    const next=engine.normalizeEngineeringWorkspace(input);
    workspace=next;draft=draftFor(next);dirty=false;synthetic=isSynthetic;busy=false;exporting=false;runToken++;exportToken++;invalidate();notify();return state();
  }
  function importText(text){return load(parseEngineeringImport(text,workspace,engine));}
  function blank(){return load(engine.createEngineeringWorkspace());}
  function rebind(project=null){
    const next=applyDraft();if(project)next.project=project;if(!next.project)throw new Error('请先载入要关联的建筑模型');
    const fresh=engine.createEngineeringWorkspace({project:next.project,dossier:next.dossier??null,name:workspaceName(next)});
    next.design.projectKey=fresh.design.projectKey;
    next.design.basis={...next.design.basis,status:'provisional',confirmedBy:''};
    return load(next,{isSynthetic:synthetic});
  }
  async function run(options={}){
    if(busy)throw new Error('当前计算尚未完成，请稍后重试');
    const input=applyDraft(),started=generation,token=++runToken;
    report=null;reportGeneration=-1;busy=true;notify();
    try{
      const result=await engine.runEngineeringWorkspace(input,options);
      if(generation!==started||runToken!==token)return {discarded:true};
      report=clone(result);reportGeneration=started;return {discarded:false,report:clone(report)};
    }finally{if(runToken===token){busy=false;notify();}}
  }
  async function delivery(options={}){
    if(!current()||busy||exporting)throw new Error('输入已变化或尚未计算，请重新运行后导出');
    const started=generation,input=clone(workspace),token=++exportToken;exporting=true;notify();
    try{
      const result=await engine.createEngineeringDelivery(input,options);
      if(generation!==started||exportToken!==token||!current())throw new Error('生成成果期间输入已变化，已取消旧版本导出；请重新计算');
      if(!(result?.bytes instanceof Uint8Array)||result.bytes.byteLength===0)throw new Error('成果包未生成有效 ZIP 数据');
      return result;
    }finally{if(exportToken===token){exporting=false;notify();}}
  }
  function serialize(){const value=applyDraft();notify();return stringify(value);}
  function session(){return {format:ENGINEERING_UI_FORMAT,schemaVersion:1,workspace:clone(workspace),draft:clone(draft),synthetic};}
  function restore(record){
    if(record?.format!==ENGINEERING_UI_FORMAT||record.schemaVersion!==1)throw new TypeError('本机工作档案格式不兼容');
    const next=engine.normalizeEngineeringWorkspace(record.workspace),nextDraft=validateDraft(record.draft??draftFor(next));
    workspace=next;draft=nextDraft;dirty=JSON.stringify(draft)!==JSON.stringify(draftFor(next));synthetic=record.synthetic===true;
    busy=false;exporting=false;runToken++;exportToken++;invalidate();notify();return state();
  }
  return {state,updateDraft,load,importText,blank,rebind,run,delivery,serialize,session,restore};
}

export async function openEngineeringWorkspaceStore({indexedDB=globalThis.indexedDB,name='tensorarchitect-engineering-work-v1'}={}){
  if(!indexedDB)throw new Error('当前浏览器不能保存本机工作；请下载工作区 JSON');
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open(name,1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('work'))request.result.createObjectStore('work');};
    request.onerror=()=>reject(request.error??new Error('无法打开本机工作存储'));
    request.onblocked=()=>reject(new Error('本机存储正在升级，请关闭其他本工作台页面后重试'));
    request.onsuccess=()=>resolve(request.result);
  });
  const transact=(mode,fn)=>new Promise((resolve,reject)=>{
    const tx=db.transaction('work',mode),request=fn(tx.objectStore('work'));
    tx.oncomplete=()=>resolve(clone(request.result??null));
    tx.onerror=()=>reject(tx.error??new Error('本机工作保存失败，请下载工作区 JSON'));
    tx.onabort=()=>reject(tx.error??new Error('本机工作保存被中断'));
  });
  return {
    async save(record){if(textBytes(stringify(record))>ENGINEERING_UI_MAX_BYTES)throw new RangeError('工作档案超过 16 MiB，请拆分模型');await transact('readwrite',store=>store.put(clone(record),'active'));},
    load:()=>transact('readonly',store=>store.get('active')),
    close:()=>db.close()
  };
}

function associationText(job,workspace){
  if(job.association?.status==='stale'||job.status==='stale')return '关联版本已变化，结果需要重新核对。';
  if(job.association?.status==='independent'||!workspace.project)return workspace.project?'独立计算：与已载入模型未建立构件或空间关联。':'独立计算：尚未关联楼栋模型。';
  const input=workspace.design.jobs.find(item=>item.id===job.id),objects=input?.objectIds?.length??0,spaces=input?.spaceIds?.length??0;
  return objects||spaces?'任务声明关联 '+objects+' 个构件、'+spaces+' 个空间；有效性见检查结果。':'模型已载入；本任务尚未声明构件或空间关联。';
}
export function renderEngineeringResults(report,workspace){
  if(!report)return '<p class="muted">没有当前计算结果。</p>';
  if(!report.jobs?.length)return '<p class="muted">本次没有计算任务；请查看专业缺项并补充所需输入。</p>';
  return report.jobs.map(job=>{
    const full=stringify(job.result??null),detail=full.length>40000?full.slice(0,40000)+'\n…界面预览已截断，完整结果保留在成果包。':full;
    const error=typeof job.error==='string'?job.error:job.error?.message??(job.error?stringify(job.error):'');
    return '<article class="engineering-job-result"><header><div><h3>'+escapeHTML(job.id)+'</h3><p>'+escapeHTML(job.toolId)+'</p></div>'+badge(job.status)+'</header><p>'+escapeHTML(associationText(job,workspace))+'</p>'+(error?'<p class="engineering-job-error">'+escapeHTML(error)+'</p>':'')+'<details><summary>查看数值结果与计算记录</summary><pre class="engineering-result-json">'+escapeHTML(detail)+'</pre></details></article>';
  }).join('');
}
export function renderEngineeringCoverage(report){
  if(!report)return '<p class="muted">运行覆盖检查后展示本次范围。</p>';
  return (report.coverage??[]).map(row=>'<article class="engineering-coverage-card"><header><h3>'+escapeHTML(row.label??row.id)+'</h3>'+badge(row.status)+'</header><p>已识别对象：'+escapeHTML(row.objectCount??0)+'</p><ul>'+(row.deliverables??[]).map(item=>'<li><span>'+escapeHTML(item.title??item.id)+'</span>'+badge(item.status)+'</li>').join('')+'</ul></article>').join('')||'<p class="muted">尚无已核对的专业范围。</p>';
}
export function renderEngineeringChecks(report){
  if(!report)return '<p class="muted">尚未运行检查。</p>';
  return (report.checks??[]).map(item=>'<article class="issue-row"><h3>'+escapeHTML(item.title??item.id)+' '+badge(item.status)+'</h3><p>'+escapeHTML(item.message??'')+'</p></article>').join('')||'<p class="muted">本次没有可展示的检查项；不能据此认定完整合规。</p>';
}

export async function mountEngineeringWorkbench(document,{engine,fetcher=globalThis.fetch,download,onReady}={}){
  engine??=await import('./core/engineering-delivery.js');
  const $=id=>document.getElementById(id),win=document.defaultView??globalThis;
  let storePromise=null,loadToken=0,iframeGeneration=-1;
  const storage=()=>storePromise??=(openEngineeringWorkspaceStore({indexedDB:win.indexedDB}).catch(error=>{storePromise=null;throw error;}));
  const showError=error=>{$('engineering-error').hidden=false;$('engineering-error').textContent=error?.message??String(error);};
  const showNotice=text=>{$('engineering-error').hidden=true;$('engineering-notice').hidden=false;$('engineering-notice').textContent=text;};
  const guarded=fn=>async event=>{try{$('engineering-error').hidden=true;await fn(event);}catch(error){showError(error);}};
  const saveFile=download??((name,data,mime)=>{const url=URL.createObjectURL(new Blob([data],{type:mime})),anchor=document.createElement('a');anchor.href=url;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();win.setTimeout(()=>URL.revokeObjectURL(url),2000);});
  const controller=createEngineeringController(engine,{onChange:render});
  let projectId=currentProjectId(),workspaceRevision=0,savedSession=null,originalImport=null,modelSource=null,saveQueue=Promise.resolve();
  const session=()=>({...controller.session(),...(originalImport?{originalImport}:{}),...(modelSource?{modelSource}:{})});
  const initialSession=JSON.stringify(session());
  async function persist(){
    const captured=session(),fingerprint=JSON.stringify(captured);
    if(fingerprint===savedSession)return;
    if(textBytes(fingerprint)>ENGINEERING_UI_MAX_BYTES*2)throw new RangeError('包含原始输入的工程快照超过 32 MiB，请保留文件并拆分模型');
    const operation=saveQueue.catch(()=>{}).then(async()=>{
      if(fingerprint===savedSession)return;
      const project=await ensureProjectContext({name:workspaceName(captured.workspace),stage:'S2'});
      if(projectId&&projectId!==project.id)throw new Error('项目已切换，当前工程输入尚未保存。');
      projectId=project.id;
      const saved=await(await getPlatformLibrary()).saveWorkspace(projectId,'engineering',captured,{expectedRevision:workspaceRevision,source:{kind:'engineering-ui',model:captured.modelSource??null}});
      workspaceRevision=saved.revision;savedSession=fingerprint;
      $('engineering-save-status').textContent='已保存本项目工程工作 · 修订 '+saved.revision+'，包含未应用的输入草稿。';
      announceProjectSave('engineering',saved.revision);
    });
    saveQueue=operation;await operation;
  }
  $('engineering-discipline-inputs').innerHTML=ENGINEERING_DISCIPLINES.map(([id,label])=>'<label class="check-field"><input type="checkbox" value="'+id+'"><span>'+label+'</span></label>').join('');
  function render(state=controller.state()){
    const {workspace,draft,report,generation}=state,project=workspace.project,summary=report?.summary;
    $('engineering-project-summary').textContent=project?.name??'尚未关联模型';
    $('engineering-basis-summary').textContent=draft.basisStatus==='confirmed'?'已有输入确认记录':'暂定，待核对';
    $('engineering-input-summary').textContent=state.dirty?'输入变化需重算':(workspace.design.jobs.length?workspace.design.jobs.length+' 项计算任务':'尚无计算任务');
    $('engineering-delivery-summary').textContent=state.busy?'正在计算':state.dirty?'输入变化需重算':report?'部分工程成果':'尚未计算';
    $('engineering-synthetic').hidden=!state.synthetic;
    $('engineering-model-details').textContent=project?project.name+' · '+(project.levels?.length??0)+' 个楼层 · '+(project.spaces?.length??0)+' 个空间。任务关联的有效性以本次检查为准。':'当前没有关联建筑模型。可先明确计算输入；独立计算会如实标记为未关联楼栋。';
    $('engineering-dossier-details').textContent=workspace.dossier?'资料档案：'+(workspace.dossier.name??workspace.dossier.id)+' · '+(workspace.dossier.documents?.length??0)+' 份文件记录。':'尚未载入资料档案。';
    for(const [id,key] of [['engineering-basis-status','basisStatus'],['engineering-basis-source','basisSource'],['engineering-confirmed-by','confirmedBy'],['engineering-jobs-json','jobs'],['engineering-checks-json','numericChecks']])if($(id).value!==draft[key])$(id).value=draft[key];
    $('engineering-discipline-inputs').querySelectorAll('input').forEach(input=>{input.checked=draft.requiredDisciplines.includes(input.value);});
    $('engineering-run').disabled=state.busy||state.exporting;$('engineering-run').textContent=state.busy?'正在计算…':'运行计算与覆盖检查';
    $('engineering-rebind').disabled=(!project&&!projectId)||state.busy||state.exporting;
    $('engineering-export').disabled=!state.canExport;$('engineering-export').textContent=state.exporting?'正在生成成果…':'导出阶段成果 ZIP';
    $('engineering-print').disabled=!state.canExport||iframeGeneration!==generation;
    $('engineering-edit-state').dataset.state=state.dirty?'stale':'current';
    $('engineering-edit-state').textContent=state.busy?'正在计算当前快照；若继续编辑，旧结果会被丢弃。':state.dirty?'输入已变化，旧结果与导出已失效。请重新运行计算。':report?'结果对应当前输入；专业覆盖和校审状态见下方。':'输入就绪；尚未计算。';
    let jobs;try{jobs=JSON.parse(draft.jobs);}catch{jobs=null;}
    $('engineering-jobs-preview').innerHTML=Array.isArray(jobs)&&jobs.length?jobs.map(job=>'<div><strong>'+escapeHTML(job?.id??'待填写任务编号')+'</strong><small>'+escapeHTML(job?.toolId??'待填写计算工具')+' · '+(Array.isArray(job?.objectIds)?job.objectIds.length:0)+' 个构件 / '+(Array.isArray(job?.spaceIds)?job.spaceIds.length:0)+' 个空间</small></div>').join(''):'<p class="muted">'+(jobs===null?'JSON 正在编辑，完成后重新运行。':'尚无计算任务。载入工程工作区，或在高级编辑区填写参数。')+'</p>';
    $('engineering-results').innerHTML=renderEngineeringResults(report,workspace);
    $('engineering-coverage').innerHTML=renderEngineeringCoverage(report);
    $('engineering-issues').innerHTML=renderEngineeringChecks(report);
    $('engineering-metrics').innerHTML=summary?[['已完成计算',summary.calculatedCount],['计算失败',summary.failedCount],['数值检查通过',summary.numericPassed],['待补成果',summary.missingDeliverableCount]].map(([label,value])=>'<div><span>'+label+'</span><strong>'+escapeHTML(value??0)+'</strong></div>').join(''):'';
    $('engineering-results-description').textContent=report?'计算完成与数值检查分别记录；未覆盖专业继续保留为待补齐。':'运行后展示当前输入对应的数值结果、失败原因及模型关联。';
    if(!report){iframeGeneration=-1;$('engineering-report-panel').hidden=true;delete $('engineering-report').dataset.generation;$('engineering-report').removeAttribute('srcdoc');$('engineering-files').textContent='';}
    else if($('engineering-report').dataset.generation!==String(generation)){
      $('engineering-report').dataset.generation=String(generation);iframeGeneration=-1;$('engineering-report-panel').hidden=false;
      const meta='<meta name="engineering-generation" content="'+generation+'"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; img-src data:; font-src data:">';
      const reportHTML=typeof report.html==='string'?report.html:'<html><head></head><body><h1>工程计算阶段报告</h1><pre>'+escapeHTML(stringify(report))+'</pre></body></html>';
      $('engineering-report').srcdoc=/<head(?:\s[^>]*)?>/i.test(reportHTML)?reportHTML.replace(/<head(?:\s[^>]*)?>/i,match=>match+meta):'<html><head>'+meta+'</head><body>'+reportHTML+'</body></html>';
    }
  }
  const fields=[['engineering-basis-status','basisStatus'],['engineering-basis-source','basisSource'],['engineering-confirmed-by','confirmedBy'],['engineering-jobs-json','jobs'],['engineering-checks-json','numericChecks']];
  for(const [id,key] of fields)$(id).addEventListener('input',guarded(()=>controller.updateDraft({[key]:$(id).value})));
  $('engineering-discipline-inputs').addEventListener('change',guarded(()=>controller.updateDraft({requiredDisciplines:[...$('engineering-discipline-inputs').querySelectorAll('input:checked')].map(input=>input.value)})));
  $('engineering-run').addEventListener('click',guarded(async()=>{const result=await controller.run();showNotice(result.discarded?'计算期间输入已变化，旧结果已丢弃，请重新运行。':'已完成本次计算与专业覆盖检查；可导出当前阶段成果。');}));
  $('engineering-new').addEventListener('click',guarded(()=>{loadToken++;originalImport=null;modelSource=null;controller.blank();showNotice('已开始空白工作，没有自动载入算例或填入工程参数。');}));
  $('engineering-rebind').addEventListener('click',guarded(async()=>{const token=++loadToken,generation=controller.state().generation;const record=projectId?await loadProjectModel(projectId):null;if(token!==loadToken||generation!==controller.state().generation)throw new Error('读取模型期间工程输入已变化，未替换当前模型。请重新绑定。');if(projectId&&!record)throw new Error('本项目尚未关联 BIM，请在模型区关联后再绑定。');controller.rebind(record?.project);if(record)modelSource={documentId:record.id,revision:record.revision,sha256:record.sha256};showNotice('已改用当前模型版本，设计依据回到待核对。请检查尺寸、荷载及对象关联后重新计算。');}));
  $('engineering-file').addEventListener('change',guarded(async()=>{
    const file=$('engineering-file').files?.[0];if(!file)return;const token=++loadToken,generation=controller.state().generation;
    if(file.size>ENGINEERING_UI_MAX_BYTES)throw new RangeError('JSON 文件超过 16 MiB 的本机处理范围');
    const text=await file.text();if(token!==loadToken||generation!==controller.state().generation)throw new Error('读取期间输入已变化，请重新选择要载入的文件');
    controller.importText(text);originalImport={name:file.name,text};modelSource=null;$('engineering-file').value='';showNotice('已载入 '+file.name+'；原始 JSON 随本机快照保留。没有沿用文件中保存的旧计算结果。');
  }));
  $('engineering-example-load').addEventListener('click',guarded(async()=>{
    const token=++loadToken,generation=controller.state().generation;$('engineering-example-load').disabled=true;
    try{const response=await fetcher('./examples/engineering-workspace.json');if(!response.ok)throw new Error('合成验证算例暂不可用，请稍后重试');const text=await response.text();if(token!==loadToken||generation!==controller.state().generation)throw new Error('载入期间输入已变化，未覆盖当前工作');originalImport=null;modelSource=null;controller.load(parseEngineeringImport(text,null,engine),{isSynthetic:true});showNotice('已显式载入合成验证算例。请点击运行查看实际计算结果；这些输入不是用户楼栋参数。');}finally{$('engineering-example-load').disabled=false;}
  }));
  $('engineering-save').addEventListener('click',guarded(async()=>{await persist();showNotice('本项目工程工作已保存；恢复后需重新计算，不恢复旧的通过状态。');}));
  $('engineering-restore').addEventListener('click',guarded(async()=>{
    const token=++loadToken,generation=controller.state().generation;
    const stored=projectId?await(await getPlatformLibrary()).getWorkspace(projectId,'engineering'):null,record=stored?.payload??(!projectId?await(await storage()).load():null);
    if(!record)throw new Error('当前项目没有已保存的工程工作；旧版单工作区请使用“查看旧版本机工作”。');
    if(token!==loadToken||generation!==controller.state().generation)throw new Error('恢复期间输入已变化，未覆盖当前工作');
    controller.restore(record);originalImport=record.originalImport??null;modelSource=record.modelSource??null;
    workspaceRevision=stored?.revision??0;savedSession=stored?JSON.stringify(session()):null;showNotice('已恢复本项目工程工作和输入草稿，请重新运行计算。');
  }));
  $('engineering-restore-legacy')?.addEventListener('click',guarded(async()=>{
    const token=++loadToken,generation=controller.state().generation;
    const record=await(await storage()).load();if(!record)throw new Error('此浏览器没有旧版单工作区。');
    if(token!==loadToken||generation!==controller.state().generation)throw new Error('读取旧档期间输入已变化，未覆盖当前工作。');
    const name=workspaceName(record.workspace??{});
    if(!win.confirm('旧版工作区：'+name+'。原档案会保留。确认后在当前工程工作区查看这份输入，保存时将新增本项目修订；已有未保存输入会先保存。'))return;
    if(JSON.stringify(session())!==(savedSession??initialSession))await persist();
    if(token!==loadToken||generation!==controller.state().generation)throw new Error('保存期间输入已变化，未覆盖当前工作。请重新查看旧档。');
    controller.restore(record);originalImport={name:'旧版本机工程工作区.json',text:JSON.stringify(record)};modelSource=null;
    showNotice('已显式载入旧版本机输入，原档案仍保留。请核对所属工程与模型后保存；旧通过状态未恢复。');
  }));
  $('engineering-download-workspace').addEventListener('click',guarded(()=>{const text=controller.serialize();saveFile(fileName(workspaceName(controller.state().workspace))+'-工程工作区.json',text,'application/json;charset=utf-8');showNotice('已下载工程工作区；包括输入和版本关联，不包含可直接复用的通过状态。');}));
  $('engineering-export').addEventListener('click',guarded(async()=>{
    const result=await controller.delivery();saveFile(fileName(workspaceName(controller.state().workspace))+'-工程阶段成果.zip',result.bytes,'application/zip');
    $('engineering-files').innerHTML='<strong>本次导出 '+(result.files?.length??0)+' 个文件</strong>'+(result.files??[]).map(file=>'<span>'+escapeHTML(file.name??file.path??'成果文件')+'</span>').join('');showNotice('当前阶段成果已导出；包内保留专业缺项和计算范围。');
  }));
  $('engineering-report').addEventListener('load',()=>{
    const state=controller.state();try{const marker=$('engineering-report').contentDocument?.querySelector('meta[name="engineering-generation"]');if(state.report&&marker?.content===String(state.generation)){iframeGeneration=state.generation;$('engineering-print').disabled=!state.canExport;}}catch{/* Sandbox remains closed if the report is unavailable. */}
  });
  $('engineering-print').addEventListener('click',guarded(()=>{
    const state=controller.state();if(!state.canExport||iframeGeneration!==state.generation)throw new Error('报告已失效或尚未载入，请重新计算');
    const frame=$('engineering-report');if(frame.contentDocument?.querySelector('meta[name="engineering-generation"]')?.content!==String(state.generation))throw new Error('报告版本不对应当前输入');
    frame.contentWindow.focus();frame.contentWindow.print();
  }));
  if(projectId){
    const generation=controller.state().generation,library=await getPlatformLibrary(),project=await library.get(projectId);
    if(!project)throw new Error('所选项目在当前浏览器不存在，未恢复其他工程工作。');
    const stored=await library.getWorkspace(projectId,'engineering');
    if(generation!==controller.state().generation)throw new Error('读取项目期间输入已变化，请先保存当前输入后再恢复。');
    if(stored){controller.restore(stored.payload);originalImport=stored.payload.originalImport??null;modelSource=stored.payload.modelSource??null;workspaceRevision=stored.revision;savedSession=JSON.stringify(session());$('engineering-save-status').textContent='已恢复本项目工程工作 · 修订 '+stored.revision;}
    else{
      const [model,intake]=await Promise.all([loadProjectModel(projectId),loadProjectIntake(projectId)]);
      if(generation!==controller.state().generation)throw new Error('读取项目资料期间输入已变化，请先保存当前输入后再恢复。');
      if(model)modelSource={documentId:model.id,revision:model.revision,sha256:model.sha256};
      controller.load(engine.createEngineeringWorkspace({name:project.name,project:model?.project??null,dossier:intake?.dossier??null}));
      showNotice('已进入“'+project.name+'”工程工作区。'+(model?'已读取本项目关联模型。':'尚未关联模型，可先填写独立计算输入。'));
    }
  }
  registerProjectNavigationGuard(async()=>{
    if(controller.state().busy||controller.state().exporting)throw new Error('工程计算或导出尚在进行，请完成后再切换项目。');
    await saveQueue;
    const fingerprint=JSON.stringify(session());
    if(fingerprint!==(savedSession??initialSession))await persist();
    if(JSON.stringify(session())!==(savedSession??initialSession))throw new Error('保存期间工程输入又有修改，请再保存后切换。');
  });
  win.addEventListener?.('beforeunload',event=>{if(JSON.stringify(session())!==(savedSession??initialSession)){event.preventDefault();event.returnValue='';}});
  render();onReady?.(controller);return controller;
}

if(typeof document!=='undefined'&&document.querySelector('[data-engineering-workspace]')){
  mountEngineeringWorkbench(document).catch(error=>{const banner=document.getElementById('engineering-error');banner.hidden=false;banner.textContent='工作台未能启动：'+error.message;for(const id of ['engineering-run','engineering-export','engineering-print'])document.getElementById(id).disabled=true;});
}
