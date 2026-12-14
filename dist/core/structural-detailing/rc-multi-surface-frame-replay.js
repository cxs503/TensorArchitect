/** Fresh coupled combinations -> simultaneous discrete RC section demands. SI frame forces. */
import {solveMultiSurfaceLoadCombinations} from '../structural/multi-surface-load-combinations.js';
import {solveRcBiaxialDemand} from './rc-biaxial-demand.js';
import {checkJSON,plain,rows,unique,id,text,choice,finite,hashJSON,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const axes=['+y','-y','+z','-z'];
const digest=(v,label)=>{if(typeof v!=='string'||! /^[a-f0-9]{64}$/.test(v))fail('Invalid '+label+' SHA256');return v;};
const near=(a,b)=>Math.abs(a-b)<=1e-8*Math.max(Math.abs(a),Math.abs(b),1e-12);
const equilibrium=(a,b)=>Math.abs(a-b)<=1e-6+1e-8*Math.max(Math.abs(a),Math.abs(b));
const weight=(a,r)=>(a[0]==='+'?1:-1)*(a[1]==='y'?r.Mz:-r.My)/1000;
function stations(e,L){
 if(!Array.isArray(e)||e.length!==12)fail('Twelve local end forces required');
 e.forEach(v=>finite(v,'end force'));
 const i={N:-e[0],Vy:e[1],Vz:e[2],T:-e[3],My:-e[4],Mz:-e[5]};
 const j={N:e[6],Vy:-e[7],Vz:-e[8],T:e[9],My:e[10],Mz:e[11]};
 const expected={...i,My:i.My-i.Vz*L,Mz:i.Mz+i.Vy*L};
 if(!Object.keys(j).every(k=>equilibrium(j[k],expected[k])))fail('Unsupported or unbalanced nodal-only member end actions');
 return [{station:'end-i',xM:0,frameActionsSI:i},{station:'end-j',xM:L,frameActionsSI:j}];
}
export async function replayRcMultiSurfaceFrame(raw){
 checkJSON(raw);const p=plain(structuredClone(raw),['format','schemaVersion','combinationRequest','expectedCombinationInputSHA256','expectedCombinationResultSHA256','members'],'multi-surface RC replay');
 if(p.format!=='tensorarchitect-rc-multi-surface-frame-replay'||p.schemaVersion!==1)fail('Unsupported replay format');
 const inputDigest=digest(p.expectedCombinationInputSHA256,'combination input'),resultDigest=digest(p.expectedCombinationResultSHA256,'combination result');
 if(await hashJSON(p.combinationRequest)!==inputDigest)fail('Stale combination input');
 const r=await solveMultiSurfaceLoadCombinations(p.combinationRequest);
 if(r.inputSHA256!==inputDigest||await hashJSON(r)!==resultDigest)fail('Stale combination result');
 const f=r.results[0].request.model.frame,members=rows(p.members,'selected members',256);
 if(!members.length)fail('Explicit section mappings required');unique(members.map(m=>id(m.memberId)),'member mapping IDs');
 if(2*members.length*r.results.length>512)fail('Discrete station budget exceeded');
 const output=[];
 for(const m of members){
  plain(m,['memberId','objectId','sectionId','materialId','sectionAxes','basis','section'],'section mapping');
  const member=f.members.find(v=>v.id===id(m.memberId)),basis=text(m.basis,'section mapping basis',4000);
  if(!member||member.objectId!==id(m.objectId)||member.sectionId!==id(m.sectionId)||member.materialId!==id(m.materialId))fail('Member/object/section/material identity mismatch');
  const sec=f.sections.find(v=>v.id===member.sectionId),map=plain(m.sectionAxes,['x','y'],'section axes'),x=choice(map.x,axes,'x axis'),y=choice(map.y,axes,'y axis');
  if(x[1]===y[1])fail('Orthogonal signed transverse axes required');
  const b=finite(m.section.widthMm,'section width',50,10000)/1000,h=finite(m.section.depthMm,'section depth',50,10000)/1000;
  const ix=b*h**3/12,iy=h*b**3/12;
  if(!sec||!near(sec.A,b*h)||!near(sec.Iy,x[1]==='y'?ix:iy)||!near(sec.Iz,x[1]==='z'?ix:iy))fail('Explicit gross rectangular geometry does not match analysis section');
  const a=f.nodes.find(v=>v.id===member.from),z=f.nodes.find(v=>v.id===member.to),L=Math.hypot(...a.position.map((v,i)=>z.position[i]-v));
  if(!(L>0))fail('Invalid member length');
  const sectionSHA256=await hashJSON(m.section),actions=[];
  for(const c of r.results){
   const v=c.result.frameMembers.find(v=>v.id===member.id);
   if(!v||v.objectId!==member.objectId||v.from!==member.from||v.to!==member.to||c.result.modelSHA256!==c.request.expectedModelSHA256)fail('Coupled result identity mismatch');
   for(const s of stations(v.localEndForces,L)){
    const a=s.frameActionsSI,demand={axialKN:-a.N/1000,momentXKNm:weight(y,a),momentYKNm:weight(x,a),source:('Coupled '+c.id+' '+s.station+'; '+c.source).slice(0,4000)};
    const sectionalCheck=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:member.id,objectId:member.objectId,sourceResultSHA256:resultDigest,section:m.section,demand});
    actions.push({...s,caseId:c.id,caseModelSHA256:c.result.modelSHA256,localAxes:v.localAxes,demand,sectionalCheck});
   }
  }
  output.push({memberId:member.id,objectId:member.objectId,sectionId:member.sectionId,materialId:member.materialId,sectionSHA256,sectionAxes:{x,y},basis,lengthM:L,actions});
 }
 const omittedMemberIds=f.members.filter(v=>!output.some(m=>m.memberId===v.id)).map(v=>v.id);
 const unproven=output.flatMap(m=>m.actions.filter(a=>!a.sectionalCheck.converged).map(a=>({memberId:m.memberId,caseId:a.caseId,station:a.station})));
 return {format:'tensorarchitect-rc-multi-surface-frame-replay-result',schemaVersion:1,status:unproven.length?'section-equilibrium-not-demonstrated':'discrete-equilibrium-witnesses',inputSHA256:await hashJSON(p),sourceRevision:r.sourceRevision,sourceModelSHA256:r.sourceModelSHA256,combinationInputSHA256:inputDigest,combinationResultSHA256:resultDigest,selectedCaseIds:r.results.map(c=>c.id),omittedMemberIds,members:output,unproven,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,fullLengthVerified:false,limitations:['Fresh coupled static nodal-only combinations; no componentwise envelope synthesis. Both end stations, constant N/V/T and linearly varying M; continuous resistance not established.','Gross rectangular geometry checked against elastic analysis A/Iy/Iz; explicit section-axis, material and centroid mapping still requires engineering review. No stiffness/steel/self-weight feedback.','Existing biaxial solver proves discrete equilibrium witnesses only, not capacity. Shear/torsion recorded but not checked. No surface/foundation design, second-order, seismic, anchorage or engineering approval.']};
}
export function rcMultiSurfaceActionsCSV(r){
 return csv([['sourceRevision','sourceModelSHA256','combinationResultSHA256','memberId','objectId','sectionId','materialId','sectionSHA256','caseId','caseModelSHA256','station','xM','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm','RcN_kN','RcMx_kNm','RcMy_kNm','equilibriumWitness','maxScaledResidual'],...r.members.flatMap(m=>m.actions.map(a=>[r.sourceRevision,r.sourceModelSHA256,r.combinationResultSHA256,m.memberId,m.objectId,m.sectionId,m.materialId,m.sectionSHA256,a.caseId,a.caseModelSHA256,a.station,a.xM,...['N','Vy','Vz','T','My','Mz'].map(k=>a.frameActionsSI[k]),a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm,a.sectionalCheck.converged,a.sectionalCheck.maxScaledResidual]))]);
}
