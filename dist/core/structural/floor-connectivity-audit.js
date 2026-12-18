/** Read-only floor connectivity audit for the existing structural preview. */
import {hashJSON} from '../production-data.js';
// Restraint rank on the six infinitesimal rigid-body modes of a connected
// frame component. Translational DOFs are normalized by its span so rank
// does not depend on world-coordinate origin or the choice of length unit.
// A deficient rank is a necessary-condition failure, not a stiffness solve.
function rigidRestraintRank(componentNodes){
 const originM=componentNodes[0].position.slice();
 const offsets=componentNodes.map(n=>n.position.map((v,i)=>v-originM[i]));
 const characteristicLengthM=Math.max(...offsets.map(p=>Math.hypot(...p)));
 if(!Number.isFinite(characteristicLengthM)||characteristicLengthM<=0)throw new RangeError('Invalid component span for rigid restraint rank');
 const rows=[];
 componentNodes.forEach((n,i)=>{
  const [x,y,z]=offsets[i].map(v=>v/characteristicLengthM);
  const basis=[[1,0,0,0,z,-y],[0,1,0,-z,0,x],[0,0,1,y,-x,0],[0,0,0,1,0,0],[0,0,0,0,1,0],[0,0,0,0,0,1]];
  n.restraints.forEach((fixed,j)=>{if(fixed){const b=basis[j],norm=Math.hypot(...b);rows.push(b.map(v=>v/norm));}});
 });
 const a=rows.map(row=>row.slice()),pivots=[],rankTolerance=1e-10;
 let rank=0;
 for(let col=0;col<6&&rank<a.length;col++){
  let pivot=rank;
  for(let i=rank+1;i<a.length;i++)if(Math.abs(a[i][col])>Math.abs(a[pivot][col]))pivot=i;
  if(Math.abs(a[pivot][col])<=rankTolerance)continue;
  [a[rank],a[pivot]]=[a[pivot],a[rank]];
  const v=a[rank][col];for(let j=0;j<6;j++)a[rank][j]/=v;
  for(let i=0;i<a.length;i++)if(i!==rank){const q=a[i][col];for(let j=0;j<6;j++)a[i][j]-=q*a[rank][j];}
  pivots.push(col);rank++;
 }
 const modes=[];
 for(let free=0;free<6;free++)if(!pivots.includes(free)){
  const v=Array(6).fill(0);v[free]=1;
  for(let i=0;i<rank;i++)v[pivots[i]]=-a[i][free];
  const norm=Math.hypot(...v),u=v.map(x=>x/norm);
  const maxNormalizedRestraintResidual=Math.max(0,...rows.map(row=>Math.abs(row.reduce((sum,x,j)=>sum+x*u[j],0))));
  modes.push({translationOverLength:u.slice(0,3),rotationRad:u.slice(3),maxNormalizedRestraintResidual});
 }
 return {rank,requiredRank:6,rankTolerance,originM,characteristicLengthM,modes};
}
export function auditFloorConnectivity(preview, input) {
 const fail=m=>{throw new TypeError(m);};
 const validId=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(v);
 const source=v=>typeof v==='string'&&v.trim().length>0&&v.length<=4000;
 const point=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
 const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
 const pair=(a,b)=>JSON.stringify([a,b].sort());
 const {expectedPreviewSHA256,expectedProjectSHA256,toleranceM,groups,supports,expectedBeams}=input;
 const expectedSupports=input.expectedSupports??[];
 if(preview.format!=='tensorarchitect-project-structural-preview'||preview.schemaVersion!==1||
    !/^[a-f0-9]{64}$/.test(expectedPreviewSHA256)||! /^[a-f0-9]{64}$/.test(expectedProjectSHA256)||
    preview.previewSHA256!==expectedPreviewSHA256||preview.project.sha256!==expectedProjectSHA256)fail('Stale structural preview binding');
 if(!Number.isFinite(toleranceM)||toleranceM<0||toleranceM>.01)fail('Explicit tolerance 0..0.01 m required');
 if(![groups,supports,expectedBeams,expectedSupports].every(Array.isArray)||groups.length>800||supports.length>800||expectedBeams.length>400||expectedSupports.length>800)fail('Invalid audit scope');
 const draft=preview.geometryDraft,candidates=new Map(),endpoints=new Map(),assignmentIds=new Set(),objectAssignments=new Set();
 if(!Array.isArray(preview.candidates)||preview.candidates.length>400||!Array.isArray(draft.nodes)||draft.nodes.length>800||!Array.isArray(draft.memberAssignments)||draft.memberAssignments.length!==preview.candidates.length)fail('Invalid candidate scope');
 for(const c of preview.candidates){if(!validId(c.objectId)||!validId(c.levelId)||!['beam','column'].includes(c.category)||candidates.has(c.objectId)||!point(c.axis.start)||!point(c.axis.end)||distance(c.axis.start,c.axis.end)===0)fail('Invalid candidate axis');candidates.set(c.objectId,c);}
 for(const n of draft.nodes){if(!validId(n.id)||!point(n.position)||endpoints.has(n.id))fail('Invalid endpoint');endpoints.set(n.id,{position:n.position.slice()});}
 for(const m of draft.memberAssignments){
  const c=candidates.get(m.objectId),a=endpoints.get(m.from),b=endpoints.get(m.to);
  if(!validId(m.id)||assignmentIds.has(m.id)||objectAssignments.has(m.objectId)||!c||!a||!b||a===b||a.objectId||b.objectId||distance(a.position,c.axis.start)!==0||distance(b.position,c.axis.end)!==0)fail('Candidate endpoint/axis mismatch');
  assignmentIds.add(m.id);objectAssignments.add(m.objectId);Object.assign(a,{objectId:c.objectId,levelId:c.levelId,end:'I'});Object.assign(b,{objectId:c.objectId,levelId:c.levelId,end:'J'});
 }
 if([...endpoints.values()].some(v=>!v.objectId))fail('Unused preview endpoint');
 const nodes=new Map(),endpointToNode=new Map(),issues=[];
 function addIssue(code,details){issues.push({code,...details});}
 for(const g of groups){
  if(!validId(g.nodeId)||nodes.has(g.nodeId)||g.nodeId.startsWith('UNASSIGNED:')||!point(g.position)||!source(g.source)||!Array.isArray(g.endpointIds)||!g.endpointIds.length)fail('Invalid explicit node group');
  for(const e of g.endpointIds){if(!endpoints.has(e)||endpointToNode.has(e)||distance(endpoints.get(e).position,g.position)>toleranceM)fail('Unknown, duplicate or displaced endpoint');endpointToNode.set(e,g.nodeId);}
  nodes.set(g.nodeId,{id:g.nodeId,position:g.position.slice(),endpointIds:g.endpointIds.slice(),connectionSource:g.source,restraints:null,supportSource:null});
 }
 for(const [e,v] of endpoints)if(!endpointToNode.has(e)){
  const id='UNASSIGNED:'+e;endpointToNode.set(e,id);nodes.set(id,{id,position:v.position.slice(),endpointIds:[e],connectionSource:null,restraints:null,supportSource:null});
  addIssue('unassigned-endpoint',{endpointId:e,...v});
 }
 for(const s of supports){const n=nodes.get(s.nodeId);if(!n||n.connectionSource===null||n.restraints!==null||!source(s.source)||!Array.isArray(s.restraints)||s.restraints.length!==6||!s.restraints.every(v=>typeof v==='boolean'))fail('Invalid or duplicate explicit support');n.restraints=s.restraints.slice();n.supportSource=s.source;}
 const members=draft.memberAssignments.map(m=>{const c=candidates.get(m.objectId),from=endpointToNode.get(m.from),to=endpointToNode.get(m.to);if(from===to)fail('Collapsed member');return {...m,from,to,levelId:c.levelId,category:c.category};});
 const adjacency=new Map([...nodes.keys()].map(id=>[id,new Set()])),beamPairs=new Set();
 const actualSupports=new Map(supports.map(s=>[s.nodeId,s]));
 const expectedSupportIds=new Set();
 for(const expected of expectedSupports){
  if(!validId(expected.nodeId)||expectedSupportIds.has(expected.nodeId)||!nodes.has(expected.nodeId)||
     !source(expected.source)||!Array.isArray(expected.restraints)||expected.restraints.length!==6||
     !expected.restraints.every(v=>typeof v==='boolean'))fail('Invalid expected support intent');
  expectedSupportIds.add(expected.nodeId);
  const node=nodes.get(expected.nodeId),actual=actualSupports.get(expected.nodeId);
  const incidentMembers=members.filter(m=>m.from===expected.nodeId||m.to===expected.nodeId);
  const location={nodeId:expected.nodeId,positionM:node.position.slice(),
   objectIds:[...new Set(incidentMembers.map(m=>m.objectId))],
   levelIds:[...new Set(incidentMembers.map(m=>m.levelId))].sort(),
   expectedRestraints:expected.restraints.slice(),source:expected.source};
  if(!actual)addIssue('missing-expected-support',location);
  else if(expected.restraints.some((v,i)=>v!==actual.restraints[i]))
   addIssue('support-intent-mismatch',{...location,actualRestraints:actual.restraints.slice(),actualSource:actual.source});
 }
 for(const m of members){adjacency.get(m.from).add(m.to);adjacency.get(m.to).add(m.from);if(m.category==='beam')beamPairs.add(JSON.stringify([m.levelId,pair(m.from,m.to)]));}
 const expectedKeys=new Set();
 for(const b of expectedBeams){
  if(!validId(b.levelId)||!nodes.has(b.from)||!nodes.has(b.to)||b.from===b.to||!source(b.source))fail('Invalid expected beam');
  const key=JSON.stringify([b.levelId,pair(b.from,b.to)]);if(expectedKeys.has(key))fail('Duplicate expected beam');expectedKeys.add(key);
  if(!beamPairs.has(key))addIssue('missing-expected-beam',{levelId:b.levelId,from:b.from,to:b.to,startM:nodes.get(b.from).position,endM:nodes.get(b.to).position,source:b.source});
 }
 const all=[...nodes.values()];
 for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++){
  const a=all[i],b=all[j],gapM=distance(a.position,b.position);
  if(gapM<=toleranceM)addIssue('separate-coincident-or-near-nodes',{nodeIds:[a.id,b.id],gapM,positionsM:[a.position,b.position],endpointIds:[...a.endpointIds,...b.endpointIds]});
 }
 const seen=new Set(),components=[];
 for(const n of all){if(seen.has(n.id))continue;const queue=[n.id],ids=[];seen.add(n.id);while(queue.length){const u=queue.pop();ids.push(u);for(const v of adjacency.get(u))if(!seen.has(v)){seen.add(v);queue.push(v);}}
  const restrainedNodeIds=ids.filter(id=>nodes.get(id).restraints?.some(Boolean)),component={nodeIds:ids,restrainedNodeIds};components.push(component);
  if(!restrainedNodeIds.length)addIssue('component-without-explicit-restraint',{nodeIds:ids,positionsM:ids.map(id=>nodes.get(id).position),objectIds:[...new Set(ids.flatMap(id=>nodes.get(id).endpointIds.map(e=>endpoints.get(e).objectId)))]});
  // A connected frame with any restraints can still have an exact free rigid
  // translation. Only diagnose a known absence when every node's six DOFs
  // have been explicitly reviewed; the receiving map already reports unknowns.
  // This is a necessary condition, not a rank/stability or load-path proof.
  if(restrainedNodeIds.length&&ids.every(id=>nodes.get(id).restraints!==null)){
   const axes=['X','Y','Z'],supportNodesByAxis=Object.fromEntries(axes.map((axis,i)=>[axis,ids.filter(id=>nodes.get(id).restraints[i])]));
   const missingAxes=axes.filter(axis=>!supportNodesByAxis[axis].length);
   if(missingAxes.length){
    const endpointRecords=ids.flatMap(id=>nodes.get(id).endpointIds.map(e=>endpoints.get(e)));
    addIssue('component-missing-explicit-translation-restraint',{nodeIds:ids,positionsM:ids.map(id=>nodes.get(id).position),objectIds:[...new Set(endpointRecords.map(e=>e.objectId))],levelIds:[...new Set(endpointRecords.map(e=>e.levelId))].sort(),restrainedNodeIds,missingAxes,supportNodesByAxis});
   }else{
    const rigid=rigidRestraintRank(ids.map(id=>nodes.get(id)));
    if(rigid.rank<rigid.requiredRank){
     const endpointRecords=ids.flatMap(id=>nodes.get(id).endpointIds.map(e=>endpoints.get(e)));
     addIssue('component-rigid-restraint-rank-deficient',{nodeIds:ids,positionsM:ids.map(id=>nodes.get(id).position),objectIds:[...new Set(endpointRecords.map(e=>e.objectId))],levelIds:[...new Set(endpointRecords.map(e=>e.levelId))].sort(),restrainedNodeIds,...rigid});
    }
   }
  }
 }
 const lower=new Map(),upper=new Set();
 for(const m of members.filter(m=>m.category==='column')){const a=nodes.get(m.from),b=nodes.get(m.to);if(a.position[2]===b.position[2]){addIssue('column-with-no-vertical-rise',{objectId:m.objectId,levelId:m.levelId,nodeIds:[a.id,b.id]});continue;}const [lo,hi]=a.position[2]<b.position[2]?[a,b]:[b,a];lower.set(m.id,lo);upper.add(hi.id);}
 for(const m of members.filter(m=>lower.has(m.id))){const n=lower.get(m.id);if(!upper.has(n.id)&&!n.restraints?.some(Boolean))addIssue('column-base-transfer-unverified',{objectId:m.objectId,levelId:m.levelId,nodeId:n.id,positionM:n.position});}
 const floors=new Map();
 const floor=id=>{if(!floors.has(id))floors.set(id,{levelId:id,beamObjectIds:[],columnObjectIds:[],unsupportedObjectIds:[],nodeIds:[]});return floors.get(id);};
 for(const m of members){const f=floor(m.levelId);f[m.category==='beam'?'beamObjectIds':'columnObjectIds'].push(m.objectId);f.nodeIds.push(m.from,m.to);}
 for(const o of preview.unsupported??[])if(validId(o.levelId))floor(o.levelId).unsupportedObjectIds.push(o.objectId);
 for(const b of expectedBeams)floor(b.levelId);
 for(const f of floors.values())f.nodeIds=[...new Set(f.nodeIds)];
 return {format:'tensorarchitect-floor-connectivity-audit',schemaVersion:1,projectId:preview.project.id,sourceRevision:preview.project.revision,projectSHA256:expectedProjectSHA256,previewSHA256:expectedPreviewSHA256,toleranceM,
  floors:[...floors.values()].sort((a,b)=>a.levelId.localeCompare(b.levelId)),nodes:all,members,components,issues,
  coverage:{candidateMembers:members.length,expectedBeams:expectedBeams.length,expectedSupports:expectedSupports.length,explicitEndpoints:groups.reduce((n,g)=>n+g.endpointIds.length,0),allEndpoints:endpoints.size,unsupportedObjects:(preview.unsupported??[]).length},
  topologyReviewClear:members.length>0&&issues.length===0,engineeringApproved:false,readyForSolver:false,readyForConstruction:false,
  limitations:['Expected beams and supports require explicit evidence; no inferred missing span or automatic connection.','A restrained graph component is not proof of stiffness, stability, load path or foundation adequacy.','Wall/slab/foundation connections, loads, sections and materials remain outside this audit. Use existing BIM-bound builder and coupled solver after explicit engineering conditions.']};
}
export async function verifyAndAuditFloorConnectivity(preview,input,currentProjectSHA256) {
 const {previewSHA256,...payload}=preview;
 if(currentProjectSHA256!==input.expectedProjectSHA256||await hashJSON(payload)!==previewSHA256)throw new TypeError('Stale or changed structural preview');
 return auditFloorConnectivity(preview,input);
}

/** Read-only receiving map of the existing verified BIM preview and floor audit.
 * An endpoint near the interior of another straight member is only a review
 * candidate (e.g. an unsegmented column or beam); never infer a rigid joint.
 * Missing explicit DOF records are distinct from reviewed free supports.
 */
export async function buildFloorConnectionReceiving(preview,input,currentProjectSHA256){
 const audit=await verifyAndAuditFloorConnectivity(preview,input,currentProjectSHA256);
 const nodes=new Map(audit.nodes.map(n=>[n.id,n])), original=new Map(preview.geometryDraft.memberAssignments.map(m=>[m.id,m]));
 const incident=new Map(audit.nodes.map(n=>[n.id,[]]));
 const objects=audit.members.map(m=>{
  const o=original.get(m.id);
  const ends=['from','to'].map(side=>{
   const node=nodes.get(m[side]);
   incident.get(node.id).push({memberId:m.id,objectId:m.objectId,levelId:m.levelId,end:side});
   return {end:side,endpointId:o[side],nodeId:node.id,positionM:node.position.slice(),connectionSource:node.connectionSource};
  });
  return {memberId:m.id,objectId:m.objectId,levelId:m.levelId,category:m.category,ends};
 });
 const unresolvedDofs=audit.nodes.filter(n=>n.restraints===null).map(n=>({nodeId:n.id,positionM:n.position.slice(),incident:incident.get(n.id),reason:'missing-explicit-dof-declaration'}));
 const interiorContacts=[],tol=audit.toleranceM;
 for(const n of audit.nodes)for(const m of audit.members){
  if(n.id===m.from||n.id===m.to)continue;
  const a=nodes.get(m.from).position,b=nodes.get(m.to).position,d=b.map((v,i)=>v-a[i]),L=Math.hypot(...d);
  if(!Number.isFinite(L)||L<=2*tol)continue;
  const u=d.map(v=>v/L),s=n.position.reduce((sum,v,i)=>sum+(v-a[i])*u[i],0);
  // Endpoint proximity is already handled by the existing separate-node audit.
  if(!(s>tol&&s<L-tol))continue;
  const projectionM=a.map((v,i)=>v+s*u[i]),gapM=Math.hypot(...n.position.map((v,i)=>v-projectionM[i]));
  if(gapM>tol)continue;
  if(interiorContacts.length>=4000)throw new RangeError('Interior contact review scope exceeds 4000; partition explicitly');
  interiorContacts.push({nodeId:n.id,positionM:n.position.slice(),incident:incident.get(n.id),targetMemberId:m.id,targetObjectId:m.objectId,targetLevelId:m.levelId,targetNodeIds:[m.from,m.to],stationM:s,fraction:s/L,projectionM,gapM,disposition:'explicit-review-required'});
 }
 const payload={format:'tensorarchitect-floor-connection-receiving',schemaVersion:1,projectSHA256:audit.projectSHA256,sourceRevision:audit.sourceRevision,previewSHA256:audit.previewSHA256,auditSHA256:await hashJSON(audit),floors:audit.floors,objects,unresolvedDofs,interiorContacts,existingIssues:audit.issues,existingTopologyReviewClear:audit.topologyReviewClear,reviewItemsPresent:!!(audit.issues.length||unresolvedDofs.length||interiorContacts.length),engineeringApproved:false,readyForSolver:false,readyForConstruction:false,limitations:['Straight axis proximity only, not physical contact or proof of load transfer. No automatic node merging, splitting, support or section assignment. Existing topology and solver gates unchanged.','Walls, plates, foundation and interior-to-interior crossings are outside this endpoint-to-axis report.']};
 return {...payload,receivingSHA256:await hashJSON(payload)};
}
