/** Map a reviewed topology into the existing coupled frame input.
 * Pure mapping only: the caller must authenticate the audit against current BIM.
 * No node snapping, inferred properties, or assumed support conditions.
 */
import {coupledStaticNodeLimit} from '../structural-frame3d.js';
const fail=m=>{throw new RangeError(m);};
const source=v=>typeof v==='string'&&v.trim().length>0&&v.length<=2000;
const point=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
function index(rows,label){
 if(!Array.isArray(rows)||!rows.length)fail('Missing '+label);
 const out=new Map();
 for(const row of rows){if(!row||!source(row.id)||out.has(row.id))fail('Invalid or duplicate '+label);out.set(row.id,row);}
 return out;
}
export function mapReviewedCoupledFrameTopology(audit,memberProperties,zeroPrescribedSource,staticSolver){
 if(!audit||audit.format!=='tensorarchitect-floor-connectivity-audit'||audit.schemaVersion!==1||audit.topologyReviewClear!==true||!Array.isArray(audit.issues)||audit.issues.length||! /^[a-f0-9]{64}$/.test(audit.projectSHA256)||!Number.isSafeInteger(audit.sourceRevision)||audit.sourceRevision<0)fail('Unresolved or invalid floor topology');
 if(!source(zeroPrescribedSource))fail('Explicit zero prescribed displacement source required');
 const nodes=index(audit.nodes,'reviewed node'),members=index(audit.members,'reviewed member');
 if(nodes.size<2||nodes.size>coupledStaticNodeLimit(staticSolver))fail('Existing coupled frame node capacity exceeded');
 if(!Array.isArray(memberProperties)||memberProperties.length!==members.size)fail('Exact member property assignments required');
 const assignments=new Map();
 for(const p of memberProperties){
  if(!p||Object.keys(p).length!==4||!['objectId','materialId','sectionId','source'].every(k=>Object.hasOwn(p,k)&&source(p[k]))||assignments.has(p.objectId))fail('Invalid or duplicate member property assignment');
  assignments.set(p.objectId,p);
 }
 const mappedNodes=[...nodes.values()].map(n=>{
  if(!point(n.position)||!Array.isArray(n.restraints)||n.restraints.length!==6||!n.restraints.every(v=>typeof v==='boolean')||!source(n.supportSource)||!source(n.connectionSource))fail('Explicit reviewed node/support required: '+n.id);
  return {id:n.id,position:n.position.slice(),restraints:n.restraints.slice(),prescribed:[0,0,0,0,0,0]};
 });
 const used=new Set();
 const mappedMembers=[...members.values()].map(m=>{
  if(!source(m.objectId)||used.has(m.objectId)||!nodes.has(m.from)||!nodes.has(m.to)||m.from===m.to||!point(m.localY))fail('Invalid reviewed member: '+m.id);
  const p=assignments.get(m.objectId);
  if(!p)fail('Missing properties for '+m.objectId);
  used.add(m.objectId);
  return {id:m.id,objectId:m.objectId,from:m.from,to:m.to,localY:m.localY.slice(),materialId:p.materialId,sectionId:p.sectionId};
 });
 if(used.size!==assignments.size)fail('Unmapped member properties');
 return {nodes:mappedNodes,members:mappedMembers,memberPropertySources:mappedMembers.map(m=>({...assignments.get(m.objectId)})),zeroPrescribedSource};
}
