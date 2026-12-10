// Fixed-current, point-to-point DC power delivery screen. Integer engineering
// units make inclusive limits exact; decimal outputs are reporting only.
const L = 1000000n, V = 1000000000n, P = 1000000000000n;
function dataField(x, key) {
  const d = Object.getOwnPropertyDescriptor(x, key);
  return !!d && d.enumerable && Object.hasOwn(d, 'value');
}
function record(x, keys, name) {
  if (!x || Object.getPrototypeOf(x) !== Object.prototype ||
      Reflect.ownKeys(x).length !== keys.length || keys.some(k => !dataField(x, k)))
    throw new TypeError(`${name}: required enumerable data fields only`);
}
function denseSegments(x) {
  if (!Array.isArray(x) || Object.getPrototypeOf(x) !== Array.prototype)
    throw new TypeError('segments: ordinary array required');
  if (!x.length || x.length > 1000) throw new RangeError('segments');
  if (Reflect.ownKeys(x).length !== x.length + 1)
    throw new TypeError('segments: dense data array required');
  for (let i = 0; i < x.length; i++) {
    if (!dataField(x, String(i))) throw new TypeError('segments: dense data array required');
  }
}
function integer(x, name, min = 0, max = 1000000000) {
  if (!Number.isSafeInteger(x) || x < min || x > max) throw new RangeError(name);
  return BigInt(x);
}
function label(x, name) {
  if (typeof x !== 'string' || !x.trim() || x.length > 500) throw new TypeError(name);
}
const num = (x, scale = 1n) => Number(x) / Number(scale);
export function calculatePoeDcLink(input) {
  record(input, ['pse','pd','segments','maxLengthMm','lengthLimitSource'], 'input');
  const {pse, pd, segments} = input;
  record(pse, ['id','minVoltageMv','maxVoltageMv','maxCurrentMa','allocatedPowerMw','source'], 'pse');
  record(pd, ['id','designCurrentMa','minVoltageMv','maxVoltageMv','minPowerMw','maxPowerMw','source'], 'pd');
  for (const endpoint of [pse,pd]) { label(endpoint.id, 'endpoint id'); label(endpoint.source, 'endpoint source'); }
  if (pse.id === pd.id) throw new RangeError('endpoints must differ');
  label(input.lengthLimitSource, 'lengthLimitSource');
  const maxLength = integer(input.maxLengthMm, 'maxLengthMm', 1);
  const vs0 = integer(pse.minVoltageMv, 'pse.minVoltageMv', 1, 1000000);
  const vs1 = integer(pse.maxVoltageMv, 'pse.maxVoltageMv', 1, 1000000);
  const imax = integer(pse.maxCurrentMa, 'pse.maxCurrentMa', 1, 1000000);
  const pmax = integer(pse.allocatedPowerMw, 'pse.allocatedPowerMw', 1);
  const i = integer(pd.designCurrentMa, 'pd.designCurrentMa', 1, 1000000);
  const vp0 = integer(pd.minVoltageMv, 'pd.minVoltageMv', 1, 1000000);
  const vp1 = integer(pd.maxVoltageMv, 'pd.maxVoltageMv', 1, 1000000);
  const pp0 = integer(pd.minPowerMw, 'pd.minPowerMw', 1);
  const pp1 = integer(pd.maxPowerMw, 'pd.maxPowerMw', 1);
  if (vs0 > vs1 || vp0 > vp1 || pp0 > pp1) throw new RangeError('reversed bounds');
  denseSegments(segments);
  const ids = new Set();
  let length = 0n, r0 = 0n, r1 = 0n;
  const rows = [], checks = [];
  const check = (id, passed, source) => checks.push({id, passed, source});
  for (const s of segments) {
    record(s, ['id','lengthMm','minLoopMilliOhmPerKm','maxLoopMilliOhmPerKm','minContactMilliOhm','maxContactMilliOhm','maxCurrentMa','source'], 'segment');
    label(s.id, 'segment.id'); label(s.source, 'segment.source');
    if (ids.has(s.id)) throw new RangeError('duplicate segment id');
    ids.add(s.id);
    const l = integer(s.lengthMm, 'lengthMm', 1);
    const a = integer(s.minLoopMilliOhmPerKm, 'minLoopMilliOhmPerKm', 1);
    const b = integer(s.maxLoopMilliOhmPerKm, 'maxLoopMilliOhmPerKm', 1);
    const c = integer(s.minContactMilliOhm, 'minContactMilliOhm');
    const d = integer(s.maxContactMilliOhm, 'maxContactMilliOhm');
    const limit = integer(s.maxCurrentMa, 'segment.maxCurrentMa', 1, 1000000);
    if (a > b || c > d) throw new RangeError('reversed resistance bounds');
    const lo = l*a+c*L, hi = l*b+d*L;
    length += l; r0 += lo; r1 += hi;
    rows.push({id:s.id, source:s.source, lengthMm:s.lengthMm,
      minLoopMilliOhm:num(lo,L), maxLoopMilliOhm:num(hi,L),
      minDropMv:num(i*lo,V), maxDropMv:num(i*hi,V),
      minLossMw:num(i*i*lo,P), maxLossMw:num(i*i*hi,P)});
    check(`segment-current:${s.id}`, i <= limit, s.source);
  }
  const worstV = vs0*V-i*r1, bestV = vs1*V-i*r0;
  const physical = worstV > 0n;
  const corner = (vs,r) => {
    const v = vs*V-i*r;
    if (v <= 0n) return {status:'infeasible-fixed-current', sourceVoltageMv:num(vs), pdVoltageMv:null, pdPowerMw:null, sourcePowerMw:null, lineLossMw:null, balanceResidualMw:null};
    const sourcePower = vs*V*i, pdPower = v*i, loss = i*i*r;
    return {status:'calculated', sourceVoltageMv:num(vs), pdVoltageMv:num(v,V),
      pdPowerMw:num(pdPower,P), sourcePowerMw:num(sourcePower,P), lineLossMw:num(loss,P),
      balanceResidualMw:num(sourcePower-pdPower-loss,P)};
  };
  check('length',length <= maxLength,input.lengthLimitSource);
  check('pse-current',i <= imax,pse.source);
  check('pse-power',vs1*V*i <= pmax*P,pse.source);
  check('positive-pd-voltage',physical,pd.source);
  check('pd-min-voltage',physical && worstV >= vp0*V,pd.source);
  check('pd-max-voltage',physical && bestV <= vp1*V,pd.source);
  check('pd-min-power',physical && worstV*i >= pp0*P,pd.source);
  check('pd-max-power',physical && bestV*i <= pp1*P,pd.source);
  return {model:'fixed-current-dc-envelope-v1', pseId:pse.id, pdId:pd.id,
    designCurrentMa:num(i), lengthMm:num(length), segments:rows,
    minLoopMilliOhm:num(r0,L),maxLoopMilliOhm:num(r1,L),
    worstPd:corner(vs0,r1),bestPd:corner(vs1,r0),
    requiredPseAllocationMw:physical ? num(vs1*V*i,P) : null,
    maxLineLossMw:physical ? num(i*i*r1,P) : null,
    checks, status:checks.every(x=>x.passed)?'within-declared-limits':'requires-correction',
    engineeringApproved:false, regulatoryComplianceChecked:false};
}
