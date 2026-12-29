import {polygonArea} from '../geometry.js';

// The supported half-turn model stores coordinates rounded to 5 decimal places (mm).
// Check the actual placed rectangle and extrusion vertices independently of its area.
const placementToleranceMM = 1e-5;
function samePointSet(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  const remaining = expected.slice();
  for (const p of actual) {
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) return false;
    const i = remaining.findIndex(q => q.every((x,j) => Math.abs(x-p[j]) <= placementToleranceMM));
    if (i < 0) return false;
    remaining.splice(i,1);
  }
  return remaining.length === 0;
}
// Verify the six rectangular boundary faces, not just the unordered corner set.
// Each outward-oriented quad must be covered by two distinct triangles sharing a
// diagonal. Vertex numbering, face order and the choice of diagonal may vary.
function validStoneBoundary(object, expected) {
  if (!Array.isArray(object.faces) || object.faces.length !== 12) return false;
  const corner = object.vertices.map(p=>expected.findIndex(q=>q.every((x,j)=>Math.abs(x-p[j])<=placementToleranceMM)));
  if (new Set(corner).size!==8 || corner.includes(-1)) return false;
  const sides = [
    {ids:[0,3,7,4],axis:0,sign:-1}, {ids:[1,2,6,5],axis:0,sign:1},
    {ids:[0,1,5,4],axis:1,sign:-1}, {ids:[3,2,6,7],axis:1,sign:1},
    {ids:[0,1,2,3],axis:2,sign:-1}, {ids:[4,5,6,7],axis:2,sign:1},
  ].map(s=>({...s,triangles:[]}));
  for (const face of object.faces) {
    if (!Array.isArray(face) || face.length!==3 || new Set(face).size!==3 ||
        !face.every(i=>Number.isInteger(i)&&i>=0&&i<corner.length)) return false;
    const ids=face.map(i=>corner[i]);
    const side=sides.find(s=>ids.every(i=>s.ids.includes(i)));
    if (!side) return false;
    const [a,b,c]=ids.map(i=>expected[i]);
    const u=b.map((x,i)=>x-a[i]),v=c.map((x,i)=>x-a[i]);
    const j=(side.axis+1)%3,k=(side.axis+2)%3;
    if (!(side.sign*(u[j]*v[k]-u[k]*v[j])>0)) return false;
    side.triangles.push(ids);
  }
  return sides.every(({ids,triangles})=>{
    if (triangles.length!==2 || new Set(triangles.flat()).size!==4) return false;
    const common=triangles[0].filter(i=>triangles[1].includes(i));
    if (common.length!==2) return false;
    return Math.abs(ids.indexOf(common[0])-ids.indexOf(common[1]))===2;
  });
}
function expectedStonePlacement(v, id) {
  const h = v.totalRise / (v.riserCount1 + v.riserCount2);
  const run = (v.riserCount1 - 1) * v.treadDepth;
  let x, y, top, width, depth;
  if (id === 'landing-middle-stone') {
    x=0; y=run; top=v.riserCount1*h;
    width=2*v.flightWidth+v.centralWallThickness; depth=v.landingDepth;
  } else {
    const [,flight,step] = /^flight-([12])-tread-(\d+)$/.exec(id);
    const i = Number(step);
    x=flight==='1'?0:v.flightWidth+v.centralWallThickness;
    y=flight==='1'?(i-1)*v.treadDepth:run-i*v.treadDepth;
    top=(flight==='1'?i:v.riserCount1+i)*h;
    width=v.flightWidth; depth=v.treadDepth;
  }
  const z=top-v.stoneThickness;
  const ring=[[x,y,z],[x+width,y,z],[x+width,y+depth,z],[x,y+depth,z]];
  return {ring, vertices:[...ring,...ring.map(p=>[p[0],p[1],top])]};
}

/** Only the horizontal finish on the two modelled flights and middle landing is in scope. */
export function stairStoneTakeoff(project, model, settings, drawingFingerprint) {
  const need = (ok, message) => { if (!ok) throw new Error('石材计量来源不一致：' + message); };
  need(project.units === 'mm' && model.units === 'mm', '单位');
  need(project.review?.geometryFingerprint && model.review?.geometryFingerprint === project.review.geometryFingerprint &&
    model.metrics?.geometryFingerprint === project.review.geometryFingerprint &&
    model.review.parameterSnapshot === project.review.parameterSnapshot &&
    model.review.evidenceSnapshot === project.review.evidenceSnapshot, '模型版本');
  const values = Object.fromEntries(Object.entries(project.parameters).map(([key, p]) => [key, p.value]));
  need(Object.keys(model.parameters ?? {}).length === Object.keys(values).length &&
    Object.entries(values).every(([key, value]) => model.parameters[key]?.value === value), '参数');
  for (const index of [1, 2]) {
    const n = values['riserCount' + index];
    need(Number.isSafeInteger(n) && n >= 2 && n <= 48 && model.metrics['treadCount' + index] === n - 1, '踏步数量');
  }
  const totalArea = items => Number(items.reduce((sum,item) => sum + item.areaM2, 0).toFixed(12));
  const objectsById = new Map(model.objects.map(object => [object.id, object]));
  need(objectsById.size === model.objects.length, '对象ID重复');
  const flights = [1, 2].map(index => ({
    group: 'flight-' + index,
    label: index === 1 ? '第一跑踏面' : '第二跑踏面',
    kind: 'stone-tread',
    parameters: ['riserCount' + index, 'flightWidth', 'treadDepth'],
    expectedAreaM2: values.flightWidth * values.treadDepth / 1_000_000,
    ids: Array.from({length:values['riserCount' + index] - 1}, (_, i) => 'flight-' + index + '-tread-' + (i+1)),
  }));
  const zones = [...flights, {
    group:'middle-landing', label:'中间平台', kind:'stone-landing',
    parameters:['flightWidth', 'centralWallThickness', 'landingDepth'], ids:['landing-middle-stone'],
    expectedAreaM2: (2 * values.flightWidth + values.centralWallThickness) * values.landingDepth / 1_000_000,
  }];
  const scopedIds = new Set(zones.flatMap(zone => zone.ids));
  const excludedLandings = new Set(['landing-lower-stone', 'landing-upper-stone']);
  need(model.objects.every(o => o.kind !== 'stone-tread' && o.kind !== 'stone-landing' ||
    scopedIds.has(o.id) || (o.kind === 'stone-landing' && excludedLandings.has(o.id))), '未识别的石材对象');
  const groups = zones.map(zone => {
    const objects = zone.ids.map(id => {
      const object = objectsById.get(id);
      const solid = object?.solid;
      if (object?.kind !== zone.kind || solid?.type !== 'extrusion' || !Array.isArray(solid.vector) || solid.vector.length !== 3 ||
          !solid.vector.every(Number.isFinite) || solid.vector[0] !== 0 ||
          solid.vector[1] !== 0 || !(solid.vector[2] > 0) || !Array.isArray(solid.profile) || solid.profile.length < 3 ||
          !solid.profile.every(point => Array.isArray(point) && point.length === 3 &&
            point.every(Number.isFinite) && point[2] === solid.profile[0][2])) {
        throw new Error('石材水平面缺少可计量的模型轮廓：' + id);
      }
      const placement = expectedStonePlacement(values, id);
      need(Math.abs(solid.vector[2]-values.stoneThickness) <= placementToleranceMM &&
        samePointSet(solid.profile, placement.ring) && samePointSet(object.vertices, placement.vertices),
        '轮廓位置、标高、厚度或实体顶点与参数不符：' + id);
      need(validStoneBoundary(object, placement.vertices), '实体边界三角面缺失、重叠或方向错误：' + id);
      // Profiles and OBJ geometry are in millimetres. Convert once after measuring the actual footprint.
      const areaM2 = polygonArea(solid.profile) / 1_000_000;
      if (!(areaM2 > 0) || !Number.isFinite(areaM2)) throw new Error('石材水平面轮廓面积无效：' + id);
      need(Number.isFinite(zone.expectedAreaM2) && Math.abs(areaM2 - zone.expectedAreaM2) <= 1e-8, '轮廓面积与参数不符：' + id);
      return {id, areaM2};
    });
    const basis = Object.fromEntries(zone.parameters.map(key => [key, structuredClone(project.parameters[key])]));
    return {id:zone.group, label:zone.label, basis, objects, areaM2:totalArea(objects)};
  });
  const evidenceIds = new Set(groups.flatMap(group => Object.values(group.basis).flatMap(p => p.evidenceIds)));
  return {
    format:'tensorarchitect-stair-stone-takeoff', version:1, unit:'m2',
    projectId:project.id, projectNumber:settings.projectNumber, revision:settings.revision, issueDate:settings.issueDate,
    modelFingerprint:project.review.geometryFingerprint, drawingFingerprint, groups,
    totalAreaM2:totalArea(groups),
    evidence:project.evidence.filter(e => evidenceIds.has(e.id)).map(e => structuredClone(e)),
    scope:'按模型轮廓计两跑踏面及中间平台的水平石材面层。上下层平台、踢面、收边、切割损耗和价格另计。',
    engineeringApproved:false, constructionReady:false,
  };
}
