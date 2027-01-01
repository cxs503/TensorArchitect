/** Fresh BIM hoop reference -> same-source straight bar and ideal ring candidate geometry. */
import {normalizeBuildingProject} from '../building-project.js';
import {buildBimRcHoopReference} from './rc-bim-hoop-reference.js';
import {replayBimEquipmentFrameFromFreshGravity} from './bim-equipment-frame-replay.js';
import {selectRcMultiSurfaceHoopsFromFreshReplay} from './rc-multi-surface-hoop-candidate.js';
import {matchReviewedCircularPatches} from './rc-reviewed-hoop-cage-package.js';
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {assembleReviewedClosedCage} from './rc-reviewed-coupled-cage.js';
import {renderScreenedCageReference} from './rc-reviewed-screened-cage-drawing.js';
import {checkJSON,plain,rows,id,unique,hashJSON,csv,sha256,utf8} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const axis=(s,axes)=>axes[s[1]==='y'?1:2].map(v=>s[0]==='+'?v:-v);
// Match the actual native solid, not just the elastic gross A/I of an analysis trial.
// The segment basis is the native BIM geometry convention; a vertical box uses its explicit rotation.
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=a=>a.map(v=>v/Math.hypot(...a));
export function physicalHostSection(project,objectId,section,x,y,from,to){
 const host=project.bim.elements.find(e=>e.id===objectId),level=project.levels.find(l=>l.id===host?.levelId),building=project.buildings.find(b=>b.id===level?.buildingId),g=host?.geometry;
 if(!host||!level||!building||!['beam','column'].includes(host.category)||host.phase==='demolished')fail('Live native BIM beam/column host required');
 let start,end,hx,hy,width,height;
 if(g?.kind==='segment'&&g.section==='rectangle'&&g.wallThickness===0&&!g.transverseBores?.length){
  start=g.start;end=g.end;width=g.width;height=g.height;const z=unit(sub(end,start));hx=unit(cross(Math.abs(z[2])>.99?[0,1,0]:[0,0,1],z));hy=cross(z,hx);
 }else if(host.category==='column'&&g?.kind==='box'){
  const r=g.rotation*Math.PI/180,c=Math.cos(r),s=Math.sin(r);hx=[c,s,0];hy=[-s,c,0];width=g.width;height=g.depth;
  start=[g.x+width/2*c-height/2*s,g.y+width/2*s+height/2*c,g.z];end=[start[0],start[1],start[2]+g.height];
 }else fail('Solid rectangular segment or vertical rectangular box column required; bored, hollow or other host sections unsupported');
 const origin=[building.x,building.y,level.elevation],world=p=>p.map((v,i)=>v+origin[i]),a=world(start),b=world(end),coincide=(p,q)=>Math.hypot(...sub(p,q))<=1e-8;
 if(!(coincide(a,from)&&coincide(b,to)||coincide(a,to)&&coincide(b,from)))fail('Analysis axis endpoints differ from the physical BIM host');
 const aligned=(u,v)=>Math.hypot(...cross(u,v))<=1e-8&&near(Math.abs(dot(u,v)),1);
 const direct=aligned(x,hx)&&aligned(y,hy),swapped=aligned(x,hy)&&aligned(y,hx);
 if(!direct&&!swapped)fail('RC section axes do not align with the physical BIM rectangle');
 const expectedWidth=1000*(direct?width:height),expectedDepth=1000*(direct?height:width);
 if(!near(section.widthMm,expectedWidth)||!near(section.depthMm,expectedDepth))fail('RC section dimensions differ from the physical BIM rectangle');
 return {geometryKind:g.kind,hostWidthMm:1000*width,hostDepthMm:1000*height,sectionWidthMm:expectedWidth,sectionDepthMm:expectedDepth,orientation:direct?'aligned':'swapped',hostXAxis:hx,hostYAxis:hy,analysisSectionX:x,analysisSectionY:y};
}
export async function buildBimRcCageReference(raw){
 const p=plain(structuredClone(checkJSON(raw)),['hoopRequest','hoopReference','expectedHoopSHA256','assignments'],'BIM cage reference');
 const fresh=await buildBimRcHoopReference(p.hoopRequest),r=fresh.report;
 if(fresh.reportSHA256!==p.expectedHoopSHA256||await hashJSON(fresh)!==await hashJSON(p.hoopReference))fail('Stale or changed hoop reference');
 const rr=p.hoopRequest.referenceRequest,project=normalizeBuildingProject(rr.project);
 return assembleBimCageReference({r,project,members:rr.members,assignments:p.assignments,frame:rr.combinationReport?.combinations?.results?.[0]?.request?.model?.frame,replay:p.hoopRequest.reference.report.replay,hoopMembers:p.hoopRequest.hoopMembers,hoopSHA256:fresh.reportSHA256});
}
/** Current genuine mounted-equipment gravity -> same-source review-only cage package.
 * Reuses the actual global combination, RC section witnesses and existing cage assembly. */
export async function buildBimEquipmentRcCageReference(gravity,raw){
 const p=plain(structuredClone(checkJSON(raw)),['frameInput','hoopMembers','assignments'],'equipment cage reference');
 const f=await replayBimEquipmentFrameFromFreshGravity(gravity,p.frameInput),replay=f.replay;
 const project=normalizeBuildingProject(gravity.combinationInput.cases[0].input.project);
 if(await hashJSON(project)!==replay.sourceModelSHA256)fail('Equipment cage project mismatch');
 const hoopMembers=rows(p.hoopMembers,'explicit hoop mappings',256);
 if(!replay.members.length&&hoopMembers.length)fail('No eligible equipment RC member');
 const hoops=replay.members.length?await selectRcMultiSurfaceHoopsFromFreshReplay({format:'tensorarchitect-rc-multi-surface-hoop-candidate',schemaVersion:1,replayRequest:f.replayRequest,expectedReplaySHA256:f.report.frameReplaySHA256,members:hoopMembers,coverageMode:'selected-members-only',invalidHoopPolicy:'isolate-explicit-hoop'},replay):null;
 const frame=f.replayRequest.combinationRequest.cases[0].request.model.frame;
 const coverage=frame.members.map(m=>{
  const h=hoops?.members.find(v=>v.memberId===m.id),blocked=replay.blockedMembers?.find(v=>v.memberId===m.id);
  return {memberId:m.id,objectId:m.objectId,levelId:project.bim.elements.find(v=>v.id===m.objectId)?.levelId??null,status:h?.status??blocked?.status??'missing-explicit-section-mapping',reason:h?.reason??blocked?.reason??(!h?'No current RC section mapping':h.status==='conditional-nominal-candidate'?null:'Conditional hoop screening not demonstrated')};
 });
 const context={gravityReportSHA256:f.report.gravityReportSHA256,frameReplaySHA256:f.report.frameReplaySHA256,combinationResultSHA256:f.report.combinationResultSHA256};
 const hoopSHA256=await hashJSON({context,hoops});
 const r={projectSHA256:replay.sourceModelSHA256,sourceRevision:replay.sourceRevision,status:'partial-hoop-reference',coverage,hoops};
 return assembleBimCageReference({r,project,members:f.replayRequest.members,assignments:p.assignments,frame,replay,hoopMembers,hoopSHA256,context,equipmentFiles:f.files});
}
async function assembleBimCageReference({r,project,members,assignments:rawAssignments,frame,replay,hoopMembers,hoopSHA256,context={},equipmentFiles={}}){
 const assignments=rows(rawAssignments,'cage assignments',256),files={};
 unique(assignments.map(a=>id(a.memberId)),'cage member IDs');
 const mapped=new Map();
 for(const a of assignments){
  plain(a,['memberId','objectId','sectionSHA256','bars','geometry','minimumLinkGapMm'],'cage assignment');
  const s=members.find(v=>v.memberId===a.memberId);
  if(!s||s.objectId!==a.objectId||await hashJSON(s.section)!==a.sectionSHA256)fail('Cage host/section mismatch');
  mapped.set(a.memberId,a);
 }
 let bytes=0;
 const add=(name,content)=>{bytes+=utf8.encode(content).length;if(bytes>64*1024*1024)fail('Cage package byte budget exceeded');files[name]=content;};
 const coverage=[];
 for(const [i,v] of r.coverage.entries()){
  const a=mapped.get(v.memberId),h=r.hoops?.members.find(m=>m.memberId===v.memberId),row={...v,hoopStatus:v.status,status:r.status==='upstream-blocked'?'upstream-blocked':!a?'missing-cage-assignment':h?.status!=='conditional-nominal-candidate'?'blocked-hoop':'pending',nominalCageMassKg:null,files:[]};
  coverage.push(row);if(row.status!=='pending')continue;
  const m=replay.members.find(m=>m.memberId===v.memberId),s=members.find(m=>m.memberId===v.memberId),hm=hoopMembers.find(m=>m.memberId===v.memberId),fm=frame.members.find(m=>m.id===v.memberId),axes=m.actions[0].localAxes;
  const x=axis(m.sectionAxes.x,axes),y=axis(m.sectionAxes.y,axes),geometry=plain(a.geometry,['sideCoverMm','startCoverMm','endCoverMm','minimumGapMm','densityKgM3','sides','geometrySource','densitySource','clearanceSource'],'bar geometry');
  const trial=h.screened.trials.find(t=>t.id===h.screened.selectedCandidateId),st=hm.stations;
  let g,c,hostSection;
  try{hostSection=physicalHostSection(project,v.objectId,s.section,x,y,frame.nodes.find(n=>n.id===fm.from).position,frame.nodes.find(n=>n.id===fm.to).position);}
  catch(e){row.status='blocked-bim-host-section';row.reason=String(e.message);continue;}
  try{
   const bars=matchReviewedCircularPatches(s.section,a.bars);
   g=createRcLongitudinalBarSolids({...geometry,hostId:v.objectId,originMm:frame.nodes.find(n=>n.id===fm.from).position.map(n=>1000*n),endMm:frame.nodes.find(n=>n.id===fm.to).position.map(n=>1000*n),sectionX:x,widthMm:s.section.widthMm,heightMm:s.section.depthMm,bars});
   if(!g.axes.y.every((n,j)=>near(n,y[j]))||!g.axes.z.every((n,j)=>near(n,axes[0][j])))fail('Section handedness mismatch');
   c=assembleReviewedClosedCage(g,{...hm.geometry,minimumBarGapMm:a.minimumLinkGapMm,clearanceSource:geometry.clearanceSource,stations:{endCoverUm:st.endCoverUm,minimumClearGapUm:st.minimumClearGapUm,firstCenterUm:st.firstCenterUm,lastCenterUm:st.lastCenterUm,spacingSource:st.source,zones:[{id:'full-span',startUm:st.firstCenterUm,endUm:st.lastCenterUm,maxPitchUm:trial.maximumPitchUm,source:trial.source}]}});
  }catch(e){row.status='blocked-geometry';row.reason=String(e.message);continue;}
  if(c.status!=='nominal-cage-geometry-candidate'){row.status=c.status;row.reason=c.reason;continue;}
  if(JSON.stringify(c.layout.stationsUm)!==JSON.stringify(h.rings.map(v=>v.stationUm))||!near(c.hoopMassKg,h.totalNominalMassKg))fail('Hoop stations or mass mismatch');
  const record={units:'mm',longitudinal:g,transverse:c,engineeringApproved:false,readyForConstruction:false};
  const binding={projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,hoopSHA256,...context,memberId:v.memberId,objectId:v.objectId,sectionSHA256:a.sectionSHA256,hostSection,actionSHA256:h.actionSHA256,assignmentSHA256:await hashJSON(a),geometrySHA256:await hashJSON(record)},digest=await hashJSON(binding),d=renderScreenedCageReference(g,c,'BINDING SHA256 '+digest);
  const schedule=csv([['id','kind','diameterMm','lengthMm','nominalMassKg','bindingSHA256'],...g.solids.map(b=>[b.id,'straight',b.diameterMm,b.lengthMm,b.massKg,digest]),...c.schedule.map(b=>[b.id,'ideal-ring',b.diameterMm,b.nominalLengthMm,b.nominalMassKg,digest])]);
  for(const [name,content] of [['geometry.json',JSON.stringify(record)+'\n'],['binding.json',JSON.stringify({binding,bindingSHA256:digest})+'\n'],['schedule.csv',schedule],['section.dxf',d.sectionDxf],['elevation.dxf',d.elevationDxf]]){const path='members/member-'+(i+1)+'/'+name;add(path,content);row.files.push(path);}
  Object.assign(row,{status:'nominal-cage-reference',nominalCageMassKg:g.totalMassKg+c.hoopMassKg,hostSection,bindingSHA256:digest});
 }
 const report={format:'tensorarchitect-bim-rc-cage-reference',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,hoopSHA256,...context,coverage,...(context.gravityReportSHA256?{coverageScope:'current analysis frame members only; walls, slabs, footings and unmapped BIM hosts excluded',reviewOnly:true,budgetAmount:null}:{}),status:r.status==='upstream-blocked'?'upstream-blocked':'partial-candidate-reference',engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,wholeBuildingVerified:false,quantityRelease:false,limitations:['Only equal-area patch mapped straight bars and ideal closed rings; no hooks, anchorage, capacity, seismic detailing, IFC receiving or construction approval. Physical solid rectangular host dimensions, axis endpoints and section orientation are checked; material/structural approval remains outside scope. Missing quantities remain null.']};
 for(const [name,content] of Object.entries(equipmentFiles))add(name,content);
 add('coverage.json',JSON.stringify(report,null,2)+'\n');
 add('coverage.csv',csv([['objectId','memberId','levelId','status','nominalCageMassKg','bindingSHA256','reason','hostSectionOrientation'],...coverage.map(v=>[v.objectId,v.memberId,v.levelId,v.status,v.nominalCageMassKg,v.bindingSHA256??'',v.reason??'',v.hostSection?.orientation??''])]));
 const manifest={reportSHA256:await hashJSON(report),files:await Promise.all(Object.entries(files).map(async([name,content])=>({name,sha256:await sha256(content),bytes:utf8.encode(content).length}))),quantityRelease:false};
 return {report,manifest,manifestSHA256:await hashJSON(manifest),files};
}

/** Reopen a saved nominal cage against current explicit BIM/RC/hoop inputs.
 * The external manifest pin is mandatory; replay does not adopt geometry or release quantities. */
export async function verifyBimRcCageReference(raw,pkg,expectedManifestSHA256){
 const saved=plain(structuredClone(checkJSON(pkg,{maxBytes:160*1024*1024})),['report','manifest','manifestSHA256','files'],'BIM cage package');
 if(saved.manifestSHA256!==expectedManifestSHA256||await hashJSON(saved.manifest)!==expectedManifestSHA256||await hashJSON(saved.report)!==saved.manifest.reportSHA256)fail('Stale or changed cage manifest');
 const fresh=await buildBimRcCageReference(raw);
 if(fresh.manifestSHA256!==expectedManifestSHA256)fail('Stale or changed cage replay');
 const names=Object.keys(fresh.files).sort();
 if(!saved.files||typeof saved.files!=='object'||Array.isArray(saved.files)||Object.keys(saved.files).length!==names.length||names.some(n=>!Object.hasOwn(saved.files,n)||saved.files[n]!==fresh.files[n]))fail('Cage reference file mismatch');
 return {projectSHA256:fresh.report.projectSHA256,sourceRevision:fresh.report.sourceRevision,hoopSHA256:fresh.report.hoopSHA256,manifestSHA256:fresh.manifestSHA256,status:fresh.report.status,fileCount:names.length,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

/** Receiving gate for the current equipment-derived reference, never a physical adoption. */
export async function verifyBimEquipmentRcCageReference(gravity,raw,pkg,expectedManifestSHA256){
 const saved=plain(structuredClone(checkJSON(pkg,{maxBytes:160*1024*1024})),['report','manifest','manifestSHA256','files'],'equipment cage package');
 if(saved.manifestSHA256!==expectedManifestSHA256||await hashJSON(saved.manifest)!==expectedManifestSHA256||await hashJSON(saved.report)!==saved.manifest.reportSHA256)fail('Stale or changed equipment cage manifest');
 const fresh=await buildBimEquipmentRcCageReference(gravity,raw);
 if(fresh.manifestSHA256!==expectedManifestSHA256)fail('Stale or changed equipment cage replay');
 const names=Object.keys(fresh.files);
 if(!saved.files||typeof saved.files!=='object'||Array.isArray(saved.files)||Object.keys(saved.files).length!==names.length||names.some(n=>!Object.hasOwn(saved.files,n)||saved.files[n]!==fresh.files[n]))fail('Equipment cage reference file mismatch');
 return {manifestSHA256:fresh.manifestSHA256,gravityReportSHA256:fresh.report.gravityReportSHA256,sourceRevision:fresh.report.sourceRevision,sourceModelSHA256:fresh.report.projectSHA256,fileCount:names.length,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}
