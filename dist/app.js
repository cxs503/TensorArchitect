import { DEFAULT_MODEL, normalizeModel, sunPosition } from './core/physics.js';
import { BuildingViewer } from './viewer.js';
import { createProject, parseProject, serializeProject, exportDXF, exportOBJ, exportSVG, exportCSV, exportReport } from './core/project.js';
import { modelKey, comparisonBaseline } from './core/session.js';

const $ = id => document.getElementById(id);
const clone = value => structuredClone(value);
const FACADES = ['N', 'E', 'S', 'W'];
const LABELS = { N: '北', E: '东', S: '南', W: '西' };
const ANGLES = { N: 0, E: 90, S: 180, W: 270 };
const STORAGE = 'tensorarchitect.project.v1';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const num = (v, d = 2) => Number.isFinite(v) ? v.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
const keyOf = modelKey;
const clock = value => `${String(Math.floor(value)).padStart(2,'0')}:${String(Math.round((value%1)*60)).padStart(2,'0')}`;
const at = (object, path) => path.split('.').reduce((a, k) => a?.[k], object);
function setAt(object, path, value) { const pieces = path.split('.'); const last = pieces.pop(); const target = pieces.reduce((a, k) => a[k], object); target[last] = value; }

let project = createProject(DEFAULT_MODEL);
let panel = 'building', page = 'design', evaluation = null, baselineEvaluation = null, resultKey = null;
let search = null, searchKey = null, worker = null, requestId = 0, activeJob = null, progressTimer = null;
let undo = [], toastTimer = null, autoCalculate = null;
let storageAvailable = true;
try {
  const saved = localStorage.getItem(STORAGE);
  if (saved) project = parseProject(saved);
} catch (error) {
  storageAvailable = false;
  showError(`上次项目未能自动恢复：${error.message}。可通过“打开项目”导入已备份的 JSON。`);
}

const viewer = new BuildingViewer($('building-canvas'), {
  onSelectFacade(facade) {
    if (facade === project.current.targetFacade) return;
    updateModel(`targetFacade`, facade, { reRender: true });
    panel = 'facade'; renderControls();
    scheduleCalculation();
  }
});

function showError(message) { $('error-banner').textContent = message; $('error-banner').hidden = false; }
function clearError() { $('error-banner').hidden = true; $('error-banner').textContent = ''; }
function toast(message, error = false) {
  clearTimeout(toastTimer); $('toast').textContent = message;
  $('toast').classList.toggle('error', error); $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4200);
}

function persist() {
  project.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(STORAGE, serializeProject(project)); storageAvailable = true;
    const time = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' });
    $('save-status').textContent = `本机已保存 ${time} · 可导出 JSON 备份`;
  } catch {
    storageAvailable = false;
    $('save-status').textContent = '浏览器存储不可用，请导出项目 JSON 备份';
  }
}

function baselineForCurrent() {
  return comparisonBaseline(project.baseline, project.current);
}

function switchPage(next) {
  page = ['design','compare','methods'].includes(next) ? next : 'design';
  for (const p of ['design','compare','methods']) $(p + '-page').hidden = p !== page;
  document.querySelectorAll('.main-nav [data-nav]').forEach(button => {
    button.classList.toggle('active', button.dataset.nav === page);
    if (button.dataset.nav === page) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  if (page === 'design') requestAnimationFrame(() => viewer.resize());
  if (page === 'compare') renderComparison();
  history.replaceState(null, '', page === 'design' ? location.pathname : `#${page}`);
}

function numberField(path, label, unit, min, max, step = 1) {
  const id = `field-${path.replaceAll('.', '-')}`;
  return `<div class="field"><label for="${id}">${label}</label><div class="number-input"><input id="${id}" data-field="${path}" type="number" inputmode="decimal" value="${at(project.current, path)}" min="${min}" max="${max}" step="${step}" required><span>${unit}</span></div></div>`;
}
function rangeField(path, label, min, max, step, unit, displayScale = 1, digits = 1) {
  const value = at(project.current, path), id = `field-${path.replaceAll('.', '-')}`;
  const format = v => path === 'hour' ? clock(v) : `${num(v * displayScale,digits)} ${unit}`;
  return `<div class="field"><div class="field-head"><label for="${id}">${label}</label><span class="field-value" data-value-for="${path}">${format(value)}</span></div><input id="${id}" data-field="${path}" data-scale="${displayScale}" data-digits="${digits}" data-unit="${unit}" type="range" value="${value}" min="${min}" max="${max}" step="${step}"><div class="range-labels"><span>${format(min)}</span><span>${format(max)}</span></div></div>`;
}
function checkField(path, label, note = '') {
  return `<label class="check-field"><input data-field="${path}" type="checkbox" ${at(project.current, path) ? 'checked' : ''}><span>${label}${note ? `<small>${note}</small>` : ''}</span></label>`;
}

function renderControls() {
  document.querySelectorAll('[data-panel]').forEach(button => {
    button.classList.toggle('selected', button.dataset.panel === panel);
    button.setAttribute('aria-selected', button.dataset.panel === panel ? 'true' : 'false');
  });
  const m = project.current, f = m.targetFacade;
  const facadeButtons = `<div class="facade-buttons" aria-label="选择目标立面">${FACADES.map(k => `<button type="button" data-facade="${k}" class="${k === f ? 'selected' : ''}" aria-pressed="${k === f}">${LABELS[k]}</button>`).join('')}</div>`;
  if (panel === 'building') {
    $('controls').innerHTML = `<section class="form-section"><h3>规则单栋 · 参数化几何</h3>${numberField('width','建筑宽度','m',8,120,.5)}${numberField('depth','建筑进深','m',8,80,.5)}<div class="form-grid">${numberField('floors','层数','层',1,20,1)}${numberField('floorHeight','层高','m',2.5,5.5,.1)}</div>${rangeField('rotation','建筑旋转',0,360,5,'°',1,0)}</section><section class="form-section"><h3>本次分析朝向</h3>${facadeButtons}<p class="field-description">按模型局部朝向选择立面；建筑旋转会同步改变世界方位。</p></section><div class="field-callout">编辑几何后结果会标记为待更新。窗、遮阳与侧翼可在“立面”中分别调整。</div>`;
  } else if (panel === 'facade') {
    $('controls').innerHTML = `<section class="form-section"><h3>目标立面</h3>${facadeButtons}${rangeField(`wwr.${f}`,'窗墙比',.1,.65,.01,'%',100,0)}${rangeField(`overhang.${f}`,'水平遮阳出挑',0,3,.1,'m')}${rangeField(`fin.${f}`,'两侧翼出挑',0,3,.1,'m')}</section><section class="form-section"><h3>玻璃与代表房间</h3>${rangeField('glassVT','可见光透射比',0,1,.01,'',1,2)}${rangeField('glassSHGC','太阳得热系数',0,1,.01,'',1,2)}${numberField('roomDepth','代表房间进深','m',2,12,.5)}</section><div class="field-callout">每个窗单元采用同一组参数。采光网格位于 0.8 m 工作面，结果仅含直达天空光。</div>`;
  } else if (panel === 'scenario') {
    const city = Math.abs(m.latitude-30.2741)<.01 ? 'hangzhou' : Math.abs(m.latitude-31.2304)<.01 ? 'shanghai' : Math.abs(m.latitude-39.9042)<.01 ? 'beijing' : Math.abs(m.latitude-22.5431)<.01 ? 'shenzhen' : 'custom';
    $('controls').innerHTML = `<section class="form-section"><h3>地点与太阳位置</h3><div class="field"><label for="city-select">场景地点</label><select id="city-select">${[['hangzhou','杭州'],['shanghai','上海'],['beijing','北京'],['shenzhen','深圳'],['custom','自定义坐标']].map(([v,l])=>`<option value="${v}" ${city===v?'selected':''}>${l}</option>`).join('')}</select></div><div class="form-grid">${numberField('latitude','纬度','°',-89.9,89.9,.0001)}${numberField('longitude','经度','°',-180,180,.0001)}</div>${numberField('timezone','时区','UTC',-12,14,.5)}</section><section class="form-section"><h3>设计日</h3>${numberField('year','年份','年',2000,2100,1)}<div class="form-grid">${numberField('month','月份','月',1,12,1)}${numberField('day','日期','日',1,31,1)}</div>${rangeField('hour','模型显示时刻',0,24,.5,'',1,1)}</section><div class="field-callout">本地标准时，不含夏令时。辐射按设计日 06:00–18:00 积分，恒定 DNI 700 W/m²，不代表实测天气。滑块时刻用于显示太阳与即时阴影。</div>`;
  } else {
    $('controls').innerHTML = `<section class="form-section"><h3>候选方案的最低要求</h3>${numberField('minDaylight','最小平均天空光分量','%',0,15,.1)}${numberField('maxProjection','最大构件出挑','m',0,3,.1)}<p class="field-description">这两项是本项目的搜索条件，非规范合格阈值。</p></section><section class="form-section"><h3>优化时保留</h3>${checkField('locks.area','总建筑面积','当前搜索始终保留建筑体量与层数')}${checkField('locks.rotation','建筑方位','当前搜索始终保留建筑旋转')}${checkField('locks.wwr','窗墙比')}${checkField('locks.overhang','水平遮阳')}${checkField('locks.fin','两侧翼')}</section><div class="field-callout">锁定用于自动搜索。你仍可以手动编辑参数；搜索只调整目标立面，其他立面保持。</div>`;
  }
}

function renderModel() {
  const m = project.current, f = m.targetFacade;
  viewer.setModel(m);
  viewer.setSun(sunPosition(m));
  $('project-name').value = project.name;
  $('target-label').textContent = LABELS[f] + '立面';
  $('footer-facade').textContent = LABELS[f];
  $('direction-value').textContent = LABELS[f] + '立面';
  $('direction-angle').textContent = num((ANGLES[f] + m.rotation) % 360, 0) + '°';
  $('model-dimensions').textContent = `${num(m.width,1)} × ${num(m.depth,1)} m · ${m.floors} 层`;
  $('area-value').textContent = num(m.width*m.depth*m.floors,0);
  $('height-value').textContent = num(m.floors*m.floorHeight,1);
  $('footprint-value').textContent = num(m.width*m.depth,0);
  $('scene-meta').textContent = `${num(Math.abs(m.latitude),2)}°${m.latitude>=0?'N':'S'} · ${m.year}-${String(m.month).padStart(2,'0')}-${String(m.day).padStart(2,'0')}`;
  const sun = sunPosition(m);
  $('sun-meta').textContent = `太阳高度 ${num(sun.altitude,1)}° · 方位 ${num(sun.azimuth,0)}°`;
  $('undo-btn').disabled = undo.length === 0;
  const b = project.baseline;
  $('baseline-description').textContent = `${num(b.width*b.depth*b.floors,0)} m² · ${b.floors} 层 · 基准参数保留，比较时使用当前地点、设计日与代表房间进深。`;
}

function invalidate() {
  evaluation = null; baselineEvaluation = null; resultKey = null;
  viewer.setResults(null);
  cancelJob(false);
  $('result-status').textContent = '待更新'; $('result-status').className = 'status-tag pending';
  $('solar-value').textContent = '—'; $('shade-value').textContent = '—'; $('daylight-value').textContent = '—';
  $('solar-delta').textContent = '参数已修改，请重新计算';
  $('solar-delta').className = 'metric-note';
  $('daylight-grid').innerHTML = '<p>计算后显示实际积分结果</p>';
  $('daylight-grid').style.gridTemplateColumns = '1fr';
  $('daylight-range').textContent = '%';
  $('constraint-summary').innerHTML = '<span>约束等待检查</span>';
  updateExportAvailability();
}

function updateModel(path, value, { reRender = false } = {}) {
  const next = clone(project.current);
  setAt(next, path, value);
  try {
    const checked = normalizeModel(next);
    if (keyOf(checked) === keyOf(project.current)) return;
    undo.push(clone(project.current)); if (undo.length > 60) undo.shift();
    project.current = checked;
    clearError(); invalidate(); renderModel(); persist();
    if (reRender) renderControls();
    if (page === 'compare') renderComparison();
  } catch (error) { renderControls(); showError(error.message); }
}

function applyModel(next, message, calculate = true) {
  try {
    const checked = normalizeModel(next);
    undo.push(clone(project.current)); if (undo.length > 60) undo.shift();
    project.current = checked; clearError(); invalidate(); renderModel(); renderControls(); persist();
    if (message) toast(message);
    if (calculate) runJob('evaluate');
  } catch (error) { showError(error.message); }
}

function makeWorker() {
  const next = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  next.onmessage = ({ data }) => {
    if (!activeJob || data.id !== activeJob.id || data.key !== keyOf(project.current)) return;
    finishJob();
    if (data.kind === 'error') {
      $('result-status').textContent = '计算失败'; $('result-status').className = 'status-tag error';
      showError(data.message); return;
    }
    if (data.kind === 'evaluate') {
      evaluation = data.evaluation; baselineEvaluation = data.baselineEvaluation; resultKey = data.key;
      renderResults(); clearError();
    } else if (data.kind === 'optimize') {
      search = data.search; searchKey = data.key;
      evaluation = data.search.baseline; baselineEvaluation = null; resultKey = data.key;
      renderResults(); renderComparison(); switchPage('compare');
      toast(`已计算 ${search.evaluatedCount ?? search.candidates.length} 个组合，得到 ${search.candidates.length} 个候选`);
    }
  };
  next.onerror = event => {
    event.preventDefault(); finishJob();
    $('result-status').textContent = '计算失败'; $('result-status').className = 'status-tag error';
    showError('计算模块未能完成任务。请刷新重试；项目仍可导出保存。');
  };
  return next;
}

function finishJob() {
  clearInterval(progressTimer); progressTimer = null; activeJob = null;
  $('progress-status').hidden = true;
  for (const id of ['calculate-btn','optimize-btn','compare-optimize-btn','empty-optimize-btn']) if ($(id)) $(id).disabled = false;
}
function cancelJob(notify = true) {
  if (activeJob) { worker?.terminate(); worker = null; finishJob(); if (notify) toast('已停止计算，保留当前模型'); }
}
function runJob(kind) {
  clearTimeout(autoCalculate); cancelJob(false); clearError();
  try {
    if (!worker) worker = makeWorker();
    const id = ++requestId, key = keyOf(project.current);
    activeJob = { id, kind, started: performance.now() };
    $('result-status').textContent = kind === 'optimize' ? '搜索中' : '计算中';
    $('result-status').className = 'status-tag busy';
    for (const name of ['calculate-btn','optimize-btn','compare-optimize-btn','empty-optimize-btn']) if ($(name)) $(name).disabled = true;
    const updateProgress = () => {
      if (!activeJob) return;
      const seconds = Math.floor((performance.now()-activeJob.started)/1000);
      $('progress-status').hidden = false;
      $('progress-status').innerHTML = `${kind === 'optimize' ? '正在逐一计算参数组合' : '正在积分太阳辐射与天空光'} · ${seconds}s <button id="cancel-job-btn" class="text-button">停止</button>`;
    };
    updateProgress(); progressTimer = setInterval(updateProgress, 1000);
    worker.postMessage({ id, kind, key, model: clone(project.current), baseline: baselineForCurrent() });
  } catch (error) { finishJob(); showError(error.message); }
}
function scheduleCalculation() { clearTimeout(autoCalculate); autoCalculate = setTimeout(() => runJob('evaluate'), 250); }

function renderResults() {
  if (!evaluation || resultKey !== keyOf(project.current)) return;
  const f = evaluation.facades[project.current.targetFacade];
  viewer.setResults(evaluation); viewer.setSun(evaluation.sun);
  $('result-status').textContent = '已计算'; $('result-status').className = 'status-tag done';
  $('solar-value').textContent = num(f.solar.transmittedKWhM2Facade,3);
  $('shade-value').textContent = num(f.solar.shadeFraction*100,1)+'%';
  $('daylight-value').textContent = num(f.daylight.mean,2)+'%';
  const b = baselineEvaluation?.facades[project.current.targetFacade]?.solar.transmittedKWhM2Facade;
  const delta = b > 1e-9 ? (f.solar.transmittedKWhM2Facade/b-1)*100 : null;
  $('solar-delta').className = 'metric-note' + (delta>0.05?' negative':'');
  $('solar-delta').textContent = delta === null ? '按固定立面面积归一' : Math.abs(delta)<.05 ? '与项目基准相同 · 共同设计场景' : `${delta < 0 ? '较基准降低' : '较基准增加'} ${num(Math.abs(delta),1)}% · 共同场景`;
  const d = f.daylight;
  $('daylight-range').textContent = `${num(d.min,2)}–${num(d.max,2)}%`;
  $('daylight-grid').style.gridTemplateColumns = `repeat(${d.cols || 5},1fr)`;
  $('daylight-grid').innerHTML = d.grid.map(point => {
    const t = Math.min(1, Math.max(0, point.value / Math.max(d.max,1e-6)));
    const color = `rgb(${Math.round(226-132*t)},${Math.round(239-77*t)},${Math.round(236-75*t)})`;
    return `<span class="daylight-cell" style="background:${color};color:${t>.65?'#fff':'#355b61'}" title="距窗 ${num(point.depth,2)} m；天空光 ${num(point.value,3)}%">${num(point.value,1)}</span>`;
  }).join('');
  const constraints = evaluation.constraints?.items || [];
  $('constraint-summary').innerHTML = constraints.map(item => {
    const passed = item.passed ?? item.pass ?? item.satisfied ?? false;
    return `<div class="constraint-row"><span>${esc(item.label || item.name || item.id)}</span><strong class="${passed?'ok':'fail'}">${passed?'满足':'未满足'}</strong></div>`;
  }).join('') || '<span>当前计算完成</span>';
  updateExportAvailability();
}

function changeText(changes) {
  if (Array.isArray(changes)) return changes.map(c => {
    if(typeof c === 'string') return c;
    const percent = c.field === 'wwr';
    const unit = percent ? '%' : c.unit || (['overhang','fin'].includes(c.field)?'m':'');
    const from = c.from ?? c.before, to = c.to ?? c.after;
    return `${c.label || c.field || c.path || ''}：${num(percent?from*100:from,percent?0:1)} → ${num(percent?to*100:to,percent?0:1)} ${unit}`;
  }).filter(Boolean);
  return [];
}

function renderComparison() {
  const candidates = search?.candidates || [];
  $('candidate-count').textContent = String(candidates.length);
  if (!search) {
    $('compare-context').textContent = '';
    $('candidate-list').innerHTML = '<div class="empty-state"><div class="empty-symbol" aria-hidden="true">⌘</div><h2>让下一步修改有据可依</h2><p>先编辑建筑与目标立面，再搜索不同窗比例、遮阳和侧翼组合。满足约束的候选会在这里展示。</p><button class="button primary" id="empty-optimize-btn">开始搜索</button></div>';
  } else {
    const base = search.baseline, f = base?.model?.targetFacade || project.current.targetFacade;
    const baseSolar = base?.facades[f]?.solar.transmittedKWhM2Facade;
    const stale = searchKey !== keyOf(project.current);
    $('compare-context').innerHTML = `<strong>${LABELS[f]}立面</strong> · 已评估 ${esc(search.evaluatedCount ?? candidates.length)} 个组合 · 搜索起点 ${num(baseSolar,3)} kWh/m²${stale?' · 当前参数已改变，以下候选保留其原始搜索条件':''}`;
    if (!candidates.length) {
      $('candidate-list').innerHTML = `<div class="empty-state"><h2>当前范围内没有新的候选</h2><p>${esc(search.message || '检查是否锁定了全部参数，或适当调整天空光下限与出挑范围，再重新搜索。')}</p><button class="button secondary" data-nav="design">返回设计参数</button></div>`;
    } else $('candidate-list').innerHTML = candidates.map((candidate,index) => {
      const r = candidate.evaluation.facades[candidate.model.targetFacade], solar = r.solar.transmittedKWhM2Facade;
      const improvement = baseSolar>1e-9 ? (1-solar/baseSolar)*100 : 0;
      const changed = changeText(candidate.changes);
      const fallback = `窗墙比 ${num(candidate.model.wwr[f]*100,0)}% · 遮阳 ${num(candidate.model.overhang[f],1)} m · 侧翼 ${num(candidate.model.fin[f],1)} m`;
      return `<article class="candidate-card ${candidate.feasible?'feasible':'infeasible'}"><div class="candidate-header"><h2>${esc(candidate.label || `候选 ${index+1}`)}</h2><span class="status-tag ${candidate.feasible?'done':'pending'}">${candidate.feasible?'满足搜索约束':'未满足约束'}</span></div><div class="candidate-body"><div class="metric-label">目标立面直射得热指标</div><div class="candidate-number">${num(solar,3)}<small>kWh/m²</small></div><p class="candidate-delta">${improvement>=0?'较搜索起点降低':'较搜索起点增加'} ${num(Math.abs(improvement),1)}%</p><div class="candidate-metrics"><div><span>平均天空光分量</span><strong>${num(r.daylight.mean,2)}%</strong></div><div><span>直射遮挡率</span><strong>${num(r.solar.shadeFraction*100,1)}%</strong></div></div><div class="candidate-changes">${changed.length?changed.map(c=>`<div>${esc(c)}</div>`).join(''):esc(fallback)}</div><p class="candidate-explanation">${esc(candidate.explanation || '在本次设计场景中重新计算；详细假设见计算说明。')}</p><button class="button ${candidate.feasible?'primary':'secondary'}" data-apply-candidate="${index}">${candidate.feasible?'采用并继续设计':'载入未达标方案检查'}</button></div></article>`;
    }).join('');
  }
  $('saved-list').innerHTML = project.saved.length ? project.saved.map(item => {
    const m = item.model, f = m.targetFacade;
    return `<article class="saved-item"><div><strong>${esc(item.name)}</strong><span>${LABELS[f]} · 窗 ${num(m.wwr[f]*100,0)}% · 遮阳 ${num(m.overhang[f],1)} m</span></div><button class="button secondary" data-load-saved="${esc(item.id)}">打开</button></article>`;
  }).join('') : '<p class="saved-empty">尚未保存方案。点击“保存当前方案”保留一个可恢复的版本。</p>';
}

function saveVariant() {
  if (project.saved.length >= 30) { toast('本项目已保存 30 个方案。请导出备份后建立新项目。',true); return; }
  const f = project.current.targetFacade;
  project.saved.push({ id: `v-${Date.now()}-${project.saved.length}`, name: `方案 ${String(project.saved.length+1).padStart(2,'0')} · ${LABELS[f]}立面`, model: clone(project.current) });
  persist(); renderComparison(); toast('当前方案已保存，可在“方案比较”中恢复');
}

function updateExportAvailability() {
  const valid = !!evaluation && resultKey === keyOf(project.current);
  document.querySelectorAll('.result-export').forEach(b => { b.disabled = !valid; });
  $('export-note').textContent = valid ? '当前结果可导出。HTML 报告可在浏览器中打印或另存为 PDF。' : '模型可以导出。数据与报告需要先计算当前方案。';
}

function download(text, name, mime) {
  const blob = new Blob([text], { type: mime }); const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function exportFile(type) {
  try {
    const filename = (project.name || 'TensorArchitect').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,75);
    const m = project.current;
    if (['csv','report'].includes(type) && (!evaluation || resultKey !== keyOf(m))) throw new Error('请先计算当前方案，再导出分析结果。');
    if (type==='json') download(serializeProject(project),`${filename}.tensorarchitect.json`,'application/json');
    else if (type==='dxf') download(exportDXF(m),`${filename}.dxf`,'application/dxf');
    else if (type==='obj') download(exportOBJ(m),`${filename}.obj`,'text/plain');
    else if (type==='svg') download(exportSVG(m),`${filename}.svg`,'image/svg+xml');
    else if (type==='csv') download(exportCSV(evaluation),`${filename}-analysis.csv`,'text/csv;charset=utf-8');
    else if (type==='report') download(exportReport({...project,baseline:baselineForCurrent()},evaluation,baselineEvaluation),`${filename}-report.html`,'text/html;charset=utf-8');
    $('export-dialog').close(); toast('已生成导出文件');
  } catch (error) { toast(error.message,true); }
}

document.addEventListener('click', event => {
  const nav = event.target.closest('[data-nav]'); if (nav) switchPage(nav.dataset.nav);
  const method = event.target.closest('[data-method-link]'); if (method) { event.preventDefault(); switchPage('methods'); }
  const tab = event.target.closest('[data-panel]'); if (tab) { panel = tab.dataset.panel; renderControls(); }
  const facade = event.target.closest('[data-facade]'); if (facade) { updateModel('targetFacade',facade.dataset.facade,{reRender:true}); scheduleCalculation(); }
  const view = event.target.closest('[data-view]'); if (view) {
    viewer.setMode(view.dataset.view);
    document.querySelectorAll('[data-view]').forEach(b=>{b.classList.toggle('selected',b===view);b.setAttribute('aria-pressed',b===view?'true':'false');});
  }
  const exported = event.target.closest('[data-export]'); if (exported) exportFile(exported.dataset.export);
  const candidate = event.target.closest('[data-apply-candidate]'); if (candidate && search) {
    const item = search.candidates[Number(candidate.dataset.applyCandidate)];
    if (item) { applyModel(item.model,item.feasible?'已采用候选方案，正在重新计算':'已载入未达标候选，请检查约束'); switchPage('design'); }
  }
  const saved = event.target.closest('[data-load-saved]'); if (saved) {
    const item = project.saved.find(v=>v.id===saved.dataset.loadSaved);
    if (item) { applyModel(item.model,'已恢复保存的方案'); switchPage('design'); }
  }
  const id = event.target.closest('button')?.id;
  if (['optimize-btn','compare-optimize-btn','empty-optimize-btn'].includes(id)) runJob('optimize');
  if (['save-variant-btn','compare-save-btn'].includes(id)) saveVariant();
  if (id==='cancel-job-btn') { cancelJob(); $('result-status').textContent='已停止'; $('result-status').className='status-tag pending'; }
});

$('controls').addEventListener('input',event=>{
  const input = event.target;
  if (input.type!=='range' || !input.dataset.field) return;
  updateModel(input.dataset.field,Number(input.value));
  const output = $('controls').querySelector(`[data-value-for="${input.dataset.field}"]`);
  if (output) output.textContent = input.dataset.field === 'hour' ? clock(Number(input.value)) : `${num(Number(input.value)*Number(input.dataset.scale),Number(input.dataset.digits))} ${input.dataset.unit}`;
});
$('controls').addEventListener('change',event=>{
  const input=event.target;
  if (input.id==='city-select') {
    const cities={hangzhou:[30.2741,120.1551,8],shanghai:[31.2304,121.4737,8],beijing:[39.9042,116.4074,8],shenzhen:[22.5431,114.0579,8]};
    if(cities[input.value]) { const m=clone(project.current);[m.latitude,m.longitude,m.timezone]=cities[input.value];applyModel(m,'地点已更新',false); }
    return;
  }
  if (!input.dataset.field || input.type==='range') return;
  if (input.type==='checkbox') updateModel(input.dataset.field,input.checked);
  else {
    if (!input.checkValidity() || input.value.trim()==='') {
      const label = input.labels?.[0]?.textContent || '参数';
      const old = at(project.current,input.dataset.field);
      input.value = old;
      showError(`${label}的输入无效，已恢复为 ${old}。请按字段范围填写有限数值。`);
      return;
    }
    updateModel(input.dataset.field,Number(input.value));
  }
});
$('project-name').addEventListener('change',()=>{
  const name=$('project-name').value.trim() || '未命名建筑方案';project.name=name;project.current.name=name;persist();
});
$('calculate-btn').addEventListener('click',()=>runJob('evaluate'));
$('reset-view-btn').addEventListener('click',()=>viewer.resetView());
$('solar-overlay-btn').addEventListener('click',()=>{
  const button=$('solar-overlay-btn'), selected=button.getAttribute('aria-pressed')!=='true';
  button.setAttribute('aria-pressed',String(selected));viewer.setOverlay(selected?'solar':'material');
  if(selected && !evaluation) toast('请先计算当前方案，辐射图层将使用实际分析结果');
});
$('undo-btn').addEventListener('click',()=>{
  if(!undo.length)return;project.current=undo.pop();invalidate();renderModel();renderControls();persist();
});
$('reset-btn').addEventListener('click',()=>applyModel(DEFAULT_MODEL,'已恢复示例参数；保存方案与基准仍保留'));
$('set-baseline-btn').addEventListener('click',()=>{project.baseline=clone(project.current);persist();renderModel();runJob('evaluate');toast('当前模型已设为项目基准');});
$('restore-baseline-btn').addEventListener('click',()=>{applyModel(project.baseline,'已恢复项目基准');switchPage('design');});
$('export-btn').addEventListener('click',()=>{updateExportAvailability();$('export-dialog').showModal();});
$('close-export-btn').addEventListener('click',()=>$('export-dialog').close());
$('export-dialog').addEventListener('click',event=>{if(event.target===$('export-dialog')) { const r=event.target.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)event.target.close(); }});
$('import-btn').addEventListener('click',()=>$('project-file').click());
$('project-file').addEventListener('change',async event=>{
  const file=event.target.files[0]; if(!file)return;
  try {
    if(file.size>2*1024*1024)throw new Error('项目文件超过 2 MB 限制。');
    const loaded=parseProject(await file.text());
    cancelJob(false);project=loaded;undo=[];search=null;searchKey=null;invalidate();renderModel();renderControls();renderComparison();persist();clearError();
    switchPage('design');runJob('evaluate');toast('项目已打开，正在重新计算');
  } catch(error){showError(error.message);toast('项目未能打开，当前项目保持不变',true);}
  event.target.value='';
});
window.addEventListener('beforeunload',()=>{if(!storageAvailable)persist();});
document.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();saveVariant();}
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'&&!['INPUT','TEXTAREA'].includes(event.target.tagName)){event.preventDefault();$('undo-btn').click();}
});

renderControls();renderModel();renderComparison();persist();
switchPage(location.hash.slice(1));
runJob('evaluate');
fetch('./validation.json').then(response=>{if(!response.ok)throw new Error('missing');return response.json();}).then(data=>{
  const total=data.tests?.passed??data.passed;
  $('validation-summary').textContent=Number.isFinite(total)?`${total} 项测试通过 · ${data.engineVersion||data.version||'0.1.0'}`:'查看本版本验证记录';
}).catch(()=>{$('validation-summary').textContent='验证记录尚未生成';});
