/** Soil-coupled member action replay -> nominal closed transverse steel + selected straight bars.
 * A reference deliverable for the same object, NOT a complete RC design or physical BIM write-back.
 */
import {selectRcFootingLongitudinal} from './rc-footing-longitudinal-selection.js';
import {createRcClosedHoopGeometry} from './rc-closed-hoop-geometry.js';
import {screenRcClosedHoopShearTorsion} from './rc-closed-hoop-shear-torsion.js';
import {checkJSON,plain,finite,text,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const guard=1e-7;
export async function assembleRcFootingClosedCage(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','selectionInput','expectedSelectionSHA256','hoop','shearModel','candidates'],'selected closed cage');
 if(p.format!=='tensorarchitect-rc-footing-closed-cage'||p.schemaVersion!==1)fail('Unsupported format');
 if(typeof p.expectedSelectionSHA256!=='string'||! /^[a-f0-9]{64}$/.test(p.expectedSelectionSHA256))fail('Invalid selection SHA-256');
 const h=plain(p.hoop,['diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','surfaceChordToleranceMm','radialSides','minimumSideCoverMm','minimumBarGapMm','geometrySource','clearanceSource','stations'],'hoop');
 const s=plain(h.stations,['endCoverUm','minimumClearGapUm','firstCenterUm','lastCenterUm','source'],'stations');
 const m=plain(p.shearModel,['effectiveCellAreaMm2','leverArmXmm','leverArmYmm','steelYieldMPa','effectiveSteelStressMPa','cotTheta','geometrySource','steelSource','applicabilitySource'],'model');
 const l=p.selectionInput.layout;
 const ring=createRcClosedHoopGeometry({diameterMm:h.diameterMm,outerWidthMm:h.outerWidthMm,outerHeightMm:h.outerHeightMm,innerRadiusMm:h.innerRadiusMm,surfaceChordToleranceMm:h.surfaceChordToleranceMm,radialSides:h.radialSides,geometrySource:h.geometrySource,densityKgM3:l.densityKgM3,densitySource:l.densitySource,stationMm:0});
 const minCover=finite(h.minimumSideCoverMm,'hoop side cover',0,1e5),minGap=finite(h.minimumBarGapMm,'hoop bar gap',0,1e5);text(h.clearanceSource,'clearance source',4000);
 finite(m.effectiveCellAreaMm2,'effective cell area',1,ring.enclosedCenterlineAreaMm2);
 finite(m.leverArmXmm,'x shear lever arm',1,p.selectionInput.section.widthMm);
 finite(m.leverArmYmm,'y shear lever arm',1,p.selectionInput.section.depthMm);
 const toUm=(v,n)=>{const q=Math.round(v*1000);if(!Number.isSafeInteger(q)||Math.abs(q/1000-v)>guard)fail(n+' must be representable in integer micrometres');return q;};
 const selection=await selectRcFootingLongitudinal(p.selectionInput),selectionSHA256=await hashJSON(selection);
 if(selectionSHA256!==p.expectedSelectionSHA256)fail('Selection SHA-256 mismatch');
 const {memberId,objectId,sectionId,materialId,sourceModelSHA256,sourceRevision,sourceRecoverySHA256,selectedCandidateId}=selection;
 const common={format:'tensorarchitect-rc-footing-closed-cage-result',schemaVersion:1,memberId,objectId,sectionId,materialId,sourceModelSHA256,sourceRevision,sourceRecoverySHA256,selectionSHA256,selectedLongitudinalCandidateId:selectedCandidateId,inputSHA256:await hashJSON(p),loadCase:selection.loadCase,units:'mm',engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,fullLengthVerified:false,forceTransferVerified:false,anchorageVerified:false,concreteStrutVerified:false,longitudinalTorsionVerified:false,limitations:['One replayed soil-coupled static case, constant member shear/torsion and three longitudinal section witnesses; not a complete building or load-combination design.','Effective cell area and lever arms explicitly supplied, geometrically bounded only. Idealized transverse steel demand does not prove closed force transfer, longitudinal torsion, concrete strut, bond, anchorage or compliance.','Nominal ideal continuous rings and through-member straight bars: no fabrication joint allowances, end anchorage, lap or installation approval. Meshes are reference solids; no physical BIM write-back.']};
 const blocked=(status,reasons,diagnostics=null)=>({...common,status,reasons,diagnostics,selectedPitchCandidateId:null,geometricallyClosed:false,geometry:null,quantities:null,schedule:null});
 if(selection.status!=='discrete-candidate-selected')return blocked('no-demonstrated-longitudinal-candidate',['longitudinal-selection-not-demonstrated']);
 const b=selection.selectedSolids,t=selection.trials.find(v=>v.id===selectedCandidateId);
 if(!b||t?.status!=='discrete-equilibrium-witnesses')fail('Missing longitudinal selection witness');
 const lengthUm=toUm(b.lengthMm,'host length'),diameterUm=toUm(h.diameterMm,'hoop diameter');
 const get=(axis,a)=>(axis[0]==='+'?1:-1)*a['V'+axis[1]],actions=t.sectionalReplay.actions.map(a=>({xM:a.xM,frameActionsSI:a.frameActionsSI,VxN:get(selection.sectionAxes.x,a.frameActionsSI),VyN:get(selection.sectionAxes.y,a.frameActionsSI),torqueNmm:1000*a.frameActionsSI.T}));
 if(actions.length!==3||!actions.every(a=>[a.VxN,a.VyN,a.torqueNmm].every(Number.isFinite)))fail('Incomplete member action witnesses');
 const {VxN,VyN,torqueNmm}=actions[0];
 if(actions.some(a=>a.VxN!==VxN||a.VyN!==VyN||a.torqueNmm!==torqueNmm))fail('Nonconstant shear or torsion outside supported span');
 const screen=screenRcClosedHoopShearTorsion({format:'tensorarchitect-rc-closed-hoop-shear-torsion',schemaVersion:1,hostId:objectId,sourceActionSHA256:sourceRecoverySHA256,model:{...m,diameterUm},stations:{...s,lengthUm},cases:[{id:selection.loadCase.id,source:selection.loadCase.source,VxN,VyN,torqueNmm}],candidates:p.candidates});
 const actualCoverMm=Math.min((b.widthMm-h.outerWidthMm)/2,(b.heightMm-h.outerHeightMm)/2),cover={actualCoverMm,minimumSideCoverMm:minCover,pass:actualCoverMm>=minCover+guard};
 // For a circle entirely inside the nominal rounded rectangular inner void,
 // the exact signed distance to its boundary bounds radial tube clearance.
 const ri=h.innerRadiusMm,hx=h.outerWidthMm/2-h.diameterMm,hy=h.outerHeightMm/2-h.diameterMm;
 const innerPlacement=b.solids.map(v=>{const x=Math.abs(v.xMm)-(hx-ri),y=Math.abs(v.yMm)-(hy-ri),sd=Math.hypot(Math.max(x,0),Math.max(y,0))+Math.min(Math.max(x,y),0)-ri;const marginMm=-sd-v.diameterMm/2-minGap;return {barId:v.id,marginMm,pass:marginMm>=guard};});
 const trials=screen.trials.map(v=>({...v,admitted:v.status==='within-ideal-steel-model'&&v.effectivePitchUm<=v.maximumPitchUm,reasons:[...(v.status==='within-ideal-steel-model'?[]:[v.status]),...(v.effectivePitchUm!==null&&v.effectivePitchUm>v.maximumPitchUm?['end-or-interior-pitch-exceeds-candidate']:[])]}));
 const diagnostics={actions,screen,cover,innerPlacement,clearanceSource:h.clearanceSource,trialAdmission:trials.map(({id,admitted,reasons})=>({id,admitted,reasons})),longitudinalSHA256:await hashJSON(b.solids)};
 if(!cover.pass||innerPlacement.some(v=>!v.pass))return blocked('requires-correction',[...(!cover.pass?['hoop-side-cover']:[]),...(innerPlacement.some(v=>!v.pass)?['longitudinal-outside-hoop-inner-envelope']:[])],diagnostics);
 const chosen=trials.filter(v=>v.admitted).sort((a,b)=>a.layout.count-b.layout.count||b.effectivePitchUm-a.effectivePitchUm||(a.id<b.id?-1:a.id>b.id?1:0))[0];
 if(!chosen)return blocked('no-demonstrated-pitch-candidate',['no-candidate-meets-supplied-steel-and-spacing-model'],diagnostics);
 const stationsMm=chosen.layout.stationsUm.map(v=>v/1000);
 if(stationsMm.some(v=>v-h.diameterMm/2<b.startCoverMm+guard||v+h.diameterMm/2>b.lengthMm-b.endCoverMm-guard))return blocked('requires-correction',['hoop-overlaps-longitudinal-end'],diagnostics);
 const vertices=b.solids.reduce((n,v)=>n+v.mesh.verticesMm.length,0)+stationsMm.length*ring.verticesMm.length,triangles=b.solids.reduce((n,v)=>n+v.mesh.triangles.length,0)+stationsMm.length*ring.triangles.length;
 if(vertices>100000||triangles>200000)fail('Cage mesh budget exceeded');
 const {x,y,z}=b.axes,world=(u,v,w)=>b.originMm.map((o,i)=>o+u*x[i]+v*y[i]+w*z[i]);
 const transverse=stationsMm.map((stationMm,i)=>({id:'hoop-'+(i+1),objectId,stationMm,diameterMm:h.diameterMm,centerMm:world(0,0,stationMm),lengthMm:ring.centerlineLengthMm,volumeM3:ring.nominalVolumeMm3/1e9,massKg:ring.nominalMassKg,mesh:{verticesMm:ring.verticesMm.map(([u,v,w])=>world(u,v,w+stationMm)),triangles:ring.triangles.map(t=>t.slice())}}));
 const geometry={longitudinal:b.solids,transverse,vertices,triangles,host:{objectId,originMm:b.originMm,endMm:b.endMm,axes:b.axes,widthMm:b.widthMm,heightMm:b.heightMm,lengthMm:b.lengthMm}};
 const schedule={objectId,memberId,sectionId,sourceRecoverySHA256,selectionSHA256,pitchCandidateId:chosen.id,diameterMm:h.diameterMm,outerWidthMm:h.outerWidthMm,outerHeightMm:h.outerHeightMm,innerRadiusMm:h.innerRadiusMm,centerlineLengthMm:ring.centerlineLengthMm,enclosedCenterlineAreaMm2:ring.enclosedCenterlineAreaMm2,stationsMm,effectivePitchMm:chosen.effectivePitchUm/1000,geometrySource:h.geometrySource,densitySource:l.densitySource,stationSource:s.source,longitudinal:b.solids.map(v=>({id:v.id,xMm:v.xMm,yMm:v.yMm,diameterMm:v.diameterMm,lengthMm:v.lengthMm,massKg:v.massKg}))};
 const hoopMassKg=ring.nominalMassKg*transverse.length,quantities={longitudinalCount:b.solids.length,hoopCount:transverse.length,longitudinalLengthMm:b.totalLengthMm,hoopLengthMm:ring.centerlineLengthMm*transverse.length,longitudinalMassKg:b.totalMassKg,hoopMassKg,totalMassKg:b.totalMassKg+hoopMassKg,nominal:true};
 return {...common,status:'nominal-closed-cage-demonstrated',reasons:[],diagnostics,selectedPitchCandidateId:chosen.id,geometricallyClosed:true,geometry,quantities,schedule,geometrySHA256:await hashJSON(geometry),scheduleSHA256:await hashJSON(schedule)};
}
