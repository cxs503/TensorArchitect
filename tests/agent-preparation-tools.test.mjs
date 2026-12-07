import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {getAgentTool, executeAgentTool} from '../dist/core/agent-tool-catalog.js';
import {handleAgentRequest} from '../server/agent-service.js';
import {createAgentStore} from '../server/agent-store.js';
import {runAgentTaskStep} from '../server/agent-runner.js';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {createAuthoringDemoProject} from '../dist/core/bim-authoring-commands.js';
import {exportBimDrawingDXF} from '../dist/core/bim-drawings.js';

const root = path.resolve(import.meta.dirname, '..');
const newIds = [
  'project.dossier.create', 'project.dossier.analyze', 'project.dossier.plan',
  'project.dossier.update', 'project.brief.extract', 'sketchup.validate',
  'sketchup.analyze', 'sketchup.export.obj', 'sketchup.export.svg',
  'hvac.sensible-room-balance', 'hvac.ventilation-demand',
  'electrical.load-and-drop', 'plumbing.rational-rainwater',
  'plumbing.pump-input-power', 'cad.contract', 'cad.inspect', 'cad.dwg.convert',
];
// Only authorization is injected. Every HTTP request below uses the real tool
// dispatcher and implementation. Tool execution itself is never mocked.
async function api(id, input) {
  const request = new Request('https://architect.example/api/agent/tools' + (id ? '/' + id : ''), {
    method: id ? 'POST' : 'GET',
    ...(id ? {headers: {'content-type': 'application/json'}, body: JSON.stringify({input})} : {}),
  });
  const response = await handleAgentRequest(request, {}, {}, {authorize: async () => 'site:' + 'a'.repeat(64)});
  return {status: response.status, body: await response.json()};
}
function cli(args, input) {
  const processResult = spawnSync(process.execPath, ['scripts/agent-tools.mjs', ...args], {
    cwd: root, input: input === undefined ? '' : JSON.stringify(input), encoding: 'utf8', timeout: 15000,
  });
  assert.equal(processResult.error, undefined, processResult.error?.message);
  assert.equal(processResult.signal, null, processResult.stderr);
  return {...processResult, value: JSON.parse(processResult.stdout)};
}
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1e-11 * Math.max(1, Math.abs(expected)), `${actual} differs from ${expected}`);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function syntheticExchange() {
  return {
    format: 'tensorarchitect-sketchup-exchange', version: 1,
    name: 'Synthetic triangle fixture; SketchUp was not run',
    units: 'm', coordinateSystem: 'right-handed-z-up',
    source: {fileName: 'synthetic.skp', sketchupVersion: 'synthetic-fixture', exporterVersion: 'test-fixture-1',
      exportedAt: '2026-12-07T12:00:00Z', modelGuid: 'synthetic-model', savedFileSHA256: null,
      modifiedSinceSave: false, displayUnit: 'LengthUnit=4'},
    options: {visibility: 'all', textures: 'metadata-only'},
    objects: [{id: 'su:101', name: 'Synthetic triangle', tag: 'A-WALL', sourceFaceId: '101', instancePath: [],
      transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], frontMaterial: null, backMaterial: null}],
    diagnostics: [],
  };
}

test('new tools are discoverable through the existing HTTP and CLI interfaces with executable contracts', async () => {
  const response = await api(); assert.equal(response.status, 200);
  const tools = response.body.tools, ids = tools.map(tool => tool.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of newIds) {
    const tool = tools.find(item => item.id === id); assert.ok(tool, id);
    assert.equal(tool.availability, id === 'cad.dwg.convert' ? 'external-adapter' : 'builtin');
    assert.ok(tool.verification.scope); assert.ok(tool.verification.evidenceFiles.length);
  }
  assert.deepEqual(getAgentTool('sketchup.export.obj').outputFormats, ['model/obj']);
  assert.deepEqual(getAgentTool('sketchup.export.svg').outputFormats, ['image/svg+xml']);
  assert.equal(getAgentTool('project.brief.extract').source, 'dist/core/project-documents.js');
  const queried = cli(['list', '--query', 'cad']); assert.equal(queried.status, 0);
  assert.ok(queried.value.tools.some(tool => tool.id === 'cad.dwg.convert'));
  const inspected = cli(['inspect', 'plumbing.pump-input-power']); assert.equal(inspected.status, 0);
  assert.equal(inspected.value.tool.inputExample.flowM3S, 0.01);
  assert.ok(inspected.value.tool.inputUnits); assert.ok(inspected.value.tool.limitations.length);
  assert.ok(inspected.value.tool.sources.every(source => source.url.startsWith('https://')));
  inspected.value.tool.inputExample.flowM3S = 999;
  const copy = getAgentTool('plumbing.pump-input-power'); copy.inputExample.flowM3S = 888;
  assert.equal(getAgentTool('plumbing.pump-input-power').inputExample.flowM3S, 0.01);
});

test('HTTP dossier tools preserve extracted source text and explicit confirmation before planning', async () => {
  const created = await api('project.dossier.create', {name: 'Synthetic intake integration', requiredDisciplines: ['architecture', 'cad']});
  assert.equal(created.status, 200); const initial = created.body.result;
  const extracted = await api('project.brief.extract', {text: '设置两间办公室。\n交付 DWG 图纸。', source: 'synthetic-brief.txt'});
  assert.equal(extracted.status, 200); assert.equal(extracted.body.result.engineeringApproved, false);
  assert.equal(extracted.body.result.requirements.length, 2);
  const requirement = extracted.body.result.requirements[0];
  assert.equal(requirement.text, '设置两间办公室。'); assert.equal(requirement.status, 'captured');
  assert.deepEqual(requirement.disciplineIds, []); assert.equal(requirement.acceptance, '');
  assert.match(requirement.source, /synthetic-brief\.txt.*1/);
  const added = await api('project.dossier.update', {dossier: initial, operation: 'requirement', record: {...requirement, id: 'req-1'}});
  assert.equal(added.status, 200); assert.equal(initial.requirements.length, 0);
  assert.equal(added.body.result.requirements[0].status, 'captured');
  assert.equal(added.body.result.sourceRevision, initial.sourceRevision + 1);
  const premature = await api('project.dossier.update', {dossier: added.body.result, operation: 'requirement.update', id: 'req-1', changes: {status: 'confirmed'}});
  assert.equal(premature.status, 400); assert.match(premature.body.error.message, /确认|验收|专业/);
  const confirmed = await api('project.dossier.update', {dossier: added.body.result, operation: 'requirement.update', id: 'req-1', changes: {status: 'confirmed', disciplineIds: ['architecture'], acceptance: '人工逐间核对两间办公室及用途。', confirmedBy: 'synthetic-reviewer'}});
  assert.equal(confirmed.status, 200); assert.equal(confirmed.body.result.requirements[0].status, 'confirmed');
  assert.equal(confirmed.body.result.sourceRevision, initial.sourceRevision + 2);
  const analysis = await api('project.dossier.analyze', {dossier: confirmed.body.result});
  assert.equal(analysis.status, 200); assert.ok(analysis.body.result.missingInputs.length > 0);
  assert.equal(analysis.body.result.readyForConstruction, false); assert.equal(analysis.body.result.engineeringApproved, false);
  const planning = await api('project.dossier.plan', confirmed.body.result);
  assert.equal(planning.status, 200); assert.ok(planning.body.result.tasks.length > 0);
  assert.ok(planning.body.result.tasks.some(task => task.blockers.length > 0));
  assert.ok(planning.body.result.tasks.every(task => task.execution === 'not-executed-by-this-module'));
  const inheritedName = await api('project.dossier.update', {dossier: initial, operation: '__proto__'});
  assert.equal(inheritedName.status, 400); assert.equal(initial.revision, 1);
});

test('all five calculators execute through HTTP with hand-derived SI values and through the unchanged CLI', async () => {
  const cases = [
    ['hvac.sensible-room-balance', 'netSensibleW', 1700], // 10*2*10 + 100+200 + .1*1.2*1000*10.
    ['hvac.ventilation-demand', 'outdoorAirLS', 150], // 20*5 + 100*.5.
    ['electrical.load-and-drop', 'approximateVoltageDropV', 5.5], // I=2875/230=12.5; 2I(.2*.8+.1*.6).
    ['plumbing.rational-rainwater', 'dischargeM3H', 80], // 100 mm/h * 1000 m2 * .8 / 1000.
    ['plumbing.pump-input-power', 'electricalInputPowerW', 2725], // 1000*.01*9.81*20/(.8*.9).
  ];
  for (const [id, key, expected] of cases) {
    const input = getAgentTool(id).inputExample, response = await api(id, input);
    assert.equal(response.status, 200, id); assert.equal(response.body.result.status, 'calculated');
    near(response.body.result.results[key], expected);
    assert.equal(response.body.result.engineeringApproved, false);
    assert.equal(response.body.result.regulatoryComplianceChecked, false);
    assert.equal(response.body.result.inputEvidence.verified, false);
    assert.ok(response.body.result.missing.length > 0);
    assert.equal(response.body.result.inputEvidence.basis.source, input.basis.source);
  }
  const run = cli(['run', 'plumbing.pump-input-power'], getAgentTool('plumbing.pump-input-power').inputExample);
  assert.equal(run.status, 0); assert.equal(run.value.executed, true);
  near(run.value.result.results.hydraulicPowerW, 1962);
  assert.equal(run.value.engineeringApproved, false);
});

test('calculator numeric-string validation remains an actionable HTTP input failure', async () => {
  const input = getAgentTool('hvac.ventilation-demand').inputExample; input.occupants = '20';
  const response = await api('hvac.ventilation-demand', input);
  assert.equal(response.status, 400); assert.equal(response.body.error.code, 'invalid_input');
  assert.match(response.body.error.message, /occupants/); assert.equal(response.body.result, undefined);
});

test('SketchUp registrations execute real exchange geometry and preserve OBJ/SVG artifact formats', async t => {
  const model = syntheticExchange(), normalized = await api('sketchup.validate', model);
  assert.equal(normalized.status, 200); assert.equal(normalized.body.result.objects[0].id, 'su:101');
  const analyzed = await api('sketchup.analyze', {model});
  assert.equal(analyzed.status, 200); const report = analyzed.body.result;
  assert.equal(report.counts.triangles, 1); assert.equal(report.counts.vertices, 3); near(report.surfaceAreaM2, 0.5);
  assert.equal(report.skpParsedInBrowser, false); assert.equal(report.engineeringApproved, false);
  const obj = await api('sketchup.export.obj', {model}); assert.equal(obj.status, 200);
  assert.match(obj.body.result, /^v 1 0 0$/m); assert.match(obj.body.result, /^f 1 2 3$/m);
  const svg = await api('sketchup.export.svg', {model, options: {view: 'plan'}});
  assert.equal(svg.status, 200); assert.match(svg.body.result, /^<svg/); assert.match(svg.body.result, /参考俯视/);
  const bad = syntheticExchange(); bad.objects[0].positions[0] = '0';
  assert.equal((await api('sketchup.validate', bad)).status, 400);
  const directory = await mkdtemp(path.join(tmpdir(), 'agent-preparation-obj-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const output = path.join(directory, 'reference.obj'), exported = cli(['run', 'sketchup.export.obj', '--output', output], model);
  assert.equal(exported.status, 0); const bytes = await readFile(output);
  assert.equal(bytes.toString('utf8'), obj.body.result);
  assert.equal(exported.value.artifact.bytes, bytes.length); assert.equal(exported.value.artifact.sha256, hash(bytes));
});

test('CAD Base64 transports the real generated DXF through the bounded HTTP endpoint', async () => {
  const bytes = Buffer.from(exportBimDrawingDXF(createAuthoringDemoProject()), 'utf8');
  const input = {name: 'actual-platform-output.dxf', base64: bytes.toString('base64')};
  assert.ok(Buffer.byteLength(JSON.stringify({input})) < 1024 * 1024);
  // Integer-array JSON expansion was too large for this same real drawing.
  assert.ok(Buffer.byteLength(JSON.stringify({input: {name: input.name, bytes: [...bytes]}})) > 1024 * 1024);
  const response = await api('cad.inspect', input); assert.equal(response.status, 200);
  const report = response.body.result;
  assert.equal(report.format, 'ascii-dxf'); assert.equal(report.version, 'AC1021'); assert.equal(report.units, 'mm');
  assert.equal(report.entityCounts.LINE, 1016); assert.equal(report.entityCounts.TEXT, 24);
  assert.equal(report.sizeBytes, bytes.length); assert.equal(report.engineeringApproved, false); assert.equal(report.integrityVerified, false);
  const overBudget = await api('cad.inspect', {name: input.name, bytes: [...bytes]});
  assert.equal(overBudget.status, 413); assert.equal(overBudget.body.error.code, 'input_too_large');
  const result = cli(['run', 'cad.inspect'], input); assert.equal(result.status, 0);
  assert.deepEqual(result.value.result.entityCounts, {LINE: 1016, TEXT: 24});
  const renamed = await api('cad.inspect', {...input, name: 'renamed-is-not-native.dwg'});
  assert.equal(renamed.status, 400); assert.match(renamed.body.error.message, /DWG.*DXF/);
});

test('CAD dispatch rejects ambiguous, invalid, oversized or noncanonical transport before any inspection', async () => {
  const prefix = {name: 'fixture.dwg'}, header = Buffer.from('AC1032fixture', 'ascii');
  const known = await api('cad.inspect', {...prefix, bytes: [...header]});
  assert.equal(known.status, 200); assert.equal(known.body.result.status, 'requires-native-reader');
  assert.equal(known.body.result.integrityVerified, false);
  for (const input of [
    prefix, {...prefix, base64: header.toString('base64'), bytes: [...header]},
    {...prefix, bytes: [65, '67']}, {...prefix, bytes: [-1, 256]},
    {...prefix, base64: ''}, {...prefix, base64: 'QQ'}, {...prefix, base64: 'QQ=+'},
    {...prefix, base64: 'QR=='}, // Valid alphabet and padding, but nonzero unused bits.
    {...prefix, base64: header.toString('base64') + '\n'}, {...prefix, base64: header.toString('base64'), extra: true},
  ]) {
    const response = await api('cad.inspect', input); assert.equal(response.status, 400, JSON.stringify(input));
    assert.equal(response.body.result, undefined);
  }
  await assert.rejects(executeAgentTool('cad.inspect', {...prefix, base64: Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64')}), /2 MiB|base64/);
});

test('CAD contract recording and external DWG availability never claim conversion or create output', async t => {
  const contract = await api('cad.contract', {receiver: 'Synthetic receiver', dwgVersion: 'R2018', drawingUnits: 'mm', layerStandard: 'Synthetic layer guide', fontStandard: 'Synthetic fonts', titleBlock: 'Synthetic template', plotStandard: 'Synthetic plots', source: 'Synthetic handoff brief', confirmedBy: 'synthetic-reviewer'});
  assert.equal(contract.status, 200); assert.equal(contract.body.result.status, 'contract-recorded');
  assert.equal(contract.body.result.nativeConversion, 'requires-configured-executor');
  assert.equal(contract.body.result.cadApplicationReview, 'not-run'); assert.equal(contract.body.result.engineeringApproved, false);
  const direct = await executeAgentTool('cad.dwg.convert', {input: 'does-not-exist.dxf'});
  assert.equal(direct.executed, false); assert.equal(direct.status, 'requires-executor');
  const response = await api('cad.dwg.convert', {input: 'does-not-exist.dxf'});
  assert.equal(response.status, 200); assert.equal(response.body.result.executed, false);
  assert.equal(response.body.result.status, 'requires-executor'); assert.equal(response.body.result.artifact, undefined);
  const directory = await mkdtemp(path.join(tmpdir(), 'agent-preparation-dwg-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const output = path.join(directory, 'never-created.dwg');
  const unavailable = cli(['run', 'cad.dwg.convert', '--input', path.join(directory, 'not-read.json'), '--output', output]);
  assert.equal(unavailable.status, 3); assert.equal(unavailable.value.executed, false);
  assert.equal(unavailable.value.error.code, 'executor_unconfigured'); assert.equal(unavailable.value.artifact, undefined);
  assert.equal(fs.existsSync(output), false);
});

test('the existing real task runner includes new tools and their availability in its planning context', async t => {
  const db = openCdeD1(':memory:', {migrate: false});
  db.sqlite.exec(fs.readFileSync(new URL('../server/agent-migrations.sql', import.meta.url), 'utf8'));
  t.after(() => db.close());
  // This planning-only fixture declares a runtime but must never execute it.
  const env = {MISSION_DB: db, AGENT_MODULE_LOADER: {load() { throw new Error('Planning discovery must not execute a module'); }}}, store = createAgentStore(env), ownerScope = 'site:' + 'a'.repeat(64);
  const {task} = await store.create(ownerScope, {brief: 'Review available project preparation tools', idempotencyKey: crypto.randomUUID()});
  let captured;
  // This deterministic provider only tests runner discovery and persistence.
  // It does not claim a real AI call, geometry execution or professional design.
  const callModel = async (_env, args) => {
    assert.equal(args.schemaName, 'agent_task_plan'); captured = JSON.parse(args.messages.at(-1).content);
    return {provider: 'test-fixture', model: 'planning-context-fixture', requestId: 'fixture-plan', content: JSON.stringify({
      title: 'Fixture plan', intent: 'Review preparation tools', summary: 'Synthetic discovery fixture only.',
      assumptions: ['No real project input.'], criteriaJSON: '[]', manualChecks: ['Professional review remains required.'],
      capabilities: ['project.dossier.plan'], gaps: ['Project-specific review'], moduleStrategy: 'develop', moduleId: '',
      inputJSON: '{"width":10}', moduleName: 'Fixture module', moduleDescription: 'Not executed in this discovery test.',
      inputSchemaJSON: JSON.stringify({type: 'object', additionalProperties: false, properties: {width: {type: 'number', minimum: 1, maximum: 20}}, required: ['width']}), dependencyIds: [],
    })};
  };
  const planned = await runAgentTaskStep({id: task.id, ownerScope}, env, {store, callModel});
  assert.equal(planned.error, null); assert.equal(planned.execution.step, 'develop');
  const discovered = new Map(captured.tools.map(tool => [tool.id, tool]));
  for (const id of newIds) {
    assert.ok(discovered.has(id), id); assert.ok(discovered.get(id).scope);
    assert.equal(discovered.get(id).availability, getAgentTool(id).availability);
  }
  assert.equal(discovered.get('cad.dwg.convert').availability, 'external-adapter');
  assert.equal(planned.modelRuns[0].provider, 'test-fixture'); assert.equal(planned.scene, null);
  const retained = await store.get(ownerScope, task.id);
  assert.equal(retained.execution.step, 'develop'); assert.equal(retained.plan.capabilities[0], 'project.dossier.plan');
});
