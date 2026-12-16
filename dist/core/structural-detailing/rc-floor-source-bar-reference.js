/** One source-BIM straight-bar reference from every reviewed analysis child.
 * Reuse the existing bounded uniaxial replay and drawing kernels. Never a cage,
 * full member verification, coupled-surface analysis or construction approval. */
import {runReviewedFloorFrame} from '../structural/floor-frame-handoff.js';
import {checkRcFrameMember} from './rc-frame-member-check.js';
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {renderStraightBarCandidateDrawings} from './rc-reviewed-coupled-candidate-drawing.js';
import {checkJSON,plain,id,text,choice,finite,rows,unique,hashJSON,sha256,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<=1e-8*Math.max(Math.abs(a),Math.abs(b),1e-12);
const neg=a=>a.map(v=>-v);
export async function buildReviewedFloorSourceBarReference(workspace,review,engineering,assignment){
 const r=await runReviewedFloorFrame(workspace,review,engineering);
 return buildFromReviewedFrame(r,assignment);
}
async function buildFromReviewedFrame(r,assignment){
 checkJSON(assignment);
 const a=plain(assignment,['memberId','objectId','sectionId','expectedProjectSHA256','expectedCalculationSHA256','compressionTop','basis','section','bars','geometry'],'source bar assignment');
 const memberId=id(a.memberId),objectId=id(a.objectId),sectionId=id(a.sectionId),top=choice(a.compressionTop,['+z','-z','+y','-y'],'compression top'),basis=text(a.basis,'explicit section mapping basis',4000);
 const s=plain(a.section,['widthMm','depthMm','source','concrete','steel'],'trial section without layer overrides');
 const b=finite(s.widthMm,'width mm',50,10000),h=finite(s.depthMm,'depth mm',50,10000);
 const g=plain(a.geometry,['sideCoverMm','startCoverMm','endCoverMm','minimumGapMm','densityKgM3','sides','geometrySource','densitySource','clearanceSource'],'explicit bar geometry conditions');
 const bars=rows(a.bars,'explicit circular bars',128).map(v=>{
  plain(v,['id','xMm','depthMm','diameterMm'],'bar');
  return {id:id(v.id),xMm:finite(v.xMm,'bar x',-b/2,b/2),depthMm:finite(v.depthMm,'bar depth',0,h),diameterMm:finite(v.diameterMm,'bar diameter',1,100)};
 });
 unique(bars.map(v=>v.id),'bar ids');if(!bars.length)fail('No circular bars');
 if(!r.stageCalculated||!r.sourceStationDemands)fail('Fresh reviewed frame calculation required');
 const calculatedHash=await hashJSON(r.calculation);
 if(r.projectSHA256!==a.expectedProjectSHA256||calculatedHash!==a.expectedCalculationSHA256||r.model.sourceModelHash!==r.projectSHA256)fail('Stale source bar assignment binding');
 const source=r.sourceStationDemands.objects.find(o=>o.sourceMemberId===memberId),m=r.audit.members.find(v=>v.id===memberId);
 if(!source||!m||source.objectId!==objectId||m.objectId!==objectId)fail('Source member/object identity mismatch');
 const expected={A:b*h/1e6,Iy:(top.endsWith('z')?b*h**3:h*b**3)/12e12,Iz:(top.endsWith('z')?h*b**3:b*h**3)/12e12};
 const analysisSection=r.model.sections.find(v=>v.id===sectionId);
 if(!analysisSection||Object.keys(expected).some(k=>!near(analysisSection[k],expected[k])))fail('Trial section differs from analysis A/I');
 // Equal-area rectangular bands used by the existing bounded sectional kernel.
 const groups=new Map();
 for(const v of bars){
  const p=groups.get(v.depthMm)??{centerMm:v.depthMm,thicknessMm:v.diameterMm,areaMm2:0};
  if(p.thicknessMm!==v.diameterMm)fail('Mixed bar diameters in equivalent depth band');
  p.areaMm2+=Math.PI*v.diameterMm**2/4;groups.set(v.depthMm,p);
 }
 const section={...s,layers:[...groups.values()].sort((a,b)=>a.centerMm-b.centerMm).map((p,i)=>({id:'band-'+i,...p,source:basis}))};
 const combinationCases=r.calculation.combinations;
 if(!combinationCases.length)fail('Explicit load combinations required');
 const from=r.audit.nodes.find(v=>v.id===m.from),to=r.audit.nodes.find(v=>v.id===m.to);
 const originMm=from.position.map(x=>x*1000),endMm=to.position.map(x=>x*1000),delta=endMm.map((v,i)=>v-originMm[i]),length=Math.hypot(...delta);
 const children=[];let localAxes=null;
 for(const child of source.segments){
  const cm=r.model.members.find(v=>v.id===child.memberId);
  if(!cm||cm.objectId!==objectId||cm.sectionId!==sectionId)fail('Analysis child section or identity mismatch');
  for(const c of combinationCases){
   const axes=c.members.find(v=>v.id===cm.id).localAxes;
   if(!localAxes)localAxes=axes;
   if(axes.some((v,i)=>v.some((x,j)=>Math.abs(x-localAxes[i][j])>1e-9))||axes[0].some((x,i)=>Math.abs(x-delta[i]/length)>1e-9))fail('Analysis child axes differ from source');
  }
  const row={memberId:cm.id,startStationM:child.startStationM,endStationM:child.endStationM,status:null,check:null};children.push(row);
  try{
   row.check=await checkRcFrameMember({format:'tensorarchitect-rc-frame-member-check',schemaVersion:1,frameModel:r.model,samplesPerMember:12,expectedSourceModelSHA256:r.projectSHA256,expectedSourceRevision:r.sourceRevision,expectedCalculationSHA256:calculatedHash,memberId:cm.id,objectId,sectionId,selection:'combinations',compressionTop:top,basis,section});
   row.status=row.check.status;
   row.sourceActions=row.check.actions.map(v=>({...v,sourceStationM:child.startStationM+v.xM}));
  }catch(e){
   if(!/^(Variable axial force requires|Biaxial bending outside)/.test(String(e?.message)))throw e;
   row.status='blocked-unsupported-actions';row.reason=e.message;
  }
 }
 const common={format:'tensorarchitect-reviewed-floor-source-bar-reference',schemaVersion:1,memberId,objectId,sectionId,sourceRevision:r.sourceRevision,projectSHA256:r.projectSHA256,sourceCalculationSHA256:calculatedHash,assignmentSHA256:await hashJSON(a),children,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Restricted frame stage; constant axial force and single-axis bending per child only. Explicit trial rectangular A/I and material mapping, not approved BIM section or material.','Straight bar candidate on the original source axis; no shear/torsion, links, anchorage, splice, stability, seismic, surface coupling, IFC or construction approval.']};
 if(children.some(v=>v.status!=='partial-uniaxial-check'))return {...common,status:'blocked-source-candidate',geometry:null,schedule:[],files:[]};
 const [,ay,az]=localAxes;
 const sectionX=top==='+z'?ay:top==='-z'?neg(ay):top==='+y'?neg(az):az;
 const geometry=createRcLongitudinalBarSolids({...g,hostId:objectId,originMm,endMm,sectionX,widthMm:b,heightMm:h,bars:bars.map(v=>({id:v.id,xMm:v.xMm,yMm:h/2-v.depthMm,diameterMm:v.diameterMm}))});
 const expectedY=top==='+z'?az:top==='-z'?neg(az):top==='+y'?ay:neg(ay);
 if(geometry.axes.y.some((v,i)=>Math.abs(v-expectedY[i])>1e-9))fail('Bar section axes differ from analysis');
 const schedule=geometry.solids.map(v=>({barId:v.id,memberId,objectId,diameterMm:v.diameterMm,lengthMm:v.lengthMm,nominalMassKg:v.massKg}));
 const binding={memberId,objectId,sectionId,sourceRevision:r.sourceRevision,projectSHA256:r.projectSHA256,sourceCalculationSHA256:calculatedHash,assignmentSHA256:common.assignmentSHA256,childChecksSHA256:await hashJSON(children),geometrySHA256:await hashJSON(geometry),scheduleSHA256:await hashJSON(schedule)};
 const bindingSHA256=await hashJSON(binding),drawings=renderStraightBarCandidateDrawings(geometry,'BINDING SHA256 '+bindingSHA256);
 const table=csv([['barId','memberId','objectId','diameterMm','lengthMm','nominalMassKg','bindingSHA256'],...schedule.map(v=>[v.barId,v.memberId,v.objectId,v.diameterMm,v.lengthMm,v.nominalMassKg,bindingSHA256])]);
 const data=[['section.dxf',drawings.sectionDxf],['straight-cut-lengths.dxf',drawings.cutLengthsDxf],['bar-schedule.csv',table],['calculation.json',JSON.stringify({...common,binding,bindingSHA256},null,2)+'\n']];
 const files=await Promise.all(data.map(async([name,content])=>({name,content,sha256:await sha256(content)})));
 return {...common,status:'editable-source-straight-bar-reference',binding,bindingSHA256,geometry,schedule,files};
}

/** Reference batch over every reviewed source member, never over split child IDs. */
export async function buildReviewedFloorSourceBarBatch(workspace,review,engineering,assignments){
 checkJSON(assignments);
 const input=rows(assignments,'source bar assignments',128);
 const r=await runReviewedFloorFrame(workspace,review,engineering);
 if(!r.stageCalculated||!r.sourceStationDemands)fail('Fresh reviewed frame calculation required');
 const calculatedHash=await hashJSON(r.calculation),sources=r.sourceStationDemands.objects;
 const sourceIds=unique(sources.map(v=>v.sourceMemberId),'source member IDs');
 const objectIds=unique(sources.map(v=>v.objectId),'source object IDs');
 const byMember=new Map();
 for(const a of input){
  const memberId=id(a?.memberId),objectId=id(a?.objectId);
  if(byMember.has(memberId))fail('Duplicate source bar assignment '+memberId);
  const source=sources.find(v=>v.sourceMemberId===memberId);
  if(!source||source.objectId!==objectId)fail('Unknown or mismatched source bar assignment '+memberId);
  if(a.expectedProjectSHA256!==r.projectSHA256||a.expectedCalculationSHA256!==calculatedHash)fail('Stale source bar assignment binding');
  byMember.set(memberId,a);
 }
 const members=[],schedule=[],files=[];
 for(const [i,source] of sources.entries()){
  const memberId=sourceIds[i],objectId=objectIds[i],a=byMember.get(memberId);
  const row={memberId,objectId,childIds:source.segments.map(v=>v.memberId),status:'missing-source-assignment',candidate:null,fileRefs:[]};
  members.push(row);
  if(!a)continue;
  const {files:artifacts,...candidate}=await buildFromReviewedFrame(r,a);
  row.status=candidate.status;row.candidate=candidate;
  if(candidate.status!=='editable-source-straight-bar-reference')continue;
  const prefix='member-'+String(i+1).padStart(4,'0')+'/';
  for(const f of artifacts){const artifact={...f,name:prefix+f.name};files.push(artifact);row.fileRefs.push({name:artifact.name,sha256:artifact.sha256});}
  schedule.push(...candidate.schedule.map(v=>({...v,bindingSHA256:candidate.bindingSHA256})));
 }
 const coverage=members.map(({memberId,objectId,childIds,status,candidate,fileRefs})=>({memberId,objectId,childIds,status,assignmentSHA256:candidate?.assignmentSHA256??null,bindingSHA256:candidate?.bindingSHA256??null,childChecks:candidate?.children.map(v=>({memberId:v.memberId,status:v.status,reason:v.reason??null}))??[],fileRefs}));
 const counts={sourceMembers:members.length,assigned:input.length,editable:members.filter(v=>v.status==='editable-source-straight-bar-reference').length,blocked:members.filter(v=>v.status==='blocked-source-candidate').length,missing:members.filter(v=>v.status==='missing-source-assignment').length};
 const totalNominalMassKg=schedule.reduce((sum,v)=>sum+v.nominalMassKg,0);
 const binding={sourceRevision:r.sourceRevision,projectSHA256:r.projectSHA256,sourceCalculationSHA256:calculatedHash,coverageSHA256:await hashJSON(coverage),scheduleSHA256:await hashJSON(schedule)};
 const bindingSHA256=await hashJSON(binding);
 const common={format:'tensorarchitect-reviewed-floor-source-bar-batch',schemaVersion:1,status:counts.editable===counts.sourceMembers&&counts.sourceMembers>0?'all-source-straight-bar-references':'partial-source-straight-bar-references',counts,totalNominalMassKg,binding,bindingSHA256,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Reference quantities only; missing or blocked members excluded. Not a complete steel schedule or structural design.','Per-child bounded uniaxial reference only; no shear/torsion, links, anchorage, splice, stability, seismic, surface coupling or IFC.']};
 const outputs=[['coverage.json',JSON.stringify({...common,coverage},null,2)+'\n'],['reference-bar-schedule.csv',csv([['objectId','memberId','barId','diameterMm','lengthMm','nominalMassKg','bindingSHA256'],...schedule.map(v=>[v.objectId,v.memberId,v.barId,v.diameterMm,v.lengthMm,v.nominalMassKg,v.bindingSHA256])])]];
 for(const [name,content] of outputs)files.push({name,content,sha256:await sha256(content)});
 return {...common,members,schedule,files};
}
