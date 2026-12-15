/** Conditional ideal hoop demand from reviewed simultaneous nodal-only member actions.
 * No normative design, force-transfer closure or adoption.
 */
import {screenRcClosedHoopShearTorsion} from './rc-closed-hoop-shear-torsion.js';
import {buildReviewedCoupledLongitudinalCandidate} from './rc-reviewed-coupled-longitudinal.js';
import {assembleReviewedClosedCage} from './rc-reviewed-coupled-cage.js';
import {checkJSON,plain,hashJSON,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const um=v=>{const n=Math.round(v*1000);if(!Number.isSafeInteger(n)||Math.abs(n-v*1000)>1e-6)fail('Micrometre precision required');return n;};
// Canonicalize exact zero only: signed nonzero forces and downstream limits are unchanged.
const canonicalZero=v=>v===0?0:v;
const maps={'+z':v=>[v.Vy,v.Vz],'-z':v=>[-v.Vy,-v.Vz],'+y':v=>[-v.Vz,v.Vy],'-y':v=>[v.Vz,-v.Vy]};
/** Numerical screening of a supplied candidate geometry and already reviewed cut records.
 * Only the async builder below authenticates the source by replay.
 */
export function screenReviewedHoopPitch(g,check,hoops,mechanics,candidates,sourceActionSHA256){
 if(g?.engineeringApproved!==false||g.readyForConstruction!==false||g.units!=='mm'||check?.status!=='partial-uniaxial-check'||check.objectId!==g.hostId||!check.actions?.length)fail('Expected matching partial uniaxial candidate');
 const convert=maps[check.compressionTop];if(!convert)fail('Unsupported section axes');
 const d=hoops.diameterMm,w=g.widthMm-2*hoops.coverMm-d,h=g.heightMm-2*hoops.coverMm-d,r=hoops.innerRadiusMm+d/2;
 if(![d,w,h,r].every(Number.isFinite)||d<=0||r<d||w<=2*r||h<=2*r)fail('Invalid nominal rounded hoop');
 const area=w*h-(4-Math.PI)*r*r;
 if(mechanics.effectiveCellAreaMm2>area||mechanics.leverArmXmm>w||mechanics.leverArmYmm>h)fail('Effective area or lever arm exceeds nominal hoop centerline');
 const s=hoops.stations;
 if(Object.hasOwn(s,'zones'))fail('Supply pitch candidates, not independent station zones');
 const cases=check.actions.map(v=>{
  const a=v.frameActionsSI;
  if(!a||![a.Vy,a.Vz,a.T].every(Number.isFinite))fail('Non-finite reviewed force components');
  const [VxN,VyN]=convert(a).map(canonicalZero);
  return {id:v.id,VxN,VyN,torqueNmm:canonicalZero(a.T*1000),source:'Reviewed '+v.combinationId+' '+v.end+' '+v.nodeId};
 });
 const result=screenRcClosedHoopShearTorsion({format:'tensorarchitect-rc-closed-hoop-shear-torsion',schemaVersion:1,hostId:g.hostId,sourceActionSHA256,model:{...mechanics,diameterUm:um(d)},stations:{lengthUm:um(g.lengthMm),endCoverUm:s.endCoverUm,minimumClearGapUm:s.minimumClearGapUm,firstCenterUm:s.firstCenterUm,lastCenterUm:s.lastCenterUm,source:s.spacingSource},cases,candidates});
 return {...result,nominalCenterlineAreaMm2:area,nominalCenterlineWidthMm:w,nominalCenterlineHeightMm:h};
}
export async function buildReviewedCoupledScreenedCage(reviewed,current,input){
 checkJSON(input);const p=plain(input,['longitudinal','hoops','mechanics','candidates'],'screened cage input');
 const longitudinal=await buildReviewedCoupledLongitudinalCandidate(reviewed,current,p.longitudinal);
 const common={format:'tensorarchitect-reviewed-coupled-screened-cage',schemaVersion:1,memberId:longitudinal.memberId,objectId:longitudinal.objectId,sourceRevision:longitudinal.sourceRevision,projectSHA256:longitudinal.projectSHA256,sourceResultSHA256:longitudinal.sourceResultSHA256,candidateInputSHA256:await hashJSON(input),longitudinal,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 if(longitudinal.status!=='candidate-straight-bars-partial-uniaxial')return {...common,status:longitudinal.status,screen:null,cage:null,schedule:[]};
 const g=longitudinal.geometry,check=longitudinal.sectionCheck,screen=screenReviewedHoopPitch(g,check,p.hoops,p.mechanics,p.candidates,await hashJSON(check.actions));
 const trial=screen.trials.find(t=>t.id===screen.selectedCandidateId);
 if(!trial)return {...common,status:'no-demonstrated-hoop-candidate',screen,cage:null,schedule:[]};
 const s=p.hoops.stations,cage=assembleReviewedClosedCage(g,{...p.hoops,stations:{...s,zones:[{id:'full-span',startUm:s.firstCenterUm,endUm:s.lastCenterUm,maxPitchUm:trial.maximumPitchUm,source:trial.source}]}});
 if(cage.status!=='nominal-cage-geometry-candidate')return {...common,status:cage.status,screen,cage,schedule:[]};
 if(JSON.stringify(cage.layout.stationsUm)!==JSON.stringify(trial.layout.stationsUm))fail('Screened and generated station positions differ');
 const binding={memberId:common.memberId,objectId:common.objectId,sourceRevision:common.sourceRevision,projectSHA256:common.projectSHA256,sourceResultSHA256:common.sourceResultSHA256,candidateInputSHA256:common.candidateInputSHA256,screenSHA256:await hashJSON(screen),cageSHA256:await hashJSON(cage),longitudinalSHA256:longitudinal.geometrySHA256};
 const bindingSHA256=await hashJSON(binding);
 const scheduleCSV=csv([['id','kind','diameterMm','nominalLengthMm','nominalMassKg','bindingSHA256'],...longitudinal.schedule.map(b=>[b.barId,'straight',b.diameterMm,b.lengthMm,b.nominalMassKg,bindingSHA256]),...cage.schedule.map(b=>[b.id,'ideal-ring',b.diameterMm,b.nominalLengthMm,b.nominalMassKg,bindingSHA256])]);
 return {...common,status:'conditional-screened-cage-candidate',screen,cage,binding,bindingSHA256,scheduleCSV,limitations:['Ideal transverse steel model only; no proof of concrete strut, longitudinal torsion, anchorage, force transfer, seismic or normative compliance.']};
}
