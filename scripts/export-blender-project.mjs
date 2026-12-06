/** Artifact-only facade study. Does not alter the runtime or the frozen source taskbook. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {normalizeBuildingProject,analyzeBuildingProject} from '../dist/core/building-project.js';
import {analyzeBuildingDesignQuality} from '../dist/core/building-quality.js';
import {buildingMesh,exportBuildingOBJ,exportBuildingIFC,serializeBuildingProject} from '../dist/core/building-io.js';
import {deriveStairGeometry} from '../dist/core/building-stairs.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dir=path.join(root,'artifacts/blender-source');
fs.mkdirSync(dir,{recursive:true});
const stem='courtyard-learning-centre',name=stem+'.presentation',eps=1e-6;
const sourcePath=path.join(root,'examples',stem+'.tensorarchitect-building.json');
const sourceBytes=fs.readFileSync(sourcePath);
const source=JSON.parse(sourceBytes);
const project=structuredClone(source);
const levels=new Map(project.levels.map(v=>[v.id,v])),buildings=new Map(project.buildings.map(v=>[v.id,v]));
const overlap=(a,b)=>Math.min(a[1],b[1])-Math.max(a[0],b[0]);
const subtract=(spans,cuts)=>cuts.reduce((out,cut)=>out.flatMap(s=>{
  if(overlap(s,cut)<=eps)return [s];
  return [[s[0],Math.min(s[1],cut[0])],[Math.max(s[0],cut[1]),s[1]]].filter(a=>a[1]-a[0]>eps);
}),spans);
function frame(w){
  const level=levels.get(w.levelId),b=buildings.get(level.buildingId),horizontal=Math.abs(w.y2-w.y1)<eps;
  if(horizontal?w.x2<w.x1:w.y2<w.y1)throw new Error('This artifact exporter expects the existing positive-axis wall orientation.');
  const low=horizontal?w.y1<b.depth/2:w.x1<b.width/2;
  const alongOrigin=horizontal?w.x1:w.y1,worldAlong=(horizontal?b.x:b.y)+alongOrigin;
  const boundary=horizontal?b.y+(low?0:b.depth):b.x+(low?0:b.width);
  const length=horizontal?w.x2-w.x1:w.y2-w.y1;
  const blocked=[];
  for(const other of project.buildings){
    if(other.id===b.id)continue;
    const lo=horizontal?other.y:other.x,hi=lo+(horizontal?other.depth:other.width);
    const crosses=low?lo<boundary-eps&&hi>=boundary-eps:lo<=boundary+eps&&hi>boundary+eps;
    const verticallyPresent=project.levels.some(l=>l.buildingId===other.id&&l.elevation<level.elevation+w.height-eps&&l.elevation+l.height>level.elevation+eps);
    if(!crosses||!verticallyPresent)continue;
    const start=(horizontal?other.x:other.y)-worldAlong,end=start+(horizontal?other.width:other.depth);
    if(overlap([0,length],[start,end])>eps)blocked.push([Math.max(0,start),Math.min(length,end)]);
  }
  return {level,b,horizontal,low,alongOrigin,length,blocked,exposed:subtract([[0,length]],blocked)};
}
function roomSpan(w,s,f){
  if(s.levelId!==w.levelId)return null;
  const inside=f.horizontal?w.y1+(f.low?1:-1)*w.thickness/2:w.x1+(f.low?1:-1)*w.thickness/2;
  const edge=f.horizontal?(f.low?s.y:s.y+s.depth):(f.low?s.x:s.x+s.width);
  if(Math.abs(edge-inside)>eps)return null;
  const start=(f.horizontal?s.x:s.y)-f.alongOrigin;
  return [start,start+(f.horizontal?s.width:s.depth)];
}
const frames=new Map(project.walls.filter(w=>w.kind==='external').map(w=>[w.id,frame(w)]));
const originalBlocked=source.openings.filter(o=>o.kind==='window'&&frames.get(o.wallId)?.blocked.some(b=>overlap([o.offset,o.offset+o.width],b)>eps));
const contactDoors=source.openings.filter(o=>o.kind==='door'&&frames.get(o.wallId)?.blocked.some(b=>overlap([o.offset,o.offset+o.width],b)>eps));
project.openings=project.openings.filter(o=>o.kind!=='window');
const windowRooms=new Map();
for(const w of project.walls.filter(w=>w.kind==='external')){
  const f=frames.get(w.id),doors=project.openings.filter(o=>o.wallId===w.id&&o.kind==='door').map(o=>[o.offset-.2,o.offset+o.width+.2]);
  let serial=0;
  for(const space of project.spaces){
    const span=roomSpan(w,space,f);if(!span)continue;
    const roomSpanInset=[span[0]+.25,span[1]-.25];
    if(roomSpanInset[1]-roomSpanInset[0]<2.2)continue;
    const exposed=f.exposed.map(s=>[Math.max(s[0]+.25,roomSpanInset[0]),Math.min(s[1]-.25,roomSpanInset[1])]).filter(s=>s[1]-s[0]>=2.2);
    for(const segment of subtract(exposed,doors)){
      const length=segment[1]-segment[0];if(length<2.2)continue;
      const count=Math.max(1,Math.floor((length+.65)/3.05)),width=Math.min(2.6,(length-.65*(count-1))/count);
      if(width<2.2)continue;
      const gap=(length-width*count)/(count+1);
      for(let i=0;i<count;i++){
        const id='F-'+w.id+'-'+String(++serial).padStart(3,'0');
        project.openings.push({id,name:'原创外窗研究 '+id,wallId:w.id,kind:'window',offset:segment[0]+gap+i*(width+gap),width,height:2.45,sill:.65,locked:false});
        windowRooms.set(id,space.id);
      }
    }
  }
}
project.name=source.name+' · 真实外墙开窗深化假设';
project.revision=source.revision+1;
project.provenance.note+=' 本衍生文件仅替换外窗：按房间外墙邻接与其他翼部遮挡筛选真实外露墙面；窗宽2.2–2.6m、高2.45m、窗台0.65m为原创深化假设，非采光或法规计算。保留原任务书、房间、墙、门、楼梯和备用空间。';
const p=normalizeBuildingProject(project);
for(const field of ['site','buildings','levels','program','spaces','walls','constraints','designProfile']){
  if(JSON.stringify(p[field])!==JSON.stringify(source[field]))throw new Error('Frozen source field changed: '+field);
}
const rooms=p.spaces.filter(s=>s.programId), roomMetrics=rooms.map(s=>({id:s.id,name:s.name,programId:s.programId,levelId:s.levelId,width:s.width,depth:s.depth,area:s.width*s.depth,aspectRatio:Math.max(s.width,s.depth)/Math.min(s.width,s.depth),exteriorWindowIds:[...windowRooms].filter(([id,room])=>room===s.id).map(([id])=>id)}));
const blockedAfter=p.openings.filter(o=>o.kind==='window'&&frames.get(o.wallId)?.blocked.some(b=>overlap([o.offset,o.offset+o.width],b)>eps));
if(blockedAfter.length)throw new Error('Window still intersects another wing footprint.');
const analysis=analyzeBuildingProject(p),quality=analyzeBuildingDesignQuality(p),stairs=deriveStairGeometry(p),mesh=buildingMesh(p);
if(analysis.checks.some(c=>c.status==='fail'&&c.source==='geometry'))throw new Error('Facade source introduced invalid geometry.');
const report={
  description:'New facade development hypothesis of a newly created original learning-centre study. Not a surveyed building, primary-school completeness claim or original famous-building reconstruction.',
  sourceFile:sourcePath,engineeringApproved:false,
  designChoice:{selectedClassrooms:24,selectedSpecialistRooms:6,classroomAreaM2:68,specialistAreaM2:90,learnersPerClass:24,reason:'36+8 was rejected by the bounded strip search. The original 24+6 new-design hypothesis is retained; no demand or footprint is changed to improve an acceptance result.'},
  reserveUse:{areaM2:quality.reserveAreaM2,status:'unassigned-in-canonical-project',optionalVisualizationHypothesis:'reading lounges / shared learning halls; not added to or counted as satisfied taskbook requirements'},
  windows:{before:source.openings.filter(o=>o.kind==='window').length,after:p.openings.filter(o=>o.kind==='window').length,originalWindowsAtWingContacts:originalBlocked.map(o=>o.id),newWindowsAtWingContacts:blockedAfter.map(o=>o.id),windowToSpace:Object.fromEntries(windowRooms)},
  originalDoorsAtWingContacts:contactDoors.map(o=>o.id),
  originalDoorsPreserved:source.openings.filter(o=>o.kind==='door').every(o=>p.openings.some(n=>JSON.stringify(n)===JSON.stringify(o))),
  programRoomMetrics:roomMetrics,
  roomsWithoutDirectExteriorWindows:roomMetrics.filter(s=>!s.exteriorWindowIds.length).map(s=>s.id),
  limitation:'Several source rooms are internal after recognizing adjoining wings; do not describe their daylight as verified. Cross-wing internal circulation, professional daylight/ventilation and room proportion review remain unresolved.'
};
const exports=[
 [name+'.tensorarchitect-building.json',serializeBuildingProject(p)],
 [name+'.mesh.json',JSON.stringify(mesh,null,2)+'\n'],
 [name+'.stairs.json',JSON.stringify(stairs,null,2)+'\n'],
 [name+'.analysis.json',JSON.stringify({analysis,quality,facadeAudit:report},null,2)+'\n'],
 [name+'.obj',exportBuildingOBJ(p)],
 [name+'.ifc',exportBuildingIFC(p)],
 [name+'.facade-audit.json',JSON.stringify(report,null,2)+'\n']
];
const files=exports.map(([file,content])=>{fs.writeFileSync(path.join(dir,file),content);return {name:file,path:path.join(dir,file),bytes:Buffer.byteLength(content),sha256:crypto.createHash('sha256').update(content).digest('hex')};});
const classroomMetrics=roomMetrics.filter(s=>s.programId.endsWith('-class'));
const manifest={kind:'blender-presentation-source',generatedAt:new Date().toISOString(),sourcePath,sourceSha256:crypto.createHash('sha256').update(sourceBytes).digest('hex'),generator:'scripts/export-blender-project.mjs',sourceIsNewDesignHypothesis:true,sourceIsSurveyedBuilding:false,engineeringApproved:false,units:'m',axes:'x/y horizontal; z up; project local walls/spaces are building-local; level z is project-absolute; mesh vertices already include building x/y once.',site:p.site,buildings:p.buildings,levels:p.levels,counts:{buildings:p.buildings.length,levels:p.levels.length,spaces:p.spaces.length,programRooms:rooms.length,walls:p.walls.length,doors:p.openings.filter(o=>o.kind==="door").length,windows:p.openings.filter(o=>o.kind==="window").length,stairs:stairs.stairs.length,flights:stairs.stairs.reduce((n,s)=>n+s.flights.length,0),landings:stairs.stairs.reduce((n,s)=>n+s.landings.length,0),slabOpenings:stairs.openings.length,meshVertices:mesh.vertices.length,meshFaces:mesh.faces.length},analysisSummary:analysis.summary,quality:{status:quality.status,maxAbsoluteRelativeDeviationPercent:quality.maxAbsoluteRelativeDeviationPercent,reserveAreaM2:quality.reserveAreaM2},windowStudy:{sill:.65,height:2.45,widthRange:[2.2,2.6],roomMarginMinimum:.25,doorMarginMinimum:.2,oldWindowContacts:originalBlocked.length,newWindowContacts:blockedAfter.length,contactDoorIds:contactDoors.map(o=>o.id),programRoomsWithoutExteriorWindows:report.roomsWithoutDirectExteriorWindows.length},roomProportions:{allPrograms:{minimumEdge:Math.min(...rooms.map(s=>Math.min(s.width,s.depth))),maximumAspectRatio:Math.max(...roomMetrics.map(s=>s.aspectRatio))},classrooms:{minimumEdge:Math.min(...classroomMetrics.map(s=>Math.min(s.width,s.depth))),maximumAspectRatio:Math.max(...classroomMetrics.map(s=>s.aspectRatio))}},remainingLimits:[report.limitation,'No frames, mullions, shades, railings, finish construction, roof drainage, furniture or landscaping in this source mesh.','No architectural daylight, ventilation, fire, structure, accessibility or MEP approval.','Unassigned spaces stay unassigned in the canonical taskbook. Reading/shared learning use may only be a separately labelled visualization assumption.'],files};
fs.writeFileSync(path.join(dir,name+'.manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({name,counts:{buildings:p.buildings.length,levels:p.levels.length,spaces:p.spaces.length,programRooms:rooms.length,walls:p.walls.length,doors:p.openings.filter(o=>o.kind==='door').length,windows:p.openings.filter(o=>o.kind==='window').length,stairs:stairs.stairs.length,vertices:mesh.vertices.length,faces:mesh.faces.length},summary:analysis.summary,originalWindowsAtWingContacts:originalBlocked.length,roomsWithoutExteriorWindows:report.roomsWithoutDirectExteriorWindows.length,minProgramRoomEdge:Math.min(...rooms.map(s=>Math.min(s.width,s.depth))),maxProgramRoomAspect:Math.max(...roomMetrics.map(s=>s.aspectRatio)),files:files.map(f=>f.name)},null,2));
