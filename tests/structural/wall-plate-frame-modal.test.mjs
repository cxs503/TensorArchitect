import test from 'node:test';
import assert from 'node:assert/strict';
import './wall-plate-frame-spectrum.test.mjs';
import './component-inertia.test.mjs';
import {assembleWallPlateFrameDynamics,solveWallPlateFrameModal} from '../../dist/core/structural/wall-plate-frame-modal.js';
const src='Public synthetic coupled modal benchmark',E=30e9,rho=2500,H=3,A=.1;
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),energy=(M,v)=>dot(v,M.map(r=>dot(r,v)));
const near=(a,b,t=1e-10)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
export function modalFixture(axis='+X',refined=false){
 const xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[],connections=[],pn=[],pe=[],wn=[],wc=[],n=refined?2:1;
 xy.forEach(([x,y],i)=>{nodes.push({id:'B'+i,position:[x,y,0],restraints:Array(6).fill(true)},{id:'T'+i,position:[x,y,H],restraints:Array(6).fill(false)});members.push({id:'C'+i,from:'B'+i,to:'T'+i,materialId:'M',sectionId:'S',localY:[1,0,0]});});
 const pid=(i,j)=>`P${i}:${j}`;for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){const xM=2*i/n,yM=2*j/n,id=pid(i,j);pn.push({id,xM,yM,fixed:[false,false,false],supportSource:src});const f=xy.findIndex(([x,y])=>x===xM&&y===yM);if(f>=0)connections.push({plateNodeId:id,frameNodeId:'T'+f,source:src});}
 for(let j=0;j<n;j++)for(let i=0;i<n;i++)pe.push({id:`Q${i}:${j}`,nodeIds:[pid(i,j),pid(i+1,j),pid(i+1,j+1),pid(i,j+1)],pressurePa:0,source:src});
 const other=axis==='+X'?1:3;
 for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){const id=`W${i}:${j}`;wn.push({id,fixed:[j===0,j===0],force:[0,0],supportSource:src,loadSource:src});if((i===0||i===n)&&(j===0||j===n))wc.push({wallNodeId:id,frameNodeId:(j===0?'B':'T')+(i===0?0:other),source:src});}
 // Refined wall top midpoint and plate edge midpoint are coincident; the static
 // contract requires explicit same-frame ties. Keep the wall one element wide.
 if(refined){wn.length=0;wc.length=0;for(let j=0;j<=n;j++)for(let i=0;i<=1;i++){const id=`W${i}:${j}`;wn.push({id,fixed:[j===0,j===0],force:[0,0],supportSource:src,loadSource:src});if(j===0||j===n)wc.push({wallNodeId:id,frameNodeId:(j===0?'B':'T')+(i===0?0:other),source:src});}}
 const model={format:'tensorarchitect-wall-plate-frame-coupling',schemaVersion:1,elevationM:H,elevationSource:src,frame:{id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,density:rho,source:src}],sections:[{id:'S',A,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'L',source:src,nodalLoads:[]}]},plate:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:pn,elements:pe,sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections,wall:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM:[0,0,0],lengthM:2,heightM:H,subdivisionsU:1,subdivisionsV:n,EPa:E,nu:.2,thicknessM:.1,sources:{geometry:src,material:src,mesh:src},nodes:wn},wallConnections:wc};
 return {format:'tensorarchitect-wall-plate-frame-modal',schemaVersion:1,model,mass:{plate:{densityKgPerM3:rho,source:src},wall:{densityKgPerM3:rho,source:src},componentMassBasisSource:'Synthetic additive line, surface and membrane inertia; no physical volume union claimed'},modeCount:6};
}
const check=r=>{assert.ok(r.execution.maxRelativeResidual<=1e-7);assert.ok(r.execution.maxMassOrthogonalityError<=1e-8);assert.ok(r.execution.massPartitionRelativeResidual<=1e-10);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);};
test('coupled inertia preserves component energy and supported directional mass, including independent DOFs',()=>{
 for(const axis of ['+X','+Y'])for(const refined of [false,true]){const p=modalFixture(axis,refined),a=assembleWallPlateFrameDynamics({model:p.model,mass:p.mass}),v=Array.from({length:a.nd},(_,i)=>Math.sin(i*1.7));const vf=v.slice(0,a.f.ndof),vp=a.map.map((j,i)=>a.sign[i]*v[j]),vw=a.wm.map(j=>v[j]);near(energy(a.M,v),energy(a.frameInertia.M,vf)+energy(a.plateInertia.M,vp)+energy(a.wallInertia.M,vw));near(a.componentMassKg.frame,3000);near(a.componentMassKg.plate,1000);near(a.componentMassKg.wall,1500);const expected=axis==='+X'?[4500,3000,5500]:[3000,4500,5500];a.directionalMassKg.forEach((m,d)=>near(m,expected[d]));if(refined)assert.ok(a.nd>a.f.ndof);console.log('mass',axis,refined,a.directionalMassKg,a.massResidual);}
});
test('whole coupled free modal basis closes projected mass and preserves global shared displacement signs',()=>{
 for(const axis of ['+X','+Y']){const p=modalFixture(axis);p.modeCount=24;const r=solveWallPlateFrameModal(p);check(r);assert.ok(r.execution.completeModalBasis);assert.ok(r.execution.completeMassProjectionRelativeError<=1e-8);for(const m of r.modes){for(const l of p.model.connections){const b=m.plateNodes.find(x=>x.id===l.plateNodeId),f=m.frameNodes.find(x=>x.id===l.frameNodeId);near(b.globalUz,f.displacement[2]);near(b.deflection,-f.displacement[2]);near(b.globalRotationXY[0],f.rotation[0]);near(b.globalRotationXY[1],f.rotation[1]);}for(const l of p.model.wallConnections){const w=m.wallNodes.find(x=>x.id===l.wallNodeId),f=m.frameNodes.find(x=>x.id===l.frameNodeId);near(w.localDisplacement[0],f.displacement[axis==='+X'?0:1]);near(w.localDisplacement[1],f.displacement[2]);}}console.log('complete',axis,r.execution,r.mass.cumulativeEffectiveMassKgXYZ,r.mass.projectedFreeMassKgXYZ,r.modes.slice(0,6).map(x=>x.frequencyHz));}
});
test('coupled modes include internal plate/wall DOFs and reject missing mass, nonzero load, or invalid ties',()=>{
 const p=modalFixture('+X',true),r=solveWallPlateFrameModal(p);check(r);assert.ok(r.execution.freeDofs>24);assert.equal(r.execution.completeModalBasis,false);console.log('refined',r.execution,r.modes.map(x=>x.frequencyHz));
 for(const mutate of [x=>x.mass.componentMassBasisSource='',x=>x.mass.plate.source='',x=>x.mass.wall.densityKgPerM3=0,x=>x.model.frame.materials[0].density=0,x=>x.model.plate.elements[0].pressurePa=100,x=>x.model.wall.nodes[0].force=[1,0],x=>x.model.frame.loadCases[0].nodalLoads=[{nodeId:'T0',forces:[1,0,0],moments:[0,0,0]}],x=>x.model.connections.pop(),x=>x.model.wallConnections.pop(),x=>x.model.plate.foundationModulusNPerM3=100,x=>x.modeCount=25]){const q=modalFixture();mutate(q);assert.throws(()=>solveWallPlateFrameModal(q));}
});

 
import {hashJSON} from '../../dist/core/production-data.js';
import {solveMultiSurfaceLoadCombinations} from '../../dist/core/structural/multi-surface-load-combinations.js';
import {assembleMultiSurfaceModalSystem} from '../../dist/core/structural/multi-surface-modal.js';
import {reviewBuildingModal} from '../../dist/core/structural/building-modal-review.js';
import {reviewCoupledSurfaceActions} from '../../dist/core/structural/building-spectrum-review.js';

// Use the existing public fixture to construct a four-level coupled model.
async function surfaceTruncationWitness(check,oldReview=null){
 const v=modalFixture().model,frame=structuredClone(v.frame),node=(i,k)=>'N'+i+'_'+k;
 frame.sourceModelHash='a'.repeat(64);frame.sourceRevision=1;
 frame.nodes=[];frame.members=[];frame.loadCases[0].nodalLoads=[];
 const plates=[],walls=[],footings=[];
 for(let i=0;i<=4;i++){
  for(let k=0;k<4;k++){
   const b=v.frame.nodes.find(x=>x.id==='B'+k);
   frame.nodes.push({id:node(i,k),position:[b.position[0],b.position[1],i*H],restraints:Array(6).fill(i===0)});
   if(i){
    frame.members.push({...structuredClone(v.frame.members[k]),id:'C'+i+'_'+k,objectId:'OC'+i+'_'+k,from:node(i-1,k),to:node(i,k)});
    frame.members.push({id:'B'+i+'_'+k,objectId:'OB'+i+'_'+k,from:node(i,k),to:node(i,(k+1)%4),materialId:'M',sectionId:'S',localY:[0,0,1]});
    if(k<2)frame.loadCases[0].nodalLoads.push({nodeId:node(i,k),forces:[0,0,-1000],moments:[0,0,0]});
   }else footings.push({id:'F'+k,objectId:'OF'+k,nodeId:node(0,k),centerM:b.position,lengthM:1,widthM:1,subgradeModulusNPerM3:k<2?40e6:20e6,source:src});
  }
  if(!i)continue;
  const plate=structuredClone(v.plate);plate.elements.forEach(e=>e.pressurePa=1000);
  plates.push({id:'P'+i,objectId:'OP'+i,model:plate,elevationM:i*H,elevationSource:src,connections:v.connections.map(l=>({surfaceNodeId:l.plateNodeId,frameNodeId:node(i,+l.frameNodeId.slice(1)),source:src}))});
  const wall=structuredClone(v.wall);wall.originM[2]=(i-1)*H;
  if(i>1)wall.nodes.forEach(n=>n.fixed=[false,false]);
  walls.push({id:'W'+i,objectId:'OW'+i,model:wall,connections:v.wallConnections.map(l=>({surfaceNodeId:l.wallNodeId,frameNodeId:node(l.frameNodeId.startsWith('B')?i-1:i,+l.frameNodeId.slice(1)),source:src}))});
 }
 const model={frame,plates,walls,footings},request={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceRevision:1,expectedSourceModelSHA256:frame.sourceModelHash,expectedModelSHA256:await hashJSON(model)};
 const combinations=await solveMultiSurfaceLoadCombinations({format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request}],combinations:[{id:'Base',source:src,factors:[{caseId:'G',factor:1}]}]});
 const combinationResultSHA256=await hashJSON(combinations),coupled={stageCalculated:true,sourceRevision:combinations.sourceRevision,projectSHA256:combinations.sourceModelSHA256,combinationResultSHA256,combinations};
 const counts=[6,12,18,24,48,72,96,108],spec={source:src,modeCounts:counts,relativeTolerance:.02,absoluteTolerances:{stressPa:.1,membraneForceNPerM:.01,plateMomentNmPerM:.01,transverseShearNPerM:.01}};
 const packet={caseId:'Base',expectedCombinationResultSHA256:combinationResultSHA256,source:src,modeCount:108,surfaceMass:[...plates,...walls].map(s=>({id:s.id,densityKgPerM3:rho,source:src})),spectrumReview:{direction:'X',minimumModeledMassRatio:.9,spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:src,dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:4,acceleration:2}]},driftPairs:[]},surfaceForceReview:{source:src,modeTruncationReview:spec}};
 const a=await reviewBuildingModal(coupled,packet),out=a.surfaceForceReview,t=out.modeTruncationReview,s=a.spectrumReview;
 check('108 DOFs, eight surfaces, twelve elements',a.result.execution.freeDofs===108&&out.surfaceCount===8&&out.elementCount===12);
 check('68 channels, 7 prefixes compared',t.channelCount===68&&t.comparisons.length===7);
 check('no full-spectrum, mesh or construction approval',!out.surfaceConvergenceVerified&&!out.engineeringApproved&&!out.simultaneousSignedState&&!t.completeSpectrumVerified&&!t.engineeringApproved);
 const channels=out.surfaces.flatMap(v=>v.elements.flatMap(e=>v.componentOrder.map((key,j)=>({
  id:JSON.stringify([v.surfaceId,e.elementId,key]),unit:v.type==='wall'?(j<3?'stressPa':'membraneForceNPerM'):(j<3?'plateMomentNmPerM':'transverseShearNPerM'),signed:e.modalActions.map(m=>m.components[j]),full:e.peakAbsoluteComponents[j]}))));
 // Independently form upper-triangle CQC from frequencies, not production correlation/combiner.
 const z=.05,peak=(v,n)=>{let q=0;for(let i=0;i<n;i++){q+=v[i]**2;for(let j=i+1;j<n;j++){const b=s.modes[i].omega/s.modes[j].omega,cor=8*z*z*(1+b)*b**1.5/((1-b*b)**2+4*z*z*b*(1+b)**2);q+=2*v[i]*v[j]*cor;}}return Math.sqrt(Math.max(0,q));};
 let maxError=0;
 for(const c of t.comparisons){
  const observed=new Map(c.failedChannels.map(x=>[x.channel,x]));let failures=0;
  for(const v of channels){
   const x=peak(v.signed,c.fromModeCount),y=peak(v.signed,c.toModeCount),lim=spec.absoluteTolerances[v.unit]+spec.relativeTolerance*Math.max(x,y),bad=Math.abs(y-x)>lim;
   check('channel classification '+c.toModeCount+' '+v.id,observed.has(v.id)===bad);
   if(bad){failures++;const row=observed.get(v.id);check('unit '+v.id,row.kind===v.unit);maxError=Math.max(maxError,Math.abs(x-row.previousPeak)/Math.max(1,x),Math.abs(y-row.currentPeak)/Math.max(1,y));}
   if(c.toModeCount===108)maxError=Math.max(maxError,Math.abs(y-v.full)/Math.max(1,y));
  }
  check('independent count',c.failedChannelCount===failures&&c.passed===(failures===0));
 }
 check('independent peaks',maxError<1e-8);
 check('separate mass gate',t.massPassed===s.massCheck.passed&&t.passed===(t.responsePassed&&t.massPassed));
 const assembly=(await assembleMultiSurfaceModalSystem(a.request)).s;
 let oldFailure=null;if(oldReview){try{oldReview(a.result,s,assembly,packet.surfaceForceReview);}catch(e){oldFailure=e.message;}check('old version rejects requested review',!!oldFailure);}
 const negatives=[];
 for(const [name,mut] of [['missing source',v=>v.source=''],['missing stress tolerance',v=>delete v.absoluteTolerances.stressPa],['negative moment tolerance',v=>v.absoluteTolerances.plateMomentNmPerM=-1],['duplicate mode count',v=>v.modeCounts=[6,6,108]],['missing last mode',v=>v.modeCounts=[6,96]],['wrong units',v=>v.absoluteTolerances.forceN=.01]]){
  const q=structuredClone(spec);mut(q);let error=null;try{reviewCoupledSurfaceActions(a.result,s,assembly,{source:src,modeTruncationReview:q});}catch(e){error=e.message;}
  check('reject '+name,!!error);negatives.push({name,error});
 }
 // Same source identifiers are not proof that the scalar response was not altered.
 const replayNegatives=[];
 const validRoundtrip=reviewCoupledSurfaceActions(a.result,JSON.parse(JSON.stringify(s)),assembly,{source:src});
 check('unchanged spectrum JSON replay',JSON.stringify(validRoundtrip.surfaces)===JSON.stringify(out.surfaces));
 for(const [name,mut] of [
  ['scaled modal coordinate',v=>v.modes[0].modalCoordinate*=2],
  ['changed spectral acceleration',v=>v.modes[0].spectralAccelerationMPerS2*=2],
  ['changed signed participation',v=>v.modes[0].participationKgSqrt+=1],
  ['changed CQC correlation',v=>{v.correlationMatrix[0][1]=0;v.correlationMatrix[1][0]=0;}],
  ['changed effective mass',v=>v.modes[0].effectiveMassKg+=1],
  ['changed represented mass',v=>v.massCheck.representedKg+=1],
  ['changed mass gate',v=>v.massCheck.passed=!v.massCheck.passed],
  ['changed direction',v=>v.direction='Y'],
  ['changed spectrum points',v=>v.spectrum.points[0].acceleration+=1]
 ]){
  const altered=structuredClone(s);mut(altered);let error=null;
  try{reviewCoupledSurfaceActions(a.result,altered,assembly,packet.surfaceForceReview);}catch(e){error=e.message;}
  check('reject altered result '+name,error==='Coupled surface spectrum replay mismatch');
  replayNegatives.push({name,error});
 }
 return {freeDofs:a.result.execution.freeDofs,surfaces:out.surfaceCount,elements:out.elementCount,channels:t.channelCount,comparisons:t.comparisons.map(({failedChannels,...v})=>({...v,failedChannels:failedChannels.map(x=>({channel:x.channel,kind:x.kind,previousPeak:x.previousPeak,currentPeak:x.currentPeak,tolerance:x.tolerance}))})),massRatio:s.massCheck.ratio,responsePassed:t.responsePassed,massPassed:t.massPassed,passed:t.passed,maxError,negatives,oldFailure,replayNegatives};
}
test('four-level coupled wall/plate modal truncation retains all signed response channels and unit-specific failures',async()=>{
 const result=await surfaceTruncationWitness((name,ok)=>assert.ok(ok,name));
 console.log('COUPLED_SURFACE_TRUNCATION '+JSON.stringify(result));
});

import {assembleMultiSurfaceUnilateralTangentModalSystem,solveMultiSurfaceUnilateralTangentModal,solveMultiSurfaceModal} from '../../dist/core/structural/multi-surface-modal.js';
// Independent manufactured rigid tilt: no member/surface strains, analytic soil
// loads from rectangular or triangular pressure strips on every foundation.
async function contactModalFixture(levels,z){
 const v=modalFixture().model,frame=structuredClone(v.frame),node=(i,k)=>'N'+i+'_'+k,ry=.001,ksoil=20e6;
 frame.sourceModelHash='b'.repeat(64);frame.sourceRevision=2;frame.nodes=[];frame.members=[];frame.loadCases[0].nodalLoads=[];
 const plates=[],walls=[],footings=[];
 for(let i=0;i<=levels;i++){
  for(let k=0;k<4;k++){
   const b=v.frame.nodes.find(x=>x.id==='B'+k),[x,y]=b.position;
   frame.nodes.push({id:node(i,k),position:[x,y,i*H],restraints:Array(6).fill(i===0)});
   if(i){frame.members.push({...structuredClone(v.frame.members[k]),id:'C'+i+'_'+k,objectId:'OC'+i+'_'+k,from:node(i-1,k),to:node(i,k)});frame.members.push({id:'B'+i+'_'+k,objectId:'OB'+i+'_'+k,from:node(i,k),to:node(i,(k+1)%4),materialId:'M',sectionId:'S',localY:[0,0,1]});}
   else{
    footings.push({id:'F'+k,objectId:'OF'+k,nodeId:node(0,k),centerM:b.position,lengthM:1,widthM:1,subgradeModulusNPerM3:ksoil,source:src});
    const cut=z/ry-x,a=Math.max(-.5,Math.min(.5,cut)),bnd=.5,P=ksoil*ry*((bnd*bnd-a*a)/2-cut*(bnd-a)),moment=ksoil*ry*((bnd**3-a**3)/3-cut*(bnd*bnd-a*a)/2);
    frame.loadCases[0].nodalLoads.push({nodeId:node(0,k),forces:[0,0,-P],moments:[0,moment,0]});
   }
  }
  if(!i)continue;
  const plate=structuredClone(v.plate);plates.push({id:'P'+i,objectId:'OP'+i,model:plate,elevationM:i*H,elevationSource:src,connections:v.connections.map(l=>({surfaceNodeId:l.plateNodeId,frameNodeId:node(i,+l.frameNodeId.slice(1)),source:src}))});
  const wall=structuredClone(v.wall);wall.originM[2]=(i-1)*H;if(i>1)wall.nodes.forEach(n=>n.fixed=[false,false]);
  walls.push({id:'W'+i,objectId:'OW'+i,model:wall,connections:v.wallConnections.map(l=>({surfaceNodeId:l.wallNodeId,frameNodeId:node(l.frameNodeId.startsWith('B')?i-1:i,+l.frameNodeId.slice(1)),source:src}))});
 }
 const model={frame,plates,walls,footings};return {format:'tensorarchitect-multi-surface-unilateral-tangent-modal',schemaVersion:1,unilateralContactSource:src,staticRequest:{format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceRevision:2,expectedSourceModelSHA256:frame.sourceModelHash,expectedModelSHA256:await hashJSON(model)},surfaceMass:[...plates,...walls].map(s=>({id:s.id,densityKgPerM3:rho,source:src})),modeCount:6};
}
for(const levels of [2,4])test('multi-level unilateral tangent modal candidate '+levels+' levels',async()=>{
 const p=await contactModalFixture(levels,.0001),snapshot=structuredClone(p),a=await assembleMultiSurfaceUnilateralTangentModalSystem(p),r=await solveMultiSurfaceUnilateralTangentModal(p),ksoil=20e6;
 assert.equal(r.format,'tensorarchitect-multi-surface-unilateral-tangent-modal-result');assert.equal(r.status,'candidate-unilateral-contact-tangent-modal');assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);assert.equal(r.contactTangent.preloadSHA256,await hashJSON(a.preload));assert.equal(r.contactTangent.contacts.filter(f=>f.contactStatus==='partial-contact').length,2);
 let matrixError=0,displacementError=0;const expected=a.s.K.map(row=>Float64Array.from(row));
 for(const v of a.s.feet){const x=v.c[0],cut=Math.max(-.5,Math.min(.5,.1-x)),b=.5,w=b-cut,m1=(b*b-cut*cut)/2,m2=(b**3-cut**3)/3;
  const independent=[[w,0,-m1],[0,w/12,0],[-m1,0,m2]];
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)expected[v.d[i]][v.d[j]]+=ksoil*independent[i][j];
 }
 for(let i=0;i<a.s.free.length;i++)for(let j=0;j<a.s.free.length;j++)matrixError=Math.max(matrixError,Math.abs(a.K[i][j]-expected[a.s.free[i]][a.s.free[j]])/ksoil);
 for(const n of a.preload.frameNodes){const [x,y,h]=n.position,exact=[.001*h,0,.0001-.001*x,0,.001,0];n.displacement.forEach((v,i)=>displacementError=Math.max(displacementError,Math.abs(v-exact[i])));}
 assert.ok(matrixError<1e-8);assert.ok(displacementError<1e-10);assert.ok(r.execution.maxRelativeResidual<=1e-7);assert.ok(r.execution.massClosureRelativeError<=1e-10);
 const full=await contactModalFixture(levels,-.002),fr=await solveMultiSurfaceUnilateralTangentModal(full),legacy=structuredClone(full);delete legacy.unilateralContactSource;legacy.format='tensorarchitect-multi-surface-modal';const lr=await solveMultiSurfaceModal(legacy);let frequencyError=0;for(let i=0;i<fr.modes.length;i++)frequencyError=Math.max(frequencyError,Math.abs(fr.modes[i].frequencyHz/lr.modes[i].frequencyHz-1));assert.ok(frequencyError<1e-10);
 const old=structuredClone(p);delete old.unilateralContactSource;old.format='tensorarchitect-multi-surface-modal';await assert.rejects(()=>solveMultiSurfaceModal(old),/Full footing contact/);
 for(const mutate of [q=>delete q.unilateralContactSource,q=>q.staticRequest.expectedSourceRevision++,q=>q.residualMassReview={},q=>q.surfaceMass.pop()]){const q=structuredClone(p);mutate(q);await assert.rejects(()=>solveMultiSurfaceUnilateralTangentModal(q));}
 assert.deepEqual(p,snapshot);console.log('UNILATERAL_TANGENT_MODAL',JSON.stringify({levels,freeDofs:r.execution.freeDofs,members:a.preload.frameMembers.length,contacts:r.contactTangent.contacts.map(c=>c.contactAreaM2),matrixError,displacementError,frequencyError,frequencies:r.modes.map(m=>m.frequencyHz),execution:r.execution}));
});

import {assembleMultiSurfaceUnilateralFramePrestressContribution} from '../../dist/core/structural/multi-surface-modal.js';
for(const levels of [2,4])test('whole-building frame axial initial-stress contribution '+levels+' levels',async()=>{
 const p=await contactModalFixture(levels,.0001),m=p.staticRequest.model;
 // Apply explicit compressive floor load rather than invent an axial force.
 for(const n of m.frame.nodes.filter(n=>n.position[2]===levels*H))m.frame.loadCases[0].nodalLoads.push({nodeId:n.id,forces:[0,0,-1000],moments:[0,0,0]});
 p.staticRequest.expectedModelSHA256=await hashJSON(m);
 const snapshot=structuredClone(p),a=await assembleMultiSurfaceUnilateralTangentModalSystem(p),r=await assembleMultiSurfaceUnilateralFramePrestressContribution(p);
 assert.equal(r.preloadSHA256,await hashJSON(a.preload));assert.equal(r.modelSHA256,p.staticRequest.expectedModelSHA256);
 assert.equal(r.frameMembers.length,m.frame.members.length);assert.equal(r.unsupportedSurfacePrestressObjectIds.length,m.plates.length+m.walls.length);
 assert.equal(r.completePrestressedTangent,false);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 assert.ok(r.frameMembers.some(v=>v.axialTensionN < -1));
 const ix=new Map(a.s.free.map((d,i)=>[d,i]));
 let maxError=0;
 for(let probe=1;probe<=3;probe++){
  const v=a.s.free.map((_,i)=>Math.sin((i+1)*probe*.71)),g=r.frameGeometricStiffness;
  const actual=energy(g,v);let expected=0,scale=0;
  for(const e of a.s.f.prepared){
   const f=a.preload.frameMembers.find(x=>x.id===e.member.id).localEndForces;
   const global=e.dofs.map(d=>ix.has(d)?v[ix.get(d)]:0),local=e.T.map(row=>dot(row,global)),L=e.L;
   // Independent integral of squared transverse slope of cubic Hermite interpolation.
   for(const [pt,w] of [[-Math.sqrt(3/5),5/9],[0,8/9],[Math.sqrt(3/5),5/9]]){
    const t=(pt+1)/2,d=[(-6*t+6*t*t)/L,1-4*t+3*t*t,(6*t-6*t*t)/L,-2*t+3*t*t];
    const val=f[6]*L*w/2*(dot(d,[local[1],local[5],local[7],local[11]])**2+dot(d,[local[2],-local[4],local[8],-local[10]])**2);
    expected+=val;scale+=Math.abs(val);
   }
  }
  maxError=Math.max(maxError,Math.abs(actual-expected)/Math.max(1,scale));
 }
 assert.ok(maxError<1e-8);
 for(let i=0;i<r.frameGeometricStiffness.length;i++)for(let j=0;j<i;j++)near(r.frameGeometricStiffness[i][j],r.frameGeometricStiffness[j][i],1e-8);
 const stale=structuredClone(p);stale.staticRequest.expectedSourceRevision++;
 await assert.rejects(()=>assembleMultiSurfaceUnilateralFramePrestressContribution(stale));
 const missing=structuredClone(p);delete missing.unilateralContactSource;
 await assert.rejects(()=>assembleMultiSurfaceUnilateralFramePrestressContribution(missing));
 assert.deepEqual(p,snapshot);
 console.log('FRAME_PRESTRESS_CONTRIBUTION',JSON.stringify({levels,memberCount:r.frameMembers.length,freeDofs:r.freeDofIndices.length,maxError,unsupportedSurfaceCount:r.unsupportedSurfacePrestressObjectIds.length}));
});

import {assembleMultiSurfaceUnilateralWallPrestressContribution} from '../../dist/core/structural/multi-surface-modal.js';
for(const levels of [2,4])test('whole-building wall in-plane initial-stress contribution '+levels+' levels',async()=>{
 const p=await contactModalFixture(levels,.0001),m=p.staticRequest.model;
 for(const n of m.frame.nodes.filter(n=>n.position[2]===levels*H))m.frame.loadCases[0].nodalLoads.push({nodeId:n.id,forces:[200,0,-1000],moments:[0,0,0]});
 p.staticRequest.expectedModelSHA256=await hashJSON(m);
 const snapshot=structuredClone(p),a=await assembleMultiSurfaceUnilateralTangentModalSystem(p),r=await assembleMultiSurfaceUnilateralWallPrestressContribution(p);
 assert.equal(r.preloadSHA256,await hashJSON(a.preload));assert.equal(r.modelSHA256,p.staticRequest.expectedModelSHA256);
 assert.equal(r.wallComponents.length,m.walls.length);assert.equal(r.unsupportedPlatePrestressObjectIds.length,m.plates.length);
 assert.equal(r.unsupportedWallBendingObjectIds.length,m.walls.length);assert.equal(r.completePrestressedTangent,false);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 const ix=new Map(a.s.free.map((d,i)=>[d,i]));let maxError=0,maxStress=0,elementCount=0;
 for(const w of r.wallComponents)for(const e of w.elements){maxStress=Math.max(maxStress,...e.stressPa.map(Math.abs));elementCount++;}
 assert.ok(maxStress>1);assert.ok(r.wallGeometricStiffness.some(row=>row.some(x=>Math.abs(x)>1)));
 for(let probe=1;probe<=3;probe++){
  const v=a.s.free.map((_,i)=>Math.sin((i+1)*probe*.71));let expected=0,scale=0;
  for(const w of a.preload.surfaces.filter(v=>v.type==='wall')){
   const wall=m.walls.find(x=>x.id===w.id),axis=wall.model.axis==='+X'?0:1;
   for(const e of w.elements){
    const [n0,n1,n2]=e.nodeIds.map(id=>w.nodes.find(n=>n.id===id));
    const x1=n1.position[axis]-n0.position[axis],y1=n1.position[2]-n0.position[2],x2=n2.position[axis]-n0.position[axis],y2=n2.position[2]-n0.position[2],det=x1*y2-x2*y1;
    const [su,sv,tuv]=e.stress;
    for(let d=0;d<2;d++){
     const [u0,u1,u2]=[n0,n1,n2].map(n=>ix.has(n.globalDofIndices[d])?v[ix.get(n.globalDofIndices[d])]:0);
     const gu=((u1-u0)*y2-(u2-u0)*y1)/det,gv=(x1*(u2-u0)-x2*(u1-u0))/det;
     const val=Math.abs(det)/2*wall.model.thicknessM*(su*gu*gu+sv*gv*gv+2*tuv*gu*gv);expected+=val;scale+=Math.abs(val);
    }
   }
  }
  maxError=Math.max(maxError,Math.abs(energy(r.wallGeometricStiffness,v)-expected)/Math.max(1,scale));
 }
 assert.ok(maxError<1e-8);
 for(let i=0;i<r.wallGeometricStiffness.length;i++)for(let j=0;j<i;j++)near(r.wallGeometricStiffness[i][j],r.wallGeometricStiffness[j][i],1e-8);
 for(const mutate of [q=>q.staticRequest.expectedSourceRevision++,q=>delete q.unilateralContactSource]){const q=structuredClone(p);mutate(q);await assert.rejects(()=>assembleMultiSurfaceUnilateralWallPrestressContribution(q));}
 assert.deepEqual(p,snapshot);console.log('WALL_PRESTRESS_CONTRIBUTION',JSON.stringify({levels,wallCount:r.wallComponents.length,elementCount,freeDofs:r.freeDofIndices.length,maxError,maxStress}));
});

import {assembleMultiSurfaceUnilateralPrestressReview} from '../../dist/core/structural/multi-surface-modal.js';
for(const levels of [2,4])test('same-preload represented prestress review and revised floor load '+levels+' levels',async()=>{
 const p=await contactModalFixture(levels,.0001),m=p.staticRequest.model;
 for(const n of m.frame.nodes.filter(n=>n.position[2]===levels*H))m.frame.loadCases[0].nodalLoads.push({nodeId:n.id,forces:[200,0,-1000],moments:[0,0,0]});
 p.staticRequest.expectedModelSHA256=await hashJSON(m);
 const snapshot=structuredClone(p),run=async q=>{
  const r=await assembleMultiSurfaceUnilateralPrestressReview(q),a=await assembleMultiSurfaceUnilateralTangentModalSystem(q),f=await assembleMultiSurfaceUnilateralFramePrestressContribution(q),w=await assembleMultiSurfaceUnilateralWallPrestressContribution(q);
  assert.equal(r.preloadSHA256,await hashJSON(a.preload));assert.equal(r.preloadSHA256,f.preloadSHA256);assert.equal(r.preloadSHA256,w.preloadSHA256);
  assert.equal(r.sourceRevision,q.staticRequest.expectedSourceRevision);assert.equal(r.sourceModelSHA256,q.staticRequest.expectedSourceModelSHA256);assert.equal(r.modelSHA256,q.staticRequest.expectedModelSHA256);
  assert.deepEqual(r.frameMembers,f.frameMembers);assert.deepEqual(r.wallComponents,w.wallComponents);assert.deepEqual(r.freeDofIndices,a.s.free);
  assert.deepEqual(r.blocked,[...q.staticRequest.model.plates.map(v=>({objectId:v.objectId,missing:'plate-membrane-stress'})),...q.staticRequest.model.walls.map(v=>({objectId:v.objectId,missing:'wall-out-of-plane-response'}))]);
  assert.equal(r.status,'candidate-incomplete-prestress-review');assert.equal(r.completePrestressedTangent,false);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
  let maxEnergyError=0;for(let probe=1;probe<=3;probe++){
   const v=a.s.free.map((_,i)=>Math.sin((i+1)*probe*.71)),ef=energy(f.frameGeometricStiffness,v),ew=energy(w.wallGeometricStiffness,v),e=energy(r.representedGeometricStiffness,v);
   maxEnergyError=Math.max(maxEnergyError,Math.abs(e-ef-ew)/Math.max(1,Math.abs(ef)+Math.abs(ew)));
  }
  assert.ok(maxEnergyError<1e-10);
  const vertical=a.preload.frameNodes.reduce((sum,n)=>sum+n.assembledLoad[2]+n.reaction[2],0),verticalScale=a.preload.frameNodes.reduce((sum,n)=>sum+Math.abs(n.assembledLoad[2])+Math.abs(n.reaction[2]),0),verticalRelative=Math.abs(vertical)/Math.max(1e-30,verticalScale);
  // Match the existing scale-relative equilibrium gate, with an independent nodal sum.
  // The original absolute 1e-4 N screen is retained as a diagnostic, not a scale-invariant gate.
  assert.ok(verticalRelative<=1e-8);assert.deepEqual(r.preloadExecution,a.preload.execution);assert.equal(r.staticCaseId,a.preload.caseId);assert.deepEqual(r.contactTangent,a.contactTangent);
  return {r,maxEnergyError,vertical,verticalRelative,forceResidual:a.preload.execution.forceResidual};
 };
 const before=await run(p),q=structuredClone(p),qm=q.staticRequest.model;
 qm.frame.loadCases[0].nodalLoads.at(-1).forces[2]-=250;
 qm.frame.sourceRevision++;qm.frame.sourceModelHash=await hashJSON({syntheticRevision:qm.frame.sourceRevision,nodalLoads:qm.frame.loadCases[0].nodalLoads});
 q.staticRequest.expectedSourceRevision=qm.frame.sourceRevision;q.staticRequest.expectedSourceModelSHA256=qm.frame.sourceModelHash;q.staticRequest.expectedModelSHA256=await hashJSON(qm);
 const after=await run(q);
 assert.notEqual(before.r.modelSHA256,after.r.modelSHA256);assert.notEqual(before.r.preloadSHA256,after.r.preloadSHA256);
 assert.deepEqual(before.r.freeDofIndices,after.r.freeDofIndices);assert.deepEqual(before.r.blocked,after.r.blocked);
 const matrixDelta=Math.max(...before.r.representedGeometricStiffness.map((row,i)=>Math.max(...row.map((v,j)=>Math.abs(v-after.r.representedGeometricStiffness[i][j])))));assert.ok(matrixDelta>1);
 for(const mutate of [x=>x.staticRequest.expectedSourceRevision=p.staticRequest.expectedSourceRevision,x=>x.staticRequest.expectedModelSHA256=p.staticRequest.expectedModelSHA256,x=>delete x.unilateralContactSource]){const bad=structuredClone(q);mutate(bad);await assert.rejects(()=>assembleMultiSurfaceUnilateralPrestressReview(bad));}
 assert.deepEqual(p,snapshot);
 console.log('PRESTRESS_REVIEW',JSON.stringify({levels,frameMembers:before.r.frameMembers.length,wallComponents:before.r.wallComponents.length,blocked:before.r.blocked.length,freeDofs:before.r.freeDofIndices.length,matrixDelta,energyError:Math.max(before.maxEnergyError,after.maxEnergyError),maxVerticalClosureN:Math.max(Math.abs(before.vertical),Math.abs(after.vertical)),maxVerticalRelative:Math.max(before.verticalRelative,after.verticalRelative),absoluteScreen1eMinus4N:Math.max(Math.abs(before.vertical),Math.abs(after.vertical))<1e-4,maxForceResidual:Math.max(before.forceResidual,after.forceResidual)}));
});

import {assembleMultiSurfaceUnilateralStaticPrestressReview,solveMultiSurfaceUnilateralRepresentedIncrement} from '../../dist/core/structural/multi-surface-modal.js';
for(const levels of [2,4])test('represented static tangent increment '+levels+' levels',async()=>{
 const p=await contactModalFixture(levels,.0001),m=p.staticRequest.model;
 for(const n of m.frame.nodes.filter(n=>n.position[2]===levels*H))m.frame.loadCases[0].nodalLoads.push({nodeId:n.id,forces:[200,0,-1000],moments:[0,0,0]});
 p.staticRequest.expectedModelSHA256=await hashJSON(m);
 const q={format:'tensorarchitect-multi-surface-unilateral-static-prestress',schemaVersion:1,staticRequest:p.staticRequest,unilateralContactSource:p.unilateralContactSource};
 const review=await assembleMultiSurfaceUnilateralStaticPrestressReview(q),a=await assembleMultiSurfaceUnilateralTangentModalSystem(p),top=m.frame.nodes.find(n=>n.position[2]===levels*H);
 const input={staticPrestressInput:q,expectedPreloadSHA256:review.preloadSHA256,incrementSource:src,nodalIncrements:[{nodeId:top.id,forcesN:[100,0,0],momentsNm:[0,0,0],source:src}]},snapshot=structuredClone(input);
 const r=await solveMultiSurfaceUnilateralRepresentedIncrement(input);
 assert.equal(r.preloadSHA256,await hashJSON(a.preload));assert.deepEqual(r.freeDofIndices,a.s.free);assert.deepEqual(r.blocked,review.blocked);
 assert.equal(r.completePrestressedTangent,false);assert.equal(r.secondOrderEquilibriumVerified,false);assert.equal(r.engineeringApproved,false);
 // Independent dense Gaussian elimination with partial pivoting and diagonal scaling.
 const T=a.K.map((row,i)=>Array.from(row,(x,j)=>x+review.representedGeometricStiffness[i][j])),b=r.reducedGeneralizedLoad,n=b.length;
 const d=T.map((row,i)=>Math.sqrt(row[i])),A=T.map((row,i)=>row.map((x,j)=>x/d[i]/d[j])),y=b.map((x,i)=>x/d[i]);
 for(let i=0;i<n;i++){let k=i;for(let j=i+1;j<n;j++)if(Math.abs(A[j][i])>Math.abs(A[k][i]))k=j;
  assert.ok(Math.abs(A[k][i])>1e-12);[A[i],A[k]]=[A[k],A[i]];[y[i],y[k]]=[y[k],y[i]];
  for(let j=i+1;j<n;j++){const f=A[j][i]/A[i][i];for(let l=i;l<n;l++)A[j][l]-=f*A[i][l];y[j]-=f*y[i];}
 }
 const x=Array(n).fill(0);for(let i=n-1;i>=0;i--){let v=y[i];for(let j=i+1;j<n;j++)v-=A[i][j]*x[j];x[i]=v/A[i][i];}
 const ref=x.map((v,i)=>v/d[i]),err=Math.hypot(...ref.map((v,i)=>v-r.reducedGeneralizedDisplacement[i]))/Math.max(Number.MIN_VALUE,Math.hypot(...ref));
 assert.ok(err<1e-7);assert.ok(r.maxRelativeResidual<=1e-8);
 const topIndex=a.s.fn.findIndex(v=>v.id===top.id),loadIndex=a.s.free.indexOf(6*topIndex);assert.ok(loadIndex>=0);assert.equal(b[loadIndex],100);assert.equal(b.filter(v=>v!==0).length,1);
 const twice=structuredClone(input);twice.nodalIncrements[0].forcesN[0]=200;const r2=await solveMultiSurfaceUnilateralRepresentedIncrement(twice);
 assert.ok(Math.hypot(...r2.reducedGeneralizedDisplacement.map((v,i)=>v-2*r.reducedGeneralizedDisplacement[i]))/Math.max(Number.MIN_VALUE,Math.hypot(...r2.reducedGeneralizedDisplacement))<1e-10);
 for(const mutate of [v=>v.expectedPreloadSHA256='0'.repeat(64),v=>delete v.staticPrestressInput.unilateralContactSource,v=>v.nodalIncrements[0].nodeId='not-a-node',v=>v.nodalIncrements.push(structuredClone(v.nodalIncrements[0])),v=>v.nodalIncrements[0].forcesN=[0,0,0],v=>{v.nodalIncrements[0].nodeId=m.frame.nodes.find(n=>n.restraints.every(Boolean)).id;}]){
  const bad=structuredClone(input);mutate(bad);await assert.rejects(()=>solveMultiSurfaceUnilateralRepresentedIncrement(bad));
 }
 assert.deepEqual(input,snapshot);console.log('REPRESENTED_TANGENT_INCREMENT',JSON.stringify({levels,freeDofs:n,independentRelativeError:err,maxRelativeResidual:r.maxRelativeResidual,blocked:r.blocked.length}));
});

for(const levels of [2,4])test('represented static tangent increment after revised contact preload '+levels+' levels',async()=>{
 const base=await contactModalFixture(levels,.0001),next=await contactModalFixture(levels,-.002),snapshot=structuredClone(base);
 const m=next.staticRequest.model;
 m.frame.sourceRevision=base.staticRequest.expectedSourceRevision+1;
 m.frame.sourceModelHash=await hashJSON({syntheticRevision:m.frame.sourceRevision,nodalLoads:m.frame.loadCases[0].nodalLoads});
 next.staticRequest.expectedSourceRevision=m.frame.sourceRevision;next.staticRequest.expectedSourceModelSHA256=m.frame.sourceModelHash;next.staticRequest.expectedModelSHA256=await hashJSON(m);
 const packet=p=>({format:'tensorarchitect-multi-surface-unilateral-static-prestress',schemaVersion:1,staticRequest:p.staticRequest,unilateralContactSource:p.unilateralContactSource});
 const q=packet(base),q2=packet(next),before=await assembleMultiSurfaceUnilateralStaticPrestressReview(q),after=await assembleMultiSurfaceUnilateralStaticPrestressReview(q2);
 const top=m.frame.nodes.find(n=>n.position[2]===levels*H),input={staticPrestressInput:q,expectedPreloadSHA256:before.preloadSHA256,incrementSource:src,nodalIncrements:[{nodeId:top.id,forcesN:[100,0,0],momentsNm:[0,0,0],source:src}]};
 const r=await solveMultiSurfaceUnilateralRepresentedIncrement(input);
 await assert.rejects(()=>solveMultiSurfaceUnilateralRepresentedIncrement({...input,staticPrestressInput:q2}),/Stale or changed static prestress preload/);
 const r2=await solveMultiSurfaceUnilateralRepresentedIncrement({...input,staticPrestressInput:q2,expectedPreloadSHA256:after.preloadSHA256});
 assert.equal(r2.sourceRevision,m.frame.sourceRevision);assert.equal(r2.modelSHA256,next.staticRequest.expectedModelSHA256);assert.notEqual(r2.preloadSHA256,r.preloadSHA256);
 assert.deepEqual(r2.freeDofIndices,r.freeDofIndices);assert.deepEqual(r2.blocked,r.blocked);assert.deepEqual(r2.incrementLoads,r.incrementLoads);
 assert.equal(r.contactTangent.contacts.filter(c=>c.contactStatus==='partial-contact').length,2);
 assert.ok(r2.contactTangent.contacts.every(c=>Math.abs(c.contactAreaM2-1)<1e-10));
 const delta=Math.hypot(...r2.reducedGeneralizedDisplacement.map((x,i)=>x-r.reducedGeneralizedDisplacement[i]));assert.ok(delta>1e-12);
 const relativeClosure=[];
 for(const [p,w] of [[base,r],[next,r2]]){
  const a=await assembleMultiSurfaceUnilateralTangentModalSystem(p);assert.equal(w.preloadSHA256,await hashJSON(a.preload));
  const force=a.preload.frameNodes.reduce((s,n)=>s+n.assembledLoad[2]+n.reaction[2],0),scale=a.preload.frameNodes.reduce((s,n)=>s+Math.abs(n.assembledLoad[2])+Math.abs(n.reaction[2]),0);
  const closure=Math.abs(force)/Math.max(Number.MIN_VALUE,scale);assert.ok(closure<=1e-8);relativeClosure.push(closure);
  assert.ok(w.maxRelativeResidual<=1e-8);assert.equal(w.secondOrderEquilibriumVerified,false);assert.equal(w.engineeringApproved,false);
 }
 assert.deepEqual(base,snapshot);
 console.log('REPRESENTED_CONTACT_REVISION',JSON.stringify({levels,freeDofs:r.freeDofIndices.length,contactAreaBeforeM2:r.contactTangent.contacts.map(c=>c.contactAreaM2),contactAreaAfterM2:r2.contactTangent.contacts.map(c=>c.contactAreaM2),incrementResponseDeltaNorm:delta,relativeClosure,maxRelativeResidual:Math.max(r.maxRelativeResidual,r2.maxRelativeResidual)}));
});
