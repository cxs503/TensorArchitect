/** Derive frame node coordinates from explicit BIM axes, not inferred connectivity. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {buildStructuralModelFromBim,isSolverExcludedSourceCandidate} from '../structural-design.js';
import {checkJSON,plain,rows,id,text,unique,hashJSON,choice} from '../production-data.js';
const fail=m=>{throw new RangeError(m)},EPS=1e-8;
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
function endpoints(o,project){
 const g=o.geometry,l=project.levels.find(v=>v.id===o.levelId),b=project.buildings.find(v=>v.id===l?.buildingId);
 if(!l||!b||!g||g.transverseBores||isSolverExcludedSourceCandidate(o))fail('Unsupported or excluded BIM frame geometry '+o.id);
 const world=p=>[b.x+p[0],b.y+p[1],l.elevation+p[2]];
 if(g.kind==='segment')return [world(g.start),world(g.end)];
 if(o.category==='column'&&g.kind==='box'){
  const r=g.rotation*Math.PI/180,c=Math.cos(r),s=Math.sin(r),p=[g.x+g.width/2*c-g.depth/2*s,g.y+g.width/2*s+g.depth/2*c,g.z];
  return [world(p),world([p[0],p[1],p[2]+g.height])];
 }
 fail('Explicit segment or vertical box column required '+o.id);
}
/** Match the existing explicit analysis inventory to current native axes. This is
 * a diagnostic only: matching coordinates do not certify connectivity, material,
 * section properties, restraints, loads or structural design. No new ties inferred. */
export async function auditNativeFrameAxes(input,frame){
 const project=normalizeBuildingProject(input),projectSHA256=await hashJSON(project);
 if(frame.sourceModelHash!==projectSHA256||frame.sourceRevision!==project.revision)fail('Stale native frame axis audit');
 const hosts=new Map(project.bim.elements.map(o=>[o.id,o])),nodes=new Map(frame.nodes.map(n=>[n.id,n])),counts=new Map();
 for(const m of frame.members)counts.set(m.objectId,(counts.get(m.objectId)??0)+1);
 const result=frame.members.map(m=>{
  const o=hosts.get(m.objectId),row={objectId:m.objectId,memberId:m.id,levelId:o?.levelId??null,kind:'frame-member',status:'missing-native-frame-object',reason:null};
  if(!o||!['beam','column'].includes(o.category)||o.phase==='demolished'){row.reason='Live native beam or column required';return row;}
  if(counts.get(m.objectId)!==1){row.status='duplicate-native-frame-binding';row.reason='Multiple analytical members for one native host require explicit segmentation';return row;}
  let axis;
  try{axis=endpoints(o,project);}catch(e){row.status='invalid-native-frame-axis';row.reason=String(e.message);return row;}
  const a=nodes.get(m.from)?.position,b=nodes.get(m.to)?.position;
  if(![a,b,...axis].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||distance(a,b)<=EPS||distance(...axis)<=EPS){row.status='invalid-native-frame-axis';row.reason='Missing or degenerate analytical/native axis';return row;}
  const forward=Math.max(distance(a,axis[0]),distance(b,axis[1])),reverse=Math.max(distance(a,axis[1]),distance(b,axis[0]));
  row.axisErrorM=Math.min(forward,reverse);
  if(row.axisErrorM>EPS){row.status='analysis-native-axis-mismatch';row.reason='Declared analytical endpoints do not match the native axis';return row;}
  row.status='native-axis-matched';row.orientation=forward<=EPS?'forward':'reverse';return row;
 });
 return {projectSHA256,sourceRevision:project.revision,rows:result,physicalConnectionVerified:false,sectionPhysicalPropertiesVerified:false,engineeringApproved:false};
}
export async function prepareBimFrameModel(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','modelId','name','basis','memberAssignments','nodeConditions','materials','sections','loadCases','combinations','assumptions'],'BIM frame preparation');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(raw.expectedProjectSHA256!==projectSHA256)fail('Stale BIM frame preparation');
 const objects=listBimObjects(project),lookup=new Map(objects.map(o=>[o.id,o])),positions=new Map(),bindings=[],members=[];
 const assignments=rows(raw.memberAssignments,'explicit member assignments',400);
 unique(assignments.map(v=>id(v.id)),'member IDs');unique(assignments.map(v=>id(v.objectId)),'member object IDs');
 for(const v of assignments){
  plain(v,['id','objectId','from','to','orientation','connectionSource','materialId','sectionId','localY'],'member assignment');
  const o=lookup.get(v.objectId),source=text(v.connectionSource,'explicit endpoint topology source',4000);
  if(!o||o.source!=='bim'||o.phase==='demolished'||!['beam','column'].includes(o.category))fail('Live explicit BIM beam/column required '+v.objectId);
  const orientation=choice(v.orientation,['forward','reverse'],'explicit axis orientation'),axis=endpoints(o,project),nodeIds=[id(v.from),id(v.to)],p=orientation==='forward'?axis:axis.slice().reverse();
  for(let i=0;i<2;i++){
   const k=nodeIds[i],old=positions.get(k);
   if(old&&distance(old,p[i])>EPS){
    const error=new RangeError('Incompatible explicit shared endpoint '+k+' at '+o.id);
    error.nodeTopologyGaps=assignments.filter(a=>a.from===k||a.to===k).map(a=>({objectId:a.objectId,message:'Review declared shared endpoint '+k+'; conflicting geometry at '+o.id}));
    throw error;
   }
   if(!old)positions.set(k,p[i]);
  }
  const {orientation:ignored,connectionSource:ignoredSource,...member}=v;members.push(structuredClone(member));
  bindings.push({objectId:o.id,memberId:v.id,levelId:o.levelId,from:v.from,to:v.to,orientation,connectionSource:source,axisLengthM:distance(...p),geometry:structuredClone(o.geometry),physicalConnectionVerified:false});
 }
 const conditions=rows(raw.nodeConditions,'explicit node conditions',80);
 unique(conditions.map(v=>id(v.id)),'node condition IDs');
 const conditionIds=new Set(conditions.map(v=>v.id));
 const missing=[...positions.keys()].filter(k=>!conditionIds.has(k)),unexpected=conditions.filter(v=>!positions.has(v.id)).map(v=>v.id);
 // Collect independent missing member conditions and node sources before the solver.
 const memberConditionGaps=[],nodeConditionGaps=[...missing.flatMap(nodeId=>bindings.filter(b=>b.from===nodeId||b.to===nodeId).map(b=>({objectId:b.objectId,message:'Missing explicit node condition '+nodeId}))),...unexpected.map(nodeId=>({objectId:null,message:'Unexpected explicit node condition '+nodeId}))];
 const materials=new Map(rows(raw.materials,'frame materials',100).map(v=>[id(v.id),v])),sections=new Map(rows(raw.sections,'frame sections',400).map(v=>[id(v.id),v]));
 for(const v of assignments){
  const material=materials.get(id(v.materialId)),section=sections.get(id(v.sectionId));
  if(!material)memberConditionGaps.push({objectId:v.objectId,message:'Missing explicit material '+v.materialId});
  else if(material.density==null)memberConditionGaps.push({objectId:v.objectId,message:'Missing explicit material density '+v.materialId});
  if(!section)memberConditionGaps.push({objectId:v.objectId,message:'Missing explicit section '+v.sectionId});
 }
 for(const v of conditions){
  try{text(v.supportSource,'node restraint source',4000);}catch(e){
   const incident=bindings.filter(b=>b.from===v.id||b.to===v.id);
   for(const b of incident)nodeConditionGaps.push({objectId:b.objectId,message:'Invalid restraint source at node '+v.id});
  }
 }
 if(nodeConditionGaps.length||memberConditionGaps.length){
  const error=new RangeError('Exact explicit node condition and member material/section coverage required');
  error.nodeConditionGaps=nodeConditionGaps;error.memberConditionGaps=memberConditionGaps;throw error;
 }
 const conditionSources=[],nodes=conditions.map(v=>{
  plain(v,['id','restraints','prescribed','supportSource'],'node condition');
  const {supportSource,...condition}=v;conditionSources.push({nodeId:v.id,source:text(supportSource,'node restraint source',4000)});
  return {...structuredClone(condition),position:positions.get(v.id)};
 });
 const {results,issues,status}=await buildStructuralModelFromBim({project,modelId:raw.modelId,name:raw.name??raw.modelId,basis:raw.basis,toleranceM:EPS,nodes,memberAssignments:members,materials:raw.materials,sections:raw.sections,loadCases:raw.loadCases,combinations:raw.combinations??[],assumptions:raw.assumptions??[]});
 return {inputSHA256:await hashJSON(raw),projectSHA256,sourceRevision:project.revision,model:results.model,modelSHA256:results.model?await hashJSON(results.model):null,bindings,conditionSources,issues,status,coverage:results.coverage,components:results.components,completeFrameMapping:results.coverage.unassignedObjectIds.length===0&&results.model!==null,wholeBuildingVerified:false,physicalConnectionVerified:false,sectionPhysicalPropertiesVerified:false,engineeringApproved:false};
}
