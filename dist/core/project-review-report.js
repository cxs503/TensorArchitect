/**
 * Read-only, offline presentation of the dossier and saved calculations.
 * No calculation is rerun, no attachment bytes are verified, and no approval
 * is inferred. Equal sourceRevision values do not authenticate project identity.
 */
import {matchesReviewCalculation} from './project-review/calculation-link.js';
import {
  normalizeProjectDossier, analyzeProjectDossier, PROJECT_DISCIPLINES,
  PROJECT_DOCUMENT_ROLES, PROJECT_CONDITION_DEFINITIONS, PROJECT_REFERENCE_ASPECTS,
} from './project-dossier.js';
import {listDesignCalculators} from './design-calculations.js';
import {analyzeCadContract} from './cad-delivery.js';
import {analyzeSketchUpExchange} from './sketchup-exchange.js';

const MiB = 1024 * 1024;
export const PROJECT_REVIEW_REPORT_LIMITS = Object.freeze({
  calculations: 200, calculationBytes: MiB, calculationsBytes: 12 * MiB,
  exchangeBytes: 32 * MiB, cadBytes: 16 * 1024, htmlBytes: 32 * MiB,
  depth: 24, calculationNodes: 20000, calculationRows: 10000, totalCalculationRows: 50000,
});
const encoder = new TextEncoder(), forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const isText = value => typeof value === 'string' && value.trim() !== '';
const textList = value => Array.isArray(value) && value.every(isText);
const catalog = new Map(listDesignCalculators().map(row => [row.id, row]));
const disciplineNames = new Map(PROJECT_DISCIPLINES.map(row => [row.id, row.label]));
disciplineNames.set('coordination', '资料接收与综合协调');
const roleNames = new Map(PROJECT_DOCUMENT_ROLES.map(row => [row.id, row.label]));
const aspectNames = new Map(PROJECT_REFERENCE_ASPECTS.map(row => [row.id, row.label]));
const labels = Object.freeze({
  missing: '缺失', unconfirmed: '待确认', confirmed: '已由录入者确认', captured: '已录入，待确认',
  'metadata-recorded': '已登记文件元数据', 'empty-files': '仅有空文件',
  blocked: '有前置缺项', ready: '可启动本步骤', 'needs-capability': '缺少专业能力',
  'evidence-recorded': '已登记证据', 'needs-rework': '复核未通过，需修改',
  applicable: '已记录适用', 'not-applicable': '已记录不适用', partial: '部分适用',
  unassessed: '未评估', proposed: '待决', accepted: '已接受', rejected: '已否决',
  unverified: '未核实', low: '低', medium: '中', high: '高',
  unknown: '未知', similar: '相似', different: '不同', incomplete: '不完整', recorded: '已记录',
  pass: '录入结论：通过', fail: '录入结论：未通过', 'needs-information': '待补资料',
  'input-check': '输入复核', 'calculation-check': '计算复核', 'drawing-check': '图纸复核',
  'cad-roundtrip': 'CAD 回读记录', 'professional-review': '专业复核',
  builtin: '内置资料工具', 'external-tool': '外部专业工具',
  'same-revision': '来源修订数字与当前档案相同', stale: '历史来源修订，不能作为当前结果',
  future: '来源修订晚于当前档案，无法对应', unbound: '缺少来源修订绑定',
  'other-project': '记录指向其他项目', 'workspace-only': '仅由所传工作区归属，记录未保存 projectId',
  'matching-project-id': '记录 projectId 与档案相同；身份未独立验证',
  'current-record': '同修订的项目计算记录；本报告未重算或验真',
  example: '教学样例，不作为本项目计算', 'example-unknown': '未记录是否为样例，待核实',
  'unverified-record': '记录格式或证据不完整，不能确认已计算',
  'document-mismatch': '计算依据摘要与当前资料清单不匹配',
  'recorded-calculation': '记录声明已完成计算；本报告未重算',
  'requires-inputs': '交付约定待补充', 'contract-recorded': '交付约定已登记', invalid: '输入记录无效',
  'linked-unverified': '已关联文档编号；未重新核验交换文件字节',
  'reference-ready': '交换参考几何可读取', 'requires-correction': '交换参考几何需修正',
  'conditions-match': '与当前档案中的 CAD 条件一致',
  'conditions-conflict': '与当前档案中的 CAD 条件不一致',
  'conditions-unbound': '缺少可核对的档案 CAD 条件',
});
const label = value => own(labels, value) ? labels[value] : value;
const esc = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
function display(value) {
  if (value === null || value === undefined) return '未知（未记录）';
  if (value === '') return '未填写';
  if (value === false) return '否（false）';
  if (value === true) return '是（true）';
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
}
const cell = value => esc(display(value));
const statusText = value => cell(label(value));
const list = (values, empty = '未记录') => Array.isArray(values) && values.length
  ? '<ul>' + values.map(value => '<li>' + cell(value) + '</li>').join('') + '</ul>'
  : '<p class="muted">' + esc(empty) + '</p>';
const raw = value => '<pre>' + cell(value) + '</pre>';
const para = value => '<p class="preserve">' + cell(value) + '</p>';
function table(caption, headings, rows) {
  return '<table><caption>' + esc(caption) + '</caption><thead><tr>'
    + headings.map(heading => '<th scope="col">' + esc(heading) + '</th>').join('')
    + '</tr></thead><tbody>' + (rows.length ? rows.map(row => '<tr>'
      + row.map(content => '<td>' + content + '</td>').join('') + '</tr>').join('')
      : '<tr><td colspan="' + headings.length + '">未记录</td></tr>') + '</tbody></table>';
}
function pairs(caption, entries) {
  return '<table class="facts"><caption>' + esc(caption) + '</caption><tbody>'
    + entries.map(([key, value]) => '<tr><th scope="row">' + esc(key) + '</th><td>'
      + cell(value) + '</td></tr>').join('') + '</tbody></table>';
}
const heading = (level, title) => '<h' + level + '>' + esc(title) + '</h' + level + '>';
const section = (id, title, content) => '<section id="' + id + '">' + heading(2, title) + content + '</section>';
const scopeText = ids => ids?.length ? ids.map(id => disciplineNames.get(id) ?? id).join('、') : '未明确专业范围';

/** Inspect descriptors before reading values, so accessors/toJSON cannot execute. */
function checkJSON(value, name, maxBytes, {nodes = 200000, arrayLength = 100000} = {}) {
  const active = new Set(); let count = 0, approximateBytes = 0;
  function visit(item, depth) {
    if (++count > nodes) throw new RangeError(name + ' 节点数量超限');
    if (depth > PROJECT_REVIEW_REPORT_LIMITS.depth) throw new RangeError(name + ' 嵌套过深');
    if (typeof item === 'string') {
      approximateBytes += encoder.encode(item).length;
      if (approximateBytes > maxBytes) throw new RangeError(name + ' 大小超限');
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(item)) throw new TypeError(name + ' 含无效控制字符');
      return;
    }
    if (item === null || typeof item === 'boolean') return;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw new TypeError(name + ' 不能包含非有限数');
      return;
    }
    if (typeof item !== 'object' || (!Array.isArray(item) && !plain(item))) throw new TypeError(name + ' 必须为普通 JSON 数据');
    if (active.has(item)) throw new TypeError(name + ' 不能包含循环引用');
    active.add(item);
    if (Array.isArray(item)) {
      if (item.length > arrayLength) throw new RangeError(name + ' 数组过长');
      for (const key of Reflect.ownKeys(item)) {
        if (key === 'length') continue;
        if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= item.length) throw new TypeError(name + ' 数组含额外字段');
      }
      for (let index = 0; index < item.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(item, index);
        if (!descriptor || !own(descriptor, 'value')) throw new TypeError(name + ' 不能包含稀疏数组或访问器');
        visit(descriptor.value, depth + 1);
      }
    } else {
      for (const key of Reflect.ownKeys(item)) {
        if (typeof key !== 'string' || forbidden.has(key)) throw new TypeError(name + ' 含危险字段');
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!own(descriptor, 'value') || !descriptor.enumerable) throw new TypeError(name + ' 不能包含访问器或隐藏字段');
        approximateBytes += encoder.encode(key).length;
        if (approximateBytes > maxBytes) throw new RangeError(name + ' 大小超限');
        visit(descriptor.value, depth + 1);
      }
    }
    active.delete(item);
  }
  visit(value, 0);
  const bytes = encoder.encode(JSON.stringify(value)).length;
  if (bytes > maxBytes) throw new RangeError(name + ' 大小超限');
  return bytes;
}
function readArguments(input) {
  if (!plain(input)) throw new TypeError('报告输入必须为普通对象');
  const output = {};
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== 'string' || !['dossier', 'calculations', 'exchange', 'cad'].includes(key)) throw new TypeError('未知报告输入字段');
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!own(descriptor, 'value') || !descriptor.enumerable) throw new TypeError('报告输入不能包含访问器或隐藏字段');
    output[key] = descriptor.value;
  }
  if (!own(output, 'dossier')) throw new TypeError('报告缺少项目档案');
  return output;
}
function validTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) return false;
  return new Date(value).toISOString().slice(0, 19) === value.slice(0, 19);
}

// Names/units describe the existing calculator contract, never substitute data.
const fieldLabels = Object.freeze({
  basis: '计算输入依据', source: '来源', date: '资料日期', confirmedBy: '确认人', note: '备注',
  sourceDocumentHash: '来源文件 SHA-256', id: '项目编号', kind: '类型',
  indoorTemperatureC: '室内温度', areaM2: '面积', uValueWPerM2K: '传热系数',
  adjacentTemperatureC: '相邻环境温度', temperatureC: '气流温度', sensibleW: '显热',
  flowM3S: '体积流量', densityKgM3: '密度', specificHeatJPerKgK: '定压比热',
  occupants: '人数', personRateLSPerPerson: '人均新风指标', areaRateLSPerM2: '面积新风指标',
  personRateSource: '人均指标来源', areaRateSource: '面积指标来源', combination: '组合规则',
  phase: '相制', voltageV: '电压', installedRealPowerW: '设备输入有功功率',
  demandFactor: '需用系数', powerFactor: '功率因数', reactiveMode: '无功方向',
  oneWayResistanceOhm: '单根导体单程电阻', oneWayReactanceOhm: '单根导体单程电抗',
  intensityMmPerHour: '降雨强度', intensitySource: '降雨强度来源', runoffCoefficient: '径流系数',
  totalHeadM: '总扬程', gravityMS2: '重力加速度', pumpEfficiency: '泵效率',
  motorEfficiency: '电机效率', driveEfficiency: '传动效率', operatingPointSource: '工作点来源',
  efficiencySource: '效率来源', netSensibleW: '净显热收支', sensibleRemovalRequiredW: '所需显热移除量',
  sensibleAdditionRequiredW: '所需显热补充量', envelopeSensibleW: '围护显热合计',
  solarSensibleW: '太阳显热合计', internalSensibleW: '室内显热合计', outdoorAirSensibleW: '气流显热合计',
  conductanceWPerK: '传热系数与面积乘积', deltaTemperatureK: '温差', massFlowKgS: '质量流量',
  personComponentLS: '人数分量', areaComponentLS: '面积分量', outdoorAirLS: '新风量',
  outdoorAirM3S: '新风量', outdoorAirM3H: '新风量', voltageBasis: '电压基准',
  realPowerW: '有功功率', reactivePowerVar: '无功功率', apparentPowerVA: '视在功率',
  currentA: '电流', approximateVoltageDropV: '一阶近似压降', approximateVoltageDropPercent: '一阶近似压降比例',
  conductorLossW: '导体损耗', effectiveAreaM2: '等效汇水面积', areaWeightedRunoffCoefficient: '面积加权径流系数',
  dischargeLS: '流量', dischargeM3S: '流量', dischargeM3H: '流量',
  hydraulicPowerW: '水力功率', pumpShaftPowerW: '泵轴功率', motorShaftPowerW: '电机轴功率',
  electricalInputPowerW: '电输入功率', electricalInputPowerKW: '电输入功率',
  combinedEfficiency: '综合效率', pumpLossW: '泵损耗', driveLossW: '传动损耗', motorLossW: '电机损耗',
});
const resultUnits = Object.freeze({
  areaM2: 'm²', effectiveAreaM2: 'm²', conductanceWPerK: 'W/K', deltaTemperatureK: 'K',
  massFlowKgS: 'kg/s', temperatureC: '°C', envelopeSensibleW: 'W', solarSensibleW: 'W',
  internalSensibleW: 'W', outdoorAirSensibleW: 'W', netSensibleW: 'W', sensibleW: 'W',
  sensibleRemovalRequiredW: 'W', sensibleAdditionRequiredW: 'W', personComponentLS: 'L/s',
  areaComponentLS: 'L/s', outdoorAirLS: 'L/s', outdoorAirM3S: 'm³/s', outdoorAirM3H: 'm³/h',
  voltageV: 'V RMS', installedRealPowerW: 'W', realPowerW: 'W', reactivePowerVar: 'var',
  apparentPowerVA: 'VA', currentA: 'A', approximateVoltageDropV: 'V',
  approximateVoltageDropPercent: '%', conductorLossW: 'W', powerFactor: '无量纲',
  demandFactor: '无量纲', intensityMmPerHour: 'mm/h', runoffCoefficient: '无量纲',
  areaWeightedRunoffCoefficient: '无量纲', dischargeLS: 'L/s', dischargeM3S: 'm³/s',
  dischargeM3H: 'm³/h', hydraulicPowerW: 'W', pumpShaftPowerW: 'W', motorShaftPowerW: 'W',
  electricalInputPowerW: 'W', electricalInputPowerKW: 'kW', combinedEfficiency: '无量纲',
  pumpLossW: 'W', driveLossW: 'W', motorLossW: 'W',
});
function flattened(value, path = '', output = []) {
  if (value !== null && typeof value === 'object' && Object.keys(value).length) {
    for (const [key, item] of Object.entries(value)) flattened(item,
      Array.isArray(value) ? path + '[' + key + ']' : (path ? path + '.' : '') + key, output);
  } else {
    if (output.length >= PROJECT_REVIEW_REPORT_LIMITS.calculationRows) throw new RangeError('单份计算的表格行数超限');
    output.push({path: path || '（整体值）', value});
  }
  return output;
}
function fieldsTable(title, value, definition, output, rowBudget) {
  const fields = flattened(value); rowBudget.rows += fields.length;
  if (rowBudget.rows > PROJECT_REVIEW_REPORT_LIMITS.totalCalculationRows) throw new RangeError('计算报告累计表格行数超限');
  return table(title, ['原始字段路径', '参数说明', '记录值', '单位'], fields.map(field => {
    const key = field.path.split('.').at(-1).replace(/\[\d+\]$/, '');
    let unit = field.value === null || field.value === undefined ? '未知（未记录）'
      : typeof field.value === 'number' ? '未知（记录或接口未给出单位）' : '不适用（文本或结构值）';
    if (definition && (typeof field.value === 'number' || field.value === null)) {
      const storedUnit = !output && own(definition.inputUnits, key) ? definition.inputUnits[key]
        : own(resultUnits, key) ? resultUnits[key] : null;
      unit = storedUnit ?? unit;
    }
    return [cell(field.path), cell(own(fieldLabels, key) ? fieldLabels[key] : key), cell(field.value), cell(unit)];
  }));
}
function calculationState(record, dossier, index) {
  const report = plain(record.report) ? record.report : null;
  const definition = report && catalog.get(report.calculatorId);
  const knownVersion = !!definition && report.calculatorVersion === definition.version;
  const projectBinding = own(record, 'projectId')
    ? record.projectId === dossier.id ? 'matching-project-id' : 'other-project' : 'workspace-only';
  const sourceStatus = projectBinding === 'other-project' ? 'other-project'
    : !Number.isSafeInteger(record.sourceRevision) || record.sourceRevision < 1 ? 'unbound'
      : record.sourceRevision === dossier.sourceRevision ? 'same-revision'
        : record.sourceRevision < dossier.sourceRevision ? 'stale' : 'future';
  const issues = [];
  if (!isText(record.id) || !validTimestamp(record.createdAt)) issues.push('记录编号或 UTC 执行记录时间缺失/无效。');
  if (!report || report.format !== 'tensorarchitect-design-calculation' || report.schemaVersion !== 1
    || report.status !== 'calculated' || !plain(report.input) || !plain(report.results)
    || !textList(report.equations) || !report.equations.length || !isText(report.scope)
    || !isText(report.inputEvidence?.basis?.source) || report.inputEvidence?.verified !== false
    || !['engineeringApproved', 'regulatoryComplianceChecked', 'readyForConstruction'].every(key => report[key] === false)) {
    issues.push('未形成完整、可识别的计算记录；原值保留，不能据此确认计算已执行。');
  }
  if (!knownVersion) issues.push('工具或版本不在本报告已识别的计算接口中，单位不作推断。');
  if (report && own(report, 'executed') && report.executed !== true) issues.push('记录显式标明未执行或执行状态无效，不能由 calculated 字样代替实际执行。');
  const normalizedSource = value => typeof value === 'string' ? value.trim() : null;
  const normalizedHash = value => typeof value === 'string' ? value.toLowerCase() : value == null ? '' : null;
  if (report && (normalizedSource(report.input?.basis?.source) !== normalizedSource(report.inputEvidence?.basis?.source)
    || normalizedHash(report.input?.basis?.sourceDocumentHash) !== normalizedHash(report.inputEvidence?.basis?.sourceDocumentHash))) {
    issues.push('原始输入依据与保存的输入证据不一致，需核对记录来源。');
  }
  const hash = report?.inputEvidence?.basis?.sourceDocumentHash;
  const sourceDocuments = typeof hash === 'string' && /^[a-f0-9]{64}$/i.test(hash)
    ? dossier.documents.filter(document => document.sha256 === hash.toLowerCase() && document.bytes > 0).map(document => document.id) : [];
  const documentBinding = hash === undefined || hash === null ? 'not-recorded'
    : sourceDocuments.length ? 'registered-metadata' : 'document-mismatch';
  const evidenceStatus = issues.length ? 'unverified-record' : 'recorded-calculation';
  let status = sourceStatus === 'same-revision' ? 'current-record' : sourceStatus;
  if (record.example === true) status = 'example';
  else if (record.example !== false) status = 'example-unknown';
  else if (evidenceStatus !== 'recorded-calculation') status = 'unverified-record';
  else if (documentBinding === 'document-mismatch') status = 'document-mismatch';
  if (record.example !== true && record.example !== false) issues.push('未明确记录是否为教学样例；不按项目计算计数。');
  if (sourceStatus !== 'same-revision') issues.push(label(sourceStatus) + '。');
  if (record.example === true) issues.push('教学样例仅展示方法，不作为本项目设计结果。');
  if (documentBinding === 'document-mismatch') issues.push('输入依据声明的文件摘要未对应当前非空资料元数据。');
  for (const message of Array.isArray(report?.missing) ? report.missing : []) issues.push(display(message));
  return {
    index: index + 1, id: isText(record.id) ? record.id : null,
    calculatorId: typeof report?.calculatorId === 'string' ? report.calculatorId : null,
    calculatorVersion: typeof report?.calculatorVersion === 'string' ? report.calculatorVersion : null,
    name: knownVersion ? definition.name : typeof report?.calculatorId === 'string' ? report.calculatorId : '未识别的计算记录',
    sourceRevision: Number.isSafeInteger(record.sourceRevision) ? record.sourceRevision : null,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : null,
    sourceStatus, projectBinding, documentBinding, sourceDocumentIds: sourceDocuments,
    example: typeof record.example === 'boolean' ? record.example : null, evidenceStatus, status,
    currentProjectRecord: status === 'current-record', independentlyVerified: false, recalculated: false, issues,
  };
}
function modelState(exchange, dossier) {
  const document = dossier.documents.find(row => row.id === dossier.activeModelDocumentId) ?? null;
  const base = {
    status: 'missing', sourceDocumentId: document?.id ?? null, sourceDocumentName: document?.originalName ?? null,
    sourceDocumentSHA256: document?.sha256 ?? null, sourceBinding: document ? 'linked-unverified' : 'unbound',
    attachmentBytesVerified: false, engineeringApproved: false, analysis: null, issue: null,
  };
  if (exchange === null || exchange === undefined) return base;
  checkJSON(exchange, '交换模型', PROJECT_REVIEW_REPORT_LIMITS.exchangeBytes, {nodes: 4000000, arrayLength: 1200000});
  try {
    const analysis = analyzeSketchUpExchange(exchange);
    const {objects, ...overview} = analysis;
    return {...base, status: analysis.status, name: exchange.name, options: structuredClone(exchange.options), analysis: overview};
  } catch (error) {
    return {...base, status: 'invalid', issue: String(error.message), suppliedSource: plain(exchange.source) ? structuredClone(exchange.source) : null};
  }
}
function sameJSON(a, b) {
  if (a === b) return true;
  if (!plain(a) || !plain(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => own(b, key) && a[key] === b[key]);
}
function cadState(cad, dossier) {
  if (cad !== null && cad !== undefined) checkJSON(cad, 'CAD 约定', PROJECT_REVIEW_REPORT_LIMITS.cadBytes, {nodes: 100});
  try {
    const analysis = analyzeCadContract(cad ?? {});
    const version = dossier.conditions.find(row => row.id === 'cad-version');
    const drawing = dossier.conditions.find(row => row.id === 'drawing-standard');
    let drawingValue; try { drawingValue = JSON.parse(drawing?.value); } catch { /* Prose is retained in the condition table. */ }
    const expectedDrawing = {
      units: analysis.contract.drawingUnits, layers: analysis.contract.layerStandard,
      fonts: analysis.contract.fontStandard, titleBlock: analysis.contract.titleBlock, plot: analysis.contract.plotStandard,
    };
    const sourceBinding = !version || !drawing ? 'conditions-unbound'
      : version.value === [analysis.contract.receiver, analysis.contract.dwgVersion].filter(Boolean).join(' / ')
        && sameJSON(drawingValue, expectedDrawing) && version.source === analysis.contract.source
        && drawing.source === analysis.contract.source && version.confirmedBy === analysis.contract.confirmedBy
        && drawing.confirmedBy === analysis.contract.confirmedBy ? 'conditions-match' : 'conditions-conflict';
    return {...analysis, sourceBinding, independentlyVerified: false};
  } catch (error) {
    return {status: 'invalid', contract: null, sourceBinding: 'conditions-unbound',
      missing: [], issue: String(error.message), supplied: structuredClone(cad),
      nativeConversion: 'requires-configured-executor', cadApplicationReview: 'not-run',
      engineeringApproved: false, independentlyVerified: false};
  }
}

const CSS = [
  ':root{color-scheme:light;font-family:Arial,"Noto Sans CJK SC","Microsoft YaHei",sans-serif;color:#182b27;background:#eef2ef}',
  '*{box-sizing:border-box}body{margin:0;font-size:10.5pt;line-height:1.55}main{max-width:210mm;margin:20px auto;padding:16mm 14mm;background:#fff}',
  'h1{font-size:23pt;line-height:1.25;margin:0 0 8mm}h2{font-size:16pt;border-bottom:1px solid #38594f;padding-bottom:3mm;margin-top:12mm}',
  'h3{font-size:12.5pt;margin-top:7mm}h4{font-size:11pt;margin:5mm 0 2mm}h1,h2,h3,h4,caption{break-after:avoid-page}',
  'p{margin:2.5mm 0}ul{padding-left:5mm;margin:1.5mm 0}li{margin:1mm 0}nav{padding:3mm 0;border-bottom:1px solid #cbd6d0}',
  'nav a{display:inline-block;color:#254c40;margin-right:4mm}table{border-collapse:collapse;width:100%;table-layout:fixed;margin:3mm 0 6mm;font-size:9pt}',
  'caption{text-align:left;font-weight:bold;padding:1.5mm 0;color:#243e35}th,td{border:1px solid #c6d1cb;padding:2mm;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap}',
  'th{background:#eef4f0;text-align:left}thead{display:table-header-group}tfoot{display:table-footer-group}tr{break-inside:avoid-page}.facts th{width:29%}',
  'pre{font:8.5pt/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid #c6d1cb;padding:3mm;max-width:100%;break-inside:auto}',
  '.notice{padding:4mm;border:1px solid #9faea7;background:#f2f6f3}.muted{color:#4b5e55}.preserve{white-space:pre-wrap;overflow-wrap:anywhere}.record{border-top:1px solid #cbd6d0;padding-top:2mm}',
  '.page-note{font-size:9pt;color:#4b5e55}a{overflow-wrap:anywhere}@page{size:A4;margin:15mm 13mm 17mm}',
  '@media print{html,body{background:#fff}body{font-size:10pt}main{max-width:none;margin:0;padding:0}nav{display:none}a{color:inherit;text-decoration:none}h2{margin-top:8mm}',
  '.notice,th{print-color-adjust:exact;-webkit-print-color-adjust:exact}section{break-inside:auto}p,li{orphans:3;widows:3}pre{font-size:8pt}.record{break-inside:auto}}',
].join('\n');

/**
 * @param {{dossier:object, calculations?:object[], exchange?:object|null, cad?:object|null}} input
 * @returns {{html:string, summary:object}} Standalone A4 HTML and detached diagnostics.
 * Oversize/unsafe JSON throws; incomplete saved records remain visibly unverified.
 */
export function createProjectReviewReport(input) {
  const args = readArguments(input), dossier = normalizeProjectDossier(args.dossier);
  const readiness = analyzeProjectDossier(dossier), plan = readiness.planning;
  const calculations = args.calculations === undefined ? [] : args.calculations;
  if (!Array.isArray(calculations) || calculations.length > PROJECT_REVIEW_REPORT_LIMITS.calculations) throw new RangeError('计算记录须为最多 200 项的数组');
  for (const key of Reflect.ownKeys(calculations)) {
    if (key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= calculations.length)) throw new TypeError('计算记录数组含额外字段');
  }
  const seenIds = new Set(); let calculationBytes = 2;
  for (let index = 0; index < calculations.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(calculations, index);
    if (!descriptor || !own(descriptor, 'value')) throw new TypeError('计算记录数组不能包含稀疏项或访问器');
    const record = descriptor.value;
    calculationBytes += checkJSON(record, '计算记录 ' + (index + 1), PROJECT_REVIEW_REPORT_LIMITS.calculationBytes, {nodes: PROJECT_REVIEW_REPORT_LIMITS.calculationNodes}) + 1;
    if (!plain(record)) throw new TypeError('每份计算记录必须为普通对象');
    if (calculationBytes > PROJECT_REVIEW_REPORT_LIMITS.calculationsBytes) throw new RangeError('全部计算记录超过 12 MiB');
    if (isText(record.id)) {
      if (seenIds.has(record.id)) throw new TypeError('计算记录编号重复');
      seenIds.add(record.id);
    }
  }
  const calculationStates = calculations.map((record, index) => calculationState(record, dossier, index));
  const model = modelState(args.exchange, dossier), cad = cadState(args.cad, dossier);
  const unresolved = [], issueIndex = new Map(), taskIssueIds = new Map();
  const addIssue = (kind, title, message, details = {}) => {
    const source = details.sourceId ?? details.reviewId
      ?? (details.calculationIndex ? 'calculation-' + details.calculationIndex : title);
    const key = JSON.stringify([kind, source, message]);
    let issue = issueIndex.get(key);
    if (!issue) {
      const {taskId, ...rest} = details;
      issue = {id: 'issue-' + (unresolved.length + 1), kind, title, message, ...rest, taskIds: []};
      unresolved.push(issue); issueIndex.set(key, issue);
    }
    if (details.taskId && !issue.taskIds.includes(details.taskId)) issue.taskIds.push(details.taskId);
    return issue.id;
  };
  for (const issue of readiness.missingInputs) addIssue(issue.kind, issue.label, issue.message, {sourceId: issue.id});
  for (const task of plan.tasks) {
    taskIssueIds.set(task.id, task.blockers.map(issue => addIssue(issue.kind, issue.label, issue.message, {taskId: task.id, sourceId: issue.id})));
    if (task.review?.outcome === 'fail') addIssue('failed-review', task.title, '当前修订有未通过的复核记录。', {taskId: task.id, reviewId: task.review.id, ...(task.review.calculationRef?{calculationId:task.review.calculationRef.id}:{})});
    if (task.review?.outcome === 'needs-information') addIssue('review-needs-information', task.title, '当前修订的复核要求补充资料。', {taskId: task.id, reviewId: task.review.id, ...(task.review.calculationRef?{calculationId:task.review.calculationRef.id}:{})});
  }
  const calcById=new Map(calculations.map(record=>[record.id,record]));
  for(const review of readiness.reviews){
    const ref=review.calculationRef;
    if(ref&&!matchesReviewCalculation(calcById.get(ref.id),dossier.id,review.sourceRevision))
      addIssue('review-calculation', '复核关联计算待核对', '未找到同项目、同来源版本的关联计算。', {taskId:review.taskId,reviewId:review.id,calculationId:ref.id});
  }
  for (const review of readiness.reviews.filter(row => !row.current)) addIssue('stale-review', '历史复核：' + review.taskId,
    '复核绑定来源修订 ' + review.sourceRevision + '，当前为 ' + dossier.sourceRevision + '；历史结论未作为当前结论。', {reviewId: review.id});
  for (const state of calculationStates) for (const message of state.issues) addIssue('calculation', state.name, message, {calculationId: state.id, calculationIndex: state.index});
  if (model.status === 'missing') addIssue('model', '交换参考模型', '尚无可读交换模型；登记 SKP 文件名不等于已解析其内容。');
  if (model.issue) addIssue('model', '交换参考模型无效', model.issue);
  if (model.analysis && model.sourceBinding === 'unbound') addIssue('model', '交换模型来源未关联', '当前模型未关联档案中的来源文件编号，不能据此确定项目来源版本。');
  for (const diagnostic of model.analysis?.diagnostics ?? []) if (diagnostic.severity !== 'info') addIssue('model', diagnostic.code, diagnostic.message);
  if (cad.issue) addIssue('cad', 'CAD 约定无效', cad.issue);
  cad.inScope = dossier.requiredDisciplines.includes('cad');
  if (cad.inScope || args.cad != null) {
    for (const issue of cad.missing) addIssue('cad', 'CAD 交付约定', issue.message, {sourceId: issue.key});
    if (cad.sourceBinding !== 'conditions-match' && args.cad != null) addIssue('cad', 'CAD 约定与档案关联', label(cad.sourceBinding) + '，需核对来源、确认人和具体要求。');
    addIssue('cad-execution', '原生 DWG 转换与接收软件验收', '本输入仅包含 CAD 约定和人工复核记录，没有提供可独立核验的转换、打开、编辑、回存及打印执行结果。');
  }
  const disciplines = PROJECT_DISCIPLINES.map(row => {
    const tasks = plan.tasks.filter(task => task.discipline === row.id);
    return {...row, inScope: dossier.requiredDisciplines.includes(row.id), taskCount: tasks.length,
      blockedTasks: tasks.filter(task => task.blockers.length > 0).length,
      capabilityGaps: tasks.filter(task => !task.capability.available).length};
  });
  const summary = {
    format: 'tensorarchitect-project-review-summary', schemaVersion: 1,
    projectId: dossier.id, projectName: dossier.name, revision: dossier.revision, sourceRevision: dossier.sourceRevision,
    counts: {
      documents: dossier.documents.length, requirements: dossier.requirements.length,
      confirmedConditions: readiness.summary.confirmedConditions, missingOrUnconfirmedConditions: readiness.summary.missingConditions,
      missingInputs: readiness.missingInputs.length, tasks: plan.tasks.length,
      taskBlockers: plan.tasks.reduce((sum, task) => sum + task.blockers.length, 0),
      readyTasks: plan.summary.ready, capabilityGaps: plan.summary.capabilityGaps,
      evidenceRecordedTasks: plan.summary.evidenceRecorded, staleReviews: readiness.summary.staleReviews,
      calculationRecords: calculations.length,
      currentProjectCalculationRecords: calculationStates.filter(row => row.currentProjectRecord).length,
      staleCalculationRecords: calculationStates.filter(row => row.sourceStatus === 'stale').length,
      exampleCalculationRecords: calculationStates.filter(row => row.example === true).length,
      unverifiedCalculationRecords: calculationStates.filter(row => row.evidenceStatus === 'unverified-record' || row.example === null).length,
      unresolvedIssues: unresolved.length,
    },
    disciplines, tasks: plan.tasks.map(task => ({id: task.id, discipline: task.discipline, title: task.title,
      status: task.status, blockers: task.blockers, deliverables: task.deliverables,
      dependencies: task.dependencies, excludedDependencies: task.excludedDependencies,
      issueIds: [...taskIssueIds.get(task.id)], engineeringApproved: false})),
    calculations: calculationStates, model, cad, unresolved,
    inputRecordsComplete: readiness.inputRecordsComplete, independentlyVerified: false,
    calculationsReexecuted: false, attachmentBytesVerified: false,
    engineeringApproved: false, regulatoryComplianceChecked: false, readyForConstruction: false,
  };
  const documentText = ids => ids?.length ? ids.map(id => {
    const document = dossier.documents.find(row => row.id === id);
    return (document?.originalName ?? '未知文件') + '（' + id + '）';
  }).join('；') : '未关联文件；仅有文字来源时不表示附件已核验';
  const sourceHTML = row => para(row.source) + para('关联资料：' + documentText(row.documentIds));
  const parts = []; let htmlBytes = 0;
  const append = html => {
    htmlBytes += encoder.encode(html).length;
    if (htmlBytes > PROJECT_REVIEW_REPORT_LIMITS.htmlBytes) throw new RangeError('HTML 报告超过 32 MiB，请按阶段拆分记录');
    parts.push(html);
  };
  append('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;">'
    + '<title>' + esc(dossier.name) + '｜项目深化审阅报告</title><style>' + CSS + '</style></head><body><main>'
    + '<header><p class="page-note">TENSORARCHITECT / 项目资料与深化工作</p><h1>' + esc(dossier.name) + '<br>项目深化审阅报告</h1>'
    + '<div class="notice"><strong>用于资料核对与设计深化安排。工程批准：否；法规完整校核：未确认；可施工状态：否。</strong>'
    + '<p>本报告整理当前提供的档案、保存的计算记录及参考模型，不重算专业计算，不认证录入者身份，也不核验原始附件字节。未知、样例、历史结论与未完成工作均保留。</p></div></header>'
    + '<nav aria-label="报告章节">' + [['overview', '概况'], ['documents', '资料'], ['requirements', '需求'], ['conditions', '条件'],
      ['planning', '专业任务'], ['basis', '依据与案例'], ['calculations', '计算'], ['cad', 'CAD'], ['reviews', '复核'], ['unresolved', '未解决事项']]
      .map(([id, title]) => '<a href="#' + id + '">' + title + '</a>').join('') + '</nav>');
  append(section('overview', '一、项目概况与审阅边界',
    pairs('项目与来源版本', [['项目编号', dossier.id], ['项目地区', dossier.location], ['档案修订', dossier.revision],
      ['项目来源修订', dossier.sourceRevision], ['档案建立时间（UTC）', dossier.createdAt],
      ['档案更新时间（UTC）', dossier.updatedAt], ['本次委托专业', scopeText(dossier.requiredDisciplines)]])
    + heading(3, '建筑师委托原文') + para(dossier.brief)
    + pairs('当前记录概览', [['资料文件', summary.counts.documents], ['需求条目', summary.counts.requirements],
      ['已确认条件 / 缺失或待确认条件', summary.counts.confirmedConditions + ' / ' + summary.counts.missingOrUnconfirmedConditions],
      ['本次任务 / 任务阻塞项', summary.counts.tasks + ' / ' + summary.counts.taskBlockers],
      ['当前同修订的项目计算记录', summary.counts.currentProjectCalculationRecords],
      ['历史来源计算记录 / 教学样例记录', summary.counts.staleCalculationRecords + ' / ' + summary.counts.exampleCalculationRecords],
      ['统一未解决条目（保留受影响任务）', summary.counts.unresolvedIssues]])
    + para('同修订仅表示保存的来源版本数字相同。旧计算未保存 projectId 时，只能按传入工作区归属展示，不能据此认证项目身份或输入真实性。')
    + list(readiness.limitations)));
  append(section('documents', '二、资料清单与参考模型',
    table('资料角色覆盖（元数据登记不代表工程内容已经读取）', ['资料角色', '本次必需', '登记状态', '文件数 / 字节数'],
      readiness.documentInventory.map(row => [cell(row.label), cell(row.required), statusText(row.status), cell(row.files.length + ' / ' + row.bytes)]))
    + table('逐文件目录与来源摘要', ['原始文件 / 角色', '实际登记的大小与摘要', '来源 / 接收时间 / 备注'],
      dossier.documents.map(row => [para(row.originalName) + para(row.id + ' · ' + roleNames.get(row.role)),
        para(row.bytes + ' bytes · ' + row.mime) + para('SHA-256：' + row.sha256),
        para(row.source) + para(row.receivedAt) + para(row.notes)]))
    + heading(3, '交换模型与原始资料的关联')
    + pairs('当前参考模型', [['参考几何状态', label(model.status)], ['关联方式', label(model.sourceBinding)],
      ['当前模型文档编号', model.sourceDocumentId], ['登记文件名', model.sourceDocumentName],
      ['登记文件 SHA-256', model.sourceDocumentSHA256], ['原始附件字节已在本报告核验', false]])
    + (model.analysis ? pairs('SketchUp 导出来源与参考几何', [
      ['模型名称', model.name], ['导出来源', model.analysis.source], ['导出选项', model.options],
      ['参考几何计数', model.analysis.counts], ['世界坐标范围（m）', model.analysis.bounds],
      ['逐面面积合计（m²）', model.analysis.surfaceAreaM2], ['面积适用范围', model.analysis.surfaceAreaScope],
      ['浏览器已解析原生 SKP', false]])
      + table('交换模型诊断', ['级别 / 编号', '诊断', '数量'], model.analysis.diagnostics.map(row => [cell(row.severity + ' / ' + row.code), cell(row.message), cell(row.count)]))
      + list(model.analysis.requiredReviews)
      : para(model.issue ?? '尚未提供可读的交换参考几何。') + (model.suppliedSource ? raw(model.suppliedSource) : ''))));
  append(section('requirements', '三、需求、验收口径与假设决策',
    table('需求来源与验收矩阵', ['条目 / 专业 / 状态', '需求原文与验收标准', '来源与确认人'],
      dossier.requirements.map(row => [para(row.id) + para(scopeText(row.disciplineIds)) + statusText(row.status),
        para(row.text) + '<p><strong>验收标准</strong></p>' + para(row.acceptance),
        sourceHTML(row) + para('确认人：' + display(row.confirmedBy))]))
    + table('假设与设计决策（包括待决与已否决记录）', ['事项 / 状态 / 专业', '原始值与理由', '来源与决策人'],
      dossier.decisions.map(row => [para(row.title) + statusText(row.status) + para(scopeText(row.disciplineIds)),
        para(row.value) + para(row.rationale), sourceHTML(row) + para('决策人：' + display(row.decidedBy))]))));
  const conditionById = new Map(dossier.conditions.map(row => [row.id, row]));
  append(section('conditions', '四、项目条件与缺失输入',
    para('0 和 false 均按明确的原始值保留；未填写、null 与范围外条件不会变成零或自动确认。')
    + table('条件、单位、来源和确认状态', ['项目条件 / 适用专业', '记录值 / 单位 / 状态', '来源 / 确认人'],
      PROJECT_CONDITION_DEFINITIONS.map(definition => {
        const row = conditionById.get(definition.id), inScope = definition.disciplineIds.some(id => dossier.requiredDisciplines.includes(id));
        const status = readiness.conditions.find(item => item.id === definition.id)?.status ?? row?.status ?? 'missing';
        return [para(definition.label) + para(definition.id) + para(scopeText(definition.disciplineIds))
          + para(inScope ? '本次专业范围内' : '本次专业范围外，未计入缺项统计'),
        para(row?.value) + para('单位：' + display(row?.unit ?? (definition.unit || null))) + statusText(status),
        row ? sourceHTML(row) + para('确认人：' + display(row.confirmedBy)) : cell(null)];
      }))));
  append(section('planning', '五、十专业任务、交付物与逐项阻塞',
    para('下表列出全部十个专业的委托范围，并展开当前范围中的 ' + plan.tasks.length
      + ' 项任务（全专业委托为 38 项，含资料接收与综合协调）。范围外专业不等于已完成；其前置依赖继续单列。')
    + table('专业范围概览', ['专业', '本次范围', '任务数', '有阻塞的任务 / 能力缺口任务'],
      disciplines.map(row => [cell(row.label), cell(row.inScope), cell(row.taskCount), cell(row.blockedTasks + ' / ' + row.capabilityGaps)]))
    + para('“可启动”仅指输入登记允许开始该步骤。“已登记证据”不隐藏其剩余阻塞，也不代表本报告执行了该专业任务。缺项编号对应第十节的完整说明和受影响任务。')));
  for (const group of [{id: 'coordination', label: '资料接收与综合协调'}, ...PROJECT_DISCIPLINES]) {
    const tasks = plan.tasks.filter(task => task.discipline === group.id);
    if (!tasks.length) continue;
    append('<section aria-label="' + esc(group.label) + '任务">' + heading(3, group.label)
      + table(group.label + '：任务与计划交付', ['任务 / 计划交付物', '当前状态 / 能力边界', '前置依赖 / 缺项编号'], tasks.map(task => [
        para(task.title) + para(task.id) + list(task.deliverables),
        statusText(task.status) + para(label(task.capability.mode)) + para(task.capability.scope)
          + (task.review ? para('当前记录：' + label(task.review.outcome) + '；' + task.review.id + '；' + task.review.reviewer + '（未独立验真）')
            : para('没有当前来源修订的复核记录。')),
        para('前置：' + (task.dependencies.join('、') || '无')) + para('范围外前置：' + (task.excludedDependencies.join('、') || '无'))
          + para('共 ' + task.blockers.length + ' 个阻塞项')
          + list(task.blockers.map((row, index) => taskIssueIds.get(task.id)[index] + '：' + row.label), '没有输入登记阻塞；尚不表示专业任务已执行'),
      ])) + '</section>');
  }
  append(section('basis', '六、设计依据适用性与已建案例对标',
    para('依据的版本、地区和适用性均按原记录呈现。已确认适用不等于逐条规范校核已完成；案例比较不批准跨项目套用参数。')
    + table('设计依据登记', ['依据 / 版本 / 地区 / 日期', '适用专业与结论', '理由 / 来源 / 确认人'],
      dossier.standards.map(row => [para(row.title) + para('编号：' + display(row.code)) + para('版本：' + display(row.edition))
        + para('地区：' + display(row.region)) + para('施行日期：' + display(row.effectiveDate)),
      para(scopeText(row.disciplineIds)) + statusText(row.applicability), para(row.rationale) + sourceHTML(row) + para('确认人：' + display(row.confirmedBy))]))
    + (dossier.standards.some(row=>row.history?.length)?table('依据修订与影响',
      ['变更 / 原依据', '原适用性与来源', '受影响范围与变更前同版复核'],
      dossier.standards.flatMap(row=>(row.history??[]).map(entry=>{
        const old=entry.basis;
        return [para(row.id+' · r'+entry.throughRevision+' → r'+(entry.throughRevision+1))+
          para([old.title,old.code,old.edition,old.region,old.effectiveDate].filter(Boolean).join(' · ')),
        para(scopeText(old.disciplineIds))+statusText(old.applicability)+para(old.rationale)+para(old.confirmedBy)+sourceHTML(old),
        para('变更涉及专业：'+scopeText(entry.disciplineIds))+para('直接任务：'+entry.taskIds.join('、'))+
          para('下游待核对任务：'+(entry.dependentTaskIds.join('、')||'无'))+
          para('变更前同版关联复核：'+(entry.reviewIds.join('、')||'无'))];
      }))) :'')
    + pairs('案例比较维度的覆盖情况', [['状态', label(readiness.referenceCoverage.status)],
      ['所需维度', readiness.referenceCoverage.requiredAspects.map(id => aspectNames.get(id)).join('、')],
      ['已记录覆盖', readiness.referenceCoverage.coveredAspects.map(id => aspectNames.get(id)).join('、')],
      ['仍缺维度', readiness.referenceCoverage.missingAspects.map(id => aspectNames.get(id)).join('、')],
      ['案例工程参数迁移已获批准', false]])));
  for (const reference of readiness.references) {
    append('<article class="record">' + heading(3, reference.title + '（' + reference.id + '）')
      + pairs('案例来源与适用性', [['建成依据状态', label(reference.builtStatus)], ['建成依据原文', reference.completionEvidence],
        ['适用专业', scopeText(reference.disciplineIds)], ['适用性', label(reference.applicability)], ['适用理由', reference.rationale],
        ['资料可信程度（录入者判断）', label(reference.confidence)], ['可信程度理由', reference.confidenceReason],
        ['来源', reference.source], ['来源文件', documentText(reference.documentIds)]])
      + table('八个比较维度', ['维度', '比较结论', '证据与来源'], PROJECT_REFERENCE_ASPECTS.map(aspect => {
        const comparison = reference.comparisons.find(row => row.aspect === aspect.id);
        return [cell(aspect.label), statusText(comparison?.match ?? 'unknown'),
          comparison ? para(comparison.evidence) + para(comparison.source) : cell(null)];
      })) + heading(4, '原记录缺口') + list(reference.gaps, '未登记缺口，不表示不存在缺口')
      + heading(4, '当前资料覆盖仍缺项') + list(reference.recordedGaps, '当前登记维度覆盖完整；真实性与工程适用性仍需核验') + '</article>');
  }
  append(section('calculations', '七、已保存计算：输入、方法、来源、结果与时效',
    para('以下数值来自保存的计算记录，报告生成过程没有重新调用计算器。来源修订、是否样例、工具版本和关联摘要分别列出；记录字段可以描述一次计算，但不构成签名执行证明。')
    + table('计算记录索引', ['编号 / 工具', '使用状态', '来源版本 / 项目绑定', '记录证据'],
      calculationStates.map(state => [para(state.id) + para(state.name), statusText(state.status),
        para(state.sourceRevision) + para(label(state.projectBinding)) + para(label(state.sourceStatus)), statusText(state.evidenceStatus)]))));
  const rowBudget = {rows: 0};
  for (let index = 0; index < calculations.length; index++) {
    const record = calculations[index], state = calculationStates[index], report = plain(record.report) ? record.report : {};
    const definition = catalog.get(report.calculatorId), knownDefinition = definition?.version === report.calculatorVersion ? definition : null;
    append('<article class="record">' + heading(3, '计算 ' + (index + 1) + '：' + state.name)
      + pairs('计算记录身份、版本和边界', [['记录编号', record.id], ['记录时间（UTC，原值）', record.createdAt],
        ['工具编号 / 版本', display(report.calculatorId) + ' / ' + display(report.calculatorVersion)],
        ['记录中的项目编号', record.projectId], ['项目绑定', label(state.projectBinding)], ['来源修订（原值）', record.sourceRevision],
        ['来源时效', label(state.sourceStatus)], ['教学样例标记（原值）', record.example],
        ['本报告使用状态', label(state.status)], ['记录状态（原值）', report.status],
        ['已在本报告重新执行', false], ['身份、输入及结果已独立验真', false],
        ['来源文件摘要登记匹配', state.documentBinding === 'registered-metadata' ? documentText(state.sourceDocumentIds)
          : state.documentBinding === 'not-recorded' ? '未记录文件摘要，按文字来源保留' : label(state.documentBinding)]])
      + heading(4, '输入依据') + raw(report.inputEvidence ?? null)
      + fieldsTable('完整输入及单位', report.input, knownDefinition, false, rowBudget)
      + heading(4, '公式或计算方法（保存记录）') + (textList(report.equations) ? list(report.equations) : raw(report.equations ?? null))
      + heading(4, '方法文献与来源（仅文本，不发起网络请求）') + raw(report.methodSources ?? null)
      + fieldsTable('完整结果及单位', report.results, knownDefinition, true, rowBudget)
      + para(knownDefinition ? '单位说明来自与记录版本一致的计算工具接口；结果数值未重新计算。' : '未知工具版本的字段单位不作推断，按原记录核对。')
      + heading(4, '适用范围') + para(report.scope)
      + heading(4, '计算假设') + (textList(report.assumptions) ? list(report.assumptions) : raw(report.assumptions ?? null))
      + heading(4, '未完成范围') + (textList(report.missing) ? list(report.missing) : raw(report.missing ?? null))
      + heading(4, '限制与警告') + (textList(report.limitations) ? list(report.limitations) : raw(report.limitations ?? null))
      + (textList(report.warnings) ? list(report.warnings, '未登记额外警告') : raw(report.warnings ?? null))
      + heading(4, '本报告识别的记录问题') + list(state.issues, '未发现记录结构问题；不表示执行真实性或工程适用性已核实'));
    const extraRecord = Object.fromEntries(Object.entries(record).filter(([key]) => !['id', 'projectId', 'sourceRevision', 'createdAt', 'example', 'report'].includes(key)));
    const extraReport = Object.fromEntries(Object.entries(report).filter(([key]) => !['format', 'schemaVersion', 'calculatorId', 'calculatorVersion', 'status',
      'input', 'inputEvidence', 'results', 'equations', 'methodSources', 'scope', 'assumptions', 'missing', 'limitations', 'warnings'].includes(key)));
    append(heading(4, '记录中的格式与附加声明（不作为本报告认证结论）')
      + raw({format: report.format ?? null, schemaVersion: report.schemaVersion ?? null, ...extraReport})
      + (Object.keys(extraRecord).length ? raw(extraRecord) : '')
      + (!plain(record.report) ? heading(4, '未能识别的原始 report 值') + raw(record.report ?? null) : '') + '</article>');
  }
  append(section('cad', '八、CAD 接收约定与原生 DWG 待验收工作',
    pairs('交付状态', [['CAD 是否在本次委托范围', cad.inScope], ['CAD 约定状态', label(cad.status)], ['与当前档案条件的关联', label(cad.sourceBinding)],
      ['原生 DWG 转换', '未由本报告执行，需配置并实际运行转换引擎'],
      ['指定 CAD 打开、编辑、回存、打印', '未由本报告执行，需保留真实接收验收记录']])
    + (cad.contract ? pairs('接收方约定原文', [['接收软件与版本', cad.contract.receiver], ['DWG 版本', cad.contract.dwgVersion],
      ['模型空间长度单位', cad.contract.drawingUnits], ['图层标准', cad.contract.layerStandard],
      ['字体与替代字体', cad.contract.fontStandard], ['图框与图号', cad.contract.titleBlock],
      ['布局、比例与打印要求', cad.contract.plotStandard], ['要求来源', cad.contract.source], ['确认人', cad.contract.confirmedBy]])
      : para(cad.issue) + raw(cad.supplied))
    + list(cad.missing.map(row => row.message), cad.status === 'invalid' ? 'CAD 约定无效，仍需核对' : 'CAD 约定字段已填写；文件转换和接收验收仍待执行')
    + para('资料清单、CAD 约定、DXF 文件或人工登记的通过结论，均不能替代本项目真实原生 DWG 转换与目标软件回读证据。')));
  append(section('reviews', '九、复核记录及来源版本时效',
    para('以下是录入者提交的证据与结论。按来源版本区分当前和历史；不认证复核人身份，不将历史通过记录移作当前通过。')
    + (readiness.reviewScenarios??[]).map(group=>table('联审场景 '+group.id,['任务','来源版本','复核范围','录入结论'],group.reviews.map(row=>[para(row.taskId),para('r'+row.sourceRevision+(row.current?' · 当前':' · 历史')),statusText(row.kind),statusText(row.outcome)]))).join('')
    + table('复核完整记录', ['任务 / 记录 / 类型', '来源版本与录入结论', '证据 / 备注 / 复核人'],
      readiness.reviews.map(row => [para(row.taskId) + para(row.id) + statusText(row.kind),
        para('来源修订：' + row.sourceRevision) + para(row.current ? '当前修订记录，未独立验真' : '历史记录，已过期') + statusText(row.outcome),
        list(row.evidence) + para('关联资料：' + documentText(row.documentIds))
        + (row.calculationRef?para('关联计算：'+row.calculationRef.id+' · 登记的 SHA-256：'+row.calculationRef.sha256+'。可在项目复核记录中重新核对摘要。'):'')
        + (row.pdfCitation ? para('PDF 页序 '+row.pdfCitation.page+' · '+documentText([row.pdfCitation.documentId])+(row.pdfCitation.region?' · 页内区域（左上右下 %）'+row.pdfCitation.region.join(', '):'')+(row.pdfCitation.annotationId?' · 批注 '+row.pdfCitation.annotationId:'')+' · 引文「'+row.pdfCitation.quote+'」') : '') + para(row.notes)
        + para(row.reviewer + ' · ' + row.reviewedAt)]))));
  append(section('unresolved', '十、未解决事项与后续工作清单',
    para('完全相同的缺项说明合并为一个编号，保留所有受影响任务。含义或处理要求不同的条目分别保留，不以总分或通过标签隐藏剩余工作。')
    + table('逐项未解决记录', ['编号 / 类型', '事项', '未解决内容 / 关联记录'],
      unresolved.map(row => [cell(row.id + ' / ' + row.kind), cell(row.title),
        para(row.message) + para([...(row.taskIds ?? []), row.reviewId, row.calculationId, row.sourceId].filter(Boolean).join(' · '))]))
    + '<div class="notice">本报告没有签发工程批准、专业审签或可施工结论。继续深化时应按本项目真实输入运行相应专业工具，并保留同源结果、责任人复核和接收证据。</div>'));
  append('<footer><p class="page-note">报告格式 tensorarchitect-project-review-summary / 1 · 项目 '
    + esc(dossier.id) + ' · 来源修订 ' + dossier.sourceRevision
    + '。可用浏览器“打印”保存为 A4 PDF；报告不含脚本、外部字体或远程资源。</p></footer></main></body></html>');
  summary.counts.htmlBytes = htmlBytes;
  return {html: parts.join(''), summary};
}
