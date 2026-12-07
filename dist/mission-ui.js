import {browserUUID} from './core/browser-ids.js';
/** Mission pages display persisted execution. Reads never advance a design task. */
import {BuildingViewer, buildingViewFaces, projectBuildingFaces, rasterizeBuildingFaces} from './building-viewer.js';
import {parseBuildingProject} from './core/building-io.js';
import {openBuildingLibrary} from './core/building-library.js';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const number = (value, digits = 1) => Number.isFinite(value) ? new Intl.NumberFormat('zh-CN', {maximumFractionDigits: digits}).format(value) : '—';
const date = value => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('zh-CN', {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Shanghai'}).format(new Date(value)) : '时间待同步';
const plainText = value => typeof value === 'string' ? value : value?.message || value?.reason || value?.title || '';
const array = value => Array.isArray(value) ? value : [];
const clippedJSON = value => { try { const text = JSON.stringify(value, null, 2); return text.length > 24000 ? text.slice(0, 24000) + '\n…详情请下载任务记录。' : text; } catch { return '详情暂不可用'; } };
const DRAFT_KEY = 'tensorarchitect-mission-commission-v1';
export const MISSION_UPLOAD_LIMIT_BYTES = Math.floor(1.8 * 1024 * 1024);
export const MISSION_CREATE_LIMIT_BYTES = 2 * 1024 * 1024;
export const COURTYARD_PROMPT = '请继续深化这座两层庭院学习中心。保留现有场地、四翼建筑包络、24 间普通教室与 6 间专用教室的数量及面积要求。优先解决没有直接外窗的教学空间、四翼之间不连续的室内交通，并明确剩余空间的用途。给出可比较的空间组织方案，逐项检查和修改，保留未解决的问题，让我选择下一步方向。';
const STATUS = {
  queued:['等待执行','muted'],running:['正在设计','active'],paused:['已暂停','muted'],awaiting_selection:['等待你的取舍','decision'],completed:['本轮已交付','complete'],blocked:['有问题待解决','decision'],failed:['执行中断','error'],cancelled:['已取消','muted']
};
const STAGE = {queued:'任务已保存，等待执行',planning:'正在理解委托与规划方案',generating:'正在生成实际建筑模型',checking:'正在检查模型与设计要求',repairing:'正在尝试修正发现的问题',delivering:'正在整理模型与交付成果',awaiting_selection:'方案已保留，等待选择深化方向',completed:'本轮成果已保存',paused:'任务已暂停',cancelled:'任务已取消，已有记录保留',failed:'本次执行中断'};
const CANDIDATE_STATUS = {'ready-for-review':['几何条件已检查','complete'],'requires-review':['仍需调整','decision'],blocked:['尚无可用模型','error']};
const RENDER_STATUS = {unconfigured:'Blender 渲染尚未连接',pending:'Blender 渲染等待执行',running:'Blender 正在渲染',completed:'Blender 渲染已返回',failed:'本次 Blender 渲染未完成'};

export function missionStatusPresentation(status) {
  const [label,tone] = STATUS[status] || ['状态待确认','muted'];
  return {label,tone};
}
export function missionCheckCounts(candidate) {
  const counts = {pass:0,fail:0,unknown:0};
  for (const check of array(candidate?.checks || candidate?.evaluation?.checks)) counts[check.status === 'pass' ? 'pass' : check.status === 'fail' ? 'fail' : 'unknown']++;
  return counts;
}
export function missionActions(mission) {
  const status = mission?.status, budget = mission?.budget || {}, consumed = budget.consumed || {};
  const hasBudget = (!Number.isFinite(budget.maxRounds) || (consumed.rounds || 0) < budget.maxRounds) && (!Number.isFinite(budget.maxModelCalls) || (consumed.modelCalls || 0) < budget.maxModelCalls);
  return {
    pause:['queued','running'].includes(status),
    resume:['paused','failed','blocked'].includes(status),
    cancel:['queued','running','paused','awaiting_selection','blocked','failed'].includes(status),
    select:['awaiting_selection','completed','paused','blocked'].includes(status),
    feedback:['awaiting_selection','completed','paused','failed','blocked'].includes(status) && array(mission?.candidates).some(candidate => candidate.project) && hasBudget,
    hasBudget
  };
}
/** A reviewable model can be selected only after its own delivery files are complete. */
export function missionCandidateSelection(mission,candidate,{busy=false}={}) {
  const delivered = candidate?.delivery?.status === 'completed';
  const blocked = ['blocked','failed'].includes(candidate?.delivery?.status);
  const selected = !!candidate?.id && mission?.selectedCandidateId === candidate.id;
  return {
    disabled:busy || !missionActions(mission).select || !candidate?.project || !delivered || selected,
    label:!candidate?.project ? '暂无可选模型' : blocked ? '方案受阻' : !delivered ? '交付生成中' : selected ? '已选择此方向' : '选择此方向'
  };
}
/** A common world envelope makes every equally sized comparison view use the same metric scale. */
export function missionComparisonBounds(candidates) {
  let width = 1, depth = 1, height = 1;
  for (const {project} of array(candidates)) {
    if (!project) continue;
    width = Math.max(width, project.site?.width || 0); depth = Math.max(depth, project.site?.depth || 0);
    for (const level of array(project.levels)) height = Math.max(height, (level.elevation || 0) + (level.height || 0));
    for (const building of array(project.buildings)) { width = Math.max(width, building.x + building.width); depth = Math.max(depth, building.y + building.depth); }
  }
  return {width,depth,height};
}
/** Downloads only use the authenticated same-origin artifact route for this task. */
export function missionArtifactURL(artifact, missionId, origin) {
  if (!artifact || !['completed','ready'].includes(artifact.status) || !artifact.url || !missionId) return null;
  try {
    const url = new URL(artifact.url, origin);
    const prefix = '/api/missions/' + encodeURIComponent(missionId) + '/artifacts/';
    if (url.origin !== new URL(origin).origin || !url.pathname.startsWith(prefix) || url.pathname.length <= prefix.length || url.username || url.password) return null;
    return url.pathname + url.search;
  } catch { return null; }
}
export function missionRequestPayload({project,brief,title='',maxRounds=3,maxModelCalls=6,idempotencyKey}) {
  if (typeof brief !== 'string' || !brief.trim() || brief.trim().length > 6000) throw new Error('请填写 1–6000 字的建筑委托。');
  if (!project?.site || !Array.isArray(project.levels)) throw new Error('请先载入有效的建筑项目。');
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 6 || !Number.isInteger(maxModelCalls) || maxModelCalls < 1 || maxModelCalls > 12) throw new Error('执行额度不在支持范围内。');
  const result = {project,brief:brief.trim(),budget:{maxRounds,maxModelCalls,maxRepairPasses:2,maxRenderJobs:1}};
  if (title.trim()) result.title = title.trim().slice(0,120);
  if (idempotencyKey) result.idempotencyKey = idempotencyKey;
  return result;
}
export function validateMissionUploadSize(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 1) throw new Error('请选择非空的建筑项目文件。');
  if (bytes > MISSION_UPLOAD_LIMIT_BYTES) throw new Error('本次任务支持 1.8 MiB 以内的建筑项目文件，请减小模型文件后再导入。');
  return bytes;
}
export function validateMissionCreateSize(payload) {
  const serialized = JSON.stringify(payload);
  if (typeof serialized !== 'string') throw new Error('建筑任务内容无效。');
  const bytes = new TextEncoder().encode(serialized).byteLength;
  if (bytes > MISSION_CREATE_LIMIT_BYTES) throw new Error('模型、委托和任务设置合计超过 2 MiB，尚未提交。请减小模型或缩短委托后再试。');
  return bytes;
}
export async function missionRequest(path, {method='GET',body,fetcher=globalThis.fetch,signal} = {}) {
  const controller = signal ? null : new AbortController(), requestSignal = signal || controller.signal;
  const timer = controller ? setTimeout(() => controller.abort(),35000) : null;
  try {
    const response = await fetcher(path, {method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(body === undefined ? {} : {'Content-Type':'application/json'})},...(body === undefined ? {} : {body:JSON.stringify(body)}),signal:requestSignal});
    let payload;
    try { payload = await response.json(); }
    catch { throw Object.assign(new Error('任务服务暂未返回有效结果，请稍后刷新。'), {status:response.status}); }
    if (!response.ok) throw Object.assign(new Error(payload?.error?.message || payload?.message || '任务请求未完成，请稍后重试。'), {status:response.status,code:payload?.error?.code,mission:payload?.mission,details:payload});
    return payload;
  } catch (error) {
    if (controller?.signal.aborted) throw new Error('请求等待时间较长。请刷新任务查看实际状态，已提交的任务可能仍在后台执行。');
    throw error;
  } finally { if (timer) clearTimeout(timer); }
}

class MissionComparisonViewer extends BuildingViewer {
  constructor(canvas, {bounds,onCameraChange}) {
    super(canvas); this.bounds = bounds; this.mode = '3d'; this.onCameraChange = onCameraChange;
    const sync = () => this.onCameraChange?.(this);
    for (const name of ['pointermove','pointerup','wheel','keydown']) { canvas.addEventListener(name,sync); this.handlers.push([name,sync]); }
  }
  paint() {
    const context = this.ctx; context.fillStyle = '#f1f4eb'; context.fillRect(0,0,this.width,this.height);
    if (!this.project || !this.bounds) return;
    try { this.paintComparison(); }
    catch (error) { this.text('模型视图暂不可用',18,65,{size:16,colour:'#946443'}); this.canvas.setAttribute('aria-label','模型视图暂不可用：' + error.message); }
  }
  paintComparison() {
    const p = this.project, pixelScale = Math.min(globalThis.devicePixelRatio || 1, 1.25), width = Math.ceil(this.width * pixelScale), height = Math.ceil(this.height * pixelScale);
    const floor = this.mode === 'plan', bounds = this.bounds;
    const faces = buildingViewFaces(p, {levelId:this.levelId,cutaway:floor});
    // These bound points affect projection only; they are never drawn as model geometry.
    const reference = {points:[[0,0,-.1],[bounds.width,0,-.1],[bounds.width,bounds.depth,-.1],[0,bounds.depth,-.1],[0,0,bounds.height],[bounds.width,0,bounds.height],[bounds.width,bounds.depth,bounds.height],[0,bounds.depth,bounds.height]],reference:true};
    const projected = projectBuildingFaces([...faces,reference], bounds, {width,height,yaw:floor ? 0 : this.yaw,pitch:floor ? Math.PI/2 : this.pitch,zoom:this.zoom,pan:this.pan,pixelScale});
    const visibleFaces = projected.faces.filter(face => !face.reference);
    const raster = rasterizeBuildingFaces(visibleFaces,width,height,{pixelScale,background:'#f1f4eb',outlines:true});
    if (!this.rasterCanvas) { this.rasterCanvas = document.createElement('canvas'); this.rasterContext = this.rasterCanvas.getContext('2d'); }
    if (this.rasterCanvas.width !== width || this.rasterCanvas.height !== height) { this.rasterCanvas.width = width; this.rasterCanvas.height = height; }
    this.rasterContext.putImageData(new ImageData(raster.data,width,height),0,0); contextDraw(this.ctx,this.rasterCanvas,this.width,this.height);
    this.rasterFrame = {width,height,owners:raster.owners,faces:visibleFaces};
    const scaleLength = Math.min(10,Math.floor(bounds.width/4)) || 1, scalePixels = projected.scale * scaleLength / pixelScale;
    this.line({x:18,y:this.height-22},{x:18+scalePixels,y:this.height-22},{colour:'#6c825b',width:2});
    this.text(scaleLength+' m',18,this.height-31,{size:14,colour:'#6c825b'});
    this.text(floor ? '首层 1.20 m 水平剖切' : '真实模型 · 视角联动',this.width-14,this.height-16,{align:'right',size:14,colour:'#7d8e6c'});
  }
}
function contextDraw(context,canvas,width,height) { context.drawImage(canvas,0,0,width,height); }

function readSaved(key) { try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : null; } catch { return null; } }
function saveLocal(key,value) { try { localStorage.setItem(key,JSON.stringify(value)); return true; } catch { return false; } }
function badge(label,tone='muted') { return `<span class="status-badge" data-tone="${escapeHTML(tone)}">${escapeHTML(label)}</span>`; }
function emptyMarkup(title,message) { return `<div class="empty-state"><h3>${escapeHTML(title)}</h3><p>${escapeHTML(message)}</p></div>`; }
function clearError(element) { element.hidden = true; element.textContent = ''; }
function setError(element,error) { element.textContent = error?.message || String(error); element.hidden = false; }

async function installHomepage(doc) {
  const $ = id => doc.getElementById(id), form = $('commission-form');
  let configured = false, busy = false, uploadedProject = null, baseline = null, pendingSubmission = readSaved(DRAFT_KEY)?.pendingSubmission || null;
  const draft = readSaved(DRAFT_KEY);
  if (draft) for (const [id,key] of [['commission-brief','brief'],['commission-title','title'],['commission-rounds','rounds'],['commission-calls','calls']]) if (typeof draft[key] === 'string') $(id).value = draft[key];
  if (draft?.source === 'upload') $('commission-source').value = 'upload';
  function saveDraft() { saveLocal(DRAFT_KEY,{brief:$('commission-brief').value,title:$('commission-title').value,source:$('commission-source').value,rounds:$('commission-rounds').value,calls:$('commission-calls').value,pendingSubmission}); }
  form.addEventListener('input',saveDraft);
  $('use-courtyard-prompt').addEventListener('click',() => { $('commission-brief').value = COURTYARD_PROMPT; if (!$('commission-title').value) $('commission-title').value = '庭院学习中心 · 方案深化'; $('commission-source').value = 'courtyard'; updateSource(); saveDraft(); $('commission-brief').focus(); });
  function updateSource() { const uploading = $('commission-source').value === 'upload'; $('commission-upload-field').hidden = !uploading; $('commission-source-label').textContent = uploading ? uploadedProject ? '以“'+uploadedProject.name+'”为模型起点' : '请在项目起点中选择要导入的 JSON 文件' : '以庭院学习中心的可编辑模型为起点'; }
  $('commission-source').addEventListener('change',() => { updateSource(); saveDraft(); });
  updateSource();
  $('commission-file').addEventListener('change',async () => {
    clearError($('commission-error')); uploadedProject = null; const file = $('commission-file').files[0];
    if (file) try { validateMissionUploadSize(file.size); uploadedProject = parseBuildingProject(await file.text()); }
    catch (error) { setError($('commission-error'),error); $('commission-file').value = ''; }
    updateSource();
  });
  async function refreshService() {
    try {
      const result = await missionRequest('/api/missions/status'); configured = result.configured === true;
      $('public-visitor-note').hidden = result.publicAccess !== true;
      for (const [id, key] of [['commission-rounds','maxRounds'],['commission-calls','maxModelCalls']]) {
        const select = $(id), maximum = result.publicAccess === true ? result.visitorBudget?.[key] : Infinity;
        for (const option of select.options) { option.disabled = Number(option.value) > maximum; option.hidden = option.disabled; }
        if (Number(select.value) > maximum) select.value = [...select.options].filter(option => !option.disabled).at(-1)?.value || '';
      }
      $('service-status').textContent = configured ? '设计任务服务已连接' : '设计任务服务待连接';
      $('service-status').className = 'service-pill '+(configured ? 'is-ready' : 'is-unavailable');
      $('service-explanation').hidden = configured;
      $('service-explanation').textContent = array(result.reasons).join(' ') || result.message || '当前无法启动持续任务。你的委托会保留在此浏览器，已有项目可在工作台继续编辑。';
    } catch (error) {
      configured = false; $('service-status').textContent = '暂时无法连接任务服务'; $('service-status').className = 'service-pill is-unavailable'; $('service-explanation').hidden = false; $('service-explanation').textContent = error.message+' 你的委托会保留在此浏览器。';
    }
    $('commission-submit').disabled = busy || !configured;
  }
  async function refreshMissions() {
    $('refresh-missions').disabled = true;
    try {
      const result = await missionRequest('/api/missions'), missions = array(result.missions).slice(0,9);
      $('recent-missions').innerHTML = missions.length ? missions.map(mission => {
        const status = missionStatusPresentation(mission.status), count = mission.candidateCount ?? array(mission.candidates).length;
        return `<a class="recent-card" href="./mission.html?id=${encodeURIComponent(mission.id)}"><div class="recent-card-top">${badge(status.label,status.tone)}<span class="recent-date">${escapeHTML(date(mission.updatedAt || mission.createdAt))}</span></div><h3>${escapeHTML(mission.title || '建筑设计任务')}</h3><p>${escapeHTML(mission.brief || STAGE[mission.stage] || '打开任务，查看保存的模型与记录。')}</p><div class="recent-card-bottom"><span>${count ? count+' 个方案 · ' : ''}${escapeHTML(STAGE[mission.stage] || '打开任务')}</span><span class="recent-arrow" aria-hidden="true">↗</span></div></a>`;
      }).join('') : emptyMarkup('从第一个建筑委托开始','描述这次设计要解决的问题，生成的方案与修改记录会保存在这里。');
    } catch (error) { $('recent-missions').innerHTML = emptyMarkup('暂时无法读取任务',error.message+' 可以稍后刷新，已保存的任务不会因此被删除。'); }
    finally { $('refresh-missions').disabled = false; }
  }
  $('refresh-missions').addEventListener('click',() => Promise.allSettled([refreshService(),refreshMissions()]));
  form.addEventListener('submit',async event => {
    event.preventDefault(); if (busy || !configured) return; clearError($('commission-error')); busy = true; $('commission-submit').disabled = true; $('commission-submit').textContent = '正在保存并启动…';
    try {
      let project = uploadedProject;
      if ($('commission-source').value === 'courtyard') {
        if (!baseline) { const response = await fetch('./examples/courtyard-learning-centre.tensorarchitect-building.json',{credentials:'same-origin'}); if (!response.ok) throw new Error('未能读取庭院学习中心模型，请刷新后重试。'); baseline = parseBuildingProject(await response.text()); }
        project = baseline;
      }
      const payload = missionRequestPayload({project,brief:$('commission-brief').value,title:$('commission-title').value,maxRounds:Number($('commission-rounds').value),maxModelCalls:Number($('commission-calls').value)});
      const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload))), signature = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
      if (pendingSubmission?.signature !== signature) pendingSubmission = {signature,key:'create-'+browserUUID()};
      payload.idempotencyKey = pendingSubmission.key; saveDraft();
      validateMissionCreateSize(payload);
      const result = await missionRequest('/api/missions',{method:'POST',body:payload});
      if (!result.mission?.id) throw new Error('任务服务未返回任务编号。请重试读取，避免重复创建。');
      pendingSubmission = null; saveDraft(); location.assign('./mission.html?id='+encodeURIComponent(result.mission.id));
    } catch (error) { setError($('commission-error'),error); }
    finally { busy = false; $('commission-submit').disabled = !configured; $('commission-submit').textContent = '创建并启动任务'; }
  });
  await Promise.allSettled([refreshService(),refreshMissions()]);
}

async function installWorkspace(doc) {
  const $ = id => doc.getElementById(id), missionId = new URLSearchParams(location.search).get('id');
  const validId = typeof missionId === 'string' && /^m_[a-f0-9-]{36}$/.test(missionId);
  if (!validId) { $('workspace-loading').innerHTML = emptyMarkup('还没有选择设计任务','从首页打开一个已保存任务，或提交新的建筑委托。')+'<a class="button primary" href="./">返回设计任务</a>'; $('mission-breadcrumb').textContent = '请选择任务'; return; }
  const stateKey = 'tensorarchitect-mission-view-'+missionId, saved = readSaved(stateKey) || {};
  const state = {mission:null,tab:['brief','proposals','validation','delivery','history'].includes(location.hash.slice(1)) ? location.hash.slice(1) : saved.tab || 'proposals',focusId:saved.focusId || null,feedbackDrafts:saved.feedbackDrafts || {},busy:false,fetching:false,viewers:[],view:'3d',pollTimer:null,disposed:false,service:null,candidateSignature:null,lastRead:null};
  let toastTimer;
  const focusCandidate = () => array(state.mission?.candidates).find(candidate => candidate.id === state.focusId) || null;
  function saveState() { saveLocal(stateKey,{tab:state.tab,focusId:state.focusId,feedbackDrafts:state.feedbackDrafts}); }
  function toast(message) { $('mission-toast').textContent = message; $('mission-toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('mission-toast').hidden = true; },5000); }
  function rememberFeedback() {
    if (!state.focusId) return;
    const previous = state.feedbackDrafts[state.focusId];
    state.feedbackDrafts[state.focusId] = {text:$('mission-feedback').value,revision:previous?.text ? previous.revision : state.mission?.revision,sourceKey:focusCandidate()?.evaluation?.sourceKey || null}; saveState();
  }
  function setTab(tab,{write=true} = {}) {
    if (!['brief','proposals','validation','delivery','history'].includes(tab)) tab = 'proposals'; state.tab = tab;
    for (const section of doc.querySelectorAll('.mission-panel')) section.hidden = section.id !== 'mission-panel-'+tab;
    for (const button of doc.querySelectorAll('[data-mission-tab]')) if (button.dataset.missionTab === tab) button.setAttribute('aria-current','page'); else button.removeAttribute('aria-current');
    if (write) history.replaceState(null,'',location.pathname+location.search+'#'+tab);
    if (tab === 'proposals') requestAnimationFrame(() => { for (const viewer of state.viewers) viewer.resize(); });
    saveState();
  }
  function setFocus(candidateId) {
    rememberFeedback(); state.focusId = candidateId;
    $('mission-feedback').value = state.feedbackDrafts[candidateId]?.text || '';
    for (const card of $('candidate-grid').querySelectorAll('[data-candidate-card]')) card.classList.toggle('is-focused',card.dataset.candidateCard === candidateId);
    renderDetail(); renderChecks(); saveState();
  }
  function renderHeader() {
    const mission = state.mission, status = missionStatusPresentation(mission.status), actions = missionActions(mission);
    doc.title = (mission.title || '设计任务')+' · TensorArchitect';
    $('mission-breadcrumb').textContent = mission.title; $('mission-title').textContent = mission.title; $('mission-short-id').textContent = mission.id.slice(-8).toUpperCase();
    $('mission-status').textContent = status.label; $('mission-status').dataset.tone = status.tone;
    $('mission-revision').textContent = '任务记录 '+number(mission.revision,0); $('mission-updated').textContent = '更新于 '+date(mission.updatedAt);
    for (const [id,action] of [['mission-pause','pause'],['mission-resume','resume'],['mission-cancel','cancel']]) { $(id).hidden = !actions[action]; $(id).disabled = state.busy; }
    $('refresh-mission').disabled = state.busy || state.fetching;
    $('mission-stage').textContent = mission.status === 'blocked' ? '当前仍有问题，已有方案与成果已保存' : STAGE[mission.stage] || status.label;
    const lastEvent = array(mission.events).at(-1);
    $('mission-latest-event').textContent = lastEvent?.message || '等待服务写入下一条执行记录。';
    $('execution-dot').classList.toggle('is-running',['queued','running'].includes(mission.status));
    const budget = mission.budget || {}, consumed = budget.consumed || {};
    $('mission-budget').innerHTML = [['设计轮次',consumed.rounds,budget.maxRounds],['模型调用',consumed.modelCalls,budget.maxModelCalls],['渲染任务',consumed.renderJobs,budget.maxRenderJobs]].filter(([,used,max]) => Number.isFinite(max)).map(([label,used,max]) => `<div class="budget-item"><strong>${number(used || 0,0)} / ${number(max,0)}</strong><span>${label}</span></div>`).join('');
    const showDecision = mission.status === 'awaiting_selection' || (mission.status === 'blocked' && array(mission.candidates).length);
    $('mission-decision').hidden = !showDecision;
    if (showDecision) {
      $('decision-title').textContent = mission.status === 'blocked' ? '保留方向，继续解决实际问题' : '选择下一步深化的方向';
      const failCandidates = array(mission.candidates).filter(candidate => missionCheckCounts(candidate).fail).length;
      $('decision-description').textContent = failCandidates ? `${failCandidates} 个方案仍有未解决的检查项。可以比较模型、选择方向，再告诉 AI 下一轮优先调整什么。` : '比较空间、指标与待核验项。选择方向会保留本轮成果，也可以用文字继续提出修改。';
    }
    $('candidate-count').textContent = array(mission.candidates).length;
  }
  function renderBrief() {
    const mission = state.mission, requirements = mission.requirements || {}, inputs = requirements.protectedInputs || {}, source = mission.originalProject || {};
    $('mission-brief').textContent = typeof mission.brief === 'string' ? mission.brief : mission.brief?.intent || '尚未读取到任务委托。';
    $('mission-source-summary').innerHTML = `<strong>${escapeHTML(source.name || '已保存的建筑模型')}</strong><span>源模型修订 ${number(requirements.source?.revision || source.revision,0)} · ${array(inputs.buildings || source.buildings).length} 栋 · ${array(inputs.levels || source.levels).length} 个楼层记录</span>`;
    const site = inputs.site || source.site, programs = array(inputs.program || source.program), constraints = inputs.constraints || source.constraints || {};
    const rows = [
      ['场地',site ? `${number(site.width)} × ${number(site.depth)} m` : '以保存的场地输入为准'],
      ['房间需求',programs.length ? programs.map(program => `${program.name} ${program.count} 间`).join('；') : '以原项目任务书为准'],
      ['数量与面积','保留原有数量、目标面积与最低面积要求'],
      ['建筑边界','保留建筑包络、楼层与锁定对象'],
      ['交通要求',requirements.criteria?.indoorBuildingConnection ? '检查真实门洞、公共空间与楼梯形成的室内通路' : '以保存的交通要求为准'],
      ['高度控制',Number.isFinite(constraints.maxHeight) ? number(constraints.maxHeight)+' m' : '见原项目输入']
    ];
    $('mission-requirements').innerHTML = `<dl class="requirement-list">${rows.map(([key,value]) => `<dt>${escapeHTML(key)}</dt><dd>${escapeHTML(value)}</dd>`).join('')}</dl><details class="requirements-extra"><summary>查看保存的需求与检查条件</summary><pre class="data-detail">${escapeHTML(clippedJSON({source:requirements.source,criteria:requirements.criteria,constraints,hash:requirements.hash}))}</pre></details>`;
  }
  function syncCamera(source) {
    for (const viewer of state.viewers) if (viewer !== source) { viewer.zoom = source.zoom; viewer.pan = {...source.pan}; viewer.yaw = source.yaw; viewer.pitch = source.pitch; viewer.draw(); }
  }
  function destroyViewers() { for (const viewer of state.viewers) viewer.destroy(); state.viewers = []; }
  function renderCandidates({force=false} = {}) {
    const mission = state.mission, candidates = array(mission.candidates), actions = missionActions(mission);
    const signature = JSON.stringify(candidates.map(candidate => [candidate.id,candidate.name,candidate.summary,candidate.project?.revision,candidate.evaluation?.sourceKey,candidate.status,candidate.render?.status,candidate.delivery?.status,candidate.metrics,candidate.checks]))+mission.selectedCandidateId+actions.select+state.busy;
    if (!force && signature === state.candidateSignature) return;
    state.candidateSignature = signature;
    const previousCamera = state.viewers[0] && {zoom:state.viewers[0].zoom,pan:{...state.viewers[0].pan},yaw:state.viewers[0].yaw,pitch:state.viewers[0].pitch};
    destroyViewers();
    if (!candidates.length) {
      const running = ['queued','running'].includes(mission.status);
      $('candidate-grid').innerHTML = emptyMarkup(running ? '等待这一轮的真实方案' : '本轮尚未生成可用方案',running ? '模型生成完成后，会在这里显示实际几何。执行状态与记录会自动更新。' : '查看任务记录中的原因，修复执行条件后可以继续任务。');
      $('candidate-detail').hidden = true; return;
    }
    $('candidate-grid').innerHTML = candidates.map((candidate,index) => {
      const counts = missionCheckCounts(candidate), metrics = candidate.metrics || {}, selected = mission.selectedCandidateId === candidate.id, [label,tone] = CANDIDATE_STATUS[candidate.status] || ['检查待完成','muted'];
      const selection = missionCandidateSelection(mission,candidate,{busy:state.busy});
      return `<article class="candidate-card ${candidate.id === state.focusId ? 'is-focused' : ''}" data-candidate-card="${escapeHTML(candidate.id)}"><div class="candidate-topline"><span class="candidate-index">方案 ${String(index+1).padStart(2,'0')}</span>${selected ? badge('已选方向','active') : badge(label,tone)}</div><div class="candidate-viewport">${candidate.project ? `<span class="viewport-label">可编辑模型</span><canvas data-candidate-canvas="${escapeHTML(candidate.id)}" aria-label="${escapeHTML(candidate.name)}的实际模型；拖动旋转、滚轮缩放，视角与其他方案同步"></canvas>` : `<div class="viewport-failure">${escapeHTML(candidate.blockedReason || '尚未生成有效的建筑模型。检查记录仍可查看。')}</div>`}</div><div class="candidate-copy"><h3>${escapeHTML(candidate.name)}</h3><p>${escapeHTML(candidate.summary || '请结合实际模型与检查结果评估这个方向。')}</p><div class="candidate-metrics"><div><strong>${number(metrics.teachingRoomCount,0)}<small> / ${number(metrics.requiredTeachingRoomCount,0)}</small></strong><span>教学空间</span></div><div><strong>${number(metrics.missingExteriorWindowCount,0)}</strong><span>缺直接外窗</span></div><div><strong>${number(metrics.connectedBuildingCount,0)}<small> / ${number(metrics.requiredBuildingCount,0)}</small></strong><span>室内连通楼栋</span></div></div><div class="candidate-check-summary"><span>${counts.pass} 项通过</span><span class="fail">${counts.fail} 项需调整</span><span class="unknown">${counts.unknown} 项待核验</span></div><div class="candidate-render-state">${escapeHTML(RENDER_STATUS[candidate.render?.status] || '当前展示由此方案模型绘制的几何视图')}</div><div class="candidate-actions"><button class="text-button" type="button" data-focus-candidate="${escapeHTML(candidate.id)}">查看依据</button><button class="button ${selected ? '' : 'primary'}" type="button" data-select-candidate="${escapeHTML(candidate.id)}" ${selection.disabled ? 'disabled' : ''}>${selection.label}</button></div></div></article>`;
    }).join('');
    const bounds = missionComparisonBounds(candidates);
    for (const canvas of $('candidate-grid').querySelectorAll('[data-candidate-canvas]')) {
      const candidate = candidates.find(item => item.id === canvas.dataset.candidateCanvas);
      try { const viewer = new MissionComparisonViewer(canvas,{bounds,onCameraChange:syncCamera}); viewer.mode = state.view; if (previousCamera) Object.assign(viewer,previousCamera,{pan:{...previousCamera.pan}}); viewer.setProject(candidate.project,{levelId:array(candidate.project.levels).reduce((lowest,level) => !lowest || level.elevation < lowest.elevation ? level : lowest,null)?.id}); state.viewers.push(viewer); }
      catch (error) { const notice = doc.createElement('div'); notice.className = 'viewport-failure'; notice.textContent = '此浏览器暂时无法绘制模型。仍可查看检查与下载模型：'+error.message; canvas.replaceWith(notice); }
    }
    $('comparison-description').textContent = '方案共用尺度与视角，拖动任一模型可同步比较。外窗与通路结果见验证页。';
  }
  function renderDetail() {
    const candidate = focusCandidate(), mission = state.mission; $('candidate-detail').hidden = !candidate;
    if (!candidate) return;
    const [label,tone] = CANDIDATE_STATUS[candidate.status] || ['检查待完成','muted'], metrics = candidate.metrics || {}, actions = missionActions(mission);
    $('focus-candidate-name').textContent = candidate.name; $('focus-candidate-summary').textContent = candidate.summary || candidate.blockedReason || '';
    $('focus-candidate-status').textContent = label; $('focus-candidate-status').dataset.tone = tone;
    $('focus-candidate-metrics').innerHTML = [['建筑面积',metrics.grossFloorArea,' m²'],['净空间面积',metrics.netSpaceArea,' m²'],['用途待明确余量',metrics.reserveArea,' m²'],['未标记需求面积',metrics.unassignedArea,' m²'],['未达室外的需求空间',metrics.inaccessibleProgramSpaceCount,' 间'],['已派生楼梯连接',metrics.stairConnectionCount,' 处']].map(([name,value,unit]) => `<div><strong>${number(value)}<small>${Number.isFinite(value) ? unit : ''}</small></strong><span>${name}</span></div>`).join('');
    const historyRecords = array(candidate.history), repairRecords = historyRecords.filter(item => item.step === 'repair');
    const changes = [];
    if (candidate.parameters?.corridorWidth) changes.push('当前走廊宽度 '+number(candidate.parameters.corridorWidth)+' m。');
    if (historyRecords.some(item => item.step === 'generate' && item.executed)) changes.push('已从任务起点生成实际空间、墙体与门窗。');
    if (repairRecords.length) { const accepted = repairRecords.filter(item => item.accepted); changes.push(`已记录 ${repairRecords.length} 次修正尝试，其中 ${accepted.length} 次改善了实际检查结果。`); }
    if (historyRecords.some(item => item.step === 'feedback' && item.executed)) changes.push('本方案包含根据文字反馈执行的参数调整。');
    $('focus-candidate-changes').innerHTML = changes.length ? '<ul class="change-list">'+changes.map(value => '<li>'+escapeHTML(value)+'</li>').join('')+'</ul>' : '';
    $('open-candidate-bim').disabled = state.busy || !candidate.project;
    $('feedback-candidate-label').textContent = '当前反馈对象：'+candidate.name;
    $('submit-feedback').disabled = state.busy || !actions.feedback || !candidate.project;
    $('mission-feedback').disabled = state.busy;
    const draft = state.feedbackDrafts[candidate.id];
    $('feedback-availability').textContent = !actions.hasBudget ? '本任务的设计轮次或模型调用额度已用完，已有模型与成果仍可查看。' : ['running','queued'].includes(mission.status) ? '本轮正在执行。可以先写下想法，待方案返回后提交。' : mission.status === 'cancelled' ? '任务已取消，可在首页基于已有模型创建新任务。' : draft?.text && draft.revision !== mission.revision ? '写下反馈后任务记录已有更新。提交前请核对当前方案；若版本冲突，文字会保留。' : '保留原有场地与房间需求，在当前方向上继续迭代。';
  }
  function renderChecks() {
    const mission = state.mission, candidates = array(mission.candidates), candidate = focusCandidate();
    $('validation-candidate').innerHTML = candidates.map(item => `<option value="${escapeHTML(item.id)}" ${item.id === state.focusId ? 'selected' : ''}>${escapeHTML(item.name)}</option>`).join(''); $('validation-candidate').disabled = !candidates.length;
    const counts = missionCheckCounts(candidate);
    $('validation-summary').innerHTML = candidate ? [['pass','已通过检查',''],['fail','实际未通过','is-fail'],['unknown','尚待核验','is-unknown']].map(([key,label,css]) => `<div class="validation-stat ${css}"><strong>${counts[key]}</strong><span>${label}</span></div>`).join('') : '';
    $('external-checks').innerHTML = candidate ? [['tensor','Tensor 专业求解'],['render','Blender 模型渲染']].map(([kind,title]) => {
      const execution = candidate[kind];
      if (!execution) return '';
      const mismatch = execution.sourceHash && candidate.sourceHash && execution.sourceHash !== candidate.sourceHash;
      const status = mismatch ? 'blocked' : execution.status;
      const label = {completed:'已返回执行结果',running:'正在执行',pending:'等待执行',failed:'本次未完成',blocked:'执行受阻',unconfigured:'尚未连接'}[status] || '执行状态待确认';
      const reason = mismatch ? '返回结果与当前模型的内容指纹不一致，请核对其来源。' : execution.reason || (kind === 'tensor' ? '专业计算需要对应模型及明确的材料、荷载、边界条件与执行证据。' : '渲染结果对应此候选的实际模型。');
      const evidence = execution.execution;
      return `<article class="paper-panel external-execution"><div>${badge(label,status === 'failed' || status === 'blocked' ? 'error' : status === 'running' ? 'active' : 'muted')}<h3>${title}</h3></div><p>${escapeHTML(reason)}</p>${evidence ? `<details><summary>查看执行来源</summary><dl class="execution-provenance"><dt>执行器</dt><dd>${escapeHTML(evidence.engine || execution.provider || '未记录')}</dd><dt>版本</dt><dd>${escapeHTML(evidence.version || '未记录')}</dd>${evidence.completedAt ? '<dt>完成时间</dt><dd>'+escapeHTML(date(evidence.completedAt))+'</dd>' : ''}${evidence.repositoryRevision ? '<dt>代码版本</dt><dd>'+escapeHTML(evidence.repositoryRevision)+'</dd>' : ''}${execution.sourceHash ? '<dt>模型指纹</dt><dd>'+escapeHTML(execution.sourceHash)+'</dd>' : ''}</dl></details>` : ''}</article>`;
    }).join('') : '';
    const checks = array(candidate?.checks || candidate?.evaluation?.checks).sort((a,b) => ({fail:0,unknown:1,pass:2}[a.status] ?? 1)-({fail:0,unknown:1,pass:2}[b.status] ?? 1));
    $('candidate-checks').innerHTML = checks.length ? checks.map(check => {
      const pass = check.status === 'pass', fail = check.status === 'fail';
      return `<article class="check-row">${badge(pass ? '通过' : fail ? '需调整' : '待核验',pass ? 'complete' : fail ? 'error' : 'muted')}<div><h3>${escapeHTML(check.title || check.code || '检查项')}</h3><p>${escapeHTML(check.message)}</p>${array(check.objectIds).length ? `<p class="evidence-meta">关联对象：${escapeHTML(check.objectIds.slice(0,12).join('、'))}${check.objectIds.length > 12 ? ' 等 '+check.objectIds.length+' 项' : ''}</p>` : ''}${check.evidence !== undefined ? `<details><summary>查看检查依据</summary><pre class="data-detail">${escapeHTML(clippedJSON(check.evidence))}</pre></details>` : ''}</div></article>`;
    }).join('') : emptyMarkup('检查结果尚未返回','模型生成后，实际执行的检查结果会保存在这里。');
    const blockers = array(mission.blockers); $('mission-blockers-panel').hidden = !blockers.length;
    $('mission-blockers').innerHTML = blockers.map(item => '<p>'+escapeHTML(plainText(item) || clippedJSON(item))+'</p>').join('');
  }
  function allArtifacts() {
    const mission = state.mission, items = [...array(mission.artifacts),...array(mission.candidates).flatMap(candidate => [...array(candidate.artifacts),...array(candidate.render?.artifacts),...array(candidate.tensor?.artifacts)])], unique = new Map();
    for (const artifact of items) if (artifact?.id && !unique.has(artifact.id)) unique.set(artifact.id,artifact);
    return [...unique.values()];
  }
  function renderDelivery() {
    const mission = state.mission, candidates = array(mission.candidates), artifacts = allArtifacts();
    const selected = candidates.find(candidate => candidate.id === mission.selectedCandidateId);
    const notes = [];
    if (selected) notes.push(`<strong>当前方向：${escapeHTML(selected.name)}</strong>。${missionCheckCounts(selected).fail ? '实际检查仍有未解决项，下载成果会保留这些记录。' : '几何检查结果与专业待核验项随成果保留。'}`);
    for (const candidate of candidates) if (candidate.render && candidate.render.status !== 'completed') notes.push(`<strong>${escapeHTML(candidate.name)}</strong>：${escapeHTML(RENDER_STATUS[candidate.render.status] || '渲染状态待确认')}。${escapeHTML(candidate.render.reason || '当前方案页展示此模型的实际几何视图。')}`);
    if (!notes.length) notes.push('成果随实际执行生成。可以先在方案页查看模型与检查记录。');
    $('mission-delivery-summary').innerHTML = notes.map(note => '<div class="delivery-note">'+note+'</div>').join('');
    $('mission-artifacts').innerHTML = artifacts.length ? artifacts.map(artifact => {
      const candidate = candidates.find(item => item.id === artifact.candidateId), url = missionArtifactURL(artifact,mission.id,location.origin), extension = (artifact.filename || '').split('.').at(-1)?.toUpperCase() || 'FILE';
      const mismatch = candidate?.sourceHash && artifact.sourceHash && candidate.sourceHash !== artifact.sourceHash;
      return `<article class="artifact-row"><div class="artifact-main"><span class="artifact-format">${escapeHTML(extension.slice(0,6))}</span><div class="artifact-copy"><h3>${escapeHTML(artifact.name || artifact.filename || '设计成果')}</h3><p>${escapeHTML(candidate?.name || artifact.candidateId || '任务成果')} · 模型修订 ${number(artifact.sourceRevision,0)}${Number.isFinite(artifact.size) ? ' · '+number(artifact.size/1024)+' KB' : ''}${mismatch ? ' · 对应此前模型版本' : ''}</p>${artifact.sourceHash ? `<p class="fingerprint">模型指纹 ${escapeHTML(artifact.sourceHash.slice(0,20))}…</p>` : ''}</div></div>${url ? `<a class="button" href="${escapeHTML(url)}" download="${escapeHTML(artifact.filename || 'mission-artifact')}">下载 <span aria-hidden="true">↓</span></a>` : badge(artifact.status === 'failed' ? '生成未完成' : '尚未就绪',artifact.status === 'failed' ? 'error' : 'muted')}</article>`;
    }).join('') : emptyMarkup('等待实际成果','模型与报告完成后会出现在这里。任务尚未交付时不会显示预制下载文件。');
    const images = artifacts.filter(artifact => /^image\/(png|jpeg|webp)$/.test(artifact.mime || '') && missionArtifactURL(artifact,mission.id,location.origin) && candidates.some(candidate => candidate.id === artifact.candidateId && candidate.sourceHash && candidate.sourceHash === artifact.sourceHash && candidate.render?.status === 'completed'));
    $('mission-render-gallery').innerHTML = images.map(artifact => `<figure><img src="${escapeHTML(missionArtifactURL(artifact,mission.id,location.origin))}" alt="${escapeHTML(artifact.name || '此方案实际渲染结果')}" loading="lazy"><figcaption><strong>${escapeHTML(candidates.find(candidate => candidate.id === artifact.candidateId)?.name)}</strong>${escapeHTML(artifact.filename)} · 与当前方案模型指纹一致</figcaption></figure>`).join('');
  }
  function renderHistory() {
    const mission = state.mission, events = array(mission.events).slice().sort((a,b) => (Date.parse(b.createdAt) || 0)-(Date.parse(a.createdAt) || 0));
    $('mission-events').innerHTML = events.length ? events.map(event => `<li class="event-item"><time class="event-time" datetime="${escapeHTML(event.createdAt)}">${escapeHTML(date(event.createdAt))}<br>记录 ${number(event.revision,0)}</time><div class="event-content"><h3>${escapeHTML(event.message || '执行记录已保存')}</h3>${event.data && Object.keys(event.data).length ? `<details><summary>查看此步记录</summary><pre class="data-detail">${escapeHTML(clippedJSON(event.data))}</pre></details>` : ''}</div></li>`).join('') : '<li class="empty-state"><p>尚无执行事件。读取页面不会推动任务计算。</p></li>';
    $('mission-runs').innerHTML = array(mission.modelRuns).map((run,index) => `<div class="run-record"><strong>模型调用 ${index+1} · ${escapeHTML(typeof run.model === 'string' ? run.model : run.model?.name || run.provider || '已记录调用')}</strong>${escapeHTML({running:'执行中',completed:'已返回',succeeded:'已返回',failed:'未完成',interrupted:'已中断'}[run.status] || run.status || '执行记录')} ${run.createdAt || run.startedAt ? '· '+escapeHTML(date(run.createdAt || run.startedAt)) : ''}${run.error ? '<br>'+escapeHTML(plainText(run.error) || '调用未完成') : ''}</div>`).join('');
  }
  function renderMission(next) {
    if (!next || next.id !== missionId) throw new Error('任务服务返回了不匹配的任务。');
    if (state.mission && next.revision < state.mission.revision) return;
    // A successful read with no new revision must not collapse evidence panels,
    // replace the user's input, or rebuild the exact same model viewports.
    if (state.mission && next.revision === state.mission.revision && state.candidateSignature !== null) return;
    const initial = !state.mission, previousFocus = state.focusId;
    state.mission = next;
    if (!array(next.candidates).some(candidate => candidate.id === state.focusId)) state.focusId = next.selectedCandidateId || array(next.candidates)[0]?.id || null;
    if (initial || previousFocus !== state.focusId) $('mission-feedback').value = state.feedbackDrafts[state.focusId]?.text || '';
    $('workspace-loading').hidden = true; $('mission-workspace').hidden = false;
    renderHeader(); renderBrief(); renderCandidates(); renderDetail(); renderChecks(); renderDelivery(); renderHistory(); setTab(state.tab,{write:false});
  }
  function schedulePoll() {
    clearTimeout(state.pollTimer); if (state.disposed) return;
    state.pollTimer = setTimeout(async () => { if (doc.visibilityState !== 'hidden') await refreshMission({quiet:true}); else schedulePoll(); },['queued','running'].includes(state.mission?.status) ? 4000 : 15000);
  }
  async function refreshMission({quiet=false} = {}) {
    if (state.fetching || state.disposed) return; state.fetching = true; $('refresh-mission').disabled = true;
    try {
      const result = await missionRequest('/api/missions/'+encodeURIComponent(missionId)); renderMission(result.mission); state.lastRead = new Date().toISOString();
      $('mission-persistence').classList.remove('is-stale');
      $('mission-persistence').textContent = state.service?.capabilities?.durableTasks ? '任务在后台独立推进；关闭此页后，可从首页重新打开。最近同步 '+date(state.lastRead)+'。' : '任务记录已保存。最近同步 '+date(state.lastRead)+'，重新打开此页可继续查看。';
      if (state.service?.publicAccess) $('mission-persistence').textContent += ' 请使用当前浏览器重新访问，并及时下载成果保存。';
      if (!quiet) clearError($('workspace-error'));
    } catch (error) {
      if (!state.mission) { $('workspace-loading').innerHTML = emptyMarkup('暂时无法打开这个任务',error.message)+'<button class="button" type="button" data-retry-mission>重新读取</button>'; setError($('workspace-error'),error); }
      else { $('mission-persistence').classList.add('is-stale'); $('mission-persistence').textContent = '同步暂时中断，当前显示最后读取的任务记录。'+error.message; if (!quiet) setError($('workspace-error'),error); }
    } finally { state.fetching = false; $('refresh-mission').disabled = state.busy; schedulePoll(); }
  }
  async function mutate(action,body = {}) {
    if (state.busy || !state.mission) return false;
    state.busy = true; clearError($('workspace-error')); renderHeader(); renderCandidates(); renderDetail();
    try {
      const result = await missionRequest('/api/missions/'+encodeURIComponent(missionId)+'/'+action,{method:'POST',body:{...body,expectedRevision:body.expectedRevision ?? state.mission.revision}});
      renderMission(result.mission); return true;
    } catch (error) {
      if (error.mission) renderMission(error.mission);
      if (error.code === 'revision_conflict') {
        const current = state.feedbackDrafts[state.focusId]; if (current) current.revision = state.mission?.revision; saveState();
        setError($('workspace-error'),new Error('任务记录刚刚发生变化，已重新读取。请核对当前方案后再提交；你的反馈文字已保留。'));
      } else setError($('workspace-error'),error);
      return false;
    } finally { state.busy = false; renderHeader(); renderCandidates(); renderDetail(); schedulePoll(); }
  }
  async function openBim() {
    const candidate = focusCandidate(); if (!candidate?.project || state.busy) return;
    $('open-candidate-bim').disabled = true; let library;
    try { library = await openBuildingLibrary(); const record = await library.create(candidate.project,{name:state.mission.title+' · '+candidate.name}); library.close(); library = null; location.assign('./bim.html?project='+encodeURIComponent(record.id)); }
    catch (error) { setError($('workspace-error'),new Error(error.message+' 也可以在交付页下载原始模型。')); $('open-candidate-bim').disabled = false; }
    finally { library?.close(); }
  }
  doc.addEventListener('click',async event => {
    const button = event.target.closest('button'); if (!button) return;
    if (button.dataset.missionTab) setTab(button.dataset.missionTab);
    if (button.dataset.focusCandidate) { setFocus(button.dataset.focusCandidate); $('candidate-detail').scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'}); }
    if (button.dataset.selectCandidate) {
      const candidate = array(state.mission?.candidates).find(item => item.id === button.dataset.selectCandidate);
      if (missionCandidateSelection(state.mission,candidate,{busy:state.busy}).disabled) return;
      if (await mutate('select',{candidateId:button.dataset.selectCandidate})) { setFocus(button.dataset.selectCandidate); toast(state.mission.status === 'blocked' ? '已保存深化方向，未解决的检查项继续保留。' : '已保存选择与本轮成果。'); }
    }
    if (button.dataset.comparisonView) { state.view = button.dataset.comparisonView; for (const item of doc.querySelectorAll('[data-comparison-view]')) item.setAttribute('aria-pressed',String(item === button)); for (const viewer of state.viewers) { viewer.mode = state.view; viewer.reset(); } }
    if (button.hasAttribute('data-retry-mission')) refreshMission();
  });
  $('review-candidates').addEventListener('click',() => { setTab('proposals'); $('proposals-heading').scrollIntoView({block:'start',behavior:'smooth'}); });
  $('reset-comparison').addEventListener('click',() => { for (const viewer of state.viewers) viewer.reset(); });
  $('refresh-mission').addEventListener('click',() => refreshMission());
  for (const action of ['pause','resume','cancel']) $('mission-'+action).addEventListener('click',async () => { if (await mutate('control',{action})) toast({pause:'已暂停任务，当前模型与记录已保留。',resume:'已提交继续执行，进展会自动更新。',cancel:'已取消后续执行，已有模型与记录仍可查看。'}[action]); });
  $('open-candidate-bim').addEventListener('click',openBim);
  $('view-candidate-checks').addEventListener('click',() => setTab('validation'));
  $('validation-candidate').addEventListener('change',() => setFocus($('validation-candidate').value));
  $('mission-feedback').addEventListener('input',rememberFeedback);
  $('feedback-form').addEventListener('submit',async event => {
    event.preventDefault(); const candidate = focusCandidate(), text = $('mission-feedback').value.trim(); if (!candidate || !text || !missionActions(state.mission).feedback || state.busy) return;
    rememberFeedback(); const draft = state.feedbackDrafts[candidate.id];
    if (await mutate('feedback',{text,candidateId:candidate.id,expectedRevision:draft?.revision ?? state.mission.revision})) { delete state.feedbackDrafts[candidate.id]; $('mission-feedback').value = ''; saveState(); toast('反馈已保存，下一轮设计已提交执行。'); }
  });
  doc.addEventListener('visibilitychange',() => { if (doc.visibilityState === 'visible') refreshMission({quiet:true}); });
  window.addEventListener('pagehide',() => { rememberFeedback(); state.disposed = true; clearTimeout(state.pollTimer); destroyViewers(); });
  window.addEventListener('pageshow',event => { if (event.persisted) { state.disposed = false; state.candidateSignature = null; refreshMission({quiet:true}); } });
  window.addEventListener('hashchange',() => setTab(location.hash.slice(1),{write:false}));
  await Promise.allSettled([refreshMission(),missionRequest('/api/missions/status').then(result => { state.service = result; })]);
}

if (typeof document !== 'undefined') {
  const boot = document.body?.dataset.missionPage === 'home' ? installHomepage(document) : document.body?.dataset.missionPage === 'workspace' ? installWorkspace(document) : null;
  boot?.catch(error => { const element = document.getElementById('workspace-error') || document.getElementById('commission-error'); if (element) setError(element,error); });
}
