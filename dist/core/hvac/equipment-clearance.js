/** WP-012: explicit, sourced equipment-to-equipment body and maintenance-envelope diagnostic.
 * Yaw-only BIM boxes; no claim of full installation, duct or structural clash clearance. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,rows,text,hashJSON,csv} from '../production-data.js';
import {buildSharedTreePortFit} from './equipment-port-fit.js';
import {buildSharedTreeEquipmentInterfaces} from './air-loop-equipment-interface.js';
/** Margins are local -X,+X,-Y,+Y,-Z,+Z in metres. */
export function equipmentBox(geometry,origin,margins=[0,0,0,0,0,0]){
 const g=geometry;
 if(g.kind!=='box'||!Array.isArray(origin)||origin.length!==3||!Array.isArray(margins)||margins.length!==6||margins.some(v=>!Number.isFinite(v)||v<0)||[...origin,g.x,g.y,g.z,g.rotation,g.width,g.depth,g.height].some(v=>!Number.isFinite(v))||[g.width,g.depth,g.height].some(v=>v<=0))throw new RangeError('finite positive yaw box and six nonnegative margins required');
 const [xm,xp,ym,yp,zm,zp]=margins,t=g.rotation*Math.PI/180,u=[Math.cos(t),Math.sin(t)],v=[-Math.sin(t),Math.cos(t)],cx=(g.width+xp-xm)/2,cy=(g.depth+yp-ym)/2;
 return {center:[origin[0]+g.x+cx*u[0]+cy*v[0],origin[1]+g.y+cx*u[1]+cy*v[1]],axes:[u,v],half:[(g.width+xm+xp)/2,(g.depth+ym+yp)/2],z:[origin[2]+g.z-zm,origin[2]+g.z+g.height+zp]};
}
/** Separating-axis overlap; a negative value is a separating projection, not Euclidean distance. */
export function boxOverlap(a,b){
 const dot=(u,v)=>u[0]*v[0]+u[1]*v[1],d=b.center.map((v,i)=>v-a.center[i]),radius=(q,n)=>q.half.reduce((s,h,i)=>s+h*Math.abs(dot(q.axes[i],n)),0);
 const zOverlap=Math.min(a.z[1],b.z[1])-Math.max(a.z[0],b.z[0]);
 const minimumAxisOverlapM=Math.min(zOverlap,...[...a.axes,...b.axes].map(n=>radius(a,n)+radius(b,n)-Math.abs(dot(d,n))));
 return {intersects:minimumAxisOverlapM>1e-9,minimumAxisOverlapM};
}
export async function buildSharedTreeEquipmentClearance(raw){
 checkJSON(raw);raw=structuredClone(raw);plain(raw,['portFitInput','portFitInputSHA256','clearances'],'equipment clearance input');
 const input=raw.portFitInput;
 if(await hashJSON(input)!==raw.portFitInputSHA256)throw new RangeError('stale clearance port-fit input');
 const portFit=await buildSharedTreePortFit(input),interfaces=await buildSharedTreeEquipmentInterfaces(input.interfaceInput);
 const p=normalizeBuildingProject(input.interfaceInput.loopInput.project),by=new Map(p.bim.elements.map(e=>[e.id,e]));
 const equipment=interfaces.geometry.equipment.map(e=>{
  const object=by.get(e.objectId),level=p.levels.find(v=>v.id===object.levelId),building=p.buildings.find(v=>v.id===level.buildingId),origin=[building.x,building.y,level.elevation];
  return {...e,geometry:object.geometry,origin,body:equipmentBox(object.geometry,origin)};
 });
 const given=new Map();
 for(const r of rows(raw.clearances,'clearance records',7)){
  plain(r,['objectId','objectContextSHA256','marginsM','source'],'clearance record');const k=id(r.objectId);
  if(given.has(k)||!equipment.some(e=>e.objectId===k))throw new RangeError('unknown or duplicate clearance object');
  given.set(k,r);
 }
 const result=[];
 for(const e of equipment){
  const others=equipment.filter(q=>q.objectId!==e.objectId),bodyConflicts=others.filter(q=>boxOverlap(e.body,q.body).intersects).map(q=>q.objectId);
  const row={objectId:e.objectId,role:e.role,levelId:e.levelId,objectContextSHA256:e.objectContextSHA256,status:'blocked-missing-clearance',marginsM:null,source:null,bodyConflicts,maintenanceConflicts:[],comparedBodies:others.length,portChecks:portFit.rows.filter(p=>p.objectId===e.objectId).map(({interfaceId,side,ductObjectId,status,issues,openingAreaM2,ductAreaM2,minFaceEdgeClearanceM,normalDot,source})=>({interfaceId,side,ductObjectId,status,issues,openingAreaM2,ductAreaM2,minFaceEdgeClearanceM,normalDot,source}))};
  const r=given.get(e.objectId);
  if(!r){result.push(row);continue;}
  if(r.objectContextSHA256!==e.objectContextSHA256){result.push({...row,status:'blocked-stale-clearance'});continue;}
  try{
   if(!Array.isArray(r.marginsM)||r.marginsM.length!==6)throw new RangeError('explicit six margins required');
   const source=text(r.source,'maintenance clearance source'),envelope=equipmentBox(e.geometry,e.origin,r.marginsM),maintenanceConflicts=others.filter(q=>boxOverlap(envelope,q.body).intersects).map(q=>q.objectId);
   result.push({...row,status:bodyConflicts.length||maintenanceConflicts.length?'requires-correction':'equipment-clearance-only',marginsM:r.marginsM,source,maintenanceConflicts});
  }catch(error){if(!(error instanceof RangeError||error instanceof TypeError))throw error;result.push({...row,status:'blocked-invalid-clearance'});}
 }
 return {schema:'tensorarchitect.shared-tree-equipment-clearance/1',association:{...portFit.association,clearanceInputSHA256:await hashJSON(raw)},portCoverage:portFit.coverage,rows:result,coverage:{expectedEquipment:equipment.length,bodyPairChecks:equipment.length*(equipment.length-1)/2,clearanceChecked:result.filter(r=>!r.status.startsWith('blocked')).length,blocked:result.filter(r=>r.status.startsWith('blocked')).length,bodyConflictEquipment:result.filter(r=>r.bodyConflicts.length).length,maintenanceConflictEquipment:result.filter(r=>r.maintenanceConflicts.length).length},engineeringApproved:false,readyForConstruction:false,limitations:['Seven equipment boxes only: no ducts, connected flanges, insulation, access route, structure or other discipline objects checked. Overlapping access envelopes alone are not assessed. Explicit source margins, not manufacturer acceptance. Port checks are separate diagnostics for the declared six connectors; no port check means no mapped opening, not a pass.']};
}
export async function buildSharedTreeEquipmentClearanceSchedule(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildSharedTreeEquipmentClearance(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered clearance receipt');
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 return {rowCount:current.rows.length,csv:csv([['projectSHA256','clearanceInputSHA256','objectId','role','levelId','status','marginsM','bodyConflicts','maintenanceConflicts','comparedBodies','source','portChecks'],...current.rows.map(r=>[current.association.projectSHA256,current.association.clearanceInputSHA256,r.objectId,r.role,r.levelId,r.status,r.marginsM?.join(';'),r.bodyConflicts.join(';'),r.maintenanceConflicts.join(';'),r.comparedBodies,safe(r.source),JSON.stringify(r.portChecks)])]),readyForConstruction:false};
}
