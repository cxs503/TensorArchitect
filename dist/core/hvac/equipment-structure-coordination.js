/** WP-012: same-version HVAC equipment vs authored structural obstacle bounds.
 * Conservative candidate diagnostic, not exact clash or installation approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {elementGeometry} from '../bim-geometry.js';
import {equipmentBox,boxOverlap,buildSharedTreeEquipmentClearance} from './equipment-clearance.js';
import {checkJSON,plain,hashJSON,csv} from '../production-data.js';
const structural=new Set(['beam','column','slab','foundation','roof']);
export function compareStructureBound(body,bound){
 const {min,max}=bound;
 if(!Array.isArray(min)||!Array.isArray(max)||min.length!==3||max.length!==3||min.some((v,i)=>!Number.isFinite(v)||!Number.isFinite(max[i])||max[i]<=v))throw new RangeError('finite structural bounds required');
 const obstacle={center:[(min[0]+max[0])/2,(min[1]+max[1])/2],axes:[[1,0],[0,1]],half:[(max[0]-min[0])/2,(max[1]-min[1])/2],z:[min[2],max[2]]};
 const overlap=boxOverlap(body,obstacle).minimumAxisOverlapM,potential=overlap>=-1e-9;
 const radius=[0,1].map(i=>body.half.reduce((s,h,j)=>s+h*Math.abs(body.axes[j][i]),0)),lo=[body.center[0]-radius[0],body.center[1]-radius[1],body.z[0]],hi=[body.center[0]+radius[0],body.center[1]+radius[1],body.z[1]];
 return {status:potential?'potential-contact-or-overlap':'separated-outer-bound',minimumAxisOverlapM:overlap,candidatePointM:potential?lo.map((v,i)=>(Math.max(v,min[i])+Math.min(hi[i],max[i]))/2):null};
}
/** Pure projection of normalized project and validated same-revision clearance rows. */
export function assessEquipmentStructure(project,clearanceRows){
 const elements=project.bim.elements,by=new Map(elements.map(e=>[e.id,e])),levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b]));
 const place=e=>{const l=levels.get(e.levelId),b=buildings.get(l?.buildingId);if(!l||!b)throw new RangeError('missing level or building');return {buildingId:b.id,origin:[b.x,b.y,l.elevation]};};
 const equipment=clearanceRows.map(r=>{const e=by.get(r.objectId);if(!e||e.category!=='equipment'||e.phase==='demolished')throw new RangeError('invalid equipment identity');const p=place(e);return {r,e,...p,body:equipmentBox(e.geometry,p.origin),maintenance:r.marginsM==null?null:equipmentBox(e.geometry,p.origin,r.marginsM)};});
 if(new Set(equipment.map(q=>q.e.id)).size!==equipment.length)throw new RangeError('duplicate equipment');
 const buildingIds=new Set(equipment.map(q=>q.buildingId));
 const obstacles=elements.filter(e=>structural.has(e.category)&&e.phase!=='demolished'&&buildingIds.has(place(e).buildingId)).map(e=>{
  const p=place(e);let bound=null,reason=null;
  try{
   if(!['box','extrusion','segment'].includes(e.geometry.kind)||e.geometry.kind==='segment'&&e.geometry.section!=='rectangle')throw new RangeError('unsupported structural outer section');
   bound=elementGeometry(e,project).bounds;
  }catch(error){if(!(error instanceof RangeError||error instanceof TypeError))throw error;reason=error.message;}
  return {e,...p,bound,reason};
 });
 const rows=[];
 for(const q of equipment)for(const o of obstacles.filter(o=>o.buildingId===q.buildingId)){
  const body=o.bound?compareStructureBound(q.body,o.bound):null,maintenance=o.bound&&q.maintenance?compareStructureBound(q.maintenance,o.bound):null;
  rows.push({equipmentObjectId:q.e.id,equipmentLevelId:q.e.levelId,structureObjectId:o.e.id,structureLevelId:o.e.levelId,category:o.e.category,boundMinM:o.bound?.min??null,boundMaxM:o.bound?.max??null,geometryReason:o.reason,bodyStatus:body?.status??'blocked-geometry',bodyAxisOverlapM:body?.minimumAxisOverlapM??null,bodyCandidatePointM:body?.candidatePointM??null,maintenanceStatus:maintenance?.status??'blocked-geometry-or-clearance',maintenanceAxisOverlapM:maintenance?.minimumAxisOverlapM??null,maintenanceCandidatePointM:maintenance?.candidatePointM??null});
 }
 return {rows,coverage:{equipment:equipment.length,authoredStructuralObjects:obstacles.length,expectedPairs:rows.length,bodyCompared:rows.filter(r=>!r.bodyStatus.startsWith('blocked')).length,maintenanceCompared:rows.filter(r=>!r.maintenanceStatus.startsWith('blocked')).length,unsupportedStructuralObjects:obstacles.filter(o=>!o.bound).map(o=>o.e.id),equipmentWithoutObstacles:equipment.filter(q=>!obstacles.some(o=>o.buildingId===q.buildingId)).map(q=>q.e.id),bodyPotentialPairs:rows.filter(r=>r.bodyStatus==='potential-contact-or-overlap').length,maintenancePotentialPairs:rows.filter(r=>r.maintenanceStatus==='potential-contact-or-overlap').length},engineeringApproved:false,readyForConstruction:false,limitations:['Authored live structural BIM elements in same building only. Derived and authoring slabs/walls, circular structural sections and other disciplines are not covered. Bounds enclose openings; contact/overlap is a review candidate, not exact collision. Candidate point is a bounding-box intersection midpoint, not a penetration or drilling location. Missing maintenance margins are blocked. Empty obstacle scope is not clearance approval.']};
}
export async function buildSharedTreeEquipmentStructureCoordination(raw){
 checkJSON(raw);raw=structuredClone(raw);plain(raw,['clearanceInput','clearanceInputSHA256'],'equipment structure coordination input');
 if(await hashJSON(raw.clearanceInput)!==raw.clearanceInputSHA256)throw new RangeError('stale equipment clearance input');
 const clearance=await buildSharedTreeEquipmentClearance(raw.clearanceInput),project=normalizeBuildingProject(raw.clearanceInput.portFitInput.interfaceInput.loopInput.project);
 return {schema:'tensorarchitect.shared-tree-equipment-structure-coordination/1',association:{...clearance.association,structureCoordinationInputSHA256:await hashJSON(raw)},...assessEquipmentStructure(project,clearance.rows)};
}
export async function buildSharedTreeEquipmentStructureSchedule(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildSharedTreeEquipmentStructureCoordination(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered equipment structure receipt');
 const keys=['equipmentObjectId','equipmentLevelId','structureObjectId','structureLevelId','category','boundMinM','boundMaxM','geometryReason','bodyStatus','bodyAxisOverlapM','bodyCandidatePointM','maintenanceStatus','maintenanceAxisOverlapM','maintenanceCandidatePointM'];
 const safe=v=>Array.isArray(v)?v.join(';'):typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 return {rowCount:current.rows.length,csv:csv([['projectSHA256','structureCoordinationInputSHA256',...keys],...current.rows.map(r=>[current.association.projectSHA256,current.association.structureCoordinationInputSHA256,...keys.map(k=>safe(r[k]))])]),readyForConstruction:false};
}
