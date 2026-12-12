/** Finite longitudinal-bar candidate screening from a replayed soil-coupled member.
 * Equal-area square steel patches are a bounded sectional surrogate, not a code capacity check.
 */
import {recoverCoupledFootingActions} from '../structural/coupled-footing-actions.js';
import {replayRcFootingBiaxial} from './rc-footing-biaxial-replay.js';
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {checkJSON,plain,choice,id,text,finite,rows,unique,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const digest=(v,label)=>{if(typeof v!=='string'||! /^[a-f0-9]{64}$/.test(v))fail('Invalid '+label+' SHA-256');return v;};
const integer=(v,label,lo,hi)=>{const n=finite(v,label,lo,hi);if(!Number.isSafeInteger(n))fail('Integer '+label+' required');return n;};
const orientations={'+y':'+z','-y':'-z','+z':'-y','-z':'+y'};
function section(s){
 plain(s,['widthMm','depthMm','source','concrete','steel'],'section');
 const b=finite(s.widthMm,'width',50,10000),h=finite(s.depthMm,'depth',50,10000);text(s.source,'section source',4000);
 const c=plain(s.concrete,['strengthMPa','peakStrain','ultimateStrain','source'],'concrete');finite(c.strengthMPa,'fc',1,200);const ep=finite(c.peakStrain,'peak',.0001,.02),eu=finite(c.ultimateStrain,'ultimate',ep,.03);text(c.source,'concrete source',4000);
 const st=plain(s.steel,['yieldMPa','modulusMPa','ultimateStrain','source'],'steel');const fy=finite(st.yieldMPa,'fy',10,2000),E=finite(st.modulusMPa,'Es',10000,400000);finite(st.ultimateStrain,'steel ultimate',Math.max(eu,fy/E),.2);text(st.source,'steel source',4000);
 return [b,h];
}
export async function selectRcFootingLongitudinal(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','recoveryInput','expectedRecoverySHA256','expectedSourceModelSHA256','expectedSourceRevision','memberId','objectId','sectionId','sectionAxes','basis','section','layout','candidates'],'longitudinal selection');
 if(p.format!=='tensorarchitect-rc-footing-longitudinal-selection'||p.schemaVersion!==1)fail('Unsupported format');
 const memberId=id(p.memberId),objectId=id(p.objectId),sectionId=id(p.sectionId),basis=text(p.basis,'reviewed section and stiffness mapping basis',4000),expectedModel=digest(p.expectedSourceModelSHA256,'source model'),expectedRecovery=digest(p.expectedRecoverySHA256,'recovery'),revision=integer(p.expectedSourceRevision,'source revision',0,Number.MAX_SAFE_INTEGER);
 const axes=plain(p.sectionAxes,['x','y'],'section axes'),xAxis=choice(axes.x,Object.keys(orientations),'section x axis');if(axes.y!==orientations[xAxis])fail('Right-handed section axes required for physical bar solids');
 const [b,h]=section(p.section),l=plain(p.layout,['sideCoverMm','minimumGapMm','minimumSteelRatio','maximumSteelRatio','densityKgM3','densitySource','clearanceSource','ratioSource','geometrySource','meshSides'],'layout');
 const cover=finite(l.sideCoverMm,'straight bar side cover',0,10000),gap=finite(l.minimumGapMm,'clear gap',0,10000),minRatio=finite(l.minimumSteelRatio,'minimum steel ratio',0,.04),maxRatio=finite(l.maximumSteelRatio,'maximum steel ratio',minRatio,.04),rho=finite(l.densityKgM3,'density',1,30000),sides=integer(l.meshSides,'mesh sides',8,256);
 for(const k of ['densitySource','clearanceSource','ratioSource','geometrySource'])text(l[k],k,4000);
 const candidates=rows(p.candidates,'explicit candidate catalog',12).map(c=>{plain(c,['id','diameterMm','countX','countY','source'],'candidate');return {id:id(c.id),diameterMm:finite(c.diameterMm,'bar diameter',2,100),countX:integer(c.countX,'bar count x',2,8),countY:integer(c.countY,'bar count y',2,8),source:text(c.source,'candidate source',4000)};});
 if(!candidates.length)fail('No candidates');unique(candidates.map(c=>c.id),'candidate IDs');
 // Replay even if every candidate will fail geometry. A stale source must never return a design result.
 const r=await recoverCoupledFootingActions(p.recoveryInput),actualHash=await hashJSON(r);
 if(r.status!=='partial-static-action-recovery'||r.sourceModelSHA256!==expectedModel||r.sourceRevision!==revision)fail('Stale or missing current model identity');
 if(actualHash!==expectedRecovery)fail('Action recovery SHA-256 mismatch');
 const m=r.frameMembers.find(v=>v.id===memberId);if(!m||m.objectId!==objectId||m.sectionId!==sectionId||!(m.lengthM>0))fail('Member/object/section identity mismatch');
 const frame=p.recoveryInput.feedbackInput.model.frame,from=frame.nodes.find(n=>n.id===m.from),to=frame.nodes.find(n=>n.id===m.to);
 if(!from||!to)fail('Missing source member endpoints');
 const origin=from.position.map(v=>v*1000),end=to.position.map(v=>v*1000),L=m.lengthM*1000;
 finite(L,'host length',1,1e6);const sectionX=m.localAxes[xAxis[1]==='y'?1:2].map(v=>xAxis[0]==='+'?v:-v);
 const trials=[];let selected=null;
 for(const c of candidates){
  const d=c.diameterMm,n=2*(c.countX+c.countY)-4,area=Math.PI*d*d/4,steelArea=n*area,steelRatio=steelArea/(b*h),massKg=steelArea*L/1e9*rho;
  const base={...c,barCount:n,steelAreaMm2:steelArea,steelRatio,nominalMassKg:massKg};
  const a=b/2-cover-d/2,z=h/2-cover-d/2,reason=[];
  if(steelRatio<minRatio||steelRatio>maxRatio)reason.push('supplied-steel-ratio');
  if(!(a>0&&z>0)){trials.push({...base,status:'layout-rejected',reasons:[...reason,'section-cover'],bars:null,sectionalReplay:null});continue;}
  const bars=[];for(let j=0;j<c.countY;j++)for(let i=0;i<c.countX;i++)if(i===0||i===c.countX-1||j===0||j===c.countY-1){
   bars.push({id:'B-'+i+'-'+j,xMm:i===0?-a:i===c.countX-1?a:-a+2*a*i/(c.countX-1),yMm:j===0?-z:j===c.countY-1?z:-z+2*z*j/(c.countY-1),diameterMm:d});}
  let minimumGapMm=Infinity;const patchSide=Math.sqrt(area);
  for(let i=0;i<bars.length;i++)for(let j=0;j<i;j++){const dx=Math.abs(bars[i].xMm-bars[j].xMm),dy=Math.abs(bars[i].yMm-bars[j].yMm);minimumGapMm=Math.min(minimumGapMm,Math.hypot(dx,dy)-d);if(dx<patchSide&&dy<patchSide&&!reason.includes('equivalent-patch-overlap'))reason.push('equivalent-patch-overlap');}
  if(minimumGapMm<gap)reason.push('supplied-bar-clearance');
  if(bars.some(v=>Math.min(b/2-Math.abs(v.xMm),h/2-Math.abs(v.yMm))-d/2<cover))reason.push('supplied-side-cover');
  if(reason.length){trials.push({...base,status:'layout-rejected',reasons:reason,bars,minimumGapMm,sectionalReplay:null});continue;}
  const s={...p.section,patches:bars.map(v=>({id:v.id,xMm:v.xMm,yMm:v.yMm,widthMm:patchSide,depthMm:patchSide,source:c.source}))};
  const sectionalReplay=await replayRcFootingBiaxial({format:'tensorarchitect-rc-footing-biaxial-replay',schemaVersion:1,recoveryInput:p.recoveryInput,expectedRecoverySHA256:actualHash,expectedSourceModelSHA256:expectedModel,expectedSourceRevision:revision,memberId,objectId,sectionId,sectionAxes:p.sectionAxes,basis,section:s});
  const demonstrated=sectionalReplay.status==='discrete-equilibrium-witnesses';
  const trial={...base,status:demonstrated?'discrete-equilibrium-witnesses':'equilibrium-not-demonstrated',reasons:demonstrated?[]:['sectional-equilibrium-not-demonstrated'],bars,minimumGapMm,sectionalReplay};trials.push(trial);
  if(demonstrated&&(selected===null||massKg<selected.nominalMassKg||(massKg===selected.nominalMassKg&&c.id<selected.id)))selected=trial;
 }
 // Through-member straight segments represent the reinforced section at both end stations.
 // Their continuation, anchorage, actual end cover and transverse cage are NOT designed here.
 const solids=selected===null?null:createRcLongitudinalBarSolids({hostId:objectId,geometrySource:l.geometrySource,densitySource:l.densitySource,clearanceSource:l.clearanceSource,originMm:origin,endMm:end,sectionX,widthMm:b,heightMm:h,sideCoverMm:cover,startCoverMm:0,endCoverMm:0,minimumGapMm:gap,densityKgM3:rho,sides,bars:selected.bars});
 if(solids&&Math.abs(solids.totalMassKg-selected.nominalMassKg)>1e-8*Math.max(1,selected.nominalMassKg))fail('Physical bar mass mismatch');
 return {format:'tensorarchitect-rc-footing-longitudinal-selection-result',schemaVersion:1,status:selected?'discrete-candidate-selected':'no-demonstrated-candidate',memberId,objectId,sectionId,materialId:m.materialId,sourceModelSHA256:expectedModel,sourceRevision:revision,sourceRecoverySHA256:actualHash,modelSHA256:r.modelSHA256,loadCase:structuredClone(r.loadCase),inputSHA256:await hashJSON(p),sectionAxes:p.sectionAxes,selectionRule:'minimum nominal straight-bar mass among enumerated geometrically admitted candidates with all three equilibrium witnesses; tie by candidate ID',trials,selectedCandidateId:selected?.id??null,selectedSolids:solids,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['One explicit static case, three stations only. Fixed analysis stiffness and reviewed section mapping; no geometry/stiffness update or load combinations. A failed inversion is not a proof of infeasibility.','Equal-area centered square steel patches approximate physical circular bars; force resultants are for the supplied constitutive laws, not a proven circular-section capacity or code compliance. Minimum mass is only over the supplied discrete catalog.','Straight bars span the modeled member, with zero end setbacks to cover the two end witnesses. No end cover, anchorage, lap, links, seismic, shear/torsion, stability, crack width or construction acceptance is established.']};
}
