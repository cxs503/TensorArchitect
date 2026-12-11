/** Explicit rectangular ceiling exclusions versus selected live mechanical box geometry. */
import {checkJSON,clone,plain,rows,id,text,finite,unique,hashJSON} from '../production-data.js';
import {measureRoomHorizontalFinishes} from '../interiors/room-horizontal-finishes.js';
const EPS=1e-8;
const index=(list,label,max)=>{const a=rows(list,label,max);unique(a.map(v=>id(v?.id,label)),label);return new Map(a.map(v=>[v.id,v]));};
export async function checkCeilingOpeningEquipment(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','finishOptions','pairs'],'ceiling opening coordination');
  const {project,finishOptions}=input;
  if(project.schemaVersion!==2)throw new RangeError('normalized BIM v2 required');
  const finish=await measureRoomHorizontalFinishes(project,finishOptions);
  const spaces=index(project.spaces,'space',500),levels=index(project.levels,'level',100),buildings=index(project.buildings,'building',100),elements=index(project.bim?.elements,'element',3600),systems=index(project.bim?.systems,'system',1000);
  const openings=new Map();
  for(const r of finish.rooms)for(const h of r.ceiling.exclusions)openings.set(JSON.stringify([r.spaceId,h.id]),{r,h});
  const pairs=rows(input.pairs,'pairs',100);if(!pairs.length)throw new RangeError('explicit pairs required');
  const used=new Set(),equipment=new Set(),checks=[];
  for(const p of pairs){
    plain(p,['spaceId','openingId','equipmentId','geometrySource','requiredEdgeGapM','gapSource'],'pair');
    const key=JSON.stringify([id(p.spaceId,'space'),id(p.openingId,'opening')]),eid=id(p.equipmentId,'equipment');
    if(used.has(key)||equipment.has(eid))throw new RangeError('duplicate opening or equipment');used.add(key);equipment.add(eid);
    const o=openings.get(key),e=elements.get(eid),g=e?.geometry;
    if(!o||!e||!['new','existing'].includes(e.phase)||e.category!=='equipment'||g?.kind!=='box'||systems.get(e.systemId)?.discipline!=='mechanical'||e.levelId!==o.r.levelId)throw new RangeError('selected ceiling opening and live same-level mechanical box required');
    const geometrySource=text(p.geometrySource,'geometry source'),gapSource=text(p.gapSource,'gap source'),requiredEdgeGapM=finite(p.requiredEdgeGapM,'edge gap',0,10);
    const {r,h}=o,s=spaces.get(r.spaceId),l=levels.get(r.levelId),b=buildings.get(r.buildingId);
    const x=finite(g.x,'box x',-10000,10000),y=finite(g.y,'box y',-10000,10000),z=finite(g.z,'box z',-10000,10000),w=finite(g.width,'box width',1e-6,100),d=finite(g.depth,'box depth',1e-6,100),height=finite(g.height,'box height',1e-6,100),a=finite(g.rotation,'box rotation',-360,360)*Math.PI/180;
    // BIM box rotates around its local minimum corner, not its centre.
    const c=Math.cos(a),t=Math.sin(a),vertices=[[0,0],[w,0],[w,d],[0,d]].map(([u,v])=>[x+u*c-v*t,y+u*t+v*c]);
    const lo=[s.x+h.x,s.y+h.y],hi=[lo[0]+h.width,lo[1]+h.depth];
    const gaps=[Math.min(...vertices.map(v=>v[0]))-lo[0],hi[0]-Math.max(...vertices.map(v=>v[0])),Math.min(...vertices.map(v=>v[1]))-lo[1],hi[1]-Math.max(...vertices.map(v=>v[1]))];
    const minGap=Math.min(...gaps),below=r.ceiling.offsetM-z,above=z+height-r.ceiling.offsetM;
    const crosses=below>EPS&&above>EPS;
    const status=!crosses?'no-strict-plane-crossing':minGap< -EPS?'opening-envelope-conflict':minGap<=EPS?'opening-boundary-review':minGap-requiredEdgeGapM<=EPS?'edge-gap-review':'fits-declared-opening';
    checks.push({spaceId:r.spaceId,openingId:h.id,equipmentId:eid,systemId:e.systemId,geometrySource,gapSource,openingSource:h.source,requiredEdgeGapM,edgeGapsM:{left:gaps[0],right:gaps[1],bottom:gaps[2],top:gaps[3]},minimumEdgeGapM:minGap,belowPlaneM:below,abovePlaneM:above,ceilingElevationM:r.ceiling.elevationM,openingWorldVertices:h.vertices,equipmentWorldFootprint:vertices.map(([u,v])=>[b.x+u,b.y+v,l.elevation+r.ceiling.offsetM]),status});
  }
  const unmatchedOpenings=[...openings].filter(([k])=>!used.has(k)).map(([,o])=>({spaceId:o.r.spaceId,openingId:o.h.id}));
  return {projectId:finish.projectId,projectRevision:finish.projectRevision,projectSHA256:finish.projectSHA256,inputsSHA256:await hashJSON(input),units:'m',toleranceM:EPS,checks,unmatchedOpenings,unselectedBaseSpaces:finish.unselectedBaseSpaces,scopeClear:!unmatchedOpenings.length&&checks.every(c=>c.status==='fits-declared-opening'),engineeringApproved:false,readyForConstruction:false,scope:'Explicit selected rectangular ceiling exclusions and same-level mechanical equipment outer boxes crossing a zero-thickness finish plane. No inferred terminal type, installation thickness, fire rating, supports, service access, unselected equipment or whole-model approval.'};
}
