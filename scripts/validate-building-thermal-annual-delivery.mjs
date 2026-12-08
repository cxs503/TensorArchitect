/**
 * Real full production delivery for a synthetic 8760-interval, one-room model.
 * Default imports are relative to this repository. --project-root permits a
 * read-only integration checkout to be tested without modifying its files.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

const ownRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
function option(name, fallback) { const index = process.argv.indexOf(name); if (index < 0) return fallback; if (!process.argv[index + 1]) throw new Error('Missing ' + name + ' value'); return path.resolve(process.argv[index + 1]); }
const projectRoot = option('--project-root', ownRoot), output = option('--output', null);
if (!output) throw new Error('Pass --output with an empty artifact directory.');
if (fs.existsSync(output) && fs.readdirSync(output).length) throw new Error('Output directory must be empty; existing results are never overwritten.');
fs.mkdirSync(output, {recursive: true});
const hash = data => createHash('sha256').update(data).digest('hex');
const sourcePaths = ['dist/core/building-thermal-tools.js', 'dist/core/operational-energy.js', 'dist/core/production-tools.js', 'dist/core/production-data.js', 'dist/core/production-drawings.js', 'dist/core/design-production.js', 'dist/core/bim-exchange.js'];
const hashes = () => Object.fromEntries(sourcePaths.map(name => [name, hash(fs.readFileSync(path.join(projectRoot, name)))]));
const sourceBefore = hashes();
const checks = [], check = (name, passed, evidence = {}) => checks.push({name, passed: Boolean(passed), ...evidence});
let report;
try {
  const {listBuildingThermalTools} = await import(pathToFileURL(path.join(projectRoot, 'dist/core/building-thermal-tools.js')));
  const {createDesignProduction, createProductionTask, createProductionDelivery} = await import(pathToFileURL(path.join(projectRoot, 'dist/core/design-production.js')));
  const {checkJSON} = await import(pathToFileURL(path.join(projectRoot, 'dist/core/production-data.js')));
  const descriptor = listBuildingThermalTools().find(d => d.id === 'energy.building-thermal.account'), input = structuredClone(descriptor.inputExample), n = input.thermal;
  n.period = {start: '2025-01-01T00:00:00Z', end: '2026-01-01T00:00:00Z'};
  n.nodes = [n.nodes[0]]; n.boundaries = []; n.conductances = []; n.airflows = []; n.solarApertures = []; n.solver.maximumStepSeconds = 3600;
  n.basis.source = 'Synthetic 8760-record delivery/coverage test with one adiabatic zero-load zone; not real weather or annual project energy validation.';
  const template = n.steps[0], account = input.accounting.steps[0];
  n.steps = Array.from({length: 8760}, (_, i) => ({...template, id: 'h' + i, start: new Date(Date.parse(n.period.start) + i * 3600000).toISOString(), end: new Date(Date.parse(n.period.start) + (i + 1) * 3600000).toISOString(), boundaryTemperatures: [], nodeGains: [{...template.nodeGains[0], internalSensibleW: 0}], airflowConditions: [], solarConditions: [], zoneControls: [template.zoneControls[0]]}));
  input.accounting.steps = n.steps.map(s => ({...account, thermalStepId: s.id}));
  const workspace = createDesignProduction({name: '合成单房间 8760 时段交付容量检查（非实楼年能耗）'});
  workspace.requiredDisciplines = ['energy'];
  const task = createProductionTask(descriptor.id, {taskId: 'thermal-annual-volume', example: true}); task.input = input;
  task.basis = {status: 'provisional', source: 'Public synthetic data-volume test. No private project, actual weather or engineering acceptance.'};
  workspace.tasks.push(task);
  fs.writeFileSync(path.join(output, 'original-input-workspace.json'), JSON.stringify(workspace) + '\n');
  const started = performance.now(), delivery = await createProductionDelivery(workspace, {createdAt: '2026-12-08T00:00:00Z'}), elapsedSeconds = (performance.now() - started) / 1000;
  const fileMap = new Map(delivery.files.map(f => [f.name, f]));
  const getJSON = name => JSON.parse(fileMap.get(name)?.content ?? (() => { throw new Error('Missing file ' + name); })());
  const executed = delivery.report.tasks[0];
  check('actual production execution completed one calculated task', delivery.report.summary.calculatedCount === 1 && delivery.report.summary.executedCount === 1 && executed.status === 'calculated' && !executed.error, {summary: delivery.report.summary, taskStatus: executed.status});
  checkJSON(executed.result, {maxBytes: 64 * 1024 * 1024}); checkJSON(executed.result, {maxBytes: 32 * 1024 * 1024});
  check('actual production result passes unmodified 1200000-item and 64/32 MiB boundaries', true, {resultJSONBytes: Buffer.byteLength(JSON.stringify(executed.result))});
  const executionEntry = delivery.files.find(f => /\/execution\.json$/.test(f.name));
  if (!executionEntry) throw new Error('No actual execution artifact');
  const stem = path.posix.dirname(executionEntry.name), execution = getJSON(executionEntry.name), resolved = getJSON(stem + '/resolved-input.json'), packagedWorkspace = getJSON('design-production.json'), packagedReport = getJSON('production-report.json');
  assert.deepEqual(resolved, input); assert.deepEqual(execution.input, input); assert.deepEqual(packagedWorkspace.tasks[0].input, input);
  assert.deepEqual(execution.result, executed.result); assert.deepEqual(packagedReport.tasks[0].result, executed.result);
  check('complete original input and actual output survive all delivery serialization', true, {resolvedInputThermalSteps: resolved.thermal.steps.length, resolvedInputAccountingSteps: resolved.accounting.steps.length, outputThermalSteps: execution.result.results.thermal.results.steps.length, outputEnergySteps: execution.result.results.energy.results.steps.length});
  const coverage = execution.result.results.thermal.coverage;
  check('all actual annual hours are covered without annualization', coverage.completeDeclaredPeriod && coverage.calendarYear === 2025 && coverage.simulatedHours === 8760 && coverage.annualized === false, {coverage});
  const index = getJSON(stem + '/tables-index.json'), series = index.find(t => t.id === 'thermal-period-series');
  check('complete hourly table and its reason are included in the table index', series?.rowCount === 8760 && series.drawingPolicy === 'report-only' && series.drawingReason?.length > 20 && fileMap.has(stem + '/' + series.file), {tableIndex: series});
  check('every actual result table has its own full CSV artifact', index.length === execution.result.tables.length && index.every(t => fileMap.has(stem + '/' + t.file) && t.rowCount === execution.result.tables.find(r => r.id === t.id)?.rows.length), {tableCount: index.length});
  const sheets = getJSON('drawing-index.json'), sheetRefs = sheets.flatMap(s => s.sourceReferences ?? []);
  check('raw hourly table is not expanded into CAD pages', sheets.length > 0 && sheets.length < 40 && !sheetRefs.some(r => r.tableId === 'thermal-period-series'), {drawingCount: sheets.length, hourlyTableDrawingReferences: sheetRefs.filter(r => r.tableId === 'thermal-period-series').length});
  check('ordinary summary and residual tables retain actual CAD references', ['thermal-balance-summary', 'thermal-zone-service', 'thermal-refinement', 'thermal-operational-energy'].every(id => sheetRefs.some(r => r.tableId === id)), {drawnTableIds: [...new Set(sheetRefs.filter(r => r.tableId).map(r => r.tableId))]});
  let verifiedFiles = 0;
  for (const entry of delivery.manifest.files) { const f = fileMap.get(entry.name); if (!f) throw new Error('Missing manifest file ' + entry.name); const bytes = typeof f.content === 'string' ? Buffer.from(f.content) : Buffer.from(f.content); assert.equal(bytes.length, entry.bytes); assert.equal(hash(bytes), entry.sha256); verifiedFiles++; }
  check('all manifest lengths and SHA256 match the actual returned bytes', verifiedFiles === delivery.files.length - 1, {verifiedFiles, actualFileCount: delivery.files.length});
  const membersDirectory = path.join(output, 'files'); fs.mkdirSync(membersDirectory, {recursive: true});
  for (const f of delivery.files) { const target = path.resolve(membersDirectory, f.name); if (!target.startsWith(membersDirectory + path.sep)) throw new Error('Unsafe artifact path'); fs.mkdirSync(path.dirname(target), {recursive: true}); fs.writeFileSync(target, f.content); }
  const zipName = 'synthetic-building-thermal-annual-delivery.zip'; fs.writeFileSync(path.join(output, zipName), delivery.bytes);
  assert.equal(hash(delivery.bytes), delivery.zipSHA256);
  const sourceAfter = hashes();
  check('tested relevant source bytes did not change during the run', JSON.stringify(sourceBefore) === JSON.stringify(sourceAfter), {sourceBefore, sourceAfter});
  const independent = spawnSync(process.env.PYTHON ?? 'python', [path.join(ownRoot, 'scripts/validate-building-thermal-annual-artifact.py'), '--directory', output, '--zip', zipName, '--output', path.join(output, 'independent-archive-report.json')], {encoding: 'utf8', maxBuffer: 4 * 1024 * 1024});
  let independentReport = null; try { independentReport = JSON.parse(independent.stdout); } catch { /* Preserve subprocess diagnostics below. */ }
  check('independent ZIP CRC/membership/hash, CSV and HTML validation passed', independent.status === 0 && independentReport?.passed, {status: independent.status, checkCount: independentReport?.checkCount ?? null, failureCount: independentReport?.failureCount ?? null, stderr: independent.stderr?.slice(0,4000) ?? '', parseableReport: independentReport !== null});
  report = {format: 'tensorarchitect-building-thermal-annual-delivery-validation', schemaVersion: 1, scope: 'one synthetic adiabatic room with 8760 explicit intervals; full delivery data-capacity and integrity acceptance, not weather/real-building annual or code validation', sourceHashes: sourceBefore, elapsedSeconds, archive: {name: zipName, bytes: delivery.bytes.length, sha256: delivery.zipSHA256, memberCount: delivery.files.length, summedUncompressedFileBytes: delivery.files.reduce((s, f) => s + Buffer.byteLength(f.content), 0)}, sizes: {calculationBookHTMLBytes: Buffer.byteLength(fileMap.get(stem + '/calculation-book.html').content), inputJSONBytes: Buffer.byteLength(JSON.stringify(input)), resultJSONBytes: Buffer.byteLength(JSON.stringify(executed.result))}, tableCount: index.length, drawingCount: sheets.length, checks, independentReportFile: 'independent-archive-report.json', passed: checks.every(c => c.passed), checkCount: checks.length, failureCount: checks.filter(c => !c.passed).length};
} catch (error) {
  report = {format: 'tensorarchitect-building-thermal-annual-delivery-validation', schemaVersion: 1, sourceHashes: sourceBefore, scope: 'failed real full-chain attempt; no successful annual ZIP acceptance claimed', passed: false, checks, failure: {name: error.name, message: error.message, stack: error.stack}, checkCount: checks.length, failureCount: checks.filter(c => !c.passed).length + 1};
}
fs.writeFileSync(path.join(output, 'annual-delivery-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (!report.passed) process.exitCode = 1;
