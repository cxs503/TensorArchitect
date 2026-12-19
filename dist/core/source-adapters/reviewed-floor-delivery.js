/** Admitted DXF review -> existing native BIM; no inference of engineering approval. */
import {elementGeometry,geometryClashes} from '../bim-geometry.js';
import {reviewAdmittedCADRoomFaces} from './multilevel-cad-evidence-index.js';
import {normalizeBuildingProject} from '../building-project.js';
import {applyAuthoringCommands} from '../bim-authoring-commands.js';
import {listBimObjects,exportBimScheduleCSV,exportBimQuantitiesCSV,bimQuantities} from '../bim-model.js';
import {createBimDrawingSet} from '../bim-drawings.js';
import {exportBIMIFC} from '../bim-exchange.js';
import {sha256,checkJSON,validateFileNames} from '../production-data.js';

const tol=1e-8;
const fail=message=>{throw new RangeError(message);};
const require=(condition,message)=>{if(!condition)fail(message);};
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const point=p=>Array.isArray(p)&&p.length===2&&p.every(finite);
const text=x=>typeof x==='string'&&x.trim().length>0&&x.length<=240;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/.test(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const near=(a,b)=>finite(a)&&finite(b)&&Math.abs(a-b)<=tol;
const key=p=>JSON.stringify(p);
const unorderedPair=paths=>key(paths.map(key).sort());
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const unitAxis=(a,b)=>sub(b,a).map(v=>v/distance(a,b));
const segmentEqual=(a,b)=>a.length===2&&b.length===2&&(
  (distance(a[0],b[0])<=tol&&distance(a[1],b[1])<=tol)||
  (distance(a[0],b[1])<=tol&&distance(a[1],b[0])<=tol));
// Preserve the existing convex fast path; complex explicitly reviewed profiles
// use the very same bounded native profile triangulation and collision engine
// as BIM. The unit extrusion is a computational XY check, never a model height.
function sharedRoomCandidate(profile,holes,roomId){
  require(Array.isArray(profile)&&profile.length>=3&&profile.length<=512&&Array.isArray(holes),
    'Shared-wall mode requires a bounded room profile');
  let convex=holes.length===0;
  const axes=profile.map((a,i)=>{
    const b=profile[(i+1)%profile.length];require(point(a)&&point(b)&&distance(a,b)>tol,'Degenerate room edge');
    const u=unitAxis(a,b),n=[-u[1],u[0]],sides=profile.map(p=>dot(sub(p,a),n));
    if(!((Math.min(...sides)>=-tol&&Math.max(...sides)>tol)||(Math.max(...sides)<=tol&&Math.min(...sides)<-tol)))convex=false;
    return n;
  });
  const mesh=elementGeometry({levelId:'review-plane',geometry:{kind:'extrusion',profile,holes,z:0,height:1}},
    {levels:[{id:'review-plane',buildingId:'review-plane',elevation:0}],buildings:[{id:'review-plane',x:0,y:0}]});
  require(mesh.parts.length>0,'Shared-room native profile mesh missing');
  // Fail closed on omitted cells; do not permit the display mesh area tolerance
  // to silently remove a portion of an admitted room from its overlap review.
  const area=mesh.parts.reduce((s,part)=>{
    const [a,b,c]=part.vertices;return s+Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/2;
  },0);
  require(Number.isFinite(area)&&Math.abs(area-mesh.quantities.area)<=Math.max(1e-9,Math.abs(mesh.quantities.area)*1e-12),
    'Shared-room native profile mesh area incomplete');
  return {profile,axes:convex?axes:null,mesh:{id:roomId,parts:mesh.parts,bounds:mesh.bounds}};
}
function positiveRoomOverlap(a,b){
  if(a.axes&&b.axes)return [...a.axes,...b.axes].every(n=>{
    const p=a.profile.map(v=>dot(v,n)),q=b.profile.map(v=>dot(v,n));
    return Math.min(Math.max(...p),Math.max(...q))-Math.max(Math.min(...p),Math.min(...q))>tol;
  });
  const result=geometryClashes([a.mesh,b.mesh],{tolerance:0,clearance:0,maxResults:1});
  require(!result.truncated,'Shared-room native overlap review truncated');
  return result.clashes.length>0;
}
function overlappingAxes(a,b){
  const u=unitAxis(a.start,a.end),n=[-u[1],u[0]],s=[b.start,b.end].map(p=>sub(p,a.start));
  if(s.some(p=>Math.abs(dot(p,n))>tol))return false;
  const t=s.map(p=>dot(p,u));return Math.min(a.length,Math.max(...t))-Math.max(0,Math.min(...t))>tol;
}
function openingOnAxis(row,axis){
  const [lo,hi]=row.stationIntervalMetres;
  require(near(hi-lo,row.planWidthMetres)&&lo>0&&hi<axis.length,'Opening station outside host');
  const expected=[lo,hi].map(t=>axis.start.map((v,j)=>v+t*(axis.end[j]-v)/axis.length));
  require(row.centerlineEndpointsMetres?.length===2&&expected.every((p,j)=>distance(p,row.centerlineEndpointsMetres[j])<=tol),'Opening station and host axis disagree');
  return expected;
}
function canonicalOpening(points,axis,width){
  const u=unitAxis(axis.start,axis.end),n=[-u[1],u[0]],p=points.map(v=>sub(v,axis.start));
  require(p.every(v=>Math.abs(dot(v,n))<=tol),'Shared opening not on canonical axis');
  const [lo,hi]=p.map(v=>dot(v,u)).sort((a,b)=>a-b);
  require(lo>0&&hi<axis.length&&near(hi-lo,width),'Shared opening station/width conflict');
  return [lo,hi];
}
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const fields=(v,names)=>require(v&&typeof v==='object'&&!Array.isArray(v)&&same(Object.keys(v).sort(),names.split(' ').sort()),'Unexpected admission fields');
const sha=async(bytes,want,label)=>require(typeof want==='string'&&/^[a-f0-9]{64}$/.test(want)&&await sha256(bytes)===want,label+' SHA256 mismatch');

function wallAxis(row){
  const lines=row.sourceLines.map(r=>r.projection.pointsMetres.map(p=>p.uvMetres));
  const [a,b]=lines[0];let [c,d]=lines[1];
  require([a,b,c,d].every(point),'Invalid projected wall endpoints');
  const length=distance(a,b),u=b.map((v,i)=>(v-a[i])/length),station=p=>p.reduce((s,v,i)=>s+(v-a[i])*u[i],0);
  if(station(c)>station(d))[c,d]=[d,c];
  const start=a.map((v,i)=>(v+c[i])/2),end=b.map((v,i)=>(v+d[i])/2);
  require(length>tol&&near(length,row.faceLengthMetres)&&near(station(c),0)&&near(station(d),length)&&near(distance(a,c),row.nominalThicknessMetres)&&near(distance(b,d),row.nominalThicknessMetres)&&near(distance(start,end),length),'Wall strip geometry changed');
  return {start,end,length,facePoints:[a,b,c,d]};
}

/** Source bytes and reviewed report bytes must match independently supplied admission digests.
 * Admission is an operator decision, not a signature or a replacement for source review.
 * Local UV -> building-local XY is explicit translation only; rooms retain independent profiles.
 */
export async function deliverReviewedFloors(projectText,admissionText,admissionSHA256,inputs,previousMapText=null){
  await sha(admissionText,admissionSHA256,'Admission');
  const admission=checkJSON(JSON.parse(admissionText)),project=normalizeBuildingProject(checkJSON(JSON.parse(projectText)));
  const shared=Object.hasOwn(admission,'sharedWallMode');
  const revising=Object.hasOwn(admission,'revisionOfSourceMapSHA256');
  fields(admission,'projectSHA256 projectId projectRevision reference floors'+(shared?' sharedWallMode':'')+(revising?' revisionOfSourceMapSHA256':''));
  let prior=null,priorBindings=[];
  if(revising){
    require(Array.isArray(admission.floors)&&admission.floors.length>0&&typeof previousMapText==='string','Revision requires reviewed floors and previous receipt');
    await sha(previousMapText,admission.revisionOfSourceMapSHA256,'Previous source map');
    prior=checkJSON(JSON.parse(previousMapText));
    require(prior.engineeringApproved===false&&prior.projectId===project.id&&prior.projectRevision===project.revision&&prior.modelSHA256===admission.projectSHA256&&Array.isArray(prior.mapping)&&prior.sharedWallMode===admission.sharedWallMode,'Revision base receipt mismatch');
    require(prior.retainedSourceMapping===undefined||Array.isArray(prior.retainedSourceMapping),'Invalid retained source mapping');
    priorBindings=[...prior.mapping,...(prior.retainedSourceMapping??[])];
    const by=new Map(listBimObjects(project).map(o=>[o.id,o]));
    require(new Set(priorBindings.map(m=>m.objectId)).size===priorBindings.length&&priorBindings.every(m=>{const o=by.get(m.objectId);return o?.source==='authoring'&&o.levelId===m.levelId&&o.category===m.category&&(['door','window'].includes(o.category)?o.hostId===m.hostId:m.hostId===undefined); }),'Previous source binding disagrees with model');
  }else require(previousMapText===null,'Unexpected previous receipt');
  require(!shared||admission.sharedWallMode==='opposite-source-pairs-v1','Unknown shared-wall admission mode');
  await sha(projectText,admission.projectSHA256,'Current project');
  require(project.bim&&admission.projectId===project.id&&admission.projectRevision===project.revision&&text(admission.reference),'Current BIM identity or admission reference missing');
  require(Array.isArray(admission.floors)&&admission.floors.length>0&&admission.floors.length<=20&&inputs.length===admission.floors.length,'Explicit floor inputs required');
  const commands=[],mapping=[],omissions=[],boundarySourceEvidence=[],usedIds=new Set(),levels=new Map();
  const add=(collection,value)=>{require(id(value.id)&&!usedIds.has(value.id),'Invalid or duplicate admitted ID');usedIds.add(value.id);commands.push({op:'add',collection,value});};
  for(const [i,f] of admission.floors.entries()){
    fields(f,'sourceSHA256 reportSHA256 levelId elevation translation reference room walls openings');
    const input=inputs[i];await sha(input.sourceBytes,f.sourceSHA256,'DXF');await sha(input.reportText,f.reportSHA256,'Review report');
    const r=checkJSON(JSON.parse(input.reportText)),rw=r.roomWallReview,room=rw.roomBoundary;
    require(r.candidateOnly===true&&r.intakeReady===false&&r.sourceSHA256===f.sourceSHA256&&rw.sourceSHA256===f.sourceSHA256&&room.sourceSHA256===f.sourceSHA256,'Invalid source-bound candidate report');
    for(const k of ['unitEvidenceSHA256','projectionEvidenceSHA256','boundarySelectionSHA256','wallSelectionSHA256'])require(r[k]===rw[k],'Review binding mismatch');
    require(room.selectionSHA256===r.boundarySelectionSHA256&&room.projectionEvidenceSHA256===r.projectionEvidenceSHA256&&room.unitEvidenceSHA256===r.unitEvidenceSHA256&&Array.isArray(room.sourceOmissions)&&Array.isArray(room.selectionScope?.unselectedGeometry),'Boundary binding or omissions missing');
    const level=project.levels.find(l=>l.id===f.levelId),building=project.buildings.find(b=>b.id===level?.buildingId);
    require(level&&building&&!level.locked&&!building.locked&&near(level.elevation,f.elevation)&&point(f.translation)&&text(f.reference),'Invalid explicit level, placement or elevation');
    const frame=[f.sourceSHA256,r.unitEvidenceSHA256,r.projectionEvidenceSHA256,f.translation,f.elevation];
    let group=levels.get(level.id);
    if(group)require(shared&&same(group.frame,frame),'Repeated level requires explicit shared mode and identical source/frame/placement');
    else{group={frame,rooms:[],walls:new Map(),wallPaths:new Set(),openings:new Map(),jambPaths:new Set()};levels.set(level.id,group);}
    const place=p=>{require(point(p),'Invalid UV');const q=p.map((v,j)=>v+f.translation[j]);require(q[0]>=0&&q[1]>=0&&q[0]<=building.width&&q[1]<=building.depth,'Admitted geometry outside building envelope');return q;};
    require(revising||![...project.walls,...project.spaces,...(project.bim.authoring?.walls??[]),...(project.bim.authoring?.rooms??[]),...project.bim.elements.filter(e=>['wall','space','door','window'].includes(e.category))].some(o=>o.levelId===level.id),'Target floor already contains architectural geometry; reconcile before admission');
    const bind={levelId:level.id,sourceSHA256:f.sourceSHA256,reportSHA256:f.reportSHA256,unitEvidenceSHA256:r.unitEvidenceSHA256,projectionEvidenceSHA256:r.projectionEvidenceSHA256,boundarySelectionSHA256:r.boundarySelectionSHA256,wallSelectionSHA256:r.wallSelectionSHA256,openingSelectionSHA256:r.openingSelectionSHA256,placementReference:f.reference,translation:f.translation};
    fields(f.room,'id name kind reference');require(text(f.room.name)&&text(f.room.reference)&&text(f.room.kind),'Room decision missing');
    const profile=room.profile.map(place),holes=room.holes.map(h=>h.map(place));
    if(shared){
      const candidate=sharedRoomCandidate(profile,holes,f.room.id);
      require(!group.rooms.some(other=>positiveRoomOverlap(candidate,other)),'Overlapping admitted rooms on same level');group.rooms.push(candidate);
    }
    add('rooms',{id:f.room.id,name:f.room.name,levelId:level.id,kind:f.room.kind,profile,holes});
    mapping.push({...bind,objectId:f.room.id,category:'space',sourcePaths:room.rings.flatMap(ring=>ring.edges.map(e=>e.handlePath)),reference:f.room.reference,profileOnly:true});
    require(Array.isArray(f.walls)&&f.walls.length&&Array.isArray(f.openings),'Explicit wall/opening decisions required');
    const hosts=new Map(),selectedOpenings=new Set();
    const reviewBinding=(paths,reference)=>({...bind,roomId:f.room.id,sourcePaths:paths,reference});
    for(const w of f.walls){
      fields(w,'id name linePaths kind height reference');require(text(w.name)&&text(w.reference)&&finite(w.height)&&w.height>0&&['external','internal'].includes(w.kind),'Wall height/kind evidence required');
      const row=rw.wallRecords.find(x=>same(x.linePaths,w.linePaths));
      require(row&&row.matches.length===1&&row.matches[0].localSide==='outside-room-side'&&near(row.matches[0].lengthMetres,row.faceLengthMetres)&&!hosts.has(key(w.linePaths)),'Wall must have a unique full outside face match');
      const axis=wallAxis(row),start=place(axis.start),end=place(axis.end);axis.facePoints.forEach(place);
      const physicalKey=unorderedPair(w.linePaths),previous=shared?group.walls.get(physicalKey):null;
      const decision=[w.id,w.name,w.kind,w.height,row.nominalThicknessMetres];
      if(previous){
        require(previous.mapping.reviewBindings.length===1&&w.kind==='internal'&&same(w.linePaths,[...previous.paths].reverse())&&
          same(decision.slice(0,3),previous.decision.slice(0,3))&&near(w.height,previous.decision[3])&&near(row.nominalThicknessMetres,previous.decision[4])&&
          segmentEqual([axis.start,axis.end],[previous.axis.start,previous.axis.end])&&
          segmentEqual(axis.facePoints.slice(0,2),previous.axis.facePoints.slice(2,4))&&segmentEqual(axis.facePoints.slice(2,4),previous.axis.facePoints.slice(0,2)),
          'Shared wall requires opposite full source faces and matching explicit internal wall identity/geometry');
        previous.mapping.reviewBindings.push(reviewBinding(w.linePaths,w.reference));
        hosts.set(key(w.linePaths),{id:w.id,axis,canonical:previous.axis});
      }else{
        if(shared){
          require(w.linePaths.every(p=>!group.wallPaths.has(key(p))&&!group.jambPaths.has(key(p))),'A source LINE cannot define unrelated wall/opening objects');
          require(![...group.walls.values()].some(other=>overlappingAxes(axis,other.axis)),'Distinct source pairs have overlapping wall axes; explicit reconciliation required');
          w.linePaths.forEach(p=>group.wallPaths.add(key(p)));
        }
        for(const [j,p] of [start,end].entries())add('nodes',{id:w.id+'-N'+j,buildingId:building.id,x:p[0],y:p[1]});
        add('walls',{id:w.id,name:w.name,levelId:level.id,startNodeId:w.id+'-N0',endNodeId:w.id+'-N1',heightMode:'fixed',height:w.height,thickness:row.nominalThicknessMetres,kind:w.kind});
        const record={...bind,objectId:w.id,category:'wall',sourcePaths:w.linePaths,reference:w.reference};
        if(shared){record.reviewBindings=[reviewBinding(w.linePaths,w.reference)];group.walls.set(physicalKey,{paths:w.linePaths,axis,decision,mapping:record});}
        hosts.set(key(w.linePaths),{id:w.id,axis,canonical:axis});mapping.push(record);
      }
    }
    for(const o of f.openings){
      fields(o,'id name jambLinePaths kind typeId height sill reference');require(text(o.name)&&text(o.reference)&&finite(o.height)&&finite(o.sill)&&['door','window'].includes(o.kind),'Opening type/height/sill evidence required');
      const row=r.openingRecords.find(x=>same(x.jambLinePaths,o.jambLinePaths)),host=hosts.get(key(row?.wallLinePaths));
      require(row&&host&&row.status==='full-local-outside-face-review'&&row.declaredKind===o.kind&&!selectedOpenings.has(key(o.jambLinePaths)),'Opening must be explicitly typed on an admitted full-match host');
      const type=project.bim.types.find(t=>t.id===o.typeId);
      const hostDecision=f.walls.find(w=>w.id===host.id);
      require(hostDecision&&finite(o.sill)&&o.sill>=0&&o.sill+o.height<=hostDecision.height+tol,
        'Opening vertical extent exceeds explicit host wall');
      require(type?.category===o.kind&&type.parameters&&near(type.parameters.width,row.planWidthMetres)&&near(type.parameters.height,o.height),'Explicit native opening type and geometry must agree');
      const ends=openingOnAxis(row,host.axis),interval=shared?canonicalOpening(ends,host.canonical,row.planWidthMetres):row.stationIntervalMetres;
      const [lo,hi]=interval,physicalKey=unorderedPair(o.jambLinePaths),previous=shared?group.openings.get(physicalKey):null;
      const decision=[o.id,o.name,o.kind,o.typeId,host.id,o.height,o.sill,row.planWidthMetres];
      if(previous){
        require(previous.mapping.reviewBindings.length===1&&previous.mapping.reviewBindings[0].roomId!==f.room.id&&
          same(decision.slice(0,5),previous.decision.slice(0,5))&&decision.slice(5).every((v,j)=>near(v,previous.decision[j+5]))&&
          interval.every((v,j)=>near(v,previous.interval[j])),
          'Shared opening identity, host, geometry or type conflict');
        previous.mapping.reviewBindings.push(reviewBinding(o.jambLinePaths,o.reference));
      }else{
        if(shared){
          require(o.jambLinePaths.every(p=>!group.wallPaths.has(key(p))&&!group.jambPaths.has(key(p))),'A source LINE cannot define unrelated wall/opening objects');
          require(![...group.openings.values()].some(other=>other.decision[4]===host.id&&!(hi<other.interval[0]-tol||lo>other.interval[1]+tol)),
            'Distinct opening sources overlap or touch on the canonical host');
          o.jambLinePaths.forEach(p=>group.jambPaths.add(key(p)));
        }
        add('openings',{id:o.id,name:o.name,wallId:host.id,kind:o.kind,anchor:'start',offset:lo,width:row.planWidthMetres,height:o.height,sill:o.sill,typeId:o.typeId});
        const record={...bind,objectId:o.id,category:o.kind,hostId:host.id,sourcePaths:o.jambLinePaths,reference:o.reference};
        if(shared){record.reviewBindings=[reviewBinding(o.jambLinePaths,o.reference)];group.openings.set(physicalKey,{decision,interval,mapping:record});}
        mapping.push(record);
      }
      selectedOpenings.add(key(o.jambLinePaths));
    }
    boundarySourceEvidence.push(reviewAdmittedCADRoomFaces(f,r));
    omissions.push({...bind,...(shared?{roomId:f.room.id}:{}),walls:rw.wallRecords.filter(x=>!hosts.has(key(x.linePaths))).map(x=>({linePaths:x.linePaths,reason:'not admitted'})),openings:r.openingRecords.filter(x=>!selectedOpenings.has(key(x.jambLinePaths))).map(x=>({jambLinePaths:x.jambLinePaths,status:x.status,reason:'not admitted'})),sourceOmissions:room.sourceOmissions,unselectedBoundaryGeometry:room.selectionScope.unselectedGeometry});
  }
  if(revising){
    const revisedLevels=new Set(levels.keys()),old=priorBindings.filter(m=>revisedLevels.has(m.levelId)),ids=new Set(old.map(m=>m.objectId));
    require(ids.size===old.length&&ids.size===mapping.length&&mapping.every(m=>{
      const p=old.find(x=>x.objectId===m.objectId);
      return p&&p.levelId===m.levelId&&p.category===m.category&&p.hostId===m.hostId&&same(p.sourcePaths,m.sourcePaths)&&same(p.translation,m.translation)&&
        same(p.reviewBindings?.map(w=>[w.roomId,w.levelId,w.sourcePaths,w.translation]),m.reviewBindings?.map(w=>[w.roomId,w.levelId,w.sourcePaths,w.translation]));
    }),'Revision requires identical reviewed floor identities, host, placement and source paths');
    const a=project.bim.authoring,before=listBimObjects(project);
    require(a&&before.filter(o=>revisedLevels.has(o.levelId)).every(o=>ids.has(o.id))&&before.filter(o=>ids.has(o.id)).length===ids.size,'Revision floor contains unbound geometry');
    const controlled=new Set(commands.map(c=>c.value.id));
    const refs=(v)=>typeof v==='string'?controlled.has(v):v&&typeof v==='object'&&Object.values(v).some(refs);
    for(const [collection,items] of Object.entries(a))if(Array.isArray(items))for(const item of items){
      if(!controlled.has(item.id))require(!refs(item),'Revision affects external authoring dependency');
    }
    require(![...project.walls,...project.spaces,...project.openings,...project.bim.elements].some(refs),'Revision affects external model dependency');
    for(const c of commands){
      const {id,...changes}=c.value,previous=a[c.collection].find(v=>v.id===id);
      require(previous&&!previous.locked,'Revision object missing or locked');
      if(c.collection==='nodes')require(previous.buildingId===changes.buildingId&&!previous.gridXId&&!previous.gridYId,'Revision node has an external grid or building binding');
      if(c.collection==='walls')require(previous.startNodeId===changes.startNodeId&&previous.endNodeId===changes.endNodeId&&previous.levelId===changes.levelId&&revisedLevels.has(previous.levelId),'Revision wall topology changed');
      if(c.collection==='rooms')require(previous.levelId===changes.levelId&&revisedLevels.has(previous.levelId)&&!previous.boundary.length&&!previous.holeBoundaries.length&&!previous.extraHoles.length,'Revision room is not an independent reviewed profile');
      if(c.collection==='openings')require(previous.wallId===changes.wallId&&previous.kind===changes.kind,'Revision opening host/category changed');
      c.op='update';c.id=id;c.changes=changes;delete c.value;
    }
  }
  const model=applyAuthoringCommands(project,commands,{expectedRevision:project.revision});
  if(revising){
    const revisedIds=new Set(mapping.map(m=>m.objectId)),before=listBimObjects(project),after=new Map(listBimObjects(model).map(o=>[o.id,o]));
    require(after.size===before.length&&before.every(o=>after.has(o.id)&&(revisedIds.has(o.id)||same(o,after.get(o.id)))),'Revision changes unrelated model object');
  }
  const ids=new Set(mapping.map(m=>m.objectId)),allObjects=listBimObjects(model),objects=allObjects.filter(o=>ids.has(o.id));
  require(objects.length===ids.size&&objects.every(o=>o.faces.length&&o.bounds),'Native geometry missing');
  // Explicitly unadmitted floors may have no geometry yet. Retain their
  // empty-plan omissions without permitting missing views of admitted floors
  // or relaxing the complete-admission drawing gate.
  const partial=model.levels.some(level=>!levels.has(level.id));
  const drawings=createBimDrawingSet(model,{allowEmptyViews:partial});
  const drawingOmissions=drawings.index.omittedViews??[];
  require(drawingOmissions.every(v=>v.kind==='plan'&&!levels.has(v.levelId)),
    'Empty drawing view is not an unadmitted floor plan');
  const drawn=new Set(drawings.sheets.flatMap(s=>s.objectIds));
  require(mapping.every(m=>drawn.has(m.objectId)),'Admitted object absent from drawing index');
  // The full IFC/drawings can include geometry from earlier deliveries or
  // other disciplines. A plan being present is not proof of source admission.
  const floorCoverage=model.levels.map(level=>({levelId:level.id,
    admissionState:levels.has(level.id)?'selected-source-objects':'not-admitted-this-run',
    admittedObjectIds:mapping.filter(m=>m.levelId===level.id).map(m=>m.objectId),
    otherModelObjectIds:allObjects.filter(o=>o.levelId===level.id&&!ids.has(o.id)).map(o=>o.id),
    completeFloorCoverageClaimed:false}));
  const unassignedOtherModelObjectIds=allObjects.filter(o=>!ids.has(o.id)&&!model.levels.some(l=>l.id===o.levelId)).map(o=>o.id);
  require(objects.every(o=>mapping.some(m=>m.objectId===o.id&&m.levelId===o.levelId)),
    'Admitted object level disagrees with source mapping');
  const modelText=JSON.stringify(model,null,2)+'\n',report=bimQuantities(model,{objectIds:[...ids]});
  const files=[{name:'model.json',content:modelText},{name:'model.ifc',content:exportBIMIFC(model)},{name:'objects.csv',content:exportBimScheduleCSV(model)},{name:'quantities.csv',content:exportBimQuantitiesCSV(model)},{name:'admitted-quantities.json',content:JSON.stringify(report,null,2)+'\n'},...drawings.files];
  files.push({name:'cad-boundary-source-evidence.json',content:JSON.stringify({schemaVersion:1,projectId:model.id,projectRevision:model.revision,modelSHA256:await sha256(modelText),admissionSHA256,rooms:boundarySourceEvidence,engineeringApproved:false,quantityEligible:false,scope:'Review-only per admitted room; no label, opening, column, cross-room or professional acceptance inference.'},null,2)+'\n'});
  validateFileNames(files);
  // Retained records carry prior evidence, not current admission or revalidation.
  const retainedSourceMapping=priorBindings.filter(m=>!ids.has(m.objectId));
  const manifest={projectId:model.id,projectRevision:model.revision,baseProjectSHA256:admission.projectSHA256,admissionSHA256,reference:admission.reference,...(revising?{revisionOfSourceMapSHA256:admission.revisionOfSourceMapSHA256,retainedSourceMapping}:{}),...(shared?{sharedWallMode:admission.sharedWallMode}:{}),modelSHA256:await sha256(modelText),mapping,omissions,floorCoverage,unassignedOtherModelObjectIds,...(drawingOmissions.length?{drawingOmissions}:{}),engineeringApproved:false,limits:['Selected geometry only; no complete floor/building coverage claimed.','Rooms are independent editable profiles, not associative wall rings; changed geometry requires review.','No inferred grids, slab, joint, column, material, price, code or whole-system approval. Other model objects are not source-admitted by this run; previous source maps are not automatically revalidated.',...(revising?['Controlled same-identity floor revision; no approval or cross-discipline acceptance inherited.']:['Admission requires previously unmodeled architectural target floors.']),...(shared?['Only explicit opposite full source-face pairs in one reviewed frame share identity; non-overlapping explicit native room profiles (including concave outlines and holes), no inferred adjacency or joint trimming. Multiple reviewBindings retain both decisions; unselected candidates remain unresolved.']:[])],files:await Promise.all(files.map(async f=>({name:f.name,sha256:await sha256(f.content)})))};
  files.push({name:'source-map.json',content:JSON.stringify(manifest,null,2)+'\n'});
  return {model,files,manifest};
}
