/** WP-010: execute the current prepared building and produce a candidate calculation-book package.
 * Independent vertical balance is reconstructed from the explicit request, not solver assembled loads.
 * SI, +Z upward; no formal design or approval. */
import {checkJSON,hashJSON,csv} from '../production-data.js';
import {runPreparedBimBuilding,preparedBimBuildingGapCSV} from './bim-building-model-input.js';
import {reviewGlobalWrench} from './global-wrench-review.js';
const sum=a=>a.reduce((s,v)=>s+v,0);
const fail=m=>{throw new RangeError(m);};
function area(points){
 const [x0,y0]=points[0];
 return Math.abs(sum(points.map(([x,y],i)=>{const [u,v]=points[(i+1)%points.length];return (x-x0)*(v-y0)-(y-y0)*(u-x0);} )))/2;
}
function verticalAudit(model,solution){
 const applied=[];
 for(const n of model.frame.loadCases[0].nodalLoads)applied.push(n.forces[2]);
 for(const p of model.plates){
  const nodes=new Map(p.model.nodes.map(n=>[n.id,[n.xM,n.yM]]));
  for(const e of p.model.elements)applied.push(-e.pressurePa*area(e.nodeIds.map(id=>nodes.get(id))));
 }
 for(const w of model.walls)for(const n of w.model.nodes)applied.push(n.force[1]);
 // Frame reaction already includes Winkler contributions and shared surface supports.
 // Only add fixed, non-shared surface reactions; never add footing reactions a second time.
 const reactions=solution.frameNodes.map(n=>n.reaction[2]);
 for(const s of solution.surfaces){
  const p=(s.type==='plate'?model.plates:model.walls).find(v=>v.id===s.id);
  const nodes=new Map(p.model.nodes.map(n=>[n.id,n]));
  const linked=new Set(p.connections.map(c=>c.surfaceNodeId));
  const k=s.type==='plate'?0:1,sign=s.type==='plate'?-1:1;
  for(const n of s.nodes)if(!linked.has(n.id)&&nodes.get(n.id).fixed[k])reactions.push(sign*n.localResidual[k]);
 }
 const appliedVerticalN=sum(applied),supportVerticalN=sum(reactions),errorN=appliedVerticalN+supportVerticalN;
 const scaleN=Math.max(1,sum(applied.map(Math.abs))+sum(reactions.map(Math.abs))),relativeError=Math.abs(errorN)/scaleN;
 if(![appliedVerticalN,supportVerticalN,errorN,relativeError].every(Number.isFinite)||relativeError>1e-8)fail('Independent vertical balance failed');
 return {appliedVerticalN,supportVerticalN,errorN,scaleN,relativeError,method:'Explicit frame nodal Fz, signed cell pressure times polygon area, wall nodal Fz, frame reactions including soil, and fixed unshared surface reactions; no duplicated ties or footing reactions.'};
}
// Incident members are an explicit analytical topology association, not a lintel
// classification or a bound on the global response to an opening change.
function openingFrameActions(run,solution){
 const model=run.staticRequest.model,rows=[];
 const byId=new Map(solution.frameMembers.map(m=>[m.id,m]));
 for(const wall of run.result.wallBindings??[]){
  if(!wall.openings.length)continue;
  const input=model.walls.find(w=>w.id===wall.wallId&&w.objectId===wall.objectId);
  if(!input)fail('Opening action host mismatch');
  const ties=structuredClone(input.connections),nodes=new Set(ties.map(t=>t.frameNodeId));
  const members=model.frame.members.filter(m=>nodes.has(m.from)||nodes.has(m.to)).map(m=>{
   const v=byId.get(m.id);
   if(!v||v.objectId!==m.objectId||v.from!==m.from||v.to!==m.to||v.localEndForces.length!==12||!v.localEndForces.every(Number.isFinite))fail('Opening incident member action mismatch');
   return {...structuredClone(v),incidentFrameNodeIds:[m.from,m.to].filter(n=>nodes.has(n))};
  });
  for(const opening of wall.openings)rows.push({openingObjectId:opening.objectId,hostWallObjectId:wall.objectId,wallId:wall.wallId,levelId:wall.levelId,wallObjectSHA256:wall.objectSHA256,connections:ties,members,association:'explicit-host-wall-frame-node-incidence',lintelVerified:false,physicalConnectionVerified:false});
 }
 return rows;
}
export async function runBimBuildingCalculationReport(raw){
 const run=await runPreparedBimBuilding(raw),s=run.result?.result??null,request=run.staticRequest;
 if(s&&(s.sourceModelSHA256!==run.projectSHA256||s.sourceRevision!==run.sourceRevision||s.modelSHA256!==request.expectedModelSHA256||await hashJSON(request.model)!==s.modelSHA256))fail('Calculation report version mismatch');
 const audit=s?verticalAudit(request.model,s):null;
 const wrench=s?reviewGlobalWrench(request.model,s):null;
 const openingActions=s?openingFrameActions(run,s):[];
 const candidate={
  format:'tensorarchitect-bim-building-calculation-report',schemaVersion:1,
  projectSHA256:run.projectSHA256,sourceRevision:run.sourceRevision,inputSHA256:run.inputSHA256,
  modelSHA256:s?.modelSHA256??null,status:run.status,caseId:s?.caseId??null,
  units:{length:'m',translation:'m',rotation:'rad',force:'N',moment:'N m',stress:'Pa',pressure:'Pa'},
  coverage:{mapped:run.prepared,unmapped:run.unmapped,partialScopeSource:run.partialScopeSource},
  gaps:run.gaps,frameIssues:run.frameIssues,boundaryReview:run.result?.boundaryReview??null,
  independentVerticalBalance:audit,independentGlobalWrench:wrench,solverExecution:s?.execution??null,
  analysisRequest:request,analysisResult:s,
  ...(openingActions.length?{openingFrameActions:openingActions}:{}),
  limitations:s?[...s.limitations,...run.result.limitations]:['No successful coupled solution; numerical result schedules are unavailable.'],
  wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false
 };
 // Use the same JSON representation for in-memory and exported receipts (including -0).
 checkJSON(candidate);
 const report=JSON.parse(JSON.stringify(candidate));
 const prefix=[report.projectSHA256,report.sourceRevision,report.modelSHA256,report.caseId];
 const files={'calculation-report.json':JSON.stringify(report,null,2)+'\n','gaps.csv':preparedBimBuildingGapCSV(run)};
 if(s){
  files['frame-nodes.csv']=csv([['projectSHA256','sourceRevision','modelSHA256','caseId','nodeId','xM','yM','zM','uxM','uyM','uzM','rxRad','ryRad','rzRad','RxN','RyN','RzN','MxNm','MyNm','MzNm'],...s.frameNodes.map(n=>[...prefix,n.id,...n.position,...n.displacement,...n.reaction])]);
  files['frame-members.csv']=csv([['projectSHA256','sourceRevision','modelSHA256','caseId','memberId','objectId','from','to','localFx1N','localFy1N','localFz1N','localMx1Nm','localMy1Nm','localMz1Nm','localFx2N','localFy2N','localFz2N','localMx2Nm','localMy2Nm','localMz2Nm'],...s.frameMembers.map(n=>[...prefix,n.id,n.objectId,n.from,n.to,...n.localEndForces])]);
  if(openingActions.length)files['opening-frame-actions.csv']=csv([['projectSHA256','sourceRevision','modelSHA256','caseId','openingObjectId','hostWallObjectId','wallId','wallObjectSHA256','memberId','objectId','incidentFrameNodeIds','localAxesJSON','localFx1N','localFy1N','localFz1N','localMx1Nm','localMy1Nm','localMz1Nm','localFx2N','localFy2N','localFz2N','localMx2Nm','localMy2Nm','localMz2Nm'],...report.openingFrameActions.flatMap(o=>o.members.map(m=>[...prefix,o.openingObjectId,o.hostWallObjectId,o.wallId,o.wallObjectSHA256,m.id,m.objectId,m.incidentFrameNodeIds.join(';'),JSON.stringify(m.localAxes),...m.localEndForces]))]);
  files['vertical-balance.csv']=csv([['projectSHA256','sourceRevision','modelSHA256','caseId','appliedVerticalN','supportVerticalN','errorN','relativeError'],[...prefix,audit.appliedVerticalN,audit.supportVerticalN,audit.errorN,audit.relativeError]]);
 }
 return {report,reportSHA256:await hashJSON(report),files};
}
