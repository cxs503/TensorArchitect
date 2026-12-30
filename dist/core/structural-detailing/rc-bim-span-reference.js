/** WP-011: fresh BIM RC end witnesses -> nodal-only span demand and explicit interior witnesses.
 * This is a conditional equilibrium reference, never a continuous capacity or release check. */
import {buildBimCombinationRcReference} from './rc-bim-combination-reference.js';
import {solveRcBiaxialDemand} from './rc-biaxial-demand.js';
import {checkJSON,hashJSON,csv} from '../production-data.js';
const keys=['N','Vy','Vz','T','My','Mz'];
const fail=m=>{throw new RangeError(m);};
const near=(a,b)=>Math.abs(a-b)<=1e-6+1e-8*Math.max(Math.abs(a),Math.abs(b));
const weight=(axis,a)=>(axis[0]==='+'?1:-1)*(axis[1]==='y'?a.Mz:-a.My)/1000;
export async function buildBimCombinationRcSpanReference(raw,fractions){
 checkJSON(raw);checkJSON(fractions);raw=structuredClone(raw);fractions=structuredClone(fractions);
 if(!Array.isArray(fractions)||!fractions.length||fractions.length>16||fractions.some((v,i)=>!Number.isFinite(v)||v<=0||v>=1||(i>0&&v<=fractions[i-1])))fail('Explicit strictly increasing interior fractions in (0,1) required');
 if(!Array.isArray(raw.members)||!raw.combinationReport)fail('Explicit BIM RC request required');
 if(raw.members.length*(raw.combinationReport.combinations?.results?.length??0)*fractions.length>512)fail('Interior station budget exceeded');
 const ref=await buildBimCombinationRcReference(raw),r=ref.report,records=[],segments=[];
 const mappings=new Map(raw.members.map(m=>[m.memberId,m]));
 for(const m of r.replay?.members??[]){
  const section=mappings.get(m.memberId)?.section,L=m.lengthM;
  if(!section||await hashJSON(section)!==m.sectionSHA256||!Number.isFinite(L)||L<=0)fail('Span section or length binding mismatch');
  for(const caseId of r.replay.selectedCaseIds){
   const pair=m.actions.filter(a=>a.caseId===caseId),i=pair.find(a=>a.station==='end-i'),j=pair.find(a=>a.station==='end-j');
   if(pair.length!==2||!i||!j||i.xM!==0||j.xM!==L||i.caseModelSHA256!==j.caseModelSHA256)fail('Missing or mixed span end witnesses');
   const a=i.frameActionsSI,b=j.frameActionsSI,slope={N:0,Vy:0,Vz:0,T:0,My:-a.Vz,Mz:a.Vy};
   if(keys.some(k=>!Number.isFinite(a[k])||!Number.isFinite(b[k])||!near(a[k]+slope[k]*L,b[k])))fail('Unsupported or unbalanced nodal-only span');
   const binding={memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,caseId,caseModelSHA256:i.caseModelSHA256,lengthM:L,sectionAxes:m.sectionAxes};
   segments.push({...binding,startSI:a,endSI:b,slopePerM:slope,componentExtremaSI:Object.fromEntries(keys.map(k=>[k,{min:Math.min(a[k],b[k]),max:Math.max(a[k],b[k])}]))});
   for(const fraction of fractions){
    const xM=L*fraction,actions=Object.fromEntries(keys.map(k=>[k,a[k]+slope[k]*xM]));
    const demand={axialKN:-actions.N/1000,momentXKNm:weight(m.sectionAxes.y,actions),momentYKNm:weight(m.sectionAxes.x,actions),source:('Nodal-only span '+caseId+' fraction '+fraction+'; '+m.basis).slice(0,4000)};
    const sectionalCheck=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:m.memberId,objectId:m.objectId,sourceResultSHA256:r.combinationResultSHA256,section,demand});
    records.push({...binding,fraction,xM,frameActionsSI:actions,demand,sectionalCheck});
   }
  }
 }
 const coverage=r.coverage.map(c=>{const ss=segments.filter(v=>v.memberId===c.memberId),rr=records.filter(v=>v.memberId===c.memberId);return {...c,spanCount:ss.length,interiorCount:rr.length,interiorStatus:!ss.length?c.status:rr.some(v=>!v.sectionalCheck.converged)||c.status!=='discrete-equilibrium-witnesses'?'section-equilibrium-not-demonstrated':'discrete-interior-witnesses'};});
 const report={format:'tensorarchitect-bim-rc-span-reference',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,combinationReportSHA256:r.combinationReportSHA256,combinationResultSHA256:r.combinationResultSHA256,endReferenceSHA256:ref.reportSHA256,fractions,coverage,segments,records,upstreamGaps:r.upstreamGaps,wholeBuildingVerified:false,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,limitations:['Only the existing nodal-only static member model: constant N/V/T, affine bending moments; component extrema are not simultaneous design vectors.','Interior section equilibrium witnesses at explicitly selected fractions only. No continuous resistance, capacity, shear/torsion resistance, seismic detailing, anchorage or design release.','Unmapped and unproven members remain explicit. No physical support inference.']};
 checkJSON(report);
 const files={'rc-span-reference.json':JSON.stringify(report,null,2)+'\n','rc-span-actions.csv':csv([['projectSHA256','sourceRevision','combinationResultSHA256','memberId','objectId','sectionSHA256','caseId','caseModelSHA256','fraction','xM','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm','equilibriumWitness','maxScaledResidual'],...records.map(v=>[r.projectSHA256,r.sourceRevision,r.combinationResultSHA256,v.memberId,v.objectId,v.sectionSHA256,v.caseId,v.caseModelSHA256,v.fraction,v.xM,...keys.map(k=>v.frameActionsSI[k]),v.sectionalCheck.converged,v.sectionalCheck.maxScaledResidual])])};
 return {report,reportSHA256:await hashJSON(report),files};
}
