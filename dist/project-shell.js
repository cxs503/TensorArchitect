/** One local project context around existing workbenches. Original stores keep original bytes. */
import {WORKSPACE_VIEWS, workspaceArea, homePane, workspaceViewLabel, unifyLegacyHeaders} from './core/project/workspace-navigation.js';
import {readPlatformProjectContext, withPlatformProjectContext} from './core/platform-project.js';
import {getPlatformLibrary, projectBuildingId, setProjectContext, projectHref, prepareProjectNavigation} from './core/project/browser-context.js';

export const PROJECT_AREAS = Object.freeze([
  {id:'overview',label:'项目总览',href:'./index.html'},
  {id:'sources',label:'资料与条件',href:'./project-intake.html'},
  {id:'model',label:'模型与方案',href:'./bim.html'},
  {id:'tasks',label:'专业任务',href:'./design-production.html'},
  {id:'review',label:'检查与校审',href:'./design-production.html#production-review'},
  {id:'delivery',label:'成果交付',href:'./design-production.html#production-delivery'},
]);
export const PROJECT_PAGES = new Set(['index.html','agent.html','atlas.html','bim.html','building.html','building-mission.html','construction.html','design-production.html','engineering.html','facade.html','legacy.html','mission.html','native-dwg.html','photo-reconstruction.html','project-intake.html','world.html']);
const stages = [['S0','资料接收'],['S1','方案设计'],['S2','专业设计'],['S3','综合协调'],['S4','校审交付'],['S5','变更维护']];
const kinds = {building:'建筑 / BIM',intake:'资料档案',construction:'草图与出图',engineering:'工程计算',production:'专业任务',photo:'照片重建',agent:'设计目标与任务',mission:'方案任务',facade:'立面',atlas:'图册'};
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stageOptions = current => stages.map(([id,label])=>'<option value="'+id+'"'+(id===current?' selected':'')+'>'+id+' · '+label+'</option>').join('');
const time = value => value ? new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(new Date(value)) : '尚未保存';

/** Only project workbench routes inherit context; files, APIs and outside links do not. */
export function contextualWorkbenchLink(href, project, base) {
  const url = new URL(href, base), origin = new URL(base);
  if(url.origin!==origin.origin || !['http:','https:'].includes(url.protocol)) return null;
  const basename=url.pathname.split('/').pop()||'index.html';
  if(!PROJECT_PAGES.has(basename) || url.pathname.split('/').filter(Boolean).length>1) return null;
  try{return projectHref(url,project);}catch(error){if(error.code!=='AMBIGUOUS_MODEL')throw error;return withPlatformProjectContext(url,{projectId:project.id,buildingDocumentId:null});}
}
export const currentProjectArea = workspaceArea;

/** Suggest an entry point only. A saved workspace or a chosen stage never certifies its contents. */
export function projectResumeAction(project, workspaces, modelId) {
  const saved = kind => workspaces.find(w=>w.kind===kind && w.projectId===project.id);
  const local = kind => project.aliases.filter(a=>a.kind===kind && a.scope==='local');
  const production = saved('production');
  if (project.stage==='S5') return {href:'./design-production.html#production-delivery', label:'对比变更前后成果'};
  if (project.stage==='S4') return {href:'./design-production.html#production-review', label:'核对专业校审意见'};
  if (project.stage==='S1' && modelId) return {href:'./bim.html', label:'继续编辑方案'};
  if (production) return {href:'./design-production.html', label:'继续专业任务 · 修订 '+production.revision};
  if (modelId) return {href:'./design-production.html', label:'从当前模型安排专业任务'};
  if (local('building').length>1) return {href:'#platform-model-picker', label:'选择本次模型'};
  if (project.stage==='S1' || local('intake').length || saved('intake')) return {href:'./bim.html', label:'建立或关联模型'};
  if (['S2','S3'].includes(project.stage)) return {href:'./design-production.html', label:'填写专业条件'};
  return {href:'./project-intake.html', label:'接收项目资料'};
}

export async function mountProjectShell(doc = document) {
  if(doc.getElementById('project-shell'))return;
  const shell=doc.createElement('header');shell.id='project-shell';shell.className='project-shell';
  shell.innerHTML='<div class="project-shell-top"><a class="project-brand" href="./index.html"><span class="project-brand-mark">TA</span><span><strong>TensorArchitect</strong><small>统一工程工作空间</small></span></a><label class="project-picker"><span>当前本机项目</span><select id="platform-project-picker" aria-label="当前本机项目"><option value="">项目列表</option></select></label><button type="button" id="platform-project-new">新建项目</button><a class="project-library-link" href="./index.html" data-project-list>全部项目</a><a class="project-asset-link" href="./index.html#modules" data-project-utility="assets">工具与案例</a><a class="project-asset-link" href="./index.html#agent-runtime-check" data-project-utility="operations">运行诊断</a></div><div class="project-navigation-row"><nav class="project-area-nav" aria-label="工程项目工作区">'+PROJECT_AREAS.map(area=>'<a data-project-area="'+area.id+'" href="'+area.href+'">'+area.label+'</a>').join('')+'</nav><details class="project-view-menu"><summary id="project-view-label" aria-label="切换当前区域视图">当前视图</summary><nav class="project-tools-nav" aria-label="当前区域视图"></nav></details></div><p class="project-context-line" id="platform-project-context" role="status">正在读取本机项目…</p><p class="project-shell-error" id="platform-project-error" role="alert" hidden></p>';
  doc.body.prepend(shell);doc.documentElement.classList.add('has-project-shell');unifyLegacyHeaders(doc,shell);
  const $=id=>doc.getElementById(id);
  const modelPicker=doc.createElement('label');modelPicker.className='project-picker';modelPicker.hidden=true;modelPicker.innerHTML='<span>当前模型</span><select id="platform-model-picker" aria-label="当前项目模型"><option value="">请明确选择模型</option></select>';shell.querySelector('.project-picker').after(modelPicker);
  const menu=shell.querySelector('.project-view-menu'),secondary=menu.querySelector('nav');
  function syncNavigation(){
    const area=currentProjectArea(location.href),label=workspaceViewLabel(location.href);
    for(const a of shell.querySelectorAll('[data-project-area]')){if(a.dataset.projectArea===area)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}
    for(const a of shell.querySelectorAll('[data-project-utility]')){if(a.dataset.projectUtility===area)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}
    $('project-view-label').textContent=label;
    if(menu.dataset.area!==area){menu.open=false;menu.dataset.area=area;secondary.innerHTML=WORKSPACE_VIEWS[area].map(([href,name])=>'<a href="./'+href+'">'+name+'</a>').join('');}
    for(const a of secondary.querySelectorAll('a')){if(a.textContent===label)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}
    if(overview){const pane=homePane(location.href);overview.classList.toggle('project-pane-inactive',pane!=='overview');for(const [selector,name] of [['.home-hero','goal'],['#tasks','tasks'],['#modules','assets'],['.specialist-strip','compatibility']])doc.querySelector(selector)?.classList.toggle('project-pane-inactive',pane!==name);}
  }
  secondary.addEventListener('click',event=>{if(event.target.closest?.('a'))menu.open=false;});
  menu.addEventListener('keydown',event=>{if(event.key==='Escape'){menu.open=false;menu.querySelector('summary').focus();}});
  doc.addEventListener('click',event=>{if(menu.open&&!menu.contains(event.target))menu.open=false;});
  const dialog=doc.createElement('dialog');dialog.id='platform-project-dialog';dialog.className='project-dialog';
  dialog.innerHTML='<form id="platform-project-create"><h2>新建工程项目</h2><p>先建立项目，再接收资料、关联模型和安排专业任务。</p><label>项目名称<input id="platform-project-name" name="name" maxlength="200" required placeholder="填写实际工程名称" autocomplete="off"></label><label>当前阶段<select name="stage" id="platform-project-stage">'+stageOptions('S0')+'</select></label><p class="project-dialog-error" role="alert" hidden></p><div class="project-dialog-actions"><button type="button" id="platform-project-cancel">取消</button><button type="submit">创建项目</button></div></form>';
  doc.body.append(dialog);
  let current=null,projects=[],refreshToken=0,association=null;
  const showError=error=>{$('platform-project-error').textContent=error?.message??String(error);$('platform-project-error').hidden=false;};
  const guarded=fn=>async event=>{try{$('platform-project-error').hidden=true;await fn(event);}catch(error){showError(error);}};
  const navigate=async(href,{followCurrent=true}={})=>{
    await prepareProjectNavigation(href);
    const context=readPlatformProjectContext();
    if(followCurrent&&context.projectId){const project=await(await getPlatformLibrary()).get(context.projectId);if(!project)throw new Error('刚保存的项目未能读取，请保持当前页面。');href=contextualWorkbenchLink(href,project,location.href)??href;}
    location.assign(href);
  };
  const page=location.pathname.split('/').pop()||'index.html';
  let overview;
  if(page==='index.html') {
    overview=doc.createElement('section');overview.id='platform-project-overview';overview.className='project-overview';
    overview.setAttribute('aria-labelledby','platform-overview-title');
    (doc.querySelector('main')??doc.body).prepend(overview);
  }
  syncNavigation();
  function rewriteLinks(root=doc) {
    for(const anchor of root.querySelectorAll('a[href]')){
      if(anchor.hasAttribute('download')||anchor.hasAttribute('data-project-explicit')||anchor.closest('#platform-project-overview')||anchor.getAttribute('href').startsWith('#'))continue;
      if(anchor.hasAttribute('data-project-list')){anchor.href='./index.html';continue;}
      // A task URL already identifies a separately persisted server record. Its owner is added by that UI.
      const candidate=new URL(anchor.href,location.href);
      if(['agent.html','mission.html','building-mission.html'].includes(candidate.pathname.split('/').pop())&&candidate.searchParams.has('id'))continue;
      const href=contextualWorkbenchLink(anchor.href,current,location.href);
      if(href&&anchor.href!==href)anchor.href=href;
    }
  }
  function overviewLinks(hrefFor) {
    const help = {
      sources:'导入图纸，核对原始资料',
      model:'编辑建筑方案与 BIM 构件',
      tasks:'配置专业输入并运行计算',
      review:'复核成果，记录修改意见',
      delivery:'导出成果，核查与对比阶段包',
    };
    return '<div class="project-area-grid" id="acceptance">'+PROJECT_AREAS.slice(1).map((area,i)=>
      `<a data-project-explicit href="${esc(hrefFor(area.href))}"><small>0${i+1} &nbsp; /</small><strong>${area.label}</strong><span>${help[area.id]}</span></a>`).join('')+'</div>';
  }
  async function renderOverview(library,project) {
    if(!overview)return;
    const settings=overview.querySelector('#platform-project-settings');
    if(project&&overview.dataset.projectId===project.id&&settings?.contains(doc.activeElement)&&(settings.elements.name.value!==project.name||settings.elements.stage.value!==project.stage))return;
    overview.dataset.projectId=project?.id??'';
    if(!project){
      overview.innerHTML=`
        <div class="project-start">
          <div class="project-start-copy">
            <p class="project-eyebrow">TENSORARCHITECT &nbsp; / &nbsp; PROJECTS</p>
            <h1 id="platform-overview-title">建筑设计工作台</h1>
            <p>从一份设计委托开始，关联图纸与 BIM 模型，组织各专业计算、校审与交付。</p>
            <div class="project-overview-actions">
              <button type="button" data-new-project>＋ 新建项目</button>
              <a href="./index.html#agent-commission">发起 Agent 任务</a>
            </div>
          </div>
          <svg viewBox="0 0 410 225" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true">
            <g stroke-dasharray="5 5" opacity=".5"><path d="M10 140 331 10M52 186 396 45M8 90 320 217M110 44 402 162M143 8v201M291 3v191"/></g>
            <g stroke-linejoin="round">
              <path d="m32 131 114-47 50 20 91-37 90 37-203 83z" fill="#b8dfcd" fill-opacity=".12"/>
              <path d="M32 131v-31l114-47 50 20 91-37 90 37v31M32 100l142 56 203-83m-203 83v31M146 53v31m141-48v31m-91 6v31"/>
              <path d="M71 115v-27l75-31 50 20 91-37 71 29M66 114v30m52-10v30m93-23v31m49-51v31m49-51v31m47-50v30"/>
              <path d="m32 94 114-47 50 20 91-37 90 37-203 83z" fill="#28564e"/>
              <path d="m42 69 100-41 54 21 88-36 81 33-191 78z" fill="#9dd1bd" fill-opacity=".21" stroke="#e4d0a3"/>
              <path d="m94 48 132 55m-102-67 131 55m-148 6 91-38m-55 51 191-78m-150 92v26m110-137v17M42 69v24m323-47v21" opacity=".75"/>
              <path d="m29 151 145 58 205-84m-350 22v9m145 48v10m205-94v10" stroke="#e4d0a3"/>
            </g>
          </svg>
        </div>
        ${overviewLinks(href=>href)}
        <div class="project-list-label"><h2>我的项目 <span>${projects.length}</span></h2><p class="project-local-note">仅显示本机项目。请保留原件和下载备份。</p></div>
        <div class="project-card-grid">${projects.length?projects.map(p=>`
          <article class="project-card"><p>${esc(stages.find(s=>s[0]===p.stage)?.[1]??p.stage)}</p>
          <h2>${esc(p.name)}</h2><span>${esc(time(p.updatedAt))} · ${p.aliases.length} 个已关联来源</span>
          <a data-project-explicit href="${esc(projectHref(new URL('./index.html',location.href),p,{buildingDocumentId:null}))}">继续此项目</a></article>`).join(''):
          '<div class="project-empty"><p>还没有本机项目。新建项目后即可接收资料，已有的模型和原件仍可从对应工作区恢复。</p></div>'}</div>`;
      overview.querySelector('[data-new-project]').addEventListener('click',openDialog);return;
    }
    const workspaces=await library.listWorkspaces(project.id),models=project.aliases.filter(a=>a.kind==='building'&&a.scope==='local'),selected=readPlatformProjectContext().buildingDocumentId,modelId=selected?projectBuildingId(project,selected):(models.length===1?models[0].id:null);
    const areaHref=href=>projectHref(new URL(href,location.href),project,{buildingDocumentId:modelId});
    const action=projectResumeAction(project,workspaces,modelId);
    const nextHref=action.href.startsWith('#')?action.href:areaHref(action.href);
    overview.innerHTML='<div class="project-overview-heading"><div><p class="project-eyebrow">CURRENT PROJECT</p><h1 id="platform-overview-title">'+esc(project.name)+'</h1><p>'+esc(stages.find(s=>s[0]===project.stage)?.[1])+' · '+(modelId?'已关联建筑 / BIM 模型':models.length?'已关联 '+models.length+' 个模型，请在顶部选择本次模型':'尚未关联模型，可先接收资料和填写独立专业输入')+'</p></div><div class="project-overview-actions"><a class="project-primary-link" data-project-explicit href="'+esc(nextHref)+'">'+esc(action.label)+'</a><a data-project-explicit href="'+esc(areaHref('./index.html#agent-commission'))+'">发起 Agent 任务</a></div></div>' + overviewLinks(areaHref) + '<div class="project-overview-columns"><section><h2>本项目已保存的工作</h2><ul class="project-workspace-list">'+(workspaces.length?workspaces.map(w=>'<li><strong>'+esc(kinds[w.kind]??w.kind)+'</strong><span>修订 '+w.revision+' · '+esc(time(w.updatedAt))+'</span></li>').join(''):'<li>尚未保存专业工作区。模型和原件的保存记录见各自工作区。</li>')+'</ul><p class="project-local-note">模型更新后，专业工作区会保留原输入，需明确重新绑定并重算。保存记录不代表工程校审通过。</p></section><section><h2>项目设置</h2><form id="platform-project-settings"><label>项目名称<input name="name" maxlength="200" required value="'+esc(project.name)+'"></label><label>当前阶段<select name="stage">'+stageOptions(project.stage)+'</select></label><button type="submit">保存项目设置</button></form><details class="project-identities"><summary>项目身份与关联来源</summary><p>项目 ID：<code>'+esc(project.id)+'</code></p><ul>'+project.aliases.map(a=>'<li>'+esc(kinds[a.kind]??a.kind)+' · <code>'+esc(a.id)+'</code></li>').join('')+'</ul></details></section></div>';
    overview.querySelector('#platform-project-settings').addEventListener('submit',guarded(async event=>{
      event.preventDefault();const data=new FormData(event.currentTarget);
      const updated=await library.update(project.id,{name:String(data.get('name')).trim(),stage:String(data.get('stage'))},{expectedRevision:project.revision});
      setProjectContext(updated);await refresh();
    }));
  }
  async function refresh(){
    const token=++refreshToken,library=await getPlatformLibrary(),context=readPlatformProjectContext(),all=await library.list();
    const project=context.projectId?await library.get(context.projectId):null;
    if(context.projectId&&!project)throw new Error('当前项目在此浏览器不存在。请选择已有项目或恢复原件；未载入其他项目。');
    if(project&&context.buildingDocumentId)projectBuildingId(project,context.buildingDocumentId);
    if(token!==refreshToken)return;
    projects=all;current=project;
    const models=project?.aliases.filter(a=>a.kind==='building'&&a.scope==='local')??[];
    modelPicker.hidden=models.length<2;
    if(models.length>1){
      const {openBuildingLibrary}=await import('./core/building-library.js'),documents=await openBuildingLibrary();
      try{const rows=await documents.list();$('platform-model-picker').innerHTML='<option value="">请明确选择模型</option>'+models.map(a=>'<option value="'+esc(a.id)+'"'+(a.id===context.buildingDocumentId?' selected':'')+'>'+esc(rows.find(row=>row.id===a.id)?.name??a.id)+'</option>').join('');}finally{documents.close();}
    }
    $('platform-project-picker').innerHTML='<option value="">全部本机项目</option>'+projects.map(p=>'<option value="'+esc(p.id)+'"'+(p.id===current?.id?' selected':'')+'>'+esc(p.name)+'</option>').join('');
    $('platform-project-context').textContent=current?current.name+' · '+current.stage+' '+(stages.find(s=>s[0]===current.stage)?.[1]??'')+' · 本机项目':'尚未选择项目 · 选择项目后可在各工作区持续工作';
    syncNavigation();rewriteLinks();await renderOverview(library,current);
    if(current&&['bim.html','building.html'].includes(page)&&!models.length)await showModelConnection();
  }
  function openDialog(){dialog.querySelector('.project-dialog-error').hidden=true;dialog.showModal();$('platform-project-name').focus();}
  $('platform-project-new').addEventListener('click',openDialog);
  $('platform-project-cancel').addEventListener('click',()=>dialog.close());
  $('platform-project-create').addEventListener('submit',async event=>{
    event.preventDefault();const submit=event.currentTarget.querySelector('[type=submit]');submit.disabled=true;
    try{
      await prepareProjectNavigation('./index.html');
      const project=await(await getPlatformLibrary()).create({name:$('platform-project-name').value.trim(),stage:$('platform-project-stage').value});
      location.assign(projectHref(new URL('./index.html',location.href),project));
    }catch(error){const message=dialog.querySelector('.project-dialog-error');message.hidden=false;message.textContent=error.message;}
    finally{submit.disabled=false;}
  });
  $('platform-project-picker').addEventListener('change',guarded(async()=>{
    const id=$('platform-project-picker').value,p=id?await(await getPlatformLibrary()).get(id):null;
    if(id&&!p)throw new Error('该项目已不存在，请刷新项目列表。');
    try{await navigate(projectHref(new URL('./index.html',location.href),p),{followCurrent:false});}catch(error){$('platform-project-picker').value=current?.id??'';throw error;}
  }));
  $('platform-model-picker').addEventListener('change',guarded(async()=>{
    const id=$('platform-model-picker').value;if(!id)return;
    const project=await(await getPlatformLibrary()).get(readPlatformProjectContext().projectId);projectBuildingId(project,id);
    await navigate(projectHref(location.href,project,{buildingDocumentId:id}),{followCurrent:false});
  }));
  doc.addEventListener('click',event=>{
    const anchor=event.target.closest?.('a[href]');
    if(!anchor||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||anchor.hasAttribute('download')||(anchor.target&&anchor.target!=='_self'))return;
    const url=new URL(anchor.href,location.href);
    if(url.origin!==location.origin||!PROJECT_PAGES.has(url.pathname.split('/').pop()||'index.html')||url.href===location.href||(url.pathname===location.pathname&&url.search===location.search&&url.hash))return;
    const taskURL=['agent.html','mission.html','building-mission.html'].includes(url.pathname.split('/').pop())&&url.searchParams.has('id');
    event.preventDefault();navigate(url.href,{followCurrent:!taskURL&&!anchor.hasAttribute('data-project-explicit')&&!anchor.hasAttribute('data-project-list')}).catch(showError);
  });
  doc.addEventListener('tensorarchitect:project-context',()=>refresh().catch(showError));
  doc.addEventListener('tensorarchitect:project-workspace-saved',()=>refresh().catch(showError));
  doc.addEventListener('tensorarchitect:project-model-required',()=>showModelConnection().catch(showError));
  addEventListener('hashchange',()=>{menu.open=false;syncNavigation();rewriteLinks();});
  const observer=new MutationObserver(records=>{if(records.some(r=>r.addedNodes.length))rewriteLinks();});observer.observe(doc.body,{childList:true,subtree:true});

  async function showModelConnection(){
    if(association)return;const project=current??await(await getPlatformLibrary()).get(readPlatformProjectContext().projectId);if(!project||association)return;
    if(projectBuildingId(project))return;
    doc.documentElement.classList.add('project-model-missing');
    association=doc.createElement('section');association.id='project-model-connection';association.className='project-model-connection';
    association.innerHTML='<p class="project-eyebrow">PROJECT MODEL</p><h1>为此项目关联模型</h1><p>“'+esc(project.name)+'”尚未关联建筑 / BIM 文档。可以选取本机已有模型、导入项目文件，或明确从可编辑模板起步。</p><label>本机已有模型<select id="project-model-select"><option value="">正在读取…</option></select></label><div class="project-model-actions"><button type="button" id="project-model-link">关联所选模型</button><label class="project-file-button">导入建筑 / BIM JSON<input id="project-model-file" type="file" accept=".json,application/json"></label></div><hr><h2>从模板开始</h2><p>模板包含合成的场地、楼层和空间，仅用于起步编辑。需要按工程实际条件逐项调整。</p><button type="button" id="project-model-template">从可编辑模板建立模型</button><p id="project-model-message" role="status"></p>';
    shell.after(association);
    const {openBuildingLibrary}=await import('./core/building-library.js'),buildingLibrary=await openBuildingLibrary();
    const records=await buildingLibrary.list();buildingLibrary.close();
    $('project-model-select').innerHTML='<option value="">选择已有模型</option>'+records.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.name)+' · 修订 '+r.revision+'</option>').join('');
    const action=fn=>async()=>{const buttons=[...association.querySelectorAll('button,input')];buttons.forEach(b=>b.disabled=true);try{await fn();}catch(error){$('project-model-message').textContent=error.message;}finally{buttons.forEach(b=>b.disabled=false);}};
    async function attach(record){
      const library=await getPlatformLibrary(),latest=await library.get(project.id),alias={kind:'building',id:record.id,scope:'local'},owner=await library.findByAlias(alias);
      if(owner&&owner.id!==project.id)throw new Error('这个模型已经属于“'+owner.name+'”。请从项目列表进入该项目；若需要独立副本，请先导出并重新导入。');
      if(projectBuildingId(latest)&&projectBuildingId(latest)!==record.id)throw new Error('另一页面已经为此项目关联模型，请刷新后继续。');
      const updated=owner?latest:await library.linkAlias(project.id,alias,{expectedRevision:latest.revision});
      setProjectContext(updated,{buildingDocumentId:record.id});await navigate(projectHref(new URL('./'+page,location.href),updated));
    }
    $('project-model-link').addEventListener('click',action(async()=>{
      const id=$('project-model-select').value;if(!id)throw new Error('请先选择本机模型。');const library=await openBuildingLibrary();try{const record=await library.get(id);if(!record)throw new Error('所选模型已不存在。');await attach(record);}finally{library.close();}
    }));
    $('project-model-file').addEventListener('change',action(async()=>{
      const file=$('project-model-file').files?.[0];if(!file)return;
      const {parseBuildingProject,BUILDING_PROJECT_MAX_BYTES}=await import('./core/building-io.js');if(file.size>BUILDING_PROJECT_MAX_BYTES)throw new Error('模型 JSON 超过 32 MiB 的当前导入范围。');
      const text=await file.text(),model=parseBuildingProject(text),library=await openBuildingLibrary();
      try{const record=await library.create(model,{origin:{kind:'import',filename:file.name}});await attach(record);}finally{library.close();}
    }));
    $('project-model-template').addEventListener('click',action(async()=>{
      const {createBimProject}=await import('./core/bim-model.js'),library=await openBuildingLibrary();
      try{const model=createBimProject({name:project.name+' · 待调整模板'});const record=await library.create(model,{origin:{kind:'template',synthetic:true}});await attach(record);}finally{library.close();}
    }));
  }
  try{await refresh();}catch(error){showError(error);$('platform-project-context').textContent='项目上下文未能载入，原有资料没有替换。';}
  enhanceSourceDownloads(doc).catch(()=>{});
  return {refresh,current:()=>current};
}

export async function enhanceSourceDownloads(doc) {
  const anchors=[...doc.querySelectorAll('a[href]')].filter(a=>/\/TensorArchitect-v[0-9A-Za-z._-]+-source\.zip$/.test(new URL(a.href,location.href).pathname));
  for(const anchor of anchors){
    if(anchor.dataset.sourceDistribution)continue;anchor.dataset.sourceDistribution='loading';
    const main=new URL(anchor.href,location.href);if(main.origin!==location.origin)continue;
    const response=await fetch(main.href.replace(/-source\.zip$/,'-source-distribution.json'));if(!response.ok)continue;
    const distribution=await response.json();if(!Array.isArray(distribution.packages))continue;
    const box=doc.createElement('span');box.className='project-source-downloads';
    box.append(doc.createTextNode('完整源码另需：'));
    for(const p of distribution.packages.filter(p=>p.role==='vendor')){
      if(!/^TensorArchitect-v[0-9A-Za-z._-]+-source-vendor-\d+\.zip$/.test(p.name))throw new Error('源码配套包名称无效');
      const a=doc.createElement('a');a.href=new URL(p.name,main).href;a.textContent='配套包 '+p.name.match(/vendor-(\d+)/)[1]+'（'+(p.bytes/1024/1024).toFixed(1)+' MiB）';a.setAttribute('download','');box.append(a);
    }
    const help=doc.createElement('a');help.href=main.href.replace(/-source\.zip$/,'-source-README.txt');help.textContent='校验与恢复说明';box.append(help);
    anchor.after(box);anchor.dataset.sourceDistribution='ready';
  }
}

if(typeof document!=='undefined'&&document.body)mountProjectShell().catch(error=>{const p=document.createElement('p');p.className='project-shell-error';p.setAttribute('role','alert');p.textContent='项目导航未能启动：'+error.message;document.body.prepend(p);});
