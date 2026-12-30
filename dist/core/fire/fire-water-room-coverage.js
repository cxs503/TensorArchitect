/** WP-013: declared room service coverage, not sprinkler placement or code approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {authoringClearHeight} from '../bim-authoring.js';
import {pointInWalkableSpace} from '../bim-rules-spatial.js';
import {checkJSON,plain,id,text,rows,hashJSON,csv,clone} from '../production-data.js';
import {assessFireWaterBimRoutes} from './fire-water-bim-routes.js';

// The shared walkable-space kernel accepts ring contact. For an explicitly
// assigned outlet, boundary contact is unresolved, not a room service claim.
function authoredOutletInside(s,point){
 const eps=1e-7;
 for(const ring of [s.profile,...s.holes])for(let i=0;i<ring.length;i++){
  const a=ring[i],b=ring[(i+1)%ring.length],dx=b[0]-a[0],dy=b[1]-a[1],n=dx*dx+dy*dy;
  const t=n?Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/n)):0;
  if(Math.hypot(point[0]-a[0]-t*dx,point[1]-a[1]-t*dy)<=eps)return false;
 }
 return pointInWalkableSpace(point,s.profile,s.holes);
}
export async function buildFireWaterRoomCoverage(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','routes','roomServices'],'fire room coverage');
 const x=clone(raw),project=normalizeBuildingProject(x.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==x.expectedProjectSHA256)throw new RangeError('stale project');
 const assignments=new Map(project.bim.assignments.map(a=>[a.objectId,a]));
 const active=s=>(assignments.get(s.id)?.phase??s.phase??'new')!=='demolished';
 const authored=(project.bim.authoring?.rooms??[]).filter(active),authoredIds=new Set(authored.map(s=>s.id));
 const inventory=[...project.spaces.filter(active),...authored],spaces=new Map(inventory.map(s=>[s.id,s]));
 if(spaces.size!==inventory.length)throw new RangeError('duplicate active room identity');
 const route=assessFireWaterBimRoutes(project,x.routes),levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b]));
 const outlets=new Map(x.routes.reviewInput.fireInput.outlets.map(o=>[o.id,o])),positions=new Map(x.routes.nodes.map(n=>[n.nodeId,n])),outletLevels=new Map(x.routes.reviewInput.outletLevels.map(o=>[o.outletId,o.levelId]));
 const declarations=new Map(),assigned=new Set();
 for(const d of rows(x.roomServices,'room service declarations',500)){
  plain(d,['spaceId','applicability','source','outletIds'],'room service');const k=id(d.spaceId),source=text(d.source,'applicability source');
  if(!spaces.has(k)||declarations.has(k)||!['required','not-applicable'].includes(d.applicability))throw new RangeError('invalid or duplicate room service declaration');
  const ids=rows(d.outletIds,'room outlets',119).map(v=>id(v));
  if(d.applicability==='not-applicable'&&ids.length)throw new RangeError('non-applicable room has outlets');
  for(const o of ids){if(!outlets.has(o)||assigned.has(o))throw new RangeError('foreign or duplicate room outlet');assigned.add(o);}
  declarations.set(k,{...d,source,outletIds:ids});
 }
 const roomRows=inventory.map(s=>{
  const d=declarations.get(s.id),l=levels.get(s.levelId),b=buildings.get(l.buildingId),issues=[],checks=[];
  if(!d)issues.push('missing-applicability');
  else if(d.applicability==='required'){
   if(!d.outletIds.length)issues.push('missing-room-outlet');
   for(const oid of d.outletIds){
    const o=outlets.get(oid),n=positions.get(o.nodeId),p=n?.positionM;
    const inside=!!p&&n.buildingId===b.id&&outletLevels.get(oid)===s.levelId&&p[2]>=l.elevation&&
     (authoredIds.has(s.id)?p[2]<=l.elevation+authoringClearHeight(project,s.levelId)&&authoredOutletInside(s,[p[0]-b.x,p[1]-b.y]):
      p[2]<=l.elevation+l.height&&p[0]>=b.x+s.x&&p[0]<=b.x+s.x+s.width&&p[1]>=b.y+s.y&&p[1]<=b.y+s.y+s.depth);
    const active=(route.modelReview?.outletRows??[]).filter(r=>r.outletId===oid&&r.selection==='active');
    const calculated=active.length>0&&active.every(r=>r.hydraulicState==='converged-admissible'&&Number.isFinite(r.flowM3S)&&Number.isFinite(r.pressurePa));
    const passed=calculated&&active.every(r=>r.flowStatus==='pass'&&r.pressureStatus==='pass');
    if(!inside)issues.push('outlet-outside-room:'+oid);
    if(!calculated)issues.push('outlet-not-calculated:'+oid);
    else if(!passed)issues.push('outlet-limit-failed:'+oid);
    checks.push({outletId:oid,nodeId:o.nodeId,inside,calculated,passed,scenarios:active.map(r=>({scenarioId:r.scenarioId,flowM3S:r.flowM3S,pressurePa:r.pressurePa,flowStatus:r.flowStatus,pressureStatus:r.pressureStatus}))});
   }
  }
  return {spaceId:s.id,levelId:s.levelId,buildingId:b.id,applicability:d?.applicability??'unknown',source:d?.source??null,outletIds:d?.outletIds??[],checks,issues,status:issues.length?'blocked':d.applicability==='not-applicable'?'declared-not-applicable':'checked-given-inputs'};
 });
 const unassignedOutletIds=[...outlets.keys()].filter(o=>!assigned.has(o));
 const coverage={totalRooms:roomRows.length,requiredRooms:roomRows.filter(r=>r.applicability==='required').length,notApplicableRooms:roomRows.filter(r=>r.applicability==='not-applicable').length,unknownRooms:roomRows.filter(r=>r.applicability==='unknown').length,checkedRooms:roomRows.filter(r=>r.status==='checked-given-inputs').length,blockedRooms:roomRows.filter(r=>r.status==='blocked').length,unassignedOutletIds};
 const association={projectId:project.id,projectSHA256,inputSHA256:await hashJSON(x)};
 const complete=coverage.totalRooms>0&&coverage.requiredRooms>0&&!coverage.blockedRooms&&!unassignedOutletIds.length&&route.geometryComplete;
 const keys=['spaceId','levelId','buildingId','applicability','source','status','outletIds','issues'];const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]/.test(v)?"'"+v:v;
 const content=csv([['projectSHA256','inputSHA256',...keys],...roomRows.map(r=>[projectSHA256,association.inputSHA256,...keys.map(k=>safe(Array.isArray(r[k])?r[k].join(';'):r[k]))])]);
 return {schema:'tensorarchitect.fire-water-room-coverage/1',association,coverage,roomRows,declaredCoverageComplete:complete,status:route.status==='fail'?'fail':complete&&route.status==='pass-given-inputs'?'checked-given-inputs':'requires-review',files:[...route.files,{name:'fire-room-service-register.csv',mime:'text/csv',content}],wholeBuildingFireCoverageVerified:false,engineeringApproved:false,readyForConstruction:false};
}
export async function verifyFireWaterRoomCoverage(raw,receipt){
 checkJSON(receipt);receipt=clone(receipt);const current=await buildFireWaterRoomCoverage(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered fire room receipt');return current;
}
