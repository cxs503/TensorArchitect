import { solveFanSystemOperatingPoint } from '../hvac/fan-system-operating-point.js';

// Single fan, one operating mode per UTC hour, no cycling or speed interpolation.
// Electrical boundary includes shaft-to-electric drive losses and explicit off draw.
function record(x, keys) {
  if (!x || ![Object.prototype, null].includes(Object.getPrototypeOf(x)) || Reflect.ownKeys(x).length !== keys.length || keys.some(k => {
    const d = Object.getOwnPropertyDescriptor(x, k);
    return !d || !d.enumerable || !Object.hasOwn(d, 'value');
  })) throw new TypeError('invalid record');
}
function dense(x, min, max) {
  if (!Array.isArray(x) || Object.getPrototypeOf(x) !== Array.prototype || x.length < min || x.length > max || Reflect.ownKeys(x).length !== x.length + 1) throw new TypeError('invalid dense array');
  return Array.from({length: x.length}, (_, i) => {
    const d = Object.getOwnPropertyDescriptor(x, String(i));
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) throw new TypeError('invalid array element');
    return d.value;
  });
}
function num(x, min, max) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < min || x > max) throw new RangeError('outside supported numeric domain');
  return x;
}
function source(x) {
  if (typeof x !== 'string' || !x.trim() || x.length > 2000 || /[\x00-\x1f]/.test(x)) throw new TypeError('explicit source or identifier required');
  return x;
}

export function accountHourlyFanDuty(raw) {
  record(raw, ['basis', 'yearUTC', 'fanId', 'densityKgM3', 'densitySource', 'off', 'modes', 'hours']);
  if (raw.basis !== 'single-fan-hourly-steady-mode-no-passive-off-flow') throw new TypeError('unsupported duty basis');
  const year = num(raw.yearUTC, 1900, 9998);
  if (!Number.isInteger(year)) throw new TypeError('integer UTC year required');
  const start = Date.UTC(year, 0, 1), end = Date.UTC(year + 1, 0, 1);
  const hourCount = (end - start) / 3600000;
  const fanId = source(raw.fanId), densityKgM3 = num(raw.densityKgM3, .5, 2), densitySource = source(raw.densitySource);
  record(raw.off, ['electricPowerW', 'source']);
  const off = {electricPowerW: num(raw.off.electricPowerW, 0, 1e9), source: source(raw.off.source)};
  const modes = new Map();
  for (const m of dense(raw.modes, 1, 500)) {
    record(m, ['id', 'curveSource', 'curve', 'system', 'driveEfficiency', 'driveSource']);
    const id = source(m.id);
    if (id === 'off' || modes.has(id)) throw new TypeError('duplicate or reserved mode ID');
    const driveEfficiency = num(m.driveEfficiency, .001, 1), driveSource = source(m.driveSource);
    const solution = solveFanSystemOperatingPoint({basis: 'fixed-speed-common-total-pressure', densityKgM3, densitySource, curveSource: source(m.curveSource), curve: m.curve, system: m.system});
    // A zero-flow intersection does not imply zero electrical demand.
    const point = solution.status === 'solved-given-inputs' ? solution.operatingPoint : null;
    const electricPowerW = point ? point.shaftPowerW / driveEfficiency : null;
    modes.set(id, {id, driveEfficiency, driveSource, solution, electricPowerW});
  }
  let knownHours = 0, servedHours = 0, knownElectricEnergyKWh = 0, correction = 0;
  const hours = dense(raw.hours, hourCount, hourCount).map((h, i) => {
    record(h, ['hourIndex', 'modeId', 'minimumFlowM3S', 'source']);
    if (h.hourIndex !== i) throw new TypeError('exact consecutive hourly indices required');
    const modeId = source(h.modeId), minimumFlowM3S = num(h.minimumFlowM3S, 0, 1000), demandSource = source(h.source);
    const m = modes.get(modeId), isOff = modeId === 'off';
    if (!isOff && !m) throw new TypeError('unknown mode');
    const p = m?.solution.status === 'solved-given-inputs' ? m.solution.operatingPoint : null;
    const flowM3S = isOff ? 0 : p?.flowM3S ?? null;
    const electricPowerW = isOff ? off.electricPowerW : m.electricPowerW;
    const energyKWh = electricPowerW === null ? null : electricPowerW / 1000;
    const status = flowM3S === null ? 'unknown-operating-duty' : flowM3S < minimumFlowM3S ? 'insufficient-flow' : 'served';
    if (status === 'served') servedHours++;
    if (energyKWh !== null) {
      knownHours++;
      // Compensated summation; do not substitute zero for unknown hours.
      const y = energyKWh - correction, t = knownElectricEnergyKWh + y;
      correction = (t - knownElectricEnergyKWh) - y;
      knownElectricEnergyKWh = t;
    }
    return {hourIndex: i, startUTC: new Date(start + i * 3600000).toISOString(), modeId, minimumFlowM3S, demandSource, status, flowM3S,
      shortfallM3S: flowM3S === null ? null : Math.max(0, minimumFlowM3S - flowM3S),
      airPowerW: isOff ? 0 : p?.airPowerW ?? null, shaftPowerW: isOff ? 0 : p?.shaftPowerW ?? null, electricPowerW, energyKWh};
  });
  const complete = knownHours === hourCount && servedHours === hourCount;
  return {model: 'single-fan-hourly-duty', yearUTC: year, fanId, densityKgM3, densitySource, off, modes: [...modes.values()], hours,
    hourCount, knownHours, servedHours, knownElectricEnergyKWh, serviceCompleteAnnualFanElectricKWh: complete ? knownElectricEnergyKWh : null,
    status: complete ? 'calculated-given-inputs' : 'requires-correction',
    engineeringApproved: false, regulatoryComplianceChecked: false, readyForConstruction: false};
}
