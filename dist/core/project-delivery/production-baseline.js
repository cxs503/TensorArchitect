/** Project-bound stage deliveries. A source snapshot is evidence of content, never professional approval. */
import {normalizeBuildingProject, buildingProjectKey} from '../building-project.js';
import {wholeBuildingIndexHTML} from './whole-building.js';
import {buildDrawingRegister,drawingRegisterHTML} from './drawing-register.js';
import {REVIEW_CHANGE, productionReviewsHTML} from './production-reviews.js';
import {buildingDrawingFileId} from '../building-drawings.js';
import {checkJSON, plain, text, id, clone, hashJSON, sha256, utf8, escapeHTML, validateFileNames, csv, json} from '../production-data.js';

export const PRODUCTION_BASELINE_FORMAT = 'tensorarchitect-project-production-baseline';
const failure = (code, message) => Object.assign(new Error(message), {code});
const fail = (code, message) => { throw failure(code, message); };
function revision(value) {
  if (!Number.isSafeInteger(value) || value < 1) fail('INVALID_BASELINE', '交付来源须有有效的已保存修订号。');
  return value;
}
function digest(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail('INVALID_BASELINE', '交付来源摘要须为 SHA-256。');
  return value;
}
function projectSnapshot(record) {
  checkJSON(record, {maxBytes: 1024 * 1024});
  plain(record, ['format','schemaVersion','id','name','stage','revision','createdAt','updatedAt','aliases'], '工程项目快照');
  if (record.format !== 'tensorarchitect-platform-project' || record.schemaVersion !== 1 || !Array.isArray(record.aliases)) fail('INVALID_BASELINE', '请读取当前工程项目的真实保存记录。');
  id(record.id); revision(record.revision); text(record.name, '工程项目名称', 500);
  const aliases = new Set();
  for (const alias of record.aliases) {
    plain(alias, ['kind','id','scope'], '模型来源身份'); id(alias.id); text(alias.kind, '来源类型', 100); text(alias.scope, '来源作用域', 200);
    const key = JSON.stringify([alias.kind, alias.id, alias.scope]);
    if (aliases.has(key)) fail('INVALID_BASELINE', '工程项目来源身份重复。');
    aliases.add(key);
  }
  return clone(record);
}
function selectedModelId(project, selectedBuildingId) {
  const models = project.aliases.filter(row => row.kind === 'building' && row.scope === 'local');
  if (selectedBuildingId !== null) {
    id(selectedBuildingId);
    if (!models.some(row => row.id === selectedBuildingId)) fail('PROJECT_MODEL_MISMATCH', '所选模型不属于当前工程项目，未生成交付包。');
    return selectedBuildingId;
  }
  if (models.length > 1) fail('AMBIGUOUS_MODEL', '当前项目有多个模型，请明确选择本次交付模型。');
  return models[0]?.id ?? null;
}
async function productionSnapshot(record, projectId, workspace) {
  if (!record) fail('UNSAVED_PRODUCTION', '请先保存当前项目的生产输入，再生成项目交付。');
  checkJSON(record, {maxBytes: 48 * 1024 * 1024, maxDepth: 100, maxItems: 2_000_000});
  plain(record, ['format','schemaVersion','projectId','kind','revision','createdAt','updatedAt','source','migrationKey','payload','sha256','bytes','replayed'], '生产保存快照');
  if (record.format !== 'tensorarchitect-platform-workspace' || record.schemaVersion !== 1 || record.kind !== 'production' || record.projectId !== projectId) fail('PROJECT_WORKSPACE_MISMATCH', '生产保存快照不属于当前工程项目。');
  revision(record.revision); digest(record.sha256);
  const snapshot = Object.fromEntries(['format','schemaVersion','projectId','kind','revision','createdAt','updatedAt','source','migrationKey','payload'].map(key => [key, record[key]]));
  const bytes = JSON.stringify(snapshot);
  if (utf8.encode(bytes).length !== record.bytes || await sha256(bytes) !== record.sha256) fail('CORRUPT_PRODUCTION_SNAPSHOT', '生产保存快照的实际内容与摘要不符，原记录保持不变。');
  const session = record.payload;
  plain(session, ['format','schemaVersion','workspace','editTexts','synthetic'], '已保存生产会话');
  if (session.format !== 'tensorarchitect-production-session' || session.schemaVersion !== 1 || typeof session.synthetic !== 'boolean') fail('INVALID_BASELINE', '生产保存快照不是受支持的输入会话。');
  if (Object.keys(session.editTexts ?? {}).length) fail('UNFINISHED_PRODUCTION', '保存快照中仍有未完成的输入草稿，请修正后再交付。');
  const workspaceSHA256 = await hashJSON(workspace);
  if (await hashJSON(session.workspace) !== workspaceSHA256) fail('UNSAVED_PRODUCTION', '当前生产输入与已保存快照不同，请先保存当前输入。');
  return {revision: record.revision, sha256: record.sha256, workspaceSHA256};
}

/** Call with records actually returned by the shared project and building libraries. Does not write or replace inputs. */
export async function captureProductionBaseline({workspace, platformProject, selectedBuildingId = null, buildingRecord = null, productionRecord}) {
  checkJSON(workspace);
  const project = projectSnapshot(platformProject), selectedId = selectedModelId(project, selectedBuildingId);
  const production = await productionSnapshot(productionRecord, project.id, workspace);
  let model = null;
  if (selectedId !== null) {
    if (buildingRecord !== null) checkJSON(buildingRecord, {maxBytes: 34 * 1024 * 1024, maxDepth: 100, maxItems: 2_000_000});
    if (!buildingRecord || buildingRecord.id !== selectedId) fail('PROJECT_MODEL_MISMATCH', '当前项目模型来源与选定文档不一致，请重新读取。');
    revision(buildingRecord.revision); digest(buildingRecord.sha256);
    const savedModel = normalizeBuildingProject(buildingRecord.project), serialized = JSON.stringify(savedModel);
    if (await sha256(serialized) !== buildingRecord.sha256 || utf8.encode(serialized).length !== buildingRecord.bytes) fail('CORRUPT_MODEL_SNAPSHOT', '模型保存记录的实际内容与 SHA-256 不符。');
    if (workspace.project !== null && await sha256(JSON.stringify(normalizeBuildingProject(workspace.project))) !== buildingRecord.sha256) fail('STALE_PROJECT_MODEL', '当前项目 BIM 已变化，或生产输入关联了另一模型；请明确重新绑定当前模型并重算，旧输入已保留。');
    model = {documentId: selectedId, revision: buildingRecord.revision, sha256: buildingRecord.sha256, modelId: savedModel.id, modelRevision: savedModel.revision, projectKey: buildingProjectKey(savedModel), included: workspace.project !== null};
  } else {
    if (buildingRecord !== null || workspace.project !== null) fail('PROJECT_MODEL_MISMATCH', '生产输入中的模型尚未关联当前项目，请先在模型工作区保存并关联。');
  }
  return validateProductionBaseline(workspace, {
    format: PRODUCTION_BASELINE_FORMAT, schemaVersion: 1, scope: 'project-stage-delivery',
    project: {id: project.id, name: project.name, revision: project.revision, sha256: await hashJSON(project)},
    model, production, engineeringApproved: false, regulatoryComplianceChecked: false, readyForConstruction: false,
  });
}

/** Revalidate content links at the exporter boundary. Metadata alone is not a live-library or signed acceptance claim. */
export async function validateProductionBaseline(workspace, input) {
  checkJSON(input, {maxBytes: 16 * 1024});
  plain(input, ['format','schemaVersion','scope','project','model','production','engineeringApproved','regulatoryComplianceChecked','readyForConstruction'], '项目交付基线');
  if (input.format !== PRODUCTION_BASELINE_FORMAT || input.schemaVersion !== 1 || input.scope !== 'project-stage-delivery') fail('INVALID_BASELINE', '项目交付基线格式或范围不支持。');
  if (input.engineeringApproved !== false || input.regulatoryComplianceChecked !== false || input.readyForConstruction !== false) fail('INVALID_BASELINE', '输入基线不能声明不存在的工程批准或施工完成。');
  plain(input.project, ['id','name','revision','sha256'], '项目来源');
  id(input.project.id); text(input.project.name, '项目名称', 500); revision(input.project.revision); digest(input.project.sha256);
  plain(input.production, ['revision','sha256','workspaceSHA256'], '生产来源');
  revision(input.production.revision); digest(input.production.sha256); digest(input.production.workspaceSHA256);
  if (await hashJSON(workspace) !== input.production.workspaceSHA256) fail('STALE_PRODUCTION_BASELINE', '生产输入已改变，与交付基线不一致；请重新保存和生成。');
  if (input.model !== null) {
    const model = input.model;
    plain(model, ['documentId','revision','sha256','modelId','modelRevision','projectKey','included'], '模型来源');
    id(model.documentId); revision(model.revision); digest(model.sha256); id(model.modelId); revision(model.modelRevision); text(model.projectKey, '模型关联键', 500);
    if (typeof model.included !== 'boolean' || model.included !== (workspace.project !== null)) fail('INVALID_BASELINE', '模型交付范围与实际生产输入不一致。');
    if (model.included) {
      const project = normalizeBuildingProject(workspace.project);
      if (await sha256(JSON.stringify(project)) !== model.sha256 || project.id !== model.modelId || project.revision !== model.modelRevision || buildingProjectKey(project) !== model.projectKey) fail('STALE_PROJECT_MODEL', '交付模型内容与冻结来源不一致。');
    }
  } else if (workspace.project !== null) fail('INVALID_BASELINE', '包含 BIM 的交付缺少对应模型来源。');
  return clone(input);
}

/** Re-read all records after generation and compare the entire baseline before offering bytes for download. */
export async function assertProductionBaselineCurrent(baseline, freshRecords) {
  const current = await captureProductionBaseline(freshRecords);
  if (await hashJSON(current) !== await hashJSON(baseline)) fail('DELIVERY_BASELINE_CHANGED', '生成期间项目、模型选择或生产保存版本已变化，旧包未下载；请核对当前项目并重新生成。');
  return current;
}

export function productionDeliveryModels(fileIndex, requiredFile) {
  const candidateStem = 'bim-and-coordination/reinforcement-candidate/';
  return fileIndex.filter(file => /(?:\.ifc|\.tensorarchitect-building\.json)$/.test(file.name)).map(file => ({...file, role: file.name.startsWith('tasks/') ? 'task-generated-separate-model' : file.name.startsWith(candidateStem) ? 'unadopted-reinforcement-coordination-candidate' : file.name.startsWith('footing-stage/combined-candidate.') ? 'unadopted-surface-footing-candidate' : file.name.startsWith('footing-stage/') ? 'unadopted-footing-candidate' : 'source-model-coordination', ...(file.name.startsWith(candidateStem) ? {sourceReceipt:requiredFile(candidateStem+'source-receipt.json')} : file.name.startsWith('footing-stage/') ? {sourceReceipt:requiredFile('footing-stage/source-receipt.json')} : {})}));
}

/** Build the index from this export's real execution and file bytes, including diagnostic/partial results. */
export async function createProductionDeliveryIndex({baseline, report, sheets, files, cadBatches}) {
  validateFileNames(files);
  if (report.workspaceSHA256 !== baseline.production.workspaceSHA256) fail('STALE_PRODUCTION_BASELINE', '导出执行与冻结生产输入不同。');
  const fileIndex = [];
  for (const file of files) {
    const bytes = typeof file.content === 'string' ? utf8.encode(file.content) : file.content;
    fileIndex.push({name: file.name, bytes: bytes.length, sha256: await sha256(bytes), mime: file.mime ?? 'application/octet-stream'});
  }
  const entries = new Map(fileIndex.map(file => [file.name, file])), actual = new Map(files.map(file => [file.name, file.content]));
  const requiredFile = name => { if (!entries.has(name)) fail('MISSING_DELIVERY_FILE', '实际交付缺少已登记文件：' + name); return name; };
  const requireText = (name, expected) => {
    requiredFile(name);
    const content = actual.get(name);
    if (typeof content !== 'string' || content !== expected) fail('DELIVERY_FILE_MISMATCH', '任务结果与实际交付文件不符：' + name);
  };
  const taskIndex = report.tasks.map(task => {
    const stem = 'tasks/' + buildingDrawingFileId(task.id), calculationBook = task.result === null ? null : requiredFile(stem + '/calculation-book.html');
    const resultUse = ['calculated','prepared','imported'].includes(task.status) ? 'stage-result' : 'diagnostic-or-pending';
    // Derive table paths from the actual result, never from an untrusted index entry.
    const declaredTables = (task.result?.tables ?? []).map(table => {
      const filename = 'tables/' + buildingDrawingFileId(table.id) + '.csv', name = stem + '/' + filename;
      requireText(name, csv([table.columns.map(c => c.label + (c.unit ? ' / ' + c.unit : '')), ...table.rows.map(row => table.columns.map(c => typeof row[c.key] === 'object' && row[c.key] !== null ? JSON.stringify(row[c.key]) : row[c.key]))]));
      return {id: table.id, title: table.title, file: filename, rowCount: table.rows.length, columns: clone(table.columns), drawingPolicy: table.drawingPolicy ?? 'sheet', drawingReason: table.drawingReason ?? null};
    });
    const tablesManifest = task.result === null ? null : stem + '/tables-index.json';
    if (tablesManifest) requireText(tablesManifest, json(declaredTables));
    const tables = declaredTables.map(table => ({id: table.id, title: table.title, rowCount: table.rowCount, ...entries.get(stem + '/' + table.file), resultUse}));
    const expectedTablePaths = new Set(tables.map(table => table.name));
    for (const entry of fileIndex) if (entry.name.startsWith(stem + '/tables/') && !expectedTablePaths.has(entry.name)) fail('DELIVERY_FILE_MISMATCH', '存在未关联任务结果的量表：' + entry.name);
    const meshName = task.status === 'calculated' ? ({'structure.rc.footing-longitudinal.bim': 'reference-longitudinal-bars.obj', 'structure.rc.footing-open-cage.bim': 'reference-open-cage.obj', 'structure.rc.footing-u-link-shear-pitch.bim': 'reference-open-cage.obj', 'structure.rc.footing-closed-cage.bim': 'reference-closed-cage.obj'}[task.toolId] ?? null) : null;
    const meshPath = meshName ? requiredFile(stem + '/' + meshName) : null;
    const referenceMeshes = meshPath ? [{...entries.get(meshPath), role: 'task-reference-mesh-not-physical-bim'}] : [];
    for (const entry of fileIndex) if (entry.name.startsWith(stem + '/') && /\.obj$/i.test(entry.name) && entry.name !== meshPath) fail('DELIVERY_FILE_MISMATCH', '存在未关联当前通过任务的参考实体：' + entry.name);
    const plan = task.toolId === 'interiors.ceiling-opening-equipment.bim' ? task.result?.results?.ceilingPlan : null;
    const modelspaceManifest = plan ? requiredFile(stem + '/ceiling-modelspace/manifest.json') : null;
    if (plan && files.find(f => f.name === modelspaceManifest).content !== JSON.stringify(plan, null, 2) + '\n') fail('DELIVERY_FILE_MISMATCH', '吊顶模型空间图清单与任务结果不符');
    const modelspacePlans = plan ? plan.plans.map(p => {
      const name = requiredFile(stem + '/ceiling-modelspace/' + p.name), entry = fileIndex.find(f => f.name === name);
      if (entry.sha256 !== p.sha256) fail('DELIVERY_FILE_MISMATCH', '吊顶模型空间图实际摘要与任务结果不符：' + name);
      return {levelId: p.levelId, dxf: name, sha256: p.sha256, scale: '1:1 mm modelspace'};
    }) : [];
    return {id: task.id, title: task.title, discipline: task.discipline, toolId: task.toolId, status: task.status, association: task.association,
      inputSHA256: task.inputSHA256, resultSHA256: task.resultSHA256, execution: requiredFile(stem + '/execution.json'), calculationBook,
      resultUse, tablesManifest, tables, referenceMeshes,
      drawings: sheets.filter(sheet => sheet.taskId === buildingDrawingFileId(task.id)).map(sheet => ({id: sheet.id, title: sheet.title, dxf: requiredFile(sheet.dxf), svg: requiredFile(sheet.svg), scale: sheet.scaleLabel})),
      ...(plan ? {modelspacePlans, modelspaceManifest} : {}),
      issue: task.error?.message ?? null};
  });
  const modelspacePlanCount = taskIndex.reduce((n, task) => n + (task.modelspacePlans?.length ?? 0), 0);
  const modelFiles = productionDeliveryModels(fileIndex, requiredFile);
  // Keep a standalone index rebuild identical to the export. Never derive the
  // required disciplines from the caller's task list or a previous register.
  const raw=actual.get(requiredFile('design-production.json'));
  const workspace=JSON.parse(typeof raw==='string' ? raw : new TextDecoder('utf-8',{fatal:true}).decode(raw));
  if (await hashJSON(workspace)!==baseline.production.workspaceSHA256)
    fail('STALE_PRODUCTION_BASELINE','包内生产工作区与冻结版本不一致。');
  const drawingRegister=await buildDrawingRegister({workspace,baseline,report,sheets,contents:actual});
  return {format: 'tensorarchitect-project-stage-delivery-index', schemaVersion: 1, createdAt: report.createdAt,
    baselineFile: requiredFile('project-baseline.json'), baselineSHA256: fileIndex.find(file => file.name === 'project-baseline.json').sha256, project: clone(baseline.project), model: clone(baseline.model), production: clone(baseline.production),
    scope: 'stage-delivery', tasks: taskIndex, models: modelFiles, files: fileIndex,
    cad: {drawingCount: sheets.length, ...(modelspacePlanCount ? {modelspacePlanCount} : {}), batchCount: cadBatches.batchCount, conversionPerformed: false, status: 'dxf-packaged-dwg-conversion-not-performed'},
    issues: clone(report.issues), reviews: clone(report.reviews), coverage: clone(report.coverage), drawingRegister,
    engineeringApproved: false, regulatoryComplianceChecked: false, readyForConstruction: false};
}

/** Reused in the current results panel and the portable HTML index; no new workbench. */
export function productionDeliveryIndexHTML(index, {links = true} = {}) {
  const e = escapeHTML, file = (path, label) => path ? links ? '<a href="' + e(path) + '">' + e(label) + '</a>' : e(label) : '未生成';
  const rows = index.tasks.map(task => '<tr><td>' + e(task.discipline) + '</td><td>' + e(task.title) + '</td><td>' + e(task.status) + (task.resultUse !== 'stage-result' ? ' · 待处理 / 诊断' : '') + '</td><td>' + file(task.calculationBook, '计算书') + '</td><td>' + [...(task.tables ?? []).map(table => file(table.name, table.title + ' CSV（' + table.rowCount + ' 行）')), ...(task.tablesManifest ? [file(task.tablesManifest, '量表清单')] : []), ...(task.referenceMeshes ?? []).map(mesh => file(mesh.name, '参考几何 OBJ（非实体BIM） · ' + mesh.name.split('/').at(-1)))].join('<br>') + '</td><td>' + [...task.drawings.map(drawing => file(drawing.dxf, drawing.title + ' DXF') + ' / ' + file(drawing.svg, 'SVG')), ...(task.modelspacePlans ?? []).map(plan => file(plan.dxf, '1:1 mm 吊顶协调 DXF · ' + plan.levelId)), ...(task.modelspaceManifest ? [file(task.modelspaceManifest, '模型空间图来源清单（待审）')] : [])].join('<br>') + '</td></tr>').join('');
  const executionIssues = index.issues.filter(issue => issue.kind !== REVIEW_CHANGE);
  const model = index.model?.included ? '模型文档 ' + index.model.documentId + ' · 保存版次 ' + index.model.revision : '本包未关联 BIM，仅包含当前独立任务成果';
  return '<section class="production-delivery-index"><h3>本次项目交付基线</h3><p>' + e(index.project.name) + ' · 项目版次 ' + index.project.revision + ' · 生产输入保存版次 ' + index.production.revision + '</p><p>' + e(model) + '</p><p>所有文件来自本次冻结输入与实际重算。此为阶段成果，缺项和失败保留；未声明工程批准或完整施工图完成。</p>' +
    wholeBuildingIndexHTML(index.wholeBuilding,{links}) +
    (index.mappedPipeStage?'<h3>已复算映射管段计量与预算</h3><p>映射 '+e(index.mappedPipeStage.mappedCount)+' 段，缺价 '+e(index.mappedPipeStage.unpricedCount)+' 段；已知小计 '+e(index.mappedPipeStage.knownCost??'未知')+' '+e(index.mappedPipeStage.currency)+'。全网总价未知；非正式计量或签审。</p><p>'+file('mapped-pipe-stage/pipe-quantities.csv','管段计量')+' · '+file('mapped-pipe-stage/budget.csv','管段预算')+' · '+file('mapped-pipe-stage/request.json','复算输入')+'</p>':'') +
    (index.mappedPipeStage?.nativeMepBudget?'<h3>同版原生机电候选量价（已去重）</h3><p>清单 '+e(index.mappedPipeStage.nativeMepBudget.rowCount)+' 项，缺价或阻断 '+e(index.mappedPipeStage.nativeMepBudget.unpricedCount)+' 项，映射管段去重 '+e(index.mappedPipeStage.nativeMepBudget.mappedReconciledCount)+' 段，另有 '+e(index.mappedPipeStage.nativeMepBudget.blockedMappedCount)+' 段阻断。已知小计 '+e(index.mappedPipeStage.nativeMepBudget.knownSubtotal??'未知')+' '+e(index.mappedPipeStage.nativeMepBudget.currency)+'；已含通过复算的映射管段，不再叠加管段小计。整栋预算未知。</p><p>'+file('mapped-pipe-stage/native-mep-budget.csv','去重机电量价清单')+' · '+file('mapped-pipe-stage/native-mep-budget.json','复算及阻断依据')+'</p>':'') +
    (index.mappedPipeStage?.nativeMepBudget?.roomBudgetTask?'<p>同版房间机电任务 '+e(index.mappedPipeStage.nativeMepBudget.roomBudgetTask.taskId)+' 已与去重机电量价清单核对；房间任务量价仅供复核，不再追加小计。</p>':'') +
    (index.footingStage?'<h3>'+ (index.footingStage.scope==='surface-and-footing'?'墙板及基础钢筋候选复算':'基础钢筋候选复算')+'</h3><p>关联 '+e(index.footingStage.hostCount)+' 个宿主，'+e(index.footingStage.barCount)+' 根待审钢筋；状态 '+e(index.footingStage.status)+'。未采纳、未计入正式工程量。</p><p>'+file('footing-stage/coverage.csv',index.footingStage.scope==='surface-and-footing'?'墙板及基础覆盖表':'基础覆盖表')+' · '+file('footing-stage/source-receipt.json','来源回执')+(index.footingStage.frameActions?' · '+file(index.footingStage.frameActions.name,'梁柱端截面平衡见证（待审）'):'')+'</p>':'') +
    (index.mappedPipeStage?.nativeMepBudget?.coverage?'<p>机电原生对象覆盖 '+e(index.mappedPipeStage.nativeMepBudget.coverage.inventoryCount)+' 项；计价 '+e(index.mappedPipeStage.nativeMepBudget.coverage.pricedCount)+'，缺价 '+e(index.mappedPipeStage.nativeMepBudget.coverage.unpricedCount)+'，未纳入预算 '+e(index.mappedPipeStage.nativeMepBudget.coverage.omittedCount)+'。'+file('mapped-pipe-stage/native-mep-coverage.csv','全部对象覆盖及缺项')+' · '+file('mapped-pipe-stage/native-mep-coverage.json','可复核覆盖依据')+'</p>':'') +
    (index.finishCostStage?'<h3>同版所选房间装修预算</h3><p>已关联 '+e(index.finishCostStage.roomCount)+' 间，未覆盖 '+e(index.finishCostStage.unrepresentedRoomCount)+' 间；已知小计 '+e(index.finishCostStage.knownSubtotal??'未知')+' '+e(index.finishCostStage.currency??'')+'；所选总价 '+e(index.finishCostStage.selectedTotal??'待补或冲突')+'。不与其他专业小计直接相加，非整栋预算。</p><p>'+file('finish-cost-stage/summary.json','范围与阻断项')+' · '+file('finish-cost-stage/rooms.csv','房间量价表')+'</p>':'') +
    (index.drawingRegister ? drawingRegisterHTML(index.drawingRegister,{links}) : '<p>旧版目录未核对全专业应交与实交图纸。</p>') +
    '<h3>实际计算书与图纸</h3><div class="production-table-scroll"><table><thead><tr><th>专业</th><th>任务</th><th>本次状态</th><th>计算书</th><th>实际量表与参考几何</th><th>实际图纸</th></tr></thead><tbody>' + rows + '</tbody></table></div><h3>实际模型文件</h3><ul>' + (index.models.length ? index.models.map(model => '<li>' + file(model.name, model.name) + ' · ' + (model.role === 'task-generated-separate-model' ? '独立任务生成模型，未自动回写原 BIM' : model.role === 'unadopted-reinforcement-coordination-candidate' ? '直筋整模协调候选，未采纳或回写原 BIM · '+file(model.sourceReceipt,'来源回执') : model.role === 'unadopted-surface-footing-candidate' ? '墙板及基础钢筋待审候选，未回写原 BIM · '+file(model.sourceReceipt,'来源回执') : model.role === 'unadopted-footing-candidate' ? '基础钢筋待审候选，未回写原 BIM · '+file(model.sourceReceipt,'来源回执') : '来源模型协调成果') + '</li>').join('') : '<li>未生成 BIM 模型</li>') + '</ul>' + productionReviewsHTML(index.reviews) + '<h3>待补与待修正</h3><ul>' + (executionIssues.length ? executionIssues.map(issue => '<li>' + e(issue.message) + '</li>').join('') : '<li>本次已配置任务无执行阻断；专业完整范围仍须按下列清单继续。</li>') + '</ul><details><summary>各专业尚未完成的设计范围</summary><ul>' + index.coverage.map(coverage => '<li>' + e(coverage.label) + '：' + e(coverage.remainingScope.join('；')) + '</li>').join('') + '</ul></details><p>本包 CAD 已包含 DXF；DWG 转换尚未执行。'+(index.cad?.modelspacePlanCount ? '另有 '+e(index.cad.modelspacePlanCount)+' 张 1:1 mm 待审模型空间图，不计入原 A3 图纸数及自动 DWG 分包。' : '')+'完整文件摘要见 manifest.json，模型生成任务和来源分别保留。</p></section>';
}

export function renderProductionDeliveryIndex(index) {
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + escapeHTML(index.project.name) + ' · 阶段交付目录</title><style>body{font:14px/1.6 system-ui;max-width:1200px;margin:24px auto;padding:20px;color:#203b31}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bacbc0;padding:8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}a{color:#14664b}p,li{overflow-wrap:anywhere}.production-table-scroll{overflow:auto}details{margin:16px 0}</style>' + productionDeliveryIndexHTML(index) + '</html>';
}
