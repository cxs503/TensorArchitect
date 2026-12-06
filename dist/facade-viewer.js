/**
 * TensorArchitect v0.2 scene viewer. Rendering only: all physical surfaces come
 * from the canonical scene module; colour values come from completed results.
 */
import { sceneSurfaces, toWorld, sceneKey } from './core/facade-scene.js';
import { normalizeAppearance } from './core/design-agent.js';

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mean = a => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
const number = x => Number.isFinite(x) ? Number(x.toFixed(2)).toString() : '—';

function contains(p, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > p.y) !== (b.y > p.y) &&
        p.x < (b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x) inside = !inside;
  }
  return inside;
}

function segmentDistance(p, a, b) {
  const dx = b.x-a.x, dy = b.y-a.y;
  const t = clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy || 1), 0, 1);
  return Math.hypot(p.x-a.x-t*dx, p.y-a.y-t*dy);
}

function convexHull(points) {
  const sorted = points.slice().sort((a, b) => a.x-b.x || a.y-b.y);
  if (sorted.length < 3) return sorted;
  const cross = (o, a, b) => (a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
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

function heatColour(value, max) {
  const stops = [[.0, [125, 183, 194]], [.5, [222, 218, 159]], [1, [207, 126, 64]]];
  const t = clamp(value / (max || 1), 0, 1);
  const a = t < .5 ? stops[0] : stops[1], b = t < .5 ? stops[1] : stops[2];
  const u = (t-a[0])/(b[0]-a[0]);
  return `rgb(${a[1].map((n, i) => Math.round(n+(b[1][i]-n)*u)).join(',')})`;
}

/** Shared-geometry elevation / 3D viewer with stable object selection. */
export class FacadeViewer {
  constructor(canvas, { onSelectWindow, onSelectObstacle } = {}) {
    if (!canvas?.getContext) throw new TypeError('FacadeViewer 需要 Canvas 元素');
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    if (!this.ctx) throw new Error('浏览器不支持 Canvas 2D');
    this.onSelectWindow = onSelectWindow;
    this.onSelectObstacle = onSelectObstacle;
    this.mode = 'elevation';
    this.overlay = false;
    this.appearance = normalizeAppearance();
    this.presentation = false;
    this.scene = null;
    this.surfaces = [];
    this.result = null;
    this.resultWindows = new Map();
    this.windowGrid = new Map();
    this.selectedId = null;
    this.zoom = 1;
    this.yaw = -27 * RAD;
    this.elevation = 22 * RAD;
    this.pan = { x: 0, y: 0 };
    this.pointers = new Map();
    this.hits = [];
    this.listeners = [];
    this.frame = 0;
    this.destroyed = false;
    this.canvas.style.touchAction = 'none';
    this.canvas.style.cursor = 'grab';
    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
    if (!canvas.hasAttribute('aria-label')) canvas.setAttribute('aria-label',
      '建筑立面场景。点击选择窗或邻楼。拖动移动或旋转，双指及滚轮缩放，方向键调整视图，加减键缩放，零键复位，左右方括号选择窗。');
    this.listen('pointerdown', e => this.pointerDown(e));
    this.listen('pointermove', e => this.pointerMove(e));
    this.listen('pointerup', e => this.pointerUp(e));
    this.listen('pointercancel', e => this.pointerUp(e, true));
    this.listen('lostpointercapture', e => this.pointers.delete(e.pointerId));
    this.listen('wheel', e => {
      e.preventDefault();
      this.zoom = clamp(this.zoom * Math.exp(-e.deltaY * .0012), .45, 5);
      this.requestRender();
    }, { passive: false });
    this.listen('keydown', e => this.keyDown(e));
    this.resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.resize());
    this.resizeObserver?.observe(canvas);
    this.resize();
  }

  listen(type, fn, options) {
    this.canvas.addEventListener(type, fn, options);
    this.listeners.push([type, fn, options]);
  }

  setScene(scene) {
    this.scene = scene;
    this.sceneError = null;
    try {
      this.surfaces = scene ? sceneSurfaces(scene) : [];
      this.currentKey = scene ? sceneKey(scene) : null;
    } catch (error) {
      this.surfaces = [];
      this.currentKey = null;
      this.sceneError = error.message;
    }
    if (this.result && this.result.sceneKey !== this.currentKey) this.clearResult();
    if (this.selectedId && !scene?.windows?.some(w => w.id === this.selectedId) &&
        !scene?.obstacles?.some(o => o.id === this.selectedId)) this.selectedId = null;
    this.requestRender();
  }

  clearResult() {
    this.result = null;
    this.resultWindows.clear();
    this.windowGrid.clear();
    this.heatMax = 0;
  }

  setResult(result) {
    this.clearResult();
    if (result && this.scene && result.sceneKey === this.currentKey) {
      this.result = result;
      this.resultWindows = new Map(result.windows.map(w => [w.id, w]));
      const values = [];
      for (const w of this.scene.windows) {
        const entry = this.resultWindows.get(w.id);
        if (!entry) continue;
        if (Number.isFinite(entry.incidentKWhM2)) values.push(entry.incidentKWhM2);
        const grid = Array.isArray(entry.grid) ? entry.grid.filter(p =>
          Number.isFinite(p.u) && Number.isFinite(p.v) && Number.isFinite(p.value) &&
          p.u >= w.u && p.u <= w.u+w.width && p.v >= w.v && p.v <= w.v+w.height) : [];
        if (!grid.length || grid.length > 900) continue;
        const us = [...new Set(grid.map(p => p.u))].sort((a, b) => a-b);
        const vs = [...new Set(grid.map(p => p.v))].sort((a, b) => a-b);
        const uIndex = new Map(us.map((v, i) => [v, i])), vIndex = new Map(vs.map((v, i) => [v, i]));
        const cells = grid.map(p => {
          const i = uIndex.get(p.u), j = vIndex.get(p.v);
          const left = i === 0 ? w.u : (us[i-1]+p.u)/2;
          const right = i === us.length-1 ? w.u+w.width : (us[i+1]+p.u)/2;
          const bottom = j === 0 ? w.v : (vs[j-1]+p.v)/2;
          const top = j === vs.length-1 ? w.v+w.height : (vs[j+1]+p.v)/2;
          values.push(p.value);
          return { value: p.value, points: [[left,bottom], [right,bottom], [right,top], [left,top]]
            .map(([u,v]) => toWorld(this.scene, u, v, .001)) };
        });
        this.windowGrid.set(w.id, cells);
      }
      this.heatMax = Math.max(.001, ...values);
    }
    this.requestRender();
  }

  setSelected(id) {
    this.selectedId = id ?? null;
    this.requestRender();
  }

  setMode(mode) {
    const next = mode === '3d' ? '3d' : 'elevation';
    if (next !== this.mode) {
      this.mode = next;
      this.zoom = 1;
      this.pan = { x: 0, y: 0 };
    }
    this.requestRender();
  }

  setOverlay(enabled) { this.overlay = Boolean(enabled); this.requestRender(); }

  /** Colours and surface markings express material intent; they add no occluders. */
  setAppearance(appearance) { this.appearance = normalizeAppearance(appearance); this.requestRender(); }

  setPresentation(enabled) { this.presentation = Boolean(enabled); this.requestRender(); }

  resetView() {
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.yaw = -27 * RAD;
    this.elevation = 22 * RAD;
    this.requestRender();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, rect.width || this.canvas.clientWidth || 640);
    this.height = Math.max(1, rect.height || this.canvas.clientHeight || 440);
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

  local(p) {
    const f = this.scene.facade, a = f.azimuth * RAD;
    const x = p.x-f.origin.x, y = p.y-f.origin.y, z = p.z-f.origin.z;
    return { u: -Math.cos(a)*x+Math.sin(a)*z, v: y, n: Math.sin(a)*x+Math.cos(a)*z };
  }

  raw(p) {
    const { u, v, n } = this.local(p);
    if (this.mode === 'elevation') return { x: u, y: -v, depth: n };
    const horizontal = u*Math.sin(this.yaw)+n*Math.cos(this.yaw);
    return { x: u*Math.cos(this.yaw)-n*Math.sin(this.yaw),
      y: -v*Math.cos(this.elevation)+horizontal*Math.sin(this.elevation),
      depth: horizontal*Math.cos(this.elevation)+v*Math.sin(this.elevation) };
  }

  project(p) {
    const q = this.raw(p);
    return { x: this.offsetX+q.x*this.scale, y: this.offsetY+q.y*this.scale, depth: q.depth };
  }

  at(u, v, n = 0) { return this.project(toWorld(this.scene, u, v, n)); }

  projection() {
    const f = this.scene.facade;
    const points = this.surfaces.flatMap(s => s.points);
    points.push(toWorld(this.scene, 0, 0), toWorld(this.scene, f.width, f.height));
    const raw = points.map(p => this.raw(p));
    const xs = raw.map(p => p.x), ys = raw.map(p => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const padX = this.width < 480 ? 76 : 126, padY = this.height < 360 ? 88 : 126;
    this.scale = Math.max(.25, Math.min((this.width-padX)/Math.max(1, maxX-minX),
      (this.height-padY)/Math.max(1, maxY-minY))) * this.zoom;
    this.offsetX = this.width/2-(minX+maxX)*this.scale/2+this.pan.x;
    this.offsetY = this.height*.50-(minY+maxY)*this.scale/2+this.pan.y;
  }

  path(points, close = true) {
    const c = this.ctx;
    c.beginPath();
    points.forEach((p, i) => i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y));
    if (close) c.closePath();
  }

  worldPolygon(points, fill, stroke, lineWidth = 1) {
    const p = points.map(v => this.project(v));
    this.path(p);
    if (fill) { this.ctx.fillStyle = fill; this.ctx.fill(); }
    if (stroke) { this.ctx.strokeStyle = stroke; this.ctx.lineWidth = lineWidth; this.ctx.stroke(); }
    return p;
  }

  rect(x, y, width, height, radius = 5) {
    const c = this.ctx;
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, width, height, radius);
    else c.rect(x, y, width, height);
  }

  pill(text, x, y, { align = 'center', colour = '#496674', fill = 'rgba(255,255,255,.93)',
    border = null, size = 13, bold = false, height = 26 } = {}) {
    const c = this.ctx;
    c.font = `${bold ? 600 : 500} ${size}px system-ui, sans-serif`;
    const width = c.measureText(text).width+16;
    const left = align === 'left' ? x : align === 'right' ? x-width : x-width/2;
    this.rect(left, y-height/2, width, height, 5);
    c.fillStyle = fill; c.fill();
    if (border) { c.strokeStyle = border; c.lineWidth = 1; c.stroke(); }
    c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillStyle = colour;
    c.fillText(text, left+8, y+.5);
    return [{ x:left, y:y-height/2 }, { x:left+width, y:y-height/2 },
      { x:left+width, y:y+height/2 }, { x:left, y:y+height/2 }];
  }

  drawGrid() {
    const c = this.ctx, f = this.scene.facade;
    c.save();
    c.lineWidth = .7;
    const step = this.scale < 18 ? 2 : 1;
    const minU = Math.floor(Math.min(-2, ...this.scene.obstacles.map(o => o.u-1)));
    const maxU = Math.ceil(Math.max(f.width+2, ...this.scene.obstacles.map(o => o.u+o.width+1)));
    const maxV = Math.ceil(Math.max(f.height+2, ...this.scene.obstacles.map(o => o.v+o.height+1)));
    if (this.mode === 'elevation') {
      for (let u = minU; u <= maxU; u += step) {
        this.path([this.at(u, -1), this.at(u, maxV)], false);
        c.strokeStyle = u === 0 ? '#ccd9df' : '#e0e8ec'; c.stroke();
      }
      for (let v = 0; v <= maxV; v += step) {
        this.path([this.at(minU, v), this.at(maxU, v)], false);
        c.strokeStyle = v === 0 ? '#afc2cb' : '#e0e8ec'; c.stroke();
      }
    } else {
      const maxN = Math.ceil(Math.max(6, ...this.scene.obstacles.map(o => o.n+o.depth+2)));
      for (let u=minU; u<=maxU; u+=step) {
        this.path([this.at(u, 0, -1), this.at(u, 0, maxN)], false);
        c.strokeStyle = '#d9e4e9'; c.stroke();
      }
      for (let n=0; n<=maxN; n+=step) {
        this.path([this.at(minU, 0, n), this.at(maxU, 0, n)], false);
        c.strokeStyle = n === 0 ? '#adc0ca' : '#d9e4e9'; c.stroke();
      }
    }
    c.restore();
  }

  obstacleVisible(surface) {
    const o = this.scene.obstacles.find(o => o.id === surface.ownerId);
    if (!o) return true;
    const pts = surface.points.map(p => this.local(p));
    const du = mean(pts.map(p => p.u))-(o.u+o.width/2);
    const dv = mean(pts.map(p => p.v))-(o.v+o.height/2);
    const dn = mean(pts.map(p => p.n))-(o.n+o.depth/2);
    return du*Math.sin(this.yaw)*Math.cos(this.elevation)+dv*Math.sin(this.elevation)+
      dn*Math.cos(this.yaw)*Math.cos(this.elevation) >= -.0001;
  }

  drawSurface(surface) {
    const c = this.ctx, selected = surface.ownerId === this.selectedId;
    const a = this.appearance;
    if (surface.kind === 'wall') {
      const polygon = this.worldPolygon(surface.points, a.wall, null);
      // Clip surface colour lines to canonical wall polygons, including real holes.
      if (a.pattern !== 'none') {
        c.save(); this.path(polygon); c.clip();
        c.strokeStyle = a.frame; c.globalAlpha = .13; c.lineWidth = .75;
        const f = this.scene.facade;
        if (a.pattern === 'horizontal' || a.pattern === 'grid') for (let v=.55;v<f.height;v+=.55) {
          this.path([this.at(0,v),this.at(f.width,v)],false);c.stroke();
        }
        if (a.pattern === 'vertical' || a.pattern === 'grid') for (let u=.6;u<f.width;u+=.6) {
          this.path([this.at(u,0),this.at(u,f.height)],false);c.stroke();
        }
        c.restore();
      }
      return;
    }
    if (surface.kind === 'glazing') {
      const value = this.resultWindows.get(surface.ownerId)?.incidentKWhM2;
      const color = this.overlay && Number.isFinite(value) ? heatColour(value, this.heatMax)
        : a.glazing;
      const frame = a.accentWindowIds.includes(surface.ownerId) ? a.accent : a.frame;
      const p = this.worldPolygon(surface.points, color, selected ? '#16796e' : frame, selected ? 2.4 : 2);
      if (this.overlay && this.result) {
        c.save(); this.path(p); c.clip();
        for (const cell of this.windowGrid.get(surface.ownerId) || []) this.worldPolygon(cell.points, heatColour(cell.value, this.heatMax), null);
        c.restore();
        this.path(p); c.strokeStyle = selected ? '#16796e' : '#607f8f'; c.lineWidth = selected ? 1.6 : 1.05; c.stroke();
      } else {
        // Glass hatching is a drawing convention, not an additional mullion.
        c.save(); this.path(p); c.clip();
        const minX = Math.min(...p.map(q => q.x)), maxX = Math.max(...p.map(q => q.x));
        const minY = Math.min(...p.map(q => q.y)), maxY = Math.max(...p.map(q => q.y));
        c.strokeStyle = 'rgba(255,255,255,.24)'; c.lineWidth = 1;
        for (let x=minX-(maxY-minY); x<maxX; x+=19) {
          c.beginPath(); c.moveTo(x,minY); c.lineTo(x+maxY-minY,maxY); c.stroke();
        }
        c.restore();
      }
      this.hits.push({ id: surface.ownerId, type: 'window', polygon: p });
      return;
    }
    if (surface.kind === 'obstacle') {
      if (this.mode === 'elevation' || !this.obstacleVisible(surface)) return;
      c.save(); c.globalAlpha = selected ? .68 : .42;
      const p = this.worldPolygon(surface.points, selected ? '#9faeb8' : '#c0cbd3', selected ? '#566c79' : '#899da9', selected ? 1.5 : 1);
      c.restore();
      this.hits.push({ id: surface.ownerId, type: 'obstacle', polygon: p });
      return;
    }
    if (['overhang','leftFin','rightFin'].includes(surface.kind)) {
      const shade = a.accentWindowIds.includes(surface.ownerId) ? a.accent : a.shade;
      const p = this.worldPolygon(surface.points, shade, selected ? '#397d75' : a.frame, selected ? 1.8 : 1.1);
      this.hits.push({ id: surface.ownerId, type: 'window', polygon: p, edge: this.mode === 'elevation' });
    }
  }

  facadeOutline() {
    const f = this.scene.facade;
    const ps = [[0,0], [f.width,0], [f.width,f.height], [0,f.height]].map(([u,v]) => toWorld(this.scene,u,v));
    this.worldPolygon(ps, null, '#526e7b', 1.4);
  }

  drawElevationContext() {
    if (this.mode !== 'elevation') return;
    const c = this.ctx;
    for (const o of this.scene.obstacles) {
      const points = this.surfaces.filter(s => s.kind === 'obstacle' && s.ownerId === o.id).flatMap(s => s.points).map(p => this.project(p));
      if (!points.length) continue;
      const polygon = convexHull(points), selected = this.selectedId === o.id;
      c.save(); this.path(polygon);
      c.fillStyle = selected ? 'rgba(84,111,129,.12)' : 'rgba(105,127,142,.06)'; c.fill();
      c.strokeStyle = selected ? '#526e80' : '#97aab6'; c.lineWidth = selected ? 1.8 : 1.1;
      c.setLineDash([6,4]); c.stroke(); c.setLineDash([]);
      c.restore();
      this.hits.push({ id:o.id, type:'obstacle', polygon, edge:true });
    }
  }

  drawLabels() {
    const c = this.ctx;
    for (const w of this.scene.windows) {
      const selected = w.id === this.selectedId;
      const center = this.at(w.u+w.width/2, w.v+w.height/2, .003);
      const pxWidth = Math.hypot(this.at(w.u+w.width,w.v).x-this.at(w.u,w.v).x,
        this.at(w.u+w.width,w.v).y-this.at(w.u,w.v).y);
      const pxHeight = w.height*this.scale*(this.mode === 'elevation' ? 1 : Math.cos(this.elevation));
      const id = w.locked ? `${w.id} · 已锁定` : w.id;
      const label = this.pill(id, center.x, center.y-(pxHeight > 72 ? 13 : 0), {
        bold:selected, fill:selected ? '#14796c' : 'rgba(255,255,255,.88)', colour:selected ? '#fff' : '#3d6170',
        size:13, height:25,
      });
      this.hits.push({ id:w.id, type:'window', polygon:label });
      if (pxWidth > 62 && pxHeight > 72) {
        c.font = '12px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillStyle = '#325868';
        c.fillText(`${number(w.width)} × ${number(w.height)} m`, center.x, center.y+12);
        const metric = this.resultWindows.get(w.id)?.incidentKWhM2;
        if (this.overlay && Number.isFinite(metric) && pxHeight > 92) {
          this.pill(`${metric.toFixed(2)} kWh/m²`, center.x, center.y+34,
            { size:12, height:21, fill:'rgba(255,255,255,.86)', colour:'#5d4c30' });
        }
      }
      if (selected) {
        const p = [[w.u,w.v], [w.u+w.width,w.v], [w.u+w.width,w.v+w.height], [w.u,w.v+w.height]].map(([u,v]) => this.at(u,v,.005));
        this.path(p); c.strokeStyle = '#0c8b78'; c.lineWidth = 2.5; c.stroke();
        for (const q of p) { c.fillStyle='#fff'; c.strokeStyle='#138473'; c.lineWidth=1.4; c.beginPath(); c.rect(q.x-3,q.y-3,6,6); c.fill(); c.stroke(); }
      }
    }
    for (const o of this.scene.obstacles) {
      const selected = o.id === this.selectedId;
      const p = this.at(o.u+o.width/2, o.v+o.height, this.mode==='3d' ? o.n+o.depth/2 : o.n);
      const label = this.mode === 'elevation' ? `${o.id} · 邻楼投影` : `${o.id} · ${o.name || '邻楼'}`;
      const box = this.pill(label, p.x, p.y-17, { colour:selected?'#fff':'#617884',
        fill:selected?'#526e80':'rgba(247,250,252,.96)', border:selected?null:'#b7c8d1', bold:selected });
      this.hits.push({ id:o.id, type:'obstacle', polygon:box });
      if (selected || this.scene.obstacles.length <= 3) {
        this.pill(`${number(o.width)} × ${number(o.height)} m · 距立面 ${number(o.n)} m`, p.x, p.y+12,
          { size:12, height:21, colour:'#758c99', fill:'rgba(239,245,248,.9)' });
      }
    }
  }

  dimension(a, b, label, offset = 0) {
    const c = this.ctx, p = this.project(a), q = this.project(b);
    const length = Math.hypot(q.x-p.x,q.y-p.y);
    if (length < 30) return;
    const nx = -(q.y-p.y)/length, ny = (q.x-p.x)/length;
    const p1 = {x:p.x+nx*offset,y:p.y+ny*offset}, q1={x:q.x+nx*offset,y:q.y+ny*offset};
    c.strokeStyle='#829aa8'; c.lineWidth=.85;
    c.beginPath(); c.moveTo(p1.x,p1.y); c.lineTo(q1.x,q1.y);
    for (const v of [p1,q1]) { c.moveTo(v.x-nx*4,v.y-ny*4); c.lineTo(v.x+nx*4,v.y+ny*4); }
    if (offset) { c.moveTo(p.x,p.y); c.lineTo(p1.x+nx*4,p1.y+ny*4); c.moveTo(q.x,q.y); c.lineTo(q1.x+nx*4,q1.y+ny*4); }
    c.stroke();
    this.pill(label,(p1.x+q1.x)/2,(p1.y+q1.y)/2,{size:12,height:21,colour:'#687f8c',fill:'#eef4f7'});
  }

  drawDimensions() {
    const s=this.scene,f=s.facade;
    this.dimension(toWorld(s,0,0),toWorld(s,f.width,0),`${number(f.width)} m`,30);
    this.dimension(toWorld(s,0,0),toWorld(s,0,f.height),`${number(f.height)} m`,-30);
    const selected=s.windows.find(w=>w.id===this.selectedId);
    if (selected && this.mode==='elevation' && selected.width*this.scale>90) {
      this.dimension(toWorld(s,selected.u,selected.v),toWorld(s,selected.u+selected.width,selected.v),`${number(selected.width)} m`,16);
    }
  }

  drawHeading() {
    const f=this.scene.facade;
    const az=((f.azimuth%360)+360)%360;
    const directions=['北','东北','东','东南','南','西南','西','西北'];
    const name=directions[Math.round(az/45)%8];
    this.pill(`${this.mode==='elevation'?'正立面':'三维场景'} · ${f.id}`,14,23,{align:'left',size:13,fill:'rgba(255,255,255,.9)',colour:'#56717f'});
    this.pill(`${name}向 ${number(az)}°`,this.width-14,23,{align:'right',size:13,fill:'rgba(255,255,255,.9)',colour:'#56717f'});
  }

  drawLegend() {
    if (!this.overlay) return;
    const c=this.ctx, x=17,y=this.height-38;
    if (!this.result) {
      this.pill('尚无当前场景结果',14,this.height-23,{align:'left',colour:'#718791',size:13});
      return;
    }
    const width=Math.min(145,this.width*.34);
    const gradient=c.createLinearGradient(x,y,x+width,y);
    gradient.addColorStop(0,heatColour(0,1));gradient.addColorStop(.5,heatColour(.5,1));gradient.addColorStop(1,heatColour(1,1));
    this.rect(x,y,width,6,3);c.fillStyle=gradient;c.fill();
    c.font='12px system-ui, sans-serif';c.fillStyle='#637c89';c.textBaseline='top';c.textAlign='left';c.fillText('0',x,y+10);
    c.textAlign='right';c.fillText(this.heatMax.toFixed(2),x+width,y+10);
    const title=this.width<430?'设计日入射能 · kWh/m²':'设计日窗面入射能 · kWh/m²玻璃';
    this.pill(title,x+width+12,y+4,{align:'left',size:12,height:24,fill:'rgba(238,244,247,.92)',colour:'#5d7683'});
  }

  render() {
    const c=this.ctx;
    c.setTransform(this.dpr,0,0,this.dpr,0,0);
    c.fillStyle=this.presentation?'#eeeee8':'#eef4f7';c.fillRect(0,0,this.width,this.height);
    this.hits=[];
    if (!this.scene || this.sceneError) {
      this.pill(this.sceneError || '请载入立面场景',this.width/2,this.height/2,{size:14,colour:'#607987'});
      return;
    }
    this.projection();
    if(!this.presentation)this.drawGrid();
    const surfaces=this.surfaces.slice().sort((a,b)=>
      mean(a.points.map(p=>this.raw(p).depth))-mean(b.points.map(p=>this.raw(p).depth)));
    if(this.mode==='elevation') {
      const order={wall:0,glazing:1,overhang:2,leftFin:2,rightFin:2,obstacle:3};
      surfaces.sort((a,b)=>(order[a.kind]??0)-(order[b.kind]??0));
    }
    for(const surface of surfaces)this.drawSurface(surface);
    this.facadeOutline();
    this.drawElevationContext();
    if(!this.presentation){this.drawLabels();this.drawDimensions();this.drawHeading();}
    this.drawLegend();
  }

  hitTest(p) {
    for(let i=this.hits.length-1;i>=0;i--){
      const hit=this.hits[i];
      if(hit.edge){
        for(let j=0;j<hit.polygon.length;j++)if(segmentDistance(p,hit.polygon[j],hit.polygon[(j+1)%hit.polygon.length])<7)return hit;
      }else if(contains(p,hit.polygon))return hit;
    }
    return null;
  }

  select(hit) {
    if(!hit)return;
    this.selectedId=hit.id;
    if(hit.type==='window')this.onSelectWindow?.(hit.id);
    else this.onSelectObstacle?.(hit.id);
    this.requestRender();
  }

  position(event) {
    const r=this.canvas.getBoundingClientRect();
    return{x:event.clientX-r.left,y:event.clientY-r.top};
  }

  pointerDown(e) {
    if(e.button!==0&&e.pointerType!=='touch')return;
    const p=this.position(e);this.pointers.set(e.pointerId,p);this.dragStart=p;this.dragged=false;this.pinchDistance=null;
    try{this.canvas.setPointerCapture(e.pointerId);}catch(_){/* Browser owns gesture. */}
    this.canvas.style.cursor='grabbing';this.canvas.focus({preventScroll:true});
  }

  pointerMove(e) {
    if(!this.pointers.has(e.pointerId)){this.canvas.style.cursor=this.hitTest(this.position(e))?'pointer':'grab';return;}
    const prev=this.pointers.get(e.pointerId),p=this.position(e);this.pointers.set(e.pointerId,p);
    if(this.pointers.size>1){
      const ps=Array.from(this.pointers.values()),distance=Math.hypot(ps[0].x-ps[1].x,ps[0].y-ps[1].y);
      if(this.pinchDistance&&distance>5)this.zoom=clamp(this.zoom*distance/this.pinchDistance,.45,5);
      this.pinchDistance=distance;this.dragged=true;this.requestRender();return;
    }
    if(Math.hypot(p.x-this.dragStart.x,p.y-this.dragStart.y)>5)this.dragged=true;
    if(!this.dragged)return;
    const dx=p.x-prev.x,dy=p.y-prev.y;
    if(this.mode==='elevation'||e.shiftKey){this.pan.x+=dx;this.pan.y+=dy;}
    else{this.yaw=clamp(this.yaw-dx*.007,-1.35,1.35);this.elevation=clamp(this.elevation+dy*.006,.08,1.20);}
    this.requestRender();
  }

  pointerUp(e,cancelled=false) {
    if(!this.pointers.has(e.pointerId))return;
    const multi=this.pointers.size>1;this.pointers.delete(e.pointerId);
    try{this.canvas.releasePointerCapture(e.pointerId);}catch(_){/* Capture ended already. */}
    if(!cancelled&&!this.dragged&&!multi)this.select(this.hitTest(this.position(e)));
    if(this.pointers.size===1){this.dragStart=Array.from(this.pointers.values())[0];this.dragged=true;}
    this.pinchDistance=null;this.canvas.style.cursor='grab';
  }

  keyDown(e) {
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','0','[',']'].includes(e.key))return;
    e.preventDefault();const key=e.key;
    if(key==='0'){this.resetView();return;}
    if(key==='+'||key==='=')this.zoom=clamp(this.zoom*1.15,.45,5);
    else if(key==='-')this.zoom=clamp(this.zoom/1.15,.45,5);
    else if((key==='['||key===']')&&this.scene?.windows.length){
      const windows=this.scene.windows;let i=windows.findIndex(w=>w.id===this.selectedId);
      i=(i+(key===']'?1:-1)+windows.length)%windows.length;
      this.select({id:windows[i].id,type:'window'});return;
    }else if(this.mode==='elevation'||e.shiftKey){
      if(key==='ArrowLeft')this.pan.x-=14;if(key==='ArrowRight')this.pan.x+=14;
      if(key==='ArrowUp')this.pan.y-=14;if(key==='ArrowDown')this.pan.y+=14;
    }else{
      if(key==='ArrowLeft')this.yaw=clamp(this.yaw-.1,-1.35,1.35);
      if(key==='ArrowRight')this.yaw=clamp(this.yaw+.1,-1.35,1.35);
      if(key==='ArrowUp')this.elevation=clamp(this.elevation+.08,.08,1.20);
      if(key==='ArrowDown')this.elevation=clamp(this.elevation-.08,.08,1.20);
    }
    this.requestRender();
  }

  destroy() {
    this.destroyed=true;
    if(this.frame)cancelAnimationFrame(this.frame);
    this.resizeObserver?.disconnect();
    for(const [type,fn,options]of this.listeners)this.canvas.removeEventListener(type,fn,options);
    this.pointers.clear();
  }
}
