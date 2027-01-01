/** WP-013: physical mapped pipe quantities, once per object rather than per operating condition. */
import {normalizeBuildingProject} from '../building-project.js';
import {elementGeometry} from '../bim-geometry.js';
import {isQuantityReviewOnly} from '../bim-schema.js';
import {checkJSON,hashJSON,csv} from '../production-data.js';
import {verifyRoomDrainageDemandHandoff} from './room-drainage-demand-handoff.js';
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
/** Projection of a freshly replayed continuity receipt. Not a receipt verifier. */
export function summarizeDrainagePhysicalQuantities(project,continuity){
 const {ledgers,batch}=continuity;
 if(!ledgers.length||batch.conditions.length!==ledgers.length)throw new RangeError('missing conditions');
 const objects=new Map(project.bim.elements.map(o=>[o.id,o]));
 const scopes=ledgers.map(l=>{
  const b=batch.conditions.find(c=>c.conditionId===l.conditionId);
  if(!b)throw new RangeError('missing condition batch');
  const edges=new Map(l.pipes.map(p=>[p.objectId,p])),rows=new Map(b.rows.map(p=>[p.objectId,p]));
  if(edges.size!==l.pipes.length||rows.size!==b.rows.length)throw new RangeError('duplicate physical pipe');
  return {conditionId:l.conditionId,edges,rows};
 });
 const first=scopes[0],rows=[];
 for(const [objectId,b] of first.rows){
  const entries=scopes.map(s=>({conditionId:s.conditionId,edge:s.edges.get(objectId),row:s.rows.get(objectId)}));
  const mapped=!!entries[0].edge;
  if(entries.some(e=>!e.row||e.row.service!==b.service||e.row.levelId!==b.levelId||e.row.systemId!==b.systemId||!!e.edge!==mapped))throw new RangeError('inconsistent physical scope');
  const o=objects.get(objectId);
  if(!o||o.category!=='pipe'||o.phase==='demolished')throw new RangeError('foreign physical pipe');
  const issues=[];
  if(!mapped)issues.push(b.service==='other'?'explicit-other-service':'unmapped-pipe');
  if(entries.some(e=>e.edge?.geometryIssue))issues.push('topology-geometry-invalid');
  if(isQuantityReviewOnly(o))issues.push('review-only-object');
  let lengthM=null,materialVolumeM3=null,outerDiameterM=null,innerDiameterM=null;
  if(!issues.length){
   const g=o.geometry;
   if(g?.kind!=='segment'||g.section!=='circle'||!(g.wallThickness>0))issues.push('unsupported-physical-geometry');
   else try{
    const q=elementGeometry(o,project).quantities;
    if(!Number.isFinite(q.length)||q.length<=0||!Number.isFinite(q.netVolume)||q.netVolume<=0)throw new RangeError('invalid quantity');
    lengthM=q.length;materialVolumeM3=q.netVolume;outerDiameterM=g.diameter;innerDiameterM=g.diameter-2*g.wallThickness;
   }catch(err){if(!(err instanceof RangeError||err instanceof TypeError))throw err;issues.push('unsupported-physical-geometry');}
  }
  rows.push({objectId,levelId:b.levelId,buildingId:b.buildingId,systemId:b.systemId,mapped,quantityStatus:issues.length?'excluded-or-blocked':'candidate',issues,lengthM,materialVolumeM3,outerDiameterM,innerDiameterM,hydraulicStatuses:entries.map(e=>({conditionId:e.conditionId,status:e.row.status}))});
 }
 if(scopes.some(s=>s.rows.size!==first.rows.size||[...s.edges.keys()].some(k=>!s.rows.has(k))))throw new RangeError('inconsistent physical inventory');
 const known=rows.filter(r=>r.quantityStatus==='candidate'),mapped=rows.filter(r=>r.mapped),blocked=mapped.filter(r=>r.quantityStatus!=='candidate');
 const sum=key=>known.reduce((s,r)=>s+r[key],0);
 return {rows,conditionIds:scopes.map(s=>s.conditionId),mappedPipeCount:mapped.length,knownPipeCount:known.length,blockedMappedPipeIds:blocked.map(r=>r.objectId),unmappedPipeIds:rows.filter(r=>!r.mapped&&r.issues.includes('unmapped-pipe')).map(r=>r.objectId),knownMappedLengthM:sum('lengthM'),knownMappedMaterialVolumeM3:sum('materialVolumeM3'),completeMappedLengthM:mapped.length&&!blocked.length?sum('lengthM'):null,completeMappedMaterialVolumeM3:mapped.length&&!blocked.length?sum('materialVolumeM3'):null};
}
export async function buildRoomDrainageQuantityHandoff(raw,receipt){
 // The model used for geometry must be the same one verified for demand.
 checkJSON(raw);checkJSON(receipt);raw=structuredClone(raw);receipt=structuredClone(receipt);
 const verified=await verifyRoomDrainageDemandHandoff(raw,receipt),project=normalizeBuildingProject(raw.project);
 const quantities=summarizeDrainagePhysicalQuantities(project,verified.continuity);
 const association={...verified.association,drainageReceiptSHA256:await hashJSON(verified)};
 const keys=['objectId','levelId','buildingId','systemId','mapped','quantityStatus','issues','lengthM','materialVolumeM3','outerDiameterM','innerDiameterM'];
 const quantityCSV=csv([['projectSHA256','inputSHA256','drainageReceiptSHA256',...keys],...quantities.rows.map(r=>[association.projectSHA256,association.inputSHA256,association.drainageReceiptSHA256,...keys.map(k=>safe(Array.isArray(r[k])?r[k].join(';'):r[k]))])]);
 return {schema:'tensorarchitect.room-drainage-quantity-handoff/1',association,...quantities,quantityCSV,wholeBuildingQuantityVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Mapped straight hollow circular native BIM pipe centreline length and analytic material volume only; not statutory quantities, fittings, supports, insulation, waste, prices, installed clearance or whole-system coverage. Hydraulic conditions are not additional physical objects.']};
}
export async function verifyRoomDrainageQuantityHandoff(raw,drainageReceipt,quantityReceipt){
 checkJSON(raw);checkJSON(drainageReceipt);checkJSON(quantityReceipt);
 raw=structuredClone(raw);drainageReceipt=structuredClone(drainageReceipt);quantityReceipt=structuredClone(quantityReceipt);
 const current=await buildRoomDrainageQuantityHandoff(raw,drainageReceipt);
 if(await hashJSON(current)!==await hashJSON(quantityReceipt))throw new RangeError('stale or altered quantity receipt');
 return current;
}
