/** Bind all supplied coupled analysis plates to current explicit BIM slabs.
 * No automatic support, material, room-to-slab or other component inference. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,rows,id,text,unique,hashJSON,csv} from '../production-data.js';
import {inspectBimMeshPlateGeometry} from './bim-mesh-plate.js';
import {assembleMultiSurfaceFrameSystem,solveMultiSurfaceFrame,solveMultiSurfaceFrameUnilateral} from './multi-surface-frame.js';
const fail=m=>{throw new RangeError(m);};
export async function runBimBoundMultiSurfacePlates(raw){return bindPlates(raw,false);}
export async function validateBimBoundUnilateralPatternPlates(raw){return bindPlates(raw,true);}
async function bindPlates(raw,patternOnly){
 // Snapshot before any asynchronous digest, including explicit source records.
 raw=structuredClone(checkJSON(raw));plain(raw,['project','staticRequest','plateSources','unilateralContactSource'],'BIM-bound coupled plates');
 const unilateral=Object.hasOwn(raw,'unilateralContactSource'),contactSource=unilateral?text(raw.unilateralContactSource,'explicit unilateral contact review source',4000):null;
 const project=normalizeBuildingProject(raw.project),p=structuredClone(raw.staticRequest),projectSHA256=await hashJSON(project);
 if(p.expectedSourceModelSHA256!==projectSHA256||p.expectedSourceRevision!==project.revision||p.expectedModelSHA256!==await hashJSON(p.model))fail('Stale BIM or analysis model binding');
 const plates=rows(p.model.plates,'coupled plates',30),sources=rows(raw.plateSources,'plate geometry sources',30).map(s=>{plain(s,['plateId','source'],'plate source');return {plateId:id(s.plateId),source:text(s.source,'geometry and structural role source',3000)};});
 unique(plates.map(v=>v.id),'plate IDs');unique(sources.map(v=>v.plateId),'plate source IDs');
 if(!plates.length||sources.length!==plates.length||sources.some(s=>!plates.some(v=>v.id===s.plateId)))fail('Exact plate source coverage required');
 const slabs=listBimObjects(project).filter(o=>o.category==='slab'&&o.phase!=='demolished'&&['bim','authoring'].includes(o.source)),ids=new Set(slabs.map(o=>o.id)),bindings=[];
 for(const plate of plates){
  if(!ids.has(plate.objectId))fail('Explicit live BIM slab required; derived room projections are not slabs');
  const association=await inspectBimMeshPlateGeometry({project,objectId:plate.objectId,expectedProjectSHA256:projectSHA256,geometrySource:sources.find(s=>s.plateId===plate.id).source,model:plate.model},{worldElevationM:plate.elevationM});
  bindings.push({plateId:plate.id,...association,connections:structuredClone(plate.connections)});
 }
 let result=null;
 if(patternOnly){if(!unilateral)fail('Explicit unilateral contact source required');const a=await assembleMultiSurfaceFrameSystem(p);if(!a.feet.length)fail('Explicit footings required for unilateral patterns');}
 else result=await (unilateral?solveMultiSurfaceFrameUnilateral(p):solveMultiSurfaceFrame(p));
 const covered=new Set(bindings.map(b=>b.objectId)),unrepresentedSlabIds=slabs.map(o=>o.id).filter(id=>!covered.has(id));
 return {format:'tensorarchitect-bim-bound-multi-surface-plates-result',schemaVersion:1,inputSHA256:await hashJSON(raw),projectSHA256,sourceRevision:project.revision,modelSHA256:p.expectedModelSHA256,bindings,result,...(patternOnly?{status:'validated-load-pattern-no-equilibrium'}:{}),...(unilateral?{unilateralContactSource:contactSource}:{}),coverage:{analysisPlates:plates.length,matchedAnalysisPlates:bindings.length,explicitLiveBimSlabs:slabs.length,unrepresentedSlabIds},engineeringApproved:false,readyForConstruction:false,limitations:['Only selected horizontal explicit extruded slabs are geometrically bound; frame, walls and footings remain supplied analysis candidates, not BIM geometry-verified.','No inferred ties or support; coincident links and restraints are explicit. Whole building scope, materials, loading, stability and code acceptance remain separate.']};
}
/** Editable audit schedule, bound to exact analysis and BIM digests. */
export function bimBoundMultiSurfacePlateCSV(receipt){
 return csv([['plateId','objectId','sourceRevision','projectSHA256','modelSHA256','objectSHA256','areaM2','volumeM3','openingCount','midplaneZM','geometrySource'],...receipt.bindings.map(b=>[b.plateId,b.objectId,receipt.sourceRevision,receipt.projectSHA256,receipt.modelSHA256,b.objectSHA256,b.areaM2,b.volumeM3,b.boundary.openingCount,b.frame.origin[2],b.geometrySource])]);
}
