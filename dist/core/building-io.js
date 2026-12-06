/** Building coordination exchange. All geometry uses metres and the canonical project. */
import { normalizeBuildingProject, analyzeBuildingProject } from './building-project.js';
import {resolveBuildingProfile,buildTypeBrief,evaluateTypeRequirements} from './building-types.js';
import {deriveStairGeometry,subtractRectangles} from './building-stairs.js';

const encoder = new TextEncoder();
const copy = value => JSON.parse(JSON.stringify(value));
const json = value => JSON.stringify(value, null, 2) + '\n';
const n = value => { if (!Number.isFinite(value)) throw new TypeError('非有限几何值。'); return Number(value.toFixed(8)).toString(); };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const csv = value => { let s=String(value??'');if(typeof value==='string'&&/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'; };
const byId = list => new Map(list.map(item => [item.id, item]));
const EPS = 1e-8;
const VERSION = '0.6.0';
export const BUILDING_EXCHANGE_LIMITATIONS = [
  '建筑协调草案，未经工程签审；几何面积不自动等于法定建筑面积。',
  '仅轴对齐矩形建筑、净空间、直墙及矩形门窗洞；门窗填充体为简化闭合板。',
  '适配成功的楼梯包含可计算踏步、折返平台和楼板洞口；尺寸依据随包列出的软件设计假设，不能视为法规阈值。栏杆、扶手、结构支承和配筋未设计。失败的预留空间不生成假定楼梯。',
  '楼板按建筑矩形轮廓和各层板厚表达；屋面由最高楼层层高和板厚派生，不含坡度、排水和构造层。',
  '墙交接处保留独立墙实体，未执行构造收口或交接体积扣减；不能直接作为工程量计价结果。',
  'IFC4 导出范围为项目、场地、建筑、楼层、空间、墙、楼板、门窗、楼梯总成、梯段、平台及洞口关系；不代表任意 BIM 导入或目标专业软件接收验收。',
];

export function serializeBuildingProject(input) { return json(normalizeBuildingProject(input)); }
export function parseBuildingProject(text) {
  if (typeof text !== 'string' || text.length > 20_000_000) throw new TypeError('项目文件须为不超过 20 MB 的 JSON 文本。');
  let value; try { value = JSON.parse(text); } catch { throw new TypeError('项目 JSON 无法解析。'); }
  return normalizeBuildingProject(value);
}

function context(input) {
  const project = normalizeBuildingProject(input);
  return { project, stairs:deriveStairGeometry(project), buildings: byId(project.buildings), levels: byId(project.levels), walls: byId(project.walls) };
}
function requireLevel(ctx, id) {
  const level = ctx.levels.get(id ?? ctx.project.levels[0]?.id);
  if (!level) throw new RangeError('没有对应楼层。');
  return { level, building: ctx.buildings.get(level.buildingId) };
}
function requireBuilding(ctx, id) {
  const building = ctx.buildings.get(id ?? ctx.project.buildings[0]?.id);
  if (!building) throw new RangeError('没有对应建筑。');
  return building;
}
function wallFrame(wall) {
  const dx = wall.x2 - wall.x1, dy = wall.y2 - wall.y1, length = Math.hypot(dx, dy);
  return { length, ux: dx / length, uy: dy / length };
}
function wallPoint(wall, u, v = 0) {
  const { ux, uy } = wallFrame(wall);
  return [wall.x1 + ux * u - uy * v, wall.y1 + uy * u + ux * v];
}
function openingRectangle(wall, opening) {
  const a = wallPoint(wall, opening.offset, -wall.thickness / 2), b = wallPoint(wall, opening.offset + opening.width, wall.thickness / 2);
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), depth: Math.abs(b[1] - a[1]) };
}
function wallRectangle(wall) {
  const a = wallPoint(wall, 0, -wall.thickness / 2), b = wallPoint(wall, wallFrame(wall).length, wall.thickness / 2);
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), depth: Math.abs(b[1] - a[1]) };
}
function slabDefinitions(project) {
  const tops = new Map(project.buildings.map(building => [building.id, project.levels.filter(level => level.buildingId === building.id).sort((a, b) => (b.elevation + b.height) - (a.elevation + a.height))[0]?.id]));
  return project.levels.map(level => ({ id: 'slab-' + level.id, levelId: level.id, buildingId: level.buildingId, elevation: level.elevation + level.height - level.slabThickness, thickness: level.slabThickness, kind: tops.get(level.buildingId) === level.id ? 'roof' : 'floor' }));
}
function slabCells(ctx,slab) {
  const building=ctx.buildings.get(slab.buildingId);
  return subtractRectangles({x:0,y:0,width:building.width,depth:building.depth},ctx.stairs.openings.filter(o=>o.slabId===slab.id));
}

function sheet(title, subtitle, width, height, body, meta = '') {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + esc(title) + '"' + meta + '>' +
    '<rect width="100%" height="100%" fill="#fffdf8"/><style>text{font-family:Arial,"Noto Sans SC",sans-serif;fill:#233a3e}.small{font-size:11px}.note{font-size:12px}.dim{font-size:12px;fill:#51646a}.room{font-size:12px;font-weight:600}</style>' +
    '<text x="38" y="35" font-size="22" font-weight="700">' + esc(title) + '</text><text x="38" y="58" class="note">' + esc(subtitle) + '</text>' + body +
    '<line x1="38" y1="' + (height - 48) + '" x2="' + (width - 38) + '" y2="' + (height - 48) + '" stroke="#aebcba"/>' +
    '<text x="38" y="' + (height - 27) + '" class="small">TensorArchitect · 建筑协调草案 · 单位 m · 尺寸文字优先，不按屏幕量取 · 未经专业签审</text></svg>\n';
}
function rect(x, y, width, height, attrs = '') { return '<rect x="' + n(x) + '" y="' + n(y) + '" width="' + n(width) + '" height="' + n(height) + '" ' + attrs + '/>'; }
function line(x1, y1, x2, y2, attrs = '') { return '<line x1="' + n(x1) + '" y1="' + n(y1) + '" x2="' + n(x2) + '" y2="' + n(y2) + '" ' + attrs + '/>'; }
function text(x, y, value, attrs = '') { return '<text x="' + n(x) + '" y="' + n(y) + '" ' + attrs + '>' + esc(value) + '</text>'; }
function dimension(x1, y1, x2, y2, label, vertical = false) {
  return line(x1, y1, x2, y2, 'stroke="#627a80" stroke-width=".7"') +
    line(x1 - 4, y1 + 4, x1 + 4, y1 - 4, 'stroke="#627a80"') + line(x2 - 4, y2 + 4, x2 + 4, y2 - 4, 'stroke="#627a80"') +
    text((x1 + x2) / 2 + (vertical ? -8 : 0), (y1 + y2) / 2 - (vertical ? 0 : 7), label, 'class="dim" text-anchor="' + (vertical ? 'end' : 'middle') + '"');
}

export function exportBuildingPlanSVG(input, levelId) {
  const ctx = context(input), { project } = ctx, { level, building } = requireLevel(ctx, levelId);
  const W = 1160, H = 790, scale = Math.min(940 / building.width, 530 / building.depth), left = (W - building.width * scale) / 2, bottom = 650;
  const x = u => left + u * scale, y = v => bottom - v * scale;
  let body = rect(x(0), y(building.depth), building.width * scale, building.depth * scale, 'fill="#f2f0e8" stroke="#80928f" stroke-dasharray="6 3" data-building-id="' + esc(building.id) + '"');
  const colors = { circulation: '#e6efea', stair: '#f4e4d0', service: '#e2eaf1', office: '#e9eee2', meeting: '#ece5ee', lobby: '#f0ead8' };
  for (const space of project.spaces.filter(item => item.levelId === level.id)) {
    body += '<g data-space-id="' + esc(space.id) + '" data-x="' + n(space.x) + '" data-y="' + n(space.y) + '" data-width="' + n(space.width) + '" data-depth="' + n(space.depth) + '">' +
      rect(x(space.x), y(space.y + space.depth), space.width * scale, space.depth * scale, 'fill="' + (colors[space.kind] ?? '#edece3') + '" stroke="#becbc4" stroke-width=".5"') +
      text(x(space.x + space.width / 2), y(space.y + space.depth / 2) - 5, space.name, 'class="room" text-anchor="middle"') +
      text(x(space.x + space.width / 2), y(space.y + space.depth / 2) + 12, n(space.width * space.depth) + ' m² · ' + space.id, 'class="small" text-anchor="middle"') + '</g>';
  }
  const planStairs=ctx.stairs.stairs.filter(s=>s.fromLevelId===level.id||s.toLevelId===level.id);
  for(const stair of planStairs){
    body+='<g data-stair-id="'+esc(stair.id)+'" data-stair-kind="'+stair.kind+'">';
    for(const flight of stair.flights)for(const step of flight.boxes)body+=rect(x(step.x),y(step.y+step.depth),step.width*scale,step.depth*scale,'fill="none" stroke="#925c38" stroke-width=".7" data-flight-id="'+esc(flight.id)+'" data-step="'+step.stepIndex+'"');
    for(const landing of stair.landings)body+=rect(x(landing.x),y(landing.y+landing.depth),landing.width*scale,landing.depth*scale,'fill="#dfc5a6" fill-opacity=".65" stroke="#925c38" data-landing-id="'+esc(landing.id)+'"');
    for(const flight of stair.flights){const [sx,sy]=flight.start,[ex,ey]=flight.end;body+=line(x(sx),y(sy),x(ex),y(ey),'stroke="#925c38" stroke-width="1.4"')+text(x(ex),y(ey)-5,'UP','class="small" text-anchor="middle"');}
    if(stair.toLevelId===level.id){const h=stair.opening;body+=rect(x(h.x),y(h.y+h.depth),h.width*scale,h.depth*scale,'fill="none" stroke="#925c38" stroke-dasharray="5 3" data-slab-opening-id="'+esc(h.id)+'"');}
    body+='</g>';
  }
  for (const wall of project.walls.filter(item => item.levelId === level.id)) {
    const r = wallRectangle(wall);
    body += rect(x(r.x), y(r.y + r.depth), r.width * scale, r.depth * scale, 'fill="#34484b" data-wall-id="' + esc(wall.id) + '"');
  }
  for (const opening of project.openings) {
    const wall = ctx.walls.get(opening.wallId); if (wall.levelId !== level.id) continue;
    const r = openingRectangle(wall, opening), a = wallPoint(wall, opening.offset), b = wallPoint(wall, opening.offset + opening.width);
    body += '<g data-opening-id="' + esc(opening.id) + '" data-wall-id="' + esc(wall.id) + '" data-width="' + n(opening.width) + '" data-sill="' + n(opening.sill) + '">' +
      rect(x(r.x), y(r.y + r.depth), r.width * scale, r.depth * scale, 'fill="' + (opening.kind === 'window' ? '#cae2e7' : '#fffdf8') + '" stroke="none"') +
      line(x(a[0]), y(a[1]), x(b[0]), y(b[1]), 'stroke="' + (opening.kind === 'window' ? '#397a8c' : '#ae6b3e') + '" stroke-width="1.2"') + '</g>';
  }
  body += dimension(x(0), bottom + 32, x(building.width), bottom + 32, n(building.width) + ' m') + dimension(left - 33, y(0), left - 33, y(building.depth), n(building.depth) + ' m', true);
  const theta = project.site.northDegrees * Math.PI / 180, nx = 1070, ny = 115;
  body += line(nx, ny, nx + Math.sin(theta) * 34, ny - Math.cos(theta) * 34, 'stroke="#34484b" stroke-width="2"') + text(nx + Math.sin(theta) * 44, ny - Math.cos(theta) * 44, 'N', 'text-anchor="middle" font-weight="700"');
  body += text(42, 715, '净空间面积按矩形计算；楼梯实线为已适配踏步和平台，虚线为板洞；无踏步标注的预留空间未完成适配。', 'class="note"');
  return sheet(project.name + ' · ' + level.name + ' 平面', building.name + ' · 楼面标高 ' + n(level.elevation) + ' m · 层高 ' + n(level.height) + ' m · 北向 ' + n(project.site.northDegrees) + '°', W, H, body, ' data-level-id="' + esc(level.id) + '" data-scale-px-per-m="' + n(scale) + '"');
}

export function exportBuildingElevationSVG(input, { buildingId, side = 'south' } = {}) {
  if (!['south', 'north', 'east', 'west'].includes(side)) throw new RangeError('立面方向无效。');
  const ctx = context(input), p = ctx.project, building = requireBuilding(ctx, buildingId);
  const levels = p.levels.filter(l => l.buildingId === building.id), top = Math.max(...levels.map(l => l.elevation + l.height)), bottomZ = Math.min(0, ...levels.map(l => l.elevation));
  const horizontal = ['south', 'north'].includes(side), reverse = ['north', 'east'].includes(side), span = horizontal ? building.width : building.depth;
  const scale = Math.min(900 / span, 480 / Math.max(top - bottomZ, .1)), left = (1120 - span * scale) / 2, base = 620;
  const u = (x, y) => reverse ? span - (horizontal ? x : y) : (horizontal ? x : y), X = value => left + value * scale, Y = z => base - (z - bottomZ) * scale;
  let body = rect(X(0), Y(top), span * scale, (top - bottomZ) * scale, 'fill="none" stroke="#9ba9a5" stroke-dasharray="5 4"');
  for(const wall of p.walls){const level=ctx.levels.get(wall.levelId);if(level.buildingId!==building.id||wall.kind!=='external')continue;const r=wallRectangle(wall),a=u(r.x,r.y),b=u(r.x+r.width,r.y+r.depth);body+=rect(X(Math.min(a,b)),Y(level.elevation+wall.height),Math.abs(b-a)*scale,wall.height*scale,'fill="'+p.appearance.wall+'" stroke="none" data-wall-id="'+esc(wall.id)+'"');}
  for(const slab of slabDefinitions(p).filter(s=>s.buildingId===building.id))body+=rect(X(0),Y(slab.elevation+slab.thickness),span*scale,slab.thickness*scale,'fill="'+(slab.kind==='roof'?p.appearance.roof:p.appearance.wall)+'" stroke="#627a80" stroke-width=".5" data-slab-id="'+esc(slab.id)+'"');
  const onSide = wall => wall.kind === 'external' && (side === 'south' ? Math.abs(wall.y1 - wall.thickness / 2) < 1e-5 && Math.abs(wall.y2 - wall.y1) < EPS : side === 'north' ? Math.abs(wall.y1 + wall.thickness / 2 - building.depth) < 1e-5 && Math.abs(wall.y2 - wall.y1) < EPS : side === 'west' ? Math.abs(wall.x1 - wall.thickness / 2) < 1e-5 && Math.abs(wall.x2 - wall.x1) < EPS : Math.abs(wall.x1 + wall.thickness / 2 - building.width) < 1e-5 && Math.abs(wall.x2 - wall.x1) < EPS);
  for (const opening of p.openings) {
    const wall = ctx.walls.get(opening.wallId), level = ctx.levels.get(wall.levelId);
    if (level.buildingId !== building.id || !onSide(wall)) continue;
    const a = wallPoint(wall, opening.offset), b = wallPoint(wall, opening.offset + opening.width), uu = Math.min(u(...a), u(...b));
    body += rect(X(uu), Y(level.elevation + opening.sill + opening.height), opening.width * scale, opening.height * scale, 'fill="' + (opening.kind === 'window' ? p.appearance.glazing : p.appearance.accent) + '" stroke="#34484b" data-opening-id="' + esc(opening.id) + '" data-sill-z="' + n(level.elevation + opening.sill) + '" data-width="' + n(opening.width) + '" data-height="' + n(opening.height) + '"');
  }
  for (const level of levels) body += line(X(0), Y(level.elevation), X(span), Y(level.elevation), 'stroke="#627a80" stroke-width=".6" stroke-dasharray="5 4"') + text(X(span) + 12, Y(level.elevation) + 4, level.name + ' ' + n(level.elevation), 'class="small"');
  body += dimension(X(0), base + 30, X(span), base + 30, n(span) + ' m') + dimension(left - 30, Y(bottomZ), left - 30, Y(top), n(top - bottomZ) + ' m', true);
  return sheet(p.name + ' · ' + ({south:'南',north:'北',east:'东',west:'西'}[side]) + '立面', building.name + ' · 建筑局部方向；项目北向 ' + n(p.site.northDegrees) + '° · 色材为意向', 1120, 740, body, ' data-building-id="' + esc(building.id) + '" data-side="' + side + '"');
}

export function exportBuildingSectionSVG(input, { buildingId, axis = 'x', position } = {}) {
  if (!['x', 'y'].includes(axis)) throw new RangeError('剖切轴必须为 x 或 y。');
  const ctx = context(input), p = ctx.project, building = requireBuilding(ctx, buildingId);
  const limit = axis === 'x' ? building.width : building.depth;
  if (position === undefined) position = limit / 2;
  if (!Number.isFinite(position) || position < 0 || position > limit) throw new RangeError('剖切位置须在建筑范围内。');
  const levels = p.levels.filter(l => l.buildingId === building.id), top = Math.max(...levels.map(l => l.elevation + l.height)), z0 = Math.min(0, ...levels.map(l => l.elevation));
  const span = axis === 'x' ? building.depth : building.width, scale = Math.min(900 / span, 490 / Math.max(top - z0, .1)), left = (1120 - span * scale) / 2, base = 620;
  const X = u => left + u * scale, Y = z => base - (z - z0) * scale;
  let body = '';
  for (const slab of slabDefinitions(p).filter(s => s.buildingId === building.id)) for(const c of slabCells(ctx,slab)){
    const lo=axis==='x'?c.x:c.y,hi=lo+(axis==='x'?c.width:c.depth);if(position<lo-EPS||position>hi+EPS)continue;
    body+=rect(X(axis==='x'?c.y:c.x),Y(slab.elevation+slab.thickness),(axis==='x'?c.depth:c.width)*scale,slab.thickness*scale,'fill="#61716e" stroke="#34484b" data-slab-id="'+esc(slab.id)+'"');
  }
  for(const stair of ctx.stairs.stairs.filter(s=>s.buildingId===building.id))for(const part of [...stair.flights.flatMap(f=>f.boxes.map(b=>({...b,id:f.id,kind:'flight'}))),...stair.landings.map(l=>({...l,kind:'landing'}))]){
    const lo=axis==='x'?part.x:part.y,hi=lo+(axis==='x'?part.width:part.depth);if(position<lo-EPS||position>hi+EPS)continue;
    body+=rect(X(axis==='x'?part.y:part.x),Y(part.z+part.height),(axis==='x'?part.depth:part.width)*scale,part.height*scale,'fill="#bc936d" stroke="#704f35" stroke-width=".4" data-stair-part-id="'+esc(part.id)+'"');
  }
  for (const wall of p.walls) {
    const level = ctx.levels.get(wall.levelId); if (level.buildingId !== building.id) continue;
    const r = wallRectangle(wall), cutMin = axis === 'x' ? r.x : r.y, cutMax = cutMin + (axis === 'x' ? r.width : r.depth);
    if (position < cutMin - EPS || position > cutMax + EPS) continue;
    const cuts = wallCells(wall, p.openings.filter(o => o.wallId === wall.id));
    for (const cell of cuts) {
      const a = wallPoint(wall, cell.u0, -wall.thickness / 2), b = wallPoint(wall, cell.u1, wall.thickness / 2), cmin = Math.min(axis === 'x' ? a[0] : a[1], axis === 'x' ? b[0] : b[1]), cmax = Math.max(axis === 'x' ? a[0] : a[1], axis === 'x' ? b[0] : b[1]);
      if (position < cmin - EPS || position > cmax + EPS) continue;
      const lo = Math.min(axis === 'x' ? a[1] : a[0], axis === 'x' ? b[1] : b[0]), hi = Math.max(axis === 'x' ? a[1] : a[0], axis === 'x' ? b[1] : b[0]);
      body += rect(X(lo), Y(level.elevation + cell.z1), (hi - lo) * scale, (cell.z1 - cell.z0) * scale, 'fill="#435b5b" data-wall-id="' + esc(wall.id) + '"');
    }
  }
  for (const level of levels) body += line(X(0), Y(level.elevation), X(span), Y(level.elevation), 'stroke="#688080" stroke-width=".5" stroke-dasharray="5 4"') + text(X(span) + 12, Y(level.elevation) + 4, level.name + ' ' + n(level.elevation), 'class="small"');
  body += dimension(X(0), base + 28, X(span), base + 28, n(span) + ' m');
  return sheet(p.name + ' · A—A 剖面', building.name + ' · 剖切平面 ' + axis + ' = ' + n(position) + ' m（建筑局部坐标）· 绘制相交的墙、开洞楼板、梯段与平台', 1120, 740, body, ' data-section-axis="' + axis + '" data-section-position="' + n(position) + '"');
}

function wallCells(wall, openings) {
  const length = wallFrame(wall).length, us = [...new Set([0, length, ...openings.flatMap(o => [o.offset, o.offset + o.width])])].sort((a,b) => a-b), zs = [...new Set([0, wall.height, ...openings.flatMap(o => [o.sill, o.sill + o.height])])].sort((a,b) => a-b), cells = [];
  for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
    const u0=us[i], u1=us[i+1], z0=zs[j], z1=zs[j+1], uc=(u0+u1)/2, zc=(z0+z1)/2;
    if (u1-u0 < EPS || z1-z0 < EPS || openings.some(o => uc > o.offset-EPS && uc < o.offset+o.width+EPS && zc > o.sill-EPS && zc < o.sill+o.height+EPS)) continue;
    cells.push({u0,u1,z0,z1});
  }
  return cells;
}
const BOX_FACES = [[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
export function buildingMesh(input) {
  const ctx = context(input), p = ctx.project, vertices=[], faces=[], objects=[];
  function box(id, kind, points,meta={}) {
    const start=vertices.length; vertices.push(...points); const faceStart=faces.length;
    faces.push(...BOX_FACES.map(indices => ({objectId:id,kind,...meta,indices:indices.map(i => i+start)}))); objects.push({id,kind,...meta,vertexStart:start,vertexCount:8,faceStart,faceCount:6});
  }
  function axisBox(id,kind,x,y,z,width,depth,height,meta={}){box(id,kind,[[x,y,z],[x+width,y,z],[x+width,y+depth,z],[x,y+depth,z],[x,y,z+height],[x+width,y,z+height],[x+width,y+depth,z+height],[x,y+depth,z+height]],meta);}
  for(const slab of slabDefinitions(p)){const b=ctx.buildings.get(slab.buildingId);for(const cell of slabCells(ctx,slab))axisBox(slab.id,slab.kind,b.x+cell.x,b.y+cell.y,slab.elevation,cell.width,cell.depth,slab.thickness);}
  for(const stair of ctx.stairs.stairs){const b=ctx.buildings.get(stair.buildingId),meta={spaceId:stair.lowerSpaceId,stairId:stair.id};
    for(const flight of stair.flights)for(const part of flight.boxes)axisBox(flight.id,'stair-flight',b.x+part.x,b.y+part.y,part.z,part.width,part.depth,part.height,meta);
    for(const part of stair.landings)axisBox(part.id,'stair-landing',b.x+part.x,b.y+part.y,part.z,part.width,part.depth,part.height,meta);
  }
  for(const wall of p.walls){const level=ctx.levels.get(wall.levelId),b=ctx.buildings.get(level.buildingId);
    for(const cell of wallCells(wall,p.openings.filter(o=>o.wallId===wall.id))){const xy=[[cell.u0,-wall.thickness/2],[cell.u1,-wall.thickness/2],[cell.u1,wall.thickness/2],[cell.u0,wall.thickness/2]].map(([u,v])=>wallPoint(wall,u,v));box(wall.id,'wall',[...xy.map(([x,y])=>[b.x+x,b.y+y,level.elevation+cell.z0]),...xy.map(([x,y])=>[b.x+x,b.y+y,level.elevation+cell.z1])]);}
  }
  for(const opening of p.openings){const wall=ctx.walls.get(opening.wallId),level=ctx.levels.get(wall.levelId),b=ctx.buildings.get(level.buildingId),t=Math.min(.05,wall.thickness/4),xy=[[opening.offset,-t/2],[opening.offset+opening.width,-t/2],[opening.offset+opening.width,t/2],[opening.offset,t/2]].map(([u,v])=>wallPoint(wall,u,v));box(opening.id,opening.kind,[...xy.map(([x,y])=>[b.x+x,b.y+y,level.elevation+opening.sill]),...xy.map(([x,y])=>[b.x+x,b.y+y,level.elevation+opening.sill+opening.height])]);}
  return {units:'m',axis:'x,y horizontal; z up',vertices,faces,objects,stairs:ctx.stairs};
}
export function exportBuildingOBJ(input) {
  const mesh=buildingMesh(input), rows=['# TensorArchitect building coordination draft','# Units: metre. x/y horizontal, z up. Site origin is (0,0,0).','# Wall cells contain actual rectangular voids. Doors/windows are schematic closed panels.','# Adapted stairs include treads, landings and slab penetrations from the shared geometry. Railings and structure remain undesigned.'];
  rows.push(...mesh.vertices.map(v=>'v '+v.map(n).join(' ')));
  let previous='';for(const face of mesh.faces){const group=face.kind+'_'+face.objectId.replace(/[^a-zA-Z0-9_-]/g,'_');if(group!==previous){rows.push('g '+group);previous=group;}rows.push('f '+face.indices.map(i=>i+1).join(' '));}
  return rows.join('\n')+'\n';
}
export function exportBuildingSpacesCSV(input) {
  const ctx=context(input), rows=[['space_id','building_id','level_id','space_name','kind','program_id','x_local_m','y_local_m','width_m','depth_m','geometric_net_area_m2','floor_elevation_m']];
  for(const s of ctx.project.spaces){const l=ctx.levels.get(s.levelId);rows.push([s.id,l.buildingId,l.id,s.name,s.kind,s.programId??'',s.x,s.y,s.width,s.depth,s.width*s.depth,l.elevation]);}
  return '\uFEFF'+rows.map(row=>row.map(csv).join(',')).join('\r\n')+'\r\n';
}
export function exportBuildingOpeningsCSV(input) {
  const ctx=context(input), rows=[['opening_id','building_id','level_id','wall_id','kind','name','offset_from_wall_start_m','width_m','height_m','sill_above_floor_m','bottom_world_z_m']];
  for(const o of ctx.project.openings){const w=ctx.walls.get(o.wallId),l=ctx.levels.get(w.levelId);rows.push([o.id,l.buildingId,l.id,w.id,o.kind,o.name,o.offset,o.width,o.height,o.sill,l.elevation+o.sill]);}
  return '\uFEFF'+rows.map(row=>row.map(csv).join(',')).join('\r\n')+'\r\n';
}

// IFC4 ADD2 geometry and relationships follow buildingSMART's public specification.
// No IfcOpeningElement is directly contained in a storey; its host carries containment.
function stepText(value){const s=String(value??'');if(/[^\x20-\x7e]|\\/.test(s)){let hex='';for(let i=0;i<s.length;i++)hex+=s.charCodeAt(i).toString(16).toUpperCase().padStart(4,'0');return "'\\X2\\"+hex+"\\X0\\'";}return "'"+s.replaceAll("'","''")+"'";}
function real(value){const v=n(value);return /[.Ee]/.test(v)?v:v+'.';}
function ifcGuid(key){const mask=(1n<<128n)-1n;let hash=0x6c62272e07bb014262b821756295c58dn;for(const byte of encoder.encode(key)){hash^=BigInt(byte);hash=(hash*0x1000000000000000000013bn)&mask;}const alphabet='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';let out='';for(let i=0;i<22;i++){out=alphabet[Number(hash&63n)]+out;hash>>=6n;}return out;}
export function exportBuildingIFC(input,{createdAt=new Date().toISOString()}={}) {
  if(typeof createdAt!=='string'||!Number.isFinite(Date.parse(createdAt)))throw new TypeError('IFC 导出时间无效。');
  const ctx=context(input),p=ctx.project,rows=[],guids=new Set(),ref=id=>'#'+id,tuple=items=>'('+items.map(ref).join(',')+')';
  const add=(type,...args)=>{rows.push('#'+(rows.length+1)+'='+type.toUpperCase()+'('+args.join(',')+');');return rows.length;};
  const guid=key=>{const value=ifcGuid(p.id+':'+key);if(guids.has(value))throw new Error('IFC 标识符重复。');guids.add(value);return stepText(value);};
  const pt=(...xyz)=>add('IfcCartesianPoint','('+xyz.map(real).join(',')+')'), dir=(...xyz)=>add('IfcDirection','('+xyz.map(real).join(',')+')');
  const up=dir(0,0,1),east=dir(1,0,0),origin=pt(0,0,0),axes=add('IfcAxis2Placement3D',ref(origin),ref(up),ref(east));
  const northRadians=p.site.northDegrees*Math.PI/180,north=dir(Math.sin(northRadians),Math.cos(northRadians)),contextId=add('IfcGeometricRepresentationContext','$',stepText('Model'),'3','0.000001',ref(axes),ref(north));
  const units=add('IfcUnitAssignment',tuple([add('IfcSIUnit','*','.LENGTHUNIT.','$','.METRE.'),add('IfcSIUnit','*','.AREAUNIT.','$','.SQUARE_METRE.'),add('IfcSIUnit','*','.VOLUMEUNIT.','$','.CUBIC_METRE.'),add('IfcSIUnit','*','.PLANEANGLEUNIT.','$','.RADIAN.')]));
  function placement(parent,x=0,y=0,z=0,ux=1,uy=0){const a=add('IfcAxis2Placement3D',ref(pt(x,y,z)),ref(up),ref(ux===1&&uy===0?east:dir(ux,uy,0)));return add('IfcLocalPlacement',parent?ref(parent):'$',ref(a));}
  function shape(width,depth,height,cx=width/2,cy=depth/2){const a2=add('IfcAxis2Placement2D',ref(pt(cx,cy)),'$'),profile=add('IfcRectangleProfileDef','.AREA.','$',ref(a2),real(width),real(depth)),solid=add('IfcExtrudedAreaSolid',ref(profile),ref(axes),ref(up),real(height)),body=add('IfcShapeRepresentation',ref(contextId),stepText('Body'),stepText('SweptSolid'),tuple([solid]));return add('IfcProductDefinitionShape','$','$',tuple([body]));}
  function shapeBoxes(boxes,originZ){const solids=boxes.map(box=>{const a2=add('IfcAxis2Placement2D',ref(pt(box.width/2,box.depth/2)),'$'),profile=add('IfcRectangleProfileDef','.AREA.','$',ref(a2),real(box.width),real(box.depth)),position=add('IfcAxis2Placement3D',ref(pt(box.x,box.y,box.z-originZ)),ref(up),ref(east));return add('IfcExtrudedAreaSolid',ref(profile),ref(position),ref(up),real(box.height));});const body=add('IfcShapeRepresentation',ref(contextId),stepText('Body'),stepText('SweptSolid'),tuple(solids));return add('IfcProductDefinitionShape','$','$',tuple([body]));}
  function aggregate(parent,children,key){if(children.length)add('IfcRelAggregates',guid('agg:'+key),'$','$','$',ref(parent),tuple(children));}
  function containment(level,children,key){if(children.length)add('IfcRelContainedInSpatialStructure',guid('contain:'+key),'$','$','$',tuple(children),ref(level));}
  function quantities(entity,key,area,height){const q=[add('IfcQuantityArea',stepText('NetFloorArea'),stepText('Rectangular clear-space geometry; not statutory area'),'$',real(area),'$'),add('IfcQuantityLength',stepText('Height'),stepText('Geometric height to assumed slab underside'),'$',real(height),'$'),add('IfcQuantityVolume',stepText('NetVolume'),'$','$',real(area*height),'$')];const set=add('IfcElementQuantity',guid('quantity:'+key),'$',stepText('Qto_SpaceBaseQuantities'),'$',stepText('Rectangular geometry'),tuple(q));add('IfcRelDefinesByProperties',guid('qrel:'+key),'$','$','$',tuple([entity]),ref(set));}
  function stairProperties(entity,flight){const fields=[['NumberOfRisers','IfcCountMeasure',flight.risers],['NumberOfTreads','IfcCountMeasure',flight.treads],['RiserHeight','IfcPositiveLengthMeasure',flight.riserHeight],['TreadLength','IfcPositiveLengthMeasure',flight.treadDepth]],props=fields.map(([name,type,value])=>add('IfcPropertySingleValue',stepText(name),'$',type.toUpperCase()+'('+real(value)+')','$')),set=add('IfcPropertySet',guid('stair-pset:'+flight.id),'$',stepText('Pset_StairFlightCommon'),stepText('Measured derived geometry; built-in assumptions are not statutory criteria.'),tuple(props));add('IfcRelDefinesByProperties',guid('stair-properties:'+flight.id),'$','$','$',tuple([entity]),ref(set));}
  const projectId=add('IfcProject',guid('project'),'$',stepText(p.name),stepText('TensorArchitect coordination draft; no engineering approval.'),'$','$',stepText('Coordination draft'),tuple([contextId]),ref(units));
  const sitePlacement=placement(null),siteId=add('IfcSite',guid('site:'+p.site.id),'$',stepText(p.site.id),'$','$',ref(sitePlacement),'$',stepText(p.site.name),'.ELEMENT.','$','$','0.','$','$');aggregate(projectId,[siteId],'project-site');
  const buildingIds=[],buildingRefs=new Map(),levelRefs=new Map(),wallRefs=new Map(),slabRefs=new Map(),contained=new Map();
  for(const b of p.buildings){const place=placement(sitePlacement,b.x,b.y,0),id=add('IfcBuilding',guid('building:'+b.id),'$',stepText(b.id),'$','$',ref(place),'$',stepText(b.name),'.ELEMENT.','0.','0.','$');buildingRefs.set(b.id,{id,place});buildingIds.push(id);}
  aggregate(siteId,buildingIds,'site-buildings');
  for(const level of p.levels){const b=buildingRefs.get(level.buildingId),place=placement(b.place,0,0,level.elevation),id=add('IfcBuildingStorey',guid('level:'+level.id),'$',stepText(level.id),'$','$',ref(place),'$',stepText(level.name),'.ELEMENT.',real(level.elevation));levelRefs.set(level.id,{id,place});contained.set(level.id,[]);}
  for(const b of p.buildings)aggregate(buildingRefs.get(b.id).id,p.levels.filter(l=>l.buildingId===b.id).map(l=>levelRefs.get(l.id).id),'building-levels:'+b.id);
  const spaceGroups=new Map();
  for(const s of p.spaces){const l=ctx.levels.get(s.levelId),level=levelRefs.get(s.levelId),height=l.height-l.slabThickness,place=placement(level.place,s.x,s.y,0),rep=shape(s.width,s.depth,height),stairModeled=ctx.stairs.stairs.some(stair=>stair.lowerSpaceId===s.id||stair.upperSpaceId===s.id),description=s.kind==='stair'?(stairModeled?'Stair-zone envelope, including derived flights and void; this space volume is not an occupiable solid.':'Stair reservation has no adapted flight. See stair-geometry.json diagnostics.'):'Rectangular clear-space boundary.',id=add('IfcSpace',guid('space:'+s.id),'$',stepText(s.id),stepText(description),stepText(s.kind),ref(place),ref(rep),stepText(s.name),'.ELEMENT.','.NOTDEFINED.',real(l.elevation));if(!spaceGroups.has(l.id))spaceGroups.set(l.id,[]);spaceGroups.get(l.id).push(id);quantities(id,s.id,s.width*s.depth,height);}
  for(const [levelId,ids] of spaceGroups)aggregate(levelRefs.get(levelId).id,ids,'level-spaces:'+levelId);
  for(const slab of slabDefinitions(p)){const b=ctx.buildings.get(slab.buildingId),l=ctx.levels.get(slab.levelId),place=placement(levelRefs.get(l.id).place,0,0,slab.elevation-l.elevation),id=add('IfcSlab',guid(slab.id),'$',stepText(slab.id),stepText('Rectangular coordination slab with explicit derived stair void relationships.'),'$',ref(place),ref(shape(b.width,b.depth,slab.thickness)),stepText(slab.id),slab.kind==='roof'?'.ROOF.':'.FLOOR.');contained.get(l.id).push(id);slabRefs.set(slab.id,{id,place});}
  // buildingSMART IFC4 ADD2: an assembly has no duplicate Body; flights and
  // LANDING slabs carry geometry through IfcRelAggregates. Deprecated flight
  // scalar attributes are NIL; dimensions live in Pset_StairFlightCommon.
  // https://standards.buildingsmart.org/IFC/RELEASE/IFC4/ADD2/HTML/schema/ifcsharedbldgelements/lexical/ifcstair.htm
  // https://standards.buildingsmart.org/IFC/RELEASE/IFC4/ADD2/HTML/schema/ifcsharedbldgelements/lexical/ifcstairflight.htm
  for(const stair of ctx.stairs.stairs){const l=ctx.levels.get(stair.fromLevelId),level=levelRefs.get(l.id),place=placement(level.place),id=add('IfcStair',guid(stair.id),'$',stepText(stair.id),stepText('Derived geometric stair; railings, structural support and statutory compliance pending.'),'$',ref(place),'$',stepText(stair.id),stair.kind==='half-turn'?'.HALF_TURN_STAIR.':'.STRAIGHT_RUN_STAIR.'),parts=[],flightRefs=[],landingRefs=[];
    contained.get(l.id).push(id);
    add('IfcRelReferencedInSpatialStructure',guid('stair-upper-reference:'+stair.id),'$','$','$',tuple([id]),ref(levelRefs.get(stair.toLevelId).id));
    for(const flight of stair.flights){const flightPlace=placement(place),part=add('IfcStairFlight',guid(flight.id),'$',stepText(flight.id),stepText('Uniform treads with a stepped underside; not a reinforced-concrete design.'),'$',ref(flightPlace),ref(shapeBoxes(flight.boxes,l.elevation)),stepText(flight.id),'$','$','$','$','.STRAIGHT.');parts.push(part);flightRefs.push(part);stairProperties(part,flight);}
    for(const landing of stair.landings){const landingPlace=placement(place),part=add('IfcSlab',guid(landing.id),'$',stepText(landing.id),stepText('Intermediate stair landing; support and reinforcement pending.'),'$',ref(landingPlace),ref(shapeBoxes([landing],l.elevation)),stepText(landing.id),'.LANDING.');parts.push(part);landingRefs.push(part);}
    aggregate(id,parts,'stair-parts:'+stair.id);
    if(landingRefs.length){add('IfcRelConnectsElements',guid('stair-connect-in:'+stair.id),'$','$','$','$',ref(flightRefs[0]),ref(landingRefs[0]));add('IfcRelConnectsElements',guid('stair-connect-out:'+stair.id),'$','$','$','$',ref(landingRefs[0]),ref(flightRefs[1]));}
    add('IfcRelConnectsElements',guid('stair-connect-floor:'+stair.id),'$','$','$','$',ref(flightRefs.at(-1)),ref(slabRefs.get(stair.opening.slabId).id));
    const o=stair.opening,host=slabRefs.get(o.slabId),holePlace=placement(host.place,o.x,o.y,-.01),hole=add('IfcOpeningElement',guid(o.id),'$',stepText(o.id),stepText('Unfilled vertical stair penetration through the complete floor slab.'),'$',ref(holePlace),ref(shape(o.width,o.depth,o.thickness+.02)),stepText(o.id),'.OPENING.');
    add('IfcRelVoidsElement',guid('stair-void-rel:'+o.id),'$','$','$',ref(host.id),ref(hole));
  }
  for(const w of p.walls){const l=levelRefs.get(w.levelId),f=wallFrame(w),place=placement(l.place,w.x1,w.y1,0,f.ux,f.uy),id=add('IfcWall',guid('wall:'+w.id),'$',stepText(w.name),'$',stepText(w.kind),ref(place),ref(shape(f.length,w.thickness,w.height,f.length/2,0)),stepText(w.id),'.STANDARD.');wallRefs.set(w.id,{id,place});contained.get(w.levelId).push(id);}
  for(const o of p.openings){const w=ctx.walls.get(o.wallId),host=wallRefs.get(w.id),place=placement(host.place,o.offset,0,o.sill),opening=add('IfcOpeningElement',guid('void:'+o.id),'$',stepText('Opening '+o.id),'$','$',ref(place),ref(shape(o.width,w.thickness+.02,o.height,o.width/2,0)),stepText('void-'+o.id),'.OPENING.');add('IfcRelVoidsElement',guid('void-rel:'+o.id),'$','$','$',ref(host.id),ref(opening));const fillPlace=placement(place),fillShape=shape(o.width,Math.min(.05,w.thickness/4),o.height,o.width/2,0),id=add(o.kind==='door'?'IfcDoor':'IfcWindow',guid('fill:'+o.id),'$',stepText(o.name),stepText('Schematic closed panel; frame, hardware and operation not designed.'),'$',ref(fillPlace),ref(fillShape),stepText(o.id),real(o.height),real(o.width),o.kind==='door'?'.DOOR.':'.WINDOW.','.NOTDEFINED.','$');add('IfcRelFillsElement',guid('fill-rel:'+o.id),'$','$','$',ref(opening),ref(id));contained.get(w.levelId).push(id);}
  for(const [levelId,ids] of contained)containment(levelRefs.get(levelId).id,ids,levelId);
  return "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('TensorArchitect building coordination draft'),'2;1');\nFILE_NAME('building.ifc',"+stepText(new Date(createdAt).toISOString())+",(''),(''),'TensorArchitect "+VERSION+"','TensorArchitect','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n"+rows.join('\n')+'\nENDSEC;\nEND-ISO-10303-21;\n';
}

async function digest(value){const bytes=typeof value==='string'?encoder.encode(value):value;return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');}
const CRC_TABLE=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const b of bytes)crc=CRC_TABLE[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
function zipStore(files){const local=[],central=[];let offset=0;const header=n=>{const bytes=new Uint8Array(n);return {bytes,v:new DataView(bytes.buffer)};};for(const f of files){if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(f.name))throw new RangeError('交付文件名无效。');const name=encoder.encode(f.name),body=encoder.encode(f.content),crc=crc32(body),a=header(30+name.length);a.v.setUint32(0,0x04034b50,true);a.v.setUint16(4,20,true);a.v.setUint16(6,0x800,true);a.v.setUint16(12,33,true);a.v.setUint32(14,crc,true);a.v.setUint32(18,body.length,true);a.v.setUint32(22,body.length,true);a.v.setUint16(26,name.length,true);a.bytes.set(name,30);local.push(a.bytes,body);const b=header(46+name.length);b.v.setUint32(0,0x02014b50,true);b.v.setUint16(4,20,true);b.v.setUint16(6,20,true);b.v.setUint16(8,0x800,true);b.v.setUint16(14,33,true);b.v.setUint32(16,crc,true);b.v.setUint32(20,body.length,true);b.v.setUint32(24,body.length,true);b.v.setUint16(28,name.length,true);b.v.setUint32(42,offset,true);b.bytes.set(name,46);central.push(b.bytes);offset+=a.bytes.length+body.length;}const size=central.reduce((sum,b)=>sum+b.length,0),end=header(22);end.v.setUint32(0,0x06054b50,true);end.v.setUint16(8,files.length,true);end.v.setUint16(10,files.length,true);end.v.setUint32(12,size,true);end.v.setUint32(16,offset,true);const bytes=new Uint8Array(offset+size+22);let cursor=0;for(const chunk of [...local,...central,end.bytes]){bytes.set(chunk,cursor);cursor+=chunk.length;}return bytes;}

export async function createBuildingDelivery(input,{sourceRevision='not-specified'}={}) {
  const project=normalizeBuildingProject(input),analysis=analyzeBuildingProject(project),stairs=deriveStairGeometry(project),createdAt=new Date().toISOString(),projectText=serializeBuildingProject(project),files=[
    {name:'project.tensorarchitect-building.json',mime:'application/json',content:projectText},
    {name:'analysis.json',mime:'application/json',content:json(analysis)},
    {name:'building.ifc',mime:'application/x-step',content:exportBuildingIFC(project,{createdAt})},
    {name:'building.obj',mime:'text/plain',content:exportBuildingOBJ(project)},
    {name:'space-schedule.csv',mime:'text/csv',content:exportBuildingSpacesCSV(project)},
    {name:'opening-schedule.csv',mime:'text/csv',content:exportBuildingOpeningsCSV(project)},
    {name:'stair-geometry.json',mime:'application/json',content:json(stairs)},
  ];
  const typeRequirements=project.designProfile?evaluateTypeRequirements(resolveBuildingProfile(project.designProfile),project):null;
  if(typeRequirements){files.push({name:'type-requirements.json',mime:'application/json',content:json(typeRequirements)});files.push({name:'type-brief.txt',mime:'text/plain',content:buildTypeBrief(project.designProfile)+'\n'});}
  const safeId=id=>id.replace(/[^a-zA-Z0-9_-]/g,'_');
  for(const l of project.levels)files.push({name:'plan-'+safeId(l.id)+'.svg',mime:'image/svg+xml',content:exportBuildingPlanSVG(project,l.id)});
  for(const b of project.buildings){for(const side of ['south','north','east','west'])files.push({name:'elevation-'+safeId(b.id)+'-'+side+'.svg',mime:'image/svg+xml',content:exportBuildingElevationSVG(project,{buildingId:b.id,side})});files.push({name:'section-'+safeId(b.id)+'.svg',mime:'image/svg+xml',content:exportBuildingSectionSVG(project,{buildingId:b.id,axis:'y',position:b.depth/2})});}
  if(new Set(files.map(f=>f.name)).size!==files.length)throw new RangeError('对象 ID 导致重复交付文件名。');
  const manifest={schemaVersion:1,kind:'tensorarchitect-building-delivery',stage:'coordination-draft',engineeringApproved:false,createdAt,sourceRevision:String(sourceRevision),projectId:project.id,revision:project.revision,units:'m',axis:'x/y horizontal; z up; building x/y relative to site; storey elevation relative to project zero',projectSHA256:await digest(projectText),summary:copy(analysis.summary),stairs:copy(stairs.summary),checks:copy(analysis.checks),limitations:[...BUILDING_EXCHANGE_LIMITATIONS],files:[]};
  files.push({name:'README.txt',mime:'text/plain',content:'# TensorArchitect 建筑协调交付草案\n\n'+project.name+'\n\n'+
    '项目可通过 project.tensorarchitect-building.json 恢复。analysis.json 是当前输入重新执行的面积、几何与自定义条件检查；它不表示消防、结构、无障碍或施工图规范审查完成。\n\n'+
    (typeRequirements?'type-brief.txt 保存类型专属输入与设计要点；type-requirements.json 为当前类型输入和空间需求的复核状态，专业事项保持待核验。混合用途份额为意向输入，未宣称已实现按份额分区。\n\n':'')+
    'plan-*.svg 为逐层平面，elevation-*.svg 为建筑局部四向立面，section-*.svg 在图头标明实际剖切坐标。所有尺寸以 m 为单位。空间与门窗清单可用 CSV 打开。\n\n'+
    'building.ifc 使用 IFC4：Project/Site/Building/Storey/Space 聚合；物理构件按楼层容纳；每个门窗洞通过 IfcRelVoidsElement 关联墙，并通过 IfcRelFillsElement 关联门窗。墙体为挤出实体，洞口为贯穿墙厚的减体。门窗是简化闭合填充板。building.obj 使用 x/y 水平、z 竖向米制，墙网格已分割以保留真实洞口。\n\n'+
    'stair-geometry.json 保存当前输入实际派生的楼梯、踏步尺寸、平台、板洞和失败诊断，以及全部内置设计假设。IfcStair 通过 IfcRelAggregates 聚合 IfcStairFlight 和 LANDING 类型平台；上下楼层关系明确，板洞通过 IfcRelVoidsElement 扣除，洞口不直接容纳在楼层中。梯段尺寸存入 Pset_StairFlightCommon；网页、SVG、OBJ 与 IFC 使用同一派生几何。适配失败的预留空间没有假定踏步。\n\n'+
    '楼层标高是项目零点的绝对标高，不叠加建筑高度。建筑平面位置是场地原点偏移，构件坐标是建筑局部坐标。IFC 建筑原点高程为 0。楼板位于各层墙顶，板顶=elevation+height，板底=板顶-slabThickness，最高层顶板标为屋面；不额外推断基础或底板。\n\n'+
    BUILDING_EXCHANGE_LIMITATIONS.map(s=>'- '+s).join('\n')+'\n\n'+
    '交付接收时须在目标专业软件实际打开，核对单位、轴向、楼层标高、对象数量、空间面积、门窗洞与尺寸，并记录软件及版本；本文件不宣称已通过 Revit/ArchiCAD/AutoCAD 验收。manifest.json 包含每个文件的原始 UTF-8 字节 SHA-256 与大小；清单不摘要自身。摘要核验不等于工程签章。\n'});
  manifest.files=await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,sizeBytes:encoder.encode(f.content).byteLength,sha256:await digest(f.content)})));
  files.push({name:'manifest.json',mime:'application/json',content:json(manifest)});const bytes=zipStore(files);
  return {bytes,zip:bytes,files,manifest,zipSHA256:await digest(bytes)};
}
