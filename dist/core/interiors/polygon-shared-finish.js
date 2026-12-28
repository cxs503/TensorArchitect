import {checkJSON,hashJSON,plain} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {authoringWallDimensions} from '../bim-authoring.js';
import {runHorizontalFinishProduction} from './horizontal-finish-production.js';

const EPS=1e-8;
const fail=m=>{throw new RangeError(m);};
const overlap=(a,b)=>Math.min(a.hostToM,b.hostToM)-Math.max(a.hostFromM,b.hostFromM);
const extent=(patch,axis)=>{const v=patch.vertices.map(p=>p[0]*axis[0]+p[1]*axis[1]+p[2]*axis[2]);return [Math.min(...v),Math.max(...v)];};
const intersect=(a,b)=>Math.min(a[1],b[1])-Math.max(a[0],b[0]);

/** Coordinate selected existing room production tasks, not a whole-building estimate. */
export async function runCoordinatedPolygonFinishProduction(input){
  checkJSON(input);input=structuredClone(input);
  plain(input,['project','expectedRevision','expectedProjectSHA256','currency','rooms'],'selected room finish batch');
  const {project,expectedRevision,expectedProjectSHA256,currency,rooms}=input;
  if(project.revision!==expectedRevision||await hashJSON(project)!==expectedProjectSHA256)fail('stale batch source');
  if(!Array.isArray(rooms)||!rooms.length)fail('selected rooms required');
  const p=normalizeBuildingProject(project),seen=new Set(),outputs=[],faces=new Map();
  for(const request of rooms){
    plain(request,['horizontalFinish','wallFinish','materialLayers'],'room finish request');
    const h=request.horizontalFinish,w=request.wallFinish;
    if(h?.geometryMode!=='authored-polygon'||!w||h.currency!==currency||w.currency!==currency||h.expectedRevision!==expectedRevision||w.expectedRevision!==expectedRevision||h.expectedProjectSHA256!==expectedProjectSHA256||w.expectedProjectSHA256!==expectedProjectSHA256)fail('room scope/version/currency mismatch');
    if(seen.has(w.spaceId))fail('duplicate selected room');seen.add(w.spaceId);
    const result=await runHorizontalFinishProduction({project,...request});
    if(result.status!=='calculated'||!result.results.combinedFinishBudget)fail('room production incomplete');
    outputs.push({spaceId:w.spaceId,result});
    for(const edge of result.results.wallFinish.edges){
      if(!faces.has(edge.wallId))faces.set(edge.wallId,[]);faces.get(edge.wallId).push(edge);
    }
  }
  const shared=[];
  for(const [wallId,edges] of faces){
    const host=p.bim.authoring.walls.find(w=>w.id===wallId),thickness=authoringWallDimensions(host,p).thickness;
    for(let i=0;i<edges.length;i++)for(let j=0;j<i;j++){
      const a=edges[i],b=edges[j];if(overlap(a,b)<=EPS)continue;
      if(a.side===b.side)fail('duplicate same-side wall coverage: '+wallId);
      if(a.spaceId===b.spaceId)fail('room occupies both sides of shared host: '+wallId);
      const d=a.worldEndpoints[1].map((x,k)=>x-a.worldEndpoints[0][k]),len=Math.hypot(d[0],d[1]),u=[d[0]/len,d[1]/len,0],n=[-u[1],u[0],0];
      for(const x of a.patches.filter(x=>x.role==='reveal'))for(const y of b.patches.filter(y=>y.role==='reveal')){
        if(x.openingId!==y.openingId||x.edge!==y.edge)continue;
        const along=['start','end'].includes(x.edge)?[0,0,1]:u;
        if(intersect(extent(x,along),extent(y,along))>EPS&&intersect(extent(x,n),extent(y,n))>EPS)fail('overlapping opposite-side opening reveals: '+wallId+'/'+x.openingId+'/'+x.edge);
      }
      shared.push({wallId,levelId:a.levelId,spaceIds:[a.spaceId,b.spaceId].sort(),hostOverlapM:overlap(a,b),hostThicknessM:thickness});
    }
  }
  const budgets=outputs.map(({spaceId,result})=>({spaceId,...result.results.combinedFinishBudget}));
  const knownSubtotal=budgets.reduce((s,b)=>s+b.knownSubtotal,0);
  if(!Number.isFinite(knownSubtotal))fail('nonfinite selected subtotal');
  // Coverage is limited to active native authored rooms; legacy/mixed objects remain outside this contract.
  const activeRooms=p.bim.authoring.rooms.filter(r=>(p.bim.assignments.find(a=>a.objectId===r.id)?.phase??r.phase)!=='demolished');
  const levels=p.levels.map(level=>{
    const roomIds=activeRooms.filter(r=>r.levelId===level.id).map(r=>r.id).sort();
    const selectedRoomIds=roomIds.filter(id=>seen.has(id));
    const unselectedRoomIds=roomIds.filter(id=>!seen.has(id));
    const rows=budgets.filter(b=>selectedRoomIds.includes(b.spaceId));
    const knownSubtotal=rows.reduce((s,b)=>s+b.knownSubtotal,0);
    const selectedTotal=rows.length&&!rows.some(b=>b.total===null)?knownSubtotal:null;
    return {levelId:level.id,buildingId:level.buildingId,selectedRoomIds,unselectedRoomIds,knownSubtotal,selectedTotal,
      allActiveAuthoredRoomsSelected:roomIds.length>0&&unselectedRoomIds.length===0};
  });
  return {levels,projectId:p.id,projectRevision:expectedRevision,projectSHA256:expectedProjectSHA256,currency,rooms:outputs,sharedWalls:shared,budgets,knownSubtotal,total:budgets.some(b=>b.total===null)?null:knownSubtotal,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'Selected room surface rates only; shared host interval and opening reveal overlap checked; no independent junction, intrusion, installation thickness or whole-building acceptance.'};
}
