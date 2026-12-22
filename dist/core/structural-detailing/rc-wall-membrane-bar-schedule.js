/** Source-replayed rectangular wall membrane tie screening; editable straight bars, not code design. */
import {buildCoupledPlateWallActionSchedules} from '../structural/coupled-plate-wall-action-schedules.js';
import {assembleRectangularWallMembrane} from '../structural/rectangular-wall-membrane.js';
import {checkJSON,plain,rows,unique,id,text,finite,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const eps=1e-7;
export async function designRcWallMembraneBars(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','scheduleInput','expectedScheduleSHA256','objectId','design','candidates'],'wall bars');
 if(p.format!=='tensorarchitect-rc-wall-membrane-bars'||p.schemaVersion!==1)fail('format');
 const objectId=id(p.objectId);if(typeof p.expectedScheduleSHA256!=='string'||!/^[a-f0-9]{64}$/.test(p.expectedScheduleSHA256))fail('schedule SHA-256');
 const schedule=await buildCoupledPlateWallActionSchedules(p.scheduleInput),scheduleSHA256=await hashJSON(schedule);if(scheduleSHA256!==p.expectedScheduleSHA256)fail('Stale schedule SHA-256');
 const w=p.scheduleInput.cases[0].recoveryInput.feedbackInput.model.wall;
 return screenWallMembraneSamples(p,schedule,scheduleSHA256,w,false);
}
/** Fresh CST rows from the whole-building solver. Explicit mapping, not physical BIM approval. */
export async function screenRcMultiSurfaceWallSamples(p,schedule,scheduleSHA256,w){
 checkJSON(p);checkJSON(schedule);
 if(await hashJSON(schedule)!==scheduleSHA256)fail('Stale wall samples');
 if(w.format!=='tensorarchitect-rectangular-wall-membrane'||w.openings?.length)fail('Only solid rectangular wall candidate supported');
 const mesh=assembleRectangularWallMembrane(w),objectId=id(p.objectId),cases=rows(schedule.caseReceipts,'wall cases',20),samples=rows(schedule.wallRows,'wall samples',10000);
 if(!cases.length||samples.length!==cases.length*mesh.elements.length)fail('Incomplete wall sample coverage');
 unique(cases.map(c=>id(c.caseId)),'wall case IDs');
 if(![schedule.sourceModelSHA256,schedule.basisSHA256,...cases.map(c=>c.caseModelSHA256)].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))fail('Invalid wall source digest');
 if(!Number.isInteger(schedule.sourceRevision)||schedule.sourceRevision<0)fail('Invalid wall source revision');
 for(const c of cases)for(const e of mesh.elements){
  const rr=samples.filter(v=>v.caseId===c.caseId&&v.elementId===e.id);
  if(rr.length!==1)fail('Incomplete wall sample coverage');
  const r=rr[0],position=[0,1,2].map(i=>e.nodeIds.reduce((sum,n)=>sum+mesh.nodes.find(v=>v.id===n).position[i],0)/3);
  if(r.objectId!==objectId||r.caseModelSHA256!==c.caseModelSHA256||JSON.stringify(r.nodeIds)!==JSON.stringify(e.nodeIds)||![r.Nu,r.Nv,r.Nuv].every(Number.isFinite)||!Array.isArray(r.positionM)||r.positionM.length!==3||r.positionM.some((v,i)=>!Number.isFinite(v)||v!==position[i]))fail('Invalid wall sample binding');
 }
 return screenWallMembraneSamples(p,schedule,scheduleSHA256,w,true);
}
async function screenWallMembraneSamples(p,schedule,scheduleSHA256,w,multi){
 const objectId=id(p.objectId);
 const d=plain(p.design,['effectiveStressMPa','yieldMPa','minimumUAreaMm2PerM','minimumVAreaMm2PerM','coverMm','minimumGapMm','maximumPitchMm','densityKgM3','steelSource','detailSource','modelSource','midplaneSource','densitySource'],'design');
 const fy=finite(d.yieldMPa,'yield',1,2000),fs=finite(d.effectiveStressMPa,'stress',1e-6,fy),minU=finite(d.minimumUAreaMm2PerM,'minimum U area',1,1e6),minV=finite(d.minimumVAreaMm2PerM,'minimum V area',1,1e6),cover=finite(d.coverMm,'cover',0,10000),gap=finite(d.minimumGapMm,'gap',0,10000),maxPitch=finite(d.maximumPitchMm,'maximum pitch',1,10000),rho=finite(d.densityKgM3,'density',1,30000);
 for(const k of ['steelSource','detailSource','modelSource','midplaneSource','densitySource'])text(d[k],k,4000);
 const candidates=rows(p.candidates,'candidates',16).map(c=>{plain(c,['id','diameterMm','maximumPitchMm','source'],'candidate');return {id:id(c.id),diameterMm:finite(c.diameterMm,'diameter',1,100),maximumPitchMm:finite(c.maximumPitchMm,'pitch',1,maxPitch),source:text(c.source,'candidate source',4000)};});if(!candidates.length)fail('no candidates');unique(candidates.map(c=>c.id),'candidate ids');
 if(w.openings?.length||!['+X','+Y'].includes(w.axis)||!schedule.wallRows.length||schedule.wallRows.some(r=>r.objectId!==objectId))fail('Only one whole solid rectangular wall object supported');
 const L=w.lengthM*1000,H=w.heightM*1000,t=w.thicknessM*1000,origin=w.originM.map(x=>x*1000),U=w.axis==='+X'?[1,0,0]:[0,1,0],V=[0,0,1],W=w.axis==='+X'?[0,-1,0]:[1,0,0];
 // Each signed membrane tensor is represented by orthogonal tensile ties and a 45-degree compressive field.
 // Diagonal compression has normal contributions -|Nuv| and off-diagonal Nuv. Negative residual normal forces are NOT steel resistance.
 const demandRows=schedule.wallRows.map(r=>{const a=Math.abs(r.Nuv);return {caseId:r.caseId,elementId:r.elementId,objectId:r.objectId,...(multi?{caseModelSHA256:r.caseModelSHA256,nodeIds:r.nodeIds}:{recoverySHA256:r.recoverySHA256}),positionM:r.positionM,Nu:r.Nu,Nv:r.Nv,Nuv:r.Nuv,uTieNPerM:Math.max(0,r.Nu+a),vTieNPerM:Math.max(0,r.Nv+a),uResidualCompressionNPerM:Math.max(0,-r.Nu-a),vResidualCompressionNPerM:Math.max(0,-r.Nv-a),diagonalCompressionNPerM:2*a};});
 const uControl=demandRows.reduce((a,b)=>b.uTieNPerM>a.uTieNPerM?b:a),vControl=demandRows.reduce((a,b)=>b.vTieNPerM>a.vTieNPerM?b:a),requiredU=Math.max(minU,uControl.uTieNPerM/fs),requiredV=Math.max(minV,vControl.vTieNPerM/fs);
 const trials=candidates.map(c=>{const a=Math.PI*(c.diameterMm/2)**2,r=c.diameterMm/2,edge=cover+r+eps,inner=t/2-edge-c.diameterMm-gap-eps;
  const reject=reason=>({...c,status:reason,layout:null,nominalMassKg:null});
  if(L<=2*edge||H<=2*edge||2*inner<c.diameterMm+gap+eps)return reject('geometry-not-demonstrated');
  // Equal spacing between first/last centerlines; conservative double edge distances in the effective pitch.
  const grid=span=>{const n=Math.ceil((span-2*edge)/c.maximumPitchMm),pitch=(span-2*edge)/n;return {count:n+1,pitchMm:pitch,effectivePitchMm:Math.max(pitch,2*edge),edgeMm:edge};};
  const u=grid(H),v=grid(L);if(u.count+v.count>512)return reject('bar-budget');
  if(Math.min(u.pitchMm,v.pitchMm)<c.diameterMm+gap+eps||Math.max(u.effectivePitchMm,v.effectivePitchMm)>c.maximumPitchMm)return reject('spacing-not-demonstrated');
  const providedU=2000*a/u.effectivePitchMm,providedV=2000*a/v.effectivePitchMm,nominalMassKg=2*a*rho*(u.count*(L-2*cover)+v.count*(H-2*cover))/1e9;
  return {...c,status:providedU>=requiredU&&providedV>=requiredV?'ideal-tie-candidate':'tie-area-not-demonstrated',layout:{u,v,outerNormalMm:t/2-edge,innerNormalMm:inner,providedUAreaMm2PerM:providedU,providedVAreaMm2PerM:providedV},nominalMassKg};});
 const best=trials.filter(x=>x.status==='ideal-tie-candidate').sort((a,b)=>a.nominalMassKg-b.nominalMassKg||a.id.localeCompare(b.id))[0];
 const world=(u,v,n)=>origin.map((x,i)=>x+U[i]*u+V[i]*v+W[i]*n),bars=[];
 if(best){const {u,v,outerNormalMm,innerNormalMm}=best.layout,a=Math.PI*(best.diameterMm/2)**2;for(const face of [-1,1])for(const direction of ['U','V']){const g=direction==='U'?u:v,n=face*(direction==='U'?outerNormalMm:innerNormalMm),len=(direction==='U'?L:H)-2*cover;
  for(let i=0;i<g.count;i++){const c=g.edgeMm+i*g.pitchMm,startMm=direction==='U'?world(cover,c,n):world(c,cover,n),endMm=direction==='U'?world(L-cover,c,n):world(c,H-cover,n);bars.push({id:`${objectId}:${face===1?'plus':'minus'}:${direction}:${i+1}`,objectId,face,direction,diameterMm:best.diameterMm,startMm,endMm,lengthMm:len,massKg:a*len*rho/1e9});}}}
 const out={format:multi?'tensorarchitect-rc-multi-surface-wall-sampled-candidate':'tensorarchitect-rc-wall-membrane-bars-result',schemaVersion:1,status:best?'nominal-tie-layout-selected':'no-demonstrated-candidate',objectId,sourceModelSHA256:schedule.sourceModelSHA256,sourceRevision:schedule.sourceRevision,basisSHA256:schedule.basisSHA256,scheduleSHA256,inputSHA256:await hashJSON(p),geometry:{originMm:origin,axes:{U,V,W},lengthMm:L,heightMm:H,thicknessMm:t},design:d,demandRows,controls:{u:uControl,v:vControl,requiredUAreaMm2PerM:requiredU,requiredVAreaMm2PerM:requiredV},trials,selectedCandidateId:best?.id??null,bars:best?bars:null,quantities:best?{count:bars.length,totalLengthMm:bars.reduce((s,b)=>s+b.lengthMm,0),nominalMassKg:bars.reduce((s,b)=>s+b.massKg,0)}:null,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,physicalBIMMappingVerified:false,allRequiredCasesVerified:false,concreteCompressionVerified:false,anchorageVerified:false,limitations:['Only replayed static membrane samples of a single solid rectangular wall with explicitly confirmed analysis midplane; no wall bending, openings, beam-column joints or complete building approval.','Supplied ideal 45-degree compressive field with orthogonal tensile ties; compressive demands retained but not checked, no code resistance or minimum reinforcement inferred. Equal steel split over two faces; sampled ties only, not full spatial or required load-case envelope.','Editable nominal straight-bar axes and diameter, no actual BIM insertion, bend, lap, anchorage, boundary confinement, installation or fabrication approval. Cover is nominal bar surface/end clearance.']};checkJSON(out);return out;
}
