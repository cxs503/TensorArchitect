/** Explicit additional translational inertia at existing frame nodes, SI.
 * No inferred load, geometry-based connection, rotary inertia or engineering approval. */
import {checkJSON,plain,rows,id,unique,finite,text} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
export function readAdditionalNodalMass(raw,sourceModelSHA256,sourceRevision){
 const p=plain(checkJSON(raw),['sourceModelSHA256','sourceRevision','entries'],'additional nodal mass');
 if(p.sourceModelSHA256!==sourceModelSHA256||p.sourceRevision!==sourceRevision)fail('Stale additional nodal mass source binding');
 const entries=rows(p.entries,'additional nodal mass entries',500).map(v=>{
  plain(v,['objectId','nodeId','massKg','source'],'additional nodal mass entry');
  return {objectId:id(v.objectId,'mass object ID'),nodeId:id(v.nodeId,'mass frame node ID'),massKg:finite(v.massKg,'additional mass kg',1e-9,1e9),source:text(v.source,'additional mass source',4000)};
 });
 if(!entries.length)fail('Explicit additional mass entries required');
 unique(entries.map(v=>v.objectId),'additional mass object IDs');
 return {sourceModelSHA256,sourceRevision,entries};
}
export function applyAdditionalNodalMass(M,frameNodes,structuralObjectIds,bound){
 const index=new Map(frameNodes.map((v,i)=>[v.id,i]));
 if(index.size!==frameNodes.length)fail('Duplicate frame node IDs');
 const structural=new Set(structuralObjectIds);
 // Validate every entry before modifying the matrix.
 const mapped=bound.entries.map(v=>{
  if(structural.has(v.objectId))fail('Additional mass overlaps represented structural object '+v.objectId);
  const i=index.get(v.nodeId);if(i===undefined)fail('Unknown additional mass frame node '+v.nodeId);
  return {...v,nodePositionM:[...frameNodes[i].position],translationDofIndices:[6*i,6*i+1,6*i+2]};
 });
 for(const v of mapped)for(const d of v.translationDofIndices){
  if(!M[d]||d>=M[d].length||!Number.isFinite(M[d][d]+v.massKg))fail('Invalid additional mass matrix entry');
 }
 for(const v of mapped)for(const d of v.translationDofIndices)M[d][d]+=v.massKg;
 const totalKg=mapped.reduce((s,v)=>s+v.massKg,0);
 return {sourceModelSHA256:bound.sourceModelSHA256,sourceRevision:bound.sourceRevision,totalKg,entries:mapped,
  method:'explicit-frame-node-translational-lumped-mass',engineeringApproved:false,
  limitations:['One explicit attachment per distinct source object; no load inference, eccentricity, rotary inertia, gravity update or full physical mass coverage.']};
}
