/** Select a nominal open U-link pitch using a supplied idealized two-leg shear-truss term. */
import {selectRcFootingLongitudinal} from './rc-footing-longitudinal-selection.js';
import {assembleRcFootingSelectedOpenCage} from './rc-footing-selected-open-cage.js';
import {createRcULinkGeometry} from './rc-u-link-geometry.js';
import {layoutRcLinkStations} from './rc-link-stations.js';
import {checkJSON,plain,finite,text,id,rows,unique,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const integer=(v,label,lo,hi)=>{const n=finite(v,label,lo,hi);if(!Number.isSafeInteger(n))fail('Integer '+label+' required');return n;};
const roundoffSI=1e-6;
export async function selectRcFootingULinkShearPitch(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','selectionInput','expectedSelectionSHA256','link','shearModel','candidates'],'U-link shear pitch');
 if(p.format!=='tensorarchitect-rc-footing-u-link-shear-pitch'||p.schemaVersion!==1)fail('Unsupported format');
 if(typeof p.expectedSelectionSHA256!=='string'||! /^[a-f0-9]{64}$/.test(p.expectedSelectionSHA256))fail('Invalid selection SHA-256');
 const l=plain(p.link,['diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','tailLengthMm','chordToleranceMm','radialSides','minimumSideCoverMm','minimumBarGapMm','clearanceSource','geometrySource','stations'],'link');
 const s=plain(l.stations,['endCoverUm','minimumClearGapUm','firstCenterUm','lastCenterUm','source'],'station limits');
 const q=plain(p.shearModel,['leverArmMm','effectiveSteelStressMPa','steelYieldMPa','cotTheta','source','steelSource'],'explicit shear model');
 const z=finite(q.leverArmMm,'lever arm',1,10000),fy=finite(q.steelYieldMPa,'supplied link steel yield',1,2000),fs=finite(q.effectiveSteelStressMPa,'effective link stress',1e-6,fy),cot=finite(q.cotTheta,'cot theta',.1,10);
 text(q.source,'reviewed idealized model and applicability',4000);text(q.steelSource,'link steel source',4000);
 const candidates=rows(p.candidates,'explicit pitch catalog',8).map(c=>{plain(c,['id','maximumPitchUm','source'],'pitch candidate');return {id:id(c.id),maximumPitchUm:integer(c.maximumPitchUm,'maximum pitch',1,100000000),source:text(c.source,'pitch source',4000)};});
 if(!candidates.length)fail('No pitch candidates');unique(candidates.map(c=>c.id),'pitch candidate IDs');
 const selection=await selectRcFootingLongitudinal(p.selectionInput),selectionSHA256=await hashJSON(selection);
 if(selectionSHA256!==p.expectedSelectionSHA256)fail('Selection SHA-256 mismatch');
 const {memberId,objectId,sectionId,materialId,sourceModelSHA256,sourceRevision,sourceRecoverySHA256,selectedCandidateId}=selection;
 if(z>p.selectionInput.section.depthMm)fail('Lever arm exceeds section depth');
 const density=p.selectionInput.layout.densityKgM3,densitySource=p.selectionInput.layout.densitySource;
 const link=createRcULinkGeometry({geometrySource:l.geometrySource,densitySource,diameterMm:l.diameterMm,outerWidthMm:l.outerWidthMm,outerHeightMm:l.outerHeightMm,innerRadiusMm:l.innerRadiusMm,tailLengthMm:l.tailLengthMm,densityKgM3:density,chordToleranceMm:l.chordToleranceMm});
 integer(l.radialSides,'link radial sides',8,128);finite(l.minimumSideCoverMm,'link side cover',0,1e5);finite(l.minimumBarGapMm,'link bar gap',0,1e5);text(l.clearanceSource,'link clearance source',4000);text(s.source,'station source',4000);
 const diameterUm=Math.round(l.diameterMm*1000);if(Math.abs(diameterUm/1000-l.diameterMm)>1e-7)fail('Link diameter must be representable in integer micrometres');
 for(const k of ['endCoverUm','minimumClearGapUm','firstCenterUm','lastCenterUm'])integer(s[k],k,0,100000000);
 if(s.firstCenterUm>=s.lastCenterUm)fail('Invalid station range');
 const areaMm2=2*Math.PI*(l.diameterMm/2)**2,coefficientNmm=areaMm2*z*fs*cot;
 const common={format:'tensorarchitect-rc-footing-u-link-shear-pitch-result',schemaVersion:1,memberId,objectId,sectionId,materialId,sourceModelSHA256,sourceRevision,sourceRecoverySHA256,selectionSHA256,selectedLongitudinalCandidateId:selectedCandidateId,inputSHA256:await hashJSON(p),loadCase:selection.loadCase,shearModel:{...q,activeLegCount:2,activeLegAreaMm2:areaMm2,coefficientNmm,formula:'V_s=2 A_bar z f_eff cot(theta)/s'},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,fullLengthVerified:false,closedHoop:false,anchorageVerified:false,concreteStrutVerified:false,limitations:['One static case and constant prismatic shear, one section-y direction only. Idealized two vertical legs with explicitly supplied effective stress, lever arm and angle; no concrete contribution is assumed. Neither force transfer at hooks nor applicability of the supplied model is verified.','The end-distance doubling is a conservative pitch convention, not a verified support-zone or anchorage design. No code resistance, axial/flexural interaction, closed hoop, torsion, orthogonal shear, cracking or seismic approval.','Minimum mass only over admitted pitch candidates at fixed diameter and previously selected longitudinal bars. Section witnesses remain discrete; no full-length resistance or installation approval.']};
 const blocked=(status,reasons,demand=null,trials=[])=>({...common,status,reasons,demand,trials,selectedPitchCandidateId:null,selectedCage:null});
 if(selection.status!=='discrete-candidate-selected')return blocked('no-demonstrated-longitudinal-candidate',['longitudinal-selection-not-demonstrated']);
 const t=selection.trials.find(v=>v.id===selectedCandidateId),solids=selection.selectedSolids;
 if(!t?.sectionalReplay||!solids)fail('Missing longitudinal selection witness');
 const L=solids.lengthMm,lengthUm=Math.round(L*1000);if(Math.abs(lengthUm/1000-L)>1e-7)fail('Host length must be representable in integer micrometres');
 const [axisX,axisY]=[selection.sectionAxes.x,selection.sectionAxes.y],get=(axis,a)=>(axis[0]==='+'?1:-1)*a['V'+axis[1]];
 const actions=t.sectionalReplay.actions.map(a=>({xM:a.xM,frameActionsSI:structuredClone(a.frameActionsSI),sectionYShearN:get(axisY,a.frameActionsSI),sectionXShearN:get(axisX,a.frameActionsSI),torsionNm:a.frameActionsSI.T}));
 if(actions.length!==3||!actions.every(a=>[a.sectionYShearN,a.sectionXShearN,a.torsionNm].every(Number.isFinite)))fail('Incomplete station actions');
 const Vy=actions[0].sectionYShearN,Vx=actions[0].sectionXShearN,T=actions[0].torsionNm;
 if(actions.some(a=>a.sectionYShearN!==Vy||a.sectionXShearN!==Vx||a.torsionNm!==T))fail('Nonconstant shear or torsion outside supported span');
 const demand={actions,sectionAxes:selection.sectionAxes,sectionYShearN:Vy,sectionXShearN:Vx,torsionNm:T,absoluteShearN:Math.abs(Vy),unsupportedActionRoundoffSI:roundoffSI,requiredPitchUpperBoundMm:Math.abs(Vy)>0?coefficientNmm/Math.abs(Vy):null};
 const unsupported=[...(Math.abs(Vx)>roundoffSI?['orthogonal-shear-not-covered']:[]),...(Math.abs(T)>roundoffSI?['torsion-not-covered']:[])];
 if(unsupported.length)return blocked('unsupported-actions',unsupported,demand);
 const trials=[];let best=null,selectedCage=null;
 for(const c of candidates){
  const stations={...s,zones:[{id:'span',startUm:s.firstCenterUm,endUm:s.lastCenterUm,maxPitchUm:c.maximumPitchUm,source:c.source}]};
  const layout=layoutRcLinkStations({hostId:memberId,basis:p.selectionInput.layout.geometrySource,spacingSource:s.source,lengthUm,diameterUm,endCoverUm:s.endCoverUm,minimumClearGapUm:s.minimumClearGapUm,firstCenterUm:s.firstCenterUm,lastCenterUm:s.lastCenterUm,zones:stations.zones});
  if(!layout.pass){trials.push({...c,status:'requires-correction',reasons:['station-spacing'],layout,effectivePitchMm:null,steelShearTermN:null,utilization:null,nominalLinkMassKg:null,cageSHA256:null});continue;}
  const effectivePitchUm=Math.max(2*s.firstCenterUm,2*(lengthUm-s.lastCenterUm),...layout.stationsUm.slice(1).map((v,i)=>v-layout.stationsUm[i]));
  const pitchMm=effectivePitchUm/1000,capacity=coefficientNmm/pitchMm,utilization=Math.abs(Vy)/capacity,nominalLinkMassKg=link.massKg*layout.count;
  const reasons=[...(effectivePitchUm>c.maximumPitchUm?['end-or-interior-pitch-exceeds-candidate']:[]),...(utilization>1?['idealized-steel-shear-term-insufficient']:[])];
  const row={...c,status:'requires-correction',reasons,layout,effectivePitchMm:pitchMm,steelShearTermN:capacity,utilization,nominalLinkMassKg,cageSHA256:null};
  if(!reasons.length){
   const cage=await assembleRcFootingSelectedOpenCage({format:'tensorarchitect-rc-footing-selected-open-cage',schemaVersion:1,selectionInput:p.selectionInput,expectedSelectionSHA256:selectionSHA256,link:{...l,stations}});
   row.cageSHA256=await hashJSON(cage);
   if(cage.status!=='nominal-open-cage-demonstrated')row.reasons.push(...cage.reasons);
   else{
    if(cage.quantities.linkCount!==layout.count||await hashJSON(cage.diagnostics.layout)!==await hashJSON(layout))fail('Cage station identity mismatch');
    const mass=cage.geometry.transverse.reduce((sum,b)=>sum+b.massKg,0);
    if(Math.abs(mass-nominalLinkMassKg)>1e-8*Math.max(1,mass))fail('Cage nominal link mass mismatch');
    row.status='nominal-shear-pitch-candidate';
    if(best===null||nominalLinkMassKg<best.nominalLinkMassKg||(nominalLinkMassKg===best.nominalLinkMassKg&&c.id<best.id)){best=row;selectedCage=cage;}
   }
  }
  trials.push(row);
 }
 if(!best)return blocked('no-demonstrated-pitch-candidate',['no-candidate-meets-supplied-model-and-geometry'],demand,trials);
 return {...common,status:'nominal-shear-pitch-selected',reasons:[],demand,trials,selectedPitchCandidateId:best.id,selectedCage};
}
