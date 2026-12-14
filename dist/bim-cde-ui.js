import {browserUUID} from './core/browser-ids.js';
/** CDE controls keep the viewed revision as the compare-and-swap precondition. */
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const table=(head,rows)=>`<div class="table-scroll"><table><thead><tr>${head.map(x=>`<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(x=>`<td>${x}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`;
const roles={owner:'所有者',editor:'编辑',reviewer:'协调',viewer:'查看'};
const statuses={queued:'排队',running:'执行中',completed:'已完成',failed:'失败',cancelled:'已取消',open:'待处理','in-progress':'处理中',resolved:'已解决',accepted:'已接受'};
const pureIssue=issue=>Object.fromEntries(['id','title','status','priority','discipline','assignedTo','description','elementIds','createdAt','modifiedAt','comments','viewpoint'].map(k=>[k,issue[k]]));

export function installBimCdeUI({documentRoot:doc,state,download,toast,attempt,clean,openExample,getDocumentId,restoreDrafts,captureDrafts}){
  const $=id=>doc.getElementById(id);
  let active=null,memberRows=[],issueRows=[],jobRows=[],requestEpoch=0,currentUser='',editor=null,busy=false,memberObserved=null;
  const bindingKey=documentId=>'tensorarchitect:cde:binding:'+documentId;
  function savedBinding(documentId){
    try{
      const record=JSON.parse(sessionStorage.getItem(bindingKey(documentId)));
      if(record?.documentId===documentId&&typeof record.userId==='string'&&typeof record.workspaceId==='string'&&typeof record.modelId==='string'&&Number.isSafeInteger(record.revision)&&record.revision>0)return record;
    }catch{}
    return null;
  }
  function rememberBinding({workspaceId,modelId,revision,documentId}){
    if(!currentUser||!documentId||!modelId)return;
    try{sessionStorage.setItem(bindingKey(documentId),JSON.stringify({userId:currentUser,workspaceId,modelId,revision,documentId}));}catch{}
  }
  const pendingJobRequests=new Map();
  function jobRequestId(key){
    let pending=pendingJobRequests.get(key);
    if(!pending){try{pending=sessionStorage.getItem(key);}catch{}}
    if(!pending)pending=browserUUID();
    pendingJobRequests.set(key,pending);
    try{sessionStorage.setItem(key,pending);}catch{}
    return pending;
  }
  const on=(id,event,fn)=>$(id).addEventListener(event,e=>{if(event==='submit')e.preventDefault();attempt(()=>fn(e));});
  const formValues=form=>Object.fromEntries(new FormData(form));
  async function submitting(form,task){
    if(form.dataset.submitting==='true')throw new Error('此表单正在保存，请稍候。');
    const controls=[...form.elements].map(control=>[control,control.disabled]);form.dataset.submitting='true';form.setAttribute('aria-busy','true');
    for(const [control]of controls)control.disabled=true;
    try{return await task();}finally{for(const [control,disabled]of controls)control.disabled=disabled;delete form.dataset.submitting;form.removeAttribute('aria-busy');}
  }
  async function api(path,{method='GET',body}={}){
    const response=await fetch('/api/cde'+path,{method,headers:body?{'content-type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})});
    let value;try{value=await response.json();}catch{throw new Error('团队接口不可达，请检查云端连接；本地项目仍然保留。');}
    if(!response.ok)throw new Error(value.error?.message||'云端操作未完成');
    return value;
  }
  async function all(path,key){
    const output=[];let cursor=null;
    for(let page=0;page<100;page++){
      const value=await api(path+(path.includes('?')?'&':'?')+'limit=200'+(cursor?'&cursor='+encodeURIComponent(cursor):''));
      output.push(...(value[key]??[]));if(!value.truncated)return output;
      if(!value.nextCursor)throw new Error('云端结果尚未全部读取，请缩小范围或稍后刷新。');
      cursor=value.nextCursor;
    }
    throw new Error('云端分页数量超过本次显示范围，未把不完整结果作为完整列表。');
  }
  const modelBase=()=>{
    if(!active?.modelId)throw new Error('请先保存或打开云端模型。');
    if(active.documentId!==getDocumentId())throw new Error('当前本机文档与云端模型的绑定已变化，请重新打开或另存。');
    return '/workspaces/'+active.workspaceId+'/models/'+active.modelId;
  };
  const captureTarget=()=>active?{...active,epoch:requestEpoch,currentDocumentId:getDocumentId()}:null;
  const isCurrent=target=>!!target&&requestEpoch===target.epoch&&active?.workspaceId===target.workspaceId&&active?.modelId===target.modelId&&active?.revision===target.revision&&getDocumentId()===target.currentDocumentId;
  const requireCurrent=target=>{if(!isCurrent(target))throw new Error('云端操作的目标已变化，已停止继续套用旧请求。');};
  function currentLabel(){
    $('cde-current').textContent=active?`${active.name||active.workspaceId} · ${active.modelId?'模型 '+active.modelId+' · 已读版本 '+active.revision:'下次保存将创建独立云端模型'}`:'先选择工作空间。';
  }
  function renderIssues(){
    $('cde-issues').innerHTML=table(['问题','状态','模型版本 / 议题修订','操作'],issueRows.map(issue=>[esc(issue.title),esc(statuses[issue.status]??issue.status),`${issue.modelRevision} / ${issue.revision}`,`<button class="button" data-cde-issue="${esc(issue.id)}">查看与处理</button>`]));
    if(editor){
      $('cde-issues').insertAdjacentHTML('beforeend',`<form id="cde-issue-edit" data-workspace-draft="${esc(active.workspaceId+':'+active.modelId+':'+editor.id+':'+editor.revision)}" class="reference-card"><h3>${esc(editor.title)}</h3><p>${esc(editor.description)}</p><p class="workspace-note">绑定模型版本 ${editor.modelRevision} · 议题修订 ${editor.revision}。已有讨论会完整保留。</p><label class="field"><span>处理状态</span><select name="status">${['open','in-progress','resolved','accepted'].map(s=>`<option value="${s}" ${s===editor.status?'selected':''}>${statuses[s]}</option>`).join('')}</select></label><label class="field"><span>负责人</span><input name="assignedTo" value="${esc(editor.assignedTo)}"></label><label class="field"><span>补充处理说明</span><textarea name="comment" rows="3"></textarea></label><button class="button primary" type="submit">保存议题修订</button><div>${editor.comments.map(c=>`<p><strong>${esc(c.author)}</strong> ${esc(c.text)}<small>${esc(c.createdAt)}</small></p>`).join('')}</div></form>`);
      restoreDrafts($('cde-issue-edit'));
    }
  }
  function renderJobs(){
    $('cde-jobs').innerHTML=table(['任务','状态','模型版本','操作'],jobRows.map(job=>[esc(job.kind)+'<small>'+esc(job.id)+'</small>',esc(statuses[job.status]??job.status)+(job.cancellationRequested?' · 已请求取消':'')+`<small>投递：${esc(job.dispatchState)}</small>`,esc(job.modelId)+' / r'+job.modelRevision+(job.currentModelVersion===false?' · 历史（当前 r'+job.currentModelRevision+'）':''),`${job.status==='queued'?`<button class="button" data-cde-job="${esc(job.id)}" data-action="dispatch">重新投递</button>`:''}${['queued','running'].includes(job.status)?`<button class="button" data-cde-job="${esc(job.id)}" data-action="cancel">取消</button>`:''}${job.resultAvailable?`<button class="button" data-cde-job="${esc(job.id)}" data-action="result">下载结果</button>`:''}${job.errorCode?'<small>'+esc(job.errorCode)+'</small>':''}`]));
  }
  async function loadWorkspace(id,name){
    const epoch=++requestEpoch,previous=active?.workspaceId===id?active:null;
    if(!previous){captureDrafts($('cde-issue-edit'));clean($('cde-member'));$('cde-member').reset();memberObserved=null;memberRows=[];issueRows=[];jobRows=[];editor=null;for(const key of ['cde-models','cde-members','cde-issues','cde-jobs','cde-audit'])$(key).innerHTML='<p class="workspace-note">正在读取所选工作空间…</p>';}
    active={workspaceId:id,name:name||previous?.name||id,modelId:previous?.modelId??null,revision:previous?.revision??null,documentId:previous?.documentId??null};
    currentLabel();
    const [models,members,audit,jobs]=await Promise.all([all('/workspaces/'+id+'/models','models'),api('/workspaces/'+id+'/members'),all('/workspaces/'+id+'/audit','events'),all('/workspaces/'+id+'/jobs','jobs')]);
    if(epoch!==requestEpoch)return;
    $('cde-models').innerHTML=table(['模型','云端最新修订','操作'],models.map(m=>[esc(m.name),m.revision,`<button class="button" data-cde-model="${esc(m.id)}">打开</button><button class="button" data-cde-history="${esc(m.id)}">版本</button>`]));
    memberRows=members.members;if($('cde-member').dataset.dirty!=='true')observeMember();
    $('cde-members').innerHTML=table(['身份','角色 / 修订'],memberRows.map(m=>[esc(m.userId),`${roles[m.role]} / ${m.revision}`]));
    $('cde-audit').innerHTML=table(['时间','操作','对象'],audit.map(e=>[esc(e.createdAt),esc(e.action),esc(e.objectId)]));
    jobRows=jobs;renderJobs();
    if(active.modelId){
      const read=await all('/workspaces/'+id+'/models/'+active.modelId+'/issues','issues');
      if(epoch!==requestEpoch)return;issueRows=read;
    }else{issueRows=[];editor=null;}
    renderIssues();currentLabel();
  }
  async function refresh({reloadActive=true}={}){
    const epoch=requestEpoch,documentId=getDocumentId(),status=await api('/status');
    if(epoch!==requestEpoch||documentId!==getDocumentId())return;
    if(currentUser&&currentUser!==status.userId){
      active=null;editor=null;memberRows=[];jobRows=[];issueRows=[];
      for(const id of ['cde-models','cde-members','cde-issues','cde-jobs','cde-audit','cde-workspaces'])$(id).textContent='';
      currentLabel();
    }
    currentUser=status.userId;
    $('cde-status').textContent=status.available?`已连接 · ${status.storage==='d1-chunked'?'小模型云端存储':'云端对象存储'} · 单版本 ${Math.round(status.maxSnapshotBytes/1048576)} MiB · ${status.queueConfigured?'后台任务已连接':'后台队列待配置'} · 当前身份 ${status.userId}`:`团队存储待配置：${status.missing.join('、')}`;
    if(!status.available)return;
    const spaces=await all('/workspaces','workspaces');
    if(epoch!==requestEpoch||documentId!==getDocumentId()||currentUser!==status.userId)return;
    $('cde-workspaces').innerHTML=spaces.map(w=>`<button class="button full" data-cde-space="${esc(w.id)}" data-name="${esc(w.name)}">${esc(w.name)} · ${roles[w.role]}</button>`).join('')||'<p class="workspace-note">可以创建工作空间，当前没有可访问的团队记录。</p>';
    if(active&&reloadActive){await loadWorkspace(active.workspaceId,active.name);return;}
    const saved=savedBinding(documentId);
    const memberSpace=spaces.find(space=>space.id===saved?.workspaceId);
    if(!active&&reloadActive&&saved?.userId===currentUser&&memberSpace){
      active={workspaceId:memberSpace.id,name:memberSpace.name,modelId:saved.modelId,revision:saved.revision,documentId};
      await loadWorkspace(memberSpace.id,memberSpace.name);
    }
  }
  on('cde-refresh','click',refresh);
  doc.querySelector('[data-page="cloud"]')?.addEventListener('click',()=>{if(!active&&savedBinding(getDocumentId()))attempt(()=>refresh());});
  on('cde-workspace-create','submit',async e=>{const epoch=requestEpoch,documentId=getDocumentId(),name=formValues(e.target).name,data=await api('/workspaces',{method:'POST',body:{name}});if(formValues(e.target).name===name)clean(e.target);await refresh({reloadActive:false});if(epoch===requestEpoch&&documentId===getDocumentId())await loadWorkspace(data.workspace.id,data.workspace.name);else toast('新工作空间已创建，当前选择保持不变。');});
  on('cde-workspaces','click',e=>{const b=e.target.closest('[data-cde-space]');if(b)return loadWorkspace(b.dataset.cdeSpace,b.dataset.name);});
  on('cde-model-save','submit',async e=>{
    if(busy)throw new Error('当前版本正在保存，请稍候。');if(!active)throw new Error('请先选择工作空间。');
    if(active.documentId&&active.documentId!==getDocumentId())render();
    const documentId=getDocumentId(),target=captureTarget(),project=structuredClone(state.project),base='/workspaces/'+target.workspaceId+'/models',name=formValues(e.target).name||project.name;
    return submitting(e.target,async()=>{busy=true;try{
      const data=await api(base+(target.modelId?'/'+target.modelId:''),{method:target.modelId?'PUT':'POST',body:{name,project,...(target.modelId?{expectedRevision:target.revision}:{})}});
      if(isCurrent(target)){active.modelId=data.model.id;active.revision=data.model.revision;active.documentId=documentId;rememberBinding(active);clean(e.target);await loadWorkspace(target.workspaceId,target.name);}
      toast('已保存请求时的模型修订 '+project.revision+' 为云端版本 '+data.model.revision+'；历史记录已保留。');
    }finally{busy=false;}});
  });
  on('cde-models','click',async e=>{
    const b=e.target.closest('[data-cde-model],[data-cde-history],[data-cde-version]');if(!b||!active)return;
    const target=captureTarget(),wid=target.workspaceId,name=target.name,id=b.dataset.cdeModel??b.dataset.cdeHistory??b.dataset.cdeVersion,base='/workspaces/'+wid+'/models/'+id;
    if(b.dataset.cdeHistory){
      const versions=await all(base+'/versions','versions');if(!isCurrent(target))return;$('cde-models').querySelector('[data-version-list]')?.remove();
      $('cde-models').insertAdjacentHTML('beforeend','<div data-version-list><h3>不可变历史版本</h3>'+table(['版本','时间','SHA-256','操作'],versions.map(v=>[v.revision,esc(v.createdAt),`<small class="mono">${esc(v.sha256)}</small>`,`<button class="button" data-cde-version="${esc(id)}" data-revision="${v.revision}">恢复为本机副本</button>`]))+'</div>');return;
    }
    const historical=!!b.dataset.cdeVersion,data=await api(base+(historical?'/versions/'+b.dataset.revision:''));
    if(!isCurrent(target))return;
    await openExample(data.project,{guard:()=>isCurrent(target),beforeNavigate:documentId=>{
      if(!historical)rememberBinding({workspaceId:wid,modelId:id,revision:data.model.revision,documentId});
    }});
    if(active?.workspaceId!==wid)return;active={workspaceId:wid,name,modelId:historical?null:id,revision:historical?null:data.model.revision,documentId:historical?null:getDocumentId()};if(!historical)rememberBinding(active);editor=null;
    await loadWorkspace(wid,name);toast(historical?'历史版本已恢复为独立本机副本；云端头版本保持原记录。':'已打开云端模型版本 '+data.model.revision);
  });
  function observeMember(){const userId=$('cde-member').elements.userId.value;memberObserved={workspaceId:active?.workspaceId,userId,revision:memberRows.find(m=>m.userId===userId)?.revision??null};}
  on('cde-member','input',e=>{if(e.target.name==='userId')observeMember();});
  on('cde-member','submit',async e=>{
    if(!active)throw new Error('请先选择工作空间。');const value=formValues(e.target);const target=captureTarget();if(memberObserved?.userId!==value.userId||memberObserved?.workspaceId!==target.workspaceId)observeMember();
    return submitting(e.target,async()=>{await api('/workspaces/'+target.workspaceId+'/members',{method:'PUT',body:{...value,...(memberObserved.revision!==null?{expectedRevision:memberObserved.revision}:{})}});
    if(isCurrent(target)){clean(e.target);await loadWorkspace(target.workspaceId,target.name);}toast('成员权限已保存到原工作空间。');});
  });
  on('cde-sync-issues','click',async()=>{
    const base=modelBase(),target=captureTarget(),known=new Set(issueRows.map(i=>i.id)),model=await api(base+'/versions/'+target.revision);requireCurrent(target);let added=0,existing=0;
    for(const issue of model.project.bim?.issues??[]){
      requireCurrent(target);if(known.has(issue.id)){existing++;continue;}
      await api(base+'/issues',{method:'POST',body:{issue,modelRevision:target.revision}});added++;
    }
    if(isCurrent(target))await loadWorkspace(target.workspaceId,target.name);toast(`从已保存版本发布 ${added} 个新问题；${existing} 个既有议题保留讨论，请用“查看与处理”更新。`);
  });
  on('cde-issues','click',e=>{const id=e.target.closest('[data-cde-issue]')?.dataset.cdeIssue;if(!id)return;captureDrafts($('cde-issue-edit'));editor=structuredClone(issueRows.find(i=>i.id===id));renderIssues();});
  on('cde-issues','submit',async e=>{
    if(e.target.id!=='cde-issue-edit'||!editor)return;const target=captureTarget(),base=modelBase(),value=formValues(e.target),date=new Date().toISOString(),source=editor,issue={...pureIssue(source),status:value.status,assignedTo:value.assignedTo,modifiedAt:date};
    if(value.comment.trim())issue.comments=[...issue.comments,{id:'COMMENT-'+browserUUID(),author:currentUser,text:value.comment.trim(),createdAt:date}];
    return submitting(e.target,async()=>{const saved=await api(base+'/issues',{method:'POST',body:{issue,modelRevision:source.modelRevision,expectedIssueRevision:source.revision}});
    if(isCurrent(target)&&editor?.id===source.id&&editor?.revision===source.revision&&$('cde-issue-edit')===e.target){clean(e.target);editor=saved.issue;await loadWorkspace(target.workspaceId,target.name);}toast('议题修订和讨论已保存到原模型版本。');});
  });
  on('cde-job','click',async()=>{
    modelBase();const target=captureTarget();
    const key='tensorarchitect:cde:job:'+JSON.stringify([currentUser,target.workspaceId,target.modelId,target.revision,'bim-checks']);
    const requestId=jobRequestId(key);
    const result=await api('/workspaces/'+target.workspaceId+'/jobs',{method:'POST',body:{kind:'bim-checks',modelId:target.modelId,modelRevision:target.revision,requestId}});
    if(pendingJobRequests.get(key)===requestId)pendingJobRequests.delete(key);
    try{if(sessionStorage.getItem(key)===requestId)sessionStorage.removeItem(key);}catch{}
    if(isCurrent(target))await loadWorkspace(target.workspaceId,target.name);
    toast(result.replayed?'已找回这次提交的原作业。':'任务已登记。状态变为“已完成”后可下载执行结果。');
  });
  on('cde-jobs','click',async e=>{
    const b=e.target.closest('[data-cde-job]');if(!b||!active)return;const target=captureTarget(),job=jobRows.find(j=>j.id===b.dataset.cdeJob),base='/workspaces/'+target.workspaceId+'/jobs/'+job.id;
    if(b.dataset.action==='result'){const result=await api(base+'/result');download('TensorArchitect-'+job.id+'-result.json',JSON.stringify(result,null,2),'application/json');return;}
    await api(base+'/'+b.dataset.action,{method:'POST',...(b.dataset.action==='cancel'?{body:{expectedRevision:job.revision}}:{})});if(isCurrent(target))await loadWorkspace(target.workspaceId,target.name);
  });
  on('cde-backup','click',async()=>{const data=await api(modelBase()+'/versions/'+active.revision);download('TensorArchitect-cloud-revision-'+data.model.revision+'.json',JSON.stringify(data.project,null,2),'application/json');});
  function render(){
    if(active?.modelId&&active.documentId!==getDocumentId()){
      requestEpoch++;active={workspaceId:active.workspaceId,name:active.name,modelId:null,revision:null,documentId:null};issueRows=[];editor=null;renderIssues();currentLabel();
    }
  }
  return {render,refresh};
}
