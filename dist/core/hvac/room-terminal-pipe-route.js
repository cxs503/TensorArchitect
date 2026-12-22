/** WP-012: candidate pipe route handoff from a replayed room thermal duty. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,rows,text,hashJSON,csv} from '../production-data.js';
import {buildRoomOpeningDelivery} from './room-opening-delivery.js';
import {inspectPortFace} from './equipment-port-fit.js';
const roles={'vrf-cooling':['refrigerant-liquid','refrigerant-gas'],'radiant-heating':['heating-supply','heating-return']};
const tol=.002;
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const point=v=>{if(!Array.isArray(v)||v.length!==3||v.some(x=>!Number.isFinite(x)))throw new TypeError('finite world point required');return v;};
const live=(p,e)=>e&&(p.bim.assignments.find(a=>a.objectId===e.id)?.phase??e.phase)!=='demolished';
function ref(p,k,category){
 const e=p.bim.elements.find(v=>v.id===id(k)),l=p.levels.find(v=>v.id===e?.levelId),b=p.buildings.find(v=>v.id===l?.buildingId),s=p.bim.systems.find(v=>v.id===e?.systemId);
 if(!live(p,e)||!l||!b||!s||e.category!==category||e.geometry.kind!==(category==='pipe'?'segment':'box'))throw new RangeError('missing or invalid live '+category+' '+k);
 return {e,l,b,s,origin:[b.x,b.y,l.elevation]};
}
/** V2: project-scoped geometry context recorded by the source reviewer, not an approval. */
export async function thermalRouteObjectSHA256(p,k,category){
 const {e,l,b,s}=ref(p,k,category);return hashJSON({schema:'tensorarchitect.thermal-route-object/2',projectId:id(p.id),object:e,level:l,building:b,system:s,assignment:p.bim.assignments.find(a=>a.objectId===k)??null});
}
async function route(p,r,raw){
 const base={spaceId:r.spaceId,role:raw.role,terminalId:r.thermalTerminal?.placement?.objectId??null,remoteId:raw.remoteId??null,roomDependencySHA256:r.dependencySHA256,status:'blocked',issues:[],segments:[],lengthM:null,verticalSpanM:null,terminalPort:null,remotePort:null,requiredWaterKgS:r.thermalTerminal?.water?.requiredMassFlowKgS??null};
 const fail=code=>({...base,issues:[code]});
 if(!base.terminalId)return fail('missing-current-terminal-placement');
 if(raw.roomDependencySHA256!==r.dependencySHA256)return fail('stale-room-duty');
 if(raw.confirmed!==true||typeof raw.source!=='string'||!raw.source.trim())return fail('unconfirmed-route-source');
 try{
  const a=ref(p,base.terminalId,'equipment'),b=ref(p,raw.remoteId,'equipment');
  if(a.e.id===b.e.id||a.b.id!==b.b.id)return fail('invalid-remote-equipment');
  if(raw.terminalContextSHA256!==await thermalRouteObjectSHA256(p,a.e.id,'equipment')||raw.remoteContextSHA256!==await thermalRouteObjectSHA256(p,b.e.id,'equipment'))return fail('stale-equipment-context');
  const segments=[];
  for(const d of rows(raw.segments,'pipe segments',100)){
   plain(d,['objectId','contextSHA256','direction'],'pipe reference');
   const q=ref(p,d.objectId,'pipe'),g=q.e.geometry;
   if(q.b.id!==a.b.id||q.s.id!==raw.pipeSystemId||q.s.discipline!=='plumbing'||g.section!=='circle'||!(g.wallThickness>0)||!['start-to-end','end-to-start'].includes(d.direction))return fail('invalid-pipe-system-or-section');
   if(d.contextSHA256!==await thermalRouteObjectSHA256(p,q.e.id,'pipe'))return fail('stale-pipe-context');
   const ends=[g.start,g.end].map(v=>v.map((n,i)=>n+q.origin[i]));if(d.direction==='end-to-start')ends.reverse();
   segments.push({objectId:q.e.id,levelId:q.l.id,fromM:ends[0],toM:ends[1],lengthM:dist(...ends),outerDiameterM:g.diameter,innerDiameterM:g.diameter-2*g.wallThickness,contextSHA256:d.contextSHA256,geometry:g});
  }
  if(!segments.length)return fail('missing-pipe-segments');
  const issues=[];
  for(let i=1;i<segments.length;i++){
   if(dist(segments[i-1].toM,segments[i].fromM)>tol)issues.push('pipe-gap:'+segments[i].objectId);
   if(Math.abs(segments[i-1].innerDiameterM-segments[i].innerDiameterM)>.001)issues.push('unverified-transition:'+segments[i].objectId);
  }
  function port(e,s,v,side){
   if(v?.confirmed!==true||typeof v.source!=='string'||!v.source.trim()){issues.push('missing-port:'+side);return null;}
   plain(v,['confirmed','source','pointM','normalM','diameterM'],'circular pipe port');
   const fit=inspectPortFace(e.e.geometry,e.origin,point(v.pointM),s,s.geometry,side,{source:v.source,section:'circle',diameterM:v.diameterM,normalM:point(v.normalM)});
   issues.push(...fit.issues.map(k=>side+':'+k));return {...fit,pointM:v.pointM,source:v.source};
  }
  const terminalPort=port(a,segments[0],raw.terminalPort,'from'),remotePort=port(b,segments.at(-1),raw.remotePort,'to');
  const z=segments.flatMap(s=>[s.fromM[2],s.toM[2]]);
  const lengthM=segments.reduce((sum,s)=>sum+s.lengthM,0);
  return {...base,source:text(raw.source,'route source'),pipeSystemId:raw.pipeSystemId,terminalContextSHA256:raw.terminalContextSHA256,remoteContextSHA256:raw.remoteContextSHA256,segments:segments.map(({geometry,...s})=>s),lengthM,verticalSpanM:Math.max(...z)-Math.min(...z),terminalPort,remotePort,status:issues.length?'requires-correction':'candidate-centerline-port-fit',issues};
 }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;return fail(e.message);}
}
/** Distinct individually fitted circular openings must not overlap on the same equipment face. */
function rejectOverlappingPorts(output,given){
 const ports=[];
 for(const row of output){
  const raw=given.get(row.spaceId+':'+row.role);
  for(const side of ['terminal','remote']){
   const fit=row[side+'Port'],spec=raw?.[side+'Port'],objectId=row[side+'Id'];
   if(fit?.status!=='clear-opening-fit'||!objectId)continue;
   const norm=Math.hypot(...spec.normalM),normal=spec.normalM.map(v=>v/norm);
   ports.push({row,side,objectId,point:fit.pointM,normal,radius:spec.diameterM/2});
  }
 }
 for(let i=0;i<ports.length;i++)for(let j=i+1;j<ports.length;j++){
  const a=ports[i],b=ports[j];if(a.objectId!==b.objectId)continue;
  const dot=a.normal.reduce((sum,v,k)=>sum+v*b.normal[k],0);if(dot<1-1e-6)continue;
  const delta=a.point.map((v,k)=>v-b.point[k]),normalGap=delta.reduce((sum,v,k)=>sum+v*a.normal[k],0);
  const gap=Math.hypot(...delta.map((v,k)=>v-normalGap*a.normal[k]));
  if(gap>=a.radius+b.radius-1e-9)continue;
  for(const p of [a,b]){const issue='overlapping-equipment-port:'+p.side;if(!p.row.issues.includes(issue))p.row.issues.push(issue);p.row.status='requires-correction';}
 }
}
export async function buildRoomTerminalPipeRoute(raw){
 checkJSON(raw);plain(raw,['openingInput','routes'],'thermal route input');const x=structuredClone(raw),p=normalizeBuildingProject(x.openingInput.project),room=await buildRoomOpeningDelivery(x.openingInput),given=new Map(),used=new Set(),ports=[];
 for(const v of rows(x.routes,'route records',600)){
  plain(v,['spaceId','role','roomDependencySHA256','confirmed','source','remoteId','pipeSystemId','terminalContextSHA256','remoteContextSHA256','terminalPort','remotePort','segments'],'thermal route');
  const rr=room.rooms.find(r=>r.spaceId===v.spaceId),key=v.spaceId+':'+v.role;
  if(!rr||!roles[rr.thermalTerminal?.kind]?.includes(v.role)||given.has(key))throw new RangeError('unknown or duplicate room route');given.set(key,v);
  for(const d of rows(v.segments,'pipe segments',100)){const k=id(d.objectId);if(used.has(k))throw new RangeError('reused pipe segment');used.add(k);}
  for(const [objectId,port] of [[rr.thermalTerminal?.placement?.objectId,v.terminalPort],[v.remoteId,v.remotePort]])if(objectId&&port?.confirmed===true&&Array.isArray(port.pointM)&&port.pointM.length===3&&port.pointM.every(Number.isFinite)){
   if(ports.some(q=>q.objectId===objectId&&dist(q.pointM,port.pointM)<=tol))throw new RangeError('reused equipment port');ports.push({objectId,pointM:port.pointM});
  }
 }
 const output=[];
 for(const r of room.rooms)for(const role of roles[r.thermalTerminal?.kind]??[]){const v=given.get(r.spaceId+':'+role);output.push(v?await route(p,r,v):{spaceId:r.spaceId,role,status:'blocked',issues:['missing-route'],segments:[],lengthM:null,verticalSpanM:null});}
 rejectOverlappingPorts(output,given);
 const association={...room.association,openingInputSHA256:room.association.inputSHA256,routeInputSHA256:await hashJSON(x)};
 const columns=['spaceId','role','terminalId','remoteId','status','lengthM','verticalSpanM','requiredWaterKgS'];
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const report={schema:'tensorarchitect.room-terminal-pipe-route/1',association,rows:output,coverage:{expectedRoutes:output.length,candidateRoutes:output.filter(r=>r.status==='candidate-centerline-port-fit').length,selectedWithoutThermalKind:room.rooms.filter(r=>!roles[r.thermalTerminal?.kind]).map(r=>r.spaceId),unselectedSpaceIds:room.coverage.unselectedSpaceIds},engineeringApproved:false,readyForConstruction:false,limitations:['Independent room pipe chains from terminal to remote equipment (not flow direction). Shared branches, fittings, refrigerant correction, pressure/thermal losses, pipe support, clash and installation remain unverified. Centerline length is not equivalent length or approved budget quantity.']};
 return {...report,routeCSV:csv([['projectSHA256','routeInputSHA256',...columns],...output.map(r=>[association.projectSHA256,association.routeInputSHA256,...columns.map(k=>safe(r[k]??null))])]),calculationJSON:JSON.stringify(report,null,2)+'\n'};
}
export async function verifyRoomTerminalPipeRoute(raw,receipt){const current=await buildRoomTerminalPipeRoute(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered thermal route');return current;}
