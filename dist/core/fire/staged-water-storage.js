// Single usable-water storage, with simultaneous prescribed demand and guaranteed refill.
// Integer mL, mL/s and seconds: no rounding or implicit refill credit.
function record(v, keys, name) {
  if (!v || ![Object.prototype, null].includes(Object.getPrototypeOf(v)) ||
      Reflect.ownKeys(v).length !== keys.length || keys.some(k => {
        const d = Object.getOwnPropertyDescriptor(v, k);
        return !d || !d.enumerable || !Object.hasOwn(d, 'value');
      })) throw new TypeError(name + ' requires explicit fields');
}
function integer(v, lo, hi, name) {
  if (!Number.isSafeInteger(v) || v < lo || v > hi) throw new RangeError(name + ' outside integer domain');
  return v;
}
function source(v, name) {
  if (typeof v !== 'string' || !v.trim() || v.length > 2000 || /[\x00-\x1f]/.test(v)) throw new TypeError(name + ' source required');
  return v;
}
function list(v) {
  if (!Array.isArray(v) || Object.getPrototypeOf(v) !== Array.prototype || v.length < 1 || v.length > 10000 || Reflect.ownKeys(v).length !== v.length + 1) throw new TypeError('invalid stages');
  return Array.from({length:v.length}, (_, i) => {
    const d = Object.getOwnPropertyDescriptor(v, String(i));
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) throw new TypeError('invalid stage');
    return d.value;
  });
}
/** Ideal single-tank volume ledger. Each demand is externally justified, not
 * inferred from an under-delivering hydraulic network. Guaranteed inflow is
 * explicitly supplied and remains available even during an empty-tank interval.
 * Neither head, refill reliability, nor pump performance is established here. */
export function solveStagedFireWaterStorage(raw) {
  record(raw, ['basis','capacityMl','initialMl','maxDeliveryMlS','storageSource','deliverySource','stages'], 'input');
  if (raw.basis !== 'usable-water-explicit-guaranteed-refill') throw new TypeError('unsupported storage basis');
  const capacityMl = integer(raw.capacityMl, 0, 1e12, 'capacityMl');
  const initialMl = integer(raw.initialMl, 0, capacityMl, 'initialMl');
  const maxDeliveryMlS = integer(raw.maxDeliveryMlS, 0, 1e6, 'maxDeliveryMlS');
  const storageSource = source(raw.storageSource, 'storage'), deliverySource = source(raw.deliverySource, 'delivery');
  let storage = initialMl, time = 0, totalDemandMl = 0, totalRefillMl = 0, totalDeliveredMl = 0;
  let totalFlowShortfallMl = 0, totalStorageShortfallMl = 0, totalSpillMl = 0;
  let firstShortfallS = null, firstStorageShortfallS = null, firstFlowShortfallS = null;
  const rows = [];
  // 10000 * 86400 * 1e6 + 1e12 < Number.MAX_SAFE_INTEGER; all volumes and sums exact.
  for (const s of list(raw.stages)) {
    record(s, ['durationS','demandMlS','guaranteedRefillMlS','demandSource','refillSource'], 'stage');
    const durationS = integer(s.durationS, 1, 86400, 'durationS');
    const demandMlS = integer(s.demandMlS, 0, 1e6, 'demandMlS');
    const guaranteedRefillMlS = integer(s.guaranteedRefillMlS, 0, 1e6, 'guaranteedRefillMlS');
    const demandSource = source(s.demandSource, 'demand'), refillSource = source(s.refillSource, 'refill');
    const startMl = storage, targetMlS = Math.min(demandMlS, maxDeliveryMlS);
    const demandMl = demandMlS * durationS, refillMl = guaranteedRefillMlS * durationS;
    const targetMl = targetMlS * durationS, flowShortfallMl = demandMl - targetMl;
    const availableMl = startMl + refillMl;
    const deliveredMl = Math.min(targetMl, availableMl);
    const storageShortfallMl = targetMl - deliveredMl;
    const spillMl = Math.max(0, availableMl - deliveredMl - capacityMl);
    storage = availableMl - deliveredMl - spillMl;
    // Shortage from flow limit starts immediately; storage shortage starts only
    // after depletion under a strictly positive net draw. Exact end depletion
    // is service complete (zero duration of unmet demand).
    const storageShortfallStartS = storageShortfallMl > 0 ? time + startMl / (targetMlS - guaranteedRefillMlS) : null;
    const flowShortfallStartS = flowShortfallMl > 0 ? time : null;
    const shortfallStartS = flowShortfallStartS ?? storageShortfallStartS;
    if (firstShortfallS === null && shortfallStartS !== null) firstShortfallS = shortfallStartS;
    if (firstStorageShortfallS === null && storageShortfallStartS !== null) firstStorageShortfallS = storageShortfallStartS;
    if (firstFlowShortfallS === null && flowShortfallStartS !== null) firstFlowShortfallS = flowShortfallStartS;
    const residualMl = startMl + refillMl - deliveredMl - spillMl - storage;
    rows.push({startS:time,endS:time+durationS,durationS,demandMlS,guaranteedRefillMlS,demandSource,refillSource,
      startMl,endMl:storage,demandMl,refillMl,deliveredMl,flowShortfallMl,storageShortfallMl,spillMl,
      shortfallStartS,storageShortfallStartS,flowShortfallStartS,residualMl,
      serviceComplete:flowShortfallMl===0 && storageShortfallMl===0});
    time += durationS; totalDemandMl += demandMl; totalRefillMl += refillMl; totalDeliveredMl += deliveredMl;
    totalFlowShortfallMl += flowShortfallMl; totalStorageShortfallMl += storageShortfallMl; totalSpillMl += spillMl;
  }
  const totalShortfallMl = totalFlowShortfallMl + totalStorageShortfallMl;
  const residualMl = initialMl + totalRefillMl - totalDeliveredMl - totalSpillMl - storage;
  const demandResidualMl = totalDemandMl - totalDeliveredMl - totalShortfallMl;
  const balanced = residualMl === 0 && demandResidualMl === 0 && rows.every(r => r.residualMl === 0);
  return {model:raw.basis,capacityMl,initialMl,maxDeliveryMlS,storageSource,deliverySource,durationS:time,finalMl:storage,
    totalDemandMl,totalRefillMl,totalDeliveredMl,totalFlowShortfallMl,totalStorageShortfallMl,totalShortfallMl,totalSpillMl,
    firstShortfallS,firstStorageShortfallS,firstFlowShortfallS,residualMl,demandResidualMl,balanced,rows,
    serviceComplete:balanced && totalShortfallMl===0,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
