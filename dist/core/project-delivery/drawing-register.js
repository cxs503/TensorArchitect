/** WP-006 · Replay the actual sheet set from the frozen task results and project.
 * Input and result digests are verified at the stage boundaries. No received HTML,
 * CAD program or professional solver is executed here. */
import {buildingDrawingFileId, createBuildingDrawingSet} from '../building-drawings.js';
import {createBimDrawingSet} from '../bim-drawings.js';
import {exportBIMIFC} from '../bim-exchange.js';
import {exportBuildingIFC} from '../building-io.js';
import {listProductionTools} from '../production-tools.js';
import {buildingProjectKey} from '../building-project.js';
import {ENGINEERING_CALCULATION_TOOLS, ENGINEERING_DISCIPLINES, createEngineeringDisciplineDrawings} from '../engineering-delivery.js';
import {canonicalJSON, escapeHTML, json, sha256} from '../production-data.js';
import {productionCalculationBook} from '../production-tools.js';
import {createProductionSheets, productionSheetFiles} from '../production-drawings.js';
import {CEILING_OPENING_TOOL, ceilingModelspaceDelivery} from '../project-tasks/ceiling-opening-production.js';
import {CROSS_SERVICE_TOOL, crossServiceModelspaceDelivery} from '../project-tasks/cross-service-production.js';

// Bounded evidence for a family, never proof of its full design scope. Unmapped
// tools stay visible as tasks; neither a matching title nor a file suffix qualifies.
const families = new Map(ENGINEERING_CALCULATION_TOOLS.map(t => [t.id, t.family]));
for (const [id, tools] of Object.entries({
  'site-grading': ['site.grading'],
  'architecture-geometry': ['architecture.schedules'],
  'architecture-access': ['architecture.egress'],
  'structure-static': ['structure.plane-stress.cst','structure.plane-stress.wall','structure.plate.rectangular','structure.plate.mesh','structure.plate.bim','structure.plate.bim-mesh','structure.plate-frame.coupled','structure.wall-plate-frame.coupled','structure.multi-surface.bim'],
  'structure-seismic': ['structure.frame3d.modal','structure.frame3d.response-spectrum','structure.frame3d.buckling'],
  'structure-members': ['structure.rc.rectangular-flexure','structure.rc.biaxial-strain','structure.rc.detailing.straight'],
  'structure-foundation': ['structure.rc.footing-biaxial.bim','structure.rc.footing-longitudinal.bim','structure.rc.footing-open-cage.bim','structure.rc.footing-u-link-shear-pitch.bim','structure.rc.footing-closed-cage.bim'],
  'hvac-loads': ['hvac.room-load-series','hvac.building-thermal.simulate'],
  'hvac-systems': ['hvac.fan-supply-tree.bim','hvac.room-fan-service.bim','hvac.room-air-system.bim'],
  'plumbing-network': ['plumbing.pressure-tree','plumbing.hydraulic-network','plumbing.gravity-drainage.bim','plumbing.parallel-pump-duty.bim'],
  'fire-systems': ['fire.cause-effect','fire.tank-pump-npsh.bim','fire.tank-pump-electric-npsh.bim','fire.parallel-tank-npsh.bim'],
  'electrical-loads': ['electrical.distribution-tree','electrical.radial-load-route-delivery.bim'],
  'electrical-protection': ['electrical.short-circuit-coordination'],
  'intelligent-topology': ['intelligent.network-capacity'],
  'interiors-finishes': ['interiors.finishes','interiors.finish-material-variation.bim'],
  'interiors-coordination': [CEILING_OPENING_TOOL],
  'energy-operational': ['energy.building-thermal.account'],
})) for (const tool of tools) families.set(tool, id);

const decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
function requireMatch(value, message) {
  if (!value) throw new RangeError('专业图纸核对失败 · ' + message);
}
function readText(contents, name) {
  const value = contents.get(name);
  requireMatch(value?.length, '缺少文件或文件为空 · ' + name);
  return typeof value === 'string' ? value : decoder.decode(value);
}
function compareFile(contents, expectedFiles, name, content) {
  requireMatch(!expectedFiles.has(name), '同一路径重复登记 · ' + name);
  requireMatch(readText(contents, name) === content, '实物内容与本版重建结果不同 · ' + name);
  expectedFiles.add(name);
}

// Source coordination sheets are a third set. Keep plans, elevations, sections
// and room key plans separate from task output and discipline-filtered projections.
// Never mix in sheets of a separately generated model or a reinforcement candidate.
const sourceDirectory = 'bim-and-coordination/model-and-coordination/';
function replayCoordination(project, createdAt, contents, expectedFiles) {
  if (!project) return null;
  const prefix = sourceDirectory, options = {createdAt};
  const sourceIFC = prefix + 'model.ifc';
  compareFile(contents, expectedFiles, sourceIFC,
    project.bim ? exportBIMIFC(project, options) : exportBuildingIFC(project, options));
  const set = project.bim ? createBimDrawingSet(project, {allowEmptyViews:true}) : createBuildingDrawingSet(project);
  const drawingBook = prefix + (project.bim ? 'BIM-drawing-book.html' : 'drawing-book.html');
  const drawingIndex = prefix + (project.bim ? 'BIM-drawings-index.json' : 'drawing-index.json');
  compareFile(contents, expectedFiles, drawingBook, set.html);
  compareFile(contents, expectedFiles, drawingIndex, json(set.index));
  const byName = new Map((set.files ?? []).map(f => [f.name, f.content]));
  const sheets = set.sheets.map(sheet => {
    const svg = project.bim ? sheet.svg : sheet.filename;
    const dxf = project.bim ? sheet.dxf : sheet.dxfFilename;
    compareFile(contents, expectedFiles, prefix + svg, project.bim ? byName.get(svg) : sheet.svg);
    compareFile(contents, expectedFiles, prefix + dxf, project.bim ? byName.get(dxf) : sheet.dxf);
    return {id:sheet.id, title:sheet.title, kind:sheet.view.kind, levelId:sheet.view.levelId ?? null,
      svg:prefix + svg, dxf:prefix + dxf};
  });
  return {scope:'coordination-only', sourceIFC, drawingBook, drawingIndex, sheets,
    omittedViews:set.index.omittedViews ?? [], thirdPartyReadback:false, readyForConstruction:false};
}

async function replayModelspace(task, stem, contents, expectedFiles) {
  const ceiling = task.toolId === CEILING_OPENING_TOOL;
  if (!ceiling && task.toolId !== CROSS_SERVICE_TOOL) return [];
  const directory = stem + (ceiling ? 'ceiling-modelspace/' : 'cross-service-modelspace/');
  const {files, manifest} = await (ceiling ? ceilingModelspaceDelivery(task) : crossServiceModelspaceDelivery(task));
  compareFile(contents, expectedFiles, directory + 'manifest.json', json(manifest));
  for (const file of files) compareFile(contents, expectedFiles, directory + file.name, file.content);
  return (ceiling ? manifest.plans : manifest.index).map(row => ({dxf:directory + row.name, levelId:row.levelId}));
}

function resultUse(task, request, workspace, projectKey) {
  if (!task.result) return 'missing';
  const changes = workspace.reviews.some(r => r.taskId === task.id && r.resultSHA256 === task.resultSHA256 && r.decision === 'changes-requested');
  if (task.status !== 'calculated' || changes || task.result.issues?.some(i => i.severity === 'error')) return 'diagnostic';
  const referenced = request.objectIds.length || request.spaceIds.length || request.bindings.some(b => b.source.kind === 'project');
  if (request.projectKey === null && !referenced) {
    requireMatch(task.association === 'independent', '独立任务误记为模型成果 · ' + task.id);
    return 'independent';
  }
  requireMatch(projectKey && request.projectKey === projectKey && task.association === 'current-reference', '任务未绑定本版模型 · ' + task.id);
  return referenced ? 'current' : 'key-only';
}

/** Rebuild from normalized inputs both on export and on reopening the ZIP.
 * Never count a reference plan, a diagnostic or an independent run as production
 * evidence for a calculated family. The family inventory follows the commission. */
export async function buildDrawingRegister({workspace, baseline, report, sheets, contents}) {
  const model = baseline.model?.included ? baseline.model : null;
  const key = workspace.project ? buildingProjectKey(workspace.project) : null;
  requireMatch((model?.projectKey ?? null) === key && key === report.projectKey &&
    report.workspaceSHA256 === baseline.production.workspaceSHA256 && report.revision === workspace.revision,
    '执行记录与冻结模型或生产版次不同');
  if (model) {
    requireMatch(await sha256(JSON.stringify(workspace.project)) === model.sha256, '模型摘要与冻结版本不符');
  }
  const expectedFiles = new Set(), tasks = [], requested = new Map(workspace.tasks.map(t => [t.id,t]));
  const tools = new Map(listProductionTools().map(t => [t.id, t.discipline]));
  let count = 0;
  for (const task of report.tasks) {
    const request = requested.get(task.id), taskId = buildingDrawingFileId(task.id), stem = 'tasks/' + taskId + '/';
    requireMatch(request && request.toolId === task.toolId, '执行任务未登记 · ' + task.id);
    requireMatch(tools.has(task.toolId) && tools.get(task.toolId) === task.discipline, '任务与专业不符 · ' + task.id);
    requested.delete(task.id);
    const use = resultUse(task, request, workspace, key);
    const row = {id:task.id, toolId:task.toolId, discipline:task.discipline, status:task.status, use,
      inputSHA256:task.inputSHA256, resultSHA256:task.resultSHA256, basis:request.basis.status,
      calculationBook:null, drawings:[], modelspace:[]};
    tasks.push(row);
    if (!task.result) continue;

    row.calculationBook = stem + 'calculation-book.html';
    const book = readText(contents, row.calculationBook);
    requireMatch(book.includes('<p>输入 SHA-256：' + task.inputSHA256 + '</p>'), '计算书输入不符 · ' + task.id);
    const marks = [...book.matchAll(/<p>(本次)?成果 SHA-256：([^<]*)<\/p>/g)];
    requireMatch(marks.every(m=>m[2]===task.resultSHA256) && new Set(marks.map(m=>m[1]??'')).size===marks.length,
      '计算书标注的成果摘要不符或重复 · ' + task.id);
    // Specialist books recompute their own physics. Do not run a task from a
    // received ZIP here. Ordinary books are pure renderings of checked results.
    if (task.toolId!=='structure.frame3d.combinations' && !task.toolId.startsWith('energy.operational.')) {
      const rendered=productionCalculationBook(task.toolId,task.input,task.result,{
        taskId:task.id,inputSHA256:task.inputSHA256,resultSHA256:task.resultSHA256,createdAt:report.createdAt,
        dataFiles:{input:'resolved-input.json',execution:'execution.json',tables:'tables-index.json'}});
      const marker='<p>成果 SHA-256：'+task.resultSHA256+'</p>';
      requireMatch(rendered===book || (!marks.length && rendered.replace(marker,'')===book),
        '任务计算书正文与当前结果不同 · '+task.id);
    }
    row.modelspace = await replayModelspace(task, stem, contents, expectedFiles);
    const generated = createProductionSheets(task.result, {projectName:workspace.name, discipline:task.discipline,
      taskId, revision:workspace.revision, inputSHA256:task.inputSHA256});
    for (const sheet of generated) {
      const {primitives, ...metadata} = sheet;
      const [dxf, svg] = productionSheetFiles([sheet], 'drawings/' + task.discipline);
      const expected = {...metadata, dxf:dxf.name, svg:svg.name, primitiveCount:primitives.length};
      requireMatch(canonicalJSON(expected) === canonicalJSON(sheets[count++]), '图纸缺失或图号、来源、图元不符 · ' + sheet.id);
      for (const file of [dxf, svg]) compareFile(contents, expectedFiles, file.name, file.content);
      row.drawings.push({id:sheet.id, kind:sheet.kind, dxf:dxf.name, svg:svg.name});
    }
  }
  requireMatch(!requested.size && count === sheets.length, '任务遗漏或存在未绑定任务的图纸');
  const coordination = replayCoordination(workspace.project, report.createdAt, contents, expectedFiles);
  const references = [], diagnostics = [];
  if (model) {
    const prefix = 'bim-and-coordination/';
    const projections = createEngineeringDisciplineDrawings(workspace.project, workspace.requiredDisciplines);
    compareFile(contents, expectedFiles, prefix + 'discipline-drawing-index.json',
      json({sheets:projections.sheets, diagnostics:projections.diagnostics}));
    for (const file of projections.files) compareFile(contents, expectedFiles, prefix + file.name, file.content);
    for (const p of projections.sheets) references.push({id:p.id, discipline:p.discipline, levelId:p.levelId, dxf:prefix+p.dxf, svg:prefix+p.svg});
    diagnostics.push(...projections.diagnostics);
  }
  for (const name of contents.keys()) {
    if ((name.startsWith(sourceDirectory) && /\.(dxf|svg|ifc)$/i.test(name)) || /^(drawings\/|bim-and-coordination\/disciplines\/|tasks\/[^/]+\/(ceiling|cross-service)-modelspace\/)/i.test(name)) {
      requireMatch(expectedFiles.has(name), '图纸目录中有未登记文件 · ' + name);
    }
    requireMatch(!/\.dwg$/i.test(name), '阶段交付未执行原生 DWG 转换与回读 · ' + name);
  }

  const disciplines = workspace.requiredDisciplines.map(id => {
    const spec = ENGINEERING_DISCIPLINES.find(d => d.id === id);
    const jobs = tasks.filter(t => t.discipline === id), plans = references.filter(p => p.discipline === id);
    const deliverables = spec.deliverables.map(item => {
      const taskIds = jobs.filter(t => t.use === 'current' && families.get(t.toolId) === item.id).map(t => t.id);
      const projected = item.id === 'architecture-geometry' || item.id.endsWith('-drawings');
      return {...item, status:taskIds.length ? 'partial' : projected && plans.length ? 'reference-only' : 'missing', taskIds};
    });
    return {id, label:spec.label, deliverables, tasks:jobs, references:plans, diagnostics:diagnostics.filter(d => d.discipline === id)};
  });
  const otherTasks = tasks.filter(t => !workspace.requiredDisciplines.includes(t.discipline));
  const deliverables = disciplines.flatMap(d => d.deliverables);
  const drawingCount = use => tasks.reduce((n, t) => n + (t.use === use ? t.drawings.length : 0), 0);
  return {format:'tensorarchitect-stage-drawing-register', schemaVersion:1, projectId:baseline.project.id,
    modelSHA256:model?.sha256 ?? null, modelRevision:model?.revision ?? null, workspaceSHA256:report.workspaceSHA256,
    disciplines, otherTasks, coordination,
    summary:{disciplineCount:disciplines.length, deliverableCount:deliverables.length,
      missingDeliverableCount:deliverables.filter(d => d.status === 'missing').length,
      referenceOnlyDeliverableCount:deliverables.filter(d => d.status === 'reference-only').length,
      taskDrawingCount:count, referenceDrawingCount:references.length,
      coordinationDrawingCount:coordination?.sheets.length ?? 0,
      coordinationRoomDrawingCount:coordination?.sheets.filter(p => p.kind === 'room-plan').length ?? 0,
      omittedCoordinationViewCount:coordination?.omittedViews.length ?? 0, sourceIFCCount:coordination ? 1 : 0,
      modelspaceDrawingCount:tasks.reduce((n,t) => n+t.modelspace.length, 0),
      diagnosticDrawingCount:drawingCount('diagnostic'), independentDrawingCount:drawingCount('independent'),
      keyOnlyDrawingCount:drawingCount('key-only'), currentDrawingCount:drawingCount('current'), dwgCount:0},
    engineeringApproved:false, readyForConstruction:false};
}

export function drawingRegisterHTML(register, {links = true} = {}) {
  if (!register) return '';
  const e = escapeHTML, s = register.summary;
  const link = (path, label) => links ? '<a href="' + e(path) + '">' + e(label) + '</a>' : e(label);
  const coordination = register.coordination;
  const views = coordination ? '<details><summary>模型协调底图 ' + e(s.coordinationDrawingCount) + ' 张，含房间索引图 ' +
    e(s.coordinationRoomDrawingCount) + ' 张，空视图 ' + e(s.omittedCoordinationViewCount) +
    ' 项</summary><p>' + link(coordination.drawingBook, '协调图册') + ' · ' + link(coordination.sourceIFC, '来源 IFC') +
    ' · 已按冻结模型重建核对，未验证第三方软件接收。</p><ul>' + coordination.sheets.map(p => '<li>' +
    e(p.title) + ' · ' + link(p.dxf, 'DXF') + ' / ' + link(p.svg, 'SVG') + '</li>').join('') +
    coordination.omittedViews.map(v => '<li>未截取到实体 · ' + e(v.levelId) + ' ' + e(v.kind) + ' ' +
      e(v.axis) + '</li>').join('') + '</ul></details>' : '';
  const status = {missing:'缺项', partial:'局部计算', 'reference-only':'仅参考投影'};
  const rows = register.disciplines.map(d => {
    const tasks = d.tasks.flatMap(t => t.drawings);
    const kind = name => tasks.filter(t => t.kind === name).length;
    const required = d.deliverables.map(item => e(item.title) + ' · ' + e(status[item.status]) +
      (item.taskIds.length ? '（' + item.taskIds.map(e).join('、') + '）' : '')).join('<br>');
    const references = d.references.map(p => e(p.levelId) + ' ' + link(p.dxf, 'DXF') + ' / ' + link(p.svg, 'SVG'));
    const modelspace = d.tasks.flatMap(t => t.modelspace.map(p => link(p.dxf, t.id + ' · ' + p.levelId + ' 1:1 DXF')));
    const issues = d.diagnostics.map(p => e(p.levelId) + ' · ' + e(p.message));
    return '<tr><th>' + e(d.label) + '</th><td>' + required + '</td><td>明细表 ' + kind('schedule') +
      ' · 系统图 ' + kind('system-schematic') + ' · 比例图 ' + kind('measured-geometry') + '</td><td>' +
      ([...references,...modelspace,...issues].join('<br>') || '无') + '</td></tr>';
  }).join('');
  return '<section><h3>专业应交与实交核对</h3><p>委托 ' + s.disciplineCount + ' 个专业，共 ' + s.deliverableCount +
    ' 类成果。缺项 ' + s.missingDeliverableCount + ' 类，仅参考投影 ' + s.referenceOnlyDeliverableCount +
    ' 类。局部计算仍需深化与校审。</p><p>已逐张重建核对 A3 图纸 ' + s.taskDrawingCount +
    ' 张（模型关联 ' + s.currentDrawingCount + '，仅绑定版次 ' + s.keyOnlyDrawingCount + '，独立 ' +
    s.independentDrawingCount + '，诊断或待处理 ' + s.diagnosticDrawingCount + '）。另列参考投影 ' +
    s.referenceDrawingCount + ' 张、模型空间图 ' + s.modelspaceDrawingCount +
    ' 张。未转换或回读原生 DWG，无施工签发。</p><div class="production-table-scroll"><table><thead><tr><th>专业</th>' +
    '<th>应交成果与当前证据</th><th>实交 A3（含独立及诊断）</th><th>投影、模型空间与缺项</th></tr></thead><tbody>' +
    rows + '</tbody></table></div>' + views + (register.otherTasks.length ? '<p>另有委托范围外任务 ' +
    register.otherTasks.map(t => e(t.id)).join('、') + '，不计入上述成果类别。</p>' : '') + '</section>';
}
