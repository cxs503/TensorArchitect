/**
 * Explicit-capacitance sensible thermal networks, coupled bounded thermostat control,
 * and a provenance-preserving bridge to interval operational-energy accounting.
 * This is a reduced thermal model, not an EnergyPlus implementation or code certification.
 */
import {checkJSON, clone, plain, text, id, rows, finite, unique} from './production-data.js';
import {stableEngineeringHash} from './bim-engineering-math.js';
import {calculateOperationalEnergy, normalizeOperationalEnergyInput} from './operational-energy.js';

export const BUILDING_THERMAL_VERSION = '1.0.0';
const HOUR = 3600000, J_PER_KWH = 3600000;
const MAX_NODES = 64, MAX_ZONES = 32, MAX_STEPS = 20000;
const MAX_SUBSTEPS = 300000, MAX_WORK = 80000000;
const SOURCES = [
  {title: 'U.S. DOE EnergyPlus 26.2 Engineering Reference, 2.1 Basis for the Zone and Air System Integration', url: 'https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/2.1-basis-for-the-zone-and-air-system-integration.html', relevance: 'Physical zone sensible heat balance and capacitance. The reduced network and first-order implicit integration here are separately implemented; this is not EnergyPlus equivalence.'},
  {title: 'U.S. DOE EnergyPlus 26.2 Engineering Reference, 17.6 Ideal Loads Air System', url: 'https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/17.6-ideal-loads-air-system.html', relevance: 'Distinguish sensible service delivered to a zone from equipment energy, and report unmet conditions when capacity is limited. Full EnergyPlus air/latent systems are not implemented here.'},
  {title: 'SciPy official documentation, scipy.linalg.expm', url: 'https://docs.scipy.org/doc/scipy/reference/generated/scipy.linalg.expm.html', relevance: 'Independent reference solver used in validation of free-running coupled networks; not a runtime dependency.'},
];
const LIMITATIONS = [
  '本模块计算显式热容与热导网络的显热响应；房间、围护/内部蓄热节点和空气边界均由输入定义。热容、热阻与初温必须有来源，不能用缺省材料代替真实构造。',
  '每个输入时段内边界温度、得热、风量、热回收效率与控制设定均为常量；内部细分不会补回气象或日程的时段内变化。时序必须连续，缺失时段拒绝插值或补零。',
  '太阳得热为明示面积×入射辐照×有效得热系数×遮阳系数；不计算太阳位置、几何遮挡、玻璃角度特性或室内辐射分配。直接 absorbedSolarW 与太阳得热入口不得重复填报。',
  '通风/渗透按显式平衡换气量计算显热交换；热回收仅为显式效率的显热近似。不求解风压/热压气流、湿度、潜热、结露、蓄湿、舒适度或完整空调设备过程。',
  '控制器在每个隐式子步末满足双设点或显式容量边界；其温度未满足小时和度时为离散子步指标，未求精确越限事件时刻。步长减半只检查数值离散，不证明物理参数或模型适用性。',
  '初始状态直接使用输入；无自动预热、周期稳态或设计日推断。完整公历年时序只说明覆盖齐全，仍须验证气象、使用日程、围护构造和暖通系统。部分时段不年化。',
  '能源桥接只将本模块算出的实际显热服务映射到显式设备性能和购能/光伏/碳账本；容量不足时的未满足条件单列，不将它们算作已经提供的服务。不同热服务条件不能据较低用能宣称同等节能。',
  '不输出中国建筑节能规范、绿建等级、设备容量选型或施工图审查通过结论；工程适用条件和专业签审须独立核实。',
];
function fail(path, message, code = 'invalid_input') { throw Object.assign(new TypeError(path + '：' + message), {code, path}); }
function obj(v, keys, path) { return plain(v, keys, path); }
function num(v, path, lo = 0, hi = 1e15) { return finite(v, path, lo, hi); }
function positive(v, path, hi = 1e15) { const n = num(v, path, 0, hi); if (n === 0) fail(path, '必须大于零。'); return n; }
function integer(v, path, lo, hi) { const n = num(v, path, lo, hi); if (!Number.isInteger(n)) fail(path, '必须为整数。'); return n; }
function array(v, path, max, min = 0) { const a = rows(v, path, max); if (a.length < min) fail(path, '缺少必需条目。'); return a; }
function named(v, path) { return {id: id(v.id, path + '.id'), name: text(v.name, path + '.name', 240), source: text(v.source, path + '.source')}; }
function idsOnce(values, path) { unique(values.map(v => v.id), path); return values; }
function sum(values) { let s = 0, c = 0; for (const v of values) { const y = v - c, t = s + y; c = (t - s) - y; s = t; } return s; }
function utc(ms) { return new Date(ms).toISOString(); }
function instant(value, path) {
  if (typeof value !== 'string') fail(path, '必须为含时区的 ISO 时间戳。');
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.(\d{3}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!m) fail(path, '必须为 YYYY-MM-DDTHH:mm:ss[.sss]Z 或带 ±HH:mm 时区。');
  const [y, mon, day, h, min, sec, ms] = m.slice(1, 8).map(x => x === undefined ? 0 : Number(x));
  const zone = m[8], oh = zone === 'Z' ? 0 : Number(zone.slice(1, 3)), om = zone === 'Z' ? 0 : Number(zone.slice(4, 6));
  if (y < 1900 || y > 2200 || h > 23 || min > 59 || sec > 59 || oh > 14 || om > 59 || oh === 14 && om !== 0) fail(path, '日期、时刻或时区无效。');
  const local = Date.UTC(y, mon - 1, day, h, min, sec, ms), d = new Date(local);
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mon - 1 || d.getUTCDate() !== day) fail(path, '公历日期不存在。');
  const offset = (zone[0] === '-' ? -1 : 1) * (oh * 60 + om);
  return {ms: local - offset * 60000, year: y, offset, jan1: mon === 1 && day === 1 && h === 0 && min === 0 && sec === 0 && ms === 0};
}
function exactReferences(values, key, expected, path) {
  unique(values.map(v => v[key]), path);
  const found = new Set(values.map(v => v[key]));
  if (found.size !== expected.size || [...found].some(v => !expected.has(v))) fail(path, '必须且只能为每个已声明对象提供一次条件；零值也须显式提供。');
}
function control(v, path) {
  obj(v, ['setpointC', 'capacityW'], path);
  const setpointC = v.setpointC === null ? null : num(v.setpointC, path + '.setpointC', -100, 100);
  const capacityW = v.capacityW === null ? null : num(v.capacityW, path + '.capacityW', 0, 1e10);
  if (setpointC === null && capacityW !== 0) fail(path, '未启用控制时 setpointC=null 且 capacityW=0；无限容量必须明确填 null。');
  return {setpointC, capacityW};
}

export function normalizeBuildingThermalInput(raw) {
  checkJSON(raw);
  obj(raw, ['format', 'schemaVersion', 'id', 'name', 'basis', 'period', 'air', 'solver', 'nodes', 'boundaries', 'conductances', 'airflows', 'solarApertures', 'steps'], 'input');
  if (raw.format !== 'tensorarchitect-building-thermal' || raw.schemaVersion !== 1) fail('input.format', '仅支持 tensorarchitect-building-thermal schemaVersion=1。');
  const n = {format: raw.format, schemaVersion: 1, id: id(raw.id, 'input.id'), name: text(raw.name, 'input.name', 240)};
  obj(raw.basis, ['source', 'geometrySource', 'weatherSource', 'useProfileSource', 'envelopeSource', 'initialConditionsSource', 'sourceDocumentSHA256'], 'input.basis');
  n.basis = Object.fromEntries(['source', 'geometrySource', 'weatherSource', 'useProfileSource', 'envelopeSource', 'initialConditionsSource'].map(k => [k, text(raw.basis[k], 'input.basis.' + k)]));
  if (Object.hasOwn(raw.basis, 'sourceDocumentSHA256')) {
    if (typeof raw.basis.sourceDocumentSHA256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(raw.basis.sourceDocumentSHA256)) fail('input.basis.sourceDocumentSHA256', '须为 SHA-256 十六进制摘要。');
    n.basis.sourceDocumentSHA256 = raw.basis.sourceDocumentSHA256.toLowerCase();
  }
  obj(raw.period, ['start', 'end'], 'input.period');
  const a = instant(raw.period.start, 'input.period.start'), b = instant(raw.period.end, 'input.period.end');
  if (b.ms <= a.ms || b.ms - a.ms > 366 * 24 * HOUR) fail('input.period', '时段必须为正且不超过 366 天。');
  n.period = {...raw.period};
  obj(raw.air, ['densityKgM3', 'specificHeatJPerKgK', 'source'], 'input.air');
  n.air = {densityKgM3: positive(raw.air.densityKgM3, 'input.air.densityKgM3', 100), specificHeatJPerKgK: positive(raw.air.specificHeatJPerKgK, 'input.air.specificHeatJPerKgK', 100000), source: text(raw.air.source, 'input.air.source')};
  const s = obj(raw.solver, ['maximumStepSeconds', 'controlTemperatureToleranceC', 'controlPowerToleranceW', 'maxControlIterations', 'maxRefinements', 'temperatureToleranceC', 'energyAbsoluteToleranceKWh', 'energyRelativeTolerance'], 'input.solver');
  n.solver = {maximumStepSeconds: positive(s.maximumStepSeconds, 'input.solver.maximumStepSeconds', 86400), controlTemperatureToleranceC: positive(s.controlTemperatureToleranceC, 'input.solver.controlTemperatureToleranceC', 0.01), controlPowerToleranceW: positive(s.controlPowerToleranceW, 'input.solver.controlPowerToleranceW', 1), maxControlIterations: integer(s.maxControlIterations, 'input.solver.maxControlIterations', 1, 10000), maxRefinements: integer(s.maxRefinements, 'input.solver.maxRefinements', 1, 8), temperatureToleranceC: positive(s.temperatureToleranceC, 'input.solver.temperatureToleranceC', 1), energyAbsoluteToleranceKWh: positive(s.energyAbsoluteToleranceKWh, 'input.solver.energyAbsoluteToleranceKWh', 100), energyRelativeTolerance: positive(s.energyRelativeTolerance, 'input.solver.energyRelativeTolerance', 0.1)};
  n.nodes = idsOnce(array(raw.nodes, 'input.nodes', MAX_NODES, 1).map((v, i) => {
    const p = 'input.nodes.' + i; obj(v, ['id', 'name', 'kind', 'heatCapacityJPerK', 'initialTemperatureC', 'floorAreaM2', 'source'], p);
    if (!['zone', 'mass'].includes(v.kind)) fail(p + '.kind', '仅支持 zone 与 mass 热容节点。');
    const out = {...named(v, p), kind: v.kind, heatCapacityJPerK: positive(v.heatCapacityJPerK, p + '.heatCapacityJPerK'), initialTemperatureC: num(v.initialTemperatureC, p + '.initialTemperatureC', -100, 200)};
    if (v.kind === 'zone') out.floorAreaM2 = positive(v.floorAreaM2, p + '.floorAreaM2', 1e8);
    else if (Object.hasOwn(v, 'floorAreaM2')) fail(p + '.floorAreaM2', 'mass 节点不填建筑面积，防止重复计量。');
    return out;
  }), 'input.nodes');
  const nodeIds = new Set(n.nodes.map(v => v.id)), zoneIds = new Set(n.nodes.filter(v => v.kind === 'zone').map(v => v.id));
  if (!zoneIds.size || zoneIds.size > MAX_ZONES) fail('input.nodes', '须包含 1–' + MAX_ZONES + ' 个房间节点。');
  n.boundaries = idsOnce(array(raw.boundaries, 'input.boundaries', 64).map((v, i) => { const p = 'input.boundaries.' + i; obj(v, ['id', 'name', 'source'], p); return named(v, p); }), 'input.boundaries');
  const boundaryIds = new Set(n.boundaries.map(v => v.id));
  unique([...nodeIds, ...boundaryIds], '节点与边界 ID');
  n.conductances = idsOnce(array(raw.conductances, 'input.conductances', 2000).map((v, i) => {
    const p = 'input.conductances.' + i; obj(v, ['id', 'fromNodeId', 'toNodeId', 'boundaryId', 'conductanceWPerK', 'source'], p);
    const out = {id: id(v.id, p + '.id'), fromNodeId: id(v.fromNodeId, p + '.fromNodeId'), toNodeId: v.toNodeId === null ? null : id(v.toNodeId, p + '.toNodeId'), boundaryId: v.boundaryId === null ? null : id(v.boundaryId, p + '.boundaryId'), conductanceWPerK: positive(v.conductanceWPerK, p + '.conductanceWPerK', 1e10), source: text(v.source, p + '.source')};
    if (!nodeIds.has(out.fromNodeId) || (out.toNodeId !== null && !nodeIds.has(out.toNodeId)) || (out.boundaryId !== null && !boundaryIds.has(out.boundaryId))) fail(p, '引用了不存在的热容节点或温度边界。');
    if ((out.toNodeId === null) === (out.boundaryId === null) || out.toNodeId === out.fromNodeId) fail(p, '目标必须为另一节点或一个边界，且只能选择一项。');
    return out;
  }), 'input.conductances');
  n.airflows = idsOnce(array(raw.airflows, 'input.airflows', 256).map((v, i) => {
    const p = 'input.airflows.' + i; obj(v, ['id', 'zoneId', 'boundaryId', 'source'], p);
    const out = {id: id(v.id, p + '.id'), zoneId: id(v.zoneId, p + '.zoneId'), boundaryId: id(v.boundaryId, p + '.boundaryId'), source: text(v.source, p + '.source')};
    if (!zoneIds.has(out.zoneId) || !boundaryIds.has(out.boundaryId)) fail(p, '空气交换须引用房间节点与明示温度边界。');
    return out;
  }), 'input.airflows');
  n.solarApertures = idsOnce(array(raw.solarApertures, 'input.solarApertures', 256).map((v, i) => {
    const p = 'input.solarApertures.' + i; obj(v, ['id', 'receivingNodeId', 'areaM2', 'effectiveGainFactor', 'source'], p);
    const out = {id: id(v.id, p + '.id'), receivingNodeId: id(v.receivingNodeId, p + '.receivingNodeId'), areaM2: positive(v.areaM2, p + '.areaM2', 1e8), effectiveGainFactor: num(v.effectiveGainFactor, p + '.effectiveGainFactor', 0, 1), source: text(v.source, p + '.source')};
    if (!nodeIds.has(out.receivingNodeId)) fail(p + '.receivingNodeId', '接收太阳得热的节点不存在。');
    return out;
  }), 'input.solarApertures');
  const airflowIds = new Set(n.airflows.map(v => v.id)), apertureIds = new Set(n.solarApertures.map(v => v.id));
  let cursor = a.ms;
  n.steps = idsOnce(array(raw.steps, 'input.steps', MAX_STEPS, 1).map((v, i) => {
    const p = 'input.steps.' + i; obj(v, ['id', 'start', 'end', 'source', 'boundaryTemperatures', 'nodeGains', 'airflowConditions', 'solarConditions', 'zoneControls'], p);
    const start = instant(v.start, p + '.start'), end = instant(v.end, p + '.end');
    if (start.ms !== cursor || end.ms <= start.ms || end.ms > b.ms) fail(p, '时序须按先后无缝覆盖声明时段；缺口、重叠和倒序均拒绝。'); cursor = end.ms;
    const out = {id: id(v.id, p + '.id'), start: v.start, end: v.end, source: text(v.source, p + '.source')};
    out.boundaryTemperatures = array(v.boundaryTemperatures, p + '.boundaryTemperatures', 64).map((x, j) => { const q = p + '.boundaryTemperatures.' + j; obj(x, ['boundaryId', 'temperatureC'], q); return {boundaryId: id(x.boundaryId, q + '.boundaryId'), temperatureC: num(x.temperatureC, q + '.temperatureC', -100, 200)}; });
    exactReferences(out.boundaryTemperatures, 'boundaryId', boundaryIds, p + '.boundaryTemperatures');
    out.nodeGains = array(v.nodeGains, p + '.nodeGains', MAX_NODES).map((x, j) => { const q = p + '.nodeGains.' + j; obj(x, ['nodeId', 'internalSensibleW', 'absorbedSolarW', 'source'], q); return {nodeId: id(x.nodeId, q + '.nodeId'), internalSensibleW: num(x.internalSensibleW, q + '.internalSensibleW', -1e10, 1e10), absorbedSolarW: num(x.absorbedSolarW, q + '.absorbedSolarW', 0, 1e10), source: text(x.source, q + '.source')}; });
    exactReferences(out.nodeGains, 'nodeId', nodeIds, p + '.nodeGains');
    out.airflowConditions = array(v.airflowConditions, p + '.airflowConditions', 256).map((x, j) => { const q = p + '.airflowConditions.' + j; obj(x, ['airflowId', 'volumeFlowM3S', 'sensibleRecoveryEffectiveness', 'source'], q); return {airflowId: id(x.airflowId, q + '.airflowId'), volumeFlowM3S: num(x.volumeFlowM3S, q + '.volumeFlowM3S', 0, 1e5), sensibleRecoveryEffectiveness: num(x.sensibleRecoveryEffectiveness, q + '.sensibleRecoveryEffectiveness', 0, 1), source: text(x.source, q + '.source')}; });
    exactReferences(out.airflowConditions, 'airflowId', airflowIds, p + '.airflowConditions');
    out.solarConditions = array(v.solarConditions, p + '.solarConditions', 256).map((x, j) => { const q = p + '.solarConditions.' + j; obj(x, ['apertureId', 'incidentIrradianceWPerM2', 'shadingFactor', 'source'], q); return {apertureId: id(x.apertureId, q + '.apertureId'), incidentIrradianceWPerM2: num(x.incidentIrradianceWPerM2, q + '.incidentIrradianceWPerM2', 0, 5000), shadingFactor: num(x.shadingFactor, q + '.shadingFactor', 0, 1), source: text(x.source, q + '.source')}; });
    exactReferences(out.solarConditions, 'apertureId', apertureIds, p + '.solarConditions');
    out.zoneControls = array(v.zoneControls, p + '.zoneControls', MAX_ZONES).map((x, j) => { const q = p + '.zoneControls.' + j; obj(x, ['zoneId', 'heating', 'cooling', 'source'], q); const r = {zoneId: id(x.zoneId, q + '.zoneId'), heating: control(x.heating, q + '.heating'), cooling: control(x.cooling, q + '.cooling'), source: text(x.source, q + '.source')}; if (r.heating.setpointC !== null && r.cooling.setpointC !== null && r.heating.setpointC > r.cooling.setpointC) fail(q, '供暖设点不得高于制冷设点。'); return r; });
    exactReferences(out.zoneControls, 'zoneId', zoneIds, p + '.zoneControls');
    return out;
  }), 'input.steps');
  if (cursor !== b.ms) fail('input.steps', '时序没有覆盖声明时段末端。');
  if (n.nodes.length * n.steps.length > 120000 || zoneIds.size * n.steps.length > 60000) fail('input.steps', '节点×时段或房间×时段输出数量超过本地求解容量，请按有依据的分区/时期拆分模型。', 'model_capacity_exceeded');
  return n;
}

// Diagonal scaling keeps the Cholesky pivot test dimensionless. No matrix inversion.
function factorSPD(matrix) {
  const count = matrix.length, scale = matrix.map((row, i) => Math.sqrt(row[i])), L = Array.from({length: count}, () => new Float64Array(count));
  if (scale.some(x => !Number.isFinite(x) || x <= 0)) fail('solver.matrix', '热系统主对角无效。', 'ill_conditioned');
  for (let i = 0; i < count; i++) for (let j = 0; j <= i; j++) {
    let v = matrix[i][j] / scale[i] / scale[j];
    for (let k = 0; k < j; k++) v -= L[i][k] * L[j][k];
    if (i === j) { if (!Number.isFinite(v) || v <= 1e-14) fail('solver.matrix', '热系统尺度导致有效精度不足；请复核热容、热导与步长单位。', 'ill_conditioned'); L[i][j] = Math.sqrt(v); }
    else L[i][j] = v / L[j][j];
  }
  return rhs => {
    const y = new Float64Array(count), x = new Float64Array(count);
    for (let i = 0; i < count; i++) { let v = rhs[i] / scale[i]; for (let j = 0; j < i; j++) v -= L[i][j] * y[j]; y[i] = v / L[i][i]; }
    for (let i = count - 1; i >= 0; i--) { let v = y[i]; for (let j = i + 1; j < count; j++) v -= L[j][i] * x[j]; x[i] = v / L[i][i]; }
    for (let i = 0; i < count; i++) x[i] /= scale[i];
    if (x.some(v => !Number.isFinite(v))) fail('solver.solution', '出现非有限热响应。', 'non_finite_result');
    return x;
  };
}
function takeWork(budget, units, steps = 0) {
  budget.work += units; budget.substeps += steps;
  if (budget.work > MAX_WORK || budget.substeps > MAX_SUBSTEPS) fail('solver.budget', '累计数值工作量超过显式本地求解上限；保留已完成时段，不能把未计算时段算作已完成。', 'solver_budget_exceeded');
}
function compiledStep(input, step, dt, budget) {
  const nodes = input.nodes, count = nodes.length, index = new Map(nodes.map((n, i) => [n.id, i]));
  const boundary = new Map(step.boundaryTemperatures.map(x => [x.boundaryId, x.temperatureC]));
  const K = Array.from({length: count}, () => new Float64Array(count)), source = new Float64Array(count), gains = new Float64Array(count), boundaryEdges = [], internalEdges = [];
  for (const c of input.conductances) {
    const i = index.get(c.fromNodeId), g = c.conductanceWPerK;
    K[i][i] += g;
    if (c.toNodeId !== null) { const j = index.get(c.toNodeId); K[j][j] += g; K[i][j] -= g; K[j][i] -= g; internalEdges.push({i, j, g}); }
    else { const temperatureC = boundary.get(c.boundaryId); source[i] += g * temperatureC; boundaryEdges.push({i, g, temperatureC, kind: 'conduction'}); }
  }
  for (const g of step.nodeGains) gains[index.get(g.nodeId)] += g.internalSensibleW + g.absorbedSolarW;
  const apertures = new Map(input.solarApertures.map(x => [x.id, x]));
  let apertureSolarW = 0;
  for (const condition of step.solarConditions) { const s = apertures.get(condition.apertureId), watts = s.areaM2 * s.effectiveGainFactor * condition.incidentIrradianceWPerM2 * condition.shadingFactor; gains[index.get(s.receivingNodeId)] += watts; apertureSolarW += watts; }
  const airflows = new Map(input.airflows.map(x => [x.id, x]));
  for (const c of step.airflowConditions) {
    const f = airflows.get(c.airflowId), i = index.get(f.zoneId), g = c.volumeFlowM3S * input.air.densityKgM3 * input.air.specificHeatJPerKgK * (1 - c.sensibleRecoveryEffectiveness), temperatureC = boundary.get(f.boundaryId);
    K[i][i] += g; source[i] += g * temperatureC; boundaryEdges.push({i, g, temperatureC, kind: 'airflow'});
  }
  const A = K.map((row, i) => { const copy = Float64Array.from(row); copy[i] += nodes[i].heatCapacityJPerK / dt; return copy; });
  takeWork(budget, count ** 3 / 3 + count ** 2 * input.nodes.filter(n => n.kind === 'zone').length);
  const solve = factorSPD(A), zones = nodes.map((n, i) => ({...n, i})).filter(n => n.kind === 'zone'), controls = new Map(step.zoneControls.map(c => [c.zoneId, c]));
  const response = zones.map(z => { const rhs = new Float64Array(count); rhs[z.i] = 1; return solve(rhs); });
  const responseZone = zones.map(a => Float64Array.from(zones.map((b, j) => response[j][a.i])));
  return {solve, A, source, gains, boundaryEdges, internalEdges, zones, controls, response, responseZone, apertureSolarW};
}
function optimalControl(uncontrolledTemperature, response, control) {
  if (control.heating.setpointC !== null && uncontrolledTemperature < control.heating.setpointC) return Math.min(control.heating.capacityW ?? Infinity, (control.heating.setpointC - uncontrolledTemperature) / response);
  if (control.cooling.setpointC !== null && uncontrolledTemperature > control.cooling.setpointC) return -Math.min(control.cooling.capacityW ?? Infinity, (uncontrolledTemperature - control.cooling.setpointC) / response);
  return 0;
}
function boundedThermostats(c, free, previousQ, solver, budget) {
  // Convex dual coordinate minimization. Each coordinate solves the exact scalar
  // deadband/capacity law; the SPD temperature response couples all zones.
  const count = c.zones.length, q = Float64Array.from(previousQ);
  const controls = c.zones.map(z => c.controls.get(z.id));
  for (let i = 0; i < count; i++) q[i] = Math.min(controls[i].heating.capacityW ?? Infinity, Math.max(-(controls[i].cooling.capacityW ?? Infinity), q[i]));
  let residualW = Infinity, residualC = Infinity, iterations = 0;
  for (; iterations < solver.maxControlIterations; iterations++) {
    takeWork(budget, count * count * 2);
    for (let i = 0; i < count; i++) {
      let withoutOwn = free[c.zones[i].i];
      for (let j = 0; j < count; j++) if (j !== i) withoutOwn += c.responseZone[i][j] * q[j];
      q[i] = optimalControl(withoutOwn, c.responseZone[i][i], controls[i]);
    }
    residualW = 0; residualC = 0;
    for (let i = 0; i < count; i++) {
      let withoutOwn = free[c.zones[i].i];
      for (let j = 0; j < count; j++) if (j !== i) withoutOwn += c.responseZone[i][j] * q[j];
      const difference = Math.abs(q[i] - optimalControl(withoutOwn, c.responseZone[i][i], controls[i]));
      residualW = Math.max(residualW, difference); residualC = Math.max(residualC, difference * c.responseZone[i][i]);
    }
    if (residualW <= solver.controlPowerToleranceW && residualC <= solver.controlTemperatureToleranceC) break;
  }
  const temperature = Float64Array.from(free);
  for (let j = 0; j < count; j++) for (let i = 0; i < temperature.length; i++) temperature[i] += c.response[j][i] * q[j];
  return {q, temperature, iterations: Math.min(iterations + 1, solver.maxControlIterations), residualW, residualC, converged: residualW <= solver.controlPowerToleranceW && residualC <= solver.controlTemperatureToleranceC};
}
function emptyZoneTotals(id) { return {zoneId: id, deliveredHeatingKWh: 0, deliveredCoolingKWh: 0, peakHeatingW: 0, peakCoolingW: 0, heatingUnmetHours: 0, coolingUnmetHours: 0, heatingUnmetDegreeHours: 0, coolingUnmetDegreeHours: 0, minimumTemperatureC: Infinity, maximumTemperatureC: -Infinity}; }

function simulateAtStep(input, maximumStepSeconds, budget) {
  const nodes = input.nodes, zoneNodes = nodes.filter(n => n.kind === 'zone'), zoneTotals = zoneNodes.map(n => emptyZoneTotals(n.id));
  let temperature = Float64Array.from(nodes.map(n => n.initialTemperatureC)), previousQ = new Float64Array(zoneNodes.length), maximumControlIterations = 0, maxControlResidualW = 0, maxControlResidualC = 0;
  let maxBalanceResidualJ = 0, maxBalanceRelativeResidual = 0, heatingJ = 0, coolingJ = 0, gainJ = 0, conductionJ = 0, airflowJ = 0, peakHeatingW = 0, peakCoolingW = 0, completedSubsteps = 0;
  const completedSteps = [];
  let failed = null, partial = null;
  for (const step of input.steps) {
    const startMs = instant(step.start, 'step.start').ms, duration = (instant(step.end, 'step.end').ms - startMs) / 1000;
    const substepCount = Math.ceil(duration / maximumStepSeconds), dt = duration / substepCount, hours = duration / 3600;
    const initial = Float64Array.from(temperature), zTotals = zoneNodes.map(n => emptyZoneTotals(n.id));
    let intervalHeatJ = 0, intervalCoolJ = 0, intervalGainsJ = 0, intervalConductionJ = 0, intervalAirflowJ = 0, intervalPeakHeatingW = 0, intervalPeakCoolingW = 0;
    try {
      if (!Number.isSafeInteger(substepCount) || substepCount > MAX_SUBSTEPS) fail('solver.substeps', '子步数量超过本地求解容量。', 'solver_budget_exceeded');
      const c = compiledStep(input, step, dt, budget);
      for (let sub = 0; sub < substepCount; sub++) {
        takeWork(budget, nodes.length ** 2, 1);
        const rhs = Float64Array.from(nodes.map((n, i) => n.heatCapacityJPerK / dt * temperature[i] + c.source[i] + c.gains[i]));
        const controlled = boundedThermostats(c, c.solve(rhs), previousQ, input.solver, budget);
        maximumControlIterations = Math.max(maximumControlIterations, controlled.iterations); maxControlResidualW = Math.max(maxControlResidualW, controlled.residualW); maxControlResidualC = Math.max(maxControlResidualC, controlled.residualC);
        const next = controlled.temperature;
        partial = {stepId: step.id, completedSubstepsInInterval: sub, attemptedEnd: utc(startMs + (sub + 1) * dt * 1000), nodeTemperaturesC: [...next], heatingCoolingW: [...controlled.q], controlResidualW: controlled.residualW, controlResidualC: controlled.residualC};
        if (!controlled.converged) fail('solver.control', '耦合温控迭代未达到明示容差；本次状态仅供诊断，不计作已完成时段。', 'control_not_converged');
        if (next.some(v => !Number.isFinite(v) || v < -273.15 || v > 10000)) fail('solver.temperature', '热响应超出有效数值/物理范围，请复核单位、热容和负荷。', 'invalid_temperature_response');
        const storedJ = sum(nodes.map((n, i) => n.heatCapacityJPerK * (next[i] - temperature[i])));
        const gainsJ = sum(c.gains) * dt, boundaryConductionJ = sum(c.boundaryEdges.filter(x => x.kind === 'conduction').map(e => e.g * (e.temperatureC - next[e.i]))) * dt;
        const boundaryAirflowJ = sum(c.boundaryEdges.filter(x => x.kind === 'airflow').map(e => e.g * (e.temperatureC - next[e.i]))) * dt;
        const heatW = sum([...controlled.q].map(v => Math.max(0, v))), coolW = sum([...controlled.q].map(v => Math.max(0, -v)));
        const residualJ = storedJ - gainsJ - boundaryConductionJ - boundaryAirflowJ - (heatW - coolW) * dt;
        const relativeResidual = Math.abs(residualJ) / Math.max(1, sum(nodes.map((n, i) => Math.abs(n.heatCapacityJPerK * (next[i] - temperature[i])))), Math.abs(gainsJ) + Math.abs(boundaryConductionJ) + Math.abs(boundaryAirflowJ) + (heatW + coolW) * dt);
        partial.balanceResidualJ = residualJ; partial.balanceRelativeResidual = relativeResidual;
        maxBalanceResidualJ = Math.max(maxBalanceResidualJ, Math.abs(residualJ)); maxBalanceRelativeResidual = Math.max(maxBalanceRelativeResidual, relativeResidual);
        if (Math.abs(residualJ) > 1e-5 && relativeResidual > 1e-7) fail('solver.balance', '子步能量残差超过数值精度限值；不能当作已收敛结果。', 'energy_balance_failed');
        intervalHeatJ += heatW * dt; intervalCoolJ += coolW * dt; intervalGainsJ += gainsJ; intervalConductionJ += boundaryConductionJ; intervalAirflowJ += boundaryAirflowJ;
        intervalPeakHeatingW = Math.max(intervalPeakHeatingW, heatW); intervalPeakCoolingW = Math.max(intervalPeakCoolingW, coolW);
        for (let j = 0; j < c.zones.length; j++) {
          const z = c.zones[j], control = c.controls.get(z.id), power = controlled.q[j], row = zTotals[j], t = next[z.i], dh = dt / 3600;
          row.deliveredHeatingKWh += Math.max(0, power) * dt / J_PER_KWH; row.deliveredCoolingKWh += Math.max(0, -power) * dt / J_PER_KWH;
          row.peakHeatingW = Math.max(row.peakHeatingW, power); row.peakCoolingW = Math.max(row.peakCoolingW, -power);
          row.minimumTemperatureC = Math.min(row.minimumTemperatureC, t); row.maximumTemperatureC = Math.max(row.maximumTemperatureC, t);
          const heatDeficit = control.heating.setpointC === null ? 0 : Math.max(0, control.heating.setpointC - t), coolDeficit = control.cooling.setpointC === null ? 0 : Math.max(0, t - control.cooling.setpointC);
          if (heatDeficit > input.solver.controlTemperatureToleranceC) { row.heatingUnmetHours += dh; row.heatingUnmetDegreeHours += heatDeficit * dh; }
          if (coolDeficit > input.solver.controlTemperatureToleranceC) { row.coolingUnmetHours += dh; row.coolingUnmetDegreeHours += coolDeficit * dh; }
        }
        temperature = next; previousQ = controlled.q; completedSubsteps++;
        partial = {...partial, completedSubstepsInInterval: sub + 1, completedSubstepHeatingKWh: intervalHeatJ / J_PER_KWH, completedSubstepCoolingKWh: intervalCoolJ / J_PER_KWH};
      }
      heatingJ += intervalHeatJ; coolingJ += intervalCoolJ; gainJ += intervalGainsJ; conductionJ += intervalConductionJ; airflowJ += intervalAirflowJ;
      peakHeatingW = Math.max(peakHeatingW, intervalPeakHeatingW); peakCoolingW = Math.max(peakCoolingW, intervalPeakCoolingW);
      for (let j = 0; j < zoneTotals.length; j++) for (const key of Object.keys(zTotals[j]).filter(k => k !== 'zoneId')) {
        if (key.startsWith('peak') || key === 'maximumTemperatureC') zoneTotals[j][key] = Math.max(zoneTotals[j][key], zTotals[j][key]);
        else if (key === 'minimumTemperatureC') zoneTotals[j][key] = Math.min(zoneTotals[j][key], zTotals[j][key]);
        else zoneTotals[j][key] += zTotals[j][key];
      }
      completedSteps.push({id: step.id, start: step.start, end: step.end, hours, substepCount, substepSeconds: dt, nodeTemperaturesC: [...temperature], deliveredHeatingKWh: intervalHeatJ / J_PER_KWH, deliveredCoolingKWh: intervalCoolJ / J_PER_KWH, meanHeatingKW: intervalHeatJ / J_PER_KWH / hours, meanCoolingKW: intervalCoolJ / J_PER_KWH / hours, storedChangeKWh: sum(nodes.map((n, i) => n.heatCapacityJPerK * (temperature[i] - initial[i]))) / J_PER_KWH, gainsKWh: intervalGainsJ / J_PER_KWH, boundaryConductionKWh: intervalConductionJ / J_PER_KWH, airflowKWh: intervalAirflowJ / J_PER_KWH, zones: zTotals});
      partial = null;
    } catch (error) {
      if (!['ill_conditioned', 'non_finite_result', 'solver_budget_exceeded', 'control_not_converged', 'invalid_temperature_response', 'energy_balance_failed'].includes(error.code)) throw error;
      failed = {code: error.code, message: error.message, stepId: step.id, completedIntervalCount: completedSteps.length, partialInterval: partial}; break;
    }
  }
  const completedFinal = completedSteps.length ? completedSteps.at(-1).nodeTemperaturesC : nodes.map(n => n.initialTemperatureC);
  const storedChangeJ = sum(nodes.map((n, i) => n.heatCapacityJPerK * (completedFinal[i] - n.initialTemperatureC)));
  for (const z of zoneTotals) { if (z.minimumTemperatureC === Infinity) z.minimumTemperatureC = null; if (z.maximumTemperatureC === -Infinity) z.maximumTemperatureC = null; }
  return {complete: failed === null, failure: failed, maximumStepSeconds, completedSubsteps, completedIntervalCount: completedSteps.length, completedThrough: completedSteps.at(-1)?.end ?? input.period.start, nodeOrder: nodes.map(n => n.id), finalNodeTemperaturesC: [...completedFinal], steps: completedSteps, zones: zoneTotals,
    totals: {deliveredHeatingKWh: heatingJ / J_PER_KWH, deliveredCoolingKWh: coolingJ / J_PER_KWH, gainsKWh: gainJ / J_PER_KWH, boundaryConductionKWh: conductionJ / J_PER_KWH, airflowKWh: airflowJ / J_PER_KWH, storedChangeKWh: storedChangeJ / J_PER_KWH, balanceResidualKWh: (storedChangeJ - gainJ - conductionJ - airflowJ - heatingJ + coolingJ) / J_PER_KWH, peakSimultaneousHeatingW: peakHeatingW, peakSimultaneousCoolingW: peakCoolingW},
    numerical: {maximumControlIterations, maxControlResidualW, maxControlResidualC, maxSubstepBalanceResidualJ: maxBalanceResidualJ, maxSubstepBalanceRelativeResidual: maxBalanceRelativeResidual}};
}
function refinementDifference(previous, next, solver) {
  let maximumEndTemperatureDifferenceC = 0, maximumIntervalEnergyDifferenceKWh = 0, maximumIntervalRelativeEnergyDifference = 0, maximumIntervalToleranceRatio = 0, maximumZoneEnergyDifferenceKWh = 0, maximumZoneToleranceRatio = 0;
  for (let i = 0; i < next.steps.length; i++) {
    for (let j = 0; j < next.steps[i].nodeTemperaturesC.length; j++) maximumEndTemperatureDifferenceC = Math.max(maximumEndTemperatureDifferenceC, Math.abs(next.steps[i].nodeTemperaturesC[j] - previous.steps[i].nodeTemperaturesC[j]));
    for (const key of ['deliveredHeatingKWh', 'deliveredCoolingKWh']) {
      const a = previous.steps[i][key], b = next.steps[i][key], difference = Math.abs(a - b), scale = Math.max(Math.abs(a), Math.abs(b));
      maximumIntervalEnergyDifferenceKWh = Math.max(maximumIntervalEnergyDifferenceKWh, difference);
      maximumIntervalRelativeEnergyDifference = Math.max(maximumIntervalRelativeEnergyDifference, scale > 0 ? difference / scale : 0);
      maximumIntervalToleranceRatio = Math.max(maximumIntervalToleranceRatio, difference / (solver.energyAbsoluteToleranceKWh + solver.energyRelativeTolerance * scale));
      // Per-zone comparison prevents opposite zone errors from cancelling in a building total.
      for (let j = 0; j < next.steps[i].zones.length; j++) { const p = previous.steps[i].zones[j][key], q = next.steps[i].zones[j][key], delta = Math.abs(q - p); maximumZoneEnergyDifferenceKWh = Math.max(maximumZoneEnergyDifferenceKWh, delta); maximumZoneToleranceRatio = Math.max(maximumZoneToleranceRatio, delta / (solver.energyAbsoluteToleranceKWh + solver.energyRelativeTolerance * Math.max(Math.abs(p), Math.abs(q)))); }
    }
  }
  const totals = ['deliveredHeatingKWh', 'deliveredCoolingKWh'].map(key => { const a = previous.totals[key], b = next.totals[key], differenceKWh = Math.abs(a - b), allowedDifferenceKWh = solver.energyAbsoluteToleranceKWh + solver.energyRelativeTolerance * Math.max(Math.abs(a), Math.abs(b)); return {metric: key, previousKWh: a, refinedKWh: b, differenceKWh, allowedDifferenceKWh, withinTolerance: differenceKWh <= allowedDifferenceKWh}; });
  return {previousMaximumStepSeconds: previous.maximumStepSeconds, refinedMaximumStepSeconds: next.maximumStepSeconds, maximumEndTemperatureDifferenceC, maximumIntervalEnergyDifferenceKWh, maximumIntervalRelativeEnergyDifference, maximumIntervalToleranceRatio, maximumZoneEnergyDifferenceKWh, maximumZoneToleranceRatio, totals, converged: maximumEndTemperatureDifferenceC <= solver.temperatureToleranceC && maximumIntervalToleranceRatio <= 1 && maximumZoneToleranceRatio <= 1 && totals.every(r => r.withinTolerance)};
}

export function simulateBuildingThermal(raw) {
  const input = normalizeBuildingThermalInput(raw), budget = {work: 0, substeps: 0}, comparisons = [];
  let result = simulateAtStep(input, input.solver.maximumStepSeconds, budget), previous = result, converged = false;
  const passes = [{maximumStepSeconds: result.maximumStepSeconds, complete: result.complete, completedSubsteps: result.completedSubsteps, totals: clone(result.totals), failure: clone(result.failure)}];
  for (let level = 1; result.complete && level <= input.solver.maxRefinements; level++) {
    const next = simulateAtStep(input, input.solver.maximumStepSeconds / 2 ** level, budget);
    passes.push({maximumStepSeconds: next.maximumStepSeconds, complete: next.complete, completedSubsteps: next.completedSubsteps, totals: clone(next.totals), failure: clone(next.failure)});
    result = next;
    if (!next.complete) break;
    const comparison = refinementDifference(previous, next, input.solver); comparisons.push(comparison);
    if (comparison.converged) { converged = true; break; }
    previous = next;
  }
  const a = instant(input.period.start, 'period.start'), b = instant(input.period.end, 'period.end'), calendarYear = a.jan1 && b.jan1 && b.year === a.year + 1 && a.offset === b.offset ? a.year : null;
  const coveredHours = sum(result.steps.map(s => s.hours)), declaredHours = (b.ms - a.ms) / HOUR;
  const warnings = [];
  if (calendarYear === null) warnings.push({id: 'partial-calendar-period', severity: 'warning', message: '本次为实际声明时段的热响应，未年化。'});
  if (!input.airflows.length) warnings.push({id: 'no-air-exchange', severity: 'warning', message: '输入明确未建通风/渗透换热通路；真实项目应核对是否遗漏。'});
  if (result.zones.some(z => z.heatingUnmetHours > 0 || z.coolingUnmetHours > 0)) warnings.push({id: 'capacity-unmet', severity: 'warning', message: '存在容量不足或零容量导致的设点未满足时段；能源结果只计已提供的显热服务。'});
  if (!converged) warnings.push({id: result.failure?.code ?? 'step-refinement-not-converged', severity: 'error', message: result.failure?.message ?? '在明示细分次数内未通过步长减半比较，保留已计算值和差异；须调整步长/模型后再用于能源桥接。'});
  const output = {format: 'tensorarchitect-building-thermal-result', schemaVersion: 1, version: BUILDING_THERMAL_VERSION, status: converged ? 'calculated' : 'failed', scope: 'explicit-rc-network-sensible-transient-with-bounded-thermostats', input,
    inputHash: stableEngineeringHash(input), inputHashKind: 'fnv1a64-change-fingerprint-not-authentication', nodeOrder: result.nodeOrder, sourceEvidenceVerified: false, engineeringApproved: false, regulatoryComplianceChecked: false, readyForConstruction: false,
    coverage: {periodStatus: calendarYear !== null && result.complete ? 'annual' : 'partial-period', calendarYear, declaredHours, simulatedHours: coveredHours, completeDeclaredPeriod: result.complete, fractionOfDeclaredPeriod: coveredHours / declaredHours, annualized: false, completedThrough: result.completedThrough, missingOrUncomputedHours: declaredHours - coveredHours},
    results: {totals: result.totals, zones: result.zones, finalNodeTemperaturesC: result.finalNodeTemperaturesC, steps: result.steps},
    numerical: {method: 'backward-Euler; diagonally scaled Cholesky; coupled convex dual coordinate thermostat solution; step halving', converged, refinementChecks: ['all interval-end node temperatures', 'each zone interval heating/cooling energy', 'building interval heating/cooling energy', 'whole-period heating/cooling energy'], peakPowerConvergenceClaimed: false, exactSetpointCrossingTimesComputed: false, ...result.numerical, passes, comparisons, acceptedMaximumStepSeconds: converged ? result.maximumStepSeconds : null, lastMaximumStepSeconds: result.maximumStepSeconds, processedSubstepsAllPasses: budget.substeps, operationBudgetUsed: budget.work, operationBudgetLimit: MAX_WORK, substepBudgetLimit: MAX_SUBSTEPS, failure: result.failure},
    equations: ['C_i dT_i/dt = Σ_j G_ij(T_j−T_i) + Σ_b G_ib(T_b−T_i) + Q_internal,i + Q_solar,i + Q_HVAC,i', '(diag(C/Δt) + K) T_new = diag(C/Δt) T_old + f_boundary + Q_gains + Q_HVAC', 'G_air = ρ_air c_p Vdot (1−η_sensible); balanced sensible-only exchange', 'Q_solar = A I_incident f_gain f_shading + explicitly supplied absorbedSolarW', 'Q_HVAC>0 is heating and Q_HVAC<0 is cooling; deadband, disabled modes and finite capacities are explicit', 'E_delivered = Σ_substeps max(±Q_HVAC,0) Δt / 3.6e6; no netting between heating and cooling', 'Energy balance: ΔΣ(C_i T_i) = E_boundary + E_air + E_gains + E_heating − E_cooling'],
    sources: clone(SOURCES), limitations: clone(LIMITATIONS), issues: warnings};
  checkJSON(output, {maxBytes: 64 * 1024 * 1024, maxItems: 3000000}); return output;
}

export function buildThermalOperationalEnergyInput(thermalResult, accounting) {
  if (!thermalResult || thermalResult.format !== 'tensorarchitect-building-thermal-result' || !thermalResult.numerical?.converged || !thermalResult.coverage?.completeDeclaredPeriod) fail('thermalResult', '只有完整时序且通过数值收敛检查的热响应才能接入能源账本。', 'thermal_result_not_usable');
  // Recompute only through the public account tool. This helper maps a known in-memory
  // simulation result; it is not an authenticity assertion for caller-supplied result JSON.
  checkJSON(accounting);
  obj(accounting, ['id', 'name', 'basis', 'systems', 'steps'], 'accounting');
  const thermal = thermalResult.input, existing = new Map(thermalResult.results.steps.map(s => [s.id, s]));
  const steps = array(accounting.steps, 'accounting.steps', MAX_STEPS, 1).map((s, i) => {
    const p = 'accounting.steps.' + i;
    obj(s, ['thermalStepId', 'source', 'heatingPerformanceRatio', 'coolingPerformanceRatio', 'performanceSource', 'electricLoadsKW', 'pvGenerationKW', 'gridCarbonKgCO2ePerKWh', 'districtHeatCarbonKgCO2ePerKWh', 'carbonFactorSource'], p);
    const thermalStepId = id(s.thermalStepId, p + '.thermalStepId'), t = existing.get(thermalStepId);
    if (!t) fail(p + '.thermalStepId', '引用的热响应时段不存在。');
    return {id: t.id, start: t.start, end: t.end, source: text(s.source, p + '.source') + '；显热服务由热网络计算 ' + thermal.id + '/' + t.id + '，输入指纹 ' + thermalResult.inputHash + '。', heatingDemandKW: t.meanHeatingKW, coolingDemandKW: t.meanCoolingKW, heatingPerformanceRatio: s.heatingPerformanceRatio, coolingPerformanceRatio: s.coolingPerformanceRatio, performanceSource: s.performanceSource, electricLoadsKW: s.electricLoadsKW, pvGenerationKW: s.pvGenerationKW, gridCarbonKgCO2ePerKWh: s.gridCarbonKgCO2ePerKWh, districtHeatCarbonKgCO2ePerKWh: s.districtHeatCarbonKgCO2ePerKWh, carbonFactorSource: s.carbonFactorSource};
  });
  exactReferences(steps, 'id', new Set(existing.keys()), 'accounting.steps');
  const rowMap = new Map(steps.map(s => [s.id, s]));
  const out = {format: 'tensorarchitect-operational-energy', schemaVersion: 1, id: accounting.id, name: accounting.name, basis: accounting.basis,
    boundary: {floorAreaM2: sum(thermal.nodes.filter(n => n.kind === 'zone').map(n => n.floorAreaM2)), areaSource: thermal.basis.geometrySource, weatherKey: 'thermal-weather-' + stableEngineeringHash(thermal.steps.map(s => ({start: s.start, end: s.end, boundaryTemperatures: s.boundaryTemperatures, solarConditions: s.solarConditions}))), weatherSource: thermal.basis.weatherSource, useProfileKey: 'thermal-use-' + stableEngineeringHash(thermal.steps.map(s => ({nodeGains: s.nodeGains, airflowConditions: s.airflowConditions, zoneControls: s.zoneControls}))), useProfileSource: thermal.basis.useProfileSource, thermalServiceKey: 'sensible-rc-' + thermalResult.inputHash, thermalServiceSource: '实际求解的显热服务；热模型 ' + thermal.id + '；初温来源：' + thermal.basis.initialConditionsSource + '；容量未满足条件另列；无潜热。'},
    period: clone(thermal.period), systems: clone(accounting.systems), steps: thermalResult.results.steps.map(s => rowMap.get(s.id))};
  return normalizeOperationalEnergyInput(out);
}

function table(id, title, columns, rows) { return {id, title, columns: columns.map(([key, label, unit]) => ({key, label, ...(unit ? {unit} : {})})), rows}; }
function thermalTables(r) {
  const summary = [
    ...Object.entries(r.results.totals).map(([metric, value]) => ({metric, value, unit: metric.endsWith('W') ? 'W' : 'kWh'})),
    {metric: 'declaredHours', value: r.coverage.declaredHours, unit: 'h'},
    {metric: 'simulatedHours', value: r.coverage.simulatedHours, unit: 'h'},
    {metric: 'missingOrUncomputedHours', value: r.coverage.missingOrUncomputedHours, unit: 'h'},
    {metric: 'maximumSubstepBalanceResidual', value: r.numerical.maxSubstepBalanceResidualJ, unit: 'J'},
    {metric: 'maximumSubstepRelativeBalanceResidual', value: r.numerical.maxSubstepBalanceRelativeResidual, unit: '1'},
    {metric: 'maximumControlPowerResidual', value: r.numerical.maxControlResidualW, unit: 'W'},
    {metric: 'maximumControlTemperatureResidual', value: r.numerical.maxControlResidualC, unit: 'K'},
    {metric: 'acceptedMaximumStep', value: r.numerical.acceptedMaximumStepSeconds, unit: 's'},
    {metric: 'numericallyConverged', value: r.numerical.converged, unit: '1'},
  ];
  return [
    table('thermal-balance-summary', '报告时段显热汇总、同时峰值与数值残差', [['metric', '计算字段'], ['value', '结果'], ['unit', '单位']], summary),
    table('thermal-zone-service', '房间显热服务与设点未满足情况', [['zoneId', '房间'], ['deliveredHeatingKWh', '供暖', 'kWh'], ['deliveredCoolingKWh', '供冷', 'kWh'], ['peakHeatingW', '供暖子步峰值', 'W'], ['peakCoolingW', '供冷子步峰值', 'W'], ['minimumTemperatureC', '子步最低温度', '°C'], ['maximumTemperatureC', '子步最高温度', '°C'], ['heatingUnmetHours', '供暖未满足', 'h'], ['coolingUnmetHours', '供冷未满足', 'h'], ['heatingUnmetDegreeHours', '供暖不足度时', 'K·h'], ['coolingUnmetDegreeHours', '供冷不足度时', 'K·h']], r.results.zones),
    {...table('thermal-period-series', '建筑逐时段显热服务与能量收支', [['id', '时段'], ['start', '开始'], ['end', '结束'], ['hours', '时长', 'h'], ['substepCount', '子步数', '1'], ['substepSeconds', '子步长', 's'], ['deliveredHeatingKWh', '供暖', 'kWh'], ['deliveredCoolingKWh', '供冷', 'kWh'], ['meanHeatingKW', '平均供暖', 'kW'], ['meanCoolingKW', '平均供冷', 'kW'], ['storedChangeKWh', '蓄热变化', 'kWh'], ['gainsKWh', '得热', 'kWh'], ['boundaryConductionKWh', '边界导热', 'kWh'], ['airflowKWh', '空气换热', 'kWh']], r.results.steps.map(({zones, nodeTemperaturesC, ...s}) => s)), drawingPolicy: 'report-only', drawingReason: '逐时段原始计算时序完整保留在结果 JSON、计算书 HTML 与本表 CSV，并在 tables-index.json 记录；不逐小时生成 A3 表格。建筑时段汇总、同时峰值、数值残差、房间汇总与步长比较另表正常出图，避免年度明细超过出图页数界限。'},
    table('thermal-refinement', '实际步长减半检查', [['previousMaximumStepSeconds', '前次最大步长', 's'], ['refinedMaximumStepSeconds', '本次最大步长', 's'], ['maximumEndTemperatureDifferenceC', '时段末温度最大差', 'K'], ['maximumIntervalEnergyDifferenceKWh', '时段能量最大差', 'kWh'], ['maximumZoneEnergyDifferenceKWh', '房间时段能量最大差', 'kWh'], ['maximumIntervalToleranceRatio', '时段能量差/容限', '1'], ['maximumZoneToleranceRatio', '房间能量差/容限', '1'], ['converged', '数值收敛']], r.numerical.comparisons),
  ];
}
function thermalDiagram(input) {
  return {id: 'thermal-network', title: '显式热容、温度边界与换热连接', nodes: [...input.nodes.map(n => ({id: n.id, label: n.name + ' / C=' + n.heatCapacityJPerK + ' J/K'})), ...input.boundaries.map(b => ({id: b.id, label: b.name + ' / 温度边界'}))], edges: [...input.conductances.map(c => ({from: c.fromNodeId, to: c.toNodeId ?? c.boundaryId, label: c.conductanceWPerK + ' W/K'})), ...input.airflows.map(a => ({from: a.boundaryId, to: a.zoneId, label: '显式分时空气换热 ' + a.id}))]};
}

const thermalExample = {
  format: 'tensorarchitect-building-thermal', schemaVersion: 1, id: 'synthetic-two-zone-thermal', name: '合成双房间与围护蓄热演示（不是项目预测）',
  basis: {source: '合成模型用于热平衡、温控和步长收敛演示；非规范默认值。', geometrySource: '两个合成房间，面积各 50 m²。', weatherSource: '三小时显式合成温度和太阳辐照，不是真实天气。', useProfileSource: '逐时明确的合成热源、风量和双设点。', envelopeSource: '明示等效热导与热容，仅供数值演示。', initialConditionsSource: '合成初温 20 °C；未自动预热。'},
  period: {start: '2026-01-01T00:00:00+08:00', end: '2026-01-01T03:00:00+08:00'}, air: {densityKgM3: 1.2, specificHeatJPerKgK: 1000, source: '合成常数，供热平衡核对。'},
  solver: {maximumStepSeconds: 300, controlTemperatureToleranceC: 1e-8, controlPowerToleranceW: 1e-5, maxControlIterations: 1000, maxRefinements: 4, temperatureToleranceC: 0.02, energyAbsoluteToleranceKWh: 0.005, energyRelativeTolerance: 0.005},
  nodes: [{id: 'Z1', name: '合成房间 1', kind: 'zone', heatCapacityJPerK: 3600000, initialTemperatureC: 20, floorAreaM2: 50, source: '明示等效热容，非空气热容默认倍数。'}, {id: 'Z2', name: '合成房间 2', kind: 'zone', heatCapacityJPerK: 3600000, initialTemperatureC: 20, floorAreaM2: 50, source: '明示等效热容。'}, {id: 'M1', name: '合成围护蓄热', kind: 'mass', heatCapacityJPerK: 7200000, initialTemperatureC: 20, source: '单个等效热容；未代替真实层状围护构造。'}],
  boundaries: [{id: 'OUT', name: '合成室外温度', source: '每小时合成边界。'}],
  conductances: [{id: 'Z1-M1', fromNodeId: 'Z1', toNodeId: 'M1', boundaryId: null, conductanceWPerK: 100, source: '合成室内侧热导。'}, {id: 'M1-OUT', fromNodeId: 'M1', toNodeId: null, boundaryId: 'OUT', conductanceWPerK: 100, source: '合成室外侧热导。'}, {id: 'Z2-OUT', fromNodeId: 'Z2', toNodeId: null, boundaryId: 'OUT', conductanceWPerK: 50, source: '合成直接边界热导。'}, {id: 'Z1-Z2', fromNodeId: 'Z1', toNodeId: 'Z2', boundaryId: null, conductanceWPerK: 25, source: '合成房间间热导。'}],
  airflows: [{id: 'VENT1', zoneId: 'Z1', boundaryId: 'OUT', source: '明示平衡新风；无渗透通路。'}, {id: 'VENT2', zoneId: 'Z2', boundaryId: 'OUT', source: '明示平衡新风；无渗透通路。'}],
  solarApertures: [{id: 'WINDOW1', receivingNodeId: 'Z1', areaM2: 4, effectiveGainFactor: 0.5, source: '合成有效太阳得热系数，几何遮阳另在时段中明确。'}],
  steps: [0, 1, 2].map(i => ({id: 'hour-' + (i + 1), start: '2026-01-01T0' + i + ':00:00+08:00', end: '2026-01-01T0' + (i + 1) + ':00:00+08:00', source: '明确的合成一小时恒定边界，不作气象插值。', boundaryTemperatures: [{boundaryId: 'OUT', temperatureC: [0, 5, 10][i]}], nodeGains: [{nodeId: 'Z1', internalSensibleW: [200, 200, 400][i], absorbedSolarW: 0, source: '合成房间显热。'}, {nodeId: 'Z2', internalSensibleW: 100, absorbedSolarW: 0, source: '合成房间显热。'}, {nodeId: 'M1', internalSensibleW: 0, absorbedSolarW: 0, source: '显式无直接热源。'}], airflowConditions: [{airflowId: 'VENT1', volumeFlowM3S: 0.05, sensibleRecoveryEffectiveness: 0.6, source: '合成新风与显热回收。'}, {airflowId: 'VENT2', volumeFlowM3S: 0.05, sensibleRecoveryEffectiveness: 0, source: '合成无热回收的新风。'}], solarConditions: [{apertureId: 'WINDOW1', incidentIrradianceWPerM2: [0, 100, 200][i], shadingFactor: 0.8, source: '明示合成辐照，不是太阳位置计算。'}], zoneControls: ['Z1', 'Z2'].map(zoneId => ({zoneId, heating: {setpointC: 20, capacityW: 3000}, cooling: {setpointC: 26, capacityW: 3000}, source: '合成双设点及容量，非规范要求。'}))})),
};
const accountingExample = {id: 'synthetic-thermal-energy', name: '合成热负荷联动购能账本', basis: {source: '合成显热模型与明示设备性能、碳因子；不构成实际项目年能耗。'}, systems: {heating: {carrier: 'electricity', source: '显式合成 COP；辅助用电单列。'}, cooling: {carrier: 'electricity', source: '显式合成 COP。'}, photovoltaic: {maximumExportKW: 0, source: '合成示例无光伏发电。'}}, steps: thermalExample.steps.map(s => ({thermalStepId: s.id, source: '与热响应时段一一对应的能源边界。', heatingPerformanceRatio: 3, coolingPerformanceRatio: 3, performanceSource: '合成 COP=3；不是设备认证数据。', electricLoadsKW: {fans: 0.1, pumps: 0.05, lighting: 0.2, equipment: 0.1, other: 0}, pvGenerationKW: 0, gridCarbonKgCO2ePerKWh: 0.5, districtHeatCarbonKgCO2ePerKWh: 0, carbonFactorSource: '合成核对因子；非地区默认碳因子。'}))};
const INPUT_UNITS = {'air.densityKgM3': 'kg/m³', 'air.specificHeatJPerKgK': 'J/(kg·K)', 'nodes.*.heatCapacityJPerK': 'J/K', 'nodes.*.initialTemperatureC': '°C', 'nodes.*.floorAreaM2': 'm²', 'conductances.*.conductanceWPerK': 'W/K', 'solarApertures.*.areaM2': 'm²', 'solarApertures.*.effectiveGainFactor': '1', 'solver.maximumStepSeconds': 's', 'solver.temperatureToleranceC': 'K', 'solver.energyAbsoluteToleranceKWh': 'kWh', 'solver.energyRelativeTolerance': '1', 'steps.*.boundaryTemperatures.*.temperatureC': '°C', 'steps.*.nodeGains.*.internalSensibleW': 'W', 'steps.*.nodeGains.*.absorbedSolarW': 'W', 'steps.*.airflowConditions.*.volumeFlowM3S': 'm³/s', 'steps.*.airflowConditions.*.sensibleRecoveryEffectiveness': '1', 'steps.*.solarConditions.*.incidentIrradianceWPerM2': 'W/m²', 'steps.*.solarConditions.*.shadingFactor': '1', 'steps.*.zoneControls.*.heating.setpointC': '°C', 'steps.*.zoneControls.*.cooling.setpointC': '°C', 'steps.*.zoneControls.*.heating.capacityW': 'W', 'steps.*.zoneControls.*.cooling.capacityW': 'W'};
const THERMAL_OUTPUT_UNITS = {...Object.fromEntries(['deliveredHeatingKWh', 'deliveredCoolingKWh', 'gainsKWh', 'boundaryConductionKWh', 'airflowKWh', 'storedChangeKWh', 'balanceResidualKWh'].map(k => ['results.results.totals.' + k, 'kWh'])), 'results.results.totals.peakSimultaneousHeatingW': 'W', 'results.results.totals.peakSimultaneousCoolingW': 'W', 'results.results.finalNodeTemperaturesC.*': '°C', 'results.results.steps.*.meanHeatingKW': 'kW', 'results.results.steps.*.meanCoolingKW': 'kW', 'results.results.steps.*.nodeTemperaturesC.*': '°C', 'results.results.zones.*.heatingUnmetHours': 'h', 'results.results.zones.*.coolingUnmetHours': 'h', 'results.results.zones.*.heatingUnmetDegreeHours': 'K·h', 'results.results.zones.*.coolingUnmetDegreeHours': 'K·h'};
const DEFINITIONS = [
  {id: 'hvac.building-thermal.simulate', name: '多房间围护蓄热与动态显热负荷', discipline: 'hvac', description: '实际求解连续分时的热容/热导网络、太阳得热、平衡通风、有限容量双设点，并以步长减半检查数值收敛。', inputExample: thermalExample, inputPathUnits: INPUT_UNITS, outputUnits: THERMAL_OUTPUT_UNITS},
  {id: 'energy.building-thermal.account', name: '动态显热负荷联动能源与碳', discipline: 'energy', description: '先实际计算并检查显热响应，再将相同时段的服务功率映射至明示性能、购能、光伏和运营碳账本。', inputExample: {thermal: thermalExample, accounting: accountingExample}, inputPathUnits: {...Object.fromEntries(Object.entries(INPUT_UNITS).map(([k, v]) => ['thermal.' + k, v])), ...Object.fromEntries(['fans', 'pumps', 'lighting', 'equipment', 'other'].map(use => ['accounting.steps.*.electricLoadsKW.' + use, 'kW'])), 'accounting.steps.*.heatingPerformanceRatio': '1', 'accounting.steps.*.coolingPerformanceRatio': '1', 'accounting.steps.*.pvGenerationKW': 'kW', 'accounting.steps.*.gridCarbonKgCO2ePerKWh': 'kgCO2e/kWh', 'accounting.steps.*.districtHeatCarbonKgCO2ePerKWh': 'kgCO2e/kWh'}, outputUnits: {...Object.fromEntries(Object.entries(THERMAL_OUTPUT_UNITS).map(([k, v]) => [k.replace(/^results\./, 'results.thermal.'), v])), 'results.energy.results.totals.gridImportKWh': 'kWh', 'results.energy.results.totals.operationalKgCO2e': 'kgCO2e', 'results.energy.results.totals.deliveredHeatingKWh': 'kWh', 'results.energy.results.totals.deliveredCoolingKWh': 'kWh'}},
];
export function listBuildingThermalTools() { return clone(DEFINITIONS.map(d => ({...d, version: BUILDING_THERMAL_VERSION, inputUnits: {thermalCapacity: 'J/K', conductance: 'W/K', heat: 'W', energy: 'kWh', temperature: '°C'}, limitations: LIMITATIONS, sources: SOURCES}))); }
export function runBuildingThermalTool(toolId, input) {
  const descriptor = DEFINITIONS.find(d => d.id === toolId);
  if (!descriptor) fail('toolId', '未实现的建筑热响应工具。', 'unsupported_tool');
  checkJSON(input);
  let thermal, energy = null, energyInput = null;
  if (toolId === 'energy.building-thermal.account') { obj(input, ['thermal', 'accounting'], 'input'); thermal = simulateBuildingThermal(input.thermal); if (thermal.numerical.converged) { energyInput = buildThermalOperationalEnergyInput(thermal, input.accounting); energy = calculateOperationalEnergy(energyInput); } }
  else thermal = simulateBuildingThermal(input);
  const tables = thermalTables(thermal);
  if (energy) tables.push(table('thermal-operational-energy', '计算显热服务对应的能源账本', [['metric', '结果字段'], ['value', '数值'], ['unit', '单位']], Object.entries(energy.results.totals).map(([metric, value]) => ({metric, value, unit: metric.endsWith('KgCO2e') ? 'kgCO₂e' : 'kWh'}))));
  // Thermal input remains in thermal.input and derived accounting input in energy.input.
  // Avoid serializing duplicate annual input histories in a second top-level input field.
  const result = {format: 'tensorarchitect-building-thermal-tool-result', schemaVersion: 1, version: BUILDING_THERMAL_VERSION, toolId, discipline: descriptor.discipline, status: thermal.status, results: toolId === 'energy.building-thermal.account' ? {thermal, energy, accountingPerformed: energy !== null} : thermal, tables, diagrams: [thermalDiagram(thermal.input)], issues: clone(thermal.issues), sourceEvidenceVerified: false, engineeringApproved: false, regulatoryComplianceChecked: false, readyForConstruction: false, sources: clone(SOURCES), limitations: clone(LIMITATIONS)};
  checkJSON(result, {maxBytes: 64 * 1024 * 1024, maxItems: 5000000}); return result;
}
