/** Fresh BIM hoop reference -> same-source straight bar and ideal ring candidate geometry. */
import {buildBimRcHoopReference} from './rc-bim-hoop-reference.js';
import {matchReviewedCircularPatches} from './rc-reviewed-hoop-cage-package.js';
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {assembleReviewedClosedCage} from './rc-reviewed-coupled-cage.js';
import {renderScreenedCageReference} from './rc-reviewed-screened-cage-drawing.js';
import {checkJSON,plain,rows,id,unique,hashJSON,csv,sha256,utf8} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const axis=(s,axes)=>axes[s[1]==='y'?1:2].map(v=>s[0]==='+'?v:-v);
export async function buildBimRcCageReference(raw){
 const p=plain(structuredClone(checkJSON(raw)),['hoopRequest','hoopReference','expectedHoopSHA256','assignments'],'BIM cage reference');
 const fresh=await buildBimRcHoopReference(p.hoopRequest),r=fresh.report;
 if(fresh.reportSHA256!==p.expectedHoopSHA256||await hashJSON(fresh)!==await hashJSON(p.hoopReference))fail('Stale or changed hoop reference');
 const rr=p.hoopRequest.referenceRequest,assignments=rows(p.assignments,'cage assignments',256),files={};
 unique(assignments.map(a=>id(a.memberId)),'cage member IDs');
 const mapped=new Map();
 for(const a of assignments){
  plain(a,['memberId','objectId','sectionSHA256','bars','geometry','minimumLinkGapMm'],'cage assignment');
  const s=rr.members.find(v=>v.memberId===a.memberId);
  if(!s||s.objectId!==a.objectId||await hashJSON(s.section)!==a.sectionSHA256)fail('Cage host/section mismatch');
  mapped.set(a.memberId,a);
 }
 let bytes=0;
 const add=(name,content)=>{bytes+=utf8.encode(content).length;if(bytes>64*1024*1024)fail('Cage package byte budget exceeded');files[name]=content;};
 const coverage=[];
 for(const [i,v] of r.coverage.entries()){
  const a=mapped.get(v.memberId),h=r.hoops?.members.find(m=>m.memberId===v.memberId),row={...v,hoopStatus:v.status,status:r.status==='upstream-blocked'?'upstream-blocked':!a?'missing-cage-assignment':h?.status!=='conditional-nominal-candidate'?'blocked-hoop':'pending',nominalCageMassKg:null,files:[]};
  coverage.push(row);if(row.status!=='pending')continue;
  const m=p.hoopRequest.reference.report.replay.members.find(m=>m.memberId===v.memberId),s=rr.members.find(m=>m.memberId===v.memberId),hm=p.hoopRequest.hoopMembers.find(m=>m.memberId===v.memberId),frame=rr.combinationReport.combinations.results[0].request.model.frame,fm=frame.members.find(m=>m.id===v.memberId),axes=m.actions[0].localAxes;
  const x=axis(m.sectionAxes.x,axes),y=axis(m.sectionAxes.y,axes),geometry=plain(a.geometry,['sideCoverMm','startCoverMm','endCoverMm','minimumGapMm','densityKgM3','sides','geometrySource','densitySource','clearanceSource'],'bar geometry');
  const trial=h.screened.trials.find(t=>t.id===h.screened.selectedCandidateId),st=hm.stations;
  let g,c;
  try{
   const bars=matchReviewedCircularPatches(s.section,a.bars);
   g=createRcLongitudinalBarSolids({...geometry,hostId:v.objectId,originMm:frame.nodes.find(n=>n.id===fm.from).position.map(n=>1000*n),endMm:frame.nodes.find(n=>n.id===fm.to).position.map(n=>1000*n),sectionX:x,widthMm:s.section.widthMm,heightMm:s.section.depthMm,bars});
   if(!g.axes.y.every((n,j)=>near(n,y[j]))||!g.axes.z.every((n,j)=>near(n,axes[0][j])))fail('Section handedness mismatch');
   c=assembleReviewedClosedCage(g,{...hm.geometry,minimumBarGapMm:a.minimumLinkGapMm,clearanceSource:geometry.clearanceSource,stations:{endCoverUm:st.endCoverUm,minimumClearGapUm:st.minimumClearGapUm,firstCenterUm:st.firstCenterUm,lastCenterUm:st.lastCenterUm,spacingSource:st.source,zones:[{id:'full-span',startUm:st.firstCenterUm,endUm:st.lastCenterUm,maxPitchUm:trial.maximumPitchUm,source:trial.source}]}});
  }catch(e){row.status='blocked-geometry';row.reason=String(e.message);continue;}
  if(c.status!=='nominal-cage-geometry-candidate'){row.status=c.status;row.reason=c.reason;continue;}
  if(JSON.stringify(c.layout.stationsUm)!==JSON.stringify(h.rings.map(v=>v.stationUm))||!near(c.hoopMassKg,h.totalNominalMassKg))fail('Hoop stations or mass mismatch');
  const record={units:'mm',longitudinal:g,transverse:c,engineeringApproved:false,readyForConstruction:false};
  const binding={projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,hoopSHA256:fresh.reportSHA256,memberId:v.memberId,objectId:v.objectId,sectionSHA256:a.sectionSHA256,actionSHA256:h.actionSHA256,assignmentSHA256:await hashJSON(a),geometrySHA256:await hashJSON(record)},digest=await hashJSON(binding),d=renderScreenedCageReference(g,c,'BINDING SHA256 '+digest);
  const schedule=csv([['id','kind','diameterMm','lengthMm','nominalMassKg','bindingSHA256'],...g.solids.map(b=>[b.id,'straight',b.diameterMm,b.lengthMm,b.massKg,digest]),...c.schedule.map(b=>[b.id,'ideal-ring',b.diameterMm,b.nominalLengthMm,b.nominalMassKg,digest])]);
  for(const [name,content] of [['geometry.json',JSON.stringify(record)+'\n'],['binding.json',JSON.stringify({binding,bindingSHA256:digest})+'\n'],['schedule.csv',schedule],['section.dxf',d.sectionDxf],['elevation.dxf',d.elevationDxf]]){const path='members/member-'+(i+1)+'/'+name;add(path,content);row.files.push(path);}
  Object.assign(row,{status:'nominal-cage-reference',nominalCageMassKg:g.totalMassKg+c.hoopMassKg,bindingSHA256:digest});
 }
 const report={format:'tensorarchitect-bim-rc-cage-reference',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,hoopSHA256:fresh.reportSHA256,coverage,status:r.status==='upstream-blocked'?'upstream-blocked':'partial-candidate-reference',engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,wholeBuildingVerified:false,quantityRelease:false,limitations:['Only equal-area patch mapped straight bars and ideal closed rings; no hooks, anchorage, capacity, seismic detailing, IFC receiving or construction approval. Missing quantities remain null.']};
 add('coverage.json',JSON.stringify(report,null,2)+'\n');
 add('coverage.csv',csv([['objectId','memberId','levelId','status','nominalCageMassKg','bindingSHA256'],...coverage.map(v=>[v.objectId,v.memberId,v.levelId,v.status,v.nominalCageMassKg,v.bindingSHA256??''])]));
 const manifest={reportSHA256:await hashJSON(report),files:await Promise.all(Object.entries(files).map(async([name,content])=>({name,sha256:await sha256(content),bytes:utf8.encode(content).length}))),quantityRelease:false};
 return {report,manifest,manifestSHA256:await hashJSON(manifest),files};
}
