// Render only text nodes from project data. The controller separately verifies
// the selection and the exact saved document before any workspace mutation.
export const selectableImpactTask=t=>t.enabled&&t.versionStale&&!t.missingRefs.length;

export function renderImpactPanel(doc,panel,{preview,workspace,onApply,onDownload}){
 const {impact:p}=preview;
 const titles=new Map(workspace.tasks.map(t=>[t.id,t.title]));
 const affected=p.tasks.filter(t=>t.versionStale||t.missingRefs.length||t.upstreamStaleIds.length||t.changedRefs.length||t.changedLevelRefs.length);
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
  const notes=[];
  for(const [name,ids] of [['已变更',t.changedRefs],['所在楼层有变化',t.changedLevelRefs],['需修复引用',t.missingRefs],['上游待重绑',t.upstreamStaleIds]]){
   if(ids.length)notes.push(name+' · '+ids.join('、'));
  }
  const c=el('input');c.type='checkbox';c.value=t.id;c.disabled=!selectableImpactTask(t);
  if(!c.disabled){checks.push(c);c.onchange=update;}
  text.append(el('strong',titles.get(t.id)||t.id),el('small',t.id+'　'+(notes.join('　')||'模型已换版，请核对任务输入')));
  row.append(c,text,el('span',status,'impact-tag'+(t.missingRefs.length?' missing':'')));rows.append(row);
 }
 update();
 const summary=el('p',`${p.changes.length} 项模型差异 · ${affected.length} 项任务需核对 · ${affected.filter(t=>t.missingRefs.length).length} 项引用缺失`);
 const hint=el('p',checks.length?'仅重绑勾选的任务，依据恢复为暂定。运行时检查全部启用任务，未重绑的旧任务仍过期，其下游可能受阻。':'没有可重绑的任务。请检查缺失引用、启用状态及上游任务。');
 if(checks.length)actions.append(apply,count);
 actions.append(button('下载变更清单','secondary',onDownload));
 panel.replaceChildren(title,summary,rows,hint,actions);
 panel.hidden=false;
}
