import { normalizeModel } from './physics.js';

export function modelKey(model) {
  const { name, version, ...rest } = normalizeModel(model);
  return JSON.stringify(rest);
}

/** Preserve baseline design choices while using one common comparison scenario. */
export function comparisonBaseline(baseline, current) {
  const base = structuredClone(baseline);
  for (const field of ['latitude','longitude','timezone','year','month','day','hour','roomDepth','targetFacade','minDaylight','maxProjection']) base[field] = current[field];
  return normalizeModel(base);
}
