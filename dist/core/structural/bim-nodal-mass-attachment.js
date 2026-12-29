/** Current BIM attachment checks. Bounds can expose a contradiction but cannot
 * establish a physical connection. Never assign or move a requested node. */
import {listBimObjects} from '../bim-model.js';
import {id,plain,rows,text,unique} from '../production-data.js';
import {extrusionEnvelopeGap} from './mass-extrusion-envelope.js';

const EPS=.001; // 1 mm geometry comparison, not a design acceptance tolerance.
const fail=m=>{throw new RangeError(m);};
const setName='TensorArchitectMassMount';
const categories=new Set(['equipment','furniture','pipe','duct','cabletray','covering','railing']);
const inBand=(x,a,b)=>x>=a-EPS&&x<=b+EPS;
const gapToBounds=(x,b)=>x.map((v,i)=>Math.max(0,b.min[i]-v,v-b.max[i]));

// A world-axis box can still contain the old support after routing or
// rotation. Check the outer solid only; a hit is not proof of load transfer.
// Segment axes follow elementGeometry, including its near-vertical convention.
function outsideEnvelope(g,position,building,level){
 const p=[position[0]-building.x,position[1]-building.y,position[2]-level.elevation];
 if(g.kind==='extrusion')return extrusionEnvelopeGap(g,p)>EPS;
 if(g.kind!=='box'&&g.kind!=='segment')return true;
 if(g.kind==='box'){
  const r=g.rotation*Math.PI/180,c=Math.cos(r),s=Math.sin(r);
  const x=p[0]-g.x,y=p[1]-g.y;
  return Math.hypot(...gapToBounds([c*x+s*y,c*y-s*x,p[2]-g.z],
   {min:[0,0,0],max:[g.width,g.depth,g.height]}))>EPS;
 }
 const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
 const axis=g.end.map((v,i)=>v-g.start[i]),length=Math.hypot(...axis);
 const direction=axis.map(v=>v/length),delta=p.map((v,i)=>v-g.start[i]);
 const t=dot(delta,direction),endGap=Math.max(-t,t-length,0);
 const radial=delta.map((v,i)=>v-t*direction[i]);
 if(g.section==='circle')return Math.hypot(endGap,Math.max(0,Math.hypot(...radial)-g.diameter/2))>EPS;
 const [dx,dy,dz]=direction;
 const transverse=Math.abs(dz)>.99?[dz,0,-dx]:[-dy,dx,0];
 const widthAxis=transverse.map(v=>v/Math.hypot(...transverse));
 const u=dot(delta,widthAxis),v=Math.hypot(...radial.map((a,i)=>a-u*widthAxis[i]));
 return Math.hypot(endGap,Math.max(0,Math.abs(u)-g.width/2),Math.max(0,v-g.height/2))>EPS;
}

function authoredMount(o,v,objectEntries){
 const props=(o.properties??[]).filter(p=>p.set===setName);
 if(!props.length)return null;
 const distributed=Object.hasOwn(v,'objectTotalMassKg');
 const multi=props.find(p=>p.name==='AttachmentsJSON');
 if(multi){
  if(!distributed||props.length!==1||multi.type!=='text'||multi.unit)fail('Invalid distributed modeled mass mounts '+o.id);
  let raw;try{raw=JSON.parse(multi.value);}catch{fail('Invalid distributed modeled mass mounts JSON '+o.id);}
  const mounts=rows(raw,'modeled mass mounts',500).map(m=>{
   plain(m,['frameNodeId','supportObjectId','source'],'modeled mass mount');
   return {frameNodeId:id(m.frameNodeId,'mount frame node'),supportObjectId:id(m.supportObjectId,'mount support object'),source:text(m.source,'mount source',4000)};
  });
  unique(mounts.map(m=>m.frameNodeId),'modeled mass mount nodes');
  const byNode=new Map(mounts.map(m=>[m.frameNodeId,m]));
  if(mounts.length!==objectEntries.length||objectEntries.some(e=>!byNode.has(e.nodeId)))fail('Distributed modeled mass mount coverage differs from requested attachments '+o.id);
  return byNode.get(v.nodeId);
 }
 if(distributed)fail('Distributed mass requires per-node modeled support evidence; single mount cannot certify '+o.id);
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
 const entriesByObject=new Map();
 for(const v of bound.entries){if(!entriesByObject.has(v.objectId))entriesByObject.set(v.objectId,[]);entriesByObject.get(v.objectId).push(v);}
 const entries=bound.entries.map(v=>{
  const o=native.get(v.objectId),node=sourceNodes.get(v.nodeId),solved=solvedNodes.get(v.nodeId);
  if(!o||o.phase==='demolished'||!categories.has(o.category))fail('Additional mass requires supported current native BIM object '+v.objectId);
  if(!node||!solved)fail('Unknown additional mass frame node '+v.nodeId);
  if(node.position.some((p,i)=>Math.abs(p-solved.position[i])>1e-8))fail('Changed modal frame node position '+v.nodeId);
  const level=project.levels.find(l=>l.id===o.levelId),building=project.buildings.find(b=>b.id===level?.buildingId);
  if(!level||!building)fail('Unknown source mass building or level '+o.id);
  if(!inBuilding(node.id,building.id))fail('No current mass support in source building for '+o.id+' at '+node.id);
  const modeled=authoredMount(o,v,entriesByObject.get(o.id)),supportObjectId=modeled?.supportObjectId??null;
  const distributed=Object.hasOwn(v,'objectTotalMassKg');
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
  if(geometryMismatch&&(modeled||(!distributed&&frame.nodes.some(n=>n.id!==node.id&&inBuilding(n.id,building.id)&&Math.hypot(...gapToBounds(n.position,bounds))<=EPS))))
   fail('Additional mass attachment conflicts with BIM geometry for '+o.id+' at '+node.id+' (gap '+distanceToObjectBoundsM+' m)');
  if(modeled&&outsideEnvelope(o.geometry,position,building,level))
   fail('Modeled attachment outside native mass envelope for '+o.id+' at '+node.id);
  const status=distributed&&!modeled?'withheld-distributed-support-unreviewed':geometryMismatch?'withheld-unreviewed-geometry-mismatch':modeled?'modeled-mount-consistent':'provisional-author-assertion';
  return {objectId:o.id,objectLevelId:level.id,objectBuildingId:building.id,objectLevelElevationM:level.elevation,
   objectWorldBoundsM:bounds,frameNodeId:node.id,frameNodePositionM:position,massKg:v.massKg,
   ...(distributed?{objectTotalMassKg:v.objectTotalMassKg}:{}),distanceToObjectBoundsM,horizontalGapM:Math.hypot(gap[0],gap[1]),verticalGapM:gap[2],
   levelBandMismatch,buildingFootprintMismatch,geometryMismatch,geometryComparisonToleranceM:EPS,
   modeledBinding:modeled,supportObjectId,status,spectrumCandidateEligible:status==='modeled-mount-consistent',physicalAttachmentVerified:false};
 });
 const spectrumCandidateEligible=entries.every(v=>v.spectrumCandidateEligible);
 return {status:spectrumCandidateEligible?'candidate-attachments-reviewed':'attachment-review-withheld',
  spectrumCandidateEligible,physicalAttachmentVerified:false,engineeringApproved:false,entries,
  limitations:['Only the modeled support, incidence and native outer envelope (including extrusion holes) were checked. Physical attachment, stiffness and load path remain unverified.']};
}
