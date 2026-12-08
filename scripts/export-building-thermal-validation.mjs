/** Synthetic independently specified cases; no private project input. */
import {listBuildingThermalTools, simulateBuildingThermal} from '../dist/core/building-thermal-tools.js';

const source = 'Independent synthetic validation input; not project data or normative coefficients.';
function base() {
  const n = structuredClone(listBuildingThermalTools()[0].inputExample);
  n.airflows = []; n.solarApertures = [];
  n.solver.maximumStepSeconds = 120; n.solver.maxRefinements = 1; n.solver.temperatureToleranceC = 1;
  n.period = {start: '2026-01-01T00:00:00Z', end: '2026-01-01T03:00:00Z'};
  n.boundaries = [{id: 'O', name: 'Synthetic outdoor', source}];
  return n;
}
function step(n, i, outdoor, gains, controls) {
  return {id: 'h' + i, start: `2026-01-01T0${i}:00:00Z`, end: `2026-01-01T0${i + 1}:00:00Z`, source,
    boundaryTemperatures: [{boundaryId: 'O', temperatureC: outdoor}], nodeGains: n.nodes.map((node, j) => ({nodeId: node.id, internalSensibleW: gains[j], absorbedSolarW: 0, source})), airflowConditions: [], solarConditions: [],
    zoneControls: n.nodes.filter(node => node.kind === 'zone').map((node, j) => ({zoneId: node.id, heating: {setpointC: null, capacityW: 0}, cooling: {setpointC: null, capacityW: 0}, ...controls?.[j], source}))};
}
const free = base(); free.id = 'synthetic-independent-three-node';
free.nodes = [{id: 'Z1', name: 'Z1', kind: 'zone', heatCapacityJPerK: 3600000, initialTemperatureC: 22, floorAreaM2: 50, source}, {id: 'Z2', name: 'Z2', kind: 'zone', heatCapacityJPerK: 4800000, initialTemperatureC: 18, floorAreaM2: 50, source}, {id: 'M', name: 'M', kind: 'mass', heatCapacityJPerK: 7200000, initialTemperatureC: 16, source}];
free.conductances = [['Z1', null, 100], ['Z2', null, 60], ['M', null, 40], ['Z1', 'Z2', 30], ['Z1', 'M', 75], ['Z2', 'M', 125]].map(([fromNodeId, toNodeId, conductanceWPerK], i) => ({id: 'g' + i, fromNodeId, toNodeId, boundaryId: toNodeId === null ? 'O' : null, conductanceWPerK, source}));
free.steps = [[0, [500, 100, 0]], [5, [200, -50, 0]], [10, [500, 200, 0]]].map(([outdoor, gains], i) => step(free, i, outdoor, gains));
const freeResults = [120, 60, 30, 15].map(maximumStepSeconds => { const n = structuredClone(free); n.solver.maximumStepSeconds = maximumStepSeconds; return simulateBuildingThermal(n); });

const control = base(); control.id = 'synthetic-independent-controlled'; control.period.end = '2026-01-01T01:00:00Z';
control.nodes = [{id: 'Z1', name: 'Z1', kind: 'zone', heatCapacityJPerK: 3600000, initialTemperatureC: 20, floorAreaM2: 50, source}, {id: 'Z2', name: 'Z2', kind: 'zone', heatCapacityJPerK: 4800000, initialTemperatureC: 26, floorAreaM2: 50, source}];
control.conductances = [['Z1', null, 50], ['Z2', null, 40], ['Z1', 'Z2', 100]].map(([fromNodeId, toNodeId, conductanceWPerK], i) => ({id: 'g' + i, fromNodeId, toNodeId, boundaryId: toNodeId === null ? 'O' : null, conductanceWPerK, source}));
control.steps = [step(control, 0, 0, [-1000, 2000], [{heating: {setpointC: 20, capacityW: 2000}}, {cooling: {setpointC: 26, capacityW: 1000}}])];
const steady = simulateBuildingThermal(control);
const finite = structuredClone(control); finite.id = 'synthetic-independent-capacity-limited'; finite.steps[0].zoneControls[0].heating.capacityW = 1000;
const limitedResults = [120, 60, 30, 15].map(maximumStepSeconds => { const n = structuredClone(finite); n.solver.maximumStepSeconds = maximumStepSeconds; return simulateBuildingThermal(n); });
process.stdout.write(JSON.stringify({freeResults, steady, limitedResults}));
