/** Coupled-frame replay -> conditional closed-ring transverse steel candidates.
 * Only a supplied ideal shear-flow truss; never capacity, anchorage or construction approval.
 */
import {replayRcMultiSurfaceFrame,snapshotFreshRcMultiSurfaceFrame} from './rc-multi-surface-frame-replay.js';
import {screenRcClosedHoopShearTorsion} from './rc-closed-hoop-shear-torsion.js';
import {createRcClosedHoopGeometry} from './rc-closed-hoop-geometry.js';
import {checkJSON,plain,rows,id,unique,text,finite,hashJSON,sha256,utf8,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const signed=(axis,a)=>(axis[0]==='+'?1:-1)*a[axis[1]==='y'?'Vy':'Vz'];
const hand=(x,y)=>(x[1]==='y'?1:-1)*(x[0]==='+'?1:-1)*(y[0]==='+'?1:-1);
export async function selectRcMultiSurfaceHoops(raw){return selectHoops(raw,false);}
/** Reuse the current RC replay exposed by the native combined preview; persisted receipts must be replayed. */
export async function selectRcMultiSurfaceHoopsFromFreshReplay(raw,fresh){return selectHoops(raw,true,fresh);}
/** Candidate-only takeoff from the same current solve. No adopted bars or budget lines are emitted. */
export async function prepareRcMultiSurfaceHoopReviewQuantities(raw,fresh){return selectHoops(raw,true,fresh,true);}
async function selectHoops(raw,reuse,fresh,withQuantities=false){
 checkJSON(raw);
 const p=plain(structuredClone(raw),['format','schemaVersion','replayRequest','expectedReplaySHA256','members','coverageMode','invalidHoopPolicy'],'coupled hoop candidate');
 if(p.format!=='tensorarchitect-rc-multi-surface-hoop-candidate'||p.schemaVersion!==1)fail('Unsupported format');
 const replay=await (reuse?snapshotFreshRcMultiSurfaceFrame(fresh):replayRcMultiSurfaceFrame(p.replayRequest)),replaySHA256=await hashJSON(replay);
 if(replay.inputSHA256!==await hashJSON(p.replayRequest))fail('Stale replay input');
 if(replaySHA256!==p.expectedReplaySHA256)fail('Stale replay result');
 const mappings=rows(p.members,'hoop mappings',256);unique(mappings.map(m=>id(m.memberId)),'hoop member IDs');
 const partial=p.coverageMode==='selected-members-only';
 if(Object.hasOwn(p,'coverageMode')&&!partial)fail('Unsupported hoop coverage mode');
 if(!mappings.length||mappings.length!==replay.members.length||(!partial&&replay.omittedMemberIds.length))fail('Complete frame member coverage required; explicit selected-member mode permits only declared RC omissions');
 if(mappings.some(q=>!replay.members.some(m=>m.memberId===q.memberId)))fail('Unknown hoop member mapping');
 const isolate=Object.hasOwn(p,'invalidHoopPolicy');
 if(isolate&&(!partial||p.invalidHoopPolicy!=='isolate-explicit-hoop'))fail('Unsupported invalid hoop policy');
 const output=[];
 for(const m of replay.members){
  const q=plain(mappings.find(v=>v.memberId===m.memberId),['memberId','objectId','sectionSHA256','geometry','steel','truss','stations','candidates'],'hoop mapping');
  if(q.objectId!==m.objectId||q.sectionSHA256!==m.sectionSHA256)fail('Stale hoop host/section');
  const section=p.replayRequest.members.find(v=>v.memberId===m.memberId).section;
  const cases=m.actions.map(a=>({id:a.caseId+':'+a.station,VxN:signed(m.sectionAxes.x,a.frameActionsSI),VyN:signed(m.sectionAxes.y,a.frameActionsSI),torqueNmm:1000*hand(m.sectionAxes.x,m.sectionAxes.y)*a.frameActionsSI.T,source:a.demand.source}));
  // Both endpoints retained; RC replay verifies nodal-only end equilibrium.
  // Never silently substitute independent component extrema.
  const actionSHA256=await hashJSON({replaySHA256,memberId:m.memberId,actions:m.actions,sectionAxes:m.sectionAxes});
  const L=m.lengthM*1e6;if(!Number.isSafeInteger(Math.round(L))||Math.abs(L-Math.round(L))>1e-6||L<1||L>100000000)fail('Unsupported replay member length');
  // Replay-derived actions and identity must fail globally, not be labelled bad design inputs.
  if(!cases.length||cases.length>64||new Set(cases.map(v=>v.id)).size!==cases.length||cases.some(v=>typeof v.id!=='string'||!v.id.trim()||v.id.length>4000||typeof v.source!=='string'||!v.source.trim()||v.source.length>4000||!Number.isFinite(v.VxN)||Math.abs(v.VxN)>1e12||!Number.isFinite(v.VyN)||Math.abs(v.VyN)>1e12||!Number.isFinite(v.torqueNmm)||Math.abs(v.torqueNmm)>1e15))fail('Unsupported replay shear/torsion actions');
  try{
  const g=plain(q.geometry,['angularSampling','diameterMm','coverMm','innerRadiusMm','densityKgM3','surfaceChordToleranceMm','radialSides','geometrySource','densitySource'],'hoop geometry');
  const st=plain(q.steel,['yieldMPa','effectiveStressMPa','source'],'steel'),tr=plain(q.truss,['leverArmXmm','leverArmYmm','cotTheta','source'],'truss');
  const cover=finite(g.coverMm,'cover',0,1000),diameter=finite(g.diameterMm,'diameter',1,100);
  const dUm=diameter*1000;if(!Number.isSafeInteger(dUm))fail('Micrometre precision required');
  const outerWidthMm=section.widthMm-2*cover,outerHeightMm=section.depthMm-2*cover;
  const ring=createRcClosedHoopGeometry({angularSampling:g.angularSampling,diameterMm:diameter,outerWidthMm,outerHeightMm,innerRadiusMm:g.innerRadiusMm,densityKgM3:g.densityKgM3,surfaceChordToleranceMm:g.surfaceChordToleranceMm,radialSides:g.radialSides,stationMm:0,geometrySource:g.geometrySource,densitySource:g.densitySource});
  // The truss lever arms are supplied explicitly; reject values larger than the ring centreline spans.
  if(tr.leverArmXmm>outerHeightMm-diameter||tr.leverArmYmm>outerWidthMm-diameter)fail('Truss lever arm outside ring');
  const s=plain(q.stations,['endCoverUm','minimumClearGapUm','firstCenterUm','lastCenterUm','source'],'stations');
  const screened=screenRcClosedHoopShearTorsion({format:'tensorarchitect-rc-closed-hoop-shear-torsion',schemaVersion:1,hostId:m.objectId,sourceActionSHA256:actionSHA256,model:{effectiveCellAreaMm2:ring.enclosedCenterlineAreaMm2,leverArmXmm:tr.leverArmXmm,leverArmYmm:tr.leverArmYmm,diameterUm:dUm,steelYieldMPa:st.yieldMPa,effectiveSteelStressMPa:st.effectiveStressMPa,cotTheta:tr.cotTheta,geometrySource:g.geometrySource,steelSource:st.source,applicabilitySource:tr.source},stations:{...s,lengthUm:Math.round(L)},cases,candidates:q.candidates});
  const selected=screened.trials.find(t=>t.id===screened.selectedCandidateId);
  const sectionEquilibriumDemonstrated=m.actions.every(a=>a.sectionalCheck.converged);
  const accepted=Boolean(selected&&sectionEquilibriumDemonstrated);
  const rings=accepted?selected.layout.stationsUm.map((stationUm,i)=>({id:m.memberId+'-hoop-'+(i+1),stationUm})): [];
  output.push({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,sectionAxes:m.sectionAxes,actionSHA256,sectionEquilibriumDemonstrated,screened,status:accepted?'conditional-nominal-candidate':'blocked',ring:{diameterMm:diameter,outerWidthMm,outerHeightMm,innerRadiusMm:g.innerRadiusMm,centerlineRadiusMm:ring.centerlineRadiusMm,centerlineMm:ring.centerlineMm,centerlineLengthMm:ring.centerlineLengthMm,enclosedCenterlineAreaMm2:ring.enclosedCenterlineAreaMm2,nominalMassKg:ring.nominalMassKg,densityKgM3:g.densityKgM3,geometrySource:g.geometrySource,densitySource:g.densitySource},rings,totalNominalMassKg:rings.length*ring.nominalMassKg});
  }catch(e){
   if(!isolate||!(e instanceof TypeError||e instanceof RangeError))throw e;
   output.push({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,sectionAxes:m.sectionAxes,actionSHA256,sectionEquilibriumDemonstrated:m.actions.every(a=>a.sectionalCheck.converged),status:'blocked-invalid-hoop-mapping',reason:e.message,screened:null,ring:null,rings:[],totalNominalMassKg:null});
  }
 }
 const result={format:'tensorarchitect-rc-multi-surface-hoop-candidate-result',schemaVersion:1,inputSHA256:await hashJSON(p),replaySHA256,sourceRevision:replay.sourceRevision,sourceModelSHA256:replay.sourceModelSHA256,combinationResultSHA256:replay.combinationResultSHA256,members:output,status:replay.omittedMemberIds.length?(output.every(v=>v.status==='conditional-nominal-candidate')?'partial-conditional-nominal-candidates':'partial-blocked-members-present'):(output.every(v=>v.status==='conditional-nominal-candidate')?'conditional-nominal-candidates':'blocked-members-present'),...(partial?{coverageMode:p.coverageMode,omittedMemberIds:replay.omittedMemberIds,quantityRelease:false}:{}),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Nominal closed rounded rings in local section coordinates, not fabricated hooks or a verified cage. No longitudinal bar clearance, joint closure, anchorage, concrete strut or longitudinal torsion checks.','Explicit synthetic or reviewed geometry, truss and material inputs only; no inferred code applicability or capacity. Both nodal-only end actions retained. No actual BIM admission, stability or seismic approval.']};
 if(!withQuantities)return result;
 return buildHoopReviewQuantities(result,replay,p.replayRequest.combinationRequest.cases[0].request.model.frame.members);
}
async function buildHoopReviewQuantities(screening,replay,inventory){
 const byMember=new Map(screening.members.map(m=>[m.memberId,m]));
 unique(inventory.map(m=>m.id),'quantity inventory member IDs');
 const objectCounts=new Map();
 for(const m of inventory)objectCounts.set(m.objectId,(objectCounts.get(m.objectId)??0)+1);
 const ringIds=screening.members.flatMap(m=>m.rings.map(h=>h.id));
 unique(ringIds,'nominal review ring IDs');
 const coverage=inventory.map(v=>{
  const m=byMember.get(v.id),sectionFailure=replay.blockedMembers?.find(q=>q.memberId===v.id);
  if(m&&m.objectId!==v.objectId)fail('Hoop quantity host mismatch');
  if(!m&&!replay.omittedMemberIds.includes(v.id))fail('Hoop quantity inventory mismatch');
  const candidate=m?.status==='conditional-nominal-candidate';
  return {memberId:v.id,objectId:v.objectId,sectionSHA256:m?.sectionSHA256??null,actionSHA256:m?.actionSHA256??null,
   status:m?.status??sectionFailure?.status??'missing-section-mapping',
   reason:candidate?null:(m?.reason??sectionFailure?.reason??(m?'conditional hoop screening not demonstrated':'no current RC section mapping')),
   ambiguousObjectMapping:objectCounts.get(v.objectId)>1,
   nominalRingCount:candidate?m.rings.length:null,nominalLengthM:candidate?m.rings.length*m.ring.centerlineLengthMm/1000:null,
   nominalMassKg:candidate?m.totalNominalMassKg:null,quantityClass:'review-only',physicalAdmission:false,pricingStatus:'not-eligible-review-only'};
 });
 if(screening.members.some(m=>!inventory.some(v=>v.id===m.memberId)))fail('Hoop quantity member not in source inventory');
 const duplicates=[...objectCounts].filter(([,n])=>n>1).map(([id])=>id);
 const candidates=coverage.filter(r=>r.nominalRingCount!==null);
 const report={format:'tensorarchitect-rc-hoop-review-quantity',schemaVersion:1,sourceRevision:screening.sourceRevision,
  sourceModelSHA256:screening.sourceModelSHA256,combinationResultSHA256:screening.combinationResultSHA256,
  replaySHA256:screening.replaySHA256,screeningSHA256:await hashJSON(screening),
  quantityBasis:'ideal continuous closed ring centerline only; no hooks, fabrication, anchorage, lap or longitudinal bars',
  inventoryMemberCount:coverage.length,candidateMemberCount:candidates.length,blockedOrMissingMemberCount:coverage.length-candidates.length,
  duplicateObjectIds:duplicates,coverage,
  candidateSubtotalScope:duplicates.length?'blocked-ambiguous-object':!candidates.length?'no-candidate':candidates.length===coverage.length?'complete-inventory':'partial-inventory',
  candidateSubtotal:duplicates.length||!candidates.length?null:{nominalRingCount:candidates.reduce((s,r)=>s+r.nominalRingCount,0),nominalLengthM:candidates.reduce((s,r)=>s+r.nominalLengthM,0),nominalMassKg:candidates.reduce((s,r)=>s+r.nominalMassKg,0)},
  physicalAdmission:false,quantityRelease:false,physicalQuantity:null,budgetAmount:null,engineeringApproved:false,readyForConstruction:false};
 const keys=['memberId','objectId','sectionSHA256','actionSHA256','status','reason','ambiguousObjectMapping','nominalRingCount','nominalLengthM','nominalMassKg','quantityClass','physicalAdmission','pricingStatus'];
 const head=['sourceRevision','sourceModelSHA256','combinationResultSHA256','replaySHA256','screeningSHA256','candidateSubtotalScope'];
 const content=csv([[...head,...keys],...coverage.map(r=>[...head.map(k=>report[k]),...keys.map(k=>r[k])])]);
 const file={name:'native-frame-hoop-review-quantities.csv',content,byteCount:utf8.encode(content).length,sha256:await sha256(content)};
 const payload={screening,report,file};
 return {...payload,reviewSHA256:await hashJSON(payload)};
}
export function rcMultiSurfaceHoopCSV(r){
 return csv([['sourceRevision','sourceModelSHA256','replaySHA256','memberId','objectId','sectionSHA256','actionSHA256','ringId','stationUm','diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','nominalLengthMm','nominalMassKg'],...r.members.flatMap(m=>m.rings.map(h=>[r.sourceRevision,r.sourceModelSHA256,r.replaySHA256,m.memberId,m.objectId,m.sectionSHA256,m.actionSHA256,h.id,h.stationUm,m.ring.diameterMm,m.ring.outerWidthMm,m.ring.outerHeightMm,m.ring.innerRadiusMm,m.ring.centerlineLengthMm,m.ring.nominalMassKg]))]);
}

/** Verify an untrusted review-only quantity receipt against the current genuine RC replay.
 * Never accept a self-consistent receipt hash as evidence of a current calculation.
 */
export async function verifyRcMultiSurfaceHoopReviewQuantities(raw,fresh,receipt){
 checkJSON(receipt);
 const submitted=structuredClone(receipt);
 const actual=await prepareRcMultiSurfaceHoopReviewQuantities(raw,fresh);
 if(await hashJSON(submitted)!==await hashJSON(actual))fail('Stale or mismatched hoop review quantity receipt');
 return actual;
}
