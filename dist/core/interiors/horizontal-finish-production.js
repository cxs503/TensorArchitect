import {normalizeBuildingProject} from '../building-project.js';
import {measureHorizontalFinishMaterialTakeoff,measureAuthoredPolygonHorizontalFinishMaterialTakeoff} from '../cost/horizontal-finish-material-takeoff.js';
import {plain} from '../production-data.js';
import {measureAuthoredPolygonRoomWalls} from './polygon-wall-finish.js';
import {measureRoomHorizontalFinishes,measureAuthoredPolygonHorizontalFinishes} from './room-horizontal-finishes.js';

export function emptyHorizontalFinishInput(project, digest, spaceId) {
  const face = () => ({offsetM:null, elevationSource:'', measurementSource:'', finishSource:'', exclusions:null, rate:null});
  return {project:null, materialLayers:null, horizontalFinish:{expectedProjectSHA256:digest, expectedRevision:project.revision, currency:null,
    selections:[{spaceId, floor:face(), ceiling:face(), requiredClearHeightM:null, clearHeightSource:''}]}};
}

function floorPlan(room, side) {
  const face = room[side], label = side === 'floor' ? '楼地面' : '吊顶';
  const lines = [face.outerVertices, ...(face.modelHoles??[]).map(hole => hole.vertices), ...face.exclusions.map(hole => hole.vertices)].flatMap(ring =>
    ring.map((point, i) => ({a:point.slice(0,2), b:ring[(i+1)%ring.length].slice(0,2)})));
  return {id:'finish-'+side, title:room.spaceId+' · '+label+'完成面平面', kind:'geometry', units:'m', lines,
    notes:['标高 '+face.elevationM+' m，净面积 '+Number(face.netAreaM2.toFixed(6))+' m²。','图示外边界与本面明确登记的扣除边界。']};
}

// Elevation along the directed room edge; reveal depths remain in the 3D patches.
function wallElevation(edge, room) {
  const [a,b]=edge.worldEndpoints, length=Math.hypot(b[0]-a[0],b[1]-a[1]);
  const u=[(b[0]-a[0])/length,(b[1]-a[1])/length];
  const project=v=>[(v[0]-a[0])*u[0]+(v[1]-a[1])*u[1],v[2]];
  const lines=edge.patches.filter(p=>p.role!=='reveal').flatMap(p=>p.vertices.map((v,i)=>({a:project(v),b:project(p.vertices[(i+1)%p.vertices.length])})));
  const bottom=room.floor.elevationM,top=room.ceiling.elevationM;
  return {id:'polygon-wall-'+edge.edgeIndex,title:room.spaceId+' · 墙面 '+edge.edgeIndex+' / '+edge.wallId,kind:'geometry',units:'m',lines,
    dimensions:[{a:[0,bottom],b:[length,bottom],offset:-.15},{a:[0,bottom],b:[0,top],offset:.15}],
    notes:['宿主 '+edge.wallId+' / '+edge.side+'；实际净墙面 '+Number(edge.netFaceM2.toFixed(6))+' m²。','横坐标从房间有向边起点量取；竖坐标为建筑标高 m。','洞侧深度见三维面片及量表，立面仅显示墙面和踢脚线；非施工节点。']};
}

export async function runHorizontalFinishProduction(input) {
  plain(input,['project','horizontalFinish','materialLayers','wallFinish'],'当前房间完成面输入');
  const project = normalizeBuildingProject(input.project);
  plain(input.horizontalFinish,['expectedProjectSHA256','expectedRevision','currency','selections','geometryMode'],'完成面选项');
  const {geometryMode,...options} = input.horizontalFinish;
  if(geometryMode!==undefined&&geometryMode!=='authored-polygon')throw new RangeError('unsupported finish geometry mode');
  const polygon=geometryMode==='authored-polygon';
  if (options?.selections?.length !== 1) throw new RangeError('每项完成面任务须选定一个模型房间');
  const measure=polygon?measureAuthoredPolygonHorizontalFinishes:measureRoomHorizontalFinishes;
  const results = await measure(project, options);
  if(polygon)results.geometryMode=geometryMode;
  const room = results.rooms[0];
  const issues = [];
  if (room.heightStatus !== 'above-target') issues.push({id:'finished-height',severity:room.heightStatus==='below-target'?'error':'review',
    message:room.heightStatus==='below-target'?'完成面净高低于录入目标。':'完成面净高等于录入目标，须复核。'});
  if (results.unpriced.length) issues.push({id:'missing-finish-rate',severity:'review',message:'有完成面尚未计价，所选范围总价待定。'});
  const faceRows = results.lines.map(line => ({...line, surface:line.surface==='floor'?'楼地面':'吊顶',
    grossM2:room[line.surface].grossAreaM2, deductionM2:room[line.surface].deductionM2,
    ...(polygon?{modelHoleM2:room[line.surface].modelHoleDeductionM2,selectedExclusionM2:room[line.surface].selectedExclusionDeductionM2}:{}),
    elevationM:room[line.surface].elevationM, unitRate:line.rate?.value??null}));
  const table = {id:'horizontal-finish-quantities',title:'房间完成面工程量与计价',columns:[
    {key:'spaceId',label:'空间'},{key:'surface',label:'完成面'},{key:'elevationM',label:'标高',unit:'m'},
    {key:'grossM2',label:'毛面积',unit:'m²'},{key:'deductionM2',label:'扣减',unit:'m²'},
    ...(polygon?[{key:'modelHoleM2',label:'模型内洞',unit:'m²'},{key:'selectedExclusionM2',label:'显式扣除区',unit:'m²'}]:[]),{key:'areaM2',label:'净面积',unit:'m²'},
    {key:'unitRate',label:'单价',unit:results.currency+'/m²'},{key:'amount',label:'金额',unit:results.currency}],rows:faceRows};
  const tables=[table];
  if(input.materialLayers!=null){
    plain(input.materialLayers,['floor','ceiling'],'材料构造层');
    const selection=options.selections[0];
    function materialFace(side){
      const {rate,...geometry}=selection[side];
      return {...geometry,layers:input.materialLayers[side]};
    }
    const takeoff=polygon?measureAuthoredPolygonHorizontalFinishMaterialTakeoff:measureHorizontalFinishMaterialTakeoff;
    const material=await takeoff(project,{...options,
      selections:[{...selection,floor:materialFace('floor'),ceiling:materialFace('ceiling')}]});
    results.materialTakeoff=material;
    tables.push({id:'horizontal-finish-materials',title:'完成面材料净量与采购量',columns:[
      {key:'materialId',label:'材料'},{key:'surface',label:'构造面'},{key:'thicknessM',label:'厚度',unit:'m'},
      {key:'installedVolumeM3',label:'模型净量',unit:'m³'},{key:'procurementVolumeM3',label:'采购量',unit:'m³'},
      {key:'amount',label:'材料金额',unit:results.currency}],rows:material.lines});
    if(material.missingAssemblies.length||material.unpriced.length)issues.push({id:'incomplete-material-basis',severity:'review',
      message:'材料构造、采购损耗或单价有待补项，可用净量已单独列出。'});
  }
  const originX = polygon?Math.min(...room.floor.outerVertices.map(v=>v[0])):room.floor.outerVertices[0][0],
    endX = polygon?Math.max(...room.floor.outerVertices.map(v=>v[0])):room.floor.outerVertices[1][0];
  const profile = {id:'finish-elevations',title:room.spaceId+' · 完成面标高示意',kind:'geometry',units:'m',
    lines:[room.floor,room.ceiling].map(face=>({a:[originX,face.elevationM],b:[endX,face.elevationM]})),
    dimensions:[{a:[originX,room.floor.elevationM],b:[originX,room.ceiling.elevationM],offset:0.2}],
    notes:[polygon?'沿建筑 X 轴外轮廓范围投影，仅示意两完成面间净高，非实体剖面。':'沿房间南边界投影，标注为两完成面间净高。','结构底面、材料厚度和设备安装净距需另行核验。']};
  const diagrams=[floorPlan(room,'floor'),floorPlan(room,'ceiling'),profile];
  const limitations=[polygon?'显式多边形模式：以实际房间轮廓、模型内洞及每面显式排除区算量；排除区沿建筑 XY 轴从外环最小坐标起算。材料与面层单价分列，不得相加作为完整预算。':'适用于基础房间或直接绘制的无洞轴对齐矩形房间。每面使用单独的标高、扣减依据及单价。'];
  if(Object.hasOwn(input,'wallFinish')){
    const wall=input.wallFinish;
    plain(wall,['spaceId','expectedRevision','expectedProjectSHA256','bottomM','topM','currency','edges'],'墙面计量选项');
    if(!polygon||wall.spaceId!==room.spaceId||wall.expectedRevision!==results.projectRevision||wall.expectedProjectSHA256!==results.projectSHA256||wall.currency!==results.currency||wall.bottomM!==room.floor.offsetM||wall.topM!==room.ceiling.offsetM)throw new RangeError('wall finish must match selected polygon room, source version, currency and finish elevations');
    const measured=await measureAuthoredPolygonRoomWalls(project,wall);
    results.wallFinish=measured;
    const knownSubtotal=results.knownSubtotal+measured.budget.knownSubtotal;
    if(!Number.isFinite(knownSubtotal))throw new RangeError('nonfinite combined finish subtotal');
    results.combinedFinishBudget={currency:results.currency,knownSubtotal,total:results.selectedScopeTotal===null||measured.budget.total===null?null:knownSubtotal,
      horizontalTotal:results.selectedScopeTotal,wallTotal:measured.budget.total,wholeProjectBudget:null,scope:'Selected room horizontal and reviewed outer-edge surface rates only; excludes separate material prices, joints, intrusions and other trades.'};
    tables.push({id:'polygon-wall-quantities',title:'房间逐墙饰面及洞侧工程量',columns:[
      {key:'spaceId',label:'空间'},{key:'wallId',label:'宿主墙'},{key:'edgeIndex',label:'边号'},{key:'side',label:'墙侧'},{key:'role',label:'计量项'},
      {key:'areaM2',label:'面积',unit:'m²'},{key:'unitRate',label:'单价',unit:results.currency+'/m²'},{key:'amount',label:'金额',unit:results.currency}],
      rows:measured.quantities.map(q=>({...q,unitRate:q.rate?.value??null}))});
    tables.push({id:'polygon-combined-budget',title:'选定房间面层预算（不含独立材料价）',columns:[{key:'scope',label:'范围'},{key:'known',label:'已知小计',unit:results.currency},{key:'total',label:'完整选定范围金额',unit:results.currency}],rows:[
      {scope:'地坪与吊顶',known:results.knownSubtotal,total:results.selectedScopeTotal},{scope:'外环墙面、踢脚线与洞侧',known:measured.budget.knownSubtotal,total:measured.budget.total},{scope:'选定面层合计',known:knownSubtotal,total:results.combinedFinishBudget.total}]});
    if(measured.budget.total===null)issues.push({id:'missing-wall-finish-rate',severity:'review',message:'部分墙面饰面缺价；选定面层合计待定。'});
    diagrams.push(...measured.edges.map(edge=>wallElevation(edge,room)));
    limitations.push('仅含选定房间经确认的完整外环墙段与水平完成面；内洞墙面、墙角、其他墙体侵入、共享墙双侧、材料厚度、其他专业与整栋预算未核验。');
  }else limitations.push('造价仅含选定房间的两项完成面。');
  return {toolId:'interiors.finishes',discipline:'interiors',status:issues.some(i=>i.severity==='error')?'requires-correction':'calculated',
    results,tables,diagrams,issues,limitations};
}
