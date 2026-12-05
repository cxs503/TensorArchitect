import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MODEL, normalizeModel, evaluate, facadeNormal, windowGeometry } from '../dist/core/physics.js';
import { createProject, exportOBJ, exportDXF, exportReport } from '../dist/core/project.js';

const FACADES = ['N', 'E', 'S', 'W'];
const near = (actual, expected, tolerance, label = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected} (tol ${tolerance})`);
const subtract = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = v => Math.hypot(...v);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

function readOBJ(source) {
  const vertices = [], faces = [];
  let group = '';
  for (const line of source.split('\n')) {
    if (line.startsWith('v ')) vertices.push(line.split(' ').slice(1).map(Number));
    if (line.startsWith('g ')) group = line.slice(2);
    if (line.startsWith('f ')) {
      const points = line.split(' ').slice(1).map(x => vertices[Number(x) - 1]);
      const norm = cross(subtract(points[1], points[0]), subtract(points[2], points[0]));
      const area = length(norm) / 2 + length(cross(subtract(points[2], points[0]), subtract(points[3], points[0]))) / 2;
      faces.push({ group, points, area, normal: norm.map(x => x / length(norm)) });
    }
  }
  return { vertices, faces };
}

function readDXFOutline(source) {
  const tokens = source.trim().split('\n'), entities = [];
  let current = null;
  for (let i = 0; i < tokens.length; i += 2) {
    const code = Number(tokens[i]), value = tokens[i + 1];
    if (code === 0) {
      if (current) entities.push(current);
      current = { type: value, layer: '', points: [], closed: false };
    } else if (current && code === 8) current.layer = value;
    else if (current && code === 10) current.points.push([Number(value)]);
    else if (current && code === 20 && current.points.length) current.points.at(-1).push(Number(value));
    else if (current && code === 70) current.closed = value === '1';
  }
  return entities.find(e => e.type === 'LWPOLYLINE' && e.layer === 'BUILDING');
}

test('exported glazing areas reproduce the physical WWR and stable facade energy denominator', () => {
  const model = normalizeModel({ ...structuredClone(DEFAULT_MODEL), width: 37.4, depth: 17.6, floors: 3, floorHeight: 3.7, rotation: 37,
    wwr: { N: .12, E: .31, S: .55, W: .62 } });
  const obj = readOBJ(exportOBJ(model)), result = evaluate(model);
  for (const face of FACADES) {
    const windows = obj.faces.filter(f => f.group.startsWith(face + '_') && f.group.endsWith('_glazing'));
    const walls = obj.faces.filter(f => f.group.startsWith(face + '_') && f.group.includes('_wall_'));
    const glassArea = windows.reduce((sum, f) => sum + f.area, 0);
    const wallArea = walls.reduce((sum, f) => sum + f.area, 0);
    const totalArea = (face === 'N' || face === 'S' ? model.width : model.depth) * model.floorHeight * model.floors;
    near(glassArea + wallArea, totalArea, 3e-5, `${face} exterior partition`);
    near(glassArea / totalArea, model.wwr[face], 1e-7, `${face} actual exported WWR`);
    const solar = result.facades[face].solar;
    near(solar.transmittedKWhM2Facade * totalArea, solar.transmittedKWhM2Glazing * glassArea, 2e-5, `${face} total transmitted energy`);
  }
});

test('rotated OBJ facade normals and glazing/shade coordinates agree with the physics coordinate system', () => {
  for (const rotation of [0, 37, 90, 217, 360]) {
    const model = normalizeModel({ ...structuredClone(DEFAULT_MODEL), rotation });
    const obj = readOBJ(exportOBJ(model));
    for (const face of FACADES) {
      const n = facadeNormal(face, rotation), normal = [n.x, n.y, n.z];
      const offset = (face === 'N' || face === 'S' ? model.depth : model.width) / 2;
      const w = windowGeometry(model, face);
      const glazing = obj.faces.find(f => f.group === `${face}_floor1_bay1_glazing`);
      near(dot(glazing.normal, normal), 1, 1e-12, `${face} rotated outward normal`);
      for (const p of glazing.points) near(dot(p, normal), offset, 1e-7, `${face} facade plane`);
      near(Math.min(...glazing.points.map(p => p[1])), w.sill, 1e-7, `${face} sill`);
      near(Math.max(...glazing.points.map(p => p[1])), w.top, 1e-7, `${face} head`);
      near(glazing.area, w.width * w.height, 1e-6, `${face} representative aperture`);
      if (model.overhang[face]) {
        const shade = obj.faces.find(f => f.group === `${face}_floor1_bay1_overhang`);
        near(Math.max(...shade.points.map(p => dot(p, normal) - offset)), model.overhang[face], 1e-7, `${face} overhang depth`);
        for (const p of shade.points) near(p[1], w.top, 1e-7, `${face} overhang at window head`);
      }
      if (model.fin[face]) {
        const fin = obj.faces.find(f => f.group === `${face}_floor1_bay1_fin_left`);
        near(Math.max(...fin.points.map(p => dot(p, normal) - offset)), model.fin[face], 1e-7, `${face} fin depth`);
        near(Math.max(...fin.points.map(p => p[1])) - Math.min(...fin.points.map(p => p[1])), w.height, 1e-7, `${face} fin height`);
      }
    }
  }
});

test('DXF footprint and OBJ base preserve the same rotated metre coordinates and footprint area', () => {
  const model = normalizeModel({ ...structuredClone(DEFAULT_MODEL), width: 23.5, depth: 15.2, rotation: 123 });
  const outline = readDXFOutline(exportDXF(model));
  const base = readOBJ(exportOBJ(model)).faces.find(f => f.group === 'base');
  assert.equal(outline.closed, true);
  assert.equal(outline.points.length, 4);
  for (const [x, z] of outline.points) assert.ok(base.points.some(p => Math.abs(p[0] - x) < 1e-8 && Math.abs(p[2] - z) < 1e-8));
  near(base.area, model.width * model.depth, 2e-6, 'actual exported footprint area');
});

test('report cannot imply a design improvement by subtracting different design-day scenarios', () => {
  const project = createProject(DEFAULT_MODEL);
  project.current = normalizeModel({ ...project.current, month: 12, day: 21 });
  const result = evaluate(project.current), originalBaseline = evaluate(project.baseline);
  const mismatch = exportReport(project, result, originalBaseline);
  assert.match(mismatch, /设计场景不一致/);
  assert.match(mismatch, /共同场景下复算基准/);
  assert.doesNotMatch(mismatch, /并采用共同设计场景/);
  const sharedBaseline = normalizeModel({ ...project.baseline, month: 12, day: 21 });
  const aligned = exportReport({ ...project, baseline: sharedBaseline }, result, evaluate(sharedBaseline));
  assert.match(aligned, /并采用共同设计场景/);
  assert.doesNotMatch(aligned, /设计场景不一致/);
});
