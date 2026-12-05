import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MODEL, normalizeModel, evaluate } from '../dist/core/physics.js';
import { comparisonBaseline, modelKey } from '../dist/core/session.js';

test('comparison adopts the current leap year before validating the baseline date', () => {
  const current = normalizeModel({ ...DEFAULT_MODEL, year: 2024, month: 2, day: 29, latitude: -33.86, longitude: 151.2, timezone: 10 });
  const base = comparisonBaseline(DEFAULT_MODEL, current);
  assert.equal(base.year, 2024);
  assert.equal(base.day, 29);
  assert.equal(base.latitude, current.latitude);
  assert.equal(evaluate(base).model.year, 2024);
});

test('common comparison scenario preserves baseline design and stale-result keys change on physics edits', () => {
  const current = normalizeModel({ ...DEFAULT_MODEL, roomDepth: 8, targetFacade: 'S', glassVT: .4, wwr: { ...DEFAULT_MODEL.wwr, W: .2 }, month: 10 });
  const base = comparisonBaseline(DEFAULT_MODEL, current);
  assert.equal(base.roomDepth, 8);
  assert.equal(base.targetFacade, 'S');
  assert.equal(base.month, 10);
  assert.equal(base.glassVT, DEFAULT_MODEL.glassVT);
  assert.equal(base.wwr.W, DEFAULT_MODEL.wwr.W);
  assert.equal(modelKey(DEFAULT_MODEL), modelKey({ ...DEFAULT_MODEL, name: 'Renamed' }));
  assert.notEqual(modelKey(DEFAULT_MODEL), modelKey(current));
});
