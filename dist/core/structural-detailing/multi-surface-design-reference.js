/** WP-010/011: fresh shared static/stability reference -> bearing and RC witnesses.
 * The separate reviews are deliberately not a unified safety or release decision. */
import {solveMultiSurfaceCombinationStability} from '../structural/coupled-frame-stability.js';
import {assembleMeshMindlinPlate} from '../structural/mesh-mindlin-plate.js';
import {assembleRectangularWallMembrane} from '../structural/rectangular-wall-membrane.js';
import {screenRcMultiSurfaceSlabSamples} from './rc-slab-bending-bar-schedule.js';
import {screenRcMultiSurfaceWallSamples} from './rc-wall-membrane-bar-schedule.js';
import {buildFootingBearingReference} from './footing-net-cut.js';
import {replayRcMultiSurfaceFrameFromFreshCombination} from './rc-multi-surface-frame-replay.js';
import {checkJSON,plain,rows,id,unique,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
// Use the same MITC4 covariant shear and curvature operators as the assembled model.
// Corners and Gauss points are samples, not certified continuous extrema.
function plateSamples(a,k,solved,elevationM){
 const cell=a.elements.find(x=>x.id===k.id);
 if(!cell)fail('Plate element sample mapping missing');
 const ns=k.nodeIds.map(id=>solved.nodes.filter(n=>n.id===id));
 if(ns.some(h=>h.length!==1||!Array.isArray(h[0].localDisplacement)||h[0].localDisplacement.length!==3||!h[0].localDisplacement.every(Number.isFinite)))fail('Plate sample DOF mapping');
 const ue=ns.flatMap(h=>h[0].localDisplacement),g=1/Math.sqrt(3);
 const points=[['center',0,0],...[-g,g].flatMap(r=>[-g,g].map(s=>['gauss',r,s])),...[-1,1].flatMap(r=>[-1,1].map(s=>['corner',r,s]))];
 const samples=points.map(([kind,r,s])=>{
  const {B,g,w,det}=a.matrix(cell,r,s),cur=B.map(row=>dot(row,ue)),M=a.Db.map(row=>dot(row,cur)),Q=g.map(row=>a.S*dot(row,ue));
  const shape=[(1-r)*(1-s),(1+r)*(1-s),(1+r)*(1+s),(1-r)*(1+s)].map(x=>x/4);
  const positionM=[...Array.from({length:2},(_,j)=>cell.pts.reduce((z,p,i)=>z+shape[i]*p[j],0)),elevationM];
  if(![...M,...Q,...positionM,det].every(Number.isFinite))fail('Nonfinite plate sample');
  return {kind,r,s,positionM,areaWeightM2:kind==='gauss'?det:null,deflectionM:dot(w,ue),bendingNmPerM:{Mx:M[0],My:M[1],Mxy:M[2]},shearNPerM:{Qx:Q[0],Qy:Q[1]}};
 });
 const ranges=Object.fromEntries(['Mx','My','Mxy','Qx','Qy'].map(key=>{
  const val=p=>p.bendingNmPerM[key]??p.shearNPerM[key];
  return [key,{min:samples.reduce((x,y)=>val(y)<val(x)?y:x),max:samples.reduce((x,y)=>val(y)>val(x)?y:x)}];
 }));
 return {samples,sampledComponentRanges:ranges,fullSpatialEnvelopeVerified:false};
}
// Recover simultaneous sampled actions; do not call these a design envelope.
function surfaceReferences(e){
 const m=e.request.model,r=e.result;
 const expected=[...m.plates.map(v=>({...v,type:'plate'})),...m.walls.map(v=>({...v,type:'wall'}))];
 if(r.surfaces.length!==expected.length)fail('Surface component coverage mismatch');
 const vec=(v,n)=>{if(!Array.isArray(v)||v.length!==n||!v.every(Number.isFinite))fail('Invalid surface action vector');return v;};
 return expected.map(v=>{
  const matches=r.surfaces.filter(s=>s.id===v.id&&s.type===v.type),s=matches[0],wall=v.type==='wall';
  if(matches.length!==1||s.objectId!==v.objectId)fail('Surface identity mismatch');
  const plate=wall?null:assembleMeshMindlinPlate(v.model);
  const mesh=wall?assembleRectangularWallMembrane(v.model).elements:v.model.elements;
  if(s.elements.length!==mesh.length||!mesh.length)fail('Surface element coverage mismatch');
  const elements=mesh.map(k=>{
   const hits=s.elements.filter(x=>x.id===k.id),x=hits[0];
   if(hits.length!==1||JSON.stringify(x.nodeIds)!==JSON.stringify(k.nodeIds))fail('Surface element topology mismatch');
   const common={elementId:k.id,nodeIds:k.nodeIds};
   if(wall){const stress=vec(x.stress,3),N=vec(stress.map(a=>a*v.model.thicknessM),3);return {...common,stressPa:stress,membraneNPerM:{Nu:N[0],Nv:N[1],Nuv:N[2]}};}
   const M=vec(x.bendingMomentPerWidthNmPerM,3),Q=vec(x.transverseShearPerWidthNPerM,2);
   return {...common,bendingNmPerM:{Mx:M[0],My:M[1],Mxy:M[2]},shearNPerM:{Qx:Q[0],Qy:Q[1]},...plateSamples(plate,k,s,v.elevationM)};
  });
  return {surfaceId:v.id,objectId:v.objectId,type:v.type,caseModelSHA256:r.modelSHA256,thicknessM:v.model.thicknessM,axes:wall?{u:v.model.axis,v:'+Z'}:{x:'+X',y:'+Y'},sample:wall?'CST-constant':'Q4-center-gauss-corners',actionStatus:'sampled-actions-recovered',status:'missing-explicit-surface-design',elementCount:elements.length,elements};
 });
}
export async function buildMultiSurfaceDesignReference(raw){
 checkJSON(raw);const p=plain(structuredClone(raw),['format','schemaVersion','stabilityRequest','expectedStabilitySHA256','bearing','members','wallDesigns','slabDesigns','invalidSectionPolicy'],'multi-surface design reference');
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
 if(Object.hasOwn(p,'invalidSectionPolicy')&&p.invalidSectionPolicy!=='isolate-explicit-section')fail('Unsupported invalid section policy');
 const rc=memberMappings.length?await replayRcMultiSurfaceFrameFromFreshCombination({format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:p.stabilityRequest.combinationRequest,expectedCombinationInputSHA256:c.inputSHA256,expectedCombinationResultSHA256:combinationSHA256,members:memberMappings,...(Object.hasOwn(p,'invalidSectionPolicy')?{invalidSectionPolicy:p.invalidSectionPolicy}:{})},c):null;
 const caseReviews=c.results.map(e=>{
  const s=stability.stabilityReviews.find(v=>v.id===e.id)?.stability;
  if(!s||s.modelSHA256!==e.result.modelSHA256)fail('Stability case binding');
  const bearingRows=feet.map(f=>({footingId:f.id,objectId:f.objectId,status:!bearing?'missing-explicit-bearing-scope':!selectedBearingCases.includes(e.id)?'not-selected-for-bearing':bearing.report.rows.find(v=>v.footingId===f.id&&v.caseId===e.id)?.status??'missing-bearing-row'}));
  const memberRows=frame.members.map(m=>{
   const blocked=rc?.blockedMembers?.find(v=>v.memberId===m.id);
   if(blocked)return {memberId:m.id,objectId:m.objectId,status:blocked.status,reason:blocked.reason,actionCount:0};
   const a=rc?.members.find(v=>v.memberId===m.id)?.actions.filter(v=>v.caseId===e.id)??[];
   if(a.some(v=>v.caseModelSHA256!==e.result.modelSHA256))fail('RC case binding');
   return {memberId:m.id,objectId:m.objectId,status:!a.length?'missing-explicit-section-mapping':a.length!==2||a.some(v=>!v.sectionalCheck.converged)?'section-equilibrium-not-demonstrated':'discrete-equilibrium-witnesses',actionCount:a.length};
  });
  const surfaceRows=surfaceReferences(e);
  return {caseId:e.id,caseModelSHA256:e.result.modelSHA256,stabilityStatus:s.status,criticalLoadFactorEstimate:s.criticalLoadFactorEstimate,
   bearingRows,memberRows,surfaceRows,referenceOnly:true,incompleteInputs:surfaceRows.some(v=>v.status==='missing-explicit-surface-design')||bearingRows.some(v=>v.status.startsWith('missing-'))||memberRows.some(v=>['missing-explicit-section-mapping','blocked-invalid-section-mapping'].includes(v.status)),requiresCorrection:!s.stableAtReference||bearingRows.some(v=>v.status==='exceeds-bearing-limit')||memberRows.some(v=>['section-equilibrium-not-demonstrated','blocked-invalid-section-mapping'].includes(v.status))};
 });
 let slabCandidates;
 if(p.slabDesigns!==undefined){
  const mappings=rows(p.slabDesigns,'explicit slab mappings',128),plates=c.results[0].request.model.plates;
  unique(mappings.map(v=>id(v.surfaceId)),'slab surface IDs');unique(mappings.map(v=>id(v.objectId)),'slab object IDs');
  slabCandidates=[];
  for(const m of mappings){
   plain(m,['surfaceId','objectId','design','candidates'],'slab mapping');
   const matches=plates.filter(v=>v.id===m.surfaceId&&v.objectId===m.objectId);
   if(matches.length!==1||plates.filter(v=>v.objectId===m.objectId).length!==1)fail('Slab host identity mismatch');
   const plate=matches[0],plateRows=[];
   for(const e of caseReviews){
    const hits=e.surfaceRows.filter(v=>v.surfaceId===m.surfaceId&&v.objectId===m.objectId&&v.type==='plate');
    if(hits.length!==1||hits[0].caseModelSHA256!==e.caseModelSHA256)fail('Slab case identity mismatch');
    for(const el of hits[0].elements)for(const q of el.samples)plateRows.push({caseId:e.caseId,caseModelSHA256:e.caseModelSHA256,objectId:m.objectId,elementId:el.elementId,kind:q.kind,r:q.r,s:q.s,positionM:q.positionM,...q.bendingNmPerM,...q.shearNPerM});
   }
   const actions={sourceModelSHA256:c.sourceModelSHA256,sourceRevision:c.sourceRevision,caseReceipts:caseReviews.map(v=>({caseId:v.caseId,caseModelSHA256:v.caseModelSHA256})),plateRows};
   const scheduleSHA256=await hashJSON(actions),mapping={...m,combinationSHA256,stabilitySHA256,scheduleSHA256};
   if(stability.stabilityReviews.some(v=>!v.stability.stableAtReference)){slabCandidates.push({surfaceId:m.surfaceId,objectId:m.objectId,status:'unstable-reference',scheduleSHA256,candidate:null});continue;}
   try{
    const candidate=await screenRcMultiSurfaceSlabSamples(mapping,actions,scheduleSHA256,plate.model,plate.elevationM);
    slabCandidates.push({surfaceId:m.surfaceId,objectId:m.objectId,status:candidate.status,scheduleSHA256,candidate});
   }catch(error){if(!(error instanceof RangeError||error instanceof TypeError))throw error;slabCandidates.push({surfaceId:m.surfaceId,objectId:m.objectId,status:'requires-correction',reason:error.message,scheduleSHA256,candidate:null});}
  }
  for(const e of caseReviews){
   for(const row of e.surfaceRows.filter(v=>v.type==='plate'))row.slabCandidateStatus=slabCandidates.find(v=>v.surfaceId===row.surfaceId)?.status??'missing-explicit-slab-mapping';
   if(e.surfaceRows.some(v=>v.type==='plate'&&['requires-correction','no-demonstrated-candidate','unstable-reference'].includes(v.slabCandidateStatus)))e.requiresCorrection=true;
  }
 }
 let wallCandidates;
 if(p.wallDesigns!==undefined){
  const mappings=rows(p.wallDesigns,'explicit wall mappings',128),walls=c.results[0].request.model.walls;
  unique(mappings.map(v=>id(v.surfaceId)),'wall surface IDs');unique(mappings.map(v=>id(v.objectId)),'wall object IDs');
  wallCandidates=[];
  for(const m of mappings){
   plain(m,['surfaceId','objectId','design','candidates'],'wall mapping');
   const matches=walls.filter(v=>v.id===m.surfaceId&&v.objectId===m.objectId);
   if(matches.length!==1||walls.filter(v=>v.objectId===m.objectId).length!==1)fail('Wall host identity mismatch');
   const wall=matches[0],mesh=assembleRectangularWallMembrane(wall.model),wallRows=[];
   for(const e of caseReviews){
    const hits=e.surfaceRows.filter(v=>v.surfaceId===m.surfaceId&&v.objectId===m.objectId&&v.type==='wall');
    if(hits.length!==1||hits[0].caseModelSHA256!==e.caseModelSHA256)fail('Wall case identity mismatch');
    for(const el of hits[0].elements){
     const positionM=[0,1,2].map(i=>el.nodeIds.reduce((sum,n)=>sum+mesh.nodes.find(v=>v.id===n).position[i],0)/3);
     wallRows.push({caseId:e.caseId,caseModelSHA256:e.caseModelSHA256,objectId:m.objectId,elementId:el.elementId,nodeIds:el.nodeIds,positionM,...el.membraneNPerM});
    }
   }
   const actions={sourceModelSHA256:c.sourceModelSHA256,sourceRevision:c.sourceRevision,basisSHA256:combinationSHA256,caseReceipts:caseReviews.map(v=>({caseId:v.caseId,caseModelSHA256:v.caseModelSHA256})),wallRows};
   const scheduleSHA256=await hashJSON(actions),mapping={...m,combinationSHA256,stabilitySHA256,scheduleSHA256};
   if(stability.stabilityReviews.some(v=>!v.stability.stableAtReference)){wallCandidates.push({surfaceId:m.surfaceId,objectId:m.objectId,status:'unstable-reference',scheduleSHA256,candidate:null});continue;}
   try{
    const candidate=await screenRcMultiSurfaceWallSamples(mapping,actions,scheduleSHA256,wall.model);
    wallCandidates.push({surfaceId:m.surfaceId,objectId:m.objectId,status:candidate.status,scheduleSHA256,candidate});
   }catch(error){if(!(error instanceof RangeError||error instanceof TypeError))throw error;wallCandidates.push({surfaceId:m.surfaceId,objectId:m.objectId,status:'requires-correction',reason:error.message,scheduleSHA256,candidate:null});}
  }
  for(const e of caseReviews){
   for(const row of e.surfaceRows.filter(v=>v.type==='wall'))row.wallCandidateStatus=wallCandidates.find(v=>v.surfaceId===row.surfaceId)?.status??'missing-explicit-wall-mapping';
   if(e.surfaceRows.some(v=>v.type==='wall'&&['requires-correction','no-demonstrated-candidate','unstable-reference'].includes(v.wallCandidateStatus)))e.requiresCorrection=true;
  }
 }
 return {format:'tensorarchitect-multi-surface-design-reference-result',schemaVersion:1,inputSHA256:await hashJSON(p),...expected,stabilitySHA256,selectedBearingCases,caseReviews,stability,bearing,rc,...(wallCandidates===undefined?{}:{wallCandidates}),...(slabCandidates===undefined?{}:{slabCandidates}),
  engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,
  limitations:['Only explicitly selected characteristic bearing cases; unselected cases do not establish bearing coverage. No inferred geotechnical conditions or load combinations.','Surface rows are signed CST membrane resultants or Q4 center, Gauss and corner bending/shear samples (component ranges are sampled only) in solver-local axes, not spatial envelopes, complete shell actions, BIM reinforcement mappings or design checks. Surface design remains missing even when every mesh sample is recovered.','RC results are simultaneous first-order end-station equilibrium witnesses, not capacity or second-order design; unstable cases remain diagnostic only. No automatic reinforcement adoption or construction release.']};
}
