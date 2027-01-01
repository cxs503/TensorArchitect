/** A reviewed finite outer-ring edge of an authored room, not a whole-room budget. */
import {checkJSON,hashJSON,plain} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {deriveRoomProfile,authoringWallFrame,authoringWallDimensions,authoringOpeningDimensions,authoringClearHeight} from '../bim-authoring.js';
import {measureAuthoredWallFinishDetail} from './wall-finish-detail.js';
const EPS=1e-8,fail=m=>{throw new RangeError(m);};
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const sum=(a,f)=>a.reduce((s,x)=>s+f(x),0);
export async function measureAuthoredPolygonWallEdge(input,options){
  checkJSON(input);checkJSON(options);
  input=structuredClone(input);options=structuredClone(options);
  plain(options,['spaceId','edgeIndex','wallId','side','expectedRevision','expectedProjectSHA256','bottomM','topM','skirtingHeightM','revealDetails','measurementSource','currency','rates'],'polygon wall edge options');
  const digest=await hashJSON(input);
  if(input.revision!==options.expectedRevision||digest!==options.expectedProjectSHA256)fail('stale source project digest or revision');
  const p=normalizeBuildingProject(input),a=p.bim?.authoring,r=a?.rooms.find(v=>v.id===options.spaceId);
  const active=o=>(p.bim.assignments.find(v=>v.objectId===o.id)?.phase??o.phase)!=='demolished';
  if(!r||!active(r))fail('active authored room required');
  if(p.spaces.some(s=>s.levelId===r.levelId)||p.walls.some(w=>w.levelId===r.levelId)||p.bim.elements.some(e=>e.levelId===r.levelId&&['space','wall','door','window'].includes(e.category)))fail('mixed source geometry needs reconciliation');
  const ring=deriveRoomProfile(r,p),i=options.edgeIndex;
  if(!Number.isSafeInteger(i)||i<0||i>=ring.length)fail('outer ring edge index invalid');
  const A=ring[i],B=ring[(i+1)%ring.length],d=sub(B,A),len=Math.hypot(...d),signed=ring.reduce((s,q,j)=>{const v=ring[(j+1)%ring.length];return s+q[0]*v[1]-v[0]*q[1];},0);
  if(len<=EPS||Math.abs(signed)<=EPS)fail('degenerate room ring');
  const inward=[-Math.sign(signed)*d[1]/len,Math.sign(signed)*d[0]/len],matches=[];
  for(const w of a.walls.filter(w=>w.levelId===r.levelId&&active(w))){
    const f=authoringWallFrame(w,a),dim=authoringWallDimensions(w,p),u=[f.ux,f.uy],n=[-f.uy,f.ux],side=dot(n,inward)>0?'left':'right',sign=side==='left'?1:-1;
    if(Math.abs(dot(u,inward))>EPS)continue;
    const local=[sub(A,f.a),sub(B,f.a)];
    if(local.some(q=>Math.abs(dot(q,n)-sign*dim.thickness/2)>EPS))continue;
    const v=local.map(q=>dot(q,u)),lo=Math.min(...v),hi=Math.max(...v);
    if(Math.min(f.length,hi)-Math.max(0,lo)>EPS)matches.push({w,f,side,lo,hi});
  }
  if(matches.length!==1)fail('outer edge has missing or ambiguous finite wall coverage');
  const {w,f,side,lo,hi}=matches[0];
  if(w.id!==options.wallId||side!==options.side||lo<-EPS||hi>f.length+EPS)fail('selected host side does not cover entire edge');
  if(options.topM>authoringClearHeight(p,r.levelId)+EPS)fail('finish exceeds room clear height');
  const from=Math.max(0,lo),to=Math.min(f.length,hi);
  const openingRows=[],hostAtA=dot(sub(A,f.a),[f.ux,f.uy]),hostAtB=dot(sub(B,f.a),[f.ux,f.uy]);
  const localS=x=>(x-hostAtA)*Math.sign(hostAtB-hostAtA);
  for(const o of a.openings.filter(o=>o.wallId===w.id)){
    const q=authoringOpeningDimensions(o,w,p),end=q.offset+q.width;
    const overlap=Math.min(to,end)-Math.max(from,q.offset);
    if(Math.abs(q.offset-to)<=EPS||Math.abs(end-from)<=EPS)fail('opening touches room edge endpoint: '+o.id);
    if(overlap>EPS){
      if(q.offset<=from+EPS||end>=to-EPS)fail('opening touches or crosses room edge endpoint: '+o.id);
      const z0=Math.max(options.bottomM,q.sill),z1=Math.min(options.topM,q.sill+q.height);
      const localBoundsM=z1>z0?{s:[localS(q.offset),localS(end)].sort((a,b)=>a-b),z:[z0,z1]}:null;
      openingRows.push({openingId:o.id,areaM2:overlap*Math.max(0,z1-z0),localBoundsM});
    }
  }
  const {spaceId,edgeIndex,...wallOptions}=options,result=await measureAuthoredWallFinishDetail(input,wallOptions);
  const origin=result.measurementReceipt.originWorldM,u=result.measurementReceipt.direction;
  const patches=result.patches.flatMap(patch=>{
    const us=patch.vertices.map(v=>dot(sub(v,origin),u)),l=Math.min(...us),h=Math.max(...us);
    if(h-l<=EPS)return l>from+EPS&&l<to-EPS?[patch]:[];
    const a=Math.max(from,l),b=Math.min(to,h);if(b-a<=EPS)return [];
    return [{...patch,areaM2:patch.areaM2*(b-a)/(h-l),vertices:patch.vertices.map((v,i)=>{const delta=Math.min(b,Math.max(a,us[i]))-us[i];return [v[0]+delta*u[0],v[1]+delta*u[1],v[2]];})}];
  });
  const quantities=result.quantities.map(q=>{const areaM2=sum(patches.filter(v=>v.role===q.role),v=>v.areaM2);return {...q,areaM2,amount:areaM2===0?0:q.rate===null?null:areaM2*q.rate.value};});
  const grossFaceM2=(to-from)*(options.topM-options.bottomM),openingDeductionM2=sum(openingRows,o=>o.areaM2),netFaceM2=sum(quantities.filter(q=>q.role!=='reveal'),q=>q.areaM2);
  if(Math.abs(grossFaceM2-openingDeductionM2-netFaceM2)>Math.max(EPS,grossFaceM2*1e-10))fail('clipped room face area not conserved');
  const unknownRoles=quantities.filter(q=>q.amount===null).map(q=>q.role),knownSubtotal=sum(quantities,q=>q.amount??0),building=p.buildings.find(b=>b.id===p.levels.find(l=>l.id===r.levelId).buildingId);
  return {projectId:p.id,projectRevision:p.revision,projectSHA256:digest,spaceId,edgeIndex,levelId:r.levelId,wallId:w.id,side,units:'m',measurementSource:result.measurementSource,hostFromM:from,hostToM:to,finishBandM:[options.bottomM,options.topM],worldEndpoints:[A,B].map(v=>[building.x+v[0],building.y+v[1],origin[2]]),grossFaceM2,openingDeductionM2,netFaceM2,openings:openingRows,patches,quantities,budget:{currency:options.currency,knownSubtotal,total:unknownRoles.length?null:knownSubtotal,unknownRoles},wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'One selected outer-ring edge; no other edges, inner holes, corner joints, other-wall intrusion, opposite-side coordination or whole-room approval.'};
}

/** Measure every reviewed outer edge of one authored room at one finish band.
 * Inner holes and cross-room coordination require separate explicit coverage.
 * Never issue a room subtotal from incomplete or ambiguous edge selections.
 */
export async function measureAuthoredPolygonRoomWalls(input,options){
  checkJSON(input);checkJSON(options);
  input=structuredClone(input);options=structuredClone(options);
  plain(options,['spaceId','expectedRevision','expectedProjectSHA256','bottomM','topM','currency','edges'],'polygon room wall options');
  const digest=await hashJSON(input);
  if(input.revision!==options.expectedRevision||digest!==options.expectedProjectSHA256)fail('stale source project digest or revision');
  const p=normalizeBuildingProject(input),r=p.bim?.authoring?.rooms.find(v=>v.id===options.spaceId);
  if(!r||(p.bim.assignments.find(v=>v.objectId===r.id)?.phase??r.phase)==='demolished')fail('active authored room required');
  if(r.holes.length||r.holeBoundaries.length||r.extraHoles.length)fail('inner room boundary finish coverage required');
  const ring=deriveRoomProfile(r,p);
  if(!Array.isArray(options.edges)||options.edges.length!==ring.length)fail('every outer room edge requires one selection');
  const seen=new Set();
  for(const edge of options.edges){
    plain(edge,['edgeIndex','wallId','side','skirtingHeightM','revealDetails','measurementSource','rates'],'room wall edge selection');
    if(!Number.isSafeInteger(edge.edgeIndex)||edge.edgeIndex<0||edge.edgeIndex>=ring.length||seen.has(edge.edgeIndex))fail('invalid or duplicate room edge selection');
    seen.add(edge.edgeIndex);
  }
  const {edges,...common}=options,results=[];
  for(const edge of [...edges].sort((a,b)=>a.edgeIndex-b.edgeIndex)){
    const result=await measureAuthoredPolygonWallEdge(input,{...common,...edge});
    results.push(result);
  }
  // A host face interval may belong to only one selected edge in this room.
  for(let i=0;i<results.length;i++)for(let j=0;j<i;j++){
    const a=results[i],b=results[j];
    if(a.wallId===b.wallId&&a.side===b.side&&Math.min(a.hostToM,b.hostToM)-Math.max(a.hostFromM,b.hostFromM)>EPS)fail('overlapping selected host face intervals');
  }
  const quantities=results.flatMap(e=>e.quantities.map(q=>({...q,spaceId:r.id,levelId:r.levelId,edgeIndex:e.edgeIndex,side:e.side})));
  const unknownItems=quantities.filter(q=>q.amount===null).map(({edgeIndex,wallId,side,role})=>({edgeIndex,wallId,side,role}));
  const knownSubtotal=sum(quantities,q=>q.amount??0),grossFaceM2=sum(results,e=>e.grossFaceM2),openingDeductionM2=sum(results,e=>e.openingDeductionM2),netFaceM2=sum(results,e=>e.netFaceM2);
  return {projectId:p.id,projectRevision:p.revision,projectSHA256:digest,spaceId:r.id,levelId:r.levelId,units:'m',
    outerEdgeCount:ring.length,measuredEdgeCount:results.length,grossFaceM2,openingDeductionM2,netFaceM2,edges:results,quantities,
    budget:{currency:options.currency,knownSubtotal,total:unknownItems.length?null:knownSubtotal,unknownItems},
    wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,
    scope:'All explicitly reviewed outer edges of one room at one finish band; excludes wall joints, intrusions, installed thickness, other rooms and opposite-side coordination.'};
}
