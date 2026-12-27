import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import './energy/fan-minimum-run-dispatch.test.mjs';
import {MAX_OPERATIONAL_ENERGY_STEPS, normalizeOperationalEnergyInput, calculateOperationalEnergy, compareOperationalEnergy, exportOperationalEnergyHTML} from '../dist/core/operational-energy.js';

const fixture = name => JSON.parse(fs.readFileSync(new URL('../examples/engineering/energy-' + name + '.json', import.meta.url), 'utf8'));
const near = (actual, expected, tolerance = 1e-11) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
const invalid = (input, path) => assert.throws(() => calculateOperationalEnergy(input), e => e.code === 'invalid_input' && (!path || e.path === path));
const incompatible = (a, b, path) => assert.throws(() => compareOperationalEnergy(a, b), e => e.code === 'incomparable_boundaries' && (!path || e.path === path));

test('three-hour hand calculation: dispatch uses interval duration and gross imports', () => {
  const r = calculateOperationalEnergy(fixture('design')), t = r.results.totals;
  // First hour: 8/4 + (0.2+0.1+0.5+0.4+0.3) = 3.5 kW, no PV.
  // Next two hours: 12/3+1.5 = 5.5 kW; PV 8, export 1, curtail 1.5 kW.
  const expected = {deliveredHeatingKWh: 8, deliveredCoolingKWh: 24, heatingElectricityKWh: 2, coolingElectricityKWh: 8, fansElectricityKWh: 0.6, pumpsElectricityKWh: 0.3, lightingElectricityKWh: 1.5, equipmentElectricityKWh: 1.2, otherElectricityKWh: 0.9, electricDemandKWh: 14.5, gridImportKWh: 3.5, districtHeatImportKWh: 0, pvAvailableKWh: 16, pvSelfUseKWh: 11, pvExportKWh: 2, pvCurtailedKWh: 3, grossPurchasedFinalEnergyKWh: 3.5, operationalKgCO2e: 1.75};
  for (const [key, value] of Object.entries(expected)) near(t[key], value);
  near(r.results.eui.grossPurchasedFinalEnergyKWhM2, 0.035);
  near(r.results.peaks.electricDemandKW, 5.5);
  near(r.results.peaks.gridImportKW, 3.5);
  assert.equal(r.coverage.periodStatus, 'partial-period');
  assert.equal(r.coverage.completeDeclaredPeriod, true);
  assert.equal(r.coverage.annualized, false);
  assert.equal(r.results.eui.annualKWhM2, null);
  assert.equal(r.results.carbon.exportCreditKgCO2e, 0);
});

test('PV export never offsets a different interval grid import or its carbon', () => {
  const p = fixture('design'); p.systems.photovoltaic.maximumExportKW = 100;
  const r = calculateOperationalEnergy(p);
  near(r.results.totals.pvExportKWh, 5); near(r.results.totals.pvCurtailedKWh, 0);
  near(r.results.totals.gridImportKWh, 3.5); near(r.results.carbon.operationalKgCO2e, 1.75);
  assert.ok(r.results.totals.gridImportKWh < r.results.totals.pvExportKWh);
});

test('fixed-demand comparison distinguishes efficiency from purchased-energy displacement', () => {
  const r = compareOperationalEnergy(fixture('baseline'), fixture('design'));
  near(r.metrics.electricDemandKWh.baseline, 20.5);
  near(r.metrics.electricDemandKWh.design, 14.5);
  near(r.metrics.electricDemandKWh.reductionFraction, 6 / 20.5);
  near(r.metrics.gridImportKWh.reductionFraction, 17 / 20.5);
  near(r.metrics.operationalKgCO2e.baseline, 10.25);
  near(r.metrics.operationalKgCO2e.design, 1.75);
  near(r.metrics.operationalKgCO2e.reductionFraction, 8.5 / 10.25);
  assert.equal(r.metrics.districtHeatImportKWh.reductionFraction, null);
  assert.equal(r.comparisonChecks.evidenceVerified, false);
  assert.equal(r.scope, 'fixed-demand-system-supply');
});

test('district heat uses useful-delivered heat divided by efficiency exactly once', () => {
  const r = calculateOperationalEnergy(fixture('district-heat'));
  near(r.results.totals.deliveredHeatingKWh, 12); near(r.results.totals.districtHeatImportKWh, 15);
  near(r.results.totals.districtHeatLossKWh, 3); near(r.results.totals.heatingElectricityKWh, 0);
  near(r.results.totals.gridImportKWh, 1.5); near(r.results.totals.grossPurchasedFinalEnergyKWh, 16.5);
  near(r.results.totals.districtHeatKgCO2e, 3); near(r.results.totals.operationalKgCO2e, 3.75);
});

test('electrical and PV balances conserve each reported interval and total', () => {
  const r = calculateOperationalEnergy(fixture('design'));
  for (const s of r.results.steps) {
    near(s.electricDemandKWh, s.gridImportKWh + s.pvSelfUseKWh);
    near(s.pvAvailableKWh, s.pvSelfUseKWh + s.pvExportKWh + s.pvCurtailedKWh);
    near(s.electricDemandKWh, s.heatingElectricityKWh + s.coolingElectricityKWh + s.fansElectricityKWh + s.pumpsElectricityKWh + s.lightingElectricityKWh + s.equipmentElectricityKWh + s.otherElectricityKWh);
  }
  near(r.results.balances.electricityResidualKWh, 0); near(r.results.balances.photovoltaicResidualKWh, 0);
});

test('complete fixed-offset calendar years distinguish normal and leap years', () => {
  for (const [year, hours] of [[2025, 8760], [2024, 8784]]) {
    const p = fixture('design'); p.period = {start: `${year}-01-01T00:00:00+08:00`, end: `${year + 1}-01-01T00:00:00+08:00`};
    p.steps = [{...p.steps[0], ...p.period}];
    const r = calculateOperationalEnergy(p);
    assert.equal(r.coverage.periodStatus, 'annual'); assert.equal(r.coverage.calendarYear, year);
    near(r.coverage.suppliedHours, hours); near(r.results.totals.gridImportKWh, 3.5 * hours);
    near(r.results.eui.annualKWhM2, 3.5 * hours / 100);
    assert.ok(r.limitations.some(x => x.includes('不证明负荷')));
  }
});

test('a complete rolling year that does not follow the calendar is not labelled annual', () => {
  const p = fixture('design'); p.period = {start: '2025-02-01T00:00:00Z', end: '2026-02-01T00:00:00Z'};
  p.steps = [{...p.steps[0], ...p.period}];
  const r = calculateOperationalEnergy(p);
  near(r.coverage.suppliedHours, 8760); assert.equal(r.coverage.periodStatus, 'partial-period'); assert.equal(r.results.eui.annualKWhM2, null);
});

test('missing beginning, internal and end intervals stay missing and unannualized', () => {
  const p = fixture('design'); p.period.start = '2025-12-31T23:00:00+08:00'; p.period.end = '2026-01-01T05:00:00+08:00';
  p.steps[1].start = '2026-01-01T02:00:00+08:00';
  const r = calculateOperationalEnergy(p);
  near(r.coverage.declaredHours, 6); near(r.coverage.suppliedHours, 2); near(r.coverage.missingHours, 4);
  assert.equal(r.coverage.gaps.length, 3); assert.equal(r.coverage.completeDeclaredPeriod, false);
  near(r.results.totals.electricDemandKWh, 9); assert.equal(r.results.eui.annualKWhM2, null);
});

test('missing hours inside a nominal annual period cannot receive annual status', () => {
  const p = fixture('design'); p.period = {start: '2026-01-01T00:00:00+08:00', end: '2027-01-01T00:00:00+08:00'};
  const r = calculateOperationalEnergy(p);
  assert.equal(r.coverage.calendarYear, 2026); assert.equal(r.coverage.periodStatus, 'partial-period');
  near(r.coverage.missingHours, 8757); near(r.results.totals.gridImportKWh, 3.5);
});

test('invalid dates, floating timestamps and malformed offsets are rejected', () => {
  for (const value of ['2026-02-30T00:00:00Z', '2026-00-01T00:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T00:00:60Z', '2026-01-01T00:00:00', '2026-01-01T00:00:00+14:01', '2026-01-01T00:00:00+08:99', '2026-01-01T00:00Z']) {
    const p = fixture('design'); p.period.start = value; invalid(p, 'input.period.start');
  }
  const p = fixture('design'); p.basis.date = '2026-02-30'; invalid(p, 'input.basis.date');
});

test('overlapping, reversed, duplicate and outside-period intervals are rejected', () => {
  let p = fixture('design'); p.steps.reverse(); invalid(p, 'input.steps[1].start');
  p = fixture('design'); p.steps[1].start = '2026-01-01T00:30:00+08:00'; invalid(p, 'input.steps[1].start');
  p = fixture('design'); p.steps[1].id = p.steps[0].id; invalid(p, 'input.steps[1].id');
  p = fixture('design'); p.steps[0].end = p.steps[0].start; invalid(p, 'input.steps[0]');
  p = fixture('design'); p.steps[0].start = '2025-12-31T23:59:59+08:00'; invalid(p, 'input.steps[0]');
  p = fixture('design'); p.period.end = '2028-01-01T00:00:00+08:00'; invalid(p, 'input.period');
});

test('numerically equal instants with different timezone notation compare consistently', () => {
  const a = fixture('baseline'), b = fixture('design');
  for (const key of ['start', 'end']) b.period[key] = new Date(b.period[key]).toISOString();
  for (const s of b.steps) for (const key of ['start', 'end']) s[key] = new Date(s[key]).toISOString();
  near(compareOperationalEnergy(a, b).metrics.gridImportKWh.design, 3.5);
});

test('none systems require explicit zero demand and null performance', () => {
  const p = fixture('design'); p.systems.heating.carrier = 'none'; p.systems.cooling.carrier = 'none';
  for (const s of p.steps) { s.heatingDemandKW = 0; s.coolingDemandKW = 0; s.heatingPerformanceRatio = null; s.coolingPerformanceRatio = null; }
  near(calculateOperationalEnergy(p).results.totals.electricDemandKWh, 4.5);
  p.steps[0].heatingDemandKW = 1; invalid(p, 'input.steps[0].heatingPerformanceRatio');
  p.steps[0].heatingDemandKW = 0; p.steps[0].heatingPerformanceRatio = 1; invalid(p, 'input.steps[0].heatingPerformanceRatio');
});

test('input ratios, powers and carbon factors are finite, explicit and uncoerced', () => {
  for (const value of [null, '8', true, -1, NaN, Infinity]) { const p = fixture('design'); p.steps[0].heatingDemandKW = value; invalid(p, 'input.steps[0].heatingDemandKW'); }
  for (const value of [undefined, 0, -1, null, '4', Infinity, 101]) { const p = fixture('design'); p.steps[0].heatingPerformanceRatio = value; invalid(p, 'input.steps[0].heatingPerformanceRatio'); }
  for (const key of ['gridCarbonKgCO2ePerKWh', 'districtHeatCarbonKgCO2ePerKWh']) { const p = fixture('design'); delete p.steps[0][key]; invalid(p, 'input.steps[0].' + key); }
  let p = fixture('district-heat'); p.steps[0].heatingPerformanceRatio = 1.1; invalid(p, 'input.steps[0].heatingPerformanceRatio');
  p = fixture('design'); p.boundary.floorAreaM2 = 0; invalid(p, 'input.boundary.floorAreaM2');
  p = fixture('design'); p.systems.photovoltaic.maximumExportKW = -1; invalid(p, 'input.systems.photovoltaic.maximumExportKW');
});

test('missing sources and unknown energy fields cannot be silently filled', () => {
  let p = fixture('design'); p.basis.source = ''; invalid(p, 'input.basis.source');
  p = fixture('design'); p.steps[0].source = ''; invalid(p, 'input.steps[0].source');
  p = fixture('design'); delete p.steps[0].electricLoadsKW.fans; invalid(p, 'input.steps[0].electricLoadsKW.fans');
  p = fixture('design'); p.steps[0].electricLoadsKW.heating = 2; invalid(p, 'input.steps[0].electricLoadsKW.heating');
  p = fixture('design'); p.steps[0].gridImportKW = 999; invalid(p, 'input.steps[0].gridImportKW');
  p = fixture('design'); p.steps[0].carbonFactorSource = ''; invalid(p, 'input.steps[0].carbonFactorSource');
  p = fixture('design'); p.engineeringApproved = true; invalid(p, 'input.engineeringApproved');
  p = fixture('design'); p.basis.sourceDocumentHash = 'wrong'; invalid(p, 'input.basis.sourceDocumentHash');
});

test('bounded step count and finite-result failures precede deliverable output', () => {
  let p = fixture('design'); p.steps = []; invalid(p, 'input.steps');
  p = fixture('design'); p.steps = Array(MAX_OPERATIONAL_ENERGY_STEPS + 1).fill(p.steps[0]); invalid(p, 'input.steps');
  p = fixture('design'); p.steps[0].heatingDemandKW = 1e308; p.steps[0].heatingPerformanceRatio = 1e-100;
  assert.throws(() => calculateOperationalEnergy(p), e => e.code === 'non_finite_result');
});

test('normalization is idempotent and does not alias or mutate supplied records', () => {
  const p = fixture('design'), before = structuredClone(p), n = normalizeOperationalEnergyInput(p);
  assert.deepEqual(normalizeOperationalEnergyInput(n), n);
  const r = calculateOperationalEnergy(p); assert.deepEqual(p, before);
  r.input.steps[0].electricLoadsKW.fans = 999; r.inputEvidence.boundary.weatherKey = 'changed';
  assert.deepEqual(p, before); assert.equal(calculateOperationalEnergy(before).inputHash, calculateOperationalEnergy(p).inputHash);
  n.steps[0].heatingDemandKW = 9; assert.notEqual(calculateOperationalEnergy(n).inputHash, calculateOperationalEnergy(p).inputHash);
});

test('approval flags stay false even with recorded confirmer and source hash', () => {
  const p = fixture('design'); p.basis.confirmedBy = 'input recorder'; p.basis.sourceDocumentHash = 'AB'.repeat(32);
  const r = calculateOperationalEnergy(p); assert.equal(r.inputEvidence.verified, false);
  assert.equal(r.input.basis.sourceDocumentHash, 'ab'.repeat(32));
  for (const key of ['engineeringApproved', 'regulatoryComplianceChecked', 'readyForConstruction']) assert.equal(r[key], false);
});

test('comparison rejects area, climate, use, service or period mismatches', () => {
  for (const key of ['floorAreaM2', 'weatherKey', 'useProfileKey', 'thermalServiceKey']) {
    const a = fixture('baseline'), b = fixture('design'); b.boundary[key] = key === 'floorAreaM2' ? 101 : 'different'; incompatible(a, b, 'boundary.' + key);
  }
  const a = fixture('baseline'), b = fixture('design'); b.period.end = '2026-01-01T04:00:00+08:00'; incompatible(a, b, 'period.end');
});

test('comparison rejects lowered service loads, altered time grid and external carbon changes', () => {
  for (const key of ['heatingDemandKW', 'coolingDemandKW', 'gridCarbonKgCO2ePerKWh', 'districtHeatCarbonKgCO2ePerKWh']) {
    const a = fixture('baseline'), b = fixture('design'); b.steps[0][key] += 1; incompatible(a, b, 'steps[0].' + key);
  }
  for (const key of ['fans', 'pumps', 'lighting', 'equipment', 'other']) {
    const a = fixture('baseline'), b = fixture('design'); b.steps[0].electricLoadsKW[key] = 0; incompatible(a, b, 'steps[0].electricLoadsKW.' + key);
  }
  let a = fixture('baseline'), b = fixture('design'); b.steps.pop(); incompatible(a, b, 'steps');
  a = fixture('baseline'); b = fixture('design'); b.steps[1].start = '2026-01-01T02:00:00+08:00'; incompatible(a, b, 'steps[1].start');
});

test('supply carrier can change with identical demand and common carbon-factor context', () => {
  const a = fixture('district-heat'), b = structuredClone(a); b.id = 'electric-alternative'; b.systems.heating.carrier = 'electricity'; b.steps[0].heatingPerformanceRatio = 4;
  const r = compareOperationalEnergy(a, b);
  near(r.metrics.districtHeatImportKWh.baseline, 15); near(r.metrics.districtHeatImportKWh.design, 0);
  near(r.metrics.gridImportKWh.design, 4.5); near(r.metrics.operationalKgCO2e.design, 2.25);
});

test('zero reference quantities produce null relative change, never infinity', () => {
  const a = fixture('design'); a.systems.heating.carrier = 'none'; a.systems.cooling.carrier = 'none';
  for (const s of a.steps) { s.heatingDemandKW = 0; s.coolingDemandKW = 0; s.heatingPerformanceRatio = null; s.coolingPerformanceRatio = null; s.electricLoadsKW = {fans: 0, pumps: 0, lighting: 0, equipment: 0, other: 0}; s.pvGenerationKW = 0; }
  const b = structuredClone(a), r = compareOperationalEnergy(a, b);
  for (const m of Object.values(r.metrics)) assert.equal(m.reductionFraction, null);
  assert.equal(r.baseline.results.photovoltaic.selfConsumptionFraction, null);
  assert.equal(r.baseline.results.photovoltaic.demandCoveredFraction, null);
});

test('splitting a constant interval conserves energy and carbon', () => {
  const a = fixture('design'), b = structuredClone(a);
  b.steps = [b.steps[0], {...b.steps[1], id: 'hour-2', end: '2026-01-01T02:00:00+08:00'}, {...b.steps[1], id: 'hour-3', start: '2026-01-01T02:00:00+08:00'}];
  const ar = calculateOperationalEnergy(a), br = calculateOperationalEnergy(b);
  for (const key of Object.keys(ar.results.totals)) near(ar.results.totals[key], br.results.totals[key]);
});

test('printable report recalculates inputs, escapes text and preserves all interval rows', () => {
  const p = fixture('design'); p.name = '<img src=x onerror=alert(1)>'; p.basis.source = '<script>alert(1)</script>';
  const html = exportOperationalEnergyHTML(p);
  assert.ok(html.includes('&lt;img')); assert.ok(html.includes('&lt;script&gt;')); assert.ok(!html.includes('<script>')); assert.ok(!html.includes('<img src=x'));
  for (const s of p.steps) assert.ok(html.includes(s.id));
  assert.ok(html.includes('partial-period')); assert.ok(html.includes('可复算输入'));
  const combined = exportOperationalEnergyHTML({baseline: fixture('baseline'), design: fixture('design')}); assert.ok(combined.includes('固定需求方案比较'));
  assert.throws(() => exportOperationalEnergyHTML(calculateOperationalEnergy(p)), e => e.code === 'invalid_input');
});

// Integration: include merged specialist regressions in the existing root gate.
import './energy/cooling-performance.test.mjs';

// Integration: include specialist suite in the existing root regression gate.
import './energy/hourly-fan-duty.test.mjs';

// Integration: exercise per-terminal annual fan service in the normal root gate.
import './energy/hourly-terminal-fan-duty.test.mjs';

// Integration: register the terminal fan mode optimization regression.
import './energy/terminal-fan-mode-optimization.test.mjs';

// Integration: include independent dynamic partition energy regression in root verification.
import './energy/dynamic-partition-energy.test.mjs';

// Integration: replay a named fan into the same current-BIM partition ledger.
import "./energy/fan-partition-production.test.mjs";
