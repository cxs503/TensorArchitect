import {FacadeViewer} from './facade-viewer.js';
import {normalizeAppearance,applyDesignAlternative,designInputKey,normalizeDesignRun,normalizeDesignHistory} from './core/design-agent.js';

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone=value=>structuredClone(value);
const fmt=(value,n=2)=>Number.isFinite(value)?value.toLocaleString('zh-CN',{maximumFractionDigits:n,minimumFractionDigits:n}):'—';
const paletteLabels={wall:'主体饰面',shade:'遮阳构件',frame:'窗边线色',glazing:'玻璃意向',accent:'重点部位'};
const fieldLabels={u:'水平位置',v:'窗底高度',width:'窗宽',height:'窗高',overhang:'水平遮阳',leftFin:'左侧翼',rightFin:'右侧翼'};
const defaultBrief='为这面办公建筑立面提出三种有明确差异的设计。气质安静、现代、有秩序，避免单调重复；以浅色主体搭配局部暖色材质，重视窗的比例、水平与竖向节奏。说明每种方案的构图意图和取舍。';

/** Compact elevation, drawn only from the actual candidate scene and colours. */
function elevationSVG(scene,appearance,index){
  const a=normalizeAppearance(appearance),f=scene.facade,pad=.8,stroke=Math.max(f.width/240,.045),pid='design-pattern-'+index;
  let pattern='';
  if(a.pattern==='horizontal'||a.pattern==='grid')pattern+=`<path d="M0 .55H.6"/>`;
  if(a.pattern==='vertical'||a.pattern==='grid')pattern+=`<path d="M.6 0V.55"/>`;
  const windows=scene.windows.map(w=>{
    const y=f.height-w.v-w.height,accent=a.accentWindowIds.includes(w.id),frame=accent?a.accent:a.frame,shade=accent?a.accent:a.shade;
    return `<g><rect x="${w.u}" y="${y}" width="${w.width}" height="${w.height}" fill="${a.glazing}" stroke="${frame}" stroke-width="${stroke}"/>${w.overhang>0?`<path d="M${w.u} ${y}h${w.width}" stroke="${shade}" stroke-width="${stroke*2.1}"/>`:''}${w.leftFin>0?`<path d="M${w.u} ${y}v${w.height}" stroke="${shade}" stroke-width="${stroke*2.1}"/>`:''}${w.rightFin>0?`<path d="M${w.u+w.width} ${y}v${w.height}" stroke="${shade}" stroke-width="${stroke*2.1}"/>`:''}</g>`;
  }).join('');
  return `<svg viewBox="${-pad} ${-pad} ${f.width+pad*2} ${f.height+pad*2}" role="img" aria-label="方案真实窗洞与色材的正立面预览"><defs><pattern id="${pid}" width=".6" height=".55" patternUnits="userSpaceOnUse"><g stroke="${a.frame}" stroke-width=".018" opacity=".16">${pattern}</g></pattern></defs><rect width="${f.width}" height="${f.height}" fill="${a.wall}"/>${pattern?`<rect width="${f.width}" height="${f.height}" fill="url(#${pid})"/>`:''}${windows}<rect width="${f.width}" height="${f.height}" fill="none" stroke="${a.frame}" stroke-width="${stroke*.55}"/></svg>`;
}

/** A completed designer result remains a durable record even if review is cancelled. */
export function upsertDesignRecord(history,record){
  const clean=normalizeDesignHistory([record])[0];
  const runId=clean.runs.find(run=>run.role==='designer').id;
  const existing=normalizeDesignHistory(history||[]).filter(entry=>entry.runs.find(run=>run.role==='designer').id!==runId);
  return normalizeDesignHistory([...existing,clean].slice(-10));
}

/** Scope and task changes must invalidate a proposal even when geometry is identical. */
export function designRequestIdentity(project){
  return JSON.stringify({projectId:project.id,sceneAndAppearance:designInputKey(project.current,project.currentDesign?.appearance),scope:project.currentDesign?.scope||'retrofit',brief:project.currentDesign?.brief||''});
}

export function createDesignStudio({root,getProject,commit,notify,onAdopt,onEditGeometry}){
  root.innerHTML=`
    <div class="design-intro"><div><span class="eyebrow">ARCHITECTURAL DESIGN AGENTS</span><h1>让设计意图，成为可编辑的建筑。</h1><p>描述你想要的气质与空间表达。设计 agent 提出构图，计算程序检查几何与直射，评议 agent 解释取舍。</p></div><div class="agent-connection"><span id="agent-status" class="tag pending">正在检查模型连接</span><button id="agent-refresh" class="text-button">检查连接</button></div></div>
    <div class="agent-workspace">
      <aside class="brief-panel card"><div class="panel-heading"><h2>设计任务书</h2><span class="agent-step-number">01</span></div><div class="brief-body">
        <label class="field" for="agent-brief"><span>建筑气质、比例与材质</span><textarea id="agent-brief" maxlength="4000" rows="7" placeholder="例如：科技园办公楼，克制现代，局部温暖；强化横向层次，入口侧形成重点。"></textarea></label>
        <div class="brief-prompts" aria-label="任务书提示"><button data-brief-preset="calm">安静现代</button><button data-brief-preset="warm">温润自然</button><button data-brief-preset="industrial">清晰工业</button></div>
        <label class="field" for="agent-scope"><span>设计范围</span><select id="agent-scope"><option value="retrofit">改造设计 · 保留窗洞</option><option value="concept">概念设计 · 可调整窗洞比例与位置</option></select><small id="agent-scope-note" class="field-help"></small></label>
        <label class="field" for="agent-feedback"><span>本轮修改意见 <small>可选</small></span><textarea id="agent-feedback" maxlength="1600" rows="2" placeholder="例如：保留方案一的水平层次，降低色彩对比，让左侧更轻盈。"></textarea></label>
        <button id="agent-generate" class="button primary full" disabled>让 agent 设计三套方案</button><button id="agent-cancel" class="button full" hidden>停止本轮</button>
        <p id="agent-connection-message" class="field-help connection-note" role="status">正在读取服务端配置。模型密钥由服务端保管。</p>
        <details class="design-boundary"><summary>当前可以设计什么？</summary><p>当前设计对象是一面竖直立面。可修改窗洞比例与排布、遮阳组合和色材意向；锁定的窗、场景和物理材料参数受到保护。完整建筑体量、室内空间与施工节点尚不在本轮范围。</p><p>材质与表面线条表达视觉意向，不新增遮挡构件，也不改变玻璃 SHGC。</p></details>
      </div></aside>
      <section class="design-stage card" aria-label="建筑设计预览"><div class="design-stage-top"><div><span class="eyebrow" id="design-preview-caption">CURRENT DESIGN</span><h2 id="design-preview-name">当前方案</h2></div><div class="segmented"><button id="design-view-3d" aria-pressed="true">三维</button><button id="design-view-elevation" aria-pressed="false">立面</button></div></div><div class="design-preview-wrap"><canvas id="design-preview" tabindex="0" role="img" aria-label="建筑方案色材预览，拖动可旋转，滚轮可缩放"></canvas><div class="design-preview-foot"><span id="design-preview-note">真实场景几何 · 色材为视觉意向</span><button id="design-reset-view" class="button small">重置</button></div></div><div class="design-stage-meta"><p id="design-preview-intent"></p><div class="button-row"><button id="design-show-current" class="button small" hidden>回到当前方案</button><button id="design-edit-geometry" class="button small">编辑窗洞与构件</button></div></div>
        <details class="appearance-editor"><summary>当前方案的色彩与饰面 <span>可手动继续编辑</span></summary><div id="design-palette" class="design-palette"></div><div class="appearance-options"><label class="field"><span>表面线条意向</span><select id="design-pattern"><option value="none">纯净表面</option><option value="horizontal">水平线条</option><option value="vertical">竖向线条</option><option value="grid">细网格</option></select></label><label class="field"><span>材质说明</span><input id="design-materials" maxlength="500" placeholder="浅色矿物涂层、暖色金属"></label></div><p class="field-help">颜色与线条只改变设计表达；构件尺寸请在立面工作台编辑。</p></details>
      </section>
    </div>
    <section class="agent-process card" aria-label="设计 agent 运行状态"><div class="agent-stages"><div data-agent-stage="designer"><b>01</b><span>设计师<strong>构图与色材</strong></span></div><div data-agent-stage="geometry"><b>02</b><span>几何执行<strong>范围与锁定核对</strong></span></div><div data-agent-stage="physics"><b>03</b><span>性能复算<strong>本地确定性计算</strong></span></div><div data-agent-stage="critic"><b>04</b><span>设计评议<strong>理由与取舍</strong></span></div></div><p id="agent-progress-message" role="status">尚未发起模型请求。每套方案会保留设计意图，并用同一个几何内核复算。</p><div id="agent-error" class="agent-error" role="alert" hidden></div></section>
    <section class="design-alternatives" aria-label="Agent 设计方案"><div class="design-section-heading"><div><span class="eyebrow">DESIGN ALTERNATIVES</span><h2>同一任务，比较不同的建筑表达。</h2></div><span id="agent-alternative-count">等待设计</span></div><p id="agent-proposal-summary" class="design-proposal-summary"></p><div id="agent-candidates" class="agent-candidates"><div class="agent-empty"><span aria-hidden="true">✧</span><h3>从一句明确的设计意图开始。</h3><p>模型连接后，生成的方案会出现在这里。预览、复算、采用，再继续编辑。</p></div></div></section>
    <section id="agent-critique" class="agent-critique card" hidden></section><details class="agent-records card"><summary>设计记录与模型来源 <span id="agent-record-count"></span></summary><div id="agent-history"></div></details>`;
  const $=id=>root.querySelector('#'+id);
  const state={status:null,busy:false,phase:'idle',sequence:0,abort:null,worker:null,workerReject:null,requestKey:null,projectId:null,proposal:null,candidates:[],generation:null,critique:null,critiqueRun:null,preview:null,brief:'',effectiveBrief:'',scope:'retrofit',loadedId:null,lastProjectKey:null};
  const preview=new FacadeViewer($('design-preview'));preview.setPresentation(true);preview.setMode('3d');
  const inputKey=()=>designInputKey(getProject().current,getProject().currentDesign?.appearance);
  const active=()=>state.requestKey===designRequestIdentity(getProject())&&state.scope===$('agent-scope').value&&state.brief===$('agent-brief').value.trim();
  function showError(message=''){$('agent-error').textContent=message;$('agent-error').hidden=!message;}
  function stage(phase,message){state.phase=phase;const stages=['designer','geometry','physics','critic'];const i=stages.indexOf(phase);root.querySelectorAll('[data-agent-stage]').forEach(el=>{const j=stages.indexOf(el.dataset.agentStage);el.dataset.state=phase==='complete'?'done':j===i?'active':i>j?'done':'waiting';});$('agent-progress-message').textContent=message;}
  function busy(value){state.busy=value;for(const id of ['agent-brief','agent-scope','agent-feedback'])$(id).disabled=value;root.querySelectorAll('[data-brief-preset]').forEach(b=>{b.disabled=value;});$('agent-generate').disabled=value||!state.status?.configured;$('agent-cancel').hidden=!value;$('agent-generate').hidden=value;$('agent-candidates').setAttribute('aria-busy',String(value));}
  function scopeNote(){const count=getProject().current.windows.filter(w=>w.locked).length;$('agent-scope-note').textContent=($('agent-scope').value==='concept'?'允许未锁定窗改变位置、宽高与遮阳，保留立面边界。':'保持全部窗洞，只调整未锁定窗的遮阳与色材表达。')+(count?` ${count} 扇窗已锁定。`:'');}
  async function status(){
    $('agent-refresh').disabled=true;
    try{const r=await fetch('/api/design/status',{credentials:'same-origin',cache:'no-store'});if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))throw new Error('当前部署未提供模型服务');const data=await r.json();state.status=data;
      $('agent-status').className='tag '+(data.configured?'done':'pending');$('agent-status').textContent=data.configured?`${data.provider} · ${data.model}`:'模型尚未连接';
      $('agent-connection-message').textContent=data.message||(data.configured?'服务端已配置模型，真实调用成功后将记录请求来源。':'请在服务端配置模型。任务书与手动设计仍可保存。');
    }catch(e){state.status={configured:false};$('agent-status').className='tag pending';$('agent-status').textContent='模型服务暂不可用';$('agent-connection-message').textContent=e.message+'。请检查服务端配置后重试。';}
    finally{$('agent-refresh').disabled=false;busy(state.busy);}
  }
  async function request(path,body,signal){
    const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(body),signal});
    if(!r.headers.get('content-type')?.includes('application/json'))throw new Error('模型服务返回了非 JSON 响应，请检查服务端部署。');
    const data=await r.json();if(!r.ok)throw new Error(data.error?.message||data.error||'模型请求失败（'+r.status+'）');return data;
  }
  function stop(message='本轮已停止。当前模型保留，已发送的模型请求可能已产生用量。'){
    state.sequence++;state.abort?.abort();state.abort=null;state.worker?.terminate();state.worker=null;state.workerReject?.(new DOMException('已取消','AbortError'));state.workerReject=null;busy(false);stage('idle',message);renderCandidates();
  }
  function evaluate(scene,proposal,scope,id,key){return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./design-worker.js',import.meta.url),{type:'module'});state.worker=worker;state.workerReject=reject;
    worker.onmessage=({data})=>{
      if(id!==state.sequence||data.id!==id||data.key!==key)return;
      if(data.progress){stage('physics',`正在用实际几何复算：${data.progress} / ${data.total} 套方案已完成。`);return;}
      worker.terminate();state.worker=null;state.workerReject=null;if(data.error)reject(new Error(data.error));else resolve(data);
    };
    worker.onerror=e=>{worker.terminate();state.worker=null;state.workerReject=null;reject(new Error('方案复算线程失败：'+e.message));};
    worker.postMessage({id,key,scene,proposal,scope});
  });}
  function assertCurrent(id){if(id!==state.sequence)throw new DOMException('已取消','AbortError');if(!active())throw new Error('设计期间模型或外观已改变；本次响应不会覆盖当前方案，请重新生成。');}
  async function generate(){
    if(state.busy)return;const brief=$('agent-brief').value.trim(),scope=$('agent-scope').value,feedback=$('agent-feedback').value.trim();
    if(brief.length<8){showError('请写下至少一句完整的设计任务，包括希望的建筑气质或构图方向。');return;}
    if(!flushDraft())return;
    const previous=state.proposal||getProject().designRuns?.at(-1)?.proposal;
    const previousProposal=previous?clone(previous):undefined;
    const previousMetrics=state.candidates.map(c=>({id:c.alternative.id,metrics:{windowArea:c.result.summary.windowArea,incidentKWh:c.result.summary.incidentKWh,meanIncidentKWhM2:c.result.summary.meanIncidentKWhM2,meanSkyView:c.result.summary.meanSkyView,feasible:c.result.constraints.feasible,quality:c.result.quality}}));
    const project=clone(getProject()),id=++state.sequence,key=designRequestIdentity(getProject());state.requestKey=key;state.projectId=project.id;state.brief=brief;state.effectiveBrief=brief+(feedback?'\n\n本轮反馈：'+feedback:'');state.scope=scope;state.proposal=null;state.candidates=[];state.generation=null;state.critique=null;state.critiqueRun=null;state.preview=null;
    state.abort=new AbortController();const signal=state.abort.signal;showError();busy(true);renderCandidates();renderCritique();showPreview();stage('designer','设计 agent 正在依据任务书提出三种构图与色材方案…');
    try{
      const generated=await request('/api/design/generate',{scene:project.current,appearance:project.currentDesign?.appearance,brief,scope,...(feedback?{feedback}:{}),...(feedback&&previousProposal?{previousProposal,...(previousMetrics.length?{previousMetrics}:{})}:{})},signal);assertCurrent(id);
      if(!generated.proposal||!generated.run)throw new Error('模型服务没有返回完整方案或调用来源。');state.generation=normalizeDesignRun(generated.run);if(state.generation.role!=='designer')throw new Error('模型服务返回的设计角色不正确。');stage('geometry','设计提案已收到，正在核对对象、锁定状态与几何范围…');
      const evaluated=await evaluate(project.current,generated.proposal,scope,id,key);assertCurrent(id);state.proposal=evaluated.proposal;state.candidates=evaluated.candidates;
      if(!recordRun())showError('方案已生成并复算，但本轮设计记录未能保存。请查看项目错误提示。');
      renderCandidates();
      stage('critic','三套方案已完成几何检查与实际复算，评议 agent 正在解释设计取舍…');
      try{
        const candidates=state.candidates.map(c=>({id:c.alternative.id,scene:c.scene,metrics:{windowArea:c.result.summary.windowArea,incidentKWh:c.result.summary.incidentKWh,meanIncidentKWhM2:c.result.summary.meanIncidentKWhM2,meanSkyView:c.result.summary.meanSkyView,feasible:c.result.constraints.feasible,quality:c.result.quality},composition:c.composition,layoutChanged:c.layoutChanged}));
        const reviewed=await request('/api/design/critique',{brief:state.effectiveBrief,scope,proposal:state.proposal,candidates},signal);assertCurrent(id);
        const checked=normalizeDesignHistory([{brief:state.effectiveBrief,scope,proposal:state.proposal,critique:reviewed.critique,runs:[state.generation,reviewed.run]}])[0];state.critique=checked.critique;state.critiqueRun=checked.runs.find(r=>r.role==='critic');
      }catch(e){if(e.name==='AbortError')throw e;assertCurrent(id);showError('方案已生成并复算；设计评议未完成：'+e.message);}
      assertCurrent(id);busy(false);stage('complete',`${state.candidates.length} 套可编辑方案已生成并复算。${state.critique?'设计评议已完成。':'评议尚未完成。'}请选择一套预览，确认后采用。`);renderCandidates();renderCritique();
      if(!recordRun())showError('方案已生成并复算，但本轮设计记录未能保存。请先保存项目文件，并查看项目错误提示。');notify('设计方案已生成。先比较建筑表达与计算结果，再采用继续编辑。');
    }catch(e){if(id!==state.sequence)return;busy(false);if(e.name!=='AbortError'){showError(e.message);stage('idle','本轮没有修改当前模型。请调整任务书或检查模型连接后重试。');}renderCandidates();}
    finally{if(id===state.sequence){state.abort=null;busy(false);}}
  }
  function recordRun(){
    if(!state.proposal)return;
    const record={brief:state.effectiveBrief,scope:state.scope,proposal:state.proposal,critique:state.critique,runs:[state.generation,...(state.critiqueRun?[state.critiqueRun]:[])]};
    return commit(p=>{p.designRuns=upsertDesignRecord(p.designRuns,record);});
  }
  function showPreview(){
    const c=state.candidates.find(c=>c.alternative.id===state.preview),project=getProject();
    preview.setScene(c?.scene||project.current);preview.setAppearance(c?.appearance||project.currentDesign?.appearance);preview.setResult(null);preview.setSelected(null);
    $('design-preview-caption').textContent=c?'CANDIDATE PREVIEW · 尚未采用':'CURRENT DESIGN';$('design-preview-name').textContent=c?c.alternative.name:project.currentDesign?.name||'当前方案';
    $('design-preview-intent').textContent=c?c.alternative.intent:project.currentDesign?.intent||'从窗的比例、构件层次和色材关系开始组织立面。生成方案后可在这里比较，再选择是否采用。';
    $('design-show-current').hidden=!c;$('design-preview-note').textContent=c?'候选预览 · 当前项目尚未改变':'真实场景几何 · 色材为视觉意向';
  }
  function renderCandidates(){
    const current=active(),scopeChanged=state.scope!==getProject().currentDesign?.scope;$('agent-alternative-count').textContent=state.candidates.length?`${state.candidates.length} 套方案${current?'':scopeChanged?' · 设计范围已变化':' · 设计起点已变化'}`:'等待设计';$('agent-proposal-summary').textContent=state.proposal?.briefSummary||'';
    if(!state.candidates.length){$('agent-candidates').innerHTML=`<div class="agent-empty"><span aria-hidden="true">${state.busy?'◌':'✧'}</span><h3>${state.busy?'设计正在进行。':'从一句明确的设计意图开始。'}</h3><p>${state.busy?'模型方案通过几何检查和复算后，会显示在这里。':'模型连接后，生成的方案会出现在这里。预览、复算、采用，再继续编辑。'}</p></div>`;return;}
    $('agent-candidates').innerHTML=state.candidates.map((c,i)=>{
      const a=c.alternative,s=c.result.summary,review=state.critique?.reviews?.find(r=>r.alternativeId===a.id),recommended=state.critique?.recommendedId===a.id;
      return `<article class="agent-candidate card ${state.preview===a.id?'is-preview':''}"><div class="agent-candidate-image">${elevationSVG(c.scene,c.appearance,i)}<span class="design-card-number">0${i+1}</span></div><div class="agent-candidate-body"><div class="design-card-topline"><span class="tag ${c.result.constraints.feasible?'done':'pending'}">${c.result.constraints.feasible?'达到本次筛选条件':'有条件待调整'}</span>${recommended?'<span class="critic-recommendation">评议建议优先</span>':''}</div><h3>${escape(a.name)}</h3><p class="design-intent">${escape(a.intent)}</p><div class="material-swatches">${Object.keys(paletteLabels).map(k=>`<span title="${paletteLabels[k]} ${escape(c.appearance[k])}" style="background:${c.appearance[k]}"></span>`).join('')}<small>${escape(c.appearance.materialIntent.join(' · '))}</small></div><dl class="composition-notes"><div><dt>节奏</dt><dd>${escape(a.composition.rhythm)}</dd></div><div><dt>层次</dt><dd>${escape(a.composition.hierarchy)}</dd></div><div><dt>比例</dt><dd>${escape(a.composition.proportion)}</dd></div></dl><div class="design-computed"><span class="eyebrow">实际几何 · 本地标准采样</span><div><span>窗总面积<strong>${fmt(s.windowArea)} <small>m²</small></strong></span><span>设计日直射<strong>${fmt(s.incidentKWh)} <small>kWh</small></strong></span><span>平均窗面入射<strong>${fmt(s.meanIncidentKWhM2,3)} <small>kWh/m²</small></strong></span><span>窗外天空<strong>${fmt(s.meanSkyView*100,1)} <small>%</small></strong></span></div><p>${c.layoutChanged?'窗洞已变化：以上为该候选独立计算结果，不能按旧窗面积理解总量变化。':'窗洞保留；色材为视觉意向，遮阳按真实尺寸计算。'}</p></div><details class="candidate-changes"><summary>${c.changes.length} 项对象修改 · 查看取舍</summary>${c.changes.length?`<ul>${c.changes.map(x=>`<li>${escape(x.windowId)} ${escape(fieldLabels[x.field]||x.field)} ${fmt(x.from)} → ${fmt(x.to)} m</li>`).join('')}</ul>`:'<p>本方案仅修改视觉表达。</p>'}<h4>设计取舍</h4><ul>${a.tradeoffs.map(t=>`<li>${escape(t)}</li>`).join('')}</ul><h4>待核对</h4><ul>${a.unverified.map(t=>`<li>${escape(t)}</li>`).join('')}</ul>${!c.result.constraints.feasible?`<ul>${c.result.constraints.items.filter(x=>!x.passed).map(x=>`<li>${escape(x.message)}</li>`).join('')}</ul>`:''}${review?`<p>评议建议：${escape(review.nextStep)}</p>`:''}</details><div class="design-card-actions"><button class="button" data-design-preview="${escape(a.id)}">预览</button><button class="button primary" data-design-adopt="${escape(a.id)}" ${!current||state.busy?'disabled':''}>${current?'采用并编辑':'请重新生成'}</button></div></div></article>`;
    }).join('');
  }
  function renderCritique(){const c=state.critique;const el=$('agent-critique');el.hidden=!c;if(!c)return;el.innerHTML=`<div class="design-section-heading"><div><span class="eyebrow">DESIGN CRITIC</span><h2>评议依据与下一轮方向</h2></div><span class="tag">${escape(state.critiqueRun?.model||'模型评议')}</span></div><p>${escape(c.summary)}</p><div class="critique-reviews">${(c.reviews||[]).map(r=>{const a=state.proposal?.alternatives.find(a=>a.id===r.alternativeId);return `<article><h3>${escape(a?.name||r.alternativeId)}</h3><p><strong>值得保留</strong> ${(r.strengths||[]).map(escape).join('；')}</p><p><strong>需要权衡</strong> ${(r.concerns||[]).map(escape).join('；')}</p><p><strong>下一步</strong> ${escape(r.nextStep)}</p></article>`;}).join('')}</div><p class="field-help">评议依据任务书、结构化构图和实际计算结果，属于模型的定性设计判断；不代表客观美学分数或专业签审。</p>`;}
  function adopt(id){
    const c=state.candidates.find(c=>c.alternative.id===id);if(!c||state.busy)return;if(!flushDraft())return;if(!active()){showError('当前设计范围、任务书、模型或外观已变化，请按当前任务重新生成后再采用。');return;}
    const a=c.alternative,run=state.generation;
    if(commit(p=>{if(!active())throw new Error('设计起点已变化。');const applied=applyDesignAlternative(p.current,a,{scope:state.scope});p.current=applied.scene;p.currentDesign={appearance:applied.appearance,brief:state.brief,scope:state.scope,name:a.name,intent:a.intent,composition:a.composition,tradeoffs:a.tradeoffs,unverified:a.unverified,provenance:clone(run)};},{geometry:c.changes.length>0,message:'已采用「'+a.name+'」，几何与色材可以继续编辑。'})){
      state.preview=null;showPreview();renderCandidates();onAdopt();
    }
  }
  function renderAppearance(){
    const a=normalizeAppearance(getProject().currentDesign?.appearance);
    $('design-palette').innerHTML=Object.entries(paletteLabels).map(([k,label])=>`<label><input type="color" data-appearance="${k}" value="${a[k]}" aria-label="${label}"><span>${label}</span><small>${a[k]}</small></label>`).join('');$('design-pattern').value=a.pattern;$('design-materials').value=a.materialIntent.join('、');
  }
  function renderHistory(){
    const records=getProject().designRuns||[];$('agent-record-count').textContent=records.length?records.length+' 轮':'尚无记录';
    $('agent-history').innerHTML=records.length?records.slice().reverse().map(r=>`<div class="design-history-row"><div><strong>${escape(r.proposal?.briefSummary||r.brief||'设计记录')}</strong><small>${escape(new Date(r.runs?.[0]?.completedAt).toLocaleString('zh-CN'))} · ${r.scope==='concept'?'概念设计':'改造设计'}</small></div><span>${(r.runs||[]).map(run=>`${escape(run.role==='critic'?'评议':'设计')} · ${escape(run.provider)} / ${escape(run.model)}`).join('<br>')}</span></div>`).join(''):'<p class="field-help">真实模型调用完成后会记录任务书、方案与模型来源，随项目文件保存。</p>';
  }
  function update(){
    const p=getProject(),key=inputKey();
    if(state.busy&&state.requestKey!==designRequestIdentity(p))stop('设计任务、范围、模型或外观已变化，本轮已取消；旧响应不会覆盖当前项目。');
    if(state.loadedId!==p.id||state.lastProjectKey!==key){state.preview=null;showPreview();renderAppearance();state.loadedId=p.id;state.lastProjectKey=key;}
    if(document.activeElement!==$('agent-brief')&&!state.busy)$('agent-brief').value=p.currentDesign?.brief||defaultBrief;
    if(document.activeElement!==$('agent-scope')&&!state.busy)$('agent-scope').value=p.currentDesign?.scope||'retrofit';
    scopeNote();renderCandidates();renderHistory();
    if(!state.busy&&state.candidates.length&&!active())$('agent-progress-message').textContent=state.scope!==p.currentDesign?.scope?'设计范围已改变。旧候选仅供查看，请按当前范围重新生成后再采用。':'设计任务、模型或外观已改变。旧候选仅供查看，请重新生成后再采用。';
  }
  // Explicitly flush visible drafts before saves and navigation. Browsers and
  // automation do not all emit change at the same focus transition; never let a
  // later render silently replace text the user has already entered.
  function flushDraft(){
    const current=getProject().currentDesign,appearance=normalizeAppearance(current?.appearance);
    root.querySelectorAll('[data-appearance]').forEach(input=>{appearance[input.dataset.appearance]=input.value;});
    appearance.pattern=$('design-pattern').value;
    const materialsText=$('design-materials').value;
    if(materialsText!==current.appearance.materialIntent.join('、'))appearance.materialIntent=materialsText.split(/[,，、；;]/).map(x=>x.trim()).filter(Boolean);
    const brief=$('agent-brief').value.trim(),scope=$('agent-scope').value;
    if(JSON.stringify(appearance)===JSON.stringify(current.appearance)&&brief===current.brief&&scope===current.scope)return true;
    return commit(p=>{p.currentDesign={...p.currentDesign,appearance,brief,scope};});
  }
  root.addEventListener('click',event=>{
    const b=event.target.closest('button');if(!b||b.disabled)return;
    if(b.dataset.designPreview){if(!flushDraft())return;state.preview=b.dataset.designPreview;showPreview();renderCandidates();$('design-preview').scrollIntoView({behavior:'smooth',block:'center'});}
    if(b.dataset.designAdopt)adopt(b.dataset.designAdopt);
    if(b.dataset.briefPreset){const prompts={calm:defaultBrief,warm:'为这面办公建筑立面设计三套温润自然的方案。以暖灰或浅砂色主体、少量木色或古铜色金属意向，组织克制的竖向节奏，窗的比例要清晰、主次明确，避免装饰堆砌。',industrial:'为这面办公建筑立面设计三套清晰、有技术感的方案。使用矿物灰、深色窗边和有限的金属强调，体现构件秩序，比较水平舒展、竖向韵律与不对称重点三种构图。说明材质与遮阳层次的关系。'};$('agent-brief').value=prompts[b.dataset.briefPreset];flushDraft();}
  });
  root.addEventListener('change',event=>{if(event.target.dataset.appearance)flushDraft();});
  for(const id of ['agent-brief','agent-scope','design-pattern','design-materials']){
    $(id).addEventListener('change',flushDraft);$(id).addEventListener('blur',flushDraft);
  }
  $('agent-brief').addEventListener('input',()=>root.querySelectorAll('[data-design-adopt]').forEach(b=>{b.disabled=state.busy||!active();}));
  $('agent-generate').onclick=generate;$('agent-cancel').onclick=()=>stop();$('agent-refresh').onclick=status;
  $('design-show-current').onclick=()=>{state.preview=null;showPreview();renderCandidates();};$('design-edit-geometry').onclick=onEditGeometry;$('design-reset-view').onclick=()=>preview.resetView();
  for(const [id,mode] of [['design-view-3d','3d'],['design-view-elevation','elevation']])$(id).onclick=()=>{preview.setMode(mode);$('design-view-3d').setAttribute('aria-pressed',String(mode==='3d'));$('design-view-elevation').setAttribute('aria-pressed',String(mode==='elevation'));};
  update();status();
  return {update,flushDraft,resize:()=>requestAnimationFrame(()=>preview.resize()),destroy:()=>{stop();preview.destroy();}};
}
