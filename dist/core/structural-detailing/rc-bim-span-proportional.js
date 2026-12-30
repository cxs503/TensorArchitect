/** Discrete interior N/M proportional trials; never a resistance or release. */
import {buildBimCombinationRcSpanReference} from './rc-bim-span-reference.js';
import {probeProportionalBiaxialDemand} from './rc-reviewed-coupled-biaxial.js';
import {checkJSON,plain,rows,text,finite,hashJSON,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
export async function buildBimRcSpanProportional(raw){
 const p=plain(structuredClone(checkJSON(raw)),['referenceRequest','fractions','expectedSpanSHA256','factors','factorSource'],'BIM span proportional');
 const factors=rows(p.factors,'trial factors',8).map(v=>finite(v,'trial factor',1,4));
 if(factors.length<2||factors[0]!==1||factors.some((v,i)=>i&&v<=factors[i-1]))fail('Explicit increasing trial factors starting at 1 required');
 const factorSource=text(p.factorSource,'factor source',4000);
 const fresh=await buildBimCombinationRcSpanReference(p.referenceRequest,p.fractions),r=fresh.report;
 if(fresh.reportSHA256!==p.expectedSpanSHA256)fail('Stale or changed span reference');
 if(r.records.length*factors.length>1024)fail('Interior proportional trial budget exceeded');
 const sections=new Map(p.referenceRequest.members.map(v=>[v.memberId,v])),actions=[];
 for(const a of r.records){
  const s=sections.get(a.memberId);
  if(!s||s.objectId!==a.objectId||await hashJSON(s.section)!==a.sectionSHA256)fail('Span section mapping changed');
  const ray=await probeProportionalBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:a.memberId,objectId:a.objectId,sourceResultSHA256:r.combinationResultSHA256,section:s.section,demand:a.demand},factors);
  if(await hashJSON(ray.baseResult)!==await hashJSON(a.sectionalCheck))fail('Interior base witness mismatch');
  const baseStatus=ray.zeroDemand?'zero-demand-no-ray':ray.baseResult.converged?'admissible-equilibrium-witness':ray.stressBound.necessaryBoundExceeded?'excluded-by-necessary-bound':'equilibrium-not-demonstrated';
  const trials=[{factor:1,status:baseStatus,demand:a.demand,stressBound:ray.stressBound,result:ray.baseResult},...ray.trials];
  actions.push({memberId:a.memberId,objectId:a.objectId,sectionSHA256:a.sectionSHA256,caseId:a.caseId,caseModelSHA256:a.caseModelSHA256,fraction:a.fraction,xM:a.xM,frameActionsSI:a.frameActionsSI,zeroDemand:ray.zeroDemand,largestDemonstratedFactor:ray.largestDemonstratedFactor,trials});
 }
 const coverage=r.coverage.map(c=>{const group=actions.filter(a=>a.memberId===c.memberId&&a.objectId===c.objectId),nonzero=group.filter(a=>!a.zeroDemand);return {...c,trialCount:group.reduce((n,a)=>n+a.trials.length,0),proportionalStatus:!group.length?c.interiorStatus:group.some(a=>a.trials.some(t=>t.status==='excluded-by-necessary-bound'))?'necessary-bound-exceeded-at-trial':group.some(a=>a.trials.some(t=>t.status==='equilibrium-not-demonstrated'))?'trial-equilibrium-not-demonstrated':!nonzero.length?'zero-demand-no-ray':'discrete-trials-demonstrated',minimumDemonstratedTrialFactor:nonzero.length&&nonzero.every(a=>a.largestDemonstratedFactor!==null)?Math.min(...nonzero.map(a=>a.largestDemonstratedFactor)):null};});
 const report={format:'tensorarchitect-bim-rc-span-proportional',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,combinationResultSHA256:r.combinationResultSHA256,spanSHA256:fresh.reportSHA256,inputSHA256:await hashJSON(p),factors,factorSource,fractions:r.fractions,coverage,actions,upstreamGaps:r.upstreamGaps,wholeBuildingVerified:false,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,limitations:['Discrete interior proportional equilibrium trials on simultaneous N/Mx/My only; no ultimate capacity, continuous proof, safety factor, code resistance or release. Failed inversions are unknown. Zero demand has no meaningful ray.','Static nodal-only member replay; no shear/torsion interaction, anchorage, stability or seismic check. Missing mappings remain explicit.']};
 checkJSON(report);
 const files={'span-proportional.json':JSON.stringify(report,null,2)+'\n','span-proportional.csv':csv([['sourceRevision','spanSHA256','memberId','objectId','caseId','caseModelSHA256','fraction','xM','factor','status','N_kN','Mx_kNm','My_kNm','necessaryUpperFactor'],...actions.flatMap(a=>a.trials.map(t=>[r.sourceRevision,fresh.reportSHA256,a.memberId,a.objectId,a.caseId,a.caseModelSHA256,a.fraction,a.xM,t.factor,t.status,t.demand.axialKN,t.demand.momentXKNm,t.demand.momentYKNm,t.stressBound.upperFactor]))])};
 return {report,reportSHA256:await hashJSON(report),files};
}
