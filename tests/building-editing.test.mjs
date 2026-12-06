import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  createBuildingProject, normalizeBuildingProject, analyzeBuildingProject,
  buildingProjectKey, openingSegment,
} from '../dist/core/building-project.js';
import { previewPartitionMove, applyPartitionMove, PartitionMoveError } from '../dist/core/building-editing.js';
import {
  serializeBuildingProject, parseBuildingProject, buildingMesh, exportBuildingPlanSVG,
  exportBuildingSectionSVG, exportBuildingOBJ, exportBuildingIFC, createBuildingDelivery,
} from '../dist/core/building-io.js';

const clone = structuredClone;
const close = (a, b, epsilon = 1e-7) => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b}`);
const geometryFailures = project => analyzeBuildingProject(project).checks.filter(c => c.status === 'fail' && ['geometry', 'stair-geometry'].includes(c.source));
const byId = (project, collection, id) => project[collection].find(value => value.id === id);
function fixture({ branch = false, reverse = false, horizontal = false } = {}) {
  // Independent clear dimensions: a 12 x 10 m envelope, .20 m walls, a
  // partition at x=6, and 5.70 x 9.60 m clear rooms on either side.
  const p = createBuildingProject({ floorCount: 1 });
  p.buildings[0].width = 12; p.buildings[0].depth = 10;
  p.program = []; p.spaces = []; p.walls = []; p.openings = [];
  const wall = (id, x1, y1, x2, y2, kind = 'external') => ({ id, name: id, levelId: 'L01', x1, y1, x2, y2, thickness: .2, height: 3.35, kind, locked: false });
  const room = (id, x, y, width, depth) => ({ id, name: id, levelId: 'L01', programId: null, kind: 'office', x, y, width, depth, locked: false });
  const opening = (id, wallId, offset, kind = 'door', width = 1) => ({ id, name: id, wallId, kind, offset, width, height: kind === 'door' ? 2.1 : 1.2, sill: kind === 'door' ? 0 : .9, locked: false });
  p.walls = [wall('S', 0, .1, 12, .1), wall('N', 0, 9.9, 12, 9.9), wall('W', .1, .2, .1, 9.8), wall('E', 11.9, .2, 11.9, 9.8), wall('P', 6, .2, 6, 9.8, 'internal')];
  p.spaces = [room('A', .2, .2, 5.7, 9.6), room('B', 6.1, .2, 5.7, 9.6)];
  p.openings = [opening('ENTRY', 'W', 1), opening('D-P', 'P', 2), opening('WIN-A', 'S', 1, 'window', 2), opening('WIN-B', 'S', 8, 'window', 2), opening('WIN-P', 'P', 6, 'window')];
  if (branch) {
    p.spaces[0] = room('A', .2, .2, 5.7, 4.7); p.spaces.push(room('C', .2, 5.1, 5.7, 4.7));
    p.walls.push(wall('T', .2, 5, 5.9, 5, 'internal')); p.openings.push(opening('D-T', 'T', 1));
  }
  if (reverse) for (const w of p.walls) {
    const length = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    for (const o of p.openings.filter(o => o.wallId === w.id)) o.offset = length - o.offset - o.width;
    [w.x1, w.x2] = [w.x2, w.x1]; [w.y1, w.y2] = [w.y2, w.y1];
  }
  if (horizontal) {
    [p.buildings[0].width, p.buildings[0].depth] = [p.buildings[0].depth, p.buildings[0].width];
    for (const w of p.walls) { [w.x1, w.y1] = [w.y1, w.x1]; [w.x2, w.y2] = [w.y2, w.x2]; }
    for (const s of p.spaces) { [s.x, s.y] = [s.y, s.x]; [s.width, s.depth] = [s.depth, s.width]; }
  }
  const normalized = normalizeBuildingProject(p);
  assert.deepEqual(geometryFailures(normalized), [], 'the independent input fixture must already be geometrically valid');
  return normalized;
}
function assertBlocked(project, request, code, ids = []) {
  const original = serializeBuildingProject(project), preview = previewPartitionMove(project, request);
  assert.equal(preview.canApply, false);
  assert.ok(preview.blockers.some(b => b.code === code && ids.every(id => b.objectIds.includes(id))), JSON.stringify(preview.blockers));
  assert.throws(() => applyPartitionMove(project, preview), error => error instanceof PartitionMoveError);
  assert.equal(serializeBuildingProject(project), original, 'a failed preview/apply cannot partially mutate the input');
  return preview;
}

test('positive wall-normal displacement is independent of horizontal/vertical orientation and endpoint order', () => {
  for (const horizontal of [false, true]) for (const reverse of [false, true]) {
    const p = fixture({ horizontal, reverse }), original = clone(p), preview = previewPartitionMove(p, { wallId: 'P', offset: .4 });
    assert.equal(preview.canApply, true, JSON.stringify(preview.blockers));
    assert.equal(preview.axis, horizontal ? 'y' : 'x'); assert.equal(preview.baseKey, buildingProjectKey(p));
    const next = applyPartitionMove(p, JSON.parse(JSON.stringify(preview))), axis = horizontal ? 'y' : 'x';
    const a = byId(next, 'spaces', 'A'), b = byId(next, 'spaces', 'B'), w = byId(next, 'walls', 'P');
    close(w[axis + '1'], 6.4); close(w[axis + '2'], 6.4);
    close(a[horizontal ? 'depth' : 'width'], 6.1); close(b[horizontal ? 'depth' : 'width'], 5.3);
    close(b[axis], 6.5); close(preview.summary.areaBefore, 2 * 5.7 * 9.6); close(preview.summary.areaAfter, 2 * 5.7 * 9.6);
    assert.deepEqual(geometryFailures(next), []); assert.deepEqual(p, original);
    assert.equal(next.revision, p.revision + 1);
    assert.deepEqual(next.spaces.map(s => s.id), p.spaces.map(s => s.id));
    assert.deepEqual(next.openings, p.openings, 'hosted openings move through their host without losing their stable records');
    for (const id of ['D-P', 'WIN-P']) {
      const change = preview.changes.find(c => c.id === id);
      close(change.positionAfter[axis + '1'] - change.positionBefore[axis + '1'], .4);
      close(change.positionAfter[axis + '2'] - change.positionBefore[axis + '2'], .4);
    }
  }
});

test('a negative offset shrinks the negative-side room and grows the positive-side room without moving outer boundaries', () => {
  const p = fixture(), preview = previewPartitionMove(p, { wallId: 'P', offset: -.4 }), next = applyPartitionMove(p, preview);
  close(byId(next, 'spaces', 'A').width, 5.3); close(byId(next, 'spaces', 'B').x, 5.7); close(byId(next, 'spaces', 'B').width, 6.1);
  for (const id of ['N', 'S', 'E', 'W']) assert.deepEqual(byId(next, 'walls', id), byId(p, 'walls', id));
  assert.deepEqual(geometryFailures(next), []);
});

test('perpendicular junctions extend and shorten while their door stays at the same physical location', () => {
  for (const reverse of [false, true]) for (const horizontal of [false, true]) for (const delta of [-.4, .4]) {
    const p = fixture({ branch: true, reverse, horizontal }), preview = previewPartitionMove(p, { wallId: 'P', offset: delta });
    assert.equal(preview.canApply, true, JSON.stringify(preview.blockers));
    const next = applyPartitionMove(p, preview), oldWall = byId(p, 'walls', 'T'), wall = byId(next, 'walls', 'T');
    const oldDoor = byId(p, 'openings', 'D-T'), door = byId(next, 'openings', 'D-T');
    const axis = horizontal ? 'y' : 'x';
    close(Math.max(wall[axis + '1'], wall[axis + '2']), 5.9 + delta);
    close(Math.min(wall[axis + '1'], wall[axis + '2']), .2);
    const before = openingSegment(oldWall, oldDoor), after = openingSegment(wall, door);
    for (const key of ['x1', 'y1', 'x2', 'y2']) close(before[key], after[key]);
    close(door.offset, oldDoor.offset + (reverse ? delta : 0));
    // T-wall area changes by .20*delta. That amount comes from net room area.
    close(preview.summary.areaAfter - preview.summary.areaBefore, -.2 * delta);
    assert.deepEqual(geometryFailures(next), []); assert.equal(preview.summary.spaces, 3); assert.equal(preview.summary.walls, 2);
  }
});

test('real default-project edits preserve declared targets and expose the resulting area deviation', () => {
  const p = createBuildingProject(), preview = previewPartitionMove(p, { wallId: 'L01-W-P-A-0', offset: .3 });
  assert.equal(preview.canApply, true); assert.equal(preview.analysis.summary.geometryValid, true);
  assert.ok(preview.analysis.checks.some(c => c.code === 'target-room-area' && c.status === 'fail'));
  const next = applyPartitionMove(p, preview);
  assert.deepEqual(next.program, p.program); assert.deepEqual(next.constraints, p.constraints);
  assert.equal(preview.analysis.summary.engineeringApproved, false); assert.equal(next.provenance.geometryReviewed, false);
  close(preview.summary.areaBefore, 116); close(preview.summary.areaAfter, 116);
});

test('all participating object and parent locks block atomically, including hosted apertures with unchanged local offsets', () => {
  for (const [collection, id, expected] of [
    ['buildings', 'B01', 'locked-building'], ['levels', 'L01', 'locked-level'], ['walls', 'P', 'locked-object'],
    ['spaces', 'A', 'locked-object'], ['spaces', 'B', 'locked-object'], ['walls', 'T', 'locked-object'],
    ['openings', 'D-P', 'locked-opening-host'], ['openings', 'D-T', 'locked-opening-host'],
  ]) {
    const p = fixture({ branch: true }); byId(p, collection, id).locked = true;
    assertBlocked(p, { wallId: 'P', offset: .4 }, expected, [id]);
  }
});

test('a locked stationary boundary does not prevent an interior junction sliding along it', () => {
  const p = fixture(); byId(p, 'walls', 'S').locked = true;
  const preview = previewPartitionMove(p, { wallId: 'P', offset: .4 });
  assert.equal(preview.canApply, true); const next = applyPartitionMove(p, preview);
  assert.deepEqual(byId(next, 'walls', 'S'), byId(p, 'walls', 'S'));
});

test('stale or altered previews cannot execute, while newly recorded issue evidence is retained', () => {
  const p = fixture(), preview = previewPartitionMove(p, { wallId: 'P', offset: .4 }), stale = clone(p); stale.name += ' revised';
  assert.throws(() => applyPartitionMove(stale, preview), error => error.code === 'stale-partition-preview');
  const altered = clone(preview); altered.commands[0].changes.x1 += .2;
  assert.throws(() => applyPartitionMove(p, altered), error => error.code === 'changed-partition-preview');
  const redirected = clone(preview); redirected.offset = -.4;
  assert.throws(() => applyPartitionMove(p, redirected), error => error.code === 'changed-partition-preview');
  const forged = clone(preview); forged.offset = 20; forged.blockers = []; forged.canApply = true;
  assert.throws(() => applyPartitionMove(p, forged), error => error.code === 'partition-move-blocked');
  p.issues.push({ id: 'ISSUE', title: '保留记录', discipline: 'architecture', status: 'open', note: '项目本轮反馈', objectIds: ['P'] });
  const next = applyPartitionMove(p, preview); assert.deepEqual(next.issues, p.issues);
});

test('invalid displacement, unknown objects and external-envelope requests return actionable blockers', () => {
  const p = fixture();
  for (const offset of [NaN, Infinity, '0.4', 1001]) assertBlocked(p, { wallId: 'P', offset }, 'invalid-offset');
  assertBlocked(p, { wallId: 'P', offset: 0 }, 'no-movement');
  assertBlocked(p, { wallId: 'missing', offset: .4 }, 'wall-not-found');
  assertBlocked(p, { wallId: 'S', offset: .4 }, 'external-wall', ['S']);
  assertBlocked(p, { wallId: 'P', offset: .4, force: true }, 'invalid-options');
});

test('room collapse and a shortened host cutting through an existing aperture block without partial edits', () => {
  assertBlocked(fixture(), { wallId: 'P', offset: 6 }, 'space-collapse', ['B']);
  assertBlocked(fixture({ branch: true }), { wallId: 'P', offset: -4 }, 'opening-outside-host', ['D-T', 'T']);
});

test('a window may not silently switch room ownership when a partition moves past it', () => {
  const p = fixture(); const window = byId(p, 'openings', 'WIN-A'); window.offset = 4.5; window.width = 1;
  assert.deepEqual(geometryFailures(p), []);
  const preview = assertBlocked(p, { wallId: 'P', offset: -2 }, 'opening-space-change', ['WIN-A', 'A', 'B']);
  assert.equal(preview.analysis.summary.geometryValid, true, 'ordinary door connectivity checks alone cannot catch this window ownership change');
});

test('partially shared room edges and collinear chains are identified rather than silently changing topology', () => {
  const p = fixture(), original = byId(p, 'walls', 'P');
  p.openings = p.openings.filter(o => o.id !== 'WIN-P');
  original.y2 = 5; p.walls.push({ ...original, id: 'P2', name: 'P2', y1: 5, y2: 9.8 });
  assert.deepEqual(geometryFailures(p), []);
  const preview = assertBlocked(p, { wallId: 'P', offset: .4 }, 'partial-space-boundary', ['P', 'A']);
  assert.ok(preview.blockers.some(b => b.code === 'collinear-chain' && b.objectIds.includes('P2')));
});

test('ambiguous junctions, already broken affected boundaries and vertical core modifications are rejected with IDs', () => {
  const ambiguous = fixture(); ambiguous.walls.push({ ...byId(ambiguous, 'walls', 'P'), id: 'SHORT', name: 'SHORT', x1: 5.95, x2: 6.05, y1: 4, y2: 4 });
  assertBlocked(ambiguous, { wallId: 'P', offset: .4 }, 'ambiguous-junction', ['P', 'SHORT']);
  const broken = fixture(); broken.walls = broken.walls.filter(w => w.id !== 'N');
  assertBlocked(broken, { wallId: 'P', offset: .4 }, 'existing-geometry-error', ['A']);
  const core = fixture(); byId(core, 'spaces', 'A').kind = 'lift';
  assertBlocked(core, { wallId: 'P', offset: .4 }, 'vertical-core', ['A', 'P']);
});

test('unrelated existing geometry failures remain visible and do not become a fabricated all-clear', () => {
  const p = fixture(); p.site.width = 80;
  p.buildings.push({ id: 'B02', name: '未完成小楼', x: 50, y: 12, width: 12, depth: 10, locked: false });
  p.levels.push({ ...p.levels[0], id: 'L02', buildingId: 'B02', name: '未完成楼层' });
  const before = geometryFailures(p).map(c => c.id), preview = previewPartitionMove(p, { wallId: 'P', offset: .4 });
  assert.ok(before.length > 0); assert.equal(preview.canApply, true, JSON.stringify(preview.blockers));
  const next = applyPartitionMove(p, preview);
  assert.deepEqual(geometryFailures(next).map(c => c.id), before);
  assert.equal(preview.analysis.summary.geometryValid, false); assert.equal(preview.analysis.summary.engineeringApproved, false);
});

test('JSON roundtrip, metric SVG, actual mesh and IFC reflect the same edit; restoring the saved project restores all exports', () => {
  const p = fixture({ branch: true, reverse: true }), saved = serializeBuildingProject(p);
  const exports = project => ({ plan: exportBuildingPlanSVG(project, 'L01'), section: exportBuildingSectionSVG(project, { axis: 'y', position: 3 }), obj: exportBuildingOBJ(project), ifc: exportBuildingIFC(project, { createdAt: '2026-12-06T00:00:00.000Z' }) });
  const originalExports = exports(p), next = applyPartitionMove(p, previewPartitionMove(p, { wallId: 'P', offset: .4 }));
  const reopened = parseBuildingProject(serializeBuildingProject(next)), changed = exports(reopened);
  assert.deepEqual(reopened, next); assert.notEqual(changed.plan, originalExports.plan); assert.notEqual(changed.obj, originalExports.obj); assert.notEqual(changed.ifc, originalExports.ifc);
  assert.match(changed.plan, /data-space-id="A" data-x="0.2" data-y="0.2" data-width="6.1" data-depth="4.7"/);
  const mesh = buildingMesh(reopened), vertices = mesh.objects.filter(o => o.id === 'P').flatMap(o => mesh.vertices.slice(o.vertexStart, o.vertexStart + o.vertexCount));
  close(Math.min(...vertices.map(v => v[0])), p.buildings[0].x + 6.3);
  close(Math.max(...vertices.map(v => v[0])), p.buildings[0].x + 6.5);
  const restored = parseBuildingProject(saved); assert.deepEqual(exports(restored), originalExports);
  assert.equal(serializeBuildingProject(p), saved);
});

test('independent Python readers verify the edited JSON/SVG/OBJ/IFC delivery including reversed hosts and openings', { timeout: 60000 }, async () => {
  const root = path.resolve(import.meta.dirname, '..'), folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-linked-edit-'));
  try {
    const p = fixture({ branch: true, reverse: true }), next = applyPartitionMove(p, previewPartitionMove(p, { wallId: 'P', offset: .4 }));
    const delivery = await createBuildingDelivery(next, { sourceRevision: 'linked-edit-test' });
    const zip = path.join(folder, 'linked.zip'), report = path.join(folder, 'report.json'); fs.writeFileSync(zip, delivery.bytes);
    const result = spawnSync('python', ['scripts/validate-building-files.py', '--zip', zip, '--output', report], { cwd: root, encoding: 'utf8', maxBuffer: 2000000 });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const data = JSON.parse(fs.readFileSync(report, 'utf8'));
    assert.equal(data.zipCRC, 'passed'); assert.equal(data.obj.status, 'passed'); assert.equal(data.svg.status, 'passed');
    if (process.env.TENSORARCHITECT_REQUIRE_IFC === '1') assert.equal(data.ifc.status, 'passed');
    if (data.ifc.status === 'passed') { assert.equal(data.ifc.schemaErrors, 0); assert.equal(data.ifc.wallBooleanVolumeChecks.length, next.walls.length); }
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
