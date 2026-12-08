/**
 * Explicit interval energy accounting, not a thermal-load simulator or code check.
 * Powers are interval means in kW; final energy is kWh. No guessed factors or annualization.
 */
import {stableEngineeringHash} from './bim-engineering-math.js';

export const OPERATIONAL_ENERGY_VERSION = '1.0.0';
export const MAX_OPERATIONAL_ENERGY_STEPS = 20000;
const HOUR_MS = 3600000;
const ELECTRIC_USES = Object.freeze(['fans', 'pumps', 'lighting', 'equipment', 'other']);
const SOURCES = Object.freeze([
  {title: 'EnergyPlus 26.2 Engineering Reference, 20.1 Whole-Facility Electric Service', url: 'https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/20.1-section-whole-facility-electric-service.html', relevance: 'Separate demand, purchased electricity and surplus electricity; integrate interval mean power over elapsed time.'},
  {title: 'GHG Protocol Scope 2 Guidance, sections 5.4 and 6.9', url: 'https://ghgprotocol.org/sites/default/files/standards/Scope%202%20Guidance_Final_Sept26.pdf', relevance: 'Use gross purchased electricity; report avoided emissions separately rather than deducting exported generation from an inventory.'},
]);
const LIMITATIONS = Object.freeze([
  '这是明示时段、负荷及性能输入的运行能耗账本；未计算建筑动态冷热负荷、湿度、设备容量或室内舒适性。',
  '每步功率为该时段平均值。光伏为扣除逆变和相关转换损耗后的交流母线可用功率；不含储能、燃料燃烧、热电联产、购冷或电网潮流。',
  '供暖/制冷功率是服务边界收到的热/冷需求，按本模块换算输入能源；fans/pumps/lighting/equipment/other只填独立电气输入，不能重复计入冷热机输入。',
  '光伏按同期自用优先、限额外送、剩余弃用计账。不跨时间步净额抵扣，不把外送电量折成负运行碳。',
  '碳结果只覆盖明示的购电和购热乘排放因子；不含材料隐含碳、制冷剂泄漏、全生命周期或完整组织范围核算，不构成GHG Protocol认证。',
  '完整公历年的连续时间覆盖只证明时序齐全，不证明负荷、气象、性能或碳因子有效，也不代表建筑全年动态能耗模拟完成。',
  '来源与确认人是记录，不是真实性认证；节能率、减碳率、平衡残差均不表示中国工程规范或绿建等级已通过。',
]);
const clone = value => structuredClone(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function error(path, message, code = 'invalid_input') { return Object.assign(new TypeError(path + '：' + message), {code, path}); }
function object(value, path, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw error(path, '必须为普通JSON对象。');
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw error(path + '.' + key, '未知字段或未支持的能源项。');
  return value;
}
function text(value, path, maximum = 2000) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw error(path, '须为不含控制字符的非空文本。');
  return value.trim();
}
function number(value, path, {minimum = 0, maximum = Infinity, strictlyPositive = false} = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || (strictlyPositive ? value <= minimum : value < minimum) || value > maximum) throw error(path, '须为支持范围内的有限数，不能使用数字字符串、空值或负数。');
  return Object.is(value, -0) ? 0 : value;
}
function id(value, path) {
  const out = text(value, path, 120);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(out) || ['constructor', 'prototype', '__proto__'].includes(out)) throw error(path, 'ID格式无效。');
  return out;
}
function choice(value, path, choices) { if (!choices.includes(value)) throw error(path, '须明确选择 ' + choices.join(' / ') + '。'); return value; }
function sum(values) {
  let result = 0, correction = 0;
  for (const value of values) { const y = value - correction, t = result + y; correction = (t - result) - y; result = t; }
  return result;
}
function finite(value, path = 'results') {
  if (typeof value === 'number' && !Number.isFinite(value)) throw error(path, '计算出现非有限值，请检查量级及单位。', 'non_finite_result');
  if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) finite(item, path + '.' + key);
}
/** Strict ISO timestamps, including civil-date validation that Date.parse alone omits. */
function instant(value, path) {
  if (typeof value !== 'string') throw error(path, '须为含秒和明确时区的ISO时间戳。');
  const match = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.(\d{3}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!match) throw error(path, '须为YYYY-MM-DDTHH:mm:ss[.sss]Z或带±HH:mm时区。');
  const [year, month, day, hour, minute, second, millisecond] = match.slice(1, 8).map(v => v === undefined ? 0 : Number(v));
  const zone = match[8];
  let offset = 0;
  if (zone !== 'Z') {
    const h = Number(zone.slice(1, 3)), m = Number(zone.slice(4, 6));
    if (h > 14 || m > 59 || h === 14 && m !== 0) throw error(path, '时区偏移无效。');
    offset = (zone[0] === '-' ? -1 : 1) * (h * 60 + m);
  }
  if (year < 1900 || year > 2200 || hour > 23 || minute > 59 || second > 59) throw error(path, '日期或时间超出支持范围。');
  const local = Date.UTC(year, month - 1, day, hour, minute, second, millisecond), check = new Date(local);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) throw error(path, '不存在的公历日期。');
  return {ms: local - offset * 60000, year, month, day, hour, minute, second, millisecond, offset, text: value};
}
function normalizeBasis(input) {
  const path = 'input.basis'; object(input, path, ['source', 'sourceDocumentHash', 'date', 'confirmedBy', 'note']);
  const out = {source: text(input.source, path + '.source')};
  for (const key of ['confirmedBy', 'note']) if (own(input, key)) out[key] = text(input[key], path + '.' + key);
  if (own(input, 'sourceDocumentHash')) {
    if (typeof input.sourceDocumentHash !== 'string' || !/^[a-fA-F0-9]{64}$/.test(input.sourceDocumentHash)) throw error(path + '.sourceDocumentHash', '须为SHA-256十六进制摘要。');
    out.sourceDocumentHash = input.sourceDocumentHash.toLowerCase();
  }
  if (own(input, 'date')) { text(input.date, path + '.date', 10); instant(input.date + 'T00:00:00Z', path + '.date'); out.date = input.date; }
  return out;
}
function performance(value, demand, carrier, path) {
  if (carrier === 'none') {
    if (demand !== 0 || value !== null) throw error(path, '未设系统时需求必须为0，性能比必须显式为null。');
    return null;
  }
  return number(value, path, {strictlyPositive: true, maximum: carrier === 'district-heat' ? 1 : 100});
}

export function normalizeOperationalEnergyInput(input) {
  object(input, 'input', ['format', 'schemaVersion', 'id', 'name', 'basis', 'boundary', 'period', 'systems', 'steps']);
  if (input.format !== 'tensorarchitect-operational-energy' || input.schemaVersion !== 1) throw error('input.format', '仅支持tensorarchitect-operational-energy schemaVersion=1。');
  const out = {format: input.format, schemaVersion: 1, id: id(input.id, 'input.id'), name: text(input.name, 'input.name', 240), basis: normalizeBasis(input.basis)};
  object(input.boundary, 'input.boundary', ['floorAreaM2', 'areaSource', 'weatherKey', 'weatherSource', 'useProfileKey', 'useProfileSource', 'thermalServiceKey', 'thermalServiceSource']);
  out.boundary = {floorAreaM2: number(input.boundary.floorAreaM2, 'input.boundary.floorAreaM2', {strictlyPositive: true})};
  for (const key of ['areaSource', 'weatherKey', 'weatherSource', 'useProfileKey', 'useProfileSource', 'thermalServiceKey', 'thermalServiceSource']) out.boundary[key] = text(input.boundary[key], 'input.boundary.' + key);
  object(input.period, 'input.period', ['start', 'end']);
  const start = instant(input.period.start, 'input.period.start'), end = instant(input.period.end, 'input.period.end');
  if (end.ms <= start.ms || end.ms - start.ms > 366 * 24 * HOUR_MS) throw error('input.period', '时段须为正，且不超过366天。');
  out.period = {start: start.text, end: end.text};
  object(input.systems, 'input.systems', ['heating', 'cooling', 'photovoltaic']);
  out.systems = {};
  for (const kind of ['heating', 'cooling']) {
    const system = input.systems[kind], path = 'input.systems.' + kind;
    object(system, path, ['carrier', 'source']);
    out.systems[kind] = {carrier: choice(system.carrier, path + '.carrier', kind === 'heating' ? ['electricity', 'district-heat', 'none'] : ['electricity', 'none']), source: text(system.source, path + '.source')};
  }
  object(input.systems.photovoltaic, 'input.systems.photovoltaic', ['maximumExportKW', 'source']);
  out.systems.photovoltaic = {maximumExportKW: number(input.systems.photovoltaic.maximumExportKW, 'input.systems.photovoltaic.maximumExportKW'), source: text(input.systems.photovoltaic.source, 'input.systems.photovoltaic.source')};
  if (!Array.isArray(input.steps) || !input.steps.length || input.steps.length > MAX_OPERATIONAL_ENERGY_STEPS) throw error('input.steps', '须提供1–' + MAX_OPERATIONAL_ENERGY_STEPS + '个明示时间步。');
  const ids = new Set(); let previousEnd = start.ms;
  out.steps = input.steps.map((step, index) => {
    const path = 'input.steps[' + index + ']';
    object(step, path, ['id', 'start', 'end', 'source', 'heatingDemandKW', 'coolingDemandKW', 'heatingPerformanceRatio', 'coolingPerformanceRatio', 'performanceSource', 'electricLoadsKW', 'pvGenerationKW', 'gridCarbonKgCO2ePerKWh', 'districtHeatCarbonKgCO2ePerKWh', 'carbonFactorSource']);
    const name = id(step.id, path + '.id'); if (ids.has(name)) throw error(path + '.id', '时间步ID重复。'); ids.add(name);
    const a = instant(step.start, path + '.start'), b = instant(step.end, path + '.end');
    if (b.ms <= a.ms || a.ms < start.ms || b.ms > end.ms) throw error(path, '时间步必须是声明时段内的正区间。');
    if (a.ms < previousEnd) throw error(path + '.start', '时间步重叠或未按时间顺序排列。'); previousEnd = b.ms;
    const result = {id: name, start: a.text, end: b.text, source: text(step.source, path + '.source'), heatingDemandKW: number(step.heatingDemandKW, path + '.heatingDemandKW'), coolingDemandKW: number(step.coolingDemandKW, path + '.coolingDemandKW')};
    result.heatingPerformanceRatio = performance(step.heatingPerformanceRatio, result.heatingDemandKW, out.systems.heating.carrier, path + '.heatingPerformanceRatio');
    result.coolingPerformanceRatio = performance(step.coolingPerformanceRatio, result.coolingDemandKW, out.systems.cooling.carrier, path + '.coolingPerformanceRatio');
    result.performanceSource = text(step.performanceSource, path + '.performanceSource');
    object(step.electricLoadsKW, path + '.electricLoadsKW', ELECTRIC_USES);
    result.electricLoadsKW = Object.fromEntries(ELECTRIC_USES.map(use => [use, number(step.electricLoadsKW[use], path + '.electricLoadsKW.' + use)]));
    for (const key of ['pvGenerationKW', 'gridCarbonKgCO2ePerKWh', 'districtHeatCarbonKgCO2ePerKWh']) result[key] = number(step[key], path + '.' + key);
    result.carbonFactorSource = text(step.carbonFactorSource, path + '.carbonFactorSource');
    return result;
  });
  return out;
}

function coverage(input) {
  const a = instant(input.period.start, 'period.start'), b = instant(input.period.end, 'period.end');
  const gaps = []; let cursor = a.ms;
  for (const step of input.steps) {
    const start = instant(step.start, 'step.start').ms, end = instant(step.end, 'step.end').ms;
    if (start > cursor) gaps.push({start: new Date(cursor).toISOString(), end: new Date(start).toISOString(), hours: (start - cursor) / HOUR_MS});
    cursor = end;
  }
  if (cursor < b.ms) gaps.push({start: new Date(cursor).toISOString(), end: new Date(b.ms).toISOString(), hours: (b.ms - cursor) / HOUR_MS});
  const declaredHours = (b.ms - a.ms) / HOUR_MS, missingHours = sum(gaps.map(g => g.hours));
  const midnightJan1 = value => value.month === 1 && value.day === 1 && value.hour === 0 && value.minute === 0 && value.second === 0 && value.millisecond === 0;
  const calendarYear = midnightJan1(a) && midnightJan1(b) && b.year === a.year + 1 && a.offset === b.offset ? a.year : null;
  return {periodStatus: calendarYear !== null && gaps.length === 0 ? 'annual' : 'partial-period', calendarYear, stepCount: input.steps.length, declaredHours, suppliedHours: declaredHours - missingHours, missingHours, fractionOfDeclaredPeriod: (declaredHours - missingHours) / declaredHours, completeDeclaredPeriod: gaps.length === 0, annualized: false, gaps};
}
const ENERGY_KEYS = Object.freeze(['deliveredHeatingKWh', 'deliveredCoolingKWh', 'heatingElectricityKWh', 'coolingElectricityKWh', ...ELECTRIC_USES.map(use => use + 'ElectricityKWh'), 'electricDemandKWh', 'districtHeatImportKWh', 'districtHeatLossKWh', 'pvAvailableKWh', 'pvSelfUseKWh', 'pvExportKWh', 'pvCurtailedKWh', 'gridImportKWh', 'grossPurchasedFinalEnergyKWh']);
const CARBON_KEYS = Object.freeze(['gridElectricityKgCO2e', 'districtHeatKgCO2e', 'operationalKgCO2e']);

export function calculateOperationalEnergy(rawInput) {
  const input = normalizeOperationalEnergyInput(rawInput), covered = coverage(input);
  const steps = input.steps.map(step => {
    const hours = (instant(step.end, 'end').ms - instant(step.start, 'start').ms) / HOUR_MS;
    const heatingElectricKW = input.systems.heating.carrier === 'electricity' ? step.heatingDemandKW / step.heatingPerformanceRatio : 0;
    const coolingElectricKW = input.systems.cooling.carrier === 'electricity' ? step.coolingDemandKW / step.coolingPerformanceRatio : 0;
    const districtHeatKW = input.systems.heating.carrier === 'district-heat' ? step.heatingDemandKW / step.heatingPerformanceRatio : 0;
    const electricDemandKW = sum([heatingElectricKW, coolingElectricKW, ...Object.values(step.electricLoadsKW)]);
    const pvSelfUseKW = Math.min(step.pvGenerationKW, electricDemandKW), surplusKW = Math.max(step.pvGenerationKW - electricDemandKW, 0);
    const exportKW = Math.min(surplusKW, input.systems.photovoltaic.maximumExportKW), curtailKW = surplusKW - exportKW;
    const gridImportKW = Math.max(electricDemandKW - step.pvGenerationKW, 0);
    const energies = {
      deliveredHeatingKWh: step.heatingDemandKW * hours, deliveredCoolingKWh: step.coolingDemandKW * hours,
      heatingElectricityKWh: heatingElectricKW * hours, coolingElectricityKWh: coolingElectricKW * hours,
      ...Object.fromEntries(ELECTRIC_USES.map(use => [use + 'ElectricityKWh', step.electricLoadsKW[use] * hours])),
      electricDemandKWh: electricDemandKW * hours, districtHeatImportKWh: districtHeatKW * hours,
      districtHeatLossKWh: input.systems.heating.carrier === 'district-heat' ? (districtHeatKW - step.heatingDemandKW) * hours : 0,
      pvAvailableKWh: step.pvGenerationKW * hours, pvSelfUseKWh: pvSelfUseKW * hours, pvExportKWh: exportKW * hours,
      pvCurtailedKWh: curtailKW * hours, gridImportKWh: gridImportKW * hours, grossPurchasedFinalEnergyKWh: (gridImportKW + districtHeatKW) * hours,
    };
    const carbon = {gridElectricityKgCO2e: energies.gridImportKWh * step.gridCarbonKgCO2ePerKWh, districtHeatKgCO2e: energies.districtHeatImportKWh * step.districtHeatCarbonKgCO2ePerKWh};
    carbon.operationalKgCO2e = sum(Object.values(carbon));
    return {id: step.id, start: step.start, end: step.end, hours, source: step.source, performanceSource: step.performanceSource, carbonFactorSource: step.carbonFactorSource, powers: {electricDemandKW, gridImportKW, districtHeatKW, pvSelfUseKW, pvExportKW: exportKW, pvCurtailedKW: curtailKW}, ...energies, ...carbon};
  });
  const totals = Object.fromEntries([...ENERGY_KEYS, ...CARBON_KEYS].map(key => [key, sum(steps.map(step => step[key]))]));
  const area = input.boundary.floorAreaM2;
  const result = {
    format: 'tensorarchitect-operational-energy-result', schemaVersion: 1, methodVersion: OPERATIONAL_ENERGY_VERSION,
    id: input.id, name: input.name, status: 'calculated', scope: 'explicit-interval-operational-energy-accounting',
    engineeringApproved: false, regulatoryComplianceChecked: false, readyForConstruction: false,
    inputHash: stableEngineeringHash(input), inputHashKind: 'fnv1a64-change-fingerprint-not-authentication', input, coverage: covered,
    units: {power: 'kW interval mean', energy: 'kWh final energy', time: 'elapsed hours', area: 'm²', eui: 'kWh/(m²·reported period)', carbon: 'kgCO₂e', carbonFactor: 'kgCO₂e/kWh purchased energy'},
    results: {
      totals, eui: {electricDemandKWhM2: totals.electricDemandKWh / area, gridImportKWhM2: totals.gridImportKWh / area, districtHeatImportKWhM2: totals.districtHeatImportKWh / area, grossPurchasedFinalEnergyKWhM2: totals.grossPurchasedFinalEnergyKWh / area, annualKWhM2: covered.periodStatus === 'annual' ? totals.grossPurchasedFinalEnergyKWh / area : null},
      carbon: {operationalKgCO2e: totals.operationalKgCO2e, kgCO2ePerM2: totals.operationalKgCO2e / area, exportCreditKgCO2e: 0, method: 'provided-factor-gross-purchases; no export credit', verified: false},
      photovoltaic: {selfConsumptionFraction: totals.pvAvailableKWh === 0 ? null : totals.pvSelfUseKWh / totals.pvAvailableKWh, demandCoveredFraction: totals.electricDemandKWh === 0 ? null : totals.pvSelfUseKWh / totals.electricDemandKWh},
      peaks: {electricDemandKW: Math.max(...steps.map(s => s.powers.electricDemandKW)), gridImportKW: Math.max(...steps.map(s => s.powers.gridImportKW)), districtHeatKW: Math.max(...steps.map(s => s.powers.districtHeatKW))},
      balances: {electricityResidualKWh: totals.electricDemandKWh - totals.gridImportKWh - totals.pvSelfUseKWh, photovoltaicResidualKWh: totals.pvAvailableKWh - totals.pvSelfUseKWh - totals.pvExportKWh - totals.pvCurtailedKWh}, steps,
    },
    inputEvidence: {verified: false, basis: clone(input.basis), boundary: clone(input.boundary), systems: clone(input.systems), intervalSources: input.steps.map(step => ({id: step.id, source: step.source, performanceSource: step.performanceSource, carbonFactorSource: step.carbonFactorSource}))},
    equations: ['E_i = interval mean P_i × elapsed hours_i', 'P_heat,electric = Q_heat / COP_heat; P_cool,electric = Q_cool / COP_cool', 'P_heat,purchased = Q_heat / deliveryEfficiency (district heat only)', 'PV_self = min(PV_available, electricDemand)', 'PV_export = min(max(PV_available − electricDemand, 0), exportLimit)', 'PV_curtailed = max(PV_available − electricDemand, 0) − PV_export', 'Grid_import = max(electricDemand − PV_available, 0)', 'CO₂e = Σ(gridImport_kWh × gridFactor + purchasedHeat_kWh × heatFactor)'],
    methodSources: clone(SOURCES), limitations: [...LIMITATIONS], warnings: [],
  };
  if (covered.periodStatus !== 'annual') result.warnings.push('仅为实际提供时段的账本，未年化，不得标作全年能耗或年减碳量。');
  if (!covered.completeDeclaredPeriod) result.warnings.push('声明时段有' + covered.missingHours + '小时缺失；未补零、插值或重复典型日。');
  if (input.steps.some(step => step.heatingDemandKW > 0 && step.coolingDemandKW > 0)) result.warnings.push('部分时间步同时有供暖与制冷需求；按独立服务累计，未推断热回收抵扣。');
  finite(result.results); return result;
}

function incompatible(path, message) { throw error(path, message, 'incomparable_boundaries'); }
/** Only fixed-service-demand system/supply alternatives; no unevidenced envelope savings. */
export function compareOperationalEnergy(baselineInput, designInput) {
  const baseline = calculateOperationalEnergy(baselineInput), design = calculateOperationalEnergy(designInput);
  const a = baseline.input, b = design.input;
  for (const key of ['floorAreaM2', 'weatherKey', 'useProfileKey', 'thermalServiceKey']) if (a.boundary[key] !== b.boundary[key]) incompatible('boundary.' + key, '基准与设计边界不一致，不能计算技术方案改善率。');
  for (const key of ['start', 'end']) if (instant(a.period[key], key).ms !== instant(b.period[key], key).ms) incompatible('period.' + key, '基准与设计的声明时段必须一致。');
  if (a.steps.length !== b.steps.length) incompatible('steps', '比较需要同一组时间步，不重采样或填补缺时。');
  for (let i = 0; i < a.steps.length; i++) {
    for (const key of ['start', 'end']) if (instant(a.steps[i][key], key).ms !== instant(b.steps[i][key], key).ms) incompatible('steps[' + i + '].' + key, '时间覆盖不同。');
    for (const key of ['heatingDemandKW', 'coolingDemandKW']) if (a.steps[i][key] !== b.steps[i][key]) incompatible('steps[' + i + '].' + key, '本比较仅支持相同逐时冷热需求；改变围护或服务负荷需要独立等服务证据模块。');
    for (const use of ELECTRIC_USES) if (a.steps[i].electricLoadsKW[use] !== b.steps[i].electricLoadsKW[use]) incompatible('steps[' + i + '].electricLoadsKW.' + use, '不可通过降低风机、照明或其他未验证服务需求计算节能率。');
    for (const key of ['gridCarbonKgCO2ePerKWh', 'districtHeatCarbonKgCO2ePerKWh']) if (a.steps[i][key] !== b.steps[i][key]) incompatible('steps[' + i + '].' + key, '碳因子不同属于外部情景变化，本技术方案比较要求相同因子。');
  }
  const metrics = {};
  for (const key of ['electricDemandKWh', 'gridImportKWh', 'districtHeatImportKWh', 'grossPurchasedFinalEnergyKWh', 'operationalKgCO2e']) {
    const from = baseline.results.totals[key], to = design.results.totals[key];
    metrics[key] = {baseline: from, design: to, reduction: from - to, reductionFraction: from === 0 ? null : (from - to) / from};
  }
  const result = {format: 'tensorarchitect-operational-energy-comparison', schemaVersion: 1, status: 'compared', scope: 'fixed-demand-system-supply', engineeringApproved: false, regulatoryComplianceChecked: false, readyForConstruction: false, baselineInputHash: baseline.inputHash, designInputHash: design.inputHash, coverage: clone(baseline.coverage), comparisonChecks: {sameArea: true, sameWeatherKey: true, sameUseProfileKey: true, sameThermalServiceKey: true, sameTimeIntervals: true, sameThermalDemand: true, sameNonThermalElectricDemand: true, sameEmissionFactors: true, evidenceVerified: false}, metrics, baseline, design, limitations: ['比较要求相同明示冷热需求与辅助电负荷，仅比较设备性能、供能方式及光伏。围护、照明改造或通风服务改变不在当前等服务比较范围。', '购电减少可来自光伏替代，不自动等同用能需求下降；两项单列。最终能源kWh合计不是一次能源、标准煤或法定节能评价指标。', '边界标识一致是输入契约检查，不证明气象与服务条件真实。', ...LIMITATIONS]};
  finite(result.metrics); return result;
}

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
const numeric = value => value === null ? '未定义' : Number(value).toLocaleString('zh-CN', {maximumFractionDigits: 6});
const table = (head, rows) => '<table><thead><tr>' + head.map(h => '<th>' + escape(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(cell => '<td>' + escape(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';

/** Recomputes raw input(s); never accepts a caller's claimed successful result. */
export function exportOperationalEnergyHTML(rawInput) {
  let comparison = null, report;
  if (rawInput && own(rawInput, 'baseline') && own(rawInput, 'design')) {
    object(rawInput, 'input', ['baseline', 'design']); comparison = compareOperationalEnergy(rawInput.baseline, rawInput.design); report = comparison.design;
  } else report = calculateOperationalEnergy(rawInput);
  const sources = report.methodSources.map(s => '<li><a href="' + escape(s.url) + '">' + escape(s.title) + '</a> — ' + escape(s.relevance) + '</li>').join('');
  const resultBlock = r => '<h2>' + escape(r.name) + '</h2><p>输入指纹：<code>' + escape(r.inputHash) + '</code>；声明时段：' + escape(r.input.period.start) + ' 至 ' + escape(r.input.period.end) + '。实际覆盖 ' + numeric(r.coverage.suppliedHours) + ' / ' + numeric(r.coverage.declaredHours) + ' 小时；' + escape(r.coverage.periodStatus) + '。</p>' + table(['指标', '值', '单位'], [
    ['电气需求', numeric(r.results.totals.electricDemandKWh), 'kWh'], ['购电', numeric(r.results.totals.gridImportKWh), 'kWh'], ['购热', numeric(r.results.totals.districtHeatImportKWh), 'kWh'], ['光伏可用 / 自用', numeric(r.results.totals.pvAvailableKWh) + ' / ' + numeric(r.results.totals.pvSelfUseKWh), 'kWh'], ['光伏外送 / 弃用', numeric(r.results.totals.pvExportKWh) + ' / ' + numeric(r.results.totals.pvCurtailedKWh), 'kWh'], ['所报时段购入最终能源EUI', numeric(r.results.eui.grossPurchasedFinalEnergyKWhM2), 'kWh/(m²·所报时段)'], ['购电购热运行碳', numeric(r.results.carbon.operationalKgCO2e), 'kgCO₂e'], ['电能 / 光伏平衡残差', numeric(r.results.balances.electricityResidualKWh) + ' / ' + numeric(r.results.balances.photovoltaicResidualKWh), 'kWh'],
  ]) + '<h3>输入依据</h3><pre>' + escape(JSON.stringify({basis: r.input.basis, boundary: r.input.boundary, systems: r.input.systems}, null, 2)) + '</pre>' + (r.warnings.length ? '<p class="note">' + r.warnings.map(escape).join('<br>') + '</p>' : '') + '<h3>逐步结果</h3>' + table(['ID / 时段起点', '小时', '电需求', '购电', '购热', 'PV自用', 'PV外送', 'PV弃用', 'kgCO₂e'], r.results.steps.map(s => [s.id + ' / ' + s.start, numeric(s.hours), numeric(s.electricDemandKWh), numeric(s.gridImportKWh), numeric(s.districtHeatImportKWh), numeric(s.pvSelfUseKWh), numeric(s.pvExportKWh), numeric(s.pvCurtailedKWh), numeric(s.operationalKgCO2e)])) + '<p>逐步能源列单位均为kWh。全部输入及各分项在下面原始数据中保留，未提供时段不补零。</p><details><summary>可复算输入</summary><pre>' + escape(JSON.stringify(r.input, null, 2)) + '</pre></details>';
  const comparisonBlock = comparison ? '<h2>固定需求方案比较</h2><p>气象、用途、面积、服务边界、时段、冷热需求、辅助电需求与排放因子一致；只比较供能与性能。</p>' + table(['指标', '基准', '设计', '减少量', '减少比例'], Object.entries(comparison.metrics).map(([key, value]) => [key, numeric(value.baseline), numeric(value.design), numeric(value.reduction), value.reductionFraction === null ? '基准为0，比例未定义' : numeric(value.reductionFraction * 100) + '%'])) : '';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>运行能耗与碳排计算记录</title><style>body{font:14px/1.55 system-ui,sans-serif;color:#203241;max-width:1120px;margin:32px auto;padding:0 20px}h1,h2{color:#173f55}table{border-collapse:collapse;width:100%;font-size:12px;margin:14px 0}td,th{border:1px solid #c8d5de;padding:6px;text-align:left;overflow-wrap:anywhere}th{background:#edf3f6}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f7f9;padding:12px;font-size:11px}code{overflow-wrap:anywhere}.note{padding:12px;background:#fff5dd}@media print{body{margin:0;max-width:none}thead{display:table-header-group}tr{break-inside:avoid}details{display:block}}</style></head><body><h1>运行能耗与碳排计算记录</h1><p class="note">计算状态：' + escape(comparison?.status ?? report.status) + '；范围：明示输入的运行能源账本。未执行建筑动态冷热负荷、完整规范校核或工程签审。</p>' + comparisonBlock + (comparison ? resultBlock(comparison.baseline) : '') + resultBlock(report) + '<h2>公式</h2><ul>' + report.equations.map(e => '<li>' + escape(e) + '</li>').join('') + '</ul><h2>范围与限制</h2><ul>' + (comparison?.limitations ?? report.limitations).map(e => '<li>' + escape(e) + '</li>').join('') + '</ul><h2>方法来源</h2><ul>' + sources + '</ul></body></html>';
}
