import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {runPreparedBimBuildingCombinations} from '../../dist/core/structural/bim-building-load-combinations.js';
import {buildBimCombinationRcReference} from '../../dist/core/structural-detailing/rc-bim-combination-reference.js';
import {buildBimRcProportionalScreen} from '../../dist/core/structural-detailing/rc-bim-proportional-screen.js';
const src='Public synthetic proportional trial, not a project design condition';
// Independent generated multi-storey grids; all connections, supports and loads explicit.
function fixture({bays,width,depth,height,pressure,nodal,footings}){
 const project=createBimDemoProject({id:'SYN-RAY-'+bays}),template=project.bim.elements.find(o=>o.category==='column');
 project.bim.elements=[];project.bim.assignments=[];project.walls=[];project.openings=[];project.spaces=[];project.levels[1].elevation=height;project.levels.forEach(l=>{l.height=height;l.slabThickness=.25;});
 const members=[],nodes=[],plates=[],walls=[],feet=[],nid=(x,y,z)=>`N${x}-${y}-${z}`;
 const B=bays+1,L=bays*width;
 project.bim.authoring={schemaVersion:1,grids:[],nodes:[{id:'W-A',name:'A',buildingId:project.buildings[0].id,x:0,y:0},{id:'W-B',name:'B',buildingId:project.buildings[0].id,x:L,y:0}],walls:[],openings:[],rooms:[],slabs:[],constraints:[]};
 const elem=(id,category,levelId,geometry)=>project.bim.elements.push({...structuredClone(template),id,name:id,category,typeId:'TYPE-'+category.toUpperCase(),levelId,geometry});
 const member=(id,category,levelId,a,b,from,to,localY)=>{elem('O-'+id,category,levelId,{kind:'segment',start:a,end:b,section:'rectangle',width:.4,height:.25,wallThickness:0});members.push({id,objectId:'O-'+id,from,to,localY,orientation:'forward',connectionSource:src,materialId:'M',sectionId:'S'});};
 for(let z=0;z<3;z++)for(let y=0;y<2;y++)for(let x=0;x<B;x++){
  const id=nid(x,y,z);nodes.push({id,restraints:Array(6).fill(z===0),supportSource:src});
  if(z===0&&footings){const fid='BASE-'+id;elem(fid,'foundation',project.levels[0].id,{kind:'box',x:width*x-.5,y:depth*y-.5,z:-.5,width:1,depth:1,height:.5,rotation:0});feet.push({id:'F-'+id,objectId:fid,nodeId:id,subgradeModulusNPerM3:40e6,source:src,referencePlane:'top',geometrySource:src});}
 }
 for(let z=1;z<=2;z++){
  const levelId=project.levels[z-1].id;
  for(let x=0;x<B;x++)nodes.push({id:`WT${x}-${z}`,restraints:Array(6).fill(false),supportSource:src});
  for(let y=0;y<2;y++)for(let x=0;x<B;x++){
   const a=[width*x,depth*y,0],b=[width*x,depth*y,height],id=`C${x}-${y}-${z}`;
   if(y===0){const top=[width*x,0,height-.25];member(id,'column',levelId,a,top,nid(x,y,z-1),`WT${x}-${z}`,[1,0,0]);member(id+'-stub','column',levelId,top,b,`WT${x}-${z}`,nid(x,y,z),[1,0,0]);}
   else member(id,'column',levelId,a,b,nid(x,y,z-1),nid(x,y,z),[1,0,0]);
   if(x)member(`BX${x}-${y}-${z}`,'beam',levelId,[width*(x-1),depth*y,height],b,nid(x-1,y,z),nid(x,y,z),[0,1,0]);
   if(y)member(`BY${x}-${y}-${z}`,'beam',levelId,[width*x,0,height],b,nid(x,0,z),nid(x,y,z),[-1,0,0]);
  }
  const objectId='SLAB-'+z;elem(objectId,'slab',levelId,{kind:'extrusion',profile:[[0,0],[L,0],[L,depth],[0,depth]],holes:[],z:height-.075,height:.15});
  const gridX=Array.from({length:B},(_,x)=>x/bays),gridY=[0,1],nodeConditions=[],connections=[];
  for(let y=0;y<2;y++)for(let x=0;x<B;x++){const id=`N${x}:${y}`;nodeConditions.push({id,fixed:[false,false,false],supportSource:src});connections.push({surfaceNodeId:id,frameNodeId:nid(x,y,z),source:src});}
  plates.push({id:'P'+z,objectId,source:src,connections,parameters:{gridX,gridY,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,sources:{geometry:src,material:src,foundation:src,shearCorrection:src},nodeConditions,cellLoads:Array.from({length:bays},(_,x)=>({id:`E${x}:0`,pressurePa:pressure,source:src}))}});
  const wallId='WALL-'+z,wn=[],wc=[];
  project.bim.authoring.walls.push({id:wallId,name:wallId,levelId,startNodeId:'W-A',endNodeId:'W-B',thickness:.15,heightMode:'fixed',height:height-.25,materialId:'MAT-CONCRETE',kind:'internal'});
  for(let j=0;j<2;j++)for(let i=0;i<B;i++){const id=`W${i}:${j}`;wn.push({id,fixed:[z===1&&j===0,z===1&&j===0],force:[0,0],supportSource:src,loadSource:src});wc.push({surfaceNodeId:id,frameNodeId:j===0?nid(i,0,z-1):`WT${i}-${z}`,source:src});}
  walls.push({id:'W'+z,objectId:wallId,source:src,connections:wc,parameters:{subdivisionsU:bays,subdivisionsV:1,EPa:30e9,nu:.2,sources:{geometry:src,material:src,mesh:src},nodes:wn,openingSources:[]}});
 }
 return {project,members,nodes,plates,walls,feet,nodal,vertical:2*L*depth*pressure+4*B*nodal};
}
const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[[-145,-70],[-145,70],[145,-70],[145,70]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:src}))};
async function make(f){
 const project=normalizeBuildingProject(f.project),sha=await hashJSON(project),g={project,expectedProjectSHA256:sha,partialScopeSource:src,frame:{modelId:'F-RAY',basis:{source:src},memberAssignments:f.members,nodeConditions:f.nodes,materials:[{id:'M',E:30e9,G:12.5e9,density:2400,source:src}],sections:[{id:'S',A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source:src}],loadCases:[{id:'G',source:src,nodalLoads:f.nodes.filter(n=>!n.restraints[0]&&n.id.startsWith('N')).map(n=>({nodeId:n.id,forces:[0,0,-f.nodal],moments:[0,0,0]}))}]},plates:f.plates,walls:f.walls,footings:f.feet},q=structuredClone(g);
 q.frame.loadCases[0].id='Q';for(const l of q.frame.loadCases[0].nodalLoads)l.forces[2]*=.5;for(const p of q.plates)for(const c of p.parameters.cellLoads)c.pressurePa*=.5;
 const input={expectedProjectSHA256:sha,cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:q}],combinations:[{id:'C',source:src,factors:[{caseId:'G',factor:1},{caseId:'Q',factor:1}]}]};
 const combination=await runPreparedBimBuildingCombinations(input);assert.equal(combination.report.status,'candidate-combinations-solved',JSON.stringify(combination.report.gaps));
 const a=combination.report.independentWrenchAudits[0];assert.ok(Math.abs(a.reactionForceN[2]-1.5*f.vertical)<=1e-8*1.5*f.vertical);assert.ok(a.relativeForceError<=1e-8&&a.relativeMomentError<=1e-8);
 const request={project,combinationReport:combination.report,expectedReportSHA256:combination.reportSHA256,members:f.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}))};
 return {request,input,reaction:a.reactionForceN[2]};
}
function independent(s,strain,n=192){
 const r=[0,0,0],e=(x,y)=>strain.center+strain.gradientXPerMm*x+strain.gradientYPerMm*y;
 const c=t=>t<=0?0:t>=s.concrete.peakStrain?s.concrete.strengthMPa:s.concrete.strengthMPa*(2*t/s.concrete.peakStrain-(t/s.concrete.peakStrain)**2),st=t=>Math.max(-s.steel.yieldMPa,Math.min(s.steel.yieldMPa,s.steel.modulusMPa*t));
 const add=(cx,cy,b,h,stress,k)=>{const dx=b/k,dy=h/k;for(let i=0;i<k;i++)for(let j=0;j<k;j++){const x=cx-b/2+(i+.5)*dx,y=cy-h/2+(j+.5)*dy,f=stress(e(x,y))*dx*dy;r[0]+=f;r[1]+=f*y;r[2]+=f*x;}};
 add(0,0,s.widthMm,s.depthMm,c,n);for(const p of s.patches)add(p.xMm,p.yMm,p.widthMm,p.depthMm,t=>st(t)-c(t),32);return [r[0]/1000,r[1]/1e6,r[2]/1e6];
}
async function screen(referenceRequest,factors=[1,1.25,4]){const base=await buildBimCombinationRcReference(referenceRequest),input={referenceRequest,expectedReferenceSHA256:base.reportSHA256,factors,factorSource:src};return {input,result:await buildBimRcProportionalScreen(input)};}
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM proportional screen entire '+cfg.bays+'-bay building and isolated revisions',async()=>{
 const f=fixture(cfg),{request,reaction,input:combinationInput}=await make(f),{input,result}=await screen(request),r=result.report;
 assert.equal(r.coverage.length,f.members.length);assert.equal(r.actions.length,2*f.members.length);assert.equal(r.quantityRelease,false);assert.equal(r.wholeBuildingVerified,false);assert.equal(result.reportSHA256,await hashJSON(JSON.parse(result.files['proportional-screen.json'])));
 let max=0,witnesses=0;for(const a of r.actions)for(const t of a.trials){for(const k of ['axialKN','momentXKNm','momentYKNm'])assert.equal(t.demand[k],a.demand[k]*t.factor);if(t.status==='admissible-equilibrium-witness'){const actual=independent(section,t.strain),target=[t.demand.axialKN,t.demand.momentXKNm,t.demand.momentYKNm];max=Math.max(max,...actual.map((v,i)=>Math.abs(v-target[i])/Math.max(1,Math.abs(target[i]))));assert.ok(t.maxScaledResidual<=1e-8);witnesses++;}}
 assert.ok(witnesses>0&&max<.002);assert.ok(r.actions.every(a=>a.zeroDemand?a.trials.length===1:a.trials.length===3));
 const bad=structuredClone(request);bad.members[0].section.widthMm+=20;bad.members[1].section.concrete.strengthMPa=0;
 const partial=(await screen(bad)).result.report;assert.equal(partial.coverage.filter(v=>v.status==='blocked-invalid-section-mapping').length,2);assert.deepEqual(partial.actions,r.actions.filter(a=>!bad.members.slice(0,2).some(m=>m.memberId===a.memberId)));
 await assert.rejects(()=>buildBimRcProportionalScreen({...input,expectedReferenceSHA256:'0'.repeat(64)}),/Stale/);await assert.rejects(()=>buildBimRcProportionalScreen({...input,factors:[1,1]}),/strictly/);
 const missing=structuredClone(combinationInput);missing.cases[0].input.plates[0].parameters.cellLoads=[];const blocked=await runPreparedBimBuildingCombinations(missing),blockedScreen=(await screen({...request,combinationReport:blocked.report,expectedReportSHA256:blocked.reportSHA256})).result;assert.equal(blockedScreen.report.actions.length,0);assert.ok(!('proportional-trials.csv' in blockedScreen.files));
 const revised=structuredClone(f);revised.project.revision++;revised.plates[0].parameters.cellLoads[0].pressurePa*=1.1;revised.vertical+=cfg.width*cfg.depth*cfg.pressure*.1;
 const next=await make(revised),updated=(await screen(next.request)).result;assert.notEqual(updated.report.referenceSHA256,r.referenceSHA256);assert.notDeepEqual(updated.report.actions.map(a=>a.demand),r.actions.map(a=>a.demand));await assert.rejects(()=>buildBimRcProportionalScreen({...input,referenceRequest:next.request}),/Stale/);
 console.log('PROPORTIONAL_EVIDENCE',JSON.stringify({bays:cfg.bays,footings:cfg.footings,members:f.members.length,actions:r.actions.length,witnesses,maxIndependent:max,partialActions:partial.actions.length,reaction,revisedReaction:next.reaction,blockedRows:blockedScreen.report.coverage.length}));
});
test('BIM proportional screen distinguishes necessary exclusion from unknown inversion',async()=>{
 const f=fixture({bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500000,footings:false}),{request}=await make(f),{result}=await screen(request,[1,4]);
 const excluded=result.report.actions.flatMap(a=>a.trials.filter(t=>t.status==='excluded-by-necessary-bound'));
 assert.ok(excluded.length>0);assert.ok(excluded.every(t=>t.stressBound.necessaryBoundExceeded&&t.stressBound.upperFactor<1-1e-10));assert.ok(result.report.coverage.some(v=>v.status==='necessary-bound-exceeded-at-trial'));assert.equal(result.report.readyForConstruction,false);
 const unknown=result.report.actions.flatMap(a=>a.trials.filter(t=>t.status==='equilibrium-not-demonstrated'));assert.ok(unknown.every(t=>!t.stressBound.necessaryBoundExceeded));
 console.log('PROPORTIONAL_LIMIT_EVIDENCE',JSON.stringify({excluded:excluded.length,unknown:unknown.length,coverage:result.report.coverage.length}));
});

import {reviewBimBuildingStability} from '../../dist/core/structural/bim-building-stability.js';
import {solveMultiSurfaceFrameStability} from '../../dist/core/structural/coupled-frame-stability.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM stability exact combination replay '+cfg.bays+' bay',async()=>{
 const f=fixture(cfg),{input:combinationInput}=await make(f);
 // Two distinct signed simultaneous combinations, not component-envelope loads.
 combinationInput.combinations.push({id:'C2',source:src,factors:[{caseId:'G',factor:1},{caseId:'Q',factor:0}]});
 const original=structuredClone(combinationInput),combined=await runPreparedBimBuildingCombinations(combinationInput);
 const request={combinationInput,expectedCombinationReportSHA256:combined.reportSHA256,maxLoadFactor:1e5,searchSource:src};
 const result=await reviewBimBuildingStability(request),r=result.report;
 assert.equal(r.reviews.length,2);assert.equal(r.stableAtAllReferences,true);assert.equal(r.engineeringApproved,false);assert.equal(r.wholeBuildingVerified,false);
 assert.equal(result.reportSHA256,await hashJSON(JSON.parse(result.files['stability-review.json'])));
 let maxAxial=0;
 for(const v of r.reviews){const c=combined.report.combinations.results.find(c=>c.id===v.combinationId),s=v.stability;assert.ok(s,JSON.stringify(v));assert.equal(s.referenceAxialForces.length,f.members.length);
  const direct=await solveMultiSurfaceFrameStability({format:'tensorarchitect-multi-surface-frame-stability',schemaVersion:1,staticRequest:c.request,referenceSource:c.source,maxLoadFactor:request.maxLoadFactor});assert.deepEqual(s,direct);
  for(const a of s.referenceAxialForces){const m=c.result.frameMembers.find(m=>m.id===a.id);maxAxial=Math.max(maxAxial,Math.abs(a.compressionN-m.localEndForces[0]),Math.abs(a.compressionN+m.localEndForces[6]));}
  assert.ok(s.bracket&&s.bracket.relativeWidth<=1e-8);assert.ok(s.criticalLoadFactorEstimate>1);
 }
 // Entire static load vector C is 1.5 times C2, hence initial stress is 1.5 times C2.
 const factors=r.reviews.map(v=>v.stability.criticalLoadFactorEstimate);assert.ok(Math.abs(factors[1]/factors[0]-1.5)<1e-6);assert.ok(maxAxial<1e-6);
 const limited=await reviewBimBuildingStability({...request,maxLoadFactor:1});assert.equal(limited.report.status,'candidate-finite-search');assert.equal(limited.report.minimumDetectedFactor,null);
 const revised=structuredClone(f);revised.project.revision++;revised.plates[0].parameters.cellLoads[0].pressurePa*=1.1;revised.vertical+=cfg.width*cfg.depth*cfg.pressure*.1;
 const changed=await make(revised);await assert.rejects(()=>reviewBimBuildingStability({...request,combinationInput:changed.input}),/Stale/);
 const next=await reviewBimBuildingStability({...request,combinationInput:changed.input,expectedCombinationReportSHA256:changed.request.expectedReportSHA256});assert.notEqual(next.report.projectSHA256,r.projectSHA256);assert.notEqual(next.report.reviews[0].stability.criticalLoadFactorEstimate,factors[0]);
 const missing=structuredClone(combinationInput);missing.cases[0].input.plates[0].parameters.cellLoads=[];const blocked=await runPreparedBimBuildingCombinations(missing),b=await reviewBimBuildingStability({...request,combinationInput:missing,expectedCombinationReportSHA256:blocked.reportSHA256});assert.equal(b.report.status,'upstream-blocked');assert.equal(b.report.stableAtAllReferences,null);assert.equal(b.report.reviews.length,0);assert.ok(!('stability-member-axial.csv' in b.files));
 await assert.rejects(()=>reviewBimBuildingStability({...request,searchSource:''}),/source/);assert.deepEqual(combinationInput,original);
 console.log('BIM_STABILITY_EVIDENCE',JSON.stringify({bays:cfg.bays,footings:cfg.footings,members:f.members.length,factors,maxAxial,relativeBracketWidths:r.reviews.map(v=>v.stability.bracket.relativeWidth),revisedFactor:next.report.reviews[0].stability.criticalLoadFactorEstimate,finiteSearch:limited.report.status,blocked:b.report.status}));
});


import {reviewBimBuildingModal} from '../../dist/core/structural/bim-building-modal.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM modal spectrum current replay '+cfg.bays+' bay',async()=>{
 const f=fixture(cfg),{input:combinationInput}=await make(f),c=await runPreparedBimBuildingCombinations(combinationInput),model=c.report.combinations.results[0].request.model;
 const modalReview={caseId:'C',expectedCombinationResultSHA256:c.report.combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...model.plates,...model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),spectrumReview:{direction:'X',minimumModeledMassRatio:.9,spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:src,dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:100,acceleration:2}]},driftPairs:[{id:'D',lowerNodeId:'N0-1-1',upperNodeId:'N0-1-2',source:src}]}};
 const input={combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview},a=await reviewBimBuildingModal(input),m=a.report.modal.result,s=a.report.modal.spectrumReview;
 assert.equal(a.report.status,'candidate-modal-review');assert.equal(a.report.wholeBuildingVerified,false);assert.equal(a.reportSHA256,await hashJSON(JSON.parse(a.files['modal-review.json'])));assert.equal(m.modes.length,6);assert.ok(m.execution.maxRelativeResidual<1e-7&&m.execution.maxMassOrthogonalityError<1e-8);for(const v of m.modes)assert.ok(Math.abs(v.frequencyHz*v.periodS-1)<1e-10);
 const doubled=structuredClone(input);doubled.modalReview.spectrumReview.spectrum.points.forEach(v=>v.acceleration*=2);const b=(await reviewBimBuildingModal(doubled)).report.modal.spectrumReview;assert.ok(s.equivalentDirectionalInertiaPeakN>0);assert.ok(Math.abs(b.equivalentDirectionalInertiaPeakN/s.equivalentDirectionalInertiaPeakN-2)<1e-10);assert.ok(s.driftPairs[0].peakDriftRatio>0);assert.ok(Math.abs(b.driftPairs[0].peakDriftRatio/s.driftPairs[0].peakDriftRatio-2)<1e-10);
 const revised=structuredClone(input);revised.combinationInput.cases[0].input.plates[0].parameters.cellLoads[0].pressurePa*=1.1;await assert.rejects(()=>reviewBimBuildingModal(revised),/Stale/);const fresh=await runPreparedBimBuildingCombinations(revised.combinationInput);revised.expectedCombinationReportSHA256=fresh.reportSHA256;await assert.rejects(()=>reviewBimBuildingModal(revised),/Stale modal/);revised.modalReview.expectedCombinationResultSHA256=fresh.report.combinationResultSHA256;const v=await reviewBimBuildingModal(revised);assert.notEqual(v.reportSHA256,a.reportSHA256);
 const bad=structuredClone(input);bad.modalReview.surfaceMass.pop();await assert.rejects(()=>reviewBimBuildingModal(bad),/mass required/);const missing=structuredClone(input);missing.combinationInput.cases[0].input.plates[0].parameters.cellLoads=[];const blocked=await runPreparedBimBuildingCombinations(missing.combinationInput);missing.expectedCombinationReportSHA256=blocked.reportSHA256;const k=await reviewBimBuildingModal(missing);assert.equal(k.report.status,'upstream-blocked');assert.equal(k.report.modal,null);assert.equal(k.files['modal-modes.csv'],undefined);
 console.log(JSON.stringify({bays:cfg.bays,members:f.members.length,frequency:m.modes[0].frequencyHz,residual:m.execution.maxRelativeResidual,orthogonality:m.execution.maxMassOrthogonalityError,massRatio:s.massCheck.ratio,drift:s.driftPairs[0].peakDriftRatio,inertia:s.equivalentDirectionalInertiaPeakN}));
});

for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM modal bounded expansion '+cfg.bays+' bay',async()=>{
 const f=fixture(cfg),{input:combinationInput}=await make(f),c=await runPreparedBimBuildingCombinations(combinationInput),model=c.report.combinations.results[0].request.model;
 const modalReview={caseId:'C',expectedCombinationResultSHA256:c.report.combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...model.plates,...model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),spectrumReview:{direction:'X',minimumModeledMassRatio:.9,spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:src,dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:100,acceleration:2}]},driftPairs:[{id:'D',lowerNodeId:'N0-1-1',upperNodeId:'N0-1-2',source:src}]},modeExpansion:{maximumModeCount:250,source:src,relativeTolerance:.01,absoluteTolerances:{displacementM:1e-7,driftRatio:1e-7,forceN:1,momentNm:1}}};
 const input={combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview},before=structuredClone(input),a=await reviewBimBuildingModal(input),m=a.report.modal,e=m.modeExpansion,t=m.spectrumReview.modeTruncationReview;
 assert.deepEqual(input,before);assert.equal(e.solvedModeCount,e.availableFreeDofs);assert.equal(m.result.modes.length,e.solvedModeCount);assert.ok(e.availableFreeDofs>6);assert.equal(e.modeCounts.at(-1),e.solvedModeCount);assert.ok(e.modeCounts.length<=8);assert.ok(Math.abs(e.representedMassRatio-e.maximumRepresentableRatio)<1e-10);assert.ok(t.prefixes[0].representedMassRatio<.9);assert.ok(t.prefixes.every((v,i)=>i===0||v.representedMassRatio>=t.prefixes[i-1].representedMassRatio));assert.equal(e.engineeringApproved,false);assert.equal(e.completeSpectrumVerified,false);assert.ok(a.files['modal-expansion.csv'].includes(e.status));assert.equal(a.reportSHA256,await hashJSON(JSON.parse(a.files['modal-review.json'])));
 const limited=structuredClone(input);limited.modalReview.modeExpansion.maximumModeCount=6;const b=(await reviewBimBuildingModal(limited)).report.modal.modeExpansion;assert.equal(b.solvedModeCount,6);assert.equal(b.massPassed,false);assert.equal(b.responsePassed,null);assert.notEqual(b.status,'candidate-prefix-converged');
 const ceiling=structuredClone(input);ceiling.modalReview.spectrumReview.minimumModeledMassRatio=.99;const d=(await reviewBimBuildingModal(ceiling)).report.modal.modeExpansion;assert.equal(d.status,'projected-mass-ceiling-below-target');assert.equal(d.massPassed,false);assert.equal(d.responsePassed,true);
 const noMass=structuredClone(input);noMass.modalReview.surfaceMass.pop();await assert.rejects(()=>reviewBimBuildingModal(noMass),/mass required/);
 const invalid=structuredClone(input);invalid.modalReview.modeExpansion.maximumModeCount=5;await assert.rejects(()=>reviewBimBuildingModal(invalid),/maximum mode count/);const stale=structuredClone(input);stale.expectedCombinationReportSHA256='0'.repeat(64);await assert.rejects(()=>reviewBimBuildingModal(stale),/Stale/);
 console.log('MODAL_EXPANSION_EVIDENCE',JSON.stringify({bays:cfg.bays,free:e.availableFreeDofs,counts:e.modeCounts,ratios:t.prefixes.map(v=>v.representedMassRatio),ceiling:e.maximumRepresentableRatio,status:e.status,responsePassed:e.responsePassed,lastWorst:t.comparisons.at(-1).worstChannel,limited:b.status}));
});

import {reviewBuildingModal} from '../../dist/core/structural/building-modal-review.js';

// Same two-storey native fixture as the replay tests. The equipment starts at
// world z=6. The node at z=3 is in the equipment's storey band but 3 m below it.
async function mountFixture({support,node='N0-1-2',offset=false,category='equipment',geometry}={}){
 const cfg={bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:false},f=fixture(cfg);
 const properties=[];
 if(support){
  properties.push({set:'TensorArchitectMassMount',name:'SupportObjectId',type:'text',value:support});
  if(node)properties.push({set:'TensorArchitectMassMount',name:'FrameNodeId',type:'text',value:node});
 }
 const eq={...structuredClone(f.project.bim.elements.find(v=>v.category==='column')),id:'MOUNT-EQ',name:'Synthetic upper equipment',
  category,typeId:'TYPE-'+category.toUpperCase(),levelId:f.project.levels[1].id,properties,
  geometry:geometry??{kind:'box',x:offset ? .5 : 0,y:cfg.depth,z:cfg.height,width:.2,depth:.3,height:.4,rotation:0}};
 f.project.bim.elements.push(eq);
 const {input:combinationInput}=await make(f),c=await runPreparedBimBuildingCombinations(combinationInput),model=c.report.combinations.results[0].request.model;
 const modalReview={caseId:'C',expectedCombinationResultSHA256:c.report.combinationResultSHA256,source:src,modeCount:6,
  surfaceMass:[...model.plates,...model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src}))};
 const input={combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview};
 function place(nodeId){
  const p=structuredClone(input);
  p.modalReview.additionalNodalMass={sourceModelSHA256:c.report.projectSHA256,sourceRevision:c.report.sourceRevision,
   entries:[{objectId:eq.id,nodeId,massKg:1000,source:src}]};
  return p;
 }
 return {input,place,coupled:{...c.report,stageCalculated:true},project:combinationInput.cases[0].input.project};
}
function withSpectrum(p){
 p.modalReview.spectrumReview={direction:'X',minimumModeledMassRatio:.9,
  spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:src,dampingRatio:.05,
   interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:100,acceleration:2}]},
  driftPairs:[{id:'D',lowerNodeId:'N0-1-1',upperNodeId:'N0-1-2',source:src}]};
 return p;
}

test('BIM equipment at roof rejects lower, fixed-base and displaced existing nodes without reassignment',async()=>{
 const {input,place}=await mountFixture(),base=await reviewBimBuildingModal(input);
 const p=place('N0-1-2'),before=structuredClone(p),a=await reviewBimBuildingModal(p);
 assert.deepEqual(p,before);
 assert.ok(Math.abs(base.report.modal.result.modes[0].frequencyHz-7.9608142729)<1e-8);
 assert.ok(Math.abs(a.report.modal.result.modes[0].frequencyHz-7.3274576906)<1e-8);
 assert.equal(a.report.modal.staticResultSHA256,base.report.modal.staticResultSHA256);
 assert.equal(a.report.status,'diagnostic-only-attachment-withheld');
 const receipt=a.report.additionalMassAttachmentReview.entries[0];
 assert.equal(receipt.status,'provisional-author-assertion');
 assert.equal(receipt.distanceToObjectBoundsM,0);
 assert.equal(receipt.physicalAttachmentVerified,false);
 assert.equal(a.reportSHA256,await hashJSON(JSON.parse(a.files['modal-review.json'])));
 assert.match(a.files['additional-nodal-mass.csv'],/provisional-author-assertion/);
 assert.match(a.files['modal-modes.csv'],/diagnostic-only-attachment-withheld/);
 assert.doesNotMatch(base.files['modal-modes.csv'],/physicalAttachmentVerified/);
 for(const [node,pattern] of [['N0-1-1',/MOUNT-EQ at N0-1-1 .*gap 3 m/],['N0-1-0',/MOUNT-EQ at N0-1-0 .*gap 6 m/],['N1-1-2',/MOUNT-EQ at N1-1-2/]]){
  const wrong=place(node),snapshot=structuredClone(wrong);
  await assert.rejects(()=>reviewBimBuildingModal(wrong),pattern);
  assert.deepEqual(wrong,snapshot);
 }
 await assert.rejects(()=>reviewBimBuildingModal(withSpectrum(p)),/attachment review withheld/);
});

test('BIM response requires a current declared support that actually meets the selected node',async()=>{
 const {place,coupled,project}=await mountFixture({support:'SLAB-2'});
 const p=withSpectrum(place('N0-1-2')),a=await reviewBimBuildingModal(p),receipt=a.report.additionalMassAttachmentReview;
 assert.equal(a.report.status,'candidate-modal-review');
 assert.equal(receipt.spectrumCandidateEligible,true);
 assert.equal(receipt.entries[0].supportObjectId,'SLAB-2');
 assert.equal(receipt.physicalAttachmentVerified,false);
 assert.equal(a.report.engineeringApproved,false);
 assert.ok(a.report.modal.spectrumReview.driftPairs[0].peakDriftRatio>0);
 await assert.rejects(()=>reviewBimBuildingModal(place('N0-1-1')),/Modeled mass mount frame node differs/);
 await assert.rejects(()=>reviewBuildingModal(coupled,p.modalReview),/Current BIM project required/);
 const stale=structuredClone(project);
 stale.bim.elements.at(-1).geometry.x+=1;
 await assert.rejects(()=>reviewBuildingModal(coupled,p.modalReview,stale),/Stale mass attachment project context/);
 for(const [cfg,pattern] of [[{support:'SLAB-1'},/not incident/],[{support:'SLAB-2',node:null},/Incomplete or invalid/],
  [{support:'SLAB-2',offset:true},/conflicts with BIM geometry/]]){
  const fixture=await mountFixture(cfg);
  await assert.rejects(()=>reviewBimBuildingModal(fixture.place('N0-1-2')),pattern);
 }
});

test('offset mass remains diagnostic only even through direct coupled review',async()=>{
 const {place,coupled,project}=await mountFixture({offset:true});
 const p=place('N0-1-0'),a=await reviewBimBuildingModal(p);
 assert.equal(a.report.status,'diagnostic-only-attachment-withheld');
 const d=a.report.additionalMassAttachmentReview.entries[0];
 assert.equal(d.status,'withheld-unreviewed-geometry-mismatch');
 assert.equal(d.levelBandMismatch,true);
 assert.equal(d.verticalGapM,6);
 assert.equal(d.horizontalGapM,.5);
 assert.equal(d.frameNodeId,'N0-1-0');
 for(const key of ['spectrumReview','residualMassReview','modeExpansion']){
  const raw={...p.modalReview,[key]:{}};
  await assert.rejects(()=>reviewBuildingModal(coupled,raw,project),/attachment review withheld/);
 }
});

import {readAdditionalNodalMass,applyAdditionalNodalMass} from '../../dist/core/structural/additional-nodal-mass.js';
test('explicit nodal mass matrix energy and atomic invalid attachment rejection',()=>{
 for(const floors of [2,3]){
  const nodes=Array.from({length:floors+1},(_,i)=>({id:'N'+i,position:[0,0,3*i]})),n=6*nodes.length;
  const M=Array.from({length:n},(_,i)=>Float64Array.from({length:n},(_,j)=>i===j?100:0));
  const raw={sourceModelSHA256:'a'.repeat(64),sourceRevision:1,entries:Array.from({length:floors},(_,i)=>({objectId:'EQ'+i,nodeId:'N'+(i+1),massKg:20*(i+1),source:src}))};
  const bound=readAdditionalNodalMass(raw,raw.sourceModelSHA256,1),initial=M.map(v=>Array.from(v)),a=applyAdditionalNodalMass(M,nodes,[],bound);
  const q=Array.from({length:n},(_,i)=>(i+1)/10);
  const energy=M.reduce((s,row,i)=>s+row.reduce((t,x,j)=>t+x*q[i]*q[j],0),0);
  const expected=100*q.reduce((s,x)=>s+x*x,0)+raw.entries.reduce((s,v,i)=>s+v.massKg*[0,1,2].reduce((t,d)=>t+q[6*(i+1)+d]**2,0),0);
  assert.ok(Math.abs(energy-expected)<1e-9);assert.equal(a.totalKg,20*floors*(floors+1)/2);
  assert.ok(M.every((row,i)=>row.every((x,j)=>i===j||x===initial[i][j])));
  const snapshot=M.map(v=>Array.from(v)),bad=structuredClone(bound);bad.entries.at(-1).nodeId='missing';
  assert.throws(()=>applyAdditionalNodalMass(M,nodes,[],bad),/Unknown/);assert.deepEqual(M.map(v=>Array.from(v)),snapshot);
  assert.throws(()=>applyAdditionalNodalMass(M,nodes,['EQ0'],bound),/overlaps/);assert.deepEqual(M.map(v=>Array.from(v)),snapshot);
  assert.throws(()=>readAdditionalNodalMass(raw,raw.sourceModelSHA256,2),/Stale/);
  assert.throws(()=>readAdditionalNodalMass({...raw,entries:[raw.entries[0],raw.entries[0]]},raw.sourceModelSHA256,1),/重复/);
 }
});
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM explicit nodal mass replay '+cfg.bays+' bay',async()=>{
 const f=fixture(cfg),eq={...structuredClone(f.project.bim.elements.find(v=>v.category==='column')),id:'EQ-1',name:'Synthetic equipment',category:'equipment',typeId:'TYPE-EQUIPMENT',geometry:{kind:'box',x:.5,y:.5,z:.2,width:.2,depth:.3,height:.4,rotation:0}};
 f.project.bim.elements.push(eq);
 const {input:combinationInput}=await make(f),c=await runPreparedBimBuildingCombinations(combinationInput),model=c.report.combinations.results[0].request.model;
 const modalReview={caseId:'C',expectedCombinationResultSHA256:c.report.combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...model.plates,...model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src}))};
 const input={combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview},base=await reviewBimBuildingModal(input);
 const added=structuredClone(input);added.modalReview.additionalNodalMass={sourceModelSHA256:c.report.projectSHA256,sourceRevision:c.report.sourceRevision,entries:[{objectId:'EQ-1',nodeId:'N0-1-2',massKg:1000,source:src}]};
 const snapshot=structuredClone(added),a=await reviewBimBuildingModal(added),m=a.report.modal.result,b=base.report.modal.result;
 assert.deepEqual(added,snapshot);assert.equal(m.additionalNodalMass.totalKg,1000);assert.equal(m.additionalNodalMass.entries[0].objectId,'EQ-1');
 assert.ok(m.mass.representedKg.every((v,i)=>Math.abs(v-b.mass.representedKg[i]-1000)<1e-7));
 assert.ok(m.modes.every((v,i)=>v.frequencyHz<=b.modes[i].frequencyHz*(1+1e-8)));assert.ok(m.modes.some((v,i)=>v.frequencyHz<b.modes[i].frequencyHz*(1-1e-6)));
 assert.equal(a.report.modal.staticResultSHA256,base.report.modal.staticResultSHA256);assert.notEqual(m.inputSHA256,b.inputSHA256);assert.notEqual(a.reportSHA256,base.reportSHA256);assert.ok(a.files['additional-nodal-mass.csv'].includes('EQ-1'));
 assert.equal(m.engineeringApproved,false);assert.equal(a.report.readyForConstruction,false);assert.ok(m.execution.massPartitionRelativeError<=1e-10&&m.execution.massClosureRelativeError<=1e-10);
 const changed=structuredClone(added);changed.modalReview.additionalNodalMass.entries[0].massKg=1200;const next=await reviewBimBuildingModal(changed);assert.notEqual(next.reportSHA256,a.reportSHA256);assert.equal(next.report.modal.result.additionalNodalMass.totalKg,1200);
 for(const [mutate,pattern] of [[v=>{v.sourceRevision++;},/Stale additional/],[v=>{v.entries[0].objectId='missing';},/supported current native/],[v=>{v.entries[0].nodeId='missing';},/Unknown additional/],[v=>{v.entries[0].massKg=0;},/mass kg/],[v=>{v.entries.push(structuredClone(v.entries[0]));},/重复/]]){
  const bad=structuredClone(added);mutate(bad.modalReview.additionalNodalMass);await assert.rejects(()=>reviewBimBuildingModal(bad),pattern);
 }
 console.log('EXPLICIT_NODAL_MASS_EVIDENCE',JSON.stringify({bays:cfg.bays,massBefore:b.mass.representedKg,massAfter:m.mass.representedKg,frequencyBefore:b.modes[0].frequencyHz,frequencyAfter:m.modes[0].frequencyHz,partition:m.execution.massPartitionRelativeError,closure:m.execution.massClosureRelativeError}));
});

test('distributed nodal mass explicit allocation and atomic rejection',()=>{
 for(const floors of [2,5]){
  const nodes=Array.from({length:floors+1},(_,i)=>({id:'N'+i,position:[0,0,3*i]})),n=nodes.length*6,M=Array.from({length:n},(_,i)=>Float64Array.from({length:n},(_,j)=>i===j?100:0));
  const attachments=Array.from({length:floors},(_,i)=>({nodeId:'N'+(i+1),massKg:10*(i+1)})),total=attachments.reduce((s,v)=>s+v.massKg,0);
  const raw={sourceModelSHA256:'a'.repeat(64),sourceRevision:1,entries:[{objectId:'EQ',massKg:total,source:src,attachments},{objectId:'FURN',nodeId:'N1',massKg:7,source:src}]};
  const bound=readAdditionalNodalMass(raw,raw.sourceModelSHA256,1),a=applyAdditionalNodalMass(M,nodes,[],bound);
  assert.equal(a.totalKg,total+7);assert.equal(a.entries.length,floors+1);assert.ok(a.entries.filter(v=>v.objectId==='EQ').every(v=>v.objectTotalMassKg===total));
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){const node=Math.floor(i/6),delta=i===j&&i%6<3?(attachments[node-1]?.massKg??0)+(node===1?7:0):0;assert.equal(M[i][j],(i===j?100:0)+delta);}
  for(const mutate of [v=>v.entries[0].massKg++,v=>v.entries[0].nodeId='N1',v=>v.entries[0].attachments[1].nodeId='N1',v=>v.entries[0].attachments[0].massKg=0,v=>v.entries[0].attachments=[],v=>v.entries.push(v.entries[0]),v=>v.sourceRevision++]){
   const bad=structuredClone(raw);mutate(bad);assert.throws(()=>readAdditionalNodalMass(bad,raw.sourceModelSHA256,1));
  }
  const snapshot=M.map(v=>Array.from(v)),bad=structuredClone(bound);bad.entries.at(-1).nodeId='absent';
  assert.throws(()=>applyAdditionalNodalMass(M,nodes,[],bad),/Unknown/);assert.deepEqual(M.map(v=>Array.from(v)),snapshot);
  assert.throws(()=>applyAdditionalNodalMass(M,nodes,['EQ'],bound),/overlaps/);assert.deepEqual(M.map(v=>Array.from(v)),snapshot);
 }
});
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM distributed nodal mass replay '+cfg.bays+' bay',async()=>{
 const f=fixture(cfg),eq={...structuredClone(f.project.bim.elements.find(v=>v.category==='column')),id:'EQ-D',name:'Synthetic distributed equipment',category:'equipment',typeId:'TYPE-EQUIPMENT',geometry:{kind:'box',x:.5,y:.5,z:.2,width:.2,depth:.3,height:.4,rotation:0}};
 f.project.bim.elements.push(eq);
 const {input:combinationInput}=await make(f),c=await runPreparedBimBuildingCombinations(combinationInput),model=c.report.combinations.results[0].request.model;
 const modalReview={caseId:'C',expectedCombinationResultSHA256:c.report.combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...model.plates,...model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src}))};
 const input={combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview},base=await reviewBimBuildingModal(input);
 const added=structuredClone(input);added.modalReview.additionalNodalMass={sourceModelSHA256:c.report.projectSHA256,sourceRevision:c.report.sourceRevision,entries:[{objectId:'EQ-D',massKg:1000,source:src,attachments:[{nodeId:'N0-1-2',massKg:400},{nodeId:'N0-1-1',massKg:600}]}]};
 const snapshot=structuredClone(added),a=await reviewBimBuildingModal(added),m=a.report.modal.result,b=base.report.modal.result;
 assert.deepEqual(added,snapshot);assert.equal(m.additionalNodalMass.totalKg,1000);assert.equal(m.additionalNodalMass.entries.length,2);
 assert.equal(a.report.status,'diagnostic-only-attachment-withheld');
 assert.equal(a.report.additionalMassAttachmentReview.spectrumCandidateEligible,false);
 assert.ok(a.report.additionalMassAttachmentReview.entries.every(e=>e.status==='withheld-distributed-support-unreviewed'&&e.objectTotalMassKg===1000&&!e.physicalAttachmentVerified));
 assert.match(a.files['additional-nodal-mass.csv'],/objectTotalMassKg/);
 await assert.rejects(()=>reviewBimBuildingModal(withSpectrum(structuredClone(added))),/attachment review withheld/);
 assert.ok(m.mass.representedKg.every((v,i)=>Math.abs(v-b.mass.representedKg[i]-1000)<1e-7));
 assert.ok(m.modes.every((v,i)=>v.frequencyHz<=b.modes[i].frequencyHz*(1+1e-8)));assert.ok(m.modes.some((v,i)=>v.frequencyHz<b.modes[i].frequencyHz*(1-1e-6)));
 assert.equal(a.report.modal.staticResultSHA256,base.report.modal.staticResultSHA256);assert.ok(a.files['additional-nodal-mass.csv'].includes('N0-1-2')&&a.files['additional-nodal-mass.csv'].includes('N0-1-1'));
 assert.equal(m.engineeringApproved,false);assert.equal(a.report.readyForConstruction,false);
 const changed=structuredClone(added);changed.modalReview.additionalNodalMass.entries[0].attachments[0].massKg=600;changed.modalReview.additionalNodalMass.entries[0].attachments[1].massKg=400;
 const next=await reviewBimBuildingModal(changed);assert.notEqual(next.reportSHA256,a.reportSHA256);assert.equal(next.report.modal.result.additionalNodalMass.totalKg,1000);assert.equal(next.report.modal.staticResultSHA256,a.report.modal.staticResultSHA256);
 const wrong=structuredClone(added);wrong.modalReview.additionalNodalMass.entries[0].attachments[0].massKg=399;await assert.rejects(()=>reviewBimBuildingModal(wrong),/sum to declared/);
 const stale=structuredClone(added);stale.modalReview.additionalNodalMass.sourceRevision++;await assert.rejects(()=>reviewBimBuildingModal(stale),/Stale additional/);
});


test('single modeled mount cannot certify explicitly distributed mass',async()=>{
 const {place}=await mountFixture({support:'SLAB-2'}),p=place('N0-1-2');
 const row=p.modalReview.additionalNodalMass.entries[0];delete row.nodeId;
 row.attachments=[{nodeId:'N0-1-2',massKg:400},{nodeId:'N0-1-1',massKg:600}];
 await assert.rejects(()=>reviewBimBuildingModal(p),/Distributed mass requires per-node modeled support evidence/);
});

test('rerouting a pipe or rotating equipment inside world bounds invalidates obsolete BIM mass mounts',async()=>{
 // A two-storey frame with a reviewed roof support at world (0,3,6).
 // The pipe centre line crosses it, then moves 0.2/sqrt(2) m away.
 // The rotated box has a longitudinal coordinate 0.1/sqrt(2) m beyond its 0.04 m width.
 const pipe=dy=>({kind:'segment',start:[-1,2+dy,3],end:[1,4+dy,3],section:'circle',diameter:.1,wallThickness:.003});
 const box=rotation=>({kind:'box',x:0,y:2.9,z:3,width:.04,depth:.4,height:.4,rotation});
 // A near-vertical duct uses the alternative local section orientation.
 const duct=dx=>({kind:'segment',start:[-.1+dx,3,2],end:[.1+dx,3,4],section:'rectangle',width:.08,height:.2,wallThickness:.003});
 for(const [category,original,revised] of [['pipe',pipe(0),pipe(.2)],['equipment',box(0),box(45)],['duct',duct(0),duct(.06)]]){
  const run=async geometry=>{
   const {place}=await mountFixture({support:'SLAB-2',category,geometry});
   const p=withSpectrum(place('N0-1-2'));
   return reviewBimBuildingModal(p);
  };
  const valid=await run(original);
  assert.equal(valid.report.additionalMassAttachmentReview.spectrumCandidateEligible,true);
  await assert.rejects(()=>run(revised),/outside native mass envelope/);
 }
});

import {extrusionEnvelopeGap} from '../../dist/core/structural/mass-extrusion-envelope.js';
test('extrusion mass envelope distance agrees with independent analytic polygon cases',()=>{
 for(const s of [1,2.5]){
  const g={profile:[[0,0],[4,0],[4,1],[1,1],[1,4],[0,4]].map(p=>p.map(x=>x*s)),holes:[[[.2,.2],[.8,.2],[.8,.8],[.2,.8]].map(p=>p.map(x=>x*s))],z:2*s,height:s};
  for(const [p,expected] of [[[.5,.5,2.5],.3],[[2,2,2.5],1],[[.1,.1,2.5],0],[[.5,.5,1],Math.hypot(.3,1)],[[.2,.5,2.5],0],[[4.2,.5,3.5],Math.hypot(.2,.5)]])
   assert.ok(Math.abs(extrusionEnvelopeGap(g,p.map(x=>x*s))-expected*s)<1e-12);
 }
});

test('reviewed extrusion mass mount rejects a new hole or concave notch inside unchanged bounds',async()=>{
 for(const s of [.5,1]){
  const transform=ring=>ring.map(([x,y])=>[x*s,3+y*s]);
  const original={kind:'extrusion',profile:transform([[-1,-1],[1,-1],[1,1],[-1,1]]),holes:[],z:3,height:.4};
  const hole={...original,holes:[transform([[-.2,-.2],[.2,-.2],[.2,.2],[-.2,.2]])]};
  const notch={...original,profile:transform([[-1,-1],[1,-1],[1,-.4],[-.4,-.4],[-.4,.4],[1,.4],[1,1],[-1,1]])};
  const run=async geometry=>{
   const {place}=await mountFixture({support:'SLAB-2',category:'equipment',geometry});
   const p=place('N0-1-2'),snapshot=structuredClone(p);
   try{return await reviewBimBuildingModal(p);}finally{assert.deepEqual(p,snapshot);}
  };
  const valid=await run(original);
  assert.equal(valid.report.additionalMassAttachmentReview.spectrumCandidateEligible,true);
  assert.equal(valid.report.additionalMassAttachmentReview.entries[0].physicalAttachmentVerified,false);
  await assert.rejects(()=>run(hole),/outside native mass envelope/);
  await assert.rejects(()=>run(notch),/outside native mass envelope/);
 }
});

// Joint gravity/inertia revision: gravity is an explicit G load, never inferred by the solver.
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:4000,nodal:2000,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM joint equipment gravity and spectrum revision '+cfg.bays+' bay',async()=>{
 const f=fixture(cfg),nodeId='N0-1-2',eq={...structuredClone(f.project.bim.elements.find(v=>v.category==='column')),id:'JOINT-EQ',name:'Synthetic equipment',category:'equipment',typeId:'TYPE-EQUIPMENT',levelId:f.project.levels[1].id,geometry:{kind:'box',x:0,y:cfg.depth,z:cfg.height,width:.2,depth:.3,height:.4,rotation:0},properties:[{set:'TensorArchitectMassMount',name:'SupportObjectId',type:'text',value:'SLAB-2'},{set:'TensorArchitectMassMount',name:'FrameNodeId',type:'text',value:nodeId}]};
 f.project.bim.elements.push(eq);
 // The original lower symmetric gravity baseline actually failed full footing contact.
 // Preserve that failure as a negative case, rather than accepting the contact assumption.
 if(cfg.footings){
  const low=fixture({...cfg,pressure:1000,nodal:500});low.project.bim.elements.push(structuredClone(eq));low.project.revision++;
  const {input}=await make(low);input.cases[0].input.frame.loadCases[0].nodalLoads.find(v=>v.nodeId===nodeId).forces[2]-=11772;
  const blocked=await runPreparedBimBuildingCombinations(input);assert.equal(blocked.report.status,'blocked');assert.equal(blocked.report.combinations,null);assert.ok(blocked.report.gaps.some(g=>g.message.includes('Full footing contact not demonstrated')));
 }
 const results=[];
 for(const [revision,massKg,gravityN] of [[0,1000,9810],[1,1200,11772]]){
  const next=structuredClone(f);next.project.revision+=revision;
  const {input:combinationInput}=await make(next);
  // Explicit synthetic gravity in G only; Q and all other nodal loads unchanged.
  const load=combinationInput.cases[0].input.frame.loadCases[0].nodalLoads.find(v=>v.nodeId===nodeId);load.forces[2]-=gravityN;
  const c=await runPreparedBimBuildingCombinations(combinationInput),r=c.report;assert.equal(r.status,'candidate-combinations-solved',JSON.stringify(r.gaps));const model=r.combinations.results[0].request.model,audit=r.independentWrenchAudits[0];
  assert.equal(r.status,'candidate-combinations-solved');assert.ok(Math.abs(audit.reactionForceN[2]-(1.5*f.vertical+gravityN))<1e-6);assert.ok(audit.relativeForceError<1e-8&&audit.relativeMomentError<1e-8);
  const input=withSpectrum({combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview:{caseId:'C',expectedCombinationResultSHA256:r.combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...model.plates,...model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),additionalNodalMass:{sourceModelSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,entries:[{objectId:eq.id,nodeId,massKg,source:src}]}}});
  input.modalReview.spectrumReview.memberForceReview={source:src};
  const before=structuredClone(input),a=await reviewBimBuildingModal(input),m=a.report.modal,s=m.spectrumReview;
  assert.deepEqual(input,before);assert.equal(a.report.additionalMassAttachmentReview.spectrumCandidateEligible,true);assert.equal(a.report.engineeringApproved,false);
  assert.equal(s.massCheck.passed,false);assert.equal(s.memberForceReview.members.length,f.members.length);assert.equal(s.memberForceReview.simultaneousSignedState,false);
  // Independent equal-damping CQC formula from modal periods, not the returned correlation matrix.
  const z=.05,peak=v=>Math.sqrt(Math.max(0,v.reduce((sum,x,i)=>sum+v.reduce((q,y,j)=>{const b=s.modes[i].periodS/s.modes[j].periodS;return q+x*y*8*z*z*(1+b)*b**1.5/((1-b*b)**2+4*z*z*b*(1+b)**2);},0),0)));
  const close=(a,b)=>Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(b));
  assert.ok(close(s.equivalentDirectionalInertiaPeakN,peak(m.result.modes.map(v=>2*v.effectiveMassKg[0]))));
  let maxActionError=0;for(const v of s.memberForceReview.members)for(let j=0;j<12;j++){const expected=peak(v.modalActions.map(x=>x.localEndActions[j]));assert.ok(close(v.peakAbsoluteLocalEndActions[j],expected));maxActionError=Math.max(maxActionError,Math.abs(v.peakAbsoluteLocalEndActions[j]-expected));}
  results.push({input,reportSHA:a.reportSHA256,staticSHA:m.staticResultSHA256,reaction:audit.reactionForceN[2],massKg,represented:m.result.mass.representedKg[0],frequency:m.result.modes[0].frequencyHz,inertia:s.equivalentDirectionalInertiaPeakN,drift:s.driftPairs[0].peakDriftRatio,massRatio:s.massCheck.ratio,maxActionError});
 }
 const [a,b]=results;assert.ok(Math.abs(b.reaction-a.reaction-1962)<1e-6);assert.ok(Math.abs(b.represented-a.represented-200)<1e-7);assert.ok(b.frequency<a.frequency);assert.notEqual(a.staticSHA,b.staticSHA);assert.notEqual(a.reportSHA,b.reportSHA);
 assert.deepEqual(a.input.combinationInput.cases[1].input.frame.loadCases,b.input.combinationInput.cases[1].input.frame.loadCases);
 await assert.rejects(()=>reviewBimBuildingModal({...b.input,expectedCombinationReportSHA256:a.input.expectedCombinationReportSHA256}),/Stale/);
 const wrong=structuredClone(b.input);wrong.modalReview.additionalNodalMass.entries[0].nodeId='N0-1-1';await assert.rejects(()=>reviewBimBuildingModal(wrong),/Modeled mass mount frame node differs/);
 console.log('JOINT_GRAVITY_SPECTRUM',JSON.stringify({bays:cfg.bays,members:f.members.length,results:results.map(({input,...v})=>v)}));
});

// Same solved modal prefixes for frame and surface responses after an explicit equipment revision.
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:4000,nodal:2000,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM joint surface modal expansion '+cfg.bays+' bay',async()=>{
 const f=fixture(cfg),nodeId='N0-1-2';
 f.project.bim.elements.push({...structuredClone(f.project.bim.elements.find(v=>v.category==='column')),id:'JOINT-SURFACE-EQ',name:'Synthetic equipment',category:'equipment',typeId:'TYPE-EQUIPMENT',levelId:f.project.levels[1].id,geometry:{kind:'box',x:0,y:cfg.depth,z:cfg.height,width:.2,depth:.3,height:.4,rotation:0},properties:[{set:'TensorArchitectMassMount',name:'SupportObjectId',type:'text',value:'SLAB-2'},{set:'TensorArchitectMassMount',name:'FrameNodeId',type:'text',value:nodeId}]});
 const results=[];
 for(const [revision,massKg,gravityN] of [[0,1000,9810],[1,1200,11772]]){
  const next=structuredClone(f);next.project.revision+=revision;
  const {input:combinationInput}=await make(next);combinationInput.cases[0].input.frame.loadCases[0].nodalLoads.find(v=>v.nodeId===nodeId).forces[2]-=gravityN;
  const c=await runPreparedBimBuildingCombinations(combinationInput),r=c.report;assert.equal(r.status,'candidate-combinations-solved',JSON.stringify(r.gaps));
  const audit=r.independentWrenchAudits[0],model=r.combinations.results[0].request.model;
  assert.ok(Math.abs(audit.reactionForceN[2]-(1.5*f.vertical+gravityN))<1e-6);assert.ok(audit.relativeForceError<1e-8&&audit.relativeMomentError<1e-8);
  const input=withSpectrum({combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview:{caseId:'C',expectedCombinationResultSHA256:r.combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...model.plates,...model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),additionalNodalMass:{sourceModelSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,entries:[{objectId:'JOINT-SURFACE-EQ',nodeId,massKg,source:src}]}}});
  input.modalReview.spectrumReview.memberForceReview={source:src};input.modalReview.surfaceForceReview={source:src};
  input.modalReview.modeExpansion={maximumModeCount:250,source:src,relativeTolerance:.01,absoluteTolerances:{displacementM:1e-7,driftRatio:1e-7,forceN:1,momentNm:1},surfaceAbsoluteTolerances:{stressPa:1,membraneForceNPerM:1,plateMomentNmPerM:1,transverseShearNPerM:1}};
  const before=structuredClone(input),a=await reviewBimBuildingModal(input),m=a.report.modal,e=m.modeExpansion,s=m.spectrumReview,t=m.surfaceForceReview.modeTruncationReview;
  assert.deepEqual(input,before);assert.equal(e.surfacePrefixPlanMatches,true);assert.deepEqual(t.prefixes.map(v=>v.modeCount),e.modeCounts);assert.deepEqual(s.modeTruncationReview.prefixes.map(v=>v.modeCount),e.modeCounts);assert.equal(e.surfacePassed,t.passed);assert.equal(e.solvedModeCount,e.availableFreeDofs);assert.equal(s.memberForceReview.members.length,f.members.length);assert.equal(m.surfaceForceReview.surfaceCount,model.plates.length+model.walls.length);assert.equal(e.engineeringApproved,false);
  assert.ok(Math.abs(e.representedMassRatio-e.maximumRepresentableRatio)<1e-10);assert.ok(t.prefixes[0].representedMassRatio<.9);assert.ok(t.prefixes.every((v,i)=>i===0||v.representedMassRatio>=t.prefixes[i-1].representedMassRatio));
  // Independent equal-damping CQC from periods, not the returned correlation matrix.
  const z=.05,peak=(v,n)=>Math.sqrt(Math.max(0,v.slice(0,n).reduce((sum,x,i)=>sum+v.slice(0,n).reduce((q,y,j)=>{const b=s.modes[i].periodS/s.modes[j].periodS;return q+x*y*8*z*z*(1+b)*b**1.5/((1-b*b)**2+4*z*z*b*(1+b)**2);},0),0)));
  let checks=0,maxRelativeError=0;
  for(const v of m.surfaceForceReview.surfaces)for(const el of v.elements)for(let j=0;j<v.componentOrder.length;j++){
   const expected=peak(el.modalActions.map(x=>x.components[j]),e.solvedModeCount),actual=el.peakAbsoluteComponents[j],err=Math.abs(actual-expected)/Math.max(1,Math.abs(expected));assert.ok(err<1e-8);maxRelativeError=Math.max(maxRelativeError,err);checks++;
  }
  assert.equal(checks,t.channelCount);assert.equal(a.reportSHA256,await hashJSON(JSON.parse(a.files['modal-review.json'])));
  if(revision===1){
   const noTolerance=structuredClone(input);delete noTolerance.modalReview.modeExpansion.surfaceAbsoluteTolerances;const held=(await reviewBimBuildingModal(noTolerance)).report.modal.modeExpansion;assert.equal(held.surfacePrefixPlanMatches,false);assert.notEqual(held.status,'candidate-prefix-converged');
   const conflict=structuredClone(input);conflict.modalReview.surfaceForceReview.modeTruncationReview={};await assert.rejects(()=>reviewBimBuildingModal(conflict),/no competing truncation plan/);
   const missing=structuredClone(input);delete missing.modalReview.modeExpansion.surfaceAbsoluteTolerances.stressPa;await assert.rejects(()=>reviewBimBuildingModal(missing),/stressPa/);
   const wrong=structuredClone(input);wrong.modalReview.additionalNodalMass.entries[0].nodeId='N0-1-1';await assert.rejects(()=>reviewBimBuildingModal(wrong),/Modeled mass mount frame node differs/);
   await assert.rejects(()=>reviewBimBuildingModal({...input,expectedCombinationReportSHA256:results[0].combinationSHA}),/Stale/);
  }
  results.push({combinationSHA:c.reportSHA256,reportSHA:a.reportSHA256,reaction:audit.reactionForceN[2],massKg,frequency:m.result.modes[0].frequencyHz,counts:e.modeCounts,ratios:t.prefixes.map(v=>v.representedMassRatio),status:e.status,frameResponsePassed:e.responsePassed,surfacePassed:e.surfacePassed,checks,maxRelativeError});
 }
 assert.ok(Math.abs(results[1].reaction-results[0].reaction-1962)<1e-6);assert.notEqual(results[0].reportSHA,results[1].reportSHA);assert.ok(results[1].frequency<results[0].frequency);
 console.log('JOINT_SURFACE_EXPANSION',JSON.stringify({bays:cfg.bays,members:f.members.length,results}));
});

import {runPreparedBimBuilding,runPreparedBimBuildingUnilateral} from '../../dist/core/structural/bim-building-model-input.js';
import {solveMultiSurfaceFrame,solveMultiSurfaceFrameUnilateral} from '../../dist/core/structural/multi-surface-frame.js';
async function prepareContact(f,extra,contactSource){
 const project=normalizeBuildingProject(f.project),sha=await hashJSON(project),g={project,expectedProjectSHA256:sha,partialScopeSource:src,frame:{modelId:'F-RAY',basis:{source:src},memberAssignments:f.members,nodeConditions:f.nodes,materials:[{id:'M',E:30e9,G:12.5e9,density:2400,source:src}],sections:[{id:'S',A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source:src}],loadCases:[{id:'G',source:src,nodalLoads:f.nodes.filter(n=>!n.restraints[0]&&n.id.startsWith('N')).map(n=>({nodeId:n.id,forces:[0,0,-f.nodal-(n.id==='N0-0-2'?extra:0)],moments:[0,0,0]}))}]},plates:f.plates,walls:f.walls,footings:f.feet};
 return contactSource===undefined?runPreparedBimBuilding(g):runPreparedBimBuildingUnilateral({...g,unilateralContactSource:contactSource});
}
for(const cfg of [{bays:1,width:2,depth:3,height:3,extra:11772},{bays:2,width:3,depth:4,height:3,extra:50000}])test('BIM unilateral multi-surface revision '+cfg.bays+' bay',async()=>{
 const f=fixture({...cfg,pressure:1000,nodal:500,footings:true}),before=structuredClone(f);
 const p0=await prepareContact(f,0),r0=await solveMultiSurfaceFrameUnilateral(p0.staticRequest),linear=await solveMultiSurfaceFrame(p0.staticRequest);
 assert.equal(p0.status,'candidate-solved');assert.equal(r0.execution.contactIterations,0);assert.deepEqual(r0.frameNodes,linear.frameNodes);
 const revised=structuredClone(f);revised.project.revision++;const p=await prepareContact(revised,cfg.extra);
 assert.equal(p.status,'blocked');assert.equal(p.gaps.length,1);assert.match(p.gaps[0].message,/Full footing contact not demonstrated/);
 const request=structuredClone(p.staticRequest),r=await solveMultiSurfaceFrameUnilateral(request);
 const explicit=await prepareContact(revised,cfg.extra,src);
 assert.equal(explicit.status,'candidate-unilateral-solved');assert.equal(explicit.unilateralContactSource,src);assert.deepEqual(explicit.gaps,[]);assert.deepEqual(explicit.staticRequest,request);assert.notEqual(explicit.inputSHA256,p.inputSHA256);
 assert.equal(explicit.result.unilateralContactSource,src);assert.equal(explicit.result.sourceRevision,revised.project.revision);assert.equal(explicit.result.projectSHA256,p.projectSHA256);assert.equal(explicit.result.modelSHA256,request.expectedModelSHA256);assert.deepEqual(explicit.result.result,r);
 assert.equal(explicit.result.wallBindings.length,f.walls.length);assert.equal(explicit.result.plateBindings.length,f.plates.length);assert.equal(explicit.result.footingBindings.length,f.feet.length);assert.equal(explicit.engineeringApproved,false);assert.equal(explicit.readyForConstruction,false);
 await assert.rejects(()=>prepareContact(revised,cfg.extra,''),/source/i);
 const invalid=structuredClone(revised);invalid.plates[0].connections[0].frameNodeId='MISSING-NODE';const denied=await prepareContact(invalid,cfg.extra,src);assert.equal(denied.status,'blocked');assert.equal(denied.result,null);assert.ok(denied.gaps.length>0);
 const absent=structuredClone(revised);delete absent.feet[0].source;const noSoil=await prepareContact(absent,cfg.extra,src);assert.equal(noSoil.status,'blocked');assert.equal(noSoil.result,null);assert.ok(noSoil.gaps.some(v=>v.category==='foundation'));
 assert.equal(r.status,'candidate-static-unilateral-equilibrium');assert.equal(r.sourceRevision,p.sourceRevision);assert.equal(r.modelSHA256,p.staticRequest.expectedModelSHA256);assert.notEqual(r.sourceModelSHA256,r0.sourceModelSHA256);
 assert.equal(r.frameMembers.length,f.members.length);assert.equal(r.surfaces.length,f.plates.length+f.walls.length);assert.equal(r.footings.length,f.feet.length);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 assert.ok(r.footings.some(v=>v.contactStatus==='partial-contact'));assert.ok(r.execution.contactIterations>0);assert.ok(Math.max(r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual,r.execution.freeBackwardError)<=1e-8);
 assert.ok(Math.abs(r.frameNodes.reduce((s,v)=>s+v.reaction[2],0)-f.vertical-cfg.extra)<1e-4);
 let max=0;const n=600;
 for(const v of r.footings){const m=request.model.footings.find(m=>m.id===v.id),[u,rx,ry]=v.centerDisplacement,L=m.lengthM,B=m.widthM,k=m.subgradeModulusNPerM3,da=L*B/n**2,ref=[0,0,0];let area=0;
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){const x=L*((i+.5)/n-.5),y=B*((j+.5)/n-.5),p=Math.max(0,-k*(u+rx*y-ry*x));if(p>0)area+=da;const q=p*da;ref[0]+=q;ref[1]+=q*y;ref[2]-=q*x;}
  const e=Math.max(...ref.map((x,i)=>Math.abs(x-v.centerReaction[i])/Math.max(1,ref[0]*(i===0?1:Math.max(L,B)))));max=Math.max(max,e);assert.ok(e<2e-5);assert.ok(Math.abs(area-v.contactAreaM2)<.002*L*B);assert.ok(v.pressurePa.every(x=>x>=0));
 }
 await assert.rejects(()=>solveMultiSurfaceFrame(request),/Full footing contact not demonstrated/);await assert.rejects(()=>solveMultiSurfaceFrameUnilateral({...request,expectedModelSHA256:p0.staticRequest.expectedModelSHA256}),/Stale/);
 assert.deepEqual(request,p.staticRequest);assert.deepEqual(f,before);
 console.log('UNILATERAL_BIM_EVIDENCE',JSON.stringify({bays:cfg.bays,extraN:cfg.extra,members:r.frameMembers.length,surfaces:r.surfaces.length,feet:r.footings.map(v=>({id:v.id,status:v.contactStatus,area:v.contactAreaM2,reaction:v.centerReaction})),reactionN:r.frameNodes.reduce((s,v)=>s+v.reaction[2],0),iterations:r.execution.contactIterations,maxIndependent:max,execution:r.execution}));
});

import {solveMultiSurfaceLoadCombinations,solveMultiSurfaceUnilateralLoadCombinations} from '../../dist/core/structural/multi-surface-load-combinations.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,extra:11772},{bays:2,width:3,depth:4,height:3,extra:50000}])test('BIM unilateral signed load combinations '+cfg.bays+' bay',async()=>{
 const f=fixture({...cfg,pressure:1000,nodal:500,footings:true}),before=structuredClone(f);
 const p=await prepareContact(f,0),q=await prepareContact(f,cfg.extra,src);
 assert.equal(p.status,'candidate-solved');assert.equal(q.status,'candidate-unilateral-solved');
 const r=structuredClone(q.staticRequest);r.model.frame.loadCases[0].id='Q';r.expectedModelSHA256=await hashJSON(r.model);
 const raw={format:'tensorarchitect-multi-surface-unilateral-load-combinations',schemaVersion:1,unilateralContactSource:src,cases:[{id:'G',source:src,request:p.staticRequest},{id:'Q',source:src,request:r}],combinations:[[1,0],[0,1],[-.1,1.1]].map(([a,b],i)=>({id:'C'+i,source:src,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}))};
 const snapshot=structuredClone(raw),out=await solveMultiSurfaceUnilateralLoadCombinations(raw),data=[];
 assert.equal(out.status,'candidate-static-unilateral-combinations');assert.equal(out.format,raw.format+'-result');assert.equal(out.inputSHA256,await hashJSON(raw));assert.equal(out.unilateralContactSource,src);assert.equal(out.engineeringApproved,false);
 for(const [i,c] of out.results.entries()){
  const b=raw.combinations[i].factors[1].factor,direct=await prepareContact(f,b*cfg.extra,src);assert.equal(direct.status,'candidate-unilateral-solved');
  const ref=direct.result.result,actual=c.result,audit=c.independentWrenchAudit;
  assert.equal(actual.status,'candidate-static-unilateral-equilibrium');assert.equal(actual.frameMembers.length,f.members.length);assert.equal(actual.surfaces.length,f.plates.length+f.walls.length);assert.equal(actual.footings.length,f.feet.length);
  assert.ok(Math.abs(audit.reactionForceN[2]-f.vertical-b*cfg.extra)<1e-4);assert.ok(Math.max(audit.relativeForceError,audit.relativeMomentError)<1e-8);
  let max=0;for(const [j,m] of actual.frameMembers.entries())for(const [k,v] of m.localEndForces.entries()){const expected=ref.frameMembers[j].localEndForces[k];max=Math.max(max,Math.abs(v-expected)/Math.max(1,Math.abs(expected)));}assert.ok(max<1e-7);
  assert.ok(actual.footings.every((v,j)=>Math.abs(v.contactAreaM2-ref.footings[j].contactAreaM2)<1e-8));
  data.push({id:c.id,reaction:audit.reactionForceN[2],iterations:actual.execution.contactIterations,minimumContact:Math.min(...actual.footings.map(v=>v.contactAreaM2)),maxMemberDifference:max,balance:Math.max(audit.relativeForceError,audit.relativeMomentError)});
 }
 assert.equal(data[0].iterations,0);assert.ok(data[1].minimumContact<1&&data[2].minimumContact<1);
 const superpositionDifference=Math.max(...out.results[2].result.frameMembers.flatMap((m,j)=>m.localEndForces.map((v,k)=>Math.abs(v+.1*out.results[0].result.frameMembers[j].localEndForces[k]-1.1*out.results[1].result.frameMembers[j].localEndForces[k]))));assert.ok(superpositionDifference>1e-3);
 const mixed=structuredClone(raw),other=structuredClone(f);other.project.revision++;const newer=await prepareContact(other,cfg.extra,src);mixed.cases[1].request=structuredClone(newer.staticRequest);mixed.cases[1].request.model.frame.loadCases[0].id='Q';mixed.cases[1].request.expectedModelSHA256=await hashJSON(mixed.cases[1].request.model);await assert.rejects(()=>solveMultiSurfaceUnilateralLoadCombinations(mixed),/one structural\/source revision/);
 const linear=structuredClone(raw);delete linear.unilateralContactSource;linear.format='tensorarchitect-multi-surface-load-combinations';await assert.rejects(()=>solveMultiSurfaceLoadCombinations(linear),/Full footing contact not demonstrated/);
 await assert.rejects(()=>solveMultiSurfaceLoadCombinations(raw),/Unknown|Unexpected|Unsupported|unilateralContactSource/i);
 const missing=structuredClone(raw);delete missing.unilateralContactSource;await assert.rejects(()=>solveMultiSurfaceUnilateralLoadCombinations(missing),/source/i);
 const stale=structuredClone(raw);stale.cases[1].request.expectedModelSHA256='0'.repeat(64);await assert.rejects(()=>solveMultiSurfaceUnilateralLoadCombinations(stale),/Stale/);
 const zero=structuredClone(raw);zero.combinations[0].factors.forEach(v=>v.factor=0);await assert.rejects(()=>solveMultiSurfaceUnilateralLoadCombinations(zero),/All-zero/);
 assert.deepEqual(raw,snapshot);assert.deepEqual(f,before);
 console.log('UNILATERAL_COMBINATIONS',JSON.stringify({bays:cfg.bays,members:f.members.length,superpositionDifference,data}));
});

import {runPreparedBimBuildingUnilateralCombinations} from '../../dist/core/structural/bim-building-load-combinations.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,extra:11772},{bays:2,width:3,depth:4,height:3,extra:50000}])test('BIM prepared unilateral combinations receipt '+cfg.bays+' bay',async()=>{
 const f=fixture({...cfg,pressure:1000,nodal:500,footings:true}),project=normalizeBuildingProject(f.project),sha=await hashJSON(project);
 const g={project,expectedProjectSHA256:sha,partialScopeSource:src,frame:{modelId:'F-RAY',basis:{source:src},memberAssignments:f.members,nodeConditions:f.nodes,materials:[{id:'M',E:30e9,G:12.5e9,density:2400,source:src}],sections:[{id:'S',A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source:src}],loadCases:[{id:'G',source:src,nodalLoads:f.nodes.filter(n=>!n.restraints[0]&&n.id.startsWith('N')).map(n=>({nodeId:n.id,forces:[0,0,-f.nodal],moments:[0,0,0]}))}]},plates:f.plates,walls:f.walls,footings:f.feet};
 const q=structuredClone(g);q.frame.loadCases[0].id='Q';q.frame.loadCases[0].nodalLoads.find(n=>n.nodeId==='N0-0-2').forces[2]-=cfg.extra;
 const raw={expectedProjectSHA256:sha,unilateralContactSource:src,cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:q}],combinations:[[1,0],[0,1],[-.1,1.1]].map(([a,b],i)=>({id:'C'+i,source:src,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}))};
 const snapshot=structuredClone(raw),out=await runPreparedBimBuildingUnilateralCombinations(raw),r=out.report;
 assert.equal(r.status,'candidate-unilateral-combinations-solved',JSON.stringify(r.gaps));assert.equal(r.format,'tensorarchitect-prepared-bim-unilateral-combinations-report');assert.equal(r.unilateralContactSource,src);assert.equal(r.projectSHA256,sha);assert.equal(r.inputSHA256,await hashJSON(raw));assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 assert.equal(out.reportSHA256,await hashJSON(JSON.parse(out.files['combination-report.json'])));assert.equal(r.combinationResultSHA256,await hashJSON(r.combinations));assert.ok(r.primitiveCases.every(c=>c.status==='candidate-unilateral-solved'));assert.equal(r.combinations.frameMemberControls.length,f.members.length);
 const data=r.combinations.results.map((c,i)=>{const a=r.independentWrenchAudits[i],b=raw.combinations[i].factors[1].factor;assert.ok(Math.abs(a.reactionForceN[2]-f.vertical-b*cfg.extra)<1e-4);assert.ok(Math.max(a.relativeForceError,a.relativeMomentError)<1e-8);assert.equal(c.result.frameMembers.length,f.members.length);return {reaction:a.reactionForceN[2],contact:Math.min(...c.result.footings.map(v=>v.contactAreaM2)),balance:Math.max(a.relativeForceError,a.relativeMomentError)};});
 assert.ok(data[2].contact<data[1].contact&&data[1].contact<1);assert.ok(out.files['frame-control-actions.csv'].includes('N m'));assert.ok(out.files['combination-balance.csv'].includes('reactionFzN'));
 const linear=structuredClone(raw);delete linear.unilateralContactSource;const old=await runPreparedBimBuildingCombinations(linear);assert.equal(old.report.status,'blocked');assert.equal(old.report.combinations,null);assert.equal(old.files['frame-control-actions.csv'],undefined);
 await assert.rejects(()=>runPreparedBimBuildingCombinations(raw),/unilateralContactSource|unexpected|unknown/i);await assert.rejects(()=>runPreparedBimBuildingUnilateralCombinations(linear),/source/i);
 const mixed=structuredClone(raw);mixed.cases[1].input.expectedProjectSHA256='0'.repeat(64);await assert.rejects(()=>runPreparedBimBuildingUnilateralCombinations(mixed),/Mixed BIM/);
 const missing=structuredClone(raw);delete missing.cases[1].input.footings[0].source;const blocked=await runPreparedBimBuildingUnilateralCombinations(missing);assert.equal(blocked.report.status,'blocked');assert.equal(blocked.report.combinations,null);assert.ok(blocked.report.gaps.some(v=>v.caseId==='Q'&&v.category==='foundation'));assert.equal(blocked.files['frame-control-actions.csv'],undefined);
 assert.deepEqual(raw,snapshot);console.log('PREPARED_UNILATERAL_COMBINATIONS',JSON.stringify({bays:cfg.bays,members:f.members.length,data}));
});

for(const cfg of [{bays:1,width:2,depth:3,height:3},{bays:2,width:3,depth:4,height:3}])test('BIM unilateral load-pattern admission '+cfg.bays+' bay',async()=>{
 const f=fixture({...cfg,pressure:1000,nodal:500,footings:true}),project=normalizeBuildingProject(f.project),sha=await hashJSON(project);
 const g={project,expectedProjectSHA256:sha,partialScopeSource:src,frame:{modelId:'F-RAY',basis:{source:src},memberAssignments:f.members,nodeConditions:f.nodes,materials:[{id:'M',E:30e9,G:12.5e9,density:2400,source:src}],sections:[{id:'S',A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source:src}],loadCases:[{id:'G',source:src,nodalLoads:f.nodes.filter(n=>!n.restraints[0]&&n.id.startsWith('N')).map(n=>({nodeId:n.id,forces:[0,0,-f.nodal],moments:[0,0,0]}))}]},plates:f.plates,walls:f.walls,footings:f.feet};
 const q=structuredClone(g);q.frame.loadCases[0].id='Q';const loads=q.frame.loadCases[0].nodalLoads;for(const l of loads)l.forces[2]=2*f.vertical/loads.length;
 const raw={expectedProjectSHA256:sha,unilateralContactSource:src,primitiveMode:'load-pattern',cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:q}],combinations:[{id:'C',source:src,factors:[{caseId:'G',factor:1},{caseId:'Q',factor:.1}]}]};
 const snapshot=structuredClone(raw),legacy=structuredClone(raw);delete legacy.primitiveMode;const denied=await runPreparedBimBuildingUnilateralCombinations(legacy);assert.equal(denied.report.status,'blocked');assert.ok(denied.report.gaps.some(v=>v.caseId==='Q'));
 const out=await runPreparedBimBuildingUnilateralCombinations(raw),r=out.report;assert.equal(r.status,'candidate-unilateral-combinations-solved',JSON.stringify(r.gaps));assert.ok(r.primitiveCases.every(c=>c.status==='validated-load-pattern-no-equilibrium'));assert.equal(r.primitiveMode,'load-pattern');assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 const a=r.independentWrenchAudits[0],expected=f.vertical+.1*(f.vertical-loads.length*f.nodal-2*f.vertical);assert.ok(Math.abs(a.reactionForceN[2]-expected)<1e-4);assert.ok(Math.max(a.relativeForceError,a.relativeMomentError)<1e-8);assert.equal(r.combinations.frameMemberControls.length,f.members.length);
 const invalid=structuredClone(raw);invalid.combinations[0].factors[0].factor=0;invalid.combinations[0].factors[1].factor=1;const bad=await runPreparedBimBuildingUnilateralCombinations(invalid);assert.equal(bad.report.status,'blocked');assert.equal(bad.files['frame-control-actions.csv'],undefined);assert.ok(bad.report.gaps.some(v=>v.category==='combination'));
 const disconnected=structuredClone(raw);disconnected.cases[1].input.plates[0].connections[0].frameNodeId='MISSING-NODE';const noLink=await runPreparedBimBuildingUnilateralCombinations(disconnected);assert.equal(noLink.report.status,'blocked');assert.ok(noLink.report.gaps.some(v=>v.caseId==='Q'));
 const missing=structuredClone(raw);delete missing.cases[1].input.footings[0].source;const noSoil=await runPreparedBimBuildingUnilateralCombinations(missing);assert.equal(noSoil.report.status,'blocked');assert.ok(noSoil.report.gaps.some(v=>v.caseId==='Q'&&v.category==='foundation'));
 const stale=structuredClone(raw);stale.cases[1].input.expectedProjectSHA256='0'.repeat(64);await assert.rejects(()=>runPreparedBimBuildingUnilateralCombinations(stale),/Mixed BIM/);
 assert.deepEqual(raw,snapshot);console.log('UNILATERAL_LOAD_PATTERN',JSON.stringify({bays:cfg.bays,members:f.members.length,expected,reaction:a.reactionForceN[2],balance:Math.max(a.relativeForceError,a.relativeMomentError),standaloneFailure:denied.report.gaps,combinedFailure:bad.report.gaps}));
});

import {buildBimUnilateralCombinationRcReference,verifyBimUnilateralCombinationRcReference} from '../../dist/core/structural-detailing/rc-bim-combination-reference.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,extra:11772},{bays:2,width:3,depth:4,height:3,extra:50000}])test('BIM unilateral simultaneous RC reference '+cfg.bays+' bay',async()=>{
 const f=fixture({...cfg,pressure:1000,nodal:500,footings:true}),project=normalizeBuildingProject(f.project),sha=await hashJSON(project);
 const g={project,expectedProjectSHA256:sha,partialScopeSource:src,frame:{modelId:'F-RAY',basis:{source:src},memberAssignments:f.members,nodeConditions:f.nodes,materials:[{id:'M',E:30e9,G:12.5e9,density:2400,source:src}],sections:[{id:'S',A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source:src}],loadCases:[{id:'G',source:src,nodalLoads:f.nodes.filter(n=>!n.restraints[0]&&n.id.startsWith('N')).map(n=>({nodeId:n.id,forces:[0,0,-f.nodal],moments:[0,0,0]}))}]},plates:f.plates,walls:f.walls,footings:f.feet};
 const q=structuredClone(g);q.frame.loadCases[0].id='Q';q.frame.loadCases[0].nodalLoads.find(n=>n.nodeId==='N0-0-2').forces[2]-=cfg.extra;
 const raw={expectedProjectSHA256:sha,unilateralContactSource:src,primitiveMode:'load-pattern',cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:q}],combinations:[[1,0],[0,1]].map(([a,b],i)=>({id:'C'+i,source:src,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}))};
 const out=await runPreparedBimBuildingUnilateralCombinations(raw);assert.equal(out.report.status,'candidate-unilateral-combinations-solved',JSON.stringify(out.report.gaps));
 const request={project,combinationReport:out.report,expectedReportSHA256:out.reportSHA256,members:f.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}))},snapshot=structuredClone(request);
 const pkg=await buildBimUnilateralCombinationRcReference(request),r=pkg.report;assert.equal(r.format,'tensorarchitect-bim-unilateral-combination-rc-reference');assert.equal(r.replay.format,'tensorarchitect-rc-multi-surface-frame-unilateral-replay-result');assert.equal(r.unilateralContactSource,src);assert.equal(r.coverage.length,f.members.length);assert.equal(r.quantityRelease,false);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 let max=0,witnesses=0,actions=0;
 for(const m of r.replay.members){assert.equal(m.actions.length,4);for(const a of m.actions){actions++;const c=out.report.combinations.results.find(c=>c.id===a.caseId),v=c.result.frameMembers.find(v=>v.id===m.memberId),e=v.localEndForces,i=a.station==='end-i';assert.equal(a.caseModelSHA256,c.result.modelSHA256);assert.deepEqual(Object.values(a.frameActionsSI),i?[-e[0],e[1],e[2],-e[3],-e[4],-e[5]]:[e[6],-e[7],-e[8],e[9],e[10],e[11]]);assert.equal(a.demand.axialKN,-a.frameActionsSI.N/1000);assert.equal(a.demand.momentXKNm,-a.frameActionsSI.My/1000);assert.equal(a.demand.momentYKNm,a.frameActionsSI.Mz/1000);if(a.sectionalCheck.converged){const actual=independent(section,a.sectionalCheck.witness.strain),target=[a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm];max=Math.max(max,...actual.map((v,i)=>Math.abs(v-target[i])/Math.max(1,Math.abs(target[i]))));witnesses++;}}}
 assert.equal(actions,4*f.members.length);assert.equal(witnesses,actions);assert.equal(r.status,'discrete-reference');assert.ok(max<.002);
 const receipt=await verifyBimUnilateralCombinationRcReference(request,pkg,pkg.reportSHA256);assert.equal(receipt.fileCount,3);assert.equal(receipt.quantityRelease,false);
 await assert.rejects(()=>buildBimCombinationRcReference(request),/Stale/);const stale=structuredClone(request);stale.project.revision++;await assert.rejects(()=>buildBimUnilateralCombinationRcReference(stale),/Stale/);
 const bad=structuredClone(request);bad.members[0].section.widthMm+=20;const partial=(await buildBimUnilateralCombinationRcReference(bad)).report;assert.equal(partial.coverage.filter(v=>v.status==='blocked-invalid-section-mapping').length,1);assert.deepEqual(partial.replay.members,r.replay.members.filter(v=>v.memberId!==bad.members[0].memberId));
 const invalid=structuredClone(pkg);invalid.files['rc-end-actions.csv']+='bad';await assert.rejects(()=>verifyBimUnilateralCombinationRcReference(request,invalid,pkg.reportSHA256),/file mismatch/);
 assert.deepEqual(request,snapshot);console.log('UNILATERAL_RC_REFERENCE',JSON.stringify({bays:cfg.bays,members:r.coverage.length,actions,witnesses,maxIndependent:max,minimumContact:Math.min(...out.report.combinations.results[1].result.footings.map(v=>v.contactAreaM2)),status:r.status}));
});

import {reviewBimBuildingUnilateralPrestress} from '../../dist/core/structural/bim-building-stability.js';

for(const cfg of [{bays:1,width:2,depth:3,height:3,extra:11772},{bays:2,width:3,depth:4,height:3,extra:50000}])test('BIM unilateral static prestress handoff '+cfg.bays+' bay',async()=>{
 const f=fixture({...cfg,pressure:1000,nodal:500,footings:true}),project=normalizeBuildingProject(f.project),sha=await hashJSON(project);
 const g={project,expectedProjectSHA256:sha,partialScopeSource:src,frame:{modelId:'F-RAY',basis:{source:src},memberAssignments:f.members,nodeConditions:f.nodes,materials:[{id:'M',E:30e9,G:12.5e9,density:2400,source:src}],sections:[{id:'S',A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source:src}],loadCases:[{id:'G',source:src,nodalLoads:f.nodes.filter(n=>!n.restraints[0]&&n.id.startsWith('N')).map(n=>({nodeId:n.id,forces:[0,0,-f.nodal],moments:[0,0,0]}))}]},plates:f.plates,walls:f.walls,footings:f.feet};
 const q=structuredClone(g);q.frame.loadCases[0].id='Q';q.frame.loadCases[0].nodalLoads.find(n=>n.nodeId==='N0-0-2').forces[2]-=cfg.extra;
 const raw={expectedProjectSHA256:sha,unilateralContactSource:src,primitiveMode:'load-pattern',cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:q}],combinations:[[1,0],[0,1]].map(([a,b],i)=>({id:'C'+i,source:src,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}))};
 const snapshot=structuredClone(raw),run=async input=>{
  const fresh=await runPreparedBimBuildingUnilateralCombinations(input);assert.equal(fresh.report.status,'candidate-unilateral-combinations-solved',JSON.stringify(fresh.report.gaps));
  const request={combinationInput:input,expectedCombinationReportSHA256:fresh.reportSHA256,caseId:'C1',source:src},pkg=await reviewBimBuildingUnilateralPrestress(request),r=pkg.report,selected=fresh.report.combinations.results[1],a=fresh.report.independentWrenchAudits[1];
  assert.equal(r.staticResultSHA256,await hashJSON(selected.result));assert.equal(r.review.preloadSHA256,r.staticResultSHA256);assert.equal(r.modelSHA256,selected.result.modelSHA256);assert.equal(r.review.frameMembers.length,f.members.length);assert.equal(r.review.blocked.length,f.plates.length+f.walls.length);assert.equal(r.review.completePrestressedTangent,false);assert.equal(r.wholeBuildingVerified,false);assert.equal(r.readyForConstruction,false);assert.equal(pkg.reportSHA256,await hashJSON(JSON.parse(pkg.files['prestress-review.json'])));assert.ok(pkg.files['prestress-gaps.csv'].includes('plate-membrane-stress'));assert.ok(pkg.files['prestress-member-axial.csv'].includes('axialTensionN'));
  for(const m of r.review.frameMembers){const e=selected.result.frameMembers.find(v=>v.id===m.id).localEndForces;assert.equal(m.axialTensionN,(e[6]-e[0])/2);}
  assert.ok(Math.max(a.relativeForceError,a.relativeMomentError)<1e-8);
  return {request,r,reaction:a.reactionForceN[2],balance:Math.max(a.relativeForceError,a.relativeMomentError)};
 };
 const before=await run(raw),changed=structuredClone(raw);
 changed.cases[1].input.frame.loadCases[0].nodalLoads.find(n=>n.nodeId==='N0-0-2').forces[2]-=250;
 const successor=structuredClone(project);successor.revision++;const newSHA=await hashJSON(successor);changed.expectedProjectSHA256=newSHA;for(const c of changed.cases){c.input.project=structuredClone(successor);c.input.expectedProjectSHA256=newSHA;}
 const after=await run(changed);assert.ok(Math.abs(after.reaction-before.reaction-250)<1e-4);assert.notEqual(before.r.modelSHA256,after.r.modelSHA256);assert.notEqual(before.r.staticResultSHA256,after.r.staticResultSHA256);assert.deepEqual(before.r.review.blocked,after.r.review.blocked);
 await assert.rejects(()=>reviewBimBuildingUnilateralPrestress({...after.request,expectedCombinationReportSHA256:before.request.expectedCombinationReportSHA256}),/Stale/);await assert.rejects(()=>reviewBimBuildingUnilateralPrestress({...after.request,caseId:'UNKNOWN'}),/Unknown/);
 const missing=structuredClone(raw);delete missing.cases[1].input.footings[0].source;const blocked=await runPreparedBimBuildingUnilateralCombinations(missing),bad=await reviewBimBuildingUnilateralPrestress({...before.request,combinationInput:missing,expectedCombinationReportSHA256:blocked.reportSHA256});assert.equal(bad.report.status,'upstream-blocked');assert.equal(bad.report.review,null);assert.equal(bad.files['prestress-member-axial.csv'],undefined);assert.deepEqual(raw,snapshot);
 console.log('BIM_STATIC_PRESTRESS',JSON.stringify({bays:cfg.bays,members:f.members.length,blocked:before.r.review.blocked.length,before:before.reaction,after:after.reaction,balance:Math.max(before.balance,after.balance)}));
});

import {reviewBimBuildingUnilateralPrestressCombinations} from '../../dist/core/structural/bim-building-stability.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,extra:11772},{bays:2,width:3,depth:4,height:3,extra:50000}])test('BIM all explicit unilateral prestress combinations '+cfg.bays+' bay',async()=>{
 const f=fixture({...cfg,pressure:1000,nodal:500,footings:true}),project=normalizeBuildingProject(f.project),sha=await hashJSON(project);
 const g={project,expectedProjectSHA256:sha,partialScopeSource:src,frame:{modelId:'F-RAY',basis:{source:src},memberAssignments:f.members,nodeConditions:f.nodes,materials:[{id:'M',E:30e9,G:12.5e9,density:2400,source:src}],sections:[{id:'S',A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source:src}],loadCases:[{id:'G',source:src,nodalLoads:f.nodes.filter(n=>!n.restraints[0]&&n.id.startsWith('N')).map(n=>({nodeId:n.id,forces:[0,0,-f.nodal],moments:[0,0,0]}))}]},plates:f.plates,walls:f.walls,footings:f.feet};
 const q=structuredClone(g);q.frame.loadCases[0].id='Q';q.frame.loadCases[0].nodalLoads.find(n=>n.nodeId==='N0-0-2').forces[2]-=cfg.extra;
 const raw={expectedProjectSHA256:sha,unilateralContactSource:src,primitiveMode:'load-pattern',cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:q}],combinations:[[1,0],[0,1],[1,1]].map(([a,b],i)=>({id:'C'+i,source:src,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}))};
 const snapshot=structuredClone(raw),run=async input=>{
  const fresh=await runPreparedBimBuildingUnilateralCombinations(input);assert.equal(fresh.report.status,'candidate-unilateral-combinations-solved',JSON.stringify(fresh.report.gaps));
  const req={combinationInput:input,expectedCombinationReportSHA256:fresh.reportSHA256,source:src},pkg=await reviewBimBuildingUnilateralPrestressCombinations(req),r=pkg.report;
  assert.equal(r.status,'candidate-incomplete-prestress-review');assert.deepEqual(r.reviews.map(v=>v.caseId),input.combinations.map(c=>c.id));assert.equal(r.wholeBuildingVerified,false);assert.equal(r.readyForConstruction,false);assert.equal(pkg.reportSHA256,await hashJSON(JSON.parse(pkg.files['prestress-combinations-review.json'])));
  for(const [i,v] of r.reviews.entries()){const selected=fresh.report.combinations.results[i];assert.equal(v.staticResultSHA256,await hashJSON(selected.result));assert.equal(v.review.frameMembers.length,f.members.length);assert.equal(v.review.blocked.length,f.plates.length+f.walls.length);assert.equal(v.review.completePrestressedTangent,false);for(const m of v.review.frameMembers){const e=selected.result.frameMembers.find(x=>x.id===m.id).localEndForces;assert.equal(m.axialTensionN,(e[6]-e[0])/2);}}
  const single=await reviewBimBuildingUnilateralPrestress({...req,caseId:'C1'});assert.deepEqual(single.report.review,r.reviews[1].review);
  const audits=fresh.report.independentWrenchAudits;assert.ok(audits.every(a=>Math.max(a.relativeForceError,a.relativeMomentError)<1e-8));
  return {req,r,reactions:audits.map(a=>a.reactionForceN[2]),balance:Math.max(...audits.map(a=>Math.max(a.relativeForceError,a.relativeMomentError)))};
 };
 const before=await run(raw),changed=structuredClone(raw);changed.cases[1].input.frame.loadCases[0].nodalLoads.find(n=>n.nodeId==='N0-0-2').forces[2]-=250;
 const successor=structuredClone(project);successor.revision++;const newSHA=await hashJSON(successor);changed.expectedProjectSHA256=newSHA;for(const c of changed.cases){c.input.project=structuredClone(successor);c.input.expectedProjectSHA256=newSHA;}
 const after=await run(changed);assert.ok(Math.abs(after.reactions[0]-before.reactions[0])<1e-4);for(const i of [1,2])assert.ok(Math.abs(after.reactions[i]-before.reactions[i]-250)<1e-4);assert.deepEqual(before.r.reviews[0].review.frameMembers,after.r.reviews[0].review.frameMembers);await assert.rejects(()=>reviewBimBuildingUnilateralPrestressCombinations({...after.req,expectedCombinationReportSHA256:before.req.expectedCombinationReportSHA256}),/Stale/);
 const missing=structuredClone(raw);delete missing.cases[1].input.footings[0].source;const blocked=await runPreparedBimBuildingUnilateralCombinations(missing),bad=await reviewBimBuildingUnilateralPrestressCombinations({...before.req,combinationInput:missing,expectedCombinationReportSHA256:blocked.reportSHA256});assert.equal(bad.report.status,'upstream-blocked');assert.equal(bad.report.reviews.length,3);assert.ok(bad.report.reviews.every(v=>v.review===null));assert.equal(bad.files['prestress-combinations-member-axial.csv'],undefined);assert.deepEqual(raw,snapshot);
 console.log('BIM_PRESTRESS_COMBINATIONS',JSON.stringify({bays:cfg.bays,members:f.members.length,cases:3,before:before.reactions,after:after.reactions,balance:Math.max(before.balance,after.balance)}));
});

// Explicit instance mounts for a pipe with two independently mapped support nodes.
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM distributed modeled mount revision '+cfg.bays+' bay',async()=>{
 const f=fixture(cfg),a='N0-1-2',b=`N${cfg.bays}-1-2`,massKg=1000;
 const mounts=[a,b].map(frameNodeId=>({frameNodeId,supportObjectId:'SLAB-2',source:src}));
 const geometry={kind:'segment',start:[0,cfg.depth,cfg.height],end:[cfg.bays*cfg.width,cfg.depth,cfg.height],section:'circle',diameter:.1,wallThickness:.003};
 const eq={...structuredClone(f.project.bim.elements.find(v=>v.category==='column')),id:'MULTI-MOUNT-PIPE',name:'Synthetic two-support pipe',category:'pipe',typeId:'TYPE-PIPE',levelId:f.project.levels[1].id,geometry,properties:[{set:'TensorArchitectMassMount',name:'AttachmentsJSON',type:'text',value:JSON.stringify(mounts)}]};
 f.project.bim.elements.push(eq);
 async function prepare(model){
  const {input:combinationInput}=await make(model),c=await runPreparedBimBuildingCombinations(combinationInput),r=c.report,m=r.combinations.results[0].request.model;
  const raw={combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview:{caseId:'C',expectedCombinationResultSHA256:r.combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...m.plates,...m.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src}))}};
  const input=withSpectrum(structuredClone(raw));input.modalReview.additionalNodalMass={sourceModelSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,entries:[{objectId:eq.id,massKg,source:src,attachments:[{nodeId:a,massKg:400},{nodeId:b,massKg:600}]}]};
  return {raw,input,reaction:r.independentWrenchAudits[0].reactionForceN[2]};
 }
 const p=await prepare(f),snapshot=structuredClone(p.input),base=await reviewBimBuildingModal(p.raw),valid=await reviewBimBuildingModal(p.input),r=valid.report;
 assert.equal(r.status,'candidate-modal-review');assert.equal(r.additionalMassAttachmentReview.spectrumCandidateEligible,true);
 assert.ok(r.additionalMassAttachmentReview.entries.every(e=>e.supportObjectId==='SLAB-2'&&e.modeledBinding.source===src&&!e.physicalAttachmentVerified));
 assert.equal(r.modal.result.additionalNodalMass.totalKg,massKg);assert.ok(r.modal.result.mass.representedKg.every((v,i)=>Math.abs(v-base.report.modal.result.mass.representedKg[i]-massKg)<1e-7));
 assert.equal(r.modal.staticResultSHA256,base.report.modal.staticResultSHA256);assert.ok(Math.abs(p.reaction-1.5*f.vertical)<1e-6);assert.equal(r.engineeringApproved,false);assert.deepEqual(p.input,snapshot);
 const wrong=structuredClone(p.input);wrong.modalReview.additionalNodalMass.entries[0].attachments[1].nodeId='N0-1-1';await assert.rejects(()=>reviewBimBuildingModal(wrong),/mount coverage differs/);
 const changed=structuredClone(f);changed.project.revision++;const e=changed.project.bim.elements.at(-1);e.geometry.start[1]-=.2;e.geometry.end[1]-=.2;
 const revised=await prepare(changed);await assert.rejects(()=>reviewBimBuildingModal(revised.input),/conflicts with BIM geometry|outside native mass envelope/);
 await assert.rejects(()=>reviewBimBuildingModal({...revised.input,expectedCombinationReportSHA256:p.input.expectedCombinationReportSHA256}),/Stale/);
 for(const [mutate,pattern] of [[m=>m[1].supportObjectId='SLAB-1',/not incident/],[m=>m[1].source='',/mount source/],[m=>m[1].frameNodeId=a,/modeled mass mount nodes/]]){
  const invalid=structuredClone(f);invalid.project.revision++;const binding=structuredClone(mounts);mutate(binding);invalid.project.bim.elements.at(-1).properties[0].value=JSON.stringify(binding);
  const q=await prepare(invalid);await assert.rejects(()=>reviewBimBuildingModal(q.input),pattern);
 }
 console.log('DISTRIBUTED_MODELED_MOUNT',JSON.stringify({bays:cfg.bays,massKg,reactionN:p.reaction,frequencyBefore:base.report.modal.result.modes[0].frequencyHz,frequencyAfter:r.modal.result.modes[0].frequencyHz,attachments:r.additionalMassAttachmentReview.entries.map(e=>({node:e.frameNodeId,support:e.supportObjectId,massKg:e.massKg})),wrongNodeRejected:true,rerouteRejected:true,staleRejected:true}));
});

// Positive reroute replay: explicit new support evidence, never infer attachment.
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}])test('BIM distributed mount successful reroute '+cfg.bays+' bay',async()=>{
 const f=fixture(cfg),objectId='REROUTE-PIPE',massKg=1000;
 const nodes=y=>[ `N0-${y}-2`, `N${cfg.bays}-${y}-2` ];
 const mounts=y=>nodes(y).map(frameNodeId=>({frameNodeId,supportObjectId:'SLAB-2',source:src}));
 const properties=y=>[{set:'TensorArchitectMassMount',name:'AttachmentsJSON',type:'text',value:JSON.stringify(mounts(y))}];
 const geometry=y=>({kind:'segment',start:[0,y*cfg.depth,cfg.height],end:[cfg.bays*cfg.width,y*cfg.depth,cfg.height],section:'circle',diameter:.1,wallThickness:.003});
 f.project.bim.elements.push({...structuredClone(f.project.bim.elements.find(v=>v.category==='column')),id:objectId,name:'Synthetic reroute pipe',category:'pipe',typeId:'TYPE-PIPE',levelId:f.project.levels[1].id,geometry:geometry(1),properties:properties(1)});
 const snapshot=structuredClone(f);
 async function prepare(model,y){
  const {input:combinationInput}=await make(model),c=await runPreparedBimBuildingCombinations(combinationInput),r=c.report,m=r.combinations.results[0].request.model;
  const input=withSpectrum({combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview:{caseId:'C',expectedCombinationResultSHA256:r.combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...m.plates,...m.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),additionalNodalMass:{sourceModelSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,entries:[{objectId,massKg,source:src,attachments:nodes(y).map((nodeId,i)=>({nodeId,massKg:[400,600][i]}))}]}}});
  const audit=r.independentWrenchAudits[0];assert.ok(Math.abs(audit.reactionForceN[2]-1.5*model.vertical)<1e-6);assert.ok(Math.max(audit.relativeForceError,audit.relativeMomentError)<1e-8);
  return {input,audit,staticResult:r.combinations.results[0].result};
 }
 const p=await prepare(f,1),before=await reviewBimBuildingModal(p.input),changed=structuredClone(f);changed.project.revision++;
 const pipe=changed.project.bim.elements.at(-1);pipe.geometry=geometry(0);pipe.properties=properties(0);
 const q=await prepare(changed,0),qSnapshot=structuredClone(q.input),after=await reviewBimBuildingModal(q.input);
 for(const [result,y] of [[before,1],[after,0]]){
  const r=result.report,rows=r.additionalMassAttachmentReview.entries;
  assert.equal(r.status,'candidate-modal-review');assert.equal(r.additionalMassAttachmentReview.spectrumCandidateEligible,true);assert.equal(r.engineeringApproved,false);
  assert.deepEqual(rows.map(v=>[v.frameNodeId,v.massKg]),nodes(y).map((id,i)=>[id,[400,600][i]]));assert.ok(rows.every(v=>v.supportObjectId==='SLAB-2'&&!v.physicalAttachmentVerified));
  assert.equal(r.modal.result.additionalNodalMass.totalKg,massKg);assert.ok(r.modal.spectrumReview.driftPairs[0].peakDriftRatio>0);assert.equal(result.reportSHA256,await hashJSON(JSON.parse(result.files['modal-review.json'])));
 }
 assert.deepEqual(before.report.modal.result.mass.representedKg,after.report.modal.result.mass.representedKg);
 assert.deepEqual(p.staticResult.frameMembers,q.staticResult.frameMembers);assert.deepEqual(p.staticResult.frameNodes,q.staticResult.frameNodes);
 assert.notEqual(before.reportSHA256,after.reportSHA256);
 const stale=structuredClone(q.input);stale.modalReview.additionalNodalMass=structuredClone(p.input.modalReview.additionalNodalMass);await assert.rejects(()=>reviewBimBuildingModal(stale),/Stale additional/);
 const oldNodes=structuredClone(q.input);oldNodes.modalReview.additionalNodalMass.entries[0].attachments=structuredClone(p.input.modalReview.additionalNodalMass.entries[0].attachments);await assert.rejects(()=>reviewBimBuildingModal(oldNodes),/mount coverage differs/);
 assert.deepEqual(q.input,qSnapshot);assert.deepEqual(f,snapshot);
 console.log('DISTRIBUTED_MOUNT_REROUTE',JSON.stringify({bays:cfg.bays,members:f.members.length,oldNodes:nodes(1),newNodes:nodes(0),massKg,reactionBeforeN:p.audit.reactionForceN[2],reactionAfterN:q.audit.reactionForceN[2],balance:Math.max(p.audit.relativeForceError,p.audit.relativeMomentError,q.audit.relativeForceError,q.audit.relativeMomentError),frequencyBeforeHz:before.report.modal.result.modes[0].frequencyHz,frequencyAfterHz:after.report.modal.result.modes[0].frequencyHz,driftBefore:before.report.modal.spectrumReview.driftPairs[0].peakDriftRatio,driftAfter:after.report.modal.spectrumReview.driftPairs[0].peakDriftRatio,staleRejected:true,oldNodesRejected:true,unchangedFrameResponse:true}));
});
