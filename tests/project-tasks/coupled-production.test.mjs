import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {
  createDesignProduction, createProductionTask, runDesignProduction, createProductionDelivery,
} from '../../dist/core/design-production.js';
import {productionInputUnit, productionOutputUnit} from '../../dist/core/production-tools.js';
import {getAgentTool, executeAgentTool} from '../../dist/core/agent-tool-catalog.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {
  listCoupledProductionTools, runCoupledProductionTool, createCoupledProductionExample,
} from '../../dist/core/structural/coupled-production-tools.js';

const PLATE = 'structure.plate-frame.coupled';
const WALL = 'structure.wall-plate-frame.coupled';
const TYPES = {[PLATE]: 'plate-frame-coupling-model', [WALL]: 'wall-plate-frame-coupling-model'};
const E = 30e9, A = .1, HEIGHT = 3, SIDE = 2, PRESSURE = 1000;
const SOURCE = '  Public synthetic axial patch, "not a project approval".\n保留原始来源与单位。  ';
const SOURCE_HASH = createHash('sha256').update('Public synthetic source; no BIM ownership assertion').digest('hex');
const TIME = '2026-12-10T00:00:00Z';
const clone = value => structuredClone(value);
const near = (actual, expected, message, relative = 1e-6, absolute = 1e-12) => {
  assert.ok(Number.isFinite(actual), `${message}: nonfinite ${actual}`);
  assert.ok(Math.abs(actual - expected) <= Math.max(absolute, Math.abs(expected) * relative),
    `${message}: ${actual} != ${expected}`);
};

// An independently specified uniform axial patch, not the adapter's example or
// a second call to the solver. A 2 m square pressure gives q*A/4 per column.
// With the wall, its EA/H equals two columns, and two added nodal loads produce
// the same uniform shortening. Nu=0 removes lateral wall restraint effects.
function fixture({wall = false, axis = '+X', direction = 1} = {}) {
  const xy = [[0, 0], [SIDE, 0], [SIDE, SIDE], [0, SIDE]];
  const nodes = [], members = [];
  for (const [i, [x, y]] of xy.entries()) {
    nodes.push({id: `B${i}`, position: [x, y, 0], restraints: Array(6).fill(true)});
    nodes.push({id: `T${i}`, position: [x, y, HEIGHT], restraints: Array(6).fill(false)});
    members.push({id: `C${i}`, from: `B${i}`, to: `T${i}`, materialId: 'MAT', sectionId: 'SEC', localY: [1, 0, 0]});
  }
  const other = axis === '+X' ? 1 : 3;
  const model = {
    format: wall ? 'tensorarchitect-wall-plate-frame-coupling' : 'tensorarchitect-plate-frame-coupling',
    schemaVersion: 1, elevationM: HEIGHT, elevationSource: SOURCE,
    frame: {
      id: 'PUBLIC-AXIAL-REFERENCE', units: {length: 'm', force: 'N', stress: 'Pa', mass: 'kg', rotation: 'rad'},
      basis: {source: SOURCE, sourceDocumentHash: SOURCE_HASH}, sourceModelHash: SOURCE_HASH, sourceRevision: 3,
      nodes, members, materials: [{id: 'MAT', E, G: 12.5e9, source: SOURCE}],
      sections: [{id: 'SEC', A, Iy: .002, Iz: .002, J: .004, source: SOURCE}],
      loadCases: [{id: 'AXIAL', source: SOURCE, nodalLoads: wall ? [0, other].map(i => ({
        nodeId: `T${i}`, forces: [0, 0, -direction * PRESSURE], moments: [0, 0, 0],
      })) : []}],
    },
    plate: {
      format: 'tensorarchitect-mesh-mindlin-plate', schemaVersion: 1,
      thicknessM: .1, EPa: E, nu: .2, shearCorrection: 5 / 6, foundationModulusNPerM3: 0,
      nodes: xy.map(([xM, yM], i) => ({id: `P${i}`, xM, yM, fixed: [false, false, false], supportSource: SOURCE})),
      elements: [{id: 'Q0', nodeIds: ['P0', 'P1', 'P2', 'P3'], pressurePa: direction * PRESSURE, source: SOURCE}],
      sources: {geometry: SOURCE, material: SOURCE, foundation: SOURCE, shearCorrection: SOURCE},
    },
    connections: xy.map((_, i) => ({plateNodeId: `P${i}`, frameNodeId: `T${i}`, source: SOURCE})),
  };
  if (wall) {
    model.wall = {
      format: 'tensorarchitect-rectangular-wall-membrane', schemaVersion: 1,
      axis, originM: [0, 0, 0], lengthM: SIDE, heightM: HEIGHT,
      subdivisionsU: 1, subdivisionsV: 1, EPa: E, nu: 0, thicknessM: .1,
      sources: {geometry: SOURCE, material: SOURCE, mesh: SOURCE},
      nodes: [0, 1].flatMap(j => [0, 1].map(i => ({
        id: `W${i}:${j}`, fixed: [j === 0, j === 0], force: [0, 0], supportSource: SOURCE, loadSource: SOURCE,
      }))),
    };
    model.wallConnections = [['W0:0', 'B0'], ['W1:0', `B${other}`], ['W0:1', 'T0'], ['W1:1', `T${other}`]]
      .map(([wallNodeId, frameNodeId]) => ({wallNodeId, frameNodeId, source: SOURCE}));
  }
  return model;
}

function workspace(toolId, model, {dependent = false} = {}) {
  const w = createDesignProduction({name: 'Public synthetic coupling integration'});
  w.requiredDisciplines = ['structure'];
  const source = createProductionTask(toolId, {taskId: 'source'});
  source.input = {model: clone(model)};
  source.basis = {status: 'provisional', source: SOURCE};
  if (dependent) {
    const downstream = createProductionTask(toolId, {taskId: 'dependent'});
    downstream.input = {model: null};
    downstream.bindings = [{targetPath: ['model'], source: {
      kind: 'task', id: source.id, path: ['results', 'model'], unit: TYPES[toolId],
    }, targetUnit: TYPES[toolId]}];
    // Reverse storage order so a mere array walk cannot satisfy this test.
    w.tasks = [downstream, source];
  } else w.tasks = [source];
  return w;
}

function checkAxialReference(analysis, {wall = false, axis = '+X', direction = 1, scale = 1} = {}) {
  const columnForce = direction * scale * PRESSURE * SIDE ** 2 / 4;
  const shortening = columnForce * HEIGHT / (E * A);
  assert.equal(analysis.frameNodes.length, 8);
  assert.equal(analysis.frameMembers.length, 4);
  assert.equal(analysis.plateNodes.length, 4);
  assert.equal(analysis.plateElements.length, 1);
  for (const n of analysis.frameNodes.filter(n => n.id.startsWith('T'))) near(n.displacement[2], -shortening, `${n.id} global Uz`);
  for (const n of analysis.plateNodes) {
    near(n.deflectionM, shortening, `${n.id} positive-down w`);
    near(n.globalUzM, -shortening, `${n.id} global Uz`);
    assert.deepEqual(n.reaction, [0, 0, 0], 'Shared reactions belong to frame once');
  }
  const wallBases = wall ? new Set(['B0', axis === '+X' ? 'B1' : 'B3']) : new Set();
  for (const n of analysis.frameNodes.filter(n => n.id.startsWith('B'))) {
    near(n.reaction[2], columnForce * (wallBases.has(n.id) ? 2 : 1), `${n.id} support Fz`);
  }
  for (const member of analysis.frameMembers) {
    near(member.localEndForces[0], columnForce, `${member.id} I-end axial action`);
    near(member.localEndForces[6], -columnForce, `${member.id} J-end axial action`);
  }
  near(analysis.execution.frameEnergyJ, 4 * .5 * columnForce * shortening, 'independent column strain energy');
  assert.ok(Math.abs(analysis.execution.plateEnergyJ) < 1e-10, 'Uniform translation has no plate strain energy');
  for (const key of ['maxFreeBackwardError', 'forceResidual', 'momentResidual', 'energyResidual']) {
    assert.ok(analysis.execution[key] <= 1e-8, `${key}: ${analysis.execution[key]}`);
  }
  if (wall) {
    assert.equal(analysis.wallNodes.length, 4);
    assert.equal(analysis.wallElements.length, 2);
    for (const element of analysis.wallElements) {
      near(element.stress[1], -E * shortening / HEIGHT, `${element.id} axial wall stress`);
      near(element.strain[1], -shortening / HEIGHT, `${element.id} axial wall strain`);
    }
    for (const n of analysis.wallNodes) {
      assert.equal(n.globalDisplacementM[axis === '+X' ? 1 : 0], null, 'Unmodelled out-of-plane displacement stays null');
      assert.deepEqual(n.localReactionN, [0, 0], 'Shared wall reaction is not counted twice');
    }
    near(analysis.execution.wallEnergyJ, .5 * (E * SIDE * .1 / HEIGHT) * shortening ** 2, 'independent wall strain energy');
  } else assert.equal(Object.hasOwn(analysis, 'wallNodes'), false);
}

function assertUnapproved(result) {
  assert.equal(result.engineeringApproved, false);
  assert.equal(result.regulatoryComplianceChecked, false);
  assert.equal(result.readyForConstruction, false);
  assert.equal(Object.hasOwn(result.results, 'association'), false, 'Explicit model is not a verified current BIM association');
  assert.equal(Object.hasOwn(result.results, 'generatedProject'), false, 'No fabricated BIM output');
}

test('coupled tools are discoverable with distinct typed models; blank tasks retain unknown inputs', async () => {
  const tools = listCoupledProductionTools();
  assert.deepEqual(tools.map(t => t.id).sort(), [PLATE, WALL].sort());
  for (const toolId of [PLATE, WALL]) {
    assert.ok(getAgentTool(toolId), toolId);
    assert.equal(productionInputUnit(toolId, ['model']), TYPES[toolId]);
    assert.equal(productionOutputUnit(toolId, ['results', 'model']), TYPES[toolId]);
    const blank = createProductionTask(toolId, {taskId: 'blank'});
    assert.equal(blank.input.model.elevationM, null);
    assert.equal(blank.projectKey, null);
    assert.deepEqual(blank.objectIds, []);
    assert.deepEqual(blank.bindings, []);
    const w = createDesignProduction(); w.tasks = [blank];
    const report = await runDesignProduction(w, {createdAt: TIME});
    assert.equal(report.tasks[0].status, 'blocked');
    assert.equal(report.tasks[0].result, null);
    const example = createCoupledProductionExample({wall: toolId === WALL});
    assert.equal(example.format, toolId === WALL ? 'tensorarchitect-wall-plate-frame-coupling' : 'tensorarchitect-plate-frame-coupling');
    assert.equal((await executeAgentTool(toolId, {model: example})).status, 'calculated');
  }
});

test('plate-frame Agent and production execution match independent signed axial references', async () => {
  for (const direction of [1, -1]) {
    const model = fixture({direction}), original = clone(model);
    const result = await executeAgentTool(PLATE, {model});
    assert.equal(result.status, 'calculated');
    checkAxialReference(result.results.analysis, {direction});
    assertUnapproved(result);
    const report = await runDesignProduction(workspace(PLATE, model), {createdAt: TIME});
    assert.equal(report.tasks[0].status, 'calculated', JSON.stringify(report.tasks[0].error));
    assert.equal(report.tasks[0].association, 'independent');
    assert.deepEqual(report.tasks[0].result.results, result.results);
    assert.deepEqual(model, original, 'Execution cannot normalize or mutate the caller original');
    assert.equal(report.coverage[0].projectLinkedCount, 0);
    assert.equal(report.readyForConstruction, false);
  }
});

test('wall-plate-frame execution preserves independent axial force, stress and signs in both wall orientations', async () => {
  for (const axis of ['+X', '+Y']) for (const direction of [1, -1]) {
    const model = fixture({wall: true, axis, direction});
    const result = await executeAgentTool(WALL, {model});
    checkAxialReference(result.results.analysis, {wall: true, axis, direction});
    assertUnapproved(result);
    const report = await runDesignProduction(workspace(WALL, model), {createdAt: TIME});
    assert.equal(report.tasks[0].status, 'calculated', JSON.stringify(report.tasks[0].error));
    assert.equal(report.tasks[0].association, 'independent');
    assert.deepEqual(report.tasks[0].result.results, result.results);
  }
});

test('original source records and complete model digest survive execution, including provenance-only edits', async () => {
  for (const toolId of [PLATE, WALL]) {
    const model = fixture({wall: toolId === WALL}), original = clone(model);
    const result = await runCoupledProductionTool(toolId, {model});
    assert.deepEqual(result.results.model, original);
    assert.equal(result.results.modelSHA256, await hashJSON(original));
    assert.equal(result.results.analysis.frameSourceModelHash, SOURCE_HASH);
    assert.equal(result.results.model.elevationSource, SOURCE);
    assert.equal(result.results.model.frame.basis.sourceDocumentHash, SOURCE_HASH);
    assert.equal(Object.hasOwn(result.results.model.frame, 'combinations'), false, 'Keep original optional-field absence');
    const revised = clone(model);
    revised.connections[0].source += '\nPublic correction: reviewed connector provenance only.';
    const second = await runCoupledProductionTool(toolId, {model: revised});
    assert.notEqual(second.results.modelSHA256, result.results.modelSHA256);
    near(second.results.analysis.plateNodes[0].globalUzM, result.results.analysis.plateNodes[0].globalUzM, 'Provenance edit does not change mechanics');
    assert.equal(result.results.model.connections[0].source, SOURCE, 'Previous result is not aliased to new inputs');
    assert.deepEqual(model, original);
  }
});

test('typed DAG executes producer first and recomputes downstream hashes, signs and energies after an input change', async () => {
  for (const toolId of [PLATE, WALL]) {
    const wall = toolId === WALL, w = workspace(toolId, fixture({wall}), {dependent: true});
    const first = await runDesignProduction(w, {createdAt: TIME});
    const [dependent, source] = first.tasks;
    assert.equal(source.status, 'calculated', JSON.stringify(source.error));
    assert.equal(dependent.status, 'calculated', JSON.stringify(dependent.error));
    assert.deepEqual(dependent.input.model, source.result.results.model);
    assert.deepEqual(dependent.result.results.analysis, source.result.results.analysis);
    assert.equal(dependent.upstream[0].resultSHA256, source.resultSHA256);
    assert.equal(dependent.upstream[0].unit, TYPES[toolId]);
    const model = w.tasks[1].input.model;
    model.plate.elements.forEach(e => { e.pressurePa *= 2; });
    model.frame.loadCases[0].nodalLoads.forEach(l => {
      l.forces = l.forces.map(v => v * 2); l.moments = l.moments.map(v => v * 2);
    });
    const changed = await runDesignProduction(w, {createdAt: TIME});
    for (let i = 0; i < 2; i++) {
      const before = first.tasks[i], after = changed.tasks[i];
      assert.equal(after.status, 'calculated', JSON.stringify(after.error));
      checkAxialReference(after.result.results.analysis, {wall, scale: 2});
      assert.notEqual(after.inputSHA256, before.inputSHA256);
      assert.notEqual(after.resultSHA256, before.resultSHA256);
      assert.notEqual(after.result.results.modelSHA256, before.result.results.modelSHA256);
      near(after.result.results.analysis.execution.frameEnergyJ, 4 * before.result.results.analysis.execution.frameEnergyJ, 'quadratic frame energy');
    }
    assert.equal(changed.tasks[0].upstream[0].resultSHA256, changed.tasks[1].resultSHA256);
    assert.notEqual(changed.tasks[0].upstream[0].resultSHA256, dependent.upstream[0].resultSHA256);
  }
});

test('typed DAG rejects a forged model-unit declaration across the two coupling contracts', async () => {
  const w = workspace(PLATE, fixture(), {dependent: true});
  w.tasks[0].toolId = WALL;
  w.tasks[0].bindings[0].source.unit = TYPES[WALL];
  w.tasks[0].bindings[0].targetUnit = TYPES[WALL];
  const report = await runDesignProduction(w, {createdAt: TIME});
  assert.equal(report.tasks[1].status, 'calculated');
  assert.equal(report.tasks[0].status, 'blocked');
  assert.match(report.tasks[0].error.message, /实际单位/);
  assert.equal(report.tasks[0].result, null);
});

test('missing conditions, broken connections and unsupported wall inputs fail closed and block dependents', async () => {
  const common = [
    model => { delete model.plate.EPa; },
    model => { model.connections[0].frameNodeId = 'UNKNOWN'; },
    model => { model.connections.pop(); },
    model => { model.plate.nodes[0].fixed[0] = true; },
    model => { model.connections[0].source = ''; },
  ];
  for (const toolId of [PLATE, WALL]) {
    const edits = toolId === WALL ? [...common,
      model => { model.wall.axis = 'diagonal'; },
      model => { model.wallConnections.pop(); },
      model => { model.wall.nodes[0].fixed[0] = false; },
    ] : common;
    for (const [index, edit] of edits.entries()) {
      const model = fixture({wall: toolId === WALL}); edit(model);
      await assert.rejects(executeAgentTool(toolId, {model}), `${toolId} invalid case ${index}`);
      const r = await runDesignProduction(workspace(toolId, model, {dependent: true}), {createdAt: TIME});
      assert.equal(r.tasks[1].status, 'blocked', `${toolId} invalid case ${index}`);
      assert.equal(r.tasks[1].result, null);
      assert.equal(r.tasks[1].resultSHA256, null);
      assert.equal(r.tasks[0].status, 'blocked');
      assert.match(r.tasks[0].error.message, /上游任务/);
      assert.equal(r.tasks[0].result, null);
    }
  }
});

test('strict adapter inputs cannot inject a project association, approval or wrong model kind', async () => {
  for (const toolId of [PLATE, WALL]) {
    const model = fixture({wall: toolId === WALL});
    for (const extra of [{project: {}}, {engineeringApproved: true}, {readyForConstruction: true}, {objectId: 'invented'}]) {
      await assert.rejects(executeAgentTool(toolId, {model, ...extra}));
    }
    await assert.rejects(executeAgentTool(toolId, {model: null}));
    await assert.rejects(executeAgentTool(toolId, {model: fixture({wall: toolId !== WALL})}));
  }
  await assert.rejects(runCoupledProductionTool('structure.unknown.coupled', {model: fixture()}));
});

// Independent CSV reader: quoted commas/newlines and escaped quotes are part of
// the provenance fixture, so line splitting alone would hide a lossy export.
function parseCSV(text) {
  const data = text.replace(/^\ufeff/, ''), records = [];
  let record = [], cell = '', quoted = false;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === '"') {
      if (quoted && data[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (c === ',' && !quoted) { record.push(cell); cell = ''; }
    else if ((c === '\r' || c === '\n') && !quoted) {
      if (c === '\r' && data[i + 1] === '\n') i++;
      record.push(cell); records.push(record); record = []; cell = '';
    } else cell += c;
  }
  assert.equal(quoted, false, 'CSV has an unclosed quoted cell');
  if (cell || record.length) { record.push(cell); records.push(record); }
  return records;
}

function geometryDXFLines(text) {
  const fields = text.trimEnd().split(/\r?\n/), entities = [];
  assert.equal(fields.length % 2, 0, 'DXF group/value pairs must be complete');
  let entity = null;
  for (let i = 0; i < fields.length; i += 2) {
    const code = Number(fields[i]), value = fields[i + 1];
    if (code === 0) { if (entity) entities.push(entity); entity = {type: value}; }
    else if (entity) entity[code] = value;
  }
  if (entity) entities.push(entity);
  return entities.filter(e => e.type === 'LINE' && e[8] === 'TA_GEOMETRY')
    .map(e => ({a: [Number(e[10]), Number(e[20])], b: [Number(e[11]), Number(e[21])]}));
}

const edge = (a, b) => ({a, b});
function expectedProjection(plane, {wall = false, axis = '+X'} = {}) {
  if (plane === 'xy') return [edge([0, 0], [2, 0]), edge([2, 0], [2, 2]), edge([2, 2], [0, 2]), edge([0, 2], [0, 0])];
  const frame = [edge([0, 0], [0, 3]), edge([2, 0], [2, 3]), edge([0, 3], [2, 3])];
  if (wall && (axis === '+X' && plane === 'xz' || axis === '+Y' && plane === 'yz')) {
    return [...frame, edge([0, 0], [2, 0]), edge([0, 0], [2, 3])];
  }
  return frame;
}

function edgeSet(lines) {
  const key = point => point.map(x => Number(x.toFixed(8))).join(',');
  return lines.map(line => [key(line.a), key(line.b)].sort().join(' / ')).sort();
}

function validateGeometricDelivery(task, sheets, files, fixtureOptions) {
  assert.equal(task.result.diagrams.length, 3);
  for (const plane of ['xy', 'xz', 'yz']) {
    const id = `coupled-geometry-${plane}`, diagram = task.result.diagrams.find(d => d.id === id);
    assert.ok(diagram, `${id} is present`);
    assert.equal(diagram.kind, 'geometry'); assert.equal(diagram.units, 'm');
    const expected = expectedProjection(plane, fixtureOptions);
    assert.deepEqual(edgeSet(diagram.lines), edgeSet(expected), `${id} actual undeformed geometry`);
    assert.equal(new Set(edgeSet(diagram.lines)).size, diagram.lines.length, `${id} has no duplicated projected line`);
    for (const l of diagram.lines) assert.ok(Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]) > 0, `${id} has no zero-length projected line`);
    const sheet = sheets.find(s => s.taskId === task.id && s.sourceReferences.some(r => r.diagramId === id));
    assert.ok(sheet, `${id} has an actual CAD sheet`);
    const reference = sheet.sourceReferences.find(r => r.diagramId === id);
    assert.equal(reference.sourceLineCount, expected.length);
    assert.equal(reference.sourceUnit, 'm');
    assert.equal(sheet.sourceInputSHA256, task.inputSHA256);
    const cad = geometryDXFLines(files.get(sheet.dxf));
    assert.equal(cad.length, expected.length, `${id} DXF contains every physical projected edge`);
    const origin = [0, 1].map(d => Math.min(...cad.flatMap(l => [l.a[d], l.b[d]])));
    const physical = cad.map(l => ({
      a: l.a.map((v, d) => (v - origin[d]) * reference.scale / 1000),
      b: l.b.map((v, d) => (v - origin[d]) * reference.scale / 1000),
    }));
    assert.deepEqual(edgeSet(physical), edgeSet(expected), `${id} DXF distances/directions match metre geometry`);
    assert.match(files.get(sheet.svg), /<svg\b/);
  }
}

test('actual delivery retains every declared CSV cell, original model, geometric CAD and file digest for both tools', async () => {
  for (const [toolId, axis] of [[PLATE, '+X'], [WALL, '+X'], [WALL, '+Y']]) {
    const wall = toolId === WALL, model = fixture({wall, axis, direction: -1});
    const d = await createProductionDelivery(workspace(toolId, model), {createdAt: TIME});
    const files = new Map(d.files.map(file => [file.name, file.content]));
    assert.equal(d.report.summary.calculatedCount, 1);
    const task = d.report.tasks[0], stem = `tasks/${task.id}`;
    checkAxialReference(task.result.results.analysis, {wall, axis, direction: -1});
    assert.deepEqual(JSON.parse(files.get(`${stem}/resolved-input.json`)), {model});
    const saved = JSON.parse(files.get(`${stem}/execution.json`));
    assert.deepEqual(saved.result.results.model, model);
    assert.equal(saved.result.results.modelSHA256, await hashJSON(model));
    assert.equal(saved.inputSHA256, task.inputSHA256);
    assert.equal(saved.resultSHA256, task.resultSHA256);
    assertUnapproved(saved.result);
    const tableIndex = JSON.parse(files.get(`${stem}/tables-index.json`));
    assert.equal(tableIndex.length, task.result.tables.length);
    const byTable = new Map(task.result.tables.map(table => [table.id, table]));
    const expectedCounts = {
      'coupled-frame-nodes': 8, 'coupled-frame-members': 4,
      'coupled-frame-loads': wall ? 2 : 0,
      'coupled-plate-nodes': 4, 'coupled-plate-elements': 1,
      'coupled-plate-frame-interfaces': 12,
      ...(wall ? {'coupled-wall-nodes': 4, 'coupled-wall-elements': 2, 'coupled-wall-frame-interfaces': 8} : {}),
    };
    for (const [id, count] of Object.entries(expectedCounts)) {
      assert.ok(byTable.has(id), `${id} included`);
      assert.equal(byTable.get(id).rows.length, count, `${id} includes all rows/components`);
    }
    for (const entry of tableIndex) {
      const table = byTable.get(entry.id);
      assert.ok(table, `Unexpected CSV ${entry.id}`);
      const records = parseCSV(files.get(`${stem}/${entry.file}`));
      assert.equal(records.length, table.rows.length + 1, `${entry.id} complete rows including multiline sources`);
      assert.equal(entry.rowCount, table.rows.length);
      assert.deepEqual(records[0], table.columns.map(c => c.label + (c.unit ? ` / ${c.unit}` : '')));
      for (const [rowIndex, row] of table.rows.entries()) {
        const actual = records[rowIndex + 1];
        assert.equal(actual.length, table.columns.length);
        for (const [columnIndex, column] of table.columns.entries()) {
          const value = row[column.key];
          const expected = value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
          assert.equal(actual[columnIndex], expected, `${entry.id} row ${rowIndex} field ${column.key}`);
        }
      }
      if (entry.id !== 'coupled-summary') {
        assert.equal(table.drawingPolicy, 'report-only');
        assert.equal(entry.drawingPolicy, 'report-only');
      }
    }
    const book = files.get(`${stem}/calculation-book.html`);
    assert.ok(book.includes(task.inputSHA256));
    assert.ok(book.includes(task.result.results.modelSHA256));
    assert.ok(book.includes(SOURCE_HASH));
    assert.ok(book.includes('保留原始来源与单位。'));
    assert.ok(book.includes('signConvention'), 'Full sign contract belongs to the calculation book');
    const sheets = JSON.parse(files.get('drawing-index.json'));
    validateGeometricDelivery(task, sheets, files, {wall, axis});
    assert.equal(d.manifest.files.length, d.files.length - 1, 'Only manifest itself is excluded from its own digest list');
    assert.deepEqual(JSON.parse(files.get('manifest.json')), d.manifest);
    for (const file of d.manifest.files) {
      assert.ok(files.has(file.name), file.name);
      const bytes = typeof files.get(file.name) === 'string' ? Buffer.from(files.get(file.name), 'utf8') : files.get(file.name);
      assert.equal(bytes.length, file.bytes, file.name);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, file.name);
    }
    assert.equal(createHash('sha256').update(d.bytes).digest('hex'), d.zipSHA256);
    assert.equal(d.report.projectKey, null);
    assert.equal(d.manifest.engineeringApproved, false);
    assert.equal(d.manifest.readyForConstruction, false);
    assert.equal([...files.keys()].some(path => path.startsWith('bim-and-coordination/') || path.endsWith('.ifc')), false,
      'An explicit solver input alone cannot fabricate a BIM deliverable');
  }
});

test('asymmetric three-way results retain every vector component and interface contribution without rounding or double reactions', async () => {
  const model = fixture({wall: true});
  model.frame.loadCases[0].nodalLoads = [{nodeId: 'T0', forces: [100, 200, -1000], moments: [300, 100, 50]}];
  model.wall.nodes.find(n => n.id === 'W0:1').force = [25, -50];
  const d = await createProductionDelivery(workspace(WALL, model), {createdAt: TIME});
  const task = d.report.tasks[0];
  assert.equal(task.status, 'calculated', JSON.stringify(task.error));
  const analysis = task.result.results.analysis;
  assert.ok(analysis.execution.plateEnergyJ > 0, 'Fixture exercises plate bending, not only a rigid translation');
  assert.ok(analysis.frameNodes.some(n => n.rotation.some(v => Math.abs(v) > 1e-10)));
  const totalForce = [0, 0, 0], totalMoment = [0, 0, 0];
  for (const n of analysis.frameNodes) {
    const [x, y, z] = n.position, [fx, fy, fz, mx, my, mz] = n.reaction;
    [fx, fy, fz].forEach((v, i) => { totalForce[i] += v; });
    [y * fz - z * fy + mx, z * fx - x * fz + my, x * fy - y * fx + mz]
      .forEach((v, i) => { totalMoment[i] += v; });
  }
  // External hand totals: 4000 N plate load at (1,1,3), the T0 force/moment,
  // and 25 N horizontal / 50 N downward wall load at (0,0,3).
  [-125, -200, 5050].forEach((v, i) => near(totalForce[i], v, `independent total reaction force ${i}`));
  [4300, -4475, -50].forEach((v, i) => near(totalMoment[i], v, `independent total reaction moment ${i}`));
  const tables = new Map(task.result.tables.map(t => [t.id, t]));
  const vectors = (id, original, select) => {
    const rows = tables.get(id).rows, byId = new Map(rows.map(r => [r.id, r]));
    assert.equal(byId.size, rows.length, `${id} has one row per original object`);
    assert.deepEqual([...byId.keys()].sort(), original.map(r => r.id).sort());
    for (const item of original) for (const [keys, values] of select(item)) {
      assert.deepEqual(keys.map(key => byId.get(item.id)[key]), values, `${id}/${item.id}/${keys.join(',')}`);
    }
  };
  vectors('coupled-frame-nodes', analysis.frameNodes, n => [
    [['xM', 'yM', 'zM'], n.position], [['uxM', 'uyM', 'uzM'], n.displacement],
    [['rxRad', 'ryRad', 'rzRad'], n.rotation], [['FxN', 'FyN', 'FzN', 'MxNm', 'MyNm', 'MzNm'], n.reaction],
  ]);
  vectors('coupled-frame-members', analysis.frameMembers, m => [
    [['FxI', 'FyI', 'FzI', 'MxI', 'MyI', 'MzI', 'FxJ', 'FyJ', 'FzJ', 'MxJ', 'MyJ', 'MzJ'], m.localEndForces],
    [['axisX', 'axisY', 'axisZ'], m.localAxes],
  ]);
  vectors('coupled-plate-nodes', analysis.plateNodes, n => [
    [['xM', 'yM', 'zM'], n.position], [['wM', 'globalUzM'], [n.deflectionM, n.globalUzM]],
    [['betaXRad', 'betaYRad'], n.slopeRotationRad], [['QwN', 'QbetaXNm', 'QbetaYNm'], n.reaction],
    [['globalRxRad', 'globalRyRad'], n.globalRotationXYRad],
    [['globalFzN', 'globalMyNm', 'globalMxNm'], n.globalReactionInPlateDofs],
  ]);
  vectors('coupled-plate-elements', analysis.plateElements, e => [
    [['nodeIds', 'areaM2', 'pressurePa', 'centerDeflectionM', 'centerGlobalUzM'],
      [e.nodeIds, e.areaM2, e.pressurePa, e.centerDeflectionM, e.centerGlobalUzM]],
    [['Mx', 'My', 'Mxy'], e.bendingMomentPerWidthNmPerM], [['Qx', 'Qy'], e.transverseShearPerWidthNPerM],
  ]);
  vectors('coupled-wall-nodes', analysis.wallNodes, n => [
    [['xM', 'yM', 'zM'], n.position], [['uM', 'vM'], n.xy],
    [['localUM', 'localVM'], n.localDisplacementM], [['globalUxM', 'globalUyM', 'globalUzM'], n.globalDisplacementM],
    [['RuN', 'RvN'], n.localReactionN], [['FxN', 'FyN', 'FzN'], n.globalReactionN], [['forceUN', 'forceVN'], n.forceN],
  ]);
  vectors('coupled-wall-elements', analysis.wallElements, e => [
    [['nodeIds', 'areaM2', 'volumeM3'], [e.nodeIds, e.areaM2, e.volumeM3]],
    [['epsilonU', 'epsilonV', 'gammaUV'], e.strain], [['sigmaU', 'sigmaV', 'tauUV'], e.stress],
  ]);
  const frameNodes = new Map(analysis.frameNodes.map(n => [n.id, n]));
  for (const [tableId, links, isWall] of [
    ['coupled-plate-frame-interfaces', analysis.connections, false],
    ['coupled-wall-frame-interfaces', analysis.wallConnections, true],
  ]) {
    const rows = tables.get(tableId).rows;
    assert.equal(rows.length, links.reduce((n, link) => n + link.globalDofOrder.length, 0));
    for (const link of links) for (const [i, component] of link.globalDofOrder.entries()) {
      const matches = rows.filter(row => row.frameNodeId === link.frameNodeId && row.component === component);
      assert.equal(matches.length, 1, `${tableId} one row per shared DOF`);
      const row = matches[0], dof = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'].indexOf(component);
      const plate = isWall ? link.plateResidualN[i] : link.plateResidualInGlobalDofs[i];
      const frame = isWall ? link.frameResidualN[i] : link.frameResidualInGlobalDofs[i];
      const wall = isWall ? link.wallResidualN[i] : link.wallResidualInGlobalDofs[i];
      assert.equal(row.plateResidual, plate);
      assert.equal(row.frameResidual, frame);
      assert.equal(row.wallResidual, wall);
      assert.equal(row.sumResidual, plate + frame + wall);
      assert.equal(row.supportReaction, frameNodes.get(link.frameNodeId).reaction[dof]);
      assert.equal(row.balanceResidual, row.sumResidual - row.supportReaction);
      assert.equal(row.unit, dof < 3 ? 'N' : 'N·m');
      assert.ok(Math.abs(row.balanceResidual) < 1e-6, `${tableId}/${link.frameNodeId}/${component} equilibrium`);
    }
  }
  const metrics = new Map(tables.get('coupled-execution').rows.map(row => [row.metric, row.value]));
  assert.deepEqual(Object.fromEntries(metrics), analysis.execution);
  const signs = new Map(tables.get('coupled-sign-conventions').rows.map(row => [row.topic, row.value]));
  for (const [topic, value] of Object.entries(analysis.signConvention)) assert.equal(signs.get(topic), value);
  assert.deepEqual(signs.get('wallAxes'), analysis.wallAxes);
  const input = new Map(tables.get('coupled-input-records').rows.map(row => [row.path, row.value]));
  assert.equal(input.get('model.elevationSource'), SOURCE);
  assert.deepEqual(input.get('model.frame.loadCases[0]'), model.frame.loadCases[0]);
  assert.deepEqual(input.get('model.wall.nodes[2]'), model.wall.nodes[2]);
  assert.deepEqual(input.get('model.plate.elements[0]'), model.plate.elements[0]);

  // Check actual CSV numeric columns, not only the in-memory presentation rows.
  const files = new Map(d.files.map(file => [file.name, file.content]));
  for (const [id, keys] of [
    ['coupled-frame-members', ['FxI', 'FyI', 'FzI', 'MxI', 'MyI', 'MzI', 'FxJ', 'FyJ', 'FzJ', 'MxJ', 'MyJ', 'MzJ']],
    ['coupled-plate-elements', ['Mx', 'My', 'Mxy', 'Qx', 'Qy']],
    ['coupled-wall-elements', ['sigmaU', 'sigmaV', 'tauUV']],
    ['coupled-plate-frame-interfaces', ['plateResidual', 'frameResidual', 'wallResidual', 'supportReaction', 'balanceResidual']],
    ['coupled-wall-frame-interfaces', ['plateResidual', 'frameResidual', 'wallResidual', 'supportReaction', 'balanceResidual']],
  ]) {
    const table = tables.get(id), records = parseCSV(files.get(`tasks/source/tables/${id}.csv`));
    assert.equal(records.length, table.rows.length + 1);
    for (const [i, row] of table.rows.entries()) for (const key of keys) {
      const column = table.columns.findIndex(c => c.key === key);
      assert.ok(column >= 0);
      assert.equal(Number(records[i + 1][column]), row[key], `${id}/${i}/${key} round-trips without presentation rounding`);
    }
  }
});
