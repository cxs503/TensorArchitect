/** Bounded predesign arithmetic. No inferred project data, code rates or approvals. */
const VERSION = '1.0.0';
const MAX_ROWS = 1000;
const COMMON_LIMITS = [
  '计算仅覆盖明示输入与列出的公式；输入来源文字并不证明数据真实或已经专业审核。',
  '未执行项目适用规范的完整审查，结果不授予工程批准或施工资格。',
];

function failure(path, message, code = 'invalid_input') {
  return Object.assign(new TypeError(path + '：' + message), {code, path});
}
function object(value, path, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw failure(path, '必须是普通 JSON 对象。');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw failure(path + '.' + key, '未支持的字段；请核对名称与单位。');
  return value;
}
function text(value, path, maximum = 2000) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw failure(path, '必须是非空文本，且不含控制字符。');
  return value.trim();
}
function number(value, path, {min = -Infinity, max = Infinity, exclusiveMin = false, integer = false} = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw failure(path, '必须是有限数值，不接受数字字符串或空值。');
  if ((exclusiveMin ? value <= min : value < min) || value > max || (integer && !Number.isSafeInteger(value))) throw failure(path, '数值超出支持范围' + (integer ? '，且必须是安全整数' : '') + '。');
  return Object.is(value, -0) ? 0 : value;
}
const nonnegative = (value, path) => number(value, path, {min: 0});
const positive = (value, path) => number(value, path, {min: 0, exclusiveMin: true});
const fraction = (value, path, positiveOnly = false) => number(value, path, {min: 0, max: 1, exclusiveMin: positiveOnly});
const temperature = (value, path) => number(value, path, {min: -273.15, exclusiveMin: true});
function choice(value, path, allowed) {
  if (!allowed.includes(value)) throw failure(path, '必须明确选择 ' + allowed.join(' / ') + '。');
  return value;
}
function rows(value, path, minimum = 1) {
  if (!Array.isArray(value) || value.length < minimum || value.length > MAX_ROWS) throw failure(path, '必须是包含 ' + minimum + '–' + MAX_ROWS + ' 项的数组。');
  return value;
}
function uniqueIds(values, path) {
  const seen = new Set();
  for (let i = 0; i < values.length; i++) {
    const id = text(values[i]?.id, path + '[' + i + '].id', 100);
    if (seen.has(id)) throw failure(path + '[' + i + '].id', '编号重复。');
    seen.add(id);
  }
}
function sum(values) {
  let total = 0, correction = 0;
  for (const value of values) { const adjusted = value - correction, next = total + adjusted; correction = (next - total) - adjusted; total = next; }
  return total;
}
function finiteResults(value, path = 'results') {
  if (typeof value === 'number' && !Number.isFinite(value)) throw failure(path, '输入导致非有限计算结果，请核对数值量级与单位。', 'non_finite_result');
  if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) finiteResults(item, path + '.' + key);
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function basis(input) {
  const b = object(input, 'input.basis', ['source', 'date', 'confirmedBy', 'note', 'sourceDocumentHash']);
  const output = {source: text(b.source, 'input.basis.source')};
  for (const key of ['confirmedBy', 'note']) if (b[key] !== undefined) output[key] = text(b[key], 'input.basis.' + key);
  if (b.date !== undefined) {
    if (typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || !Number.isFinite(Date.parse(b.date + 'T00:00:00Z')) || new Date(b.date + 'T00:00:00Z').toISOString().slice(0, 10) !== b.date) throw failure('input.basis.date', '必须是有效的 YYYY-MM-DD 日期。');
    output.date = b.date;
  }
  if (b.sourceDocumentHash !== undefined) {
    if (typeof b.sourceDocumentHash !== 'string' || !/^[a-fA-F0-9]{64}$/.test(b.sourceDocumentHash)) throw failure('input.basis.sourceDocumentHash', '必须是 SHA-256 十六进制摘要。');
    output.sourceDocumentHash = b.sourceDocumentHash.toLowerCase();
  }
  return output;
}

const DEFINITIONS = [
  {
    id: 'hvac.sensible-room-balance', name: '房间稳态显热收支', version: VERSION,
    description: '按各围护面 UAΔT、明确太阳/室内显热和室外空气显热计算有符号收支。',
    scope: '单房间、给定边界条件下的稳态显热算术；不计算动态冷热负荷或设备容量。',
    limitations: ['不计算蓄热、时变日照、潜热、湿度、未录入渗透风、系统及输配损失。', '太阳和室内输入必须是此时刻已进入房间的显热，不由人员数或朝向推测。', ...COMMON_LIMITS],
    inputUnits: {indoorTemperatureC: '°C', areaM2: 'm²', uValueWPerM2K: 'W/(m²·K)', adjacentTemperatureC: '°C', sensibleW: 'W', flowM3S: 'm³/s', densityKgM3: 'kg/m³', specificHeatJPerKgK: 'J/(kg·K)'},
    sources: [{title: 'EnergyPlus Engineering Reference: Basis for the Zone and Air System Integration', url: 'https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/2.1-basis-for-the-zone-and-air-system-integration.html'}],
    inputExample: {
      basis: {source: '人工构造的定常算术验证样例，不是实际建筑设计条件'}, indoorTemperatureC: 24,
      envelope: [{id: 'wall', areaM2: 10, uValueWPerM2K: 2, adjacentTemperatureC: 34, source: '验证样例：10 m²，U=2 W/(m²·K)，边界34°C'}],
      gains: [{id: 'solar', kind: 'solar', sensibleW: 100, source: '验证样例：显式100 W太阳显热'}, {id: 'equipment', kind: 'internal', sensibleW: 200, source: '验证样例：显式200 W室内显热'}],
      outdoorAir: {flowM3S: 0.1, temperatureC: 34, densityKgM3: 1.2, specificHeatJPerKgK: 1000, source: '验证样例：定常空气物性及流量'},
    },
  },
  {
    id: 'hvac.ventilation-demand', name: '明确指标的新风量', version: VERSION,
    description: '读取用户明确提供的人均和面积指标，按选定的组合规则计算室外空气量。',
    scope: '人数/面积新风量计算；不选择法定指标，不代替多区域系统设计。',
    limitations: ['不检查给定指标的地区、用途或版本适用性。', '不计算空气分配效率、多区域系统效率、特殊排风补风、污染物控制或风机压力。', ...COMMON_LIMITS],
    inputUnits: {occupants: '人', areaM2: 'm²', personRateLSPerPerson: 'L/(s·人)', areaRateLSPerM2: 'L/(s·m²)'},
    sources: [{title: 'EnergyPlus Engineering Reference: Zone Outdoor Air Design Data', url: 'https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/10.8-zone-outdoor-air-design-data.html'}],
    inputExample: {basis: {source: '人工构造算术验证；所列数值不是规范推荐指标'}, occupants: 20, areaM2: 100, personRateLSPerPerson: 5, areaRateLSPerM2: 0.5, personRateSource: '验证样例5 L/(s·人)', areaRateSource: '验证样例0.5 L/(s·m²)', combination: 'sum'},
  },
  {
    id: 'electrical.load-and-drop', name: '电负荷与支路压降', version: VERSION,
    description: '按显式需用系数合计有功、带符号无功与视在功率，计算回路电流及给定R/X下的一阶压降。',
    scope: '正弦稳态单相或平衡三相回路；输入功率为用电设备电气输入有功功率。',
    limitations: ['不含谐波、三相不平衡、启动、短路、保护配合、电缆载流量及接地设计。', '压降是纵向分量的一阶近似，不能作为非线性恒功率潮流或大压降工况的精确端电压。', 'R/X 是单根导体单程总阻抗，须包含实际长度及适用频率/温度；不会再次乘线路长度。', ...COMMON_LIMITS],
    inputUnits: {voltageV: 'V RMS；单相为回路电压，三相为线间电压', installedRealPowerW: 'W，电气输入有功功率', demandFactor: '0–1', powerFactor: '0–1，不含0，位移功率因数', oneWayResistanceOhm: 'Ω/单程导体', oneWayReactanceOhm: 'Ω/单程导体'},
    sources: [{title: 'Schneider Electric Electrical Installation Guide: Definition of reactive power', url: 'https://www.electrical-installation.org/enwiki/Definition_of_reactive_power'}, {title: 'Schneider Electric Electrical Installation Guide: Calculation of voltage drop in steady load conditions', url: 'https://www.electrical-installation.org/enwiki/Calculation_of_voltage_drop_in_steady_load_conditions'}],
    inputExample: {basis: {source: '人工构造的正弦稳态验证回路'}, phase: 'single-phase', voltageV: 230, loads: [{id: 'load-1', installedRealPowerW: 4600, demandFactor: 0.5, powerFactor: 0.8, reactiveMode: 'lagging', source: '验证样例：电气输入功率、需用系数、位移功率因数'}], branch: {oneWayResistanceOhm: 0.2, oneWayReactanceOhm: 0.1, source: '验证样例：等阻抗去回导体的每根单程总阻抗'}},
  },
  {
    id: 'plumbing.rational-rainwater', name: '合理公式雨水峰值流量', version: VERSION,
    description: '按明确的降雨强度、径流系数和不重叠汇水面积计算CIA峰值流量。',
    scope: '给定同一均匀降雨强度下的合理公式算术；不推算降雨资料或设计重现期。',
    limitations: ['降雨强度必须由项目资料确定并与所选历时/汇流时间和重现期对应。', '不求汇流时间、过程线、蓄排过程、下游回水、管径、屋面溢流或排水系统合规。', '各分区采用同一场均匀降雨并在计算控制点同时贡献；面积不得重复。', ...COMMON_LIMITS],
    inputUnits: {intensityMmPerHour: 'mm/h', areaM2: 'm²', runoffCoefficient: '0–1'},
    sources: [{title: 'TxDOT Hydraulic Design Manual: Procedure for using the Rational Method', url: 'https://www.txdot.gov/content/txdotoms/us/en/manuals/des/hyd/chapter-4--hydrology/section-12--rational-method/procedure-for-using-the-rational-method.html'}],
    inputExample: {basis: {source: '人工构造算术验证，不是当地暴雨参数'}, intensityMmPerHour: 100, intensitySource: '验证样例：给定均匀100 mm/h', catchments: [{id: 'roof', areaM2: 1000, runoffCoefficient: 0.8, source: '验证样例：明确面积与系数'}]},
  },
  {
    id: 'plumbing.pump-input-power', name: '给定工况水泵输入功率', version: VERSION,
    description: '由给定流量、总扬程、液体物性与各级效率计算水力、轴及电输入功率。',
    scope: '明确工作点及定效率下的功率换算；不完成泵型或电机额定功率选择。',
    limitations: ['总扬程应包含所需压差、位差与沿程/局部损失；本工具不求系统工作点。', '不校核泵曲线、汽蚀余量、并联运行、最小流量、启动或电机余量。', '零流量或零扬程仅返回理想传能需求0，不能代表实际空载电机耗电。', ...COMMON_LIMITS],
    inputUnits: {flowM3S: 'm³/s', totalHeadM: 'm液柱', densityKgM3: 'kg/m³', gravityMS2: 'm/s²', pumpEfficiency: '0–1，不含0', motorEfficiency: '0–1，不含0', driveEfficiency: '0–1，不含0'},
    sources: [{title: 'Hydraulic Institute Data Tool: Pump Curves', url: 'https://datatool.pumps.org/pump-fundamentals/pump-curves'}],
    inputExample: {basis: {source: '人工构造的定效率功率验证样例'}, flowM3S: 0.01, totalHeadM: 20, densityKgM3: 1000, gravityMS2: 9.81, pumpEfficiency: 0.8, motorEfficiency: 0.9, driveEfficiency: 1, operatingPointSource: '验证样例：显式流量、总扬程、密度与重力', efficiencySource: '验证样例：给定泵/电机效率；无额外传动损失取1'},
  },
];

function sensibleRoom(input) {
  object(input, 'input', ['basis', 'indoorTemperatureC', 'envelope', 'gains', 'outdoorAir']);
  const indoorTemperatureC = temperature(input.indoorTemperatureC, 'input.indoorTemperatureC');
  rows(input.envelope, 'input.envelope'); uniqueIds(input.envelope, 'input.envelope');
  const envelope = input.envelope.map((item, i) => {
    const path = 'input.envelope[' + i + ']'; object(item, path, ['id', 'areaM2', 'uValueWPerM2K', 'adjacentTemperatureC', 'source']);
    const areaM2 = positive(item.areaM2, path + '.areaM2'), u = nonnegative(item.uValueWPerM2K, path + '.uValueWPerM2K');
    const deltaTemperatureK = temperature(item.adjacentTemperatureC, path + '.adjacentTemperatureC') - indoorTemperatureC;
    return {id: item.id.trim(), areaM2, conductanceWPerK: areaM2 * u, deltaTemperatureK, sensibleW: areaM2 * u * deltaTemperatureK, source: text(item.source, path + '.source')};
  });
  rows(input.gains, 'input.gains', 0); uniqueIds(input.gains, 'input.gains');
  const gains = input.gains.map((item, i) => {
    const path = 'input.gains[' + i + ']'; object(item, path, ['id', 'kind', 'sensibleW', 'source']);
    return {id: item.id.trim(), kind: choice(item.kind, path + '.kind', ['solar', 'internal']), sensibleW: nonnegative(item.sensibleW, path + '.sensibleW'), source: text(item.source, path + '.source')};
  });
  const air = object(input.outdoorAir, 'input.outdoorAir', ['flowM3S', 'temperatureC', 'densityKgM3', 'specificHeatJPerKgK', 'source']);
  const massFlowKgS = nonnegative(air.flowM3S, 'input.outdoorAir.flowM3S') * positive(air.densityKgM3, 'input.outdoorAir.densityKgM3');
  const cp = positive(air.specificHeatJPerKgK, 'input.outdoorAir.specificHeatJPerKgK');
  const airDeltaTemperatureK = temperature(air.temperatureC, 'input.outdoorAir.temperatureC') - indoorTemperatureC;
  const envelopeSensibleW = sum(envelope.map(item => item.sensibleW));
  const solarSensibleW = sum(gains.filter(item => item.kind === 'solar').map(item => item.sensibleW));
  const internalSensibleW = sum(gains.filter(item => item.kind === 'internal').map(item => item.sensibleW));
  const outdoorAirSensibleW = massFlowKgS * cp * airDeltaTemperatureK;
  const netSensibleW = sum([envelopeSensibleW, solarSensibleW, internalSensibleW, outdoorAirSensibleW]);
  return {
    results: {envelope, gains, envelopeSensibleW, solarSensibleW, internalSensibleW, outdoorAir: {massFlowKgS, deltaTemperatureK: airDeltaTemperatureK, sensibleW: outdoorAirSensibleW, source: text(air.source, 'input.outdoorAir.source')}, netSensibleW, sensibleRemovalRequiredW: Math.max(0, netSensibleW), sensibleAdditionRequiredW: Math.max(0, -netSensibleW)},
    equations: ['Q_envelope = Σ(U_i A_i (T_adjacent,i − T_indoor))', 'Q_air = ρ V̇ c_p (T_air − T_indoor)', 'Q_net = Q_envelope + Q_solar + Q_internal + Q_air'],
    assumptions: ['正值为进入房间的显热；负值为房间净散热。', '忽略热容，U值为已含所需表面热阻的总传热系数；各面积不重复。', '流量为所给密度状态下的体积流量；气流温度由输入明确，未另加热回收或渗透风。'],
    missing: ['动态设计日与时变蓄热/日照计算', '潜热、湿度及冷凝负荷', '未录入气流、系统损失和设备选型'],
    evidence: [...envelope.map((item, i) => ({path: 'envelope[' + i + ']', source: item.source})), ...gains.map((item, i) => ({path: 'gains[' + i + ']', source: item.source})), {path: 'outdoorAir', source: air.source.trim()}],
  };
}

function ventilation(input) {
  object(input, 'input', ['basis', 'occupants', 'areaM2', 'personRateLSPerPerson', 'areaRateLSPerM2', 'personRateSource', 'areaRateSource', 'combination']);
  const occupants = number(input.occupants, 'input.occupants', {min: 0, integer: true});
  const areaM2 = positive(input.areaM2, 'input.areaM2');
  const personRate = nonnegative(input.personRateLSPerPerson, 'input.personRateLSPerPerson'), areaRate = nonnegative(input.areaRateLSPerM2, 'input.areaRateLSPerM2');
  const combination = choice(input.combination, 'input.combination', ['sum', 'maximum', 'person-only', 'area-only']);
  const personSource = text(input.personRateSource, 'input.personRateSource'), areaSource = text(input.areaRateSource, 'input.areaRateSource');
  const personComponentLS = occupants * personRate, areaComponentLS = areaM2 * areaRate;
  const outdoorAirLS = combination === 'sum' ? personComponentLS + areaComponentLS : combination === 'maximum' ? Math.max(personComponentLS, areaComponentLS) : combination === 'person-only' ? personComponentLS : areaComponentLS;
  return {
    results: {combination, personComponentLS, areaComponentLS, outdoorAirLS, outdoorAirM3S: outdoorAirLS / 1000, outdoorAirM3H: outdoorAirLS * 3.6},
    equations: ['V̇_person = occupants × personRate', 'V̇_area = area × areaRate', 'V̇ = selected sum / maximum / person-only / area-only'],
    assumptions: ['仅按明确选择的组合规则计算；不会自动选择某地区规范。', '所有输入人数与面积对应同一空间、同一设计时刻。'],
    missing: ['指标及组合规则的项目适用性审核', '空气分配和多区域系统效率', '特殊排风、补风和压力平衡'],
    evidence: [{path: 'personRateLSPerPerson', source: personSource}, {path: 'areaRateLSPerM2', source: areaSource}],
    warnings: outdoorAirLS === 0 ? ['所选规则与明示输入得到0流量；这不证明无需新风或满足规范。'] : [],
  };
}

function electrical(input) {
  object(input, 'input', ['basis', 'phase', 'voltageV', 'loads', 'branch']);
  const phase = choice(input.phase, 'input.phase', ['single-phase', 'three-phase-balanced']);
  const voltageV = positive(input.voltageV, 'input.voltageV');
  rows(input.loads, 'input.loads'); uniqueIds(input.loads, 'input.loads');
  const loads = input.loads.map((item, i) => {
    const path = 'input.loads[' + i + ']'; object(item, path, ['id', 'installedRealPowerW', 'demandFactor', 'powerFactor', 'reactiveMode', 'source']);
    const installedRealPowerW = nonnegative(item.installedRealPowerW, path + '.installedRealPowerW');
    const demandFactor = fraction(item.demandFactor, path + '.demandFactor'), powerFactor = fraction(item.powerFactor, path + '.powerFactor', true);
    const reactiveMode = choice(item.reactiveMode, path + '.reactiveMode', ['lagging', 'leading']);
    const realPowerW = installedRealPowerW * demandFactor, apparentPowerVA = realPowerW / powerFactor;
    const reactivePowerVar = apparentPowerVA * Math.sqrt(Math.max(0, 1 - powerFactor * powerFactor)) * (reactiveMode === 'leading' ? -1 : 1);
    return {id: item.id.trim(), installedRealPowerW, demandFactor, powerFactor, reactiveMode, realPowerW, reactivePowerVar, apparentPowerVA, source: text(item.source, path + '.source')};
  });
  const branch = object(input.branch, 'input.branch', ['oneWayResistanceOhm', 'oneWayReactanceOhm', 'source']);
  const resistance = nonnegative(branch.oneWayResistanceOhm, 'input.branch.oneWayResistanceOhm'), reactance = nonnegative(branch.oneWayReactanceOhm, 'input.branch.oneWayReactanceOhm');
  const branchSource = text(branch.source, 'input.branch.source');
  const installedRealPowerW = sum(loads.map(item => item.installedRealPowerW));
  const realPowerW = sum(loads.map(item => item.realPowerW)), reactivePowerVar = sum(loads.map(item => item.reactivePowerVar));
  const apparentPowerVA = Math.hypot(realPowerW, reactivePowerVar), powerFactor = apparentPowerVA === 0 ? null : realPowerW / apparentPowerVA;
  const currentFactor = phase === 'single-phase' ? 1 : Math.sqrt(3), dropFactor = phase === 'single-phase' ? 2 : Math.sqrt(3);
  const currentA = (apparentPowerVA / voltageV) / currentFactor;
  const sinPhi = apparentPowerVA === 0 ? 0 : reactivePowerVar / apparentPowerVA;
  const approximateVoltageDropV = apparentPowerVA === 0 ? 0 : dropFactor * currentA * (resistance * powerFactor + reactance * sinPhi);
  const conductorLossW = (phase === 'single-phase' ? 2 : 3) * currentA * currentA * resistance;
  return {
    results: {phase, voltageV, voltageBasis: phase === 'single-phase' ? 'circuit-rms' : 'line-to-line-rms', loads, installedRealPowerW, realPowerW, reactivePowerVar, apparentPowerVA, powerFactor, reactiveMode: reactivePowerVar > 0 ? 'lagging' : reactivePowerVar < 0 ? 'leading' : apparentPowerVA === 0 ? 'no-load' : 'unity', currentA, approximateVoltageDropV, approximateVoltageDropPercent: 100 * approximateVoltageDropV / voltageV, conductorLossW},
    equations: ['P_i = installedRealPower_i × demandFactor_i; Q_i = ±(P_i / pf_i)√(1 − pf_i²)', 'P = ΣP_i; Q = ΣQ_i; S = √(P² + Q²)', 'I = S/V (single-phase) or S/(√3 V_LL) (balanced three-phase)', 'ΔV ≈ 2 I(R cosφ + X sinφ) or √3 I(R cosφ + X sinφ)'],
    assumptions: ['负荷在同一回路末端、同一时刻合成；三相选项要求负荷与导体平衡。', '输入为电气有功功率，不能把电机轴功率直接当作输入功率。', '单相去回导体阻抗相等；三相采用每相单程阻抗。正无功为感性滞后，负无功为容性超前。', '压降保留符号，负值表示所用近似模型的电压上升。不会与隐含规范阈值比较。'],
    missing: ['载流量、保护、短路和接地校核', '谐波、不平衡、启动及非线性潮流', '项目需用系数与压降限值的专业确认'],
    evidence: [...loads.map((item, i) => ({path: 'loads[' + i + ']', source: item.source})), {path: 'branch', source: branchSource}],
    warnings: apparentPowerVA === 0 ? ['给定需用工况没有电负荷；总功率因数未定义，返回null。'] : [],
  };
}

function rainwater(input) {
  object(input, 'input', ['basis', 'intensityMmPerHour', 'intensitySource', 'catchments']);
  const intensity = nonnegative(input.intensityMmPerHour, 'input.intensityMmPerHour'), intensitySource = text(input.intensitySource, 'input.intensitySource');
  rows(input.catchments, 'input.catchments'); uniqueIds(input.catchments, 'input.catchments');
  const catchments = input.catchments.map((item, i) => {
    const path = 'input.catchments[' + i + ']'; object(item, path, ['id', 'areaM2', 'runoffCoefficient', 'source']);
    const areaM2 = positive(item.areaM2, path + '.areaM2'), runoffCoefficient = fraction(item.runoffCoefficient, path + '.runoffCoefficient');
    const effectiveAreaM2 = areaM2 * runoffCoefficient, dischargeLS = effectiveAreaM2 * (intensity / 3600);
    return {id: item.id.trim(), areaM2, runoffCoefficient, effectiveAreaM2, dischargeLS, dischargeM3S: dischargeLS / 1000, source: text(item.source, path + '.source')};
  });
  const areaM2 = sum(catchments.map(item => item.areaM2)), effectiveAreaM2 = sum(catchments.map(item => item.effectiveAreaM2));
  const dischargeLS = sum(catchments.map(item => item.dischargeLS));
  return {
    results: {intensityMmPerHour: intensity, catchments, areaM2, effectiveAreaM2, areaWeightedRunoffCoefficient: effectiveAreaM2 / areaM2, dischargeLS, dischargeM3S: dischargeLS / 1000, dischargeM3H: dischargeLS * 3.6},
    equations: ['Q[L/s] = i[mm/h] × Σ(C_i A_i[m²]) / 3600', 'Q[m³/s] = Q[L/s] / 1000'],
    assumptions: ['1 mm降雨落在1 m²面积等于1 L；换算明确使用3600 s/h。', '同一降雨覆盖各不重叠汇水分区，并在指定控制点贡献。'],
    missing: ['降雨历时、汇流时间、重现期与地区公式的适用性确认', '排水管径、过流能力、蓄排过程和溢流安全设计'],
    evidence: [{path: 'intensityMmPerHour', source: intensitySource}, ...catchments.map((item, i) => ({path: 'catchments[' + i + ']', source: item.source}))],
    warnings: dischargeLS === 0 ? ['给定降雨或径流系数得到0流量；这不证明排水设施可以取消。'] : [],
  };
}

function pump(input) {
  object(input, 'input', ['basis', 'flowM3S', 'totalHeadM', 'densityKgM3', 'gravityMS2', 'pumpEfficiency', 'motorEfficiency', 'driveEfficiency', 'operatingPointSource', 'efficiencySource']);
  const flow = nonnegative(input.flowM3S, 'input.flowM3S'), head = nonnegative(input.totalHeadM, 'input.totalHeadM');
  const density = positive(input.densityKgM3, 'input.densityKgM3'), gravity = positive(input.gravityMS2, 'input.gravityMS2');
  const pumpEfficiency = fraction(input.pumpEfficiency, 'input.pumpEfficiency', true), motorEfficiency = fraction(input.motorEfficiency, 'input.motorEfficiency', true), driveEfficiency = fraction(input.driveEfficiency, 'input.driveEfficiency', true);
  const operatingPointSource = text(input.operatingPointSource, 'input.operatingPointSource'), efficiencySource = text(input.efficiencySource, 'input.efficiencySource');
  const hydraulicPowerW = density * gravity * flow * head, pumpShaftPowerW = hydraulicPowerW / pumpEfficiency;
  const motorShaftPowerW = pumpShaftPowerW / driveEfficiency, electricalInputPowerW = motorShaftPowerW / motorEfficiency;
  return {
    results: {hydraulicPowerW, pumpShaftPowerW, motorShaftPowerW, electricalInputPowerW, electricalInputPowerKW: electricalInputPowerW / 1000, combinedEfficiency: pumpEfficiency * motorEfficiency * driveEfficiency, pumpLossW: pumpShaftPowerW - hydraulicPowerW, driveLossW: motorShaftPowerW - pumpShaftPowerW, motorLossW: electricalInputPowerW - motorShaftPowerW},
    equations: ['P_hydraulic = ρ g V̇ H', 'P_pump-shaft = P_hydraulic / η_pump', 'P_motor-shaft = P_pump-shaft / η_drive; P_electric = P_motor-shaft / η_motor'],
    assumptions: ['流量、总扬程和全部效率对应同一工作点。', 'driveEfficiency表示电机轴至泵轴机械传动效率；直接驱动可明确填写1。', '不另加未提供的余量、备用泵或变频器电气损失。'],
    missing: ['泵/系统曲线交点、汽蚀与稳定运行区', '电机额定容量、启动与设备选型'],
    evidence: [{path: 'operatingPoint', source: operatingPointSource}, {path: 'efficiencies', source: efficiencySource}],
    warnings: flow === 0 || head === 0 ? ['零流量/扬程的理想传能需求为0；本计算不模拟真实空载或关阀功耗。'] : [],
  };
}

const CALCULATORS = new Map([
  ['hvac.sensible-room-balance', sensibleRoom], ['hvac.ventilation-demand', ventilation],
  ['electrical.load-and-drop', electrical], ['plumbing.rational-rainwater', rainwater], ['plumbing.pump-input-power', pump],
]);

/** Returned metadata/examples are detached; modifying them cannot change calculations. */
export function listDesignCalculators() { return clone(DEFINITIONS); }

/** Successful arithmetic is "calculated", never an engineering or regulatory pass. */
export function runDesignCalculation(id, input) {
  const calculate = CALCULATORS.get(id), definition = DEFINITIONS.find(item => item.id === id);
  if (!calculate || !definition) throw failure('calculatorId', '未支持的计算工具。', 'unsupported_calculator');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure('input', '必须提供完整的计算输入对象。');
  const inputBasis = basis(input.basis), calculation = calculate(input);
  finiteResults(calculation.results);
  return {
    format: 'tensorarchitect-design-calculation', schemaVersion: 1, calculatorId: id, calculatorVersion: VERSION,
    status: 'calculated', engineeringApproved: false, regulatoryComplianceChecked: false, readyForConstruction: false,
    input: clone(input), inputEvidence: {basis: inputBasis, verified: false, references: calculation.evidence},
    results: calculation.results, equations: calculation.equations, assumptions: calculation.assumptions,
    missing: calculation.missing, warnings: calculation.warnings || [], scope: definition.scope,
    limitations: [...definition.limitations], methodSources: clone(definition.sources),
  };
}
