/** Source-bound rectangular service volumes derived from actual equipment faces.
 * Exact cardinal Z rotations only. Selected obstacles, not an access-route or approval model.
 */
import {checkJSON,clone,plain,rows,id,text,choice,finite,unique,hashJSON} from '../production-data.js';
import {measureRoomHorizontalFinishes} from '../interiors/room-horizontal-finishes.js';
import {checkRectangularZoneClearances} from './rectangular-zone-clearance.js';
const EPS=1e-8, FACES=['-x','+x','-y','+y','-z','+z'];
const index=(list,label,max)=>{const a=rows(list,label,max);unique(a.map(v=>id(v?.id,label)),label);return new Map(a.map(v=>[v.id,v]));};
const inside=(b,lo,hi)=>b.min.every((v,i)=>v>=lo[i]&&b.max[i]<=hi[i]);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const bounds=points=>({min:[0,1,2].map(i=>Math.min(...points.map(v=>v[i]))),max:[0,1,2].map(i=>Math.max(...points.map(v=>v[i])))});
function cardinalBox(g){
  const a=finite(g.rotation,'box rotation',-360,360);if(a%90!==0)throw new RangeError('exact cardinal equipment rotation required');
  const q=((a/90)%4+4)%4,origin=['x','y','z'].map(k=>finite(g[k],'box '+k,-10000,10000)),size=['width','depth','height'].map(k=>finite(g[k],'box '+k,1e-6,100));
  const rotate=([x,y,z])=>add(origin,[[x,y,z],[-y,x,z],[-x,-y,z],[y,-x,z]][q]);
  const prism=(lo,hi)=>bounds([lo[0],hi[0]].flatMap(x=>[lo[1],hi[1]].flatMap(y=>[lo[2],hi[2]].map(z=>rotate([x,y,z])))));
  return {size,prism,equipment:prism([0,0,0],size)};
}
export async function checkEquipmentServiceEnvelopes(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','finishOptions','reservations'],'equipment service envelopes');
  const {project,finishOptions}=input;if(project?.schemaVersion!==2)throw new RangeError('normalized BIM v2 required');
  const finish=await measureRoomHorizontalFinishes(project,finishOptions),rooms=new Map(finish.rooms.map(r=>[r.spaceId,r]));
  const spaces=index(project.spaces,'space',500),levels=index(project.levels,'level',100),buildings=index(project.buildings,'building',100),elements=index(project.bim?.elements,'element',3600),systems=index(project.bim?.systems,'system',1000);
  const specs=rows(input.reservations,'reservations',100);if(!specs.length)throw new RangeError('explicit service reservations required');
  unique(specs.map(s=>id(s?.id,'reservation ID')),'reservation IDs');unique(specs.map(s=>JSON.stringify([s?.equipmentId,s?.face])),'equipment face reservations');
  const covered=new Set(),result=[],checks=[];let pairCount=0;
  for(const s of specs){
    plain(s,['id','spaceId','equipmentId','face','depthM','sideMarginsM','geometrySource','serviceSource','requiredClearanceM','clearanceSource','segments'],'reservation');
    const reservationId=id(s.id,'reservation ID'),spaceId=id(s.spaceId,'space ID'),equipmentId=id(s.equipmentId,'equipment ID'),r=rooms.get(spaceId),e=elements.get(equipmentId);
    if(!r||!e||!['new','existing'].includes(e.phase)||e.category!=='equipment'||e.geometry?.kind!=='box'||e.levelId!==r.levelId||systems.get(e.systemId)?.discipline!=='mechanical')throw new RangeError('selected room and live same-level mechanical box required');
    covered.add(spaceId);
    const room=spaces.get(spaceId),level=levels.get(r.levelId),building=buildings.get(r.buildingId),host=cardinalBox(e.geometry);
    const face=choice(s.face,FACES,'equipment local face'),axis='xyz'.indexOf(face[1]),tangent=[0,1,2].filter(i=>i!==axis),depthM=finite(s.depthM,'service depth',1e-6,20);
    const m=s.sideMarginsM;plain(m,['uMin','uMax','vMin','vMax'],'side margins');const sideMarginsM=Object.fromEntries(['uMin','uMax','vMin','vMax'].map(k=>[k,finite(m[k],'side margin '+k,0,20)]));
    const localMin=[0,0,0],localMax=[...host.size];
    localMin[axis]=face[0]==='+'?host.size[axis]:-depthM;localMax[axis]=face[0]==='+'?host.size[axis]+depthM:0;
    for(const [i,prefix] of ['u','v'].entries()){localMin[tangent[i]]=-sideMarginsM[prefix+'Min'];localMax[tangent[i]]+=sideMarginsM[prefix+'Max'];}
    const zone=host.prism(localMin,localMax),geometrySource=text(s.geometrySource,'equipment geometry source'),serviceSource=text(s.serviceSource,'service geometry source'),requiredClearanceM=finite(s.requiredClearanceM,'required clearance',0,100),clearanceSource=text(s.clearanceSource,'clearance source');
    // The shared SAT kernel accepts only finite boxes wholly inside the level's building.
    const roomLo=[room.x,room.y,0],roomHi=[room.x+room.width,room.y+room.depth,level.height],buildingLo=[0,0,0],buildingHi=[building.width,building.depth,level.height];
    const hostInRoom=inside(host.equipment,roomLo,roomHi),zoneInRoom=inside(zone,roomLo,roomHi),zoneInBuilding=inside(zone,buildingLo,buildingHi);
    const roomBoundaryStatus=!zoneInRoom?'outside-room-level':zone.min.some((v,i)=>v-roomLo[i]<=EPS||roomHi[i]-zone.max[i]<=EPS)?'room-level-boundary-review':'inside-room-level';
    const finishedLo=r.floor.offsetM,finishedHi=r.ceiling.offsetM;
    const finishStatus=zone.min[2]>finishedLo+EPS&&zone.max[2]<finishedHi-EPS?'inside-finished-volume':zone.min[2]>finishedHi+EPS?'above-ceiling-review':zone.max[2]<finishedLo-EPS?'below-floor-review':'finish-plane-review';
    const segments=rows(s.segments,'selected obstacles',200);unique(segments.map(v=>id(v?.segmentId,'segment ID')),'selected obstacle IDs');pairCount+=segments.length;if(pairCount>200)throw new RangeError('service obstacle work limit exceeded');
    const obstacleIds=[],offset=checks.length;
    for(const segment of segments){
      plain(segment,['segmentId','geometrySource','wrappingM','wrappingSource'],'selected obstacle');
      const sid=id(segment.segmentId,'segment ID'),obstacle=elements.get(sid),g=obstacle?.geometry,discipline=obstacle?.category==='duct'?'mechanical':obstacle?.category==='cabletray'?'electrical':null;
      if(!obstacle||!['new','existing'].includes(obstacle.phase)||!discipline||g?.kind!=='segment'||g.section!=='rectangle'||systems.get(obstacle.systemId)?.discipline!==discipline||levels.get(obstacle.levelId)?.buildingId!==r.buildingId)throw new RangeError('live same-building rectangular duct/tray required');
      const spec={segmentId:sid,geometrySource:text(segment.geometrySource,'obstacle geometry source'),wrappingM:finite(segment.wrappingM,'obstacle wrapping',0,10),wrappingSource:text(segment.wrappingSource,'obstacle wrapping source')};
      obstacleIds.push(sid);
      if(zoneInBuilding)checks.push({...spec,zone:{id:reservationId,kind:'maintenance',hostId:equipmentId,levelId:r.levelId,minLocalM:zone.min,maxLocalM:zone.max,requiredClearanceM,source:serviceSource}});
    }
    const origin=[building.x,building.y,level.elevation];
    result.push({reservationId,spaceId,levelId:r.levelId,buildingId:r.buildingId,equipmentId,systemId:e.systemId,face,depthM,sideMarginsM,geometrySource,serviceSource,requiredClearanceM,clearanceSource,localFaceAxes:tangent.map(i=>'xyz'[i]),equipmentLocalBoundsM:host.equipment,zoneLocalBoundsM:zone,zoneWorldBoundsM:{min:add(origin,zone.min),max:add(origin,zone.max)},reservedVolumeM3:localMax.reduce((v,x,i)=>v*(x-localMin[i]),1),hostInRoom,zoneInRoom,zoneInBuilding,roomBoundaryStatus,finishStatus,heightStatus:r.heightStatus,obstacleIds,coverageStatus:!zoneInBuilding?'outside-building-level-not-tested':segments.length?'selected-obstacles-tested':'no-obstacles-selected',checkOffset:offset,checkCount:checks.length-offset});
  }
  const compared=checks.length?await checkRectangularZoneClearances({project,expectedProjectSHA256:finish.projectSHA256,checks}):{checks:[]};
  const reservations=result.map(({checkOffset,checkCount,...r})=>{const obstacleChecks=compared.checks.slice(checkOffset,checkOffset+checkCount),scopeClear=r.hostInRoom&&r.roomBoundaryStatus==='inside-room-level'&&r.finishStatus==='inside-finished-volume'&&r.heightStatus==='above-target'&&r.coverageStatus==='selected-obstacles-tested'&&obstacleChecks.every(c=>c.status==='clear-for-declared-envelope');return {...r,obstacleChecks,scopeClear};});
  const uncoveredSelectedSpaces=[...rooms.keys()].filter(k=>!covered.has(k));
  return {projectId:finish.projectId,projectRevision:finish.projectRevision,projectSHA256:finish.projectSHA256,inputsSHA256:await hashJSON(input),units:'m',toleranceM:EPS,reservations,uncoveredSelectedSpaces,unselectedBaseSpaces:finish.unselectedBaseSpaces,scopeClear:!uncoveredSelectedSpaces.length&&reservations.every(r=>r.scopeClear),engineeringApproved:false,readyForConstruction:false,scope:'Selected cardinally rotated live mechanical box face reservations and explicitly selected finite rectangular ducts/trays only. Four tangential margins ordered by ascending local coordinate axes; exact axis-aligned reserved box. Above-ceiling, below-floor and finish-plane contacts require review. Selected obstacle checks use conservative cube-expanded clearance and do not prove passage, access operation, whole-model coverage, fire rating, support or construction approval.'};
}
