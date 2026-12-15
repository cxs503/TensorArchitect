/** Read-only floor connectivity audit for the existing structural preview. */
import {hashJSON} from '../production-data.js';
export function auditFloorConnectivity(preview, input) {
 const fail=m=>{throw new TypeError(m);};
 const validId=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(v);
 const source=v=>typeof v==='string'&&v.trim().length>0&&v.length<=4000;
 const point=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
 const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
 const pair=(a,b)=>JSON.stringify([a,b].sort());
 const {expectedPreviewSHA256,expectedProjectSHA256,toleranceM,groups,supports,expectedBeams}=input;
 if(preview.format!=='tensorarchitect-project-structural-preview'||preview.schemaVersion!==1||
    !/^[a-f0-9]{64}$/.test(expectedPreviewSHA256)||! /^[a-f0-9]{64}$/.test(expectedProjectSHA256)||
    preview.previewSHA256!==expectedPreviewSHA256||preview.project.sha256!==expectedProjectSHA256)fail('Stale structural preview binding');
 if(!Number.isFinite(toleranceM)||toleranceM<0||toleranceM>.01)fail('Explicit tolerance 0..0.01 m required');
 if(![groups,supports,expectedBeams].every(Array.isArray)||groups.length>800||supports.length>800||expectedBeams.length>400)fail('Invalid audit scope');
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
  coverage:{candidateMembers:members.length,expectedBeams:expectedBeams.length,explicitEndpoints:groups.reduce((n,g)=>n+g.endpointIds.length,0),allEndpoints:endpoints.size,unsupportedObjects:(preview.unsupported??[]).length},
  topologyReviewClear:members.length>0&&issues.length===0,engineeringApproved:false,readyForSolver:false,readyForConstruction:false,
  limitations:['Expected beams and supports require explicit evidence; no inferred missing span or automatic connection.','A restrained graph component is not proof of stiffness, stability, load path or foundation adequacy.','Wall/slab/foundation connections, loads, sections and materials remain outside this audit. Use existing BIM-bound builder and coupled solver after explicit engineering conditions.']};
}
export async function verifyAndAuditFloorConnectivity(preview,input,currentProjectSHA256) {
 const {previewSHA256,...payload}=preview;
 if(currentProjectSHA256!==input.expectedProjectSHA256||await hashJSON(payload)!==previewSHA256)throw new TypeError('Stale or changed structural preview');
 return auditFloorConnectivity(preview,input);
}
