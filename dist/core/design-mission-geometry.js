/** Mission geometry predicates operate on canonical walls, openings and spaces.
 * They deliberately do not infer daylight, fire or accessibility compliance.
 */
import {openingSegment,wallLength} from './building-project.js';
import {deriveStairGeometry} from './building-stairs.js';

const EPS=1e-5;
const near=(a,b)=>Math.abs(a-b)<EPS;
const round=n=>Math.round(n*1e9)/1e9;
const circulation=new Set(['circulation','lobby','stair','lift']);
const area=s=>s.width*s.depth;
const intervalOverlap=(a,b)=>Math.min(a[1],b[1])-Math.max(a[0],b[0]);

export function missionGeometryContext(project){
  return {project,buildings:new Map(project.buildings.map(v=>[v.id,v])),levels:new Map(project.levels.map(v=>[v.id,v])),walls:new Map(project.walls.map(v=>[v.id,v]))};
}

export function missionOpeningTouchesSpace(space,wall,opening){
  if(space.levelId!==wall.levelId)return false;
  const s=openingSegment(wall,opening),h=wall.thickness/2;
  if(near(s.y1,s.y2))return (near(space.y,s.y1+h)||near(space.y+space.depth,s.y1-h))&&Math.min(s.x1,s.x2)>=space.x-EPS&&Math.max(s.x1,s.x2)<=space.x+space.width+EPS;
  return (near(space.x,s.x1+h)||near(space.x+space.width,s.x1-h))&&Math.min(s.y1,s.y2)>=space.y-EPS&&Math.max(s.y1,s.y2)<=space.y+space.depth+EPS;
}

/** An exterior tag alone is insufficient: the wall must lie on this envelope. */
export function missionWallFace(context,wall){
  if(wall.kind!=='external')return null;
  const level=context.levels.get(wall.levelId),building=context.buildings.get(level?.buildingId);
  if(!building)return null;
  const h=wall.thickness/2;
  let axis,sign,fixed,start,end;
  if(near(wall.y1,wall.y2)){
    axis='x';sign=near(wall.y1-h,0)?-1:near(wall.y1+h,building.depth)?1:0;
    fixed=building.y+wall.y1+sign*h;start=building.x+Math.min(wall.x1,wall.x2);end=building.x+Math.max(wall.x1,wall.x2);
  }else{
    axis='y';sign=near(wall.x1-h,0)?-1:near(wall.x1+h,building.width)?1:0;
    fixed=building.x+wall.x1+sign*h;start=building.y+Math.min(wall.y1,wall.y2);end=building.y+Math.max(wall.y1,wall.y2);
  }
  return sign?{wall,level,building,axis,sign,fixed,start,end}:null;
}

function subtractIntervals(intervals,block){
  const result=[];
  for(const [a,b] of intervals){if(block[1]<=a+EPS||block[0]>=b-EPS){result.push([a,b]);continue;}if(block[0]>a+EPS)result.push([a,Math.min(b,block[0])]);if(block[1]<b-EPS)result.push([Math.max(a,block[1]),b]);}
  return result;
}

function openingWorldInterval(face,opening){
  const segment=openingSegment(face.wall,opening),base=face.axis==='x'?face.building.x:face.building.y;
  return face.axis==='x'?[base+Math.min(segment.x1,segment.x2),base+Math.max(segment.x1,segment.x2)]:[base+Math.min(segment.y1,segment.y2),base+Math.max(segment.y1,segment.y2)];
}

/** Adjacent solid envelopes occlude windows and are not exterior door exits. */
export function missionExposedIntervals(context,face,interval,z0,z1){
  let exposed=[interval];
  const blockedBy=[];
  for(const building of context.project.buildings){
    if(building.id===face.building.id)continue;
    const levels=context.project.levels.filter(l=>l.buildingId===building.id);
    if(!levels.some(l=>Math.min(z1,l.elevation+l.height)-Math.max(z0,l.elevation)>EPS))continue;
    const probe=face.fixed+face.sign*.001;
    const inside=face.axis==='x'?probe>building.y-EPS&&probe<building.y+building.depth+EPS:probe>building.x-EPS&&probe<building.x+building.width+EPS;
    if(!inside)continue;
    const block=face.axis==='x'?[building.x,building.x+building.width]:[building.y,building.y+building.depth];
    if(exposed.some(v=>intervalOverlap(v,block)>EPS))blockedBy.push(building.id);
    exposed=subtractIntervals(exposed,block);
  }
  return {intervals:exposed,blockedBy};
}

function roomFaceInterval(face,space){
  if(space.levelId!==face.wall.levelId)return null;
  const wall=face.wall,h=wall.thickness/2;
  if(face.axis==='x'){
    if(!near(face.sign<0?space.y:space.y+space.depth,wall.y1-face.sign*h))return null;
    return [Math.max(face.start,face.building.x+space.x),Math.min(face.end,face.building.x+space.x+space.width)];
  }
  if(!near(face.sign<0?space.x:space.x+space.width,wall.x1-face.sign*h))return null;
  return [Math.max(face.start,face.building.y+space.y),Math.min(face.end,face.building.y+space.y+space.depth)];
}

export function inspectMissionExteriorWindows(project,programIds){
  const context=missionGeometryContext(project),required=new Set(programIds),windows=project.openings.filter(o=>o.kind==='window');
  return project.spaces.filter(s=>required.has(s.programId)).map(space=>{
    const valid=[],rejected=[];
    for(const opening of windows){
      const wall=context.walls.get(opening.wallId);if(!missionOpeningTouchesSpace(space,wall,opening))continue;
      const face=missionWallFace(context,wall);
      if(!face){rejected.push({openingId:opening.id,reason:'host-not-envelope'});continue;}
      const exposed=missionExposedIntervals(context,face,openingWorldInterval(face,opening),face.level.elevation+opening.sill,face.level.elevation+opening.sill+opening.height);
      const width=exposed.intervals.reduce((n,v)=>n+v[1]-v[0],0);
      if(width>=.2-EPS)valid.push({openingId:opening.id,wallId:wall.id,exposedWidth:round(width),openingHeight:opening.height,exposedArea:round(width*opening.height),blockedBy:exposed.blockedBy});
      else rejected.push({openingId:opening.id,reason:'adjacent-building-occlusion',blockedBy:exposed.blockedBy});
    }
    return {spaceId:space.id,programId:space.programId,levelId:space.levelId,status:valid.length?'pass':'fail',windows:valid,rejected,area:round(area(space))};
  });
}

const link=(graph,a,b)=>{graph.get(a)?.add(b);graph.get(b)?.add(a);};
function reachable(graph,seeds){const visited=new Set(seeds),queue=[...seeds];for(let i=0;i<queue.length;i++)for(const id of graph.get(queue[i])??[])if(!visited.has(id)){visited.add(id);queue.push(id);}return visited;}

/** Uses actual matched openings at touching wings and actually derived stairs. */
export function inspectMissionConnectivity(project){
  const context=missionGeometryContext(project),graph=new Map(project.spaces.map(s=>[s.id,new Set()])),sharedGraph=new Map(project.spaces.filter(s=>circulation.has(s.kind)).map(s=>[s.id,new Set()])),exits=new Set(),portals=[],pairedPortals=[],blockedExteriorDoors=[];
  const connect=(a,b)=>{link(graph,a.id,b.id);if(circulation.has(a.kind)&&circulation.has(b.kind))link(sharedGraph,a.id,b.id);};
  for(const opening of project.openings.filter(o=>o.kind==='door')){
    const wall=context.walls.get(opening.wallId),spaces=project.spaces.filter(s=>missionOpeningTouchesSpace(s,wall,opening));
    for(let i=0;i<spaces.length;i++)for(let j=i+1;j<spaces.length;j++)connect(spaces[i],spaces[j]);
    const face=missionWallFace(context,wall);if(!face||!spaces.length)continue;
    const interval=openingWorldInterval(face,opening),z0=face.level.elevation,z1=z0+opening.height;
    const exposed=missionExposedIntervals(context,face,interval,z0,z1),clearWidth=exposed.intervals.reduce((n,v)=>n+v[1]-v[0],0);
    const ground=!project.levels.some(l=>l.buildingId===face.building.id&&l.elevation<face.level.elevation-EPS);
    if(ground&&clearWidth>=opening.width-EPS)for(const space of spaces)exits.add(space.id);
    if(clearWidth<opening.width-EPS)blockedExteriorDoors.push({openingId:opening.id,buildingIds:exposed.blockedBy});
    portals.push({opening,face,spaces,interval,z0,z1});
  }
  for(let i=0;i<portals.length;i++)for(let j=i+1;j<portals.length;j++){
    const a=portals[i],b=portals[j];
    if(a.face.building.id===b.face.building.id||a.face.axis!==b.face.axis||a.face.sign===b.face.sign||!near(a.face.fixed,b.face.fixed)||!near(a.z0,b.z0))continue;
    const clearWidth=intervalOverlap(a.interval,b.interval);if(clearWidth<Math.min(a.opening.width,b.opening.width)-EPS)continue;
    for(const sa of a.spaces)for(const sb of b.spaces)connect(sa,sb);
    pairedPortals.push({openingIds:[a.opening.id,b.opening.id],buildingIds:[a.face.building.id,b.face.building.id],spaceIds:[...a.spaces,...b.spaces].map(s=>s.id),clearWidth:round(clearWidth),clearHeight:Math.min(a.opening.height,b.opening.height),elevation:a.z0,circulationOnly:a.spaces.some(s=>circulation.has(s.kind))&&b.spaces.some(s=>circulation.has(s.kind))});
  }
  const stairs=deriveStairGeometry(project);
  for(const stair of stairs.stairs){link(graph,stair.lowerSpaceId,stair.upperSpaceId);link(sharedGraph,stair.lowerSpaceId,stair.upperSpaceId);}
  const fromOutside=reachable(graph,exits),remaining=new Set(sharedGraph.keys()),components=[];
  while(remaining.size){const component=reachable(sharedGraph,[remaining.values().next().value]);for(const id of component)remaining.delete(id);const spaces=project.spaces.filter(s=>component.has(s.id));components.push({spaceIds:[...component],buildingIds:[...new Set(spaces.map(s=>context.levels.get(s.levelId).buildingId))]});}
  components.sort((a,b)=>b.buildingIds.length-a.buildingIds.length||b.spaceIds.length-a.spaceIds.length);
  return {accessibleSpaceIds:[...fromOutside],inaccessibleProgramSpaceIds:project.spaces.filter(s=>s.programId&&!fromOutside.has(s.id)).map(s=>s.id),exteriorExitSpaceIds:[...exits],pairedPortals,blockedExteriorDoors,components,connectedBuildingCount:components[0]?.buildingIds.length??0,requiredBuildingCount:project.buildings.length,stairConnectionCount:stairs.stairs.length,stairChecks:stairs.checks};
}

function canEditWall(project,wall){
  const level=project.levels.find(l=>l.id===wall.levelId),building=project.buildings.find(b=>b.id===level?.buildingId);
  return !wall.locked&&!level?.locked&&!building?.locked;
}
function availableOpeningIntervals(project,face,interval){
  let available=[[interval[0]+.1,interval[1]-.1]];
  for(const opening of project.openings.filter(o=>o.wallId===face.wall.id)){const current=openingWorldInterval(face,opening);available=subtractIntervals(available,[current[0]-.1,current[1]+.1]);}
  return available.filter(v=>v[1]-v[0]>=.6).sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]));
}
function addOpening(project,face,interval,kind,id){
  let stableId=id;for(let n=2;project.openings.some(o=>o.id===stableId);n++)stableId=id+'-'+n;
  const width=Math.min(kind==='window'?2.4:1.2,interval[1]-interval[0]),center=(interval[0]+interval[1])/2,worldStart=face.axis==='x'?face.building.x+face.wall.x1:face.building.y+face.wall.y1;
  const direction=face.axis==='x'?Math.sign(face.wall.x2-face.wall.x1):Math.sign(face.wall.y2-face.wall.y1),offset=direction>0?center-width/2-worldStart:worldStart-center-width/2;
  const sill=kind==='window'?.9:0,height=Math.min(kind==='window'?1.6:2.2,face.wall.height-sill);
  if(height<.2||offset<0||offset+width>wallLength(face.wall)+EPS)return null;
  const opening={id:stableId,name:kind==='window'?'任务修复 · 直接外窗':'任务修复 · 翼间连接门',wallId:face.wall.id,kind,offset:round(offset),width:round(width),height:round(height),sill,locked:false};
  project.openings.push(opening);return opening;
}

/** Real, local source edits. If no exposed host exists, the unmet room remains. */
export function repairMissionGeometry(input,programIds){
  const project=structuredClone(input),operations=[],unresolved=[],context=missionGeometryContext(project);
  for(const result of inspectMissionExteriorWindows(project,programIds).filter(v=>v.status==='fail')){
    const space=project.spaces.find(s=>s.id===result.spaceId);
    if(space.locked){unresolved.push({spaceId:space.id,reason:'locked-space'});continue;}
    const choices=[];
    for(const wall of project.walls){
      if(!canEditWall(project,wall))continue;
      const face=missionWallFace(context,wall);if(!face)continue;
      const roomInterval=roomFaceInterval(face,space);if(!roomInterval||roomInterval[1]-roomInterval[0]<.6)continue;
      const exposed=missionExposedIntervals(context,face,roomInterval,face.level.elevation+.9,face.level.elevation+Math.min(2.5,wall.height));
      for(const span of exposed.intervals)for(const available of availableOpeningIntervals(project,face,span))choices.push({face,available});
    }
    choices.sort((a,b)=>(b.available[1]-b.available[0])-(a.available[1]-a.available[0])||a.face.wall.id.localeCompare(b.face.wall.id));
    const choice=choices[0],opening=choice?addOpening(project,choice.face,choice.available,'window',space.id+'-MW'):null;
    if(opening)operations.push({op:'add-opening',reason:'missing-direct-exterior-window',spaceId:space.id,objectId:opening.id,value:structuredClone(opening)});
    else unresolved.push({spaceId:space.id,reason:'no-unlocked-exposed-host-wall'});
  }
  // Add paired doors only where two actual circulation spaces meet at same-level
  // abutting envelope faces. Adjacency or a door on just one wall never suffices.
  const faces=project.walls.filter(w=>canEditWall(project,w)).map(w=>missionWallFace(context,w)).filter(Boolean),existing=inspectMissionConnectivity(project).pairedPortals;
  for(let i=0;i<faces.length;i++)for(let j=i+1;j<faces.length;j++){
    const a=faces[i],b=faces[j];
    if(a.building.id===b.building.id||a.axis!==b.axis||a.sign===b.sign||!near(a.fixed,b.fixed)||!near(a.level.elevation,b.level.elevation))continue;
    if(existing.some(v=>near(v.elevation,a.level.elevation)&&v.buildingIds.includes(a.building.id)&&v.buildingIds.includes(b.building.id)&&v.circulationOnly))continue;
    const aa=project.spaces.filter(s=>circulation.has(s.kind)&&!s.locked).map(s=>({space:s,span:roomFaceInterval(a,s)})).filter(v=>v.span),bb=project.spaces.filter(s=>circulation.has(s.kind)&&!s.locked).map(s=>({space:s,span:roomFaceInterval(b,s)})).filter(v=>v.span);
    let added=false;
    for(const sa of aa){for(const sb of bb){
      let candidates=[[Math.max(sa.span[0],sb.span[0]),Math.min(sa.span[1],sb.span[1])]];
      candidates=candidates.flatMap(v=>availableOpeningIntervals(project,a,v)).flatMap(v=>availableOpeningIntervals(project,b,[v[0]-.1,v[1]+.1]));
      const span=candidates.find(v=>v[1]-v[0]>=.9);if(!span)continue;
      const doorA=addOpening(project,a,span,'door',a.wall.id+'-MD'),doorB=addOpening(project,b,span,'door',b.wall.id+'-MD');
      if(doorA&&doorB){operations.push({op:'add-paired-doors',reason:'missing-modeled-indoor-wing-connection',objectIds:[doorA.id,doorB.id],spaceIds:[sa.space.id,sb.space.id],values:[structuredClone(doorA),structuredClone(doorB)]});existing.push({elevation:a.level.elevation,buildingIds:[a.building.id,b.building.id],circulationOnly:true});added=true;break;}
      if(doorA&&!doorB)project.openings=project.openings.filter(o=>o.id!==doorA.id);
    }if(added)break;}
  }
  if(operations.length){project.revision=input.revision+1;project.provenance.geometryReviewed=false;}
  return {project,operations,unresolved};
}
