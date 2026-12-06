/** Transactional editing of the existing orthogonal building model.
 * A positive offset always means project-local +X for a vertical wall, or +Y
 * for a horizontal wall. Wall endpoint order never changes that convention.
 * This module creates explicit edits; it does not relax a programme or claim
 * building-code, structural or construction-detail approval.
 */
import {
  normalizeBuildingProject, analyzeBuildingProject, buildingProjectKey,
  applyBuildingCommands, openingSegment,
} from './building-project.js';

const EPS = 1e-7, JOIN = 1e-6;
const clone = value => structuredClone(value);
const round = value => Math.round(value * 1e10) / 1e10;
const near = (a, b) => Math.abs(a - b) <= JOIN;
const overlap = (a, b, c, d) => Math.min(b, d) - Math.max(a, c) > EPS;
const equalIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);
const geometryFailure = check => check.status === 'fail' && ['geometry', 'stair-geometry'].includes(check.source);
const checkKey = check => check.source + ':' + check.code + ':' + [...check.objectIds].sort().join('|');

function wallFrame(wall) {
  const axis = Math.abs(wall.x2 - wall.x1) < EPS ? 'x' : 'y';
  const tangent = axis === 'x' ? 'y' : 'x';
  return { axis, tangent, position: wall[axis + '1'],
    start: Math.min(wall[tangent + '1'], wall[tangent + '2']),
    end: Math.max(wall[tangent + '1'], wall[tangent + '2']) };
}
function spaceFrame(space, axis) {
  return axis === 'x'
    ? { start: space.x, end: space.x + space.width, low: space.y, high: space.y + space.depth, origin: 'x', size: 'width' }
    : { start: space.y, end: space.y + space.depth, low: space.x, high: space.x + space.width, origin: 'y', size: 'depth' };
}
function openingSpaces(project, opening, wall) {
  const frame = wallFrame(wall), segment = openingSegment(wall, opening);
  const start = Math.min(segment[frame.tangent + '1'], segment[frame.tangent + '2']);
  const end = Math.max(segment[frame.tangent + '1'], segment[frame.tangent + '2']);
  return project.spaces.filter(space => {
    if (space.levelId !== wall.levelId) return false;
    const s = spaceFrame(space, frame.axis);
    return (near(s.end, frame.position - wall.thickness / 2) || near(s.start, frame.position + wall.thickness / 2))
      && s.low <= start + EPS && s.high >= end - EPS;
  }).map(space => space.id).sort();
}
function pick(object, keys) { return Object.fromEntries(keys.map(key => [key, object[key]])); }

export class PartitionMoveError extends RangeError {
  constructor(message, blockers, code = 'partition-move-blocked') {
    super(message); this.name = 'PartitionMoveError'; this.code = code; this.blockers = clone(blockers);
  }
}

/** Return an immutable-by-convention, serializable preview. Input is never changed.
 * Invalid projects throw through the canonical normalizer. Unsupported edits
 * return blockers, so the UI can show specific object IDs without losing input.
 */
export function previewPartitionMove(input, options = {}) {
  const project = normalizeBuildingProject(input), baseKey = buildingProjectKey(project);
  const beforeAnalysis = analyzeBuildingProject(project), blockers = [], changes = [], commands = [];
  const { wallId, offset } = options && typeof options === 'object' ? options : {};
  const preview = { baseKey, wallId: typeof wallId === 'string' ? wallId : null,
    offset: typeof offset === 'number' && Number.isFinite(offset) ? offset : null, axis: null, units: 'm',
    commands, changes, blockers, analysis: null, canApply: false, affectedObjectIds: [], summary: null };
  const block = (code, message, ids = []) => {
    const objectIds = [...new Set(ids)].filter(Boolean).sort();
    if (!blockers.some(b => b.code === code && equalIds(b.objectIds, objectIds))) blockers.push({ code, message, objectIds });
  };
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Object.keys(options).some(key => !['wallId', 'offset'].includes(key))) block('invalid-options', '联动移动只接受 wallId 和 offset 两项输入。');
  const wall = project.walls.find(w => w.id === wallId);
  if (!wall) block('wall-not-found', '请选择项目中存在的内隔墙。', typeof wallId === 'string' ? [wallId] : []);
  if (typeof offset !== 'number' || !Number.isFinite(offset) || Math.abs(offset) > 1000) block('invalid-offset', '位移须为以米计的有限数字，绝对值不超过 1000 m。', wall ? [wall.id] : []);
  else if (Math.abs(offset) <= EPS) block('no-movement', '请输入非零位移；正数沿建筑局部 X 或 Y 正向。', wall ? [wall.id] : []);
  if (wall && wall.kind !== 'internal') block('external-wall', '本操作只移动内隔墙；外墙包络须使用独立的包络编辑。', [wall.id]);
  if (blockers.length) return preview;

  const frame = wallFrame(wall), delta = round(offset), half = wall.thickness / 2;
  preview.axis = frame.axis;
  const levelWalls = project.walls.filter(w => w.levelId === wall.levelId);
  const levelSpaces = project.spaces.filter(s => s.levelId === wall.levelId);
  const updates = new Map(), reasons = new Map(), affectedSpaces = new Map();
  function update(collection, object, fields, reason) {
    const key = collection + ':' + object.id;
    if (!updates.has(key)) updates.set(key, { collection, object, fields: {} });
    Object.assign(updates.get(key).fields, fields);
    if (!reasons.has(key)) reasons.set(key, new Set());
    reasons.get(key).add(reason);
  }
  update('walls', wall, { [frame.axis + '1']: round(wall[frame.axis + '1'] + delta),
    [frame.axis + '2']: round(wall[frame.axis + '2'] + delta) }, 'partition-translation');

  // A room must share its complete rectangular edge with the moved segment.
  // A partially shared edge would require changing the room's topology.
  const sides = { negative: [], positive: [] };
  for (const space of levelSpaces) {
    const s = spaceFrame(space, frame.axis);
    if (!overlap(s.low, s.high, frame.start, frame.end)) continue;
    const side = near(s.end, frame.position - half) ? 'negative' : near(s.start, frame.position + half) ? 'positive' : null;
    if (!side) continue;
    if (s.low < frame.start - JOIN || s.high > frame.end + JOIN) {
      block('partial-space-boundary', '墙段只覆盖该空间边界的一部分，不能将整间矩形空间随局部墙段改形。', [wall.id, space.id]); continue;
    }
    sides[side].push(space); affectedSpaces.set(space.id, space);
    if (['stair', 'lift'].includes(space.kind)) block('vertical-core', '移动会改变楼梯或电梯预留；本轮联动编辑不改动竖向交通空间。', [wall.id, space.id]);
    const fields = side === 'negative' ? { [s.size]: round(space[s.size] + delta) }
      : { [s.origin]: round(space[s.origin] + delta), [s.size]: round(space[s.size] - delta) };
    if (fields[s.size] < .2 - EPS) block('space-collapse', '位移会使相邻空间净宽或净深小于模型允许的 0.2 m。', [wall.id, space.id]);
    update('spaces', space, fields, 'shared-' + side + '-boundary');
  }
  for (const side of ['negative', 'positive']) if (!sides[side].length) block('missing-neighbour',
    '内隔墙的' + (side === 'negative' ? '负向' : '正向') + '一侧没有可确定的完整矩形邻室。', [wall.id]);

  // Extend/shorten only perpendicular walls ending in this wall's thickness.
  // A perpendicular wall continuing through the junction keeps its geometry.
  for (const other of levelWalls) {
    if (other.id === wall.id) continue;
    const f = wallFrame(other);
    if (f.axis === frame.axis) {
      if (near(f.position, frame.position) && f.start <= frame.end + JOIN && f.end >= frame.start - JOIN) {
        block('collinear-chain', '相接或重叠的共线墙段必须先明确合并/分段关系，不能只移动链条中的一段。', [wall.id, other.id]);
      }
      continue;
    }
    if (f.position + other.thickness / 2 < frame.start - JOIN || f.position - other.thickness / 2 > frame.end + JOIN) continue;
    const a = other[frame.axis + '1'], b = other[frame.axis + '2'];
    const ends = [a, b].map(value => value >= frame.position - half - JOIN && value <= frame.position + half + JOIN);
    if (!ends.some(Boolean)) continue;
    if (ends.every(Boolean)) { block('ambiguous-junction', '相接墙的两个端点都落在被移动墙厚内，无法确定应延缩的端部。', [wall.id, other.id]); continue; }
    if (other.kind !== 'internal') { block('exterior-junction', '联动需要改动外墙端点，超出内隔墙操作范围。', [wall.id, other.id]); continue; }
    const index = ends[0] ? 1 : 2, key = frame.axis + index, next = round(other[key] + delta);
    const nextA = index === 1 ? next : a, nextB = index === 2 ? next : b;
    if ((nextB - nextA) * (b - a) <= 0 || Math.abs(nextB - nextA) < .05 - EPS) {
      block('wall-collapse', '位移会压缩或反转相接墙段，无法保持现有墙的方向和宿主关系。', [wall.id, other.id]);
    }
    update('walls', other, { [key]: next }, 'perpendicular-endpoint');
  }

  const changedWalls = new Map([...updates.values()].filter(u => u.collection === 'walls')
    .map(u => [u.object.id, { ...u.object, ...u.fields }]));
  for (const opening of project.openings) {
    const changedWall = changedWalls.get(opening.wallId);
    if (!changedWall || opening.wallId === wall.id) continue;
    const original = levelWalls.find(w => w.id === opening.wallId), length = Math.hypot(original.x2 - original.x1, original.y2 - original.y1);
    const shift = ((changedWall.x1 - original.x1) * (original.x2 - original.x1)
      + (changedWall.y1 - original.y1) * (original.y2 - original.y1)) / length;
    const nextOffset = round(opening.offset - shift), nextLength = Math.hypot(changedWall.x2 - changedWall.x1, changedWall.y2 - changedWall.y1);
    if (nextOffset < -EPS || nextOffset + opening.width > nextLength + EPS) {
      block('opening-outside-host', '延缩接墙后，保持原位置的门窗洞口将超出宿主墙；请先协调门窗位置。', [opening.id, original.id, wall.id]);
    }
    if (nextOffset !== opening.offset) update('openings', opening, { offset: nextOffset }, 'preserve-opening-position');
  }

  const level = project.levels.find(l => l.id === wall.levelId), building = project.buildings.find(b => b.id === level.buildingId);
  if (building.locked) block('locked-building', '所属建筑已锁定，不能移动其构件。', [building.id, wall.id]);
  if (level.locked) block('locked-level', '所属楼层已锁定，不能移动其构件。', [level.id, wall.id]);
  for (const u of updates.values()) {
    if (u.object.locked) block('locked-object', '联动涉及已锁定对象，请先明确处理锁定状态。', [u.object.id, wall.id]);
    if (u.collection === 'walls') for (const opening of project.openings.filter(o => o.wallId === u.object.id && o.locked)) {
      block('locked-opening-host', '门窗已锁定，其宿主墙几何也受保护；本操作不会隐式解锁。', [opening.id, u.object.id]);
    }
  }
  for (const u of updates.values()) {
    const fields = Object.fromEntries(Object.entries(u.fields).filter(([key, value]) => value !== u.object[key]));
    if (!Object.keys(fields).length) continue;
    commands.push({ op: 'update', collection: u.collection, id: u.object.id, changes: fields });
    const change = { collection: u.collection, id: u.object.id, name: u.object.name,
      reasons: [...reasons.get(u.collection + ':' + u.object.id)], before: pick(u.object, Object.keys(fields)), after: clone(fields) };
    if (u.collection === 'spaces') {
      change.areaBefore = u.object.width * u.object.depth;
      const after = { ...u.object, ...fields }; change.areaAfter = after.width * after.depth;
    }
    if (u.collection === 'openings') {
      const host = levelWalls.find(w => w.id === u.object.wallId);
      change.positionBefore = openingSegment(host, u.object);
      change.positionAfter = openingSegment(changedWalls.get(host.id) ?? host, { ...u.object, ...fields });
    }
    changes.push(change);
  }
  // Moving a host moves its apertures even when their saved offset is unchanged.
  for (const opening of project.openings.filter(o => o.wallId === wall.id)) changes.push({
    collection: 'openings', id: opening.id, name: opening.name, reasons: ['host-translation'],
    before: { wallId: opening.wallId, offset: opening.offset }, after: { wallId: opening.wallId, offset: opening.offset },
    positionBefore: openingSegment(wall, opening), positionAfter: openingSegment(changedWalls.get(wall.id), opening),
  });
  preview.affectedObjectIds = [...new Set(changes.map(change => change.id))];
  const affected = new Set(preview.affectedObjectIds);
  for (const check of beforeAnalysis.checks.filter(geometryFailure)) {
    if (!check.objectIds.length || check.objectIds.some(id => affected.has(id))) block('existing-geometry-error',
      '联动区域已有几何问题，须先解决：' + check.message, check.objectIds.length ? check.objectIds : [wall.id]);
  }
  if (commands.length > 200) block('edit-budget', '联动超过现有单次 200 条命令限制，请缩小编辑范围。', preview.affectedObjectIds);
  preview.summary = {
    spaces: changes.filter(c => c.collection === 'spaces').length,
    walls: changes.filter(c => c.collection === 'walls').length,
    openings: changes.filter(c => c.collection === 'openings').length,
    areaBefore: [...affectedSpaces.values()].reduce((sum, s) => sum + s.width * s.depth, 0),
    areaAfter: changes.filter(c => c.collection === 'spaces').reduce((sum, c) => sum + c.areaAfter, 0),
  };
  if (blockers.length) return preview;

  let candidate;
  try { candidate = applyBuildingCommands(project, commands, { expectedKey: baseKey }); }
  catch (error) { block('invalid-candidate', error.message, preview.affectedObjectIds); return preview; }
  preview.analysis = analyzeBuildingProject(candidate);
  const baselineFailures = new Set(beforeAnalysis.checks.filter(geometryFailure).map(checkKey));
  for (const check of preview.analysis.checks.filter(geometryFailure)) {
    if (!baselineFailures.has(checkKey(check))) block('new-geometry-error', check.message, check.objectIds);
  }
  const candidateWalls = new Map(candidate.walls.map(w => [w.id, w]));
  const candidateOpenings = new Map(candidate.openings.map(o => [o.id, o]));
  // Both door and window associations matter. A moving partition must not
  // silently give an existing room's aperture to a different room.
  for (const opening of project.openings) {
    const host = levelWalls.find(w => w.id === opening.wallId); if (!host) continue;
    const before = openingSpaces(project, opening, host);
    const after = openingSpaces(candidate, candidateOpenings.get(opening.id), candidateWalls.get(host.id));
    if (!changedWalls.has(host.id) && !before.concat(after).some(id => affectedSpaces.has(id))) continue;
    if (!before.length && changedWalls.has(host.id)) block('unassigned-opening', '受影响门窗原本没有完整对应的净空间边界，无法确定联动归属。', [opening.id, host.id]);
    else if (!equalIds(before, after)) block('opening-space-change', '位移会改变门窗与原房间的完整对应关系；请先协调门窗位置。', [opening.id, host.id, ...before, ...after]);
  }
  preview.canApply = blockers.length === 0;
  return preview;
}

/** Recompute a preview against the current project; never execute a supplied
 * command payload unchecked. Successful application creates one new revision.
 */
export function applyPartitionMove(input, preview) {
  const project = normalizeBuildingProject(input);
  if (!preview || typeof preview !== 'object' || Array.isArray(preview)) throw new PartitionMoveError('缺少有效的隔墙联动预览。', [], 'invalid-partition-preview');
  if (preview.baseKey !== buildingProjectKey(project)) throw new PartitionMoveError('联动预览的项目起点已经变化，请重新预览。', [], 'stale-partition-preview');
  const checked = previewPartitionMove(project, { wallId: preview.wallId, offset: preview.offset });
  if (checked.blockers.length) throw new PartitionMoveError(checked.blockers[0].message, checked.blockers);
  if (JSON.stringify(preview.commands) !== JSON.stringify(checked.commands)) throw new PartitionMoveError('联动预览的命令内容已变化，请重新预览。', [], 'changed-partition-preview');
  return applyBuildingCommands(project, checked.commands, { expectedKey: checked.baseKey });
}
