// Render only text nodes from project data. The controller separately verifies
// the selection and the exact saved document before any workspace mutation.
export const selectableImpactTask=t=>t.enabled&&t.versionStale&&!t.missingRefs.length;

export function renderImpactPanel(doc,panel,{preview,workspace,onApply,onDownload}){
 const {impact:p}=preview;
 const tasks=new Map(workspace.tasks.map(t=>[t.id,t]));
 const affected=p.tasks.filter(t=>t.versionStale||t.missingRefs.length||t.upstreamStaleIds.length||t.changedRefs.length||t.changedLevelRefs.length||t.changedBuildingRefs.length);
 const el=(tag,text,cls)=>{
  const n=doc.createElement(tag);
  if(text!==undefined)n.textContent=text;
  if(cls)n.className=cls;
  return n;
 };
 const button=(text,cls,action)=>{
  const b=el('button',text,'button '+cls);b.type='button';b.onclick=action;return b;
 };
 const title=el('h3',`模型修订 ${p.previousRevision} → ${p.currentRevision}`);
 title.id='impact-title';
 const rows=el('div',undefined,'impact-rows'),actions=el('div',undefined,'action-row'),checks=[];
 const count=el('span');count.setAttribute('role','status');
 const selected=()=>checks.filter(c=>c.checked).map(c=>c.value);
 const apply=button('重绑所选并运行设计','primary',async()=>{
  const ids=selected();if(!ids.length||apply.disabled)return;
  apply.disabled=true;
  for(const c of checks)c.disabled=true;
  await onApply(ids);
 });
 apply.id='production-impact-apply';
 const update=()=>{const n=selected().length;apply.disabled=!n;count.textContent=`已选 ${n} / ${checks.length} 项`;};
 for(const t of affected){
  const row=el('label',undefined,'impact-row'),text=el('span');
  const status=!t.enabled?'已停用':t.missingRefs.length?'引用缺失':t.versionStale?'待重绑':'需复核';
  const notes=[],task=tasks.get(t.id);
  if(task&&hasCalculationSource(task)&&!task.input.basis.source?.trim())notes.push('请核对计算依据来源或其输入绑定');
  for(const [name,ids] of [['已变更',t.changedRefs],['所在楼层有变化',t.changedLevelRefs],['所属建筑有变化',t.changedBuildingRefs],['需修复引用',t.missingRefs],['上游待重绑',t.upstreamStaleIds]]){
   if(ids.length)notes.push(name+' · '+ids.join('、'));
  }
  const c=el('input');c.type='checkbox';c.value=t.id;c.disabled=!selectableImpactTask(t);
  if(!c.disabled){checks.push(c);c.onchange=update;}
  text.append(el('strong',task?.title||t.id),el('small',t.id+'　'+(notes.join('　')||'模型已换版，请核对任务输入')));
  row.append(c,text,el('span',status,'impact-tag'+(t.missingRefs.length?' missing':'')));rows.append(row);
 }
 update();
 const summary=el('p',`${p.changes.length} 项对象或来源记录差异 · ${affected.length} 项任务需核对 · ${affected.filter(t=>t.missingRefs.length).length} 项引用缺失`);
 const hint=el('p',checks.length?'仅重绑勾选的任务，依据恢复为暂定。运行时检查全部启用任务，未重绑的旧任务仍过期，其下游可能受阻。':'没有可重绑的任务。请检查缺失引用、启用状态及上游任务。');
 if(checks.length)actions.append(apply,count);
 actions.append(button('下载变更清单','secondary',onDownload));
 panel.replaceChildren(title,summary,rows,hint,actions);
 panel.hidden=false;
}

// A provenance note belongs to the task. A solver's basis.source is a
// separate input, even when the user deliberately chooses the same text.
export function hasCalculationSource(task){
 const basis=task.input?.basis;
 return !!basis&&Object.hasOwn(basis,'source')&&(basis.source===null||typeof basis.source==='string');
}
export function applyTaskSource(controller,taskId){
 const state=controller.state(),task=state.workspace.tasks.find(t=>t.id===taskId);
 if(state.invalidCount||state.busy||state.exporting)throw new Error('请先完成编辑、运行或导出。');
 if(!task||!hasCalculationSource(task))throw new Error('任务没有独立的计算依据来源。');
 if(!task.basis.source?.trim())throw new Error('请先填写任务来源，再核对它是否适合作为计算依据。');
 if(task.input.basis.source?.trim())throw new Error('已有计算依据，请核对后在计算依据来源栏手动修改。');
 if(task.bindings.some(b=>b.targetPath[0]==='basis'&&(b.targetPath.length===1||b.targetPath[1]==='source')))throw new Error('计算依据由输入绑定提供，请先核对绑定来源。');
 return controller.edit(w=>{
  const t=w.tasks.find(x=>x.id===taskId);
  t.input.basis.source=t.basis.source.trim();
  t.basis.status='provisional';
 },{clearEditors:['task:'+taskId+':input']});
}
