/** Same-process coupled RC replay -> explicit circular straight-bar review, not approved design. */
import {snapshotFreshRcMultiSurfaceFrame} from './rc-multi-surface-frame-replay.js';
import {createRcBiaxialCircularStrainGuard} from './rc-biaxial-circular-bars.js';
import {solveRcBiaxialDemand} from './rc-biaxial-demand.js';
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {checkJSON,plain,rows,id,unique,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
export async function prepareCoupledLongitudinalReview(raw,fresh,replayRequest){
 const p=plain(structuredClone(checkJSON(raw)),['expectedReplaySHA256','members'],'longitudinal review');
 const request=structuredClone(checkJSON(replayRequest)),r=await snapshotFreshRcMultiSurfaceFrame(fresh);
 if(p.expectedReplaySHA256!==await hashJSON(r)||r.inputSHA256!==await hashJSON(request))fail('Stale longitudinal replay');
 const mappings=rows(p.members,'longitudinal mappings',256);unique(mappings.map(m=>id(m.memberId)),'longitudinal member IDs');
 const frame=request.combinationRequest.cases[0].request.model.frame;
 const output=[];
 for(const q of mappings){
  plain(q,['memberId','objectId','sectionSHA256','bars','geometry'],'longitudinal mapping');
  const m=r.members.find(v=>v.memberId===q.memberId),f=frame.members.find(v=>v.id===q.memberId);
  if(!m||!f||q.objectId!==m.objectId||q.sectionSHA256!==m.sectionSHA256)fail('Stale or unknown longitudinal host/section');
  const section=request.members.find(v=>v.memberId===m.memberId).section;
  let geometry;
  try{
   createRcBiaxialCircularStrainGuard(section,q.bars);
   const g=plain(q.geometry,['sideCoverMm','startCoverMm','endCoverMm','minimumGapMm','densityKgM3','sides','geometrySource','densitySource','clearanceSource'],'longitudinal geometry');
   const a=frame.nodes.find(v=>v.id===f.from).position.map(x=>x*1000),b=frame.nodes.find(v=>v.id===f.to).position.map(x=>x*1000);
   const axes=m.actions[0].localAxes,axis=k=>axes[k[1]==='y'?1:2].map(x=>k[0]==='+'?x:-x);
   const x=axis(m.sectionAxes.x),y=axis(m.sectionAxes.y),hand=(m.sectionAxes.x[1]==='y'?1:-1)*(m.sectionAxes.x[0]==='+'?1:-1)*(m.sectionAxes.y[0]==='+'?1:-1);
   geometry=createRcLongitudinalBarSolids({...g,angularSampling:'binary64-v1',hostId:m.objectId,originMm:a,endMm:b,sectionX:x,widthMm:section.widthMm,heightMm:section.depthMm,bars:q.bars.map(v=>({id:v.id,xMm:v.xMm,yMm:hand*(section.depthMm/2-v.depthMm),diameterMm:v.diameterMm}))});
   if(geometry.axes.y.some((v,i)=>Math.abs(v-hand*y[i])>1e-9)||geometry.axes.z.some((v,i)=>Math.abs(v-axes[0][i])>1e-9)||Math.abs(geometry.lengthMm-m.lengthM*1000)>1e-6)fail('Longitudinal axes mismatch');
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;output.push({memberId:m.memberId,objectId:m.objectId,status:'blocked-invalid-longitudinal-mapping',reason:e.message,nominalMassKg:null,barCount:null,geometry:null,checks:[]});continue;}
  const checks=[];
  for(const a of m.actions){
   const check=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:m.memberId,objectId:m.objectId,sourceResultSHA256:r.combinationResultSHA256,section,demand:a.demand,circularBars:q.bars});
   checks.push({caseId:a.caseId,station:a.station,check});
  }
  const ready=checks.length>0&&checks.every(a=>a.check.converged);
  output.push({memberId:m.memberId,objectId:m.objectId,status:ready?'conditional-circular-straight-candidate':'blocked-circular-equilibrium',nominalMassKg:ready?geometry.totalMassKg:null,barCount:ready?geometry.solids.length:null,geometry:ready?geometry:null,checks});
 }
 const report={format:'tensorarchitect-coupled-longitudinal-review',schemaVersion:1,sourceModelSHA256:r.sourceModelSHA256,sourceRevision:r.sourceRevision,combinationResultSHA256:r.combinationResultSHA256,replaySHA256:p.expectedReplaySHA256,members:output,engineeringApproved:false,quantityRelease:false,limitations:['Explicit straight circular bars and discrete section equilibrium only; no anchorage, splice, cage clearance, continuous capacity or code approval.']};
 return {report,reviewSHA256:await hashJSON(report)};
}
