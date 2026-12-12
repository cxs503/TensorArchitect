/** Exact static span/case envelope for explicit supplied shear/torsion limits, not an RC capacity model. */
import {recoverCoupledFootingActions} from '../structural/coupled-footing-actions.js';
import {checkJSON,plain,rows,unique,id,text,finite,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const digest=(v,label)=>{if(typeof v!=='string'||! /^[a-f0-9]{64}$/.test(v))fail('Invalid '+label+' SHA-256');return v;};
const axes=['Vy','Vz','T'],components=['N','Vy','Vz','T','My','Mz'];
// Called only after the complete recovery input has been validated and replayed.
// Remove ONLY the admitted explicit load fields. All other input values, provenance,
// element topology, ordering, contact mode, footing data and support identities must agree.
function basis(q){
 const m=structuredClone(q.model);delete m.frame.loadCases;
 for(const e of m.plate.elements)delete e.pressurePa;
 for(const n of m.wall.nodes){delete n.force;delete n.loadSource;}
 return {format:q.format,schemaVersion:q.schemaVersion,model:m,footings:q.footings,expectedSourceModelSHA256:q.expectedSourceModelSHA256,expectedSourceRevision:q.expectedSourceRevision};
}
export async function checkRcFootingShearTorsionEnvelope(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','expectedSourceModelSHA256','expectedSourceRevision','memberId','objectId','sectionId','resistance','cases'],'RC footing shear torsion envelope');
 if(p.format!=='tensorarchitect-rc-footing-shear-torsion-envelope'||p.schemaVersion!==1)fail('Unsupported format');
 const memberId=id(p.memberId),objectId=id(p.objectId),sectionId=id(p.sectionId),expectedModel=digest(p.expectedSourceModelSHA256,'source model'),revision=finite(p.expectedSourceRevision,'source revision',0,Number.MAX_SAFE_INTEGER);
 if(!Number.isSafeInteger(revision))fail('Integer revision required');
 const rule=plain(p.resistance,['rule','source',...axes],'resistance');if(rule.rule!=='signed-linear-interaction')fail('Only explicitly supplied signed linear interaction is supported');
 const ruleSource=text(rule.source,'reviewed rule and whole-span applicability source',4000),limits={};
 for(const k of axes){const a=plain(rule[k],['positive','negative','source'],k);limits[k]={positive:finite(a.positive,k+' positive magnitude',1e-9,1e15),negative:finite(a.negative,k+' negative magnitude',1e-9,1e15),source:text(a.source,k+' resistance source',4000),unit:k==='T'?'N*m':'N'};}
 const cases=rows(p.cases,'explicit independently solved cases',16);if(!cases.length)fail('At least one explicit case required');
 const caseIds=[],caseResults=[];let basisSHA256=null,control=null,materialId=null;
 for(const entry of cases){
  const c=plain(entry,['caseId','recoveryInput','expectedRecoverySHA256'],'case'),caseId=id(c.caseId),expected=digest(c.expectedRecoverySHA256,'recovery');caseIds.push(caseId);unique(caseIds,'case ID');
  const r=await recoverCoupledFootingActions(c.recoveryInput),actual=await hashJSON(r);
  if(r.status!=='partial-static-action-recovery'||r.sourceModelSHA256!==expectedModel||r.sourceRevision!==revision)fail('Stale or missing current model identity');
  if(actual!==expected)fail('Action recovery SHA-256 mismatch');if(r.loadCase.id!==caseId)fail('Case ID mismatch');
  const b=await hashJSON(basis(c.recoveryInput.feedbackInput));if(basisSHA256!==null&&b!==basisSHA256)fail('Cases differ in non-load structural/soil basis');basisSHA256=b;
  const m=r.frameMembers.find(v=>v.id===memberId);if(!m||m.objectId!==objectId||m.sectionId!==sectionId||!(m.lengthM>0))fail('Member/object/section identity mismatch');materialId=m.materialId;
  const i=m.sectionActionsAtI,j=m.sectionActionsAtJ;if(![...components.map(k=>i[k]),...components.map(k=>j[k])].every(Number.isFinite))fail('Nonfinite station actions');
  // The inherited solver rejects member distributed forces/torques and gravity.
  // The three recovered shear/torsion components are constant over this prismatic span.
  if(axes.some(k=>i[k]!==j[k]))fail('Nonconstant shear/torsion outside admitted exact span scope');
  const stations=[i,j].map((raw,n)=>{const ratios=Object.fromEntries(axes.map(k=>[k,Math.abs(raw[k])/limits[k][raw[k]>=0?'positive':'negative']])),utilization=axes.reduce((s,k)=>s+ratios[k],0);if(!Number.isFinite(utilization))fail('Nonfinite interaction');return {caseId,station:n?'end-j':'end-i',xM:n?m.lengthM:0,frameActionsSI:structuredClone(raw),ratios,utilization,withinSuppliedRule:utilization<=1};});
  const controllingAction=stations[0];if(control===null||controllingAction.utilization>control.utilization)control=controllingAction;
  caseResults.push({caseId,loadCase:structuredClone(r.loadCase),modelSHA256:r.modelSHA256,feedbackSHA256:r.feedbackSHA256,sourceRecoverySHA256:actual,contactMode:c.recoveryInput.feedbackInput.format,localAxes:structuredClone(m.localAxes),lengthM:m.lengthM,stations,controllingAction,maxUtilization:controllingAction.utilization});
 }
 return {format:'tensorarchitect-rc-footing-shear-torsion-envelope-result',schemaVersion:1,status:control.withinSuppliedRule?'within-supplied-rule':'requires-correction',scope:'explicit static soil-coupled prismatic member; exact constant shear/torsion for each admitted span and selected case',memberId,objectId,sectionId,materialId,sourceModelSHA256:expectedModel,sourceRevision:revision,basisSHA256,inputSHA256:await hashJSON(p),resistance:{rule:rule.rule,source:ruleSource,...limits},selectedCaseIds:caseIds,caseResults,controllingAction:control,maxUtilization:control.utilization,fullSpanSuppliedRuleChecked:true,allRequiredLoadCasesVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Only supplied, individually replayed static cases; no automatic load factors or combinations, and no superposition of unilateral contact results. The non-load model and footing inputs must be identical.','Reviewed constant signed shear/torsion limits and their linear interaction are supplied inputs, not validated RC resistance or a normative design formula. Axial force and bending moments are retained at both ends, not checked by this rule.','No full resistance interaction, stability, reinforcement sizing, fatigue, seismic detailing, real BIM independent retrieval, required-case completeness or professional approval. Strict floating-point comparison at unity.']};
}
