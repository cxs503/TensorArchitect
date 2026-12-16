/** Diagnostic discrete equilibrium witnesses, never a resistance or drawing release. */
import {buildReviewedCoupledLongitudinalCandidate} from './rc-reviewed-coupled-longitudinal.js';
import {solveRcBiaxialDemand} from './rc-biaxial-demand.js';
import {hashJSON,finite} from '../production-data.js';
import {evaluateRcBiaxialStrain} from './rc-biaxial-strain.js';
const maps={'+z':[0,-1,1,0],'-z':[0,1,-1,0],'+y':[1,0,0,1],'-y':[-1,0,0,-1]};

// Necessary component bounds under the supplied capped stresses, not an interaction surface.
// Concrete contributes compression only; ignoring displaced concrete in moments is conservative.
export function boundProportionalBiaxialDemand(section,demand){
 const zero=evaluateRcBiaxialStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,strain:{center:0,gradientXPerMm:0,gradientYPerMm:0,source:'Stress bound section validation'}});
 const {widthMm:b,depthMm:h,concrete,steel,patches}=section,fc=concrete.strengthMPa,fy=steel.yieldMPa;
 const absMean=(c,w)=>{const l=c-w/2,r=c+w/2;return l>=0||r<=0?Math.abs(c):(l*l+r*r)/(2*w);};
 const steelFirst=(axis,size)=>patches.reduce((s,p)=>s+p.widthMm*p.depthMm*absMean(p[axis],p[size]),0);
 const caps={compressionKN:(fc*zero.concreteAreaMm2+fy*zero.steelAreaMm2)/1000,tensionKN:fy*zero.steelAreaMm2/1000,momentXKNm:(fc*b*h*h/8+fy*steelFirst('yMm','depthMm'))/1e6,momentYKNm:(fc*h*b*b/8+fy*steelFirst('xMm','widthMm'))/1e6};
 const keys=['axialKN','momentXKNm','momentYKNm'];
 const v=keys.map(k=>finite(demand?.[k],k,-1e12,1e12));
 const bounds=[v[0]>=0?caps.compressionKN:caps.tensionKN,caps.momentXKNm,caps.momentYKNm];
 const ratios=v.map((x,i)=>{const r=x===0?null:bounds[i]/Math.abs(x);return Number.isFinite(r)?r:null;});
 const active=ratios.filter(x=>x!==null);
 const upperFactor=active.length?Math.min(...active):null;
 const outside=upperFactor!==null&&upperFactor<1-1e-10;
 return {caps,componentUpperFactors:Object.fromEntries(keys.map((k,i)=>[k,ratios[i]])),upperFactor,necessaryBoundExceeded:outside,engineeringApproved:false,limitations:['Necessary stress-cap bounds for proportional N/Mx/My along this exact demand ray; not sufficient for feasibility, not a safety factor, not an ultimate interaction surface or code check. Null factor denotes zero demand or floating-point overflow. Numerical roundoff margin applied to exceedance only.']};
}


/** Discrete admissible witnesses along one exact simultaneous demand ray.
 *  Failed trials are unknown, not infeasible; no monotonicity or ultimate-capacity claim.
 */
export async function probeProportionalBiaxialDemand(input,factors=[1,1.25]){
 if(!Array.isArray(factors)||factors.length<1||factors.length>8||factors[0]!==1)throw new RangeError('Ray factors must start at one');
 factors=factors.map((v,i)=>finite(v,'ray factor '+i,1,4));
 if(factors.some((v,i)=>i&&v<=factors[i-1]))throw new RangeError('Ray factors must strictly increase');
 const request=structuredClone(input);
 const baseResult=await solveRcBiaxialDemand(request);
 const {section,demand}=request,keys=['axialKN','momentXKNm','momentYKNm'];
 const stressBound=boundProportionalBiaxialDemand(section,demand);
 const zeroDemand=keys.every(k=>demand[k]===0);
 const trials=[];
 let largestDemonstratedFactor=!zeroDemand&&baseResult.converged?1:null;
 if(baseResult.converged&&stressBound.necessaryBoundExceeded)throw new Error('Equilibrium contradicts necessary stress bound');
 if(!zeroDemand)for(const factor of factors.slice(1)){
  const scaled={...demand};
  for(const k of keys)scaled[k]=finite(demand[k]*factor,k,-1e12,1e12);
  const bound=boundProportionalBiaxialDemand(section,scaled);
  if(bound.necessaryBoundExceeded){trials.push({factor,status:'excluded-by-necessary-bound',demand:scaled,stressBound:bound,result:null});continue;}
  const result=await solveRcBiaxialDemand({...request,demand:scaled});
  if(result.converged)largestDemonstratedFactor=factor;
  trials.push({factor,status:result.converged?'admissible-equilibrium-witness':'equilibrium-not-demonstrated',demand:scaled,stressBound:bound,result});
 }
 return {baseResult,zeroDemand,factors,stressBound,largestDemonstratedFactor,trials,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Largest demonstrated discrete trial factor only; not ultimate resistance, design reserve factor, or proof of intervening loads. Zero demand has no meaningful ray factor. No drawing or quantity release.']};
}

export async function diagnoseReviewedCoupledBiaxial(reviewed,current,input){
 const candidate=await buildReviewedCoupledLongitudinalCandidate(reviewed,current,input);
 const check=candidate.sectionCheck;
 // Compression-positive section moments: Mx=int(sigma*y), My=int(sigma*x).
 // The signed section axes are identical to the straight-bar candidate's local axes.
 const [a,b,c,d]=maps[check.compressionTop];
 const section={...input.section,patches:input.bars.map(v=>({id:v.id,xMm:v.xMm,yMm:input.section.depthMm/2-v.depthMm,widthMm:v.diameterMm*Math.sqrt(Math.PI)/2,depthMm:v.diameterMm*Math.sqrt(Math.PI)/2,source:input.basis}))};
 const actions=[];
 for(const v of check.actions){
  const {My,Mz}=v.frameActionsSI;
  const demand={axialKN:v.axialKN,momentXKNm:(a*Mz+b*My)/1000||0,momentYKNm:(c*Mz+d*My)/1000||0,source:'Reviewed '+v.combinationId+' '+v.end+' '+v.nodeId};
  const {baseResult:result,stressBound,...rayProbe}=await probeProportionalBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:check.memberId,objectId:check.objectId,sourceResultSHA256:check.sourceResultSHA256,section,demand});
  actions.push({id:v.id,combinationId:v.combinationId,end:v.end,nodeId:v.nodeId,frameActionsSI:v.frameActionsSI,demand,stressBound,result,rayProbe});
 }
 const binding={memberId:check.memberId,objectId:check.objectId,sourceRevision:check.sourceRevision,projectSHA256:check.projectSHA256,sourceResultSHA256:check.sourceResultSHA256,candidateInputSHA256:candidate.candidateInputSHA256,sectionSHA256:await hashJSON(section),actionSHA256:await hashJSON(actions)};
 return {format:'tensorarchitect-reviewed-coupled-biaxial-diagnostic',schemaVersion:1,binding,bindingSHA256:await hashJSON(binding),section,actions,witnessCount:actions.filter(v=>v.result.converged).length,actionCount:actions.length,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Discrete equilibrium with equal-area square steel patches at circular bar centroids; not a capacity surface, continuous interval proof, code check, geometry acceptance or release. No inference of infeasibility from failed inversion. Existing drawing and quantity gates unchanged.']};
}
