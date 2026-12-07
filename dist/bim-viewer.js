/** BIM view state never mutates the model. All visible surfaces are supplied by
 * the same geometry descriptors used for quantities and collision checks. */
import {BuildingViewer, projectBuildingFaces, rasterizeBuildingFaces} from './building-viewer.js';
import {geometrySection} from './core/bim-geometry.js';
import {BimGpuRenderer} from './bim-gpu-renderer.js';

const RAD = Math.PI / 180;
export const BIM_DISCIPLINE_COLOURS = Object.freeze({
  architecture: '#d2d9c5', structure: '#aeb8a7', structural: '#aeb8a7',
  mechanical: '#c9a779', electrical: '#d8bd6c', plumbing: '#82b2ba',
  coordination: '#b3bea6', other: '#c5cbbd',
});

export function matchesBimFilters(object, {levelId = '', discipline = '', category = '', search = '', showSpaces = true} = {}) {
  if (!showSpaces && object.category === 'space') return false;
  if (levelId && object.levelId !== levelId) return false;
  if (discipline && object.discipline !== discipline) return false;
  if (category && object.category !== category) return false;
  const query = search.trim().toLocaleLowerCase();
  return !query || [object.id, object.name, object.category, object.description, object.classification?.code]
    .some(value => String(value || '').toLocaleLowerCase().includes(query));
}

/** Sutherland–Hodgman clipping of actual model polygons at a viewing plane. */
export function clipBimFace(points, {axis = 'z', position = Infinity} = {}) {
  const index = {x: 0, y: 1, z: 2}[axis];
  if (index === undefined || !Number.isFinite(position)) return points.map(value => [...value]);
  const clipped = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const aInside = a[index] <= position + 1e-9, bInside = b[index] <= position + 1e-9;
    if (aInside) clipped.push([...a]);
    if (aInside !== bInside) {
      const t = (position - a[index]) / (b[index] - a[index]);
      clipped.push(a.map((value, j) => j === index ? position : value + (b[j] - value) * t));
    }
  }
  return clipped;
}

/** A convex cell intersects a plane in a convex polygon. Capping each actual
 * nonoverlapping cell preserves extrusion holes and hollow service sections. */
export function bimSectionCaps(object, {axis = 'z', position} = {}) {
  const coordinate = {x:0,y:1,z:2}[axis], other = [0,1,2].filter(value => value !== coordinate);
  if (coordinate === undefined || !Number.isFinite(position)) return [];
  const caps = [];
  for (const part of object.parts || []) {
    const distances = part.vertices.map(point => point[coordinate] - position);
    if (Math.min(...distances) >= -1e-9 || Math.max(...distances) <= 1e-9) continue;
    const points = new Map();
    const add = point => points.set(point.map(value => Math.round(value * 1e8)).join(','), point);
    for (const face of part.faces) for (let i = 0; i < face.length; i++) {
      const a = part.vertices[face[i]], b = part.vertices[face[(i + 1) % face.length]];
      const da = a[coordinate] - position, db = b[coordinate] - position;
      if (Math.abs(da) < 1e-9) add([...a]);
      if ((da < -1e-9 && db > 1e-9) || (da > 1e-9 && db < -1e-9)) {
        const t = da / (da - db);
        add(a.map((value, j) => j === coordinate ? position : value + (b[j] - value) * t));
      }
    }
    const ring = [...points.values()];
    if (ring.length < 3) continue;
    const centre = other.map(index => ring.reduce((sum, point) => sum + point[index], 0) / ring.length);
    ring.sort((a,b) => Math.atan2(a[other[1]]-centre[1],a[other[0]]-centre[0]) - Math.atan2(b[other[1]]-centre[1],b[other[0]]-centre[0]));
    caps.push(ring);
  }
  return caps;
}

export function bimViewFaces(project, objects, {
  filters = {}, mode = '3d', levelId = '', section = {axis: 'z', position: 1.2},
  colourByDiscipline = true, showSpaces = true, ground = true,
} = {}) {
  const level = project.levels.find(value => value.id === levelId) || project.levels[0];
  const effective = {...filters, showSpaces};
  if (mode === 'plan' && !effective.levelId) effective.levelId = level?.id || '';
  const plane = mode === 'section' ? section : mode === 'plan' ? {axis: 'z', position: (level?.elevation || 0) + 1.2} : null;
  const selectedObjects = objects.filter(object => {
    if (mode !== 'plan') return matchesBimFilters(object,effective);
    if (!matchesBimFilters(object,{...effective,levelId:''})) return false;
    if (object.levelId === level?.id) return true;
    // A riser owned by a lower storey is still present at this floor's cut.
    return object.category !== 'space' && object.buildingId === level?.buildingId && object.bounds &&
      object.bounds.min[2] <= plane.position + 1e-9 && object.bounds.max[2] >= plane.position - 1e-9;
  });
  const faces = [];
  if (ground && mode !== 'plan') {
    faces.push({id: project.site.id, kind: 'site', meshKind: 'site',
      points: [[0, 0, -.08], [project.site.width, 0, -.08], [project.site.width, project.site.depth, -.08], [0, project.site.depth, -.08]],
      fill: '#e9ede3', tone: 1, alpha: 1});
  }
  for (const object of selectedObjects) {
    for (const source of object.faces || []) {
      const points = plane ? clipBimFace(source.points, plane) : source.points.map(value => [...value]);
      if (points.length < 3) continue;
      const fill = colourByDiscipline && object.category !== 'space' ? BIM_DISCIPLINE_COLOURS[object.discipline] || source.fill : source.fill;
      const horizontal = points.every(value => Math.abs(value[2] - points[0][2]) < 1e-8);
      const xPlane = points.every(value => Math.abs(value[0] - points[0][0]) < 1e-8);
      faces.push({...source, points, fill: fill || '#c5cbbd', id: object.id, kind: 'bim',
        category: object.category, levelId: object.levelId, discipline: object.discipline,
        tone: source.tone === undefined || source.tone === 1 ? horizontal ? 1 : xPlane ? .86 : .93 : source.tone});
    }
    if (plane) for (const points of bimSectionCaps(object, plane)) {
      const fill = colourByDiscipline ? BIM_DISCIPLINE_COLOURS[object.discipline] : object.faces?.[0]?.fill;
      faces.push({points, fill: fill || '#c5cbbd', id:object.id, kind:'bim', meshKind:'section-cap',
        category:object.category,levelId:object.levelId,discipline:object.discipline,tone:1,alpha:1});
    }
  }
  return {faces, objects: selectedObjects, plane};
}

export class BimViewer extends BuildingViewer {
  constructor(canvas, options = {}) {
    super(canvas, options);
    this.mode = '3d';
    this.objects = [];
    this.filters = {};
    this.section = {axis: 'z', position: 1.2};
    this.colourByDiscipline = true;
    this.showSpaces = true;
    this.rendererPreference = options.renderer === 'cpu' ? 'cpu' : 'auto';
    this.viewCache = null;
    this.gpuRenderer = null;
    this.gpuError = null;
    this.activeRenderer = 'cpu';
    this.geometryBuilds = 0;
    this.onVisibleCount = options.onVisibleCount || (() => {});
    // Keep parent navigation; both renderers select the nearest actual surface
    // in every mode rather than an overlapping bounding rectangle.
    const parentPointerUp = this.handlers.find(value => value[0] === 'pointerup');
    if (parentPointerUp) {
      canvas.removeEventListener(...parentPointerUp);
      this.handlers.splice(this.handlers.indexOf(parentPointerUp), 1);
    }
    const pointerUp = event => {
      if (!this.drag || this.drag.id !== event.pointerId) return;
      const moved = this.drag.moved;
      this.drag = null;
      if (!moved) {
        const rect = canvas.getBoundingClientRect();
        const hit = this.pick3D({x: event.clientX - rect.left, y: event.clientY - rect.top});
        if (hit) this.onSelect('bim', hit.id);
      }
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      if (moved) this.draw();
    };
    canvas.addEventListener('pointerup', pointerUp);
    this.handlers.push(['pointerup', pointerUp]);
  }

  setProject(project, {objects = [], levelId = '', selection = null, filters = {}} = {}) {
    this.project = project;
    this.objects = objects;
    this.levelId = levelId || filters.levelId || project.levels[0]?.id;
    this.selection = selection ? {kind: 'bim', id: typeof selection === 'string' ? selection : selection.id} : null;
    this.filters = {...filters};
    this.draw();
  }

  setOptions(options = {}) {
    for (const key of ['colourByDiscipline', 'showSpaces']) if (key in options) this[key] = Boolean(options[key]);
    if (options.section) this.section = {...options.section};
    if (options.filters) this.filters = {...options.filters};
    this.draw();
  }

  setMode(mode) {
    if (!['3d', 'plan', 'section'].includes(mode)) throw new Error('不支持的 BIM 视图。');
    this.mode = mode;
    this.zoom = 1;
    this.pan = {x: 0, y: 0};
    this.draw();
    this.onViewChange(mode);
  }

  paint() {
    if (!this.project || !this.objects) return;
    const ctx = this.ctx;
    ctx.fillStyle = '#f6f7f4';
    ctx.fillRect(0, 0, this.width, this.height);
    try { this.paintModel(); }
    catch (error) { this.text('模型视图暂不可用：' + error.message, 16, 30, {colour: '#9e4239', size: 11}); }
  }

  paintModel() {
    const pixelScale = this.drag?.moved ? .8 : Math.min(globalThis.devicePixelRatio || 1, 1.5);
    const width = Math.max(1, Math.ceil(this.width * pixelScale)), height = Math.max(1, Math.ceil(this.height * pixelScale));
    const key = JSON.stringify({filters:this.filters,mode:this.mode,levelId:this.levelId,section:this.section,
      colourByDiscipline:this.colourByDiscipline,showSpaces:this.showSpaces,revision:this.project.revision});
    if (!this.viewCache || this.viewCache.key !== key || this.viewCache.project !== this.project || this.viewCache.objects !== this.objects) {
      const view = bimViewFaces(this.project, this.objects, {filters:this.filters,mode:this.mode,levelId:this.levelId,
        section:this.section,colourByDiscipline:this.colourByDiscipline,showSpaces:this.showSpaces});
      const sections = view.plane ? geometrySection(view.objects.filter(object => object.parts?.length), view.plane) : [];
      this.viewCache = {key,project:this.project,objects:this.objects,view,sections,gpuUploaded:false};
      this.geometryBuilds++;
      this.onVisibleCount(new Set(view.faces.filter(face => face.kind !== 'site').map(face => face.id)).size);
    }
    const {view,sections} = this.viewCache;
    if (!view.faces.length) {
      this.rasterFrame = null;
      this.activeRenderer = 'empty';
      this.canvas.dataset.renderer = 'empty';
      this.text('当前筛选没有可见模型', this.width / 2, this.height / 2, {align: 'center', size: 12});
      return;
    }
    const camera = {width, height,
      yaw: this.mode === 'plan' ? 0 : this.yaw, pitch: this.mode === 'plan' ? Math.PI / 2 : this.pitch,
      zoom: this.zoom, pan: this.pan, pixelScale, selection: this.selection};
    let projection;
    if (this.rendererPreference !== 'cpu' && !this.gpuError) {
      try {
        this.gpuRenderer ||= new BimGpuRenderer({onContextLost:() => this.draw()});
        if (!this.viewCache.gpuUploaded) {
          this.gpuRenderer.setFaces(view.faces);
          this.viewCache.gpuUploaded = true;
        }
        const frame = this.gpuRenderer.render(camera);
        this.ctx.drawImage(frame.canvas, 0, 0, this.width, this.height);
        this.rasterFrame = null;
        projection = frame;
        this.activeRenderer = 'webgl';
      } catch (error) {
        this.gpuError = error.message;
        this.gpuRenderer?.destroy();
        this.gpuRenderer = null;
      }
    }
    if (!projection) {
      projection = projectBuildingFaces(view.faces, this.project.site, camera);
      const raster = rasterizeBuildingFaces(projection.faces, width, height, {selection: this.selection, pixelScale});
      if (!this.rasterCanvas) {
        this.rasterCanvas = document.createElement('canvas');
        this.rasterContext = this.rasterCanvas.getContext('2d');
      }
      if (this.rasterCanvas.width !== width || this.rasterCanvas.height !== height) {
        this.rasterCanvas.width = width; this.rasterCanvas.height = height;
      }
      this.rasterContext.putImageData(new ImageData(raster.data, width, height), 0, 0);
      this.ctx.drawImage(this.rasterCanvas, 0, 0, this.width, this.height);
      this.rasterFrame = {width, height, owners: raster.owners, faces: projection.faces};
      this.activeRenderer = 'cpu';
    }
    this.canvas.dataset.renderer = this.activeRenderer;
    this.lastProjection = projection;
    this.lastPixelScale = pixelScale;
    if (view.plane) {
      for (const section of sections) for (const segment of section.segments) {
        const a = projection.projectPoint(segment[0]), b = projection.projectPoint(segment[1]);
        this.line({x: a.x / pixelScale, y: a.y / pixelScale}, {x: b.x / pixelScale, y: b.y / pixelScale},
          {colour: section.id === this.selection?.id ? '#137957' : '#4b6e40', width: section.id === this.selection?.id ? 2 : 1});
      }
    }
    const modeName = this.mode === '3d' ? '协调模型' : this.mode === 'plan' ? (this.project.levels.find(value => value.id === this.levelId)?.name || '楼层') + ' · 切高 1.20 m' : `${this.section.axis.toUpperCase()} = ${this.section.position.toFixed(2)} m`;
    this.text(modeName, 16, 24, {size: 10, colour: '#73836c', weight: 500});
    this.drawNorth();
  }

  pick3D(point) {
    if (this.activeRenderer === 'empty') return null;
    if (this.activeRenderer === 'webgl' && this.gpuRenderer) {
      try { return this.gpuRenderer.pick(point, this.width, this.height); }
      catch (error) {
        this.gpuError = error.message;
        this.gpuRenderer.destroy();
        this.gpuRenderer = null;
        this.draw();
        return null;
      }
    }
    return super.pick3D(point);
  }

  getRenderDiagnostics() {
    return {...(this.gpuRenderer?.diagnostics() || {}), backend:this.activeRenderer, geometryBuilds:this.geometryBuilds,
      fallbackReason:this.gpuError, requestedRenderer:this.rendererPreference};
  }

  destroy() {
    this.gpuRenderer?.destroy();
    this.gpuRenderer = null;
    this.viewCache = null;
    super.destroy();
  }

  drawNorth() {
    const yaw = this.mode === 'plan' ? 0 : this.yaw;
    const a = (this.project.site.northDegrees || 0) * RAD - yaw;
    const x = this.width - 30, y = 35;
    this.line({x, y: y + 10}, {x: x + Math.sin(a) * 14, y: y - Math.cos(a) * 14}, {colour: '#6f8563', width: 1.4});
    this.text('N', x + Math.sin(a) * 20, y - Math.cos(a) * 20, {size: 9, align: 'center', colour: '#6f8563'});
  }
}
