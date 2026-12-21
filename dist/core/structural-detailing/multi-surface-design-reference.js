/** WP-010/011: fresh shared static/stability reference -> bearing and RC witnesses.
 * The separate reviews are deliberately not a unified safety or release decision. */
import {solveMultiSurfaceCombinationStability} from '../structural/coupled-frame-stability.js';
import {assembleRectangularWallMembrane} from '../structural/rectangular-wall-membrane.js';
import {buildFootingBearingReference} from './footing-net-cut.js';
import {replayRcMultiSurfaceFrame} from './rc-multi-surface-frame-replay.js';
import {checkJSON,plain,rows,id,unique,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
// Recover simultaneous sampled actions; do not call these a design envelope.
function surfaceReferences(e){
 const m=e.request.model,r=e.result;
 const expected=[...m.plates.map(v=>({...v,type:'plate'})),...m.walls.map(v=>({...v,type:'wall'}))];
 if(r.surfaces.length!==expected.length)fail('Surface component coverage mismatch');
 const vec=(v,n)=>{if(!Array.isArray(v)||v.length!==n||!v.every(Number.isFinite))fail('Invalid surface action vector');return v;};
 return expected.map(v=>{
  const matches=r.surfaces.filter(s=>s.id===v.id&&s.type===v.type),s=matches[0],wall=v.type==='wall';
  if(matches.length!==1||s.objectId!==v.objectId)fail('Surface identity mismatch');
  const mesh=wall?assembleRectangularWallMembrane(v.model).elements:v.model.elements;
  if(s.elements.length!==mesh.length||!mesh.length)fail('Surface element coverage mismatch');
  const elements=mesh.map(k=>{
   const hits=s.elements.filter(x=>x.id===k.id),x=hits[0];
   if(hits.length!==1||JSON.stringify(x.nodeIds)!==JSON.stringify(k.nodeIds))fail('Surface element topology mismatch');
   const common={elementId:k.id,nodeIds:k.nodeIds};
   if(wall){const stress=vec(x.stress,3),N=vec(stress.map(a=>a*v.model.thicknessM),3);return {...common,stressPa:stress,membraneNPerM:{Nu:N[0],Nv:N[1],Nuv:N[2]}};}
   const M=vec(x.bendingMomentPerWidthNmPerM,3),Q=vec(x.transverseShearPerWidthNPerM,2);
   return {...common,bendingNmPerM:{Mx:M[0],My:M[1],Mxy:M[2]},shearNPerM:{Qx:Q[0],Qy:Q[1]}};
  });
  return {surfaceId:v.id,objectId:v.objectId,type:v.type,caseModelSHA256:r.modelSHA256,thicknessM:v.model.thicknessM,axes:wall?{u:v.model.axis,v:'+Z'}:{x:'+X',y:'+Y'},sample:wall?'CST-constant':'Q4-center',actionStatus:'sampled-actions-recovered',status:'missing-explicit-surface-design',elementCount:elements.length,elements};
 });
}
export async function buildMultiSurfaceDesignReference(raw){
 checkJSON(raw);const p=plain(structuredClone(raw),['format','schemaVersion','stabilityRequest','expectedStabilitySHA256','bearing','members'],'multi-surface design reference');
 if(p.format!=='tensorarchitect-multi-surface-design-reference'||p.schemaVersion!==1)fail('Unsupported design reference');
 const stability=await solveMultiSurfaceCombinationStability(p.stabilityRequest),stabilitySHA256=await hashJSON(stability);
 if(stabilitySHA256!==p.expectedStabilitySHA256)fail('Stale stability result');
 const c=stability.combinationResult,combinationSHA256=await hashJSON(c),expected={sourceRevision:c.sourceRevision,sourceModelSHA256:c.sourceModelSHA256,combinationSHA256};
 const feet=c.results[0].request.model.footings,frame=c.results[0].request.model.frame;
 let bearing=null,selectedBearingCases=[];
 if(p.bearing!==null){
  const b=plain(p.bearing,['caseIds','assignments','ledgers','conditions'],'explicit bearing scope');
  selectedBearingCases=rows(b.caseIds,'bearing cases',20).map(v=>id(v));unique(selectedBearingCases,'bearing case IDs');
  if(!feet.length||!selectedBearingCases.length||selectedBearingCases.some(v=>!c.results.some(e=>e.id===v)))fail('Unknown or empty bearing scope');
  if(!Array.isArray(b.conditions)||b.conditions.some(v=>!selectedBearingCases.includes(v.caseId)))fail('Bearing condition outside selected characteristic scope');
  bearing=await buildFootingBearingReference(c,expected,b.assignments,b.ledgers,b.conditions);
 }
 const memberMappings=rows(p.members,'explicit RC mappings',256);
 const rc=memberMappings.length?await replayRcMultiSurfaceFrame({format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:p.stabilityRequest.combinationRequest,expectedCombinationInputSHA256:c.inputSHA256,expectedCombinationResultSHA256:combinationSHA256,members:memberMappings}):null;
 const caseReviews=c.results.map(e=>{
  const s=stability.stabilityReviews.find(v=>v.id===e.id)?.stability;
  if(!s||s.modelSHA256!==e.result.modelSHA256)fail('Stability case binding');
  const bearingRows=feet.map(f=>({footingId:f.id,objectId:f.objectId,status:!bearing?'missing-explicit-bearing-scope':!selectedBearingCases.includes(e.id)?'not-selected-for-bearing':bearing.report.rows.find(v=>v.footingId===f.id&&v.caseId===e.id)?.status??'missing-bearing-row'}));
  const memberRows=frame.members.map(m=>{
   const a=rc?.members.find(v=>v.memberId===m.id)?.actions.filter(v=>v.caseId===e.id)??[];
   if(a.some(v=>v.caseModelSHA256!==e.result.modelSHA256))fail('RC case binding');
   return {memberId:m.id,objectId:m.objectId,status:!a.length?'missing-explicit-section-mapping':a.length!==2||a.some(v=>!v.sectionalCheck.converged)?'section-equilibrium-not-demonstrated':'discrete-equilibrium-witnesses',actionCount:a.length};
  });
  const surfaceRows=surfaceReferences(e);
  return {caseId:e.id,caseModelSHA256:e.result.modelSHA256,stabilityStatus:s.status,criticalLoadFactorEstimate:s.criticalLoadFactorEstimate,
   bearingRows,memberRows,surfaceRows,referenceOnly:true,incompleteInputs:surfaceRows.some(v=>v.status==='missing-explicit-surface-design')||bearingRows.some(v=>v.status.startsWith('missing-'))||memberRows.some(v=>v.status==='missing-explicit-section-mapping'),requiresCorrection:!s.stableAtReference||bearingRows.some(v=>v.status==='exceeds-bearing-limit')||memberRows.some(v=>v.status==='section-equilibrium-not-demonstrated')};
 });
 return {format:'tensorarchitect-multi-surface-design-reference-result',schemaVersion:1,inputSHA256:await hashJSON(p),...expected,stabilitySHA256,selectedBearingCases,caseReviews,stability,bearing,rc,
  engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,
  limitations:['Only explicitly selected characteristic bearing cases; unselected cases do not establish bearing coverage. No inferred geotechnical conditions or load combinations.','Surface rows are signed CST membrane resultants or Q4 center bending/shear samples in solver-local axes, not spatial envelopes, complete shell actions, BIM reinforcement mappings or design checks. Surface design remains missing even when every mesh sample is recovered.','RC results are simultaneous first-order end-station equilibrium witnesses, not capacity or second-order design; unstable cases remain diagnostic only. No automatic reinforcement adoption or construction release.']};
}
