/** WP-012: source-bound conservative straight-duct outer envelope vs equipment.
 * AABB encloses every roll of the rectangular section; overlaps are candidates, not exact clashes.
 * No connected-pair exemptions; contact at intended ports still requires flange/installation review. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,rows,text,hashJSON,csv} from '../production-data.js';
import {equipmentBox,boxOverlap,buildSharedTreeEquipmentClearance} from './equipment-clearance.js';
export function ductOuterBound(g,origin,insulationM){
 const vec=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
 const pos=v=>Number.isFinite(v)&&v>0;
 if(g?.kind!=='segment'||!vec(g.start)||!vec(g.end)||!vec(origin)||!Number.isFinite(insulationM)||insulationM<0)throw new RangeError('explicit straight segment and nonnegative insulation required');
 const a=g.start.map((v,i)=>v+origin[i]),b=g.end.map((v,i)=>v+origin[i]),d=b.map((v,i)=>v-a[i]),length=Math.hypot(...d);
 if(!vec(a)||!vec(b)||!pos(length))throw new RangeError('invalid duct endpoints');
 let radius;
 if(g.section==='circle'&&pos(g.diameter))radius=g.diameter/2;
 else if(g.section==='rectangle'&&pos(g.width)&&pos(g.height))radius=Math.hypot(g.width,g.height)/2;
 else throw new RangeError('unsupported duct outer section');
 radius+=insulationM;
 const extent=d.map(v=>radius*Math.sqrt(Math.max(0,1-(v/length)**2)));
 const lo=a.map((v,i)=>Math.min(v,b[i])-extent[i]),hi=a.map((v,i)=>Math.max(v,b[i])+extent[i]);
 if(!vec(lo)||!vec(hi))throw new RangeError('invalid duct envelope');
 return {lo,hi,box:{center:[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2],axes:[[1,0],[0,1]],half:[(hi[0]-lo[0])/2,(hi[1]-lo[1])/2],z:[lo[2],hi[2]]}};
}
export function compareDuctBound(bound,body){
 const q=boxOverlap(bound.box,body);
 return {minimumAxisOverlapM:q.minimumAxisOverlapM,status:q.minimumAxisOverlapM < -1e-9?'separated-outer-bound':'potential-contact-or-overlap'};
}
export async function buildSharedTreeDuctEquipmentClearance(raw){
 checkJSON(raw);plain(raw,['clearanceInput','clearanceInputSHA256','insulation'],'duct equipment clearance input');
 const input=raw.clearanceInput;
 if(await hashJSON(input)!==raw.clearanceInputSHA256)throw new RangeError('stale equipment clearance input');
 const clearance=await buildSharedTreeEquipmentClearance(input);
 const project=normalizeBuildingProject(input.portFitInput.interfaceInput.loopInput.project);
 const by=new Map(project.bim.elements.map(e=>[e.id,e])),levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b])),systems=new Map(project.bim.systems.map(s=>[s.id,s]));
 const location=e=>{const level=levels.get(e.levelId),building=buildings.get(level.buildingId);return {level,building,origin:[building.x,building.y,level.elevation]};};
 const eq=clearance.rows.map(r=>{const e=by.get(r.objectId),loc=location(e);return {r,e,...loc,body:equipmentBox(e.geometry,loc.origin),maintenance:r.marginsM===null?null:equipmentBox(e.geometry,loc.origin,r.marginsM)};});
 const buildingId=eq[0].building.id;
 const ducts=project.bim.elements.filter(e=>e.category==='duct'&&e.phase!=='demolished'&&levels.get(e.levelId)?.buildingId===buildingId);
 const given=new Map();
 for(const r of rows(raw.insulation,'duct insulation records',2400)){
  plain(r,['objectId','objectContextSHA256','thicknessM','source'],'duct insulation record');const k=id(r.objectId);
  if(given.has(k)||!ducts.some(e=>e.id===k))throw new RangeError('unknown or duplicate duct insulation');
  given.set(k,r);
 }
 const connected=new Set();
 for(const c of input.portFitInput.interfaceInput.connections){
  const rolePair=c.id.split('-'),from=eq.find(q=>q.r.role===rolePair[0]),to=eq.find(q=>q.r.role===rolePair[1]);
  if(c.ducts.length&&from&&to){connected.add(from.e.id+'|'+c.ducts[0].objectId);connected.add(to.e.id+'|'+c.ducts.at(-1).objectId);}
 }
 const output=[];
 for(const d of ducts){
  const {level,building,origin}=location(d),context=await hashJSON({object:d,level,building,system:systems.get(d.systemId)??null});
  const record=given.get(d.id);let insulationStatus='blocked-missing-insulation',thickness=null,source=null,bare=null,outer=null;
  try{bare=ductOuterBound(d.geometry,origin,0);}catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;}
  if(record){
   if(record.objectContextSHA256!==context)insulationStatus='blocked-stale-insulation';
   else try{if(!Number.isFinite(record.thicknessM)||record.thicknessM<0)throw new RangeError('invalid insulation');source=text(record.source,'insulation source');thickness=record.thicknessM;if(bare)outer=ductOuterBound(d.geometry,origin,thickness);insulationStatus='explicit-insulation';}catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;insulationStatus='blocked-invalid-insulation';}
  }
  const bound=outer??bare;
  for(const q of eq){
   const bareBody=bare?compareDuctBound(bare,q.body):null,bareMaintenance=bare&&q.maintenance?compareDuctBound(bare,q.maintenance):null;
   const body=outer?compareDuctBound(outer,q.body):null,maintenance=outer&&q.maintenance?compareDuctBound(outer,q.maintenance):null;
   const blocked=insulationStatus.startsWith('blocked')?insulationStatus:null;
   output.push({ductObjectId:d.id,ductContextSHA256:context,ductLevelId:d.levelId,equipmentObjectId:q.e.id,equipmentLevelId:q.e.levelId,declaredEndpointPair:connected.has(q.e.id+'|'+d.id),portChecks:q.r.portChecks.filter(p=>p.ductObjectId===d.id),insulationStatus,thicknessM:thickness,source,boundKind:outer?'insulated-conservative-bound':bare?'bare-conservative-bound':'unavailable',boundMinM:bound?.lo??null,boundMaxM:bound?.hi??null,bareBodyStatus:bareBody?.status??'blocked-geometry',bareBodyAxisOverlapM:bareBody?.minimumAxisOverlapM??null,bareMaintenanceStatus:bareMaintenance?.status??'blocked-geometry-or-clearance',bareMaintenanceAxisOverlapM:bareMaintenance?.minimumAxisOverlapM??null,bodyStatus:blocked??body?.status??'blocked-geometry',bodyAxisOverlapM:body?.minimumAxisOverlapM??null,maintenanceStatus:blocked??maintenance?.status??'blocked-geometry-or-clearance',maintenanceAxisOverlapM:maintenance?.minimumAxisOverlapM??null});
  }
 }
 return {schema:'tensorarchitect.shared-tree-duct-equipment-clearance/1',association:{...clearance.association,ductClearanceInputSHA256:await hashJSON(raw)},rows:output,coverage:{equipment: eq.length,ducts:ducts.length,expectedPairs:eq.length*ducts.length,bodyCompared:output.filter(r=>!r.bodyStatus.startsWith('blocked')).length,maintenanceCompared:output.filter(r=>!r.maintenanceStatus.startsWith('blocked')).length,insulationBlockedPairs:output.filter(r=>r.insulationStatus.startsWith('blocked')).length,bodyPotentialPairs:output.filter(r=>r.bodyStatus==='potential-contact-or-overlap').length,maintenancePotentialPairs:output.filter(r=>r.maintenanceStatus==='potential-contact-or-overlap').length},engineeringApproved:false,readyForConstruction:false,limitations:['All modeled live ducts in the equipment building, straight section outer bounding boxes only; arbitrary rectangular roll conservatively enclosed. Overlap or touch is a review candidate, not exact collision. Bare diagnostics are not insulated clearance; body and maintenance coverage require explicit current insulation, including explicit zero. Declared endpoint pairs are not exempted or approved. No other building, duct-to-duct, structure, other disciplines, fittings, supports, flanges or access-route coverage. Port checks are separate diagnostics for mapped endpoints of the declared six connectors; an empty list does not establish connection fit.']};
}
export async function buildSharedTreeDuctEquipmentClearanceSchedule(raw,receipt){
 checkJSON(receipt);const current=await buildSharedTreeDuctEquipmentClearance(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered duct clearance receipt');
 const keys=['ductObjectId','ductContextSHA256','ductLevelId','equipmentObjectId','equipmentLevelId','declaredEndpointPair','insulationStatus','thicknessM','source','boundKind','boundMinM','boundMaxM','bodyStatus','bodyAxisOverlapM','maintenanceStatus','maintenanceAxisOverlapM','bareBodyStatus','bareBodyAxisOverlapM','bareMaintenanceStatus','bareMaintenanceAxisOverlapM','portChecks'];
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:Array.isArray(v)?v.join(';'):v;
 return {rowCount:current.rows.length,csv:csv([['projectSHA256','ductClearanceInputSHA256',...keys],...current.rows.map(r=>[current.association.projectSHA256,current.association.ductClearanceInputSHA256,...keys.map(k=>k==='portChecks'?JSON.stringify(r[k]):safe(r[k]))])]),readyForConstruction:false};
}
