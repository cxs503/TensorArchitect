/** Replay only an unapproved, straight-bar-only revision on the existing homogeneous
 * explicit coupled model. Steel stiffness, mass, load changes and whole-building
 * completeness are NOT demonstrated. Never writes back or changes approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,hashJSON,finite} from '../production-data.js';
import {prepareRcSurfaceBarNativeCandidates} from './rc-surface-bar-native-candidates.js';
import {bindRcBimSlabBars} from './rc-bim-slab-bars.js';
import {bindRcBimWallBars} from './rc-bim-wall-bars.js';
import {solveCoupledFootingFeedback,solveCoupledFootingUnilateral} from '../structural/coupled-footing-feedback.js';
import {recoverCoupledFootingActions} from '../structural/coupled-footing-actions.js';
import {buildCoupledPlateWallActionSchedules} from '../structural/coupled-plate-wall-action-schedules.js';
const fail=m=>{throw new RangeError(m);},tol=1e-7;
const same=async(a,b)=>await hashJSON(a)===await hashJSON(b);
const prop=(e,k)=>e.properties.find(p=>p.set==='TA_Reinforcement'&&p.name===k)?.value;
const solvers={'tensorarchitect-coupled-footing-feedback':solveCoupledFootingFeedback,'tensorarchitect-coupled-footing-unilateral':solveCoupledFootingUnilateral};
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
export async function replaySurfaceCandidateAnalysis({sourceProject,candidateProject,expectedCandidateSHA256,scope,requests,materials,maxTranslationMm}){
 checkJSON({sourceProject,candidateProject,expectedCandidateSHA256,scope,requests,materials,maxTranslationMm});
 const old=normalizeBuildingProject(sourceProject),current=normalizeBuildingProject(candidateProject),sha=await hashJSON(current),limit=finite(maxTranslationMm,'explicit translation limit mm',0,100);
 if(sha!==expectedCandidateSHA256||current.revision!==old.revision+2||current.provenance.geometryReviewed!==false)fail('Candidate identity or review state mismatch');
 const prepared=await prepareRcSurfaceBarNativeCandidates(old,scope,requests,materials);
 if(prepared.status!=='native-candidates-prepared')fail('Original candidate was not demonstrated');
 const ids=new Set(prepared.elements.map(e=>e.id)),stripped=structuredClone(current),actual=stripped.bim.elements.filter(e=>ids.has(e.id));
 stripped.bim.elements=stripped.bim.elements.filter(e=>!ids.has(e.id));stripped.revision=old.revision;stripped.provenance.geometryReviewed=old.provenance.geometryReviewed;
 if(actual.length!==ids.size||!await same(stripped,old))fail('Non-candidate model content changed or bar coverage incomplete');
 const byId=new Map(actual.map(e=>[e.id,e])),moves=[];
 for(const a of prepared.elements){const b=byId.get(a.id),g=a.geometry,h=b.geometry,copy=structuredClone(b);copy.geometry.start=g.start;copy.geometry.end=g.end;
  if(!await same(copy,a))fail('Candidate bar properties changed');
  const delta=h.start.map((v,i)=>v-g.start[i]),deltaEnd=h.end.map((v,i)=>v-g.end[i]);
  const req=requests.find(r=>r.replay.objectId===prop(a,'HostId')),layer=prop(a,'Layer'),slab=req.replay.format==='tensorarchitect-rc-slab-bending-bar-schedule';
  const wallAxis=req.replay.scheduleInput.cases[0].recoveryInput.feedbackInput.model.wall.axis;
  const axis=slab?(layer.endsWith('X')?1:0):layer.endsWith('U')?2:wallAxis==='+X'?0:1;
  if(delta.some((v,i)=>Math.abs(v-deltaEnd[i])>tol||(i!==axis&&Math.abs(v)>tol))||Math.abs(delta[axis])*1000>limit+tol)fail('Candidate bar changed length, layer, direction or exceeded translation limit');
  if(Math.abs(delta[axis])>tol)moves.push({id:a.id,translationMm:delta.map(v=>v*1000)});
 }
 // The old schedule and every old recovery were actually replayed by prepare above.
 // Only after exact non-bar equality, construct NEW inputs and execute each solver.
 const schedule=structuredClone(requests[0].replay.scheduleInput),recoveries=[];
 schedule.expectedSourceModelSHA256=sha;schedule.expectedSourceRevision=current.revision;
 for(const c of schedule.cases){const q=c.recoveryInput.feedbackInput;q.expectedSourceModelSHA256=sha;q.expectedSourceRevision=current.revision;q.model.frame.sourceModelHash=sha;q.model.frame.sourceRevision=current.revision;q.expectedModelSHA256=await hashJSON(q.model);
  const feedback=await solvers[q.format](q);c.recoveryInput.expectedFeedbackSHA256=await hashJSON(feedback);const result=await recoverCoupledFootingActions(c.recoveryInput);c.expectedRecoverySHA256=await hashJSON(result);recoveries.push(result);
 }
 const actions=await buildCoupledPlateWallActionSchedules(schedule),scheduleSHA256=await hashJSON(actions),bindings=[],layers=[];
 for(const r of requests){const p={...structuredClone(r.replay),scheduleInput:schedule,expectedScheduleSHA256:scheduleSHA256},slab=p.format==='tensorarchitect-rc-slab-bending-bar-schedule';
  const b=await (slab?bindRcBimSlabBars:bindRcBimWallBars)({project:current,expectedProjectSHA256:sha,geometrySource:r.geometrySource,replay:p});bindings.push(b);
  if(b.status==='requires-correction')fail('Fresh design demand has no demonstrated nominal candidate');
  const a=b.analysis,host=actual.filter(e=>prop(e,'HostId')===p.objectId),groups=new Map();
  for(const e of host){const k=prop(e,'Layer'),level=current.levels.find(l=>l.id===e.levelId),building=current.buildings.find(x=>x.id===level.buildingId),world=e.geometry.start.map((v,i)=>1000*(v+[building.x,building.y,level.elevation][i]));
   const axis=slab?(k.endsWith('X')?1:0):k.endsWith('U')?2:a.geometry.axes.U.findIndex(v=>v!==0),station=slab?world[axis]:dot(world.map((v,i)=>v-a.geometry.originMm[i]),k.endsWith('U')?a.geometry.axes.V:a.geometry.axes.U),dia=e.geometry.diameter*1000;
   if(!groups.has(k))groups.set(k,[]);groups.get(k).push({station,dia});
  }
  for(const [layer,rr] of groups){rr.sort((x,y)=>x.station-y.station);const d=rr[0].dia;if(rr.length<2||rr.some(v=>Math.abs(v.dia-d)>tol))fail('Uniform straight layer required');
   const lo=slab?(layer.endsWith('X')?a.geometryMm.y0:a.geometryMm.x0):0,hi=slab?(layer.endsWith('X')?a.geometryMm.y1:a.geometryMm.x1):layer.endsWith('U')?a.geometry.heightMm:a.geometry.lengthMm;
   const gaps=rr.slice(1).map((v,i)=>v.station-rr[i].station),edge=Math.min(rr[0].station-lo,hi-rr.at(-1).station),pitch=Math.max(...gaps,2*(rr[0].station-lo),2*(hi-rr.at(-1).station)),clear=Math.min(...gaps)-d,area=Math.PI*d*d/4*1000/pitch;
   const required=slab?a.controls[layer].requiredAreaMm2PerM[layer]:(layer.endsWith('U')?a.controls.requiredUAreaMm2PerM:a.controls.requiredVAreaMm2PerM)/2;
   const passed=edge-d/2+tol>=a.design.coverMm&&clear+tol>=(slab?a.design.clearGapMm:a.design.minimumGapMm)&&pitch<=a.design.maximumPitchMm+tol&&area+tol>=required;
   layers.push({objectId:p.objectId,layer,count:rr.length,effectivePitchMm:pitch,minClearMm:clear,minEdgeCoverMm:edge-d/2,providedAreaMm2PerM:area,requiredAreaMm2PerM:required,passed});
  }
 }
 const result={format:'tensorarchitect-rc-surface-candidate-reanalysis',schemaVersion:1,status:layers.every(l=>l.passed)?'sampled-demand-replayed':'requires-correction',sourceRevision:old.revision,sourceModelSHA256:scope.projectSHA256,candidateRevision:current.revision,candidateModelSHA256:sha,scheduleSHA256,modelInputs:schedule,recoveries,nominalDesignBindings:bindings,candidateBars:actual,candidateBarsSHA256:await hashJSON(actual),layers,moves,engineeringApproved:false,geometryReviewed:false,wholeBuildingVerified:false,physicalBIMWriteback:false,steelStiffnessMassAndLoadsVerified:false,limitations:['Explicit homogeneous elastic frame/plate/wall and soil cases only; reinforcement does not contribute stiffness or mass and no new steel self-weight or other load is inferred.','Layer screen uses conservative half of wall tie demand per face; no anchorage, cross-host collision, concrete capacity, seismic detailing, serviceability or whole-building approval.','Nominal design bindings are regenerated reference layouts, not the translated bar coordinates. Actual candidateBars are separate. Original per-bar provenance is retained; only a separate fresh candidate analysis receipt is issued, never an adoption or rewrite of historical results.']};checkJSON(result);return result;
}
