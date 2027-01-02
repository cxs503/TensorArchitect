/** Selected rectangular bottom-face service reservations through explicit ceiling assembly openings.
 * No personnel route, hatch hardware, unselected obstacle coverage or construction approval.
 */
import {checkJSON,clone,plain,rows,id,text,finite,unique,hashJSON,sha256} from '../production-data.js';
import {measureRoomHorizontalFinishes} from '../interiors/room-horizontal-finishes.js';
import {createCeilingAssemblySections} from './ceiling-assembly-section.js';
import {checkEquipmentServiceEnvelopes} from './equipment-service-envelope.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
const EPS=1e-8;
const key=(space,opening)=>JSON.stringify([space,opening]);
const limits=(vertices,axis)=>[Math.min(...vertices.map(v=>v[axis])),Math.max(...vertices.map(v=>v[axis]))];
const near=(x,y)=>Math.abs(x-y)<=EPS;
const add=(a,b)=>a.map((v,i)=>v+b[i]);
function panelCut(room,axis,cut){
  const other=1-axis,[lo,hi]=limits(room.ceiling.outerVertices,axis),[a,b]=limits(room.ceiling.outerVertices,other);
  if(cut<=a+EPS||cut>=b-EPS)return {intervals:[],boundaryOpeningIds:[],status:'room-cut-review'};
  const holes=[],boundaryOpeningIds=[];
  for(const h of room.ceiling.exclusions){const [p,q]=limits(h.vertices,other);if(near(cut,p)||near(cut,q))boundaryOpeningIds.push(h.id);else if(cut>p&&cut<q)holes.push(limits(h.vertices,axis));}
  const intervals=[];let cursor=lo;
  for(const [p,q] of holes.sort((x,y)=>x[0]-y[0])){if(p>cursor)intervals.push([cursor,p]);cursor=Math.max(cursor,q);}
  if(cursor<hi)intervals.push([cursor,hi]);
  return {intervals,boundaryOpeningIds,status:boundaryOpeningIds.length?'opening-cut-boundary-review':'section-defined'};
}
export async function createCeilingServiceAccess(raw){
  checkJSON(raw);const q=clone(raw);plain(q,['assemblyRequest','serviceInput','expectedAssemblyManifestSHA256','expectedServiceSHA256','bindings'],'ceiling service access');
  const a=q.assemblyRequest,s=q.serviceInput;
  if(await hashJSON(a?.coordinationInput?.project)!==await hashJSON(s?.project)||await hashJSON(a?.coordinationInput?.finishOptions)!==await hashJSON(s?.finishOptions))throw new RangeError('assembly and service require the same current project and finishes');
  const assembly=(await createCeilingAssemblySections(a)).manifest,service=await checkEquipmentServiceEnvelopes(s),assemblyManifestSHA256=await hashJSON(assembly),serviceSHA256=await hashJSON(service);
  if(q.expectedAssemblyManifestSHA256!==assemblyManifestSHA256||q.expectedServiceSHA256!==serviceSHA256)throw new RangeError('stale assembly or service report');
  const finish=await measureRoomHorizontalFinishes(s.project,s.finishOptions),rooms=new Map(finish.rooms.map(r=>[r.spaceId,r])),assemblies=new Map(assembly.assemblies.map(r=>[r.spaceId,r])),reservations=new Map(service.reservations.map(r=>[r.reservationId,r]));
  const occupied=new Set(assembly.checks.map(c=>key(c.spaceId,c.openingId))),used=new Set(),selected=new Set(),checks=[],sections=[],files=[];
  const bindings=rows(q.bindings,'access bindings',100);if(!bindings.length)throw new RangeError('explicit access bindings required');
  unique(bindings.map(b=>id(b?.reservationId,'reservation ID')),'reservation binding');unique(bindings.map(b=>key(id(b?.spaceId,'space ID'),id(b?.openingId,'opening ID'))),'access opening binding');
  for(const b of bindings){
    plain(b,['reservationId','spaceId','openingId','openingPurposeSource','requiredEdgeGapM','gapSource'],'access binding');
    const r=reservations.get(b.reservationId),room=rooms.get(b.spaceId),layer=assemblies.get(b.spaceId),hole=room?.ceiling.exclusions.find(h=>h.id===b.openingId);
    if(!r||!room||!layer||!hole||r.spaceId!==room.spaceId||r.levelId!==layer.levelId||r.face!=='-z')throw new RangeError('same-room bottom-face reservation and explicit ceiling exclusion required');
    const openingPurposeSource=text(b.openingPurposeSource,'access opening purpose source'),gapSource=text(b.gapSource,'access gap source'),requiredEdgeGapM=finite(b.requiredEdgeGapM,'required access edge gap',0,10);
    const k=key(b.spaceId,b.openingId);used.add(k);selected.add(r.reservationId);
    const zone=r.zoneWorldBoundsM,building=s.project.buildings.find(v=>v.id===r.buildingId),level=s.project.levels.find(v=>v.id===r.levelId),origin=[building.x,building.y,level.elevation];
    const host={min:add(origin,r.equipmentLocalBoundsM.min),max:add(origin,r.equipmentLocalBoundsM.max)};
    const [x0,x1]=limits(hole.vertices,0),[y0,y1]=limits(hole.vertices,1),gap=[zone.min[0]-x0,x1-zone.max[0],zone.min[1]-y0,y1-zone.max[1]],minGap=Math.min(...gap);
    const aboveAssemblyM=host.min[2]-layer.topM,belowFinishM=layer.bottomM-zone.min[2];
    const reasons=[];
    if(occupied.has(k))reasons.push('opening-already-assigned-to-terminal');
    if(aboveAssemblyM<=EPS||belowFinishM<=EPS)reasons.push('insufficient-strict-vertical-crossing');
    if(minGap< -EPS)reasons.push('opening-envelope-conflict');else if(minGap-requiredEdgeGapM<=EPS)reasons.push('edge-gap-review');
    if(!r.hostInRoom||r.roomBoundaryStatus!=='inside-room-level'||r.heightStatus!=='above-target')reasons.push('room-or-height-review');
    if(zone.min[2]-room.floor.elevationM<=EPS)reasons.push('finished-floor-boundary-review');
    if(r.coverageStatus!=='selected-obstacles-tested'||!r.obstacleChecks.every(c=>c.status==='clear-for-declared-envelope'))reasons.push('obstacle-review');
    const own=[];
    for(const axis of [0,1]){
      const other=1-axis,cut=(host.min[other]+host.max[other])/2,panel=panelCut(room,axis,cut),sheet={primitives:[]},groups=[];
      if(panel.status!=='section-defined'&&!reasons.includes('section-boundary-review'))reasons.push('section-boundary-review');
      const line=(a,b,layer)=>sheet.primitives.push({type:'line',a:a.map(v=>v*1000),b:b.map(v=>v*1000),layer});
      const rect=(x0,x1,z0,z1,layer,refs)=>{const verticesM=[[x0,z0],[x1,z0],[x1,z1],[x0,z1]],firstEntityOrdinal=sheet.primitives.length+1;verticesM.forEach((p,i)=>line(p,verticesM[(i+1)%4],layer));groups.push({...refs,verticesM,firstEntityOrdinal,entityCount:4,layer:'TA_'+layer});};
      for(const l of layer.layers)for(const [lo,hi] of panel.intervals)rect(lo,hi,l.bottomM,l.topM,'GEOMETRY',{kind:'material-layer',layerId:l.id,materialId:l.materialId});
      rect(host.min[axis],host.max[axis],host.min[2],host.max[2],'SYSTEM',{kind:'equipment',equipmentId:r.equipmentId});
      rect(zone.min[axis],zone.max[axis],zone.min[2],zone.max[2],'TABLE',{kind:'reservation',reservationId:r.reservationId});
      const [hlo,hhi]=limits(hole.vertices,axis),[otherLo,otherHi]=limits(hole.vertices,other);
      if(cut>otherLo+EPS&&cut<otherHi-EPS)rect(hlo,hhi,layer.bottomM,layer.topM,'NOTE',{kind:'opening-void',openingId:b.openingId});
      const x=Math.max(limits(room.ceiling.outerVertices,axis)[1],zone.max[axis],host.max[axis])+.3,z=Math.max(layer.topM,host.max[2]);
      const notes=['CEILING SERVICE ACCESS - REVIEW ONLY','ROOM '+room.spaceId+' OPENING '+b.openingId+' RESERVATION '+r.reservationId,'WORLD '+(axis===0?'X':'Y')+' / Z; CUT '+(axis===0?'Y':'X')+'='+String(cut*1000)+' mm; 1:1 mm','GEOMETRY=solid layer; SYSTEM=equipment; TABLE=service reserve; NOTE=opening void','Selected obstacles checked in report, not drawn; no actual access approval'];
      notes.forEach((value,i)=>sheet.primitives.push({type:'text',value,at:[x*1000,(z-i*.16)*1000],size:80,layer:'NOTE'}));
      const name='ceiling-access-'+String(sections.length+1).padStart(3,'0')+'.dxf',content=exportProductionSheetDXF(sheet),digest=await sha256(content);
      files.push({name,mime:'application/dxf',content,sha256:digest});sections.push({name,sha256:digest,reservationId:r.reservationId,spaceId:room.spaceId,levelId:r.levelId,openingId:b.openingId,horizontalAxis:axis===0?'X':'Y',cutCoordinateM:cut,groups,entityCount:sheet.primitives.length,...panel});own.push(name);
    }
    checks.push({reservationId:r.reservationId,equipmentId:r.equipmentId,spaceId:room.spaceId,levelId:r.levelId,openingId:b.openingId,openingPurposeSource,gapSource,requiredEdgeGapM,openingSource:hole.source,openingWorldVertices:hole.vertices,equipmentWorldBoundsM:host,zoneWorldBoundsM:zone,assemblyBottomM:layer.bottomM,assemblyTopM:layer.topM,aboveAssemblyM,belowFinishM,edgeGapsM:{left:gap[0],right:gap[1],bottom:gap[2],top:gap[3]},minimumEdgeGapM:minGap,obstacleChecks:r.obstacleChecks,coverageStatus:r.coverageStatus,sectionNames:own,reasons,selectedAccessClear:reasons.length===0});
  }
  const unboundReservations=service.reservations.filter(r=>!selected.has(r.reservationId)).map(r=>r.reservationId),unboundOpenings=assembly.unmatchedOpenings.filter(h=>!used.has(key(h.spaceId,h.openingId)));
  return {files,manifest:{projectId:service.projectId,projectRevision:service.projectRevision,projectSHA256:service.projectSHA256,assemblyManifestSHA256,serviceSHA256,inputsSHA256:await hashJSON(q),units:'mm',toleranceM:EPS,checks,sections,unboundReservations,unboundOpenings,uncoveredSelectedSpaces:service.uncoveredSelectedSpaces,unselectedBaseSpaces:service.unselectedBaseSpaces,assemblyTerminalChecks:assembly.checks,selectedAccessClear:checks.every(c=>c.selectedAccessClear)&&!unboundReservations.length,engineeringApproved:false,readyForConstruction:false,scope:'Explicit bottom-face rectangular service reserves through selected rectangular voids assumed continuous through solid ceiling layers. Other openings and terminal checks remain separate; selected duct/tray obstacle tests only. No personnel route, hatch hardware, supports, fire rating, all-model coverage, native DWG, print or professional approval.'}};
}


/** Accept only the exact review package reproduced from the active trusted task.
 * A matching uploaded digest alone is not evidence of a valid geometry or revision. */
export async function receiveCeilingServiceAccess(raw){
  checkJSON(raw,{maxBytes:32*1024*1024});plain(raw,['trustedInput','manifest','files'],'service access receipt');
  const {trustedInput,manifest,files}=clone(raw);
  checkJSON(trustedInput);checkJSON(manifest);
  const received=rows(files,'access receipt files',200);
  if(!received.length)throw new RangeError('access receipt files required');
  for(const f of received){
    plain(f,['name','mime','content','sha256'],'access receipt file');
    if(typeof f.name!=='string'||!/^ceiling-access-[0-9]{3}\.dxf$/.test(f.name)||f.mime!=='application/dxf'||typeof f.content!=='string'||typeof f.sha256!=='string'||!/^[a-f0-9]{64}$/.test(f.sha256))throw new TypeError('invalid access receipt file');
    if(await sha256(f.content)!==f.sha256)throw new RangeError('access receipt digest mismatch');
  }
  unique(received.map(f=>f.name),'access receipt file');
  const replay=await createCeilingServiceAccess(trustedInput),manifestSHA256=await hashJSON(replay.manifest);
  if(await hashJSON(manifest)!==manifestSHA256)throw new RangeError('access receipt native manifest replay mismatch');
  const byName=new Map(received.map(f=>[f.name,f]));
  if(received.length!==replay.files.length)throw new RangeError('access receipt file coverage mismatch');
  for(const f of replay.files){const actual=byName.get(f.name);if(!actual||actual.mime!==f.mime||actual.sha256!==f.sha256||actual.content!==f.content)throw new RangeError('access receipt native drawing replay mismatch: '+f.name);}
  const m=replay.manifest,receipt={projectId:m.projectId,projectRevision:m.projectRevision,projectSHA256:m.projectSHA256,inputsSHA256:m.inputsSHA256,manifestSHA256,files:replay.files.map(({name,sha256})=>({name,sha256})),nativeReplayVerified:true,selectedAccessClear:m.selectedAccessClear,engineeringApproved:false,readyForConstruction:false};
  return {receipt,manifest:m,receiptSHA256:await hashJSON(receipt)};
}
