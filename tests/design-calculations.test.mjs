import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {listDesignCalculators, runDesignCalculation} from '../dist/core/design-calculations.js';

const examples = Object.fromEntries(['sensible-room', 'ventilation', 'electrical', 'rainwater', 'pump'].map(name => [name, JSON.parse(fs.readFileSync(new URL('../examples/design-calculations/' + name + '.json', import.meta.url), 'utf8'))]));
const sample = name => structuredClone(examples[name].input);
const result = (name, input = sample(name)) => runDesignCalculation(examples[name].calculatorId, input);
const near = (actual, expected, tolerance = 1e-12) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} differs from ${expected}`);
const invalid = (name, input, path) => assert.throws(() => result(name, input), error => error.code === 'invalid_input' && (!path || error.path === path));

for (const [name, fixture] of Object.entries(examples)) {
  test(name + ': independent hand-derived fixture agrees with declared units', () => {
    const actual = result(name);
    assert.equal(fixture.exampleType, 'synthetic-hand-check');
    for (const [key, expected] of Object.entries(fixture.expected)) near(actual.results[key], expected);
    assert.equal(actual.status, 'calculated');
    for (const key of ['engineeringApproved', 'regulatoryComplianceChecked', 'readyForConstruction']) assert.equal(actual[key], false);
    assert.ok(actual.missing.length > 0); assert.ok(actual.assumptions.length > 0);
    assert.equal(actual.inputEvidence.verified, false);
    assert.equal(actual.inputEvidence.basis.source, fixture.input.basis.source);
    assert.ok(actual.inputEvidence.references.every(item => typeof item.source === 'string' && item.source.trim()));
    assert.ok(actual.methodSources.every(item => item.url.startsWith('https://')));
  });
}

test('catalog examples execute, metadata and calculation inputs remain detached', () => {
  const catalog = listDesignCalculators();
  assert.equal(catalog.length, 5); assert.equal(new Set(catalog.map(item => item.id)).size, 5);
  for (const item of catalog) assert.equal(runDesignCalculation(item.id, item.inputExample).status, 'calculated');
  catalog[0].inputExample.indoorTemperatureC = 999;
  assert.equal(listDesignCalculators()[0].inputExample.indoorTemperatureC, 24);
  const input = sample('sensible-room'), before = structuredClone(input), output = result('sensible-room', input);
  assert.deepEqual(input, before);
  output.input.envelope[0].areaM2 = 99; output.inputEvidence.basis.source = 'changed';
  assert.deepEqual(input, before);
  assert.throws(() => runDesignCalculation('toString', {}), error => error.code === 'unsupported_calculator');
});

test('sensible balance preserves winter signs, interior boundaries and zero-flow input', () => {
  const input = sample('sensible-room');
  input.envelope[0].adjacentTemperatureC = 14; input.outdoorAir.temperatureC = 14;
  let actual = result('sensible-room', input).results;
  near(actual.netSensibleW, -1100); near(actual.sensibleAdditionRequiredW, 1100); near(actual.sensibleRemovalRequiredW, 0);
  input.envelope.push({id: 'interior', areaM2: 5, uValueWPerM2K: 1, adjacentTemperatureC: 20, source: 'independent interior boundary'});
  input.outdoorAir.flowM3S = 0;
  actual = result('sensible-room', input).results;
  near(actual.envelope[1].sensibleW, -20); near(actual.netSensibleW, 80); near(actual.outdoorAir.sensibleW, 0);
  input.gains = []; input.envelope = [{...input.envelope[0], adjacentTemperatureC: 24}];
  actual = result('sensible-room', input).results;
  assert.equal(actual.netSensibleW, 0); assert.equal(actual.sensibleRemovalRequiredW, 0); assert.equal(actual.sensibleAdditionRequiredW, 0);
});

test('sensible input cannot omit surfaces, double-count IDs or silently coerce temperatures', () => {
  for (const value of ['24', null, true, NaN, Infinity, -273.15]) { const input = sample('sensible-room'); input.indoorTemperatureC = value; invalid('sensible-room', input, 'input.indoorTemperatureC'); }
  let input = sample('sensible-room'); input.envelope = []; invalid('sensible-room', input, 'input.envelope');
  input = sample('sensible-room'); input.envelope.push({...input.envelope[0]}); invalid('sensible-room', input, 'input.envelope[1].id');
  input = sample('sensible-room'); delete input.outdoorAir; invalid('sensible-room', input, 'input.outdoorAir');
  input = sample('sensible-room'); input.gains[0].sensibleW = -1; invalid('sensible-room', input, 'input.gains[0].sensibleW');
  input = sample('sensible-room'); input.envelope[0].uValueWPerM2K = -1; invalid('sensible-room', input, 'input.envelope[0].uValueWPerM2K');
});

test('ventilation sum, maximum, person-only and area-only are explicit distinct rules', () => {
  const input = sample('ventilation');
  for (const [combination, expected] of [['sum', 150], ['maximum', 100], ['person-only', 100], ['area-only', 50]]) {
    input.combination = combination; near(result('ventilation', input).results.outdoorAirLS, expected);
  }
  input.occupants = 0; input.combination = 'sum'; near(result('ventilation', input).results.outdoorAirLS, 50);
  input.areaRateLSPerM2 = 0; const zero = result('ventilation', input); assert.equal(zero.results.outdoorAirLS, 0); assert.ok(zero.warnings.length);
  input.combination = undefined; invalid('ventilation', input, 'input.combination');
});

test('ventilation rejects missing rate sources, negative rates and fractional occupants', () => {
  for (const [field, value] of [['occupants', 0.5], ['occupants', '20'], ['areaM2', 0], ['personRateLSPerPerson', -1], ['areaRateLSPerM2', null], ['personRateSource', ''], ['areaRateSource', '']]) {
    const input = sample('ventilation'); input[field] = value; invalid('ventilation', input, 'input.' + field);
  }
});

test('three-phase current and drop use line voltage and single-conductor impedance', () => {
  const input = sample('electrical'); input.phase = 'three-phase-balanced'; input.voltageV = 400;
  input.loads[0].installedRealPowerW = 24000; input.loads[0].demandFactor = 1;
  const actual = result('electrical', input).results;
  near(actual.realPowerW, 24000); near(actual.reactivePowerVar, 18000); near(actual.apparentPowerVA, 30000);
  near(actual.currentA, 43.30127018922193); near(actual.approximateVoltageDropV, 16.5); near(actual.conductorLossW, 1125);
  assert.equal(actual.voltageBasis, 'line-to-line-rms');
});

test('load aggregation sums signed reactive power, not individual kVA or power factors', () => {
  const input = sample('electrical'); input.loads.push({...input.loads[0], id: 'capacitive', reactiveMode: 'leading'});
  const actual = result('electrical', input).results;
  near(actual.realPowerW, 4600); near(actual.reactivePowerVar, 0); near(actual.apparentPowerVA, 4600); near(actual.powerFactor, 1);
  near(actual.currentA, 20); near(actual.approximateVoltageDropV, 8); near(actual.conductorLossW, 160);
  // Each branch item remains 2875 VA; adding them would incorrectly give 5750 VA.
  near(actual.loads[0].apparentPowerVA, 2875); near(actual.loads[1].apparentPowerVA, 2875);
});

test('leading reactive load can produce a signed voltage rise; no-load factor is undefined', () => {
  const input = sample('electrical'); input.loads[0].reactiveMode = 'leading'; input.branch.oneWayResistanceOhm = 0;
  let actual = result('electrical', input).results;
  near(actual.reactivePowerVar, -1725); near(actual.approximateVoltageDropV, -1.5); assert.equal(actual.reactiveMode, 'leading');
  input.loads[0].demandFactor = 0;
  const zero = result('electrical', input); actual = zero.results;
  assert.equal(actual.apparentPowerVA, 0); assert.equal(actual.powerFactor, null); assert.equal(actual.currentA, 0); assert.equal(actual.approximateVoltageDropV, 0); assert.ok(zero.warnings.length);
});

test('electrical input requires demand, displacement factor, topology and branch source', () => {
  for (const [field, value] of [['demandFactor', undefined], ['demandFactor', 1.1], ['powerFactor', 0], ['powerFactor', 1.01], ['powerFactor', '0.8'], ['installedRealPowerW', -1], ['reactiveMode', undefined]]) {
    const input = sample('electrical'); input.loads[0][field] = value; invalid('electrical', input, 'input.loads[0].' + field);
  }
  let input = sample('electrical'); input.phase = 'three-phase-unbalanced'; invalid('electrical', input, 'input.phase');
  input = sample('electrical'); input.loads = []; invalid('electrical', input, 'input.loads');
  input = sample('electrical'); input.branch.oneWayResistanceOhm = -0.1; invalid('electrical', input, 'input.branch.oneWayResistanceOhm');
  input = sample('electrical'); input.branch.source = ''; invalid('electrical', input, 'input.branch.source');
  input = sample('electrical'); input.branch.lengthM = 100; invalid('electrical', input, 'input.branch.lengthM');
});

test('rainwater SI conversion agrees with one litre per millimetre per square metre', () => {
  const input = sample('rainwater'); input.intensityMmPerHour = 3600; input.catchments[0].areaM2 = 1; input.catchments[0].runoffCoefficient = 1;
  const actual = result('rainwater', input).results;
  near(actual.dischargeLS, 1); near(actual.dischargeM3S, 0.001); near(actual.dischargeM3H, 3.6);
});

test('rainwater combines different surfaces by area and preserves explicit zeros', () => {
  const input = sample('rainwater'); input.catchments = [{id: 'a', areaM2: 200, runoffCoefficient: 0.2, source: 'synthetic'}, {id: 'b', areaM2: 800, runoffCoefficient: 0.9, source: 'synthetic'}];
  let actual = result('rainwater', input).results;
  near(actual.areaWeightedRunoffCoefficient, 0.76); near(actual.effectiveAreaM2, 760); near(actual.dischargeM3H, 76);
  input.intensityMmPerHour = 0; const zero = result('rainwater', input); assert.equal(zero.results.dischargeLS, 0); assert.ok(zero.warnings.length);
  for (const value of [-0.01, 1.01, '0.8', null]) { input.catchments[0].runoffCoefficient = value; invalid('rainwater', input, 'input.catchments[0].runoffCoefficient'); }
  input.catchments = []; invalid('rainwater', input, 'input.catchments');
});

test('pump efficiency cascade conserves energy including mechanical transmission loss', () => {
  const input = sample('pump'); input.driveEfficiency = 0.95;
  const actual = result('pump', input).results;
  near(actual.pumpShaftPowerW, 2452.5); near(actual.motorShaftPowerW, 2581.578947368421); near(actual.electricalInputPowerW, 2868.421052631579);
  near(actual.hydraulicPowerW + actual.pumpLossW + actual.driveLossW + actual.motorLossW, actual.electricalInputPowerW);
  input.pumpEfficiency = 1; input.motorEfficiency = 1; input.driveEfficiency = 1;
  near(result('pump', input).results.electricalInputPowerW, 1962);
});

test('pump requires explicit efficiencies and distinguishes zero hydraulic work from motor idle power', () => {
  for (const field of ['pumpEfficiency', 'motorEfficiency', 'driveEfficiency']) for (const value of [undefined, 0, -0.1, 1.1, '0.9']) { const input = sample('pump'); input[field] = value; invalid('pump', input, 'input.' + field); }
  let input = sample('pump'); input.flowM3S = 0; const zero = result('pump', input); assert.equal(zero.results.electricalInputPowerW, 0); assert.ok(zero.warnings.length);
  input = sample('pump'); input.totalHeadM = -1; invalid('pump', input, 'input.totalHeadM');
  input = sample('pump'); delete input.gravityMS2; invalid('pump', input, 'input.gravityMS2');
});

test('all tools reject empty input, unknown fields, absent evidence and nonfinite output', () => {
  for (const name of Object.keys(examples)) {
    invalid(name, {}); invalid(name, null); invalid(name, []);
    let input = sample(name); input.basis.source = ''; invalid(name, input, 'input.basis.source');
    input = sample(name); input.engineeringApproved = true; invalid(name, input, 'input.engineeringApproved');
    input = sample(name); input.basis.date = '2026-02-30'; invalid(name, input, 'input.basis.date');
    input = sample(name); input.basis.sourceDocumentHash = 'not-a-sha'; invalid(name, input, 'input.basis.sourceDocumentHash');
  }
  const input = sample('sensible-room'); input.envelope[0].uValueWPerM2K = 1e308;
  assert.throws(() => result('sensible-room', input), error => error.code === 'non_finite_result');
});

test('recorded document hash and confirmer are traceable evidence, never automatic approval', () => {
  const input = sample('pump'); input.basis = {...input.basis, sourceDocumentHash: 'AB'.repeat(32), confirmedBy: 'input recorder', date: '2026-12-07'};
  const actual = result('pump', input);
  assert.equal(actual.inputEvidence.basis.sourceDocumentHash, 'ab'.repeat(32)); assert.equal(actual.inputEvidence.basis.confirmedBy, 'input recorder');
  assert.equal(actual.inputEvidence.verified, false); assert.equal(actual.engineeringApproved, false);
});
