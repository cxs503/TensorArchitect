/** Replay the selected longitudinal design into a nominal open U-link cage without changing bars. */
import {selectRcFootingLongitudinal} from './rc-footing-longitudinal-selection.js';
import {assembleRcOpenCage} from './rc-open-cage.js';
import {checkJSON,plain,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const guard=1e-7;
// Signed distance to the nominal inner rounded rectangle, including a virtual top edge.
// This is a conservative placement restriction, not a closed hoop or a restraint proof.
function innerPlacement(bars,link){
 const r=link.innerRadiusMm,hx=link.outerWidthMm/2-link.diameterMm,hy=link.outerHeightMm/2-link.diameterMm;
 if(!(hx>r&&hy>r))fail('Invalid nominal inner envelope');
 return bars.map(b=>{
  const x=Math.abs(b.xMm)-(hx-r),y=Math.abs(b.yMm)-(hy-r),sd=Math.hypot(Math.max(x,0),Math.max(y,0))+Math.min(Math.max(x,y),0)-r;
  const marginMm=-sd-b.diameterMm/2-link.minimumBarGapMm;
  return {barId:b.id,marginMm,pass:marginMm>=guard};
 });
}
export async function assembleRcFootingSelectedOpenCage(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','selectionInput','expectedSelectionSHA256','link'],'selected open cage');
 if(p.format!=='tensorarchitect-rc-footing-selected-open-cage'||p.schemaVersion!==1)fail('Unsupported format');
 if(typeof p.expectedSelectionSHA256!=='string'||! /^[a-f0-9]{64}$/.test(p.expectedSelectionSHA256))fail('Invalid selection SHA-256');
 const link=plain(p.link,['diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','tailLengthMm','chordToleranceMm','radialSides','minimumSideCoverMm','minimumBarGapMm','clearanceSource','geometrySource','stations'],'link');
 plain(link.stations,['endCoverUm','minimumClearGapUm','firstCenterUm','lastCenterUm','zones','source'],'stations');
 const selection=await selectRcFootingLongitudinal(p.selectionInput),selectionSHA256=await hashJSON(selection);
 if(selectionSHA256!==p.expectedSelectionSHA256)fail('Selection SHA-256 mismatch');
 const {memberId,objectId,sectionId,materialId,sourceModelSHA256,sourceRevision,sourceRecoverySHA256,selectedCandidateId}=selection;
 const common={format:'tensorarchitect-rc-footing-selected-open-cage-result',schemaVersion:1,memberId,objectId,sectionId,materialId,sourceModelSHA256,sourceRevision,sourceRecoverySHA256,selectionSHA256,selectedCandidateId,inputSHA256:await hashJSON(p),loadCase:selection.loadCase,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,fullLengthVerified:false,closedHoop:false,limitations:['One explicit static load case and three discrete longitudinal section witnesses; no changes to the selected bars or analysis stiffness. No automatic substitute candidate.','Open U-links are explicitly supplied, not designed from shear/torsion demand. Virtual inner rounded envelope is a conservative placement filter, not closed restraint; actual nominal link-to-bar gaps use the existing chord-bound check.','Straight bars represent a through-member model with zero end setback; no end cover, anchorage, lap, seismic, full resistance, installation or construction approval.']};
 if(selection.status!=='discrete-candidate-selected')return {...common,status:'no-demonstrated-longitudinal-candidate',reasons:['longitudinal-selection-not-demonstrated'],linkEvaluated:false,selectedLongitudinal:null,cageSHA256:null,geometry:null,quantities:null,diagnostics:null};
 const s=selection.selectedSolids,t=selection.trials.find(v=>v.id===selectedCandidateId),l=p.selectionInput.layout,axis=selection.sectionAxes.x;
 if(!s||!t||t.status!=='discrete-equilibrium-witnesses')fail('Missing selected longitudinal witness');
 // Use the original signed frame axis, not a second normalization of a returned axis.
 const sectionX=t.sectionalReplay.localAxes[axis[1]==='y'?1:2].map(v=>axis[0]==='+'?v:-v);
 const longitudinalSHA256=await hashJSON(s.solids);
 const selectedLongitudinal={candidateId:t.id,barCount:t.barCount,steelAreaMm2:t.steelAreaMm2,steelRatio:t.steelRatio,nominalMassKg:t.nominalMassKg,maxScaledResidual:t.sectionalReplay.maxScaledResidual,longitudinalSHA256};
 const cage=await assembleRcOpenCage({format:'tensorarchitect-rc-open-cage',schemaVersion:1,sourceResultSHA256:selectionSHA256,densityKgM3:l.densityKgM3,densitySource:l.densitySource,host:{id:memberId,objectId,originMm:s.originMm,endMm:s.endMm,sectionX,widthMm:s.widthMm,heightMm:s.heightMm,source:l.geometrySource},longitudinal:{sideCoverMm:l.sideCoverMm,startCoverMm:s.startCoverMm,endCoverMm:s.endCoverMm,minimumGapMm:l.minimumGapMm,radialSides:l.meshSides,bars:t.bars,source:l.clearanceSource},link});
 const placement=innerPlacement(t.bars,link),reasons=[...cage.reasons];
 if(placement.some(b=>!b.pass))reasons.push('longitudinal-outside-nominal-inner-envelope');
 const diagnostics={layout:cage.layout,cover:cage.cover,clearance:cage.clearance,innerPlacement:placement};
 const cageSHA256=await hashJSON(cage);
 if(cage.status!=='nominal-spacing-demonstrated'||reasons.length)return {...common,status:'requires-correction',reasons,linkEvaluated:true,selectedLongitudinal,cageSHA256,geometry:null,quantities:null,diagnostics};
 if(await hashJSON(cage.geometry.longitudinal)!==longitudinalSHA256||cage.quantities.longitudinalCount!==s.solids.length)fail('Selected longitudinal geometry changed during assembly');
 const sum=cage.geometry.longitudinal.reduce((a,b)=>a+b.massKg,0);
 if(Math.abs(sum-s.totalMassKg)>1e-8*Math.max(1,s.totalMassKg))fail('Selected longitudinal quantity changed during assembly');
 return {...common,status:'nominal-open-cage-demonstrated',reasons:[],linkEvaluated:true,selectedLongitudinal,cageSHA256,geometry:cage.geometry,quantities:cage.quantities,diagnostics};
}
