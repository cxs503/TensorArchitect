import {polygonArea} from '../geometry.js';

/** Only the horizontal finish on the two modelled flights and middle landing is in scope. */
export function stairStoneTakeoff(project, model, settings, drawingFingerprint) {
  const totalArea = items => Number(items.reduce((sum,item) => sum + item.areaM2, 0).toFixed(12));
  const objectsById = new Map(model.objects.map(object => [object.id, object]));
  const flights = [1, 2].map(index => ({
    group: 'flight-' + index,
    label: index === 1 ? '第一跑踏面' : '第二跑踏面',
    kind: 'stone-tread',
    parameters: ['riserCount' + index, 'flightWidth', 'treadDepth'],
    ids: Array.from({length:model.metrics['treadCount' + index]}, (_, i) => 'flight-' + index + '-tread-' + (i+1)),
  }));
  const zones = [...flights, {
    group:'middle-landing', label:'中间平台', kind:'stone-landing',
    parameters:['flightWidth', 'centralWallThickness', 'landingDepth'], ids:['landing-middle-stone'],
  }];
  const groups = zones.map(zone => {
    const objects = zone.ids.map(id => {
      const object = objectsById.get(id);
      const solid = object?.solid;
      if (object?.kind !== zone.kind || solid?.type !== 'extrusion' || solid.vector[0] !== 0 ||
          solid.vector[1] !== 0 || !(solid.vector[2] > 0) || solid.profile.length < 3 ||
          !solid.profile.every(point => point[2] === solid.profile[0][2])) {
        throw new Error('石材水平面缺少可计量的模型轮廓：' + id);
      }
      // Profiles and OBJ geometry are in millimetres. Convert once after measuring the actual footprint.
      const areaM2 = polygonArea(solid.profile) / 1_000_000;
      if (!(areaM2 > 0) || !Number.isFinite(areaM2)) throw new Error('石材水平面轮廓面积无效：' + id);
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
