/**
 * TensorArchitect orthographic building viewer.
 * Geometry is parameter driven; this module never estimates performance.
 * Coordinates: x east, y up, z north; positive model rotation is clockwise.
 */

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const FACADES = ['N', 'E', 'S', 'W'];
const NAMES = { N: '北立面', E: '东立面', S: '南立面', W: '西立面' };
const BASE = {
  width: 36, depth: 18, floors: 4, floorHeight: 3.6, rotation: 0,
  wwr: { N: .4, E: .4, S: .45, W: .45 },
  overhang: { N: .4, E: .5, S: .8, W: .8 },
  fin: { N: 0, E: .3, S: 0, W: .3 }, targetFacade: 'W',
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const point = (x, y, z) => ({ x, y, z });
const finite = (n, fallback) => Number.isFinite(Number(n)) ? Number(n) : fallback;
const rounded = n => Number(n.toFixed(1)).toString();

function insidePolygon(p, vertices) {
  let yes = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i], b = vertices[j];
    if (((a.y > p.y) !== (b.y > p.y)) &&
        p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) yes = !yes;
  }
  return yes;
}

function hull(points) {
  const sorted = points.slice().sort((a, b) => a.x - b.x || a.z - b.z);
  if (sorted.length < 3) return sorted;
  const cross = (o, a, b) => (a.x-o.x)*(b.z-o.z)-(a.z-o.z)*(b.x-o.x);
  const lower = [], upper = [];
  for (const p of sorted) {
    while (lower.length > 1 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  for (const p of sorted.slice().reverse()) {
    while (upper.length > 1 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

function blend(a, b, t) {
  const parse = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
  const x = parse(a), y = parse(b);
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * clamp(t, 0, 1))).join(',')})`;
}

/** Canvas building view with no external rendering dependencies. */
export class BuildingViewer {
  constructor(canvas, { onSelectFacade } = {}) {
    if (!canvas?.getContext) throw new TypeError('BuildingViewer requires a canvas');
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    if (!this.ctx) throw new Error('浏览器未提供 Canvas 2D 绘图能力');
    this.onSelectFacade = onSelectFacade;
    this.model = { ...BASE, wwr: { ...BASE.wwr }, overhang: { ...BASE.overhang }, fin: { ...BASE.fin } };
    this.mode = '3d';
    this.overlay = 'material';
    this.results = null;
    this.sun = null;
    this.azimuth = -122 * RAD;
    this.elevation = 29 * RAD;
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.hits = [];
    this.pointers = new Map();
    this.frame = 0;
    this.destroyed = false;
    this.listeners = [];
    canvas.style.touchAction = 'none';
    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
    if (!canvas.hasAttribute('aria-label')) canvas.setAttribute('aria-label', '建筑三维模型。拖动旋转，滚轮或双指缩放，点击立面选择。方向键旋转，加减键缩放，零键复位。');
    this.listen('pointerdown', e => this.pointerDown(e));
    this.listen('pointermove', e => this.pointerMove(e));
    this.listen('pointerup', e => this.pointerUp(e));
    this.listen('pointercancel', e => this.pointerUp(e, true));
    this.listen('lostpointercapture', e => { this.pointers.delete(e.pointerId); });
    this.listen('wheel', e => {
      e.preventDefault();
      this.zoom = clamp(this.zoom * Math.exp(-e.deltaY * .001), .5, 3.2);
      this.requestRender();
    }, { passive: false });
    this.listen('keydown', e => this.keyDown(e));
    this.resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => this.resize()) : null;
    this.resizeObserver?.observe(canvas);
    this.resize();
  }

  listen(type, fn, options) {
    this.canvas.addEventListener(type, fn, options);
    this.listeners.push([type, fn, options]);
  }

  setModel(model) {
    if (!model || typeof model !== 'object') return;
    this.model = {
      ...BASE, ...model,
      wwr: { ...BASE.wwr, ...model.wwr },
      overhang: { ...BASE.overhang, ...model.overhang },
      fin: { ...BASE.fin, ...model.fin },
    };
    this.requestRender();
  }

  setSun(sun) {
    this.sun = sun?.direction && ['x', 'y', 'z'].every(k => Number.isFinite(sun.direction[k]))
      ? sun : null;
    this.requestRender();
  }

  setMode(mode) {
    this.mode = mode === 'plan' ? 'plan' : '3d';
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.requestRender();
  }

  setOverlay(overlay) {
    this.overlay = overlay === 'solar' ? 'solar' : 'material';
    this.requestRender();
  }

  setResults(results) {
    this.results = results;
    this.requestRender();
  }

  resetView() {
    this.azimuth = -122 * RAD;
    this.elevation = 29 * RAD;
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.requestRender();
  }

  zoomBy(factor) {
    this.zoom = clamp(this.zoom * factor, .5, 3.2);
    this.requestRender();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, rect.width || this.canvas.clientWidth || 640);
    this.height = Math.max(1, rect.height || this.canvas.clientHeight || 420);
    this.dpr = Math.min(2.5, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.requestRender();
  }

  requestRender() {
    if (this.destroyed || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.destroyed) this.render();
    });
  }

  localToWorld(p) {
    const a = finite(this.model.rotation, 0) * RAD;
    return point(p.x * Math.cos(a) + p.z * Math.sin(a), p.y,
      -p.x * Math.sin(a) + p.z * Math.cos(a));
  }

  rawProject(p) {
    if (this.mode === 'plan') return { x: p.x, y: -p.z, depth: p.y };
    const a = this.azimuth, e = this.elevation;
    const horizontal = p.x * Math.sin(a) + p.z * Math.cos(a);
    return {
      x: p.x * Math.cos(a) - p.z * Math.sin(a),
      y: -p.y * Math.cos(e) + horizontal * Math.sin(e),
      depth: horizontal * Math.cos(e) + p.y * Math.sin(e),
    };
  }

  project(p) {
    const q = this.rawProject(p);
    return { x: this.originX + q.x * this.scale, y: this.originY + q.y * this.scale, depth: q.depth };
  }

  projectLocal(p) { return this.project(this.localToWorld(p)); }

  viewDirection() {
    if (this.mode === 'plan') return point(0, 1, 0);
    return point(Math.sin(this.azimuth) * Math.cos(this.elevation), Math.sin(this.elevation), Math.cos(this.azimuth) * Math.cos(this.elevation));
  }

  setProjection() {
    const m = this.model, w = finite(m.width, 36), d = finite(m.depth, 18);
    const h = finite(m.floors, 4) * finite(m.floorHeight, 3.6);
    const corners = [];
    for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2])
      for (const y of [0, h]) corners.push(this.rawProject(this.localToWorld(point(x, y, z))));
    const minX = Math.min(...corners.map(p => p.x)), maxX = Math.max(...corners.map(p => p.x));
    const minY = Math.min(...corners.map(p => p.y)), maxY = Math.max(...corners.map(p => p.y));
    const paddingX = this.width < 480 ? 42 : 72;
    const paddingY = this.height < 320 ? 66 : 104;
    this.scale = Math.max(.5, Math.min((this.width - paddingX) / Math.max(1, maxX - minX),
      (this.height - paddingY) / Math.max(1, maxY - minY))) * this.zoom;
    this.originX = this.width / 2 - (minX + maxX) * this.scale / 2 + this.pan.x;
    this.originY = this.height * .48 - (minY + maxY) * this.scale / 2 + this.pan.y;
  }

  path(points, close = true) {
    const c = this.ctx;
    c.beginPath();
    points.forEach((p, i) => i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y));
    if (close) c.closePath();
  }

  polygon(vertices, fill, stroke = null, lineWidth = 1) {
    const c = this.ctx, p = vertices.map(v => this.project(v));
    this.path(p);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lineWidth; c.stroke(); }
    return p;
  }

  roundedRect(x, y, w, h, r = 6) {
    const c = this.ctx;
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, r);
    else c.rect(x, y, w, h);
  }

  pill(text, x, y, options = {}) {
    const c = this.ctx;
    c.font = `${options.bold ? '600' : '500'} ${options.size || 13}px system-ui, sans-serif`;
    const w = c.measureText(text).width + 18, h = options.height || 27;
    const left = options.align === 'right' ? x - w : options.align === 'center' ? x - w / 2 : x;
    this.roundedRect(left, y - h / 2, w, h, 6);
    c.fillStyle = options.fill || 'rgba(255,255,255,.92)';
    c.fill();
    if (options.stroke) { c.strokeStyle = options.stroke; c.lineWidth = 1; c.stroke(); }
    c.fillStyle = options.color || '#526774';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(text, left + 9, y + .5);
    return { left, top: y - h / 2, width: w, height: h };
  }

  drawGround() {
    const c = this.ctx, m = this.model;
    const extent = Math.ceil(Math.max(m.width, m.depth) * .95 / 5) * 5;
    const step = Math.max(5, Math.ceil(extent / 60) * 5);
    c.save();
    c.lineWidth = .75;
    for (let n = -extent; n <= extent; n += step) {
      c.strokeStyle = n === 0 ? '#cad6dc' : '#dce4e9';
      for (const pts of [[point(n, 0, -extent), point(n, 0, extent)], [point(-extent, 0, n), point(extent, 0, n)]]) {
        this.path(pts.map(p => this.project(p)), false); c.stroke();
      }
    }
    if (this.sun && this.sun.direction.y > .025) {
      const s = this.sun.direction, height = m.floors * m.floorHeight;
      const corners = [point(-m.width/2, 0, -m.depth/2), point(m.width/2, 0, -m.depth/2),
        point(m.width/2, 0, m.depth/2), point(-m.width/2, 0, m.depth/2)].map(p => this.localToWorld(p));
      const shadow = corners.concat(corners.map(p => point(p.x - height * s.x / s.y, .005, p.z - height * s.z / s.y)));
      this.polygon(hull(shadow), 'rgba(58,82,96,.09)');
    }
    c.restore();
  }

  facadeDefinition(key) {
    const { width: w, depth: d } = this.model;
    if (key === 'N') return { key, width: w, normal: point(0, 0, 1), at: (u, y, out = 0) => point(u, y, d / 2 + out) };
    if (key === 'S') return { key, width: w, normal: point(0, 0, -1), at: (u, y, out = 0) => point(u, y, -d / 2 - out) };
    if (key === 'E') return { key, width: d, normal: point(1, 0, 0), at: (u, y, out = 0) => point(w / 2 + out, y, u) };
    return { key, width: d, normal: point(-1, 0, 0), at: (u, y, out = 0) => point(-w / 2 - out, y, u) };
  }

  facadeSolar(key) {
    const value = this.results?.facades?.[key]?.solar?.transmittedKWhM2Facade;
    return Number.isFinite(value) ? value : null;
  }

  glassColor(key, shaded = false) {
    if (this.overlay === 'solar') {
      const value = this.facadeSolar(key);
      if (value === null) return '#a9b9c1';
      const max = Math.max(.001, ...FACADES.map(k => this.facadeSolar(k) ?? 0));
      return blend('#a3ced4', '#d88443', value / max);
    }
    if (key === this.model.targetFacade) return shaded ? '#3c6972' : '#6b939a';
    return shaded ? '#526e7c' : '#7995a3';
  }

  drawBuilding() {
    const c = this.ctx, m = this.model, height = m.floors * m.floorHeight;
    const direction = this.viewDirection(), solids = [], details = [];
    const visible = [];
    const convert = pts => pts.map(p => this.localToWorld(p));
    const depth = pts => pts.reduce((sum, p) => sum + this.rawProject(p).depth, 0) / pts.length;
    for (const key of FACADES) {
      const f = this.facadeDefinition(key), normal = this.localToWorld(f.normal);
      if (this.mode !== 'plan' && dot(normal, direction) <= .001) continue;
      visible.push(f);
      const wall = convert([f.at(-f.width/2, 0), f.at(f.width/2, 0), f.at(f.width/2, height), f.at(-f.width/2, height)]);
      const selected = key === m.targetFacade;
      solids.push({ pts: wall, key, type: 'wall', depth: depth(wall), fill: selected ? '#e0edeb' : '#e9eeef' });
      const bays = Math.max(1, Math.ceil(f.width / 4.5)), bayWidth = f.width / bays;
      const ww = bayWidth * m.wwr[key] / .7;
      const overhang = m.overhang[key], fin = m.fin[key];
      const floors = this.mode === 'plan' ? [m.floors - 1] : Array.from({ length: m.floors }, (_, i) => i);
      for (const floor of floors) {
        const bottom = floor * m.floorHeight + .2 * m.floorHeight;
        const top = bottom + .7 * m.floorHeight;
        for (let bay = 0; bay < bays; bay++) {
          const mid = -f.width/2 + (bay + .5)*bayWidth, left = mid - ww/2, right = mid + ww/2;
          const pane = convert([f.at(left, bottom, .018), f.at(right, bottom, .018), f.at(right, top, .018), f.at(left, top, .018)]);
          details.push({ pts: pane, key, type: 'glass', depth: depth(pane), fill: this.glassColor(key) });
          if (overhang > .001) {
            const pts = convert([f.at(left, top), f.at(right, top), f.at(right, top, overhang), f.at(left, top, overhang)]);
            details.push({ pts, key, type: 'shade', depth: depth(pts), fill: selected ? '#9ab7b7' : '#adbfc7' });
          }
          if (fin > .001) for (const edge of [left, right]) {
            const pts = convert([f.at(edge, bottom), f.at(edge, top), f.at(edge, top, fin), f.at(edge, bottom, fin)]);
            details.push({ pts, key, type: 'fin', depth: depth(pts), fill: selected ? '#b3ccca' : '#c1cfd4' });
          }
        }
      }
    }
    const roof = convert([point(-m.width/2, height, -m.depth/2), point(m.width/2, height, -m.depth/2),
      point(m.width/2, height, m.depth/2), point(-m.width/2, height, m.depth/2)]);
    solids.push({ pts: roof, type: 'roof', depth: depth(roof), fill: '#f7f9f9' });
    solids.sort((a, b) => a.depth - b.depth);
    for (const face of solids) {
      const p = this.polygon(face.pts, face.fill, '#a6b6bd', 1.05);
      if (face.type === 'wall' && this.mode !== 'plan') this.hits.push({ polygon: p, facade: face.key });
    }
    if (this.mode !== 'plan') for (const f of visible) {
      c.strokeStyle = '#c6d2d6'; c.lineWidth = .7;
      for (let floor = 1; floor < m.floors; floor++) {
        this.path([this.projectLocal(f.at(-f.width/2, floor*m.floorHeight, .014)), this.projectLocal(f.at(f.width/2, floor*m.floorHeight, .014))], false);
        c.stroke();
      }
    }
    details.sort((a, b) => a.depth - b.depth);
    for (const detail of details) {
      const projected = detail.pts.map(p => this.project(p));
      if (detail.type === 'glass' && this.mode !== 'plan') {
        const top = Math.min(...projected.map(p => p.y)), bottom = Math.max(...projected.map(p => p.y));
        const grad = c.createLinearGradient(0, top, 0, bottom + .01);
        grad.addColorStop(0, detail.fill);
        grad.addColorStop(1, this.overlay === 'solar' ? detail.fill : this.glassColor(detail.key, true));
        this.path(projected); c.fillStyle = grad; c.fill();
        c.strokeStyle = '#56717c'; c.lineWidth = .65; c.stroke();
        // A neutral frame line belongs to the window representation only.
        if (this.scale > 5) {
          const p0 = projected[0], p1 = projected[1], p2 = projected[2], p3 = projected[3];
          c.beginPath(); c.moveTo((p0.x+p1.x)/2, (p0.y+p1.y)/2); c.lineTo((p2.x+p3.x)/2, (p2.y+p3.y)/2);
          c.strokeStyle = 'rgba(228,239,243,.32)'; c.lineWidth = .8; c.stroke();
        }
      } else {
        this.path(projected); c.fillStyle = detail.fill; c.fill();
        c.strokeStyle = detail.type === 'glass' ? '#5f8d9a' : '#819ba5';
        c.lineWidth = detail.type === 'glass' ? 2.6 : .7; c.stroke();
      }
    }
    for (const f of visible) {
      const selected = f.key === m.targetFacade;
      if (this.mode === 'plan') {
        const pts = convert([f.at(-f.width/2, 0, -.6), f.at(f.width/2, 0, -.6), f.at(f.width/2, 0, 1.8), f.at(-f.width/2, 0, 1.8)]);
        this.hits.push({ polygon: pts.map(p => this.project(p)), facade: f.key });
      }
      if (selected) {
        const topY = this.mode === 'plan' ? height : height + .04;
        const ps = [this.projectLocal(f.at(-f.width/2, topY, .04)), this.projectLocal(f.at(f.width/2, topY, .04))];
        this.path(ps, false); c.strokeStyle = '#168477'; c.lineWidth = 3; c.stroke();
      }
      const labelY = this.mode === 'plan' ? height : height / 2;
      const p = this.projectLocal(f.at(0, labelY, this.mode === 'plan' ? 3.3 : 1.6));
      const box = this.pill(NAMES[f.key], p.x, p.y, {
        align: 'center', bold: selected, fill: selected ? '#16796e' : 'rgba(255,255,255,.93)',
        color: selected ? '#fff' : '#57717b', stroke: selected ? null : '#d2dfe3',
      });
      this.hits.push({ polygon: [{ x: box.left, y: box.top }, { x: box.left + box.width, y: box.top },
        { x: box.left + box.width, y: box.top + box.height }, { x: box.left, y: box.top + box.height }], facade: f.key });
    }
    if (this.mode === 'plan') {
      const p = this.projectLocal(point(0, height, 0));
      this.pill(`${m.floors} 层 · ${rounded(m.width * m.depth)} m² / 层`, p.x, p.y, {
        align: 'center', size: this.width < 480 ? 13 : 14, fill: '#f7f9f9', color: '#617985',
      });
    }
  }

  drawDimension(a, b, label) {
    const c = this.ctx, p = this.projectLocal(a), q = this.projectLocal(b);
    const length = Math.hypot(q.x-p.x, q.y-p.y);
    if (length < 28) return;
    const px = -(q.y-p.y) / length * 4, py = (q.x-p.x) / length * 4;
    c.strokeStyle = '#91a5af'; c.lineWidth = .8;
    c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y);
    for (const v of [p, q]) { c.moveTo(v.x-px, v.y-py); c.lineTo(v.x+px, v.y+py); }
    c.stroke();
    const x = (p.x+q.x)/2, y = (p.y+q.y)/2;
    this.pill(label, x, y, { align: 'center', fill: 'rgba(237,242,245,.94)', color: '#718792', size: 12, height: 22 });
  }

  drawDimensions() {
    const m = this.model;
    const gap = this.mode === 'plan' ? 6.5 : 4;
    this.drawDimension(point(-m.width/2, 0, -m.depth/2-gap), point(m.width/2, 0, -m.depth/2-gap), `${rounded(m.width)} m`);
    this.drawDimension(point(m.width/2+gap, 0, -m.depth/2), point(m.width/2+gap, 0, m.depth/2), `${rounded(m.depth)} m`);
  }

  drawCompass() {
    const c = this.ctx;
    const x = this.width - 33, y = this.height - 36;
    const north = this.rawProject(point(0, 0, 1)), origin = this.rawProject(point(0, 0, 0));
    const len = Math.hypot(north.x-origin.x, north.y-origin.y) || 1;
    const dx = (north.x-origin.x)/len, dy = (north.y-origin.y)/len;
    c.beginPath(); c.arc(x, y, 22, 0, TAU); c.fillStyle = 'rgba(255,255,255,.9)'; c.fill();
    c.strokeStyle = '#d1dfe5'; c.lineWidth = 1; c.stroke();
    c.beginPath(); c.moveTo(x+dx*13, y+dy*13); c.lineTo(x-dx*5-dy*4, y-dy*5+dx*4);
    c.lineTo(x-dx*2, y-dy*2); c.lineTo(x-dx*5+dy*4, y-dy*5-dx*4); c.closePath();
    c.fillStyle = '#3d6571'; c.fill();
    c.font = '600 12px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#3d6571'; c.fillText('N', x, y - 32);
  }

  drawSun() {
    if (!this.sun) return;
    const c = this.ctx, altitude = this.sun.altitude;
    if (Number.isFinite(altitude)) {
      this.pill(altitude > 0 ? `太阳高度 ${altitude.toFixed(1)}°` : '太阳位于地平线下', this.width - 16, 25, {
        align: 'right', color: altitude > 0 ? '#926123' : '#6c7d86', fill: 'rgba(255,255,255,.9)',
      });
    }
    if (this.sun.direction.y <= .01 || this.mode === 'plan') return;
    const m = this.model, h = m.floors * m.floorHeight, s = this.sun.direction;
    const start = this.project(point(0, h*.67, 0));
    const raw = this.project(point(s.x*12, h*.67+s.y*12, s.z*12));
    let dx = raw.x-start.x, dy = raw.y-start.y;
    const length = Math.hypot(dx, dy);
    if (length < 1) return;
    const desired = Math.min(90, Math.max(42, length));
    dx = dx/length*desired; dy = dy/length*desired;
    let ex = start.x+dx, ey = start.y+dy;
    const factor = Math.min(1,
      dx > 0 ? (this.width-28-start.x)/dx : dx < 0 ? (28-start.x)/dx : 1,
      dy > 0 ? (this.height-40-start.y)/dy : dy < 0 ? (48-start.y)/dy : 1);
    if (factor < .25) return;
    ex = start.x+dx*factor; ey = start.y+dy*factor;
    c.save(); c.setLineDash([4, 5]); c.strokeStyle = 'rgba(188,137,58,.65)'; c.lineWidth = 1.3;
    c.beginPath(); c.moveTo(start.x, start.y); c.lineTo(ex, ey); c.stroke(); c.setLineDash([]);
    c.fillStyle = '#e3af58'; c.strokeStyle = '#bf8537'; c.lineWidth = .8;
    c.beginPath(); c.arc(ex, ey, 6, 0, TAU); c.fill(); c.stroke();
    for (let angle=0; angle<TAU; angle+=Math.PI/4) {
      c.beginPath(); c.moveTo(ex+Math.cos(angle)*9, ey+Math.sin(angle)*9);
      c.lineTo(ex+Math.cos(angle)*12, ey+Math.sin(angle)*12); c.stroke();
    }
    c.restore();
  }

  drawLegend() {
    const c = this.ctx;
    if (this.overlay !== 'solar') return;
    const vals = FACADES.map(k => this.facadeSolar(k)).filter(v => v !== null);
    if (!vals.length) {
      this.pill('运行分析后显示太阳得热', 16, 25, { color: '#637b86' });
      return;
    }
    const max = Math.max(0, ...vals), x = 18, y = 47, width = this.width < 450 ? 112 : 150;
    this.pill('设计日透射太阳能', 10, 24, { fill: 'rgba(237,242,245,.92)', color: '#536d79' });
    const grad = c.createLinearGradient(x, y, x+width, y);
    grad.addColorStop(0, '#a3ced4'); grad.addColorStop(1, '#d88443');
    this.roundedRect(x, y, width, 6, 3); c.fillStyle = grad; c.fill();
    c.fillStyle = '#6d818c'; c.font = '12px system-ui, sans-serif'; c.textBaseline = 'top';
    c.textAlign = 'left'; c.fillText('0', x, y+11);
    c.textAlign = 'right'; c.fillText(`${max.toFixed(2)} kWh/m²立面`, x+width, y+11);
  }

  render() {
    const c = this.ctx;
    if (!this.width || !this.height) return;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#edf2f5'; c.fillRect(0, 0, this.width, this.height);
    this.setProjection();
    this.hits = [];
    this.drawGround();
    this.drawBuilding();
    this.drawDimensions();
    this.drawSun();
    this.drawLegend();
    this.drawCompass();
    const instruction = this.mode === 'plan' ? '俯视轮廓 · 拖动平移 · 点击选择立面' : '拖动旋转 · 双指 / 滚轮缩放';
    this.pill(instruction, 12, this.height-23, { fill: 'rgba(255,255,255,.78)', color: '#758995', size: this.width < 440 ? 12 : 13, height: 25 });
  }

  eventPosition(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX-rect.left, y: e.clientY-rect.top };
  }

  pointerDown(e) {
    if (e.button !== 0 && e.pointerType !== 'touch') return;
    const p = this.eventPosition(e);
    this.pointers.set(e.pointerId, p);
    this.dragStart = p;
    this.dragged = false;
    this.pinchDistance = null;
    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* Released browser gesture. */ }
    this.canvas.style.cursor = 'grabbing';
    this.canvas.focus({ preventScroll: true });
  }

  pointerMove(e) {
    if (!this.pointers.has(e.pointerId)) {
      this.canvas.style.cursor = this.hitTest(this.eventPosition(e)) ? 'pointer' : 'grab';
      return;
    }
    const prior = this.pointers.get(e.pointerId), p = this.eventPosition(e);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size > 1) {
      const points = Array.from(this.pointers.values()), distance = Math.hypot(points[0].x-points[1].x, points[0].y-points[1].y);
      if (this.pinchDistance && distance > 5) this.zoom = clamp(this.zoom*distance/this.pinchDistance, .5, 3.2);
      this.pinchDistance = distance;
      this.dragged = true;
      this.requestRender();
      return;
    }
    const dx = p.x-prior.x, dy = p.y-prior.y;
    if (Math.hypot(p.x-this.dragStart.x, p.y-this.dragStart.y) > 5) this.dragged = true;
    if (this.dragged) {
      if (this.mode === 'plan') { this.pan.x += dx; this.pan.y += dy; }
      else { this.azimuth -= dx*.008; this.elevation = clamp(this.elevation+dy*.006, .18, 1.22); }
      this.requestRender();
    }
  }

  pointerUp(e, cancelled = false) {
    if (!this.pointers.has(e.pointerId)) return;
    const wasMulti = this.pointers.size > 1;
    this.pointers.delete(e.pointerId);
    try { this.canvas.releasePointerCapture(e.pointerId); } catch (_) { /* No retained capture. */ }
    this.canvas.style.cursor = 'grab';
    if (!cancelled && !this.dragged && !wasMulti) {
      const facade = this.hitTest(this.eventPosition(e));
      if (facade) {
        this.model.targetFacade = facade;
        this.onSelectFacade?.(facade);
        this.requestRender();
      }
    }
    if (this.pointers.size === 1) {
      this.dragStart = Array.from(this.pointers.values())[0];
      this.dragged = true;
    }
    this.pinchDistance = null;
  }

  hitTest(p) {
    for (let i = this.hits.length-1; i >= 0; i--) if (insidePolygon(p, this.hits[i].polygon)) return this.hits[i].facade;
    return null;
  }

  keyDown(e) {
    const key = e.key;
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','0'].includes(key)) return;
    e.preventDefault();
    if (key === '+' || key === '=') this.zoomBy(1.12);
    else if (key === '-') this.zoomBy(1/1.12);
    else if (key === '0') this.resetView();
    else {
      if (this.mode === 'plan') {
        if (key === 'ArrowLeft') this.pan.x -= 12;
        if (key === 'ArrowRight') this.pan.x += 12;
        if (key === 'ArrowUp') this.pan.y -= 12;
        if (key === 'ArrowDown') this.pan.y += 12;
      } else {
        if (key === 'ArrowLeft') this.azimuth -= .12;
        if (key === 'ArrowRight') this.azimuth += .12;
        if (key === 'ArrowUp') this.elevation = clamp(this.elevation+.08, .18, 1.22);
        if (key === 'ArrowDown') this.elevation = clamp(this.elevation-.08, .18, 1.22);
      }
      this.requestRender();
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.resizeObserver?.disconnect();
    for (const [type, fn, options] of this.listeners) this.canvas.removeEventListener(type, fn, options);
    this.pointers.clear();
  }
}
