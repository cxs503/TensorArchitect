/** Current BIM attachment checks. Bounds can expose a contradiction but cannot
 * establish a physical connection. Never assign or move a requested node. */
import {listBimObjects} from '../bim-model.js';
import {id} from '../production-data.js';

const EPS=.001; // 1 mm geometry comparison, not a design acceptance tolerance.
const fail=m=>{throw new RangeError(m);};
const setName='TensorArchitectMassMount';
const categories=new Set(['equipment','furniture','pipe','duct','cabletray','covering','railing']);
const inBand=(x,a,b)=>x>=a-EPS&&x<=b+EPS;
const gapToBounds=(x,b)=>x.map((v,i)=>Math.max(0,b.min[i]-v,v-b.max[i]));

function authoredMount(o){
 const props=(o.properties??[]).filter(p=>p.set===setName);
 if(!props.length)return null;
 const get=name=>{
  const matches=props.filter(p=>p.name===name);
  if(matches.length!==1||matches[0].type!=='text'||matches[0].unit)fail('Incomplete or invalid modeled mass mount '+o.id);
  return id(matches[0].value,'modeled mass mount '+name);
 };
 return {supportObjectId:get('SupportObjectId'),frameNodeId:get('FrameNodeId')};
}

export function reviewBimMassAttachments(project,selected,bound){
 const model=selected.request.model,frame=model.frame;
 const sourceNodes=new Map(frame.nodes.map(n=>[n.id,n]));
 const solvedNodes=new Map(selected.result.frameNodes.map(n=>[n.id,n]));
 const native=new Map((project.bim?.elements??[]).map(v=>[v.id,v]));
 const objects=new Map(listBimObjects(project).map(v=>[v.id,v]));
 const incident=new Map();
 const add=(objectId,nodes)=>{
  const support=objects.get(objectId);
  if(!support||support.phase==='demolished')return;
  for(const nodeId of nodes){
   if(!incident.has(nodeId))incident.set(nodeId,new Map());
   incident.get(nodeId).set(objectId,support.buildingId);
  }
 };
 for(const m of frame.members)add(m.objectId,[m.from,m.to]);
 for(const p of [...model.plates,...model.walls])add(p.objectId,p.connections.map(c=>c.frameNodeId));
 for(const f of model.footings)add(f.objectId,[f.nodeId]);
 const inBuilding=(nodeId,buildingId)=>[...(incident.get(nodeId)?.values()??[])].includes(buildingId);

 // Keep one receipt per attachment, including multiple rows of one object.
 const entries=bound.entries.map(v=>{
  const o=native.get(v.objectId),node=sourceNodes.get(v.nodeId),solved=solvedNodes.get(v.nodeId);
  if(!o||o.phase==='demolished'||!categories.has(o.category))fail('Additional mass requires supported current native BIM object '+v.objectId);
  if(!node||!solved)fail('Unknown additional mass frame node '+v.nodeId);
  if(node.position.some((p,i)=>Math.abs(p-solved.position[i])>1e-8))fail('Changed modal frame node position '+v.nodeId);
  const level=project.levels.find(l=>l.id===o.levelId),building=project.buildings.find(b=>b.id===level?.buildingId);
  if(!level||!building)fail('Unknown source mass building or level '+o.id);
  if(!inBuilding(node.id,building.id))fail('No current mass support in source building for '+o.id+' at '+node.id);
  const modeled=authoredMount(o),supportObjectId=modeled?.supportObjectId??null;
  const distributed=Object.hasOwn(v,'objectTotalMassKg');
  // A single modeled mount cannot certify distributed mass. Unbound
  // distributed inertia stays diagnostic until per-node support is reviewed.
  if(distributed&&modeled)fail('Distributed mass requires per-node modeled support evidence; single mount cannot certify '+o.id);
  if(modeled&&modeled.frameNodeId!==node.id)fail('Modeled mass mount frame node differs from requested attachment '+o.id);
  if(modeled&&incident.get(node.id).get(supportObjectId)!==building.id)
   fail('Mass mount support '+supportObjectId+' is not incident to frame node '+node.id+' in the source building');
  const bounds=objects.get(o.id).bounds,position=[...node.position],gap=gapToBounds(position,bounds);
  const levelBandMismatch=!inBand(position[2],level.elevation,level.elevation+level.height);
  const buildingFootprintMismatch=!inBand(position[0],building.x,building.x+building.width)||!inBand(position[1],building.y,building.y+building.depth);
  const distanceToObjectBoundsM=Math.hypot(...gap);
  const geometryMismatch=levelBandMismatch||buildingFootprintMismatch||distanceToObjectBoundsM>EPS;
  // An offset lumped mass can be a deliberate numerical approximation. If a
  // different mapped node meets the object bounds, reject the contradiction.
  // With no matching node, retain diagnostic modes only for unbound entries.
  if(!distributed&&geometryMismatch&&(modeled||frame.nodes.some(n=>n.id!==node.id&&inBuilding(n.id,building.id)&&Math.hypot(...gapToBounds(n.position,bounds))<=EPS)))
   fail('Additional mass attachment conflicts with BIM geometry for '+o.id+' at '+node.id+' (gap '+distanceToObjectBoundsM+' m)');
  const status=distributed?'withheld-distributed-support-unreviewed':geometryMismatch?'withheld-unreviewed-geometry-mismatch':modeled?'modeled-mount-consistent':'provisional-author-assertion';
  return {objectId:o.id,objectLevelId:level.id,objectBuildingId:building.id,objectLevelElevationM:level.elevation,
   objectWorldBoundsM:bounds,frameNodeId:node.id,frameNodePositionM:position,massKg:v.massKg,
   ...(distributed?{objectTotalMassKg:v.objectTotalMassKg}:{}),distanceToObjectBoundsM,horizontalGapM:Math.hypot(gap[0],gap[1]),verticalGapM:gap[2],
   levelBandMismatch,buildingFootprintMismatch,geometryMismatch,geometryComparisonToleranceM:EPS,
   modeledBinding:modeled,supportObjectId,status,spectrumCandidateEligible:status==='modeled-mount-consistent',physicalAttachmentVerified:false};
 });
 const spectrumCandidateEligible=entries.every(v=>v.spectrumCandidateEligible);
 return {status:spectrumCandidateEligible?'candidate-attachments-reviewed':'attachment-review-withheld',
  spectrumCandidateEligible,physicalAttachmentVerified:false,engineeringApproved:false,entries,
  limitations:['Only the modeled support, incidence and bounding box were checked. Physical attachment, stiffness and load path remain unverified.']};
}
