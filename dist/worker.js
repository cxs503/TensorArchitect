import { evaluate, normalizeModel } from './core/physics.js';
import { generateCandidates } from './core/optimizer.js';

const cache = new Map();
function calculated(model) {
  const input = normalizeModel(model);
  const key = JSON.stringify(input);
  if (!cache.has(key)) {
    cache.set(key, evaluate(input));
    if (cache.size > 12) cache.delete(cache.keys().next().value);
  }
  return cache.get(key);
}

self.onmessage = ({ data }) => {
  const { id, kind, model, baseline, key } = data;
  try {
    if (kind === 'evaluate') {
      const evaluation = calculated(model);
      const baselineEvaluation = calculated(baseline);
      self.postMessage({ id, kind, key, evaluation, baselineEvaluation });
    } else if (kind === 'optimize') {
      const search = generateCandidates(model);
      self.postMessage({ id, kind, key, search });
    } else throw new Error('不支持的计算任务。');
  } catch (error) {
    self.postMessage({ id, kind: 'error', key, message: error?.message || '计算未完成，请检查输入。' });
  }
};
