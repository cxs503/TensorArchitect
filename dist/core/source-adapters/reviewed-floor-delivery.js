/** Admitted DXF review -> existing native BIM; no inference of engineering approval. */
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
export async function deliverReviewedFloors(projectText,admissionText,admissionSHA256,inputs){
  await sha(admissionText,admissionSHA256,'Admission');
  const admission=checkJSON(JSON.parse(admissionText)),project=normalizeBuildingProject(checkJSON(JSON.parse(projectText)));
  fields(admission,'projectSHA256 projectId projectRevision reference floors');
  await sha(projectText,admission.projectSHA256,'Current project');
  require(project.bim&&admission.projectId===project.id&&admission.projectRevision===project.revision&&text(admission.reference),'Current BIM identity or admission reference missing');
  require(Array.isArray(admission.floors)&&admission.floors.length>0&&admission.floors.length<=20&&inputs.length===admission.floors.length,'Explicit floor inputs required');
  const commands=[],mapping=[],omissions=[],usedIds=new Set(),levels=new Set();
  const add=(collection,value)=>{require(id(value.id)&&!usedIds.has(value.id),'Invalid or duplicate admitted ID');usedIds.add(value.id);commands.push({op:'add',collection,value});};
  for(const [i,f] of admission.floors.entries()){
    fields(f,'sourceSHA256 reportSHA256 levelId elevation translation reference room walls openings');
    const input=inputs[i];await sha(input.sourceBytes,f.sourceSHA256,'DXF');await sha(input.reportText,f.reportSHA256,'Review report');
    const r=checkJSON(JSON.parse(input.reportText)),rw=r.roomWallReview,room=rw.roomBoundary;
    require(r.candidateOnly===true&&r.intakeReady===false&&r.sourceSHA256===f.sourceSHA256&&rw.sourceSHA256===f.sourceSHA256&&room.sourceSHA256===f.sourceSHA256,'Invalid source-bound candidate report');
    for(const k of ['unitEvidenceSHA256','projectionEvidenceSHA256','boundarySelectionSHA256','wallSelectionSHA256'])require(r[k]===rw[k],'Review binding mismatch');
    require(room.selectionSHA256===r.boundarySelectionSHA256&&room.projectionEvidenceSHA256===r.projectionEvidenceSHA256&&room.unitEvidenceSHA256===r.unitEvidenceSHA256&&Array.isArray(room.sourceOmissions)&&Array.isArray(room.selectionScope?.unselectedGeometry),'Boundary binding or omissions missing');
    const level=project.levels.find(l=>l.id===f.levelId),building=project.buildings.find(b=>b.id===level?.buildingId);
    require(level&&building&&!level.locked&&!building.locked&&!levels.has(level.id)&&near(level.elevation,f.elevation)&&point(f.translation)&&text(f.reference),'Invalid explicit level, placement or elevation');levels.add(level.id);
    const place=p=>{require(point(p),'Invalid UV');const q=p.map((v,j)=>v+f.translation[j]);require(q[0]>=0&&q[1]>=0&&q[0]<=building.width&&q[1]<=building.depth,'Admitted geometry outside building envelope');return q;};
    require(![...project.walls,...project.spaces,...(project.bim.authoring?.walls??[]),...(project.bim.authoring?.rooms??[]),...project.bim.elements.filter(e=>['wall','space','door','window'].includes(e.category))].some(o=>o.levelId===level.id),'Target floor already contains architectural geometry; reconcile before admission');
    const bind={levelId:level.id,sourceSHA256:f.sourceSHA256,reportSHA256:f.reportSHA256,unitEvidenceSHA256:r.unitEvidenceSHA256,projectionEvidenceSHA256:r.projectionEvidenceSHA256,boundarySelectionSHA256:r.boundarySelectionSHA256,wallSelectionSHA256:r.wallSelectionSHA256,openingSelectionSHA256:r.openingSelectionSHA256,placementReference:f.reference,translation:f.translation};
    fields(f.room,'id name kind reference');require(text(f.room.name)&&text(f.room.reference)&&text(f.room.kind),'Room decision missing');
    add('rooms',{id:f.room.id,name:f.room.name,levelId:level.id,kind:f.room.kind,profile:room.profile.map(place),holes:room.holes.map(h=>h.map(place))});
    mapping.push({...bind,objectId:f.room.id,category:'space',sourcePaths:room.rings.flatMap(ring=>ring.edges.map(e=>e.handlePath)),reference:f.room.reference,profileOnly:true});
    require(Array.isArray(f.walls)&&f.walls.length&&Array.isArray(f.openings),'Explicit wall/opening decisions required');
    const hosts=new Map(),selectedOpenings=new Set();
    for(const w of f.walls){
      fields(w,'id name linePaths kind height reference');require(text(w.name)&&text(w.reference)&&finite(w.height)&&w.height>0&&['external','internal'].includes(w.kind),'Wall height/kind evidence required');
      const row=rw.wallRecords.find(x=>same(x.linePaths,w.linePaths));
      require(row&&row.matches.length===1&&row.matches[0].localSide==='outside-room-side'&&near(row.matches[0].lengthMetres,row.faceLengthMetres)&&!hosts.has(key(w.linePaths)),'Wall must have a unique full outside face match');
      const axis=wallAxis(row),start=place(axis.start),end=place(axis.end);axis.facePoints.forEach(place);
      for(const [j,p] of [start,end].entries())add('nodes',{id:w.id+'-N'+j,buildingId:building.id,x:p[0],y:p[1]});
      add('walls',{id:w.id,name:w.name,levelId:level.id,startNodeId:w.id+'-N0',endNodeId:w.id+'-N1',heightMode:'fixed',height:w.height,thickness:row.nominalThicknessMetres,kind:w.kind});
      hosts.set(key(w.linePaths),{id:w.id,axis});mapping.push({...bind,objectId:w.id,category:'wall',sourcePaths:w.linePaths,reference:w.reference});
    }
    for(const o of f.openings){
      fields(o,'id name jambLinePaths kind typeId height sill reference');require(text(o.name)&&text(o.reference)&&finite(o.height)&&finite(o.sill)&&['door','window'].includes(o.kind),'Opening type/height/sill evidence required');
      const row=r.openingRecords.find(x=>same(x.jambLinePaths,o.jambLinePaths)),host=hosts.get(key(row?.wallLinePaths));
      require(row&&host&&row.status==='full-local-outside-face-review'&&row.declaredKind===o.kind&&!selectedOpenings.has(key(o.jambLinePaths)),'Opening must be explicitly typed on an admitted full-match host');
      const type=project.bim.types.find(t=>t.id===o.typeId),[lo,hi]=row.stationIntervalMetres;
      require(type?.category===o.kind&&type.parameters&&near(type.parameters.width,row.planWidthMetres)&&near(type.parameters.height,o.height)&&near(hi-lo,row.planWidthMetres)&&lo>0&&hi<host.axis.length,'Explicit native opening type and geometry must agree');
      const expectedEnds=[lo,hi].map(t=>host.axis.start.map((v,j)=>v+t*(host.axis.end[j]-v)/host.axis.length));
      require(row.centerlineEndpointsMetres?.length===2&&expectedEnds.every((p,j)=>distance(p,row.centerlineEndpointsMetres[j])<=tol),'Opening station and host axis disagree');
      add('openings',{id:o.id,name:o.name,wallId:host.id,kind:o.kind,anchor:'start',offset:lo,width:row.planWidthMetres,height:o.height,sill:o.sill,typeId:o.typeId});
      selectedOpenings.add(key(o.jambLinePaths));mapping.push({...bind,objectId:o.id,category:o.kind,hostId:host.id,sourcePaths:o.jambLinePaths,reference:o.reference});
    }
    omissions.push({...bind,walls:rw.wallRecords.filter(x=>!hosts.has(key(x.linePaths))).map(x=>({linePaths:x.linePaths,reason:'not admitted'})),openings:r.openingRecords.filter(x=>!selectedOpenings.has(key(x.jambLinePaths))).map(x=>({jambLinePaths:x.jambLinePaths,status:x.status,reason:'not admitted'})),sourceOmissions:room.sourceOmissions,unselectedBoundaryGeometry:room.selectionScope.unselectedGeometry});
  }
  const model=applyAuthoringCommands(project,commands,{expectedRevision:project.revision});
  const ids=new Set(mapping.map(m=>m.objectId)),objects=listBimObjects(model).filter(o=>ids.has(o.id));
  require(objects.length===ids.size&&objects.every(o=>o.faces.length&&o.bounds),'Native geometry missing');
  const drawings=createBimDrawingSet(model),drawn=new Set(drawings.sheets.flatMap(s=>s.objectIds));
  require(mapping.every(m=>drawn.has(m.objectId)),'Admitted object absent from drawing index');
  const modelText=JSON.stringify(model,null,2)+'\n',report=bimQuantities(model,{objectIds:[...ids]});
  const files=[{name:'model.json',content:modelText},{name:'model.ifc',content:exportBIMIFC(model)},{name:'objects.csv',content:exportBimScheduleCSV(model)},{name:'quantities.csv',content:exportBimQuantitiesCSV(model)},{name:'admitted-quantities.json',content:JSON.stringify(report,null,2)+'\n'},...drawings.files];
  validateFileNames(files);
  const manifest={projectId:model.id,projectRevision:model.revision,baseProjectSHA256:admission.projectSHA256,admissionSHA256,reference:admission.reference,modelSHA256:await sha256(modelText),mapping,omissions,engineeringApproved:false,limits:['Selected geometry only; no complete floor/building coverage claimed.','Rooms are independent editable profiles, not associative wall rings; changed geometry requires review.','No inferred grids, slab, joint, column, material, price, code or whole-system approval. Existing project objects remain in the full-model IFC/CAD/CSV; admission requires previously unmodeled architectural target floors.'],files:await Promise.all(files.map(async f=>({name:f.name,sha256:await sha256(f.content)})))};
  files.push({name:'source-map.json',content:JSON.stringify(manifest,null,2)+'\n'});
  return {model,files,manifest};
}
