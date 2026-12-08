/** Annual data-volume acceptance; synthetic adiabatic room, not weather validation. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {listBuildingThermalTools, runBuildingThermalTool} from '../dist/core/building-thermal-tools.js';
import {checkJSON, csv} from '../dist/core/production-data.js';
import {productionCalculationBook} from '../dist/core/production-tools.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const descriptor = listBuildingThermalTools().find(d => d.id === 'energy.building-thermal.account'), input = structuredClone(descriptor.inputExample), n = input.thermal;
n.period = {start: '2025-01-01T00:00:00Z', end: '2026-01-01T00:00:00Z'};
n.nodes = [n.nodes[0]]; n.boundaries = []; n.conductances = []; n.airflows = []; n.solarApertures = [];
n.solver.maximumStepSeconds = 3600;
n.basis.source = 'Synthetic 8760-record serialization/coverage test with an adiabatic zero-load zone; not actual annual building energy evidence.';
const template = n.steps[0], account = input.accounting.steps[0];
n.steps = Array.from({length: 8760}, (_, i) => ({...template, id: 'h' + i, start: new Date(Date.parse(n.period.start) + i * 3600000).toISOString(), end: new Date(Date.parse(n.period.start) + (i + 1) * 3600000).toISOString(), boundaryTemperatures: [], nodeGains: [{...template.nodeGains[0], internalSensibleW: 0}], airflowConditions: [], solarConditions: [], zoneControls: [template.zoneControls[0]]}));
input.accounting.steps = n.steps.map(s => ({...account, thermalStepId: s.id}));
const result = runBuildingThermalTool(descriptor.id, input), bytes = value => Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value));
const checks = [], check = (name, passed, evidence) => checks.push({name, passed: Boolean(passed), ...evidence});
check('complete 8760 input intervals remain present after real calculation and energy accounting', result.status === 'calculated' && result.results.thermal.results.steps.length === 8760 && result.results.energy.results.steps.length === 8760, {thermalIntervalCount: result.results.thermal.results.steps.length, accountingIntervalCount: result.results.energy.results.steps.length});
check('calendar-year coverage is actual and never annualized', result.results.thermal.coverage.calendarYear === 2025 && result.results.thermal.coverage.simulatedHours === 8760 && result.results.thermal.coverage.annualized === false, {coverage: result.results.thermal.coverage});
for (const maxBytes of [64 * 1024 * 1024, 32 * 1024 * 1024]) {
  let passed = true, error = null; try { checkJSON(result, {maxBytes}); } catch (e) { passed = false; error = e.message; }
  check('unmodified default item limit and byte limit ' + maxBytes, passed, {maxItems: 1200000, maxBytes, resultJSONBytes: bytes(result), error});
}
const series = result.tables.find(t => t.id === 'thermal-period-series');
check('complete report-only series has an explicit explanation and no omitted table columns', series.rows.length === 8760 && series.drawingPolicy === 'report-only' && series.drawingReason.length > 20 && Object.keys(series.rows[0]).every(key => series.columns.some(c => c.key === key)), {rows: series.rows.length, policy: series.drawingPolicy, reason: series.drawingReason, columns: series.columns.map(c => c.key)});
const summary = result.tables.find(t => t.id === 'thermal-balance-summary');
check('building totals, simultaneous peaks and numerical residuals remain drawing tables', !summary.drawingPolicy && ['peakSimultaneousHeatingW', 'peakSimultaneousCoolingW', 'balanceResidualKWh', 'maximumSubstepBalanceResidual'].every(metric => summary.rows.some(r => r.metric === metric)), {summaryRows: summary.rows.length});
const tableCSV = csv([series.columns.map(c => c.label + (c.unit ? ' / ' + c.unit : '')), ...series.rows.map(row => series.columns.map(c => row[c.key]))]);
const calculationBook = productionCalculationBook(descriptor.id, input, result, {taskId: 'synthetic-annual-volume', inputSHA256: createHash('sha256').update(JSON.stringify(input)).digest('hex'), createdAt: '2026-12-08T00:00:00Z'});
let itemCount = 0; function visit(v) { itemCount++; if (v && typeof v === 'object') for (const x of Object.values(v)) visit(x); } visit(result);
const report = {format: 'tensorarchitect-building-thermal-annual-volume-validation', schemaVersion: 1, scope: 'one synthetic adiabatic room, 8760 explicit hourly records; serialization and table-policy capacity only, not physical weather/annual project validation or complete ZIP acceptance', moduleSHA256: createHash('sha256').update(fs.readFileSync(path.join(root, 'dist/core/building-thermal-tools.js'))).digest('hex'), limits: {defaultItemLimit: 1200000, calculationResultBytes: 64 * 1024 * 1024, drawingInputBytes: 32 * 1024 * 1024, packageUncompressedBytes: 128 * 1024 * 1024}, sizes: {inputJSONBytes: bytes(input), resultJSONBytes: bytes(result), resultItemCount: itemCount, seriesCSVBytes: bytes(tableCSV), calculationBookHTMLBytes: bytes(calculationBook)}, checks, passed: checks.every(c => c.passed), checkCount: checks.length, failureCount: checks.filter(c => !c.passed).length};
const argIndex = process.argv.indexOf('--output');
if (argIndex !== -1) { if (!process.argv[argIndex + 1]) throw new Error('Missing --output path'); const output = path.resolve(process.argv[argIndex + 1]); fs.mkdirSync(path.dirname(output), {recursive: true}); fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify(report, null, 2));
if (!report.passed) process.exitCode = 1;
