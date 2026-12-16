/** Replayed simultaneous frame actions -> discrete biaxial section equilibrium witnesses. */
import {runFrame3DLoadCombinations} from '../structural-frame3d.js';
import {solveRcBiaxialDemand} from './rc-biaxial-demand.js';
import {checkJSON,plain,choice,id,text,finite,hashJSON} from '../production-data.js';
const fail=message=>{throw new RangeError(message);};
const digest=(v,label)=>{if(typeof v!=='string'||! /^[0-9a-f]{64}$/.test(v))fail('Invalid '+label+' SHA-256');return v;};
const axes=['+y','-y','+z','-z'];
// Frame tension-positive: My=integral(z*sigma), Mz=-integral(y*sigma).
// RC compression-positive: Mx=integral(y_section*sigma_c), My=integral(x_section*sigma_c).
function weightedMoment(a,raw){return (a[0]==='+'?1:-1)*(a[1]==='y'?raw.Mz:-raw.My)/1000;}
function actionsAt(m,x){const e=m.localEndForces,[qx,qy,qz]=m.uniformLoad.forcePerLength,qt=m.uniformLoad.torsionPerLength;return {N:-e[0]-qx*x,Vy:e[1]+qy*x,Vz:e[2]+qz*x,T:-e[3]-qt*x,My:-e[4]-e[2]*x-qz*x*x/2,Mz:-e[5]+e[1]*x+qy*x*x/2};}
export async function replayRcFrameBiaxial(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','frameModel','samplesPerMember','expectedSourceModelSHA256','expectedSourceRevision','expectedCalculationSHA256','memberId','objectId','sectionId','selection','sectionAxes','basis','section','circularBars'],'RC frame biaxial replay');
 if(p.format!=='tensorarchitect-rc-frame-biaxial-replay'||p.schemaVersion!==1)fail('Unsupported format');
 const memberId=id(p.memberId),objectId=id(p.objectId),sectionId=id(p.sectionId),selection=choice(p.selection,['load-cases','combinations'],'selection'),basis=text(p.basis,'reviewed centroid and section orientation basis',4000);
 const map=plain(p.sectionAxes,['x','y'],'section axes'),xAxis=choice(map.x,axes,'section x axis'),yAxis=choice(map.y,axes,'section y axis');if(xAxis[1]===yAxis[1])fail('Section axes must be orthogonal signed frame transverse axes');
 const expectedModel=digest(p.expectedSourceModelSHA256,'source model'),expectedCalculation=digest(p.expectedCalculationSHA256,'calculation'),revision=finite(p.expectedSourceRevision,'source revision',0,Number.MAX_SAFE_INTEGER),samples=finite(p.samplesPerMember,'samples per member',2,40);
 if(!Number.isSafeInteger(revision)||!Number.isSafeInteger(samples))fail('Integer revision and sample count required');
 const r=runFrame3DLoadCombinations(p.frameModel,{samplesPerMember:samples,residualTolerance:1e-8});
 if(r.sourceModelHash!==expectedModel||r.sourceRevision!==revision)fail('Stale or missing current model identity');
 if(r.status!=='calculated'||!r.converged)fail('Frame calculation failed or requires review');
 const calculatedHash=await hashJSON(r);if(calculatedHash!==expectedCalculation)fail('Frame calculation SHA-256 mismatch');
 const member=r.input.members.find(m=>m.id===memberId);if(!member||member.objectId!==objectId||member.sectionId!==sectionId)fail('Member/object/section identity mismatch');
 const cases=selection==='load-cases'?r.loadCases:r.combinations;if(!cases.length)fail('No cases in selected basis');
 const actions=[];
 for(const c of cases){
  const m=c.members.find(v=>v.id===memberId),extrema=Object.values(m.sectionForceExtrema).flatMap(e=>[e.min.x,e.max.x]),stations=[...new Set([0,m.length,...m.samples.map(s=>s.x),...extrema])].sort((a,b)=>a-b);
  for(const x of stations){const raw=actionsAt(m,x);if(!Object.values(raw).every(Number.isFinite))fail('Nonfinite station actions');
   const station=x===0?'end-i':x===m.length?'end-j':'interior',demand={axialKN:-raw.N/1000,momentXKNm:weightedMoment(yAxis,raw),momentYKNm:weightedMoment(xAxis,raw),source:('Frame '+c.selection.id+' @ '+x+' m; '+c.selection.source).slice(0,4000)};
   actions.push({id:'check-'+actions.length,selection:structuredClone(c.selection),station,xM:x,localAxes:m.localAxes,frameActionsSI:raw,demand});
   if(actions.length>512)fail('Discrete section check resource limit (512 stations); split selected frame calculations');
  }
 }
 for(const a of actions){a.sectionalCheck=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId,objectId,sourceResultSHA256:calculatedHash,section:p.section,demand:a.demand,...(Object.hasOwn(p,'circularBars')?{circularBars:p.circularBars}:{})});}
 const unproven=actions.filter(a=>!a.sectionalCheck.converged);
 return {format:'tensorarchitect-rc-frame-biaxial-replay-result',schemaVersion:1,status:unproven.length?'station-equilibrium-not-demonstrated':'discrete-equilibrium-witnesses',scope:'explicit static frame; discrete simultaneous axial and biaxial moment witnesses',memberId,objectId,sectionId,sourceModelSHA256:expectedModel,sourceRevision:revision,sourceCalculationSHA256:calculatedHash,inputSHA256:await hashJSON(p),selection,sectionAxes:{x:xAxis,y:yAxis},basis,samplesPerMember:samples,selectedCaseIds:cases.map(c=>c.selection.id),unselectedCaseIds:(selection==='load-cases'?r.combinations:r.loadCases).map(c=>c.selection.id),actions,unprovenActionIds:unproven.map(a=>a.id),maxScaledResidual:Math.max(...actions.map(a=>a.sectionalCheck.maxScaledResidual)),fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Explicit signed frame transverse axes; supplied section geometry, centroid alignment and material mapping require review. Current BIM source digest is caller-provided, not independently retrieved.','Endpoints, native frame samples and exact individual force extrema are checked with simultaneous actions of each selected case, never a componentwise synthetic envelope. No continuous member interval guarantee or utilization ranking.','Variable axial force from uniform loads is retained. Shear and torsion actions are reported but not checked. Equilibrium witnesses are not capacity surfaces, stability, code or detailing checks; an unsuccessful search is not proof of infeasibility.']};
}
