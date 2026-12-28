/** Extend the existing BIM-bound coupled plate run with explicit frame axes
 * and rigid rectangular footing plan/reference-plane receipts. No soil inference. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {buildCoupledStaticModelFromBim} from '../structural-design.js';
import {checkJSON,plain,rows,id,text,unique,hashJSON,csv} from '../production-data.js';
import {runBimBoundMultiSurfacePlates,validateBimBoundUnilateralPatternPlates} from './bim-multi-surface-plates.js';
const fail=m=>{throw new RangeError(m);},EPS=1e-8;
const close=(a,b)=>typeof a==='number'&&Number.isFinite(a)&&Math.abs(a-b)<=EPS;
export async function runBimBoundFrameFootings(raw){return bindFrameFootings(raw,false);}
export async function validateBimBoundUnilateralPatternFrameFootings(raw){return bindFrameFootings(raw,true);}
async function bindFrameFootings(raw,patternOnly){
 // Snapshot before any asynchronous digest, including explicit source records.
 raw=structuredClone(checkJSON(raw));plain(raw,['project','staticRequest','plateSources','footingSources','unilateralContactSource'],'BIM-bound frame, plates and footings');
 const project=normalizeBuildingProject(raw.project),p=structuredClone(raw.staticRequest),projectSHA256=await hashJSON(project);
 if(p.expectedSourceModelSHA256!==projectSHA256||p.expectedSourceRevision!==project.revision||p.expectedModelSHA256!==await hashJSON(p.model))fail('Stale BIM or analysis model binding');
 const f=p.model.frame,objects=listBimObjects(project),lookup=new Map(objects.map(o=>[o.id,o]));
 // Reuse the existing axis validator. Do not substitute its normalized model for the actual supplied solve.
 const frame=await buildCoupledStaticModelFromBim({project,modelId:f.id,name:f.name??f.id,basis:f.basis,toleranceM:EPS,nodes:f.nodes,memberAssignments:f.members,materials:f.materials,sections:f.sections,loadCases:f.loadCases,combinations:f.combinations??[],assumptions:f.assumptions??[]},p.model.staticSolver);
 if(!frame.results.model||frame.results.project.sha256!==projectSHA256)fail('Frame axes or explicit topology not verified');
 const memberBindings=[];
 for(const m of frame.results.mapping){const o=lookup.get(m.objectId);if(o.source!=='bim'||o.phase==='demolished')fail('Explicit live BIM frame member required');
  const level=project.levels.find(l=>l.id===o.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
  memberBindings.push({...m,objectSHA256:await hashJSON({id:o.id,category:o.category,geometry:o.geometry,phase:o.phase,level,building}),geometry:structuredClone(o.geometry)});
 }
 const feet=rows(p.model.footings,'footings',80),sources=rows(raw.footingSources,'footing geometry sources',80).map(s=>{plain(s,['footingId','referencePlane','source'],'footing geometry source');if(s.referencePlane!=='top'||!s.source)fail('Explicit top reference plane and source required');return {footingId:id(s.footingId),referencePlane:s.referencePlane,source:text(s.source,'footing reference/structural role source',3000)};});
 unique(feet.map(v=>v.id),'footing IDs');unique(sources.map(v=>v.footingId),'footing source IDs');
 if(sources.length!==feet.length||sources.some(s=>!feet.some(v=>v.id===s.footingId)))fail('Exact footing source coverage required');
 const frameRestrainedNodeIds=f.nodes.filter(n=>Array.isArray(n.restraints)&&n.restraints.some(v=>v===true)).map(n=>n.id);
 if(!feet.length){text(f.basis?.source,'explicit frame boundary idealization source',4000);if(!frameRestrainedNodeIds.length)fail('Explicit frame restraints required without a soil model');}
 const footingBindings=[];
 for(const v of feet){const o=lookup.get(v.objectId),s=sources.find(s=>s.footingId===v.id),g=o?.geometry;
  if(!o||o.category!=='foundation'||o.source!=='bim'||o.phase==='demolished'||g?.kind!=='box')fail('Explicit live rectangular BIM footing box required');
  if(Math.abs(g.rotation/90-Math.round(g.rotation/90))>1e-12)fail('Only globally axis-aligned footing boxes supported');
  const level=project.levels.find(l=>l.id===o.levelId),building=project.buildings.find(b=>b.id===level.buildingId),b=o.bounds;
  const lengthM=b.max[0]-b.min[0],widthM=b.max[1]-b.min[1],topZM=b.max[2],bottomZM=b.min[2],centerM=[(b.max[0]+b.min[0])/2,(b.max[1]+b.min[1])/2,topZM];
  if(!Array.isArray(v.centerM)||v.centerM.length!==3||!v.centerM.every((x,i)=>close(x,centerM[i]))||!close(v.lengthM,lengthM)||!close(v.widthM,widthM))fail('Footing plan or top reference plane differs from BIM');
  const volumeM3=lengthM*widthM*(topZM-bottomZM);if(Math.abs(o.quantities.netVolume-volumeM3)>EPS*Math.max(1e-8,volumeM3))fail('Footing BIM volume mismatch');
  footingBindings.push({footingId:v.id,objectId:o.id,levelId:o.levelId,nodeId:v.nodeId,objectSHA256:await hashJSON({id:o.id,category:o.category,geometry:g,phase:o.phase,level,building}),centerM,lengthM,widthM,topZM,bottomZM,volumeM3,referencePlane:s.referencePlane,geometrySource:s.source,soilContactPlaneVerified:false});
 }
 const plates=await (patternOnly?validateBimBoundUnilateralPatternPlates:runBimBoundMultiSurfacePlates)({project,staticRequest:p,plateSources:raw.plateSources,...(Object.hasOwn(raw,'unilateralContactSource')?{unilateralContactSource:raw.unilateralContactSource}:{})});
 const covered=new Set([...memberBindings,...footingBindings,...plates.bindings].map(b=>b.objectId));
 const omitted=objects.filter(o=>o.phase!=='demolished'&&['beam','column','slab','wall','foundation','roof'].includes(o.category)&&!covered.has(o.id)).map(o=>({objectId:o.id,category:o.category,source:o.source}));
 const boundaryReview={mode:feet.length?'explicit-winkler-footings':'explicit-frame-restraints-no-soil-model',frameBasisSource:f.basis.source,frameRestrainedNodeIds,unrepresentedFoundationIds:omitted.filter(o=>o.category==='foundation').map(o=>o.objectId),physicalSupportVerified:false,geotechnicalVerified:false};
 return {boundaryReview,format:'tensorarchitect-bim-bound-frame-footings-result',schemaVersion:1,inputSHA256:await hashJSON(raw),projectSHA256,sourceRevision:project.revision,modelSHA256:p.expectedModelSHA256,memberBindings,footingBindings,plateBindings:plates.bindings,result:plates.result,...(patternOnly?{status:plates.status}:{}),...(Object.hasOwn(plates,'unilateralContactSource')?{unilateralContactSource:plates.unilateralContactSource}:{}),coverage:{frameMembers:memberBindings.length,footings:footingBindings.length,plates:plates.bindings.length,wallAnalysisObjectsNotGeometryVerified:p.model.walls.map(w=>w.objectId),unrepresentedOrUnverifiedObjects:omitted},engineeringApproved:false,readyForConstruction:false,limitations:['BIM frame axis endpoints only; effective stiffness, section orientation, materials and loads not independently verified.',feet.length?'Footing plan and top reference plane verified; the existing rigid Winkler model does not represent footing depth, top-to-soil offsets, bearing layer or soil/contact-plane geometry.':'Explicit frame-restraint analysis without soil model; physical foundations remain unverified and omitted foundations stay listed. No automatic support or foundation admission.','Wall geometry remains unverified. Explicit connections only; no inference or approval of whole building scope.']};
}
export function bimBoundFrameFootingsCSV(r){
 const prefix=[r.sourceRevision,r.projectSHA256,r.modelSHA256];
 return csv([['category','analysisId','objectId','sourceRevision','projectSHA256','modelSHA256','objectSHA256','lengthM','widthM','volumeM3','topZM','bottomZM','referencePlane','sourceOrMethod'],...r.memberBindings.map(b=>[b.category,b.memberId,b.objectId,...prefix,b.objectSHA256,b.lengthM,'','','','','',b.method]),...r.footingBindings.map(b=>['foundation',b.footingId,b.objectId,...prefix,b.objectSHA256,b.lengthM,b.widthM,b.volumeM3,b.topZM,b.bottomZM,b.referencePlane,b.geometrySource]),...r.plateBindings.map(b=>['slab',b.plateId,b.objectId,...prefix,b.objectSHA256,'','',b.volumeM3,'','','midplane',b.geometrySource])]);
}
