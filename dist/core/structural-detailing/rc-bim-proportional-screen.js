/** Same-revision BIM frame N/Mx/My proportional trial screen. Not a design resistance. */
import {buildBimCombinationRcReference} from './rc-bim-combination-reference.js';
import {probeProportionalBiaxialDemand} from './rc-reviewed-coupled-biaxial.js';
import {checkJSON,plain,rows,text,finite,hashJSON,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const pack=async (factor,status,demand,stressBound,result)=>({factor,status,demand,stressBound,resultSHA256:result?await hashJSON(result):null,maxScaledResidual:result?.maxScaledResidual??null,strain:result?.witness?.strain??null});
export async function buildBimRcProportionalScreen(raw){
 const p=plain(structuredClone(checkJSON(raw)),['referenceRequest','expectedReferenceSHA256','factors','factorSource'],'BIM proportional screen');
 const factors=rows(p.factors,'explicit proportional factors',8).map((v,i)=>finite(v,'factor '+i,1,4)),factorSource=text(p.factorSource,'factor source',4000);
 if(factors.length<2||factors[0]!==1||factors.some((v,i)=>i&&v<=factors[i-1]))fail('Explicit strictly increasing factors starting at 1 required');
 const fresh=await buildBimCombinationRcReference(p.referenceRequest),r=fresh.report;
 if(fresh.reportSHA256!==p.expectedReferenceSHA256)fail('Stale or changed BIM RC reference');
 const members=r.replay?.members??[],sections=new Map(p.referenceRequest.members.map(v=>[v.memberId,v]));
 if(members.reduce((s,m)=>s+m.actions.length,0)*factors.length>2048)fail('Proportional trial budget exceeded');
 const actions=[],coverage=[];
 for(const row of r.coverage){
  const m=members.find(v=>v.memberId===row.memberId&&v.objectId===row.objectId),start=actions.length;
  if(!m){coverage.push({...row,rcStatus:row.status,actionCount:0,trialCount:0,screenedActionCount:0,minimumDemonstratedTrialFactor:null});continue;}
  const s=sections.get(m.memberId);
  if(!s||await hashJSON(s.section)!==m.sectionSHA256)fail('RC section mapping changed');
  for(const a of m.actions){
   const ray=await probeProportionalBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:m.memberId,objectId:m.objectId,sourceResultSHA256:r.combinationResultSHA256,section:s.section,demand:a.demand},factors);
   if(await hashJSON(ray.baseResult)!==await hashJSON(a.sectionalCheck))fail('Fresh proportional base witness mismatch');
   const baseStatus=ray.zeroDemand?'zero-demand-no-ray':ray.baseResult.converged?'admissible-equilibrium-witness':ray.stressBound.necessaryBoundExceeded?'excluded-by-necessary-bound':'equilibrium-not-demonstrated';
   const trials=[await pack(1,baseStatus,a.demand,ray.stressBound,ray.baseResult)];
   for(const t of ray.trials)trials.push(await pack(t.factor,t.status,t.demand,t.stressBound,t.result));
   actions.push({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,caseId:a.caseId,caseModelSHA256:a.caseModelSHA256,station:a.station,xM:a.xM,frameActionsSI:a.frameActionsSI,demand:a.demand,zeroDemand:ray.zeroDemand,largestDemonstratedFactor:ray.largestDemonstratedFactor,trials});
  }
  const group=actions.slice(start),nonzero=group.filter(a=>!a.zeroDemand),excluded=group.some(a=>a.trials.some(t=>t.status==='excluded-by-necessary-bound')),unknown=group.some(a=>a.trials.some(t=>t.status==='equilibrium-not-demonstrated'));
  const status=excluded?'necessary-bound-exceeded-at-trial':unknown?'trial-equilibrium-not-demonstrated':!nonzero.length?'zero-demand-no-ray':'discrete-trials-demonstrated';
  coverage.push({...row,rcStatus:row.status,status,actionCount:group.length,trialCount:group.reduce((n,a)=>n+a.trials.length,0),screenedActionCount:nonzero.length,minimumDemonstratedTrialFactor:nonzero.length&&nonzero.every(a=>a.largestDemonstratedFactor!==null)?Math.min(...nonzero.map(a=>a.largestDemonstratedFactor)):null});
 }
 const report={format:'tensorarchitect-bim-rc-proportional-screen',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,referenceSHA256:fresh.reportSHA256,combinationResultSHA256:r.combinationResultSHA256??null,inputSHA256:await hashJSON(p),factorSource,factors,coverage,upstreamGaps:r.upstreamGaps,actions,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,wholeBuildingVerified:false,quantityRelease:false,limitations:['Discrete proportional trial witnesses on the simultaneous end-station N/Mx/My vector only. Not an ultimate interaction surface, utilization, safety factor, full-length or continuous-load proof. Necessary stress-cap exclusions are not code resistance checks; inversion failures remain unknown.','Shear/torsion recorded only; no second order, seismic, wall/slab/foundation resistance, detailing or quantity release. Explicit trial factors are not inferred load combinations.']};
 checkJSON(report);
 const files={'proportional-screen.json':JSON.stringify(report,null,2)+'\n','proportional-coverage.csv':csv([['objectId','memberId','levelId','status','rcStatus','actions','trials','nonzeroActions','minimumDemonstratedTrialFactor','reason'],...coverage.map(v=>[v.objectId,v.memberId,v.levelId,v.status,v.rcStatus,v.actionCount,v.trialCount,v.screenedActionCount,v.minimumDemonstratedTrialFactor,v.reason??''])])};
 if(actions.length)files['proportional-trials.csv']=csv([['projectSHA256','sourceRevision','referenceSHA256','memberId','objectId','sectionSHA256','caseId','caseModelSHA256','station','factor','status','N_kN','Mx_kNm','My_kNm','necessaryUpperFactor','maxScaledResidual','resultSHA256'],...actions.flatMap(a=>a.trials.map(t=>[r.projectSHA256,r.sourceRevision,fresh.reportSHA256,a.memberId,a.objectId,a.sectionSHA256,a.caseId,a.caseModelSHA256,a.station,t.factor,t.status,t.demand.axialKN,t.demand.momentXKNm,t.demand.momentYKNm,t.stressBound.upperFactor,t.maxScaledResidual,t.resultSHA256]))]);
 return {report,reportSHA256:await hashJSON(report),files};
}
