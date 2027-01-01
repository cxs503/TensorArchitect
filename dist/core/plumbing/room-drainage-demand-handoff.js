/** WP-013: source-bound coincident room discharge into the existing gravity demand ledger. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,hashJSON,csv} from '../production-data.js';
import {buildDrainageContinuity,buildDrainageContinuitySchedule} from './drainage-flow-continuity.js';
const valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e6;
const sourced=v=>typeof v==='string'&&v.trim().length>0&&v.length<=500&&!/[\x00-\x1f\x7f]/.test(v);
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export function allocateRoomDrainageInflows(inventory,nodes,records,otherInflows){
 const rooms=new Map(),ns=new Map(),by=new Map(),other=new Map();
 for(const v of rows(inventory,'inventory',3600)){
  id(v.id);id(v.levelId);id(v.buildingId);
  if(rooms.has(v.id))throw new RangeError('duplicate room inventory');rooms.set(v.id,v);
 }
 for(const n of rows(nodes,'nodes',1800)){
  id(n.nodeId);id(n.buildingId);
  if(ns.has(n.nodeId))throw new RangeError('duplicate node');ns.set(n.nodeId,n);
 }
 if(!ns.size)throw new RangeError('empty topology');
 for(const v of rows(records,'room discharges',3600)){
  plain(v,['spaceId','levelId','applicability','nodeId','flowM3s','confirmed','source'],'room discharge');
  const room=rooms.get(v.spaceId),n=ns.get(v.nodeId);
  if(!room||room.levelId!==v.levelId||by.has(v.spaceId))throw new RangeError('foreign, duplicate or wrong-level room');
  if(!['required','not-applicable'].includes(v.applicability))throw new RangeError('invalid applicability');
  if(v.nodeId!=null&&(!n||n.buildingId!==room.buildingId||n.kind!=='junction'))throw new RangeError('invalid receiving node');
  if(v.flowM3s!=null&&!valid(v.flowM3s))throw new RangeError('invalid discharge');
  if(v.applicability==='not-applicable'&&(v.nodeId!=null||v.flowM3s!=null))throw new RangeError('conflicting non-applicable room');
  by.set(v.spaceId,v);
 }
 for(const v of rows(otherInflows,'non-room inflows',1800)){
  plain(v,['nodeId','flowM3s','confirmed','source'],'non-room inflow');
  if(!ns.has(v.nodeId)||other.has(v.nodeId))throw new RangeError('foreign or duplicate non-room inflow');
  if(v.flowM3s!=null&&!valid(v.flowM3s))throw new RangeError('invalid non-room inflow');
  other.set(v.nodeId,v);
 }
 const roomRows=inventory.map(r=>{
  const v=by.get(r.id),confirmed=v?.confirmed===true&&sourced(v.source),nodeId=v?.nodeId??null;
  const status=!confirmed?'unconfirmed-or-missing':v.applicability==='not-applicable'?'declared-not-applicable':nodeId===null?'missing-node':!valid(v.flowM3s)?'missing-discharge':'mapped-design-demand';
  return {spaceId:r.id,levelId:r.levelId,buildingId:r.buildingId,nodeId,applicability:v?.applicability??null,flowM3s:status==='mapped-design-demand'?v.flowM3s:null,source:confirmed?v.source:null,status};
 });
 const nodeRows=nodes.map(n=>{
  const rs=roomRows.filter(r=>r.nodeId===n.nodeId),o=other.get(n.nodeId);
  const otherM3s=o?.confirmed===true&&sourced(o.source)&&valid(o.flowM3s)?o.flowM3s:null;
  const knownRoomSubtotalM3s=rs.reduce((s,r)=>s+(r.flowM3s??0),0),blockedRoomIds=rs.filter(r=>r.flowM3s===null).map(r=>r.spaceId),total=knownRoomSubtotalM3s+(otherM3s??0);
  return {nodeId:n.nodeId,spaceIds:rs.map(r=>r.spaceId),blockedRoomIds,knownRoomSubtotalM3s,otherM3s,otherSource:otherM3s===null?null:o.source,localM3s:otherM3s!==null&&!blockedRoomIds.length&&valid(total)?total:null};
 });
 const unknownRoomIds=roomRows.filter(r=>!['mapped-design-demand','declared-not-applicable'].includes(r.status)).map(r=>r.spaceId);
 return {roomRows,nodeRows,unknownRoomIds,allRoomAllocationsKnown:roomRows.length>0&&!unknownRoomIds.length,knownMappedRoomSubtotalM3s:roomRows.reduce((s,r)=>s+(r.flowM3s??0),0),inflows:nodeRows.map(n=>({nodeId:n.nodeId,flowM3s:n.localM3s,source:'Explicit room allocation and non-room inflow; see bound ledger'}))};
}
export async function buildRoomDrainageDemandHandoff(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','sourceRevision','topology','conditions'],'room drainage handoff');raw=structuredClone(raw);
 const p=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(p);
 if(projectSHA256!==raw.expectedProjectSHA256)throw new RangeError('stale project digest');
 const sourceRevision=text(raw.sourceRevision,'source revision',500);
 const levels=new Map(p.levels.map(l=>[l.id,l])),active=r=>(p.bim.assignments.find(a=>a.objectId===r.id)?.phase??r.phase)!=='demolished';
 const inventory=[...p.spaces,...(p.bim.authoring?.rooms??[])].filter(active).map(r=>({id:r.id,levelId:r.levelId,buildingId:levels.get(r.levelId)?.buildingId}));
 const allocations=[],conditions=[];
 for(const c of rows(raw.conditions,'conditions',12)){
  plain(c,['conditionId','conditionSource','rooms','otherInflows','hydraulics'],'condition');
  const a=allocateRoomDrainageInflows(inventory,raw.topology.nodes,c.rooms,c.otherInflows);
  allocations.push({conditionId:c.conditionId,...a});
  conditions.push({conditionId:c.conditionId,conditionSource:c.conditionSource,inflows:a.inflows,hydraulics:c.hydraulics});
 }
 const continuityInput={project:raw.project,expectedProjectSHA256:projectSHA256,topology:raw.topology,conditions};
 const continuity=await buildDrainageContinuity(continuityInput),schedule=await buildDrainageContinuitySchedule(continuityInput,continuity);
 const association={projectId:p.id,projectSHA256,sourceRevision,inputSHA256:await hashJSON(raw),continuityInputSHA256:continuity.association.inputSHA256};
 const keys=['spaceId','levelId','buildingId','nodeId','applicability','flowM3s','source','status'];
 const roomCSV=csv([['projectSHA256','inputSHA256','conditionId',...keys],...allocations.flatMap(c=>c.roomRows.map(r=>[projectSHA256,association.inputSHA256,c.conditionId,...keys.map(k=>safe(r[k]))]))]);
 return {schema:'tensorarchitect.room-drainage-demand-handoff/1',association,allocations,continuityInput,continuity,roomCSV,nodeCSV:schedule.nodeCSV,allRoomAllocationsKnown:allocations.length>0&&allocations.every(a=>a.allRoomAllocationsKnown),wholeBuildingDrainageVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['One declared topology and one receiving junction per required room. Explicit coincident design flow, not fixture-unit derivation or actual connection. Unmapped rooms prevent full room coverage; local pipe results are declared-scope candidates only. No vent, surcharge, installation or statutory approval.']};
}
export async function verifyRoomDrainageDemandHandoff(raw,receipt){
 // Both inputs must reflect the invocation, even while the receipt digest is pending.
 checkJSON(raw);checkJSON(receipt);raw=structuredClone(raw);receipt=structuredClone(receipt);
 const expected=await hashJSON(receipt),current=await buildRoomDrainageDemandHandoff(raw);
 if(await hashJSON(current)!==expected)throw new RangeError('stale or altered room drainage handoff');return current;
}
