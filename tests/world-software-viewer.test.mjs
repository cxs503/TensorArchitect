import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraMatrix } from '../dist/world-viewer.js';
import {
  clipHomogeneousPolygon, prepareSoftwareMesh, projectSoftwareMesh,
  shadeSoftwareColor, SOFTWARE_SUBPIXEL_AREA,
} from '../dist/world-viewer-software.js';

// Mathematical checks only. Actual Canvas rendering and interactions are
// separately exercised in a browser against the published Blender meshes.
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const front = 0xff0000ff, back = 0x0000ffff;
const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
function mesh(triangles) {
  return {
    count: triangles.length, positions: new Float32Array(triangles.flat(2)),
    front: new Uint32Array(triangles.length).fill(front), back: new Uint32Array(triangles.length).fill(back),
  };
}
const view = (patch = {}) => ({ matrix: IDENTITY, width: 100, height: 100, pixelRatio: 1, clipHeight: Infinity, ...patch });
function accounted(stats) {
  assert.equal(stats.processedTriangles, stats.totalTriangles);
  assert.equal(stats.displayedTriangles + stats.heightDiscarded + stats.outsideTriangles + stats.subpixelTriangles + stats.transparentTriangles, stats.totalTriangles);
}

test('height clipping preserves the part of a triangle below the cut and interpolates exact intersections', () => {
  const polygon = [[-.8, -.6, 0, 1, -1], [.8, -.6, 0, 1, -1], [0, .8, 0, 1, 1]];
  const clipped = clipHomogeneousPolygon(polygon, 0);
  assert.equal(clipped.length, 4);
  assert.ok(clipped.every(p => p[4] <= 0));
  const intersections = clipped.filter(p => p[4] === 0).sort((a, b) => a[0] - b[0]);
  assert.equal(intersections.length, 2);
  close(intersections[0][0], -.4); close(intersections[1][0], .4);
  for (const p of intersections) close(p[1], .1);
  const oneBelow = clipHomogeneousPolygon([polygon[0], [...polygon[1].slice(0, 4), 1], polygon[2]], 0);
  assert.equal(oneBelow.length, 3);
  assert.equal(oneBelow.filter(p => p[4] === 0).length, 2);
  assert.deepEqual(clipHomogeneousPolygon(polygon.map(p => [...p.slice(0, 4), 1]), 0), []);
});

test('homogeneous near and viewport clipping bounds perspective division without dropping crossing faces', () => {
  const clipped = clipHomogeneousPolygon([[-.6, -.6, -2, 1, 0], [2, -.6, 0, 1, 0], [0, .6, 0, 1, 0]]);
  assert.ok(clipped.length >= 4);
  for (const p of clipped) {
    assert.ok(p[3] >= 1e-7);
    for (const coordinate of p.slice(0, 3)) assert.ok(Math.abs(coordinate / p[3]) <= 1 + 1e-9);
  }
  assert.ok(clipped.some(p => Math.abs(p[2] / p[3] + 1) < 1e-9));
  assert.ok(clipped.some(p => Math.abs(p[0] / p[3] - 1) < 1e-9));
  assert.deepEqual(clipHomogeneousPolygon([[0, 0, 0, -1, 0], [.1, 0, 0, -1, 0], [0, .1, 0, -1, 0]]), []);
});

test('shared perspective projects nearer faces larger and orders complete faces from far to near', async () => {
  const triangleAt = x => [[x, -.2, -.2], [x, .2, -.2], [x, 0, .2]];
  const frame = await projectSoftwareMesh(mesh([triangleAt(.3), triangleAt(-.3)]), view({ matrix: cameraMatrix([3, 0, 0], 1) }));
  accounted(frame.stats);
  assert.deepEqual([...frame.order], [1, 0]);
  close(frame.scratch.depths[0], 2.7); close(frame.scratch.depths[1], 3.3);
  const c = frame.scratch.coordinates;
  assert.ok(Math.abs(c[2] - c[0]) > Math.abs(c[8] - c[6]));
  const spanRatio = Math.abs((c[2] - c[0]) / (c[8] - c[6]));
  close(spanRatio, 3.3 / 2.7);
});

test('projected height clipping keeps a quadrilateral and selects the correct front/back lighting', async () => {
  const triangle = [[-.8, -.6, -.5], [.8, -.6, -.5], [0, .8, .5]];
  const frame = await projectSoftwareMesh(mesh([triangle, [...triangle].reverse()]), view({ clipHeight: 0 }));
  accounted(frame.stats);
  assert.equal(frame.stats.heightClippedTriangles, 2);
  assert.equal(frame.count, 2);
  assert.equal(frame.scratch.extra[0].length, 8);
  assert.equal(frame.scratch.extra[1].length, 8);
  assert.deepEqual([...frame.scratch.colors], [front, back]);
  const ys = [...frame.scratch.extra[0]].filter((_, i) => i % 2);
  close(Math.min(...ys), 45); close(Math.max(...ys), 80);
});

test('every source face is considered; only counted subpixel faces return when zoomed', async () => {
  const large = [[-.5, -.5, 0], [.5, -.5, 0], [0, .5, 0]];
  const tiny = [[0, 0, 0], [.01, 0, 0], [0, .01, 0]];
  const input = mesh([...Array.from({ length: 4097 }, () => large), tiny]);
  const frame = await projectSoftwareMesh(input, view());
  accounted(frame.stats);
  assert.equal(frame.stats.displayedTriangles, 4097);
  assert.equal(frame.stats.subpixelTriangles, 1);
  assert.equal(frame.stats.subpixelAreaCSS, SOFTWARE_SUBPIXEL_AREA);
  const zoomMatrix = new Float32Array(IDENTITY); zoomMatrix[0] = zoomMatrix[5] = 10;
  const zoomed = await projectSoftwareMesh(mesh([tiny]), view({ matrix: zoomMatrix }));
  assert.equal(zoomed.count, 1);
  const hidpi = await projectSoftwareMesh(mesh([tiny]), view({ width: 200, height: 200, pixelRatio: 2 }));
  assert.equal(hidpi.count, 0, 'same CSS pixel threshold on a higher density canvas');
});

test('face counters distinguish height, frustum, invisible material and subpixel omissions', async () => {
  const input = mesh([
    [[-.2, -.2, -.2], [.2, -.2, -.2], [0, .2, -.2]],
    [[-.2, -.2, .2], [.2, -.2, .2], [0, .2, .2]],
    [[2, 0, -.2], [3, 0, -.2], [2, 1, -.2]],
    [[-.2, -.2, -.2], [.2, -.2, -.2], [0, .2, -.2]],
    [[0, 0, -.2], [.001, 0, -.2], [0, .001, -.2]],
  ]);
  input.front[3] = input.back[3] = 0xff000000;
  const frame = await projectSoftwareMesh(input, view({ clipHeight: 0 }));
  accounted(frame.stats);
  for (const key of ['displayedTriangles', 'heightDiscarded', 'outsideTriangles', 'transparentTriangles', 'subpixelTriangles']) assert.equal(frame.stats[key], 1, key);
});

test('mesh preparation retains all positions and uses normalized material lighting on both sides', async () => {
  const positions = [[-2, 0, 0], [2, 0, 0], [0, 2, 2]];
  const values = new Float32Array(positions.flatMap(p => [...p, 0, 0, 4, 1, 0, 0, .5]));
  const original = new Float32Array(values);
  const prepared = await prepareSoftwareMesh({ triangles: 1, bounds: { min: [-2, -2, -2], max: [2, 2, 2] } }, values);
  assert.deepEqual([...prepared.positions], [-.5, 0, 0, .5, 0, 0, 0, .5, .5]);
  assert.deepEqual(values, original);
  const lightFront = shadeSoftwareColor([1, 0, 0], [0, 0, 4], true, .5);
  const lightBack = shadeSoftwareColor([1, 0, 0], [0, 0, 1], false, .5);
  assert.ok(lightFront[0] > lightBack[0]);
  assert.deepEqual(lightFront.slice(1), [0, 0, 128 / 255]);
  assert.deepEqual(lightFront, shadeSoftwareColor([1, 0, 0], [0, 0, 1], true, .5));
  const ambient = Math.round(Math.pow(.38, 1 / 2.2) * 255);
  assert.equal(lightBack[0], ambient);
});
