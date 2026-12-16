/** Original BIM member calculation records from the existing discrete biaxial replay.
 * Equal-area steel patches and bounded equilibrium only: never release drawings or quantities. */
import {runReviewedFloorFrame} from '../structural/floor-frame-handoff.js';
import {replayRcFrameBiaxial} from './rc-frame-biaxial-replay.js';
import {evaluateRcBiaxialStrain} from './rc-biaxial-strain.js';
import {checkJSON,plain,id,text,choice,finite,rows,unique,hashJSON,sha256,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const axes={'+z':{x:'+y',y:'+z'},'-z':{x:'-y',y:'-z'},'+y':{x:'-z',y:'+y'},'-y':{x:'+z',y:'-y'}};
const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<=1e-8*Math.max(Math.abs(a),Math.abs(b),1e-12);
function prepare(a){
 const top=choice(a.compressionTop,Object.keys(axes),'compression top'),basis=text(a.basis,'explicit section mapping basis',4000);
 const s=plain(a.section,['widthMm','depthMm','source','concrete','steel'],'trial section'),b=finite(s.widthMm,'width',50,10000),h=finite(s.depthMm,'depth',50,10000);
 const patches=rows(a.bars,'explicit bars',64).map(v=>{
  plain(v,['id','xMm','depthMm','diameterMm'],'bar');
  const d=finite(v.diameterMm,'diameter',1,100),side=d*Math.sqrt(Math.PI)/2;
  return {id:id(v.id),xMm:finite(v.xMm,'bar x',-b/2,b/2),yMm:h/2-finite(v.depthMm,'bar depth',0,h),widthMm:side,depthMm:side,source:basis};
 });
 unique(patches.map(v=>v.id),'bar ids');
 const section={...s,patches};
 // Isolate only explicit candidate validation, never a replay or solver failure.
 evaluateRcBiaxialStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,strain:{center:0,gradientXPerMm:0,gradientYPerMm:0,source:'Validate explicit section candidate'}});
 return {top,basis,section,sectionAxes:axes[top],expected:{A:b*h/1e6,Iy:(top.endsWith('z')?b*h**3:h*b**3)/12e12,Iz:(top.endsWith('z')?h*b**3:b*h**3)/12e12}};
}
export async function buildReviewedFloorSourceBiaxialCalculation(workspace,review,engineering,assignments){
 checkJSON(assignments);const input=rows(assignments,'source section assignments',128);
 const r=await runReviewedFloorFrame(workspace,review,engineering);
 if(!r.stageCalculated||!r.sourceStationDemands||!r.calculation.combinations.length)fail('Fresh reviewed frame combinations required');
 const calculationSHA256=await hashJSON(r.calculation),sources=r.sourceStationDemands.objects,byMember=new Map();
 for(const a of input){
  plain(a,['memberId','objectId','sectionId','expectedProjectSHA256','expectedCalculationSHA256','compressionTop','basis','section','bars'],'source biaxial assignment');
  const memberId=id(a.memberId),objectId=id(a.objectId),source=sources.find(v=>v.sourceMemberId===memberId);
  if(!source||source.objectId!==objectId||byMember.has(memberId))fail('Unknown, mismatched or duplicate source biaxial assignment');
  if(a.expectedProjectSHA256!==r.projectSHA256||a.expectedCalculationSHA256!==calculationSHA256)fail('Stale source biaxial assignment');
  byMember.set(memberId,a);
 }
 const members=[],ledger=[];
 for(const source of sources){
  const {sourceMemberId:memberId,objectId,levelId,segments}=source,a=byMember.get(memberId);
  const row={memberId,objectId,levelId,childIds:segments.map(v=>v.memberId),assignmentSHA256:a?await hashJSON(a):null,status:'missing-section-assignment',reason:null,section:null,children:[]};members.push(row);
  if(!a)continue;
  let p;
  try{p=prepare(a);}catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;row.status='blocked-invalid-section';row.reason=e.message;continue;}
  const sectionId=id(a.sectionId),analysis=r.model.sections.find(v=>v.id===sectionId);
  if(!analysis||Object.keys(p.expected).some(k=>!near(analysis[k],p.expected[k]))||segments.some(v=>{const m=r.model.members.find(x=>x.id===v.memberId);return !m||m.objectId!==objectId||m.sectionId!==sectionId;})){row.status='blocked-section-mapping';row.reason='Trial section differs from analysis A/I or child identity';continue;}
  row.section=p.section;
  for(const child of segments){
   const result=await replayRcFrameBiaxial({format:'tensorarchitect-rc-frame-biaxial-replay',schemaVersion:1,frameModel:r.model,samplesPerMember:12,expectedSourceModelSHA256:r.projectSHA256,expectedSourceRevision:r.sourceRevision,expectedCalculationSHA256:calculationSHA256,memberId:child.memberId,objectId,sectionId,selection:'combinations',sectionAxes:p.sectionAxes,basis:p.basis,section:p.section});
   row.children.push({startStationM:child.startStationM,endStationM:child.endStationM,result});
   for(const action of result.actions){
    if(ledger.length>=1024)fail('Source biaxial calculation exceeds 1024 discrete stations');
    ledger.push({memberId,objectId,levelId,childId:child.memberId,combinationId:action.selection.id,sourceStationM:child.startStationM+action.xM,side:action.station,axialKN:action.demand.axialKN,momentXKNm:action.demand.momentXKNm,momentYKNm:action.demand.momentYKNm,witness:action.sectionalCheck.converged,maxScaledResidual:action.sectionalCheck.maxScaledResidual});
   }
  }
  row.status=row.children.every(v=>v.result.status==='discrete-equilibrium-witnesses')?'discrete-witnesses':'equilibrium-not-demonstrated';
 }
 const binding={projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,sourceCalculationSHA256:calculationSHA256,membersSHA256:await hashJSON(members),ledgerSHA256:await hashJSON(ledger)},bindingSHA256=await hashJSON(binding);
 const common={format:'tensorarchitect-reviewed-floor-source-biaxial-calculation',schemaVersion:1,binding,bindingSHA256,counts:{sourceMembers:members.length,assigned:input.length,discreteWitnessMembers:members.filter(v=>v.status==='discrete-witnesses').length,stations:ledger.length,witnessStations:ledger.filter(v=>v.witness).length},fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Discrete same-combination equilibrium witnesses only; equal-area square patches at circular bar centroids, no continuous resistance proof or capacity factor.','Missing, invalid and unproven members explicitly retained. No shear, torsion, stability, seismic, anchorage, wall/plate/foundation coupling, drawing or quantity release.']};
 const columns=['memberId','objectId','levelId','childId','combinationId','sourceStationM','side','axialKN','momentXKNm','momentYKNm','witness','maxScaledResidual'];
 const data=[['biaxial-calculation.json',JSON.stringify({...common,members,ledger},null,2)+'\n'],['biaxial-stations.csv',csv([[...columns,'bindingSHA256'],...ledger.map(v=>[...columns.map(k=>v[k]),bindingSHA256])])]];
 const files=await Promise.all(data.map(async([name,content])=>({name,content,sha256:await sha256(content)})));
 return {...common,members,ledger,files};
}
