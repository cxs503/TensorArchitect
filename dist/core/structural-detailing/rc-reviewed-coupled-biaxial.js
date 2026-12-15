/** Diagnostic discrete equilibrium witnesses, never a resistance or drawing release. */
import {buildReviewedCoupledLongitudinalCandidate} from './rc-reviewed-coupled-longitudinal.js';
import {solveRcBiaxialDemand} from './rc-biaxial-demand.js';
import {hashJSON} from '../production-data.js';
const maps={'+z':[0,-1,1,0],'-z':[0,1,-1,0],'+y':[1,0,0,1],'-y':[-1,0,0,-1]};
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
  const result=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:check.memberId,objectId:check.objectId,sourceResultSHA256:check.sourceResultSHA256,section,demand});
  actions.push({id:v.id,combinationId:v.combinationId,end:v.end,nodeId:v.nodeId,frameActionsSI:v.frameActionsSI,demand,result});
 }
 const binding={memberId:check.memberId,objectId:check.objectId,sourceRevision:check.sourceRevision,projectSHA256:check.projectSHA256,sourceResultSHA256:check.sourceResultSHA256,candidateInputSHA256:candidate.candidateInputSHA256,sectionSHA256:await hashJSON(section),actionSHA256:await hashJSON(actions)};
 return {format:'tensorarchitect-reviewed-coupled-biaxial-diagnostic',schemaVersion:1,binding,bindingSHA256:await hashJSON(binding),section,actions,witnessCount:actions.filter(v=>v.result.converged).length,actionCount:actions.length,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Discrete equilibrium with equal-area square steel patches at circular bar centroids; not a capacity surface, continuous interval proof, code check, geometry acceptance or release. No inference of infeasibility from failed inversion. Existing drawing and quantity gates unchanged.']};
}
