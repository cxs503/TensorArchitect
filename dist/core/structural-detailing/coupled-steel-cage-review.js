/** WP-011: joint candidate cage from the current coupled solve; no fabrication approval. */
import {assembleReviewedClosedCage} from './rc-reviewed-coupled-cage.js';
import {physicalHostSection} from './rc-bim-cage-reference.js';
import {renderScreenedCageReference} from './rc-reviewed-screened-cage-drawing.js';
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,rows,id,unique,finite,text,hashJSON,sha256,utf8,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
// Internal handoff: hoop and longitudinal inputs have already been replayed by the caller.
export async function prepareCoupledSteelCageReview(raw,projectRaw,hoopInput,hoops,longitudinalInput,longitudinal,frameRows){
 const p=plain(structuredClone(checkJSON(raw)),['members'],'coupled cage request');
 const requests=rows(p.members,'cage mappings',256);unique(requests.map(r=>id(r.memberId)),'cage mapping member IDs');
 const inventory=new Map(frameRows.map(r=>[r.memberId,r]));
 if(!hoops||!longitudinal||!hoopInput||!longitudinalInput)fail('Both fresh hoop and longitudinal reviews required');
 const h=hoops.report,l=longitudinal.report,project=normalizeBuildingProject(projectRaw);
 if(h.sourceModelSHA256!==l.sourceModelSHA256||h.sourceRevision!==l.sourceRevision||h.combinationResultSHA256!==l.combinationResultSHA256||h.replaySHA256!==l.replaySHA256||await hashJSON(project)!==h.sourceModelSHA256)fail('Mixed cage review source');
 const byMember=new Map();for(const q of requests){plain(q,['memberId','objectId','minimumLinkGapMm','clearanceSource'],'cage mapping');const a=inventory.get(q.memberId);if(!a||a.objectId!==q.objectId||a.status!=='native-axis-matched')fail('Unmapped cage member');byMember.set(q.memberId,q);}
 const coverage=[],files=[];let totalBytes=0;
 for(const a of frameRows){
  const q=byMember.get(a.memberId),hm=hoops.screening.members.find(v=>v.memberId===a.memberId),lm=l.members.find(v=>v.memberId===a.memberId),mapping=hoopInput.members.find(v=>v.memberId===a.memberId);
  const row={memberId:a.memberId,objectId:a.objectId,status:'missing-cage-mapping',reason:null,nominalMassKg:null,ringMassKg:null,barMassKg:null,ringCount:null,barCount:null,bindingSHA256:null,files:[]};coverage.push(row);
  if(!q)continue;
  if(hm?.status!=='conditional-nominal-candidate'||lm?.status!=='conditional-circular-straight-candidate'){row.status='blocked-cage-upstream';continue;}
  const g=lm.geometry,section=longitudinalInput.replayRequest.members.find(v=>v.memberId===a.memberId).section;
  const trial=hm.screened.trials.find(t=>t.id===hm.screened.selectedCandidateId),st=mapping.stations;
  let c,hostSection;
  try{
   hostSection=physicalHostSection(project,a.objectId,section,g.axes.x,g.axes.y,g.originMm.map(v=>v/1000),g.endMm.map(v=>v/1000));
   const gap=finite(q.minimumLinkGapMm,'explicit link gap mm',0,1000),source=text(q.clearanceSource,'clearance source',4000);
   c=assembleReviewedClosedCage(g,{...mapping.geometry,minimumBarGapMm:gap,clearanceSource:source,stations:{endCoverUm:st.endCoverUm,minimumClearGapUm:st.minimumClearGapUm,firstCenterUm:st.firstCenterUm,lastCenterUm:st.lastCenterUm,spacingSource:st.source,zones:[{id:'full-span',startUm:st.firstCenterUm,endUm:st.lastCenterUm,maxPitchUm:trial.maximumPitchUm,source:trial.source}]}});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;row.status='blocked-cage-input';row.reason=e.message;continue;}
  if(c.status!=='nominal-cage-geometry-candidate'){row.status=c.status;row.reason=c.reason;continue;}
  if(JSON.stringify(c.layout.stationsUm)!==JSON.stringify(hm.rings.map(v=>v.stationUm))||!near(c.hoopMassKg,hm.totalNominalMassKg)||!near(c.longitudinalMassKg,lm.nominalMassKg))fail('Cage station or mass mismatch');
  const geometry={units:'mm',longitudinal:g,transverse:c,engineeringApproved:false,readyForConstruction:false};
  const binding={projectSHA256:h.sourceModelSHA256,sourceRevision:h.sourceRevision,combinationSHA256:h.combinationResultSHA256,replaySHA256:h.replaySHA256,memberId:a.memberId,objectId:a.objectId,hostSection,assignmentSHA256:await hashJSON(q),geometrySHA256:await hashJSON(geometry)};
  const digest=await hashJSON(binding),drawing=renderScreenedCageReference(g,c,'BINDING SHA256 '+digest);
  const schedule=csv([['id','kind','diameterMm','lengthMm','nominalMassKg','bindingSHA256'],...g.solids.map(b=>[b.id,'straight',b.diameterMm,b.lengthMm,b.massKg,digest]),...c.schedule.map(b=>[b.id,'ideal-ring',b.diameterMm,b.nominalLengthMm,b.nominalMassKg,digest])]);
  for(const [name,content] of [['geometry.json',JSON.stringify(geometry)+'\n'],['binding.json',JSON.stringify({binding,bindingSHA256:digest})+'\n'],['schedule.csv',schedule],['section.dxf',drawing.sectionDxf],['elevation.dxf',drawing.elevationDxf]]){
   const bytes=utf8.encode(content).length;totalBytes+=bytes;if(totalBytes>64*1024*1024)fail('Cage package byte budget exceeded');
   const path='members/member-'+coverage.length+'/'+name;files.push({name:path,content,byteCount:bytes,sha256:await sha256(content)});row.files.push(path);
  }
  Object.assign(row,{status:'nominal-cage-reference',nominalMassKg:c.longitudinalMassKg+c.hoopMassKg,ringMassKg:c.hoopMassKg,barMassKg:c.longitudinalMassKg,ringCount:c.rings.length,barCount:g.solids.length,bindingSHA256:digest});
 }
 const report={format:'tensorarchitect-coupled-steel-cage-review',schemaVersion:1,projectSHA256:h.sourceModelSHA256,sourceRevision:h.sourceRevision,combinationSHA256:h.combinationResultSHA256,replaySHA256:h.replaySHA256,hoopReviewSHA256:hoops.reviewSHA256,longitudinalReviewSHA256:longitudinal.reviewSHA256,coverage,files:files.map(({content,...f})=>f),quantityRelease:false,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit straight bars and ideal closed rings in a rectangular native host; no hooks, anchorage, splices, joint collision, code capacity or formal approval.']};
 return {report,files,reviewSHA256:await hashJSON(report)};
}
