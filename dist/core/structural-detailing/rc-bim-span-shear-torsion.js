/** WP-011: current BIM nodal-only member actions against explicit constant signed resistance rule. */
import {buildBimCombinationRcReference} from './rc-bim-combination-reference.js';
import {checkJSON,plain,rows,id,text,finite,unique,hashJSON,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const axes=['Vy','Vz','T'];
export async function buildBimRcSpanShearTorsion(raw){
 const p=plain(structuredClone(checkJSON(raw)),['referenceRequest','expectedReferenceSHA256','resistances'],'BIM span shear torsion');
 const fresh=await buildBimCombinationRcReference(p.referenceRequest),r=fresh.report;
 if(fresh.reportSHA256!==p.expectedReferenceSHA256)fail('Stale or changed BIM RC reference');
 const mappings=rows(p.resistances,'explicit resistance mappings',256);unique(mappings.map(v=>id(v.memberId)),'resistance member IDs');
 const inputs=new Map(p.referenceRequest.members.map(v=>[v.memberId,v])),limits=new Map();
 for(const v of mappings){
  plain(v,['memberId','objectId','sectionSHA256','rule','source','Vy','Vz','T'],'resistance mapping');
  const s=inputs.get(v.memberId);
  if(!s||s.objectId!==v.objectId||await hashJSON(s.section)!==v.sectionSHA256)fail('Resistance host or section mismatch');
  if(v.rule!=='signed-linear-interaction')fail('Unsupported supplied resistance rule');
  const resistance={rule:v.rule,source:text(v.source,'whole-span rule applicability source',4000)};
  for(const k of axes){const a=plain(v[k],['positive','negative','source'],k);resistance[k]={positive:finite(a.positive,k+' positive magnitude',1e-9,1e15),negative:finite(a.negative,k+' negative magnitude',1e-9,1e15),source:text(a.source,k+' resistance source',4000),unit:k==='T'?'N*m':'N'};}
  limits.set(v.memberId,resistance);
 }
 const replay=new Map((r.replay?.members??[]).map(v=>[v.memberId,v])),checks=[],coverage=[];
 for(const c of r.coverage){
  const m=replay.get(c.memberId),resistance=limits.get(c.memberId);
  if(!m||!resistance){coverage.push({...c,rcStatus:c.status,shearTorsionStatus:!m?c.status:'missing-explicit-resistance',maxUtilization:null,fullSpanSuppliedRuleChecked:false});continue;}
  if(!m.actions.length||m.actions.length!==2*r.replay.selectedCaseIds.length)fail('Incomplete end-action coverage');
  const actions=[];
  for(const caseId of r.replay.selectedCaseIds){
   const pair=m.actions.filter(v=>v.caseId===caseId),a=pair.find(v=>v.station==='end-i'),b=pair.find(v=>v.station==='end-j');
   if(pair.length!==2||!a||!b||a.xM!==0||b.xM!==m.lengthM||a.caseModelSHA256!==b.caseModelSHA256)fail('Incomplete or mixed end actions');
   for(const v of [a,b]){const frameActionsSI=v.frameActionsSI;
    if(axes.some(k=>!Number.isFinite(frameActionsSI[k])))fail('Nonfinite shear/torsion action');
    const ratios=Object.fromEntries(axes.map(k=>[k,Math.abs(frameActionsSI[k])/resistance[k][frameActionsSI[k]>=0?'positive':'negative']]));
    const utilization=axes.reduce((n,k)=>n+ratios[k],0);if(!Number.isFinite(utilization))fail('Nonfinite interaction');
    actions.push({caseId,caseModelSHA256:v.caseModelSHA256,station:v.station,xM:v.xM,frameActionsSI,ratios,utilization,withinSuppliedRule:utilization<=1});
   }
  }
  // Existing fresh nodal-only replay establishes constant shear/torsion; the
  // signed linear interaction is convex, so its maximum is at an endpoint.
  const controllingAction=actions.reduce((a,b)=>b.utilization>a.utilization?b:a);
  const shearTorsionStatus=controllingAction.withinSuppliedRule?'within-supplied-rule':'requires-correction';
  checks.push({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,lengthM:m.lengthM,resistance,actions,controllingAction,maxUtilization:controllingAction.utilization,shearTorsionStatus,fullSpanSuppliedRuleChecked:true});
  coverage.push({...c,rcStatus:c.status,shearTorsionStatus,maxUtilization:controllingAction.utilization,fullSpanSuppliedRuleChecked:true});
 }
 const report={format:'tensorarchitect-bim-rc-span-shear-torsion',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,referenceSHA256:fresh.reportSHA256,combinationResultSHA256:r.combinationResultSHA256??null,inputSHA256:await hashJSON(p),coverage,checks,upstreamGaps:r.upstreamGaps,wholeBuildingVerified:false,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,limitations:['Fresh static nodal-only coupled replay; constant supplied signed linear shear/torsion rule over each mapped member. No resistance magnitudes or applicability inferred.','This is a conditional comparison, not RC capacity, axial/bending interaction, anchorage, stability, seismic detailing or code compliance. Missing and unproven mappings remain explicit.']};
 checkJSON(report);
 const files={'span-shear-torsion.json':JSON.stringify(report,null,2)+'\n','span-shear-torsion-coverage.csv':csv([['projectSHA256','sourceRevision','objectId','memberId','levelId','rcStatus','shearTorsionStatus','maxUtilization','fullSpanSuppliedRuleChecked'],...coverage.map(v=>[r.projectSHA256,r.sourceRevision,v.objectId,v.memberId,v.levelId,v.rcStatus,v.shearTorsionStatus,v.maxUtilization,v.fullSpanSuppliedRuleChecked])]),'span-shear-torsion-actions.csv':csv([['memberId','objectId','sectionSHA256','caseId','caseModelSHA256','station','xM','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm','utilization'],...checks.flatMap(m=>m.actions.map(a=>[m.memberId,m.objectId,m.sectionSHA256,a.caseId,a.caseModelSHA256,a.station,a.xM,...['N','Vy','Vz','T','My','Mz'].map(k=>a.frameActionsSI[k]),a.utilization]))])};
 return {report,reportSHA256:await hashJSON(report),files};
}
