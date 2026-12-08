import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateBuildingThermal, normalizeBuildingThermalInput, buildThermalOperationalEnergyInput, listBuildingThermalTools, runBuildingThermalTool} from '../dist/core/building-thermal-tools.js';
import {calculateOperationalEnergy} from '../dist/core/operational-energy.js';

const near = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const source = 'Independent synthetic analytical case, no actual project or normative coefficients.';
function model({hours = 1, initial = 20, capacity = 3600000, conductance = 100, outdoor = 0, gain = 0, heating = {setpointC: null, capacityW: 0}, cooling = {setpointC: null, capacityW: 0}} = {}) {
  const n = structuredClone(listBuildingThermalTools()[0].inputExample);
  n.id = 'independent-one-zone'; n.name = 'Independent one-zone synthetic case';
  n.period = {start: '2026-01-01T00:00:00+08:00', end: new Date(Date.parse('2026-01-01T00:00:00+08:00') + hours * 3600000).toISOString()};
  n.nodes = [{id: 'Z', name: 'Zone', kind: 'zone', heatCapacityJPerK: capacity, initialTemperatureC: initial, floorAreaM2: 100, source}];
  n.boundaries = [{id: 'O', name: 'Outdoor', source}];
  n.conductances = conductance ? [{id: 'G', fromNodeId: 'Z', toNodeId: null, boundaryId: 'O', conductanceWPerK: conductance, source}] : [];
  n.airflows = []; n.solarApertures = [];
  n.solver.maximumStepSeconds = 60; n.solver.temperatureToleranceC = 0.01; n.solver.maxRefinements = 4;
  n.steps = [{id: 's1', ...n.period, source, boundaryTemperatures: [{boundaryId: 'O', temperatureC: outdoor}], nodeGains: [{nodeId: 'Z', internalSensibleW: gain, absorbedSolarW: 0, source}], airflowConditions: [], solarConditions: [], zoneControls: [{zoneId: 'Z', heating, cooling, source}]}];
  return n;
}
function accountFor(thermal) {
  const a = structuredClone(listBuildingThermalTools()[1].inputExample.accounting);
  a.steps = thermal.steps.map(s => ({...a.steps[0], thermalStepId: s.id}));
  return a;
}

test('free-decay RC network converges toward the exact continuous exponential, with correct energy sign', () => {
  const n = model(), r = simulateBuildingThermal(n);
  assert.equal(r.status, 'calculated');
  const exact = 20 * Math.exp(-100 * 3600 / 3600000);
  assert.ok(Math.abs(r.results.finalNodeTemperaturesC[0] - exact) < 0.001);
  assert.equal(r.results.totals.deliveredHeatingKWh, 0);
  near(r.results.totals.storedChangeKWh, r.results.totals.boundaryConductionKWh, 1e-10);
  assert.ok(r.results.totals.boundaryConductionKWh < 0);
  assert.ok(r.numerical.maxSubstepBalanceRelativeResidual < 1e-10);
  assert.ok(r.numerical.comparisons.length > 0);
});

test('constant gain approaches its analytical forced RC response without creating HVAC energy', () => {
  const n = model({hours: 5, initial: 10, outdoor: 0, gain: 500, capacity: 3600000, conductance: 100}), r = simulateBuildingThermal(n);
  const exact = 5 + (10 - 5) * Math.exp(-100 * 5 * 3600 / 3600000);
  assert.ok(Math.abs(r.results.finalNodeTemperaturesC[0] - exact) < 0.001);
  near(r.results.totals.gainsKWh, 2.5);
  near(r.results.totals.deliveredCoolingKWh, 0);
  near(r.results.totals.balanceResidualKWh, 0);
});

test('steady thermostat load is obtained from heat balance, including an explicit source', () => {
  const n = model({initial: 20, outdoor: 0, gain: 500, heating: {setpointC: 20, capacityW: null}}), r = simulateBuildingThermal(n);
  near(r.results.finalNodeTemperaturesC[0], 20);
  near(r.results.totals.deliveredHeatingKWh, 1.5);
  near(r.results.totals.peakSimultaneousHeatingW, 1500);
  near(r.results.totals.gainsKWh, 0.5);
  near(r.results.totals.boundaryConductionKWh, -2);
  near(r.results.totals.storedChangeKWh, 0);
  assert.equal(r.results.zones[0].heatingUnmetHours, 0);
});

test('explicit finite heating capacity preserves unmet temperatures and never invents provided service', () => {
  const n = model({initial: 20, outdoor: 0, heating: {setpointC: 20, capacityW: 1000}}), r = simulateBuildingThermal(n);
  const exact = 10 + 10 * Math.exp(-0.1);
  near(r.results.totals.deliveredHeatingKWh, 1);
  assert.ok(Math.abs(r.results.finalNodeTemperaturesC[0] - exact) < 0.001);
  near(r.results.zones[0].heatingUnmetHours, 1);
  assert.ok(r.results.zones[0].heatingUnmetDegreeHours > 0);
  assert.ok(r.issues.some(i => i.id === 'capacity-unmet'));
  const energy = calculateOperationalEnergy(buildThermalOperationalEnergyInput(r, accountFor(n)));
  near(energy.results.totals.deliveredHeatingKWh, 1);
});

test('steady cooling uses positive delivered cooling and negative signed heat input', () => {
  const n = model({initial: 26, outdoor: 35, gain: 600, cooling: {setpointC: 26, capacityW: 2000}}), r = simulateBuildingThermal(n);
  near(r.results.finalNodeTemperaturesC[0], 26);
  near(r.results.totals.deliveredHeatingKWh, 0);
  near(r.results.totals.deliveredCoolingKWh, 1.5);
  near(r.results.totals.balanceResidualKWh, 0);
});

test('air exchange and sensible recovery have distinct explicit effects', () => {
  const n = model({conductance: 0, heating: {setpointC: 20, capacityW: null}});
  n.airflows = [{id: 'A', zoneId: 'Z', boundaryId: 'O', source}];
  n.steps[0].airflowConditions = [{airflowId: 'A', volumeFlowM3S: 0.1, sensibleRecoveryEffectiveness: 0.75, source}];
  const r = simulateBuildingThermal(n);
  // 0.1 m³/s × 1.2 kg/m³ × 1000 J/kg/K × (1−0.75) × 20 K = 600 W.
  near(r.results.totals.deliveredHeatingKWh, 0.6);
  near(r.results.totals.airflowKWh, -0.6);
  n.steps[0].airflowConditions[0].sensibleRecoveryEffectiveness = 0;
  near(simulateBuildingThermal(n).results.totals.deliveredHeatingKWh, 2.4);
});

test('solar irradiance, effective gain and shading are multiplied once and applied to the receiving node', () => {
  const n = model({conductance: 0, initial: 26, cooling: {setpointC: 26, capacityW: null}});
  n.solarApertures = [{id: 'W', receivingNodeId: 'Z', areaM2: 5, effectiveGainFactor: 0.4, source}];
  n.steps[0].solarConditions = [{apertureId: 'W', incidentIrradianceWPerM2: 500, shadingFactor: 0.5, source}];
  const r = simulateBuildingThermal(n);
  near(r.results.totals.gainsKWh, 0.5);
  near(r.results.totals.deliveredCoolingKWh, 0.5);
  near(r.results.finalNodeTemperaturesC[0], 26);
});

test('interzone conduction conserves total energy in an isolated unequal-capacitance network', () => {
  const n = model({conductance: 0});
  n.boundaries = []; n.steps[0].boundaryTemperatures = [];
  n.nodes.push({id: 'M', name: 'Mass', kind: 'mass', heatCapacityJPerK: 7200000, initialTemperatureC: 10, source});
  n.steps[0].nodeGains.push({nodeId: 'M', internalSensibleW: 0, absorbedSolarW: 0, source});
  n.conductances = [{id: 'ZM', fromNodeId: 'Z', toNodeId: 'M', boundaryId: null, conductanceWPerK: 200, source}];
  const r = simulateBuildingThermal(n), [tz, tm] = r.results.finalNodeTemperaturesC;
  near(3600000 * tz + 7200000 * tm, 3600000 * 20 + 7200000 * 10, 1e-12);
  const difference = 10 * Math.exp(-200 * (1 / 3600000 + 1 / 7200000) * 3600);
  assert.ok(Math.abs((tz - tm) - difference) < 0.004);
  near(r.results.totals.storedChangeKWh, 0);
});

test('two coupled thermostats are solved simultaneously and heating/cooling are not netted', () => {
  const n = model({conductance: 0, initial: 20, heating: {setpointC: 20, capacityW: 2000}, gain: -1000});
  n.nodes.push({id: 'Z2', name: 'Zone 2', kind: 'zone', heatCapacityJPerK: 3600000, initialTemperatureC: 26, floorAreaM2: 50, source});
  n.conductances = [{id: 'ZZ', fromNodeId: 'Z', toNodeId: 'Z2', boundaryId: null, conductanceWPerK: 100, source}];
  n.steps[0].nodeGains.push({nodeId: 'Z2', internalSensibleW: 2000, absorbedSolarW: 0, source});
  n.steps[0].zoneControls.push({zoneId: 'Z2', heating: {setpointC: null, capacityW: 0}, cooling: {setpointC: 26, capacityW: 3000}, source});
  const r = simulateBuildingThermal(n);
  // 600 W flows from zone 2 to zone 1. Heat=1000−600=400 W; cool=2000−600=1400 W.
  near(r.results.totals.deliveredHeatingKWh, 0.4);
  near(r.results.totals.deliveredCoolingKWh, 1.4);
  near(r.results.finalNodeTemperaturesC[0], 20);
  near(r.results.finalNodeTemperaturesC[1], 26);
  const a = accountFor(n), e = calculateOperationalEnergy(buildThermalOperationalEnergyInput(r, a));
  near(e.results.totals.heatingElectricityKWh, 0.4 / 3);
  near(e.results.totals.coolingElectricityKWh, 1.4 / 3);
});

test('a mass-node envelope in a steady series network has the independently computed equivalent conductance', () => {
  const n = model({conductance: 0, heating: {setpointC: 20, capacityW: null}});
  n.nodes.push({id: 'M', name: 'Wall mass', kind: 'mass', heatCapacityJPerK: 3600000, initialTemperatureC: 10, source});
  n.steps[0].nodeGains.push({nodeId: 'M', internalSensibleW: 0, absorbedSolarW: 0, source});
  n.conductances = [{id: 'ZM', fromNodeId: 'Z', toNodeId: 'M', boundaryId: null, conductanceWPerK: 200, source}, {id: 'MO', fromNodeId: 'M', toNodeId: null, boundaryId: 'O', conductanceWPerK: 200, source}];
  const r = simulateBuildingThermal(n);
  near(r.results.totals.deliveredHeatingKWh, 2);
  near(r.results.finalNodeTemperaturesC[1], 10);
});

test('schedule transitions preserve thermal state and actual interval durations', () => {
  const n = model({conductance: 0, gain: 1000});
  n.period.end = '2026-01-01T03:00:00+08:00';
  n.steps.push({...structuredClone(n.steps[0]), id: 's2', start: n.steps[0].end, end: n.period.end});
  n.steps[1].nodeGains[0].internalSensibleW = -500;
  const r = simulateBuildingThermal(n);
  near(r.results.steps[0].nodeTemperaturesC[0], 21);
  near(r.results.finalNodeTemperaturesC[0], 20);
  near(r.results.steps[1].hours, 2);
  near(r.results.totals.gainsKWh, 0);
  assert.equal(r.coverage.periodStatus, 'partial-period'); assert.equal(r.coverage.annualized, false);
});

test('actual full fixed-offset calendar coverage is recognized without repeating a typical day', () => {
  const n = model({conductance: 0});
  n.period = {start: '2024-01-01T00:00:00+08:00', end: '2025-01-01T00:00:00+08:00'};
  n.steps[0] = {...n.steps[0], ...n.period}; n.solver.maximumStepSeconds = 86400;
  const r = simulateBuildingThermal(n);
  assert.equal(r.coverage.periodStatus, 'annual'); assert.equal(r.coverage.calendarYear, 2024);
  assert.equal(r.coverage.simulatedHours, 8784); assert.equal(r.coverage.annualized, false);
  assert.equal(r.results.steps.length, 1);
  assert.ok(r.limitations.some(x => x.includes('内部细分不会补回')));
});

test('coarse-step refinement failure preserves numeric results and prevents energy accounting', () => {
  const n = model({capacity: 360000, conductance: 100});
  n.solver.maximumStepSeconds = 3600; n.solver.maxRefinements = 1; n.solver.temperatureToleranceC = 1e-8;
  const r = simulateBuildingThermal(n);
  assert.equal(r.status, 'failed'); assert.equal(r.numerical.converged, false);
  assert.equal(r.results.steps.length, 1); assert.ok(Number.isFinite(r.results.finalNodeTemperaturesC[0]));
  assert.ok(r.numerical.comparisons[0].maximumEndTemperatureDifferenceC > 0.1);
  assert.throws(() => buildThermalOperationalEnergyInput(r, accountFor(n)), e => e.code === 'thermal_result_not_usable');
  const tool = runBuildingThermalTool('energy.building-thermal.account', {thermal: n, accounting: accountFor(n)});
  assert.equal(tool.status, 'failed'); assert.equal(tool.results.energy, null); assert.equal(tool.results.accountingPerformed, false);
});

test('control nonconvergence retains the attempted temperatures, powers and residual without completing the interval', () => {
  const n = model({conductance: 0, heating: {setpointC: 20, capacityW: null}, gain: -1000});
  n.nodes.push({id: 'Z2', name: 'Zone 2', kind: 'zone', heatCapacityJPerK: 3600000, initialTemperatureC: 20, floorAreaM2: 50, source});
  n.conductances = [{id: 'ZZ', fromNodeId: 'Z', toNodeId: 'Z2', boundaryId: null, conductanceWPerK: 1e6, source}];
  n.steps[0].nodeGains.push({nodeId: 'Z2', internalSensibleW: -2000, absorbedSolarW: 0, source});
  n.steps[0].zoneControls.push({zoneId: 'Z2', heating: {setpointC: 20, capacityW: null}, cooling: {setpointC: null, capacityW: 0}, source});
  n.solver.maxControlIterations = 1;
  const r = simulateBuildingThermal(n);
  assert.equal(r.status, 'failed'); assert.equal(r.numerical.failure.code, 'control_not_converged');
  assert.equal(r.results.steps.length, 0); assert.equal(r.coverage.simulatedHours, 0);
  assert.ok(r.numerical.failure.partialInterval.nodeTemperaturesC.every(Number.isFinite));
  assert.ok(r.numerical.failure.partialInterval.controlResidualW > n.solver.controlPowerToleranceW);
});

test('oversized substepping stops with an audited failure rather than silently truncating a period', () => {
  const n = model(); n.solver.maximumStepSeconds = 1e-9;
  const r = simulateBuildingThermal(n);
  assert.equal(r.status, 'failed'); assert.equal(r.numerical.failure.code, 'solver_budget_exceeded');
  assert.equal(r.coverage.completeDeclaredPeriod, false); assert.equal(r.coverage.missingOrUncomputedHours, 1);
});

test('thermal-to-energy bridge derives area, exact time mapping, service and provenance from the computed model', () => {
  const n = model({gain: 500, heating: {setpointC: 20, capacityW: 3000}}), a = accountFor(n);
  a.steps[0].heatingPerformanceRatio = 3; a.steps[0].electricLoadsKW = {fans: 0, pumps: 0, lighting: 0, equipment: 0, other: 0};
  const r = runBuildingThermalTool('energy.building-thermal.account', {thermal: n, accounting: a});
  near(r.results.energy.results.totals.gridImportKWh, 0.5);
  near(r.results.energy.results.totals.operationalKgCO2e, 0.25);
  near(r.results.energy.input.boundary.floorAreaM2, 100);
  assert.match(r.results.energy.input.boundary.thermalServiceKey, /^sensible-rc-/);
  assert.match(r.results.energy.input.steps[0].source, /输入指纹/);
  assert.equal(r.engineeringApproved, false); assert.equal(r.readyForConstruction, false);
});

test('both production descriptors run real examples, preserve source inputs and provide units and drawing tables', () => {
  for (const descriptor of listBuildingThermalTools()) {
    const original = structuredClone(descriptor.inputExample), result = runBuildingThermalTool(descriptor.id, original);
    assert.equal(result.status, 'calculated'); assert.deepEqual(original, descriptor.inputExample);
    assert.ok(result.tables.length >= 3); assert.ok(result.diagrams[0].edges.length >= 4);
    assert.ok(Object.keys(descriptor.inputPathUnits).length > 10); assert.ok(Object.keys(descriptor.outputUnits).length > 5);
    assert.equal(result.sourceEvidenceVerified, false); assert.equal(result.regulatoryComplianceChecked, false);
  }
});

test('raw time series explicitly stays complete in reports, while summaries, simultaneous peaks and residuals remain drawing tables', () => {
  for (const descriptor of listBuildingThermalTools()) {
    const r = runBuildingThermalTool(descriptor.id, descriptor.inputExample), t = r.tables.find(t => t.id === 'thermal-period-series');
    assert.equal(t.drawingPolicy, 'report-only');
    assert.match(t.drawingReason, /CSV/); assert.match(t.drawingReason, /HTML/); assert.match(t.drawingReason, /tables-index/);
    assert.equal(t.rows.length, 3);
    const summary = r.tables.find(t => t.id === 'thermal-balance-summary');
    assert.equal(summary.drawingPolicy, undefined);
    for (const metric of ['balanceResidualKWh', 'peakSimultaneousHeatingW', 'peakSimultaneousCoolingW', 'maximumSubstepBalanceResidual', 'numericallyConverged']) assert.ok(summary.rows.some(row => row.metric === metric));
    assert.ok(r.tables.filter(t => t.id !== 'thermal-period-series').every(t => t.drawingPolicy !== 'report-only'));
  }
});

test('the energy bridge declares each explicit electrical end-use binding in kW', () => {
  const d = listBuildingThermalTools().find(t => t.id === 'energy.building-thermal.account');
  for (const use of ['fans', 'pumps', 'lighting', 'equipment', 'other']) assert.equal(d.inputPathUnits['accounting.steps.*.electricLoadsKW.' + use], 'kW');
});

test('missing or overlapping weather/conditions cannot be disguised as continuous simulation', () => {
  for (const mutate of [n => n.steps[0].start = '2026-01-01T00:01:00+08:00', n => n.steps[0].end = '2026-01-01T00:59:00+08:00', n => n.steps[0].boundaryTemperatures = [], n => n.steps[0].nodeGains = [], n => n.steps[0].zoneControls = [], n => n.steps.push(structuredClone(n.steps[0]))]) {
    const n = model(); mutate(n); assert.throws(() => simulateBuildingThermal(n));
  }
});

test('invalid capacities, topology, date, solar factors and unknown fields are rejected before calculation', () => {
  for (const mutate of [n => n.nodes[0].heatCapacityJPerK = 0, n => n.nodes[0].heatCapacityJPerK = '3600000', n => n.nodes[0].kind = 'solid', n => n.conductances[0].conductanceWPerK = -1, n => n.conductances[0].toNodeId = 'Z', n => n.conductances[0].boundaryId = 'missing', n => n.steps[0].zoneControls[0].heating.capacityW = null, n => n.period.start = '2026-02-30T00:00:00Z', n => n.period.start = '2026-01-01T00:00:00+14:01', n => n.solver.maxRefinements = 0, n => n.hypotheticalSource = 'unknown']) {
    const n = model(); mutate(n); assert.throws(() => normalizeBuildingThermalInput(n));
  }
});

test('deadband contradictions and duplicate reference rows cannot be accepted as valid controls', () => {
  const n = model(); n.steps[0].zoneControls[0].heating = {setpointC: 28, capacityW: 1000}; n.steps[0].zoneControls[0].cooling = {setpointC: 24, capacityW: 1000};
  assert.throws(() => simulateBuildingThermal(n));
  const duplicate = model(); duplicate.steps[0].nodeGains.push(structuredClone(duplicate.steps[0].nodeGains[0])); assert.throws(() => simulateBuildingThermal(duplicate));
});

test('energy bridge rejects duplicate or missing matching rows and never accepts pre-filled heating-demand overrides', () => {
  const n = model(), r = simulateBuildingThermal(n);
  const missing = accountFor(n); missing.steps = []; assert.throws(() => buildThermalOperationalEnergyInput(r, missing));
  const duplicate = accountFor(n); duplicate.steps.push(structuredClone(duplicate.steps[0])); assert.throws(() => buildThermalOperationalEnergyInput(r, duplicate));
  const overwrite = accountFor(n); overwrite.steps[0].heatingDemandKW = 1000; assert.throws(() => buildThermalOperationalEnergyInput(r, overwrite));
});
