/** WP-011: current BIM-bound, whole-building sampled reinforcement preview.
 * Explicit solid rectangular hosts only. Never adopts bars or releases quantities. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {inspectRectangularPlateObject} from '../structural/bim-rectangular-plate.js';
import {authoringWallFrame,authoringWallDimensions} from '../bim-authoring.js';
import {buildMultiSurfaceDesignReference} from './multi-surface-design-reference.js';
import {checkJSON,plain,rows,id,text,unique,hashJSON,finite} from '../production-data.js';
const fail=m=>{throw new RangeError(m);},tol=1e-8;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tol;
const vec=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((x,i)=>near(x,b[i]));
const prop=(name,value,type='text',unit='')=>({set:'TA_Reinforcement',name,value,type,unit});
function hostGeometry(project,host,kind,c){
 if(!host||host.category!==kind||host.phase==='demolished'||host.locked)fail('Missing, locked or unsupported native host');
 const level=project.levels.find(l=>l.id===host.levelId),building=project.buildings.find(b=>b.id===level?.buildingId);
 if(!level||!building||level.locked||building.locked)fail('Locked or missing level/building');
 let geometry;
 if(kind==='slab'){
  const {g,corner,u,v,a,b,t,z}=inspectRectangularPlateObject(project,host),axial=w=>near(Math.abs(w[0]),1)&&near(w[1],0)||near(Math.abs(w[1]),1)&&near(w[0],0);
  if(!axial(u)||!axial(v))fail('Axis-aligned rectangular slab required');
  const corners=[[0,0],[a,0],[a,b],[0,b]].map(([i,j])=>[building.x+corner[0]+i*u[0]+j*v[0],building.y+corner[1]+i*u[1]+j*v[1]]),xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
  const bounds={x0:Math.min(...xs),x1:Math.max(...xs),y0:Math.min(...ys),y1:Math.max(...ys),mid:level.elevation+z+t/2,t};
  if(!Object.keys(bounds).every(k=>near(bounds[k],c.geometryMm[k]/1000)))fail('Native slab dimensions or midplane differ from analysis');
  geometry={g,bounds};
 }else{
  const a=project.bim.authoring,w=a?.walls.find(v=>v.id===host.id);
  if(!w||host.source!=='authoring'||a.openings.some(o=>o.wallId===host.id))fail('Only authored solid wall without openings supported');
  const f=authoringWallFrame(w,a),d=authoringWallDimensions(w,project),axis=near(Math.abs(f.ux),1)&&near(f.uy,0)?'+X':near(Math.abs(f.uy),1)&&near(f.ux,0)?'+Y':null;
  if(!axis||d.layers.length||host.materialLayers?.length)fail('Axis-aligned homogeneous wall required');
  const start=axis==='+X'?(f.a[0]<=f.b[0]?f.a:f.b):(f.a[1]<=f.b[1]?f.a:f.b),origin=[building.x+start[0],building.y+start[1],level.elevation],U=axis==='+X'?[1,0,0]:[0,1,0];
  if(!vec(c.geometry.originMm.map(x=>x/1000),origin)||!vec(c.geometry.axes.U,U)||!near(c.geometry.lengthMm/1000,f.length)||!near(c.geometry.heightMm/1000,d.height)||!near(c.geometry.thicknessMm/1000,d.thickness)||!near(host.quantities.netVolume,f.length*d.height*d.thickness))fail('Native wall dimensions, midplane or axis differ from analysis');
  geometry={w,f,d,origin};
 }
 return {level,building,geometry};
}
export async function prepareMultiSurfaceNativeBars(raw){
 return (await prepareMultiSurfaceNativeBarsWithFreshCombination(raw)).preview;
}
// The combined preview may forward this same-process solver receipt to another reviewer.
// The serialized preview contract remains unchanged.
export async function prepareMultiSurfaceNativeBarsWithFreshCombination(raw){
 checkJSON(raw);raw=plain(structuredClone(raw),['project','expectedProjectSHA256','designRequest','hostSelections'],'multi-surface native bars');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project),projectKey=buildingProjectKey(project);
 if(project.schemaVersion!==2||projectSHA256!==raw.expectedProjectSHA256)fail('Stale current project');
 const design=await buildMultiSurfaceDesignReference(raw.designRequest);
 if(design.sourceModelSHA256!==projectSHA256||design.sourceRevision!==project.revision)fail('Analysis source is not current BIM');
 const designSHA256=await hashJSON(design),selections=rows(raw.hostSelections,'host selections',128);
 if(!selections.length)fail('Explicit host selection required');
 unique(selections.map(s=>id(s.objectId)),'selected host IDs');
 const objects=listBimObjects(project),used=new Set(objects.map(o=>o.id)),reviews=[],elements=[];
 for(const s of selections){
  plain(s,['objectId','kind','materialId','source'],'host selection');
  if(!['slab','wall'].includes(s.kind))fail('Unsupported host kind');
  const host=objects.find(o=>o.id===s.objectId),rec=(s.kind==='slab'?design.slabCandidates:design.wallCandidates)?.find(v=>v.objectId===s.objectId),c=rec?.candidate;
  const base={objectId:s.objectId,kind:s.kind,scheduleSHA256:rec?.scheduleSHA256??null};
  if(!c?.bars?.length){reviews.push({...base,status:rec?.status??'missing-explicit-candidate',quantity:null,elementIds:[]});continue;}
  try{
   const source=text(s.source,'explicit geometry and material source',4000),material=project.bim.materials.find(m=>m.id===id(s.materialId)),rho=c.design.densityKgM3;
   if(!material||material.density!==rho)fail('Missing material or density differs from candidate');
   if(project.bim.elements.some(e=>e.category==='rebar'&&e.properties.some(p=>p.set==='TA_Reinforcement'&&p.name==='HostId'&&p.value===s.objectId)))fail('Existing hosted bars require reconciliation');
   const {level,building,geometry}=hostGeometry(project,host,s.kind,c),hostSHA256=await hashJSON({geometry,level,building,hostId:host.id}),origin=[building.x,building.y,level.elevation],local=p=>p.map((x,i)=>x/1000-origin[i]),ids=new Set(),axes=new Set(),draft=[];
   let lengthM=0,volumeM3=0,massKg=0;
   for(const b of c.bars){
    const barId=id(b.id),d=finite(b.diameterMm,'diameter mm',1,100)/1000,start=local(b.startMm),end=local(b.endMm),L=Math.hypot(...end.map((x,i)=>x-start[i])),volume=Math.PI*d*d/4*L,mass=volume*rho;
    const key=JSON.stringify([start,end].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
    if(b.objectId!==s.objectId||used.has(barId)||ids.has(barId)||axes.has(key)||!near(L,b.lengthMm/1000)||!near(mass,b.massKg)||L<=0)fail('Duplicate or inconsistent native bar');
    // Independently contain the circular cylinder, not just its centreline, in the matched solid rectangle.
    const unit=end.map((x,i)=>(x-start[i])/L);
    if(unit.some((u,i)=>{const radial=d/2*Math.sqrt(Math.max(0,1-u*u));return Math.min(start[i],end[i])+origin[i]-radial<host.bounds.min[i]-tol||Math.max(start[i],end[i])+origin[i]+radial>host.bounds.max[i]+tol;}))fail('Circular bar extends outside native solid');
    const layer=s.kind==='slab'?b.layer:((b.face===1||b.face===-1)&&['U','V'].includes(b.direction)?`${b.face===1?'plus':'minus'}-${b.direction}`:null);
    if(!(s.kind==='slab'?['topX','topY','bottomX','bottomY']:['plus-U','plus-V','minus-U','minus-V']).includes(layer))fail('Invalid bar layer');
    ids.add(barId);axes.add(key);lengthM+=L;volumeM3+=volume;massKg+=mass;
    draft.push({id:barId,name:barId,category:'rebar',levelId:level.id,typeId:null,materialId:material.id,systemId:null,phase:'new',locked:false,description:'Review-only sampled reinforcement; no adoption or construction approval.',classification:null,properties:[prop('HostId',s.objectId),prop('SourceProjectSHA256',projectSHA256),prop('SourceRevision',project.revision,'number'),prop('HostSHA256',hostSHA256),prop('DesignSHA256',designSHA256),prop('ScheduleSHA256',rec.scheduleSHA256),prop('LayoutSource',source),prop('Layer',layer),prop('Status','candidate-only'),prop('EngineeringApproved',false,'boolean'),prop('QuantityEligible',false,'boolean'),prop('CompleteMemberDetailing',false,'boolean'),prop('NominalDiameter',d,'number','m'),prop('BarLength',L,'number','m')],geometry:{kind:'segment',section:'circle',wallThickness:0,diameter:d,start,end}});
   }
   const q=s.kind==='slab'?c.quantity:c.quantities;
   if(!q||q.count!==ids.size||!near(lengthM,(s.kind==='slab'?q.lengthMm:q.totalLengthMm)/1000)||!near(massKg,s.kind==='slab'?q.massKg:q.nominalMassKg))fail('Candidate quantity mismatch');
   // Confirm actual geometry and ID limits through the native project schema before accepting this host.
   const preview=structuredClone(project);preview.bim.elements.push(...elements,...draft);const normalized=normalizeBuildingProject(preview),normalizedBars=normalized.bim.elements.filter(e=>ids.has(e.id));
   if(normalizedBars.length!==draft.length)fail('Native candidate coverage mismatch');
   for(const k of ids)used.add(k);elements.push(...normalizedBars);reviews.push({...base,status:'native-review-candidates-prepared',hostSHA256,elementIds:[...ids],quantity:{count:ids.size,lengthM,volumeM3,massKg,nominal:true,quantityEligible:false}});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;reviews.push({...base,status:'requires-correction',reason:e.message,quantity:null,elementIds:[]});}
 }
 // Account for every active native wall/slab, including hosts outside the requested preview.
 // The action rows remain sampled analysis evidence, not verification of native geometry.
 const surfaceCoverage=objects.filter(o=>['wall','slab'].includes(o.category)&&o.phase!=='demolished').map(o=>{
  const review=reviews.find(r=>r.objectId===o.id),kind=o.category,type=kind==='slab'?'plate':'wall';
  const cases=design.caseReviews.map(c=>{const matches=c.surfaceRows.filter(r=>r.objectId===o.id&&r.type===type);return {caseId:c.caseId,caseModelSHA256:c.caseModelSHA256,surfaceId:matches.length===1?matches[0].surfaceId:null,elementCount:matches.length===1?matches[0].elementCount:null,status:matches.length===1?matches[0].actionStatus:matches.length?'ambiguous-analysis-object':'missing-analysis-object'};});
  return {objectId:o.id,kind,levelId:o.levelId,selectionStatus:!review?'not-selected':review.kind===kind?'selected':'wrong-kind',status:!review?'missing-explicit-host-selection':review.kind!==kind?'requires-correction':review.status,reason:!review?'No explicit host selection':review.kind!==kind?'Host selection kind mismatch':review.reason??(review.status==='native-review-candidates-prepared'?null:review.status),barCount:review?.kind===kind?review.elementIds.length:0,cases};
 });
 // Retain actual simultaneous frame end actions from the same solved reference;
 // no extra solve and no promotion of section-equilibrium witnesses to design.
 const frameCaseReviews=design.stability.combinationResult.results.map(c=>{
  const review=design.caseReviews.find(v=>v.caseId===c.id);
  if(!review||review.caseModelSHA256!==c.result.modelSHA256)fail('Frame action case binding mismatch');
  const members=c.result.frameMembers.map(m=>{
   const matches=review.memberRows.filter(v=>v.memberId===m.id&&v.objectId===m.objectId);
   if(matches.length!==1||!Array.isArray(m.localEndForces)||m.localEndForces.length!==12||!m.localEndForces.every(Number.isFinite))fail('Frame action member binding mismatch');
   const member=design.rc?.members.find(v=>v.memberId===m.id),actions=member?.actions.filter(v=>v.caseId===c.id)??[];
   if(actions.length!==matches[0].actionCount||actions.some(v=>v.caseModelSHA256!==c.result.modelSHA256)||member&&member.objectId!==m.objectId)fail('Frame section witness binding mismatch');
   const sectionEvidence=member?{sectionSHA256:member.sectionSHA256,sectionStations:actions.map(v=>({station:v.station,xM:v.xM,converged:v.sectionalCheck.converged,maxScaledResidual:v.sectionalCheck.maxScaledResidual}))}:matches[0].reason?{sectionReason:matches[0].reason}:{};
   return {memberId:m.id,objectId:m.objectId,from:m.from,to:m.to,localAxes:m.localAxes,localEndForces:m.localEndForces,actionStatus:'static-end-actions-recovered',sectionStatus:matches[0].status,sectionActionCount:matches[0].actionCount,...sectionEvidence};
  });
  return {caseId:c.id,caseModelSHA256:c.result.modelSHA256,members};
 });
 const out={format:'tensorarchitect-multi-surface-native-bars',schemaVersion:1,projectKey,projectSHA256,sourceRevision:project.revision,designSHA256,combinationSHA256:design.combinationSHA256,reviews,surfaceCoverage,frameCaseReviews,...(design.rc?{frameSectionReference:design.rc}:{}),elements,elementsSHA256:await hashJSON(elements),quantityRelease:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,physicalBIMWriteback:false,wholeBuildingBIMVerified:false,crossBarCollisionChecked:false,limitations:['Only selected, explicit solid rectangular slab and authored wall geometry is checked; supplied analysis model is not authenticated for other objects. Nominal straight sampled bars, not full resistance, cover/anchorage, collision or fabrication design. Returned review-only objects require independent adoption, never automatic writeback.']};checkJSON(out);return {preview:out,combination:design.stability.combinationResult};
}
