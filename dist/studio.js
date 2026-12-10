import {getPlatformLibrary, registerProjectNavigationGuard, announceProjectSave, projectBuildingId} from './core/project/browser-context.js';
import {readPlatformProjectContext} from './core/platform-project.js';
import {openFacadeDraft, legacyFacadeSlot} from './core/project-migration/facade-draft.js';
import {browserUUID} from './core/browser-ids.js';
import {DEFAULT_SCENE,normalizeScene,sceneKey,alignBaseline} from './core/facade-scene.js';
import {createFacadeProject,parseFacadeProject,serializeFacadeProject,validateFacadeProject,importWindowCSV,windowCsvTemplate,migrateLegacyProject,createDelivery} from './core/facade-io.js';
import {FacadeViewer} from './facade-viewer.js';
import {createDesignStudio} from './design-ui.js';

const $=id=>document.getElementById(id),clone=value=>structuredClone(value);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(value,digits=2)=>Number.isFinite(value)?value.toLocaleString('zh-CN',{maximumFractionDigits:digits,minimumFractionDigits:digits}):'—';
const pct=value=>Number.isFinite(value)?fmt(value*100,1)+'%':'—';
const clock=hour=>{const minutes=Math.round(hour*60);return String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');};
const now=()=>new Date().toISOString();
const SHADES={overhang:'水平遮阳',leftFin:'左侧翼',rightFin:'右侧翼'};
const scoped = new URL(location.href).searchParams.has('platformProject');
let project=createFacadeProject(DEFAULT_SCENE),storageBlocked=false,recoveryText='',initialError='';
let draft=null, active=!scoped, legacyPreview=null, restoring=false, standaloneNeedsSeed=false, designInputChanged=false;
if (scoped) {
  $('facade-project-drafts').hidden=false;
  try {
    const selected=readPlatformProjectContext();
    draft=await openFacadeDraft(await getPlatformLibrary(),selected.projectId);
    if (selected.buildingDocumentId) projectBuildingId(draft.owner,selected.buildingDocumentId);
    if (draft.initial) { project=draft.initial; active=true; }
  } catch (cause) {
    draft=null;
    $('facade-context-status').textContent=cause.message;
  }
} else {
  try {
    const saved=localStorage.getItem(legacyFacadeSlot);
    standaloneNeedsSeed=saved===null;
    if(saved){try{project=parseFacadeProject(saved);}catch(cause){storageBlocked=true;recoveryText=saved;initialError='本机项目无法读取，已暂停自动保存并保留原始内容。请先下载恢复文件，再打开有效项目。'+cause.message;}}
  } catch {storageBlocked=true;initialError='浏览器未允许本机存储。可以继续设计，请通过“保存文件”下载项目。';}
}
$('main').hidden=!active;
const state={page:'ai',panel:'windows',selectedWindow:project.current.windows[0].id,selectedObstacle:project.current.obstacles[0]?.id??null,
  result:null,baselineResult:null,missingIds:[],search:null,searchKey:null,worker:null,job:0,busy:false,exporting:false,overlay:false,mode:'elevation',history:[],build:{version:'0.3.0',sourceRevision:'unavailable'}};
let toastTimer,designStudio;
const viewer=new FacadeViewer($('scene-canvas'),{
  onSelectWindow:id=>selectWindow(id),onSelectObstacle:id=>selectObstacle(id)
});
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$('toast').hidden=true;},5500);}
function error(message){if(!active&&message){$('facade-context-status').textContent=message;return;}const box=$('error-banner');box.textContent=message||'';box.hidden=!message;}
function currentKey(){return sceneKey(project.current);}
function hasResult(){return !!state.result&&state.result.sceneKey===currentKey();}
function persist(){
  if(scoped){
    if(!draft||!active)return;
    $('save-status').textContent='正在保存当前项目草稿';
    const saving=draft.save(project),generation=draft.generation;
    void saving.then(revision=>{
      if(draft.generation===generation) $('save-status').textContent='当前项目已保存 · 修订 '+revision;
      announceProjectSave('facade',revision);
    }).catch(cause=>{
      if(draft.generation===generation){
        $('save-status').textContent='未保存 · 当前编辑已保留';
        error(cause.message+' 当前编辑仍在本页。可先“保存文件”备份，再刷新读取最新修订。');
      }
    });
    return;
  }
  if(storageBlocked){$('save-status').textContent='自动保存暂停 · 请保存文件';return;}
  try{localStorage.setItem(legacyFacadeSlot,serializeFacadeProject(project));$('save-status').textContent='已保存到本机';}
  catch{$('save-status').textContent='本机保存失败';error('本机存储空间不足或不可用。当前操作仍在内存中，请点击“保存文件”备份。');}
}
function snapshot(){state.history.push(clone(project));if(state.history.length>60)state.history.shift();}
function stopJob(announce=false){if(state.worker)state.worker.terminate();state.worker=null;state.job++;state.busy=false;$('progress').hidden=true;if(announce)toast('计算已停止，模型保留。');updateButtons();}
function invalidate(){stopJob();state.result=null;state.baselineResult=null;state.missingIds=[];viewer.setResult(null);}
function commit(edit,{geometry=false,message='',resetSearch=false}={}){
  try{
    const before=currentKey(),beforeBaseline=sceneKey(project.baseline),next=clone(project);edit(next);
    next.current.revision=project.current.revision+1;next.updatedAt=now();
    if(geometry)next.current.provenance.geometryReviewed=false;
    if(next.currentDesign?.appearance?.accentWindowIds)next.currentDesign.appearance.accentWindowIds=next.currentDesign.appearance.accentWindowIds.filter(id=>next.current.windows.some(w=>w.id===id));
    const clean=validateFacadeProject(next);snapshot();project=clean;
    if(before!==currentKey())invalidate();
    else if(beforeBaseline!==sceneKey(project.baseline))state.baselineResult=null;
    if(resetSearch){state.search=null;state.searchKey=null;}
    ensureSelection();error('');persist();renderAll();if(message)toast(message);return true;
  }catch(e){error(e.message);renderInspector();return false;}
}
function ensureSelection(){
  if(!project.current.windows.some(w=>w.id===state.selectedWindow))state.selectedWindow=project.current.windows[0].id;
  if(!project.current.obstacles.some(b=>b.id===state.selectedObstacle))state.selectedObstacle=project.current.obstacles[0]?.id??null;
}
function selectedObject(){return state.panel==='obstacles'?state.selectedObstacle:state.selectedWindow;}
function selectWindow(id){if(!project.current.windows.some(w=>w.id===id))return;state.selectedWindow=id;state.panel='windows';renderInspector();renderTable();renderSelected();viewer.setSelected(id);renderSceneLabels();}
function selectObstacle(id){if(!project.current.obstacles.some(b=>b.id===id))return;state.selectedObstacle=id;state.panel='obstacles';renderInspector();viewer.setSelected(id);renderSceneLabels();}
function goPage(page){if(state.page==='ai'&&page!=='ai'&&!flushEditedDesign())return;state.page=page;for(const name of ['ai','design','compare','methods'])$(name+'-page').hidden=name!==page;document.querySelectorAll('.main-nav [data-page]').forEach(b=>{if(b.dataset.page===page)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});if(page==='design')requestAnimationFrame(()=>viewer.resize());if(page==='ai')designStudio?.resize();}
function updateButtons(){
  $('undo-btn').disabled=!state.history.length||state.exporting;
  $('calculate-btn').disabled=state.busy||state.exporting;
  $('refine-btn').disabled=state.busy||state.exporting||!hasResult();
  $('search-btn').disabled=state.busy||state.exporting;$('compare-search-btn').disabled=state.busy||state.exporting;
  $('delivery-btn').disabled=state.busy||state.exporting||!hasResult();
  $('delivery-btn').textContent=state.exporting?'正在打包…':project.current.provenance.geometryReviewed?'导出交付包':'导出草案包';
}
function renderHeader(){
  $('project-name').value=project.name;
  const names={'validation-example':'验证样例','csv-import':'窗表导入','window-csv':'窗表导入','real-project':'实际项目资料','legacy-migration':'旧规则模型迁移','manual-input':'手工录入'};
  $('project-kind').textContent=names[project.current.provenance.kind]||project.current.provenance.kind;
  const reviewed=project.current.provenance.geometryReviewed;$('review-status').textContent=reviewed?'操作者已核对几何':'几何待核对';$('review-status').className='tag '+(reviewed?'done':'pending');
  $('revision-label').textContent='修订 '+project.current.revision;$('object-count').textContent=project.current.windows.length+' 扇窗';
  updateButtons();
}
function textField(label,path,value,{max=160,help=''}={}){return `<label class="field"><span>${escape(label)}</span><input data-field="${path}" type="text" value="${escape(value)}" maxlength="${max}">${help?`<small class="field-help">${escape(help)}</small>`:''}</label>`;}
function numField(label,path,value,{unit='m',min=0,max=500,step=.1,disabled=false}={}){return `<label class="field"><span>${escape(label)}</span><div class="number-wrap"><input data-field="${path}" data-value-type="number" type="number" value="${value}" min="${min}" max="${max}" step="${step}" ${disabled?'disabled':''}><small>${escape(unit)}</small></div></label>`;}
function checkField(label,path,checked){return `<label class="check-field"><input data-field="${path}" type="checkbox" ${checked?'checked':''}><span>${escape(label)}</span></label>`;}
function section(title,content){return `<section class="form-section"><h3>${escape(title)}</h3>${content}</section>`;}
function renderInspector(){
  const scene=project.current;document.querySelectorAll('[data-panel]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.panel===state.panel)));
  let list='',controls='';
  if(state.panel==='windows'){
    list=scene.windows.map(w=>`<button class="object-row" aria-pressed="${w.id===state.selectedWindow}" data-select-window="${escape(w.id)}"><span><strong>${escape(w.id)}</strong> ${escape(w.name)}</span><small>${w.locked?'已锁定':fmt(w.width,1)+' × '+fmt(w.height,1)}</small></button>`).join('')+`<div class="object-actions"><button class="text-button" data-add="window">＋ 添加窗</button><span>${scene.windows.length} / 48</span></div>`;
    const w=scene.windows.find(w=>w.id===state.selectedWindow);const n=(l,k,options={})=>numField(l,'window.'+k,w[k],options);
    controls=section('窗对象 · '+w.id,textField('名称','window.name',w.name)+checkField('锁定此窗，禁止编辑与搜索调整','window.locked',w.locked))+
      section('洞口与材料',`<div class="form-grid">${n('水平位置 u','u',{disabled:w.locked})}${n('窗底高度 v','v',{max:300,disabled:w.locked})}${n('窗宽','width',{min:.05,max:100,disabled:w.locked})}${n('窗高','height',{min:.05,max:100,disabled:w.locked})}</div>${n('玻璃太阳得热系数','glassSHGC',{unit:'SHGC',max:1,step:.01,disabled:w.locked})}`)+
      section('外遮阳出挑',Object.entries(SHADES).map(([k,l])=>n(l,k,{max:5,step:.05,disabled:w.locked})).join(''))+
      `<p class="field-help">尺寸修改会清除几何核对标记。自动搜索保持窗洞、材料和位置不变。</p><div class="button-row"><button class="button small danger" data-delete="window" ${w.locked||scene.windows.length===1?'disabled':''}>删除此窗</button></div>`;
  }else if(state.panel==='obstacles'){
    list=scene.obstacles.map(b=>`<button class="object-row" aria-pressed="${b.id===state.selectedObstacle}" data-select-obstacle="${escape(b.id)}"><span><strong>${escape(b.id)}</strong> ${escape(b.name)}</span><small>n ${fmt(b.n,1)}</small></button>`).join('')+`<div class="object-actions"><button class="text-button" data-add="obstacle">＋ 添加体块</button><span>${scene.obstacles.length} / 20</span></div>`;
    const b=scene.obstacles.find(x=>x.id===state.selectedObstacle);
    if(b){const n=(l,k,options={})=>numField(l,'obstacle.'+k,b[k],options);
      controls=section('周边体块 · '+b.id,textField('名称','obstacle.name',b.name))+section('位置与尺寸',`<div class="form-grid">${n('水平位置 u','u',{min:-500,max:1000})}${n('底部高度 v','v',{min:-300,max:600})}${n('距立面 n','n',{min:.001,max:1000})}${n('宽度','width',{min:.05})}${n('高度','height',{min:.05})}${n('厚度','depth',{min:.05})}</div>`)+`<p class="field-help">不透明箱体按真实距离参与所有窗的遮挡。三维视图显示体块深度；立面视图显示其投影轮廓。</p><div class="button-row"><button class="button small danger" data-delete="obstacle">删除此体块</button></div>`;
    }else controls='<p class="field-callout">尚无外部遮挡体。可添加邻楼或已确认尺寸的外部物体。</p>';
  }else if(state.panel==='scene'){
    const f=scene.facade,l=scene.location,s=scene.scenario,p=scene.provenance;
    controls=section('立面几何',textField('立面名称','facade.name',f.name)+`<div class="form-grid">${numField('立面宽','facade.width',f.width,{min:.5})}${numField('立面高','facade.height',f.height,{min:.5,max:300})}</div>`+numField('朝外法线方位角','facade.azimuth',f.azimuth,{unit:'°',max:360,step:1})+'<p class="field-help">0° 北 · 90° 东 · 180° 南 · 270° 西</p>')+
      section('世界坐标原点',numField('东向 x','facade.origin.x',f.origin.x,{min:-1e6,max:1e6})+numField('高程 y','facade.origin.y',f.origin.y,{min:-1e6,max:1e6})+numField('北向 z','facade.origin.z',f.origin.z,{min:-1e6,max:1e6}))+
      section('地点',numField('纬度','location.latitude',l.latitude,{unit:'°',min:-89.9,max:89.9,step:.0001})+numField('经度','location.longitude',l.longitude,{unit:'°',min:-180,max:180,step:.0001})+numField('民用时间 UTC 偏移','location.timezone',l.timezone,{unit:'h',min:-12,max:14,step:.25}))+
      section('设计工况',numField('年份','scenario.year',s.year,{unit:'年',min:2000,max:2100,step:1})+`<div class="form-grid">${numField('月份','scenario.month',s.month,{unit:'月',min:1,max:12,step:1})}${numField('日期','scenario.day',s.day,{unit:'日',min:1,max:31,step:1})}${numField('开始时刻','scenario.startHour',s.startHour,{unit:'h',max:24,step:.5})}${numField('结束时刻','scenario.endHour',s.endHour,{unit:'h',max:24,step:.5})}</div>`+numField('基础积分步长','scenario.stepMinutes',s.stepMinutes,{unit:'min',min:1,max:60,step:1})+numField('恒定直射法向辐照度','scenario.dni',s.dni,{unit:'W/m²',max:1400,step:10})+'<p class="field-help">DNI 是你指定的设计输入，不代表实测天气或全年气象。</p>')+
      section('输入来源',textField('来源类型','provenance.kind',p.kind,{max:80,help:'validation-example / real-project / manual-input 等'})+textField('图纸、模型或资料编号','provenance.reference',p.reference,{max:500})+textField('核对说明与备注','provenance.note',p.note,{max:2000})+checkField('我已核对窗洞、方向与周边体块尺寸','provenance.geometryReviewed',p.geometryReviewed)+'<p class="field-help">这是操作者记录，不等同于专业签审。可在报告中追溯；几何变化后须重新核对。</p>');
  }else{
    controls=section('用户设定筛选条件',numField('所有窗最大遮阳出挑','constraints.maxProjection',scene.constraints.maxProjection,{max:5,step:.05})+numField('每扇窗最低天空可见率','constraints.minSkyView',scene.constraints.minSkyView*100,{unit:'%',max:100,step:1})+textField('可选遮阳尺寸序列','constraints.catalogue',scene.constraints.catalogue.join(', '),{max:400,help:'单位 m，以逗号分隔，例如 0, 0.3, 0.6, 0.9。'}))+
      `<div class="field-callout">阈值作用于全部窗，包括未选中和已锁定窗。自动搜索从有限候选中筛选；未找到通过方案不意味着不存在可行设计。</div><p class="field-help">这些条件来自本次设计任务，不是建筑规范自动审查。改变筛选条件后须重新计算。</p>`;
  }
  $('object-list').innerHTML=list;$('object-list').hidden=!list;$('controls').innerHTML=controls;
  $('selected-id').textContent=state.panel==='windows'?state.selectedWindow:state.panel==='obstacles'?(state.selectedObstacle||'无体块'):state.panel==='scene'?scene.facade.id:'用户筛选条件';
}
function renderSceneLabels(){
  const s=project.current,w=s.windows.find(w=>w.id===state.selectedWindow),b=s.obstacles.find(b=>b.id===state.selectedObstacle);
  $('facade-label').textContent=s.facade.name;$('scene-label').textContent=`${s.scenario.year}.${s.scenario.month}.${s.scenario.day} · ${clock(s.scenario.startHour)}–${clock(s.scenario.endHour)}`;
  $('selection-label').textContent=state.panel==='obstacles'&&b?b.id+' · '+b.name:w.id+' · '+w.name;
  $('north-label').textContent='外法线 '+fmt(s.facade.azimuth,0)+'°';
  $('facade-size').textContent=fmt(s.facade.width,1)+' × '+fmt(s.facade.height,1)+' m';
  $('window-area').textContent=fmt(s.windows.reduce((sum,w)=>sum+w.width*w.height,0),2)+' m²';
  $('context-count').textContent=s.obstacles.length+' 个';$('scenario-label').textContent=s.scenario.month+' 月 '+s.scenario.day+' 日';
}
function renderTable(){const results=new Map((hasResult()?state.result.windows:[]).map(w=>[w.id,w]));$('window-table').innerHTML=project.current.windows.map(w=>{const r=results.get(w.id);return `<tr class="${w.id===state.selectedWindow?'selected':''}" data-select-window="${escape(w.id)}"><td><button data-select-window="${escape(w.id)}" aria-label="选择窗 ${escape(w.id)}">${escape(w.id)}${w.locked?' · 锁':''}</button><small>${escape(w.name)}</small></td><td>${fmt(w.width,2)} × ${fmt(w.height,2)}</td><td>${fmt(w.overhang,2)} m</td><td>${r?fmt(r.incidentKWhM2,3):'—'}</td><td>${r?pct(r.skyView):'—'}</td></tr>`;}).join('');}
function renderSelected(){
  const r=hasResult()?state.result.windows.find(w=>w.id===state.selectedWindow):null;
  $('grid-title').textContent=state.selectedWindow+' · 直射分布';
  if(!r){$('window-grid').style.gridTemplateColumns='';$('window-grid').innerHTML='<p>计算当前方案后显示窗面分布</p>';$('grid-range').textContent='—';$('selected-metrics').textContent='所有几何调整须重新计算，旧结果不会沿用。';return;}
  const points=[...r.grid].sort((a,b)=>b.v-a.v||a.u-b.u),lo=Math.min(...points.map(p=>p.value)),hi=Math.max(...points.map(p=>p.value)),cols=new Set(points.map(p=>p.u)).size;
  $('window-grid').style.gridTemplateColumns=`repeat(${cols},1fr)`;
  $('window-grid').innerHTML=points.map(p=>{const t=hi>lo?(p.value-lo)/(hi-lo):.4;return `<span title="u ${fmt(p.u,2)} m / v ${fmt(p.v,2)} m：${fmt(p.value,3)} kWh/m²" style="background:hsl(${168-t*130} 38% ${91-t*29}%);color:#294f4a">${cols<=8?fmt(p.value,1):''}</span>`;}).join('');
  $('grid-range').textContent=fmt(lo,2)+'–'+fmt(hi,2);$('selected-metrics').textContent=`入射 ${fmt(r.incidentKWhM2,3)} kWh/m² · 面积平均直射暴露 ${fmt(r.exposureHours,2)} h · 窗外天空 ${pct(r.skyView)}`;
}
function renderResults(){
  const r=hasResult()?state.result:null,s=project.current.scenario;
  $('result-status').textContent=state.busy?'计算中':r?'已计算':'待计算';$('result-status').className='tag '+(r&&!state.busy?'done':'pending');
  $('incident-total').textContent=r?fmt(r.summary.incidentKWh,2):'—';$('blocked-value').textContent=r?pct(r.summary.blockedFraction):'—';$('sky-value').textContent=r?pct(r.summary.meanSkyView):'—';
  $('period-label').textContent=`DNI ${fmt(s.dni,0)} W/m² · ${fmt(s.endHour-s.startHour,1)} 小时设计时段`;
  const b=state.baselineResult;
  if(r&&b){const d=r.summary.incidentKWh-b.summary.incidentKWh;$('baseline-delta').textContent=Math.abs(d)<1e-8?'与同场景基准遮阳一致':`比同场景基准${d<0?'减少':'增加'} ${fmt(Math.abs(d),2)} kWh${b.summary.incidentKWh>1e-8?'（'+fmt(Math.abs(d)/b.summary.incidentKWh*100,1)+'%）':''}`;}
  else $('baseline-delta').textContent=state.missingIds.length?'基准缺少 '+state.missingIds.join('、')+'，暂不计算变化率':'计算后与同场景遮阳基准比较';
  $('constraint-list').innerHTML=r?r.constraints.items.map(c=>`<div class="constraint-record ${c.passed?'pass':'fail'}"><span>${c.passed?'✓':'!'} ${escape(c.label)}</span><small>${escape(c.message)}</small></div>`).join(''):'<span class="subtle">约束等待检查</span>';
  if(r){const q=r.diagnostics.settings,c=r.diagnostics.convergence;$('quality-label').textContent=`${r.quality==='fine'?'加密':'标准'}：每窗 ${q.solarPointsPerWindow} 个直射点，天空 ${q.skyPointsPerWindow} 点 × ${q.skyDirectionsPerPoint} 方向，时间步长 ${fmt(q.timeStepMinutes,1)} min。`+(c.status==='compared'?` 相对标准采样：逐窗最大入射差 ${fmt(c.maxWindowIncidentDifferenceKWhM2,4)} kWh/m²，天空差 ${fmt(c.maxWindowSkyViewDifference*100,2)} 个百分点。此为采样差值。`:' 可加密复算观察数值稳定性。');}
  else $('quality-label').textContent='使用全部窗与周边遮挡的同一场景进行计算。';
  renderSelected();updateButtons();
}
function renderCandidates(){
  const search=state.search,active=search&&state.searchKey===currentKey(),candidates=search?.candidates??[];$('candidate-count').textContent=candidates.length;
  $('search-description').textContent=search?(active?search.message:'场景已变化，以下为上一次搜索记录'):'尚未搜索';
  $('search-detail').textContent=search?`共 ${search.evaluatedCount} 次场景计算；${search.search.selectedWindowIds.length} 扇可调窗。${search.search.lockedExcluded.length?'排除已锁定窗 '+search.search.lockedExcluded.join('、')+'。':''} ${search.search.optimality}`:'选择可调整的窗和允许的遮阳尺寸，然后搜索候选。';
  $('candidate-list').innerHTML=candidates.length?candidates.map((c,i)=>{
    const r=c.result.summary,d=r.incidentKWh-search.baseline.summary.incidentKWh;
    return `<article class="candidate-card ${c.feasible?'':'infeasible'}"><div class="candidate-heading"><span class="eyebrow">ALTERNATIVE ${String(i+1).padStart(2,'0')}</span><span class="tag ${c.feasible?'done':'bad'}">${c.feasible?'达到本次筛选条件':'未达到筛选条件'}</span></div><div class="candidate-body"><h2>${escape(c.label)}</h2><p class="candidate-value">${fmt(r.incidentKWh,2)}<small>kWh</small></p><p class="candidate-delta">比搜索起点${d<=0?'减少':'增加'} ${fmt(Math.abs(d),2)} kWh 直射入射</p><div class="candidate-stats"><span>窗外天空 <strong>${pct(r.meanSkyView)}</strong></span><span>修改项 <strong>${c.changes.length}</strong></span></div><p class="candidate-changes">${c.changes.slice(0,5).map(change=>`${escape(change.windowId)} ${SHADES[change.field]} ${fmt(change.from,2)} → ${fmt(change.to,2)} m`).join('<br>')}${c.changes.length>5?'<br>另有 '+(c.changes.length-5)+' 项，采用后可逐窗核对':''}</p><p class="field-help">${escape(c.explanation)}</p><button class="button ${c.feasible?'primary':''} full" data-adopt="${escape(c.id)}" ${!active||state.busy?'disabled':''}>${active?'采用并继续编辑':'请重新搜索'}</button></div></article>`;
  }).join(''):'<div class="empty-state card"><strong>候选方案将在这里出现</strong><p>保留真实窗洞与材料，比较遮阳尺寸的不同取舍。</p></div>';
}
function renderVersions(){
  $('baseline-name').textContent='基准修订 '+project.baseline.revision;
  const missing=alignBaseline(project.baseline,project.current).missingIds;$('baseline-note').textContent=missing.length?'当前 ID '+missing.join('、')+' 没有基准遮阳。请核对后重新设置基准。':'基准覆盖当前全部窗 ID；比较使用当前工况重新计算。';
  $('saved-count').textContent=project.saved.length+' / 30';
  $('saved-list').innerHTML=project.saved.length?project.saved.map(v=>`<div class="saved-row"><div><strong>${escape(v.name)}</strong><small>${escape(new Date(v.createdAt).toLocaleString('zh-CN'))} · ${v.scene.windows.length} 扇窗</small></div><button class="button small" data-restore="${escape(v.id)}">恢复</button><button class="text-button" data-remove-version="${escape(v.id)}" aria-label="删除版本 ${escape(v.name)}">删除</button></div>`).join(''):'<p class="subtle">保存版本会留下完整模型快照；下载项目文件可跨设备恢复。</p>';
}
function renderAll(){renderHeader();renderInspector();renderSceneLabels();viewer.setScene(project.current);viewer.setAppearance(project.currentDesign?.appearance);viewer.setSelected(selectedObject());viewer.setResult(hasResult()?state.result:null);renderTable();renderResults();renderCandidates();renderVersions();designStudio?.update();}
function calculate(kind='calculate',quality='standard'){
  stopJob();error('');const id=++state.job,key=currentKey();state.busy=true;
  $('progress').hidden=false;$('progress-text').textContent=kind==='search'?'正在搜索并逐一复算遮阳方案…':quality==='fine'?'正在加密窗面、天空与时间采样…':'正在计算全部窗与基准…';
  renderResults();renderCandidates();
  try{
    const worker=new Worker(new URL('./facade-worker.js',import.meta.url),{type:'module'});state.worker=worker;
    worker.onmessage=({data})=>{
      if(data.id!==state.job||data.key!==currentKey())return;
      worker.terminate();state.worker=null;state.busy=false;$('progress').hidden=true;
      if(data.error){error(data.error);renderResults();renderCandidates();return;}
      state.result=data.result;state.baselineResult=data.baselineResult;state.missingIds=data.missingIds;
      if(data.search){state.search=data.search;state.searchKey=data.key;goPage('compare');}
      viewer.setResult(state.result);renderResults();renderTable();renderCandidates();renderVersions();
      toast(data.search?data.search.message:quality==='fine'?'已完成加密复算与标准分辨率对照。':'当前方案与同场景基准已计算。');
    };
    worker.onerror=e=>{if(id!==state.job)return;stopJob();error('计算线程无法运行，请刷新重试。'+(e.message||''));renderResults();renderCandidates();};
    const windowIds=$('search-scope').value==='selected'?[state.selectedWindow]:project.current.windows.map(w=>w.id);
    worker.postMessage({id,key,kind,quality,scene:clone(project.current),baseline:clone(project.baseline),windowIds});
  }catch(e){stopJob();error('无法启动本机计算：'+e.message);renderResults();}
}
function setField(input){
  const path=input.dataset.field;let value=input.type==='checkbox'?input.checked:input.value;
  if(input.dataset.valueType==='number'){if(input.value.trim()===''||!Number.isFinite(input.valueAsNumber)){error('参数必须是有效数字，原值已保留。');renderInspector();return;}value=input.valueAsNumber;if(path==='constraints.minSkyView')value/=100;}
  if(path==='constraints.catalogue'){const parts=value.split(/[,，]/).map(x=>x.trim());if(parts.some(x=>!x||!Number.isFinite(Number(x)))){error('尺寸序列必须由有限数字和逗号组成。');renderInspector();return;}value=parts.map(Number);}
  const geometry=/^(window\.(u|v|width|height|overhang|leftFin|rightFin)|obstacle\.(u|v|n|width|height|depth)|facade\.(width|height|azimuth|origin))/.test(path);
  commit(next=>{
    const keys=path.split('.');let target=next.current;
    if(keys[0]==='window'){keys.shift();target=next.current.windows.find(w=>w.id===state.selectedWindow);if(target.locked&&!['locked','name'].includes(keys[0]))throw new Error('请先解锁此窗。');}
    else if(keys[0]==='obstacle'){keys.shift();target=next.current.obstacles.find(b=>b.id===state.selectedObstacle);}
    for(const key of keys.slice(0,-1))target=target[key];target[keys.at(-1)]=value;
  },{geometry});
}
function uniqueId(prefix){const used=new Set([project.current.facade.id,...project.current.windows.map(w=>w.id),...project.current.obstacles.map(b=>b.id)]);let i=1;while(used.has(prefix+String(i).padStart(2,'0')))i++;return prefix+String(i).padStart(2,'0');}
function addObject(kind){
  if(kind==='window'){
    const s=project.current,width=Math.min(1.2,s.facade.width-.2),height=Math.min(1.5,s.facade.height-.2),xs=[.1,...s.windows.map(w=>w.u+w.width+.15)],ys=[.1,...s.windows.map(w=>w.v+w.height+.15)];let slot;
    for(const v of ys)for(const u of xs)if(!slot&&u+width<=s.facade.width&&v+height<=s.facade.height&&!s.windows.some(w=>Math.min(u+width,w.u+w.width)>Math.max(u,w.u)&&Math.min(v+height,w.v+w.height)>Math.max(v,w.v)))slot={u,v};
    if(!slot){error('没有足够的空白区域添加默认窗。请先调整立面或现有窗位置，也可以导入完整窗表。');return;}
    const id=uniqueId('W');if(commit(p=>p.current.windows.push({id,name:'新增窗',...slot,width,height,glassSHGC:.45,overhang:0,leftFin:0,rightFin:0,locked:false}),{geometry:true,message:'已添加 '+id+'，请填写实际尺寸。'}))selectWindow(id);
  }else{const id=uniqueId('CTX');if(commit(p=>p.current.obstacles.push({id,name:'新增外部体块',u:0,v:0,n:4,width:3,height:6,depth:3}),{geometry:true,message:'已添加 '+id+'，请填写实际尺寸与距离。'}))selectObstacle(id);}
}
function saveVersion(){if(!flushEditedDesign())return;if(project.saved.length>=30){error('最多保存 30 个版本。请先导出项目备份，或删除不需要的快照。');return;}const name=$('version-name').value.trim()||'方案 '+new Date().toLocaleString('zh-CN');if(commit(p=>p.saved.push({id:'version-'+browserUUID(),name,scene:clone(p.current),design:clone(p.currentDesign),createdAt:now()}),{message:'模型与设计外观已保存到本项目。'}))$('version-name').value='';}
function download(name,data,mime='application/octet-stream'){const url=URL.createObjectURL(new Blob([data],{type:mime})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}
function safeName(){return (project.name.replace(/[^\p{L}\p{N}_.-]+/gu,'-').slice(0,80)||'facade')+'-r'+project.current.revision;}
function loadProject(next,message,{storedRevision=null}={}){if(active)snapshot();stopJob();project=validateFacadeProject(next);state.result=null;state.baselineResult=null;state.search=null;state.searchKey=null;state.missingIds=[];storageBlocked=false;active=true;$('main').hidden=false;activateDesignStudio();designInputChanged=false;updateDraftTools();ensureSelection();error('');
  if(storedRevision===null)persist();else{$('save-status').textContent='当前项目已保存 · 修订 '+storedRevision;announceProjectSave('facade',storedRevision);}
  renderAll();viewer.resetView();goPage('design');calculate();toast(message);}
async function readFile(input,maxBytes){const file=input.files?.[0];input.value='';if(!file)return null;if(file.size>maxBytes)throw new Error('输入文件超过 '+fmt(maxBytes/1024/1024,0)+' MB 限制。');return {file,text:await file.text()};}
async function exportDelivery(){
  if(!flushEditedDesign())return;
  if(!hasResult()||state.busy||state.exporting)return;
  state.exporting=true;updateButtons();const input=clone(project),result=clone(state.result),baselineResult=state.baselineResult?clone(state.baselineResult):null,filename=safeName()+'-delivery.zip';
  try{const delivery=await createDelivery(input,result,{sourceRevision:state.build.sourceRevision||'unavailable',baselineResult});download(filename,delivery.zip,'application/zip');toast('已导出 '+delivery.files.length+' 个文件，含计算记录、尺寸图与 SHA-256 清单。');}
  catch(e){error('交付打包失败：'+e.message);}finally{state.exporting=false;updateButtons();}
}
document.addEventListener('click',event=>{
  const b=event.target.closest('button,[data-select-window]');if(!b||b.disabled)return;
  if(b.dataset.page)goPage(b.dataset.page);
  if(b.dataset.panel){state.panel=b.dataset.panel;renderInspector();viewer.setSelected(selectedObject());renderSceneLabels();}
  if(b.dataset.selectWindow)selectWindow(b.dataset.selectWindow);
  if(b.dataset.selectObstacle)selectObstacle(b.dataset.selectObstacle);
  if(b.dataset.add)addObject(b.dataset.add);
  if(b.dataset.delete){const kind=b.dataset.delete;commit(p=>{if(kind==='window'){const w=p.current.windows.find(w=>w.id===state.selectedWindow);if(w.locked)throw new Error('请先解锁此窗。');p.current.windows=p.current.windows.filter(w=>w.id!==state.selectedWindow);}else p.current.obstacles=p.current.obstacles.filter(b=>b.id!==state.selectedObstacle);},{geometry:true,message:'对象已删除，可撤销恢复。'});}
  if(b.dataset.adopt){if(state.searchKey!==currentKey())return;const candidate=state.search?.candidates.find(c=>c.id===b.dataset.adopt);if(candidate&&commit(p=>{
    for(const change of candidate.changes){
      const w=p.current.windows.find(w=>w.id===change.windowId);
      if(!w||w.locked||!Object.hasOwn(SHADES,change.field)||w[change.field]!==change.from)throw new Error('候选修改与当前窗对象不一致，请重新搜索。');
      w[change.field]=change.to;
    }
  },{geometry:true,message:'已采用候选，正在以当前场景复算。'})){goPage('design');calculate();}}
  if(b.dataset.restore){const v=project.saved.find(v=>v.id===b.dataset.restore);if(v&&commit(p=>{p.current=clone(v.scene);p.currentDesign=clone(v.design);},{message:'已恢复模型与设计外观，可撤销。'})){goPage('design');calculate();}}
  if(b.dataset.removeVersion)commit(p=>{p.saved=p.saved.filter(v=>v.id!==b.dataset.removeVersion);},{message:'已移除版本快照，可撤销。'});
});
$('controls').addEventListener('change',e=>{if(e.target.dataset.field)setField(e.target);});
$('project-name').addEventListener('change',e=>{commit(p=>{p.name=e.target.value;p.current.name=e.target.value;});renderHeader();});
$('undo-btn').onclick=()=>{const last=state.history.pop();if(!last)return;stopJob();project=last;state.result=null;state.baselineResult=null;state.missingIds=[];ensureSelection();persist();error('');renderAll();toast('已撤销上一步。');calculate();};
$('calculate-btn').onclick=()=>calculate();$('refine-btn').onclick=()=>calculate('calculate','fine');
$('search-btn').onclick=()=>$('search-scope').value==='selected'&&project.current.windows.find(w=>w.id===state.selectedWindow).locked?toast('当前窗已锁定，请先解锁或选择其他窗。'):calculate('search');
$('compare-search-btn').onclick=()=>calculate('search');$('cancel-btn').onclick=()=>{stopJob(true);renderResults();renderCandidates();};
for(const [id,mode] of [['elevation-btn','elevation'],['perspective-btn','3d']])$(id).onclick=()=>{state.mode=mode;viewer.setMode(mode);$('elevation-btn').setAttribute('aria-pressed',String(mode==='elevation'));$('perspective-btn').setAttribute('aria-pressed',String(mode==='3d'));$('view-help').textContent=mode==='3d'?'拖动旋转 · 滚轮缩放':'点击对象选择 · 滚轮缩放';};
$('overlay-btn').onclick=()=>{state.overlay=!state.overlay;viewer.setOverlay(state.overlay);$('overlay-btn').setAttribute('aria-pressed',String(state.overlay));};$('reset-view-btn').onclick=()=>viewer.resetView();
$('save-version-btn').onclick=saveVersion;$('compare-save-btn').onclick=saveVersion;
$('set-baseline-btn').onclick=()=>{if(commit(p=>{p.baseline=clone(p.current);p.baselineDesign=clone(p.currentDesign);},{message:'已将当前遮阳设为同场景基准。'}))calculate();};
$('restore-baseline-btn').onclick=()=>{const aligned=alignBaseline(project.baseline,project.current);if(aligned.missingIds.length){error('基准缺少 '+aligned.missingIds.join('、')+'，请先核对并重新设置基准。');return;}const lockedChanges=project.current.windows.filter(w=>w.locked&&Object.keys(SHADES).some(field=>w[field]!==aligned.scene.windows.find(b=>b.id===w.id)[field]));if(lockedChanges.length){error('基准会修改已锁定窗 '+lockedChanges.map(w=>w.id).join('、')+' 的遮阳。请先解锁这些窗，再恢复基准。');return;}if(commit(p=>{p.current=aligned.scene;},{geometry:true,message:'已恢复基准遮阳，当前窗洞与工况保持一致。'}))calculate();};
$('delivery-btn').onclick=exportDelivery;
$('open-btn').onclick=()=>$('project-file').click();$('csv-dialog-btn').onclick=()=>$('csv-dialog').showModal();$('close-csv-btn').onclick=()=>$('csv-dialog').close();
$('template-btn').onclick=()=>download('facade-windows-metres.csv',windowCsvTemplate(project.current),'text/csv;charset=utf-8');
$('choose-csv-btn').onclick=()=>$('csv-file').click();$('choose-legacy-btn').onclick=()=>$('legacy-file').click();
let importTicket=0, readingProject=false;
$('project-file').onchange=async e=>{
  const token=++importTicket, version=draft?.generation;
  readingProject=true;
  try{
    const data=await readFile(e.target,8*1024*1024);
    if(!data||token!==importTicket)return;
    if(version!==draft?.generation)throw new Error('读入文件期间草稿已变化，请重新选择文件。');
    loadProject(parseFacadeProject(data.text),'已打开项目，正在重新计算。');
  }catch(cause){error(cause.message);}
  finally{if(token===importTicket)readingProject=false;}
};
$('legacy-file').onchange=async e=>{try{const data=await readFile(e.target,8*1024*1024);if(!data)return;const migrated=migrateLegacyProject(data.text);$('csv-dialog').close();loadProject(migrated.project,'旧规则模型已迁移。');error('迁移说明：'+migrated.warnings.join(' '));}catch(e){$('csv-dialog').close();error(e.message);}};
$('csv-file').onchange=async e=>{
  const key=currentKey(),id=project.id,units=$('csv-units').value;
  try{const data=await readFile(e.target,1024*1024);if(!data)return;const imported=importWindowCSV(data.text,project.current,{units});
    const bytes=await data.file.arrayBuffer(),hash=await crypto.subtle.digest('SHA-256',bytes);imported.scene.provenance.inputSha256=[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');imported.scene.provenance.inputFileName=data.file.name;
    if(id!==project.id||key!==currentKey())throw new Error('读入期间场景已变化，请重选窗表。');
    $('csv-dialog').close();if(commit(p=>{p.current=imported.scene;},{geometry:true,resetSearch:true,message:'已导入 '+imported.scene.windows.length+' 扇窗，输入文件指纹已记录。'})){calculate();if(imported.warnings.length)error('窗表导入提示：'+imported.warnings.join(' '));}
  }catch(e){$('csv-dialog').close();error(e.message);}
};
document.addEventListener('keydown',event=>{if(!active)return;if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();if(flushEditedDesign())download(safeName()+'.tensorarchitect.json',serializeFacadeProject(project),'application/json');}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'&&!['INPUT','TEXTAREA'].includes(document.activeElement.tagName)){event.preventDefault();$('undo-btn').click();}});
const backup=document.createElement('button');backup.id='project-export-btn';backup.className='button';backup.textContent='保存文件';backup.title='下载可恢复的项目 JSON · Ctrl/⌘ S';backup.onclick=()=>{if(flushEditedDesign())download(safeName()+'.tensorarchitect.json',serializeFacadeProject(project),'application/json');};$('save-version-btn').before(backup);
function activateDesignStudio(){
  if(!designStudio)designStudio=createDesignStudio({root:$('ai-page'),getProject:()=>project,commit,notify:toast,onAdopt:()=>{goPage('design');calculate();},onEditGeometry:()=>goPage('design')});
}
$('ai-page').addEventListener('input',event=>{
  if(event.target.matches('#agent-brief,#agent-scope,#design-materials,#design-pattern,[data-appearance]'))designInputChanged=true;
});
function flushEditedDesign(){
  if(!scoped)return designStudio?.flushDraft()!==false;
  if(!designInputChanged)return true;
  if(designStudio.flushDraft()===false)return false;
  designInputChanged=false;
  return true;
}
function updateDraftTools(){
  if(!draft)return;
  $('facade-example').hidden=active;
  $('facade-import').hidden=active;
  $('facade-export-bound').hidden=draft.legacyOriginal===null;
  $('facade-context-status').textContent=active?'立面草稿所属工程：'+draft.owner.name:'工程“'+draft.owner.name+'”尚无立面草稿。';
  try{$('facade-preview-old').hidden=localStorage.getItem(legacyFacadeSlot)===null;}
  catch{$('facade-preview-old').hidden=true;}
}
updateDraftTools();
$('facade-export-bound').onclick=()=>{
  if(draft?.legacyOriginal!=null)download('facade-project-legacy-original.json',draft.legacyOriginal,'application/json');
};
$('facade-example').onclick=()=>loadProject(createFacadeProject(DEFAULT_SCENE),'已从验证样例建立本项目草稿。');
$('facade-import').onclick=()=>$('project-file').click();
$('facade-preview-old').onclick=()=>{
  try{
    if(active&&!flushEditedDesign())return;
    const raw=localStorage.getItem(legacyFacadeSlot);
    $('facade-export-old').hidden=raw===null;
    legacyPreview=draft.preview(raw);
    const old=legacyPreview.project;
    $('facade-restore-preview').textContent='旧稿“'+old.name+'”，'+old.current.windows.length+' 扇窗、'+old.saved.length+' 个已存版本。'+
      (legacyPreview.alreadyMigrated?'此版本已恢复。':'将写入工程“'+draft.owner.name+'”。'+(active?'当前草稿将保留为历史修订。':''));
    $('facade-apply-old').disabled=legacyPreview.alreadyMigrated;
    $('facade-restore-dialog').showModal();
  }catch(cause){$('facade-context-status').textContent=cause.message;}
};
$('facade-export-old').onclick=()=>{
  const raw=localStorage.getItem(legacyFacadeSlot);
  if(raw!==null)download('facade-legacy-original.json',raw,'application/json');
};
$('facade-cancel-old').onclick=()=>$('facade-restore-dialog').close();
$('facade-restore-dialog').addEventListener('cancel',event=>{if(restoring)event.preventDefault();});
$('facade-apply-old').onclick=async()=>{
  if(!legacyPreview||restoring)return;
  restoring=true;$('facade-apply-old').disabled=true;$('facade-cancel-old').disabled=true;
  try{
    const expectedGeneration=legacyPreview.generation+1;
    const revision=await draft.restore(legacyPreview,()=>localStorage.getItem(legacyFacadeSlot));
    if(draft.generation!==expectedGeneration)throw new Error('恢复期间草稿已有新编辑，已保留最新输入。');
    loadProject(legacyPreview.project,'已恢复旧稿并保留原文。',{storedRevision:revision});
  }catch(cause){$('facade-context-status').textContent=cause.message;}
  finally{restoring=false;$('facade-cancel-old').disabled=false;$('facade-restore-dialog').close();legacyPreview=null;}
};
if(draft)registerProjectNavigationGuard(async()=>{
  if(readingProject)throw new Error('立面项目文件仍在读入，请等待完成后再切换。');
  if(restoring||$('facade-restore-dialog').open)throw new Error('请先完成或取消立面草稿恢复。');
  if(active&&!flushEditedDesign())throw new Error('请修正本页尚未应用的设计输入。');
  await draft.flush();
});
if(draft)window.addEventListener('beforeunload',event=>{if(draft.unsaved||restoring){event.preventDefault();event.returnValue='';}});
if(active){activateDesignStudio();renderAll();goPage('ai');if(standaloneNeedsSeed)persist();else $('save-status').textContent=scoped?'已恢复当前项目草稿':'已载入本机立面草稿';calculate();}
if(initialError){error(initialError);if(recoveryText){const recovery=document.createElement('button');recovery.className='button small';recovery.textContent='下载原始恢复文件';recovery.onclick=()=>download('tensorarchitect-recovery.txt',recoveryText,'text/plain');$('error-banner').append(' ',recovery);}}
Promise.allSettled([fetch('./build-info.json').then(r=>r.ok?r.json():Promise.reject()),fetch('./validation.json').then(r=>r.ok?r.json():Promise.reject())]).then(([build,validation])=>{
  if(build.status==='fulfilled'){state.build=build.value;$('build-summary').textContent='构建 '+state.build.version+' · 源码 '+String(state.build.sourceRevision||'unavailable').slice(0,12)+(state.build.sourceDirty?'（工作区有未提交修改）':'')+'。交付包保留本次构建、输入与数值设置。';$('build-footer').textContent='v'+state.build.version+' · '+String(state.build.sourceRevision||'开发工作区').slice(0,10);}
  else $('build-summary').textContent='开发工作区：尚未读取发布构建信息，交付记录将明确来源版本不可用。';
  if(validation.status==='fulfilled'){const v=validation.value;const test=v.tests||v.testSummary||{};$('validation-summary').textContent=v.status==='software-checks-passed'&&Number.isFinite(test.passed)?test.passed+' 项自动验证通过':v.status==='pending-tests'?'本次发布验证尚未完成':'已提供验证记录，详见记录状态';}
  else $('validation-summary').textContent='发布验证记录待生成';
});
