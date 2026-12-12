/** Exact span envelope for an explicitly supplied convex shear/torsion resistance rule.
 * Not an RC resistance model, detailing algorithm, or regulatory check.
 */
import {runFrame3DLoadCombinations} from '../structural-frame3d.js';
import {checkJSON,plain,choice,id,text,finite,hashJSON} from '../production-data.js';
const fail=message=>{throw new RangeError(message);};
const digest=(v,label)=>{if(typeof v!=='string'||! /^[0-9a-f]{64}$/.test(v))fail('Invalid '+label+' SHA-256');return v;};
const axes=['Vy','Vz','T'];
function actionsAt(m,x){const e=m.localEndForces,[qx,qy,qz]=m.uniformLoad.forcePerLength,qt=m.uniformLoad.torsionPerLength;return {N:-e[0]-qx*x,Vy:e[1]+qy*x,Vz:e[2]+qz*x,T:-e[3]-qt*x,My:-e[4]-e[2]*x-qz*x*x/2,Mz:-e[5]+e[1]*x+qy*x*x/2};}
export async function checkRcFrameShearTorsion(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','frameModel','samplesPerMember','expectedSourceModelSHA256','expectedSourceRevision','expectedCalculationSHA256','memberId','objectId','sectionId','selection','resistance'],'RC frame shear torsion');
 if(p.format!=='tensorarchitect-rc-frame-shear-torsion'||p.schemaVersion!==1)fail('Unsupported format');
 const memberId=id(p.memberId),objectId=id(p.objectId),sectionId=id(p.sectionId),selection=choice(p.selection,['load-cases','combinations'],'selection');
 const expectedModel=digest(p.expectedSourceModelSHA256,'model'),expectedCalculation=digest(p.expectedCalculationSHA256,'calculation'),revision=finite(p.expectedSourceRevision,'revision',0,Number.MAX_SAFE_INTEGER),samples=finite(p.samplesPerMember,'samples',2,40);
 if(!Number.isSafeInteger(revision)||!Number.isSafeInteger(samples))fail('Integer revision and samples required');
 const resistance=plain(p.resistance,['rule','source','Vy','Vz','T'],'resistance');
 if(resistance.rule!=='signed-linear-interaction')fail('Only explicitly supplied signed linear interaction is supported');
 const ruleSource=text(resistance.source,'reviewed rule and whole-span applicability source',4000),limits={};
 for(const axis of axes){const a=plain(resistance[axis],['positive','negative','source'],axis);limits[axis]={positive:finite(a.positive,axis+' positive magnitude',1e-9,1e15),negative:finite(a.negative,axis+' negative magnitude',1e-9,1e15),source:text(a.source,axis+' resistance source',4000),unit:axis==='T'?'N*m':'N'};}
 const r=runFrame3DLoadCombinations(p.frameModel,{samplesPerMember:samples,residualTolerance:1e-8});
 if(r.sourceModelHash!==expectedModel||r.sourceRevision!==revision)fail('Stale or missing source model');
 if(r.status!=='calculated'||!r.converged)fail('Frame calculation failed or requires review');
 const actualHash=await hashJSON(r);if(actualHash!==expectedCalculation)fail('Calculation SHA-256 mismatch');
 const member=r.input.members.find(m=>m.id===memberId);if(!member||member.objectId!==objectId||member.sectionId!==sectionId)fail('Member/object/section identity mismatch');
 const cases=selection==='load-cases'?r.loadCases:r.combinations;if(!cases.length)fail('No selected cases');
 const actions=[];
 for(const c of cases){const m=c.members.find(v=>v.id===memberId);if(!m||!(m.length>0))fail('Missing member result');
  // Each signed normalized absolute affine action is max(v/R+, -v/R-), convex in x.
  // Their sum is convex, so either endpoint attains the maximum on a closed interval.
  for(const x of [0,m.length]){const raw=actionsAt(m,x);if(!Object.values(raw).every(Number.isFinite))fail('Nonfinite actions');
   const ratios=Object.fromEntries(axes.map(k=>[k,Math.abs(raw[k])/limits[k][raw[k]>=0?'positive':'negative']]));const utilization=axes.reduce((s,k)=>s+ratios[k],0);if(!Number.isFinite(utilization))fail('Nonfinite interaction');
   actions.push({selection:structuredClone(c.selection),station:x===0?'end-i':'end-j',xM:x,localAxes:structuredClone(m.localAxes),frameActionsSI:raw,ratios,utilization,withinSuppliedRule:utilization<=1});
  }
 }
 const controllingAction=actions.reduce((a,b)=>b.utilization>a.utilization?b:a);
 return {format:'tensorarchitect-rc-frame-shear-torsion-result',schemaVersion:1,status:controllingAction.withinSuppliedRule?'within-supplied-rule':'requires-correction',scope:'explicit static prismatic frame; exact affine shear/torsion span envelope for constant supplied convex rule',memberId,objectId,sectionId,sourceModelSHA256:expectedModel,sourceRevision:revision,sourceCalculationSHA256:actualHash,inputSHA256:await hashJSON(p),selection,selectedCaseIds:cases.map(c=>c.selection.id),unselectedCaseIds:(selection==='load-cases'?r.combinations:r.loadCases).map(c=>c.selection.id),resistance:{rule:resistance.rule,source:ruleSource,...limits},actions,controllingAction,maxUtilization:controllingAction.utilization,fullSpanSuppliedRuleChecked:true,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Resistance magnitudes and rule applicability are explicit caller-supplied reviewed inputs, not verified capacities or code formulas. No automatic load factors.','Constant resistance and uniform loads only; no axial/bending interaction, reinforcement sizing, anchorage, cracking, fatigue, seismic detailing or warping torsion. Simultaneous axial and bending actions retained but not checked.','Source BIM digest compared to replay metadata, not independently retrieved. Strict floating-point comparison at unity; no allowance or engineering safety certification.']};
}
