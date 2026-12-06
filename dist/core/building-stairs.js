/** Derived stair geometry for the rectangular building kernel.
 * The design basis below is an explicit software assumption, NOT a building-code
 * profile or an engineering approval. No saved project field is changed.
 * Coordinates are building-local x/y and project-absolute z, in metres.
 */
export const STAIR_GEOMETRY_VERSION = '1.0.0';
export const STAIR_DESIGN_BASIS = Object.freeze({
  maxRiser: 0.175, treadDepth: 0.28, flightWidth: 1.2, landingDepth: 1.2,
  centralGap: 0.1, waistThickness: 0.15, landingThickness: 0.18, minHeadroom: 2,
  source: 'Explicit built-in geometric design basis; not a statutory/code compliance rule.',
});
const EPS = 1e-6;
const near = (a,b) => Math.abs(a-b) < EPS;
const sameRect = (a,b) => ['x','y','width','depth'].every(k=>near(a[k],b[k]));
const opposite = {north:'south',south:'north',east:'west',west:'east'};
const overlap = (a,b) => Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>EPS && Math.min(a.y+a.depth,b.y+b.depth)-Math.max(a.y,b.y)>EPS;
const round = value => Math.round(value*1e10)/1e10;
function check(code,title,status,message,objectIds) {
  return {id:code+':'+objectIds.join(':'),code,title,status,severity:status==='fail'?'error':status==='warning'?'warning':'info',message,objectIds,source:'stair-geometry'};
}

/** Exact union subtraction of axis-aligned rectangles; used for slab and view surfaces. */
export function subtractRectangles(rect,holes=[]) {
  let cells=[{x:rect.x,y:rect.y,width:rect.width,depth:rect.depth}];
  for(const hole of holes){
    const next=[];
    for(const c of cells){
      const x0=Math.max(c.x,hole.x),x1=Math.min(c.x+c.width,hole.x+hole.width),y0=Math.max(c.y,hole.y),y1=Math.min(c.y+c.depth,hole.y+hole.depth);
      if(x1<=x0+EPS||y1<=y0+EPS){next.push(c);continue;}
      const add=(x,y,width,depth)=>{if(width>EPS&&depth>EPS)next.push({x,y,width,depth});};
      add(c.x,c.y,x0-c.x,c.depth);add(x1,c.y,c.x+c.width-x1,c.depth);
      add(x0,c.y,x1-x0,y0-c.y);add(x0,y1,x1-x0,c.y+c.depth-y1);
    }
    cells=next;
  }
  return cells;
}

function doorsOnSpace(project,space) {
  const walls=new Map(project.walls.filter(w=>w.levelId===space.levelId).map(w=>[w.id,w])),doors=[];
  for(const door of project.openings){
    const w=walls.get(door.wallId);if(!w||door.kind!=='door'||Math.abs(door.sill)>EPS)continue;
    const length=Math.hypot(w.x2-w.x1,w.y2-w.y1),ux=(w.x2-w.x1)/length,uy=(w.y2-w.y1)/length;
    const a=[w.x1+ux*door.offset,w.y1+uy*door.offset],b=[w.x1+ux*(door.offset+door.width),w.y1+uy*(door.offset+door.width)];
    let side;
    if(near(w.y1,w.y2)&&Math.min(a[0],b[0])>=space.x-EPS&&Math.max(a[0],b[0])<=space.x+space.width+EPS){
      if(near(w.y1+w.thickness/2,space.y))side='south';
      else if(near(w.y1-w.thickness/2,space.y+space.depth))side='north';
    }else if(near(w.x1,w.x2)&&Math.min(a[1],b[1])>=space.y-EPS&&Math.max(a[1],b[1])<=space.y+space.depth+EPS){
      if(near(w.x1+w.thickness/2,space.x))side='west';
      else if(near(w.x1-w.thickness/2,space.x+space.width))side='east';
    }
    if(side)doors.push({id:door.id,side,width:door.width,height:door.height});
  }
  return doors.sort((a,b)=>a.id.localeCompare(b.id));
}

function frame(space,side) {
  const transverse=['north','south'].includes(side)?space.width:space.depth;
  const length=['north','south'].includes(side)?space.depth:space.width;
  const xy=(u,v)=>side==='south'?[space.x+u,space.y+v]:side==='north'?[space.x+u,space.y+space.depth-v]:side==='west'?[space.x+v,space.y+u]:[space.x+space.width-v,space.y+u];
  const rect=(u,v,width,depth)=>{const a=xy(u,v),b=xy(u+width,v+depth);return {x:Math.min(a[0],b[0]),y:Math.min(a[1],b[1]),width:Math.abs(a[0]-b[0]),depth:Math.abs(a[1]-b[1])};};
  return {transverse,length,xy,rect};
}

function candidate(project,space,upper,lowerLevel,upperLevel,entry,exit) {
  const a=STAIR_DESIGN_BASIS,f=frame(space,entry.side),rise=upperLevel.elevation-lowerLevel.elevation;
  const kind=entry.side===exit.side?'half-turn':opposite[entry.side]===exit.side?'straight':null;
  if(!kind)return null;
  const riserCount=kind==='half-turn'?2*Math.ceil(rise/(2*a.maxRiser)-1e-10):Math.ceil(rise/a.maxRiser-1e-10);
  if(riserCount<2||riserCount>160)return null;
  const riserHeight=rise/riserCount,perFlight=kind==='half-turn'?riserCount/2:riserCount;
  const run=(perFlight-1)*a.treadDepth,usedWidth=kind==='half-turn'?2*a.flightWidth+a.centralGap:a.flightWidth;
  const requiredDepth=2*a.landingDepth+run;
  if(f.transverse+EPS<usedWidth||f.length+EPS<requiredDepth)return {insufficient:true,kind,requiredWidth:usedWidth,requiredDepth,availableWidth:f.transverse,availableDepth:f.length};
  // Same-side U stairs return to a retained floor landing. Opposite-side straight
  // stairs span the full room: any spare run length is absorbed by the two landings.
  const entryDepth=kind==='straight'?(f.length-run)/2:a.landingDepth,originU=(f.transverse-usedWidth)/2;
  const id='stair-'+space.id+'-to-'+upperLevel.id,flights=[],landings=[];
  const makeFlight=(index,u,startV,direction,startZ)=>{
    const boxes=[];
    for(let step=1;step<perFlight;step++){
      const v=direction>0?startV+(step-1)*a.treadDepth:startV-step*a.treadDepth;
      const r=f.rect(u,v,a.flightWidth,a.treadDepth),z=startZ+(step-1)*riserHeight-a.waistThickness;
      boxes.push({...r,z,height:riserHeight+a.waistThickness,stepIndex:step,topElevation:startZ+step*riserHeight});
    }
    const start=f.xy(u+a.flightWidth/2,startV),end=f.xy(u+a.flightWidth/2,startV+direction*run);
    flights.push({id:id+'-flight-'+index,stairId:id,spaceId:space.id,levelId:lowerLevel.id,buildingId:lowerLevel.buildingId,
      risers:perFlight,treads:perFlight-1,riserHeight,treadDepth:a.treadDepth,width:a.flightWidth,
      startElevation:startZ,endElevation:startZ+perFlight*riserHeight,start:[...start,startZ],end:[...end,startZ+perFlight*riserHeight],boxes});
  };
  makeFlight(1,originU,entryDepth,1,lowerLevel.elevation);
  if(kind==='half-turn'){
    const mid=lowerLevel.elevation+rise/2;
    landings.push({id:id+'-landing',stairId:id,spaceId:space.id,levelId:lowerLevel.id,buildingId:lowerLevel.buildingId,
      ...f.rect(originU,entryDepth+run,usedWidth,a.landingDepth),z:mid-a.landingThickness,height:a.landingThickness,topElevation:mid});
    makeFlight(2,originU+a.flightWidth+a.centralGap,entryDepth+run,-1,mid);
  }
  const holeDepth=run+(kind==='half-turn'?a.landingDepth:0),opening={id:'void-'+id,stairId:id,slabId:'slab-'+lowerLevel.id,
    levelId:lowerLevel.id,upperLevelId:upperLevel.id,buildingId:lowerLevel.buildingId,
    ...f.rect(originU,entryDepth,usedWidth,holeDepth),z:upperLevel.elevation-lowerLevel.slabThickness,thickness:lowerLevel.slabThickness};
  const floorLandings=[{...f.rect(0,0,f.transverse,entryDepth),elevation:lowerLevel.elevation},
    {...f.rect(0,kind==='straight'?entryDepth+run:0,f.transverse,kind==='straight'?entryDepth:a.landingDepth),elevation:upperLevel.elevation}];
  return {id,kind,status:'pass',buildingId:lowerLevel.buildingId,fromLevelId:lowerLevel.id,toLevelId:upperLevel.id,
    lowerSpaceId:space.id,upperSpaceId:upper.id,entryDoorId:entry.id,exitDoorId:exit.id,entrySide:entry.side,
    rise,riserCount,riserHeight,treadDepth:a.treadDepth,flightWidth:a.flightWidth,entryLandingDepth:entryDepth,
    requiredWidth:usedWidth,requiredDepth,flights,landings,opening,floorLandings,
    note:'Stepped-underface coordination solids; floor-end landings use the retained floor slab. Guardrails, reinforcement, structural support and legal approval are not designed.'};
}

/** Derive restricted but executable flights, mid-landings and slab voids.
 * Failed adaptation produces diagnostics, never invented stairs or openings.
 * This module deliberately does not import/normalize the project, allowing the
 * canonical analyzer to call it without a dependency cycle.
 */
/** Explicit authored polygon hosts may replace native slabs. This module reads
 * only the small host/thickness contract and has no schema/authoring cycle. */
export function resolveStairSlabHosts(project){
  const result=new Map(),a=project.bim?.authoring;if(!a)return result;
  for(const slab of a.slabs??[])if(slab.replacesDerivedId){
    if(slab.replacesDerivedId!=='slab-'+slab.levelId||slab.attachment!=='level-top')throw new RangeError('替换楼板必须以同层顶部为基准');
    if(result.has(slab.replacesDerivedId))throw new RangeError('一个原生楼板只能有一个明确替换宿主');
    const typeId=project.bim.assignments?.find(x=>x.objectId===slab.id)?.typeId??slab.typeId,type=project.bim.types?.find(t=>t.id===typeId),layers=type?.construction?.layers,thickness=layers?.length?layers.reduce((sum,l)=>sum+l.thickness,0):slab.thickness;
    if(!Number.isFinite(thickness)||thickness<=0||thickness>2)throw new RangeError('替换楼板厚度无效');result.set(slab.replacesDerivedId,{id:slab.id,levelId:slab.levelId,thickness});
  }
  return result;
}
export function deriveStairGeometry(project) {
  const authoredHosts=resolveStairSlabHosts(project);if(authoredHosts.size)project={...project,levels:project.levels.map(level=>{const host=authoredHosts.get('slab-'+level.id);return host?{...level,slabThickness:host.thickness}:level;})};
  const checks=[],candidates=[],a=STAIR_DESIGN_BASIS;let expectedConnections=0;
  for(const building of project.buildings){
    const levels=project.levels.filter(l=>l.buildingId===building.id).sort((x,y)=>x.elevation-y.elevation);
    for(let index=0;index<levels.length-1;index++){
      const lower=levels[index],upper=levels[index+1];
      for(const space of project.spaces.filter(s=>s.levelId===lower.id&&s.kind==='stair')){
        expectedConnections++;
        const targets=project.spaces.filter(s=>s.levelId===upper.id&&s.kind==='stair'&&sameRect(s,space));
        if(targets.length!==1){checks.push(check('stair-alignment','可建楼梯的上下层连接','fail','相邻层须有唯一同位置、同净尺寸的楼梯空间；本连接未生成踏步或板洞。',[space.id,upper.id]));continue;}
        const next=targets[0],ids=[space.id,next.id];
        if(!near(lower.elevation+lower.height,upper.elevation)){checks.push(check('stair-level-continuity','楼梯楼层标高连续性','fail','下层板顶与上层楼面标高不一致；未跨越未建模竖向间隔。',ids));continue;}
        const entries=doorsOnSpace(project,space),exits=doorsOnSpace(project,next);
        if(!entries.length||!exits.length){checks.push(check('stair-door-connection','楼梯入口和出口','fail','上下层楼梯空间须各有贴合边界、零窗台的真实门洞；缺少入口时不生成假定通路。',ids));continue;}
        const attempts=entries.flatMap(entry=>exits.map(exit=>candidate(project,space,next,lower,upper,entry,exit))).filter(Boolean),built=attempts.find(v=>!v.insufficient);
        if(!built){const sample=attempts.find(v=>v.insufficient);checks.push(check('stair-fit','梯段与平台净空间','fail',sample?'按明确的内置几何假设需要 '+sample.requiredWidth.toFixed(2)+' × '+sample.requiredDepth.toFixed(2)+' m，门位方向可用 '+sample.availableWidth.toFixed(2)+' × '+sample.availableDepth.toFixed(2)+' m；保留空间但未生成楼梯。':'门位方向不支持当前同侧折返或对侧直跑几何；需要调整门位或使用专业楼梯设计。',ids));continue;}
        const clearance=Math.min(lower.height-lower.slabThickness,upper.height-upper.slabThickness,lower.height-built.riserHeight-a.waistThickness,
          entries.find(d=>d.id===built.entryDoorId).height,exits.find(d=>d.id===built.exitDoorId).height);
        if(clearance<a.minHeadroom-EPS){checks.push(check('stair-headroom','楼梯与入口的几何净高','fail','楼层、重复梯段或门洞的净高下界 '+clearance.toFixed(3)+' m 低于本次设计假设 '+a.minHeadroom.toFixed(2)+' m；不标为可连接楼梯。',ids));continue;}
        built.minimumClearanceBound=round(clearance);candidates.push(built);
        checks.push(check('stair-fit','梯段与平台几何适配','pass',(built.kind==='half-turn'?'双跑折返':'直跑')+'：'+built.riserCount+' 级，踏高 '+built.riserHeight.toFixed(4)+' m，踏深 '+built.treadDepth.toFixed(2)+' m，梯段净宽 '+built.flightWidth.toFixed(2)+' m；仅核对明确的设计假设。',ids));
        checks.push(check('stair-headroom','楼梯与入口的几何净高','pass','入口和规则逐层重复几何的净高下界 '+clearance.toFixed(3)+' m；尚未包含设备、梁和栏杆。',ids));
      }
    }
  }
  // Check complete walking plateaus against actual overhead solids, not just a
  // nominal floor height. This catches reversing/rotating straight stairs in
  // stacked levels and slabs which would otherwise cap a tread.
  let stairs=candidates;
  for(let iteration=0;iteration<=candidates.length;iteration++){
    const parts=stairs.flatMap(s=>[...s.flights.flatMap(f=>f.boxes),...s.landings].map(b=>({box:b,buildingId:s.buildingId})));
    for(const level of project.levels){const building=project.buildings.find(b=>b.id===level.buildingId),holes=stairs.filter(s=>s.fromLevelId===level.id).map(s=>s.opening);for(const cell of subtractRectangles({x:0,y:0,width:building.width,depth:building.depth},holes))parts.push({buildingId:building.id,box:{...cell,z:level.elevation+level.height-level.slabThickness,height:level.slabThickness}});}
    const rejected=[];
    for(const stair of stairs){
      let headroom=stair.minimumClearanceBound;
      const walking=[...stair.flights.flatMap(f=>f.boxes),...stair.landings,...stair.floorLandings.map(r=>({...r,z:r.elevation,height:0}))];
      for(const surface of walking){const top=surface.z+surface.height;for(const part of parts){const b=part.box;if(part.buildingId!==stair.buildingId||b===surface||b.z+b.height<=top+EPS||!overlap(surface,b))continue;headroom=Math.min(headroom,Math.max(0,b.z-top));}}
      stair.minimumGeometricHeadroom=round(headroom);
      const diagnostic=checks.find(c=>c.code==='stair-headroom'&&c.objectIds[0]===stair.lowerSpaceId);
      if(headroom<a.minHeadroom-EPS){rejected.push(stair);diagnostic.status='fail';diagnostic.severity='error';diagnostic.message='实际踏步/平台平面与上方楼板或梯段相交检查得到净高 '+headroom.toFixed(3)+' m，低于明确的设计假设 '+a.minHeadroom.toFixed(2)+' m；该连接和板洞未导出。';const fit=checks.find(c=>c.code==='stair-fit'&&c.objectIds[0]===stair.lowerSpaceId);fit.status='fail';fit.severity='error';fit.message='平面可以容纳梯段，但竖向净高不满足本次设计假设；楼梯连接未生成。';}
      else diagnostic.message='按真实踏步/平台与所有已建模楼板、梯段的平面交集核查，最小几何净高 '+headroom.toFixed(3)+' m；同时核对门高，未包含梁、设备和栏杆。';
    }
    if(!rejected.length)break;
    stairs=stairs.filter(s=>!rejected.includes(s));
  }
  for(const stair of stairs){const host=authoredHosts.get(stair.opening.slabId);if(host){stair.opening.sourceSlabId=stair.opening.slabId;stair.opening.slabId=host.id;stair.hostKind='authored-polygon-slab';}}
  const openings=stairs.map(s=>s.opening),failures=checks.filter(c=>c.status==='fail').length;
  if(stairs.length)checks.push(check('stair-professional-review','楼梯构造与专业审查','pending','已生成梯段、平台和板洞；栏杆扶手、结构支承配筋、防火封闭、疏散宽度和法规适用性仍需专业设计。',stairs.map(s=>s.lowerSpaceId)));
  return {schemaVersion:1,kernelVersion:STAIR_GEOMETRY_VERSION,units:'m',coordinateSystem:'building-local x/y; project-absolute z',
    assumptions:{...a},engineeringApproved:false,status:failures?'failed':expectedConnections?'geometry-derived':'not-required',stairs,openings,checks,
    summary:{expectedConnections,modeledConnections:stairs.length,flightCount:stairs.reduce((n,s)=>n+s.flights.length,0),landingCount:stairs.reduce((n,s)=>n+s.landings.length,0),openingCount:openings.length,failedChecks:failures,geometryComplete:failures===0&&stairs.length===expectedConnections,engineeringApproved:false}};
}
