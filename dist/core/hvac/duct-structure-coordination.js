/** WP-012: Same-revision straight duct/structural obstacle candidate coordination. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,hashJSON,csv} from '../production-data.js';
import {buildSharedTreeDuctEquipmentClearance} from './duct-equipment-clearance.js';
import {buildSharedTreeEquipmentStructureCoordination} from './equipment-structure-coordination.js';
export function assessDuctStructure(project,ductRows,structureRows){
 const levels=new Map(project.levels.map(l=>[l.id,l.buildingId]));
 const building=level=>{const b=levels.get(level);if(!b)throw new RangeError('unknown level');return b;};
 const unique=(rows,key,fields)=>{const m=new Map();for(const row of rows){const k=row[key],v=Object.fromEntries(fields.map(f=>[f,row[f]]));if(typeof k!=='string'||!k)throw new RangeError('missing object identity');if(m.has(k)&&JSON.stringify(m.get(k))!==JSON.stringify(v))throw new RangeError('inconsistent repeated object bounds');m.set(k,v);}return m;};
 const ducts=unique(ductRows,'ductObjectId',['ductObjectId','ductLevelId','ductContextSHA256','insulationStatus','boundKind','boundMinM','boundMaxM']);
 const structures=unique(structureRows,'structureObjectId',['structureObjectId','structureLevelId','category','boundMinM','boundMaxM','geometryReason']);
 const valid=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===3&&b.length===3&&a.every((v,i)=>Number.isFinite(v)&&Number.isFinite(b[i])&&b[i]>v);
 const rows=[];
 for(const d of ducts.values())for(const s of structures.values()){
  if(building(d.ductLevelId)!==building(s.structureLevelId))continue;
  let status='blocked-geometry',axisOverlapM=null,candidatePointM=null;
  const insulationConfirmed=d.insulationStatus==='explicit-insulation'&&d.boundKind==='insulated-conservative-bound';
  if(valid(d.boundMinM,d.boundMaxM)&&valid(s.boundMinM,s.boundMaxM)){
   const lo=d.boundMinM.map((v,i)=>Math.max(v,s.boundMinM[i])),hi=d.boundMaxM.map((v,i)=>Math.min(v,s.boundMaxM[i]));
   axisOverlapM=Math.min(...hi.map((v,i)=>v-lo[i]));
   if(axisOverlapM>=-1e-9){status=insulationConfirmed?'potential-contact-or-overlap':'potential-bare-contact-or-overlap';candidatePointM=lo.map((v,i)=>(v+hi[i])/2);}
   else status=insulationConfirmed?'separated-outer-bound':'blocked-insulation';
  }
  rows.push({...d,structureObjectId:s.structureObjectId,structureLevelId:s.structureLevelId,structureCategory:s.category,structureBoundMinM:s.boundMinM,structureBoundMaxM:s.boundMaxM,structureGeometryReason:s.geometryReason,insulationConfirmed,status,axisOverlapM,candidatePointM});
 }
 return {rows,coverage:{ducts:ducts.size,structures:structures.size,expectedPairs:rows.length,geometryCompared:rows.filter(v=>v.axisOverlapM!==null).length,blockedGeometry:rows.filter(v=>v.status==='blocked-geometry').length,insulationUnconfirmed:rows.filter(v=>!v.insulationConfirmed).length,potentialPairs:rows.filter(v=>v.status.startsWith('potential')).length,ductsWithoutObstacles:[...ducts.values()].filter(d=>!rows.some(v=>v.ductObjectId===d.ductObjectId)).map(d=>d.ductObjectId)},engineeringApproved:false,readyForConstruction:false,limitations:['Same-building authored structural outer bounds and straight duct conservative envelopes only; contact/overlap is a candidate, not exact collision. Bare separation is not insulated clearance. Missing or empty scope does not establish approval. No openings, derived structures, fittings, supports, other services or access-route validation.']};
}
export async function buildSharedTreeDuctStructureCoordination(raw){
 checkJSON(raw);
 const ducts=await buildSharedTreeDuctEquipmentClearance(raw);
 const structure=await buildSharedTreeEquipmentStructureCoordination({clearanceInput:raw.clearanceInput,clearanceInputSHA256:raw.clearanceInputSHA256});
 const project=normalizeBuildingProject(raw.clearanceInput.portFitInput.interfaceInput.loopInput.project);
 if(ducts.association.projectSHA256!==structure.association.projectSHA256)throw new RangeError('inconsistent model versions');
 return {schema:'tensorarchitect.shared-tree-duct-structure-coordination/1',association:{...ducts.association,structureCoordinationInputSHA256:structure.association.structureCoordinationInputSHA256,ductStructureInputSHA256:await hashJSON(raw)},...assessDuctStructure(project,ducts.rows,structure.rows)};
}
export async function buildSharedTreeDuctStructureSchedule(raw,receipt){
 checkJSON(receipt);const current=await buildSharedTreeDuctStructureCoordination(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered duct structure receipt');
 const keys=['ductObjectId','ductLevelId','ductContextSHA256','structureObjectId','structureLevelId','structureCategory','insulationStatus','status','axisOverlapM','candidatePointM','boundMinM','boundMaxM','structureBoundMinM','structureBoundMaxM','structureGeometryReason'];
 const safe=v=>Array.isArray(v)?v.join(';'):typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 return {rowCount:current.rows.length,csv:csv([['projectSHA256','ductStructureInputSHA256',...keys],...current.rows.map(r=>[current.association.projectSHA256,current.association.ductStructureInputSHA256,...keys.map(k=>safe(r[k]))])]),readyForConstruction:false};
}
