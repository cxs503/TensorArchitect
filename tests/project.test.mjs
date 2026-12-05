import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MODEL, evaluate } from '../dist/core/physics.js';
import { createProject, parseProject, serializeProject, exportDXF, exportOBJ, exportSVG, exportCSV, exportReport } from '../dist/core/project.js';

test('project round-trip keeps current, baseline and saved models but drops numerical caches', () => {
  const p = createProject(DEFAULT_MODEL);
  p.current.overhang.W = 1.2;
  p.saved.push({ id: 'option-1', name: '侧翼方案', model: structuredClone(p.current), result: { stale: true } });
  p.result = { stale: true };
  const round = parseProject(serializeProject(p));
  assert.equal(round.current.overhang.W, 1.2);
  assert.equal(round.baseline.overhang.W, DEFAULT_MODEL.overhang.W);
  assert.equal(round.saved[0].name, '侧翼方案');
  assert.equal('result' in round, false);
  assert.equal('result' in round.saved[0], false);
});

test('import rejects schema, wrong types, nonfinite numbers and unsafe objects', () => {
  const p = createProject(DEFAULT_MODEL);
  assert.throws(() => parseProject('{'), /JSON/);
  assert.throws(() => parseProject(JSON.stringify({ ...p, schemaVersion: 2 })), /版本/);
  assert.throws(() => parseProject(JSON.stringify({ ...p, format: 'unrelated' })), /TensorArchitect/);
  assert.throws(() => parseProject(JSON.stringify({ ...p, current: [] })), /对象/);
  assert.throws(() => parseProject(JSON.stringify({ ...p, current: { ...p.current, width: '36' } })));
  assert.throws(() => parseProject(JSON.stringify({ ...p, current: { ...p.current, floors: -1 } })));
  assert.throws(() => parseProject(JSON.stringify(p).replace('"width":36', '"width":1e999')), /非有限/);
  assert.throws(() => parseProject('{"__proto__":{"polluted":true}}'), /不允许/);
  assert.throws(() => serializeProject({ ...p, current: { ...p.current, width: Infinity } }), /非有限/);
  assert.throws(() => parseProject(' '.repeat(2 * 1024 * 1024 + 1)), /2 MB/);
});

test('saved project identifiers are unique and project limits are enforced', () => {
  const p = createProject(DEFAULT_MODEL);
  p.saved = [{ id: 'x', name: '一', model: p.current }, { id: 'x', name: '二', model: p.current }];
  assert.throws(() => serializeProject(p), /重复/);
  p.saved = [];
  p.name = 'a'.repeat(121);
  assert.throws(() => serializeProject(p), /120/);
});

test('DXF has metres, a closed footprint, independent shade/window layers, and valid pairs', () => {
  const dxf = exportDXF(DEFAULT_MODEL);
  const pairs = dxf.trim().split('\n');
  assert.equal(pairs.length % 2, 0);
  assert.match(dxf, /\$INSUNITS\n70\n6/);
  assert.match(dxf, /8\nBUILDING\n100\nAcDbPolyline\n90\n4\n70\n1/);
  assert.match(dxf, /8\nWINDOWS\n/);
  assert.match(dxf, /8\nOVERHANG\n/);
  assert.match(dxf, /8\nFINS\n/);
  assert.equal(pairs.at(-1), 'EOF');
  assert.doesNotMatch(dxf, /NaN|Infinity/);
});

test('OBJ exports finite metre-based 3D geometry and valid face references', () => {
  const model = { ...structuredClone(DEFAULT_MODEL), rotation: 27 };
  const obj = exportOBJ(model);
  const lines = obj.trim().split('\n');
  const vertices = lines.filter(x => x.startsWith('v ')).map(x => x.split(' ').slice(1).map(Number));
  const faces = lines.filter(x => x.startsWith('f ')).map(x => x.split(' ').slice(1).map(Number));
  assert.ok(vertices.length > 100);
  assert.ok(vertices.every(v => v.length === 3 && v.every(Number.isFinite)));
  assert.ok(faces.every(f => f.length === 4 && f.every(i => Number.isInteger(i) && i > 0 && i <= vertices.length)));
  assert.equal(Math.max(...vertices.map(v => v[1])), model.floors * model.floorHeight);
  assert.match(obj, /g W_floor1_bay1_glazing/);
  assert.match(obj, /units: metres/);
});

test('SVG and report escape untrusted project names', () => {
  const name = '<script>alert("x")</script> & detail';
  const model = { ...structuredClone(DEFAULT_MODEL), name };
  const p = createProject(model);
  const svg = exportSVG(model);
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /&lt;script&gt;/);
  assert.match(svg, /&amp; detail/);
  const report = exportReport(p, null);
  assert.doesNotMatch(report, /<script>/);
  assert.match(report, /尚无匹配的计算结果/);
  assert.match(report, /基准模型尚未匹配复算/);
});

test('CSV carries actual values and refuses missing metrics', () => {
  const result = evaluate(DEFAULT_MODEL);
  const csv = exportCSV(result);
  assert.equal(csv.trim().split('\r\n').length, 5);
  assert.match(csv, /shgc_direct_heat_gain_kWh_per_m2_facade/);
  assert.ok(csv.includes(String(result.facades.W.daylight.mean)));
  assert.throws(() => exportCSV(null), /先完成/);
  assert.throws(() => exportCSV({ facades: { N: {} } }), /不完整/);
});

test('report displays matching baseline deltas and refuses stale current calculation', () => {
  const p = createProject(DEFAULT_MODEL);
  const result = evaluate(p.current);
  const report = exportReport(p, result, result);
  assert.match(report, /当前结果与本报告模型参数一致/);
  assert.match(report, /基准结果与报告所用基准模型一致/);
  p.current.overhang.W += 0.1;
  const stale = exportReport(p, result, result);
  assert.match(stale, /尚无匹配的计算结果/);
  assert.doesNotMatch(stale, /当前结果与本报告模型参数一致/);
});
