import * as engine from './core/design-production.js';
import {buildingProjectKey} from './core/building-project.js';
import {createProductionCloudController} from './core/production-cloud.js';
import {ENGINEERING_DISCIPLINES} from './core/engineering-delivery.js';
import {clone,checkJSON,escapeHTML,readPath,writePath,json as prettyJSON} from './core/production-data.js';
const SESSION_FORMAT='tensorarchitect-production-session';
// Keep valid large workspaces and editors within the same raw-byte intake budget.
const json=value=>{const compact=JSON.stringify(value);return compact.length>256*1024?compact+'\n':prettyJSON(value);};
export function createProductionController(api=engine,{onChange=()=>{}}={}){
 let workspace=api.createDesignProduction(),report=null,generation=0,busy=false,exporting=false,token=0,replacementIntent=0,synthetic=false,editTexts={};
 const invalid=()=>Object.values(editTexts).filter(v=>v.error);
 const state=()=>({workspace:clone(workspace),report:clone(report),generation,busy,exporting,synthetic,editTexts:clone(editTexts),invalidCount:invalid().length,canExport:!!report&&!busy&&!exporting&&!invalid().length});
 const notify=()=>onChange(state());
 function invalidate(){generation++;report=null;}
 function edit(change,{clearEditors=[]}={}){const next=clone(workspace);invalidate();try{change(next);next.revision++;workspace=api.normalizeDesignProduction(next);for(const key of clearEditors)delete editTexts[key];return state();}finally{notify();}}
 function load(input,{isSynthetic=false}={}){workspace=api.normalizeDesignProduction(input);replacementIntent++;synthetic=isSynthetic;report=null;editTexts={};busy=false;exporting=false;token++;invalidate();notify();return state();}
 function setJSON(key,raw,change){
  if(typeof raw!=='string')throw new TypeError('编辑内容须为文字');invalidate();let error=null;
  try{if(new TextEncoder().encode(raw).length>api.PRODUCTION_MAX_BYTES)throw new RangeError('编辑内容超过16 MiB');const parsed=JSON.parse(raw),next=clone(workspace);change(next,parsed);next.revision++;workspace=api.normalizeDesignProduction(next);}catch(e){error=e.message;}
  editTexts[key]={raw,error};notify();return state();
 }
 function currentInput(){if(invalid().length)throw new TypeError('有尚未修正的 JSON 编辑，请先检查红色提示');return api.normalizeDesignProduction(workspace);}
 async function run(options={}){
  if(busy)throw new Error('当前任务尚未完成');const input=currentInput(),start=generation,current=++token;report=null;busy=true;notify();
  try{const result=await api.runDesignProduction(input,options);if(start!==generation||current!==token)return {discarded:true};workspace=input;report=result;return {discarded:false,report:clone(result)};}finally{if(current===token){busy=false;notify();}}
 }
 async function delivery(options={}){
  if(!state().canExport)throw new Error('请先运行当前输入，再导出对应成果');const input=currentInput(),start=generation,current=token;exporting=true;notify();
  try{const result=await api.createProductionDelivery(input,options);if(start!==generation||current!==token||!report)throw new Error('生成期间输入已变更，旧成果已撤销；请重新运行');if(!(result.bytes instanceof Uint8Array)||!result.bytes.length)throw new Error('没有生成有效交付包');return result;}finally{if(current===token){exporting=false;notify();}}
 }
 function rebind(){return edit(w=>{if(!w.project)throw new Error('请先导入当前模型');const key=buildingProjectKey(w.project);for(const t of w.tasks)if(t.projectKey!==null||t.objectIds.length||t.spaceIds.length||t.bindings.some(b=>b.source.kind==='project')){t.projectKey=key;t.basis.status='provisional';}});}
 function session(){return {format:SESSION_FORMAT,schemaVersion:1,workspace:clone(workspace),editTexts:clone(Object.fromEntries(Object.entries(editTexts).filter(([,v])=>v.error!==null))),synthetic};}
 function restore(value){checkJSON(value);if(value?.format!==SESSION_FORMAT||value.schemaVersion!==1)throw new TypeError('本机工作格式不支持');load(value.workspace,{isSynthetic:value.synthetic===true});for(const [key,edit] of Object.entries(value.editTexts??{})){if(typeof edit.raw!=='string')throw new TypeError('保存的编辑状态无效');const match=/^task:(.*):(input|bindings)$/.exec(key);if(['parameters','sources','reviews'].includes(key))setJSON(key,edit.raw,(w,v)=>w[key]=v);else if(match&&workspace.tasks.some(t=>t.id===match[1]))setJSON(key,edit.raw,(w,v)=>w.tasks.find(t=>t.id===match[1])[match[2]]=v);else throw new TypeError('保存的编辑字段不存在');}notify();return state();}
 function serialize(){return json(currentInput());}
 function beginReplacement(){return {intent:++replacementIntent,generation};}
 function canReplace(ticket){return !!ticket&&ticket.intent===replacementIntent&&ticket.generation===generation;}
 return {state,edit,load,setJSON,run,delivery,rebind,session,restore,serialize,beginReplacement,canReplace};
}
export async function openProductionStore(indexedDB=globalThis.indexedDB){
 if(!indexedDB)throw new Error('当前环境不支持本机保存，请下载工作区');
 const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('tensorarchitect-design-production-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('work');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(new Error('存储升级被其他页面占用'));});
 const tx=(mode,value)=>new Promise((resolve,reject)=>{const t=db.transaction('work',mode),s=t.objectStore('work'),r=mode==='readonly'?s.get('current'):s.put(value,'current');t.oncomplete=()=>resolve(r.result??null);t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error??new Error('存储中断'));});
 return {load:()=>tx('readonly'),save:value=>tx('readwrite',value),close:()=>db.close()};
}
const names={basis:'依据',source:'来源',id:'编号',name:'名称',units:'单位',project:'关联模型',modelId:'分析模型编号',memberId:'构件编号',section:'截面',widthMm:'宽度 mm',heightMm:'高度 mm',coverMm:'保护层 mm',momentDesignKNm:'设计弯矩 kN·m',occupants:'人数',areaM2:'面积 m²',voltageV:'电压 V',powerFactor:'功率因数',demandFactor:'需用系数',diameterM:'内径 m',lengthM:'长度 m',flowM3S:'流量 m³/s',pressurePa:'压力 Pa',requiredPressurePa:'所需压力 Pa',roomId:'房间编号',sourceNodeId:'源节点',temperatureC:'温度 °C',indoorTemperatureC:'室内温度 °C',source:'来源',unit:'单位',value:'值',start:'开始时间',end:'结束时间',floorAreaM2:'建筑面积 m²',sourcePressurePa:'源压力 Pa',densityKgM3:'密度 kg/m³',installedRealPowerW:'设备有功输入 W',currentA:'电流 A'};
const statusNames={calculated:'已计算',prepared:'已建模 / 已准备',imported:'已校验导入',blocked:'待补输入 / 上游阻断',stale:'模型版本待重绑',disabled:'未启用','requires-correction':'需要修正','awaiting-external':'待外部计算'};
const e=escapeHTML;
function leaves(value,path=[],out=[]){if(out.length>=120)return out;if(value!==null&&typeof value==='object'){if(path.at(-1)==='project'||path.at(-1)==='model'&&Object.keys(value).length>12)return out;for(const [key,v] of Object.entries(value))leaves(v,[...path,key],out);}else out.push({path,value});return out;}
function formatValue(value){return typeof value==='object'?JSON.stringify(value):String(value??'');}
function taskResultDetails(task){
 const value={inputSHA256:task.inputSHA256,resultSHA256:task.resultSHA256,result:task.result},compact=JSON.stringify(value);
 return compact.length<=1024*1024?'<pre>'+e(json(value))+'</pre>':'<p>完整结果较大，包含全部时段和计算记录。请下载完整 JSON；交付包同时保留全量结果、CSV 与计算书。</p><p>成果 SHA-256：'+e(task.resultSHA256)+'</p><button class="button secondary" data-download-task-result="'+e(task.id)+'">下载完整计算结果</button>';
}
function tableHTML(table,max=40){return '<div class="production-table-scroll"><table><thead><tr>'+table.columns.map(c=>'<th>'+e(c.label)+(c.unit?' / '+e(c.unit):'')+'</th>').join('')+'</tr></thead><tbody>'+table.rows.slice(0,max).map(r=>'<tr>'+table.columns.map(c=>'<td>'+e(formatValue(r[c.key]))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+(table.rows.length>max?'<p class="field-help">页面预览前 '+max+' 行，交付包包含全部 '+table.rows.length+' 行。</p>':'');}
function download(name,content,mime='application/json'){const url=URL.createObjectURL(new Blob([content],{type:mime})),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000);}
function launch(){
 const $=id=>document.getElementById(id);let controller,cloud=null,storePromise=null,lastGeneration=-1,toolFilter='all',invalidWarning=false;
 const notice=message=>{$('production-notice').textContent=message;$('production-notice').hidden=!message;};
 const error=message=>{$('production-error').textContent=message;$('production-error').hidden=!message;};
 const guarded=fn=>async(...args)=>{error('');try{return await fn(...args);}catch(err){error(err.message??String(err));}};
 function renderMeta(s){
  $('production-name').textContent=s.workspace.name;$('production-count').textContent=s.workspace.tasks.length+' 项';$('production-missing').textContent=s.workspace.parameters.filter(p=>p.status==='missing').length+' 项';
  $('production-state').textContent=s.busy?'正在运行':s.report?'已执行 '+s.report.summary.executedCount+' 项':'输入已更新，待运行';$('production-synthetic').hidden=!s.synthetic;
  $('production-model').textContent=s.workspace.project?s.workspace.project.name+' · 模型版次 '+s.workspace.project.revision+' · 工作区版次 '+s.workspace.revision:'尚未关联 BIM，可先运行独立专业计算。';
  $('production-rebind').disabled=!s.workspace.project;$('production-run').disabled=s.busy||s.exporting||s.invalidCount>0;$('production-run').textContent=s.busy?'运行中…':'运行当前设计';
  $('production-export').disabled=!s.canExport;$('production-export').textContent=s.exporting?'正在生成…':'生成 CAD / BIM 交付包';$('production-report').disabled=!s.report;
  if(lastGeneration!==s.generation){$('production-files').replaceChildren();lastGeneration=s.generation;}
  if(s.invalidCount){error('有 '+s.invalidCount+' 处 JSON 编辑无效；修改后再运行，旧成果已撤销。');invalidWarning=true;}else if(invalidWarning){error('');invalidWarning=false;}
  for(const t of s.workspace.tasks){const label=document.querySelector('[data-task-status="'+CSS.escape(t.id)+'"]');if(label){const r=s.report?.tasks.find(x=>x.id===t.id);label.textContent=r?statusNames[r.status]??r.status:'尚未运行';}}
  renderResults(s);renderCloud();
 }
 function renderTools(){const tools=engine.listProductionTools().filter(t=>toolFilter==='all'||t.discipline===toolFilter);$('production-tools').innerHTML=tools.map(t=>'<article class="production-tool"><h3>'+e(t.name)+'</h3><p>'+e(t.description)+'</p><div class="action-row"><button class="button secondary" data-add-tool="'+e(t.id)+'">添加任务</button><button class="button secondary" data-example-tool="'+e(t.id)+'">算例</button></div></article>').join('');}
 function inputForm(task){const descriptor=engine.listProductionTools().find(t=>t.id===task.toolId);return '<div class="production-form">'+leaves(task.input).filter(v=>v.path[0]!=='project'&&v.path[0]!=='units'&&!['format','schemaVersion'].includes(v.path[0])).map(v=>{
  const sample=readPath(descriptor.inputExample??{},v.path).value,kind=typeof(v.value??sample),path=v.path.join('.'),label=v.path.map(k=>names[k]??k).join(' / '),attrs=' data-input-task="'+e(task.id)+'" data-input-path="'+e(JSON.stringify(v.path))+'" data-input-kind="'+e(kind)+'"';
  if(kind==='boolean')return '<label>'+e(label)+'<select'+attrs+'><option value=""'+(v.value===null?' selected':'')+'>待填写</option><option value="true"'+(v.value===true?' selected':'')+'>是 / true</option><option value="false"'+(v.value===false?' selected':'')+'>否 / false</option></select></label>';
  if(v.value===null&&typeof sample==='object')return '';
  return '<label title="'+e(path)+'">'+e(label)+'<input'+attrs+' type="'+(kind==='number'?'number':'text')+'"'+(kind==='number'?' step="any"':'')+' value="'+e(v.value??'')+'" placeholder="待填写"></label>';
 }).join('')+'</div><p class="production-form-note">表单展示前 120 个标量字段；增删房间、构件与系统行，使用下方完整输入编辑区。</p>';}
 function renderTasks(){const s=controller.state();$('production-tasks').innerHTML=s.workspace.tasks.length?s.workspace.tasks.map(t=>{
  const inputKey='task:'+t.id+':input',bindKey='task:'+t.id+':bindings';
  return '<article class="production-task" data-task="'+e(t.id)+'"><div class="production-task-head"><div><h3>'+e(t.title)+'</h3><small>'+e(t.id)+' · '+e(t.toolId)+'</small><span class="production-badge" data-task-status="'+e(t.id)+'">尚未运行</span></div><div class="production-task-actions"><label><input type="checkbox" data-enable-task="'+e(t.id)+'"'+(t.enabled?' checked':'')+'> 启用</label><button class="button secondary" data-remove-task="'+e(t.id)+'">移除</button></div></div><label class="field"><span>输入来源</span><input data-basis-task="'+e(t.id)+'" value="'+e(t.basis.source)+'" placeholder="资料版本或暂定依据"></label><details><summary>参数表单</summary>'+inputForm(t)+'</details><details><summary>完整计算输入 JSON</summary><textarea class="production-code" rows="12" data-task-json="'+e(t.id)+'" data-task-field="input">'+e(s.editTexts[inputKey]?.raw??json(t.input))+'</textarea></details><details><summary>前置依赖与输入绑定</summary><label class="field"><span>前置任务 ID，以逗号分隔</span><input data-dependencies-task="'+e(t.id)+'" value="'+e(t.dependsOn.join(','))+'"></label><p class="field-help">参数绑定例：targetPath ["flowM3S"]，source {"kind":"parameter","id":"design-flow"}，targetUnit "m³/s"。上游结果绑定须有已实现的单位映射。需要换算时显式填写 conversion，例如 W-to-kW；平台记录来源值、换算系数和成果摘要。</p><textarea class="production-code" rows="5" data-task-json="'+e(t.id)+'" data-task-field="bindings">'+e(s.editTexts[bindKey]?.raw??json(t.bindings))+'</textarea></details></article>';
 }).join(''):'<p class="production-empty">从左侧添加专业任务，或显式载入合成算例。</p>';renderMeta(controller.state());}
 function renderParameters(){const s=controller.state();$('production-parameters').innerHTML=s.workspace.parameters.length?s.workspace.parameters.map(p=>'<div class="production-parameter"><h3>'+e(p.label)+' <small>'+e(p.id)+'</small></h3><div class="production-form"><label>参数值 / '+e(p.unit)+'<input data-param="'+e(p.id)+'" data-param-field="value" value="'+e(p.value===null?'':formatValue(p.value))+'" placeholder="留空为待补"></label><label>状态<select data-param="'+e(p.id)+'" data-param-field="status">'+[['missing','待补'],['provisional','暂定'],['confirmed','已有确认记录']].map(([v,n])=>'<option value="'+v+'"'+(p.status===v?' selected':'')+'>'+n+'</option>').join('')+'</select></label><label>来源<input data-param="'+e(p.id)+'" data-param-field="source" value="'+e(p.source)+'"></label><label>确认记录人<input data-param="'+e(p.id)+'" data-param-field="confirmedBy" value="'+e(p.confirmedBy)+'"></label></div></div>').join(''):'<p class="muted">尚未登记统一参数。名称、类型、单位及专业可在 JSON 中编辑。</p>';$('production-parameters-json').value=s.editTexts.parameters?.raw??json(s.workspace.parameters);}
 function renderResults(s){
  if(!s.report){$('production-results').innerHTML='<p class="muted">当前输入尚无有效执行结果。</p>';$('production-coverage').replaceChildren();$('production-issues').innerHTML='<p class="muted">运行后集中显示待补与复核事项。</p>';return;}
  $('production-results').innerHTML=s.report.tasks.map(t=>'<article class="production-result"><h3>'+e(t.title)+' <span class="production-badge '+(['blocked','stale','requires-correction'].includes(t.status)?'bad':'')+'">'+e(statusNames[t.status]??t.status)+'</span></h3><p>'+e(t.error?.message??'输入依据：'+t.basis.status+' · 项目关联：'+t.association)+'</p>'+(t.result?(t.result.results?.generatedProject&&t.status==='calculated'?'<p><button class="button secondary" data-download-generated-model="'+e(t.id)+'">下载含钢筋的 BIM</button></p>':'')+(t.result.tables??[]).map(tab=>'<details><summary>'+e(tab.title)+' · '+tab.rows.length+' 行</summary>'+tableHTML(tab)+'</details>').join('')+'<details><summary>完整结果与成果摘要</summary>'+taskResultDetails(t)+'</details>':'')+'</article>').join('');
  $('production-coverage').innerHTML=s.report.coverage.map(c=>'<article class="engineering-coverage-card"><h3>'+e(c.label)+'</h3><p>计算 '+c.calculatedCount+' / 任务 '+c.taskCount+' · 可用工具 '+c.availableTools.length+'</p><p class="production-coverage-note">待执行：'+e(c.missingConfiguredTools.join('、')||'本轮已配置执行')+'</p><p class="production-coverage-note">完整专业范围：'+e(c.remainingScope.join('；'))+'</p></article>').join('');
  $('production-issues').innerHTML=s.report.issues.length?s.report.issues.map(i=>'<div class="production-issue"><strong>'+e(i.taskId??i.parameterId??i.sourceId??i.kind)+'</strong> · '+e(i.message)+'</div>').join(''):'<p>本次已登记输入与支持的计算未发现阻断项，完整专业设计范围仍见上表。</p>';
 }
 function renderAll(){const s=controller.state();$('production-sources').value=s.editTexts.sources?.raw??json(s.workspace.sources);$('production-reviews').value=s.editTexts.reviews?.raw??json(s.workspace.reviews);renderTools();renderTasks();renderParameters();renderMeta(s);}
 controller=createProductionController(engine,{onChange:renderMeta});
 function renderCloud(){
  if(!cloud)return;const s=cloud.state(),p=controller.state(),list=$('production-cloud-list'),selected=list.value,revision=$('production-cloud-revisions').value;
  $('production-cloud-status').textContent=s.busy?'正在处理云端工作…':s.available===true?'云端可用 · 各访客的输入与历史版本相互隔离':s.available===false?'云端暂不可用；本机工作仍可使用，请点击刷新重试。':'尚未读取云端状态。';
  $('production-cloud-current').textContent=s.binding?s.binding.name+' · 当前云端基线第 '+s.binding.revision+' 版'+(s.binding.loadedRevision!==s.binding.revision?' · 本机载入第 '+s.binding.loadedRevision+' 版':'')+(s.dirty?' · 本机输入尚未保存到该版本':' · 当前输入已保存'):'当前输入尚未关联云端工作区。';
  list.replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent=s.workspaces.length?'请选择工作区':'当前会话尚无云端工作区';list.append(empty);
  for(const r of s.workspaces){const o=document.createElement('option');o.value=r.id;o.textContent=r.name+' · 第 '+r.revision+' 版'+(r.synthetic?' · 合成算例':'');list.append(o);}
  list.value=s.workspaces.some(r=>r.id===selected)?selected:s.binding?.id??'';
  const select=$('production-cloud-revisions');select.replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent='选择一个历史版本';select.append(blank);
  for(const r of s.history.filter(r=>r.id===list.value)){const o=document.createElement('option');o.value=String(r.revision);o.textContent='第 '+r.revision+' 版 · '+new Date(r.createdAt).toLocaleString('zh-CN')+(r.synthetic?' · 合成算例':'');select.append(o);}
  if([...select.options].some(o=>o.value===revision))select.value=revision;
  $('production-cloud-refresh').disabled=s.busy;list.disabled=s.busy;select.disabled=s.busy;
  $('production-cloud-save-copy').disabled=s.busy||s.available===false||p.invalidCount>0;
  $('production-cloud-save').disabled=s.busy||s.available===false||!s.binding||p.invalidCount>0;
  $('production-cloud-load').disabled=s.busy||!list.value;
  $('production-cloud-load-revision').disabled=s.busy||!list.value||!select.value;
 }
 async function readCloudHistory(){const documentId=$('production-cloud-list').value;if(!documentId){renderCloud();return;}await cloud.revisions(documentId);renderCloud();}
 cloud=createProductionCloudController(controller,{onChange:renderCloud});
 $('production-cloud-refresh').onclick=guarded(async()=>{await cloud.refresh();if($('production-cloud-list').value)await readCloudHistory();notice('已读取当前访客会话的云端工作区。');});
 $('production-cloud-list').onchange=guarded(readCloudHistory);
 $('production-cloud-revisions').onchange=renderCloud;
 async function loadCloud(revision){const documentId=$('production-cloud-list').value;if(!documentId)throw new Error('请先选择云端工作区');const result=await cloud.load(documentId,revision);if(result.discarded){notice('云端读取已取消，当前输入保留。');return;}$('production-cloud-list').value=result.record.id;renderAll();await readCloudHistory();notice('已载入云端第 '+result.record.revision+' 版输入，计算成果需重新生成。');}
 $('production-cloud-load').onclick=guarded(()=>loadCloud());
 $('production-cloud-load-revision').onclick=guarded(()=>loadCloud(Number($('production-cloud-revisions').value)));
 async function saveCloud(copy){const result=await cloud.save({copy});if(result.discarded){notice(result.record?'提交时的输入已保存，但当前工作区已更换；可在云端列表查看。':'云端操作已取消，当前输入保留。');return;}$('production-cloud-list').value=result.record.id;await readCloudHistory();notice('已保存云端第 '+result.record.revision+' 版'+(result.changedDuringSave?'；保存期间的新编辑仍在本机，尚未上传。':'；输入与历史版本可从列表读取。'));}
 $('production-cloud-save-copy').onclick=guarded(()=>saveCloud(true));
 $('production-cloud-save').onclick=guarded(()=>saveCloud(false));

 for(const d of ENGINEERING_DISCIPLINES){const o=document.createElement('option');o.value=d.id;o.textContent=d.label;$('production-filter').append(o);}
 $('production-filter').onchange=()=>{toolFilter=$('production-filter').value;renderTools();};
 $('production-results').onclick=guarded(event=>{const resultButton=event.target.closest('[data-download-task-result]');if(resultButton){const task=controller.state().report?.tasks.find(t=>t.id===resultButton.dataset.downloadTaskResult);if(!task?.result)throw new Error('当前成果已失效，请重新运行');download(task.id+'-complete-result.json',JSON.stringify({inputSHA256:task.inputSHA256,resultSHA256:task.resultSHA256,result:task.result})+'\n');return;}const button=event.target.closest('[data-download-generated-model]');if(!button)return;const task=controller.state().report?.tasks.find(t=>t.id===button.dataset.downloadGeneratedModel);if(task?.status!=='calculated'||!task.result?.results?.generatedProject)throw new Error('该任务没有当前可用的生成模型，请重新运行');download(task.id+'-generated-model.tensorarchitect-building.json',json(task.result.results.generatedProject));notice('已下载本次计算关联的钢筋 BIM。可在 BIM 工作台导入继续编辑；交付包同时包含该模型的 IFC。');});
 $('production-tools').onclick=guarded(event=>{const button=event.target.closest('button');if(!button)return;const toolId=button.dataset.addTool??button.dataset.exampleTool;if(!toolId)return;const s=controller.state(),existing=new Set(s.workspace.tasks.map(t=>t.id));let n=1;while(existing.has('task-'+n))n++;controller.edit(w=>w.tasks.push(engine.createProductionTask(toolId,{taskId:'task-'+n,project:w.project,example:!!button.dataset.exampleTool})));renderTasks();if(button.dataset.exampleTool)notice('该任务载入了明确标记的合成参数。用于实际设计前请替换输入来源与数值。');});
 $('production-tasks').addEventListener('input',guarded(event=>{
  const el=event.target;if(el.dataset.taskJson){const id=el.dataset.taskJson,key=el.dataset.taskField;controller.setJSON('task:'+id+':'+key,el.value,(w,v)=>{w.tasks.find(t=>t.id===id)[key]=v;w.tasks.find(t=>t.id===id).basis.status='provisional';});return;}
  if(el.dataset.inputTask){const id=el.dataset.inputTask,path=JSON.parse(el.dataset.inputPath),kind=el.dataset.inputKind,value=el.value===''?null:kind==='number'?Number(el.value):kind==='boolean'?el.value==='true':el.value;controller.edit(w=>{const task=w.tasks.find(t=>t.id===id);writePath(task.input,path,value);task.basis.status='provisional';},{clearEditors:['task:'+id+':input']});const input=$('production-tasks').querySelector('[data-task-json="'+CSS.escape(id)+'"][data-task-field="input"]');input.value=json(controller.state().workspace.tasks.find(t=>t.id===id).input);return;}
  if(el.dataset.basisTask)controller.edit(w=>{const t=w.tasks.find(t=>t.id===el.dataset.basisTask);t.basis.source=el.value;t.basis.status='provisional';});
  if(el.dataset.dependenciesTask)controller.edit(w=>w.tasks.find(t=>t.id===el.dataset.dependenciesTask).dependsOn=el.value.split(',').map(v=>v.trim()).filter(Boolean));
 }));
 $('production-tasks').addEventListener('change',guarded(event=>{const el=event.target;if(el.dataset.taskJson&&!controller.state().invalidCount){renderTasks();return;}if(el.dataset.enableTask)controller.edit(w=>w.tasks.find(t=>t.id===el.dataset.enableTask).enabled=el.checked);}));
 $('production-tasks').addEventListener('click',guarded(event=>{const b=event.target.closest('[data-remove-task]');if(b){controller.edit(w=>{w.tasks=w.tasks.filter(t=>t.id!==b.dataset.removeTask);w.reviews=w.reviews.filter(r=>r.taskId!==b.dataset.removeTask);});renderTasks();}}));
 $('production-parameters-json').addEventListener('change',()=>{if(!controller.state().invalidCount)renderParameters();});
 for(const key of ['sources','reviews','parameters']){const element=$(key==='parameters'?'production-parameters-json':'production-'+key);element.addEventListener('input',()=>controller.setJSON(key,element.value,(w,v)=>w[key]=v));}
 $('production-add-parameter').onclick=guarded(()=>{controller.edit(w=>{let n=w.parameters.length+1;while(w.parameters.some(p=>p.id==='parameter-'+n))n++;w.parameters.push({id:'parameter-'+n,label:'待补设计参数 '+n,discipline:toolFilter==='all'?'architecture':toolFilter,kind:'number',unit:'请填写单位',value:null,status:'missing',source:'',confirmedBy:'',note:''});});renderParameters();});
 $('production-parameters').addEventListener('change',guarded(event=>{const el=event.target;if(!el.dataset.param)return;controller.edit(w=>{const p=w.parameters.find(p=>p.id===el.dataset.param),key=el.dataset.paramField;if(key==='value'){p.value=el.value===''?null:p.kind==='number'?Number(el.value):p.kind==='boolean'?JSON.parse(el.value):p.kind==='json'?JSON.parse(el.value):el.value;p.status=p.value===null?'missing':'provisional';p.confirmedBy='';}else{p[key]=el.value;if(key==='status'&&p.status==='missing')p.value=null;}},{clearEditors:['parameters']});renderParameters();}));
 $('production-import').onchange=guarded(async()=>{const file=$('production-import').files[0];if(!file)return;if(file.size>engine.PRODUCTION_MAX_BYTES)throw new Error('输入文件超过16 MiB');const replacement=controller.beginReplacement(),raw=await file.text();if(!controller.canReplace(replacement)){notice('文件读取已被较新的输入操作取代，当前工作保留。');$('production-import').value='';return;}const value=JSON.parse(raw);if(value.format===engine.PRODUCTION_FORMAT){controller.load(value);cloud.detach();}else if(value.format==='tensorarchitect-engineering-workspace'){const w=engine.createDesignProduction({project:value.project,name:value.name});w.tasks=value.design.jobs.map(j=>({...engine.createProductionTask(j.toolId,{taskId:j.id,project:value.project}),input:j.input,projectKey:value.design.projectKey,objectIds:j.objectIds,spaceIds:j.spaceIds,basis:{status:value.design.basis.status,source:value.design.basis.source}}));controller.load(w);cloud.detach();notice('已转入工程任务。旧工作区的数值检查与资料档案仍保留在原文件，请在工程工作台继续核对。');}else{const project=engine.createDesignProduction({project:value}).project;controller.edit(w=>w.project=project);notice('已替换当前模型。原任务保留旧版本绑定，核对后可重新绑定。');}renderAll();$('production-import').value='';});
 $('production-new').onclick=guarded(()=>{controller.load(engine.createDesignProduction());cloud.detach();renderAll();notice('已开始空白工作区。');});
 $('production-example').onclick=guarded(async()=>{const replacement=controller.beginReplacement();const response=await fetch('./examples/design-production-workspace.json');if(!response.ok)throw new Error('合成样例暂不可读取');const raw=await response.text();if(new TextEncoder().encode(raw).length>engine.PRODUCTION_MAX_BYTES)throw new Error('样例文件超限');if(!controller.canReplace(replacement)){notice('样例读取已被较新的输入操作取代，当前工作保留。');return;}controller.load(JSON.parse(raw),{isSynthetic:true});cloud.detach();renderAll();notice('已载入全专业公共合成流程，可运行并检查实际生成的表格、系统图和交付包。');});
 $('production-rebind').onclick=guarded(()=>{controller.rebind();renderTasks();notice('相关任务已改用当前模型版本，输入依据恢复为暂定；请重新计算。');});
 $('production-run').onclick=guarded(async()=>{const result=await controller.run();if(result.discarded)notice('运行期间输入已变更，旧结果已撤销。');else notice('已执行 '+result.report.summary.executedCount+' 项任务；待补或修正项见下方清单。');});
 $('production-json').onclick=guarded(()=>download('design-production.json',controller.serialize()));
 $('production-report').onclick=guarded(()=>{const r=controller.state().report;if(r)download('production-report.html',r.html,'text/html');});
 $('production-export').onclick=guarded(async()=>{
  const d=await controller.delivery();download('TensorArchitect-Design-Production.zip',d.bytes,'application/zip');
  const batches=d.cadBatches?.batches??[];
  $('production-files').innerHTML='<div class="production-file-summary">已生成 '+d.files.length+' 个文件，其中生产图 '+d.sheets.length+' 张，ZIP '+(d.bytes.length/1024/1024).toFixed(2)+' MiB。<br>SHA-256：'+e(d.zipSHA256)+'</div>'+(batches.length?'<h3>原生 DWG 转换分包</h3><p>按转换器容量生成 '+batches.length+' 个 CAD 分包，每包保留对应 DXF、SVG、目录和摘要。在<a href="/native-dwg.html" target="_blank" rel="noopener">原生 DWG 工作台</a>逐包导入并执行转换；转换结果会记录实际回读状态。</p><div class="action-row">'+batches.map((batch,i)=>'<button class="button secondary" data-download-cad-batch="'+i+'">下载第 '+batch.batchNumber+' / '+batch.batchTotal+' 包 · '+batch.drawingCount+' 张 · '+(batch.bytes/1024/1024).toFixed(2)+' MiB</button>').join('')+'</div>':'')+(d.cadBatchIssues?.length?'<h3>需处理的分包图纸</h3>'+d.cadBatchIssues.map(issue=>'<p>'+e(issue.drawingId)+'：'+e(issue.message)+'</p>').join(''):'');
  for(const button of $('production-files').querySelectorAll('[data-download-cad-batch]'))button.onclick=guarded(()=>{const batch=batches[Number(button.dataset.downloadCadBatch)],file=d.files.find(f=>f.name===batch.name);if(!file)throw new Error('CAD 分包文件缺失，请重新生成');download(batch.name.split('/').at(-1),file.content,'application/zip');});
 });
 const getStore=()=>storePromise??=openProductionStore();
 $('production-save').onclick=guarded(async()=>{const store=await getStore();await store.save(controller.session());$('production-save-state').textContent='已保存当前输入；运行结果恢复后需重新生成';notice('当前工作和未完成的编辑已保存。');});
 $('production-restore').onclick=guarded(async()=>{const replacement=controller.beginReplacement(),store=await getStore(),value=await store.load();if(!controller.canReplace(replacement)){notice('本机恢复已被较新的输入操作取代，当前工作保留。');return;}if(!value)throw new Error('没有已保存的生产工作区');controller.restore(value);cloud.detach();renderAll();notice('已恢复输入，计算结果需重新生成。');});
 renderAll();
 void cloud.refresh().catch(()=>renderCloud());
}
if(typeof document!=='undefined'&&document.body?.hasAttribute('data-design-production'))launch();
