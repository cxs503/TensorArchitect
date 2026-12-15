/** Building coordination exchange. All geometry uses metres and the canonical project. */
import { normalizeBuildingProject, analyzeBuildingProject } from './building-project.js';
import {resolveBuildingProfile,buildTypeBrief,evaluateTypeRequirements} from './building-types.js';
import {deriveStairGeometry} from './building-stairs.js';
import {BIM_CATEGORIES,bimBaseObjectRefs,isQuantityReviewOnly} from './bim-schema.js';
import {elementGeometry} from './bim-geometry.js';
import {deriveAuthoringObjects,authoringObjectRefs,authoringClearHeight} from './bim-authoring.js';
import {createBuildingDrawingSet,buildingOpeningMarks,exportBuildingDrawingSVG as measuredDrawingSVG,wallFrame,wallPoint,wallMaterialCells as wallCells,buildingSlabDefinitions as slabDefinitions,buildingSlabCells as slabCells} from './building-drawings.js';
export {exportBuildingDXF,exportBuildingDrawingSVG,createBuildingDrawingSet,createBuildingDrawingView} from './building-drawings.js';

const encoder = new TextEncoder();
const copy = value => JSON.parse(JSON.stringify(value));
const json = value => JSON.stringify(value, null, 2) + '\n';
const n = value => { if (!Number.isFinite(value)) throw new TypeError('非有限几何值。'); return Number(value.toFixed(8)).toString(); };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const csv = value => { let s=String(value??'');if(typeof value==='string'&&/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'; };
const byId = list => new Map(list.map(item => [item.id, item]));
const EPS = 1e-8;
const VERSION = '0.6.0';
/** UTF-8 bytes, shared by project save, import, ZIP and browser file checks. */
export const BUILDING_PROJECT_MAX_BYTES = 32 * 1024 * 1024;
export const BUILDING_EXCHANGE_LIMITATIONS = [
  '建筑协调草案，未经工程签审；几何面积不自动等于法定建筑面积。',
  '仅轴对齐矩形建筑、净空间、直墙及矩形门窗洞；门窗填充体为简化闭合板。',
  '适配成功的楼梯包含可计算踏步、折返平台和楼板洞口；尺寸依据随包列出的软件设计假设，不能视为法规阈值。栏杆、扶手、结构支承和配筋未设计。失败的预留空间不生成假定楼梯。',
  '楼板按建筑矩形轮廓和各层板厚表达；屋面由最高楼层层高和板厚派生，不含坡度、排水和构造层。',
  '墙交接处保留独立墙实体，未执行构造收口或交接体积扣减；不能直接作为工程量计价结果。',
  'IFC4 导出范围为项目、场地、建筑、楼层、空间、墙、楼板、门窗、楼梯总成、梯段、平台及洞口关系；不代表任意 BIM 导入或目标专业软件接收验收。',
];

function fitsProjectFile(text) {
  return text.length <= BUILDING_PROJECT_MAX_BYTES && encoder.encode(text).byteLength <= BUILDING_PROJECT_MAX_BYTES;
}
function requireProjectSize(text) {
  if (!fitsProjectFile(text)) throw new RangeError('项目 JSON 超过 32 MiB UTF-8 上限；未导出不可重开的文件，请保留原始项目并减少另存副本中的历史记录。');
  return text;
}
export function serializeBuildingProject(input) {
  const project = normalizeBuildingProject(input), formatted = json(project);
  if (fitsProjectFile(formatted)) return formatted;
  // A large reference model can fit in the portable file when indentation is omitted.
  return requireProjectSize(JSON.stringify(project));
}
export function parseBuildingProject(text) {
  if (typeof text !== 'string') throw new TypeError('项目文件须为 JSON 文本。');
  requireProjectSize(text);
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
function openingRectangle(wall, opening) {
  const a = wallPoint(wall, opening.offset, -wall.thickness / 2), b = wallPoint(wall, opening.offset + opening.width, wall.thickness / 2);
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), depth: Math.abs(b[1] - a[1]) };
}
function wallRectangle(wall) {
  const a = wallPoint(wall, 0, -wall.thickness / 2), b = wallPoint(wall, wallFrame(wall).length, wall.thickness / 2);
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), depth: Math.abs(b[1] - a[1]) };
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
  if(!p.levels.some(l=>l.buildingId===building.id))return measuredDrawingSVG(p,{kind:'elevation',buildingId:building.id,side});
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
  if(!p.levels.some(l=>l.buildingId===building.id))return measuredDrawingSVG(p,{kind:'section',buildingId:building.id,axis,position});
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
  if(input?.bim&&(input.bim.elements?.length||input.bim.suppressedDerivedIds?.length||input.bim.authoring))throw new RangeError('此项目含完整 BIM 构件或替换楼板，请在 BIM 工作台导出完整 OBJ；建筑旧版导出不能省略这些构件。');
  const mesh=buildingMesh(input), rows=['# TensorArchitect building coordination draft','# Units: metre. x/y horizontal, z up. Site origin is (0,0,0).','# Wall cells contain actual rectangular voids. Doors/windows are schematic closed panels.','# Adapted stairs include treads, landings and slab penetrations from the shared geometry. Railings and structure remain undesigned.'];
  rows.push(...mesh.vertices.map(v=>'v '+v.map(n).join(' ')));
  // Canonical IDs contain no whitespace. Preserve their legal ./: characters;
  // lossy substitution previously merged e.g. A.B and A:B into one OBJ group.
  let previous='';for(const face of mesh.faces){const group=face.kind+'_'+face.objectId;if(group!==previous){rows.push('g '+group);previous=group;}rows.push('f '+face.indices.map(i=>i+1).join(' '));}
  return rows.join('\n')+'\n';
}
export function exportBuildingSpacesCSV(input) {
  const ctx=context(input), rows=[['space_id','building_id','level_id','space_name','kind','program_id','x_local_m','y_local_m','width_m','depth_m','geometric_net_area_m2','floor_elevation_m']];
  for(const s of ctx.project.spaces){const l=ctx.levels.get(s.levelId);rows.push([s.id,l.buildingId,l.id,s.name,s.kind,s.programId??'',s.x,s.y,s.width,s.depth,s.width*s.depth,l.elevation]);}
  return '\uFEFF'+rows.map(row=>row.map(csv).join(',')).join('\r\n')+'\r\n';
}
export function exportBuildingOpeningsCSV(input) {
  const ctx=context(input),marks=buildingOpeningMarks(ctx.project), rows=[['opening_id','building_id','level_id','wall_id','kind','name','offset_from_wall_start_m','width_m','height_m','sill_above_floor_m','bottom_world_z_m','drawing_mark']];
  for(const o of ctx.project.openings){const w=ctx.walls.get(o.wallId),l=ctx.levels.get(w.levelId);rows.push([o.id,l.buildingId,l.id,w.id,o.kind,o.name,o.offset,o.width,o.height,o.sill,l.elevation+o.sill,marks[o.id]]);}
  return '\uFEFF'+rows.map(row=>row.map(csv).join(',')).join('\r\n')+'\r\n';
}

// IFC4 ADD2 geometry and relationships follow buildingSMART's public specification.
// No IfcOpeningElement is directly contained in a storey; its host carries containment.
function stepText(value){const s=String(value??'');if(/[^\x20-\x7e]|\\/.test(s)){let hex='';for(let i=0;i<s.length;i++)hex+=s.charCodeAt(i).toString(16).toUpperCase().padStart(4,'0');return "'\\X2\\"+hex+"\\X0\\'";}return "'"+s.replaceAll("'","''")+"'";}
function real(value){const v=n(value);return /[.Ee]/.test(v)?v:v+'.';}
function preciseReal(value){if(!Number.isFinite(value))throw new TypeError('非有限 IFC 数值');const v=Number(value.toPrecision(15)).toString();return /[.Ee]/.test(v)?v:v+'.';}
function ifcGuid(key){const mask=(1n<<128n)-1n;let hash=0x6c62272e07bb014262b821756295c58dn;for(const byte of encoder.encode(key)){hash^=BigInt(byte);hash=(hash*0x1000000000000000000013bn)&mask;}const alphabet='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';let out='';for(let i=0;i<22;i++){out=alphabet[Number(hash&63n)]+out;hash>>=6n;}return out;}
/** Public identity shared by IFC, BCF and schedules; preserves all v1 GUIDs. */
export function buildingIFCGuid(projectId,key){return ifcGuid(String(projectId)+':'+String(key));}
export function buildingIFCRegistry(input){
  const p=normalizeBuildingProject(input),stairs=deriveStairGeometry(p),entries=[];
  const put=(objectId,ifcClass,key,kind)=>entries.push({objectId,ifcClass,ifcGuid:buildingIFCGuid(p.id,key),kind});
  put(p.id,'IfcProject','project','project');put(p.site.id,'IfcSite','site:'+p.site.id,'site');
  for(const b of p.buildings)put(b.id,'IfcBuilding','building:'+b.id,'building');
  for(const l of p.levels)put(l.id,'IfcBuildingStorey','level:'+l.id,'level');
  for(const s of p.spaces)put(s.id,'IfcSpace','space:'+s.id,'space');
  for(const w of p.walls)put(w.id,'IfcWall','wall:'+w.id,'wall');
  for(const o of p.openings)put(o.id,o.kind==='door'?'IfcDoor':'IfcWindow','fill:'+o.id,o.kind);
  for(const s of slabDefinitions(p).filter(s=>!p.bim?.suppressedDerivedIds.includes(s.id)))put(s.id,'IfcSlab',s.id,s.kind==='roof'?'roof':'slab');
  for(const s of stairs.stairs){put(s.id,'IfcStair',s.id,'stair');for(const f of s.flights)put(f.id,'IfcStairFlight',f.id,'stair-flight');for(const l of s.landings)put(l.id,'IfcSlab',l.id,'landing');}
  const classes=new Map(BIM_CATEGORIES.map(c=>[c.id,c.ifcClass]));
  for(const e of p.bim?.elements??[])put(e.id,classes.get(e.category),'bim:'+e.id,e.category);
  for(const e of authoringObjectRefs(p))put(e.id,classes.get(e.category),'authoring:'+e.id,e.category);
  return entries;
}
// Legacy reconstruction is only used to validate an existing native IFC graph.
export function exportBuildingIFC(input,options={}){return buildBuildingIFC(input,options,false);}
export function reconstructLegacyBuildingIFCForValidation(input,options={},legacyReviewQuantities=true){return buildBuildingIFC(input,options,legacyReviewQuantities,true);}
function buildBuildingIFC(input,{createdAt=new Date().toISOString()}={},legacyReviewQuantities,legacyPointPrecision=false) {
  if(typeof createdAt!=='string'||!Number.isFinite(Date.parse(createdAt)))throw new TypeError('IFC 导出时间无效。');
  const ctx=context(input),p=ctx.project,rows=[],guids=new Set(),ref=id=>'#'+id,tuple=items=>'('+items.map(ref).join(',')+')';
  const add=(type,...args)=>{rows.push('#'+(rows.length+1)+'='+type.toUpperCase()+'('+args.join(',')+');');return rows.length;};
  const guid=key=>{const value=ifcGuid(p.id+':'+key);if(guids.has(value))throw new Error('IFC 标识符重复。');guids.add(value);return stepText(value);};
  const precisePoints=Boolean(p.bim&&!legacyPointPrecision);
  const pointReal=value=>{if(!Number.isFinite(value))throw new TypeError('非有限 IFC 坐标');const v=Number(value.toFixed(12)).toString();return /[.Ee]/.test(v)?v:v+'.';};
  const pt=(...xyz)=>add('IfcCartesianPoint','('+xyz.map(precisePoints?pointReal:real).join(',')+')'), dir=(...xyz)=>add('IfcDirection','('+xyz.map(real).join(',')+')');
  const up=dir(0,0,1),east=dir(1,0,0),origin=pt(0,0,0),axes=add('IfcAxis2Placement3D',ref(origin),ref(up),ref(east));
  const northRadians=p.site.northDegrees*Math.PI/180,north=dir(Math.sin(northRadians),Math.cos(northRadians)),contextId=add('IfcGeometricRepresentationContext','$',stepText('Model'),'3','0.000001',ref(axes),ref(north));
  const unitList=[add('IfcSIUnit','*','.LENGTHUNIT.','$','.METRE.'),add('IfcSIUnit','*','.AREAUNIT.','$','.SQUARE_METRE.'),add('IfcSIUnit','*','.VOLUMEUNIT.','$','.CUBIC_METRE.'),add('IfcSIUnit','*','.PLANEANGLEUNIT.','$','.RADIAN.')];
  if(p.bim)unitList.push(add('IfcSIUnit','*','.MASSUNIT.','.KILO.','.GRAM.'));
  const units=add('IfcUnitAssignment',tuple(unitList));
  function placement(parent,x=0,y=0,z=0,ux=1,uy=0){const a=add('IfcAxis2Placement3D',ref(pt(x,y,z)),ref(up),ref(ux===1&&uy===0?east:dir(ux,uy,0)));return add('IfcLocalPlacement',parent?ref(parent):'$',ref(a));}
  function shape(width,depth,height,cx=width/2,cy=depth/2){const a2=add('IfcAxis2Placement2D',ref(pt(cx,cy)),'$'),profile=add('IfcRectangleProfileDef','.AREA.','$',ref(a2),real(width),real(depth)),solid=add('IfcExtrudedAreaSolid',ref(profile),ref(axes),ref(up),real(height)),body=add('IfcShapeRepresentation',ref(contextId),stepText('Body'),stepText('SweptSolid'),tuple([solid]));return add('IfcProductDefinitionShape','$','$',tuple([body]));}
  function shapeBoxes(boxes,originZ){const solids=boxes.map(box=>{const a2=add('IfcAxis2Placement2D',ref(pt(box.width/2,box.depth/2)),'$'),profile=add('IfcRectangleProfileDef','.AREA.','$',ref(a2),real(box.width),real(box.depth)),position=add('IfcAxis2Placement3D',ref(pt(box.x,box.y,box.z-originZ)),ref(up),ref(east));return add('IfcExtrudedAreaSolid',ref(profile),ref(position),ref(up),real(box.height));});const body=add('IfcShapeRepresentation',ref(contextId),stepText('Body'),stepText('SweptSolid'),tuple(solids));return add('IfcProductDefinitionShape','$','$',tuple([body]));}
  function aggregate(parent,children,key){if(children.length)add('IfcRelAggregates',guid('agg:'+key),'$','$','$',ref(parent),tuple(children));}
  function containment(level,children,key){if(children.length)add('IfcRelContainedInSpatialStructure',guid('contain:'+key),'$','$','$',tuple(children),ref(level));}
  const reviewAssignments=byId((p.bim?.assignments??[]).map(a=>({...a,id:a.objectId}))),reviewTypes=byId(p.bim?.types??[]);
  const reviewOnly=(object,metadata,source)=>{
    if(legacyReviewQuantities||!p.bim)return false;
    const props=new Map((source?.properties??[]).map(v=>[JSON.stringify([v.set,v.name]),v]));
    for(const v of metadata?.properties??[])props.set(JSON.stringify([v.set,v.name]),v);
    const restricted=isQuantityReviewOnly({...object,properties:[...props.values()]});
    if(restricted&&[...props.values()].some(v=>v.set.startsWith('TA_ReviewGeometry_')))throw new RangeError('待审 IFC 诊断属性集名称冲突：'+object.id);
    return restricted;
  };
  let reviewSetCount=0;
  function diagnosticQuantities(entity,key,name,values){
    const fields=values.filter(([,value])=>Number.isFinite(value)).map(([label,value,kind])=>add('IfcPropertySingleValue',stepText(label),'$',('IFC'+kind.toUpperCase()+'MEASURE')+'('+real(value)+')','$'));
    if(!fields.length)return;
    fields.push(add('IfcPropertySingleValue',stepText('QuantityEligible'),'$','IFCBOOLEAN(.F.)','$'));
    const set=add('IfcPropertySet',guid('review-geometry:'+key+':'+name),'$',stepText('TA_ReviewGeometry_'+name.replace(/^(Qto_|TA_)/,'')),stepText('Diagnostic geometry only; not admissible for formal measurement or costing. SI project units.'),tuple(fields));
    add('IfcRelDefinesByProperties',guid('review-geometry-rel:'+key+':'+name),'$','$','$',tuple([entity]),ref(set));reviewSetCount++;
  }
  function quantities(entity,key,area,height){const metadata=reviewAssignments.get(key);if(reviewOnly({id:key,category:'space'},metadata,reviewTypes.get(metadata?.typeId))){diagnosticQuantities(entity,key,'Qto_SpaceBaseQuantities',[['NetFloorArea',area,'Area'],['Height',height,'Length'],['NetVolume',area*height,'Volume']]);return;}const q=[add('IfcQuantityArea',stepText('NetFloorArea'),stepText('Rectangular clear-space geometry; not statutory area'),'$',real(area),'$'),add('IfcQuantityLength',stepText('Height'),stepText('Geometric height to assumed slab underside'),'$',real(height),'$'),add('IfcQuantityVolume',stepText('NetVolume'),'$','$',real(area*height),'$')];const set=add('IfcElementQuantity',guid('quantity:'+key),'$',stepText('Qto_SpaceBaseQuantities'),'$',stepText('Rectangular geometry'),tuple(q));add('IfcRelDefinesByProperties',guid('qrel:'+key),'$','$','$',tuple([entity]),ref(set));}
  function stairProperties(entity,flight){const fields=[['NumberOfRisers','IfcCountMeasure',flight.risers],['NumberOfTreads','IfcCountMeasure',flight.treads],['RiserHeight','IfcPositiveLengthMeasure',flight.riserHeight],['TreadLength','IfcPositiveLengthMeasure',flight.treadDepth]],props=fields.map(([name,type,value])=>add('IfcPropertySingleValue',stepText(name),'$',type.toUpperCase()+'('+real(value)+')','$')),set=add('IfcPropertySet',guid('stair-pset:'+flight.id),'$',stepText('Pset_StairFlightCommon'),stepText('Measured derived geometry; built-in assumptions are not statutory criteria.'),tuple(props));add('IfcRelDefinesByProperties',guid('stair-properties:'+flight.id),'$','$','$',tuple([entity]),ref(set));}
  const projectId=add('IfcProject',guid('project'),'$',stepText(p.name),stepText('TensorArchitect coordination draft; no engineering approval.'),'$','$',stepText('Coordination draft'),tuple([contextId]),ref(units));
  const sitePlacement=placement(null),siteId=add('IfcSite',guid('site:'+p.site.id),'$',stepText(p.site.id),'$','$',ref(sitePlacement),'$',stepText(p.site.name),'.ELEMENT.','$','$','0.','$','$');aggregate(projectId,[siteId],'project-site');
  const buildingIds=[],buildingRefs=new Map(),levelRefs=new Map(),wallRefs=new Map(),slabRefs=new Map(),contained=new Map(),deferredStairVoids=[];
  for(const b of p.buildings){const place=placement(sitePlacement,b.x,b.y,0),id=add('IfcBuilding',guid('building:'+b.id),'$',stepText(b.id),'$','$',ref(place),'$',stepText(b.name),'.ELEMENT.','0.','0.','$');buildingRefs.set(b.id,{id,place});buildingIds.push(id);}
  aggregate(siteId,buildingIds,'site-buildings');
  for(const level of p.levels){const b=buildingRefs.get(level.buildingId),place=placement(b.place,0,0,level.elevation),id=add('IfcBuildingStorey',guid('level:'+level.id),'$',stepText(level.id),'$','$',ref(place),'$',stepText(level.name),'.ELEMENT.',real(level.elevation));levelRefs.set(level.id,{id,place});contained.set(level.id,[]);}
  for(const b of p.buildings)aggregate(buildingRefs.get(b.id).id,p.levels.filter(l=>l.buildingId===b.id).map(l=>levelRefs.get(l.id).id),'building-levels:'+b.id);
  const spaceGroups=new Map();
  for(const s of p.spaces){const l=ctx.levels.get(s.levelId),level=levelRefs.get(s.levelId),height=authoringClearHeight(p,l.id),place=placement(level.place,s.x,s.y,0),rep=shape(s.width,s.depth,height),stairModeled=ctx.stairs.stairs.some(stair=>stair.lowerSpaceId===s.id||stair.upperSpaceId===s.id),description=s.kind==='stair'?(stairModeled?'Stair-zone envelope, including derived flights and void; this space volume is not an occupiable solid.':'Stair reservation has no adapted flight. See stair-geometry.json diagnostics.'):'Rectangular clear-space boundary.',id=add('IfcSpace',guid('space:'+s.id),'$',stepText(s.id),stepText(description),stepText(s.kind),ref(place),ref(rep),stepText(s.name),'.ELEMENT.','.NOTDEFINED.',real(l.elevation));if(!spaceGroups.has(l.id))spaceGroups.set(l.id,[]);spaceGroups.get(l.id).push(id);quantities(id,s.id,s.width*s.depth,height);}
  for(const [levelId,ids] of spaceGroups)aggregate(levelRefs.get(levelId).id,ids,'level-spaces:'+levelId);
  for(const slab of slabDefinitions(p).filter(s=>!p.bim?.suppressedDerivedIds.includes(s.id))){const b=ctx.buildings.get(slab.buildingId),l=ctx.levels.get(slab.levelId),place=placement(levelRefs.get(l.id).place,0,0,slab.elevation-l.elevation),id=add('IfcSlab',guid(slab.id),'$',stepText(slab.id),stepText('Rectangular coordination slab with explicit derived stair void relationships.'),'$',ref(place),ref(shape(b.width,b.depth,slab.thickness)),stepText(slab.id),slab.kind==='roof'?'.ROOF.':'.FLOOR.');contained.get(l.id).push(id);slabRefs.set(slab.id,{id,place});}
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
    if(slabRefs.has(stair.opening.slabId)){
      add('IfcRelConnectsElements',guid('stair-connect-floor:'+stair.id),'$','$','$','$',ref(flightRefs.at(-1)),ref(slabRefs.get(stair.opening.slabId).id));
      const o=stair.opening,host=slabRefs.get(o.slabId),holePlace=placement(host.place,o.x,o.y,-.01),hole=add('IfcOpeningElement',guid(o.id),'$',stepText(o.id),stepText('Unfilled vertical stair penetration through the complete floor slab.'),'$',ref(holePlace),ref(shape(o.width,o.depth,o.thickness+.02)),stepText(o.id),'.OPENING.');
      add('IfcRelVoidsElement',guid('stair-void-rel:'+o.id),'$','$','$',ref(host.id),ref(hole));
    }else deferredStairVoids.push({stair,flight:flightRefs.at(-1)});
  }
  for(const w of p.walls){const l=levelRefs.get(w.levelId),f=wallFrame(w),place=placement(l.place,w.x1,w.y1,0,f.ux,f.uy),id=add('IfcWall',guid('wall:'+w.id),'$',stepText(w.name),'$',stepText(w.kind),ref(place),ref(shape(f.length,w.thickness,w.height,f.length/2,0)),stepText(w.id),'.STANDARD.');wallRefs.set(w.id,{id,place});contained.get(w.levelId).push(id);}
  for(const o of p.openings){const w=ctx.walls.get(o.wallId),host=wallRefs.get(w.id),place=placement(host.place,o.offset,0,o.sill),opening=add('IfcOpeningElement',guid('void:'+o.id),'$',stepText('Opening '+o.id),'$','$',ref(place),ref(shape(o.width,w.thickness+.02,o.height,o.width/2,0)),stepText('void-'+o.id),'.OPENING.');add('IfcRelVoidsElement',guid('void-rel:'+o.id),'$','$','$',ref(host.id),ref(opening));const fillPlace=placement(place),fillShape=shape(o.width,Math.min(.05,w.thickness/4),o.height,o.width/2,0),id=add(o.kind==='door'?'IfcDoor':'IfcWindow',guid('fill:'+o.id),'$',stepText(o.name),stepText('Schematic closed panel; frame, hardware and operation not designed.'),'$',ref(fillPlace),ref(fillShape),stepText(o.id),real(o.height),real(o.width),o.kind==='door'?'.DOOR.':'.WINDOW.','.NOTDEFINED.','$');add('IfcRelFillsElement',guid('fill-rel:'+o.id),'$','$','$',ref(opening),ref(id));contained.get(w.levelId).push(id);}
  if(p.bim)appendBimIFC({p,ctx,rows,add,guid,ref,tuple,pt,dir,up,east,axes,contextId,projectId,levelRefs,contained,placement,slabRefs,reviewOnly,diagnosticQuantities,precisePoints,hasReviewSets:()=>reviewSetCount>0});
  for(const {stair,flight} of deferredStairVoids){const o=stair.opening,host=slabRefs.get(o.slabId);if(!host)throw new RangeError('楼梯实际 IFC 楼板宿主不存在 '+o.slabId);add('IfcRelConnectsElements',guid('stair-connect-floor:'+stair.id),'$','$','$','$',ref(flight),ref(host.id));const holePlace=placement(host.place,o.x,o.y,-.01),hole=add('IfcOpeningElement',guid(o.id),'$',stepText(o.id),stepText('Explicit stair void in authored polygon slab.'),'$',ref(holePlace),ref(shape(o.width,o.depth,o.thickness+.02)),stepText(o.id),'.OPENING.');add('IfcRelVoidsElement',guid('stair-void-rel:'+o.id),'$','$','$',ref(host.id),ref(hole));}
  for(const [levelId,ids] of contained)containment(levelRefs.get(levelId).id,ids,levelId);
  return "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('TensorArchitect building coordination draft'),'2;1');\nFILE_NAME('building.ifc',"+stepText(new Date(createdAt).toISOString())+",(''),(''),'TensorArchitect "+(p.bim?'0.10.0':VERSION)+"','TensorArchitect','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n"+rows.join('\n')+'\nENDSEC;\nEND-ISO-10303-21;\n';
}

/** IFC4 semantic/geometry extension; the v1 writer above stays byte-compatible. */
function appendBimIFC(w){
  const {p,ctx,rows,add,guid,ref,tuple,pt,dir,up,east,axes,contextId,projectId,levelRefs,contained,placement,slabRefs,reviewOnly,diagnosticQuantities,precisePoints,hasReviewSets}=w,bim=p.bim;
  const classes=new Map(BIM_CATEGORIES.map(c=>[c.id,c.ifcClass])),materials=new Map(),typeSources=byId(bim.types),typeRefs=new Map(),typeGroups=new Map(),systemRefs=new Map(),classificationSources=new Map(),classificationRefs=new Map(),unitRefs=new Map(),objectRefs=new Map(),geomQuantities=new Map();
  const entryByGuid=new Map(buildingIFCRegistry(p).map(e=>[e.ifcGuid,e]));
  for(const row of rows){const match=row.match(/^#(\d+)=(IFC[A-Z0-9]+)\('([0-3][0-9A-Za-z_$]{21})'/);if(match&&entryByGuid.has(match[3]))objectRefs.set(entryByGuid.get(match[3]).objectId,Number(match[1]));}
  const predef=category=>({wall:'STANDARD',door:'DOOR',window:'WINDOW',space:'SPACE',slab:'FLOOR',roof:'ROOF',column:'COLUMN',beam:'BEAM',foundation:'NOTDEFINED',pipe:'RIGIDSEGMENT',duct:'RIGIDSEGMENT',cabletray:'CABLETRAYSEGMENT',equipment:'NOTDEFINED',railing:'NOTDEFINED',furniture:'NOTDEFINED',stair:'NOTDEFINED'}[category]??'NOTDEFINED');
  function productShape(profile){const solid=add('IfcExtrudedAreaSolid',ref(profile.id),ref(axes),ref(up),real(profile.length)),representation=add('IfcShapeRepresentation',ref(contextId),stepText('Body'),stepText('SweptSolid'),tuple([solid]));return add('IfcProductDefinitionShape','$','$',tuple([representation]));}
  function axesPlacement(parent,origin,zAxis,xAxis){const frame=add('IfcAxis2Placement3D',ref(pt(...origin)),ref(dir(...zAxis)),ref(dir(...xAxis)));return add('IfcLocalPlacement',ref(parent),ref(frame));}
  const signedArea=ring=>ring.reduce((s,a,i)=>{const b=ring[(i+1)%ring.length];return s+a[0]*b[1]-b[0]*a[1];},0)/2;
  function ringCurve(input,ccw){const ring=(signedArea(input)>0)===ccw?input:[...input].reverse(),points=ring.map(v=>pt(...v));return add('IfcPolyline',tuple([...points,points[0]]));}
  for(const element of bim.elements){
    const g=element.geometry,level=levelRefs.get(element.levelId);let place,profile,length;
    if(g.kind==='box'){
      const angle=g.rotation*Math.PI/180;place=axesPlacement(level.place,[g.x,g.y,g.z],[0,0,1],[Math.cos(angle),Math.sin(angle),0]);
      const center=add('IfcAxis2Placement2D',ref(pt(g.width/2,g.depth/2)),'$');profile=add('IfcRectangleProfileDef','.AREA.','$',ref(center),real(g.width),real(g.depth));length=g.height;
    }else if(g.kind==='extrusion'){
      place=placement(level.place,0,0,g.z);const outer=ringCurve(g.profile,true),holes=g.holes.map(r=>ringCurve(r,false));
      profile=holes.length?add('IfcArbitraryProfileDefWithVoids','.AREA.','$',ref(outer),tuple(holes)):add('IfcArbitraryClosedProfileDef','.AREA.','$',ref(outer));length=g.height;
    }else{
      const delta=g.end.map((v,i)=>v-g.start[i]);length=Math.hypot(...delta);const zAxis=delta.map(v=>v/length),reference=Math.abs(zAxis[2])>.99?[0,1,0]:[0,0,1],cross=[reference[1]*zAxis[2]-reference[2]*zAxis[1],reference[2]*zAxis[0]-reference[0]*zAxis[2],reference[0]*zAxis[1]-reference[1]*zAxis[0]],mag=Math.hypot(...cross),xAxis=cross.map(v=>v/mag);place=axesPlacement(level.place,g.start,zAxis,xAxis);
      const center=add('IfcAxis2Placement2D',ref(pt(0,0)),'$');
      if(g.section==='circle')profile=g.wallThickness>0?add('IfcCircleHollowProfileDef','.AREA.','$',ref(center),real(g.diameter/2),real(g.wallThickness)):add('IfcCircleProfileDef','.AREA.','$',ref(center),real(g.diameter/2));
      else profile=g.wallThickness>0?add('IfcRectangleHollowProfileDef','.AREA.','$',ref(center),real(g.width),real(g.height),real(g.wallThickness),'$','$'):add('IfcRectangleProfileDef','.AREA.','$',ref(center),real(g.width),real(g.height));
    }
    const ifcClass=classes.get(element.category),args=[guid('bim:'+element.id),'$',stepText(element.name),stepText(element.description),stepText(element.category),ref(place),ref(productShape({id:profile,length})),stepText(element.id)];
    // IFC4 reinforcing bars inherit SteelGrade before their five attributes.
    // Diameter/length also remain on the occurrence for receivers that use them.
    if(element.category==='rebar')args.push('$',real(g.diameter),preciseReal(Math.PI*g.diameter*g.diameter/4),real(length),'.NOTDEFINED.','$');
    else if(element.category==='covering'){const side=element.properties.find(v=>v.set==='TA_CoveringTrial'&&v.name==='Side')?.value; if(!['floor','ceiling'].includes(side))throw new RangeError('Covering side must be explicit');args.push(side==='floor'?'.FLOORING.':'.CEILING.');}
    else args.push('.'+predef(element.category)+'.');
    const id=add(ifcClass,...args);objectRefs.set(element.id,id);contained.get(element.levelId).push(id);
    for(const bore of g.transverseBores??[]){
      // Parent coordinates: X across width, Y up, Z along the beam station.
      const openingPlace=axesPlacement(place,[-g.width/2,bore.offsetZ,bore.station],[1,0,0],[0,1,0]);
      const center=add('IfcAxis2Placement2D',ref(pt(0,0)),'$');
      const circle=add('IfcCircleProfileDef','.AREA.','$',ref(center),real(bore.diameter/2));
      const key=element.id+':'+bore.id;
      const opening=add('IfcOpeningElement',guid('beam-bore:'+key),'$',stepText(bore.id),stepText('Transverse circular through-opening'),'$',ref(openingPlace),ref(productShape({id:circle,length:g.width})),stepText(bore.id),'.OPENING.');
      add('IfcRelVoidsElement',guid('beam-voids:'+key),'$','$','$',ref(id),ref(opening));
    }
    geomQuantities.set(element.id,{...elementGeometry(element,p).quantities,sweepLength:length});
  }
  // Native authored walls retain gross swept bodies plus hosted void/fill relations.
  // Spaces/slabs use real polygon profiles, and window/door frames are independent
  // non-overlapping swept cells. No private JSON is required to see this geometry.
  const authoredObjects=deriveAuthoringObjects(p),authPlacements=new Map(),authSpaceGroups=new Map();
  function authoredBoxes(cells){
    const solids=cells.map(c=>{const center=add('IfcAxis2Placement2D',ref(pt((c.u0+c.u1)/2,(c.v0+c.v1)/2)),'$'),profile=add('IfcRectangleProfileDef','.AREA.','$',ref(center),real(c.u1-c.u0),real(c.v1-c.v0)),position=add('IfcAxis2Placement3D',ref(pt(0,0,c.z0)),ref(up),ref(east));return add('IfcExtrudedAreaSolid',ref(profile),ref(position),ref(up),real(c.z1-c.z0));});
    if(!solids.length)throw new RangeError('IFC 创作实体为空');const representation=add('IfcShapeRepresentation',ref(contextId),stepText('Body'),stepText('SweptSolid'),tuple(solids));return add('IfcProductDefinitionShape','$','$',tuple([representation]));
  }
  for(const object of authoredObjects){
    const level=levelRefs.get(object.levelId);let place,representation,id;
    if(object.category==='wall'){
      const f=object.frame,d=object.dimensions;place=placement(level.place,f.a[0],f.a[1],0,f.ux,f.uy);representation=authoredBoxes([{u0:0,u1:f.length,v0:-d.thickness/2,v1:d.thickness/2,z0:0,z1:d.height}]);
      id=add('IfcWall',guid('authoring:'+object.id),'$',stepText(object.name),stepText('Node/grid hosted wall; actual openings are IfcRelVoidsElement.'),stepText(object.kind),ref(place),ref(representation),stepText(object.id),'.STANDARD.');authPlacements.set(object.id,{id,place,object});contained.get(object.levelId).push(id);
    }else if(['door','window'].includes(object.category)){
      const host=authPlacements.get(object.hostId),f=object.frame,d=object.dimensions,thickness=host.object.dimensions.thickness;place=placement(level.place,f.a[0],f.a[1],0,f.ux,f.uy);representation=authoredBoxes(object.wallCells);
      id=add(object.ifcClass,guid('authoring:'+object.id),'$',stepText(object.name),stepText('Parametric closed frame and panel geometry; hardware and operable motion not modeled.'),'$',ref(place),ref(representation),stepText(object.id),real(d.height),real(d.width),object.category==='door'?'.DOOR.':'.WINDOW.',object.category==='door'?({fixed:'.NOTDEFINED.','single-swing':'.SINGLE_SWING_LEFT.','double-swing':'.DOUBLE_DOOR_SINGLE_SWING.','sliding':'.SLIDING_TO_LEFT.'}[d.operation]):'.NOTDEFINED.','$');contained.get(object.levelId).push(id);
      const openingPlace=placement(host.place,d.offset,0,d.sill),openingRep=authoredBoxes([{u0:0,u1:d.width,v0:-thickness/2-.01,v1:thickness/2+.01,z0:0,z1:d.height}]),opening=add('IfcOpeningElement',guid('authoring-void:'+object.id),'$',stepText('Opening '+object.id),'$','$',ref(openingPlace),ref(openingRep),stepText('void-'+object.id),'.OPENING.');
      add('IfcRelVoidsElement',guid('authoring-void-rel:'+object.id),'$','$','$',ref(host.id),ref(opening));add('IfcRelFillsElement',guid('authoring-fill-rel:'+object.id),'$','$','$',ref(opening),ref(id));
    }else{
      const height=object.category==='space'?object.mesh.quantities.length:object.dimensions.thickness,z=object.category==='space'?0:object.dimensions.z,profile=object.category==='space'?object.profile:object.geometry.profile,holes=object.category==='space'?object.holes:object.baseHoles??object.geometry.holes,outer=ringCurve(profile,true),inner=holes.map(r=>ringCurve(r,false)),profileId=inner.length?add('IfcArbitraryProfileDefWithVoids','.AREA.','$',ref(outer),tuple(inner)):add('IfcArbitraryClosedProfileDef','.AREA.','$',ref(outer));place=placement(level.place,0,0,z);representation=productShape({id:profileId,length:height});
      if(object.category==='space'){id=add('IfcSpace',guid('authoring:'+object.id),'$',stepText(object.name),stepText(object.boundary.length?'Polygon clear-space boundary derived from host wall faces; not statutory area.':'Authored polygon space boundary; not statutory area.'),stepText(object.kind),ref(place),ref(representation),stepText(object.name),'.ELEMENT.','.NOTDEFINED.',real(ctx.levels.get(object.levelId).elevation));if(!authSpaceGroups.has(object.levelId))authSpaceGroups.set(object.levelId,[]);authSpaceGroups.get(object.levelId).push(id);}
      else{id=add('IfcSlab',guid('authoring:'+object.id),'$',stepText(object.name),stepText('Node-linked polygon profile with explicit voids and layered construction.'),'$',ref(place),ref(representation),stepText(object.id),object.category==='roof'?'.ROOF.':'.FLOOR.');contained.get(object.levelId).push(id);slabRefs.set(object.id,{id,place});}
    }
    objectRefs.set(object.id,id);
  }
  for(const [levelId,objects] of authSpaceGroups)add('IfcRelAggregates',guid('authoring-spaces:'+levelId),'$','$','$',ref(levelRefs.get(levelId).id),tuple(objects));
  for(const bar of bim.elements.filter(e=>e.category==='rebar')){
    const host=bar.properties.find(p=>p.set==='TA_Reinforcement'&&p.name==='HostId');
    if(host){if(host.type!=='text'||!objectRefs.has(host.value)||host.value===bar.id)throw new RangeError('钢筋宿主引用无效 '+bar.id);add('IfcRelAssignsToProduct',guid('rebar-host:'+bar.id),'$',stepText('Reinforcement host'),stepText('Explicit host association; does not certify anchorage or structural design.'),tuple([objectRefs.get(bar.id)]),'$',ref(objectRefs.get(host.value)));}
  }
  function unit(unit){
    if(!unit)return '$';if(unitRefs.has(unit))return ref(unitRefs.get(unit));
    const specs={m:['LENGTHUNIT',null,'METRE'],mm:['LENGTHUNIT','MILLI','METRE'],cm:['LENGTHUNIT','CENTI','METRE'],'m2':['AREAUNIT',null,'SQUARE_METRE'],'m²':['AREAUNIT',null,'SQUARE_METRE'],'m3':['VOLUMEUNIT',null,'CUBIC_METRE'],'m³':['VOLUMEUNIT',null,'CUBIC_METRE'],kg:['MASSUNIT','KILO','GRAM'],s:['TIMEUNIT',null,'SECOND'],K:['THERMODYNAMICTEMPERATUREUNIT',null,'KELVIN'],Pa:['PRESSUREUNIT',null,'PASCAL']},spec=specs[unit];
    if(!spec)return '$';const id=add('IfcSIUnit','*','.'+spec[0]+'.',spec[1]?'.'+spec[1]+'.':'$','.'+spec[2]+'.');unitRefs.set(unit,id);return ref(id);
  }
  function property(name,type,value,propertyUnit='',description=''){
    const nominal=type==='boolean'?'IFCBOOLEAN('+(value?'.T.':'.F.')+')':type==='number'?'IFCREAL('+real(value)+')':type==='density'?'IFCMASSDENSITYMEASURE('+real(value)+')':'IFCTEXT('+stepText(value)+')';
    return add('IfcPropertySingleValue',stepText(name),description||propertyUnit?stepText(JSON.stringify({unit:propertyUnit,description})):'$',nominal,type==='number'?unit(propertyUnit):'$');
  }
  function propertySets(properties,key){
    const groups=new Map();for(const prop of properties){if(['TA_InternalIdentity','TA_InternalRoundtrip','TA_GeometricQuantities'].includes(prop.set))throw new RangeError('该 IFC 属性集名称用于内部交换：'+prop.set);if(!groups.has(prop.set))groups.set(prop.set,[]);groups.get(prop.set).push(prop);}
    return [...groups].map(([name,props])=>add('IfcPropertySet',guid('bim-pset:'+key+':'+name),'$',stepText(name),'$',tuple(props.map(v=>property(v.name,v.type,v.value,v.unit)))));
  }
  function attachSet(entity,set,key){add('IfcRelDefinesByProperties',guid('bim-pset-rel:'+key),'$','$','$',tuple([entity]),ref(set));}
  function material(entity,materialId,key){if(materialId)add('IfcRelAssociatesMaterial',guid('bim-material-rel:'+key),'$','$','$',tuple([entity]),ref(materials.get(materialId)));}
  function classify(entity,c,key){
    if(!c)return;let source=classificationSources.get(c.system);if(!source){source=add('IfcClassification','$','$','$',stepText(c.system),stepText('User-supplied classification; no external catalog verification.'),'$','$');classificationSources.set(c.system,source);}
    const idKey=JSON.stringify([c.system,c.code,c.name]);let id=classificationRefs.get(idKey);if(!id){id=add('IfcClassificationReference','$',stepText(c.code),stepText(c.name),ref(source),'$','$');classificationRefs.set(idKey,id);}
    add('IfcRelAssociatesClassification',guid('bim-classification-rel:'+key),'$','$','$',tuple([entity]),ref(id));
  }
  for(const m of bim.materials){
    const id=add('IfcMaterial',stepText(m.name),stepText(m.description),stepText(m.id));materials.set(m.id,id);
    const props=[property('NativeId','text',m.id),property('Color','text',m.color)];if(m.density!==null)props.push(property('MassDensity','density',m.density,'kg/m³'));if(m.unitCost!==null)props.push(property('UnitCost','number',m.unitCost,bim.settings.currency+'/m³'));if(m.carbonFactor!==null)props.push(property('CarbonFactor','number',m.carbonFactor,'kgCO2e/kg'));
    add('IfcMaterialProperties',stepText('TA_MaterialData'),stepText('User-supplied material properties; null values are omitted.'),tuple(props),ref(id));
    const components=[1,3,5].map(i=>parseInt(m.color.slice(i,i+2),16)/255),color=add('IfcColourRgb','$',...components.map(real)),shading=add('IfcSurfaceStyleShading',ref(color),'0.'),style=add('IfcSurfaceStyle',stepText(m.name),'.BOTH.',tuple([shading])),item=add('IfcStyledItem','$',tuple([style]),stepText(m.name)),representation=add('IfcStyledRepresentation',ref(contextId),stepText('Style'),stepText('Material'),tuple([item]));add('IfcMaterialDefinitionRepresentation','$','$',tuple([representation]),ref(id));
  }
  const layerSets=new Map();
  for(const type of bim.types)if(type.construction?.layers.length){const layers=type.construction.layers.map(layer=>add('IfcMaterialLayer',ref(materials.get(layer.materialId)),real(layer.thickness),'.F.',stepText(layer.name),'$',stepText(layer.function),'$'));layerSets.set(type.id,add('IfcMaterialLayerSet',tuple(layers),stepText(type.name),stepText('Ordered construction layers; SI metres.')));}
  function layeredMaterial(entity,type,category,key,occurrence=true){if(!layerSets.has(type?.id))return false;const thickness=type.construction.layers.reduce((s,l)=>s+l.thickness,0),set=layerSets.get(type.id),associated=occurrence?add('IfcMaterialLayerSetUsage',ref(set),category==='wall'?'.AXIS2.':'.AXIS3.','.POSITIVE.',real(category==='wall'?-thickness/2:0),'$'):set;add('IfcRelAssociatesMaterial',guid('bim-layer-material-rel:'+key),'$','$','$',tuple([entity]),ref(associated));return true;}
  function typeRef(source,occurrenceClass,predefined){
    const defined=predefined??(occurrenceClass==='IfcStairFlight'?'STRAIGHT':predef(source.category)),key=source.id+':'+occurrenceClass+':'+defined;if(typeRefs.has(key))return typeRefs.get(key);
    const sets=propertySets(source.properties,'type:'+key),args=[guid('bim-type:'+key),'$',stepText(source.name),stepText(source.description),'$',sets.length?tuple(sets):'$','$',stepText(source.id),stepText(source.name)],typeClass=occurrenceClass+'Type';
    if(typeClass==='IfcFurnitureType')args.push('.NOTDEFINED.');
    args.push('.'+defined+'.');
    if(['IfcDoorType','IfcWindowType'].includes(typeClass))args.push('.NOTDEFINED.','.F.','$');
    if(typeClass==='IfcSpaceType')args.push('$');
    if(typeClass==='IfcReinforcingBarType')args.push('$','$','$','$','$','$');
    const id=add(typeClass,...args);typeRefs.set(key,id);typeGroups.set(id,{key,sourceId:source.id,objects:[]});if(!layeredMaterial(id,source,source.category,'type:'+key,false))material(id,source.materialId,'type:'+key);classify(id,source.classification,'type:'+key);return id;
  }
  for(const system of bim.systems){const id=add('IfcDistributionSystem',guid('bim-system:'+system.id),'$',stepText(system.name),stepText(system.description),stepText(system.discipline),stepText(system.id),'.NOTDEFINED.');systemRefs.set(system.id,{id,objects:[]});}
  const base=bimBaseObjectRefs(p),assignments=new Map(bim.assignments.map(v=>[v.objectId,v])),registry=new Map(buildingIFCRegistry(p).map(v=>[v.objectId,v]));
  const restrictedKeys=new Set();
  function quantitySet(entity,key,name,values){
    if(restrictedKeys.has(key)){diagnosticQuantities(entity,key,name,values);return;}
    const fields=values.filter(([,value])=>Number.isFinite(value)).map(([label,value,kind])=>add('IfcQuantity'+kind,stepText(label),'$','$',real(value),'$'));
    if(!fields.length)return;const set=add('IfcElementQuantity',guid('bim-qto:'+key+':'+name),'$',stepText(name),stepText('Geometric quantity; wall junction overlaps are not deducted and no statutory/cost measurement rule is assumed.'),stepText('Native geometry; union of host openings; exact swept profiles'),tuple(fields));attachSet(entity,set,'qto:'+key+':'+name);
  }
  for(const object of [...base,...bim.elements,...authoredObjects]){
    const id=objectRefs.get(object.id);if(!id)throw new Error('BIM 对象缺少 IFC 实体：'+object.id);
    const assigned=assignments.get(object.id),metadata=object.source==='authoring'?{...object,...assigned,typeId:assigned?.typeId??object.typeId,materialId:assigned?.materialId??object.materialId}:assigned??object,source=typeSources.get(metadata.typeId),ifcClass=registry.get(object.id).ifcClass,materialId=metadata.materialId??source?.materialId??null;
    if(reviewOnly(object,metadata,source))restrictedKeys.add(object.id);
    if(source){const type=typeRef(source,ifcClass,registry.get(object.id).kind==='landing'?'LANDING':undefined);typeGroups.get(type).objects.push(id);}
    if(!layeredMaterial(id,source,object.category,object.id))material(id,materialId,object.id);classify(id,metadata.classification??source?.classification,object.id);
    for(const set of propertySets(metadata.properties??[],object.id))attachSet(id,set,'object:'+object.id+':'+set);
    const identity=add('IfcPropertySet',guid('bim-identity:'+object.id),'$',stepText('TA_InternalIdentity'),'$',tuple([property('NativeId','text',object.id),property('ProjectId','text',p.id),property('Category','text',object.category),property('Phase','text',metadata.phase??'new'),property('Revision','number',p.revision)]));attachSet(id,identity,'identity:'+object.id);
    if(metadata.systemId)systemRefs.get(metadata.systemId).objects.push(id);
    if(object.source==='authoring'){
      const q=object.mesh.quantities;
      quantitySet(id,object.id,'TA_GeometricQuantities',[['Length',q.length,'Length'],['Area',q.area,'Area'],['GrossVolume',q.grossVolume,'Volume'],['NetVolume',q.netVolume,'Volume'],['SurfaceArea',q.surfaceArea,'Area']]);
      if(object.category==='wall')quantitySet(id,object.id,'Qto_WallBaseQuantities',[['Length',object.frame.length,'Length'],['Width',object.dimensions.thickness,'Length'],['Height',object.dimensions.height,'Length'],['NetSideArea',q.area,'Area'],['GrossVolume',q.grossVolume,'Volume'],['NetVolume',q.netVolume,'Volume']]);
      else if(object.category==='space')quantitySet(id,object.id,'Qto_SpaceBaseQuantities',[['NetFloorArea',q.area,'Area'],['NetVolume',q.netVolume,'Volume']]);
      else if(['slab','roof'].includes(object.category))quantitySet(id,object.id,'Qto_SlabBaseQuantities',[['Depth',object.dimensions.thickness,'Length'],['NetArea',q.area,'Area'],['NetVolume',q.netVolume,'Volume']]);
      else quantitySet(id,object.id,object.category==='door'?'Qto_DoorBaseQuantities':'Qto_WindowBaseQuantities',[['Width',object.dimensions.width,'Length'],['Height',object.dimensions.height,'Length'],['Area',q.area,'Area']]);
    }else if(object.category==='covering'){
      // Candidate geometry is in the body and review properties; no quantity set.
    }else if(geomQuantities.has(object.id)){
      const q=geomQuantities.get(object.id),length=q.sweepLength,g=object.geometry,crossGross=q.grossVolume/length,crossNet=g.transverseBores?null:q.netVolume/length;
      quantitySet(id,object.id,'TA_GeometricQuantities',[['SweepLength',length,'Length'],['GrossCrossSectionArea',crossGross,'Area'],['NetCrossSectionArea',crossNet,'Area'],['GrossVolume',q.grossVolume,'Volume'],['NetVolume',q.netVolume,'Volume'],['SurfaceArea',q.surfaceArea,'Area']]);
      const table={column:['Qto_ColumnBaseQuantities',[['Length',length,'Length'],['CrossSectionArea',crossNet,'Area'],['GrossVolume',q.grossVolume,'Volume'],['NetVolume',q.netVolume,'Volume']]],beam:['Qto_BeamBaseQuantities',[['Length',length,'Length'],['CrossSectionArea',crossNet,'Area'],['GrossVolume',q.grossVolume,'Volume'],['NetVolume',q.netVolume,'Volume']]],foundation:['Qto_FootingBaseQuantities',[['GrossVolume',q.grossVolume,'Volume'],['NetVolume',q.netVolume,'Volume']]],pipe:['Qto_PipeSegmentBaseQuantities',[['Length',length,'Length'],['GrossCrossSectionArea',crossGross,'Area'],['NetCrossSectionArea',crossNet,'Area']]],duct:['Qto_DuctSegmentBaseQuantities',[['Length',length,'Length'],['GrossCrossSectionArea',crossGross,'Area'],['NetCrossSectionArea',crossNet,'Area']]],cabletray:['Qto_CableCarrierSegmentBaseQuantities',[['Length',length,'Length'],['CrossSectionArea',crossNet,'Area']]],railing:['Qto_RailingBaseQuantities',[['Length',length,'Length']]]};
      if(table[object.category])quantitySet(id,object.id,...table[object.category]);
      if(['slab','roof'].includes(object.category)&&g.kind!=='segment')quantitySet(id,object.id,'Qto_SlabBaseQuantities',[['Depth',length,'Length'],['GrossArea',crossGross,'Area'],['NetArea',crossNet,'Area'],['GrossVolume',q.grossVolume,'Volume'],['NetVolume',q.netVolume,'Volume']]);
    }else if(object.category==='wall'){
      const wall=ctx.walls.get(object.id),length=wallFrame(wall).length,grossArea=length*wall.height,netArea=wallCells(wall,p.openings.filter(o=>o.wallId===wall.id)).reduce((s,c)=>s+(c.u1-c.u0)*(c.z1-c.z0),0);
      quantitySet(id,object.id,'Qto_WallBaseQuantities',[['Length',length,'Length'],['Width',wall.thickness,'Length'],['Height',wall.height,'Length'],['GrossSideArea',grossArea,'Area'],['NetSideArea',netArea,'Area'],['GrossVolume',grossArea*wall.thickness,'Volume'],['NetVolume',netArea*wall.thickness,'Volume']]);
    }else if(['door','window'].includes(object.category)){
      const opening=p.openings.find(o=>o.id===object.id);quantitySet(id,object.id,object.category==='door'?'Qto_DoorBaseQuantities':'Qto_WindowBaseQuantities',[['Width',opening.width,'Length'],['Height',opening.height,'Length'],['Area',opening.width*opening.height,'Area'],['Perimeter',2*(opening.width+opening.height),'Length']]);
    }else if(object.id.startsWith('slab-')&&['slab','roof'].includes(object.category)){
      const slab=slabDefinitions(p).find(s=>s.id===object.id),b=ctx.buildings.get(slab.buildingId),net=slabCells(ctx,slab).reduce((s,c)=>s+c.width*c.depth,0),gross=b.width*b.depth;quantitySet(id,object.id,'Qto_SlabBaseQuantities',[['Depth',slab.thickness,'Length'],['GrossArea',gross,'Area'],['NetArea',net,'Area'],['GrossVolume',gross*slab.thickness,'Volume'],['NetVolume',net*slab.thickness,'Volume']]);
    }
  }
  for(const t of bim.types)if(![...typeGroups.values()].some(group=>group.sourceId===t.id))typeRef(t,classes.get(t.category));
  for(const [type,group] of typeGroups)if(group.objects.length)add('IfcRelDefinesByType',guid('bim-type-rel:'+group.key),'$','$','$',tuple(group.objects),ref(type));
  for(const [key,system] of systemRefs)if(system.objects.length)add('IfcRelAssignsToGroup',guid('bim-system-rel:'+key),'$','$','$',tuple(system.objects),'$',ref(system.id));
  const roundtrip=add('IfcPropertySet',guid('bim-roundtrip'),'$',stepText('TA_InternalRoundtrip'),stepText('The importer validates actual IFC entities against this native source; the source alone is not acceptance evidence.'),tuple([property('SchemaVersion','number',2),property('CanonicalProject','text',JSON.stringify(p)),property('DerivedStairs','text',JSON.stringify(ctx.stairs)),...(hasReviewSets()?[property('ReviewGeometryPolicy','text','diagnostic-properties-v1')]:[]),...(precisePoints?[property('CartesianPointPrecisionPolicy','text','decimal12-v1')]:[])]));attachSet(projectId,roundtrip,'roundtrip');
}

async function digest(value){const bytes=typeof value==='string'?encoder.encode(value):value;return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');}
const CRC_TABLE=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const b of bytes)crc=CRC_TABLE[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
function zipStore(files){const local=[],central=[];let offset=0;const header=n=>{const bytes=new Uint8Array(n);return {bytes,v:new DataView(bytes.buffer)};};for(const f of files){if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(f.name))throw new RangeError('交付文件名无效。');const name=encoder.encode(f.name),body=encoder.encode(f.content),crc=crc32(body),a=header(30+name.length);a.v.setUint32(0,0x04034b50,true);a.v.setUint16(4,20,true);a.v.setUint16(6,0x800,true);a.v.setUint16(12,33,true);a.v.setUint32(14,crc,true);a.v.setUint32(18,body.length,true);a.v.setUint32(22,body.length,true);a.v.setUint16(26,name.length,true);a.bytes.set(name,30);local.push(a.bytes,body);const b=header(46+name.length);b.v.setUint32(0,0x02014b50,true);b.v.setUint16(4,20,true);b.v.setUint16(6,20,true);b.v.setUint16(8,0x800,true);b.v.setUint16(14,33,true);b.v.setUint32(16,crc,true);b.v.setUint32(20,body.length,true);b.v.setUint32(24,body.length,true);b.v.setUint16(28,name.length,true);b.v.setUint32(42,offset,true);b.bytes.set(name,46);central.push(b.bytes);offset+=a.bytes.length+body.length;}const size=central.reduce((sum,b)=>sum+b.length,0),end=header(22);end.v.setUint32(0,0x06054b50,true);end.v.setUint16(8,files.length,true);end.v.setUint16(10,files.length,true);end.v.setUint32(12,size,true);end.v.setUint32(16,offset,true);const bytes=new Uint8Array(offset+size+22);let cursor=0;for(const chunk of [...local,...central,end.bytes]){bytes.set(chunk,cursor);cursor+=chunk.length;}return bytes;}

export async function createBuildingDelivery(input,{sourceRevision='not-specified',drawingOptions={}}={}) {
  if(input?.bim&&(input.bim.elements?.length||input.bim.suppressedDerivedIds?.length||input.bim.authoring))throw new RangeError('此项目含完整 BIM 构件或替换楼板，请在 BIM 工作台生成完整 BIM 交付包。');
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
  const drawings=createBuildingDrawingSet(project,drawingOptions);
  for(const sheet of drawings.sheets) {
    files.push({name:sheet.filename,mime:'image/svg+xml',content:sheet.svg});
    files.push({name:sheet.dxfFilename,mime:'application/dxf',content:sheet.dxf});
  }
  files.push({name:'drawing-index.json',mime:'application/json',content:json(drawings.index)});
  files.push({name:'drawing-book.html',mime:'text/html',content:drawings.html});
  if(new Set(files.map(f=>f.name)).size!==files.length)throw new RangeError('对象 ID 导致重复交付文件名。');
  const manifest={schemaVersion:1,kind:'tensorarchitect-building-delivery',stage:'coordination-draft',engineeringApproved:false,createdAt,sourceRevision:String(sourceRevision),projectId:project.id,revision:project.revision,units:'m',axis:'x/y horizontal; z up; building x/y relative to site; storey elevation relative to project zero',projectSHA256:await digest(projectText),summary:copy(analysis.summary),stairs:copy(stairs.summary),checks:copy(analysis.checks),limitations:[...BUILDING_EXCHANGE_LIMITATIONS],files:[]};
  files.push({name:'README.txt',mime:'text/plain',content:'# TensorArchitect 建筑协调交付草案\n\n'+project.name+'\n\n'+
    '项目可通过 project.tensorarchitect-building.json 恢复。analysis.json 是当前输入重新执行的面积、几何与自定义条件检查；它不表示消防、结构、无障碍或施工图规范审查完成。\n\n'+
    (typeRequirements?'type-brief.txt 保存类型专属输入与设计要点；type-requirements.json 为当前类型输入和空间需求的复核状态，专业事项保持待核验。混合用途份额为意向输入，未宣称已实现按份额分区。\n\n':'')+
    'drawing-book.html 是可离线打印的 A3 横向图册；选择实际大小 100%，关闭适应页面及浏览器页眉页脚。site-plan、plan-*、elevation-*、section-* 分别为总图、逐层平面、四向立面和两个明确切面的剖面；每图提供 SVG 和真实 DXF。图纸与 CAD 尺寸为 mm，图册每页标注实际比例；较大图形自动选择可容纳的比例并在图头和 drawing-index.json 记录。DXF 为模型空间毫米、分层图元，TA_BUILDING XDATA 保留源对象 ID；尺寸为线和文字，非关联 DIMENSION。原始模型、OBJ、IFC 和现有 CSV 仍使用 m。\n\n'+
    '平面默认在楼面以上 1200 mm 剖切，可通过出图选项更改；高窗虚线表达，低墙为投影。立面为外包矩形边界正投影，近侧边界遮挡后方对象，内退外墙和背景省略。剖面使用实际墙洞、楼梯和板洞，不推断基础或剖切后方构件。尚无楼层的建筑保留未完成图页与失败检查。drawing-index.json 保存实际切高、切面、图号、比例和限制；D/W 门窗编号是当前版本的逐实例标记，关联 opening-schedule.csv 的 drawing_mark 和原始 ID，不代表已设计的门窗类型规格。\n\n'+
    'building.ifc 使用 IFC4：Project/Site/Building/Storey/Space 聚合；物理构件按楼层容纳；每个门窗洞通过 IfcRelVoidsElement 关联墙，并通过 IfcRelFillsElement 关联门窗。墙体为挤出实体，洞口为贯穿墙厚的减体。门窗是简化闭合填充板。building.obj 使用 x/y 水平、z 竖向米制，墙网格已分割以保留真实洞口。\n\n'+
    'stair-geometry.json 保存当前输入实际派生的楼梯、踏步尺寸、平台、板洞和失败诊断，以及全部内置设计假设。IfcStair 通过 IfcRelAggregates 聚合 IfcStairFlight 和 LANDING 类型平台；上下楼层关系明确，板洞通过 IfcRelVoidsElement 扣除，洞口不直接容纳在楼层中。梯段尺寸存入 Pset_StairFlightCommon；网页、SVG、OBJ 与 IFC 使用同一派生几何。适配失败的预留空间没有假定踏步。\n\n'+
    '楼层标高是项目零点的绝对标高，不叠加建筑高度。建筑平面位置是场地原点偏移，构件坐标是建筑局部坐标。IFC 建筑原点高程为 0。楼板位于各层墙顶，板顶=elevation+height，板底=板顶-slabThickness，最高层顶板标为屋面；不额外推断基础或底板。\n\n'+
    BUILDING_EXCHANGE_LIMITATIONS.map(s=>'- '+s).join('\n')+'\n\n'+
    '交付接收时须在目标专业软件实际打开，核对单位、轴向、楼层标高、对象数量、空间面积、门窗洞与尺寸，并记录软件及版本；本文件不宣称已通过 Revit/ArchiCAD/AutoCAD 验收。manifest.json 包含每个文件的原始 UTF-8 字节 SHA-256 与大小；清单不摘要自身。摘要核验不等于工程签章。\n'});
  manifest.files=await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,sizeBytes:encoder.encode(f.content).byteLength,sha256:await digest(f.content)})));
  files.push({name:'manifest.json',mime:'application/json',content:json(manifest)});const bytes=zipStore(files);
  return {bytes,zip:bytes,files,manifest,zipSHA256:await digest(bytes)};
}
