/** WP-013: explicitly mapped straight full-bore fire-water pipes, not an inferred fire service. */
import {buildFireWaterReviewSchedule} from './fire-water-review-schedule.js';
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,hashJSON,csv,clone} from '../production-data.js';
const safe=v=>typeof v==='string'&&(/^\s*[=+@-]|^[\t\r\n]/.test(v))?"'"+v:v;
const point=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
/** Internal normalized project slice; the public async entry verifies the project digest. */
export function assessFireWaterBimRoutes(project,raw){
 checkJSON(raw);plain(raw,['reviewInput','systemId','serviceSource','endpointToleranceM','nodes','links'],'fire BIM routes');
 const systemId=id(raw.systemId),serviceSource=text(raw.serviceSource,'explicit fire service source'),tol=raw.endpointToleranceM;
 if(!Number.isFinite(tol)||tol<0||tol>.01)throw new RangeError('explicit endpoint tolerance 0..0.01 m required');
 if(!project.bim?.systems.some(s=>s.id===systemId&&s.discipline==='plumbing'))throw new RangeError('explicit plumbing system required');
 const declaredReview=buildFireWaterReviewSchedule(raw.reviewInput),network=raw.reviewInput.fireInput.network;
 const buildings=new Map(project.buildings.map(b=>[b.id,b])),levels=new Map(project.levels.map(l=>[l.id,l]));
 const scope=new Map(project.bim.elements.filter(e=>e.category==='pipe'&&e.phase!=='demolished'&&e.systemId===systemId).map(e=>[e.id,e]));
 const nodes=new Map(),knownNodes=new Map(network.nodes.map(n=>[n.id,n]));
 for(const n of rows(raw.nodes,'node positions',120)){
  plain(n,['nodeId','buildingId','positionM','source'],'node position');const k=id(n.nodeId);id(n.buildingId);text(n.source,'node position source');
  if(!knownNodes.has(k)||nodes.has(k)||!buildings.has(n.buildingId)||!point(n.positionM))throw new RangeError('unknown, duplicate or invalid node position '+k);
  nodes.set(k,n);
 }
 const mapped=new Map(),used=new Set(),knownLinks=new Set(network.links.map(l=>l.id));
 for(const m of rows(raw.links,'pipe associations',1024)){
  plain(m,['linkId','objectId','direction','source'],'pipe association');const k=id(m.linkId),o=id(m.objectId);text(m.source,'pipe association source');
  if(!knownLinks.has(k)||mapped.has(k)||used.has(o)||!['start-to-end','end-to-start'].includes(m.direction))throw new RangeError('unknown or duplicate pipe association '+k);
  mapped.set(k,m);used.add(o);
 }
 const routeRows=[],derived=new Map();
 for(const l of network.links){
  const m=mapped.get(l.id),a=nodes.get(l.from),b=nodes.get(l.to),obj=scope.get(m?.objectId),level=levels.get(obj?.levelId),building=buildings.get(level?.buildingId),g=obj?.geometry;
  const row={linkId:l.id,from:l.from,to:l.to,objectId:m?.objectId??null,levelId:obj?.levelId??null,systemId,associationSource:m?.source??null,direction:m?.direction??null,declaredLengthM:l.lengthM??null,declaredDiameterM:l.diameterM??null,actualLengthM:null,actualDiameterM:null,fromPositionM:null,toPositionM:null,status:'blocked',issues:[]};
  if(l.kind!=='pipe')row.issues.push('unsupported-link-kind');
  if(!m)row.issues.push('missing-pipe-association');
  else if(!obj)row.issues.push('pipe-outside-active-system');
  if(!a||!b)row.issues.push('missing-node-position');
  if(a&&Math.abs(a.positionM[2]-knownNodes.get(l.from).elevationM)>tol||b&&Math.abs(b.positionM[2]-knownNodes.get(l.to).elevationM)>tol)row.issues.push('hydraulic-node-elevation-mismatch');
  if(obj){
   if(!building||!level||g?.kind!=='segment'||g.section!=='circle'||!point(g.start)||!point(g.end)||!Number.isFinite(g.diameter)||!Number.isFinite(g.wallThickness)||!(g.wallThickness>0)||!(g.diameter>2*g.wallThickness))row.issues.push('unsupported-pipe-geometry');
   else {
    const origin=[building.x,building.y,level.elevation],world=p=>p.map((v,i)=>v+origin[i]),u=world(g.start),v=world(g.end);
    const [from,to]=m.direction==='start-to-end'?[u,v]:[v,u];
    row.fromPositionM=from;row.toPositionM=to;row.actualLengthM=distance(from,to);row.actualDiameterM=g.diameter-2*g.wallThickness;
    if(!point(from)||!point(to)||!(row.actualLengthM>1e-6)||row.actualLengthM>1e6||row.actualDiameterM>10)row.issues.push('unsupported-pipe-dimensions');
    if(a&&a.buildingId!==building.id||b&&b.buildingId!==building.id)row.issues.push('building-mismatch');
    if(a&&distance(a.positionM,from)>tol||b&&distance(b.positionM,to)>tol)row.issues.push('endpoint-mismatch');
   }
  }
  if(!row.issues.length){
   row.status='mapped-straight-pipe';
   derived.set(l.id,{...l,lengthM:row.actualLengthM,diameterM:row.actualDiameterM});
  }
  routeRows.push(row);
 }
 const unmappedObjectIds=[...scope.keys()].filter(k=>!used.has(k)),missingNodeIds=[...knownNodes.keys()].filter(k=>!nodes.has(k));
 const geometryComplete=routeRows.every(r=>r.status==='mapped-straight-pipe')&&!unmappedObjectIds.length&&!missingNodeIds.length;
 // Never construct a partial hydraulic network by deleting blocked links.
 const modelReview=geometryComplete?buildFireWaterReviewSchedule({...raw.reviewInput,fireInput:{...raw.reviewInput.fireInput,network:{...network,links:network.links.map(l=>derived.get(l.id))}}}):null;
 const status=!geometryComplete?'requires-review':modelReview.status;
 const keys=['linkId','from','to','objectId','levelId','systemId','direction','declaredLengthM','declaredDiameterM','actualLengthM','actualDiameterM','fromPositionM','toPositionM','status','issues','associationSource'];
 const cell=v=>safe(Array.isArray(v)?v.join(';'):v);
 const files=[{name:'fire-bim-route-register.csv',mime:'text/csv',content:csv([keys,...routeRows.map(r=>keys.map(k=>cell(r[k])))])},...(modelReview?.files??[])];
 return {schema:'tensorarchitect.fire-water-bim-routes/1',systemId,serviceSource,endpointToleranceM:tol,geometryComplete,routeRows,unmappedObjectIds,missingNodeIds,declaredReview,modelReview,status,files,sourceModelBound:false,engineeringApproved:false,readyForConstruction:false,limitations:['One explicitly declared system of straight hollow circular BIM pipes, pipe-only network; no pump/fitting mapping, inferred service, branch splitting or physical installation approval. Declared roughness, minor loss, pressure and scenario conditions are not inferred. Unmapped or inconsistent geometry blocks model-derived hydraulic replay, not the separate declared review.']};
}
export async function buildFireWaterBimRoutes(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','routes'],'fire BIM production input');
 const snapshot=clone(raw),project=normalizeBuildingProject(snapshot.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==snapshot.expectedProjectSHA256)throw new RangeError('stale project');
 return {...assessFireWaterBimRoutes(project,snapshot.routes),association:{projectSHA256,inputSHA256:await hashJSON(snapshot)},sourceModelBound:true};
}

/** Orthographic projection of the actual mapped pipe centerlines, in world mm.
 * This is not an installation section, pipe envelope or fabrication drawing. */
import {exportProductionSheetDXF} from '../production-drawings.js';
export function assessFireWaterBimDrawings(project,raw){
 checkJSON(raw);plain(raw,['routes','projection'],'fire BIM drawing');
 const axes={xy:[0,1],xz:[0,2],yz:[1,2]};
 if(!Object.hasOwn(axes,raw.projection))throw new RangeError('explicit xy, xz or yz projection required');
 const axis=axes[raw.projection],review=assessFireWaterBimRoutes(project,raw.routes);
 const projectPoint=p=>axis.map(i=>p[i]*1000);
 const rows=[],drawings=[],files=[...review.files];
 const fmt=v=>v===null?'UNKNOWN':Number(v).toPrecision(7);
 for(const [i,scene] of review.declaredReview.scenarioRows.entries()){
  const scenarioId=scene.scenarioId,fileName='fire-bim-'+raw.projection+'-'+(i+1)+'.dxf',primitives=[];
  const modelScene=review.modelReview?.scenarioRows.find(s=>s.scenarioId===scenarioId);
  const computed=new Map((review.modelReview?.linkRows??[]).filter(l=>l.scenarioId===scenarioId).map(l=>[l.linkId,l]));
  const label=(value,at,layer='TEXT')=>primitives.push({type:'text',value,at,size:75,layer});
  let drawn=0,degenerate=0,blocked=0;
  for(const route of review.routeRows){
   const mapped=route.status==='mapped-straight-pipe';
   const a=mapped?projectPoint(route.fromPositionM):null,b=mapped?projectPoint(route.toPositionM):null;
   const hydraulic=computed.get(route.linkId);
   const flowM3S=hydraulic?.flowM3S??null;
   const status=!mapped?'blocked-route':Math.hypot(a[0]-b[0],a[1]-b[1])<1e-6?'point-projection':'drawn-centerline';
   if(status==='drawn-centerline'){
    drawn++;primitives.push({type:'line',a,b,layer:'SYSTEM'});
    label(route.objectId+' Q(m3/s)='+fmt(flowM3S),[(a[0]+b[0])/2,(a[1]+b[1])/2+100],flowM3S===null?'NOTE':'TEXT');
   }else if(status==='point-projection'){
    degenerate++;primitives.push({type:'circle',center:a,radius:30,layer:'GEOMETRY'});
    label(route.objectId+' POINT PROJECTION Q(m3/s)='+fmt(flowM3S),[a[0]+40,a[1]+80],'NOTE');
   }else blocked++;
   rows.push({scenarioId,fileName,linkId:route.linkId,objectId:route.objectId,projection:raw.projection,status,fromUMm:a?.[0]??null,fromVMm:a?.[1]??null,toUMm:b?.[0]??null,toVMm:b?.[1]??null,actualLengthM:route.actualLengthM,actualDiameterM:route.actualDiameterM,flowM3S,hydraulicState:hydraulic?.hydraulicState??'model-replay-blocked',issues:route.issues.join(';')});
  }
  const pts=primitives.flatMap(p=>p.type==='line'?[p.a,p.b]:p.type==='circle'?[p.center]:[]);
  const x=pts.length?Math.min(...pts.map(p=>p[0])):0,y=pts.length?Math.max(...pts.map(p=>p[1]))+300:300;
  label('BIM CENTERLINE '+raw.projection.toUpperCase()+' WORLD MM / '+scenarioId,[x,y],'NOTE');
  label('NOT INSTALLATION SECTION / NOT FOR CONSTRUCTION',[x,y+120],'NOTE');
  label('Lines '+drawn+'; point projections '+degenerate+'; blocked '+blocked+'; model hydraulics '+(modelScene?.hydraulicState??'UNKNOWN'),[x,y+240],'NOTE');
  files.push({name:fileName,mime:'application/dxf',content:exportProductionSheetDXF({primitives})});
  drawings.push({scenarioId,fileName,drawnCenterlineCount:drawn,pointProjectionCount:degenerate,blockedRouteCount:blocked,hydraulicState:modelScene?.hydraulicState??'model-replay-blocked'});
 }
 const keys=['scenarioId','fileName','linkId','objectId','projection','status','fromUMm','fromVMm','toUMm','toVMm','actualLengthM','actualDiameterM','flowM3S','hydraulicState','issues'];
 files.push({name:'fire-bim-projection-register.csv',mime:'text/csv',content:csv([keys,...rows.map(r=>keys.map(k=>safe(r[k])))])});
 return {schema:'tensorarchitect.fire-water-bim-drawings/1',projection:raw.projection,review,drawings,register:rows,files,status:review.status,sourceModelBound:false,engineeringApproved:false,readyForConstruction:false,limitations:['Orthographic centerline projection of mapped straight pipes, not physical envelopes, hidden-line removal, installation sections, fitting geometry or CAD receiving. Point symbols are drawing marks, not physical pipe cross-sections. No declared hydraulic fallback is presented as model-derived flow.']};
}
export async function buildFireWaterBimDrawings(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','drawing'],'fire BIM drawing production input');
 const snapshot=clone(raw),project=normalizeBuildingProject(snapshot.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==snapshot.expectedProjectSHA256)throw new RangeError('stale project');
 return {...assessFireWaterBimDrawings(project,snapshot.drawing),association:{projectSHA256,inputSHA256:await hashJSON(snapshot)},sourceModelBound:true};
}
