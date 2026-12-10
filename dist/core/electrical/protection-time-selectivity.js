// Two series non-current-limiting devices, same prospective current.
// Sourced monotone time bounds; no interpolation, extrapolation or certification.
function record(v, keys, name) {
  if (!v || typeof v !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(v))) throw new TypeError(name);
  const own = Reflect.ownKeys(v);
  if (own.length !== keys.length || keys.some(k => !own.includes(k) || !Object.hasOwn(Object.getOwnPropertyDescriptor(v, k), 'value') || !Object.getOwnPropertyDescriptor(v, k).enumerable)) throw new TypeError(name + ' fields');
  return v;
}
function integer(v, lo, hi, name) {
  if (!Number.isSafeInteger(v) || v < lo || v > hi) throw new RangeError(name);
  return v;
}
function source(v) {
  if (typeof v !== 'string' || !v.trim()) throw new TypeError('source required');
  return v;
}
function curve(v, name) {
  record(v, ['id', 'source', 'points'], name);
  const p = v.points;
  if (!Array.isArray(p) || Object.getPrototypeOf(p) !== Array.prototype || p.length < 2 || p.length > 1000 || Reflect.ownKeys(p).length !== p.length + 1) throw new TypeError(name + ' points');
  const points = [];
  for (let i = 0; i < p.length; i++) {
    const d = Object.getOwnPropertyDescriptor(p, String(i));
    if (!d || !Object.hasOwn(d, 'value') || !d.enumerable) throw new TypeError(name + ' point');
    const a = record(d.value, ['currentMA', 'timeUS'], name + ' point');
    const currentMA = integer(a.currentMA, 1, 1e12, 'current'), timeUS = integer(a.timeUS, 1, 1e12, 'time');
    if (i && (currentMA <= points[i-1].currentMA || timeUS > points[i-1].timeUS)) throw new RangeError(name + ' monotone order');
    points.push({currentMA, timeUS});
  }
  return {id: source(v.id), source: source(v.source), points};
}
export function screenTimeSelectivity(raw) {
  record(raw, ['basis', 'faultRange', 'downstream', 'upstream', 'marginUS', 'marginSource'], 'input');
  if (raw.basis !== 'same-current-non-current-limiting-monotone-time-bounds') throw new TypeError('unsupported basis');
  const f = record(raw.faultRange, ['minMA', 'maxMA', 'source'], 'fault range');
  const minMA = integer(f.minMA, 1, 1e12, 'min current'), maxMA = integer(f.maxMA, minMA, 1e12, 'max current');
  const downstream = curve(raw.downstream, 'downstream maximum full clearing'), upstream = curve(raw.upstream, 'upstream minimum operation');
  if (downstream.id === upstream.id) throw new TypeError('distinct devices required');
  const marginUS = integer(raw.marginUS, 1, 1e12, 'margin');
  const input = {basis: raw.basis, faultRange: {minMA, maxMA, source: source(f.source)}, downstream, upstream, marginUS, marginSource: source(raw.marginSource)};
  const base = {input, model: 'conservative-series-time-selectivity', regulatoryComplianceEstablished: false, installationSafetyEstablished: false};
  if ([downstream, upstream].some(c => minMA < c.points[0].currentMA || maxMA > c.points.at(-1).currentMA)) return {...base, status: 'unknown-curve-coverage', checks: [], governing: null};
  const cuts = [...new Set([minMA, maxMA, ...[downstream, upstream].flatMap(c => c.points.map(p => p.currentMA).filter(i => i > minMA && i < maxMA))])].sort((a,b) => a-b);
  const checks = [];
  function add(lo, hi) {
    const d = downstream.points.findLast(p => p.currentMA <= lo), u = upstream.points.find(p => p.currentMA >= hi);
    const gapUS = u.timeUS - d.timeUS;
    checks.push({loMA: lo, hiMA: hi, kind: lo === hi ? 'point' : 'open-interval', downstreamAnchorMA: d.currentMA, upstreamAnchorMA: u.currentMA, maximumDownstreamClearingUS: d.timeUS, minimumUpstreamOperationUS: u.timeUS, gapUS, passes: gapUS >= marginUS});
  }
  for (let i = 0; i < cuts.length; i++) {
    add(cuts[i], cuts[i]);
    if (i+1 < cuts.length) add(cuts[i], cuts[i+1]);
  }
  const governing = checks.reduce((a,b) => b.gapUS < a.gapUS ? b : a);
  return {...base, status: governing.passes ? 'pass-given-bounds' : 'not-demonstrated', checks, governing};
}
