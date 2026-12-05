import { DEFAULT_MODEL, normalizeModel } from './physics.js';

const FORMAT = 'tensorarchitect-project';
const FACADES = ['N', 'E', 'S', 'W'];
const LABELS = { N: '北', E: '东', S: '南', W: '西' };
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SAVED = 30;
const clone = value => JSON.parse(JSON.stringify(value));
const textEncoder = new TextEncoder();
const html = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (value, digits = 3) => Number.isFinite(value) ? value.toFixed(digits).replace(/\.?0+$/, '') || '0' : '未计算';
const coordinate = value => Number(Number(value).toFixed(7));

function plainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}必须是对象。`);
  return value;
}

function safeTree(value, depth = 0) {
  if (depth > 20) throw new Error('项目数据嵌套过深。');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('项目包含非有限数值。');
  if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') throw new Error('项目包含不支持的数据类型。');
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Error('项目包含不允许的属性。');
      safeTree(child, depth + 1);
    }
  }
}

function safeName(value, fallback = '未命名方案') {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string' || value.length > 120) throw new Error('名称必须是 120 个字符以内的文本。');
  return value.trim() || fallback;
}

function validateProject(value) {
  plainObject(value, '项目');
  safeTree(value);
  if (value.format !== FORMAT) throw new Error('请选择 TensorArchitect 项目文件。');
  if (value.schemaVersion !== 1) throw new Error('暂不支持这个项目文件版本。');
  const current = normalizeModel(plainObject(value.current, '当前模型'));
  const baseline = normalizeModel(value.baseline === undefined ? clone(current) : plainObject(value.baseline, '基准模型'));
  if (value.saved !== undefined && !Array.isArray(value.saved)) throw new Error('已保存方案必须是列表。');
  const inputSaved = value.saved || [];
  if (inputSaved.length > MAX_SAVED) throw new Error(`一个项目最多保存 ${MAX_SAVED} 个方案。`);
  const ids = new Set();
  const saved = inputSaved.map((entry, index) => {
    plainObject(entry, '已保存方案');
    const id = entry.id ?? `saved-${index + 1}`;
    if (typeof id !== 'string' || !/^[\w.-]{1,100}$/.test(id) || ids.has(id)) throw new Error('已保存方案的标识无效或重复。');
    ids.add(id);
    return { id, name: safeName(entry.name, `方案 ${index + 1}`), model: normalizeModel(plainObject(entry.model, '方案模型')) };
  });
  let updatedAt = value.updatedAt;
  if (updatedAt !== undefined && (typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt)))) throw new Error('项目更新时间无效。');
  if (!updatedAt) updatedAt = new Date().toISOString();
  return { format: FORMAT, schemaVersion: 1, name: safeName(value.name, current.name || '建筑方案'), current, baseline, saved, updatedAt };
}

export function createProject(model = DEFAULT_MODEL) {
  const current = normalizeModel(clone(model));
  return validateProject({ format: FORMAT, schemaVersion: 1, name: current.name || '建筑方案', current, baseline: clone(current), saved: [], updatedAt: new Date().toISOString() });
}

export function parseProject(source) {
  if (typeof source !== 'string') throw new Error('项目文件需要使用 JSON 文本。');
  if (textEncoder.encode(source).length > MAX_FILE_BYTES) throw new Error('项目文件超过 2 MB 限制。');
  let value;
  try { value = JSON.parse(source.replace(/^\uFEFF/, '')); } catch { throw new Error('项目文件不是有效 JSON。'); }
  return validateProject(value);
}

export function serializeProject(project) {
  const value = validateProject(project);
  const source = JSON.stringify(value, null, 2);
  if (textEncoder.encode(source).length > MAX_FILE_BYTES) throw new Error('项目文件超过 2 MB 限制。');
  return source + '\n';
}

function rotate(model, x, y, z) {
  const a = model.rotation * Math.PI / 180;
  return [coordinate(x * Math.cos(a) + z * Math.sin(a)), coordinate(y), coordinate(-x * Math.sin(a) + z * Math.cos(a))];
}

function facadeInfo(model, facade) {
  const width = facade === 'N' || facade === 'S' ? model.width : model.depth;
  const bays = Math.ceil(width / 4.5);
  const bayWidth = width / bays;
  const windowHeight = model.floorHeight * 0.7;
  const sill = model.floorHeight * 0.2;
  const windowWidth = bayWidth * model.wwr[facade] / 0.7;
  const normal = { N: [0, 0, 1], E: [1, 0, 0], S: [0, 0, -1], W: [-1, 0, 0] }[facade];
  const tangent = { N: [1, 0, 0], E: [0, 0, -1], S: [-1, 0, 0], W: [0, 0, 1] }[facade];
  const origin = [normal[0] * model.width / 2, 0, normal[2] * model.depth / 2];
  const point = (u, y, out = 0) => rotate(model, origin[0] + tangent[0] * u + normal[0] * out, y, origin[2] + tangent[2] * u + normal[2] * out);
  return { width, bays, bayWidth, windowHeight, windowWidth, sill, point };
}

function planGeometry(input) {
  const model = normalizeModel(input);
  const outline = [[-model.width / 2, -model.depth / 2], [model.width / 2, -model.depth / 2], [model.width / 2, model.depth / 2], [-model.width / 2, model.depth / 2]].map(([x, z]) => {
    const p = rotate(model, x, 0, z); return [p[0], p[2]];
  });
  const windows = [], overhangs = [], fins = [];
  for (const facade of FACADES) {
    const f = facadeInfo(model, facade);
    const p = (u, out = 0) => { const q = f.point(u, 0, out); return [q[0], q[2]]; };
    for (let i = 0; i < f.bays; i++) {
      const center = -f.width / 2 + f.bayWidth * (i + 0.5);
      const left = center - f.windowWidth / 2, right = center + f.windowWidth / 2;
      windows.push({ facade, points: [p(left), p(right)] });
      if (model.overhang[facade] > 0) overhangs.push({ facade, points: [p(left), p(right), p(right, model.overhang[facade]), p(left, model.overhang[facade])] });
      if (model.fin[facade] > 0) for (const u of [left, right]) fins.push({ facade, points: [p(u), p(u, model.fin[facade])] });
    }
  }
  return { model, outline, windows, overhangs, fins };
}

export function exportDXF(input) {
  const g = planGeometry(input);
  const rows = [];
  const pair = (code, value) => { rows.push(String(code), String(value)); };
  pair(0, 'SECTION'); pair(2, 'HEADER'); pair(9, '$ACADVER'); pair(1, 'AC1015'); pair(9, '$INSUNITS'); pair(70, 6); pair(9, '$MEASUREMENT'); pair(70, 1); pair(0, 'ENDSEC');
  pair(0, 'SECTION'); pair(2, 'TABLES'); pair(0, 'TABLE'); pair(2, 'LAYER'); pair(70, 5);
  for (const [name, color] of [['BUILDING', 7], ['WINDOWS', 4], ['OVERHANG', 3], ['FINS', 2], ['NOTES', 8]]) {
    pair(0, 'LAYER'); pair(2, name); pair(70, 0); pair(62, color); pair(6, 'CONTINUOUS');
  }
  pair(0, 'ENDTAB'); pair(0, 'ENDSEC'); pair(0, 'SECTION'); pair(2, 'ENTITIES');
  const polyline = (points, layer, closed) => {
    pair(0, 'LWPOLYLINE'); pair(100, 'AcDbEntity'); pair(8, layer); pair(100, 'AcDbPolyline'); pair(90, points.length); pair(70, closed ? 1 : 0);
    for (const [x, y] of points) { pair(10, coordinate(x)); pair(20, coordinate(y)); }
  };
  polyline(g.outline, 'BUILDING', true);
  g.windows.forEach(x => polyline(x.points, 'WINDOWS', false));
  g.overhangs.forEach(x => polyline(x.points, 'OVERHANG', true));
  g.fins.forEach(x => polyline(x.points, 'FINS', false));
  const minY = Math.min(...g.outline.map(p => p[1])) - 2;
  pair(0, 'TEXT'); pair(100, 'AcDbEntity'); pair(8, 'NOTES'); pair(100, 'AcDbText'); pair(10, Math.min(...g.outline.map(p => p[0]))); pair(20, coordinate(minY)); pair(30, 0); pair(40, 0.4); pair(1, 'TensorArchitect - typical floor exterior plan; units: metres'); pair(100, 'AcDbText');
  pair(0, 'ENDSEC'); pair(0, 'EOF');
  return rows.join('\n') + '\n';
}

export function exportOBJ(input) {
  const model = normalizeModel(input);
  const rows = ['# TensorArchitect conceptual building envelope', '# units: metres', '# axes: x east, y up, z north; rotation clockwise from north', '# Facade openings contain glazing surfaces. Overhangs and fins are zero-thickness design surfaces.', '# Repeated window geometry; analysis uses an isolated representative window per facade.'];
  let vertexCount = 0;
  const quad = (points, name) => {
    rows.push(`g ${name}`);
    for (const p of points) rows.push(`v ${p.map(coordinate).join(' ')}`);
    rows.push(`f ${[1, 2, 3, 4].map(i => vertexCount + i).join(' ')}`);
    vertexCount += 4;
  };
  for (const facade of FACADES) {
    const f = facadeInfo(model, facade);
    for (let level = 0; level < model.floors; level++) {
      const y0 = level * model.floorHeight, y1 = y0 + model.floorHeight;
      const bottom = y0 + f.sill, top = bottom + f.windowHeight;
      for (let i = 0; i < f.bays; i++) {
        const bayLeft = -f.width / 2 + i * f.bayWidth, bayRight = bayLeft + f.bayWidth;
        const center = (bayLeft + bayRight) / 2, left = center - f.windowWidth / 2, right = center + f.windowWidth / 2;
        const stem = `${facade}_floor${level + 1}_bay${i + 1}`;
        const wall = (u0, u1, v0, v1, name) => { if (u1 - u0 > 1e-8 && v1 - v0 > 1e-8) quad([f.point(u0, v0), f.point(u1, v0), f.point(u1, v1), f.point(u0, v1)], `${stem}_${name}`); };
        wall(bayLeft, bayRight, y0, bottom, 'wall_sill');
        wall(bayLeft, bayRight, top, y1, 'wall_head');
        wall(bayLeft, left, bottom, top, 'wall_left');
        wall(right, bayRight, bottom, top, 'wall_right');
        quad([f.point(left, bottom), f.point(right, bottom), f.point(right, top), f.point(left, top)], `${stem}_glazing`);
        const oh = model.overhang[facade];
        if (oh > 0) quad([f.point(left, top), f.point(right, top), f.point(right, top, oh), f.point(left, top, oh)], `${stem}_overhang`);
        const fin = model.fin[facade];
        if (fin > 0) {
          quad([f.point(left, bottom), f.point(left, bottom, fin), f.point(left, top, fin), f.point(left, top)], `${stem}_fin_left`);
          quad([f.point(right, bottom), f.point(right, top), f.point(right, top, fin), f.point(right, bottom, fin)], `${stem}_fin_right`);
        }
      }
    }
  }
  const x0 = -model.width / 2, x1 = model.width / 2, z0 = -model.depth / 2, z1 = model.depth / 2, height = model.floors * model.floorHeight;
  quad([[x0, height, z0], [x0, height, z1], [x1, height, z1], [x1, height, z0]].map(p => rotate(model, ...p)), 'roof');
  quad([[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]].map(p => rotate(model, ...p)), 'base');
  return rows.join('\n') + '\n';
}

export function exportSVG(input) {
  const g = planGeometry(input), all = [...g.outline, ...g.overhangs.flatMap(x => x.points), ...g.fins.flatMap(x => x.points)];
  const minX = Math.min(...all.map(p => p[0])), maxX = Math.max(...all.map(p => p[0])), minZ = Math.min(...all.map(p => p[1])), maxZ = Math.max(...all.map(p => p[1]));
  const width = 1000, height = 760;
  const scale = Math.min(840 / (maxX - minX + 2), 550 / (maxZ - minZ + 2));
  const centerX = (minX + maxX) / 2, centerZ = (minZ + maxZ) / 2;
  const point = ([x, z]) => `${coordinate(500 + (x - centerX) * scale)},${coordinate(385 - (z - centerZ) * scale)}`;
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title description">`, `<title id="title">${html(g.model.name || '建筑方案')} · 标准层外轮廓</title>`, '<desc id="description">按参数生成的标准层外轮廓、窗、水平遮阳和侧翼投影；世界坐标北向朝上，尺寸单位米。本图不含内部空间及施工构造。</desc>', '<rect width="1000" height="760" fill="#f7fafb"/>', `<text x="44" y="48" font-family="sans-serif" font-size="24" fill="#16333f">${html(g.model.name || '建筑方案')}</text>`, `<text x="44" y="77" font-family="sans-serif" font-size="14" fill="#526873">标准层外轮廓 · ${fmt(g.model.width)} × ${fmt(g.model.depth)} m · ${g.model.floors} 层 · 朝向旋转 ${fmt(g.model.rotation)}°</text>`, `<polygon points="${g.outline.map(point).join(' ')}" fill="#e2e9ed" stroke="#203d4a" stroke-width="2.2"/>`];
  for (const shape of g.overhangs) lines.push(`<polygon points="${shape.points.map(point).join(' ')}" fill="#b9dfd7" stroke="#258c7b" stroke-width="1.2"/>`);
  for (const shape of g.windows) lines.push(`<polyline points="${shape.points.map(point).join(' ')}" fill="none" stroke="${shape.facade === g.model.targetFacade ? '#d27629' : '#2d83ad'}" stroke-width="4"/>`);
  for (const shape of g.fins) lines.push(`<polyline points="${shape.points.map(point).join(' ')}" fill="none" stroke="#258c7b" stroke-width="2"/>`);
  lines.push('<path d="M926 150 L926 108 M917 120 L926 108 L935 120" fill="none" stroke="#284650" stroke-width="2"/>', '<text x="920" y="97" font-family="sans-serif" font-size="18" fill="#284650">N</text>');
  const scaleMetres = (maxX - minX) > 40 ? 10 : 5, scalePixels = scaleMetres * scale;
  lines.push(`<path d="M70 681 v8 h${coordinate(scalePixels)} v-8 M70 689 v-8" fill="none" stroke="#284650" stroke-width="2"/>`, `<text x="70" y="715" font-family="sans-serif" font-size="14" fill="#526873">${scaleMetres} m · 坐标与比例由模型生成</text>`, '<text x="550" y="705" font-family="sans-serif" font-size="13" fill="#526873">概念方案图 · 不含内部布局与施工构造</text>', '</svg>');
  return lines.join('\n');
}

function metric(facade, path) {
  let value = facade;
  for (const part of path.split('.')) value = value?.[part];
  return Number.isFinite(value) ? value : null;
}

export function exportCSV(result) {
  if (!result?.facades) throw new Error('请先完成计算，再导出结果。');
  const rows = [['facade', 'incident_kWh_per_m2_glazing', 'shgc_direct_heat_gain_kWh_per_m2_glazing', 'shgc_direct_heat_gain_kWh_per_m2_facade', 'blocked_direct_fraction', 'mean_direct_sky_component_percent', 'min_direct_sky_component_percent', 'max_direct_sky_component_percent']];
  for (const orientation of FACADES) {
    const f = result.facades[orientation];
    const values = ['solar.incidentKWhM2Glazing', 'solar.transmittedKWhM2Glazing', 'solar.transmittedKWhM2Facade', 'solar.shadeFraction', 'daylight.mean', 'daylight.min', 'daylight.max'].map(p => metric(f, p));
    if (values.some(x => x === null)) throw new Error('结果不完整，不能导出数值 CSV。');
    rows.push([orientation, ...values]);
  }
  const escaped = cell => `"${String(cell).replace(/"/g, '""')}"`;
  return '\uFEFF' + rows.map(row => row.map(escaped).join(',')).join('\r\n') + '\r\n';
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}

function physicalKey(model) {
  const { name, version, ...rest } = normalizeModel(model);
  return JSON.stringify(stable(rest));
}

function validResult(model, result) {
  if (!result?.model || !result.facades) return false;
  const complete = FACADES.every(face => ['solar.incidentKWhM2Glazing', 'solar.transmittedKWhM2Glazing', 'solar.transmittedKWhM2Facade', 'solar.shadeFraction', 'daylight.mean', 'daylight.min', 'daylight.max'].every(path => metric(result.facades[face], path) !== null));
  try { return complete && physicalKey(model) === physicalKey(result.model); } catch { return false; }
}

export function exportReport(inputProject, result, baselineResult = null) {
  const project = validateProject(inputProject), model = project.current;
  const currentValid = validResult(model, result), baselineMatches = validResult(project.baseline, baselineResult);
  const sceneFields = ['year', 'month', 'day', 'hour', 'latitude', 'longitude', 'timezone', 'roomDepth'];
  const changedScene = sceneFields.filter(field => model[field] !== project.baseline[field]);
  const baselineValid = baselineMatches && changedScene.length === 0;
  const unavailableDelta = !currentValid ? '当前未计算' : baselineMatches && changedScene.length ? '场景不一致' : '基准未复算';
  const title = `${project.name} · 建筑方案分析报告`;
  const table = FACADES.map(face => {
    const f = currentValid ? result.facades[face] : null;
    const b = baselineValid ? baselineResult.facades[face] : null;
    const now = metric(f, 'solar.transmittedKWhM2Facade'), prev = metric(b, 'solar.transmittedKWhM2Facade');
    const delta = now !== null && prev !== null ? now - prev : null;
    return `<tr><th>${LABELS[face]}立面</th><td>${fmt(model.wwr[face] * 100, 1)}%</td><td>${fmt(model.overhang[face])} m</td><td>${fmt(model.fin[face])} m</td><td>${fmt(now)}${now === null ? '' : ' kWh/m²'}</td><td>${delta === null ? unavailableDelta : `${delta > 0 ? '+' : ''}${fmt(delta)} kWh/m²`}</td><td>${fmt(metric(f, 'daylight.mean'))}${f ? '%' : ''}</td></tr>`;
  }).join('');
  const assumption = currentValid ? result.assumption : null;
  const assumptionText = typeof assumption === 'string' ? assumption : assumption ? JSON.stringify(assumption, null, 2) : '详细计算假设请在应用内的方法说明查看。';
  const modelText = JSON.stringify(model, null, 2);
  const engineVersion = currentValid ? result.engineVersion || '未标注' : '未计算';
  const date = new Date().toISOString();
  const currentNote = currentValid ? '当前结果与本报告模型参数一致。' : '当前模型尚无匹配的计算结果；本报告只导出参数与几何，不展示旧结果。';
  const baselineNote = baselineValid
    ? '基准结果与报告所用基准模型一致，并采用共同设计场景。差值 = 当前方案 − 基准方案。'
    : baselineMatches && changedScene.length
      ? `基准与当前的设计场景不一致（${changedScene.join('、')}），未填写变化量。请在共同场景下复算基准后比较。`
      : '基准模型尚未匹配复算，未填写变化量。';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${html(title)}</title>
<style>body{font:16px/1.7 system-ui,-apple-system,"Microsoft YaHei",sans-serif;color:#203741;background:#edf2f4;margin:0}main{max-width:1040px;margin:32px auto;padding:44px;background:white;border-radius:16px}h1{font-size:30px;line-height:1.35}h2{margin-top:32px;font-size:22px}p{margin:12px 0}.eyebrow{color:#198575;font-size:14px;letter-spacing:.08em}small,.muted{color:#62757f}.notice{background:#edf7f4;border-left:4px solid #258f7c;padding:16px}.warning{background:#fff5e7;border-left-color:#ce8b30}.tablewrap{overflow:auto}table{border-collapse:collapse;width:100%;font-size:14px}th,td{padding:12px;text-align:left;border-bottom:1px solid #dce5e9;vertical-align:top}thead{background:#edf3f5}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f7f8;padding:20px;border-radius:8px;font-size:13px}svg{max-width:100%;height:auto}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.card{padding:18px;background:#f4f7f8;border-radius:8px}.card strong{display:block;font-size:24px}.scope{padding-left:22px}@media(max-width:700px){main{margin:0;padding:24px;border-radius:0}.grid{grid-template-columns:1fr}h1{font-size:24px}}@media print{body{background:white}main{margin:0;max-width:none;padding:0}.tablewrap{overflow:visible}h2{break-after:avoid}tr,svg,.notice{break-inside:avoid}pre{font-size:11px}}</style></head>
<body><main><div class="eyebrow">TENSORARCHITECT · 可复核方案分析</div><h1>${html(title)}</h1><p class="muted">生成时间：${html(date)} · 计算内核：${html(engineVersion)}</p>
<div class="notice${currentValid ? '' : ' warning'}">${html(currentNote)} ${html(baselineNote)}</div>
<h2>方案概况</h2><div class="grid"><div class="card">总建筑面积<strong>${fmt(model.width * model.depth * model.floors, 1)} m²</strong></div><div class="card">建筑高度<strong>${fmt(model.floorHeight * model.floors, 1)} m</strong></div><div class="card">设计日与本地时刻<strong>${model.year} / ${model.month} / ${model.day} · ${fmt(model.hour, 2)} 时</strong></div></div>
<p>建筑为 ${fmt(model.width)} × ${fmt(model.depth)} m 的矩形平面，共 ${model.floors} 层，层高 ${fmt(model.floorHeight)} m。北向顺时针旋转 ${fmt(model.rotation)}°；目标立面：${LABELS[model.targetFacade]}。纬度 ${fmt(model.latitude, 4)}°，经度 ${fmt(model.longitude, 4)}°，时区 UTC${model.timezone >= 0 ? '+' : ''}${model.timezone}。</p>
${exportSVG(model).replace(/^<\?xml[^>]*>\s*/, '')}
<h2>立面指标与基准比较</h2><p class="muted">太阳指标采用每平方米立面面积的 SHGC 折算直射得热指标，积分范围为指定设计日；采光指标为任务平面的平均直达天空分量。SHGC 包含直接透过及吸收后流入室内的热量，本模型将其作为常数。所有数值均为模型计算结果。</p>
<div class="tablewrap"><table><thead><tr><th>立面</th><th>窗墙比</th><th>水平遮阳</th><th>侧翼</th><th>直射得热指标</th><th>相对基准变化</th><th>平均直达天空分量</th></tr></thead><tbody>${table}</tbody></table></div>
<h2>计算条件</h2><pre>${html(assumptionText)}</pre>
<h2>适用范围与解释</h2><ul class="scope"><li>太阳能量采用设定的设计日及辐照场景，不能作为当地实际气象、全年能耗或实际节能量。</li><li>采光计算仅包含标准阴天的窗直达天空贡献，不包含室内反射；不能当作完整采光系数、全年 sDA 或建筑规范合格结论。</li><li>计算采用每个朝向的独立代表窗单元，未计邻窗之间、建筑边角和外部建筑的遮挡。导出的整栋窗几何是重复排布，用于概念方案表达。</li><li>模型不包含结构、消防、机电和完整室内布局；结果适用于限定条件下的方案比较，需要专业人员复核。</li><li>缺少或过期的结果明确标注为未计算，不以历史结果填充。</li></ul>
<h2>当前输入与复算依据</h2><p>项目 JSON 保存当前、基准和收藏方案模型；重新导入后应重新计算。下列参数与本报告几何使用同一模型。</p><pre>${html(modelText)}</pre>
<h2>方法来源</h2><p>太阳位置算法参考 <a href="https://gml.noaa.gov/grad/solcalc/solareqns.PDF">NOAA Solar Calculation Details</a>。标准阴天亮度分布与数值积分的具体实现、参考和验证范围详见随源码提供的 METHODS.md。输出未宣称通过工程规范审查。</p><p class="muted">TensorArchitect · 概念设计研究版 · 请连同原始项目文件保存本报告。</p></main></body></html>`;
}

export const PROJECT_FORMAT = FORMAT;
