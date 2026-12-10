import {createProductionTask} from './core/design-production.js';
import {buildingProjectKey} from './core/building-project.js';
import {clone, escapeHTML, hashJSON} from './core/production-data.js';
import {GRAVITY_DRAINAGE_TOOL, inspectDrainageSegment} from './core/project-tasks/gravity-drainage-production.js';
import {assertCurrentStructuralModel as assertCurrentSavedModel} from './project-structural-workflow-ui.js';

const fields = [
 ['direction', '流向', 'direction'], ['geometrySource', '几何依据', 'text'], ['serviceSource', '重力排水用途和流向依据', 'text'],
 ['demandM3s', '设计流量（m³/s）', 'number'], ['demandSource', '流量依据', 'text'],
 ['manningN', '曼宁粗糙系数（s/m⅓）', 'number'], ['roughnessSource', '粗糙系数依据', 'text'],
 ['maxFillRatio', '允许充满度（0–1）', 'number'], ['fillLimitSource', '充满度限值依据', 'text']
];
const directions = {'start-to-end':'模型起点 → 终点', 'end-to-start':'模型终点 → 起点'};
const fieldValue = (key, value) => (key === 'direction' ? directions[value] : value) ?? '待补';

export function drainageInputForm(task) {
 const e = escapeHTML;
 const inputs = fields.map(([key, label, kind]) => {
  const value = task.input[key] ?? '';
  const attrs = ' data-input-task="' + e(task.id) + '" data-input-path="' + e(JSON.stringify([key])) +
   '" data-input-kind="' + (kind === 'number' ? 'number' : 'string') + '"';
  const element = kind === 'direction'
   ? '<select' + attrs + '><option value="">请选择流向</option>' + Object.entries(directions).map(([v, name]) =>
    '<option value="' + v + '"' + (v === value ? ' selected' : '') + '>' + name + '</option>').join('') + '</select>'
   : '<input' + attrs + (kind === 'number' ? ' type="number" step="any"' : ' type="text"') + ' value="' + e(value) + '">';
  return '<label>' + e(label) + element + '</label>';
 });
 return '<div class="production-form">' + inputs.join('') + '</div>';
}

export function drainageCandidateText(candidate) {
 if (!candidate) return '';
 const {start, end, systemId, diameterM, runM} = candidate;
 const format = point => point.map(x => Number(x.toPrecision(10))).join(', ');
 const lines = ['系统 ' + systemId + ' · 内径 ' + diameterM + ' m · 水平长度 ' + runM + ' m',
  '模型起点 (' + format(start) + ') m → 终点 (' + format(end) + ') m'];
 if (candidate.mode === 'update') {
  lines.push('已有任务 '+candidate.taskId+' · 原系统 '+candidate.previousSystemId+' · 原模型摘要 '+candidate.previousSHA256);
  lines.push(...fields.map(([key,label]) => label + '：' + fieldValue(key,candidate.previousInput[key])));
  if (candidate.bindings.length) lines.push('另有参数或上游绑定：' + JSON.stringify(candidate.bindings));
 }
 if (candidate.reason) lines.push(candidate.reason);
 return lines.join('\n');
}

export function createDrainageWorkflow(controller, readCurrent) {
 let preview = null;
 function assertAvailable(ticket) {
  const current = controller.state();
  if (!controller.canReplace(ticket) || current.busy || current.exporting || current.invalidCount)
   throw new Error('工作区已变化或正在计算，请重新读取当前项目管段。');
 }
 async function read(workspace, ticket) {
  const records = await readCurrent();
  const source = await assertCurrentSavedModel(workspace, records);
  assertAvailable(ticket);
  return source;
 }
 function assertSource(source, expected) {
  if (JSON.stringify(source) !== JSON.stringify(expected)) throw new Error('工程、选定模型或保存版本已改变，请重新读取管段。');
 }
 async function prepare() {
  preview = null;
  const ticket = controller.beginReplacement(), workspace = controller.state().workspace;
  assertAvailable(ticket);
  const source = await read(workspace, ticket);
  const candidates = [], excluded = [];
  for (const object of workspace.project.bim.elements.filter(e => e.category === 'pipe')) {
   let geometry;
   try { geometry = inspectDrainageSegment(workspace.project, object); }
   catch (error) { excluded.push({objectId:object.id, reason:error.message}); continue; }
   const {system, start, end, runM, diameterM} = geometry;
   const taskId = 'project-drainage-' + (await hashJSON([source.projectId, source.selectedBuildingId, object.id])).slice(0,32);
   let task = workspace.tasks.find(row => row.id === taskId);
   let mode = 'add', reason = '';
   if (!task) {
    // A pre-existing manually authored task may have downstream bindings to its original ID.
    const matches = workspace.tasks.filter(row => row.toolId === GRAVITY_DRAINAGE_TOOL &&
     (row.objectIds.includes(object.id) || row.input.objectId === object.id));
    if (matches.length === 1 && !matches[0].id.startsWith('project-drainage-') &&
        /^[0-9a-f]{64}$/.test(matches[0].input.expectedProjectSHA256)) task = matches[0];
    else if (matches.length) {
     mode = 'conflict';
     reason = '已有此管段的任务，请在任务区核对其模型版本及工况，避免重复创建。';
    }
   }
   if (task) {
    const compatible = task.toolId === GRAVITY_DRAINAGE_TOOL && task.objectIds.length === 1 &&
     task.objectIds[0] === object.id && task.input.objectId === object.id &&
     task.bindings.some(b => b.source.kind === 'project' && b.targetPath.join('.') === 'project');
    if (!compatible) {
     mode = 'conflict';
     reason = '已有任务的对象或模型绑定已更改，请在任务区核查。';
    } else {
     const sameModel = task.input.expectedProjectSHA256 === source.modelSHA256 &&
      task.input.systemId === system.id && task.projectKey === buildingProjectKey(workspace.project);
     mode = sameModel ? 'current' : 'update';
    }
   }
   candidates.push({taskId:task?.id ?? taskId, objectId:object.id, name:object.name, systemId:system.id, start,end,runM,diameterM,mode,reason,
    previousSystemId:task?.input?.systemId ?? null, previousSHA256:task?.input?.expectedProjectSHA256 ?? null,
    previousInput:task ? Object.fromEntries(fields.map(([key]) => [key, task.input[key] ?? null])) : null,
    bindings:task?.bindings.filter(b=>b.source.kind!=='project') ?? []});
  }
  assertSource(await read(workspace, ticket),source);
  preview = {ticket, source, candidates, excluded};
  return clone(preview);
 }
 async function apply(objectId, confirmed = false) {
  const captured = preview;
  if (!captured) throw new Error('请先读取当前 BIM 管段。');
  assertAvailable(captured.ticket);
  const candidate = captured.candidates.find(row => row.objectId === objectId);
  if (!candidate || candidate.mode === 'conflict') throw new Error('请选择当前预览中的有效管段。');
  if (candidate.mode === 'update' && confirmed !== true) throw new Error('请先核对新版端点及既有工程条件。');
  const workspace = controller.state().workspace;
  const source = await read(workspace, captured.ticket);
  assertSource(source, captured.source);
  assertSource(await read(workspace, captured.ticket), source);
  assertAvailable(captured.ticket);
  if (candidate.mode === 'current') return {taskId:candidate.taskId, mode:'current'};
  controller.edit(w => {
   let task = w.tasks.find(row => row.id === candidate.taskId);
   if (!task) {
    task = createProductionTask(GRAVITY_DRAINAGE_TOOL, {taskId:candidate.taskId,project:w.project});
    task.objectIds = [objectId];
    task.title = ('重力排水 · ' + candidate.name).slice(0,500);
    w.tasks.push(task);
   }
   Object.assign(task.input, {objectId, systemId:candidate.systemId, expectedProjectSHA256:source.modelSHA256});
   task.projectKey = buildingProjectKey(w.project);
   task.basis.status = 'provisional';
  }, {clearEditors:['task:'+candidate.taskId+':input']});
  preview = null;
  return {taskId:candidate.taskId, mode:candidate.mode};
 }
 return {prepare, apply};
}
