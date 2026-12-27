/** Read-only measurement adapter for explicitly selected orthogonal authored rooms.
 * Reuses the base substrate budget; never writes a base project or approves construction. */
import {checkJSON,hashJSON,plain} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {authoringWallFrame,authoringWallDimensions,authoringOpeningDimensions,deriveRoomProfile,deriveRoomHoles,authoringClearHeight} from '../bim-authoring.js';
import {reviewRoomWallBoundary} from './room-wall-boundary.js';
import {measureRoomWallFinishBudget} from '../cost/room-wall-finish-budget.js';
import {measureCombinedRoomFinishBudget} from '../cost/combined-room-finish-budget.js';
// Typed unsupported-profile refusal; callers must not substitute guessed quantities.
export class UnsupportedAuthoredRoomFinishGeometry extends RangeError {
  constructor(roomId,message){super(message);this.name='UnsupportedAuthoredRoomFinishGeometry';this.roomId=roomId;}
}
const EPS=1e-8;
const require=(v,m)=>{if(!v)throw new RangeError(m);};
const round=x=>Math.round(x*1e10)/1e10;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const keys=['expectedProjectSHA256','expectedRevision','spaceId','selectionSource'];
async function projectView(input,options){
  checkJSON(input);checkJSON(options);const digest=await hashJSON(input);
  require(digest===options.expectedProjectSHA256&&input.revision===options.expectedRevision,'stale source project digest or revision');
  const p=normalizeBuildingProject(input),a=p.bim?.authoring,r=a?.rooms.find(r=>r.id===options.spaceId);
  require(r,'explicit authored room required');
  const l=p.levels.find(l=>l.id===r.levelId),b=p.buildings.find(b=>b.id===l.buildingId);
  require(!p.spaces.some(s=>s.levelId===l.id)&&!p.walls.some(w=>w.levelId===l.id)&&!p.bim.elements.some(e=>e.levelId===l.id&&['space','wall','door','window'].includes(e.category)),'mixed source geometry on selected level requires reconciliation');
  const phase=o=>p.bim.assignments.find(v=>v.objectId===o.id)?.phase??o.phase??'new';
  require(phase(r)!=='demolished','demolished room');
  const profile=deriveRoomProfile(r,p);if(profile.length!==4||deriveRoomHoles(r,p).length)throw new UnsupportedAuthoredRoomFinishGeometry(r.id,'only four-corner rectangular rooms without holes');
  const o=profile[0],d=sub(profile[1],o),len=Math.hypot(...d);require(len>.05,'degenerate room edge');
  const u=d.map(x=>x/len),v=[-u[1],u[0]],local=q=>{const w=sub(q,o);return [dot(w,u),dot(w,v)];};
  const pts=profile.map(local),lo=[Math.min(...pts.map(q=>q[0])),Math.min(...pts.map(q=>q[1]))],hi=[Math.max(...pts.map(q=>q[0])),Math.max(...pts.map(q=>q[1]))];
  require(hi.every((x,i)=>x-lo[i]>.05),'degenerate room extent');
  const corners=new Set(pts.map(q=>q.map((x,i)=>{if(Math.min(Math.abs(x-lo[i]),Math.abs(x-hi[i]))>EPS)throw new UnsupportedAuthoredRoomFinishGeometry(r.id,'nonrectangular room');return Math.abs(x-lo[i])<=EPS?0:1;}).join(',')));
  require(corners.size===4,'room does not have four distinct rectangular corners');
  const walls=a.walls.filter(w=>w.levelId===l.id&&phase(w)!=='demolished'),excludedSeparatedObliqueWallIds=[];
  const raw=walls.flatMap(w=>{
    const f=authoringWallFrame(w,a),dim=authoringWallDimensions(w,p),s=local(f.a),t=local(f.b),dx=Math.abs(s[0]-t[0]),dy=Math.abs(s[1]-t[1]);
    if((dx<=EPS)===(dy<=EPS)){
      // A straight wall's material lies within its centerline bounds expanded
      // by half the thickness. Use a full thickness margin conservatively.
      // Touching or uncertain bounds and explicit boundary hosts still block.
      const margin=dim.thickness+EPS;
      // Clip the centerline against the closed expanded rectangle. A wall
      // with overlapping coordinate bounds can still miss a room corner.
      // Retain the full-thickness margin and refuse all touching segments.
      let enter=0,exit=1,separate=false;
      for(let i=0;i<2;i++){
        const low=lo[i]-margin,high=hi[i]+margin,d=t[i]-s[i];
        if(d===0){if(s[i]<low||s[i]>high){separate=true;break;}continue;}
        const a=(low-s[i])/d,b=(high-s[i])/d;
        enter=Math.max(enter,Math.min(a,b));exit=Math.min(exit,Math.max(a,b));
        if(enter>exit+EPS){separate=true;break;}
      }
      require(separate&&!r.boundary?.some(e=>e.wallId===w.id),'nonorthogonal wall on selected level: '+w.id);
      excludedSeparatedObliqueWallIds.push(w.id);return [];
    }
    return [{id:w.id,levelId:l.id,s,t,dim,axis:dy<=EPS?0:1}];
  });
  const active=new Set(raw.map(w=>w.id));
  const min=[0,1].map(i=>Math.min(lo[i],...raw.flatMap(w=>[w.s[i]-w.dim.thickness,w.t[i]-w.dim.thickness]))-1),max=[0,1].map(i=>Math.max(hi[i],...raw.flatMap(w=>[w.s[i]+w.dim.thickness,w.t[i]+w.dim.thickness]))+1);
  const shift=q=>q.map((x,i)=>round(x-min[i]));
  const projected=raw.map(w=>{const s=shift(w.s),t=shift(w.t),i=1-w.axis;require(Math.abs(s[i]-t[i])<=EPS,'wall projection deviation');t[i]=s[i];return {id:w.id,levelId:l.id,x1:s[0],y1:s[1],x2:t[0],y2:t[1],height:w.dim.height,thickness:w.dim.thickness};});
  const openings=a.openings.filter(o=>active.has(o.wallId)).map(o=>{require(phase(o)!=='demolished','demolished opening needs reconciliation');const w=walls.find(w=>w.id===o.wallId),d=authoringOpeningDimensions(o,w,p);return {id:o.id,wallId:o.wallId,kind:o.kind,offset:round(d.offset),width:round(d.width),height:d.height,sill:d.sill};});
  const xy=shift(lo),view={format:p.format,schemaVersion:1,units:'m',id:p.id,revision:p.revision,buildings:[{id:b.id,x:0,y:0,width:round(max[0]-min[0]),depth:round(max[1]-min[1])}],levels:[{...l}],spaces:[{id:r.id,levelId:l.id,x:xy[0],y:xy[1],width:round(hi[0]-lo[0]),depth:round(hi[1]-lo[1])}],walls:projected,openings,bim:{assignments:[]}};
  const viewDigest=await hashJSON(view),world=q=>{const x=q[0]+min[0],y=q[1]+min[1];return [b.x+o[0]+x*u[0]+y*v[0],b.y+o[1]+x*u[1]+y*v[1],q[2]];};
  const receipt={sourceProjectSHA256:digest,measurementViewSHA256:viewDigest,frame:{originBuildingLocalM:o,u,v,localOriginM:min,buildingOriginM:[b.x,b.y]},coordinateToleranceM:EPS,...(excludedSeparatedObliqueWallIds.length?{excludedSeparatedObliqueWallIds}:{}),clearHeightM:authoringClearHeight(p,l.id),sourceRoomId:r.id,sourceLevelId:l.id,scope:'Read-only orthogonal authored substrate view; no full enclosure, reveal coordination across rooms, install geometry, regulation or approval.'};
  const opts={expectedProjectSHA256:viewDigest,expectedRevision:p.revision,spaceId:r.id,selectionSource:options.selectionSource};
  const boundaryWorld=result=>({...result,projectSHA256:digest,edges:result.edges.map(e=>({...e,worldEndpoints:e.worldEndpoints.map(world),segments:e.segments.map(s=>({...s,worldEndpoints:s.worldEndpoints.map(world)}))})),measurementReceipt:receipt});
  return {view,opts,receipt,world,boundaryWorld};
}
export async function reviewAuthoredRoomFinishBoundary(input,options){
  checkJSON(input);checkJSON(options);plain(options,keys,'authored boundary options');
  // Snapshot both inputs before the first asynchronous digest.
  input=structuredClone(input);options=structuredClone(options);
  const c=await projectView(input,options);return c.boundaryWorld(await reviewRoomWallBoundary(c.view,c.opts));
}
export async function measureAuthoredRoomWallFinishBudget(input,options){
  checkJSON(input);checkJSON(options);plain(options,[...keys,'currency','bottomM','topM','skirtingHeightM','selections'],'authored budget options');
  // Never let a late edit change the measured geometry, rates or source attribution.
  input=structuredClone(input);options=structuredClone(options);
  const c=await projectView(input,options);
  require(options.topM<=c.receipt.clearHeightM+EPS,'finish above room clear height');
  const r=await measureRoomWallFinishBudget(c.view,{...options,...c.opts});
  return {...r,projectSHA256:c.receipt.sourceProjectSHA256,boundary:c.boundaryWorld(r.boundary),measurementReceipt:c.receipt,details:r.details.map(d=>({...d,worldEndpoints:d.worldEndpoints.map(c.world),patches:d.patches.map(p=>({...p,vertices:p.vertices.map(c.world)}))})),scope:c.receipt.scope,engineeringApproved:false,readyForConstruction:false,wholeProjectBudget:null};
}

/** Joint receiving of one explicitly selected shared floor-level door, not a complete budget.
 * Both local measurements are executed against the same immutable call-time input. */
export async function measureAuthoredSharedDoorFinishBudget(input,options){
  checkJSON(input);checkJSON(options);plain(options,['openingId','rooms'],'shared door options');
  input=structuredClone(input);options=structuredClone(options);
  require(Array.isArray(options.rooms)&&options.rooms.length===2&&options.rooms[0].spaceId!==options.rooms[1].spaceId,'two distinct room selections required');
  require(options.rooms[0].currency===options.rooms[1].currency,'same currency required');
  const rooms=await Promise.all(options.rooms.map(o=>measureAuthoredRoomWallFinishBudget(input,o)));
  return reviewSharedDoorCoverage(input,options.openingId,rooms);
}

// Geometry/price receipt from already measured world-coordinate wall bands.
// Reuse exactly the same joint checks for wall-only and combined room budgets.
function reviewSharedDoorCoverage(input,openingId,rooms){
  return reviewOpeningCoverage(input,openingId,rooms,false);
}
// Internal cross-pair coordination of already measured opposing wall faces.
// No quantities are added by this receipt; the calling budget must gate coverage.
export function reviewAuthoredCrossPairOpeningCoverage(input,openingId,rooms){
  return reviewOpeningCoverage(input,openingId,rooms,true);
}
function reviewOpeningCoverage(input,openingId,rooms,crossPair){
  const tol=1e-7,close=(a,b)=>Math.abs(a-b)<tol;
  const p=normalizeBuildingProject(input),a=p.bim.authoring;
  const o=a.openings.find(x=>x.id===openingId),w=a.walls.find(x=>x.id===o?.wallId);
  require(w&&(o?.kind==='door'||crossPair&&o?.kind==='window'),'explicit shared door or supported cross-pair opening required');
  const dim=authoringOpeningDimensions(o,w,p),T=authoringWallDimensions(w,p).thickness;
  const {width:W,height:H,offset:S,sill}=dim;
  require((o.kind==='door'?sill===0:sill>0)&&T>0&&W>0&&H>0,'floor-level door or raised window required');
  require(crossPair||a.openings.filter(x=>x.wallId===w.id).length===1,'only one opening on shared host supported');
  const shared=rooms[0].details.filter(d=>rooms[1].details.some(e=>e.wallId===d.wallId));
  require(crossPair?shared.some(d=>d.wallId===w.id):shared.length===1&&shared[0].wallId===w.id,'only one shared host supported');
  const l=p.levels.find(x=>x.id===w.levelId),b=p.buildings.find(x=>x.id===l.buildingId),f=authoringWallFrame(w,a);
  const origin=[b.x+f.a[0],b.y+f.a[1],l.elevation],u=[f.ux,f.uy,0],n=[-f.uy,f.ux,0],k=[0,0,1];
  const d3=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0),vec=(s,t,z)=>origin.map((x,i)=>x+s*u[i]+t*n[i]+z*k[i]);
  const planes={start:{s:S,z:sill,L:H,vertical:true},end:{s:S+W,z:sill,L:H,vertical:true},head:{s:S,z:sill+H,L:W,vertical:false},...(o.kind==='window'?{sill:{s:S,z:sill,L:W,vertical:false}}:{})};
  const groups=Object.fromEntries(Object.keys(planes).map(edge=>[edge,[]])),sides=new Set();
  for(const r of rooms){
    require(r.levelId===w.levelId,'room on another level');
    const ds=r.details.filter(d=>d.wallId===w.id);require(ds.length===1,'one shared wall segment required');const d=ds[0];
    const left=d.side==='left';require((left||d.side==='right')&&!sides.has(d.side),'opposite wall sides required');sides.add(d.side);
    require(d.worldEndpoints.every(v=>close(d3(sub(v,origin),n),left?T/2:-T/2)),'wall side geometry mismatch');
    const patches=d.patches.filter(q=>q.role==='reveal'&&q.openingId===o.id);
    const edgeCount=Object.keys(planes).length;
    require(patches.length===edgeCount&&new Set(patches.map(q=>q.edge)).size===edgeCount,crossPair?'explicit full reveal strips per side required':'three explicit full reveal strips per side required');
    if(crossPair){const deductions=d.openings.filter(x=>x.openingId===o.id);require(deductions.length===1&&close(deductions[0].areaM2,W*H),'cross-pair opening must have full face deduction');}
    for(const q of patches){
      const plane=planes[q.edge];require(plane&&q.vertices.length===4,'unsupported reveal plane');
      const pts=q.vertices.map(v=>{const delta=sub(v,origin),s=d3(delta,u),t=d3(delta,n)+T/2,z=delta[2];require(close(plane.vertical?s:z,plane.vertical?plane.s:plane.z),'reveal off plane');return [t,plane.vertical?z-plane.z:s-plane.s];});
      const lo=Math.min(...pts.map(v=>v[0])),hi=Math.max(...pts.map(v=>v[0]));
      require(lo>=-tol&&hi<=T+tol&&hi-lo>tol&&close(left?hi:lo,left?T:0),'reveal depth or side invalid');
      const corners=new Set(pts.map(([x,y])=>{require((close(x,lo)||close(x,hi))&&(close(y,0)||close(y,plane.L)),'not full rectangular reveal strip');return `${close(x,lo)?0:1}:${close(y,0)?0:1}`;}));
      require(corners.size===4&&close((hi-lo)*plane.L,q.areaM2),'reveal area inconsistent');
      groups[q.edge].push({roomId:r.spaceId,lo:Math.max(0,lo),hi:Math.min(T,hi)});
    }
  }
  const rows=[],stats=[];
  for(const [edge,plane] of Object.entries(planes)){
    const strips=groups[edge],cuts=[0,T,...strips.flatMap(s=>[s.lo,s.hi])].sort((a,b)=>a-b);
    const stat={edge,totalM2:T*plane.L,selectedM2:0,unassignedM2:0,overlapM2:0};
    for(let i=1;i<cuts.length;i++){
      const lo=cuts[i-1],hi=cuts[i];if(hi-lo<tol)continue;
      const mid=(lo+hi)/2,roomIds=strips.filter(s=>s.lo<mid&&mid<s.hi).map(s=>s.roomId);
      const status=roomIds.length===0?'unassigned':roomIds.length===1?'selected':'overlap',areaM2=(hi-lo)*plane.L;
      stat[status+'M2']+=areaM2;
      const vertices=[[lo,0],[hi,0],[hi,plane.L],[lo,plane.L]].map(([t,y])=>vec(plane.s+(plane.vertical?0:y),t-T/2,plane.z+(plane.vertical?y:0)));
      rows.push({id:`${o.id}:${edge}:${rows.length}`,wallId:w.id,openingId:o.id,edge,status,roomIds,areaM2,vertices});
    }
    require(close(stat.selectedM2+stat.unassignedM2+stat.overlapM2,stat.totalM2),'reveal area conservation');stats.push(stat);
  }
  const coverageComplete=stats.every(s=>s.unassignedM2<tol&&s.overlapM2<tol);
  const selectedScopePriceComplete=rooms.every(r=>r.selectedRoomWallScopeTotal!==null);
  const selectedRoomSubtotal=rooms.reduce((s,r)=>s+r.knownSubtotal,0);
  return {projectId:p.id,revision:p.revision,projectSHA256:rooms[0].projectSHA256,openingId:o.id,wallThicknessM:T,widthM:W,heightM:H,rooms,stats,rows,coverageComplete,selectedScopePriceComplete,selectedRoomSubtotal,coordinatedSelectedScopeTotal:coverageComplete&&selectedScopePriceComplete?selectedRoomSubtotal:null,currency:rooms[0].currency,engineeringApproved:false,readyForConstruction:false,wholeProjectBudget:null,scope:crossPair?'One explicitly selected cross-pair door/window reveal, geometric coverage only; no frame or installed finish allocation or approval.':'Explicit selected wall finishes for two distinct rectangular rooms, one shared floor-level door; geometric coverage only, no frame allocation, other finishes, construction approval or whole-project budget.'};
}


/** Single authored room: reuse the existing combined budget on one read-only
 * rectangular view, with the wall band bound to the floor and ceiling offsets.
 * Exclusion coordinates are distances from the receipt's room-local origin.
 */
export async function measureAuthoredCombinedRoomFinishBudget(input,options){
  checkJSON(input);checkJSON(options);
  plain(options,[...keys,'currency','floor','ceiling','requiredClearHeightM','clearHeightSource','skirtingHeightM','selections'],'authored combined finish options');
  input=structuredClone(input);options=structuredClone(options);
  const c=await projectView(input,options),p=normalizeBuildingProject(input),space=c.view.spaces[0];
  require(options.ceiling?.offsetM<=c.receipt.clearHeightM+EPS,'ceiling above authored clear height');
  const frame=c.receipt.frame,roomOrigin=c.world([space.x,space.y,0]);
  // The existing one-room projection omits other rooms. Refuse potentially
  // overlapping active authored rooms rather than silently losing that check.
  for(const other of p.bim.authoring.rooms){
    if(other.id===space.id||other.levelId!==space.levelId||(p.bim.assignments.find(a=>a.objectId===other.id)?.phase??other.phase)==='demolished')continue;
    const local=deriveRoomProfile(other,p).map(q=>{
      const d=sub([q[0]+frame.buildingOriginM[0],q[1]+frame.buildingOriginM[1]],roomOrigin.slice(0,2));return [dot(d,frame.u),dot(d,frame.v)];
    });
    const overlap=[space.width,space.depth].every((size,i)=>Math.min(size,Math.max(...local.map(q=>q[i])))-Math.max(0,Math.min(...local.map(q=>q[i])))>EPS);
    // A positive AABB overlap alone is not proof of room interference.
    // A strict separating axis proves disjoint outer profiles even for a
    // concave unselected room; absence of such proof remains a refusal.
    // Do not infer measurement support for that other room or its holes.
    const separated=overlap&&local.some((q,i)=>{
      const edge=sub(local[(i+1)%local.length],q),length=Math.hypot(...edge);
      if(length<=EPS)return false;
      const n=[-edge[1]/length,edge[0]/length],values=local.map(p=>dot(p,n));
      const x=space.width*n[0],y=space.depth*n[1];
      const lo=Math.min(0,x)+Math.min(0,y),hi=Math.max(0,x)+Math.max(0,y);
      return Math.min(...values)>hi+EPS||Math.max(...values)<lo-EPS;
    });
    require(!overlap||separated,'potential authored room overlap requires reconciliation: '+other.id);
  }
  const {currency,floor,ceiling,requiredClearHeightM,clearHeightSource,skirtingHeightM,selections,selectionSource}=options;
  const r=await measureCombinedRoomFinishBudget(c.view,{expectedProjectSHA256:c.opts.expectedProjectSHA256,expectedRevision:c.opts.expectedRevision,currency,selections:[{spaceId:space.id,floor,ceiling,requiredClearHeightM,clearHeightSource,walls:{selectionSource,skirtingHeightM,selections}}]});
  const q=r.rooms[0],surface=s=>({...s,outerVertices:s.outerVertices.map(c.world),exclusions:s.exclusions.map(h=>({...h,vertices:h.vertices.map(c.world)})),patches:s.patches.map(h=>({...h,vertices:h.vertices.map(c.world)}))});
  const horizontal={...q.horizontal,floor:surface(q.horizontal.floor),ceiling:surface(q.horizontal.ceiling)};
  const wall={...q.wall,projectSHA256:c.receipt.sourceProjectSHA256,boundary:c.boundaryWorld(q.wall.boundary),details:q.wall.details.map(d=>({...d,worldEndpoints:d.worldEndpoints.map(c.world),patches:d.patches.map(h=>({...h,vertices:h.vertices.map(c.world)}))}))};
  // Preserve the projected hashes as such, not as original-project identities.
  const {unselectedBaseSpaces,...result}=r;
  const receipt={...c.receipt,roomLocalOriginWorldM:[roomOrigin[0],roomOrigin[1],c.view.levels[0].elevation],measurementOptionsSHA256:r.optionsSHA256,scope:'Read-only single rectangular authored room; explicitly selected finish planes and wall band. Exclusion coordinates are along receipt u/v from roomLocalOriginWorldM; other rooms not priced.'};
  const eligible=horizontal.heightStatus==='above-target'&&r.selectedScopeTotal!==null;
  return {...result,projectSHA256:c.receipt.sourceProjectSHA256,optionsSHA256:await hashJSON(options),rooms:[{...q,horizontal,wall}],measurementReceipt:receipt,
    unselectedAuthoredRooms:p.bim.authoring.rooms.filter(x=>x.id!==space.id).map(x=>x.id),heightStatus:horizontal.heightStatus,
    heightAndPriceGatedSelectedScopeTotal:eligible?r.selectedScopeTotal:null,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,
    scope:'Selected floor, ceiling and wall substrate band for one rectangular authored room; no cross-room reveal allocation, installed finish thickness, slab/soffit or services collision validation, tax, regulatory measurement, whole-project budget or approval.'};
}

/** Two explicitly selected authored rooms: combine their existing complete
 * selected substrate measurements and coordinate the single shared door.
 * The wall-only coverage receipt is diagnostic, never added to room totals.
 */
export async function measureAuthoredJointCombinedRoomFinishBudget(input,options){
  checkJSON(input);checkJSON(options);plain(options,['openingId','rooms'],'joint combined finish options');
  input=structuredClone(input);options=structuredClone(options);
  require(Array.isArray(options.rooms)&&options.rooms.length===2&&options.rooms[0].spaceId!==options.rooms[1].spaceId,'two distinct room selections required');
  require(options.rooms[0].currency===options.rooms[1].currency,'same currency required');
  // Both rooms must settle before classifying a pair as unsupported. A fast
  // geometry refusal must not mask a slower input or measurement failure in
  // its peer, which the multilevel diagnostic caller must propagate.
  const settled=await Promise.allSettled(options.rooms.map(o=>measureAuthoredCombinedRoomFinishBudget(input,o)));
  const refusals=settled.filter(r=>r.status==='rejected');
  const fatal=refusals.find(r=>!(r.reason instanceof UnsupportedAuthoredRoomFinishGeometry));
  if(fatal)throw fatal.reason;
  if(refusals.length)throw refusals[0].reason;
  const measurements=settled.map(r=>r.value);
  const walls=measurements.map(r=>r.rooms[0].wall);
  const sharedDoor=reviewSharedDoorCoverage(input,options.openingId,walls);
  const lines=measurements.flatMap(r=>r.lines),unpriced=lines.filter(l=>l.amount===null);
  const knownSubtotal=lines.reduce((v,l)=>v+(l.amount??0),0);
  const quantities=['floor','ceiling','wall','skirting','reveal'].map(role=>({role,unit:'m2',areaM2:lines.filter(l=>l.role===role).reduce((v,l)=>v+l.areaM2,0)}));
  require(Number.isFinite(knownSubtotal)&&quantities.every(q=>Number.isFinite(q.areaM2)),'nonfinite combined totals');
  const heightComplete=measurements.every(r=>r.heightStatus==='above-target');
  const priceComplete=unpriced.length===0&&measurements.every(r=>r.selectedScopeTotal!==null);
  const ready=sharedDoor.coverageComplete&&heightComplete&&priceComplete;
  return {projectId:sharedDoor.projectId,projectRevision:sharedDoor.revision,projectSHA256:sharedDoor.projectSHA256,optionsSHA256:await hashJSON(options),levelId:walls[0].levelId,units:'m',currency:sharedDoor.currency,measurements,sharedDoor,lines,quantities,unpriced,knownSubtotal,
    heightComplete,priceComplete,coverageComplete:sharedDoor.coverageComplete,coordinatedSelectedScopeTotal:ready?knownSubtotal:null,
    wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,
    scope:'Two explicit rectangular authored rooms, single straight shared host and one floor-level door; selected floor, ceiling, wall, skirting and reveal substrate area prices. Known subtotal may include unresolved duplicate reveal coverage; only coordinated total is gated. No installed finish thickness, other openings/rooms, services, tax, regulatory measurement or construction approval.'};
}
