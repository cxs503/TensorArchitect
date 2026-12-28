/** Bind explicit authored wall solids and hosted openings to an existing coupled solve.
 * Axis-aligned homogeneous wall membranes with canonical +X/+Y analytical links. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {authoringOpeningDimensions} from '../bim-authoring.js';
import {checkJSON,plain,rows,id,text,unique,hashJSON,csv} from '../production-data.js';
import {assembleRectangularWallMembrane} from './rectangular-wall-membrane.js';
import {runBimBoundFrameFootings,validateBimBoundUnilateralPatternFrameFootings} from './bim-bound-frame-footings.js';
const fail=m=>{throw new RangeError(m)},EPS=1e-8;
const close=(a,b)=>typeof a==='number'&&Number.isFinite(a)&&Math.abs(a-b)<=EPS;
const vector=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>close(v,b[i]));
export async function runBimBoundMultiSurfaceWalls(raw){return bindWalls(raw,false);}
export async function validateBimBoundUnilateralPatternWalls(raw){return bindWalls(raw,true);}
async function bindWalls(raw,patternOnly){
 // Snapshot before any asynchronous digest, including explicit source records.
 raw=structuredClone(checkJSON(raw));plain(raw,['project','staticRequest','plateSources','footingSources','wallSources','unilateralContactSource'],'BIM-bound walls');
 const {wallSources,...rest}=raw,project=normalizeBuildingProject(raw.project),p=raw.staticRequest,sha=await hashJSON(project);
 if(p.expectedSourceRevision!==project.revision||p.expectedSourceModelSHA256!==sha||p.expectedModelSHA256!==await hashJSON(p.model))fail('Stale BIM or analysis model binding');
 const walls=rows(p.model.walls,'analysis walls',60),sources=rows(wallSources,'wall sources',60).map(s=>{plain(s,['wallId','source'],'wall source');return {wallId:id(s.wallId),source:text(s.source,'explicit structural wall role and idealization source',3000)};});
 unique(walls.map(w=>w.id),'analysis wall IDs');unique(sources.map(s=>s.wallId),'wall source IDs');
 if(!walls.length||sources.length!==walls.length||sources.some(s=>!walls.some(w=>w.id===s.wallId)))fail('Exact wall source coverage required');
 const objects=listBimObjects(project),lookup=new Map(objects.map(o=>[o.id,o])),bindings=[];
 for(const w of walls){
  const o=lookup.get(w.objectId),a=project.bim.authoring,host=a?.walls.find(v=>v.id===w.objectId),m=w.model;
  if(!host||o?.source!=='authoring'||o.phase==='demolished'||o.materialLayers?.length)fail('Live homogeneous authored wall required');
  const f=o.frame,d=o.dimensions,level=project.levels.find(l=>l.id===o.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
  const forwardX=vector([f.ux,f.uy],[1,0]),reverseX=vector([f.ux,f.uy],[-1,0]),forwardY=vector([f.ux,f.uy],[0,1]),reverseY=vector([f.ux,f.uy],[0,-1]);
  const axis=forwardX||reverseX?'+X':forwardY||reverseY?'+Y':null, reversed=reverseX||reverseY;
  const start=reversed?f.b:f.a;
  const origin=[building.x+start[0],building.y+start[1],level.elevation];
  if(!axis||axis!==m.axis||!vector(m.originM,origin)||!close(m.lengthM,f.length)||!close(m.heightM,d.height)||!close(m.thicknessM,d.thickness))fail('Wall midplane or dimensions differ from current BIM; offsets not supported');
  const mesh=assembleRectangularWallMembrane(m),u=m.lengthM/m.subdivisionsU,z=m.heightM/m.subdivisionsV;
  const openings=a.openings.filter(v=>v.wallId===host.id).map(v=>{const g=authoringOpeningDimensions(v,host,project);return {objectId:v.id,offsetM:reversed?f.length-g.offset-g.width:g.offset,sillM:g.sill,widthM:g.width,heightM:g.height,phase:lookup.get(v.id)?.phase};});
  if(openings.some(v=>v.phase==='demolished'))fail('Demolished opening geometry not supported');
  const holes=(mesh.parameters.openings??[]).map(v=>[v.i0*u,v.j0*z,(v.i1-v.i0)*u,(v.j1-v.j0)*z]);
  if(openings.length!==holes.length||openings.some(v=>holes.filter(h=>vector(h,[v.offsetM,v.sillM,v.widthM,v.heightM])).length!==1))fail('BIM hosted opening does not match interior membrane grid hole');
  const areaM2=f.length*d.height-openings.reduce((s,v)=>s+v.widthM*v.heightM,0),volumeM3=areaM2*d.thickness,meshArea=mesh.elements.reduce((s,e)=>s+e.areaM2,0);
  if(!close(areaM2,meshArea)||!close(areaM2,o.quantities.area)||!close(volumeM3,o.quantities.netVolume))fail('Wall solid, net area or mesh volume mismatch');
  // Record actual slab underside offsets at explicitly common frame nodes. The existing
  // membrane ties are analytical coincidences, not a physical eccentric-joint model.
  const interfaces=[];
  for(const plate of p.model.plates){const po=lookup.get(plate.objectId);for(const l of w.connections){const tie=plate.connections.find(v=>v.frameNodeId===l.frameNodeId),node=mesh.nodes.find(n=>n.id===l.surfaceNodeId);if(!tie||!node)continue;
   const wallEnd=close(node.position[2],origin[2])?'bottom':close(node.position[2],origin[2]+d.height)?'top':'interior';
   interfaces.push({wallEnd,plateId:plate.id,plateObjectId:plate.objectId,frameNodeId:l.frameNodeId,wallNodeId:l.surfaceNodeId,plateNodeId:tie.surfaceNodeId,wallNodeZM:node.position[2],slabUndersideZM:po.bounds.min[2],slabTopZM:po.bounds.max[2],wallNodeToSlabUndersideM:node.position[2]-po.bounds.min[2],wallNodeToSlabTopM:node.position[2]-po.bounds.max[2],physicalConnectionVerified:false});}}
  bindings.push({wallId:w.id,objectId:o.id,levelId:o.levelId,objectSHA256:await hashJSON({host,frame:f,dimensions:d,openings,level,building}),source:sources.find(s=>s.wallId===w.id).source,axis,originM:origin,lengthM:f.length,heightM:d.height,thicknessM:d.thickness,areaM2,volumeM3,openings,meshNodes:mesh.nodes.length,meshTriangles:mesh.elements.length,interfaces});
 }
 const previous=await (patternOnly?validateBimBoundUnilateralPatternFrameFootings:runBimBoundFrameFootings)(rest),covered=new Set(bindings.map(b=>b.objectId));
 return {...previous,format:'tensorarchitect-bim-bound-multi-surface-walls-result',inputSHA256:await hashJSON(raw),wallBindings:bindings,coverage:{...previous.coverage,walls:bindings.length,wallAnalysisObjectsNotGeometryVerified:[],unrepresentedOrUnverifiedObjects:previous.coverage.unrepresentedOrUnverifiedObjects.filter(o=>!covered.has(o.objectId))},limitations:[...previous.limitations.filter(s=>!s.startsWith('Wall geometry remains unverified.')),'Only axis-aligned homogeneous authored walls with canonical positive analysis axes and strictly interior aligned rectangular openings. Physical wall/slab and footing offsets and load paths are not verified; the existing idealized coincident links are retained. No inferred connection or whole building approval.']};
}
export function bimBoundMultiSurfaceWallCSV(r){
 const prefix=[r.sourceRevision,r.projectSHA256,r.modelSHA256];
 return csv([['wallId','objectId','sourceRevision','projectSHA256','modelSHA256','objectSHA256','axis','lengthM','heightM','thicknessM','netAreaM2','volumeM3','openingCount','meshNodes','meshTriangles','source'],...r.wallBindings.map(b=>[b.wallId,b.objectId,...prefix,b.objectSHA256,b.axis,b.lengthM,b.heightM,b.thicknessM,b.areaM2,b.volumeM3,b.openings.length,b.meshNodes,b.meshTriangles,b.source])]);
}
