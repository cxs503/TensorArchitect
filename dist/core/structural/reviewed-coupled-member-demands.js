/** Reviewed coupled static result -> simultaneous signed member-end demands.
 * This is a read-only handoff, not RC capacity design or engineering approval.
 * No component-wise mixed envelope may be interpreted as a physical load case.
 */
import {checkJSON,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const digest=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const label=v=>typeof v==='string'&&v.length>0;
const vector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const components=['Fx','Fy','Fz','Mx','My','Mz'];
function index(rows,name){
 if(!Array.isArray(rows)||!rows.length)fail('Missing '+name);
 const out=new Map();
 for(const row of rows){if(!row||!label(row.id)||out.has(row.id))fail('Duplicate or invalid '+name);out.set(row.id,row);}
 return out;
}
/** Pure extraction, NOT a digest verifier. Production callers use the async entry. */
export function extractSimultaneousMemberDemands(audit,combined){
 const members=index(audit.members,'reviewed member'),objects=new Set(),nodes=index(audit.nodes,'reviewed node');
 const cases=index(combined.results,'combination');
 const rows=[];
 for(const m of members.values()){
  if(!label(m.objectId)||objects.has(m.objectId)||!nodes.has(m.from)||!nodes.has(m.to)||m.from===m.to)fail('Invalid reviewed member identity or endpoints');
  objects.add(m.objectId);
 }
 for(const c of cases.values()){
  const result=c.result,request=c.request;
  if(!result||result.format!=='tensorarchitect-multi-surface-frame-result'||result.schemaVersion!==1||
   !['candidate-static-full-contact','candidate-static-fixed-base'].includes(result.status)||
   result.caseId!==c.id||result.modelSHA256!==request?.expectedModelSHA256||
   result.sourceRevision!==audit.sourceRevision||result.sourceModelSHA256!==audit.projectSHA256||
   request.expectedSourceRevision!==audit.sourceRevision||request.expectedSourceModelSHA256!==audit.projectSHA256||
   result.engineeringApproved!==false||result.readyForConstruction!==false)fail('Invalid or stale combination result '+c.id);
  const ex=result.execution;
  if(!ex||['freeBackwardError','forceResidual','momentResidual','energyResidual'].some(k=>!Number.isFinite(ex[k])||ex[k]<0||ex[k]>1e-8))fail('Unverified equilibrium '+c.id);
  const by=index(result.frameMembers,'solved member'),input=index(request.model?.frame?.members,'input member');
  if(by.size!==members.size||input.size!==members.size)fail('Member coverage differs '+c.id);
  for(const m of members.values()){
   const v=by.get(m.id),i=input.get(m.id);
   if(!v||!i||[v,i].some(x=>x.objectId!==m.objectId||x.from!==m.from||x.to!==m.to)||!eq(i.localY,m.localY))fail('Member identity or orientation differs '+m.id);
   if(!vector(v.localEndForces,12)||!Array.isArray(v.localAxes)||v.localAxes.length!==3||!v.localAxes.every(a=>vector(a,3)))fail('Invalid local force vector or axes '+m.id);
   for(let end=0;end<2;end++){
    const side=end?'to':'from',forces=v.localEndForces.slice(end*6,end*6+6);
    rows.push({memberId:m.id,objectId:m.objectId,end:side,nodeId:m[side],combinationId:c.id,localAxes:v.localAxes.map(a=>a.slice()),localEndActions:forces});
   }
  }
 }
 const controls=[];
 for(const m of members.values())for(const end of ['from','to']){
  const candidates=rows.filter(v=>v.memberId===m.id&&v.end===end);
  if(!candidates.every(v=>eq(v.localAxes,candidates[0].localAxes)))fail('Local axes differ between combinations '+m.id);
  for(let component=0;component<6;component++){
   const values=candidates.map(v=>v.localEndActions[component]);
   for(const [kind,target] of [['min',Math.min(...values)],['max',Math.max(...values)]]){
    const governing=candidates.filter(v=>v.localEndActions[component]===target);
    controls.push({memberId:m.id,objectId:m.objectId,end,component:components[component],kind,value:target,
     governingCombinationIds:governing.map(v=>v.combinationId)});
   }
  }
 }
 return {rows,controls,memberCount:members.size,combinationCount:cases.size};
}
/** Bind to the current explicitly supplied reference; verify stored audit and
 * combination bytes before extracting. Does not authenticate a reference or rerun the solver.
 */
export async function buildReviewedCoupledMemberDemands(reviewed,current){
 checkJSON(reviewed);checkJSON(current);
 const a=reviewed.audit,c=reviewed.combinations;
 if(reviewed.format!=='tensorarchitect-reviewed-floor-coupled-result'||reviewed.schemaVersion!==1||
  reviewed.stageCalculated!==true||reviewed.engineeringApproved!==false||reviewed.readyForConstruction!==false||
  !a||a.topologyReviewClear!==true||!Array.isArray(a.issues)||a.issues.length||
  c?.format!=='tensorarchitect-multi-surface-load-combinations-result'||c.schemaVersion!==1)fail('Reviewed coupled calculation required');
 if(!Number.isSafeInteger(current.sourceRevision)||current.sourceRevision<0||
  !['projectSHA256','auditSHA256','combinationInputSHA256','combinationResultSHA256'].every(k=>digest(current[k])&&reviewed[k]===current[k])||
  reviewed.sourceRevision!==current.sourceRevision||a.sourceRevision!==current.sourceRevision||
  a.projectSHA256!==current.projectSHA256||c.sourceRevision!==current.sourceRevision||
  c.sourceModelSHA256!==current.projectSHA256||c.inputSHA256!==current.combinationInputSHA256||
  await hashJSON(a)!==current.auditSHA256||await hashJSON(c)!==current.combinationResultSHA256)fail('Stale or changed reviewed result binding');
 if(!Array.isArray(c.results)||!c.results.length)fail('Missing combination results');
 for(const v of c.results)if(!v.request?.model||await hashJSON(v.request.model)!==v.request.expectedModelSHA256)fail('Changed solved model '+v.id);
 const extracted=extractSimultaneousMemberDemands(a,c);
 return {format:'tensorarchitect-reviewed-coupled-member-demands',schemaVersion:1,sourceRevision:current.sourceRevision,
  projectSHA256:current.projectSHA256,auditSHA256:current.auditSHA256,combinationInputSHA256:current.combinationInputSHA256,
  combinationResultSHA256:current.combinationResultSHA256,components,units:['N','N','N','N m','N m','N m'],...extracted,
  engineeringApproved:false,readyForConstruction:false,
  limitations:['Raw solver local signed end actions; no compression-positive or section-cut sign conversion.','Controls identify cases only; use the full corresponding row, never a mixed extreme vector.','No interior section demands, code combinations, RC capacity, reinforcement adoption or professional acceptance.']};
}
