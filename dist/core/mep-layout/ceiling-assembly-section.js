/** Bounded prismatic ceiling assembly and true orthogonal box sections; no support or fire design. */
import {checkJSON,clone,plain,rows,id,text,finite,unique,choice,hashJSON,sha256} from '../production-data.js';
import {measureRoomHorizontalFinishes} from '../interiors/room-horizontal-finishes.js';
import {checkCeilingOpeningEquipment} from './ceiling-opening-equipment.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
const EPS=1e-8;
const limits=(v,i)=>[Math.min(...v.map(p=>p[i])),Math.max(...v.map(p=>p[i]))];
const mm=v=>v*1000;
const fmt=v=>String(Number(mm(v).toFixed(3)));
function cutBox(v,axis,cut){
  const other=1-axis,hits=[];
  for(let i=0;i<v.length;i++){
    const a=v[i],b=v[(i+1)%v.length],da=a[other]-cut,db=b[other]-cut;
    if(da===0)hits.push(a[axis]);
    if(da*db<0)hits.push(a[axis]+(b[axis]-a[axis])*(-da)/(db-da));
  }
  if(hits.length<2)throw new RangeError('equipment centre cut failed');
  return [Math.min(...hits),Math.max(...hits)];
}
function panelIntervals(room,axis,cut){
  const other=1-axis,[lo,hi]=limits(room.ceiling.outerVertices,axis),[a,b]=limits(room.ceiling.outerVertices,other),boundaryOpeningIds=[],cuts=[];
  const roomBoundary=Math.abs(cut-a)<=EPS||Math.abs(cut-b)<=EPS;
  const outsideRoom=cut<a-EPS||cut>b+EPS;
  if(outsideRoom||roomBoundary)return {intervals:[],boundaryOpeningIds,roomBoundary,outsideRoom};
  for(const h of room.ceiling.exclusions){
    const [p,q]=limits(h.vertices,other);
    if(Math.abs(cut-p)<=EPS||Math.abs(cut-q)<=EPS)boundaryOpeningIds.push(h.id);
    else if(cut>p&&cut<q)cuts.push(limits(h.vertices,axis));
  }
  cuts.sort((x,y)=>x[0]-y[0]);const intervals=[];let cursor=lo;
  for(const [p,q] of cuts){if(p>cursor)intervals.push([cursor,p]);cursor=Math.max(cursor,q);}
  if(hi>cursor)intervals.push([cursor,hi]);return {intervals,boundaryOpeningIds,roomBoundary,outsideRoom};
}
/** Measure explicit installed layer geometry independently of terminal availability.
 * The original section entry continues to require its full terminal review. */
export async function measureCeilingAssemblyLayers(raw){
  checkJSON(raw);const request=clone(raw);plain(request,['project','finishOptions','assemblies'],'ceiling layer measurement');
  const input=request;
  const finish=await measureRoomHorizontalFinishes(input.project,input.finishOptions),roomMap=new Map(finish.rooms.map(r=>[r.spaceId,r])),levels=new Map(input.project.levels.map(l=>[l.id,l]));
  const selected=rows(request.assemblies,'assemblies',100);unique(selected.map(a=>id(a?.spaceId,'assembly space')),'assembly spaces');
  if(selected.length!==roomMap.size)throw new RangeError('one explicit assembly per selected room required');
  const assemblies=new Map();
  for(const a of selected){
    plain(a,['spaceId','layers','layerModel','openingTreatment'],'assembly');choice(a.layerModel,['solid-uniform'],'layer model');choice(a.openingTreatment,['through-all-layers'],'opening treatment');const r=roomMap.get(a.spaceId);if(!r)throw new RangeError('assembly space not selected');
    const layers=rows(a.layers,'layers',16);if(!layers.length)throw new RangeError('explicit material layers required');unique(layers.map(l=>id(l?.id,'layer id')),'layer ids');
    const bottom=r.ceiling.elevationM;let thicknessM=0;
    const materialLayers=layers.map(l=>{
      plain(l,['id','materialId','materialSource','thicknessM','thicknessSource'],'layer');
      const t=finite(l.thicknessM,'layer thickness',1e-5,2),z0=bottom+thicknessM;thicknessM+=t;
      return {id:l.id,materialId:id(l.materialId,'material id'),materialSource:text(l.materialSource,'material source'),thicknessSource:text(l.thicknessSource,'thickness source'),thicknessM:t,bottomM:z0,topM:bottom+thicknessM,netAreaM2:r.ceiling.netAreaM2,netVolumeM3:r.ceiling.netAreaM2*t};
    });
    if(r.ceiling.offsetM+thicknessM>levels.get(r.levelId).height+EPS)throw new RangeError('assembly extends beyond selected level');
    assemblies.set(r.spaceId,{spaceId:r.spaceId,levelId:r.levelId,bottomM:bottom,topM:bottom+thicknessM,thicknessM,heightStatus:r.heightStatus,layerModel:a.layerModel,openingTreatment:a.openingTreatment,layers:materialLayers});
  }
  return {finish,assemblies:[...assemblies.values()]};
}
export async function createCeilingAssemblySections(raw){
  checkJSON(raw);const request=clone(raw);plain(request,['coordinationInput','expectedCoordinationSHA256','assemblies','expectedAssembliesSHA256'],'ceiling assembly request');
  const input=request.coordinationInput,review=await checkCeilingOpeningEquipment(input),coordinationSHA256=await hashJSON(review),assembliesSHA256=await hashJSON(request.assemblies);
  if(request.expectedCoordinationSHA256!==coordinationSHA256||request.expectedAssembliesSHA256!==assembliesSHA256)throw new RangeError('stale or unbound coordination or assembly');
  const measured=await measureCeilingAssemblyLayers({project:input.project,finishOptions:input.finishOptions,assemblies:request.assemblies});
  const roomMap=new Map(measured.finish.rooms.map(r=>[r.spaceId,r])),assemblies=new Map(measured.assemblies.map(a=>[a.spaceId,a]));
  const files=[],sections=[],checks=[];
  for(const c of review.checks){
    const room=roomMap.get(c.spaceId),a=assemblies.get(c.spaceId),v=c.equipmentWorldFootprint;
    const equipmentBottomM=a.bottomM-c.belowPlaneM,equipmentTopM=a.bottomM+c.abovePlaneM,aboveAssemblyM=equipmentTopM-a.topM;
    const throughStatus=c.status!=='fits-declared-opening'?c.status:aboveAssemblyM< -EPS?'partial-thickness-crossing':aboveAssemblyM<=EPS?'assembly-top-boundary-review':'fits-declared-assembly';
    const own=[];
    for(const axis of [0,1]){
      const cut=v.reduce((sum,p)=>sum+p[1-axis],0)/v.length,eq=cutBox(v,axis,cut),panel=panelIntervals(room,axis,cut);
      const sheet={primitives:[]},groups=[];
      const line=(p,q,layer)=>sheet.primitives.push({type:'line',a:p.map(mm),b:q.map(mm),layer});
      const label=(value,p)=>sheet.primitives.push({type:'text',value,at:p.map(mm),size:80,layer:'NOTE'});
      const rect=(x0,x1,z0,z1,layer,refs)=>{const verticesM=[[x0,z0],[x1,z0],[x1,z1],[x0,z1]],firstEntityOrdinal=sheet.primitives.length+1;verticesM.forEach((p,i)=>line(p,verticesM[(i+1)%4],layer));groups.push({...refs,verticesM,firstEntityOrdinal,entityCount:4,layer:'TA_'+layer});};
      for(const l of a.layers)for(const [x0,x1] of panel.intervals)rect(x0,x1,l.bottomM,l.topM,'GEOMETRY',{kind:'material-layer',layerId:l.id,materialId:l.materialId});
      rect(eq[0],eq[1],equipmentBottomM,equipmentTopM,'SYSTEM',{kind:'equipment',equipmentId:c.equipmentId});
      const [lo,hi]=limits(room.ceiling.outerVertices,axis),x=Math.max(hi,eq[1])+.3,z=Math.max(a.topM,equipmentTopM);
      const cutStatus=panel.outsideRoom?'outside-room-section-review':panel.roomBoundary||panel.boundaryOpeningIds.length?'boundary-cut-review':'section-defined';
      const notes=['CEILING ASSEMBLY SECTION - REVIEW ONLY','ROOM '+c.spaceId+' LEVEL '+room.levelId+' OPENING '+c.openingId+' EQUIPMENT '+c.equipmentId,'WORLD '+(axis===0?'X':'Y')+' / Z; CUT '+(axis===0?'Y':'X')+'='+fmt(cut)+' mm; MODELSPACE 1:1 mm','CEILING='+fmt(a.bottomM)+' TOP='+fmt(a.topM)+' mm; EQUIPMENT ABOVE TOP='+fmt(aboveAssemblyM)+' mm',throughStatus+' / '+cutStatus,...a.layers.map(l=>l.id+' '+l.materialId+' THICKNESS '+fmt(l.thicknessM)+' mm')];
      notes.forEach((n,i)=>label(n,[x,z-.16*i]));
      const name='ceiling-section-'+String(sections.length+1).padStart(3,'0')+'.dxf',content=exportProductionSheetDXF(sheet),digest=await sha256(content);
      files.push({name,mime:'application/dxf',content,sha256:digest});
      sections.push({name,sha256:digest,spaceId:c.spaceId,levelId:room.levelId,openingId:c.openingId,equipmentId:c.equipmentId,horizontalAxis:axis===0?'X':'Y',cutCoordinateM:cut,cutStatus,...panel,groups,entityCount:sheet.primitives.length});own.push(cutStatus);
    }
    checks.push({spaceId:c.spaceId,openingId:c.openingId,equipmentId:c.equipmentId,planeStatus:c.status,throughStatus,equipmentBottomM,equipmentTopM,aboveAssemblyM,sectionStatuses:own});
  }
  return {files,manifest:{projectId:review.projectId,projectRevision:review.projectRevision,projectSHA256:review.projectSHA256,coordinationSHA256,assembliesSHA256,units:'mm',assemblies:[...assemblies.values()],checks,sections,unmatchedOpenings:review.unmatchedOpenings,unselectedBaseSpaces:review.unselectedBaseSpaces,scopeClear:review.scopeClear&&[...assemblies.values()].every(a=>a.heightStatus==='above-target')&&checks.every(c=>c.throughStatus==='fits-declared-assembly'&&c.sectionStatuses.every(s=>s==='section-defined')),engineeringApproved:false,readyForConstruction:false,scope:'Selected rectangular rooms with explicit continuous prismatic layers above the ceiling finish plane, all declared openings assumed through all layers, and selected live mechanical box centre sections. No inferred support, access, fire rating, structural interface, attachment, manufacturing waste, DWG or print approval.'}};
}
