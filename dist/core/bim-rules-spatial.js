/** Model-derived, explicitly scoped project route checks. These are not statutory approvals. */
import earcut from '../vendor/earcut.js';
import {normalizeBuildingProject} from './building-project.js';
import {authoringWallFrame,authoringWallDimensions,authoringOpeningDimensions,authoringSlabGeometry} from './bim-authoring.js';
import {deriveStairGeometry,STAIR_DESIGN_BASIS} from './building-stairs.js';
import {normalizeSpatialRequirements} from './bim-engineering-schema.js';
import {engineeringGeometryFingerprint} from './bim-engineering-math.js';

const EPS=1e-7,dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i])),cross=(a,b)=>a[0]*b[1]-a[1]*b[0],sub=(a,b)=>a.map((x,i)=>x-b[i]);
const rectangle=r=>[[r.x,r.y],[r.x+r.width,r.y],[r.x+r.width,r.y+r.depth],[r.x,r.y+r.depth]];
const phase=(project,o)=>project.bim?.assignments?.find(a=>a.objectId===o.id)?.phase??o.phase??'new';
const onSegment=(p,a,b)=>Math.abs(cross(sub(p,a),sub(b,a)))<=EPS*Math.max(1,dist(a,b))&&p[0]>=Math.min(a[0],b[0])-EPS&&p[0]<=Math.max(a[0],b[0])+EPS&&p[1]>=Math.min(a[1],b[1])-EPS&&p[1]<=Math.max(a[1],b[1])+EPS;
function inRing(p,ring,boundary=true){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[j],b=ring[i];if(onSegment(p,a,b))return boundary;if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;}
export const pointInWalkableSpace=(point,profile,holes=[])=>inRing(point,profile,true)&&holes.every(h=>!inRing(point,h,false));
export function segmentInWalkableSpace(a,b,profile,holes=[]){
  if(!pointInWalkableSpace(a,profile,holes)||!pointInWalkableSpace(b,profile,holes))return false;const vector=sub(b,a),L=dist(a,b);if(L<EPS)return true;const parameters=[0,1];
  for(const ring of [profile,...holes])for(let i=0;i<ring.length;i++){const c=ring[i],d=ring[(i+1)%ring.length],edge=sub(d,c),den=cross(vector,edge),delta=sub(c,a);if(Math.abs(den)>1e-12){const t=cross(delta,edge)/den,u=cross(delta,vector)/den;if(t>0&&t<1&&u>=-EPS&&u<=1+EPS)parameters.push(t);}else if(Math.abs(cross(delta,vector))<EPS){for(const p of [c,d]){const t=sub(p,a).reduce((s,x,j)=>s+x*vector[j],0)/(L*L);if(t>0&&t<1)parameters.push(t);}}}
  parameters.sort((x,y)=>x-y);for(let i=1;i<parameters.length;i++){const t=(parameters[i-1]+parameters[i])/2,p=a.map((x,j)=>x+t*vector[j]);if(!pointInWalkableSpace(p,profile,holes))return false;}return true;
}
function interiorPoint(profile,holes){const flat=profile.flat(),offsets=[];let count=profile.length;for(const hole of holes){offsets.push(count);flat.push(...hole.flat());count+=hole.length;}const triangles=earcut(flat,offsets,2);let best=null,largest=-1;for(let i=0;i<triangles.length;i+=3){const points=triangles.slice(i,i+3).map(v=>[flat[2*v],flat[2*v+1]]),area=Math.abs(cross(sub(points[1],points[0]),sub(points[2],points[0])));if(area>largest){largest=area;best=[0,1].map(k=>(points[0][k]+points[1][k]+points[2][k])/3);}}if(!best)throw new RangeError('空间无法生成室内起点');return best;}
export function shortestPathInSpace(a,b,profile,holes=[]){
  if(!pointInWalkableSpace(a,profile,holes)||!pointInWalkableSpace(b,profile,holes))throw new RangeError('路线端点不在空间净边界内');if(segmentInWalkableSpace(a,b,profile,holes))return [a,b];const vertices=[a,b,...profile,...holes.flat()];if(vertices.length>260)throw new RangeError('空间可见图顶点超过 260，未进行截断求路');
  const adjacency=vertices.map(()=>[]);for(let i=0;i<vertices.length;i++)for(let j=i+1;j<vertices.length;j++)if(segmentInWalkableSpace(vertices[i],vertices[j],profile,holes)){const length=dist(vertices[i],vertices[j]);adjacency[i].push([j,length]);adjacency[j].push([i,length]);}
  const distances=vertices.map(()=>Infinity),previous=vertices.map(()=>-1),visited=new Set();distances[0]=0;for(let step=0;step<vertices.length;step++){let i=-1;for(let j=0;j<vertices.length;j++)if(!visited.has(j)&&(i<0||distances[j]<distances[i]))i=j;if(i<0||!Number.isFinite(distances[i]))break;if(i===1)break;visited.add(i);for(const [j,length]of adjacency[i])if(distances[i]+length<distances[j]-1e-10){distances[j]=distances[i]+length;previous[j]=i;}}
  if(!Number.isFinite(distances[1]))throw new RangeError('空间内没有连接路线');const path=[];for(let i=1;i>=0;i=previous[i]){path.push(vertices[i]);if(i===0)break;}return path.reverse();
}

function spatialGeometry(project){
  const levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b])),rooms=[],stairs=deriveStairGeometry(project);
  const addRoom=(r,profile,holes=[])=>{const level=levels.get(r.levelId),building=buildings.get(level.buildingId),shift=ring=>ring.map(p=>[p[0]+building.x,p[1]+building.y]);rooms.push({id:r.id,name:r.name,kind:r.kind,levelId:r.levelId,buildingId:building.id,elevation:level.elevation,profile:shift(profile),holes:holes.map(shift),areas:[]});};
  for(const r of project.spaces.filter(r=>phase(project,r)!=='demolished'))addRoom(r,rectangle(r));
  for(const r of (project.bim?.authoring?.rooms??[]).filter(r=>phase(project,r)!=='demolished'))addRoom(r,r.profile,r.holes);
  const doors=[];
  for(const opening of [...project.openings,...(project.bim?.authoring?.openings??[])].filter(o=>o.kind==='door'&&phase(project,o)!=='demolished')){
    const authored=project.bim?.authoring?.openings?.some(o=>o.id===opening.id),wall=authored?project.bim.authoring.walls.find(w=>w.id===opening.wallId):project.walls.find(w=>w.id===opening.wallId),level=levels.get(wall.levelId),building=buildings.get(level.buildingId);if(phase(project,wall)==='demolished')continue;let frame,dims,thickness;
    if(authored){frame=authoringWallFrame(wall,project.bim.authoring);dims=authoringOpeningDimensions(opening,wall,project);thickness=authoringWallDimensions(wall,project).thickness;}else{const L=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1);frame={a:[wall.x1,wall.y1],ux:(wall.x2-wall.x1)/L,uy:(wall.y2-wall.y1)/L};dims={...opening,frameWidth:0};thickness=wall.thickness;}
    const centre=[building.x+frame.a[0]+frame.ux*(dims.offset+dims.width/2),building.y+frame.a[1]+frame.uy*(dims.offset+dims.width/2),level.elevation],normal=[-frame.uy,frame.ux];doors.push({id:opening.id,name:opening.name,wallId:wall.id,levelId:wall.levelId,buildingId:building.id,wallKind:wall.kind,centre,tangent:[frame.ux,frame.uy],normal,thickness,width:dims.width,clearWidth:dims.width-2*dims.frameWidth,sill:dims.sill,authored});
  }
  for(const room of rooms){
    if(room.kind!=='stair'){room.areas=[{profile:room.profile,holes:room.holes}];continue;}
    const b=buildings.get(room.buildingId),rectangles=stairs.stairs.flatMap(s=>s.lowerSpaceId===room.id?[s.floorLandings[0]]:s.upperSpaceId===room.id?[s.floorLandings[1]]:[]),unique=[...new Map(rectangles.map(r=>[JSON.stringify(r),r])).values()];
    room.areas=unique.map(r=>({profile:rectangle(r).map(p=>[p[0]+b.x,p[1]+b.y]),holes:[],landingWidth:Math.min(r.width,r.depth)}));
  }
  const slabs=slabBodies(project,stairs),routes=[],diagnostics=[];
  for(const check of stairs.checks.filter(c=>c.status==='fail'))diagnostics.push({code:check.code,message:check.message,objectIds:check.objectIds.filter(id=>rooms.some(r=>r.id===id)||doors.some(d=>d.id===id)),severity:'error'});
  for(const room of rooms.filter(r=>r.kind==='stair'&&!r.areas.length))diagnostics.push({code:'unmodeled-stair-space',message:'楼梯空间没有受支持的真实踏步/平台连接，未生成平面跨越或虚构出口。',objectIds:[room.id],severity:'error'});
  for(const stair of stairs.stairs){try{routes.push(deriveStairRoute(project,stair,rooms,doors,slabs));}catch(error){diagnostics.push({code:'invalid-stair-route',message:error.message,objectIds:[stair.lowerSpaceId,stair.upperSpaceId].filter(id=>rooms.some(r=>r.id===id)),severity:'error'});}}
  return {rooms,doors,stairs,routes,slabs,diagnostics};
}
const referencedIds=data=>[...new Set([...data.nodes.map(n=>n.spaceId),...data.edges.flatMap(e=>[e.spaceId,e.doorId,e.stairId])].filter(Boolean))];
function spatialFingerprint(project,data){return engineeringGeometryFingerprint(project,[...referencedIds(data),...['spaces','walls','openings'].flatMap(k=>project[k].map(o=>o.id)),...['rooms','walls','openings','slabs'].flatMap(k=>(project.bim?.authoring?.[k]??[]).map(o=>o.id)),...project.levels.filter(l=>!project.bim?.suppressedDerivedIds?.includes('slab-'+l.id)).map(l=>'slab-'+l.id),...(project.bim?.elements??[]).filter(e=>['slab','roof','stair'].includes(e.category)).map(e=>e.id)]);}
const roomContains=(room,p)=>room.areas.some(a=>pointInWalkableSpace(p,a.profile,a.holes));
function roomPath(room,a,b){const paths=room.areas.filter(area=>pointInWalkableSpace(a,area.profile,area.holes)&&pointInWalkableSpace(b,area.profile,area.holes)).map(area=>shortestPathInSpace(a,b,area.profile,area.holes));if(!paths.length)throw new RangeError('节点位于不连通的真实楼面或平台区域，未跨越板洞连接');return paths.sort((p,q)=>polylineLength(p)-polylineLength(q))[0];}
const polylineLength=path=>path.slice(1).reduce((sum,p,i)=>sum+dist(p,path[i]),0);

/** Actual floor solids, including authored replacement slab holes. */
function slabBodies(project,stairs){
  const bodies=[],levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b]));
  const add=(id,levelId,g)=>{const l=levels.get(levelId),b=buildings.get(l.buildingId),shift=r=>r.map(p=>[p[0]+b.x,p[1]+b.y]),profile=shift(g.profile),holes=(g.holes??[]).map(shift),vertices=[...profile],offsets=[];for(const h of holes){offsets.push(vertices.length);vertices.push(...h);}const indices=earcut(vertices.flat(),offsets,2),triangles=[];for(let i=0;i<indices.length;i+=3)triangles.push(indices.slice(i,i+3).map(j=>vertices[j]));bodies.push({id,buildingId:b.id,profile,holes,triangles,bounds:[Math.min(...profile.map(p=>p[0])),Math.min(...profile.map(p=>p[1])),Math.max(...profile.map(p=>p[0])),Math.max(...profile.map(p=>p[1]))],bottom:l.elevation+g.z,top:l.elevation+g.z+g.height});};
  for(const level of project.levels){const id='slab-'+level.id;if(project.bim?.suppressedDerivedIds?.includes(id)||phase(project,{id})==='demolished')continue;const b=buildings.get(level.buildingId);add(id,level.id,{profile:rectangle({x:0,y:0,width:b.width,depth:b.depth}),holes:stairs.openings.filter(o=>o.slabId===id).map(rectangle),z:level.height-level.slabThickness,height:level.slabThickness});}
  for(const slab of project.bim?.authoring?.slabs??[])if(phase(project,slab)!=='demolished')add(slab.id,slab.levelId,authoringSlabGeometry(slab,project).geometry);
  for(const slab of (project.bim?.elements??[]).filter(e=>['slab','roof'].includes(e.category)&&phase(project,e)!=='demolished')){
    const g=slab.geometry;if(g.kind==='extrusion')add(slab.id,slab.levelId,g);else if(g.kind==='box'){const angle=g.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle),profile=rectangle({x:0,y:0,width:g.width,depth:g.depth}).map(p=>[g.x+p[0]*c-p[1]*s,g.y+p[0]*s+p[1]*c]);add(slab.id,slab.levelId,{profile,holes:[],z:g.z,height:g.height});}else throw new RangeError('板体几何不支持路线碰撞验证 '+slab.id);
  }if(bodies.reduce((sum,s)=>sum+s.triangles.length,0)>20000)throw new RangeError('楼板碰撞网格超过 20,000 三角形，未截断验证');return bodies;
}
/** Positive-area overlap of a real slab triangle and an axis-aligned stair surface. */
function slabOverSurface(slab,surface){
  const x0=surface.x,x1=x0+surface.width,y0=surface.y,y1=y0+surface.depth;if(slab.bounds[2]<=x0+EPS||slab.bounds[0]>=x1-EPS||slab.bounds[3]<=y0+EPS||slab.bounds[1]>=y1-EPS)return false;
  for(const triangle of slab.triangles){let polygon=triangle;for(const [axis,limit,sign] of [[0,x0,1],[0,x1,-1],[1,y0,1],[1,y1,-1]]){const output=[];for(let i=0;i<polygon.length;i++){const a=polygon[i],b=polygon[(i+1)%polygon.length],insideA=sign*(a[axis]-limit)>=0,insideB=sign*(b[axis]-limit)>=0;if(insideA)output.push(a);if(insideA!==insideB){const t=(limit-a[axis])/(b[axis]-a[axis]);output.push(a.map((v,k)=>v+t*(b[k]-v)));}}polygon=output;if(!polygon.length)break;}if(polygon.length>2){const area=Math.abs(polygon.reduce((sum,p,i)=>sum+cross(p,polygon[(i+1)%polygon.length]),0))/2;if(area>EPS)return true;}}
  return false;
}
const lowestFloor=(project,buildingId)=>Math.min(...project.levels.filter(l=>l.buildingId===buildingId).map(l=>l.elevation));
function floorSupportsPath(project,room,path,slabs){
  if(Math.abs(room.elevation-lowestFloor(project,room.buildingId))<EPS)return true;
  const candidates=slabs.filter(s=>s.buildingId===room.buildingId&&Math.abs(s.top-room.elevation)<EPS);
  return path.slice(1).every((p,i)=>candidates.some(s=>segmentInWalkableSpace(path[i].slice(0,2),p.slice(0,2),s.profile,s.holes)));
}
function segmentCutsSlab(a,b,slab){
  if(Math.max(a[2],b[2])<=slab.bottom+EPS||Math.min(a[2],b[2])>=slab.top-EPS)return false;
  const delta=sub(b,a),parameters=[0,1];if(Math.abs(delta[2])>EPS)for(const z of [slab.bottom,slab.top]){const t=(z-a[2])/delta[2];if(t>0&&t<1)parameters.push(t);}
  for(const ring of [slab.profile,...slab.holes])for(let i=0;i<ring.length;i++){const c=ring[i],d=ring[(i+1)%ring.length],v=sub(d,c),den=cross(delta,v);if(Math.abs(den)<1e-12)continue;const t=cross(sub(c,a),v)/den,u=cross(sub(c,a),delta)/den;if(t>0&&t<1&&u>=-EPS&&u<=1+EPS)parameters.push(t);}
  parameters.sort((x,y)=>x-y);for(let i=1;i<parameters.length;i++){const t=(parameters[i-1]+parameters[i])/2,p=a.map((v,k)=>v+t*delta[k]);if(p[2]>slab.bottom+EPS&&p[2]<slab.top-EPS&&inRing(p,slab.profile,false)&&slab.holes.every(h=>!inRing(p,h,true)))return true;}return false;
}
function deriveStairRoute(project,stair,rooms,doors,slabs){
  if(!['straight','half-turn'].includes(stair.kind))throw new RangeError('此楼梯类型尚未验证 '+stair.id);
  const lower=rooms.find(r=>r.id===stair.lowerSpaceId),upper=rooms.find(r=>r.id===stair.upperSpaceId),entry=doors.find(d=>d.id===stair.entryDoorId),exit=doors.find(d=>d.id===stair.exitDoorId),building=project.buildings.find(b=>b.id===stair.buildingId);
  if(!lower||!upper||!entry||!exit||phase(project,{id:stair.id})==='demolished'||[...stair.flights,...stair.landings].some(p=>phase(project,p)==='demolished'))throw new RangeError('楼梯源空间、门、梯段或平台不存在或已拆除 '+stair.id);
  if(stair.flights.length!==(stair.kind==='straight'?1:2)||stair.floorLandings.length!==2||stair.kind==='half-turn'&&stair.landings.length!==1)throw new RangeError('楼梯梯段与平台定义不完整 '+stair.id);
  const world=p=>[p[0]+building.x,p[1]+building.y,p[2]],path=[],append=p=>{if(!path.length||dist(path.at(-1),p)>EPS)path.push(p);};
  for(let i=0;i<stair.flights.length;i++){
    const f=stair.flights[i],direction=sub(f.end,f.start).slice(0,2),run=Math.hypot(...direction);if(run<EPS||f.boxes.length!==f.treads||f.risers!==f.treads+1)throw new RangeError('实际踏步与梯段参数不一致 '+f.id);const tangent=direction.map(v=>v/run);
    if(i){const landing=stair.landings[i-1],previous=stair.flights[i-1],inward=sub(previous.end,previous.start).slice(0,2),L=Math.hypot(...inward),offset=Math.min(landing.width,landing.depth)/2,p=[previous.end[0]+inward[0]/L*offset,previous.end[1]+inward[1]/L*offset,landing.topElevation],q=[f.start[0]+inward[0]/L*offset,f.start[1]+inward[1]/L*offset,landing.topElevation];if(![p,q,previous.end,f.start].every(p=>pointInWalkableSpace(p,rectangle(landing))))throw new RangeError('折返路径没有落在真实中间平台内 '+stair.id);append(world(p));append(world(q));append(world(f.start));}
    else append(world(f.start));
    for(let step=0;step<f.boxes.length;step++){
      const box=f.boxes[step],z=f.startElevation+(step+1)*f.riserHeight,a=[f.start[0]+tangent[0]*step*f.treadDepth,f.start[1]+tangent[1]*step*f.treadDepth,z],b=[f.start[0]+tangent[0]*(step+1)*f.treadDepth,f.start[1]+tangent[1]*(step+1)*f.treadDepth,z];
      if(box.stepIndex!==step+1||Math.abs(box.z+box.height-z)>EPS||Math.abs(box.topElevation-z)>EPS||![a,b].every(p=>pointInWalkableSpace(p,rectangle(box))))throw new RangeError('路线与实际踏面实体不一致 '+f.id);append(world(a));append(world(b));
    }append(world(f.end));
  }
  if(!roomContains(lower,path[0])||!roomContains(upper,path.at(-1)))throw new RangeError('梯段端点没有连接上下层保留楼面 '+stair.id);
  for(const [room,landing] of [[lower,stair.floorLandings[0]],[upper,stair.floorLandings[1]]]){
    const ring=rectangle(landing).map(p=>world([...p,landing.elevation]));if(!floorSupportsPath(project,room,[...ring,ring[0]],slabs))throw new RangeError('楼梯端部平台未被实际保留楼板支持 '+stair.id);
    for(const slab of slabs.filter(s=>s.buildingId===room.buildingId&&Math.abs(s.top-room.elevation)<EPS))for(const hole of slab.holes)if(hole.some(p=>inRing(p,ring,false)))throw new RangeError('保留楼面平台内存在实际板洞 '+stair.id);
  }
  const host=slabs.find(s=>s.id===stair.opening.slabId);if(!host||!host.holes.some(h=>rectangle(stair.opening).map(p=>[p[0]+building.x,p[1]+building.y]).every(p=>h.some(q=>dist(p,q)<EPS))))throw new RangeError('没有真实楼板开口宿主 '+stair.id);
  let headroom=stair.minimumGeometricHeadroom;const relevantSlabs=slabs.filter(s=>s.buildingId===stair.buildingId),surfaces=[...stair.flights.flatMap(f=>f.boxes),...stair.landings,...stair.floorLandings.map(r=>({...r,z:r.elevation,height:0}))];
  if(relevantSlabs.reduce((sum,s)=>sum+s.triangles.length,0)*surfaces.length>2000000)throw new RangeError('楼梯全净宽楼板检查超过 2,000,000 面对，未截断验证');
  for(const slab of relevantSlabs){if(path.slice(1).some((p,i)=>segmentCutsSlab(path[i],p,slab)))throw new RangeError('楼梯路线穿过真实楼板实体 '+slab.id);for(const surface of surfaces){const top=surface.z+surface.height;if(slab.top>top+EPS&&slabOverSurface(slab,{...surface,x:surface.x+building.x,y:surface.y+building.y}))headroom=Math.min(headroom,Math.max(0,slab.bottom-top));}}
  if(headroom<STAIR_DESIGN_BASIS.minHeadroom-EPS)throw new RangeError('真实楼板占用梯段/平台全净宽，几何净高 '+headroom.toFixed(3)+' m 小于本楼梯核心明确的 '+STAIR_DESIGN_BASIS.minHeadroom+' m 建模假设；未纳入可用路线 '+stair.id);
  const width=Math.min(...stair.flights.map(f=>f.width),...stair.landings.map(l=>Math.min(l.width,l.depth)),...stair.floorLandings.map(l=>Math.min(l.width,l.depth)));
  return {id:stair.id,kind:stair.kind,fromLevelId:stair.fromLevelId,toLevelId:stair.toLevelId,lowerSpaceId:stair.lowerSpaceId,upperSpaceId:stair.upperSpaceId,entryDoorId:stair.entryDoorId,exitDoorId:stair.exitDoorId,slabId:stair.opening.slabId,openingId:stair.opening.id,flightIds:stair.flights.map(f=>f.id),landingIds:stair.landings.map(l=>l.id),riserCount:stair.riserCount,riserHeight:stair.riserHeight,treadDepth:stair.treadDepth,flightWidth:stair.flightWidth,clearWidth:width,headroom,path,length:polylineLength(path),distanceMethod:'逐级踏面水平长度 + 踢面竖向长度 + 真实平台折线；不替代任何规范的量距约定',geometryVerified:true};
}

export function createSpatialRequirements({source,region,effectiveDate,minDoorWidth,minCorridorWidth,maxTravelDistance,minStairWidth,minStairHeadroom,maxRiserHeight,minTreadDepth}){
  const definitions=[['DOOR-WIDTH','门净宽项目要求','door-width',minDoorWidth],['CORRIDOR-WIDTH','路径截面宽度项目要求','corridor-width',minCorridorWidth],['TRAVEL-DISTANCE','指定起点至出口距离要求','travel-distance',maxTravelDistance]];
  for(const [id,name,kind,value] of [['STAIR-WIDTH','梯段及平台净宽项目要求','stair-width',minStairWidth],['STAIR-HEADROOM','楼梯几何净高项目要求','stair-headroom',minStairHeadroom],['RISER-HEIGHT','踏步高度项目上限','riser-height',maxRiserHeight],['TREAD-DEPTH','踏面深度项目下限','tread-depth',minTreadDepth]])if(value!==undefined&&value!==null)definitions.push([id,name,kind,value]);
  return normalizeSpatialRequirements({schemaVersion:1,requirements:definitions.map(([id,name,kind,threshold])=>({id,name,kind,threshold,source,region,effectiveDate}))}).requirements;
}

export function buildSpatialRoutes(input,{exitDoorIds=[],requirements,thresholds}={}){
  const project=normalizeBuildingProject(input),geometry=spatialGeometry(project),{rooms,doors,routes}=geometry;if(!Array.isArray(exitDoorIds)||new Set(exitDoorIds).size!==exitDoorIds.length)throw new RangeError('请明确选择不重复的出口门');for(const id of exitDoorIds)if(!doors.some(d=>d.id===id))throw new RangeError('出口引用的门不存在 '+id);
  const nodes=[],edges=[],diagnostics=[...geometry.diagnostics],roomNodes=new Map(rooms.map(r=>[r.id,[]]));
  for(const room of rooms)for(const [index,area] of room.areas.entries()){const point=interiorPoint(area.profile,area.holes),node={id:'START-'+room.id+(index?'-'+index:''),name:room.name+' · 指定室内起点'+(index?' '+(index+1):''),spaceId:room.id,levelId:room.levelId,position:[...point,room.elevation],kind:'start'};nodes.push(node);roomNodes.get(room.id).push(node);}
  for(const door of doors){const offset=door.thickness/2+.001,sides=[-1,1].map(sign=>[door.centre[0]+sign*door.normal[0]*offset,door.centre[1]+sign*door.normal[1]*offset,door.centre[2]]),adjacent=sides.map(p=>rooms.filter(r=>r.levelId===door.levelId&&roomContains(r,p)));
    if(adjacent.some(list=>list.length>1)){diagnostics.push({code:'ambiguous-door-space',message:'门两侧存在重叠空间，无法确定连接。',objectIds:[door.id],severity:'error'});continue;}
    const pairs=adjacent.map(list=>list[0]??null),isExit=exitDoorIds.includes(door.id);
    if(isExit&&(pairs.filter(Boolean).length!==1||door.wallKind!=='external'||Math.abs(door.centre[2]-lowestFloor(project,door.buildingId))>EPS)){diagnostics.push({code:'invalid-exit-connection',message:'所选出口须连接最低建模楼层的一个空间与外墙外侧；楼上外门不能自动视为地面疏散出口。',objectIds:[door.id],severity:'error'});continue;}
    if(!isExit&&!pairs.every(Boolean)){if(door.wallKind==='internal')diagnostics.push({code:'incomplete-door-space',message:'内部门的两侧空间未完整建模，路线覆盖不完整。',objectIds:[door.id],severity:'warning'});continue;}
    if(pairs[0]&&pairs[0]?.id===pairs[1]?.id){diagnostics.push({code:'door-within-one-space',message:'门两侧被同一空间覆盖，无法确定穿墙拓扑。',objectIds:[door.id],severity:'error'});continue;}
    const endpoints=sides.map((position,i)=>{const room=pairs[i],node={id:'DOORNODE-'+door.id+'-'+i,name:door.name+(room?' · '+room.name:' · 指定出口'),spaceId:room?.id??null,levelId:door.levelId,position,kind:room?'junction':'exit'};nodes.push(node);if(room)roomNodes.get(room.id).push(node);return node;});
    edges.push({id:'PASS-'+door.id,from:endpoints[0].id,to:endpoints[1].id,kind:'door',spaceId:null,doorId:door.id,path:sides,oneWay:false});
  }
  for(const route of routes){
    if(![route.entryDoorId,route.exitDoorId].every(id=>edges.some(e=>e.kind==='door'&&e.doorId===id))){diagnostics.push({code:'stair-door-not-connected',message:'上下层真实楼梯门没有分别连接到建模空间或选定出口，楼梯未纳入连通图。',objectIds:[route.entryDoorId,route.exitDoorId],severity:'error'});continue;}
    const ends=[{spaceId:route.lowerSpaceId,levelId:route.fromLevelId,position:route.path[0]},{spaceId:route.upperSpaceId,levelId:route.toLevelId,position:route.path.at(-1)}].map((value,i)=>{const node={...value,id:'STAIRNODE-'+route.id+'-'+i,name:(i?'上层':'下层')+'楼梯连接 '+route.id,kind:'junction'};nodes.push(node);roomNodes.get(value.spaceId).push(node);return node;});
    edges.push({id:'STAIRPATH-'+route.id,kind:'stair',stairId:route.id,spaceId:null,doorId:null,from:ends[0].id,to:ends[1].id,path:route.path,oneWay:false});
  }
  for(const room of rooms){const points=roomNodes.get(room.id);if(points.length>24)throw new RangeError('单空间导航端口超过 24，未截断计算');for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){
      try{const path=roomPath(room,points[i].position.slice(0,2),points[j].position.slice(0,2)).map(p=>[...p,room.elevation]);edges.push({id:'WALK-'+room.id+'-'+i+'-'+j,from:points[i].id,to:points[j].id,kind:'walk',spaceId:room.id,doorId:null,path,oneWay:false});}
      catch(error){if(room.kind!=='stair'||room.areas.length===1)diagnostics.push({code:'room-route-failed',message:error.message,objectIds:[room.id],severity:'error'});}
    }}
  const data={schemaVersion:1,requirements:requirements??(thresholds?createSpatialRequirements(thresholds):[]),nodes,edges,sourceGeometryHash:null,sourceRevision:project.revision,diagnostics};data.sourceGeometryHash=spatialFingerprint(project,data);
  return normalizeSpatialRequirements(data,project);
}

function crossSectionWidth(point,tangent,room){const normal=[-tangent[1],tangent[0]],values=[];
  for(const ring of [room.profile,...room.holes])for(let i=0;i<ring.length;i++){const a=sub(ring[i],point),b=sub(ring[(i+1)%ring.length],point),u=a[0]*tangent[0]+a[1]*tangent[1],v=b[0]*tangent[0]+b[1]*tangent[1];if((u>0)===(v>0))continue;const t=-u/(v-u),q=a.map((x,j)=>x+t*(b[j]-x));values.push(q[0]*normal[0]+q[1]*normal[1]);}
  values.sort((a,b)=>a-b);for(let i=0;i+1<values.length;i+=2)if(values[i]<=EPS&&values[i+1]>=-EPS)return Math.max(0,values[i+1]-values[i]);return 0;
}
function pathWidth(path,room){let min=Infinity;for(let j=1;j<path.length;j++){const a=path[j-1].slice(0,2),b=path[j].slice(0,2),L=dist(a,b);if(L<EPS)continue;const tangent=sub(b,a).map(x=>x/L),points=[0,1];for(const vertex of [room.profile,...room.holes].flat()){const t=sub(vertex,a).reduce((s,v,i)=>s+v*tangent[i],0)/L;if(t>0&&t<1)points.push(t);}points.sort((x,y)=>x-y);for(let i=1;i<points.length;i++)for(const t of [points[i-1]+(points[i]-points[i-1])*1e-6,(points[i]+points[i-1])/2,points[i]-(points[i]-points[i-1])*1e-6])min=Math.min(min,crossSectionWidth(a.map((x,k)=>x+t*(b[k]-x)),tangent,room));}return Number.isFinite(min)?min:0;}
function doorPathValid(edge,door){if(!door||edge.path.length!==2||edge.path.some(p=>Math.abs(p[2]-door.centre[2])>EPS))return false;const a=sub(edge.path[0],door.centre),b=sub(edge.path[1],door.centre),signed=p=>p[0]*door.normal[0]+p[1]*door.normal[1],u=signed(a),v=signed(b);if(u*v>=0||Math.min(Math.abs(u),Math.abs(v))<door.thickness/2-EPS||Math.max(Math.abs(u),Math.abs(v))>door.thickness/2+.05)return false;const along=p=>p[0]*door.tangent[0]+p[1]*door.tangent[1];return Math.max(Math.abs(along(a)),Math.abs(along(b)))<=door.clearWidth/2+EPS&&door.sill<=EPS;}

export function checkSpatialRequirements(input,{spatial=input.bim?.engineering?.spatial}={}){
  const project=normalizeBuildingProject(input);if(!spatial||!spatial.nodes?.length)return {status:'not-configured',engineeringApproved:false,regulatoryComplianceChecked:false,results:[],routes:[],nodes:[],stairs:[],diagnostics:['请选择出口门并录入带来源的项目阈值。']};const data=normalizeSpatialRequirements(spatial,project),current=spatialFingerprint(project,data);
  if(data.sourceGeometryHash!==current)return {status:'stale',engineeringApproved:false,regulatoryComplianceChecked:false,results:[],routes:[],diagnostics:['空间、门或关联几何已变化（或来源未记录），请重建路线。'],sourceGeometryHash:data.sourceGeometryHash,currentGeometryHash:current};
  const geometry=spatialGeometry(project),{rooms,doors,slabs}=geometry,roomMap=new Map(rooms.map(r=>[r.id,r])),doorMap=new Map(doors.map(d=>[d.id,d])),stairMap=new Map(geometry.routes.map(s=>[s.id,s])),nodeMap=new Map(data.nodes.map(n=>[n.id,n])),diagnostics=[...new Map([...data.diagnostics,...geometry.diagnostics].map(d=>[JSON.stringify(d),d])).values()],validEdges=[],results=[],invalidNodes=new Set();
  for(const node of data.nodes){if(node.spaceId){const room=roomMap.get(node.spaceId);if(!room||node.levelId!==room.levelId||Math.abs(node.position[2]-room.elevation)>EPS||!roomContains(room,node.position)){invalidNodes.add(node.id);diagnostics.push({code:'invalid-navigation-point',message:'导航点不在当前空间的实际楼面或保留平台内。',objectIds:[node.spaceId],severity:'error'});}}else if(node.kind!=='exit'){invalidNodes.add(node.id);diagnostics.push({code:'unhosted-navigation-point',message:'普通导航点必须关联真实空间。',objectIds:[],severity:'error'});}}
  for(const room of rooms)for(const area of room.areas)if(!data.nodes.some(n=>n.spaceId===room.id&&n.kind==='start'&&pointInWalkableSpace(n.position,area.profile,area.holes)))diagnostics.push({code:'missing-room-start',message:room.name+' 的楼面区域没有指定检查起点，不能从结果中忽略。',objectIds:[room.id],severity:'error'});
  const ordered=[...data.edges.filter(e=>e.kind!=='stair'),...data.edges.filter(e=>e.kind==='stair')];
  for(const edge of ordered){let valid=!invalidNodes.has(edge.from)&&!invalidNodes.has(edge.to),width=null,objectId=edge.spaceId??edge.doorId??edge.stairId,room=null,stair=null;const nodes=[nodeMap.get(edge.from),nodeMap.get(edge.to)];
    if(edge.kind==='stair'){
      stair=stairMap.get(edge.stairId);const forward=stair&&nodes[0].spaceId===stair.lowerSpaceId&&nodes[1].spaceId===stair.upperSpaceId,reverse=stair&&nodes[1].spaceId===stair.lowerSpaceId&&nodes[0].spaceId===stair.upperSpaceId,canonical=stair?(reverse?[...stair.path].reverse():stair.path):[];
      valid=valid&&!!stair&&!!(forward||reverse)&&canonical.length===edge.path.length&&canonical.every((p,i)=>dist(p,edge.path[i])<EPS)&&[stair.entryDoorId,stair.exitDoorId].every(id=>validEdges.some(e=>e.kind==='door'&&e.doorId===id));width=stair?.clearWidth??null;
      if(!valid)diagnostics.push({code:'invalid-stair-route',message:'楼梯路径必须逐级匹配当前真实踏步、平台及板洞，并连接上下层已核实的门；直线捷径或缺失连接未纳入路线。',objectIds:objectId?[objectId]:[],severity:'error'});
    }else if(edge.kind==='walk'){
      room=roomMap.get(edge.spaceId);const area=room?.areas.find(a=>edge.path.slice(1).every((p,i)=>segmentInWalkableSpace(edge.path[i],p,a.profile,a.holes)));
      valid=valid&&!!room&&!!area&&nodes.every(n=>n.spaceId===room.id)&&edge.path.every(p=>Math.abs(p[2]-room.elevation)<=EPS)&&floorSupportsPath(project,room,edge.path,slabs);if(valid)width=room.kind==='stair'?area.landingWidth:pathWidth(edge.path,area);
    }else{
      const door=doorMap.get(edge.doorId),adjacent=door?nodes.map(n=>rooms.filter(r=>r.levelId===door.levelId&&roomContains(r,n.position))):[];
      valid=valid&&doorPathValid(edge,door)&&adjacent.length===2&&adjacent.every((r,i)=>nodes[i].spaceId?r.length===1&&r[0].id===nodes[i].spaceId:r.length===0&&nodes[i].kind==='exit'&&door.wallKind==='external'&&Math.abs(door.centre[2]-lowestFloor(project,door.buildingId))<EPS)&&nodes.some(n=>n.spaceId)&&nodes[0].spaceId!==nodes[1].spaceId;width=door?.clearWidth??null;
    }
    if(!valid&&edge.kind!=='stair')diagnostics.push({code:'invalid-navigation-edge',message:'路线没有保持在空间和真实楼面中，或未通过关联门净洞连接实际空间。',objectIds:objectId?[objectId]:[],severity:'error'});
    const length=polylineLength(edge.path);if(valid)validEdges.push({...edge,length,width});
    const kinds=edge.kind==='stair'?['stair-width','stair-headroom','riser-height','tread-depth']:edge.kind==='door'?['door-width']:[room?.kind==='stair'?'stair-width':'corridor-width'];
    for(const req of data.requirements.filter(r=>kinds.includes(r.kind))){const actual=req.kind==='stair-headroom'?stair?.headroom:req.kind==='riser-height'?stair?.riserHeight:req.kind==='tread-depth'?stair?.treadDepth:width,passed=valid&&Number.isFinite(actual)&&(req.kind==='riser-height'?actual<=req.threshold+EPS:actual+EPS>=req.threshold);results.push({requirementId:req.id,requirementName:req.name,objectId,edgeId:edge.id,status:passed?'pass':'fail',actual:actual??null,threshold:req.threshold,unit:'m',source:req.source,region:req.region,effectiveDate:req.effectiveDate,reason:valid?edge.kind==='stair'?'按实际踏面、平台、保留楼板开口及楼梯几何净高计算。':room?.kind==='stair'?'按保留楼面平台的实际净尺寸计算。':'按当前模型净边界、保留楼板与门框计算。':'路径几何或上下层门连接无效。'});}
  }
  const incoming=new Map(data.nodes.map(n=>[n.id,[]]));for(const edge of validEdges){incoming.get(edge.to).push({nodeId:edge.from,edge});if(!edge.oneWay)incoming.get(edge.from).push({nodeId:edge.to,edge});}
  const validExits=new Set();for(const n of data.nodes.filter(n=>n.kind==='exit')){if(n.spaceId===null&&!invalidNodes.has(n.id)&&validEdges.some(e=>e.kind==='door'&&(e.from===n.id||e.to===n.id)&&doorMap.get(e.doorId)?.wallKind==='external'))validExits.add(n.id);else diagnostics.push({code:'invalid-exit-node',message:'出口节点必须位于最低建模楼层已验证外墙门的外侧，不能用室内点或楼上外门替代。',objectIds:n.spaceId?[n.spaceId]:[],severity:'error'});}
  const distances=new Map(data.nodes.map(n=>[n.id,validExits.has(n.id)?0:Infinity])),next=new Map(),visited=new Set();for(let k=0;k<data.nodes.length;k++){let current=null;for(const n of data.nodes)if(!visited.has(n.id)&&(current===null||distances.get(n.id)<distances.get(current)))current=n.id;if(current===null||!Number.isFinite(distances.get(current)))break;visited.add(current);for(const link of incoming.get(current)){const candidate=distances.get(current)+link.edge.length;if(candidate<distances.get(link.nodeId)-1e-10){distances.set(link.nodeId,candidate);next.set(link.nodeId,{nodeId:current,edgeId:link.edge.id});}}}
  const routes=data.nodes.filter(n=>n.kind==='start').map(n=>{const routeNodes=[n.id],routeEdges=[];let id=n.id;for(let k=0;k<data.nodes.length&&next.has(id);k++){const link=next.get(id);routeEdges.push(link.edgeId);routeNodes.push(link.nodeId);id=link.nodeId;}return {startId:n.id,spaceId:n.spaceId,levelId:n.levelId,name:n.name,reachable:Number.isFinite(distances.get(n.id)),distance:Number.isFinite(distances.get(n.id))?distances.get(n.id):null,exitId:nodeMap.get(id)?.kind==='exit'?id:null,nodeIds:routeNodes,edgeIds:routeEdges};});
  for(const route of routes){if(!route.reachable)diagnostics.push({code:'no-exit-route',message:route.name+' 未连接到明确选择的出口。',objectIds:route.spaceId?[route.spaceId]:[],severity:'error'});for(const req of data.requirements.filter(r=>r.kind==='travel-distance'))results.push({requirementId:req.id,requirementName:req.name,objectId:route.spaceId,startId:route.startId,status:route.reachable&&route.distance<=req.threshold+EPS?'pass':'fail',actual:route.distance,threshold:req.threshold,unit:'m',source:req.source,region:req.region,effectiveDate:req.effectiveDate,reason:route.reachable?'按经几何校核的路线图求最短距离。':'未找到可用出口路线。'});}
  const hasFailure=results.some(r=>r.status==='fail')||diagnostics.some(d=>d.severity==='error');
  return {status:!data.requirements.length||!data.nodes.length?'not-configured':hasFailure?'failed':diagnostics.length?'incomplete':'passed',engineeringApproved:false,regulatoryComplianceChecked:false,sourceRevision:data.sourceRevision,currentRevision:project.revision,sourceGeometryHash:data.sourceGeometryHash,currentGeometryHash:current,summary:{requirements:data.requirements.length,nodes:data.nodes.length,edges:validEdges.length,stairs:validEdges.filter(e=>e.kind==='stair').length,starts:routes.length,reachable:routes.filter(r=>r.reachable).length,passed:results.filter(r=>r.status==='pass').length,failed:results.filter(r=>r.status==='fail').length},results,routes,nodes:data.nodes,edges:validEdges,stairs:geometry.routes.filter(s=>validEdges.some(e=>e.stairId===s.id)),disconnectedLevelIds:[...new Set(routes.filter(r=>!r.reachable).map(r=>r.levelId))],diagnostics,limitations:['阈值来自用户指定的项目要求；未加载法定规范或作审签结论。','自动起点是空间内选定点，不代表每个房间的最不利占用点。','空间路径避开多边形内洞并检查上层楼板支持；最低楼层采用模型楼面基准，外门以该最低建模楼层为出口基准，室外安全集散区域未建模。','楼梯只支持本核心的直跑与双跑折返，距离按逐级踏面、踢面和真实平台折线计算；不替代任何规范的楼梯量距约定。','家具、移动障碍物、门扇开启占用、栏杆、梁/设备净高占用、烟气与人员动力学未参与。']};
}
