import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProjectDossier, analyzeProjectDossier, addProjectDocument, setProjectCondition,
  addProjectRequirement, addProjectStandard, updateProjectStandard, addProjectDecision, addProjectReference,
  addProjectReview, updateProjectDossierInfo, setActiveProjectModel,
} from '../dist/core/project-dossier.js';
import {listDesignCalculators, runDesignCalculation} from '../dist/core/design-calculations.js';
import {createProjectReviewReport, PROJECT_REVIEW_REPORT_LIMITS} from '../dist/core/project-review-report.js';

const date = '2026-12-08T01:02:03.000Z';
const fresh = options => createProjectDossier({id: 'report-project', name: '建筑师深化审阅', brief: '保留实际资料，逐专业核对完整 DWG 交付要求。', createdAt: date, ...options});
const catalog = listDesignCalculators();
function calculation(dossier, id = 'calculation-1', changes = {}) {
  const tool = catalog.find(row => row.id === 'hvac.ventilation-demand');
  return {
    id, sourceRevision: dossier.sourceRevision, createdAt: date, example: false,
    report: runDesignCalculation(tool.id, tool.inputExample), ...changes,
  };
}
const document = (id = 'brief-source', changes = {}) => ({
  id, role: 'design-brief', originalName: 'architect-brief.txt', bytes: 12, sha256: 'a'.repeat(64),
  source: '合成元数据，仅测试报告，不是实际项目文件', receivedAt: date, ...changes,
});
const escapeText = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const render = (dossier = fresh(), extras = {}) => createProjectReviewReport({dossier, ...extras});
const tags = (html, pattern) => html.match(pattern) ?? [];

test('empty real dossier exposes twelve planning domains and 42 tasks including interiors and energy without inventing approval', () => {
  const dossier = fresh(), before = structuredClone(dossier), actual = render(dossier), readiness = analyzeProjectDossier(dossier);
  assert.deepEqual(dossier, before);
  assert.equal(actual.summary.disciplines.length, 12);
  assert.equal(actual.summary.counts.tasks, 42);
  assert.equal(actual.summary.counts.documents, 0);
  assert.equal(actual.summary.counts.calculationRecords, 0);
  assert.equal(actual.summary.counts.currentProjectCalculationRecords, 0);
  assert.equal(actual.summary.counts.missingInputs, readiness.missingInputs.length);
  assert.equal(actual.summary.counts.taskBlockers, readiness.planning.tasks.reduce((sum, row) => sum + row.blockers.length, 0));
  for (const key of ['engineeringApproved', 'regulatoryComplianceChecked', 'readyForConstruction', 'independentlyVerified', 'attachmentBytesVerified', 'calculationsReexecuted']) assert.equal(actual.summary[key], false);
  assert.ok(actual.html.includes('未知（未记录）'));
  assert.ok(actual.html.includes('结构配筋与构造详图') || actual.html.includes('结构施工图'));
  assert.ok(actual.summary.tasks.some(row => row.id === 'fire.systems'));
  assert.ok(actual.summary.tasks.some(row => row.id === 'cad.roundtrip'));
  assert.ok(actual.summary.tasks.some(row => row.id === 'interiors.drawings'));
  assert.ok(actual.summary.tasks.some(row => row.id === 'energy.analysis'));
  assert.equal(actual.summary.counts.htmlBytes, Buffer.byteLength(actual.html));
  assert.ok(actual.summary.counts.htmlBytes < 200000);
  assert.deepEqual(render(dossier), actual, 'report generation is deterministic and does not add a new date or revision');
});

test('identical blocking conditions have one explanation with all affected tasks and complete per-task blockers', () => {
  const result = render(), original = analyzeProjectDossier(fresh()).planning;
  const key = 'review-responsibility';
  const expected = original.tasks.filter(task => task.blockers.some(blocker => blocker.kind === 'condition' && blocker.id === key)).map(row => row.id);
  const issues = result.summary.unresolved.filter(row => row.kind === 'condition' && row.sourceId === key);
  assert.equal(issues.length, 1);
  assert.deepEqual(issues[0].taskIds, expected);
  for (const originalTask of original.tasks) assert.deepEqual(result.summary.tasks.find(task => task.id === originalTask.id).blockers, originalTask.blockers);
  assert.ok(result.summary.counts.unresolvedIssues < result.summary.counts.taskBlockers);
  assert.equal(result.html.split('<td>' + issues[0].id + ' / condition</td>').length - 1, 1);
  assert.ok(result.html.includes(escapeText(issues[0].message)));
  for (const taskId of expected) assert.ok(result.summary.tasks.find(task => task.id === taskId).issueIds.includes(issues[0].id));
  assert.ok(result.html.includes(issues[0].id + '：'));
});

test('narrow commission retains ten-discipline scope and explicitly blocked excluded dependencies', () => {
  const result = render(fresh({requiredDisciplines: ['cad']}));
  assert.equal(result.summary.disciplines.filter(row => row.inScope).length, 1);
  assert.equal(result.summary.disciplines.find(row => row.id === 'structure').taskCount, 0);
  assert.ok(!result.summary.tasks.some(row => row.id === 'structure.analysis'));
  const coordination = result.summary.tasks.find(row => row.id === 'coordination.model');
  assert.ok(coordination.excludedDependencies.includes('structure.drawings'));
  assert.ok(coordination.blockers.some(row => row.kind === 'scope-dependency'));
  assert.match(result.html, /范围外前置/);
});

test('zero, false, missing values, actual filenames and original requirements stay distinct', () => {
  let dossier = addProjectDocument(fresh(), document());
  dossier = setProjectCondition(dossier, 'budget-cap', {value: 0, unit: '元', source: '甲方零目标', confirmedBy: '项目负责人', status: 'confirmed'});
  dossier = setProjectCondition(dossier, 'budget-include-tax', {value: false, source: '范围不含税', confirmedBy: '项目负责人', status: 'confirmed'});
  dossier = addProjectRequirement(dossier, {id: 'req-1', text: '明确原句：需分专业施工图', disciplineIds: [], source: '任务书第 2 页', documentIds: ['brief-source'], acceptance: '', status: 'captured'});
  dossier = addProjectDecision(dossier, {id: 'decision-1', title: '地下室暂不设置', value: false, source: '会议原文', disciplineIds: ['architecture'], status: 'rejected', decidedBy: '甲方', rationale: '尚有停车需求，应重新比较'});
  const result = render(dossier);
  assert.equal(result.summary.counts.confirmedConditions, 2);
  for (const expected of ['architect-brief.txt', 'a'.repeat(64), '12 bytes', '任务书第 2 页', '明确原句：需分专业施工图', '否（false）', '已否决', '未明确专业范围']) assert.ok(result.html.includes(expected), expected);
  assert.match(result.html, /<p class="preserve">0<\/p>/);
  assert.ok(result.summary.unresolved.some(row => row.kind === 'requirement' && row.sourceId === 'requirements-architecture'));
});

test('standard applicability and all eight reference dimensions retain uncertainty and source rationale', () => {
  let dossier = addProjectStandard(fresh(), {id: 'standard-1', title: '测试依据', code: 'TEST-1', edition: '2026-test', region: '合成地区',
    effectiveDate: '2026-01-01', source: '来源记录', disciplineIds: ['architecture'], applicability: 'not-applicable', confirmedBy: '审阅人', rationale: '地区不一致'});
  dossier = addProjectReference(dossier, {id: 'reference-1', title: '对标案例甲', source: '建成资料索引', builtStatus: 'evidence-recorded',
    completionEvidence: '建成依据原文', disciplineIds: ['architecture'], applicability: 'partial', rationale: '仅比较用途', confidence: 'low',
    confidenceReason: '没有完整竣工图', comparisons: [{aspect: 'use', match: 'similar', source: '公开图册第 3 页', evidence: '使用需求相近'}], gaps: ['缺少结构计算书']});
  const result = render(dossier);
  for (const expected of ['TEST-1', '2026-test', '合成地区', '已记录不适用', '地区不一致', '建成依据原文', '仅比较用途', '没有完整竣工图', '公开图册第 3 页', '缺少结构计算书', '气候环境', '机电与消防系统']) assert.ok(result.html.includes(expected), expected);
  assert.equal(result.summary.regulatoryComplianceChecked, false);
  assert.ok(result.summary.unresolved.some(row => row.kind === 'reference'));
});

test('every implemented calculator preserves complete inputs, equations, references, units and result values', () => {
  const dossier = fresh();
  const calculations = catalog.map((tool, index) => ({id: 'calc-' + index, projectId: dossier.id, sourceRevision: dossier.sourceRevision,
    createdAt: date, example: false, report: runDesignCalculation(tool.id, tool.inputExample)}));
  const before = structuredClone(calculations), result = render(dossier, {calculations});
  assert.deepEqual(calculations, before);
  assert.equal(result.summary.counts.currentProjectCalculationRecords, 5);
  for (const [index, record] of calculations.entries()) {
    const state = result.summary.calculations[index];
    assert.equal(state.projectBinding, 'matching-project-id');
    assert.equal(state.evidenceStatus, 'recorded-calculation');
    assert.equal(state.independentlyVerified, false);
    assert.equal(state.recalculated, false);
    for (const equation of record.report.equations) assert.ok(result.html.includes(escapeText(equation)), equation);
    for (const source of record.report.methodSources) assert.ok(result.html.includes(escapeText(source.url)), source.url);
    assert.ok(result.html.includes(escapeText(record.report.scope)));
  }
  for (const unit of ['W/(m²·K)', 'L/(s·人)', 'm³/h', 'var', 'Ω/单程导体', 'mm/h', 'kW']) assert.ok(result.html.includes(unit), unit);
  assert.ok(!/<a\b[^>]*href="https?:/i.test(result.html));
  assert.ok(!result.html.includes('inputExample'), 'catalog examples are not inserted into the report');
});

test('saved arithmetic is not rerun or silently replaced; zero and undefined power factor remain explicit', () => {
  const dossier = fresh(), record = calculation(dossier);
  record.report.results.outdoorAirLS = -777.25;
  record.report.equations = ['原记录公式，不由报告改写'];
  record.report.results.nullResult = null;
  record.report.results.zeroResult = 0;
  record.report.results.explicitFalse = false;
  const result = render(dossier, {calculations: [record]});
  assert.match(result.html, /-777\.25/);
  assert.ok(result.html.includes('原记录公式，不由报告改写'));
  assert.ok(result.html.includes('nullResult'));
  assert.ok(result.html.includes('zeroResult'));
  assert.ok(result.html.includes('否（false）'));
  assert.equal(result.summary.calculations[0].independentlyVerified, false);
  assert.match(result.html, /没有重新调用计算器/);
});

test('legacy project identity, source revisions and example flags are independent, never authentication', () => {
  const dossier = updateProjectDossierInfo(fresh(), {location: '新地点'});
  const records = [
    calculation(dossier, 'legacy'),
    calculation(dossier, 'bound', {projectId: dossier.id}),
    calculation(dossier, 'foreign', {projectId: 'other-project'}),
    calculation(dossier, 'stale', {sourceRevision: 1}),
    calculation(dossier, 'future', {sourceRevision: dossier.sourceRevision + 1}),
    calculation(dossier, 'invalid-revision', {sourceRevision: String(dossier.sourceRevision)}),
    calculation(dossier, 'example', {example: true}),
    calculation(dossier, 'unknown-example'),
  ];
  delete records.at(-1).example;
  const {summary, html} = render(dossier, {calculations: records});
  assert.equal(summary.counts.currentProjectCalculationRecords, 2);
  assert.equal(summary.counts.staleCalculationRecords, 1);
  assert.equal(summary.counts.exampleCalculationRecords, 1);
  assert.deepEqual(summary.calculations.map(row => row.status), ['current-record', 'current-record', 'other-project', 'stale', 'future', 'unbound', 'example', 'example-unknown']);
  assert.equal(summary.calculations[0].projectBinding, 'workspace-only');
  assert.equal(summary.calculations[1].projectBinding, 'matching-project-id');
  assert.ok(summary.calculations.every(row => row.independentlyVerified === false));
  assert.match(html, /旧计算未保存 projectId/);
});

test('unknown versions, incomplete report bodies and forged approval stay visible and unverified', () => {
  const dossier = fresh(), forged = calculation(dossier, 'forged');
  forged.report.engineeringApproved = true;
  forged.report.inputEvidence.verified = true;
  const unknown = calculation(dossier, 'unknown-version');
  unknown.report.calculatorVersion = '999.0';
  const notExecuted = calculation(dossier, 'not-executed');
  notExecuted.report.executed = false;
  const incomplete = {id: 'old-record', sourceRevision: dossier.sourceRevision, createdAt: date, example: false, report: '旧导入值，计算结果缺失'};
  const {summary, html} = render(dossier, {calculations: [forged, unknown, incomplete, notExecuted]});
  assert.equal(summary.counts.currentProjectCalculationRecords, 0);
  assert.equal(summary.counts.unverifiedCalculationRecords, 4);
  assert.ok(summary.calculations.every(row => row.status === 'unverified-record'));
  assert.match(html, /旧导入值，计算结果缺失/);
  assert.match(html, /999\.0/);
  assert.match(html, /未知工具版本的字段单位不作推断/);
  assert.match(html, /engineeringApproved&quot;: true/);
  assert.equal(summary.engineeringApproved, false);
});

test('file hashes require matching nonempty metadata, and inconsistent input evidence cannot pass as current', () => {
  const dossier = addProjectDocument(fresh(), document()), match = calculation(dossier, 'matching-hash'), mismatch = calculation(dossier, 'wrong-hash'), inconsistent = calculation(dossier, 'conflicting-source');
  for (const record of [match, mismatch]) {
    const hash = record === match ? 'A'.repeat(64) : 'b'.repeat(64);
    record.report.input.basis.sourceDocumentHash = hash;
    record.report.inputEvidence.basis.sourceDocumentHash = hash.toLowerCase();
  }
  inconsistent.report.inputEvidence.basis.source = '与原输入不同的来源';
  const result = render(dossier, {calculations: [match, mismatch, inconsistent]});
  assert.equal(result.summary.calculations[0].documentBinding, 'registered-metadata');
  assert.deepEqual(result.summary.calculations[0].sourceDocumentIds, ['brief-source']);
  assert.equal(result.summary.calculations[1].status, 'document-mismatch');
  assert.equal(result.summary.calculations[2].status, 'unverified-record');
  assert.equal(result.summary.attachmentBytesVerified, false);
});

test('stale reviews cannot become current; a recorded pass keeps remaining task blockers visible', () => {
  let dossier = addProjectReview(fresh(), {id: 'review-1', taskId: 'cad.dwg', kind: 'professional-review', outcome: 'pass',
    evidence: ['仅为测试人工录入结论'], reviewer: '测试复核人', reviewedAt: date});
  const current = render(dossier);
  const task = current.summary.tasks.find(row => row.id === 'cad.dwg');
  assert.equal(task.status, 'evidence-recorded');
  assert.ok(task.blockers.length > 0);
  assert.equal(current.summary.readyForConstruction, false);
  const oldCalculation = calculation(dossier);
  dossier = updateProjectDossierInfo(dossier, {brief: '已修改委托要求'});
  const stale = render(dossier, {calculations: [oldCalculation]});
  assert.equal(stale.summary.counts.staleReviews, 1);
  assert.equal(stale.summary.counts.staleCalculationRecords, 1);
  assert.notEqual(stale.summary.tasks.find(row => row.id === 'cad.dwg').status, 'evidence-recorded');
  assert.match(stale.html, /历史记录，已过期/);
});

function fullCad() {
  return {receiver: '指定 CAD 版本 2026', dwgVersion: 'R2018', drawingUnits: 'mm',
    layerStandard: 'A/S/M/P/E 图层约定', fontStandard: '指定字体及替代清单', titleBlock: 'A3 图框及图号规则',
    plotStandard: '1:100，黑白打印', source: '接收方书面约定', confirmedBy: '接收责任人'};
}
test('complete CAD fields are not conversion evidence and sidecar conflicts remain unresolved', () => {
  const cad = fullCad(); let dossier = fresh();
  const unbound = render(dossier, {cad});
  assert.equal(unbound.summary.cad.status, 'contract-recorded');
  assert.equal(unbound.summary.cad.sourceBinding, 'conditions-unbound');
  dossier = setProjectCondition(dossier, 'cad-version', {value: cad.receiver + ' / ' + cad.dwgVersion, source: cad.source, confirmedBy: cad.confirmedBy, status: 'confirmed'});
  dossier = setProjectCondition(dossier, 'drawing-standard', {value: JSON.stringify({units: cad.drawingUnits, layers: cad.layerStandard, fonts: cad.fontStandard, titleBlock: cad.titleBlock, plot: cad.plotStandard}),
    source: cad.source, confirmedBy: cad.confirmedBy, status: 'confirmed'});
  const bound = render(dossier, {cad});
  assert.equal(bound.summary.cad.sourceBinding, 'conditions-match');
  assert.equal(bound.summary.cad.nativeConversion, 'requires-configured-executor');
  assert.equal(bound.summary.cad.cadApplicationReview, 'not-run');
  assert.ok(bound.summary.unresolved.some(row => row.kind === 'cad-execution'));
  const conflict = render(dossier, {cad: {...cad, drawingUnits: 'm'}});
  assert.equal(conflict.summary.cad.sourceBinding, 'conditions-conflict');
  const invalid = render(dossier, {cad: {...cad, dwgVersion: 'rename-dxf-as-dwg'}});
  assert.equal(invalid.summary.cad.status, 'invalid');
  assert.match(invalid.html, /rename-dxf-as-dwg/);
});

function exchange() {
  return {format: 'tensorarchitect-sketchup-exchange', version: 1, name: '合成参考面', units: 'm', coordinateSystem: 'right-handed-z-up',
    source: {fileName: 'synthetic.skp', sketchupVersion: 'test', exporterVersion: 'test', exportedAt: date, modelGuid: 'synthetic-model',
      savedFileSHA256: null, modifiedSinceSave: true, displayUnit: 'metres'}, options: {visibility: 'visible', textures: 'metadata-only'},
    objects: [{id: 'su:101', name: '合成三角面', tag: 'A-WALL', sourceFaceId: '101', instancePath: [],
      transform: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1], positions: [0,0,0,1,0,0,0,1,0], indices: [0,1,2], frontMaterial: null, backMaterial: null}], diagnostics: []};
}
test('actual exchange analysis remains reference-only, with missing source links and unsaved state explicit', () => {
  const model = exchange(), unbound = render(fresh(), {exchange: model});
  assert.equal(unbound.summary.model.sourceBinding, 'unbound');
  assert.equal(unbound.summary.model.analysis.surfaceAreaM2, 0.5);
  assert.equal(unbound.summary.model.analysis.skpParsedInBrowser, false);
  assert.equal(unbound.summary.model.analysis.source.modifiedSinceSave, true);
  assert.ok(unbound.summary.unresolved.some(row => row.title === 'unsaved-model-changes'));
  assert.match(unbound.html, /不等于建筑面积、材料用量或外表面积/);
  let dossier = addProjectDocument(fresh(), document('model-source', {role: 'concept-model', originalName: 'exchange.json'}));
  dossier = setActiveProjectModel(dossier, 'model-source');
  const bound = render(dossier, {exchange: model});
  assert.equal(bound.summary.model.sourceBinding, 'linked-unverified');
  assert.equal(bound.summary.model.attachmentBytesVerified, false);
  bound.summary.model.options.visibility = 'all';
  assert.equal(model.options.visibility, 'visible', 'summary must not alias caller data');
  const invalid = render(dossier, {exchange: {...model, units: 'mm'}});
  assert.equal(invalid.summary.model.status, 'invalid');
  assert.match(invalid.html, /米制单位/);
});

test('all untrusted strings are escaped and standalone HTML cannot execute scripts or load external resources', () => {
  const payload = '</title><script>globalThis.PWNED=1</script><img src="https://invalid.example/x" onerror="x">';
  let dossier = fresh({name: payload, brief: payload});
  dossier = addProjectRequirement(dossier, {id: 'xss-req', text: payload, source: payload, disciplineIds: ['architecture']});
  dossier = addProjectDecision(dossier, {id: 'xss-decision', title: payload, value: payload, source: payload, disciplineIds: ['structure']});
  const record = calculation(dossier); record.report.input.basis.source = payload; record.report.inputEvidence.basis.source = payload;
  record.report.methodSources = [{title: payload, url: 'javascript:globalThis.PWNED=2'}];
  record.report.results = {toString: 0, malicious: payload};
  const html = render(dossier, {calculations: [record], cad: {...fullCad(), receiver: payload}}).html;
  assert.ok(html.includes(escapeText(payload)));
  assert.equal(tags(html, /<(?:script|img|iframe|object|embed|link|base|svg|form)\b/gi).length, 0);
  assert.equal(tags(html, /\b(?:src|srcset|onerror|onclick)\s*=/gi).filter(value => html.includes('<img ' + value)).length, 0);
  for (const match of html.matchAll(/<a\b[^>]*href="([^"]*)"/g)) assert.match(match[1], /^#[a-z]+$/);
  assert.ok(!/url\s*\(|@import/i.test(html));
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /default-src &#39;none&#39;/);
  assert.ok(!html.includes('function toString()'), 'untrusted keys must not access inherited label properties');
  assert.equal(tags(html, /<table\b/g).length, tags(html, /<caption>/g).length);
  assert.match(html, /<html lang="zh-CN">/);
  assert.match(html, /<th scope="col">/);
  assert.match(html, /<th scope="row">/);
  assert.match(html, /@page\{size:A4/);
  assert.match(html, /thead\{display:table-header-group/);
  assert.match(html, /white-space:pre-wrap/);
});

test('accessors, dangerous keys, non-JSON values, cycles and sparse records are rejected without executing them', () => {
  let calls = 0;
  const getter = {}; Object.defineProperty(getter, 'report', {enumerable: true, get() { calls++; throw new Error('must not execute'); }});
  assert.throws(() => render(fresh(), {calculations: [getter]}), /访问器/);
  const top = {}; Object.defineProperty(top, 'dossier', {enumerable: true, get() { calls++; return fresh(); }});
  assert.throws(() => createProjectReviewReport(top), /访问器/);
  const arrayGetter = []; Object.defineProperty(arrayGetter, '0', {enumerable: true, get() { calls++; return {}; }});
  assert.throws(() => render(fresh(), {calculations: arrayGetter}), /访问器/);
  assert.equal(calls, 0);
  assert.throws(() => render(fresh(), {calculations: [JSON.parse('{"__proto__":{"approved":true}}')]}), /危险字段/);
  assert.throws(() => render(fresh(), {calculations: [{value: Infinity}]}), /非有限数/);
  assert.throws(() => render(fresh(), {calculations: [{value: () => 1}]}), /普通 JSON/);
  assert.throws(() => render(fresh(), {calculations: new Array(1)}), /稀疏/);
  const cyclic = {}; cyclic.self = cyclic;
  assert.throws(() => render(fresh(), {calculations: [cyclic]}), /循环/);
  assert.throws(() => render(fresh(), {calculations: [{when: new Date()}]}), /普通 JSON/);
  assert.throws(() => createProjectReviewReport({dossier: fresh(), unexpected: true}), /未知报告输入/);
});

test('count, byte, depth, row and HTML expansion limits fail explicitly without truncating a deliverable', () => {
  const dossier = fresh();
  assert.throws(() => render(dossier, {calculations: Array.from({length: 201}, () => ({}))}), /200/);
  assert.throws(() => render(dossier, {calculations: [{notes: 'a'.repeat(PROJECT_REVIEW_REPORT_LIMITS.calculationBytes)}]}), /大小超限/);
  assert.throws(() => render(dossier, {cad: {source: 'a'.repeat(PROJECT_REVIEW_REPORT_LIMITS.cadBytes)}}), /大小超限/);
  let deep = {}; for (let index = 0; index < 26; index++) deep = {value: deep};
  assert.throws(() => render(dossier, {calculations: [deep]}), /嵌套过深/);
  assert.throws(() => render(dossier, {calculations: [{id: 'duplicate'}, {id: 'duplicate'}]}), /编号重复/);
  const manyFields = Object.fromEntries(Array.from({length: 10001}, (_, index) => ['v' + index, index]));
  assert.throws(() => render(dossier, {calculations: [{report: {input: manyFields}}]}), /表格行数超限/);
  const oversizedTotal = Array.from({length: 15}, (_, index) => ({id: 'large-' + index, note: 'x'.repeat(900000)}));
  assert.throws(() => render(dossier, {calculations: oversizedTotal}), /全部计算记录超过/);
  const expanded = Array.from({length: 200}, (_, index) => ({id: 'expand-' + index, report: {note: '&'.repeat(50000)}}));
  assert.throws(() => render(dossier, {calculations: expanded}), /HTML 报告超过/);
});

test('a different review kind cannot release a failed structure check or its downstream drawings', () => {
  let dossier = fresh();
  const record = (id, taskId, kind, outcome) => {
    dossier = addProjectReview(dossier, {id, taskId, kind, outcome, reviewer: '结构复核', evidence: [id]});
  };
  record('failed', 'structure.analysis', 'professional-review', 'fail');
  record('input', 'structure.analysis', 'input-check', 'pass');
  record('member', 'structure.members', 'calculation-check', 'pass');
  record('drawing', 'structure.drawings', 'drawing-check', 'pass');
  record('independent', 'hvac.loads', 'input-check', 'pass');
  const tasks = () => new Map(render(JSON.parse(JSON.stringify(dossier))).summary.tasks.map(t => [t.id, t]));
  const open = tasks();
  assert.equal(open.get('structure.analysis').status, 'needs-rework');
  assert.ok(open.get('structure.analysis').blockers.some(b => b.id === 'failed'));
  assert.equal(open.get('structure.members').status, 'blocked');
  assert.equal(open.get('structure.drawings').status, 'blocked');
  assert.equal(open.get('hvac.loads').status, 'evidence-recorded');
  record('corrected', 'structure.analysis', 'professional-review', 'pass');
  assert.equal(tasks().get('structure.analysis').status, 'evidence-recorded');
  assert.equal(tasks().get('structure.members').status, 'evidence-recorded');
  assert.equal(render(dossier).summary.engineeringApproved, false);
});

test('same-scenario CAD findings survive drawing checks and stay historical on source change', () => {
  const taskId = 'hvac.drawings';
  let dossier = fresh();
  const record = (id, kind, outcome, scenarioId) => {
    dossier = addProjectReview(dossier, {id, taskId, kind, outcome, ...(scenarioId ? {scenarioId} : {}), reviewer: '机电复核', evidence: [id]});
  };
  record('general', 'input-check', 'pass', undefined);
  record('pending', 'cad-roundtrip', 'needs-information', 'pipe-B');
  record('plan', 'drawing-check', 'pass', 'pipe-B');
  record('other', 'cad-roundtrip', 'pass', 'pipe-A');
  const task = () => render(dossier).summary.tasks.find(t => t.id === taskId);
  assert.equal(task().status, 'blocked');
  assert.ok(task().blockers.some(b => b.id === 'pending'));
  record('received', 'cad-roundtrip', 'pass', 'pipe-B');
  assert.equal(task().status, 'evidence-recorded');
  record('reopened', 'cad-roundtrip', 'fail', 'pipe-B');
  dossier = updateProjectDossierInfo(dossier, {brief: '变更管道标高'});
  assert.equal(render(dossier).summary.counts.staleReviews, 6);
  assert.ok(!task().blockers.some(b => b.id === 'reopened'));
  assert.notEqual(task().status, 'evidence-recorded');
});

test('a check of a different calculation cannot clear an open calculation finding', () => {
  let dossier = fresh();
  const taskId = 'hvac.loads';
  const record = (id, key, digest, outcome) => {
    dossier = addProjectReview(dossier, {id, taskId, kind: 'calculation-check', outcome,
      reviewer: '复核', evidence: [id], calculationRef: {id: key, sha256: digest.repeat(64)}});
  };
  const task = () => analyzeProjectDossier(dossier).planning.tasks.find(t => t.id === taskId);
  record('open', 'load', 'a', 'fail');
  record('other-id', 'load-2', 'a', 'pass');
  record('other-result', 'load', 'b', 'pass');
  assert.equal(task().status, 'needs-rework');
  record('rechecked', 'load', 'a', 'pass');
  assert.equal(task().status, 'evidence-recorded');
});

test('replacing a basis retires the fire review and preserves the impacts of a reopened coordination finding', () => {
  let d = addProjectStandard(fresh(), {id: 'basis', title: '联审测试依据', code: 'TEST-F', edition: 'A',
    region: '测试区', source: '合成任务书', disciplineIds: ['fire'], applicability: 'applicable',
    confirmedBy: '测试人', rationale: '校审流程测试', effectiveDate: '2026-01-01'});
  const review = (id, kind, outcome) => {
    d = addProjectReview(d, {id, taskId: 'fire.strategy', kind, outcome, reviewer: '联审测试', evidence: [id]});
  };
  review('old', 'professional-review', 'pass');
  d = updateProjectStandard(d, 'basis', {edition: 'B'});
  assert.equal(d.standards[0].applicability, 'unconfirmed');
  assert.deepEqual(d.standards[0].history[0].reviewIds, ['old']);
  assert.equal(d.standards[0].history[0].basis.edition, 'A');
  review('reopened', 'professional-review', 'fail');
  review('independent-input', 'input-check', 'pass');
  const summary = render(JSON.parse(JSON.stringify(d))).summary;
  assert.equal(summary.counts.staleReviews, 1);
  for (const id of ['hvac.systems', 'fire.systems', 'coordination.model', 'cad.dwg']) {
    const task = summary.tasks.find(t => t.id === id);
    assert.ok(task.blockers.some(b => b.kind === 'dependency' && b.message.includes('复核问题')), id);
  }
  assert.equal(summary.readyForConstruction, false);
});
