import test from 'node:test';
import assert from 'node:assert/strict';
import './wall-plate-frame-modal.test.mjs';
import './whole-building-capacity.test.mjs';
import {checkFourFloorDelivery,checkCageDelivery} from '../project-delivery/whole-building.test.mjs';
import './wall-opening-membrane.test.mjs';
import {assembleRectangularWallMembrane} from '../../dist/core/structural/rectangular-wall-membrane.js';
import {solveWallPlateFrameCoupling} from '../../dist/core/structural/plate-frame-coupling.js';
import {solvePlaneStressCST} from '../../dist/core/structural-plane-stress.js';
const src='Public synthetic numerical test, not a project condition',E=30e9,A=.1,H=3,P=1000;
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t*Math.max(1e-12,Math.abs(b)),a+' != '+b);
const error=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])))/Math.max(1e-12,...b.map(Math.abs));
const balance=r=>assert.ok(Math.max(r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual,r.execution.maxFreeBackwardError)<1e-8);
function wall(nx=1,ny=1,axis='+X',originM=[0,0,0],lengthM=2,heightM=H,nu=0){
 const nodes=[];for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++)nodes.push({id:'W'+i+':'+j,fixed:[j===0,j===0],force:[0,0],supportSource:src,loadSource:src});
 return {format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM,lengthM,heightM,subdivisionsU:nx,subdivisionsV:ny,EPa:E,nu,thicknessM:.1,sources:{geometry:src,material:src,mesh:src},nodes};
}
function fixture(axis='+X',direction=1){
 const xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[];
 xy.forEach(([x,y],i)=>{nodes.push({id:'B'+i,position:[x,y,0],restraints:Array(6).fill(true)},{id:'T'+i,position:[x,y,H],restraints:Array(6).fill(false)});members.push({id:'C'+i,from:'B'+i,to:'T'+i,materialId:'M',sectionId:'S',localY:[1,0,0]})});
 const other=axis==='+X'?1:3;
 return {format:'tensorarchitect-wall-plate-frame-coupling',schemaVersion:1,elevationM:H,elevationSource:src,frame:{id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'L',source:src,nodalLoads:[0,other].map(i=>({nodeId:'T'+i,forces:[0,0,-direction*P],moments:[0,0,0]}))}]},plate:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:direction*P,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({plateNodeId:'P'+i,frameNodeId:'T'+i,source:src})),wall:wall(1,1,axis),wallConnections:[['W0:0','B0'],['W1:0','B'+other],['W0:1','T0'],['W1:1','T'+other]].map(([wallNodeId,frameNodeId])=>({wallNodeId,frameNodeId,source:src}))};
}
test('CST wall rigid translations and rotation have null stiffness',()=>{
 const a=assembleRectangularWallMembrane(wall(3,4,'+Y',[1,2,0],2,3,.25)),modes=[a.nodes.flatMap(()=>[1,0]),a.nodes.flatMap(()=>[0,1]),a.nodes.flatMap(n=>[-n.xy[1],n.xy[0]])];
 for(const v of modes){const residual=Math.max(...a.K.map(row=>Math.abs(row.reduce((s,k,j)=>s+k*v[j],0))))/(Math.max(...a.K.map(row=>row.reduce((s,k)=>s+Math.abs(k),0)))*Math.max(...v.map(Math.abs)));assert.ok(residual<1e-10);console.log('wall rigid',residual);}
});
test('three-way load transfer: independent uniform axial patch for both axes and signs',()=>{
 for(const axis of ['+X','+Y'])for(const direction of [1,-1]){
  const r=solveWallPlateFrameCoupling(fixture(axis,direction)),w=direction*P*H/(E*A),stress=-direction*P/A;
  for(const p of r.plateNodes)near(p.globalUzM,-w);
  for(const m of r.frameMembers){near(m.localEndForces[0],direction*P);near(m.localEndForces[6],-direction*P);}
  for(const el of r.wallElements){near(el.stress[1],stress);assert.ok(Math.abs(el.stress[0])<1e-7);assert.ok(Math.abs(el.stress[2])<1e-7);}
  const expectedBase=[0,axis==='+X'?1:3];for(const n of r.frameNodes.filter(v=>v.id.startsWith('B')))near(n.reaction[2],direction*P*(expectedBase.includes(Number(n.id.slice(1)))?2:1));
  near(r.execution.wallEnergyJ,P*Math.abs(w));near(r.execution.frameEnergyJ,2*P*Math.abs(w));balance(r);
  for(const link of r.wallConnections.filter(v=>v.frameNodeId.startsWith('T')))for(let i=0;i<2;i++)assert.ok(Math.abs(link.wallResidualN[i]+link.frameResidualN[i]+link.plateResidualN[i])<1e-5);
  for(const v of r.wallNodes)assert.equal(v.globalDisplacementM[axis==='+X'?1:0],null);
  for(const link of r.wallConnections.filter(v=>v.frameNodeId.startsWith('B'))){const f=r.frameNodes.find(v=>v.id===link.frameNodeId);for(let i=0;i<2;i++)assert.ok(Math.abs(link.wallResidualN[i]+link.frameResidualN[i]+link.plateResidualN[i]-f.reaction[i===0?(axis==='+X'?0:1):2])<1e-5);}
  assert.equal(r.wallParameters.EPa,E);assert.equal(r.engineeringApproved,false);console.log('axial patch',axis,direction,r.plateNodes.map(v=>v.globalUzM),r.wallElements.map(e=>e.stress),r.execution);
 }
});
test('asymmetric plate loading transfers through wall and all shared free DOFs balance',()=>{
 const p=fixture();p.frame.loadCases[0].nodalLoads=[{nodeId:'T0',forces:[100,0,-P],moments:[0,100,0]}];
 const r=solveWallPlateFrameCoupling(p);balance(r);assert.ok(r.execution.wallEnergyJ>0);assert.ok(r.execution.plateEnergyJ>0);
 for(const link of r.wallConnections.filter(v=>v.frameNodeId.startsWith('T')))for(let i=0;i<2;i++)assert.ok(Math.abs(link.wallResidualN[i]+link.frameResidualN[i]+link.plateResidualN[i])<1e-5);
 for(const link of r.connections)for(let i=0;i<3;i++)assert.ok(Math.abs(link.plateResidualInGlobalDofs[i]+link.frameResidualInGlobalDofs[i]+link.wallResidualInGlobalDofs[i])<1e-5);
 console.log('asymmetric',r.execution);
});
function cantilever(n){
 const p=fixture();p.plate.elements[0].pressurePa=0;p.frame.loadCases[0].nodalLoads=[];
 p.wall=wall(n,n,'+X',[-1,0,0],1,2,.25);p.wallConnections=[{wallNodeId:'W'+n+':0',frameNodeId:'B0',source:src}];
 for(let i=0;i<=n;i++)p.wall.nodes[n*(n+1)+i].force=[P/n*(i===0||i===n?.5:1),0];
 return p;
}
test('standalone CST cross-check and three-level wall cantilever convergence',()=>{
 const fine=solvePlaneStressCST(assembleRectangularWallMembrane(cantilever(9).wall).referenceModel);
 const tip=r=>r.nodes.filter(v=>v.xy[1]===2).reduce((sum,v)=>sum+v.displacement[0],0)/r.nodes.filter(v=>v.xy[1]===2).length;
 assert.ok(fine.checks.passed);const target=tip(fine);let previous=Infinity;
 for(const n of [2,4,6]){
  const p=cantilever(n),a=assembleRectangularWallMembrane(p.wall),old=solvePlaneStressCST(a.referenceModel),r=solveWallPlateFrameCoupling(p),m=r.frameNodes.find(v=>v.id==='B0');balance(r);
  assert.ok(old.checks.passed);const d=error(r.wallNodes.flatMap(v=>v.localDisplacementM),old.nodes.flatMap(v=>v.displacement)),s=error(r.wallElements.flatMap(v=>v.stress),old.elements.flatMap(v=>v.stress));
  const reaction=r.wallNodes.flatMap(v=>v.id==='W'+n+':0'?[m.reaction[0],m.reaction[2]]:v.localReactionN),re=error(reaction,old.nodes.flatMap(v=>v.reaction.map(x=>x??0)));
  assert.ok(Math.max(d,s,re)<1e-8);const e=Math.abs(tip(old)-target)/Math.abs(target);assert.ok(e<previous);previous=e;console.log('wall mesh',n,{d,s,re,tip:tip(old),reference:target,relativeToFine:e});
 }
});
test('wall coupling rejects unsupported geometry, missing conditions, unconnected nodes and inconsistent support',()=>{
 for(const change of [p=>p.wall.axis='diagonal',p=>p.wall.originM[0]+=.01,p=>p.wall.nodes.pop(),p=>p.wall.nodes[0].supportSource='',p=>p.wallConnections.pop(),p=>p.wallConnections.push({...p.wallConnections[0]}),p=>p.wall.nodes[0].fixed=[false,true],p=>p.wall.subdivisionsV=31,p=>p.wall.sources.material='',p=>p.wall.nodes[0].force=[0,0,1]]){
  const p=fixture();change(p);assert.throws(()=>solveWallPlateFrameCoupling(p));
 }
});

import './coupled-frame-stability.test.mjs';

import './coupled-prestress-response.test.mjs';

import {solveMultiSurfaceFrame} from '../../dist/core/structural/multi-surface-frame.js';
import {hashJSON,canonicalJSON} from '../../dist/core/production-data.js';
function multiFixture(){
 const p=fixture(),q=structuredClone(p),f=p.frame,sha='a'.repeat(64);
 f.sourceModelHash=sha;f.sourceRevision=3;f.nodes.push(...q.frame.nodes.filter(n=>n.id.startsWith('T')).map(n=>({...n,id:n.id.replace('T','R'),position:[n.position[0],n.position[1],2*H]})));
 f.members.push(...q.frame.members.map(m=>({...m,id:m.id+'R',from:m.from.replace('B','T'),to:m.to.replace('T','R')})));
 f.loadCases[0].nodalLoads.push(...q.frame.loadCases[0].nodalLoads.map(l=>({...l,nodeId:l.nodeId.replace('T','R')})));
 for(const level of ['T','R'])for(let i=0;i<4;i++)f.members.push({id:'BEAM'+level+i,from:level+i,to:level+((i+1)%4),materialId:'M',sectionId:'S',localY:[0,0,1]});
 f.members.forEach(m=>{m.objectId='OBJ'+m.id;});
 const plates=[p,q].map((v,i)=>({id:'P'+i,objectId:'SLAB'+i,model:v.plate,elevationM:(i+1)*H,elevationSource:src,connections:v.connections.map(l=>({surfaceNodeId:l.plateNodeId,frameNodeId:i?l.frameNodeId.replace('T','R'):l.frameNodeId,source:src}))}));
 q.wall.originM[2]=H;q.wall.nodes.forEach(n=>{n.fixed=[false,false];});
 const walls=[p,q].map((v,i)=>({id:'W'+i,objectId:'WALL'+i,model:v.wall,connections:v.wallConnections.map(l=>({surfaceNodeId:l.wallNodeId,frameNodeId:i?l.frameNodeId.replace('T','R').replace('B','T'):l.frameNodeId,source:src}))}));
 const footings=f.nodes.filter(n=>n.id.startsWith('B')).map((n,i)=>({id:'F'+i,objectId:'BASE'+i,nodeId:n.id,centerM:n.position.slice(),lengthM:1,widthM:1,subgradeModulusNPerM3:i<2?40e6:20e6,source:src}));
 return {format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model:{frame:f,plates,walls,footings},expectedSourceModelSHA256:sha,expectedSourceRevision:3,expectedModelSHA256:''};
}
const multiRun=async p=>{p.expectedModelSHA256=await hashJSON(p.model);return solveMultiSurfaceFrame(p);};
test('multi-surface two-storey frame/wall/plate with soil: independent axial series patch',async()=>{
 const p=multiFixture(),r=await multiRun(p);const expected=[-.0001,-.000102,-.000103];let err=0;
 for(const n of r.frameNodes){const j='BTR'.indexOf(n.id[0]),z=n.displacement[2];err=Math.max(err,Math.abs(z-expected[j]));near(z,expected[j],1e-8);}
 for(const foot of r.footings)near(foot.centerReaction[0],Number(foot.nodeId.slice(1))<2?4000:2000,1e-8);
 for(const w of r.surfaces.filter(x=>x.type==='wall'))for(const e of w.elements)near(e.stress[1],w.id==='W0'?-20000:-10000,1e-8);
 for(const m of r.frameMembers)if(m.id.startsWith('C'))near(m.localEndForces[0],m.id.endsWith('R')?1000:2000,1e-8);else assert.ok(Math.max(...m.localEndForces.map(Math.abs))<1e-6);
 assert.ok(Math.max(r.execution.freeBackwardError,r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual)<=1e-8);assert.equal(r.engineeringApproved,false);
 console.log('Multi surface patch',r.scope,r.execution,'max analytical absolute displacement error',err);
 if(process.env.TA_MULTI_SURFACE_CAPTURE==='1')console.log('MULTI_SURFACE_RESULT '+JSON.stringify({input:p,result:r,maxAnalyticErrorM:err}));
});
test('multi-surface candidate rejects stale model, missing ties, duplicate surfaces and invalid support',async()=>{
 const p=multiFixture();await assert.rejects(()=>solveMultiSurfaceFrame(p),/binding/);
 for(const mutate of [q=>q.model.plates[1].connections.pop(),q=>q.model.walls[1].model.originM[2]+=.001,q=>q.model.plates[1].objectId=q.model.plates[0].objectId,q=>q.model.plates.push({...structuredClone(q.model.plates[0]),id:'P2',objectId:'S2'}),q=>q.model.footings[0].nodeId='T0',q=>q.model.footings[0].subgradeModulusNPerM3=0,q=>q.expectedSourceRevision++,q=>q.model.frame.members[0].objectId=null,q=>{q.model.frame.loadCases[0].nodalLoads=[];q.model.plates.forEach(p=>p.model.elements.forEach(e=>e.pressurePa=-1000));}]){const q=multiFixture();mutate(q);await assert.rejects(()=>multiRun(q));}
});
test('multi-surface upper-level pressure changes lower-level reactions and invalidates prior digest',async()=>{
 const p=multiFixture(),old=await multiRun(p);p.model.plates[1].model.elements[0].pressurePa+=500;
 await assert.rejects(()=>solveMultiSurfaceFrame(p),/binding/);const r=await multiRun(p);
 near(r.footings.reduce((s,f)=>s+f.centerReaction[0],0),14000,1e-8);assert.notEqual(r.modelSHA256,old.modelSHA256);
 assert.ok(r.frameMembers.filter(m=>m.id.startsWith('C')&&!m.id.endsWith('R')).some(m=>Math.abs(m.localEndForces[0]-old.frameMembers.find(x=>x.id===m.id).localEndForces[0])>100));
 assert.ok(Math.max(r.execution.freeBackwardError,r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual)<=1e-8);
 console.log('Upper-level load delta',r.footings.map(f=>f.centerReaction[0]),r.execution);
 if(process.env.TA_MULTI_SURFACE_CAPTURE==='1')console.log('MULTI_SURFACE_DELTA '+JSON.stringify({input:p,result:r}));
});

import {solveMultiSurfaceLoadCombinations} from '../../dist/core/structural/multi-surface-load-combinations.js';
async function combinationFixture(){
 const a=multiFixture();a.expectedModelSHA256=await hashJSON(a.model);
 const b=structuredClone(a);b.model.plates[1].model.elements[0].pressurePa+=500;b.expectedModelSHA256=await hashJSON(b.model);
 return {format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'A',source:'public synthetic 12 kN',request:a},{id:'B',source:'public synthetic 14 kN',request:b}],combinations:[{id:'A-only',source:'synthetic identity',factors:[{caseId:'A',factor:1},{caseId:'B',factor:0}]},{id:'Blend',source:'synthetic interpolation',factors:[{caseId:'A',factor:.5},{caseId:'B',factor:.5}]},{id:'B-only',source:'synthetic identity',factors:[{caseId:'A',factor:0},{caseId:'B',factor:1}]},{id:'Scale',source:'synthetic proportional load',factors:[{caseId:'A',factor:1.5},{caseId:'B',factor:0}]}]};
}
test('multi-surface explicit combinations are freshly solved and control values retain case identity',async()=>{
 const p=await combinationFixture(),r=await solveMultiSurfaceLoadCombinations(p),expected=[12000,13000,14000,18000];
 assert.equal(r.sourceRevision,3);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 assert.equal(r.inputSHA256,await hashJSON(p));assert.equal(r.results.length,4);
 for(let i=0;i<r.results.length;i++){
  const {request,result}=r.results[i];near(result.footings.reduce((s,f)=>s+f.centerReaction[0],0),expected[i],1e-8);
  assert.equal(result.modelSHA256,await hashJSON(request.model));assert.equal(result.sourceRevision,3);
  assert.ok(Math.max(result.execution.freeBackwardError,result.execution.forceResidual,result.execution.momentResidual,result.execution.energyResidual)<=1e-8);
 }
 for(let i=0;i<r.results[0].result.frameNodes.length;i++)for(let j=0;j<6;j++){
  const [a,b,c,d]=r.results.map(x=>x.result.frameNodes[i].displacement[j]);
  assert.ok(Math.abs(b-.5*(a+c))<1e-9);assert.ok(Math.abs(d-1.5*a)<1e-9);
 }
 for(const [id,minimum,maximum] of [['C0',2000,3000],['C0R',1000,1500]]){
  const x=r.frameMemberControls.find(m=>m.id===id).localEndForces[0];assert.equal(x.min.caseId,'A-only');assert.equal(x.max.caseId,'Scale');near(x.min.value,minimum,1e-8);near(x.max.value,maximum,1e-8);
 }
 if(process.env.TA_MULTI_SURFACE_COMBO_CAPTURE==='1')console.log('MULTI_SURFACE_COMBINATION_RESULT '+JSON.stringify({input:p,result:r}));
});
test('multi-surface combinations reject stale, incomplete, duplicate, uplift and inconsistent models',async()=>{
 for(const mutate of [p=>p.cases[0].request.model.plates[0].model.elements[0].pressurePa++,p=>p.combinations[0].factors.pop(),p=>p.combinations[0].factors[1].caseId='A',p=>p.combinations[0].factors[1].caseId='C',p=>p.combinations[0].factors[0].factor=0,p=>p.combinations[0].factors[0].factor=-1,async p=>{p.cases[1].request.model.plates[0].model.thicknessM*=2;p.cases[1].request.expectedModelSHA256=await hashJSON(p.cases[1].request.model);},p=>p.cases[1].request.expectedSourceRevision++,async p=>{const q=p.cases[1].request;q.model.frame.loadCases[0].nodalLoads.push(structuredClone(q.model.frame.loadCases[0].nodalLoads[0]));q.expectedModelSHA256=await hashJSON(q.model);}]){
  const p=await combinationFixture();await mutate(p);await assert.rejects(()=>solveMultiSurfaceLoadCombinations(p));
 }
});

import {solveMultiSurfaceModal} from '../../dist/core/structural/multi-surface-modal.js';
test('two-storey coupled modal: explicit mass, normalized modes and mass scaling',async()=>{
 const p=multiFixture();p.model.frame.materials[0].density=2500;p.expectedModelSHA256=await hashJSON(p.model);
 const q={format:'tensorarchitect-multi-surface-modal',schemaVersion:1,staticRequest:p,surfaceMass:[...p.model.plates,...p.model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:'public synthetic density'})),modeCount:12};
 const r=await solveMultiSurfaceModal(q);assert.equal(r.inputSHA256,await hashJSON(q));assert.equal(r.modelSHA256,p.expectedModelSHA256);assert.equal(r.engineeringApproved,false);assert.deepEqual(r.mass.representedKg,[13000,10000,15000]);assert.ok(r.execution.maxRelativeResidual<=1e-7);assert.ok(r.execution.maxMassOrthogonalityError<=1e-8);assert.ok(r.execution.massClosureRelativeError<=1e-10);
 const expected=[3.8389506008599446,3.88506965856418,14.03410548128903,14.089718776030102,23.36163898713394,42.513084913374286,59.067384829402535,59.55195494570921,70.75762104267046,88.24510777307492,113.3421664420081,113.60443432485359];r.modes.forEach((m,i)=>near(m.frequencyHz,expected[i],1e-7));
 const d=structuredClone(q);d.staticRequest.model.frame.materials[0].density*=2;d.staticRequest.expectedModelSHA256=await hashJSON(d.staticRequest.model);d.surfaceMass.forEach(v=>v.densityKgPerM3*=2);const s=await solveMultiSurfaceModal(d);s.modes.forEach((m,i)=>near(m.frequencyHz,r.modes[i].frequencyHz/Math.sqrt(2),1e-7));
 const missing=structuredClone(q);missing.surfaceMass.pop();await assert.rejects(()=>solveMultiSurfaceModal(missing));
 const stale=structuredClone(q);stale.staticRequest.model.plates[0].model.thicknessM*=2;await assert.rejects(()=>solveMultiSurfaceModal(stale));
});

import {replayRcMultiSurfaceFrame,rcMultiSurfaceActionsCSV} from '../../dist/core/structural-detailing/rc-multi-surface-frame-replay.js';
async function rcMultiFixture(){
 const q=await combinationFixture();
 for(const c of q.cases){const p=c.request,s=p.model.frame.sections[0];s.A=.1;s.Iy=.4*.25**3/12;s.Iz=.25*.4**3/12;
  if(c.id==='B')p.model.frame.loadCases[0].nodalLoads.find(l=>l.nodeId==='R0').forces=[100,80,-1000];
  p.expectedModelSHA256=await hashJSON(p.model);
 }
 const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:src}))};
 const combination=await solveMultiSurfaceLoadCombinations(q),members=q.cases[0].request.model.frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
 return {format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:q,expectedCombinationInputSHA256:await hashJSON(q),expectedCombinationResultSHA256:await hashJSON(combination),members};
}
// Independent composite midpoint integration, not the section engine's polygon clipping/triangle rule.
function rcIndependent(section,strain,n=96){
 const v=[0,0,0],e=(x,y)=>strain.center+strain.gradientXPerMm*x+strain.gradientYPerMm*y;
 const concrete=t=>t<=0?0:t>=section.concrete.peakStrain?section.concrete.strengthMPa:section.concrete.strengthMPa*(2*t/section.concrete.peakStrain-(t/section.concrete.peakStrain)**2);
 const steel=t=>Math.max(-section.steel.yieldMPa,Math.min(section.steel.yieldMPa,t*section.steel.modulusMPa));
 const add=(cx,cy,b,h,stress,k)=>{const dx=b/k,dy=h/k;for(let i=0;i<k;i++)for(let j=0;j<k;j++){const x=cx-b/2+(i+.5)*dx,y=cy-h/2+(j+.5)*dy,F=stress(e(x,y))*dx*dy;v[0]+=F;v[1]+=F*y;v[2]+=F*x;}};
 add(0,0,section.widthMm,section.depthMm,concrete,n);
 for(const p of section.patches)add(p.xMm,p.yMm,p.widthMm,p.depthMm,t=>steel(t)-concrete(t),16);
 return [v[0]/1000,v[1]/1e6,v[2]/1e6];
}
test('multi-storey coupled RC: all simultaneous end vectors, rectangular mapping, independent sectional integration',async()=>{
 const p=await rcMultiFixture(),r=await replayRcMultiSurfaceFrame(p);assert.equal(r.engineeringApproved,false);assert.equal(r.fullLengthVerified,false);assert.equal(r.omittedMemberIds.length,0);assert.equal(r.members.length,16);assert.equal(r.unproven.length,0);
 let maxResidual=0,maxIndependent=0,nonzeroBiaxial=0;
 for(const m of r.members){assert.equal(m.actions.length,8);for(const a of m.actions){const w=a.sectionalCheck.witness;assert.ok(w);const demand=[a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm],ind=rcIndependent(p.members.find(v=>v.memberId===m.memberId).section,w.strain);
  maxResidual=Math.max(maxResidual,a.sectionalCheck.maxScaledResidual);maxIndependent=Math.max(maxIndependent,...ind.map((v,i)=>Math.abs(v-demand[i])/Math.max(1,Math.abs(demand[i]))));
  if(Math.abs(demand[1])>1e-4&&Math.abs(demand[2])>1e-4)nonzeroBiaxial++;
  near(a.demand.axialKN,-a.frameActionsSI.N/1000,1e-8);near(a.demand.momentXKNm,-a.frameActionsSI.My/1000,1e-8);near(a.demand.momentYKNm,a.frameActionsSI.Mz/1000,1e-8);
 }}
 assert.ok(maxResidual<=1e-8);assert.ok(maxIndependent<.002);assert.ok(nonzeroBiaxial>0);assert.equal(rcMultiSurfaceActionsCSV(r).split('\r\n').length,130);
 console.log('multi-surface RC witnesses',{maxResidual,maxIndependent,nonzeroBiaxial});
});
test('multi-surface RC rejects stale input/result, wrong object/section/material, geometry and axes',async()=>{
 const p=await rcMultiFixture();for(const mutate of [q=>q.expectedCombinationInputSHA256='0'.repeat(64),q=>q.expectedCombinationResultSHA256='0'.repeat(64),q=>q.members[0].objectId='other',q=>q.members[0].sectionId='other',q=>q.members[0].materialId='other',q=>q.members[0].section.widthMm+=1,q=>q.members[0].sectionAxes.y='-y',q=>q.members.push(q.members[0]),q=>q.members=[]]){const q=structuredClone(p);mutate(q);await assert.rejects(()=>replayRcMultiSurfaceFrame(q));}
});

import {selectRcMultiSurfaceHoops,rcMultiSurfaceHoopCSV} from '../../dist/core/structural-detailing/rc-multi-surface-hoop-candidate.js';
test('coupled RC hoop candidate replays simultaneous actions, conditional local geometry and station schedule',async()=>{
 const p=await rcMultiFixture(),r=await replayRcMultiSurfaceFrame(p),q={format:'tensorarchitect-rc-multi-surface-hoop-candidate',schemaVersion:1,replayRequest:p,expectedReplaySHA256:await hashJSON(r),members:r.members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,geometry:{diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:32,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:200,source:src},truss:{leverArmXmm:180,leverArmYmm:320,cotTheta:1,source:src},stations:{endCoverUm:20000,minimumClearGapUm:20000,firstCenterUm:30000,lastCenterUm:Math.round(m.lengthM*1e6)-30000,source:src},candidates:[100,200,300].map(x=>({id:'P'+x,maximumPitchUm:x*1000,source:src}))}))};
 const h=await selectRcMultiSurfaceHoops(q);assert.equal(h.status,'conditional-nominal-candidates');assert.equal(h.engineeringApproved,false);assert.equal(h.readyForConstruction,false);assert.equal(h.members.length,16);
 let count=0;for(const m of h.members){assert.equal(m.screened.cases.length,8);const g=m.ring,w=g.outerWidthMm-g.diameterMm,v=g.outerHeightMm-g.diameterMm,rad=g.innerRadiusMm+g.diameterMm/2,A=w*v-(4-Math.PI)*rad*rad,L=2*(w+v)-8*rad+2*Math.PI*rad;near(g.nominalMassKg,L*Math.PI*(g.diameterMm/2)**2*g.densityKgM3/1e9,1e-8);
 for(const c of m.screened.cases){const tr=m.screened.model,govern=(Math.max(Math.abs(c.VxN)/(2*tr.leverArmXmm),Math.abs(c.VyN)/(2*tr.leverArmYmm))+Math.abs(c.torqueNmm)/(2*A))/tr.cotTheta;assert.ok(Math.abs(govern-c.governingDemandNPerMm)<1e-10);}
 const t=m.screened.trials.find(t=>t.id===m.screened.selectedCandidateId);assert.equal(m.rings.length,t.layout.count);assert.equal(t.effectivePitchUm,Math.max(2*m.rings[0].stationUm,2*(m.screened.stations.lengthUm-m.rings.at(-1).stationUm),...m.rings.slice(1).map((v,i)=>v.stationUm-m.rings[i].stationUm)));count+=m.rings.length;
 }assert.equal(rcMultiSurfaceHoopCSV(h).split('\r\n').length,count+2);
 for(const mutate of [x=>x.expectedReplaySHA256='0'.repeat(64),x=>x.members.pop(),x=>x.members[0].sectionSHA256='0'.repeat(64),x=>x.members[0].truss.leverArmXmm=999]){const x=structuredClone(q);mutate(x);await assert.rejects(()=>selectRcMultiSurfaceHoops(x));}
 const weak=structuredClone(q);weak.members.forEach(m=>m.steel.effectiveStressMPa=.000001);const bad=await selectRcMultiSurfaceHoops(weak);assert.equal(bad.status,'blocked-members-present');assert.ok(bad.members.some(m=>m.status==='blocked'&&m.rings.length===0));
});

import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {runBimBoundMultiSurfacePlates,bimBoundMultiSurfacePlateCSV} from '../../dist/core/structural/bim-multi-surface-plates.js';
async function boundPlateFixture(){
 const staticRequest=multiFixture(),p=createBimDemoProject({id:'SYNTHETIC-COUPLED-PLATES'}),m=staticRequest.model;
 const b=p.buildings[0],dx=b.x=10,dy=b.y=20;
 for(const n of m.frame.nodes){n.position[0]+=dx;n.position[1]+=dy;}
 for(const f of m.footings){f.centerM[0]+=dx;f.centerM[1]+=dy;}
 for(const w of m.walls){w.model.originM[0]+=dx;w.model.originM[1]+=dy;}
 for(const n of m.plates[0].model.nodes){n.xM+=dx;n.yM+=dy;}
 const upper=m.plates[1],g=upper.model,xy=[0,.5,1.5,2];
 g.nodes=xy.flatMap((y,j)=>xy.map((x,i)=>({id:`N${i}:${j}`,xM:x+dx,yM:y+dy,fixed:[false,false,false],supportSource:src})));
 g.elements=[];for(let j=0;j<3;j++)for(let i=0;i<3;i++)if(i!==1||j!==1)g.elements.push({id:`E${i}:${j}`,nodeIds:[`N${i}:${j}`,`N${i+1}:${j}`,`N${i+1}:${j+1}`,`N${i}:${j+1}`],pressurePa:1000,source:src});
 upper.connections=['N0:0','N3:0','N3:3','N0:3'].map((surfaceNodeId,i)=>({surfaceNodeId,frameNodeId:'R'+i,source:src}));
 const template=p.bim.elements.find(o=>o.category==='foundation');
 for(let i=0;i<2;i++){
  const plate=m.plates[i],l=p.levels[i];
  p.bim.elements.push({...structuredClone(template),id:plate.objectId,name:'Synthetic structural slab '+i,category:'slab',typeId:'TYPE-SLAB',levelId:l.id,geometry:{kind:'extrusion',profile:[[0,0],[2,0],[2,2],[0,2]],holes:i?[[[.5,.5],[.5,1.5],[1.5,1.5],[1.5,.5]]]:[],height:.1,z:plate.elevationM-l.elevation-.05}});
 }
 const project=normalizeBuildingProject(p),q={project,staticRequest,plateSources:m.plates.map(v=>({plateId:v.id,source:src}))};
 await rebindPlateFixture(q);return q;
}
async function rebindPlateFixture(q){const p=q.staticRequest;p.expectedSourceRevision=p.model.frame.sourceRevision=q.project.revision;p.expectedSourceModelSHA256=p.model.frame.sourceModelHash=await hashJSON(normalizeBuildingProject(q.project));p.expectedModelSHA256=await hashJSON(p.model);}
test('current explicit BIM slabs and holed upper slab bind to one actual two-storey coupled solve',async()=>{
 const q=await boundPlateFixture(),before=structuredClone(q),r=await runBimBoundMultiSurfacePlates(q);assert.deepEqual(q,before);
 assert.equal(r.coverage.analysisPlates,2);assert.equal(r.coverage.matchedAnalysisPlates,2);assert.equal(r.coverage.explicitLiveBimSlabs,2);assert.deepEqual(r.coverage.unrepresentedSlabIds,[]);
 assert.deepEqual(r.bindings.map(b=>b.boundary.openingCount),[0,1]);assert.deepEqual(r.bindings.map(b=>b.areaM2),[4,3]);assert.equal(r.bindings[1].boundary.meshBoundaryEdgeCount,16);
 assert.deepEqual(r.bindings[1].frame.origin,[10,20,6]);assert.deepEqual(r.bindings[1].nodes[0].position,[10,20,6]);
 const f=r.result.footings.reduce((s,x)=>s+x.centerReaction[0],0);near(f,11000,1e-8);
 for(const b of r.bindings){const s=r.result.surfaces.find(x=>x.id===b.plateId);assert.deepEqual(s.nodes.map(n=>n.position),b.nodes.map(n=>n.position));near(s.nodes.reduce((a,n)=>a+n.localAppliedLoad[0],0),1000*b.areaM2,1e-8);}
 assert.equal(r.modelSHA256,q.staticRequest.expectedModelSHA256);assert.equal(r.inputSHA256,await hashJSON(q));assert.equal(r.engineeringApproved,false);assert.ok(bimBoundMultiSurfacePlateCSV(r).includes(r.modelSHA256));
 const receipt=bimBoundMultiSurfacePlateCSV(r);if(process.env.TA_BIM_BOUND_PLATE_CAPTURE==='1')console.log('BIM_BOUND_PLATE_RESULT '+JSON.stringify({input:q,result:r,csv:receipt}));
});
test('bound coupled plates reject wrong revision, source gap, derived slab, hole or elevation mismatch and missing ties',async()=>{
 for(const [mutate,rebind] of [[q=>q.project.name+=' stale',false],[q=>q.plateSources.pop(),false],[q=>q.staticRequest.model.plates[0].objectId='slab-L01',true],[q=>q.project.bim.elements.find(o=>o.id==='SLAB1').geometry.holes[0].forEach(v=>v[0]+=.1),true],[q=>q.staticRequest.model.plates[1].elevationM+=.01,true],[q=>q.staticRequest.model.plates[1].connections.pop(),true],[q=>q.staticRequest.model.plates[1].model.nodes.forEach(n=>n.xM+=.01),true],[q=>q.staticRequest.model.plates[1].model.thicknessM=.12,true]]){
  const q=await boundPlateFixture();mutate(q);if(rebind)await rebindPlateFixture(q);await assert.rejects(()=>runBimBoundMultiSurfacePlates(q));
 }
});

import {runBimBoundFrameFootings,bimBoundFrameFootingsCSV} from '../../dist/core/structural/bim-bound-frame-footings.js';
import {writeFileSync} from 'node:fs';
async function boundFrameFootingFixture(){
 const q=await boundPlateFixture(),p=q.project,m=q.staticRequest.model,b=p.buildings[0],l=p.levels[0];
 const template=p.bim.elements.find(o=>o.category==='foundation');
 p.bim.elements=p.bim.elements.filter(o=>!['beam','column','foundation'].includes(o.category));
 m.frame.materials.forEach(v=>v.density=2500); // explicit synthetic density; no gravity in this solve
 for(const v of m.frame.members){const a=m.frame.nodes.find(n=>n.id===v.from).position,z=m.frame.nodes.find(n=>n.id===v.to).position,category=Math.abs(a[2]-z[2])>1e-8?'column':'beam',level=p.levels[a[2]>=3?1:0],local=x=>[x[0]-b.x,x[1]-b.y,x[2]-level.elevation];
  p.bim.elements.push({...structuredClone(template),id:v.objectId,name:'Synthetic '+v.id,category,typeId:category==='column'?'TYPE-COLUMN':'TYPE-BEAM',levelId:level.id,geometry:{kind:'segment',start:local(a),end:local(z),section:'rectangle',width:.4,height:.25,wallThickness:0}});
 }
 for(const v of m.footings){const [x,y,z]=v.centerM;p.bim.elements.push({...structuredClone(template),id:v.objectId,name:'Synthetic '+v.id,category:'foundation',levelId:l.id,geometry:{kind:'box',x:x-b.x-v.lengthM/2,y:y-b.y-v.widthM/2,z:z-l.elevation-.5,width:v.lengthM,depth:v.widthM,height:.5,rotation:0}});}
 q.project=normalizeBuildingProject(p);q.footingSources=m.footings.map(v=>({footingId:v.id,referencePlane:'top',source:src}));await rebindPlateFixture(q);return q;
}
test('current BIM axes and rectangular footing plans bind together with holed slabs to the actual coupled solve',async()=>{
 const q=await boundFrameFootingFixture(),before=structuredClone(q),r=await runBimBoundFrameFootings(q);assert.deepEqual(q,before);
 assert.equal(r.memberBindings.length,16);assert.equal(r.footingBindings.length,4);assert.equal(r.plateBindings.length,2);assert.equal(r.coverage.wallAnalysisObjectsNotGeometryVerified.length,2);
 for(const v of r.memberBindings){assert.equal(v.axisDeviationM,0);assert.equal(v.objectSHA256.length,64);}
 for(const v of r.footingBindings){near(v.volumeM3,.5);assert.equal(v.topZM,0);assert.equal(v.bottomZM,-.5);assert.equal(v.soilContactPlaneVerified,false);}
 near(r.result.footings.reduce((a,v)=>a+v.centerReaction[0],0),11000,1e-8);assert.equal(r.modelSHA256,q.staticRequest.expectedModelSHA256);assert.equal(r.inputSHA256,await hashJSON(q));assert.equal(r.engineeringApproved,false);
 const table=bimBoundFrameFootingsCSV(r);assert.equal(table.split('\r\n').length,24);
 if(process.env.TA_FRAME_FOOTING_CAPTURE)writeFileSync(process.env.TA_FRAME_FOOTING_CAPTURE,JSON.stringify({input:q,result:r,csv:table}));
});
test('BIM frame/footing binding rejects stale, shifted axes, shifted/rotated/deep reference, missing or false sources',async()=>{
 const mutations=[[q=>q.project.name+=' stale',false],[q=>q.project.bim.elements.find(o=>o.id==='OBJC0').geometry.start[0]+=.01,true],[q=>q.project.bim.elements.find(o=>o.id==='BASE0').geometry.x+=.01,true],[q=>q.project.bim.elements.find(o=>o.id==='BASE0').geometry.rotation=15,true],[q=>q.project.bim.elements.find(o=>o.id==='BASE0').geometry.z-=.01,true],[q=>q.footingSources.pop(),false],[q=>q.footingSources[0].referencePlane='bottom',false],[q=>q.staticRequest.model.footings[0].lengthM+=.1,true]];
 for(const [mutate,rebind] of mutations){const q=await boundFrameFootingFixture();mutate(q);if(rebind)await rebindPlateFixture(q);await assert.rejects(()=>runBimBoundFrameFootings(q));}
});

import {runBimBoundMultiSurfaceWalls,bimBoundMultiSurfaceWallCSV} from '../../dist/core/structural/bim-bound-multi-surface-walls.js';
async function boundWallsFixture(){
 const q=await boundFrameFootingFixture(),p=q.project,m=q.staticRequest.model,l=p.levels[1];
 // Align the second synthetic authoring level while preserving all explicit solids' world positions.
 const shift=l.elevation-3;l.elevation=3;for(const e of p.bim.elements.filter(e=>e.levelId===l.id)){const g=e.geometry;if(g.kind==='segment'){g.start[2]+=shift;g.end[2]+=shift;}else if('z' in g)g.z+=shift;}
 p.bim.assignments=p.bim.assignments.filter(a=>!a.objectId.startsWith("stair-")); // synthetic level shift invalidates old derived stair references
 p.bim.authoring={schemaVersion:1,grids:[],nodes:[{id:'AW-A',name:'A',buildingId:p.buildings[0].id,x:0,y:0},{id:'AW-B',name:'B',buildingId:p.buildings[0].id,x:2,y:0}],walls:m.walls.map((w,i)=>({id:w.objectId,name:w.objectId,levelId:p.levels[i].id,startNodeId:'AW-A',endNodeId:'AW-B',thickness:.1,heightMode:'fixed',height:3,materialId:'MAT-CONCRETE',kind:'internal'})),openings:[{id:'AW-OPEN',name:'Synthetic window void',wallId:'WALL0',kind:'window',anchor:'start',offset:.5,width:1,height:1,sill:1}],rooms:[],slabs:[],constraints:[]};
 const w=m.walls[0],v=w.model,old=v.nodes;v.format='tensorarchitect-grid-opening-wall-membrane';v.subdivisionsU=4;v.subdivisionsV=3;v.openings=[{i0:1,i1:3,j0:1,j1:2,source:src}];
 v.nodes=[];for(let j=0;j<=3;j++)for(let i=0;i<=4;i++){if((i===0||i===4)&&(j===0||j===3)){const n=old.find(n=>n.id===`W${i/4}:${j/3}`);v.nodes.push({...n,id:`W${i}:${j}`});}else v.nodes.push({id:`W${i}:${j}`,fixed:[false,false],force:[0,0],supportSource:src,loadSource:src});}
 for(const c of w.connections){const [i,j]=c.surfaceNodeId.slice(1).split(':').map(Number);c.surfaceNodeId=`W${i*4}:${j*3}`;}
 q.project=normalizeBuildingProject(p);q.wallSources=m.walls.map(w=>({wallId:w.id,source:src}));await rebindPlateFixture(q);return q;
}
test('authored walls with hosted window bind exact membrane geometry in the coupled two-storey solve',async()=>{
 const q=await boundWallsFixture(),before=structuredClone(q),r=await runBimBoundMultiSurfaceWalls(q);assert.deepEqual(q,before);
 assert.deepEqual(r.wallBindings.map(b=>b.areaM2),[5,6]);assert.deepEqual(r.wallBindings.map(b=>b.openings.length),[1,0]);assert.equal(r.wallBindings[0].meshTriangles,20);assert.equal(r.coverage.walls,2);assert.deepEqual(r.coverage.wallAnalysisObjectsNotGeometryVerified,[]);assert.equal(r.engineeringApproved,false);
 assert.ok(r.wallBindings.flatMap(b=>b.interfaces).every(i=>!i.physicalConnectionVerified&&Math.abs(i.wallNodeToSlabUndersideM-.05)<1e-8));
 near(r.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),11000,1e-8);assert.equal(r.inputSHA256,await hashJSON(q));const table=bimBoundMultiSurfaceWallCSV(r);assert.equal(table.split('\r\n').length,4);
 if(process.env.TA_WALL_BIND_CAPTURE)writeFileSync(process.env.TA_WALL_BIND_CAPTURE,JSON.stringify({input:q,result:r,csv:table}));
});
test('authored wall binding rejects stale geometry, relocated/missing opening, shifted midplane, missing source and unsupported rotation',async()=>{
 const changes=[[q=>q.project.name+=' stale',false],[q=>q.project.bim.authoring.openings[0].offset+=.1,true],[q=>q.project.bim.authoring.openings=[],true],[q=>q.project.bim.authoring.walls[0].height-=.05,true],[q=>q.project.bim.authoring.walls[0].thickness+=.01,true],[q=>q.wallSources.pop(),false],[q=>q.project.bim.authoring.nodes[1].y=.1,true],[q=>q.staticRequest.model.walls[0].model.originM[1]+=.01,true]];
 for(const [change,rebind] of changes){const q=await boundWallsFixture();change(q);if(rebind)await rebindPlateFixture(q);await assert.rejects(()=>runBimBoundMultiSurfaceWalls(q));}
});

// Non-unit footing width exposed a missing width factor in the Rx soil tangent.
test('continuous three-storey shared-node plate opening and rectangular footing pressure integration',async()=>{
 const {fixture:continuous,admit}=await import('../../scripts/structural/continuous-coupled-fixture.mjs');
 const {assembleMultiSurfaceFrameSystem,solveMultiSurfaceFrame}=await import('../../dist/core/structural/multi-surface-frame.js');
 for(const caseId of ['G','GX']){
  const bundle=await continuous(caseId),q=(await admit(bundle)).model.blocks[0].request,a=await assembleMultiSurfaceFrameSystem(q),r=await solveMultiSurfaceFrame(q);
  assert.equal(a.nd,384);assert.equal(a.free.length,336);assert.equal(a.f.prepared.length,120);assert.equal(a.parts.length,5);assert.equal(a.feet.length,16);
  assert.equal(a.parts.filter(p=>p.type==='plate').reduce((n,p)=>n+p.a.elements.length,0),24);
  assert.ok(a.parts.every(p=>p.links.size===p.pos.length));
  for(const p of a.parts)for(const [i,j] of p.links){const axes=p.type==='plate'?[2,4,3]:[p.a.axis,2];assert.deepEqual(p.map.slice(i*p.dim,(i+1)*p.dim),axes.map(k=>6*j+k));}
  for(const f of a.feet){assert.equal(f.D[1],f.k*f.L*f.B**3/12);assert.equal(f.D[2],f.k*f.B*f.L**3/12);}
  near(r.footings.reduce((s,f)=>s+f.centerReaction[0],0),912000,1e-8);assert.ok(r.footings.every(f=>f.pressurePa.every(p=>p>0)));assert.equal(r.engineeringApproved,false);
  for(const mutate of [b=>b.request.model.blocks[0].request.model.frame.members.pop(),b=>b.request.model.blocks[0].request.model.plates[0].connections[0].frameNodeId='N0_0_2',b=>b.request.model.blocks[0].request.model.footings.pop(),b=>b.request.model.blocks[0].request.model.frame.materials[0].source='',b=>b.request.model.sourceRevision++,b=>b.manifest.projectionCandidates[0].connection=true]){
   const b=structuredClone(bundle);mutate(b);const inner=b.request.model.blocks[0].request;inner.expectedModelSHA256=await hashJSON(inner.model);b.request.expectedSHA256=await hashJSON(b.request.model);await assert.rejects(()=>admit(b));
  }
 }
});

// Reuse the existing actual public synthetic BIM fixture, not a second geometry model.
test('current BIM multi-surface production task delivers calculations, coverage and editable projections; stale or incomplete scope blocks',async()=>{
 const {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery,createProductionExample,listProductionTools}=await import('../../dist/core/design-production.js');
 const {multiSurfaceBimRefs,MULTI_SURFACE_BIM_TOOL}=await import('../../dist/core/project-tasks/multi-surface-bim-production.js');
 const {executeAgentTool}=await import('../../dist/core/agent-tool-catalog.js');
 const {createHash}=await import('node:crypto');
 const q=await boundWallsFixture(),w=createDesignProduction({project:q.project}),t=createProductionTask(MULTI_SURFACE_BIM_TOOL,{taskId:'bound-coupled',project:w.project});
 t.input={...q,project:null};t.objectIds=multiSurfaceBimRefs(q);w.tasks=[t];
 const when={createdAt:'2026-12-14T00:00:00Z'},report=await runDesignProduction(w,when),a=report.tasks[0];
 assert.equal(a.status,'calculated',JSON.stringify(a.error));assert.equal(a.association,'current-reference');assert.equal(a.result.results.objectIds.length,24);assert.equal(a.result.results.coverage.unrepresentedOrUnverifiedObjects.length,30);assert.equal(a.result.readyForConstruction,false);
 assert.equal(a.result.results.analysisResultSHA256,await hashJSON(a.result.results.result));
 near(a.result.results.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),11000,1e-8);
 assert.deepEqual((await executeAgentTool(MULTI_SURFACE_BIM_TOOL,q)).results,a.result.results);
 assert.equal(listProductionTools().filter(t=>t.id===MULTI_SURFACE_BIM_TOOL).length,1);assert.equal(createProductionExample().tasks.length,28);
 const d=await createProductionDelivery(w,when),files=new Map(d.files.map(f=>[f.name,f.content]));assert.equal(d.sheets.length,4);
 for(const f of d.manifest.files)assert.equal(createHash('sha256').update(files.get(f.name)).digest('hex'),f.sha256);
 assert.ok(files.has('tasks/bound-coupled/tables/multi-surface-member-ends.csv'));assert.ok(files.has('tasks/bound-coupled/calculation-book.html'));
 for(const change of [x=>x.tasks[0].objectIds.pop(),x=>x.tasks[0].bindings=[],x=>x.tasks[0].input.wallSources.pop(),x=>x.tasks[0].input.staticRequest.expectedSourceModelSHA256='0'.repeat(64)]){const bad=structuredClone(w);change(bad);const dep=structuredClone(bad.tasks[0]);dep.id='dependent';dep.dependsOn=['bound-coupled'];bad.tasks.push(dep);const rr=await runDesignProduction(bad,when);assert.equal(rr.tasks[0].status,'blocked');assert.equal(rr.tasks[0].result,null);assert.equal(rr.tasks[1].status,'blocked');}
 const revised=structuredClone(w);revised.project.revision++;assert.equal((await runDesignProduction(revised,when)).tasks[0].status,'stale');
 if(process.env.TA_BOUND_COUPLED_CAPTURE){const {mkdirSync,writeFileSync}=await import('node:fs'),{dirname,join}=await import('node:path');const out=process.env.TA_BOUND_COUPLED_CAPTURE;for(const [name,content] of files){const dest=join(out,name);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,content);}writeFileSync(join(out,'delivery.zip'),d.bytes);writeFileSync(join(out,'local-test-receipt.json'),JSON.stringify({scope:a.result.results.result.scope,files:d.files.length,sheets:d.sheets.length,execution:a.result.results.result.execution,objectCount:a.result.results.objectIds.length,omitted:a.result.results.coverage.unrepresentedOrUnverifiedObjects.length,archiveSHA256:d.zipSHA256,negativeInputs:4,staleRevision:true,engineeringApproved:false},null,2));}
});

async function reviewedBoundWallsFixture(synthetic){
  const {createDesignProduction}=await import('../../dist/core/design-production.js');
  const {previewStructuralWorkflow}=await import('../../dist/core/project-structural-workflow.js');
  const {verifyAndAuditFloorConnectivity}=await import('../../dist/core/structural/floor-connectivity-audit.js');
  const {project,staticRequest,plateSources,wallSources,footingSources}=synthetic??await boundWallsFixture();
  const workspace=createDesignProduction({project});
  const frame=staticRequest.model.frame;
  const objectIds=frame.members.map(m=>m.objectId);
  const preview=await previewStructuralWorkflow(workspace,{objectIds});
  assert.equal(preview.canApply,true);
  // Connectivity comes from the fixture's explicit member schedule, never spatial proximity.
  const groups=frame.nodes.map(n=>({nodeId:n.id,position:n.position,endpointIds:[],source:src}));
  const supports=frame.nodes.map(n=>({nodeId:n.id,restraints:n.restraints,source:src}));
  const expectedBeams=[];
  for (const assignment of preview.geometryDraft.memberAssignments) {
    const member=frame.members.find(m=>m.objectId===assignment.objectId);
    for (const end of ['from','to']) {
      groups.find(g=>g.nodeId===member[end]).endpointIds.push(assignment[end]);
    }
    const element=project.bim.elements.find(o=>o.id===member.objectId);
    if (element.category==='beam') {
      expectedBeams.push({levelId:element.levelId,from:member.from,to:member.to,source:src});
    }
    member.id=assignment.id;
    member.localY=assignment.localY;
  }
  const auditInput={expectedPreviewSHA256:preview.previewSHA256,expectedProjectSHA256:preview.project.sha256,
    toleranceM:1e-8,groups,supports,expectedBeams};
  const audit=await verifyAndAuditFloorConnectivity(preview,auditInput,preview.project.sha256);
  assert.deepEqual(audit.issues,[]);
  const review={objectIds,auditInput,expectedAuditSHA256:await hashJSON(audit)};
  for (const node of frame.nodes) node.prescribed=Array(6).fill(0);
  staticRequest.expectedModelSHA256=await hashJSON(staticRequest.model);
  const higher=structuredClone(staticRequest);
  for (const e of higher.model.plates[1].model.elements) e.pressurePa+=500;
  higher.expectedModelSHA256=await hashJSON(higher.model);
  const request={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,
    cases:[{id:'P',source:src,request:staticRequest},{id:'Q',source:src,request:higher}],
    combinations:[{id:'Base',source:src,factors:[{caseId:'P',factor:1},{caseId:'Q',factor:0}]},
      {id:'Half',source:src,factors:[{caseId:'P',factor:.5},{caseId:'Q',factor:.5}]}]};
  const sources={plateSources,wallSources,footingSources};
  return {workspace,review,request,sources,frame};
}

test('reviewed floor combinations replay the authored window, slab void and footing load path', async () => {
  const {runReviewedFloorCoupled}=await import('../../dist/core/structural/reviewed-floor-coupled.js');
  const {workspace,review,request,sources}=await reviewedBoundWallsFixture();
  const result=await runReviewedFloorCoupled(workspace,review,request,sources);
  assert.equal(result.stageCalculated,true);
  assert.equal(result.topology.reviewedNodes,12);
  assert.equal(result.topology.reviewedMembers,16);
  assert.deepEqual(result.geometry.wallBindings.map(v=>v.openings.length),[1,0]);
  assert.equal(result.combinations.results.length,2);
  // 4 kN nodal + 1 kPa x (4 + 3) m². The upper 2 x 2 m slab has a 1 m² opening.
  for (const [i,load] of [11000,11750].entries()) {
    const solved=result.combinations.results[i].result;
    const verticalN=solved.footings.reduce((sum,f)=>sum+f.centerReaction[0],0);
    near(verticalN,load,1e-8);
    console.log('Reviewed coupled vertical reaction N',verticalN);
  }
  assert.deepEqual(result.geometry.result,result.combinations.results[0].result);
  for (const flag of ['engineeringApproved','wholeBuildingVerified','readyForConstruction']) {
    assert.equal(result[flag],false);
  }
  await assert.rejects(()=>runReviewedFloorCoupled(workspace,{...review,expectedAuditSHA256:'0'.repeat(64)},request,sources),/Stale/);
  const wrong=structuredClone(request);
  wrong.cases[1].request.model.frame.members[0].localY=[0,0,0];
  await assert.rejects(()=>runReviewedFloorCoupled(workspace,review,wrong,sources),/member differs/);
  await assert.rejects(()=>runReviewedFloorCoupled(workspace,review,request,
    {...sources,wallSources:sources.wallSources.slice(1)}),/wall source coverage/);
});


test('reviewed BIM conditions preserve exact combination request and replay simultaneous RC end actions',async()=>{
 const {runReviewedFloorCoupledRcFromConditions}=await import('../../dist/core/structural/reviewed-floor-coupled.js');
 const {workspace,review,request,sources,frame}=await reviewedBoundWallsFixture();
 // Use the authored rectangular dimensions (400 x 250 mm); explicit material/steel
 // conditions are public synthetic section trials, never inferred from geometry.
 const sections=frame.sections.map(s=>({...s,A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12}));
 const conditions={expectedAuditSHA256:review.expectedAuditSHA256,
  frame:{id:frame.id,units:frame.units,basis:frame.basis,materials:frame.materials,sections},
  memberProperties:frame.members.map(m=>({objectId:m.objectId,materialId:m.materialId,sectionId:m.sectionId,source:src})),
  zeroPrescribedSource:src,cases:request.cases.map(c=>{const m=c.request.model;return {id:c.id,source:c.source,
   loadCase:{...m.frame.loadCases[0],id:c.id},plates:m.plates,walls:m.walls,footings:m.footings};}),
  combinations:request.combinations};
 const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},
  steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},
  patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:src}))};
 const members=frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,
  sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
 const before=await hashJSON({workspace,review,conditions,sources,members});
 const out=await runReviewedFloorCoupledRcFromConditions(workspace,review,conditions,sources,members);
 const {coupled,replay,replayRequest}=out;
 assert.equal(await hashJSON({workspace,review,conditions,sources,members}),before);
 assert.equal(await hashJSON(coupled.combinationRequest),coupled.combinationInputSHA256);
 assert.equal(await hashJSON(coupled.combinations),coupled.combinationResultSHA256);
 assert.deepEqual(replayRequest.combinationRequest,coupled.combinationRequest);
 assert.equal(out.replayRequestSHA256,await hashJSON(replayRequest));assert.equal(out.replaySHA256,await hashJSON(replay));
 assert.equal(replay.sourceRevision,out.sourceRevision);assert.equal(replay.sourceModelSHA256,out.projectSHA256);
 assert.equal(replay.combinationResultSHA256,coupled.combinationResultSHA256);
 assert.deepEqual(coupled.geometry.wallBindings.map(v=>v.openings.length),[1,0]);
 assert.deepEqual(coupled.geometry.result,coupled.combinations.results[0].result);
 for(const [i,load] of [11000,11750].entries()){
  const r=coupled.combinations.results[i].result;
  near(r.footings.reduce((sum,f)=>sum+f.centerReaction[0],0),load,1e-8);
 }
 assert.equal(replay.members.length,16);assert.deepEqual(replay.omittedMemberIds,[]);assert.equal(replay.unproven.length,0);
 let count=0,maxIndependent=0;
 for(const m of replay.members){
  assert.equal(m.actions.length,4);
  for(const a of m.actions){
   const c=coupled.combinations.results.find(v=>v.id===a.caseId);
   const e=c.result.frameMembers.find(v=>v.id===m.memberId).localEndForces;
   const expected=a.station==='end-i'?[-e[0],e[1],e[2],-e[3],-e[4],-e[5]]:[e[6],-e[7],-e[8],e[9],e[10],e[11]];
   assert.equal(a.caseModelSHA256,c.result.modelSHA256);
   for(const [i,k] of ['N','Vy','Vz','T','My','Mz'].entries())near(a.frameActionsSI[k],expected[i],1e-8);
   const demand=[a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm];
   const witness=a.sectionalCheck.witness;assert.ok(witness);assert.ok(a.sectionalCheck.maxScaledResidual<=1e-8);
   const ind=rcIndependent(section,witness.strain);
   maxIndependent=Math.max(maxIndependent,...ind.map((v,i)=>Math.abs(v-demand[i])/Math.max(1,Math.abs(demand[i]))));
   count++;
  }
 }
 assert.equal(count,64);assert.ok(maxIndependent<.002);
 for(const flag of ['engineeringApproved','wholeBuildingVerified','readyForConstruction'])assert.equal(out[flag],false);
 assert.equal(replay.fullLengthVerified,false);assert.equal(replay.regulatoryComplianceChecked,false);
 console.log('Reviewed BIM RC receiving',{count,maxIndependent,sourceRevision:out.sourceRevision,sourceModelSHA256:out.projectSHA256});
 const stale={...conditions,expectedAuditSHA256:'0'.repeat(64)};
 await assert.rejects(()=>runReviewedFloorCoupledRcFromConditions(workspace,review,stale,sources,members),/Stale engineering conditions/);
 const wrong=structuredClone(members);wrong[0].section.widthMm+=1;
 await assert.rejects(()=>runReviewedFloorCoupledRcFromConditions(workspace,review,conditions,sources,wrong),/gross rectangular geometry/);
 // Reuse the real current reviewed BIM solve in the building calculation book.
 const packet={review,conditions,geometrySources:sources,
   rcReview:{expectedCombinationResultSHA256:coupled.combinationResultSHA256,members:members.slice(0,1)}};
 const bookReport=await buildBuildingReview(workspace,packet);
 const buildingRcBook=bookReport.calculationBook.rcBook;
 assert.equal(buildingRcBook.combinationResultSHA256,coupled.combinationResultSHA256);
 assert.deepEqual(buildingRcBook.replay.members[0].actions,replay.members[0].actions);
 assert.equal(buildingRcBook.coverage.filter(o=>o.status==='discrete-equilibrium-witnesses').length,1);
 assert.equal(buildingRcBook.coverage.filter(o=>o.status==='missing-section-mapping').length,15);
 assert.ok(buildingRcBook.coverage.some(o=>o.status==='outside-frame-rc-scope'));
 assert.equal(buildingRcBook.coverage.length,bookReport.structuralObjects.filter(o=>o.phase!=='demolished').length);
 assert.equal(buildingRcBook.actionsCSV.trimEnd().split('\r\n').length,5);
 assert.equal(buildingRcBook.coverageCSV.trimEnd().split('\r\n').length,buildingRcBook.coverage.length+1);
 const {rcBookSHA256,...bookPayload}=buildingRcBook;
 assert.equal(rcBookSHA256,await hashJSON(bookPayload));
 assert.equal(buildingRcBook.quantityRelease,false);
 assert.equal(buildingRcBook.regulatoryComplianceChecked,false);
 await assert.rejects(()=>buildBuildingReview(workspace,{...packet,rcReview:{...packet.rcReview,expectedCombinationResultSHA256:'0'.repeat(64)}}),/Stale or absent building RC/);
 await assert.rejects(()=>buildBuildingReview(workspace,{rcReview:packet.rcReview}),/requires current coupled solve/);
 // Reuse the same actual BIM and RC replay rather than re-creating a solver fixture.
 const {runReviewedFloorCoupledHoopsFromConditions}=await import('../../dist/core/structural/reviewed-floor-coupled.js');
 const hoopReview={expectedReplaySHA256:out.replaySHA256,members:replay.members.map(m=>({
  memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,
  geometry:{diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:24,geometrySource:src,densitySource:src},
  steel:{yieldMPa:400,effectiveStressMPa:300,source:src},
  truss:{leverArmXmm:150,leverArmYmm:280,cotTheta:1,source:src},
  stations:{endCoverUm:20000,minimumClearGapUm:10000,firstCenterUm:30000,lastCenterUm:Math.round(m.lengthM*1e6)-30000,source:src},
  candidates:[{id:'P100',maximumPitchUm:100000,source:src},{id:'P200',maximumPitchUm:200000,source:src}]
 }))};
 const h=await runReviewedFloorCoupledHoopsFromConditions(workspace,review,conditions,sources,members,hoopReview);
 assert.equal(h.receipt.replaySHA256,out.replaySHA256);
 assert.equal(h.receiptSHA256,await hashJSON(h.receipt));
 assert.equal(h.receipt.hoopResultSHA256,await hashJSON(h.hoops));
 assert.equal(h.receipt.actionsCSVSHA256,await hashJSON(h.actionsCSV));
 assert.equal(h.receipt.hoopsCSVSHA256,await hashJSON(h.hoopsCSV));
 assert.equal(h.receipt.quantitySHA256,await hashJSON(h.quantity));
 assert.equal(h.quantity.hostCount,16);
 assert.equal(h.allHostCandidatesDemonstrated,true);
 assert.deepEqual(h.quantity.blockedObjectIds,[]);
 assert.equal(h.actionsCSV.trimEnd().split('\r\n').length,65);
 assert.equal(h.hoopsCSV.trimEnd().split('\r\n').length,h.quantity.nominalRingCount+1);
 let ringCount=0;
 // Independent continuous rounded centreline and circular cross-section mass.
 const lengthMm=2*(352+202-4*16)+2*Math.PI*16;
 const ringMassKg=Math.PI*4**2*lengthMm*7850/1e9;
 for(const m of h.hoops.members){
  assert.ok(m.rings.length>0);
  near(m.ring.centerlineLengthMm,lengthMm,1e-8);
  near(m.ring.nominalMassKg,ringMassKg,1e-8);
  near(m.totalNominalMassKg,m.rings.length*ringMassKg,1e-8);
  assert.equal(m.rings[0].stationUm,30000);
  const mapped=replay.members.find(v=>v.memberId===m.memberId);
  assert.equal(m.rings.at(-1).stationUm,Math.round(mapped.lengthM*1e6)-30000);
  ringCount+=m.rings.length;
 }
 assert.equal(h.quantity.nominalRingCount,ringCount);
 near(h.quantity.nominalMassKg,ringCount*ringMassKg,1e-8);
 for(const flag of ['engineeringApproved','wholeBuildingVerified','readyForConstruction'])assert.equal(h[flag],false);
 const staleHoop=structuredClone(hoopReview);staleHoop.members[0].sectionSHA256='0'.repeat(64);
 await assert.rejects(()=>runReviewedFloorCoupledHoopsFromConditions(workspace,review,conditions,sources,members,staleHoop),/Stale hoop host\/section/);
 // Same BIM but changed combination conditions: former review must not authorize new tables.
 const changed=structuredClone(conditions);
 changed.combinations[1].factors[0].factor=.75;
 changed.combinations[1].factors[1].factor=.25;
 await assert.rejects(()=>runReviewedFloorCoupledHoopsFromConditions(workspace,review,changed,sources,members,hoopReview),/Stale reviewed RC replay/);
 console.log('Reviewed BIM nominal hoop receiving',{ringCount,nominalMassKg:h.quantity.nominalMassKg,receiptSHA256:h.receiptSHA256});
 // Complete one explicitly selected host, preserve every unassigned host as missing.
 // Same square patch area and centroid, circular bars explicitly supplied.
 const {buildReviewedFloorCoupledCagePackage,matchReviewedCircularPatches}=await import('../../dist/core/structural-detailing/rc-reviewed-hoop-cage-package.js');
 const selected=replay.members[0],assignment={memberId:selected.memberId,objectId:selected.objectId,sectionSHA256:selected.sectionSHA256,
  bars:section.patches.map(p=>({id:p.id,xMm:p.xMm,yMm:p.yMm,diameterMm:24/Math.sqrt(Math.PI)})),
  geometry:{sideCoverMm:20,startCoverMm:20,endCoverMm:20,minimumGapMm:10,densityKgM3:7850,sides:24,geometrySource:src,densitySource:src,clearanceSource:src},minimumLinkGapMm:0};
 const cageReview={expectedReceiptSHA256:h.receiptSHA256,assignments:[assignment]};
 const pkg=await buildReviewedFloorCoupledCagePackage(workspace,review,conditions,sources,members,hoopReview,cageReview);
 assert.equal(pkg.manifestSHA256,await hashJSON(pkg.manifest));
 assert.equal(pkg.report.hoopReceiptSHA256,h.receiptSHA256);
 assert.equal(pkg.report.coverage.length,16);assert.equal(pkg.report.coverage[0].status,'nominal-cage-reference');
 assert.equal(pkg.report.coverage.filter(v=>v.status==='missing-explicit-cage-assignment').length,15);
 assert.equal(pkg.report.coverage[0].barCount,4);
 const get=name=>pkg.files.find(f=>f.name.endsWith(name));
 const geo=JSON.parse(get('/geometry.json').content),calculation=JSON.parse(get('/calculation.json').content);
 const reference=h.hoops.members.find(v=>v.memberId===selected.memberId);
 const expectedBarMass=4*144*(selected.lengthM*1000-40)*7850/1e9;
 near(geo.longitudinal.totalMassKg,expectedBarMass,1e-8);
 near(geo.transverse.hoopMassKg,reference.totalNominalMassKg,1e-8);
 near(pkg.report.nominalMassKg,expectedBarMass+reference.totalNominalMassKg,1e-8);
 assert.deepEqual(geo.transverse.layout.stationsUm,reference.rings.map(v=>v.stationUm));
 assert.equal(calculation.binding.geometrySHA256,await hashJSON(geo));
 assert.equal(calculation.bindingSHA256,await hashJSON(calculation.binding));
 assert.equal(calculation.actions.length,4);
 assert.ok(geo.longitudinal.solids.every(b=>b.mesh.triangles.length>0));
 assert.ok(geo.transverse.rings.every(b=>b.mesh.triangles.length>0));
 assert.equal(get('/schedule.csv').content.trimEnd().split('\r\n').length,1+4+reference.rings.length);
 for(const suffix of ['/section.dxf','/elevation.dxf'])assert.ok(get(suffix).content.includes(calculation.bindingSHA256));
 for(const f of pkg.files)assert.equal(f.sha256,(await import('../../dist/core/production-data.js')).sha256?await (await import('../../dist/core/production-data.js')).sha256(f.content):null);
 assert.equal(pkg.report.quantityRelease,false);assert.equal(pkg.report.readyForConstruction,false);
 const wrongBar=structuredClone(assignment.bars);wrongBar[0].diameterMm+=1;
 assert.throws(()=>matchReviewedCircularPatches(section,wrongBar),/equal-area analyzed patch/);
 await assert.rejects(()=>buildReviewedFloorCoupledCagePackage(workspace,review,conditions,sources,members,hoopReview,{...cageReview,expectedReceiptSHA256:'0'.repeat(64)}),/Stale reviewed hoop receipt/);
 // Independently read the emitted bytes, not just the binding text in the drawings.
 const {verifyReviewedCagePackage,verifyCageReferenceDrawings}=await import('../../dist/core/structural-detailing/rc-cage-package-receiving.js');
 const expected={manifestSHA256:pkg.manifestSHA256,hoopReceiptSHA256:h.receiptSHA256};
 const receiving=await verifyReviewedCagePackage(pkg,expected);
 assert.equal(receiving.received.length,1);assert.equal(receiving.unreceivedCount,15);
 assert.equal(receiving.received[0].barCount,4);
 assert.equal(receiving.received[0].hoopCount,reference.rings.length);
 near(receiving.nominalMassKg,pkg.report.nominalMassKg,1e-8);
 assert.equal(receiving.externalCadEditSaveVerified,false);
 assert.equal(receiving.quantityRelease,false);
 await assert.rejects(()=>verifyReviewedCagePackage(pkg,{...expected,hoopReceiptSHA256:'0'.repeat(64)}),/Stale or mismatched/);
 const tampered=structuredClone(pkg);tampered.files.find(f=>f.name.endsWith('/schedule.csv')).content+='x';
 await assert.rejects(()=>verifyReviewedCagePackage(tampered,expected),/bytes\/digest mismatch/);
 // A caller editing the project during asynchronous SHA checks must not change
 // the evidence received by a verification that has already started.
 const raceBad=structuredClone(pkg),badFile=raceBad.files.find(f=>f.name==='actions.csv');
 const originalContent=badFile.content;badFile.content+='changed before receiving';
 const badPending=verifyReviewedCagePackage(raceBad,expected);
 badFile.content=originalContent;
 await assert.rejects(badPending,/bytes\/digest mismatch/);
 const raceGood=structuredClone(pkg),raceExpected=structuredClone(expected);
 const goodPending=verifyReviewedCagePackage(raceGood,raceExpected);
 raceGood.files.find(f=>f.name==='actions.csv').content+='changed after receiving';
 raceGood.report.coverage[0].nominalMassKg=999;
 raceExpected.hoopReceiptSHA256='0'.repeat(64);
 const isolated=await goodPending;
 assert.deepEqual(isolated,receiving);
 await assert.rejects(()=>verifyReviewedCagePackage(raceGood,expected),/Stale or mismatched/);
 // A separately submitted valid revision is still received normally.
 assert.deepEqual(await verifyReviewedCagePackage(pkg,expected),receiving);
 const sec=get('/section.dxf').content,ele=get('/elevation.dxf').content;
 const moved=sec.replace(/(\n0\nCIRCLE\n8\nTA_GEOMETRY\n10\n)[^\n]+/,(_,p)=>p+'999');
 assert.notEqual(moved,sec);
 assert.throws(()=>verifyCageReferenceDrawings(geo,moved,ele,calculation.bindingSHA256),/geometry\/note mismatch/);
 const wrongUnits=sec.replace('\n$INSUNITS\n70\n4\n','\n$INSUNITS\n70\n6\n');
 assert.notEqual(wrongUnits,sec);
 assert.throws(()=>verifyCageReferenceDrawings(geo,wrongUnits,ele,calculation.bindingSHA256),/units must be mm/);

 // Explicit centre edit is a proposal, not authorization to use old calculations.
 const {proposeReviewedCageSectionEdit}=await import('../../dist/core/structural-detailing/rc-cage-package-receiving.js');
 const first=assignment.bars[0],edited=sec.replace(/(\n0\nCIRCLE\n8\nTA_GEOMETRY\n10\n)([^\n]+)/,(_,p,x)=>p+String(Number(x)+(first.xMm<0?1:-1)));
 const member=members.find(v=>v.memberId===selected.memberId);
 const proposal=await proposeReviewedCageSectionEdit(pkg,expected,member,assignment,{barId:first.id,editedSectionDxf:edited});
 assert.equal(proposal.status,'section-edit-proposal-reanalysis-required');
 assert.equal(proposal.oldSectionSHA256,selected.sectionSHA256);
 assert.notEqual(proposal.newSectionSHA256,selected.sectionSHA256);
 assert.equal(proposal.requiresFreshRcReplay,true);assert.equal(proposal.requiresFreshHoopReview,true);
 assert.equal(proposal.modelRevisionUpdated,false);assert.equal(proposal.readyForConstruction,false);
 assert.equal(proposal.assignment.bars[0].xMm,first.xMm+(first.xMm<0?1:-1));
 assert.equal(proposal.member.section.patches[0].xMm,proposal.assignment.bars[0].xMm);
 assert.equal(await hashJSON(member.section),selected.sectionSHA256);
 const revisedMembers=members.map(v=>v.memberId===selected.memberId?proposal.member:v);
 const rerun=await runReviewedFloorCoupledRcFromConditions(workspace,review,conditions,sources,revisedMembers);
 assert.notEqual(rerun.replaySHA256,out.replaySHA256);
 assert.equal(rerun.replay.members.find(v=>v.memberId===selected.memberId).sectionSHA256,proposal.newSectionSHA256);
 assert.ok(rerun.replay.members.find(v=>v.memberId===selected.memberId).actions.every(a=>a.sectionalCheck.maxScaledResidual<=1e-8));
 await assert.rejects(()=>runReviewedFloorCoupledHoopsFromConditions(workspace,review,conditions,sources,revisedMembers,hoopReview),/Stale reviewed RC replay/);
 await assert.rejects(()=>proposeReviewedCageSectionEdit(pkg,expected,proposal.member,assignment,{barId:first.id,editedSectionDxf:edited}),/Stale member/);
 await assert.rejects(()=>proposeReviewedCageSectionEdit(pkg,expected,member,assignment,{barId:first.id,editedSectionDxf:sec}),/single explicit bar/);

 // Explicit fresh review inputs, not automatic engineering approval. Rebuild the
 // SAME BIM candidate after the section edit and independently receive its bytes.
 const freshHoopReview=structuredClone(hoopReview);
 freshHoopReview.expectedReplaySHA256=rerun.replaySHA256;
 freshHoopReview.members.find(m=>m.memberId===selected.memberId).sectionSHA256=proposal.newSectionSHA256;
 const revisedHoops=await runReviewedFloorCoupledHoopsFromConditions(workspace,review,conditions,sources,revisedMembers,freshHoopReview);
 assert.notEqual(revisedHoops.receiptSHA256,h.receiptSHA256);
 assert.equal(revisedHoops.receipt.combinationResultSHA256,h.receipt.combinationResultSHA256);
 const freshCageReview={expectedReceiptSHA256:revisedHoops.receiptSHA256,assignments:[proposal.assignment]};
 const {rebuildReviewedCageSectionEdit}=await import('../../dist/core/structural-detailing/rc-cage-package-receiving.js');
 const edit={barId:first.id,editedSectionDxf:edited};
 const rebuild=(hr,cr)=>rebuildReviewedCageSectionEdit(pkg,expected,workspace,review,conditions,sources,members,assignment,edit,hr,cr);
 await assert.rejects(()=>rebuild(freshHoopReview,cageReview),/Fresh reviewed hoop receipt/);
 await assert.rejects(()=>rebuild(freshHoopReview,{...freshCageReview,assignments:[assignment]}),/Fresh cage assignment/);
 const rebuilt=await rebuild(freshHoopReview,freshCageReview);
 assert.equal(rebuilt.status,'section-edit-rebuilt-reference');
 assert.equal(rebuilt.modelRevisionUpdated,false);assert.equal(rebuilt.readyForConstruction,false);
 assert.deepEqual(rebuilt.lostHostIds,[]);
 assert.equal(rebuilt.received.received.length,1);assert.equal(rebuilt.received.unreceivedCount,15);
 const next=rebuilt.package,nextExpected={manifestSHA256:next.manifestSHA256,hoopReceiptSHA256:revisedHoops.receiptSHA256};
 assert.notEqual(next.manifestSHA256,pkg.manifestSHA256);
 assert.equal(next.report.projectSHA256,pkg.report.projectSHA256);
 assert.equal(next.report.combinationResultSHA256,pkg.report.combinationResultSHA256);
 assert.equal(next.report.coverage[0].sectionSHA256,proposal.newSectionSHA256);
 const nextGeo=JSON.parse(next.files.find(f=>f.name.endsWith('/geometry.json')).content);
 const nextCalc=JSON.parse(next.files.find(f=>f.name.endsWith('/calculation.json')).content);
 assert.equal(await hashJSON(nextGeo.longitudinal),await hashJSON(proposal.trialLongitudinalGeometry));
 assert.notEqual(nextCalc.bindingSHA256,calculation.bindingSHA256);
 assert.equal(nextCalc.binding.sectionSHA256,proposal.newSectionSHA256);
 assert.equal(nextCalc.binding.hoopReceiptSHA256,revisedHoops.receiptSHA256);
 assert.equal(nextCalc.actions.length,4);
 near(nextGeo.longitudinal.totalMassKg,expectedBarMass,1e-8);
 near(next.report.nominalMassKg,expectedBarMass+reference.totalNominalMassKg,1e-8);
 await assert.rejects(()=>verifyReviewedCagePackage(next,expected),/Stale or mismatched/);
 await assert.rejects(()=>verifyReviewedCagePackage(pkg,nextExpected),/Stale or mismatched/);
 assert.deepEqual(await verifyReviewedCagePackage(next,nextExpected),rebuilt.received);

 // A printable candidate calculation record includes all analyzed hosts, even
 // when only one host has explicit cage geometry. Compare the source bytes.
 const {buildReviewedCageCalculationBook}=await import('../../dist/core/structural-detailing/rc-cage-calculation-book.js');
 const {sha256,utf8}=await import('../../dist/core/production-data.js');
 const book=await buildReviewedCageCalculationBook(pkg,expected);
 assert.equal(book.memberCount,16);assert.equal(book.combinationCount,2);assert.equal(book.actionCount,64);
 assert.equal(book.receivedCageCount,1);assert.equal(book.unreceivedCageCount,15);
 assert.equal(book.file.bytes,utf8.encode(book.file.content).length);
 assert.equal(book.file.sha256,await sha256(book.file.content));
 assert.ok(book.file.content.includes('未交付钢筋候选 15'));
 assert.ok(book.file.content.includes('非施工依据'));
 assert.ok(book.file.content.includes(pkg.manifestSHA256));
 assert.equal(book.readyForConstruction,false);assert.equal(book.quantityRelease,false);
 const editedBook=await buildReviewedCageCalculationBook(next,nextExpected);
 assert.equal(editedBook.actionCount,64);assert.equal(editedBook.sourceManifestSHA256,next.manifestSHA256);
 assert.notEqual(editedBook.file.sha256,book.file.sha256);
 await assert.rejects(()=>buildReviewedCageCalculationBook(next,expected),/Stale or mismatched/);
 // Deliberately reissue a malformed synthetic manifest to exercise the semantic
 // ledger gate independently of the existing byte-digest gate.
 const incomplete=structuredClone(pkg),ledgerFile=incomplete.files.find(f=>f.name==='actions.csv');
 ledgerFile.content=ledgerFile.content.trimEnd().split('\r\n').slice(0,-1).join('\r\n')+'\r\n';
 ledgerFile.bytes=utf8.encode(ledgerFile.content).length;ledgerFile.sha256=await sha256(ledgerFile.content);
 Object.assign(incomplete.manifest.files.find(f=>f.name==='actions.csv'),{bytes:ledgerFile.bytes,sha256:ledgerFile.sha256});
 incomplete.manifestSHA256=await hashJSON(incomplete.manifest);
 await assert.rejects(()=>buildReviewedCageCalculationBook(incomplete,{...expected,manifestSHA256:incomplete.manifestSHA256}),/Incomplete paired action stations/);

 // All 16 synthetic beam/column hosts now have EXPLICIT candidate conditions;
 // retain the partial case above to prove missing inputs are never auto-filled.
 const allAssignments=replay.members.map(m=>({...structuredClone(assignment),memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256}));
 const allPkg=await buildReviewedFloorCoupledCagePackage(workspace,review,conditions,sources,members,hoopReview,{expectedReceiptSHA256:h.receiptSHA256,assignments:allAssignments});
 const allExpected={manifestSHA256:allPkg.manifestSHA256,hoopReceiptSHA256:h.receiptSHA256};
 assert.equal(allPkg.report.coverage.length,16);
 assert.ok(allPkg.report.coverage.every(r=>r.status==='nominal-cage-reference'&&r.barCount===4&&r.hoopCount>0));
 const allBook=await buildReviewedCageCalculationBook(allPkg,allExpected);
 assert.equal(allBook.memberCount,16);assert.equal(allBook.actionCount,64);
 assert.equal(allBook.receivedCageCount,16);assert.equal(allBook.unreceivedCageCount,0);
 const allBarMass=replay.members.reduce((n,m)=>n+4*144*(m.lengthM*1000-40)*7850/1e9,0);
 near(allPkg.report.nominalMassKg,allBarMass+ringCount*ringMassKg,1e-8);
 assert.equal(allPkg.report.wholeBuildingVerified,false);
 assert.equal(allBook.wholeBuildingVerified,false);assert.equal(allBook.quantityRelease,false);
 console.log('Reviewed BIM all-frame cage calculation record',JSON.stringify({hosts:allBook.memberCount,actions:allBook.actionCount,
  receivedCages:allBook.receivedCageCount,unreceivedCages:allBook.unreceivedCageCount,nominalMassKg:allPkg.report.nominalMassKg,
  independentMassKg:allBarMass+ringCount*ringMassKg,bookBytes:allBook.file.bytes,bookSHA256:allBook.file.sha256}));
 assert.equal(await hashJSON({workspace,review,conditions,sources,members}),before);
 console.log('Reviewed BIM section edit full rebuild',JSON.stringify({memberId:selected.memberId,
  fromMm:proposal.delta.fromMm,toMm:proposal.delta.toMm,oldManifestSHA256:pkg.manifestSHA256,newManifestSHA256:next.manifestSHA256,
  oldReceiptSHA256:h.receiptSHA256,newReceiptSHA256:revisedHoops.receiptSHA256,
  nominalMassKg:next.report.nominalMassKg,received:rebuilt.received.received.length,unreceived:rebuilt.received.unreceivedCount}));
 console.log('Reviewed BIM cage independent byte receiving',receiving);
 console.log('Reviewed BIM cage reference',{member: selected.memberId,barMassKg:expectedBarMass,hoopCount:reference.rings.length,nominalMassKg:pkg.report.nominalMassKg,manifestSHA256:pkg.manifestSHA256});


});

async function fourStoreyRequest(height,revision,scale){
  const v=fixture(),frame=structuredClone(v.frame),n=4,node=(j,k)=>'N'+j+'_'+k;
  frame.sourceModelHash='a'.repeat(64);frame.sourceRevision=revision;
  frame.nodes=[];frame.members=[];frame.loadCases[0].nodalLoads=[];
  const plates=[],walls=[],footings=[];
  for(let i=0;i<=n;i++){
   for(let k=0;k<4;k++){
    const b=v.frame.nodes.find(x=>x.id==='B'+k);
    frame.nodes.push({id:node(i,k),position:[b.position[0],b.position[1],i*height],restraints:Array(6).fill(i===0)});
    if(i){
     frame.members.push({...structuredClone(v.frame.members[k]),id:'C'+i+'_'+k,objectId:'OC'+i+'_'+k,from:node(i-1,k),to:node(i,k)});
     frame.members.push({id:'B'+i+'_'+k,objectId:'OB'+i+'_'+k,from:node(i,k),to:node(i,(k+1)%4),materialId:'M',sectionId:'S',localY:[0,0,1]});
    }else footings.push({id:'F'+k,objectId:'OF'+k,nodeId:node(0,k),centerM:[b.position[0],b.position[1],0],lengthM:1,widthM:1,subgradeModulusNPerM3:k<2?40e6:20e6,source:'Explicit synthetic Winkler'});
   }
   if(!i)continue;
   for(const l of v.frame.loadCases[0].nodalLoads)frame.loadCases[0].nodalLoads.push({...structuredClone(l),nodeId:node(i,+l.nodeId.slice(1)),forces:l.forces.map(x=>x*scale)});
   const plate=structuredClone(v.plate);plate.elements.forEach(e=>e.pressurePa*=scale);
   plates.push({id:'P'+i,objectId:'OP'+i,model:plate,elevationM:i*height,elevationSource:'Synthetic explicit level',connections:v.connections.map(l=>({surfaceNodeId:l.plateNodeId,frameNodeId:node(i,+l.frameNodeId.slice(1)),source:l.source}))});
   const wall=structuredClone(v.wall);wall.originM[2]=(i-1)*height;wall.heightM=height;
   if(i>1)wall.nodes.forEach(n=>n.fixed=[false,false]);
   walls.push({id:'W'+i,objectId:'OW'+i,model:wall,connections:v.wallConnections.map(l=>({surfaceNodeId:l.wallNodeId,frameNodeId:node(l.frameNodeId.startsWith('B')?i-1:i,+l.frameNodeId.slice(1)),source:l.source}))});
  }
  const model={frame,plates,walls,footings};
  return {format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceRevision:revision,expectedSourceModelSHA256:frame.sourceModelHash,expectedModelSHA256:await hashJSON(model)};
 }

test('four-storey frame/plate/wall/footing combinations: independent axial series and revision replay',async()=>{
 const {solveMultiSurfaceLoadCombinations}=await import('../../dist/core/structural/multi-surface-load-combinations.js');
 const build=fourStoreyRequest;
 const {buildFootingPressureHandoff,buildFootingStripTrial}=await import('../../dist/core/structural-detailing/footing-pressure-handoff.js');
 let priorExpected,priorReference,priorScreenedReceipt,priorDetailedReceipt;
 let priorBearingReceipt,priorSettlementReceipt,priorDifferentialReceipt;
 let priorPlaneReceipt,priorMotionReceipt,priorRcMotionReceipt;
 for(const [height,revision] of [[3,1],[3.2,2]]){
  const G=await build(height,revision,1),Q=await build(height,revision,2);
  const request={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:'Explicit public synthetic load',request:G},{id:'Q',source:'Explicit public synthetic doubled load',request:Q}],combinations:[{id:'Base',source:'Synthetic',factors:[{caseId:'G',factor:1},{caseId:'Q',factor:0}]},{id:'Mixed',source:'Synthetic',factors:[{caseId:'G',factor:.5},{caseId:'Q',factor:.5}]}]};
  const r=await solveMultiSurfaceLoadCombinations(request);
  assert.equal(r.results.length,2);
  const binding={sourceRevision:revision,sourceModelSHA256:r.sourceModelSHA256,combinationSHA256:await hashJSON(r)};
  const assignments=G.model.footings.map((f,i)=>({footingId:f.id,objectId:f.objectId,supportMemberId:'C1_'+i,faceOffsetsM:[-.1,.1,-.1,.1],source:'Explicit synthetic centered 200 mm footprint, pressure component only',combinationSHA256:binding.combinationSHA256}));
  const handoff=await buildFootingPressureHandoff(r,binding,assignments);
  assert.equal(handoff.records.length,32);
  assert.ok(handoff.coverage.every(x=>x.status==='pressure-component-only'));
  assert.equal(handoff.readyForConstruction,false);
  for(const row of handoff.records){
   const scale=row.caseId==='Mixed'?1.5:1;
   // 4 storeys: 8 kN on the two loaded-column supports, 4 kN on the others.
   // Each 1 m² footing has uniform pressure; 0.4 m cantilever.
   const pressure=(['F0','F1'].includes(row.footingId)?8000:4000)*scale;
   near(row.forceN,.4*pressure,1e-8);near(row.momentNm,.08*pressure,1e-8);
   near(row.forceN,row.gaussForceN,1e-8);near(row.momentNm,row.gaussMomentNm,1e-8);
  }
  const trials=G.model.footings.map(f=>({footingId:f.id,objectId:f.objectId,combinationSHA256:binding.combinationSHA256,source:'Explicit public synthetic pressure-component bottom steel only',topElevationM:f.centerM[2],thicknessMm:300,coverMm:40,interlayerGapMm:10,densityKgM3:7850,axes:{X:{count:5,diameterMm:12},Y:{count:5,diameterMm:16}},concrete:{strengthMPa:25,peakStrain:.002,ultimateStrain:.0033,source:'Synthetic law'},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:'Synthetic law'}}));
  const strip=await buildFootingStripTrial(r,binding,assignments,trials);
  assert.equal(strip.records.length,32);assert.equal(strip.geometry.length,40);
  assert.ok(strip.coverage.every(v=>v.status==='pressure-component-equilibrium-witness'));
  assert.ok(strip.records.every(v=>v.witness.converged&&v.witness.maxScaledResidual<=1e-8&&v.witness.engineeringApproved===false));
  assert.equal(strip.quantityRelease,false);assert.equal(strip.readyForConstruction,false);
  const mass=4*5*7850*Math.PI*((.012/2)**2*(1-.092)+(.016/2)**2*(1-.096));
  near(strip.geometry.reduce((s,v)=>s+v.massKg,0),mass,1e-12);
  for(const f of G.model.footings){
   const bars=strip.geometry.filter(v=>v.footingId===f.id);assert.equal(bars.length,10);
   const x=bars.find(v=>v.axis==='X'),y=bars.find(v=>v.axis==='Y');
   near((y.startM[2]-x.startM[2])*1000-6-8,10,1e-10);
   for(const b of bars)near(Math.hypot(...b.endM.map((v,i)=>v-b.startM[i])),b.lengthM,1e-12);
  }

  // Same-source reference drawings, quantities and byte receipt. Independent
  // group-code readback: compare all plan bar endpoints with world geometry.
  const {buildFootingTrialReference,verifyFootingTrialReference}=await import('../../dist/core/structural-detailing/footing-trial-reference.js');
  const ref=await buildFootingTrialReference(r,binding,assignments,trials);
  const receipt={manifestSHA256:ref.manifestSHA256,combinationSHA256:binding.combinationSHA256};
  assert.equal(ref.report.coverage.length,4);assert.equal(ref.files.length,30);
  assert.ok(ref.report.coverage.every(v=>v.status==='editable-pressure-component-reference'&&v.barCount===10));
  near(ref.report.nominalMassKg,mass,1e-12);
  assert.equal((await verifyFootingTrialReference(ref,receipt)).fileCount,30);
  assert.equal(ref.report.quantityRelease,false);
  const entities=s=>{
   assert.ok(s.includes('$INSUNITS\n70\n4'));assert.ok(s.endsWith('0\nEOF\n'));
   const q=s.trimEnd().split('\n'),out=[];let inside=false,cur;
   for(let i=0;i<q.length;i+=2){
    const k=Number(q[i]),v=q[i+1];if(k===2&&v==='ENTITIES'){inside=true;continue;}if(!inside)continue;
    if(k===0){if(cur)out.push(cur);if(v==='ENDSEC')break;cur={kind:v};}else if(cur)cur[k]=v;
   }return out;
  };
  for(const [i,f] of G.model.footings.entries()){
   const row=ref.report.coverage[i],get=n=>ref.files.find(v=>row.fileNames.includes(v.name)&&v.name.endsWith('/'+n)).content;
   const geo=JSON.parse(get('geometry.json')),calc=JSON.parse(get('calculation.json'));
   assert.deepEqual(geo,strip.geometry.filter(v=>v.footingId===f.id));assert.equal(calc.actions.length,8);
   assert.equal(calc.binding.geometrySHA256,await hashJSON(geo));assert.equal(calc.bindingSHA256,row.bindingSHA256);
   const plan=entities(get('plan.dxf')).filter(v=>v.kind==='LINE'&&['TA_GEOMETRY','TA_SYSTEM'].includes(v[8]));
   assert.equal(plan.length,10);
   for(const [k,b] of geo.entries()){
    const q=plan[k];
    near(+q[10],1000*(b.startM[0]-f.centerM[0]),1e-6);near(+q[20],1000*(b.startM[1]-f.centerM[1]),1e-6);
    near(+q[11],1000*(b.endM[0]-f.centerM[0]),1e-6);near(+q[21],1000*(b.endM[1]-f.centerM[1]),1e-6);
   }
   for(const [file,radius] of [['section-x.dxf',8],['section-y.dxf',6]]){
    const circles=entities(get(file)).filter(v=>v.kind==='CIRCLE');assert.equal(circles.length,5);
    assert.ok(circles.every(v=>+v[40]===radius));
   }
   assert.equal(get('schedule.csv').trimEnd().split('\r\n').length,11);
   assert.ok(get('calculation.html').includes(row.bindingSHA256));
  }
  const badRef=structuredClone(ref);badRef.files.find(v=>v.name.endsWith('/plan.dxf')).content+='tamper';
  await assert.rejects(()=>verifyFootingTrialReference(badRef,receipt),/file bytes mismatch/);
  const partialRef=await buildFootingTrialReference(r,binding,assignments,trials.slice(0,3));
  assert.equal(partialRef.files.length,23);assert.equal(partialRef.report.coverage[3].nominalMassKg,null);
  assert.equal(partialRef.report.coverage[3].fileNames.length,0);
  if(priorReference){await assert.rejects(()=>verifyFootingTrialReference(ref,priorReference),/Stale or mismatched/);}
  priorReference=receipt;
  console.log('Four-floor footing editable reference',JSON.stringify({revision,files:ref.files.length,hosts:ref.report.coverage.length,mass:ref.report.nominalMassKg,manifestSHA256:ref.manifestSHA256}));


  // Separate actual coupled solve with explicit uniform footing gravity at
  // each centred base node. Weight is proportional to the spring stiffness,
  // producing a common extra settlement without redistributing this patch.
  const grossRequest=structuredClone(request);
  for(const primitive of grossRequest.cases){
   const model=primitive.request.model;
   for(const [i,f] of model.footings.entries())model.frame.loadCases[0].nodalLoads.push({nodeId:f.nodeId,forces:[0,0,i<2?-8000:-4000],moments:[0,0,0]});
   primitive.request.expectedModelSHA256=await hashJSON(model);
  }
  const gross=await solveMultiSurfaceLoadCombinations(grossRequest);
  const gb={sourceRevision:revision,sourceModelSHA256:gross.sourceModelSHA256,combinationSHA256:await hashJSON(gross)};
  const ga=assignments.map(a=>({...a,combinationSHA256:gb.combinationSHA256}));
  const ledgers=gross.results.flatMap(e=>G.model.footings.map((f,i)=>({footingId:f.id,objectId:f.objectId,caseId:e.id,caseModelSHA256:e.result.modelSHA256,combinationSHA256:gb.combinationSHA256,thicknessM:i<2?.4:.2,unitWeightNPerM3:20000,selfWeightFactor:1,otherUniformDownPa:0,shearOffsetsM:[-.25,.25,-.25,.25],punchingBoundsM:[-.2,.2,-.2,.2],source:'Explicit synthetic weight ledger; cuts selected for integration verification, not normative sections'})));
  const {buildFootingNetCutHandoff}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
  const net=await buildFootingNetCutHandoff(gross,gb,ga,ledgers);
  assert.equal(net.records.length,8);assert.equal(net.coverage.length,8);
  assert.ok(net.coverage.every(v=>v.status==='net-cut-resultants-only'));
  assert.equal(net.engineeringApproved,false);assert.equal(net.readyForConstruction,false);assert.equal(net.quantityRelease,false);
  for(const q of net.records){
   const n=['F0','F1'].includes(q.footingId)?8000:4000,p=n*(q.caseId==='Mixed'?1.5:1);
   near(q.uniformDownN,n,1e-12);near(q.grossReactionN,p+n,1e-8);near(q.totalNet.forceN,p,1e-8);
   for(const a of q.actions){near(a.netFaceForceN,.4*p,1e-8);near(a.netFaceMomentNm,.08*p,1e-8);near(a.netShearCutForceN,.25*p,1e-8);}
   near(q.punchingOutside.forceN,.84*p,1e-8);
   assert.ok(Math.abs(q.punchingOutside.firstXNm)<1e-5&&Math.abs(q.punchingOutside.firstYNm)<1e-5);
  }

  // Separate synthetic characteristic load interpretation, not an assertion
  // that these strength-test loads are service loads in a real project.
  const {buildFootingBearingReference,verifyFootingBearingReference}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
  const bearingConditions=ledgers.map(l=>({footingId:l.footingId,objectId:l.objectId,caseId:l.caseId,caseModelSHA256:l.caseModelSHA256,combinationSHA256:gb.combinationSHA256,correctedBearingPa:30000,loadBasis:'reviewed-characteristic-combination',grossGravityComplete:true,source:'Explicit public synthetic characteristic load and corrected bearing reference value'}));
  const bearing=await buildFootingBearingReference(gross,gb,ga,ledgers,bearingConditions);
  const bearingReceipt={bearingSHA256:bearing.bearingSHA256,combinationSHA256:gb.combinationSHA256};
  assert.equal((await verifyFootingBearingReference(bearing,bearingReceipt)).fileCount,1);
  assert.equal(bearing.report.rows.length,8);
  assert.ok(bearing.report.rows.every(q=>q.status==='within-two-bearing-limits'));
  assert.equal(bearing.report.engineeringApproved,false);
  assert.equal(bearing.report.quantityRelease,false);
  for(const q of bearing.report.rows){
   const n=['F0','F1'].includes(q.footingId)?8000:4000,p=n*(q.caseId==='Mixed'?1.5:1)+n;
   near(q.meanPa,p,1e-8);near(q.maxPa,p,1e-8);near(q.minPa,p,1e-8);
   near(q.grossReactionN,p,1e-8);near(q.meanRatio,p/30000,1e-10);
   assert.equal(q.bindingSHA256,await hashJSON(q.binding));
  }
  const bearingPartial=await buildFootingBearingReference(gross,gb,ga,ledgers,bearingConditions.slice(0,-1));
  assert.equal(bearingPartial.report.rows.filter(q=>q.status==='missing-reviewed-bearing-conditions').length,1);
  assert.equal(bearingPartial.report.rows.filter(q=>q.status==='within-two-bearing-limits').length,7);
  const bearingOver=await buildFootingBearingReference(gross,gb,ga,ledgers,bearingConditions.map((c,i)=>i?c:{...c,correctedBearingPa:100}));
  assert.equal(bearingOver.report.rows.filter(q=>q.status==='exceeds-bearing-limit').length,1);
  await assert.rejects(()=>buildFootingBearingReference(gross,gb,ga,ledgers,[{...bearingConditions[0],loadBasis:'reviewed-basic-combination'}]),/characteristic combination/);
  await assert.rejects(()=>buildFootingBearingReference(gross,gb,ga,ledgers,[{...bearingConditions[0],grossGravityComplete:false}]),/complete gross gravity/);
  await assert.rejects(()=>buildFootingBearingReference(gross,gb,ga,ledgers,[{...bearingConditions[0],combinationSHA256:'0'.repeat(64)}]),/Stale or unknown bearing/);
  const bearingTampered=structuredClone(bearing);bearingTampered.file.content+='tamper';
  await assert.rejects(()=>verifyFootingBearingReference(bearingTampered,bearingReceipt),/Stale or mismatched/);
  if(priorBearingReceipt)await assert.rejects(()=>verifyFootingBearingReference(bearing,priorBearingReceipt),/Stale or mismatched/);
  priorBearingReceipt=bearingReceipt;
  // Separate synthetic quasi-permanent interpretation; no real load classification inferred.
  const {buildFootingSettlementReference,verifyFootingSettlementReference}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
  const settlementConditions=ledgers.map(l=>({footingId:l.footingId,objectId:l.objectId,caseId:l.caseId,caseModelSHA256:l.caseModelSHA256,combinationSHA256:gb.combinationSHA256,loadBasis:'reviewed-quasi-permanent-combination',grossGravityComplete:true,initialOverburdenPa:2000,layers:[{bottomDepthM:1,compressionModulusPa:1e7,meanInfluence:.8,source:src},{bottomDepthM:3,compressionModulusPa:2e7,meanInfluence:.4,source:src}],psi:1.1,depthM:3,limitM:.01,source:'Explicit synthetic quasi-permanent load and soil profile, no project design'}));
  const settlement=await buildFootingSettlementReference(gross,gb,ga,ledgers,settlementConditions);
  const settlementReceipt={settlementSHA256:settlement.settlementSHA256,combinationSHA256:gb.combinationSHA256};
  assert.equal((await verifyFootingSettlementReference(settlement,settlementReceipt)).fileCount,1);
  assert.equal(settlement.report.rows.length,8);
  for(const q of settlement.report.rows){
   const n=['F0','F1'].includes(q.footingId)?8000:4000,p=n*(q.caseId==='Mixed'?1.5:1)+n;
   near(q.settlementM,1.1*(p-2000)*(.8/1e7+.4/2e7),1e-8);
   assert.equal(q.status,'within-reviewed-settlement-limit');
   assert.equal(q.bindingSHA256,await hashJSON(q.binding));
  }
  const settlementPartial=await buildFootingSettlementReference(gross,gb,ga,ledgers,settlementConditions.slice(0,-1));
  assert.equal(settlementPartial.report.rows.filter(q=>q.status==='missing-reviewed-settlement-conditions').length,1);
  const settlementOver=await buildFootingSettlementReference(gross,gb,ga,ledgers,settlementConditions.map((c,i)=>i?c:{...c,limitM:1e-8}));
  assert.equal(settlementOver.report.rows.filter(q=>q.status==='exceeds-reviewed-settlement-limit').length,1);
  await assert.rejects(()=>buildFootingSettlementReference(gross,gb,ga,ledgers,[{...settlementConditions[0],loadBasis:'reviewed-characteristic-combination'}]),/quasi-permanent/);
  const settlementBroken=structuredClone(settlement);settlementBroken.file.content+='tamper';
  await assert.rejects(()=>verifyFootingSettlementReference(settlementBroken,settlementReceipt),/Stale or mismatched/);
  if(priorSettlementReceipt)await assert.rejects(()=>verifyFootingSettlementReference(settlement,priorSettlementReceipt),/Stale or mismatched/);
  priorSettlementReceipt=settlementReceipt;

  // Explicit reviewed adjacency; model distance is checked, never used to infer connections.
  const {buildFootingDifferentialSettlementReference,verifyFootingDifferentialSettlementReference}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
  const pairs=[[0,3,.0005],[1,2,.001]].map(([a,b,limitRatio],i)=>({pairId:'PAIR'+i,footingAId:'F'+a,objectAId:'OF'+a,footingBId:'F'+b,objectBId:'OF'+b,combinationSHA256:gb.combinationSHA256,settlementSHA256:settlement.settlementSHA256,basis:'reviewed-adjacent-column-bases',source:'Explicit synthetic pair assignment; not inferred from plan',limitRatio,limitSource:'Synthetic reviewed comparison limit only'}));
  const differential=await buildFootingDifferentialSettlementReference(gross,settlement,settlementReceipt,pairs);
  const differentialReceipt={...settlementReceipt,differentialSHA256:differential.differentialSHA256};
  assert.equal((await verifyFootingDifferentialSettlementReference(differential,differentialReceipt)).fileCount,1);
  assert.equal(differential.report.rows.length,4);
  for(const q of differential.report.rows){
   const ds=1.1*4000*(q.caseId==='Mixed'?2.5:2)*(.8/1e7+.4/2e7);
   near(q.distanceM,2,1e-12);near(q.deltaM,ds,1e-8);near(q.relativeSlope,ds/2,1e-8);
   assert.equal(q.status,q.pairId==='PAIR0'&&q.caseId==='Mixed'?'exceeds-reviewed-differential-limit':'within-reviewed-differential-limit');
   assert.equal(q.bindingSHA256,await hashJSON(q.binding));
   assert.equal(q.endpointAStatus,'within-reviewed-settlement-limit');
   assert.equal(q.endpointBStatus,'within-reviewed-settlement-limit');
  }
  assert.equal(differential.report.engineeringApproved,false);
  const partialDifferential=await buildFootingDifferentialSettlementReference(gross,settlementPartial,{...settlementReceipt,settlementSHA256:settlementPartial.settlementSHA256},pairs.map(p=>({...p,settlementSHA256:settlementPartial.settlementSHA256})));
  assert.equal(partialDifferential.report.rows.filter(q=>q.status==='missing-or-unsupported-endpoint-settlement').length,1);
  assert.ok(partialDifferential.report.rows.filter(q=>q.status==='missing-or-unsupported-endpoint-settlement').every(q=>q.deltaM===undefined));
  await assert.rejects(()=>buildFootingDifferentialSettlementReference(gross,settlement,settlementReceipt,[{...pairs[0],objectAId:'wrong'}]),/mismatched differential endpoint/);
  await assert.rejects(()=>buildFootingDifferentialSettlementReference(gross,settlement,settlementReceipt,[pairs[0],{...pairs[0],pairId:'reverse',footingAId:pairs[0].footingBId,objectAId:pairs[0].objectBId,footingBId:pairs[0].footingAId,objectBId:pairs[0].objectAId}]),/重复/);
  await assert.rejects(()=>buildFootingDifferentialSettlementReference(gross,settlement,settlementReceipt,[{...pairs[0],settlementSHA256:'0'.repeat(64)}]),/Stale differential condition/);
  const diffBroken=structuredClone(differential);diffBroken.file.content+='tamper';
  await assert.rejects(()=>verifyFootingDifferentialSettlementReference(diffBroken,differentialReceipt),/Stale or mismatched/);
  if(priorDifferentialReceipt)await assert.rejects(()=>verifyFootingDifferentialSettlementReference(differential,priorDifferentialReceipt),/Stale or mismatched/);
  priorDifferentialReceipt=differentialReceipt;

  const {buildFootingSettlementPlaneReference,verifyFootingSettlementPlaneReference}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
  const planeCondition={footings:gross.results[0].request.model.footings.map(f=>({footingId:f.id,objectId:f.objectId})),combinationSHA256:gb.combinationSHA256,settlementSHA256:settlement.settlementSHA256,basis:'reviewed-all-model-footing-centres',source:src,limitSlope:.0005,limitResidualM:.00001,limitSource:src};
  const plane=await buildFootingSettlementPlaneReference(gross,settlement,settlementReceipt,planeCondition);
  const planeReceipt={...settlementReceipt,planeSHA256:plane.planeSHA256};
  assert.equal((await verifyFootingSettlementPlaneReference(plane,planeReceipt)).fileCount,1);
  assert.equal(plane.report.rows.length,2);
  for(const q of plane.report.rows){
   const ds=1.1*4000*(q.caseId==='Mixed'?2.5:2)*(.8/1e7+.4/2e7);
   assert.equal(q.footingCount,4);assert.equal(q.computedCount,4);
   near(q.slope,ds/2,1e-8);assert.ok(q.maxResidualM<1e-10);
   assert.equal(q.status,q.caseId==='Mixed'?'exceeds-reviewed-plane-slope-limit':'within-reviewed-plane-reference-limits');
   assert.equal(q.bindingSHA256,await hashJSON(q.binding));
  }
  const planePartial=await buildFootingSettlementPlaneReference(gross,settlementPartial,{...settlementReceipt,settlementSHA256:settlementPartial.settlementSHA256},{...planeCondition,settlementSHA256:settlementPartial.settlementSHA256});
  assert.equal(planePartial.report.rows.filter(q=>q.status==='incomplete-settlement-plane-input').length,1);
  assert.ok(planePartial.report.rows.filter(q=>q.status==='incomplete-settlement-plane-input').every(q=>q.slope===undefined));
  await assert.rejects(()=>buildFootingSettlementPlaneReference(gross,settlement,settlementReceipt,{...planeCondition,footings:planeCondition.footings.slice(0,3)}),/Incomplete reviewed/);
  const brokenPlane=structuredClone(plane);brokenPlane.file.content+='tamper';
  await assert.rejects(()=>verifyFootingSettlementPlaneReference(brokenPlane,planeReceipt),/Stale or mismatched/);
  if(priorPlaneReceipt)await assert.rejects(()=>verifyFootingSettlementPlaneReference(plane,priorPlaneReceipt),/Stale or mismatched/);
  priorPlaneReceipt=planeReceipt;

  // Explicitly replace the reviewed centred spring bases for a separate
  // fixed-base sensitivity analysis; preserve loads, compare to zero motion.
  const {buildFootingSettlementMotionReference,verifyFootingSettlementMotionReference}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
  const motionCondition={basis:'reviewed-fixed-base-vertical-motion-replacement',source:src,combinationSHA256:gb.combinationSHA256,settlementSHA256:settlement.settlementSHA256,supports:gross.results[0].request.model.footings.map(f=>({footingId:f.id,objectId:f.objectId,nodeId:f.nodeId,source:src}))};
  const motion=await buildFootingSettlementMotionReference(gross,settlement,settlementReceipt,motionCondition);
  const motionReceipt={...settlementReceipt,motionSHA256:motion.motionSHA256};
  assert.equal((await verifyFootingSettlementMotionReference(motion,motionReceipt)).fileCount,1);
  assert.equal(motion.report.cases.length,2);
  assert.equal(motion.report.rows.length,2*32*12);
  for(const c of motion.report.cases){
   assert.equal(c.status,'fixed-base-motion-sensitivity-only');assert.equal(c.members.length,32);assert.equal(c.reactions.length,4);
   assert.equal(c.zeroRequest.model.footings.length,0);assert.equal(c.motionRequest.model.footings.length,0);
   assert.deepEqual(c.zeroRequest.model.frame.loadCases,c.motionRequest.model.frame.loadCases);
   assert.ok(c.members.some(m=>m.delta.some(x=>Math.abs(x)>100)));
   const a=await assembleMultiSurfaceFrameSystem(c.zeroRequest),ref=motionRowReference(a,c.motionRequest);
   const u=c.shifted.frameNodes.flatMap(n=>n.displacement),reactions=c.shifted.frameNodes.flatMap(n=>n.reaction);
   assert.ok(Math.max(...u.map((v,i)=>Math.abs(v-ref.u[i])))<1e-10);
   assert.ok(Math.max(...reactions.map((v,i)=>Math.abs(v-ref.reaction[i])))/Math.max(1,...ref.reaction.map(Math.abs))<1e-8);
   for(const q of c.binding.endpoints)near(c.shifted.frameNodes.find(n=>n.id===q.nodeId).displacement[2],-q.settlementM,1e-12);
   assert.ok(Math.max(c.shifted.execution.freeBackwardError,c.shifted.execution.forceResidual,c.shifted.execution.momentResidual,c.shifted.execution.energyResidual)<=1e-8);
  }
  const motionPartial=await buildFootingSettlementMotionReference(gross,settlementPartial,{...settlementReceipt,settlementSHA256:settlementPartial.settlementSHA256},{...motionCondition,settlementSHA256:settlementPartial.settlementSHA256});
  assert.equal(motionPartial.report.cases.filter(c=>c.status==='incomplete-settlement-motion-input').length,1);
  assert.equal(motionPartial.report.rows.length,32*12);
  await assert.rejects(()=>buildFootingSettlementMotionReference(gross,settlement,settlementReceipt,{...motionCondition,supports:motionCondition.supports.slice(0,3)}),/Incomplete reviewed/);
  await assert.rejects(()=>buildFootingSettlementMotionReference(gross,settlement,settlementReceipt,{...motionCondition,supports:motionCondition.supports.map((q,i)=>i?q:{...q,nodeId:'unknown'})}),/mismatched/);
  const brokenMotion=structuredClone(motion);brokenMotion.file.content+='tamper';
  await assert.rejects(()=>verifyFootingSettlementMotionReference(brokenMotion,motionReceipt),/Stale or mismatched/);
  if(priorMotionReceipt)await assert.rejects(()=>verifyFootingSettlementMotionReference(motion,priorMotionReceipt),/Stale or mismatched/);
  priorMotionReceipt=motionReceipt;
  priorRcMotionReceipt=(await checkFourStoreySettlementRc(build,height,revision,priorRcMotionReceipt)).receipt;
  console.log('Four-floor settlement motion reference',JSON.stringify({revision,motionSHA256:motion.motionSHA256,rows:motion.report.rows.length,cases:motion.report.cases.map(c=>({caseId:c.caseId,execution:c.shifted.execution,negativeVerticalReactions:c.reactions.filter(v=>v.negativeVerticalReaction).length}))}));


  console.log('Four-floor reviewed differential settlement reference',JSON.stringify({revision,rows:differential.report.rows.map(q=>({pairId:q.pairId,caseId:q.caseId,deltaM:q.deltaM,relativeSlope:q.relativeSlope,status:q.status})),differentialSHA256:differential.differentialSHA256}));


  console.log('Four-floor gross bearing reference',JSON.stringify({revision,rows:bearing.report.rows.length,bearingSHA256:bearing.bearingSHA256}));

  const missing=await buildFootingNetCutHandoff(gross,gb,ga,ledgers.slice(0,-1));
  assert.equal(missing.records.length,7);assert.equal(missing.coverage.filter(v=>v.status==='missing-reviewed-gravity-and-cut-ledger').length,1);
  await assert.rejects(()=>buildFootingNetCutHandoff(gross,gb,ga,[{...ledgers[0],selfWeightFactor:2}]),/not represented exactly/);
  await assert.rejects(()=>buildFootingNetCutHandoff(gross,gb,ga,[{...ledgers[0],caseModelSHA256:'0'.repeat(64)}]),/Stale or unknown/);
  await assert.rejects(()=>buildFootingNetCutHandoff(gross,gb,ga,[{...ledgers[0],punchingBoundsM:[-.5,.2,-.2,.2]}]),/Explicit internal cuts/);
  await assert.rejects(()=>buildFootingNetCutHandoff(gross,binding,ga,ledgers),/Stale or mismatched/);
  console.log('Four-floor net footing cut handoff',JSON.stringify({revision,records:net.records.length,partialRecords:missing.records.length,ledgerSHA256:net.ledgerSHA256,first:net.records[0]}));

  // Strength screening uses the same solved gross/net load ledger and the
  // actual prepared steel geometry, not the older pressure-only trial depth.
  const {buildFootingStrengthScreen}=await import('../../dist/core/structural-detailing/footing-strength-screen.js');
  const strengthTrials=trials.map((t,i)=>({...t,combinationSHA256:gb.combinationSHA256,thicknessMm:i<2?400:200}));
  const strengthLedgers=ledgers.map(l=>{
   const d=l.thicknessM-.07; // 40 mm cover + 12 mm lower bar + 10 mm gap + 8 mm upper radius
   return {...l,punchingBoundsM:[-.1-d,.1+d,-.1-d,.1+d],source:'Explicit public synthetic cut positions at actual upper steel effective depth'};
  });
  const strengthConditions=strengthLedgers.map(l=>({footingId:l.footingId,objectId:l.objectId,caseId:l.caseId,caseModelSHA256:l.caseModelSHA256,combinationSHA256:gb.combinationSHA256,ftDesignPa:1.4e6,fyDesignPa:360e6,shearWidthXM:1,shearWidthYM:1,loadBasis:'reviewed-basic-combination',source:'Explicit synthetic reference material design values and basic combination only; not project approval'}));
  const strength=await buildFootingStrengthScreen(gross,gb,ga,strengthLedgers,strengthTrials,strengthConditions);
  assert.equal(strength.records.length,8);
  assert.ok(strength.coverage.every(v=>v.status==='within-reference-limits'));
  assert.equal(strength.engineeringApproved,false);assert.equal(strength.readyForConstruction,false);assert.equal(strength.quantityRelease,false);
  for(const q of strength.records){
   const f=q.binding.footingId,caseId=q.binding.caseId,h=['F0','F1'].includes(f)?.4:.2;
   const p=(['F0','F1'].includes(f)?8000:4000)*(caseId==='Mixed'?1.5:1);
   assert.equal(q.records.length,4);assert.equal(q.bindingSHA256,await hashJSON(q.binding));
   for(const a of q.records){
    const x=a.face[0]==='X',d=h-(x?.046:.07),As=5*Math.PI*(x?.006:.008)**2,dp=h-.07;
    near(a.depthM,d,1e-10);near(a.steelAreaM2,As,1e-12);
    near(a.flexureDemandNm,.08*p,1e-8);near(a.shearDemandN,.4*p,1e-8);
    near(a.flexureResistanceNm,.9*360e6*d*As,1e-10);
    near(a.shearResistanceN,.7*1.4e6*d,1e-10);
    near(a.punchingDemandUpperN,.4*p,1e-8);near(a.punchingResistanceN,.7*1.4e6*(.2+dp)*dp,1e-10);
    const sideArea=(1-(.2+2*dp)**2)/4;
    near(a.punchingSideAreaM2,sideArea,1e-10);near(a.punchingSideIntegratedN,sideArea*p,1e-8);
    near(a.punchingSideMaxPressureN,sideArea*p,1e-8);
    near(a.punchingSideReferenceRatio,sideArea*p/a.punchingResistanceN,1e-10);
    assert.ok(a.punchingSideMaxPressureN<=a.punchingDemandUpperN);
   }
  }
  const partialStrength=await buildFootingStrengthScreen(gross,gb,ga,strengthLedgers,strengthTrials,strengthConditions.slice(0,-1));
  assert.equal(partialStrength.records.length,7);assert.equal(partialStrength.coverage.filter(v=>v.status==='missing-reviewed-strength-conditions').length,1);
  const overloaded=await buildFootingStrengthScreen(gross,gb,ga,strengthLedgers,strengthTrials,strengthConditions.map((c,i)=>i?c:{...c,ftDesignPa:100,fyDesignPa:100}));
  assert.equal(overloaded.coverage.filter(v=>v.status==='exceeds-reference-limit').length,1);
  await assert.rejects(()=>buildFootingStrengthScreen(gross,gb,ga,strengthLedgers,strengthTrials,[{...strengthConditions[0],caseModelSHA256:'0'.repeat(64)}]),/Stale or unknown strength conditions/);
  await assert.rejects(()=>buildFootingStrengthScreen(gross,gb,ga,strengthLedgers,strengthTrials,[{...strengthConditions[0],loadBasis:'service'}]),/reviewed basic combination/);
  await assert.rejects(()=>buildFootingStrengthScreen(gross,gb,ga,ledgers,strengthTrials,strengthConditions),/punching bounds disagree/);
  await assert.rejects(()=>buildFootingStrengthScreen(gross,gb,ga,strengthLedgers,[{...strengthTrials[0],thicknessMm:300}],strengthConditions),/thickness mismatch/);
  if(priorExpected)await assert.rejects(()=>buildFootingStrengthScreen(gross,gb,ga,strengthLedgers,strengthTrials,[{...strengthConditions[0],combinationSHA256:priorExpected.combinationSHA256}]),/Stale or unknown strength conditions/);
  console.log('Four-floor footing strength screen',JSON.stringify({revision,cases:strength.records.length,faces:strength.records.flatMap(x=>x.records).length,partial:partialStrength.records.length,netSHA256:strength.netSHA256,conditionsSHA256:strength.conditionsSHA256}));


  const {buildFootingScreenedReference,verifyFootingScreenedReference}=await import('../../dist/core/structural-detailing/footing-strength-screen.js');
  const screened=await buildFootingScreenedReference(gross,gb,ga,strengthLedgers,strengthTrials,strengthConditions);
  const screenedReceipt={manifestSHA256:screened.manifestSHA256,combinationSHA256:gb.combinationSHA256};
  assert.equal(screened.files.length,33);
  assert.equal((await verifyFootingScreenedReference(screened,screenedReceipt)).fileCount,33);
  assert.ok(screened.report.coverage.every(h=>h.screenedCases===2&&h.requiredCases===2&&h.strengthStatus==='within-reference-limits'&&h.referenceStatus==='editable-pressure-component-reference'));
  const screenedCalc=JSON.parse(screened.files.find(f=>f.name==='footing-strength/calculation.json').content);
  assert.deepEqual(screenedCalc.strength,strength);
  assert.ok(screened.files.find(f=>f.name==='footing-strength/screen.csv').content.includes('punchingSideAreaM2'));
  assert.ok(screened.files.find(f=>f.name==='footing-strength/calculation.html').content.includes('Side integrated N (witness)'));
  assert.equal(screened.report.strengthSHA256,await hashJSON(strength));
  for(const h of screened.report.coverage){
   const geometry=JSON.parse(screened.files.find(f=>h.fileNames.includes(f.name)&&f.name.endsWith('/geometry.json')).content);
   for(const c of strength.records.filter(q=>q.binding.footingId===h.footingId))assert.equal(c.binding.geometrySHA256,await hashJSON(geometry));
   assert.ok(screened.files.find(f=>h.fileNames.includes(f.name)&&f.name.endsWith('/plan.dxf')).content.includes('REFERENCE ONLY - NOT FOR CONSTRUCTION'));
  }
  const partialScreened=await buildFootingScreenedReference(gross,gb,ga,strengthLedgers,strengthTrials,strengthConditions.slice(0,-1));
  assert.equal(partialScreened.report.coverage.filter(h=>h.strengthStatus==='incomplete-strength-screen').length,1);
  assert.equal(partialScreened.report.coverage.reduce((n,h)=>n+h.screenedCases,0),7);
  assert.equal(partialScreened.report.quantityRelease,false);
  const overloadedScreened=await buildFootingScreenedReference(gross,gb,ga,strengthLedgers,strengthTrials,strengthConditions.map((c,i)=>i?c:{...c,ftDesignPa:100,fyDesignPa:100}));
  assert.equal(overloadedScreened.report.coverage.filter(h=>h.strengthStatus==='exceeds-reference-limit').length,1);
  const broken=structuredClone(screened);broken.files.find(f=>f.name==='footing-strength/calculation.html').content+='tamper';
  await assert.rejects(()=>verifyFootingScreenedReference(broken,screenedReceipt),/file bytes mismatch/);
  if(priorScreenedReceipt)await assert.rejects(()=>verifyFootingScreenedReference(screened,priorScreenedReceipt),/Stale or mismatched/);
  priorScreenedReceipt=screenedReceipt;

  // Three mandatory minimum detailing screens using the actual drawn bars.
  // Synthetic inputs only: grade and blinding are explicit, not inferred.
  const {buildFootingDetailedReference,verifyFootingDetailedReference,evaluateFootingMinimumDetailing}=await import('../../dist/core/structural-detailing/footing-strength-screen.js');
  const detailing=strengthTrials.slice(0,3).map((t,i)=>({footingId:t.footingId,objectId:t.objectId,combinationSHA256:gb.combinationSHA256,concreteGradeMPa:i===1?20:25,hasConcreteBlinding:true,source:'Explicit synthetic grade and blinding condition, not real design'}));
  const detailed=await buildFootingDetailedReference(gross,gb,ga,strengthLedgers,strengthTrials,strengthConditions,detailing);
  const detailReceipt={manifestSHA256:detailed.manifestSHA256,combinationSHA256:gb.combinationSHA256};
  assert.equal(detailed.files.length,36);
  assert.equal((await verifyFootingDetailedReference(detailed,detailReceipt)).fileCount,36);
  assert.deepEqual(detailed.report.detailing.map(v=>v.status),['below-detailing-minimum','below-detailing-minimum','within-three-minima','missing-reviewed-minimum-detailing']);
  assert.equal(detailed.report.engineeringApproved,false);
  assert.equal(detailed.report.quantityRelease,false);
  for(const row of detailed.report.detailing.slice(0,3)){
   const i=G.model.footings.findIndex(f=>f.id===row.footingId),h=i<2?400:200;
   const host=detailed.report.coverage.find(v=>v.footingId===row.footingId);
   const bars=JSON.parse(detailed.files.find(v=>host.fileNames.includes(v.name)&&v.name.endsWith('/geometry.json')).content);
   assert.equal(row.binding.geometrySHA256,await hashJSON(bars));
   assert.equal(row.bindingSHA256,await hashJSON(row.binding));
   near(row.axes[0].ratio,5*Math.PI*6**2/(1000*h),1e-12);
   near(row.axes[1].ratio,5*Math.PI*8**2/(1000*h),1e-12);
   near(row.axes[0].bottomCoverMm,40,1e-10);near(row.axes[1].bottomCoverMm,62,1e-10);
   const noBlinding=evaluateFootingMinimumDetailing(G.model.footings[i],strengthTrials[i],bars,{...detailing[i],hasConcreteBlinding:false});
   assert.equal(noBlinding.status,'below-detailing-minimum');
   assert.ok(noBlinding.axes.every(a=>!a.coverMeetsMinimum));
  }
  const detailBroken=structuredClone(detailed);detailBroken.files.find(f=>f.name==='footing-detailing/minimum.csv').content+='tamper';
  await assert.rejects(()=>verifyFootingDetailedReference(detailBroken,detailReceipt),/file bytes mismatch/);
  if(priorDetailedReceipt)await assert.rejects(()=>verifyFootingDetailedReference(detailed,priorDetailedReceipt),/Stale or mismatched/);
  priorDetailedReceipt=detailReceipt;
  await assert.rejects(()=>buildFootingDetailedReference(gross,gb,ga,strengthLedgers,strengthTrials,strengthConditions,[{...detailing[0],combinationSHA256:'0'.repeat(64)}]),/Stale or unknown minimum detailing/);
  console.log('Four-floor minimum footing detailing',JSON.stringify({revision,manifestSHA256:detailed.manifestSHA256,rows:detailed.report.detailing.map(v=>({footingId:v.footingId,status:v.status,axes:v.axes??null}))}));


  const trialPartial=await buildFootingStripTrial(r,binding,assignments,trials.slice(0,3));
  assert.equal(trialPartial.geometry.length,30);assert.equal(trialPartial.records.length,24);
  assert.equal(trialPartial.coverage[3].status,'missing-explicit-strip-trial');
  if(priorExpected)await assert.rejects(()=>buildFootingStripTrial(r,binding,assignments,[{...trials[0],combinationSHA256:priorExpected.combinationSHA256}]),/Stale or unknown footing trial/);
  console.log('Four-floor footing bottom steel trial',JSON.stringify({revision,records:strip.records.length,bars:strip.geometry.length,mass,maxResidual:Math.max(...strip.records.map(v=>v.witness.maxScaledResidual)),pressureSHA256:strip.pressureSHA256,trialSHA256:strip.trialSHA256}));
  const partial=await buildFootingPressureHandoff(r,binding,assignments.slice(0,3));
  assert.equal(partial.records.length,24);assert.equal(partial.coverage[3].status,'missing-reviewed-column-faces');
  await assert.rejects(()=>buildFootingPressureHandoff(r,binding,[{...assignments[0],supportMemberId:'C1_1'}]),/Explicit connected vertical support/);
  if(priorExpected)await assert.rejects(()=>buildFootingPressureHandoff(r,priorExpected,assignments),/Stale or mismatched/);
  priorExpected=binding;
  console.log('Four-floor pressure face handoff',JSON.stringify({revision,faces:handoff.records.length,partialFaces:partial.records.length,combinationSHA256:binding.combinationSHA256,first:handoff.records[0]}));
  for(let i=0;i<r.results.length;i++){
   const x=r.results[i].result,scale=i?1.5:1;
   // Per storey: 2 x 1 kN nodal + 1 kPa x 4 m² plate.
   // Symmetric axial patch: base settlement = 4 kN / 20 MN/m;
   // column storey forces 4,3,2,1 kN, EA = 3 GN.
   const expectedReaction=24000*scale,expectedTop=-(.0002+height*10000/3e9)*scale;
   const reaction=x.footings.reduce((s,f)=>s+f.centerReaction[0],0);
   const top=x.frameNodes.filter(n=>n.id.startsWith('N4_'));
   const maxTopErrorM=Math.max(...top.map(n=>Math.abs(n.displacement[2]-expectedTop)));
   assert.deepEqual(x.scope,{frameNodes:20,frameMembers:32,plateComponents:4,wallComponents:4,footings:4,loadCases:1});
   assert.equal(top.length,4);assert.ok(Math.abs(reaction-expectedReaction)<=1e-4);
   assert.ok(maxTopErrorM<=1e-10);
   assert.ok(Math.max(x.execution.freeBackwardError,x.execution.forceResidual,x.execution.momentResidual,x.execution.energyResidual)<=1e-8);
   assert.ok(x.footings.every(f=>f.pressurePa.every(p=>p>0)));
   assert.equal(x.engineeringApproved,false);assert.equal(x.readyForConstruction,false);
   console.log('Four-floor coupled replay',JSON.stringify({revision,height,case:i?'Mixed':'Base',scope:x.scope,reaction,expectedReaction,expectedTop,maxTopErrorM,execution:x.execution}));
  }
 }
});

// Independent non-square pressure partition and invalid geometry regression.
test('fully internal punching cone side areas and affine resultants',async()=>{
 const {evaluateInternalPunchingSideAreas}=await import('../../dist/core/structural-detailing/footing-strength-screen.js');
 const L=2,B=3,cone=[-.45,.45,-.55,.55],q0=10000,ax=1100,ay=-1300;
 const corners=[-1,1].flatMap(x=>[-1,1].map(y=>q0+ax*x*L/2+ay*y*B/2));
 const rows=evaluateInternalPunchingSideAreas(L,B,cone,corners);
 for(let i=0;i<4;i++){
  const end=i<2?L/2:B/2,start=i<2?cone[1]:cone[3],n=100000,ds=(end-start)/n,sign=i%2?1:-1;
  let area=0,force=0;
  for(let j=0;j<n;j++){
   const u=start+(j+.5)*ds,w=2*Math.min(i<2?B/2:L/2,(i<2?cone[3]:cone[1])+u-start);
   area+=w*ds;force+=w*ds*(q0+sign*u*(i<2?ax:ay));
  }
  near(rows[i].areaM2,area,1e-8);near(rows[i].integratedNetForceN,force,1e-8);
  assert.ok(rows[i].integratedNetForceN<=rows[i].maximumPressureDemandN);
 }
 near(rows.reduce((s,r)=>s+r.areaM2,0),L*B-.9*1.1,1e-10);
 near(rows.reduce((s,r)=>s+r.integratedNetForceN,0),q0*(L*B-.9*1.1),1e-8);
 assert.throws(()=>evaluateInternalPunchingSideAreas(L,B,[-1,.45,-.55,.55],corners),/internal/);
 assert.throws(()=>evaluateInternalPunchingSideAreas(L,B,[-.4,.45,-.55,.55],corners),/Centred/);
 assert.throws(()=>evaluateInternalPunchingSideAreas(L,B,cone,[1,1,1,2]),/Affine/);
 assert.throws(()=>evaluateInternalPunchingSideAreas(L,B,cone,[1,0,1,1]),/Invalid/);
});

test('characteristic gross bearing pressures: independent force/moment and invalid inputs',async()=>{
 const {evaluateFootingBearingPressure}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
 const q=evaluateFootingBearingPressure(2,3,[70000,100000,100000,130000],600000,110000);
 near(q.meanPa,600000/6,1e-10);
 near(q.maxPa,600000/6+30000/(3*2**2/6)+45000/(2*3**2/6),1e-10);
 assert.equal(q.status,'within-two-bearing-limits');
 const peak=evaluateFootingBearingPressure(2,3,[70000,100000,100000,130000],600000,105000);
 assert.equal(peak.meanWithinLimit,true);assert.equal(peak.maxWithinLimit,false);
 assert.equal(peak.status,'exceeds-bearing-limit');
 assert.throws(()=>evaluateFootingBearingPressure(2,3,[0,1,1,2],6,100),/full-contact/);
 assert.throws(()=>evaluateFootingBearingPressure(2,3,[1,2,3,5],16.5,100),/Affine/);
 assert.throws(()=>evaluateFootingBearingPressure(2,3,[100,100,100,100],500,100),/resultant mismatch/);
 assert.throws(()=>evaluateFootingBearingPressure(2,3,[100,100,100,100],600,0),/positive|Positive/);
});

test('layered settlement reference independent exponential stress quadrature and rejection',async()=>{
 const {evaluateFootingLayerSettlement}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
 const z=[1,3,5],mods=[1e7,2e7,3e7],layers=z.map((d,i)=>({bottomDepthM:d,compressionModulusPa:mods[i],meanInfluence:2*(1-Math.exp(-d/2))/d,source:src}));
 const q=evaluateFootingLayerSettlement(2,3,[100000,100000,100000,100000],600000,20000,layers,1.1,5,.02);
 let ref=0,prev=0;
 for(let i=0;i<z.length;i++){const dz=(z[i]-prev)/100000;for(let j=0;j<100000;j++)ref+=80000*Math.exp(-(prev+(j+.5)*dz)/2)/mods[i]*dz;prev=z[i];}
 near(q.settlementM,1.1*ref,1e-8);
 assert.equal(q.status,'within-reviewed-settlement-limit');
 assert.equal(evaluateFootingLayerSettlement(2,3,Array(4).fill(100000),600000,20000,layers,1.1,5,.005).status,'exceeds-reviewed-settlement-limit');
 assert.throws(()=>evaluateFootingLayerSettlement(2,3,[70000,100000,100000,130000],600000,20000,layers,1.1,5,.02),/Uniform gross/);
 assert.throws(()=>evaluateFootingLayerSettlement(2,3,Array(4).fill(100000),600000,100000,layers,1.1,5,.02),/unloading/);
 assert.throws(()=>evaluateFootingLayerSettlement(2,3,Array(4).fill(100000),600000,20000,layers,1.1,6,.02),/depth/);
});

test('explicit adjacent foundation differential settlement: independent millimetre reference and invalid inputs',async()=>{
 const {evaluateFootingDifferentialSettlement}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
 for(const [a,b,d,l] of [[.011,.017,3,.002],[.011,.017,3,.001],[.017,.011,3,.002],[.011,.011,2,.001],[.004,.014,5,.0021],[.011,.017000001,3,.002]]){
  const q=evaluateFootingDifferentialSettlement(a,b,d,l),mm=Math.abs(b*1000-a*1000);
  if(mm===0)assert.equal(q.ratio,0);else near(q.ratio,mm/(l*d*1000),1e-12);
  assert.equal(q.status,mm<=l*d*1000?'within-reviewed-differential-limit':'exceeds-reviewed-differential-limit');
  assert.equal(q.engineeringApproved,false);
 }
 for(const x of [[-1,0,2,.002],[0,0,0,.002],[0,0,2,0],[NaN,0,2,.002],[0,1,1e-320,.002],[0,0,Infinity,.002]])assert.throws(()=>evaluateFootingDifferentialSettlement(...x),/Invalid|Nonfinite/);
});

test('whole-model settlement plane: analytic affine and orthogonal warp references',async()=>{
 const {evaluateFootingSettlementPlane}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
 const xy=[[-2,-3],[2,-3],[2,3],[-2,3]], make=(warp=0,shift=0)=>xy.map(([x,y])=>({xM:x+shift,yM:y-shift,settlementM:.02+.001*x-.002*y+warp*Math.sign(x*y)}));
 for(const shift of [0,1e6])for(const warp of [0,.004]){
  const q=evaluateFootingSettlementPlane(make(warp,shift),.003,.002);
  near(q.slopeX,.001,1e-10);near(q.slopeY,-.002,1e-10);near(q.slope,Math.sqrt(5)*.001,1e-10);
  assert.ok(Math.abs(q.maxResidualM-warp)<1e-12);assert.ok(Math.abs(q.rmsResidualM-warp)<1e-12);
  assert.equal(q.status,warp?'nonplanar-settlement-reference':'within-reviewed-plane-reference-limits');
  assert.equal(q.engineeringApproved,false);
 }
 assert.equal(evaluateFootingSettlementPlane(make(),.001,.002).status,'exceeds-reviewed-plane-slope-limit');
 for(const p of [[],make().slice(0,2),[...make().slice(0,3),make()[0]],make().map(p=>({...p,yM:0})),make().map(p=>({...p,settlementM:-1}))])assert.throws(()=>evaluateFootingSettlementPlane(p,.003,.002),/required|Duplicate|Degenerate|Invalid/);
 assert.throws(()=>evaluateFootingSettlementPlane(make(),0,.002),/positive limits/);
});

import {assembleMultiSurfaceFrameSystem,solveMultiSurfaceFramePrescribedMotion} from '../../dist/core/structural/multi-surface-frame.js';
async function motionReferenceFixture(shifts,loaded=true){
 const p=multiFixture();p.model.footings=[];
 p.model.frame.nodes.filter(n=>n.id.startsWith('B')).forEach((n,i)=>{n.prescribed=[0,0,shifts[i],0,0,0];});
 if(!loaded){p.model.frame.loadCases[0].nodalLoads=[];p.model.plates.forEach(x=>x.model.elements.forEach(e=>e.pressurePa=0));}
 p.expectedModelSHA256=await hashJSON(p.model);return p;
}
// Independent full-row constrained Gaussian elimination (not the production reduced SPD solve).
function motionRowReference(a,p){
 const n=a.nd,known=new Map();p.model.frame.nodes.forEach((node,i)=>node.restraints.forEach((v,j)=>{if(v)known.set(6*i+j,node.prescribed?.[j]??0);}));
 for(let i=6*p.model.frame.nodes.length;i<n;i++)if(a.fixed[i])known.set(i,0);
 const mat=a.S.map((row,i)=>{const v=known.has(i)?Array.from({length:n},(_,j)=>i===j?1:0):Array.from(row);const rhs=known.has(i)?known.get(i):a.F[i];const scale=Math.max(...v.map(Math.abs));return [...v.map(x=>x/scale),rhs/scale];});
 for(let k=0;k<n;k++){let q=k;for(let i=k+1;i<n;i++)if(Math.abs(mat[i][k])>Math.abs(mat[q][k]))q=i;assert.ok(Math.abs(mat[q][k])>1e-14);[mat[k],mat[q]]=[mat[q],mat[k]];for(let i=k+1;i<n;i++){const f=mat[i][k]/mat[k][k];for(let j=k;j<=n;j++)mat[i][j]-=f*mat[k][j];}}
 const u=Array(n).fill(0);for(let i=n-1;i>=0;i--)u[i]=(mat[i][n]-mat[i].slice(i+1,n).reduce((s,x,j)=>s+x*u[i+1+j],0))/mat[i][i];
 const reaction=a.S.map((row,i)=>known.has(i)?row.reduce((s,x,j)=>s+x*u[j],-a.F[i]):0);return {u,reaction};
}
async function checkMultiSurfacePrescribedMotion(){
 const zero=await motionReferenceFixture([0,0,0,0]),old=await solveMultiSurfaceFrame(zero),uniform=await motionReferenceFixture([-.003,-.003,-.003,-.003]),shifted=await solveMultiSurfaceFramePrescribedMotion(uniform);
 let rigidDisplacementErrorM=0,rigidEndForceError=0;
 for(let i=0;i<old.frameNodes.length;i++)for(let j=0;j<6;j++)rigidDisplacementErrorM=Math.max(rigidDisplacementErrorM,Math.abs(shifted.frameNodes[i].displacement[j]-old.frameNodes[i].displacement[j]-(j===2?-.003:0)));
 for(let i=0;i<old.frameMembers.length;i++)for(let j=0;j<12;j++)rigidEndForceError=Math.max(rigidEndForceError,Math.abs(shifted.frameMembers[i].localEndForces[j]-old.frameMembers[i].localEndForces[j]));
 assert.ok(rigidDisplacementErrorM<1e-10);assert.ok(rigidEndForceError<1e-4);assert.equal(shifted.status,'candidate-static-prescribed-support');
 const cases=[];for(const loaded of [true,false]){
  const p=await motionReferenceFixture([-.002,-.001,-.003,-.0015],loaded),z=structuredClone(p);z.model.frame.nodes.forEach(n=>{if(n.prescribed)n.prescribed=n.prescribed.map(()=>0);});z.expectedModelSHA256=await hashJSON(z.model);
  const a=await assembleMultiSurfaceFrameSystem(z),ref=motionRowReference(a,p),res=await solveMultiSurfaceFramePrescribedMotion(p);
  const disp=res.frameNodes.flatMap(n=>n.displacement),reactions=res.frameNodes.flatMap(n=>n.reaction),maxDisp=Math.max(...disp.map((v,i)=>Math.abs(v-ref.u[i]))),maxReaction=Math.max(...reactions.map((v,i)=>Math.abs(v-ref.reaction[i]))),scale=Math.max(1,...ref.reaction.map(Math.abs));
  assert.ok(maxDisp<1e-10);assert.ok(maxReaction/scale<1e-8);assert.ok(Math.max(res.execution.freeBackwardError,res.execution.forceResidual,res.execution.momentResidual,res.execution.energyResidual)<=1e-8);
  assert.ok(res.frameMembers.some((m,i)=>Math.max(...m.localEndForces.map((v,j)=>Math.abs(v-(loaded?old.frameMembers[i].localEndForces[j]:0))))>100));assert.equal(res.engineeringApproved,false);assert.equal(res.readyForConstruction,false);
  assert.notEqual(res.modelSHA256,old.modelSHA256);assert.equal(res.prescribedSupports.length,4);
  for(const s of res.surfaces)for(const n of s.nodes){const c=s.connections.find(x=>x.surfaceNodeId===n.id);if(c){const f=res.frameNodes.find(x=>x.id===c.frameNodeId);assert.ok(Math.abs(n.localDisplacement[s.type==='plate'?0:1]-(s.type==='plate'?-1:1)*f.displacement[2])<1e-12);}}
  cases.push({loaded,maxDisp,maxReaction,maxRelativeReactionError:maxReaction/scale,execution:res.execution,baseReactionsN:res.frameNodes.filter(n=>n.id.startsWith('B')).map(n=>n.reaction[2]),maxMemberForce:Math.max(...res.frameMembers.flatMap(m=>m.localEndForces.map(Math.abs)))});
  p.model.frame.nodes[0].prescribed[2]-=.001;await assert.rejects(()=>solveMultiSurfaceFramePrescribedMotion(p),/binding/);
 }
 const noLoad=await motionReferenceFixture([-.003,-.003,-.003,-.003],false),rigid=await solveMultiSurfaceFramePrescribedMotion(noLoad),rigidUnloadedForce=Math.max(...rigid.frameMembers.flatMap(m=>m.localEndForces.map(Math.abs)));assert.ok(rigidUnloadedForce<1e-4);
 await assert.rejects(()=>solveMultiSurfaceFrame(uniform),/prescribed motion/);await assert.rejects(()=>assembleMultiSurfaceFrameSystem(uniform),/prescribed motion/);
 const soil=multiFixture();soil.model.frame.nodes[0].prescribed=[0,0,-.001,0,0,0];soil.expectedModelSHA256=await hashJSON(soil.model);await assert.rejects(()=>solveMultiSurfaceFramePrescribedMotion(soil),/without Winkler/);
 const invalid=await motionReferenceFixture([0,0,0,0]);invalid.model.frame.nodes.find(n=>n.id==='T0').prescribed=[0,0,-.001,0,0,0];invalid.expectedModelSHA256=await hashJSON(invalid.model);await assert.rejects(()=>solveMultiSurfaceFramePrescribedMotion(invalid));
 return {rigidDisplacementErrorM,rigidEndForceError,rigidUnloadedForce,cases};
}
test('explicit fixed-base support motion: rigid translations, differential motion independent full-row solve, shared compatibility, stale and Winkler rejection',async()=>{console.log('prescribed motion reference',await checkMultiSurfacePrescribedMotion());});

async function checkFourStoreySettlementRc(build,height,revision,prior){
 const {solveMultiSurfaceLoadCombinations}=await import('../../dist/core/structural/multi-surface-load-combinations.js');
 const {buildFootingSettlementReference,buildFootingSettlementMotionReference}=await import('../../dist/core/structural-detailing/footing-net-cut.js');
 const {buildRcSettlementMotionReference,verifyRcSettlementMotionReference}=await import('../../dist/core/structural-detailing/rc-multi-surface-frame-replay.js');
 const G=await build(height,revision,1),Q=await build(height,revision,2);
 // Separate fixture: existing axial patch uses non-rectangular equivalent I.
 // Keep its original regression unchanged; explicitly bind a 400x250 section here.
 for(const p of [G,Q]){
  const s=p.model.frame.sections[0];s.A=.4*.25;s.Iy=.4*.25**3/12;s.Iz=.25*.4**3/12;
  for(const [i,f] of p.model.footings.entries())p.model.frame.loadCases[0].nodalLoads.push({nodeId:f.nodeId,forces:[0,0,i<2?-8000:-4000],moments:[0,0,0]});
  p.expectedModelSHA256=await hashJSON(p.model);
 }
 const request={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request:G},{id:'Q',source:src,request:Q}],combinations:[{id:'Base',source:src,factors:[{caseId:'G',factor:1},{caseId:'Q',factor:0}]},{id:'Mixed',source:src,factors:[{caseId:'G',factor:.5},{caseId:'Q',factor:.5}]}]};
 const gross=await solveMultiSurfaceLoadCombinations(request),combinationSHA256=await hashJSON(gross),binding={sourceRevision:revision,sourceModelSHA256:gross.sourceModelSHA256,combinationSHA256};
 const assignments=G.model.footings.map((f,i)=>({footingId:f.id,objectId:f.objectId,supportMemberId:'C1_'+i,faceOffsetsM:[-.125,.125,-.2,.2],source:src,combinationSHA256}));
 const ledgers=gross.results.flatMap(e=>G.model.footings.map((f,i)=>({footingId:f.id,objectId:f.objectId,caseId:e.id,caseModelSHA256:e.result.modelSHA256,combinationSHA256,thicknessM:i<2?.4:.2,unitWeightNPerM3:20000,selfWeightFactor:1,otherUniformDownPa:0,shearOffsetsM:[-.25,.25,-.25,.25],punchingBoundsM:[-.2,.2,-.24,.24],source:src})));
 const soil=ledgers.map(l=>({footingId:l.footingId,objectId:l.objectId,caseId:l.caseId,caseModelSHA256:l.caseModelSHA256,combinationSHA256,loadBasis:'reviewed-quasi-permanent-combination',grossGravityComplete:true,initialOverburdenPa:2000,layers:[{bottomDepthM:1,compressionModulusPa:1e7,meanInfluence:.8,source:src},{bottomDepthM:3,compressionModulusPa:2e7,meanInfluence:.4,source:src}],psi:1.1,depthM:3,limitM:.01,source:src}));
 async function getMotion(conditions){
  const settlement=await buildFootingSettlementReference(gross,binding,assignments,ledgers,conditions),receipt={combinationSHA256,settlementSHA256:settlement.settlementSHA256};
  const motion=await buildFootingSettlementMotionReference(gross,settlement,receipt,{basis:'reviewed-fixed-base-vertical-motion-replacement',source:src,...receipt,supports:G.model.footings.map(f=>({footingId:f.id,objectId:f.objectId,nodeId:f.nodeId,source:src}))});
  return {motion,expected:{...receipt,motionSHA256:motion.motionSHA256}};
 }
 const {motion,expected}=await getMotion(soil);
 const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:20,depthMm:20,source:src}))};
 const members=G.model.frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
 const condition={basis:'reviewed-quasi-permanent-settlement-sensitivity-only',source:src,motionSHA256:motion.motionSHA256,members};
 const pkg=await buildRcSettlementMotionReference(motion,expected,condition),receipt={sourceRevision:revision,sourceModelSHA256:gross.sourceModelSHA256,motionSHA256:motion.motionSHA256,rcMotionSHA256:pkg.rcMotionSHA256};
 assert.equal(pkg.report.records.length,256);assert.equal(pkg.report.coverage.length,64);
 assert.equal((await verifyRcSettlementMotionReference(pkg,receipt)).fileCount,1);
 assert.equal(pkg.report.readyForConstruction,false);assert.equal(pkg.report.quantityRelease,false);
 let maxIndependent=0,maxResidual=0,witnesses=0,shiftedWitnesses=0,maxDeltaKNm=0;
 for(const row of pkg.report.records){
  const a=row.frameActionsSI;
  assert.ok(Math.abs(row.demand.axialKN+a.N/1000)<1e-10);
  assert.ok(Math.abs(row.demand.momentXKNm+a.My/1000)<1e-10);
  assert.ok(Math.abs(row.demand.momentYKNm-a.Mz/1000)<1e-10);
  if(row.state==='settled-motion'){
   const zero=pkg.report.records.find(v=>v.caseId===row.caseId&&v.memberId===row.memberId&&v.station===row.station&&v.state==='zero-motion');
   maxDeltaKNm=Math.max(maxDeltaKNm,Math.abs(row.demand.momentXKNm-zero.demand.momentXKNm),Math.abs(row.demand.momentYKNm-zero.demand.momentYKNm));
  }
  if(!row.sectionalCheck.converged){assert.equal(row.sectionalCheck.witness,null);continue;}
  witnesses++;if(row.state==='settled-motion')shiftedWitnesses++;
  const demand=[row.demand.axialKN,row.demand.momentXKNm,row.demand.momentYKNm],ind=rcIndependent(section,row.sectionalCheck.witness.strain,160);
  maxIndependent=Math.max(maxIndependent,...ind.map((v,i)=>Math.abs(v-demand[i])/Math.max(1,Math.abs(demand[i]))));
  maxResidual=Math.max(maxResidual,row.sectionalCheck.maxScaledResidual);
 }
 const failed=pkg.report.records.filter(v=>!v.sectionalCheck.converged).map(v=>[v.caseId,v.memberId,v.station,v.state,v.sectionalCheck.maxScaledResidual]);
 assert.equal(witnesses,256,'Fixed synthetic four-storey witness regression: '+JSON.stringify(failed));assert.equal(shiftedWitnesses,128);
 assert.ok(maxDeltaKNm>.1);assert.ok(maxIndependent<.003);assert.ok(maxResidual<=1e-8);
 assert.equal(pkg.file.content.trimEnd().split('\r\n').length,257);
 const altered=structuredClone(pkg);altered.file.content+='tamper';await assert.rejects(()=>verifyRcSettlementMotionReference(altered,receipt),/Stale or mismatched/);
 if(prior)await assert.rejects(()=>verifyRcSettlementMotionReference(pkg,prior),/Stale or mismatched/);
 await assert.rejects(()=>buildRcSettlementMotionReference(motion,expected,{...condition,basis:'reviewed-basic-combination'}),/sensitivity only/);
 await assert.rejects(()=>buildRcSettlementMotionReference(motion,expected,{...condition,members:[{...members[0],objectId:'wrong'}]}),/identity mismatch/);
 const partial=await getMotion(soil.slice(0,-1)),p=await buildRcSettlementMotionReference(partial.motion,partial.expected,{...condition,motionSHA256:partial.motion.motionSHA256,members:members.slice(0,1)});
 assert.equal(p.report.records.length,4);assert.equal(p.report.coverage.length,64);assert.equal(p.report.coverage.filter(x=>x.status==='missing-explicit-section-mapping').length,31);
 const blocked=p.report.coverage.filter(x=>x.status==='missing-settlement-motion');assert.equal(blocked.length,32);assert.equal(blocked.filter(x=>x.missingSectionMapping).length,31);
 assert.equal(new Set(blocked.map(x=>x.objectId)).size,32);assert.ok(blocked.every(x=>x.actionCount===0));
 const none=await getMotion([]),noCondition={...condition,motionSHA256:none.motion.motionSHA256,members:members.slice(0,1)};
 const allBlocked=await buildRcSettlementMotionReference(none.motion,none.expected,noCondition);
 assert.equal(allBlocked.report.records.length,0);assert.equal(allBlocked.report.coverage.length,64);assert.ok(allBlocked.report.coverage.every(x=>x.status==='missing-settlement-motion'&&x.actionCount===0));
 assert.equal(allBlocked.report.coverage.filter(x=>x.missingSectionMapping).length,62);
 await assert.rejects(()=>buildRcSettlementMotionReference(none.motion,none.expected,{...noCondition,members:[{...members[0],objectId:'wrong'}]}),/identity mismatch/);
 const legacy=structuredClone(none.motion);for(const c of legacy.report.cases){delete c.binding.memberInventory;c.bindingSHA256=await hashJSON(c.binding);}
 legacy.motionSHA256=await hashJSON({report:legacy.report,file:legacy.file});
 await assert.rejects(()=>buildRcSettlementMotionReference(legacy,{...none.expected,motionSHA256:legacy.motionSHA256},{...noCondition,motionSHA256:legacy.motionSHA256}),/rebuild older motion package/);
 // Review output must retain missing objects when actions CSV is empty or partial.
 const {buildRcSettlementReviewReference,verifyRcSettlementReviewReference}=await import('../../dist/core/structural-detailing/rc-multi-surface-frame-replay.js');
 const receiptOf=v=>({sourceRevision:revision,sourceModelSHA256:gross.sourceModelSHA256,motionSHA256:v.report.motionSHA256,rcMotionSHA256:v.rcMotionSHA256});
 for(const [v,expectedCounts] of [[pkg,[64,256,0,0,64]],[p,[64,4,32,62,1]],[allBlocked,[64,0,64,62,0]]]){
  const e=receiptOf(v),review=await buildRcSettlementReviewReference(v,e),s=review.report.summary;
  assert.deepEqual([s.objectCases,s.actionRecords,s.missingMotion,s.missingSection,s.witnessedObjectCases+s.unprovenObjectCases],expectedCounts);
  assert.equal(review.report.readyForConstruction,false);assert.equal(review.report.quantityRelease,false);
  assert.equal(review.files[0].sha256,v.file.sha256);
  const csv=review.files[1].content.trimEnd().split('\r\n');assert.equal(csv.length,65);
  assert.equal(review.report.rows.filter(r=>r.actionCount===0).every(r=>r.maxResidual===null&&r.unproven===null),true);
  assert.equal((await verifyRcSettlementReviewReference(review,v,{...e,reviewSHA256:review.reviewSHA256})).fileCount,2);
  const changed=structuredClone(review);changed.files[1].content+='tamper';
  await assert.rejects(()=>verifyRcSettlementReviewReference(changed,v,{...e,reviewSHA256:review.reviewSHA256}),/Stale or mismatched/);
  if(prior)await assert.rejects(()=>buildRcSettlementReviewReference(v,prior),/Stale or mismatched/);
 }
 const stats={revision,height,witnesses,shiftedWitnesses,unproven:256-witnesses,maxIndependent,maxResidual,maxDeltaKNm,rows:pkg.report.records.length,rcMotionSHA256:pkg.rcMotionSHA256,csvBytes:pkg.file.bytes};
 console.log('Four-storey RC settlement sensitivity',JSON.stringify(stats));return {receipt,stats};
}

test('RC near-origin inverse: manufactured biaxial fields, preserved physical gates and independent witness integration',async()=>{
 const {solveRcBiaxialDemand}=await import('../../dist/core/structural-detailing/rc-biaxial-demand.js');
 const {evaluateRcBiaxialStrain}=await import('../../dist/core/structural-detailing/rc-biaxial-strain.js');
 const source='Public synthetic near-origin inverse',section={widthMm:400,depthMm:250,source,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source},patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:20,depthMm:20,source}))};
 function make(z){
  const strain={center:.001*z[0],gradientXPerMm:.001*z[1]/200,gradientYPerMm:.001*z[2]/125,source};
  const v=evaluateRcBiaxialStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,strain});
  return {format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'B',objectId:'OB',sourceResultSHA256:'a'.repeat(64),section,demand:{axialKN:v.axialKN,momentXKNm:v.momentXKNm,momentYKNm:v.momentYKNm,source}};
 }
 let witnesses=0,unproven=0,maxIndependent=0;
 for(const mag of [1e-8,3e-8,1e-7,3e-7,1e-6,1e-5,.001,.1,1])for(const a of [-.5,0,.5])for(const b of [-1,1])for(const c of [-.7,.7]){
  const z=[mag*a,mag*b,mag*c],q=make(z),r=await solveRcBiaxialDemand(q);
  assert.equal(r.tolerance,1e-8);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
  if(!r.converged){unproven++;assert.equal(r.witness,null);assert.equal(r.status,'equilibrium-not-demonstrated');continue;}
  witnesses++;assert.ok(r.maxScaledResidual<=1e-8);
  const target=[q.demand.axialKN,q.demand.momentXKNm,q.demand.momentYKNm],ind=rcIndependent(section,r.witness.strain,320);
  maxIndependent=Math.max(maxIndependent,...ind.map((v,i)=>Math.abs(v-target[i])/Math.max(1,Math.abs(target[i]))));
 }
 assert.ok(witnesses>=100);assert.equal(witnesses+unproven,108);assert.ok(maxIndependent<.003);
 for(const z of [[-5e-9,-1e-8,-7e-9],[-5e-9,-1e-8,7e-9],[-5e-9,1e-8,-7e-9],[-5e-9,1e-8,7e-9],[0,-1e-8,-7e-9]])assert.ok((await solveRcBiaxialDemand(make(z))).converged);
 const q=make([0,0,0]);q.demand.axialKN=1e9;const negative=await solveRcBiaxialDemand(q);assert.equal(negative.converged,false);assert.equal(negative.witness,null);
 console.log('near-origin RC independent witness checks',{witnesses,unproven,maxIndependent});
});

import {buildBuildingReview,reviewServiceOpenings} from '../../dist/core/structural/building-review.js';
import {previewStructuralWorkflow as buildingPreview} from '../../dist/core/project-structural-workflow.js';

function coupledBuildingPacket({request,review,frame,sources}){
  const conditions={expectedAuditSHA256:review.expectedAuditSHA256,
    frame:{id:frame.id,units:frame.units,basis:frame.basis,materials:frame.materials,sections:frame.sections},
    memberProperties:frame.members.map(m=>({objectId:m.objectId,materialId:m.materialId,sectionId:m.sectionId,source:src})),
    zeroPrescribedSource:src,cases:request.cases.map(c=>{
      const m=c.request.model;
      return {id:c.id,source:c.source,loadCase:{...m.frame.loadCases[0],id:c.id},
        plates:m.plates,walls:m.walls,footings:m.footings};
    }),combinations:request.combinations};
  return {review,conditions,geometrySources:sources};
}

test('building review retains excluded column, authored slab hole, room and every unknown support',async()=>{
  const {workspace}=await reviewedBoundWallsFixture(),p=workspace.project;
  const column=p.bim.elements.find(o=>o.category==='column');
  column.properties=[{set:'TA_SourceCandidate',name:'SolverEligible',type:'boolean',value:false}];
  const a=p.bim.authoring,levelId=p.levels[0].id;
  a.slabs.push({id:'AUTH-PL',name:'Public slab',category:'slab',levelId,
    profile:[[2,2],[6,2],[6,6],[2,6]],holes:[[[3,3],[3,4],[4,4],[4,3]]],thickness:.2,z:0});
  a.rooms.push({id:'ROOM-A',name:'Public room',levelId,profile:[[2,2],[6,2],[6,6],[2,6]]});
  a.grids.push({id:'GRID-A',name:'A',axis:'x',buildingId:p.buildings[0].id,position:2});
  const original=structuredClone(p),report=await buildBuildingReview(p);
  assert.deepEqual(p,original);
  assert.equal(report.stage,'inventory');
  assert.equal(report.coupled,null);assert.equal(report.calculationBook,null);
  assert.equal(report.coverage.unrepresentedLiveObjects,report.coverage.liveStructuralObjects);
  assert.equal(report.coverage.candidateGeometryObjects,15);
  assert.deepEqual(report.floors[0].gridIds,['GRID-A']);
  const selected=id=>report.structuralObjects.find(o=>o.objectId===id);
  assert.equal(selected('AUTH-PL').holesLocalM.length,1);
  assert.equal(selected(column.id).sourceExcluded,true);
  assert.equal(selected(column.id).axis,null);
  assert.equal(report.structuralObjects.flatMap(o=>o.ends).length,30);
  assert.ok(report.structuralObjects.flatMap(o=>o.ends).every(n=>n.nodeId===null&&n.restraints===null));
  assert.ok(report.openings.some(o=>o.source==='base'&&o.hostId&&o.widthM>0));
  const link={roomId:'ROOM-A',objectId:'AUTH-PL',projectSHA256:report.project.sha256,role:'floor',source:src,status:'provisional'};
  const r=await buildBuildingReview(p,{roomLinks:[link]});
  const room=r.rooms.find(o=>o.roomId==='ROOM-A');
  assert.equal(room.associations[0].objectId,'AUTH-PL');assert.equal(room.loadTransferVerified,false);
  for(const patch of [{objectId:'WALL1'},{source:''},{projectSHA256:'0'.repeat(64)}])
    await assert.rejects(()=>buildBuildingReview(p,{roomLinks:[{...link,...patch}]}));
  const {reviewSHA256,...body}=JSON.parse(JSON.stringify(r));
  assert.equal(reviewSHA256,await hashJSON(body));
});

test('building review topology locates missing beam and lost restraint and rejects solving an incomplete set',async()=>{
  const q=await reviewedBoundWallsFixture(),review=structuredClone(q.review);
  delete review.expectedAuditSHA256;
  const a=review.auditInput;
  a.expectedBeams.push({levelId:q.workspace.project.levels[0].id,from:'T0',to:'T2',source:src});
  const removed=a.supports.shift();
  a.expectedSupports=[removed];
  const report=await buildBuildingReview(q.workspace,{review});
  assert.equal(report.stage,'topology-review');
  const conn=report.connectivity;
  assert.equal(conn.unresolvedDofs.length,1);
  assert.ok(conn.existingIssues.some(v=>v.code==='missing-expected-beam'&&v.to==='T2'));
  assert.ok(conn.existingIssues.some(v=>v.code==='missing-expected-support'&&v.nodeId===removed.nodeId));
  assert.ok(report.structuralObjects.some(o=>o.ends.some(e=>e.nodeId===removed.nodeId&&e.restraints===null)));
  const packet=coupledBuildingPacket(q);
  await assert.rejects(()=>buildBuildingReview(q.workspace,{review,conditions:packet.conditions}),/Complete reviewed/);
  await assert.rejects(()=>buildBuildingReview(q.workspace,{...packet,review:{...review,expectedAuditSHA256:conn.auditSHA256}}),/Stale|Unresolved|DOFs/);
  const excluded=structuredClone(packet);
  excluded.conditions.memberProperties.pop();
  await assert.rejects(()=>buildBuildingReview(q.workspace,excluded),/assignments/);
});

test('building review re-solves same-window revision and checks vertical force independently for each combination',async()=>{
  const q=await reviewedBoundWallsFixture(),packet=coupledBuildingPacket(q),copy=structuredClone({workspace:q.workspace,packet});
  const first=await buildBuildingReview(q.workspace,packet);
  assert.deepEqual({workspace:q.workspace,packet},copy);
  const revised=structuredClone(copy),p=revised.workspace.project,next=revised.packet;
  p.revision++;
  p.bim.authoring.openings.find(o=>o.id==='AW-OPEN').width=.5;
  await assert.rejects(()=>buildBuildingReview(revised.workspace,packet),/Stale/);
  const fresh=await buildingPreview(revised.workspace,{objectIds:next.review.objectIds});
  const a=next.review.auditInput;
  a.expectedPreviewSHA256=fresh.previewSHA256;a.expectedProjectSHA256=fresh.project.sha256;
  delete next.review.expectedAuditSHA256;
  const audit=await buildBuildingReview(revised.workspace,{review:next.review});
  next.conditions.expectedAuditSHA256=next.review.expectedAuditSHA256=audit.connectivity.auditSHA256;
  await assert.rejects(()=>buildBuildingReview(revised.workspace,next),/opening/);
  for(const c of next.conditions.cases)c.walls[0].model.openings[0].i1=2;
  const second=await buildBuildingReview(revised.workspace,next);
  for(const [v,size] of [[first,1],[second,.5]]){
    assert.equal(v.stage,'calculated-selected-static');assert.equal(v.coverage.analysisObjects,24);
    assert.equal(v.coverage.liveStructuralObjects,v.coverage.analysisObjects+v.coverage.unrepresentedLiveObjects);
    assert.ok(v.coverage.unrepresentedLiveObjects>0);
    assert.equal(v.coverage.matchedOpenings,1);
    const window=v.openings.find(o=>o.objectId==='AW-OPEN');
    assert.equal(window.meshMatched,true);assert.equal(window.areaM2,size);assert.equal(window.lintelVerified,false);
    near(v.coupled.geometry.wallBindings[0].areaM2,6-size,1e-10);
    assert.equal(v.calculationBook.cases.length,2);
    for(const [i,load] of [11000,11750].entries()){
      const c=v.calculationBook.cases[i],r=v.coupled.combinations.results[i].result;
      near(-c.appliedZN,load,1e-9);near(c.reactionZN,load,1e-8);
      assert.ok(c.relativeVerticalError<1e-8&&c.peakFrameTranslationM>0);
      assert.ok(c.independentGlobalWrench.relativeForceError<=1e-8&&c.independentGlobalWrench.relativeMomentError<=1e-8);
      near(c.independentGlobalWrench.appliedForceN[2],c.appliedZN,1e-8);
      assert.equal(c.storeyCutReview.modelSHA256,r.modelSHA256);
      assert.deepEqual(c.storeyCutReview.cuts.map(x=>x.status),v.coupled.jointBalanceCases[i].storeyCuts.map(x=>x.status));
      assert.ok(Math.max(c.execution.energyResidual,c.execution.freeBackwardError,c.execution.momentResidual)<1e-8);
      for(const f of r.footings){
        const k=f.id==='F0'||f.id==='F1'?40e6:20e6;
        near(-f.centerDisplacement[0]*k,f.centerReaction[0],1e-8);
      }
    }
    assert.equal(v.wholeBuildingVerified,false);assert.equal(v.engineeringApproved,false);
    const {reviewSHA256,...body}=JSON.parse(JSON.stringify(v));
    assert.equal(await hashJSON(body),reviewSHA256);
    console.log('building review validation',JSON.stringify({windowAreaM2:size,cases:v.calculationBook.cases.map(({id,reactionZN,relativeVerticalError,peakFrameTranslationM})=>({id,reactionZN,relativeVerticalError,peakFrameTranslationM}))}));
  }
  assert.notEqual(first.calculationBook.combinationResultSHA256,second.calculationBook.combinationResultSHA256);
  const changes=first.structuralObjects.filter(o=>o.dependencySHA256!==second.structuralObjects.find(r=>o.objectId===r.objectId).dependencySHA256);
  assert.deepEqual(changes.map(o=>o.objectId),['WALL0']);
  const forces=v=>v.coupled.combinations.results[0].result.frameMembers.map(m=>m.localEndForces[0]);
  assert.ok(forces(first).some((f,i)=>Math.abs(f-forces(second)[i])>1e-4));
});


async function fourLevelBuilding(){
  const {createBimProject}=await import('../../dist/core/bim-model.js');
  const project=createBimProject({id:'PUBLIC-BUILDING-SERIES',floorCount:4});
  project.walls=[];project.spaces=[];project.openings=[];
  const b=project.buildings[0],levels=project.levels;
  Object.assign(b,{x:0,y:0});
  for(const [i,l] of levels.entries())Object.assign(l,{elevation:i*H,height:i===3?H+.1:H,slabThickness:.1});
  project.bim.suppressedDerivedIds=levels.map(l=>'slab-'+l.id);
  const staticRequest=await fourStoreyRequest(H,1,1),m=staticRequest.model;
  // Manufactured axial series: one top-storey wall. Equal and opposite joint
  // loads at the wall ends leave identical axial forces in all four columns.
  m.walls=m.walls.slice(-1);
  const loads=m.frame.loadCases[0].nodalLoads;
  m.frame.loadCases[0].nodalLoads=loads.filter(l=>l.nodeId.startsWith('N4_')||l.nodeId.startsWith('N3_'));
  for(const l of m.frame.loadCases[0].nodalLoads)if(l.nodeId.startsWith('N3_'))l.forces[2]=P;
  m.frame.materials[0].density=2500;
  const nodes=new Map(m.frame.nodes.map(n=>[n.id,n.position]));
  for(const member of m.frame.members){
    const level=levels[Number(member.id[1])-1];
    const local=id=>nodes.get(id).map((v,i)=>i===2?v-level.elevation:v);
    project.bim.elements.push({id:member.objectId,name:member.id,category:member.id.startsWith('C')?'column':'beam',
      levelId:level.id,geometry:{kind:'segment',start:local(member.from),end:local(member.to),
        section:'rectangle',width:.4,height:.25,wallThickness:0}});
  }
  for(const f of m.footings){
    f.subgradeModulusNPerM3=20e6;
    project.bim.elements.push({id:f.objectId,name:f.id,category:'foundation',levelId:levels[0].id,
      geometry:{kind:'box',x:f.centerM[0]-.5,y:f.centerM[1]-.5,z:-.5,width:1,depth:1,height:.5,rotation:0}});
  }
  project.bim.authoring={schemaVersion:1,grids:[],nodes:[{id:'TOP-L',name:'A',x:0,y:0,buildingId:b.id},
    {id:'TOP-R',name:'B',x:2,y:0,buildingId:b.id}],
    walls:[{id:m.walls[0].objectId,name:'Top wall',levelId:levels[3].id,startNodeId:'TOP-L',endNodeId:'TOP-R',
      heightMode:'fixed',height:H,thickness:.1}],openings:[],rooms:[],constraints:[],
    slabs:m.plates.map((p,i)=>({id:p.objectId,name:p.id,category:'slab',levelId:levels[i].id,
      profile:[[0,0],[2,0],[2,2],[0,2]],thickness:.1,z:H-.05}))};
  const q={project:normalizeBuildingProject(project),staticRequest,
    plateSources:m.plates.map(p=>({plateId:p.id,source:src})),
    wallSources:m.walls.map(w=>({wallId:w.id,source:src})),
    footingSources:m.footings.map(f=>({footingId:f.id,referencePlane:'top',source:src}))};
  await rebindPlateFixture(q);
  return reviewedBoundWallsFixture(q);
}

test('building review matches independent four-level axial series with all live structural objects',async()=>{
  const fixture=await fourLevelBuilding(),packet=coupledBuildingPacket(fixture);
  const r=await buildBuildingReview(fixture.workspace,{...packet,crossLevel:null});
  assert.equal(r.crossLevelTransfer.projectSHA256,r.project.sha256);
  assert.ok(r.crossLevelTransfer.rows.some(v=>v.lowerLevelId&&v.candidates.length));
  assert.ok(r.crossLevelTransfer.rows.every(v=>!v.physicalTransferVerified&&!v.solverEligible));
  assert.equal(r.coverage.liveStructuralObjects,41);assert.equal(r.coverage.analysisObjects,41);
  assert.equal(r.coverage.unrepresentedLiveObjects,0);assert.equal(r.wholeBuildingVerified,false);
  assert.equal(r.floors.length,4);assert.ok(r.floors.every(f=>f.explicitSlabIds.length===1&&f.unrepresentedObjectIds.length===0));
  assert.ok(r.floors.every(f=>!f.checks.includes('level-overlap')));
  const first=r.coupled.combinations.results[0].result;
  assert.equal(first.frameNodes.length,20);
  for(const node of first.frameNodes){
    const j=Number(node.id[1]),compression=j*(9-j)/2*P*H/(E*A);
    near(node.displacement[2],-4*P/20e6-compression,1e-8);
  }
  for(const f of first.footings)near(f.centerReaction[0],4000,1e-8);
  for(const [i,expected] of [16000,17000].entries())near(r.calculationBook.cases[i].reactionZN,expected,1e-8);
  for(const c of r.calculationBook.cases){assert.ok(c.independentGlobalWrench.relativeForceError<=1e-8&&c.independentGlobalWrench.relativeMomentError<=1e-8);near(c.independentGlobalWrench.reactionForceN[2],c.reactionZN,1e-8);}
  for(const [i,c] of r.calculationBook.cases.entries()){
    const j=r.coupled.jointBalanceCases[i],s=c.storeyCutReview;
    assert.equal(s.combinationId,c.id);assert.equal(s.modelSHA256,c.modelSHA256);
    assert.equal(s.coverage.total,j.storeyCuts.length);
    assert.deepEqual(s.cuts.map(x=>x.transfer??null),j.storeyCuts.map(x=>x.transfer??null));
    assert.equal(s.engineeringApproved,false);
  }
  const output=process.env.TA_PUBLIC_BUILDING_REVIEW;
  if(output){
    writeFileSync(output+'/project.json',JSON.stringify(fixture.workspace.project),{flag:'wx'});
    writeFileSync(output+'/packet.json',JSON.stringify(packet),{flag:'wx'});
  }
});


import './cross-level-transfer.test.mjs';

function wrenchFixture(){
 const positions=[[0,0],[4,0],[3,2],[0,2]],pn=positions.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:i===0?[true,true,true]:[false,false,false]}));
 const wn=[{id:'W0:0',fixed:[true,true],force:[0,0]},{id:'W1:1',fixed:[false,false],force:[5,-7]}];
 const frameNodes=[{id:'R',position:[0,0,0]},{id:'L',position:[2,3,4]},{id:'T',position:[4,0,5]},{id:'W',position:[1,4,3]}];
 const pt=[{surfaceNodeId:'P1',frameNodeId:'T',source:'synthetic explicit tie'}],wt=[{surfaceNodeId:'W1:1',frameNodeId:'W',source:'synthetic explicit tie'}];
 const model={frame:{nodes:frameNodes,loadCases:[{nodalLoads:[{nodeId:'L',forces:[11,-13,-17],moments:[19,23,29]}]}]},plates:[{id:'P',objectId:'PO',elevationM:5,connections:pt,model:{nodes:pn,elements:[{nodeIds:pn.map(n=>n.id),pressurePa:10}]}}],walls:[{id:'W',objectId:'WO',connections:wt,model:{axis:'+Y',originM:[1,2,0],lengthM:2,heightM:3,subdivisionsU:1,subdivisionsV:1,nodes:wn}}],footings:[]};
 const result={frameNodes:frameNodes.map(n=>({...n,reaction:n.id==='R'?[-11,6,68,245/3,-685/3,23]:[0,0,0,0,0,0]})),surfaces:[{id:'P',objectId:'PO',type:'plate',connections:pt,nodes:pn.map((n,i)=>({id:n.id,position:[n.xM,n.yM,5],localResidual:i===0?[-20,3,4]:i===1?[100,100,100]:[0,0,0]}))},{id:'W',objectId:'WO',type:'wall',connections:wt,nodes:[{id:'W0:0',position:[1,2,0],localResidual:[2,6]},{id:'W1:1',position:[1,4,3],localResidual:[100,100]}]}],footings:[]};
 return {model,result};
}
test('independent global wrench reconstructs skew plate pressure, wall force and shared support reactions',async()=>{
 const {reviewGlobalWrench}=await import('../../dist/core/structural/global-wrench-review.js');
 const {model,result}=wrenchFixture(),w=reviewGlobalWrench(model,result);
 for(const [a,b] of [[w.appliedForceN,[11,-8,-94]],[w.appliedMomentNm,[-269/3,694/3,-25]],[w.reactionForceN,[-11,8,94]]])a.forEach((v,i)=>near(v,b[i],1e-10));
 assert.ok(w.relativeForceError<1e-12&&w.relativeMomentError<1e-12);
 for(const mutate of [q=>q.result.frameNodes[0].reaction[0]+=1,q=>q.result.frameNodes[0].reaction[3]+=1,q=>q.result.surfaces[0].nodes[1].position[0]+=.1,q=>q.result.surfaces[0].connections=[],q=>q.result.surfaces.pop(),q=>q.result.surfaces[0].nodes[0].localResidual[2]+=1]){
  const q=wrenchFixture();mutate(q);assert.throws(()=>reviewGlobalWrench(q.model,q.result),/Independent global wrench/);
 }
});


test('calculation book preserves blocked storey cuts and rejects mixed cases',async()=>{
 const {summarizeStoreyCutReview}=await import('../../dist/core/structural/global-wrench-review.js');
 const result={caseId:'L',modelSHA256:'m',sourceModelSHA256:'s',sourceRevision:2,frameNodes:[{position:[0,0,0]},{position:[0,0,1.5]},{position:[0,0,3]}]};
 const joint={...result,combinationId:'C',referenceLengthM:3,storeyCuts:[
  {elevationM:0,status:'balanced',originM:[0,0,0],upperObjects:[{objectId:'C1',analysisId:'E1',kind:'frame'}],transfer:[0,0,100,0,-200,0],other:[0,0,-100,0,200,0],residual:[0,0,0,0,0,0],forceResidual:0,momentResidual:0,terms:[{kind:'cut-transfer',wrench:[0,0,100,0,-200,0]},{kind:'frame-load',wrench:[0,0,-100,0,200,0]}]},
  {elevationM:1.5,status:'blocked',blocked:[{objectId:'C1',analysisId:'E1',reason:'unsplit-object-crosses-cut'}]}
 ]};
 const s=summarizeStoreyCutReview('C',result,joint);
 assert.deepEqual(s.coverage,{total:2,balanced:1,blocked:1});
 assert.deepEqual(s.cuts[0].transfer,[0,0,100,0,-200,0]);
 assert.deepEqual(s.cuts[0].other,[0,0,-100,0,200,0]);
 assert.deepEqual(s.cuts[0].residual,[0,0,0,0,0,0]);
 assert.equal(Object.hasOwn(s.cuts[1],'transfer'),false);
 assert.equal(s.engineeringApproved,false);
 for(const mutate of [q=>q.modelSHA256='old',q=>q.sourceRevision=1,q=>q.combinationId='wrong',q=>q.storeyCuts[1].transfer=[0,0,0,0,0,0],q=>q.storeyCuts[1].elevationM=0,q=>q.storeyCuts[0].forceResidual=1e-4,q=>q.storeyCuts[0].transfer[2]=NaN,
   q=>q.storeyCuts[0].transfer[2]+=1,q=>q.storeyCuts[0].other[4]+=1,q=>q.storeyCuts[0].residual[2]=1,
   q=>q.storeyCuts[0].terms[1].wrench[4]+=1,q=>q.storeyCuts[0].terms.pop(),
   q=>q.storeyCuts[0].terms[0].kind='unknown',q=>delete q.storeyCuts[0].terms,
   q=>q.storeyCuts[0].originM[2]=1,q=>q.storeyCuts.pop(),q=>q.referenceLengthM=300,
   q=>q.storeyCuts[1].other=[0,0,0,0,0,0],q=>q.storeyCuts.reverse()]){
   const q=structuredClone(joint);mutate(q);
   assert.throws(()=>summarizeStoreyCutReview('C',result,q),/Calculation book storey cut/);
 }
});


test('four-level calculation book RC replay: independent axial series, explicit partial coverage and signed CSV',async()=>{
 const {solveMultiSurfaceLoadCombinations}=await import('../../dist/core/structural/multi-surface-load-combinations.js');
 const {buildBuildingRcBook,summarizeBuildingRcCoverage}=await import('../../dist/core/structural/building-review.js');
 const G=await fourStoreyRequest(3,1,1),Q=await fourStoreyRequest(3,1,2);
 for(const v of [G,Q]){
  v.model.frame.sections=v.model.frame.sections.map(s=>({...s,A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12}));
  v.expectedModelSHA256=await hashJSON(v.model);
 }
 const request={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,
  cases:[{id:'G',source:'Public synthetic',request:G},{id:'Q',source:'Public synthetic',request:Q}],
  combinations:[{id:'Base',source:'Public synthetic',factors:[{caseId:'G',factor:1},{caseId:'Q',factor:0}]},
    {id:'Mixed',source:'Public synthetic',factors:[{caseId:'G',factor:.5},{caseId:'Q',factor:.5}]}]};
 const result=await solveMultiSurfaceLoadCombinations(request);
 const coupled={sourceRevision:result.sourceRevision,projectSHA256:result.sourceModelSHA256,
   combinationRequest:request,combinationInputSHA256:await hashJSON(request),combinationResultSHA256:await hashJSON(result)};
 const inv=[...G.model.frame.members.map(m=>({objectId:m.objectId,analysisId:m.id,levelId:'L'+m.id[1],category:m.id.startsWith('C')?'column':'beam'})),
   ...G.model.walls.map(m=>({objectId:m.objectId,analysisId:m.id,levelId:'L'+m.id[1],category:'wall'})),
   ...G.model.plates.map(m=>({objectId:m.objectId,analysisId:m.id,levelId:'L'+m.id[1],category:'slab'})),
   ...G.model.footings.map(m=>({objectId:m.objectId,analysisId:m.id,levelId:'L0',category:'foundation'}))];
 const section={widthMm:400,depthMm:250,source:'Synthetic',concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:'Synthetic'},
   steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:'Synthetic'},
   patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:'Synthetic'}))};
 const members=G.model.frame.members.filter(m=>m.id==='C1_0'||m.id==='C4_0').map(m=>({memberId:m.id,objectId:m.objectId,
   sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:'Synthetic',section:structuredClone(section)}));
 const review={expectedCombinationResultSHA256:coupled.combinationResultSHA256,members};
 const book=await buildBuildingRcBook(coupled,inv,review);
 assert.equal(book.coverage.length,44);
 assert.equal(book.coverage.filter(o=>o.status==='missing-section-mapping').length,30);
 assert.equal(book.coverage.filter(o=>o.status==='outside-frame-rc-scope').length,12);
 assert.equal(book.coverage.filter(o=>o.status==='discrete-equilibrium-witnesses').length,2);
 assert.equal(book.actionsCSV.trimEnd().split('\r\n').length,9);
 assert.equal(book.coverageCSV.trimEnd().split('\r\n').length,45);
 for(const m of book.replay.members)for(const x of m.actions){
  const c=result.results.find(v=>v.id===x.caseId),e=c.result.frameMembers.find(v=>v.id===m.memberId).localEndForces;
  near(x.frameActionsSI.N,x.station==='end-i'?-e[0]:e[6],1e-10);
  near(x.demand.axialKN,(m.memberId==='C1_0'?4:1)*(x.caseId==='Mixed'?1.5:1),1e-8);
  assert.ok(x.sectionalCheck.maxScaledResidual<=1e-8);
 }
 for(const [i,expected] of [24000,36000].entries())near(result.results[i].result.footings.reduce((s,v)=>s+v.centerReaction[0],0),expected,1e-8);
 const {rcBookSHA256,...payload}=book;assert.equal(rcBookSHA256,await hashJSON(payload));
 await assert.rejects(()=>buildBuildingRcBook(coupled,inv,{...review,expectedCombinationResultSHA256:'0'.repeat(64)}),/Stale/);
 for(const mutate of [q=>q.members[0].objectId='wrong',q=>q.members[0].actions=[],q=>q.omittedMemberIds=[],q=>q.omittedMemberIds.push(q.members[0].memberId),
   q=>q.omittedMemberIds.push('unknown'),q=>q.members.push(q.members[0])]){
  const q=structuredClone(book.replay);mutate(q);
  assert.throws(()=>summarizeBuildingRcCoverage(inv,q),/RC book|RC member|RC replay|RC actions/);
 }

 const hoopReview={expectedReplaySHA256:book.replaySHA256,coverageMode:'selected-members-only',members:book.replay.members.map(m=>({
  memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,
  geometry:{diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:32,geometrySource:src,densitySource:src},
  steel:{yieldMPa:400,effectiveStressMPa:200,source:src},truss:{leverArmXmm:180,leverArmYmm:320,cotTheta:1,source:src},
  stations:{endCoverUm:20000,minimumClearGapUm:20000,firstCenterUm:30000,lastCenterUm:Math.round(m.lengthM*1e6)-30000,source:src},
  candidates:[100,200,300].map(x=>({id:'P'+x,maximumPitchUm:x*1000,source:src}))}))};
 const withHoops=await buildBuildingRcBook(coupled,inv,{...review,hoopReview});
 assert.equal(withHoops.hoopCandidate.status,'partial-conditional-nominal-candidates');
 assert.equal(withHoops.hoopCandidate.omittedMemberIds.length,30);
 assert.equal(withHoops.hoopCandidate.replaySHA256,book.replaySHA256);
 assert.equal(withHoops.quantityRelease,false);
 assert.equal(withHoops.hoopCandidate.readyForConstruction,false);
 assert.equal(withHoops.hoopCoverage.length,44);
 assert.equal(withHoops.hoopCoverage.filter(o=>o.nominalMassKg===null).length,42);
 assert.equal(withHoops.hoopCoverageCSV.trimEnd().split('\r\n').length,45);
 let totalRings=0,totalMass=0;
 for(const m of withHoops.hoopCandidate.members){
  assert.equal(m.screened.cases.length,4);
  const g=m.ring,L=2*((400-40-8)+(250-40-8))-8*(12+4)+2*Math.PI*(12+4);
  const mass=L*Math.PI*4**2*7850/1e9;
  near(g.nominalMassKg,mass,1e-8);
  near(m.totalNominalMassKg,m.rings.length*mass,1e-8);
  totalRings+=m.rings.length;totalMass+=m.totalNominalMassKg;
 }
 assert.equal(withHoops.hoopCSV.trimEnd().split('\r\n').length,totalRings+1);
 const {rcBookSHA256:hoopBookSHA256,...hoopPayload}=withHoops;
 assert.equal(hoopBookSHA256,await hashJSON(hoopPayload));
 for(const mutate of [q=>delete q.coverageMode,q=>q.coverageMode='complete',q=>q.expectedReplaySHA256='0'.repeat(64),
   q=>q.members.pop(),q=>q.members[0].memberId='unknown',q=>q.members[0].sectionSHA256='0'.repeat(64)]){
   const q=structuredClone(hoopReview);mutate(q);
   await assert.rejects(()=>buildBuildingRcBook(coupled,inv,{...review,hoopReview:q}));
 }
 console.log('BUILDING_PARTIAL_HOOPS '+JSON.stringify({totalRings,totalMass,omitted:withHoops.hoopCandidate.omittedMemberIds.length,coverage:withHoops.hoopCoverage.length,perMember:withHoops.hoopCandidate.members.map(m=>({id:m.memberId,rings:m.rings.length,mass:m.totalNominalMassKg})),bookSHA256:hoopBookSHA256}));
});


test('service opening screening, declared host and modeled clearance remain independent of structural admission',async()=>{
  const ring=(x,y,X,Y)=>[[x,y],[X,y],[X,Y],[x,Y]],source='independent synthetic route';
  const project={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'PUBLIC-SERVICE',revision:1,
    buildings:[{id:'B',x:12,y:30}],levels:[{id:'L1',buildingId:'B',elevation:7},{id:'L2',buildingId:'B',elevation:10}],
    bim:{systems:[{id:'SYS',discipline:'plumbing'}],elements:[
      {id:'P1',category:'pipe',phase:'new',levelId:'L1',systemId:'SYS',geometry:{kind:'segment',section:'circle',start:[4,5,1],end:[6,5,5],diameter:.2,wallThickness:.01}},
      {id:'S1',category:'slab',phase:'existing',levelId:'L2',geometry:{kind:'extrusion',profile:ring(0,0,10,10),holes:[ring(4.6,4.7,5.5,5.3)],z:0,height:.3}}]}};
  const objects=project.bim.elements.map((e,i)=>({...e,source:'bim',buildingId:'B',
    bounds:i?{min:[12,30,10],max:[22,40,10.3]}:{min:[15.9,34.9,7.9],max:[18.1,35.1,12.1]}}));
  const projectSHA256=await hashJSON(project);
  const q={projectSHA256,serviceId:'P1',hostId:'S1',routeSource:source,depthSource:source,sectionSource:source,hostSource:source,
    crossing:{pipeId:'P1',slabId:'S1',geometrySource:source,insulationM:.025,insulationSource:source,radialAllowanceM:.025,allowanceSource:source}};
  const run=async (r=q,p=project,os=objects,sha=projectSHA256)=>(await reviewServiceOpenings(p,os,sha,[r]))[0];
  const before=JSON.stringify({project,objects,q}),clear=await run();
  near(clear.projectedOverlapM2,.44,1e-10);
  assert.equal(clear.projectionStatus,'bounds-overlap-candidate');
  assert.equal(clear.hostAssociationStatus,'declared-review-association');
  assert.equal(clear.modeledClearance.scopeClear,true);
  near(clear.modeledClearance.check.bestInstallationMarginM,.15,1e-10);
  assert.equal(clear.physicalPenetrationAdmitted,false);
  assert.equal(clear.loadTransferVerified,false);
  assert.equal(clear.solverEligibilityChanged,false);
  assert.equal(clear.engineeringApproved,false);
  assert.equal(JSON.stringify({project,objects,q}),before);
  for(const [field,reason] of [['depthSource','route-depth-source'],['sectionSource','route-section-source'],['hostSource','host-association-source']]){
    const blocked=await run({...q,[field]:null});
    assert.ok(blocked.missing.includes(reason));assert.equal(blocked.modeledClearance,null);
    assert.equal(blocked.physicalPenetrationAdmitted,false);
  }
  const candidate=structuredClone(objects);
  candidate[0].properties=[{set:'TA_SourceCandidate',name:'SolverEligible',type:'boolean',value:false}];
  const excluded=await run(q,project,candidate);
  assert.ok(excluded.missing.includes('source-candidate-excluded'));assert.equal(excluded.modeledClearance,null);
  const unavailable=structuredClone(objects);unavailable[0].bounds=null;
  assert.equal((await run({...q,crossing:null},project,unavailable)).projectedOverlapM2,null);
  const bad=structuredClone(project);bad.bim.elements[1].geometry.holes=[ring(4.95,4.96,5.1,5.04)];
  const newSHA=await hashJSON(bad);
  await assert.rejects(()=>run(q,bad,objects,newSHA),/Stale service opening evidence/);
  await assert.rejects(()=>run(q,bad),/Stale service opening project/);
  const revised=await run({...q,projectSHA256:newSHA},bad,objects,newSHA);
  assert.equal(revised.modeledClearance.scopeClear,false);
  assert.equal(revised.modeledClearance.check.status,'bare-pipe-not-contained');
  assert.equal(revised.physicalPenetrationAdmitted,false);
  await assert.rejects(()=>run({...q,crossing:{...q.crossing,slabId:'OTHER'}}),/ID mismatch/);
  await assert.rejects(()=>reviewServiceOpenings(project,objects,projectSHA256,[q,q]),/Duplicate/);
  const actual=await buildBuildingReview((await reviewedBoundWallsFixture()).workspace,{serviceOpeningReview:[]});
  assert.deepEqual(actual.serviceOpeningReview,[]);
  assert.equal(actual.stage,'inventory');assert.equal(actual.wholeBuildingVerified,false);
});

import {reviewBuildingModal} from '../../dist/core/structural/building-modal-review.js';
test('four-storey modal review uses freshly solved combination, independent mass scaling and rejects stale bindings',async()=>{
 const make=async density=>{
  const p=await fourStoreyRequest(3,1,1);
  p.model.frame.materials[0].density=density;p.expectedModelSHA256=await hashJSON(p.model);
  const input={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request:p}],
    combinations:[{id:'Base',source:src,factors:[{caseId:'G',factor:1}]}]};
  const combinations=await solveMultiSurfaceLoadCombinations(input),combinationResultSHA256=await hashJSON(combinations);
  const coupled={stageCalculated:true,sourceRevision:combinations.sourceRevision,projectSHA256:combinations.sourceModelSHA256,combinationResultSHA256,combinations};
  const packet={caseId:'Base',expectedCombinationResultSHA256:combinationResultSHA256,source:src,modeCount:6,
    surfaceMass:[...p.model.plates,...p.model.walls].map(v=>({id:v.id,densityKgPerM3:density,source:src}))};
  return {coupled,packet};
 };
 const a=await make(2500),b=await make(5000),r=await reviewBuildingModal(a.coupled,a.packet),s=await reviewBuildingModal(b.coupled,b.packet);
 assert.equal(r.result.execution.freeDofs,108);
 assert.deepEqual(r.result.mass.representedKg,[26000,20000,30000]);
 assert.equal(r.result.modes.length,6);
 for(const [i,m] of r.result.modes.entries())near(s.result.modes[i].frequencyHz,m.frequencyHz/Math.sqrt(2),1e-7);
 assert.ok(r.result.execution.maxRelativeResidual<=1e-7);
 assert.ok(r.result.execution.maxMassOrthogonalityError<=1e-8);
 assert.equal(r.readyForConstruction,false);assert.equal(r.wholeBuildingVerified,false);
 await assert.rejects(()=>reviewBuildingModal(b.coupled,a.packet),/Stale modal/);
 await assert.rejects(()=>reviewBuildingModal(a.coupled,{...a.packet,caseId:'absent'}),/unique solved combination/);
 await assert.rejects(()=>reviewBuildingModal(a.coupled,{...a.packet,surfaceMass:a.packet.surfaceMass.slice(1)}),/mass required/);
 await assert.rejects(()=>reviewBuildingModal(null,a.packet),/Current coupled/);
 const corrupted=structuredClone(a.coupled);corrupted.combinations.results[0].request.model.frame.materials[0].density*=2;
 await assert.rejects(()=>reviewBuildingModal(corrupted,a.packet),/Stale modal/);
});
test('building review executes optional current-case modal calculation and retains seismic limitations',async()=>{
 const f=await fourLevelBuilding(),packet=coupledBuildingPacket(f);
 const initial=await buildBuildingReview(f.workspace,packet);
 const c=initial.coupled.combinations.results[0];
 const modalReview={caseId:c.id,expectedCombinationResultSHA256:initial.coupled.combinationResultSHA256,source:src,modeCount:4,
   surfaceMass:[...c.request.model.plates,...c.request.model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src}))};
 const r=await buildBuildingReview(f.workspace,{...packet,modalReview});
 assert.equal(r.calculationBook.modalReview.result.modelSHA256,c.request.expectedModelSHA256);
 assert.equal(r.calculationBook.modalReview.result.sourceModelSHA256,r.project.sha256);
 assert.equal(r.calculationBook.modalReview.result.modes.length,4);
 assert.equal(r.calculationBook.modalReview.engineeringApproved,false);
 assert.equal(r.wholeBuildingVerified,false);
 assert.ok(r.missing.some(v=>v.needs.includes('stability-seismic-and-design-checks')));
 assert.equal(r.coverage.unrepresentedLiveObjects,0);
 assert.equal(initial.calculationBook.modalReview,undefined);
});

import {reviewCoupledSpectrum} from '../../dist/core/structural/building-spectrum-review.js';
function independentSpectrumChecks(run,check){
 const modal={"format":"tensorarchitect-multi-surface-modal-result","sourceRevision":1,"sourceModelSHA256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","modelSHA256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","inputSHA256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","freeDofIndices":[0,6],"mass":{"representedKg":[6,6,6],"projectedKg":[6,6,6]},"modes":[{"mode":1,"eigenvaluePerS2":4,"periodS":3.141592653589793,"participationFactorsKgSqrt":[1.4142135623730951,0,0],"effectiveMassKg":[2,0,0],"freeMassNormalizedVector":[0.7071067811865475,0]},{"mode":2,"eigenvaluePerS2":16,"periodS":1.5707963267948966,"participationFactorsKgSqrt":[2,0,0],"effectiveMassKg":[4,0,0],"freeMassNormalizedVector":[0,0.5]}]},nodes=[{"id":"A","position":[0,0,0]},{"id":"B","position":[0,0,3]}],p={"direction":"X","minimumModeledMassRatio":0.9,"spectrum":{"kind":"pseudo-acceleration","units":{"period":"s","acceleration":"m/s²"},"source":"Independent synthetic curve","dampingRatio":0.05,"interpolation":"linear","outOfRange":"error","points":[{"period":0,"acceleration":2},{"period":4,"acceleration":2}]},"driftPairs":[{"id":"AB","lowerNodeId":"A","upperNodeId":"B","source":"Independent synthetic pair"}]};
 const clone=v=>JSON.parse(JSON.stringify(v)),a=run(modal,nodes,p),rho=8*.05**2*1.5*.5**1.5/((1-.5**2)**2+4*.05**2*.5*1.5**2);
 const expectedDrift=Math.sqrt(.5**2+.125**2-2*rho*.5*.125),expectedInertia=Math.sqrt(4**2+8**2+2*rho*4*8);
 check('analytic relative displacement',Math.abs(a.driftPairs[0].peakRelativeDisplacementM-expectedDrift)<1e-12);
 check('analytic inertia',Math.abs(a.equivalentDirectionalInertiaPeakN-expectedInertia)<1e-12);
 const flip=clone(modal);flip.modes[0].participationFactorsKgSqrt[0]*=-1;flip.modes[0].freeMassNormalizedVector[0]*=-1;
 check('eigenvector sign invariance',JSON.stringify(run(flip,nodes,p).driftPairs)===JSON.stringify(a.driftPairs));
 const doubled=clone(p);doubled.spectrum.points.forEach(v=>v.acceleration*=2);
 check('linear scaling',Math.abs(run(modal,nodes,doubled).driftPairs[0].peakDriftRatio-2*a.driftPairs[0].peakDriftRatio)<1e-12);
 check('mass denominator',a.massCheck.ratio===1&&a.massCheck.passed);
 check('no approval',a.engineeringApproved===false&&a.wholeBuildingVerified===false);
 const negatives=[];
 for(const [name,mutate] of [['missing source',q=>q.spectrum.source=''],['outside range',q=>q.spectrum.points[1].period=1],['wrong units',q=>q.spectrum.units.acceleration='g'],['unknown node',q=>q.driftPairs[0].upperNodeId='unknown'],['unsupported direction',q=>q.direction='Z'],['duplicate period',q=>q.spectrum.points[1].period=0]]){
  let error;try{const q=clone(p);mutate(q);run(modal,nodes,q)}catch(e){error=e.message}
  check(name,!!error);negatives.push({name,error});
 }
 return {correlation:rho,relativeDisplacementM:a.driftPairs[0].peakRelativeDisplacementM,expectedDriftM:expectedDrift,driftRatio:a.driftPairs[0].peakDriftRatio,inertiaN:a.equivalentDirectionalInertiaPeakN,expectedInertiaN:expectedInertia,negatives};
}
test('coupled spectrum analytical signed CQC response and invalid source negatives',()=>independentSpectrumChecks(reviewCoupledSpectrum,(name,pass)=>assert.ok(pass,name)));

function independentModalMemberActions(a,b,model,check){
 const spec=a.spectrumReview,rec=spec.memberForceReview,twice=b.spectrumReview.memberForceReview,modal=a.result;
 const dot=(x,y)=>x.reduce((s,v,i)=>s+v*y[i],0),byId=new Map(model.frame.nodes.map((n,i)=>[n.id,{n,i}]));
 const byDof=new Map(modal.freeDofIndices.map((d,i)=>[d,i]));
 const rel=(x,y)=>Math.abs(x-y)/Math.max(1,Math.abs(x),Math.abs(y));
 let maxActionError=0,maxScalingError=0,maxCqcError=0,maxEquilibriumError=0,checked=0,maxPeak=0;
 check('all frame members',rec.frameMemberCount===model.frame.members.length&&rec.members.length===model.frame.members.length);
 check('surface/footing exclusions',rec.excludedWallObjectIds.length===model.walls.length&&rec.excludedPlateObjectIds.length===model.plates.length&&rec.excludedFootingObjectIds.length===model.footings.length);
 check('no signed design approval',rec.simultaneousSignedState===false&&rec.designActionsApproved===false);
 for(const [j,m] of rec.members.entries()){
  const member=model.frame.members.find(v=>v.id===m.memberId),mat=model.frame.materials.find(v=>v.id===member.materialId),sec=model.frame.sections.find(v=>v.id===member.sectionId);
  const ni=byId.get(member.from),nj=byId.get(member.to),L=Math.hypot(...nj.n.position.map((v,i)=>v-ni.n.position[i]));
  check('identity '+m.memberId,m.objectId===member.objectId&&m.from===member.from&&m.to===member.to&&Math.abs(m.lengthM-L)<1e-12);
  const signed=[];
  for(const [i,mode] of modal.modes.entries()){
   const q=mode.participationFactorsKgSqrt[0]*spec.modes[i].spectralAccelerationMPerS2/mode.eigenvaluePerS2;
   const u=[ni.i,nj.i].flatMap(k=>Array.from({length:6},(_,d)=>byDof.has(6*k+d)?q*mode.freeMassNormalizedVector[byDof.get(6*k+d)]:0));
   const local=[0,3,6,9].flatMap(k=>m.localAxes.map(axis=>dot(axis,u.slice(k,k+3))));
   const N=mat.E*sec.A*(local[6]-local[0])/L,T=mat.G*sec.J*(local[9]-local[3])/L;
   // Independent slope-deflection/beam equilibrium equations (no matrix multiplication).
   const mzI=2*mat.E*sec.Iz/L*(2*local[5]+local[11]-3*(local[7]-local[1])/L);
   const mzJ=2*mat.E*sec.Iz/L*(local[5]+2*local[11]-3*(local[7]-local[1])/L);
   const myI=2*mat.E*sec.Iy/L*(2*local[4]+local[10]+3*(local[8]-local[2])/L);
   const myJ=2*mat.E*sec.Iy/L*(local[4]+2*local[10]+3*(local[8]-local[2])/L);
   const vy=(mzI+mzJ)/L,vz=-(myI+myJ)/L,expected=[-N,vy,vz,-T,myI,mzI,N,-vy,-vz,T,myJ,mzJ];
   signed.push(expected);const got=m.modalActions[i].localEndActions;
   const scale=Math.max(1,...expected.map(Math.abs));
   maxActionError=Math.max(maxActionError,...got.map((v,k)=>Math.abs(v-expected[k])/scale));
   maxEquilibriumError=Math.max(maxEquilibriumError,Math.abs(got[0]+got[6])/scale,Math.abs(got[1]+got[7])/scale,Math.abs(got[2]+got[8])/scale,Math.abs(got[3]+got[9])/scale,Math.abs(got[4]+got[10]-L*got[8])/Math.max(1,scale*L),Math.abs(got[5]+got[11]+L*got[7])/Math.max(1,scale*L));
   checked+=12;
  }
  for(let k=0;k<12;k++){
   let sum=0;for(let i=0;i<signed.length;i++)for(let h=0;h<signed.length;h++)sum+=signed[i][k]*spec.correlationMatrix[i][h]*signed[h][k];
   const expected=Math.sqrt(Math.max(0,sum)),got=m.peakAbsoluteLocalEndActions[k];
   maxCqcError=Math.max(maxCqcError,rel(got,expected));maxScalingError=Math.max(maxScalingError,rel(twice.members[j].peakAbsoluteLocalEndActions[k],2*got));maxPeak=Math.max(maxPeak,got);
  }
 }
 check('independent action recovery',maxActionError<1e-9);
 check('per-mode element equilibrium',maxEquilibriumError<1e-9);
 check('independent CQC',maxCqcError<1e-8);
 check('double spectrum scaling',maxScalingError<1e-9);
 check('nonzero actions',maxPeak>0);
 return {members:rec.members.length,modes:modal.modes.length,signedComponentsChecked:checked,maxActionError,maxEquilibriumError,maxCqcError,maxScalingError,maxPeak};
}

test('four-storey current coupled combination executes optional CQC spectrum and scales linearly',async()=>{
 const p=await fourStoreyRequest(3,1,1);p.model.frame.materials[0].density=2500;p.expectedModelSHA256=await hashJSON(p.model);
 const input={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request:p}],combinations:[{id:'Base',source:src,factors:[{caseId:'G',factor:1}]}]};
 const combinations=await solveMultiSurfaceLoadCombinations(input),combinationResultSHA256=await hashJSON(combinations);
 const coupled={stageCalculated:true,sourceRevision:combinations.sourceRevision,projectSHA256:combinations.sourceModelSHA256,combinationResultSHA256,combinations};
 const packet={caseId:'Base',expectedCombinationResultSHA256:combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...p.model.plates,...p.model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),
  spectrumReview:{direction:'X',minimumModeledMassRatio:.9,memberForceReview:{source:src},spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:src,dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:4,acceleration:2}]},driftPairs:[1,2,3,4].map(i=>({id:'L'+i,lowerNodeId:'N'+(i-1)+'_0',upperNodeId:'N'+i+'_0',source:src}))}};
 const a=await reviewBuildingModal(coupled,packet),b=await reviewBuildingModal(coupled,{...packet,spectrumReview:{...packet.spectrumReview,spectrum:{...packet.spectrumReview.spectrum,points:[{period:0,acceleration:4},{period:4,acceleration:4}]}}});
 const s=a.spectrumReview,d=b.spectrumReview;
 const actionEvidence=independentModalMemberActions(a,b,p.model,(name,pass)=>assert.ok(pass,name));
 console.log('COUPLED_MODAL_MEMBER_ACTIONS '+JSON.stringify(actionEvidence));
 await assert.rejects(()=>reviewBuildingModal(coupled,{...packet,spectrumReview:{...packet.spectrumReview,memberForceReview:{source:''}}}));
 assert.equal(s.driftPairs.length,4);assert.equal(s.massCheck.passed,false);assert.equal(s.wholeBuildingVerified,false);
 near(s.massCheck.cumulativeEffectiveKg,a.result.mass.cumulativeKg[0],1e-10);
 near(d.equivalentDirectionalInertiaPeakN,2*s.equivalentDirectionalInertiaPeakN,1e-10);
 for(const [i,v] of s.driftPairs.entries()){near(d.driftPairs[i].peakDriftRatio,2*v.peakDriftRatio,1e-10);assert.equal(v.heightM,3);}
 for(const m of a.result.modes)near(m.participationFactorsKgSqrt[0]**2,m.effectiveMassKg[0],1e-12);
 await assert.rejects(()=>reviewBuildingModal({...coupled,combinationResultSHA256:'0'.repeat(64)},packet),/Stale modal/);
});

// Independent prefix witness: each mode is a different mass-normalized DOF.
function independentTruncationChecks(run,check){
 const modal={format:'tensorarchitect-multi-surface-modal-result',sourceRevision:1,sourceModelSHA256:'a'.repeat(64),modelSHA256:'b'.repeat(64),inputSHA256:'c'.repeat(64),freeDofIndices:[0,6],mass:{representedKg:[6,6,6],projectedKg:[6,6,6]},modes:[
  {mode:1,eigenvaluePerS2:4,periodS:Math.PI,participationFactorsKgSqrt:[Math.sqrt(2),0,0],effectiveMassKg:[2,0,0],freeMassNormalizedVector:[1/Math.sqrt(2),0]},
  {mode:2,eigenvaluePerS2:16,periodS:Math.PI/2,participationFactorsKgSqrt:[2,0,0],effectiveMassKg:[4,0,0],freeMassNormalizedVector:[0,.5]}]};
 const nodes=[{id:'A',position:[0,0,0]},{id:'B',position:[0,0,3]}],p={direction:'X',minimumModeledMassRatio:.9,spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:'Independent synthetic curve',dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:4,acceleration:2}]},driftPairs:[{id:'AB',lowerNodeId:'A',upperNodeId:'B',source:'Synthetic pair'}],modeTruncationReview:{source:'Synthetic comparison',modeCounts:[1,2],relativeTolerance:.01,absoluteTolerances:{displacementM:1e-8,driftRatio:1e-8,forceN:1e-8,momentNm:1e-8}}};
 const before=JSON.stringify({modal,nodes,p}),a=run(modal,nodes,p),t=a.modeTruncationReview,c=t.comparisons[0],rho=8*.05**2*1.5*.5**1.5/((1-.5**2)**2+4*.05**2*.5*1.5**2);
 const expected=Math.sqrt(.5**2+.125**2-2*rho*.5*.125);
 check('mass gate independent',t.massPassed&&t.prefixes[0].effectiveMassKg===2&&t.prefixes[1].effectiveMassKg===6);
 check('response failure retained',!t.responsePassed&&!t.passed&&c.failedChannelCount>0);
 check('scope',t.channelCount===5&&c.checkedChannelCount===5);
 const drift=c.failedChannels.find(v=>v.channel==='drift:AB');
 check('independent signed drift',Math.abs(drift.currentPeak-expected/3)<1e-12&&Math.abs(drift.previousPeak-1/6)<1e-12);
 check('non simultaneous and non approval',t.completeSpectrumVerified===false&&t.engineeringApproved===false&&a.wholeBuildingVerified===false);
 check('input unchanged',JSON.stringify({modal,nodes,p})===before);
 const loose=JSON.parse(JSON.stringify(p));loose.modeTruncationReview.relativeTolerance=1;
 check('response passes explicit loose diagnostic tolerance',run(modal,nodes,loose).modeTruncationReview.passed);
 const partial=JSON.parse(JSON.stringify(modal));partial.mass.representedKg[0]=12;
 check('mass fails despite response passes',!run(partial,nodes,loose).modeTruncationReview.passed&&run(partial,nodes,loose).modeTruncationReview.responsePassed);
 const negatives=[];
 for(const [name,mut] of [['missing source',q=>q.source=''],['duplicate prefix',q=>q.modeCounts=[1,1]],['missing final prefix',q=>q.modeCounts=[1]],['out of range',q=>q.modeCounts=[1,3]],['zero absolute tolerance',q=>q.absoluteTolerances.forceN=0],['missing moment tolerance',q=>delete q.absoluteTolerances.momentNm],['invalid relative tolerance',q=>q.relativeTolerance=-1]]){
  const q=JSON.parse(JSON.stringify(p));mut(q.modeTruncationReview);let err;try{run(modal,nodes,q)}catch(e){err=e.message}
  check(name,!!err);negatives.push({name,error:err});
 }
 return {channelCount:t.channelCount,failedChannelCount:c.failedChannelCount,expectedRelativeDisplacementM:expected,actualRelativeDisplacementM:a.driftPairs[0].peakRelativeDisplacementM,negatives};
}
test('nested CQC truncation checks signed drift and independent mass gate',()=>independentTruncationChecks(reviewCoupledSpectrum,(name,pass)=>assert.ok(pass,name)));

async function fourStoreyTruncationWitness(check,counts=[6,12,18,24]){
 const p=await fourStoreyRequest(3,1,1);p.model.frame.materials[0].density=2500;p.expectedModelSHA256=await hashJSON(p.model);
 const input={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request:p}],combinations:[{id:'Base',source:src,factors:[{caseId:'G',factor:1}]}]};
 const combinations=await solveMultiSurfaceLoadCombinations(input),combinationResultSHA256=await hashJSON(combinations);
 const coupled={stageCalculated:true,sourceRevision:combinations.sourceRevision,projectSHA256:combinations.sourceModelSHA256,combinationResultSHA256,combinations};
 const packet={caseId:'Base',expectedCombinationResultSHA256:combinationResultSHA256,source:src,modeCount:counts.at(-1),surfaceMass:[...p.model.plates,...p.model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),
 spectrumReview:{direction:'X',minimumModeledMassRatio:.9,memberForceReview:{source:src},spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:src,dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:4,acceleration:2}]},driftPairs:[1,2,3,4].map(i=>({id:'L'+i,lowerNodeId:'N'+(i-1)+'_0',upperNodeId:'N'+i+'_0',source:src})),
 modeTruncationReview:{source:src,modeCounts:counts,relativeTolerance:.02,absoluteTolerances:{displacementM:1e-8,driftRatio:1e-8,forceN:.01,momentNm:.01}}}};
 const a=await reviewBuildingModal(coupled,packet),s=a.spectrumReview,t=s.modeTruncationReview;
 check('requested modes and 108 free DOFs',a.result.modes.length===counts.at(-1)&&a.result.execution.freeDofs===108);
 check('all 32 members and 413 channels',s.memberForceReview.members.length===32&&t.channelCount===413);
 const modeVectors=a.result.modes,free=new Map(a.result.freeDofIndices.map((v,i)=>[v,i]));
 const idx=new Map(s.frameNodes.map((v,i)=>[v.nodeId,i]));
 const disp=(id,m,i)=>{const j=free.get(6*idx.get(id));return j===undefined?0:m.freeMassNormalizedVector[j]*s.modes[i].modalCoordinate};
 const channels=[{id:'directional-inertia',kind:'forceN',signed:s.modes.map(m=>m.equivalentDirectionalInertiaN)},...s.frameNodes.map(v=>({id:'node:'+v.nodeId,kind:'displacementM',signed:modeVectors.map((m,i)=>disp(v.nodeId,m,i))})),
 ...s.driftPairs.flatMap(v=>{const values=modeVectors.map((m,i)=>disp(v.upperNodeId,m,i)-disp(v.lowerNodeId,m,i));return [{id:'relative:'+v.id,kind:'displacementM',signed:values},{id:'drift:'+v.id,kind:'driftRatio',signed:values.map(x=>x/v.heightM)}]}),
 ...s.memberForceReview.members.flatMap(m=>s.memberForceReview.localEndActionOrder.map((key,j)=>({id:'member:'+m.memberId+':'+key,kind:j%6<3?'forceN':'momentNm',signed:m.modalActions.map(x=>x.localEndActions[j])})))];
 // Independent upper-triangle CQC, not the production full double sum.
 const peak=(v,n)=>{let q=0;for(let i=0;i<n;i++){q+=v[i]**2;for(let j=i+1;j<n;j++)q+=2*v[i]*v[j]*s.correlationMatrix[i][j]}return Math.sqrt(Math.max(0,q))};
 let maxPeakError=0;
 for(const c of t.comparisons){let failed=0;const observed=new Map(c.failedChannels.map(v=>[v.channel,v]));for(const v of channels){
  const x=peak(v.signed,c.fromModeCount),y=peak(v.signed,c.toModeCount),limit=t.absoluteTolerances[v.kind]+t.relativeTolerance*Math.max(x,y),bad=Math.abs(y-x)>limit;
  if(bad){failed++;const row=observed.get(v.id);check('independent failed channel '+v.id,!!row);maxPeakError=Math.max(maxPeakError,Math.abs(row.previousPeak-x)/Math.max(1,x),Math.abs(row.currentPeak-y)/Math.max(1,y));}
 }check('independent failure count',failed===c.failedChannelCount);}
 check('independent CQC peaks',maxPeakError<1e-8);
 check('mass from eigenvector effective masses',t.prefixes.every(v=>Math.abs(v.effectiveMassKg-modeVectors.slice(0,v.modeCount).reduce((sum,m)=>sum+m.effectiveMassKg[0],0))<1e-8));
 check('not approved',!t.completeSpectrumVerified&&!a.engineeringApproved&&!a.wholeBuildingVerified);
 if(counts.at(-1)===108){
  check('complete reduced mass closure',Math.abs(a.result.mass.cumulativeKg[0]-a.result.mass.projectedKg[0])/a.result.mass.projectedKg[0]<1e-10);
  check('all three directional projected masses close',a.result.mass.cumulativeKg.every((v,i)=>Math.abs(v-a.result.mass.projectedKg[i])/a.result.mass.projectedKg[i]<1e-10));
  check('full reduced basis not engineering approval',a.result.engineeringApproved===false&&s.wholeBuildingVerified===false);
  for(const n of [109,0,24.5]){let rejected=false;try{await solveMultiSurfaceModal({...a.request,modeCount:n});}catch(e){rejected=true;}check('invalid requested mode count '+n,rejected);}
 }
 return {execution:a.result.execution,projectedKg:a.result.mass.projectedKg,representedKg:a.result.mass.representedKg,cumulativeKg:a.result.mass.cumulativeKg,maxFrequencyHz:a.result.modes.at(-1).frequencyHz,freeDofs:a.result.execution.freeDofs,channels:t.channelCount,prefixes:t.prefixes,comparisons:t.comparisons.map(({failedChannels,...v})=>v),responsePassed:t.responsePassed,massPassed:t.massPassed,passed:t.passed,maxPeakError};
}
test('four-storey coupled spectrum truncation covers all returned frame responses',async()=>{
 const evidence=await fourStoreyTruncationWitness((name,pass)=>assert.ok(pass,name));
 console.log('COUPLED_SPECTRUM_TRUNCATION '+JSON.stringify(evidence));
});

 test('four-storey complete reduced basis retains high-mode response and invalid count guards',async()=>{
 const evidence=await fourStoreyTruncationWitness((name,pass)=>assert.ok(pass,name),[24,48,72,96,108]);
 console.log('COUPLED_SPECTRUM_FULL_REDUCED_BASIS '+JSON.stringify(evidence));
});

test('four-storey residual inertia from current reduced model remains separate from spectrum and constrained mass',async()=>{
 const p=await fourStoreyRequest(3,1,1);p.model.frame.materials[0].density=2500;p.expectedModelSHA256=await hashJSON(p.model);
 const input={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request:p}],combinations:[{id:'Base',source:src,factors:[{caseId:'G',factor:1}]}]};
 const combinations=await solveMultiSurfaceLoadCombinations(input),combinationResultSHA256=await hashJSON(combinations);
 const coupled={stageCalculated:true,sourceRevision:combinations.sourceRevision,projectSHA256:combinations.sourceModelSHA256,combinationResultSHA256,combinations};
 const packet={caseId:'Base',expectedCombinationResultSHA256:combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...p.model.plates,...p.model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),residualMassReview:{direction:'X',zeroPeriodAccelerationMPerS2:2,source:src}};
 const a=await reviewBuildingModal(coupled,packet),f=await reviewBuildingModal(coupled,{...packet,modeCount:108}),z=await reviewBuildingModal(coupled,{...packet,residualMassReview:{...packet.residualMassReview,zeroPeriodAccelerationMPerS2:4}});
 const ra=a.result.residualMassReview,rf=f.result.residualMassReview,rz=z.result.residualMassReview;
 assert.equal(ra.omittedModeCount,102);assert.equal(rf.omittedModeCount,0);
 assert.ok(ra.mass.omittedReducedKg>0);assert.equal(rf.mass.omittedReducedKg,0);
 assert.ok(rf.mass.representedMinusProjectedKg>0);assert.equal(ra.combinedWithSpectrum,false);assert.equal(ra.engineeringApproved,false);
 const independent=ra.freeDofIndices.map((_,j)=>-2*f.result.modes.slice(6).reduce((sum,v)=>sum+v.participationFactorsKgSqrt[0]*v.freeMassNormalizedVector[j]/v.eigenvaluePerS2,0));
 const norm=v=>Math.max(...v.map(Math.abs)),err=(x,y)=>norm(x.map((v,i)=>v-y[i]))/Math.max(1e-15,norm(y));
 assert.ok(norm(ra.residualGeneralizedDisplacement)>0);assert.ok(err(ra.residualGeneralizedDisplacement,independent)<1e-7);
 assert.ok(err(rz.residualGeneralizedDisplacement,ra.residualGeneralizedDisplacement.map(v=>2*v))<1e-10);
 assert.ok(norm(rf.residualGeneralizedDisplacement)<norm(ra.residualGeneralizedDisplacement)*1e-7);
 for(const bad of [{source:''},{direction:'Z'},{zeroPeriodAccelerationMPerS2:-1}]){
  await assert.rejects(()=>reviewBuildingModal(coupled,{...packet,residualMassReview:{...packet.residualMassReview,...bad}}));
 }
 await assert.rejects(()=>reviewBuildingModal({...coupled,combinationResultSHA256:'0'.repeat(64)},packet),/Stale modal/);
 console.log('COUPLED_RESIDUAL_INERTIA '+JSON.stringify({six:ra.mass,full:rf.mass,checks:ra.checks,fullChecks:rf.checks,independentError:err(ra.residualGeneralizedDisplacement,independent),fullResidualNorm:norm(rf.residualGeneralizedDisplacement)}));
});


/** Independent rectangular surface witness for current coupled response; no production B/g operators. */
async function recoveredSurfaceWitness(check){
 const p=await fourStoreyRequest(3,1,1);
 p.model.frame.materials[0].density=2500;p.expectedModelSHA256=await hashJSON(p.model);
 const combinations=await solveMultiSurfaceLoadCombinations({format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request:p}],combinations:[{id:'Base',source:src,factors:[{caseId:'G',factor:1}]}]});
 const combinationResultSHA256=await hashJSON(combinations),coupled={stageCalculated:true,sourceRevision:combinations.sourceRevision,projectSHA256:combinations.sourceModelSHA256,combinationResultSHA256,combinations};
 const packet={caseId:'Base',expectedCombinationResultSHA256:combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...p.model.plates,...p.model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),surfaceForceReview:{source:src},spectrumReview:{direction:'X',minimumModeledMassRatio:.9,spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:src,dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:4,acceleration:2}]},driftPairs:[]}};
 const a=await reviewBuildingModal(coupled,packet),b=await reviewBuildingModal(coupled,{...packet,spectrumReview:{...packet.spectrumReview,spectrum:{...packet.spectrumReview.spectrum,points:[{period:0,acceleration:4},{period:4,acceleration:4}]}}});
 const out=a.surfaceForceReview,twice=b.surfaceForceReview,modal=a.result;
 check('coupled 108 free DOFs',modal.execution.freeDofs===108);
 check('all eight surfaces and twelve elements',out.surfaceCount===8&&out.elementCount===12);
 check('no approval or convergence claim',!out.engineeringApproved&&!out.readyForConstruction&&!out.surfaceConvergenceVerified&&!out.simultaneousSignedState);
 const frame=p.model.frame.nodes,fi=new Map(frame.map((n,i)=>[n.id,i])),free=new Map(modal.freeDofIndices.map((d,i)=>[d,i]));
 const peak=(v)=>{let q=0;for(let i=0;i<v.length;i++){q+=v[i]*v[i];for(let j=i+1;j<v.length;j++)q+=2*v[i]*v[j]*a.spectrumReview.correlationMatrix[i][j];}return Math.sqrt(Math.max(0,q));};
 const rel=(x,y)=>Math.abs(x-y)/Math.max(1,Math.abs(x),Math.abs(y));
 let signedCount=0,maxActionError=0,maxCqcError=0,maxScalingError=0,maxPeak=0;
 for(const surface of out.surfaces){
  const isWall=surface.type==='wall',record=(isWall?p.model.walls:p.model.plates).find(v=>v.id===surface.surfaceId),m=record.model,link=new Map(record.connections.map(v=>[v.surfaceNodeId,v.frameNodeId]));
  check('identity '+surface.surfaceId,surface.objectId===record.objectId);
  const expectedIds=isWall?['T0','T1']:['Q'];
  check('element identity coverage '+surface.surfaceId,surface.elements.map(e=>e.elementId).join(',')===expectedIds.join(','));
  for(const element of surface.elements){
   const other=twice.surfaces.find(v=>v.surfaceId===surface.surfaceId).elements.find(v=>v.elementId===element.elementId);
   const expected=[];
   for(const [i,mode] of modal.modes.entries()){
    const q=mode.participationFactorsKgSqrt[0]*a.spectrumReview.modes[i].spectralAccelerationMPerS2/mode.eigenvaluePerS2;
    const value=(id,d)=>{const j=free.get(6*fi.get(link.get(id))+d);return j===undefined?0:mode.freeMassNormalizedVector[j]*q;};
    let v;
    if(isWall){
     const axis=m.axis==='+X'?0:1,xy=element.nodeIds.map(id=>{const [u,z]=id.slice(1).split(':').map(Number);return [u*m.lengthM/m.subdivisionsU,z*m.heightM/m.subdivisionsV];});
     const [[x0,y0],[x1,y1],[x2,y2]]=xy,dx1=x1-x0,dy1=y1-y0,dx2=x2-x0,dy2=y2-y0,det=dx1*dy2-dx2*dy1;
     const gradient=d=>{const [w0,w1,w2]=element.nodeIds.map(id=>value(id,d));return [((w1-w0)*dy2-(w2-w0)*dy1)/det,(dx1*(w2-w0)-dx2*(w1-w0))/det];};
     const [ux,uz]=gradient(axis),[wx,wz]=gradient(2),D=m.EPa/(1-m.nu*m.nu),stress=[D*(ux+m.nu*wz),D*(wz+m.nu*ux),m.EPa/(2*(1+m.nu))*(uz+wx)];
     v=[...stress,...stress.map(x=>x*m.thicknessM)];
    }else{
     const ns=element.nodeIds.map(id=>m.nodes.find(n=>n.id===id)),L=ns[1].xM-ns[0].xM,H=ns[3].yM-ns[0].yM;
     const vals=d=>element.nodeIds.map(id=>value(id,d)),w=vals(2).map(x=>-x),rx=vals(4),ry=vals(3).map(x=>-x);
     const dx=z=>(z[1]+z[2]-z[0]-z[3])/(2*L),dy=z=>(z[2]+z[3]-z[0]-z[1])/(2*H),avg=z=>z.reduce((s,x)=>s+x,0)/4;
     const D=m.EPa*m.thicknessM**3/(12*(1-m.nu*m.nu)),S=m.shearCorrection*m.EPa*m.thicknessM/(2*(1+m.nu));
     v=[D*(dx(rx)+m.nu*dy(ry)),D*(dy(ry)+m.nu*dx(rx)),D*(1-m.nu)/2*(dy(rx)+dx(ry)),S*(dx(w)-avg(rx)),S*(dy(w)-avg(ry))];
    }
    expected.push(v);const got=element.modalActions[i].components,scale=Math.max(1,...v.map(Math.abs));
    check('signed component length',got.length===v.length);
    maxActionError=Math.max(maxActionError,...got.map((x,j)=>Math.abs(x-v[j])/scale));signedCount+=v.length;
   }
   for(let j=0;j<surface.componentOrder.length;j++){
    const got=element.peakAbsoluteComponents[j],want=peak(expected.map(v=>v[j]));
    maxCqcError=Math.max(maxCqcError,rel(got,want));maxScalingError=Math.max(maxScalingError,rel(other.peakAbsoluteComponents[j],2*got));maxPeak=Math.max(maxPeak,got);
   }
  }
 }
 check('408 signed actions',signedCount===408);
 check('independent derivatives',maxActionError<1e-8);
 check('independent upper triangle CQC',maxCqcError<1e-8);
 check('double spectrum scaling',maxScalingError<1e-10);
 check('nonzero response',maxPeak>0);
 for(const [name,patch] of [['missing spectrum',{spectrumReview:undefined}],['missing source',{surfaceForceReview:{source:''}}],['stale binding',{expectedCombinationResultSHA256:'0'.repeat(64)}]]){
  const bad={...packet,...patch};if(name==='missing spectrum')delete bad.spectrumReview;
  let rejected=false;try{await reviewBuildingModal(coupled,bad)}catch(e){rejected=true;}
  check(name,rejected);
 }
 return {freeDofs:modal.execution.freeDofs,surfaces:out.surfaceCount,elements:out.elementCount,signedCount,maxActionError,maxCqcError,maxScalingError,maxPeak};
}
test('recovered four-storey coupled surface actions: independent derivatives and stale binding',async()=>{
 const result=await recoveredSurfaceWitness((name,pass)=>assert.ok(pass,name));
 console.log('COUPLED_SURFACE_ACTIONS '+JSON.stringify(result));
});

test('BIM-bound explicit fixed-base solve retains physical footing omissions and rejects unsupported sources',async()=>{
 const q=await boundWallsFixture(),m=q.staticRequest.model,footIds=m.footings.map(f=>f.objectId),soil=await runBimBoundMultiSurfaceWalls(q);
 assert.equal(soil.boundaryReview.mode,'explicit-winkler-footings');
 m.footings=[];q.footingSources=[];await rebindPlateFixture(q);
 const before=structuredClone(q),r=await runBimBoundMultiSurfaceWalls(q);
 assert.deepEqual(q,before);assert.equal(r.result.status,'candidate-static-fixed-base');
 assert.equal(r.boundaryReview.mode,'explicit-frame-restraints-no-soil-model');
 assert.equal(r.boundaryReview.physicalSupportVerified,false);
 assert.equal(r.boundaryReview.geotechnicalVerified,false);
 assert.deepEqual(r.boundaryReview.unrepresentedFoundationIds,footIds);
 assert.deepEqual(r.boundaryReview.frameRestrainedNodeIds,['B0','B1','B2','B3']);
 assert.equal(r.footingBindings.length,0);assert.equal(r.result.footings.length,0);
 assert.equal(r.memberBindings.length,16);assert.equal(r.plateBindings.length,2);assert.equal(r.wallBindings.length,2);
 for(const id of footIds)assert.ok(r.coverage.unrepresentedOrUnverifiedObjects.some(o=>o.objectId===id));
 const support=r.result.frameNodes.filter(n=>n.id.startsWith('B'));
 assert.ok(support.every(n=>n.displacement.every(x=>x===0)));
 near(support.reduce((s,n)=>s+n.reaction[2],0),11000,1e-8);
 const direct=await solveMultiSurfaceFrame(q.staticRequest);assert.deepEqual(r.result,direct);
 const {runMultiSurfaceBimTool,MULTI_SURFACE_BIM_TOOL}=await import('../../dist/core/project-tasks/multi-surface-bim-production.js');
 const workbench=await runMultiSurfaceBimTool(MULTI_SURFACE_BIM_TOOL,q);
 assert.equal(workbench.status,'calculated');assert.deepEqual(workbench.results.boundaryReview,r.boundaryReview);
 assert.ok(footIds.every(id=>workbench.tables.find(t=>t.id==='multi-surface-omissions').rows.some(o=>o.objectId===id)));
 assert.equal(workbench.readyForConstruction,false);
 assert.ok(Math.max(r.result.execution.forceResidual,r.result.execution.momentResidual,r.result.execution.energyResidual,r.result.execution.freeBackwardError)<=1e-8);
 assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 const rev=structuredClone(q);rev.staticRequest.model.plates[1].model.elements.forEach(e=>e.pressurePa*=2);
 await assert.rejects(()=>runBimBoundMultiSurfaceWalls(rev),/Stale/);await rebindPlateFixture(rev);
 const revised=await runBimBoundMultiSurfaceWalls(rev);
 near(revised.result.frameNodes.filter(n=>n.id.startsWith('B')).reduce((s,n)=>s+n.reaction[2],0),14000,1e-8);
 const bad=structuredClone(q);bad.footingSources=[{footingId:'F0',referencePlane:'top',source:src}];await assert.rejects(()=>runBimBoundMultiSurfaceWalls(bad),/footing source/);
 const noBasis=structuredClone(q);noBasis.staticRequest.model.frame.basis.source='';await rebindPlateFixture(noBasis);await assert.rejects(()=>runBimBoundMultiSurfaceWalls(noBasis));
 const noRestraints=structuredClone(q);noRestraints.staticRequest.model.frame.nodes.forEach(n=>n.restraints=Array(6).fill(false));await rebindPlateFixture(noRestraints);await assert.rejects(()=>runBimBoundMultiSurfaceWalls(noRestraints));
 console.log('Fixed-base BIM receipt',JSON.stringify({fixedBase:r.boundaryReview,soil:soil.boundaryReview,verticalReactionN:support.reduce((s,n)=>s+n.reaction[2],0),revisedVerticalReactionN:revised.result.frameNodes.filter(n=>n.id.startsWith('B')).reduce((s,n)=>s+n.reaction[2],0),execution:r.result.execution,sourceSHA256:r.projectSHA256,modelSHA256:r.modelSHA256,revisedModelSHA256:revised.modelSHA256}));
});

test('BIM-bound fixed-base review works with an independently resized plan and keeps foundation scope unresolved',async()=>{
 const q=await boundWallsFixture(),m=q.staticRequest.model,b=q.project.buildings[0],scale=1.5;
 const local=p=>{p[0]*=scale;p[1]*=scale;};
 const world=p=>{p[0]=b.x+(p[0]-b.x)*scale;p[1]=b.y+(p[1]-b.y)*scale;};
 for(const n of m.frame.nodes)world(n.position);
 for(const p of m.plates)for(const n of p.model.nodes){n.xM=b.x+(n.xM-b.x)*scale;n.yM=b.y+(n.yM-b.y)*scale;}
 for(const w of m.walls){world(w.model.originM);w.model.lengthM*=scale;}
 const ids=new Set([...m.frame.members,...m.plates,...m.footings].map(v=>v.objectId));
 for(const e of q.project.bim.elements.filter(v=>ids.has(v.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}else if(g.kind==='box'){g.x*=scale;g.y*=scale;g.width*=scale;g.depth*=scale;}}
 for(const n of q.project.bim.authoring.nodes){n.x*=scale;n.y*=scale;}
 for(const o of q.project.bim.authoring.openings){o.offset*=scale;o.width*=scale;}
 m.footings=[];q.footingSources=[];q.project=normalizeBuildingProject(q.project);await rebindPlateFixture(q);
 const r=await runBimBoundMultiSurfaceWalls(q),reaction=r.result.frameNodes.filter(n=>n.id.startsWith('B')).reduce((s,n)=>s+n.reaction[2],0);
 assert.deepEqual(r.plateBindings.map(p=>p.areaM2),[9,6.75]);
 near(reaction,4000+7000*scale**2,1e-8);assert.equal(r.boundaryReview.unrepresentedFoundationIds.length,4);
 assert.equal(r.boundaryReview.physicalSupportVerified,false);assert.equal(r.engineeringApproved,false);
 assert.ok(Math.max(r.result.execution.forceResidual,r.result.execution.momentResidual,r.result.execution.energyResidual,r.result.execution.freeBackwardError)<=1e-8);
 console.log('Resized fixed-base BIM receipt',JSON.stringify({scale,reaction,execution:r.result.execution,plateAreasM2:r.plateBindings.map(p=>p.areaM2),modelSHA256:r.modelSHA256}));
});

// Canonical analytical axes must not depend on authored endpoint order.
for(const axis of ['+X','+Y'])test(`BIM wall reversed ${axis} with asymmetric opening preserves the coupled solution`,async()=>{
 const q=await boundWallsFixture(),a=q.project.bim.authoring,m=q.staticRequest.model;
 a.openings[0].width=.5;m.walls[0].model.openings[0].i1=2;
 if(axis==='+Y'){
  a.nodes[1].x=0;a.nodes[1].y=2;
  for(const w of m.walls){w.model.axis=axis;for(const c of w.connections)c.frameNodeId=c.frameNodeId.replace(/1$/,'3');}
 }
 await rebindPlateFixture(q);const first=await runBimBoundMultiSurfaceWalls(q);
 const rev=structuredClone(q),ra=rev.project.bim.authoring;
 for(const w of ra.walls)[w.startNodeId,w.endNodeId]=[w.endNodeId,w.startNodeId];
 ra.openings[0].offset=1;
 await assert.rejects(()=>runBimBoundMultiSurfaceWalls(rev),/Stale/);
 await rebindPlateFixture(rev);const before=structuredClone(rev),second=await runBimBoundMultiSurfaceWalls(rev);
 assert.deepEqual(rev,before);assert.notEqual(first.projectSHA256,second.projectSHA256);
 assert.deepEqual(second.wallBindings.map(w=>w.axis),[axis,axis]);
 assert.deepEqual(second.wallBindings.map(w=>w.originM),first.wallBindings.map(w=>w.originM));
 assert.deepEqual(second.wallBindings[0].openings,first.wallBindings[0].openings);
 near(second.wallBindings[0].areaM2,5.5,1e-8);
 assert.deepEqual(second.result.frameNodes,first.result.frameNodes);
 assert.deepEqual(second.result.surfaces,first.result.surfaces);
 assert.deepEqual(second.result.footings,first.result.footings);
 const reaction=second.result.footings.reduce((s,f)=>s+f.centerReaction[0],0);
 near(reaction,11000,1e-8);
 const e=second.result.execution,maxResidual=Math.max(e.forceResidual,e.momentResidual,e.energyResidual,e.freeBackwardError);
 assert.ok(maxResidual<=1e-8);assert.equal(second.engineeringApproved,false);
 assert.ok(second.wallBindings.flatMap(w=>w.interfaces).every(i=>!i.physicalConnectionVerified));
 const bad=structuredClone(rev);bad.project.bim.authoring.openings[0].offset=.5;
 await rebindPlateFixture(bad);await assert.rejects(()=>runBimBoundMultiSurfaceWalls(bad),/hosted opening/);
 console.log('Wall direction regression',JSON.stringify({axis,reactionN:reaction,netAreaM2:second.wallBindings[0].areaM2,maxResidual,execution:e}));
});


import {prepareBimWallModel} from '../../dist/core/structural/bim-wall-model-input.js';
test('BIM wall preparation derives geometry and changed opening for the real coupled solve',async()=>{
 const q=await boundWallsFixture(),a=q.project.bim.authoring,w=q.staticRequest.model.walls[0],v=w.model;
 const input=()=>({project:q.project,expectedProjectSHA256:q.staticRequest.expectedSourceModelSHA256,objectId:w.objectId,subdivisionsU:v.subdivisionsU,subdivisionsV:v.subdivisionsV,EPa:v.EPa,nu:v.nu,sources:v.sources,nodes:v.nodes,openingSources:a.openings.map(o=>({objectId:o.id,source:src}))});
 const original=structuredClone(q),first=await runBimBoundMultiSurfaceWalls(q),prepared=await prepareBimWallModel(input());
 assert.deepEqual(q,original);assert.deepEqual(prepared.model,v);near(prepared.areaM2,5,1e-8);
 w.model=prepared.model;await rebindPlateFixture(q);assert.deepEqual((await runBimBoundMultiSurfaceWalls(q)).result,first.result);
 const old=input();a.openings[0].width=.5;await rebindPlateFixture(q);
 await assert.rejects(()=>prepareBimWallModel({...old,project:q.project}),/Stale/);
 await assert.rejects(()=>runBimBoundMultiSurfaceWalls(q),/hosted opening/);
 const revised=await prepareBimWallModel(input());assert.notEqual(revised.modelSHA256,prepared.modelSHA256);near(revised.areaM2,5.5,1e-8);
 w.model=revised.model;await rebindPlateFixture(q);const r=await runBimBoundMultiSurfaceWalls(q);
 const reaction=r.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),e=r.result.execution,residual=Math.max(e.forceResidual,e.momentResidual,e.energyResidual,e.freeBackwardError);
 near(reaction,11000,1e-8);assert.ok(residual<=1e-8);assert.notDeepEqual(r.result.surfaces,first.result.surfaces);
 assert.equal(revised.physicalConnectionVerified,false);assert.equal(r.engineeringApproved,false);
 await assert.rejects(()=>prepareBimWallModel({...input(),openingSources:[]}),/opening source/);
 await assert.rejects(()=>prepareBimWallModel({...input(),nodes:[]}),/wall grid node/);
 const off=structuredClone(q);off.project.bim.authoring.openings[0].width=.51;await rebindPlateFixture(off);
 await assert.rejects(()=>prepareBimWallModel({...input(),project:off.project,expectedProjectSHA256:off.staticRequest.expectedSourceModelSHA256}),/off the explicit wall grid/);
 console.log('Prepared wall coupled result',JSON.stringify({reaction,areaBefore:prepared.areaM2,areaAfter:revised.areaM2,residual,modelBefore:prepared.modelSHA256,modelAfter:revised.modelSHA256}));
});
test('BIM wall preparation feeds all walls on a resized reversed-axis fixed-base building',async()=>{
 const q=await boundWallsFixture(),m=q.staticRequest.model,b=q.project.buildings[0],scale=1.5,a=q.project.bim.authoring;
 const local=p=>{p[0]*=scale;p[1]*=scale;};
 for(const n of m.frame.nodes){n.position[0]=b.x+(n.position[0]-b.x)*scale;n.position[1]=b.y+(n.position[1]-b.y)*scale;}
 for(const p of m.plates)for(const n of p.model.nodes){n.xM=b.x+(n.xM-b.x)*scale;n.yM=b.y+(n.yM-b.y)*scale;}
 const ids=new Set([...m.frame.members,...m.plates,...m.footings].map(v=>v.objectId));
 for(const e of q.project.bim.elements.filter(v=>ids.has(v.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}else if(g.kind==='box'){g.x*=scale;g.y*=scale;g.width*=scale;g.depth*=scale;}}
 for(const n of a.nodes){n.x*=scale;n.y*=scale;}
 a.nodes[1].x=0;a.nodes[1].y=3;
 for(const h of a.walls)[h.startNodeId,h.endNodeId]=[h.endNodeId,h.startNodeId];
 a.openings[0].offset=.75;a.openings[0].width=1.5;
 m.footings=[];q.footingSources=[];q.project=normalizeBuildingProject(q.project);await rebindPlateFixture(q);
 const areas=[];
 for(const w of m.walls){const v=w.model,p=await prepareBimWallModel({project:q.project,expectedProjectSHA256:q.staticRequest.expectedSourceModelSHA256,objectId:w.objectId,subdivisionsU:v.subdivisionsU,subdivisionsV:v.subdivisionsV,EPa:v.EPa,nu:v.nu,sources:v.sources,nodes:v.nodes,openingSources:a.openings.filter(o=>o.wallId===w.objectId).map(o=>({objectId:o.id,source:src}))});
  assert.equal(p.model.axis,'+Y');assert.equal(p.model.lengthM,3);areas.push(p.areaM2);w.model=p.model;for(const c of w.connections)c.frameNodeId=c.frameNodeId.replace(/1$/,'3');}
 await rebindPlateFixture(q);const r=await runBimBoundMultiSurfaceWalls(q),reaction=r.result.frameNodes.filter(n=>n.id.startsWith('B')).reduce((s,n)=>s+n.reaction[2],0),e=r.result.execution,residual=Math.max(e.forceResidual,e.momentResidual,e.energyResidual,e.freeBackwardError);
 near(reaction,19750,1e-8);assert.deepEqual(areas,[7.5,9]);assert.ok(residual<=1e-8);assert.equal(r.boundaryReview.unrepresentedFoundationIds.length,4);assert.equal(r.engineeringApproved,false);
 console.log('Prepared resized walls coupled result',JSON.stringify({reaction,areas,residual}));
});


test('BIM slab preparation reconstructs both floor meshes and re-solves a revised opening',async()=>{
 const {prepareBimPlateModel}=await import('../../dist/core/structural/bim-plate-model-input.js');
 const q=await boundFrameFootingFixture(),m=q.staticRequest.model,old=await runBimBoundFrameFootings(q),original=structuredClone(q);
 const build=async(p,upper)=>{
  const grid=upper?[0,.25,.75,1]:[0,1],v=p.model,conditions=grid.flatMap((y,j)=>grid.map((x,i)=>({id:`N${i}:${j}`,fixed:[false,false,false],supportSource:src}))),loads=[];
  for(let j=0;j<grid.length-1;j++)for(let i=0;i<grid.length-1;i++)if(!upper||i!==1||j!==1)loads.push({id:`E${i}:${j}`,pressurePa:1000,source:src});
  const input={project:q.project,expectedProjectSHA256:q.staticRequest.expectedSourceModelSHA256,objectId:p.objectId,gridX:grid,gridY:grid,EPa:v.EPa,nu:v.nu,shearCorrection:v.shearCorrection,foundationModulusNPerM3:v.foundationModulusNPerM3,sources:v.sources,nodeConditions:conditions,cellLoads:loads};
  return {input,result:await prepareBimPlateModel(input)};
 };
 const a=await build(m.plates[0],false),b=await build(m.plates[1],true);assert.deepEqual(q,original);near(a.result.areaM2,4);near(b.result.areaM2,3);
 m.plates[0].model=a.result.model;m.plates[0].connections=['N0:0','N1:0','N1:1','N0:1'].map((surfaceNodeId,i)=>({surfaceNodeId,frameNodeId:'T'+i,source:src}));m.plates[1].model=b.result.model;
 await rebindPlateFixture(q);const baseline=await runBimBoundFrameFootings(q);near(baseline.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),11000,1e-8);
 for(const n of old.result.frameNodes){const v=baseline.result.frameNodes.find(v=>v.id===n.id);assert.ok(Math.max(...v.displacement.map((x,i)=>Math.abs(x-n.displacement[i])))<1e-10);}
 const saved=structuredClone(q);q.project.bim.elements.find(e=>e.id===m.plates[1].objectId).geometry.holes[0]=[[.5,.5],[.5,1.5],[1,1.5],[1,.5]];q.project.revision++;await rebindPlateFixture(q);
 await assert.rejects(()=>prepareBimPlateModel({...b.input,project:q.project}),/Stale/);await assert.rejects(()=>runBimBoundFrameFootings(q));
 const changed={...b.input,project:q.project,expectedProjectSHA256:q.staticRequest.expectedSourceModelSHA256,gridX:[0,.25,.5,1]};
 const updated=await prepareBimPlateModel(changed);near(updated.areaM2,3.5);m.plates[1].model=updated.model;await rebindPlateFixture(q);const r=await runBimBoundFrameFootings(q);
 const reaction=r.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),e=r.result.execution,residual=Math.max(e.forceResidual,e.momentResidual,e.energyResidual,e.freeBackwardError);
 near(reaction,11500,1e-8);assert.ok(residual<=1e-8);assert.notEqual(updated.modelSHA256,b.result.modelSHA256);assert.equal(updated.physicalConnectionVerified,false);assert.equal(r.engineeringApproved,false);assert.deepEqual(saved.project,original.project);
 for(const bad of [{...changed,nodeConditions:[]},{...changed,cellLoads:[]},{...changed,gridX:[0,.3,.5,1]}])await assert.rejects(()=>prepareBimPlateModel(bad));
 console.log('BIM slab preparation',JSON.stringify({areas:[a.result.areaM2,b.result.areaM2,updated.areaM2],reaction,residual,oldModel:b.result.modelSHA256,newModel:updated.modelSHA256}));
});

test('BIM slab preparation supports a resized rectangular plan with explicit fixed-base restraints',async()=>{
 const {prepareBimPlateModel}=await import('../../dist/core/structural/bim-plate-model-input.js');
 const q=await boundFrameFootingFixture(),m=q.staticRequest.model,b=q.project.buildings[0],sx=1.5,sy=2;
 for(const n of m.frame.nodes){n.position[0]=b.x+(n.position[0]-b.x)*sx;n.position[1]=b.y+(n.position[1]-b.y)*sy;}
 const local=p=>{p[0]*=sx;p[1]*=sy;};
 for(const e of q.project.bim.elements){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'&&m.plates.some(p=>p.objectId===e.id)){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}}
 for(const w of m.walls){w.model.originM[0]=b.x+(w.model.originM[0]-b.x)*sx;w.model.originM[1]=b.y+(w.model.originM[1]-b.y)*sy;w.model.lengthM*=sx;}
 m.footings=[];q.footingSources=[];q.project.revision++;await rebindPlateFixture(q);
 for(let k=0;k<m.plates.length;k++){
  const p=m.plates[k],v=p.model,grid=k?[0,.25,.75,1]:[0,1],nodeConditions=grid.flatMap((y,j)=>grid.map((x,i)=>({id:`N${i}:${j}`,fixed:[false,false,false],supportSource:src}))),cellLoads=[];
  for(let j=0;j<grid.length-1;j++)for(let i=0;i<grid.length-1;i++)if(!k||i!==1||j!==1)cellLoads.push({id:`E${i}:${j}`,pressurePa:1000,source:src});
  const r=await prepareBimPlateModel({project:q.project,expectedProjectSHA256:q.staticRequest.expectedSourceModelSHA256,objectId:p.objectId,gridX:grid,gridY:grid,EPa:v.EPa,nu:v.nu,shearCorrection:v.shearCorrection,foundationModulusNPerM3:v.foundationModulusNPerM3,sources:v.sources,nodeConditions,cellLoads});
  near(r.areaM2,k?9:12);p.model=r.model;p.elevationM=r.elevationM;
  if(!k)p.connections=['N0:0','N1:0','N1:1','N0:1'].map((surfaceNodeId,i)=>({surfaceNodeId,frameNodeId:'T'+i,source:src}));
 }
 await rebindPlateFixture(q);const r=await runBimBoundFrameFootings(q),reaction=r.result.frameNodes.filter(n=>n.id.startsWith('B')).reduce((s,n)=>s+n.reaction[2],0),e=r.result.execution,residual=Math.max(e.forceResidual,e.momentResidual,e.energyResidual,e.freeBackwardError);
 near(reaction,25000,1e-8);assert.ok(residual<=1e-8);assert.equal(r.boundaryReview.unrepresentedFoundationIds.length,4);assert.equal(r.engineeringApproved,false);
 console.log('BIM slab preparation resized',JSON.stringify({areas:r.plateBindings.map(v=>v.areaM2),reaction,residual}));
});

async function prepareFrameFromExplicitAssignments(q){
 const {prepareBimFrameModel}=await import('../../dist/core/structural/bim-frame-model-input.js');
 const f=q.staticRequest.model.frame;
 const input={project:q.project,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(q.project)),modelId:f.id,basis:f.basis,memberAssignments:f.members.map(v=>({...v,orientation:'forward',connectionSource:src})),nodeConditions:f.nodes.map(({position,...v})=>({...v,supportSource:src})),materials:f.materials,sections:f.sections,loadCases:f.loadCases};
 return {input,result:await prepareBimFrameModel(input)};
}
test('BIM frame preparation derives all explicit axes for the two-storey coupled footing solve',async()=>{
 const q=await boundFrameFootingFixture(),before=structuredClone(q),{input,result}=await prepareFrameFromExplicitAssignments(q);
 assert.deepEqual(q,before);assert.equal(result.bindings.length,16);assert.deepEqual(result.coverage.unassignedObjectIds,[]);assert.equal(result.physicalConnectionVerified,false);assert.equal(result.completeFrameMapping,true);assert.equal(result.inputSHA256,await hashJSON(input));
 assert.deepEqual(result.model.nodes.map(n=>n.position),q.staticRequest.model.frame.nodes.map(n=>n.position));
 q.staticRequest.model.frame=result.model;await rebindPlateFixture(q);
 const r=await runBimBoundFrameFootings(q),reaction=r.result.footings.reduce((s,v)=>s+v.centerReaction[0],0),e=r.result.execution,residual=Math.max(e.forceResidual,e.momentResidual,e.energyResidual,e.freeBackwardError);
 near(reaction,11000,1e-8);assert.ok(residual<=1e-8);
 const {prepareBimFrameModel}=await import('../../dist/core/structural/bim-frame-model-input.js');
 for(const mutate of [x=>x.expectedProjectSHA256='0'.repeat(64),x=>x.memberAssignments[0].connectionSource='',x=>x.memberAssignments[0].orientation='reverse',x=>x.nodeConditions.pop(),x=>x.nodeConditions[0].supportSource='']){
  const bad=structuredClone(input);mutate(bad);await assert.rejects(()=>prepareBimFrameModel(bad));
 }
 const partial=structuredClone(input);partial.memberAssignments.pop();const p=await prepareBimFrameModel(partial);assert.equal(p.coverage.unassignedObjectIds.length,1);assert.equal(p.completeFrameMapping,false);assert.notEqual(p.status,'prepared');
 const split=structuredClone(input),shared=split.memberAssignments[0].to;split.memberAssignments[0].to='EXPLICIT-SPLIT';split.nodeConditions.push({...structuredClone(split.nodeConditions.find(n=>n.id===shared)),id:'EXPLICIT-SPLIT'});const disconnected=await prepareBimFrameModel(split);assert.equal(disconnected.model,null);assert.equal(disconnected.status,'requires-correction');
 const box=structuredClone(input),o=box.project.bim.elements.find(e=>e.id===box.memberAssignments[0].objectId),g=o.geometry;assert.equal(o.category,'column');o.geometry={kind:'box',x:g.start[0]-.2,y:g.start[1]-.125,z:g.start[2],width:.4,depth:.25,height:g.end[2]-g.start[2],rotation:0};box.project.revision++;box.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(box.project));const boxResult=await prepareBimFrameModel(box);assert.deepEqual(boxResult.model.nodes.map(n=>n.position),result.model.nodes.map(n=>n.position));
 console.log('BIM frame preparation two storeys',JSON.stringify({members:result.bindings.length,nodes:result.model.nodes.length,reaction,residual,missing:p.coverage.unassignedObjectIds}));
});

test('BIM frame preparation handles independent three-storey grid, revised elevations and reversed authored axes',async()=>{
 const {fixture:continuous}=await import('../../scripts/structural/continuous-coupled-fixture.mjs');
 const {solveMultiSurfaceFrame}=await import('../../dist/core/structural/multi-surface-frame.js');
 const {prepareBimFrameModel}=await import('../../dist/core/structural/bim-frame-model-input.js');
 const bundle=await continuous('G'),staticRequest=structuredClone(bundle.request.model.blocks[0].request),m=staticRequest.model;
 let p=createBimDemoProject({id:'SYNTHETIC-FRAME-GRID'});const template=p.bim.elements.find(o=>o.category==='foundation'),level=p.levels[0];
 p.buildings[0].x=0;p.buildings[0].y=0;p.levels=Array.from({length:3},(_,i)=>({...level,id:`GRID-L${i}`,name:`Synthetic grid level ${i}`,elevation:3*i,height:3,slabThickness:.15}));
 p.spaces=[];p.walls=[];p.openings=[];p.bim.elements=[];p.bim.assignments=[];
 for(const v of m.frame.members){const a=m.frame.nodes.find(n=>n.id===v.from).position,z=m.frame.nodes.find(n=>n.id===v.to).position,category=a[2]!==z[2]?'column':'beam',i=Math.min(2,Math.floor(Math.min(a[2],z[2])/3)),l=p.levels[i],local=x=>[x[0],x[1],x[2]-l.elevation];
  p.bim.elements.push({...structuredClone(template),id:v.objectId,name:'Synthetic grid '+v.id,category,typeId:category==='column'?'TYPE-COLUMN':'TYPE-BEAM',levelId:l.id,geometry:{kind:'segment',start:local(a),end:local(z),section:'rectangle',width:.4,height:.4,wallThickness:0}});
 }
 p=normalizeBuildingProject(p);const q={project:p,staticRequest},prepared=await prepareFrameFromExplicitAssignments(q),initial=prepared.result;
 assert.equal(initial.bindings.length,120);assert.equal(initial.model.nodes.length,64);assert.deepEqual(initial.coverage.unassignedObjectIds,[]);
 m.frame=initial.model;await rebindPlateFixture(q);const r0=await solveMultiSurfaceFrame(staticRequest);
 // New revision: storey heights increase uniformly, preserving all explicit topology IDs.
 const revised=structuredClone(p);revised.revision++;const scale=7/6;
 for(const l of revised.levels){l.elevation*=scale;l.height*=scale;}
 for(const o of revised.bim.elements){o.geometry.start[2]*=scale;o.geometry.end[2]*=scale;}
 const reversed=revised.bim.elements[0];[reversed.geometry.start,reversed.geometry.end]=[reversed.geometry.end,reversed.geometry.start];
 const nextInput=structuredClone(prepared.input);nextInput.project=normalizeBuildingProject(revised);await assert.rejects(()=>prepareBimFrameModel(nextInput),/Stale/);
 nextInput.expectedProjectSHA256=await hashJSON(nextInput.project);nextInput.memberAssignments[0].orientation='reverse';
 const next=await prepareBimFrameModel(nextInput);assert.notEqual(next.modelSHA256,initial.modelSHA256);assert.equal(await hashJSON(p),initial.projectSHA256);
 near(Math.max(...next.model.nodes.map(n=>n.position[2])),10.5);m.frame=next.model;
 for(const plate of m.plates)plate.elevationM*=scale;for(const w of m.walls)w.model.heightM*=scale;
 q.project=nextInput.project;await rebindPlateFixture(q);const r=await solveMultiSurfaceFrame(staticRequest);
 for(const out of [r0,r]){const reaction=out.footings.reduce((s,f)=>s+f.centerReaction[0],0);near(reaction,912000,1e-8);assert.ok(out.execution.freeBackwardError<=1e-8);}
 assert.notDeepEqual(r.frameNodes.map(n=>n.displacement),r0.frameNodes.map(n=>n.displacement));
 console.log('BIM frame preparation three storeys',JSON.stringify({members:next.bindings.length,nodes:next.model.nodes.length,oldHeight:9,newHeight:10.5,reaction:r.footings.reduce((s,f)=>s+f.centerReaction[0],0),residual:r.execution.freeBackwardError,oldRoofDisplacement:r0.frameNodes.at(-1).displacement[2],newRoofDisplacement:r.frameNodes.at(-1).displacement[2]}));
});

async function preparedBuildingInput(q){
 const f=q.staticRequest.model.frame,m=q.staticRequest.model;
 return {project:q.project,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(q.project)),partialScopeSource:'Public synthetic candidate; unassigned nonparticipating objects remain unverified',frame:{modelId:f.id,basis:f.basis,memberAssignments:f.members.map(v=>({...v,orientation:'forward',connectionSource:src})),nodeConditions:f.nodes.map(({position,...v})=>({...v,supportSource:src})),materials:f.materials,sections:f.sections,loadCases:f.loadCases},plates:m.plates.map((v,k)=>{const grid=k?[0,.25,.75,1]:[0,1],p=v.model,nodeConditions=grid.flatMap((y,j)=>grid.map((x,i)=>({id:`N${i}:${j}`,fixed:[false,false,false],supportSource:src}))),cellLoads=[];for(let j=0;j<grid.length-1;j++)for(let i=0;i<grid.length-1;i++)if(!k||i!==1||j!==1)cellLoads.push({id:`E${i}:${j}`,pressurePa:1000,source:src});return {id:v.id,objectId:v.objectId,source:src,connections:k?v.connections:['N0:0','N1:0','N1:1','N0:1'].map((surfaceNodeId,i)=>({surfaceNodeId,frameNodeId:'T'+i,source:src})),parameters:{gridX:grid,gridY:grid,EPa:p.EPa,nu:p.nu,shearCorrection:p.shearCorrection,foundationModulusNPerM3:p.foundationModulusNPerM3,sources:p.sources,nodeConditions,cellLoads}};}),walls:m.walls.map(v=>({id:v.id,objectId:v.objectId,source:src,connections:v.connections,parameters:{subdivisionsU:v.model.subdivisionsU,subdivisionsV:v.model.subdivisionsV,EPa:v.model.EPa,nu:v.model.nu,sources:v.model.sources,nodes:v.model.nodes,openingSources:q.project.bim.authoring.openings.filter(o=>o.wallId===v.objectId).map(o=>({objectId:o.id,source:src}))}})),footings:m.footings.map(({centerM,lengthM,widthM,...v})=>({...v,referencePlane:'top',geometrySource:src}))};
}
// A live editor may mutate its caller-owned request while the first SHA-256 is pending.
async function assertPreparedCalculationSnapshot(input,expectedReactionN,addedAreaM2){
 const {runBimBuildingCalculationReport:run}=await import('../../dist/core/structural/bim-building-calculation-report.js');
 const original=structuredClone(input),baseline=await run(original);
 assert.equal(baseline.report.status,'candidate-solved',JSON.stringify(baseline.report.gaps));
 near(baseline.report.independentVerticalBalance.supportVerticalN,expectedReactionN,1e-8);
 assert.equal(baseline.report.inputSHA256,await hashJSON(original));
 const edited=structuredClone(original),pending=run(edited);
 edited.project.revision++;
 edited.plates[0].parameters.cellLoads[0].pressurePa+=1000;
 const during=await pending;
 console.log('prepared BIM concurrent edit',JSON.stringify({mapped:baseline.report.coverage.mapped.length,revision:baseline.report.sourceRevision,expectedReactionN,actualReactionN:during.report.independentVerticalBalance?.supportVerticalN,inputMatches:during.report.inputSHA256===baseline.report.inputSHA256}));
 assert.equal(during.report.inputSHA256,baseline.report.inputSHA256,'input witness must identify the original snapshot');
 assert.equal(during.report.sourceRevision,baseline.report.sourceRevision);
 assert.equal(during.report.modelSHA256,baseline.report.modelSHA256);
 assert.equal(during.reportSHA256,baseline.reportSHA256);
 assert.deepEqual(during.files,baseline.files);
 await assert.rejects(()=>run(edited),/Stale/);
 edited.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(edited.project));
 const revised=await run(edited);
 assert.equal(revised.report.status,'candidate-solved',JSON.stringify(revised.report.gaps));
 near(revised.report.independentVerticalBalance.supportVerticalN,expectedReactionN+1000*addedAreaM2,1e-8);
 assert.ok(revised.report.independentVerticalBalance.relativeError<=1e-8);
 assert.notEqual(revised.reportSHA256,baseline.reportSHA256);
 assert.notEqual(revised.report.modelSHA256,baseline.report.modelSHA256);
 assert.equal(revised.report.inputSHA256,await hashJSON(edited));
 const missing=structuredClone(original);missing.plates[0].parameters.cellLoads=[];
 const blockedPending=run(missing);missing.plates[0].parameters.cellLoads=structuredClone(original.plates[0].parameters.cellLoads);
 const blocked=await blockedPending;
 assert.equal(blocked.report.status,'blocked');assert.equal(blocked.report.analysisResult,null);
 assert.ok(blocked.report.gaps.some(g=>g.objectId===original.plates[0].objectId));
 assert.deepEqual(Object.keys(blocked.files).sort(),['calculation-report.json','gaps.csv']);
 assert.deepEqual(input,original);
}

test('prepared BIM calculation snapshot preserves original window building and missing conditions during editor changes',async()=>{
 await assertPreparedCalculationSnapshot(await preparedBuildingInput(await boundWallsFixture()),11000,4);
});

test('BIM building preparation composes all component inputs and replays window revision',async()=>{
 const {runPreparedBimBuilding,preparedBimBuildingGapCSV}=await import('../../dist/core/structural/bim-building-model-input.js');
 const q=await boundWallsFixture(),input=await preparedBuildingInput(q),saved=structuredClone(input),r=await runPreparedBimBuilding(input);
 assert.equal(r.status,'candidate-solved',JSON.stringify(r.gaps));assert.deepEqual(input,saved);assert.equal(r.prepared.length,24);assert.equal(r.wholeBuildingVerified,false);
 const verify=out=>{const e=out.result.result.execution;near(out.result.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),11000,1e-8);assert.ok(Math.max(e.forceResidual,e.momentResidual,e.energyResidual,e.freeBackwardError)<=1e-8);};verify(r);
 const next=structuredClone(input);next.project.revision++;next.project.bim.authoring.openings[0].width=.5;await assert.rejects(()=>runPreparedBimBuilding(next),/Stale/);next.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(next.project));const revised=await runPreparedBimBuilding(next);assert.equal(revised.status,'candidate-solved',JSON.stringify(revised.gaps));verify(revised);assert.notEqual(revised.staticRequest.expectedModelSHA256,r.staticRequest.expectedModelSHA256);near(revised.prepared.find(v=>v.analysisId==='W0').areaM2,5.5);assert.notDeepEqual(revised.result.result.surfaces,r.result.result.surfaces);assert.deepEqual(input,saved);
 const bad=structuredClone(next);bad.plates[0].parameters.cellLoads=[];const blocked=await runPreparedBimBuilding(bad);assert.equal(blocked.status,'blocked');assert.equal(blocked.result,null);assert.ok(blocked.gaps.some(v=>v.objectId==='SLAB0'));assert.ok(blocked.prepared.some(v=>v.category==='wall'));assert.ok(preparedBimBuildingGapCSV(blocked).includes('SLAB0'));
 const unsupported=structuredClone(next);unsupported.footings[0].subgradeModulusNPerM3=0;const missing=await runPreparedBimBuilding(unsupported);assert.equal(missing.result,null);assert.ok(missing.gaps.some(v=>v.category==='foundation'));
 console.log('BIM building preparation combined',JSON.stringify({prepared:r.prepared.length,unmapped:r.unmapped.length,areaBefore:r.prepared.find(v=>v.analysisId==='W0').areaM2,areaAfter:revised.prepared.find(v=>v.analysisId==='W0').areaM2,reaction:revised.result.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),execution:revised.result.result.execution}));
});

test('BIM building preparation replays resized fixed-base candidate and refuses mixed or missing evidence',async()=>{
 const {runPreparedBimBuilding}=await import('../../dist/core/structural/bim-building-model-input.js');
 const q=await boundWallsFixture(),m=q.staticRequest.model,scale=1.5,a=q.project.bim.authoring,ids=new Set([...m.frame.members,...m.plates].map(v=>v.objectId));
 const local=p=>{p[0]*=scale;p[1]*=scale;};for(const e of q.project.bim.elements.filter(e=>ids.has(e.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}}
 for(const n of a.nodes){n.x*=scale;n.y*=scale;}a.openings[0].offset*=scale;a.openings[0].width*=scale;
 q.project.revision++;m.footings=[];const input=await preparedBuildingInput(q),r=await runPreparedBimBuilding(input);
 assert.equal(r.status,'candidate-solved',JSON.stringify(r.gaps));assert.equal(r.prepared.length,20);assert.equal(r.result.boundaryReview.mode,'explicit-frame-restraints-no-soil-model');
 const reaction=r.result.result.frameNodes.filter(n=>n.id.startsWith('B')).reduce((s,n)=>s+n.reaction[2],0),e=r.result.result.execution;
 near(reaction,19750,1e-8);assert.ok(Math.max(e.forceResidual,e.momentResidual,e.energyResidual,e.freeBackwardError)<=1e-8);assert.equal(r.result.boundaryReview.unrepresentedFoundationIds.length,4);assert.equal(r.readyForConstruction,false);
 const mixed=structuredClone(input);mixed.walls[0].parameters.expectedProjectSHA256='0'.repeat(64);const blocked=await runPreparedBimBuilding(mixed);assert.equal(blocked.result,null);assert.ok(blocked.gaps.some(v=>v.objectId==='WALL0'));
 const missing=structuredClone(input);delete missing.partialScopeSource;const scope=await runPreparedBimBuilding(missing);assert.equal(scope.result,null);assert.ok(scope.gaps.some(v=>v.category==='coverage'));
 const noLink=structuredClone(input);noLink.walls[0].connections[0].source='';const disconnected=await runPreparedBimBuilding(noLink);assert.equal(disconnected.result,null);assert.ok(disconnected.gaps.some(v=>v.objectId==='WALL0'));
 console.log('BIM building preparation fixed-base',JSON.stringify({prepared:r.prepared.length,unmapped:r.unmapped.length,reaction,execution:e}));
});

test('BIM calculation report replays the coupled solver, reconstructs balance and refuses stale revisions',async()=>{
 const {runBimBuildingCalculationReport}=await import('../../dist/core/structural/bim-building-calculation-report.js');
 const q=await boundWallsFixture(),input=await preparedBuildingInput(q),saved=structuredClone(input);
 const initial=await runBimBuildingCalculationReport(input),r=initial.report;
 assert.equal(r.status,'candidate-solved');assert.equal(r.engineeringApproved,false);assert.equal(r.wholeBuildingVerified,false);
 near(r.independentVerticalBalance.appliedVerticalN,-11000,1e-8);near(r.independentVerticalBalance.supportVerticalN,11000,1e-8);
 assert.ok(r.independentVerticalBalance.relativeError<=1e-8);assert.equal(initial.reportSHA256,await hashJSON(r));
 assert.equal(r.analysisResult.modelSHA256,r.modelSHA256);assert.equal(r.analysisResult.sourceModelSHA256,r.projectSHA256);
 assert.equal(initial.files['frame-nodes.csv'].trim().split('\r\n').length,r.analysisResult.frameNodes.length+1);
 assert.equal(initial.files['frame-members.csv'].trim().split('\r\n').length,r.analysisResult.frameMembers.length+1);
 assert.deepEqual(JSON.parse(initial.files['calculation-report.json']),r);
 assert.ok(initial.files['vertical-balance.csv'].includes(r.modelSHA256));assert.ok(initial.files['gaps.csv'].includes('unmapped'));
 const revised=structuredClone(input);revised.project.revision++;revised.project.bim.authoring.openings[0].width=.5;
 await assert.rejects(()=>runBimBuildingCalculationReport(revised),/Stale/);
 revised.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(revised.project));
 const after=await runBimBuildingCalculationReport(revised);
 assert.notEqual(after.reportSHA256,initial.reportSHA256);assert.notEqual(after.report.modelSHA256,r.modelSHA256);
 near(after.report.independentVerticalBalance.supportVerticalN,11000,1e-8);assert.notDeepEqual(after.report.analysisResult.surfaces,r.analysisResult.surfaces);
 assert.deepEqual(input,saved);
 const missing=structuredClone(revised);missing.plates[0].parameters.cellLoads=[];
 const blocked=await runBimBuildingCalculationReport(missing);
 assert.equal(blocked.report.status,'blocked');assert.equal(blocked.report.analysisResult,null);assert.equal(blocked.report.independentVerticalBalance,null);
 assert.deepEqual(Object.keys(blocked.files).sort(),['calculation-report.json','gaps.csv']);
 assert.ok(blocked.files['gaps.csv'].includes('SLAB0'));
 console.log('BIM calculation report independent vertical balance',JSON.stringify({before:r.independentVerticalBalance,after:after.report.independentVerticalBalance,files:Object.keys(initial.files),mapped:r.coverage.mapped.length,unmapped:r.coverage.unmapped.length}));
});
test('BIM calculation report supports explicit fixed-base model at different scale without double-counted supports',async()=>{
 const {runBimBuildingCalculationReport}=await import('../../dist/core/structural/bim-building-calculation-report.js');
 const q=await boundWallsFixture(),m=q.staticRequest.model,scale=1.5,a=q.project.bim.authoring,ids=new Set([...m.frame.members,...m.plates].map(v=>v.objectId));
 const local=p=>{p[0]*=scale;p[1]*=scale;};for(const e of q.project.bim.elements.filter(e=>ids.has(e.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}}
 for(const n of a.nodes){n.x*=scale;n.y*=scale;}a.openings[0].offset*=scale;a.openings[0].width*=scale;
 q.project.revision++;m.footings=[];const input=await preparedBuildingInput(q),{report:r}=await runBimBuildingCalculationReport(input);
 assert.equal(r.status,'candidate-solved');assert.equal(r.boundaryReview.mode,'explicit-frame-restraints-no-soil-model');
 near(r.independentVerticalBalance.appliedVerticalN,-19750,1e-8);near(r.independentVerticalBalance.supportVerticalN,19750,1e-8);
 assert.ok(r.independentVerticalBalance.relativeError<=1e-8);assert.equal(r.boundaryReview.physicalSupportVerified,false);
 console.log('BIM calculation report fixed-base vertical balance',JSON.stringify(r.independentVerticalBalance));
});

async function preparedBimCombinationInput(q){
 const g=await preparedBuildingInput(q),v=structuredClone(g);
 g.frame.loadCases[0].id='G';v.frame.loadCases[0].id='Q';
 for(const l of v.frame.loadCases[0].nodalLoads){l.forces=l.forces.map(x=>x*.5);l.moments=l.moments.map(x=>x*.5);}
 for(const p of v.plates)for(const l of p.parameters.cellLoads)l.pressurePa*=2;
 for(const w of v.walls)for(const n of w.parameters.nodes)n.force=n.force.map(x=>x*.5);
 return {expectedProjectSHA256:g.expectedProjectSHA256,cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:v}],combinations:[{id:'G-only',source:src,factors:[{caseId:'G',factor:1},{caseId:'Q',factor:0}]},{id:'GQ',source:src,factors:[{caseId:'G',factor:1.2},{caseId:'Q',factor:1.5}]}]};
}
test('BIM building combinations solve explicit cases, independently balance and retain simultaneous actions',async()=>{
 const {runPreparedBimBuildingCombinations}=await import('../../dist/core/structural/bim-building-load-combinations.js');
 const q=await boundWallsFixture(),input=await preparedBimCombinationInput(q),saved=structuredClone(input),out=await runPreparedBimBuildingCombinations(input),r=out.report;
 assert.equal(r.status,'candidate-combinations-solved',JSON.stringify(r.gaps));assert.deepEqual(input,saved);assert.equal(r.wholeBuildingVerified,false);
 assert.equal(r.combinationResultSHA256,await hashJSON(r.combinations));assert.equal(r.combinationInputSHA256,await hashJSON(r.combinationRequest));assert.equal(out.reportSHA256,await hashJSON(JSON.parse(out.files['combination-report.json'])));
 // G = 4 kN frame/wall nodal + 7 kN plate pressure; Q = 2 + 14 kN. Explicit synthetic factors only.
 for(const [i,reference] of [11000,37200].entries()){
  const a=r.independentWrenchAudits[i],c=r.combinations.results[i];near(a.appliedForceN[2],-reference,1e-8);near(a.reactionForceN[2],reference,1e-8);
  near(c.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),reference,1e-8);assert.ok(Math.max(a.relativeForceError,a.relativeMomentError)<=1e-8);
 }
 const ctrl=r.combinations.frameMemberControls;assert.equal(ctrl.length,16);assert.equal(out.files['frame-control-actions.csv'].trimEnd().split('\r\n').length,193);
 for(const [i,m] of ctrl.entries())for(const [j,e] of m.localEndForces.entries())for(const k of ['min','max'])near(e[k].value,r.combinations.results.find(c=>c.id===e[k].caseId).result.frameMembers[i].localEndForces[j]);
 const next=structuredClone(input);for(const c of next.cases){c.input.project.revision++;c.input.project.bim.authoring.openings[0].width=.5;c.input.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(c.input.project));}next.expectedProjectSHA256=next.cases[0].input.expectedProjectSHA256;
 const revised=(await runPreparedBimBuildingCombinations(next)).report;assert.equal(revised.status,'candidate-combinations-solved',JSON.stringify(revised.gaps));assert.notEqual(revised.combinationResultSHA256,r.combinationResultSHA256);assert.notDeepEqual(revised.combinations.results[1].result.surfaces,r.combinations.results[1].result.surfaces);near(revised.independentWrenchAudits[1].reactionForceN[2],37200,1e-8);
 console.log('BIM building combinations evidence',JSON.stringify({forces:r.independentWrenchAudits.map(a=>a.reactionForceN),errors:r.independentWrenchAudits.map(a=>[a.relativeForceError,a.relativeMomentError]),revisedErrors:revised.independentWrenchAudits.map(a=>[a.relativeForceError,a.relativeMomentError]),controls:ctrl.length}));
});
test('BIM building combinations refuse stale revision, mixed stiffness and missing loads or factors',async()=>{
 const {runPreparedBimBuildingCombinations}=await import('../../dist/core/structural/bim-building-load-combinations.js');
 const input=await preparedBimCombinationInput(await boundWallsFixture());
 const stale=structuredClone(input);stale.cases[1].input.expectedProjectSHA256='0'.repeat(64);await assert.rejects(()=>runPreparedBimBuildingCombinations(stale),/Mixed BIM/);
 const missingFactor=structuredClone(input);missingFactor.combinations[0].factors.pop();await assert.rejects(()=>runPreparedBimBuildingCombinations(missingFactor),/factor coverage/);
 const mixed=structuredClone(input);mixed.cases[1].input.plates[0].parameters.EPa*=2;const m=await runPreparedBimBuildingCombinations(mixed);assert.equal(m.report.status,'blocked');assert.match(m.report.gaps[0].message,/structural\/source revision/);assert.equal(m.report.combinations,null);assert.deepEqual(Object.keys(m.files).sort(),['combination-gaps.csv','combination-report.json']);
 const missing=structuredClone(input);missing.cases[1].input.plates[0].parameters.cellLoads=[];const b=await runPreparedBimBuildingCombinations(missing);assert.equal(b.report.status,'blocked');assert.ok(b.report.gaps.some(g=>g.caseId==='Q'&&g.objectId==='SLAB0'));assert.equal(b.report.primitiveCases[0].status,'candidate-solved');assert.equal(b.report.combinations,null);
});

test('BIM building combinations replays different size and fixed base against independently summed loads and linear primitive actions',async()=>{
 const {runPreparedBimBuildingCombinations}=await import('../../dist/core/structural/bim-building-load-combinations.js');
 const {runPreparedBimBuilding}=await import('../../dist/core/structural/bim-building-model-input.js');
 const q=await boundWallsFixture(),m=q.staticRequest.model,scale=1.5,a=q.project.bim.authoring,ids=new Set([...m.frame.members,...m.plates].map(v=>v.objectId));
 const local=p=>{p[0]*=scale;p[1]*=scale;};for(const e of q.project.bim.elements.filter(e=>ids.has(e.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}}
 for(const n of a.nodes){n.x*=scale;n.y*=scale;}a.openings[0].offset*=scale;a.openings[0].width*=scale;q.project.revision++;m.footings=[];
 const input=await preparedBimCombinationInput(q),r=(await runPreparedBimBuildingCombinations(input)).report;assert.equal(r.status,'candidate-combinations-solved',JSON.stringify(r.gaps));
 near(r.independentWrenchAudits[0].reactionForceN[2],19750,1e-8);near(r.independentWrenchAudits[1].reactionForceN[2],73950,1e-8);
 const primitives=await Promise.all(input.cases.map(c=>runPreparedBimBuilding(c.input))),expected=r.combinations.results[1].result;
 const [g,v]=primitives.map(p=>p.result.result),errs=[];
 for(const [i,n] of expected.frameNodes.entries())for(const [j,u] of n.displacement.entries()){const ref=1.2*g.frameNodes[i].displacement[j]+1.5*v.frameNodes[i].displacement[j];errs.push(Math.abs(u-ref));}
 assert.ok(Math.max(...errs)<=1e-11);assert.ok(r.independentWrenchAudits.every(a=>Math.max(a.relativeForceError,a.relativeMomentError)<=1e-8));
 console.log('BIM building combinations fixed base evidence',JSON.stringify({reactions:r.independentWrenchAudits.map(a=>a.reactionForceN[2]),errors:r.independentWrenchAudits.map(a=>[a.relativeForceError,a.relativeMomentError]),maxDisplacementDifferenceMOrRad:Math.max(...errs)}));
});

async function bimRcReferenceInput(q){
 const g=await preparedBuildingInput(q),v=structuredClone(g);
 for(const f of [g.frame,v.frame])for(const s of f.sections){s.A=.1;s.Iy=.4*.25**3/12;s.Iz=.25*.4**3/12;}
 g.frame.loadCases[0].id='G';v.frame.loadCases[0].id='Q';
 for(const l of v.frame.loadCases[0].nodalLoads)l.forces=l.forces.map(x=>x*.5);
 for(const p of v.plates)for(const l of p.parameters.cellLoads)l.pressurePa*=2;
 for(const w of v.walls)for(const n of w.parameters.nodes)n.force=n.force.map(x=>x*.5);
 const input={expectedProjectSHA256:g.expectedProjectSHA256,cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:v}],combinations:[{id:'G-only',source:src,factors:[{caseId:'G',factor:1},{caseId:'Q',factor:0}]},{id:'GQ',source:src,factors:[{caseId:'G',factor:1.2},{caseId:'Q',factor:1.5}]}]};
 const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:src}))};
 const members=g.frame.memberAssignments.slice(0,4).map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
 const {runPreparedBimBuildingCombinations}=await import('../../dist/core/structural/bim-building-load-combinations.js');
 const result=await runPreparedBimBuildingCombinations(input);
 assert.equal(result.report.status,'candidate-combinations-solved',JSON.stringify(result.report.gaps));
 return {input,request:{project:g.project,combinationReport:JSON.parse(result.files['combination-report.json']),expectedReportSHA256:result.reportSHA256,members}};
}
test('BIM RC reference replays simultaneous combinations, independently integrates sections and rejects stale revision',async()=>{
 const {buildBimCombinationRcReference}=await import('../../dist/core/structural-detailing/rc-bim-combination-reference.js');
 const q=await boundWallsFixture(),{request}=await bimRcReferenceInput(q),saved=structuredClone(request),out=await buildBimCombinationRcReference(request),r=out.report;
 assert.equal(r.status,'partial-reference');assert.equal(r.replay.members.length,4);assert.equal(r.replay.unproven.length,0);assert.equal(r.quantityRelease,false);
 assert.ok(r.coverage.some(v=>v.status==='missing-explicit-section-mapping'));assert.deepEqual(request,saved);assert.equal(out.reportSHA256,await hashJSON(JSON.parse(out.files['rc-reference.json'])));
 let maxIndependent=0;for(const m of r.replay.members){assert.equal(m.actions.length,4);for(const a of m.actions){const section=request.members.find(v=>v.memberId===m.memberId).section,ind=rcIndependent(section,a.sectionalCheck.witness.strain),d=[a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm];maxIndependent=Math.max(maxIndependent,...ind.map((v,i)=>Math.abs(v-d[i])/Math.max(1,Math.abs(d[i]))));}}
 assert.ok(maxIndependent<.002);assert.equal(out.files['rc-end-actions.csv'].trimEnd().split('\r\n').length,17);
 const changed=structuredClone(request);changed.combinationReport.combinations.results[0].result.frameMembers[0].localEndForces[0]+=1;await assert.rejects(()=>buildBimCombinationRcReference(changed),/Stale/);
 const wrong=structuredClone(request);wrong.members[0].objectId='other';await assert.rejects(()=>buildBimCombinationRcReference(wrong),/mapping differs/);
 q.project.revision++;q.project.bim.authoring.openings[0].width=.5;await assert.rejects(()=>buildBimCombinationRcReference({...request,project:q.project}),/Stale/);
 const next=await bimRcReferenceInput(q),after=await buildBimCombinationRcReference(next.request);assert.notEqual(after.report.combinationResultSHA256,r.combinationResultSHA256);assert.notDeepEqual(after.report.replay.members.map(m=>m.actions.map(a=>a.demand)),r.replay.members.map(m=>m.actions.map(a=>a.demand)));
 const {runPreparedBimBuildingCombinations}=await import('../../dist/core/structural/bim-building-load-combinations.js');
 next.input.cases[1].input.plates[0].parameters.cellLoads=[];const blocked=await runPreparedBimBuildingCombinations(next.input),b=await buildBimCombinationRcReference({...next.request,combinationReport:blocked.report,expectedReportSHA256:blocked.reportSHA256});assert.equal(b.report.status,'upstream-blocked');assert.equal(b.report.replay,null);assert.ok(b.report.upstreamGaps.some(g=>g.objectId==='SLAB0'));assert.ok(!('rc-end-actions.csv' in b.files));
 console.log('BIM RC reference evidence',JSON.stringify({memberCount:r.replay.members.length,actionCount:r.replay.members.flatMap(m=>m.actions).length,maxIndependent,missing:r.coverage.filter(v=>v.status!=='discrete-equilibrium-witnesses').length,after:after.report.replay.unproven.length}));
});


// Verify the actual whole-building solve still serves all unaffected member checks.
async function assertBimRcLocalFailureIsolation(request,checkHoops=false){
 const {buildBimCombinationRcReference}=await import('../../dist/core/structural-detailing/rc-bim-combination-reference.js');
 const {buildBimRcHoopReference}=await import('../../dist/core/structural-detailing/rc-bim-hoop-reference.js');
 const inventory=request.combinationReport.combinations.results[0].request.model.frame.members,section=request.members[0].section;
 const full={...request,members:inventory.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}))};
 const baseline=await buildBimCombinationRcReference(full),all=baseline.report.replay.members;
 assert.equal(all.length,inventory.length);assert.equal(all.flatMap(m=>m.actions).length,2*inventory.length*request.combinationReport.combinations.results.length);
 const bad=structuredClone(full);bad.members[0].section.widthMm+=20;bad.members[1].section.concrete.strengthMPa=0;
 const saved=structuredClone(bad),actual=await buildBimCombinationRcReference(bad),r=actual.report;
 assert.deepEqual(bad,saved);assert.equal(r.status,'partial-reference');assert.equal(r.replay.members.length,all.length-2);assert.deepEqual(r.replay.members,all.slice(2));
 const blocked=r.coverage.filter(v=>v.status==='blocked-invalid-section-mapping');assert.equal(blocked.length,2);assert.ok(blocked.every(v=>v.actionCount===0&&v.reason));
 assert.match(blocked.find(v=>v.memberId===bad.members[0].memberId).reason,/gross rectangular geometry/);assert.match(blocked.find(v=>v.memberId===bad.members[1].memberId).reason,/fc/);
 assert.ok(r.replay.blockedMembers.every(v=>!r.replay.members.some(m=>m.memberId===v.memberId)));assert.equal(actual.files['rc-end-actions.csv'].trimEnd().split('\r\n').length,1+all.slice(2).flatMap(m=>m.actions).length);assert.ok(actual.files['rc-member-coverage.csv'].includes('blocked-invalid-section-mapping'));assert.equal(r.quantityRelease,false);
 const wrong=structuredClone(bad);wrong.members[1].objectId='wrong-object';await assert.rejects(()=>buildBimCombinationRcReference(wrong),/mapping differs/);
 const stale=structuredClone(bad);stale.project.revision++;await assert.rejects(()=>buildBimCombinationRcReference(stale),/Stale/);
 const only=await buildBimCombinationRcReference({...bad,members:bad.members.slice(0,2)});assert.equal(only.report.status,'blocked-section-mappings');assert.equal(only.report.replay.members.length,0);assert.ok(!('rc-end-actions.csv' in only.files));
 if(checkHoops){
  const template={geometry:{diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:32,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:200,source:src},truss:{leverArmXmm:180,leverArmYmm:320,cotTheta:1,source:src},stations:{endCoverUm:20000,minimumClearGapUm:20000,firstCenterUm:30000,lastCenterUm:Math.round(all[2].lengthM*1e6)-30000,source:src},candidates:[100,200,300].map(x=>({id:'P'+x,maximumPitchUm:x*1000,source:src}))};
  const hoopMembers=await Promise.all(bad.members.slice(0,3).map(async m=>({...structuredClone(template),memberId:m.memberId,objectId:m.objectId,sectionSHA256:await hashJSON(m.section)})));
  const hoopInput={referenceRequest:bad,reference:actual,expectedReferenceSHA256:actual.reportSHA256,hoopMembers},h=await buildBimRcHoopReference(hoopInput);
  assert.equal(h.report.hoops.members.length,1);assert.equal(h.report.hoops.members[0].memberId,all[2].memberId);assert.equal(h.report.hoops.members[0].status,'conditional-nominal-candidate');assert.ok(h.report.coverage.filter(v=>blocked.some(b=>b.memberId===v.memberId)).every(v=>v.status==='blocked-invalid-section-mapping'&&v.nominalRingCount===null&&v.nominalHoopMassKg===null));
  const blockedOnly=await buildBimRcHoopReference({...hoopInput,hoopMembers:hoopMembers.slice(0,2)});assert.equal(blockedOnly.report.hoops,null);assert.ok(!('hoop-candidates.csv' in blockedOnly.files));
 }
 console.log('BIM RC local failure isolation evidence',JSON.stringify({frameMembers:inventory.length,baselineActions:all.flatMap(m=>m.actions).length,remainingMembers:r.replay.members.length,remainingActions:r.replay.members.flatMap(m=>m.actions).length,baselineUnproven:baseline.report.replay.unproven.length,remainingUnproven:r.replay.unproven.length,blocked:blocked.map(v=>({id:v.memberId,reason:v.reason})),allBlocked:only.report.status,hoopChecked:checkHoops}));
}
test('BIM RC reference isolates local invalid mappings in all frame members of footing building',async()=>{
 const {request}=await bimRcReferenceInput(await boundWallsFixture());await assertBimRcLocalFailureIsolation(request,true);
});

// A local hoop design omission must not stop the other member's actual shear/torsion screen.
async function assertBimHoopMappingIsolation(input,baseline,cageRequest=null){
 const {buildBimRcHoopReference}=await import('../../dist/core/structural-detailing/rc-bim-hoop-reference.js');
 const cageBuilder=cageRequest?(await import('../../dist/core/structural-detailing/rc-bim-cage-reference.js')).buildBimRcCageReference:null,oldCage=cageBuilder?await cageBuilder(cageRequest):null;
 for(const [index,field,reason] of [[0,'cover',/outer width|outer height|positive straight legs/],[1,'steel',/effective stress/],[0,'truss',/truss/]]){
  const bad=structuredClone(input),member=bad.hoopMembers[index];
  if(field==='cover')member.geometry.coverMm=200;else if(field==='steel')member.steel.effectiveStressMPa=member.steel.yieldMPa+1;else delete member.truss;
  const saved=structuredClone(bad),out=await buildBimRcHoopReference(bad),r=out.report;
  assert.deepEqual(bad,saved);const row=r.coverage.find(v=>v.memberId===member.memberId);
  assert.equal(row.status,'blocked-invalid-hoop-mapping');assert.match(row.reason,reason);assert.equal(row.nominalRingCount,null);assert.equal(row.nominalHoopMassKg,null);
  const h=r.hoops.members.find(v=>v.memberId===member.memberId);assert.equal(h.ring,null);assert.equal(h.totalNominalMassKg,null);assert.deepEqual(h.rings,[]);assert.equal(h.screened,null);
  assert.deepEqual(r.hoops.members.filter(v=>v.memberId!==member.memberId),baseline.report.hoops.members.filter(v=>v.memberId!==member.memberId));
  assert.ok(!out.files['hoop-candidates.csv'].includes('"'+member.memberId+'"'));assert.equal(r.quantityRelease,false);
  if(cageBuilder){
   await assert.rejects(()=>cageBuilder({...cageRequest,hoopRequest:bad}),/Stale or changed/);
   const c=await cageBuilder({...cageRequest,hoopRequest:bad,hoopReference:out,expectedHoopSHA256:out.reportSHA256}),blocked=c.report.coverage.find(v=>v.memberId===member.memberId),otherId=bad.hoopMembers[1-index].memberId,other=c.report.coverage.find(v=>v.memberId===otherId),oldOther=oldCage.report.coverage.find(v=>v.memberId===otherId);
   assert.equal(blocked.status,'blocked-hoop');assert.equal(blocked.nominalCageMassKg,null);assert.deepEqual(blocked.files,[]);assert.equal(other.status,'nominal-cage-reference');assert.equal(other.nominalCageMassKg,oldOther.nominalCageMassKg);assert.notEqual(other.bindingSHA256,oldOther.bindingSHA256);
   assert.equal(c.files[other.files.find(n=>n.endsWith('/geometry.json'))],oldCage.files[oldOther.files.find(n=>n.endsWith('/geometry.json'))]);assert.equal(c.report.quantityRelease,false);
  }
  const wrong=structuredClone(bad);wrong.hoopMembers[1-index].objectId='wrong';await assert.rejects(()=>buildBimRcHoopReference(wrong),/host\/section/);
  const stale=structuredClone(bad);stale.expectedReferenceSHA256='0'.repeat(64);await assert.rejects(()=>buildBimRcHoopReference(stale),/Stale/);
 }
 const all=structuredClone(input);all.hoopMembers[0].geometry.coverMm=200;all.hoopMembers[1].steel.effectiveStressMPa=0;
 const out=await buildBimRcHoopReference(all);assert.ok(out.report.hoops.members.every(v=>v.status==='blocked-invalid-hoop-mapping'&&v.totalNominalMassKg===null));assert.ok(!('hoop-candidates.csv' in out.files));
 console.log('BIM hoop local failure isolation evidence',JSON.stringify({frameMembers:baseline.report.coverage.length,mapped:baseline.report.hoops.members.length,remainingPerNegative:baseline.report.hoops.members.length-1,negativeVariants:3,downstreamCageChecked:!!cageBuilder,allBlocked:out.report.hoops.members.length,baselineRings:baseline.report.hoops.members.map(v=>v.rings.length),baselineNominalMassKg:baseline.report.hoops.members.map(v=>v.totalNominalMassKg)}));
}
test('BIM hoop reference replays explicit subsets, independent nominal mass and stale source isolation',async()=>{
 const {buildBimCombinationRcReference}=await import('../../dist/core/structural-detailing/rc-bim-combination-reference.js');
 const {buildBimRcHoopReference}=await import('../../dist/core/structural-detailing/rc-bim-hoop-reference.js');
 const q=await boundWallsFixture(),{request}=await bimRcReferenceInput(q),reference=await buildBimCombinationRcReference(request);
 const mappings=reference.report.replay.members.slice(0,2).map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,geometry:{diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:32,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:200,source:src},truss:{leverArmXmm:180,leverArmYmm:320,cotTheta:1,source:src},stations:{endCoverUm:20000,minimumClearGapUm:20000,firstCenterUm:30000,lastCenterUm:Math.round(m.lengthM*1e6)-30000,source:src},candidates:[100,200,300].map(x=>({id:'P'+x,maximumPitchUm:x*1000,source:src}))}));
 const input={referenceRequest:request,reference,expectedReferenceSHA256:reference.reportSHA256,hoopMembers:mappings},saved=structuredClone(input),o=await buildBimRcHoopReference(input),r=o.report;
 await assertBimHoopMappingIsolation(input,o);
 assert.deepEqual(input,saved);assert.equal(r.status,'partial-hoop-reference');assert.equal(r.hoops.members.length,2);assert.equal(r.coverage.length,reference.report.coverage.length);assert.equal(r.coverage.filter(v=>v.status==='missing-explicit-hoop-mapping').length,2);assert.equal(r.quantityRelease,false);assert.equal(o.reportSHA256,await hashJSON(JSON.parse(o.files['hoop-reference.json'])));
 for(const m of r.hoops.members){assert.equal(m.status,'conditional-nominal-candidate');const g=m.ring,d=g.diameterMm,rad=g.innerRadiusMm+d/2,w=g.outerWidthMm-d,h=g.outerHeightMm-d,L=2*(w+h)-8*rad+2*Math.PI*rad;near(m.totalNominalMassKg,m.rings.length*L*Math.PI*(d/2)**2*g.densityKgM3/1e9,1e-8);assert.equal(m.screened.cases.length,4);}
 assert.ok(r.coverage.filter(v=>v.status!=='conditional-nominal-candidate').every(v=>v.nominalHoopMassKg===null));
 const bad=structuredClone(input);bad.reference.files['rc-end-actions.csv']+='tampered';await assert.rejects(()=>buildBimRcHoopReference(bad),/Stale or changed/);
 const wrong=structuredClone(input);wrong.hoopMembers[0].sectionSHA256='0'.repeat(64);await assert.rejects(()=>buildBimRcHoopReference(wrong),/host\/section/);
 const no=await buildBimRcHoopReference({...input,hoopMembers:[]});assert.equal(no.report.hoops,null);assert.ok(!('hoop-candidates.csv' in no.files));
 q.project.revision++;q.project.bim.authoring.openings[0].width=.5;
 await assert.rejects(()=>buildBimRcHoopReference({...input,referenceRequest:{...request,project:q.project}}),/Stale/);
 const next=await bimRcReferenceInput(q),nextReference=await buildBimCombinationRcReference(next.request),after=await buildBimRcHoopReference({referenceRequest:next.request,reference:nextReference,expectedReferenceSHA256:nextReference.reportSHA256,hoopMembers:mappings});
 assert.notEqual(after.report.combinationResultSHA256,r.combinationResultSHA256);assert.notDeepEqual(after.report.hoops.members.map(m=>m.actionSHA256),r.hoops.members.map(m=>m.actionSHA256));
 const {runPreparedBimBuildingCombinations}=await import('../../dist/core/structural/bim-building-load-combinations.js');
 next.input.cases[1].input.plates[0].parameters.cellLoads=[];const blocked=await runPreparedBimBuildingCombinations(next.input),blockedRequest={...next.request,combinationReport:blocked.report,expectedReportSHA256:blocked.reportSHA256},blockedRef=await buildBimCombinationRcReference(blockedRequest),b=await buildBimRcHoopReference({referenceRequest:blockedRequest,reference:blockedRef,expectedReferenceSHA256:blockedRef.reportSHA256,hoopMembers:mappings});
 assert.equal(b.report.status,'upstream-blocked');assert.equal(b.report.hoops,null);assert.ok(!('hoop-candidates.csv' in b.files));assert.ok(b.report.coverage.every(v=>v.nominalHoopMassKg===null));
 console.log('BIM hoop reference evidence',JSON.stringify({selected:r.hoops.members.length,coverage:r.coverage.length,ringCounts:r.hoops.members.map(m=>m.rings.length),nominalMassKg:r.hoops.members.map(m=>m.totalNominalMassKg),revisedActionBindings:after.report.hoops.members.map(m=>m.actionSHA256)}));
});

test('BIM cage reference binds candidate geometry, schedules and drawings to fresh hoop actions',async()=>{
 const {buildBimCombinationRcReference}=await import('../../dist/core/structural-detailing/rc-bim-combination-reference.js');
 const {buildBimRcHoopReference}=await import('../../dist/core/structural-detailing/rc-bim-hoop-reference.js');
 const {buildBimRcCageReference,verifyBimRcCageReference}=await import('../../dist/core/structural-detailing/rc-bim-cage-reference.js');
 const q=await boundWallsFixture();
 q.project.bim.materials.push({...q.project.bim.materials[0],id:'SYN-COLLISION-001'});await rebindPlateFixture(q);
 async function input(projectFixture=q){
  const {request}=await bimRcReferenceInput(projectFixture);for(const b of request.members[0].section.patches){b.xMm=Math.sign(b.xMm)*145;b.yMm=Math.sign(b.yMm)*70;}
  const reference=await buildBimCombinationRcReference(request),m=reference.report.replay.members[0];
  const mapping={memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,geometry:{diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:32,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:200,source:src},truss:{leverArmXmm:180,leverArmYmm:320,cotTheta:1,source:src},stations:{endCoverUm:20000,minimumClearGapUm:20000,firstCenterUm:30000,lastCenterUm:Math.round(m.lengthM*1e6)-30000,source:src},candidates:[100,200,300].map(x=>({id:'P'+x,maximumPitchUm:x*1000,source:src}))};
  const hoopRequest={referenceRequest:request,reference,expectedReferenceSHA256:reference.reportSHA256,hoopMembers:[mapping]},hoopReference=await buildBimRcHoopReference(hoopRequest);
  const assignment={memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,bars:request.members[0].section.patches.map(b=>({id:b.id,xMm:b.xMm,yMm:b.yMm,diameterMm:Math.sqrt(4*b.widthMm*b.depthMm/Math.PI)})),geometry:{sideCoverMm:20,startCoverMm:20,endCoverMm:20,minimumGapMm:10,densityKgM3:7850,sides:32,geometrySource:src,densitySource:src,clearanceSource:src},minimumLinkGapMm:1};
  return {hoopRequest,hoopReference,expectedHoopSHA256:hoopReference.reportSHA256,assignments:[assignment]};
 }
 const p=await input(),saved=structuredClone(p),o=await buildBimRcCageReference(p),row=o.report.coverage.find(v=>v.memberId===p.assignments[0].memberId);
 assert.equal(row.status,'nominal-cage-reference',JSON.stringify(row));assert.deepEqual(p,saved);assert.equal(o.report.quantityRelease,false);assert.ok(o.report.coverage.filter(v=>v!==row).every(v=>v.nominalCageMassKg===null));
 const g=JSON.parse(o.files[row.files.find(n=>n.endsWith('geometry.json'))]),h=p.hoopReference.report.hoops.members[0],bars=g.longitudinal.solids;
 const mass=bars.reduce((s,b)=>s+Math.PI*b.diameterMm**2/4*Math.hypot(...b.startMm.map((v,i)=>v-b.endMm[i]))*7850/1e9,0)+h.totalNominalMassKg;
 near(row.nominalCageMassKg,mass,1e-8);assert.equal(g.transverse.rings.length,h.rings.length);assert.equal(o.manifestSHA256,await hashJSON(o.manifest));assert.ok(o.files[row.files.find(n=>n.endsWith('section.dxf'))].includes('REFERENCE ONLY'));
 const tampered=structuredClone(p);tampered.hoopReference.files['hoop-candidates.csv']+='x';await assert.rejects(()=>buildBimRcCageReference(tampered),/Stale or changed/);
 const bad=structuredClone(p);bad.assignments[0].geometry.sideCoverMm=100;const blocked=await buildBimRcCageReference(bad);assert.ok(blocked.report.coverage.every(v=>v.nominalCageMassKg===null));
 q.project.revision++;q.project.bim.authoring.openings[0].width=.5;
 const revised=await input(),after=await buildBimRcCageReference(revised);assert.notEqual(after.manifestSHA256,o.manifestSHA256);assert.notEqual(after.report.hoopSHA256,o.report.hoopSHA256);assert.ok(after.report.coverage.some(v=>v.status==='nominal-cage-reference'));
 await assert.rejects(()=>buildBimRcCageReference({...revised,hoopReference:p.hoopReference,expectedHoopSHA256:p.expectedHoopSHA256}),/Stale or changed/);
 const cageSaved=JSON.parse(JSON.stringify(after));
 const receipt=await verifyBimRcCageReference(revised,cageSaved,after.manifestSHA256);
 assert.equal(receipt.sourceRevision,after.report.sourceRevision);assert.equal(receipt.fileCount,Object.keys(after.files).length);assert.equal(receipt.quantityRelease,false);
 await assert.rejects(()=>verifyBimRcCageReference(revised,o,o.manifestSHA256),/Stale/);
 const altered=structuredClone(cageSaved),dxf=Object.keys(altered.files).find(n=>n.endsWith('/section.dxf'));altered.files[dxf]+='changed';await assert.rejects(()=>verifyBimRcCageReference(revised,altered,after.manifestSHA256),/file mismatch/);
 const omitted=structuredClone(cageSaved);delete omitted.files['coverage.csv'];await assert.rejects(()=>verifyBimRcCageReference(revised,omitted,after.manifestSHA256),/file mismatch/);
 const forged=structuredClone(cageSaved);forged.report.quantityRelease=true;forged.manifest.quantityRelease=true;forged.manifest.reportSHA256=await hashJSON(forged.report);forged.manifestSHA256=await hashJSON(forged.manifest);await assert.rejects(()=>verifyBimRcCageReference(revised,forged,forged.manifestSHA256),/Stale/);
 assert.deepEqual(cageSaved,after);console.log('BIM cage saved reference receipt',JSON.stringify({receipt,rejected:4,coverage:after.report.coverage.length}));

 if(process.env.TA_BIM_CAGE_CAPTURE){
  const {mkdirSync,writeFileSync}=await import('node:fs'),{join,dirname}=await import('node:path'),root=process.env.TA_BIM_CAGE_CAPTURE;
  mkdirSync(root,{recursive:true});
  for(const [revision,pkg] of [['before',o],['after',after]]){
   const dir=join(root,revision);mkdirSync(dir);
   const member=pkg.report.coverage.find(v=>v.memberId===row.memberId);assert.equal(member.status,'nominal-cage-reference');
   for(const [name,content] of Object.entries(pkg.files)){const path=join(dir,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,content,{flag:'wx'});}
   writeFileSync(join(dir,'capture-receipt.json'),JSON.stringify({manifest:pkg.manifest,manifestSHA256:pkg.manifestSHA256,coverage:member},null,2)+'\n',{flag:'wx'});
  }
 }
 const {buildBimCageNativeStraight,verifyBimCageNativeStraight}=await import('../../dist/core/structural-detailing/rc-bim-cage-native-straight.js');
 const {applyBimCommands,bimQuantities}=await import('../../dist/core/bim-model.js');
 const {exportBIMIFC,importBIMIFC}=await import('../../dist/core/bim-exchange.js');
 const nativeInput=(cageRequest,cageReference)=>({cageRequest,cageReference,expectedCageManifestSHA256:cageReference.manifestSHA256,materials:[{memberId:p.assignments[0].memberId,objectId:p.assignments[0].objectId,materialId:'MAT-STEEL',idPrefix:'SYN-NATIVE-BAR',source:src}],createdAt:'2026-12-23T00:00:00Z'});
 const np=nativeInput(saved,o),original=structuredClone(np),n=await buildBimCageNativeStraight(np);assert.deepEqual(np,original);
 const nr=n.report.coverage.find(v=>v.memberId===row.memberId);assert.equal(nr.status,'straight-candidates-only',JSON.stringify(nr));assert.equal(nr.exportedStraightCount,bars.length);assert.equal(nr.unexportedRingCount,h.rings.length);near(nr.nominalStraightMassKg,g.longitudinal.totalMassKg);near(nr.nominalUnexportedRingMassKg,h.totalNominalMassKg);
 const model=JSON.parse(n.files['candidate-model.json']),nativeBars=model.bim.elements.filter(e=>e.id.startsWith('SYN-NATIVE-BAR-'));assert.equal(nativeBars.length,bars.length);assert.equal(model.revision,saved.hoopRequest.referenceRequest.project.revision+1);assert.equal((n.files['candidate-model.ifc'].match(/=IFCREINFORCINGBAR\(/g)??[]).length,bars.length);assert.deepEqual(importBIMIFC(n.files['candidate-model.ifc']).project,model);
 const qty=bimQuantities(model,{objectIds:nativeBars.map(b=>b.id)});assert.equal(qty.totals.knownMass,0);assert.equal(qty.totals.physicalCount,0);assert.equal(qty.reviewOnlyTotals.count,bars.length);
 const edited=applyBimCommands(model,[{op:'update',collection:'elements',id:nativeBars[0].id,changes:{geometry:{...nativeBars[0].geometry,diameter:nativeBars[0].geometry.diameter+.001}}}],{expectedRevision:model.revision});assert.deepEqual(importBIMIFC(exportBIMIFC(edited,{createdAt:np.createdAt})).project,edited);assert.notEqual(await hashJSON(edited),n.report.generatedProjectSHA256);assert.equal(JSON.parse(n.files['candidate-model.json']).bim.elements.find(e=>e.id===nativeBars[0].id).geometry.diameter,nativeBars[0].geometry.diameter);
 const collision=structuredClone(np);collision.materials[0].idPrefix='SYN-COLLISION';
 const refused=await buildBimCageNativeStraight(collision),conflict=refused.report.coverage.find(v=>v.memberId===row.memberId);
 assert.equal(conflict.status,'blocked-native-id-conflict');assert.deepEqual(conflict.conflictingBarIds,['SYN-COLLISION-001']);assert.equal(conflict.nominalStraightMassKg,null);assert.ok(!refused.files['candidate-model.ifc']);assert.equal((await verifyBimCageNativeStraight(collision,refused,refused.manifestSHA256)).fileCount,2);
 const missing=await buildBimCageNativeStraight({...np,materials:[]});assert.ok(!missing.files['candidate-model.ifc']);assert.equal(missing.report.coverage.find(v=>v.memberId===row.memberId).status,'missing-native-material-mapping');
 const wrong=structuredClone(np);wrong.materials[0].materialId='MAT-CONCRETE';const blockedNative=await buildBimCageNativeStraight(wrong);assert.ok(!blockedNative.files['candidate-model.ifc']);
 const changed=structuredClone(np);changed.cageReference.files['coverage.csv']+='tampered';await assert.rejects(()=>buildBimCageNativeStraight(changed),/Stale or changed/);
 const afterNative=await buildBimCageNativeStraight(nativeInput(revised,after));assert.notEqual(afterNative.manifestSHA256,n.manifestSHA256);assert.deepEqual(afterNative.report.bars.map(b=>b.massKg),n.report.bars.map(b=>b.massKg));await assert.rejects(()=>buildBimCageNativeStraight(nativeInput(revised,o)),/Stale or changed/);
 // Fresh whole-building calculations with a geometrically inconsistent cage must not release even reference steel.
 for(const kind of ['resized-host','rotated-analysis-axes']){
  const inconsistent=structuredClone(q);inconsistent.project.revision++;
  const target=p.assignments[0],host=inconsistent.project.bim.elements.find(e=>e.id===target.objectId);
  if(kind==='resized-host')host.geometry.width+=.05;
  else inconsistent.staticRequest.model.frame.members.find(m=>m.id===target.memberId).localY=[1,1,0];
  const request=await input(inconsistent),badCage=await buildBimRcCageReference(request),badRow=badCage.report.coverage.find(v=>v.memberId===target.memberId);
  assert.equal(badRow.status,'blocked-bim-host-section',kind+' '+JSON.stringify(badRow));assert.equal(badRow.nominalCageMassKg,null);assert.deepEqual(badRow.files,[]);
  assert.ok(!Object.keys(badCage.files).some(n=>n.endsWith('/geometry.json')));
  assert.equal(request.hoopReference.report.status,'partial-hoop-reference');
  console.log('BIM cage physical host negative',JSON.stringify({kind,status:badRow.status,reason:badRow.reason,sourceRevision:badCage.report.sourceRevision}));
 }
 const nativeSaved=JSON.parse(JSON.stringify(afterNative)),nativeRequest=nativeInput(revised,after),requestCopy=structuredClone(nativeRequest);
 const nativeReceipt=await verifyBimCageNativeStraight(nativeRequest,nativeSaved,afterNative.manifestSHA256);
 assert.equal(nativeReceipt.generatedProjectSHA256,afterNative.report.generatedProjectSHA256);assert.equal(nativeReceipt.exportedStraightCount,bars.length);assert.equal(nativeReceipt.quantityRelease,false);assert.equal(nativeReceipt.fileCount,4);
 await assert.rejects(()=>verifyBimCageNativeStraight(nativeRequest,n,n.manifestSHA256),/Stale or changed native straight replay/);
 const mixedNative=structuredClone(nativeSaved);mixedNative.files['candidate-model.ifc']=n.files['candidate-model.ifc'];assert.notEqual(mixedNative.files['candidate-model.ifc'],nativeSaved.files['candidate-model.ifc']);await assert.rejects(()=>verifyBimCageNativeStraight(nativeRequest,mixedNative,afterNative.manifestSHA256),/file mismatch/);
 const falseRelease=structuredClone(nativeSaved);falseRelease.report.quantityRelease=true;falseRelease.manifest.quantityRelease=true;falseRelease.manifest.reportSHA256=await hashJSON(falseRelease.report);falseRelease.manifestSHA256=await hashJSON(falseRelease.manifest);await assert.rejects(()=>verifyBimCageNativeStraight(nativeRequest,falseRelease,falseRelease.manifestSHA256),/Stale or changed native straight replay/);
 assert.deepEqual(nativeSaved,afterNative);assert.deepEqual(nativeRequest,requestCopy);
 const occupied=structuredClone(q);occupied.project.revision++;
 const existing=JSON.parse(afterNative.files['candidate-model.json']).bim.elements.find(e=>e.id.startsWith('SYN-NATIVE-BAR-'));occupied.project.bim.elements.push(existing);await rebindPlateFixture(occupied);
 const occupiedCageRequest=await input(occupied),occupiedCage=await buildBimRcCageReference(occupiedCageRequest),occupiedNativeRequest=nativeInput(occupiedCageRequest,occupiedCage);occupiedNativeRequest.materials[0].idPrefix='SYN-RETRY-BAR';
 const occupiedNative=await buildBimCageNativeStraight(occupiedNativeRequest),occupiedRow=occupiedNative.report.coverage.find(v=>v.memberId===row.memberId);
 assert.equal(occupiedRow.status,'blocked-existing-hosted-rebar');assert.deepEqual(occupiedRow.existingBarIds,[existing.id]);assert.equal(occupiedRow.nominalStraightMassKg,null);assert.ok(!occupiedNative.files['candidate-model.ifc']);
 const comparison=occupiedRow.existingReconciliation;assert.equal(comparison.matches.length,1);assert.deepEqual(comparison.matches[0].existingBarIds,[existing.id]);assert.equal(comparison.unmatchedCandidateBarIds.length,bars.length-1);assert.deepEqual(comparison.unmatchedExistingBarIds,[]);assert.equal(comparison.quantityRelease,false);
 const massReview=occupiedRow.existingStraightMassReview, massName='native-straight-mass-review.csv';
 const existingMass=Math.PI*existing.geometry.diameter**2/4*Math.hypot(...existing.geometry.end.map((x,i)=>x-existing.geometry.start[i]))*7850;
 assert.equal(massReview.status,'nominal-comparison-only');assert.equal(massReview.existingBars.length,1);near(massReview.existingBars[0].nominalMassKg,existingMass);near(massReview.existingNominalMassKg,existingMass);near(massReview.candidateNominalMassKg,bars.reduce((sum,b)=>sum+b.massKg,0));near(massReview.nominalDeltaKg,massReview.candidateNominalMassKg-existingMass);assert.equal(massReview.quantityRelease,false);
 assert.ok(occupiedNative.manifest.files.some(f=>f.name===massName));assert.ok(!n.files[massName]);
 const tamperedMass=structuredClone(occupiedNative);tamperedMass.files[massName]+='tampered';await assert.rejects(()=>verifyBimCageNativeStraight(occupiedNativeRequest,tamperedMass,occupiedNative.manifestSHA256),/file mismatch/);
 console.log('BIM straight nominal mass comparison',JSON.stringify(massReview));
 const reconciliationName='native-straight-reconciliation.csv',review=occupiedNative.files[reconciliationName];
 const {csv:reviewCsv}=await import('../../dist/core/production-data.js');
 assert.ok(occupiedNative.files[massName].includes(reviewCsv([[row.memberId,occupiedRow.objectId,occupiedRow.levelId,occupiedCage.report.coverage.find(v=>v.memberId===row.memberId).bindingSHA256,massReview.status,1,1,massReview.knownExistingNominalMassKg,massReview.existingNominalMassKg,massReview.candidateNominalMassKg,massReview.nominalDeltaKg,'[]','[]',false]]).slice(1)));
 const occupiedGeometry=JSON.parse(occupiedCage.files[occupiedCage.report.coverage.find(v=>v.memberId===row.memberId).files.find(n=>n.endsWith('/geometry.json'))]).longitudinal.solids;
 assert.equal(review.split('\r\n').filter(Boolean).length,occupiedGeometry.length+1);
 for(const bar of occupiedGeometry){const match=comparison.matches.find(v=>v.candidateBarId===bar.id);near(bar.massKg,Math.PI*(bar.diameterMm/1000)**2/4*(bar.lengthMm/1000)*7850);assert.ok(review.includes(reviewCsv([[row.memberId,occupiedRow.objectId,occupiedRow.levelId,occupiedCage.report.coverage.find(v=>v.memberId===row.memberId).bindingSHA256,match?'unique-match':'unmatched-candidate',bar.id,JSON.stringify(match?.existingBarIds??[]),bar.lengthMm,bar.diameterMm,bar.massKg,true,false]]).slice(1)));}
 assert.ok(occupiedNative.manifest.files.some(f=>f.name===reconciliationName));assert.ok(!n.files[reconciliationName]);
 const tamperedReview=structuredClone(occupiedNative);tamperedReview.files[reconciliationName]+='tampered';await assert.rejects(()=>verifyBimCageNativeStraight(occupiedNativeRequest,tamperedReview,occupiedNative.manifestSHA256),/file mismatch/);
 console.log('BIM existing straight reconciliation',JSON.stringify(comparison));
 assert.equal((await verifyBimCageNativeStraight(occupiedNativeRequest,occupiedNative,occupiedNative.manifestSHA256)).exportedStraightCount,0);
 const densityChanged=structuredClone(occupied);densityChanged.project.revision++;densityChanged.project.bim.materials.find(m=>m.id===existing.materialId).density=7800;await rebindPlateFixture(densityChanged);
 const densityRequest=await input(densityChanged),densityCage=await buildBimRcCageReference(densityRequest),densityNativeRequest=nativeInput(densityRequest,densityCage),densityNative=await buildBimCageNativeStraight(densityNativeRequest),densityRow=densityNative.report.coverage.find(v=>v.memberId===row.memberId);
 assert.equal(densityRow.status,'blocked-existing-hosted-rebar');assert.equal(densityRow.existingReconciliation.matches.length,0);assert.equal(densityRow.existingReconciliation.materialDensityCompatible,false);assert.deepEqual(densityRow.existingReconciliation.unmatchedExistingBarIds,[existing.id]);assert.equal(densityRow.existingReconciliation.unmatchedCandidateBarIds.length,bars.length);assert.ok(!densityNative.files['candidate-model.ifc']);assert.equal(densityNative.report.quantityRelease,false);
 await assert.rejects(()=>verifyBimCageNativeStraight(densityNativeRequest,occupiedNative,occupiedNative.manifestSHA256),/Stale or changed native straight replay/);
 assert.equal((await verifyBimCageNativeStraight(densityNativeRequest,densityNative,densityNative.manifestSHA256)).exportedStraightCount,0);
 assert.equal(densityNative.files[reconciliationName].split('\r\n').filter(Boolean).length,bars.length+2);assert.ok(densityNative.files[reconciliationName].includes('"unmatched-existing"'));assert.ok(!densityNative.files[reconciliationName].includes('"unique-match"'));
 const densityMass=densityRow.existingStraightMassReview;assert.equal(densityMass.status,'blocked-candidate-material-density');near(densityMass.existingNominalMassKg,existingMass*7800/7850);assert.equal(densityMass.nominalDeltaKg,null);
 console.log('BIM existing hosted reinforcement refusal',JSON.stringify({status:occupiedRow.status,existingBarIds:occupiedRow.existingBarIds}));
 // Two different-length coaxial existing bars must not produce a trusted mass difference.
 const overlapProject=structuredClone(q);overlapProject.project.revision++;
 const overlapBar=JSON.parse(afterNative.files['candidate-model.json']).bim.elements.find(e=>e.id.startsWith('SYN-NATIVE-BAR-'));
 const overlapHalf=structuredClone(overlapBar);overlapHalf.id='SYN-PARTIAL-OVERLAP-A';
 overlapHalf.geometry.start=overlapBar.geometry.end.map((x,i)=>(x+overlapBar.geometry.start[i])/2);overlapHalf.geometry.end=[...overlapBar.geometry.start];
 overlapProject.project.bim.elements.push(overlapBar,overlapHalf);await rebindPlateFixture(overlapProject);
 const overlapCageRequest=await input(overlapProject),overlapCage=await buildBimRcCageReference(overlapCageRequest),overlapRequest=nativeInput(overlapCageRequest,overlapCage),overlapResult=await buildBimCageNativeStraight(overlapRequest);
 const overlapReview=overlapResult.report.coverage.find(v=>v.memberId===row.memberId).existingStraightMassReview;
 assert.equal(overlapReview.status,'blocked-ambiguous-existing');assert.equal(overlapReview.nominalDeltaKg,null);assert.equal(overlapReview.existingNominalMassKg,null);assert.deepEqual(overlapReview.coincidentExistingBarIds,[overlapBar.id,overlapHalf.id].sort());
 near(overlapReview.knownExistingNominalMassKg,1.5*Math.PI*overlapBar.geometry.diameter**2/4*Math.hypot(...overlapBar.geometry.end.map((x,i)=>x-overlapBar.geometry.start[i]))*7850);
 assert.equal(overlapResult.report.quantityRelease,false);assert.ok(!overlapResult.files['candidate-model.ifc']);
 console.log('Coaxial partial overlap A',JSON.stringify(overlapReview));
 console.log('BIM native straight reopen',JSON.stringify({nativeReceipt,rejected:3}));
 console.log('BIM native straight evidence',JSON.stringify({straight: nr.exportedStraightCount,rings: nr.unexportedRingCount,straightMassKg:nr.nominalStraightMassKg,ringMassKg:nr.nominalUnexportedRingMassKg,sourceRevision:n.report.sourceRevision,afterRevision:afterNative.report.sourceRevision,ifcBytes:new TextEncoder().encode(n.files['candidate-model.ifc']).length,nominalQuantityExcluded:qty.reviewOnlyTotals.count}));
 console.log('BIM cage evidence',JSON.stringify({bars:bars.length,rings:h.rings.length,mass,coverage:o.report.coverage.length,files:Object.keys(o.files).length}));
});

// Independently authored two-bay frame/wall/slab fixture, not a resized boundWallsFixture.
// Explicit fixed supports, 2 x 3 m bays, 4 m transverse span, 3.2 m storeys.
test('BIM cage reference checks physical axes on a different two-bay frame/wall/slab building',async()=>{
 const {runPreparedBimBuildingCombinations}=await import('../../dist/core/structural/bim-building-load-combinations.js');
 const {buildBimCombinationRcReference}=await import('../../dist/core/structural-detailing/rc-bim-combination-reference.js');
 const {buildBimRcHoopReference}=await import('../../dist/core/structural-detailing/rc-bim-hoop-reference.js');
 const {buildBimRcCageReference,verifyBimRcCageReference}=await import('../../dist/core/structural-detailing/rc-bim-cage-reference.js');
 const project=createBimDemoProject({id:'SYN-TWO-BAY-WORKSHOP'}),template=project.bim.elements.find(o=>o.category==='column');
 project.bim.materials.push({...project.bim.materials[0],id:'SYN-COLLISION-001'});
 project.bim.elements=[];project.bim.assignments=[];project.walls=[];project.openings=[];project.spaces=[];project.levels[1].elevation=3.2;project.levels.forEach(l=>{l.height=3.2;l.slabThickness=.25;});
 const members=[],nodes=[],plates=[],walls=[],nid=(x,y,z)=>`N${x}-${y}-${z}`;
 project.bim.authoring={schemaVersion:1,grids:[],nodes:[{id:'W-A',name:'A',buildingId:project.buildings[0].id,x:0,y:0},{id:'W-B',name:'B',buildingId:project.buildings[0].id,x:6,y:0}],walls:[],openings:[],rooms:[],slabs:[],constraints:[]};
 const elem=(id,category,levelId,geometry)=>project.bim.elements.push({...structuredClone(template),id,name:id,category,typeId:'TYPE-'+category.toUpperCase(),levelId,geometry});
 const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[[-145,-70],[-145,70],[145,-70],[145,70]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:src}))};
 const member=(id,category,levelId,a,b,from,to,localY,geometry)=>{
  elem('O-'+id,category,levelId,geometry??{kind:'segment',start:a,end:b,section:'rectangle',width:.4,height:.25,wallThickness:0});
  members.push({id,objectId:'O-'+id,from,to,localY,orientation:'forward',connectionSource:src,materialId:'M',sectionId:'S'});
 };
 for(let z=0;z<3;z++)for(let y=0;y<2;y++)for(let x=0;x<3;x++)nodes.push({id:nid(x,y,z),restraints:Array(6).fill(z===0),supportSource:src});
 for(let z=1;z<=2;z++){
  const levelId=project.levels[z-1].id;
  for(let x=0;x<3;x++)nodes.push({id:`WT${x}-${z}`,restraints:Array(6).fill(false),supportSource:src});
  for(let y=0;y<2;y++)for(let x=0;x<3;x++){
   const a=[3*x,4*y,0],b=[3*x,4*y,3.2],id=`C${x}-${y}-${z}`;
   // The rotated box has a .25 m native x-width and .4 m native y-depth; the explicit analysis x/y are swapped.
   const box=x===0&&y===0&&z===1?{kind:'box',x:.2,y:-.125,z:0,width:.25,depth:.4,height:2.95,rotation:90}:undefined;
   if(y===0){const top=[3*x,0,2.95];member(id,'column',levelId,a,top,nid(x,y,z-1),`WT${x}-${z}`,[1,0,0],box);member(id+'-stub','column',levelId,top,b,`WT${x}-${z}`,nid(x,y,z),[1,0,0]);}
   else member(id,'column',levelId,a,b,nid(x,y,z-1),nid(x,y,z),[1,0,0]);
   if(x)member(`BX${x}-${y}-${z}`,'beam',levelId,[3*(x-1),4*y,3.2],b,nid(x-1,y,z),nid(x,y,z),[0,1,0]);
   if(y)member(`BY${x}-${y}-${z}`,'beam',levelId,[3*x,0,3.2],b,nid(x,0,z),nid(x,y,z),[-1,0,0]);
  }
  const objectId='SLAB-'+z;elem(objectId,'slab',levelId,{kind:'extrusion',profile:[[0,0],[6,0],[6,4],[0,4]],holes:[],z:3.2-.075,height:.15});
  const gridX=[0,.5,1],gridY=[0,1],nodeConditions=[],connections=[];
  for(let y=0;y<2;y++)for(let x=0;x<3;x++){const id=`N${x}:${y}`;nodeConditions.push({id,fixed:[false,false,false],supportSource:src});connections.push({surfaceNodeId:id,frameNodeId:nid(x,y,z),source:src});}
  plates.push({id:'P'+z,objectId,source:src,connections,parameters:{gridX,gridY,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,sources:{geometry:src,material:src,foundation:src,shearCorrection:src},nodeConditions,cellLoads:[0,1].map(x=>({id:`E${x}:0`,pressurePa:1000,source:src}))}});
  const wallId='WALL-'+z,wn=[],wc=[];
  project.bim.authoring.walls.push({id:wallId,name:wallId,levelId,startNodeId:'W-A',endNodeId:'W-B',thickness:.15,heightMode:'fixed',height:2.95,materialId:'MAT-CONCRETE',kind:'internal'});
  for(let j=0;j<2;j++)for(let i=0;i<3;i++){const id=`W${i}:${j}`;wn.push({id,fixed:[z===1&&j===0,z===1&&j===0],force:[0,0],supportSource:src,loadSource:src});wc.push({surfaceNodeId:id,frameNodeId:j===0?nid(i,0,z-1):`WT${i}-${z}`,source:src});}
  walls.push({id:'W'+z,objectId:wallId,source:src,connections:wc,parameters:{subdivisionsU:2,subdivisionsV:1,EPa:30e9,nu:.2,sources:{geometry:src,material:src,mesh:src},nodes:wn,openingSources:[]}});
 }
 const make=async model=>{
  const normalized=normalizeBuildingProject(model),sha=await hashJSON(normalized),g={project:normalized,expectedProjectSHA256:sha,partialScopeSource:'Independent synthetic two-bay fixed-base frame/wall/slab subset; architectural background and non-frame components not approved',frame:{modelId:'F-SECOND',basis:{source:src},memberAssignments:members,nodeConditions:nodes,materials:[{id:'M',E:30e9,G:12.5e9,density:2400,source:src}],sections:[{id:'S',A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source:src}],loadCases:[{id:'G',source:src,nodalLoads:nodes.filter(n=>!n.restraints[0]&&n.id.startsWith('N')).map(n=>({nodeId:n.id,forces:[0,0,-500],moments:[0,0,0]}))}]},plates,walls,footings:[]},q=structuredClone(g);
  if(model===project)await assertPreparedCalculationSnapshot(g,54000,12);
  q.frame.loadCases[0].id='Q';for(const l of q.frame.loadCases[0].nodalLoads)l.forces[2]*=.5;for(const p of q.plates)for(const c of p.parameters.cellLoads)c.pressurePa*=.5;
  const combination=await runPreparedBimBuildingCombinations({expectedProjectSHA256:sha,cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:q}],combinations:[{id:'C',source:src,factors:[{caseId:'G',factor:1},{caseId:'Q',factor:1}]}]});
  assert.equal(combination.report.status,'candidate-combinations-solved',JSON.stringify(combination.report.gaps));
  near(combination.report.independentWrenchAudits[0].reactionForceN[2],81000,1e-8);assert.ok(combination.report.independentWrenchAudits[0].relativeMomentError<=1e-8);
  const selected=members.filter(m=>['C0-0-1','BX1-0-2'].includes(m.id)),referenceRequest={project:normalized,combinationReport:combination.report,expectedReportSHA256:combination.reportSHA256,members:selected.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section}))};
  const reference=await buildBimCombinationRcReference(referenceRequest),hoopMembers=reference.report.replay.members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,geometry:{diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:32,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:200,source:src},truss:{leverArmXmm:180,leverArmYmm:320,cotTheta:1,source:src},stations:{endCoverUm:20000,minimumClearGapUm:20000,firstCenterUm:30000,lastCenterUm:Math.round(m.lengthM*1e6)-30000,source:src},candidates:[100,200,300].map(x=>({id:'P'+x,maximumPitchUm:x*1000,source:src}))}));
  const hoopRequest={referenceRequest,reference,expectedReferenceSHA256:reference.reportSHA256,hoopMembers},hoopReference=await buildBimRcHoopReference(hoopRequest);
  const assignments=reference.report.replay.members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,bars:section.patches.map(b=>({id:b.id,xMm:b.xMm,yMm:b.yMm,diameterMm:Math.sqrt(4*b.widthMm*b.depthMm/Math.PI)})),geometry:{sideCoverMm:20,startCoverMm:20,endCoverMm:20,minimumGapMm:10,densityKgM3:7850,sides:32,geometrySource:src,densitySource:src,clearanceSource:src},minimumLinkGapMm:1}));
  return {request:{hoopRequest,hoopReference,expectedHoopSHA256:hoopReference.reportSHA256,assignments},combination};
 };
 const {request,combination}=await make(project);await assertBimRcLocalFailureIsolation(request.hoopRequest.referenceRequest);
 await assertBimHoopMappingIsolation(request.hoopRequest,request.hoopReference,request);
 const pkg=await buildBimRcCageReference(request),selected=pkg.report.coverage.filter(v=>v.status==='nominal-cage-reference');
 assert.equal(selected.length,2,JSON.stringify(pkg.report.coverage));assert.equal(pkg.report.coverage.length,32);assert.equal(selected.find(v=>v.memberId==='C0-0-1').hostSection.orientation,'swapped');assert.equal(selected.find(v=>v.memberId==='BX1-0-2').hostSection.orientation,'aligned');
 // Independent Cartesian bar-centerline check against declared building origin and explicit member axes.
 const origin=[project.buildings[0].x*1000,project.buildings[0].y*1000,0];
 for(const v of selected){const record=JSON.parse(pkg.files[v.files.find(n=>n.endsWith('/geometry.json'))]),binding=JSON.parse(pkg.files[v.files.find(n=>n.endsWith('/binding.json'))]);assert.deepEqual(binding.binding.hostSection,v.hostSection);
  for(const bar of record.longitudinal.solids){const patch=section.patches.find(b=>b.id===bar.id),c=v.memberId==='C0-0-1',expectedStart=c?[origin[0]+patch.xMm,origin[1]+patch.yMm,20]:[origin[0]+20,origin[1]+patch.xMm,6400+patch.yMm],expectedEnd=c?[expectedStart[0],expectedStart[1],2930]:[origin[0]+2980,expectedStart[1],expectedStart[2]];
   for(let i=0;i<3;i++){assert.ok(Math.abs(bar.startMm[i]-expectedStart[i])<=1e-7);assert.ok(Math.abs(bar.endMm[i]-expectedEnd[i])<=1e-7);}
  }
 }
 const revised=structuredClone(project);revised.revision++;revised.bim.elements.find(e=>e.id==='O-C0-0-1').geometry.width+=.02;revised.bim.elements.find(e=>e.id==='O-C0-0-1').geometry.y-=.01;
 const next=await make(revised),after=await buildBimRcCageReference(next.request);assert.equal(after.report.coverage.find(v=>v.memberId==='C0-0-1').status,'blocked-bim-host-section');assert.equal(after.report.coverage.find(v=>v.memberId==='BX1-0-2').status,'nominal-cage-reference');assert.notEqual(after.manifestSHA256,pkg.manifestSHA256);
 assert.equal(after.report.coverage.find(v=>v.memberId==='C0-0-1').nominalCageMassKg,null);assert.ok(after.files['coverage.csv'].includes('RC section dimensions differ from the physical BIM rectangle'));await assert.rejects(()=>buildBimRcCageReference({...next.request,hoopReference:request.hoopReference,expectedHoopSHA256:request.expectedHoopSHA256}),/Stale or changed/);assert.equal(after.report.coverage.find(v=>v.memberId==='BX1-0-2').nominalCageMassKg,selected.find(v=>v.memberId==='BX1-0-2').nominalCageMassKg);
 const receipt=await verifyBimRcCageReference(next.request,JSON.parse(JSON.stringify(after)),after.manifestSHA256);
 assert.equal(receipt.status,'partial-candidate-reference');assert.equal(receipt.fileCount,Object.keys(after.files).length);assert.equal(receipt.quantityRelease,false);
 await assert.rejects(()=>verifyBimRcCageReference(next.request,pkg,pkg.manifestSHA256),/Stale/);
 const mixed=structuredClone(after),path=after.report.coverage.find(v=>v.memberId==='BX1-0-2').files.find(n=>n.endsWith('/binding.json'));mixed.files[path]=pkg.files[path];await assert.rejects(()=>verifyBimRcCageReference(next.request,mixed,after.manifestSHA256),/file mismatch/);
 const {buildBimCageNativeStraight,verifyBimCageNativeStraight}=await import('../../dist/core/structural-detailing/rc-bim-cage-native-straight.js');
 const {importBIMIFC}=await import('../../dist/core/bim-exchange.js');
 const nativeRequest={cageRequest:next.request,cageReference:after,expectedCageManifestSHA256:after.manifestSHA256,materials:next.request.assignments.map((a,i)=>({memberId:a.memberId,objectId:a.objectId,materialId:'MAT-STEEL',idPrefix:'SYN-WORKSHOP-BAR-'+i,source:src})),createdAt:'2026-12-27T00:00:00Z'};
 const beforeNativeRequest={...nativeRequest,cageRequest:request,cageReference:pkg,expectedCageManifestSHA256:pkg.manifestSHA256};
 const beforeNative=await buildBimCageNativeStraight(beforeNativeRequest);
 assert.equal(beforeNative.report.coverage.find(v=>v.memberId==='C0-0-1').status,'straight-candidates-only');
 assert.equal(beforeNative.report.bars.length,2*section.patches.length);
 assert.equal(beforeNative.report.quantityRelease,false);
 const beforeModel=JSON.parse(beforeNative.files['candidate-model.json']);
 assert.deepEqual(importBIMIFC(beforeNative.files['candidate-model.ifc']).project,beforeModel);
 const boxBars=beforeNative.report.bars.filter(b=>b.memberId==='C0-0-1');
 assert.equal(boxBars.length,section.patches.length);
 for(const b of boxBars){
  const patch=section.patches.find(p=>p.id===b.candidateBarId),solid=beforeModel.bim.elements.find(e=>e.id===b.id);
  assert.ok(patch&&solid);
  // Independent world-to-level reference for this explicitly rotated rectangular column.
  for(const [actual,expected] of [[solid.geometry.start,[patch.xMm/1000,patch.yMm/1000,.02]],[solid.geometry.end,[patch.xMm/1000,patch.yMm/1000,2.93]]]){
   actual.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-9));
  }
  near(b.massKg,patch.widthMm*patch.depthMm*1e-6*2.91*7850,1e-8);
 }
 const conflictRequest=structuredClone(beforeNativeRequest);conflictRequest.materials.find(m=>m.memberId==='C0-0-1').idPrefix='SYN-COLLISION';
 const isolated=await buildBimCageNativeStraight(conflictRequest),isolatedRow=isolated.report.coverage.find(v=>v.memberId==='C0-0-1');
 assert.equal(isolatedRow.status,'blocked-native-id-conflict');assert.deepEqual(isolatedRow.conflictingBarIds,['SYN-COLLISION-001']);assert.equal(isolatedRow.nominalStraightMassKg,null);
 assert.deepEqual(isolated.report.bars,beforeNative.report.bars.filter(b=>b.memberId==='BX1-0-2'));assert.deepEqual(importBIMIFC(isolated.files['candidate-model.ifc']).project,JSON.parse(isolated.files['candidate-model.json']));
 const shared=structuredClone(beforeNativeRequest);shared.materials.forEach(m=>m.idPrefix='SYN-SHARED');const both=await buildBimCageNativeStraight(shared);
 assert.equal(both.report.coverage.filter(v=>v.status==='blocked-native-id-conflict').length,2);assert.equal(both.report.bars.length,0);assert.ok(!both.files['candidate-model.ifc']);
 shared.materials.reverse();const reversed=await buildBimCageNativeStraight(shared);assert.deepEqual(reversed.report.coverage,both.report.coverage);
 const occupied=structuredClone(project);occupied.revision++;
 const existing=beforeModel.bim.elements.find(e=>e.id===boxBars[0].id);occupied.bim.elements.push(existing);
 const occupiedInput=await make(occupied),occupiedCage=await buildBimRcCageReference(occupiedInput.request),occupiedRequest={...beforeNativeRequest,cageRequest:occupiedInput.request,cageReference:occupiedCage,expectedCageManifestSHA256:occupiedCage.manifestSHA256,materials:beforeNativeRequest.materials.map(m=>({...m,idPrefix:m.idPrefix+'-RETRY'}))};
 const occupiedNative=await buildBimCageNativeStraight(occupiedRequest),occupiedRow=occupiedNative.report.coverage.find(v=>v.memberId==='C0-0-1');
 assert.equal(occupiedRow.status,'blocked-existing-hosted-rebar');assert.deepEqual(occupiedRow.existingBarIds,[existing.id]);assert.equal(occupiedRow.nominalStraightMassKg,null);
 assert.equal(occupiedNative.report.bars.length,section.patches.length);assert.ok(occupiedNative.report.bars.every(b=>b.memberId==='BX1-0-2'));
 const comparison=occupiedRow.existingReconciliation;assert.equal(comparison.matches.length,1);assert.equal(comparison.unmatchedCandidateBarIds.length,section.patches.length-1);
 const massReview=occupiedRow.existingStraightMassReview,massName='native-straight-mass-review.csv';
 const measure=(e,density)=>Math.PI*e.geometry.diameter**2/4*Math.hypot(...e.geometry.end.map((x,i)=>x-e.geometry.start[i]))*density;
 near(massReview.existingNominalMassKg,measure(existing,7850));near(massReview.candidateNominalMassKg,boxBars.reduce((sum,b)=>sum+b.massKg,0));near(massReview.nominalDeltaKg,massReview.candidateNominalMassKg-measure(existing,7850));assert.equal(massReview.quantityRelease,false);
 const variant=structuredClone(occupied);variant.revision++;
 const prior=variant.bim.elements.find(e=>e.id===existing.id);[prior.geometry.start,prior.geometry.end]=[prior.geometry.end,prior.geometry.start];
 variant.bim.elements.push({...structuredClone(prior),id:'SYN-EXISTING-DUPLICATE'});
 const wrong=structuredClone(prior);wrong.id='SYN-EXISTING-WRONG-DIAMETER';wrong.geometry.diameter+=.001;variant.bim.elements.push(wrong);
 const variantInput=await make(variant),variantCage=await buildBimRcCageReference(variantInput.request),variantRequest={...occupiedRequest,cageRequest:variantInput.request,cageReference:variantCage,expectedCageManifestSHA256:variantCage.manifestSHA256};
 const variantNative=await buildBimCageNativeStraight(variantRequest),variantRow=variantNative.report.coverage.find(v=>v.memberId==='C0-0-1'),diff=variantRow.existingReconciliation;
 assert.equal(variantRow.status,'blocked-existing-hosted-rebar');assert.equal(diff.matches.length,0);assert.equal(diff.ambiguous.length,1);assert.deepEqual(diff.ambiguous[0].existingBarIds,[existing.id,'SYN-EXISTING-DUPLICATE'].sort());assert.deepEqual(diff.unmatchedExistingBarIds,[wrong.id]);assert.equal(diff.unmatchedCandidateBarIds.length,section.patches.length-1);assert.deepEqual(variantNative.report.bars,occupiedNative.report.bars.map(b=>({...b,bindingSHA256:variantNative.report.bars.find(x=>x.id===b.id).bindingSHA256})));assert.equal(diff.quantityRelease,false);
 await assert.rejects(()=>verifyBimCageNativeStraight(variantRequest,occupiedNative,occupiedNative.manifestSHA256),/Stale or changed native straight replay/);
 assert.equal((await verifyBimCageNativeStraight(variantRequest,variantNative,variantNative.manifestSHA256)).exportedStraightCount,section.patches.length);
 const reconciliationName='native-straight-reconciliation.csv',review=variantNative.files[reconciliationName];
 assert.equal(review.split('\r\n').filter(Boolean).length,section.patches.length+diff.unresolvedExistingBarIds.length+1);assert.equal((review.match(/"ambiguous-match"/g)??[]).length,1);assert.equal((review.match(/"ambiguous-existing"/g)??[]).length,2);assert.equal((review.match(/"unmatched-existing"/g)??[]).length,1);assert.ok(!review.includes('"BX1-0-2"'));assert.ok(review.includes(wrong.id));
 const mixedReview=structuredClone(variantNative);mixedReview.files[reconciliationName]=occupiedNative.files[reconciliationName];await assert.rejects(()=>verifyBimCageNativeStraight(variantRequest,mixedReview,variantNative.manifestSHA256),/file mismatch/);
 const variantMass=variantRow.existingStraightMassReview;assert.equal(variantMass.status,'blocked-ambiguous-existing');assert.equal(variantMass.nominalDeltaKg,null);assert.equal(variantMass.existingBars.length,3);assert.equal(variantMass.existingNominalMassKg,null);near(variantMass.knownExistingNominalMassKg,2*measure(prior,7850)+measure(wrong,7850));assert.deepEqual(variantMass.coincidentExistingBarIds,[existing.id,'SYN-EXISTING-DUPLICATE',wrong.id].sort());
 const mixedMass=structuredClone(variantNative);mixedMass.files[massName]=occupiedNative.files[massName];await assert.rejects(()=>verifyBimCageNativeStraight(variantRequest,mixedMass,variantNative.manifestSHA256),/file mismatch/);
 console.log('BIM ambiguous existing straight reconciliation',JSON.stringify(diff));
 const occupiedModel=JSON.parse(occupiedNative.files['candidate-model.json']);assert.deepEqual(occupiedModel.bim.elements.find(e=>e.id===existing.id),normalizeBuildingProject(occupied).bim.elements.find(e=>e.id===existing.id));assert.deepEqual(importBIMIFC(occupiedNative.files['candidate-model.ifc']).project,occupiedModel);
 const densityChanged=structuredClone(occupied);densityChanged.revision++;
 const changedSteel={...densityChanged.bim.materials.find(m=>m.id===existing.materialId),id:'SYN-REBAR-DENSITY-CHANGE',density:7800};densityChanged.bim.materials.push(changedSteel);densityChanged.bim.elements.find(e=>e.id===existing.id).materialId=changedSteel.id;
 const densityInput=await make(densityChanged),densityCage=await buildBimRcCageReference(densityInput.request),densityRequest={...occupiedRequest,cageRequest:densityInput.request,cageReference:densityCage,expectedCageManifestSHA256:densityCage.manifestSHA256,materials:occupiedRequest.materials.map(m=>m.memberId==='C0-0-1'?{...m,materialId:changedSteel.id}:m)};
 const densityNative=await buildBimCageNativeStraight(densityRequest),densityRow=densityNative.report.coverage.find(v=>v.memberId==='C0-0-1');
 assert.equal(densityRow.status,'blocked-existing-hosted-rebar');assert.equal(densityRow.existingReconciliation.matches.length,0);assert.equal(densityRow.existingReconciliation.materialDensityCompatible,false);assert.deepEqual(densityRow.existingReconciliation.unmatchedExistingBarIds,[existing.id]);assert.equal(densityRow.existingReconciliation.unmatchedCandidateBarIds.length,section.patches.length);assert.deepEqual(densityNative.report.bars,occupiedNative.report.bars.map(b=>({...b,bindingSHA256:densityNative.report.bars.find(x=>x.id===b.id).bindingSHA256})));assert.equal(densityNative.report.quantityRelease,false);
 assert.equal((await verifyBimCageNativeStraight(densityRequest,densityNative,densityNative.manifestSHA256)).exportedStraightCount,section.patches.length);
 assert.equal(densityNative.files[reconciliationName].split('\r\n').filter(Boolean).length,section.patches.length+2);assert.ok(!densityNative.files[reconciliationName].includes('"unique-match"'));assert.ok(!densityNative.files[reconciliationName].includes('"BX1-0-2"'));
 const densityMass=densityRow.existingStraightMassReview;assert.equal(densityMass.status,'blocked-candidate-material-density');near(densityMass.existingNominalMassKg,measure(existing,7800));assert.equal(densityMass.nominalDeltaKg,null);
 const missingDensity=structuredClone(occupied);missingDensity.revision++;const unknownSteel={...missingDensity.bim.materials.find(m=>m.id===existing.materialId),id:'SYN-UNKNOWN-DENSITY',density:null};missingDensity.bim.materials.push(unknownSteel);missingDensity.bim.elements.find(e=>e.id===existing.id).materialId=unknownSteel.id;
 const missingInput=await make(missingDensity),missingCage=await buildBimRcCageReference(missingInput.request),missingRequest={...occupiedRequest,cageRequest:missingInput.request,cageReference:missingCage,expectedCageManifestSHA256:missingCage.manifestSHA256};
 const missing=await buildBimCageNativeStraight(missingRequest),missingRow=missing.report.coverage.find(v=>v.memberId==='C0-0-1'),missingMass=missingRow.existingStraightMassReview;
 assert.equal(missingMass.status,'blocked-existing-unknown');assert.equal(missingMass.existingNominalMassKg,null);assert.equal(missingMass.knownExistingNominalMassKg,null);assert.equal(missingMass.nominalDeltaKg,null);assert.equal(missingMass.existingBars[0].nominalMassKg,null);assert.equal(missingMass.existingBars[0].status,'missing-existing-material-density');assert.equal(missingMass.quantityRelease,false);assert.equal(missing.report.bars.length,section.patches.length);
 assert.equal((await verifyBimCageNativeStraight(missingRequest,missing,missing.manifestSHA256)).exportedStraightCount,section.patches.length);
 console.log('BIM straight mass review isolation',JSON.stringify({normal:massReview,ambiguous:variantMass,missing:missingMass}));
 console.log('BIM existing hosted reinforcement isolation',JSON.stringify({blocked:occupiedRow.memberId,existingBarIds:occupiedRow.existingBarIds,independentBars:occupiedNative.report.bars.length}));
 // Adjacent coaxial segments and distinct parallel axes must not be treated as duplicate centerlines.
 const overlapProject=structuredClone(project);overlapProject.revision++;
 const overlapBar=structuredClone(beforeModel.bim.elements.find(e=>e.id===boxBars[0].id));
 const a=[...overlapBar.geometry.start],b=[...overlapBar.geometry.end],mid=a.map((x,i)=>(x+b[i])/2);
 overlapBar.geometry.end=mid;const adjacent=structuredClone(overlapBar);adjacent.id='SYN-ADJACENT-B';adjacent.geometry.start=mid;adjacent.geometry.end=b;
 const parallel=structuredClone(adjacent);parallel.id='SYN-PARALLEL-B';parallel.geometry.start=parallel.geometry.start.map((x,i)=>i===0?x+.01:x);parallel.geometry.end=parallel.geometry.end.map((x,i)=>i===0?x+.01:x);
 overlapProject.bim.elements.push(overlapBar,adjacent,parallel);
 const overlapInput=await make(overlapProject),overlapCage=await buildBimRcCageReference(overlapInput.request),overlapRequest={...beforeNativeRequest,cageRequest:overlapInput.request,cageReference:overlapCage,expectedCageManifestSHA256:overlapCage.manifestSHA256},overlapResult=await buildBimCageNativeStraight(overlapRequest);
 const overlapReview=overlapResult.report.coverage.find(v=>v.memberId==='C0-0-1').existingStraightMassReview;
 assert.equal(overlapReview.status,'nominal-comparison-only');assert.deepEqual(overlapReview.coincidentExistingBarIds,[]);near(overlapReview.existingNominalMassKg,1.5*Math.PI*overlapBar.geometry.diameter**2/4*Math.hypot(...b.map((x,i)=>x-a[i]))*7850);
 assert.equal(overlapResult.report.bars.length,section.patches.length);assert.ok(overlapResult.report.bars.every(x=>x.memberId==='BX1-0-2'));assert.equal(overlapResult.report.quantityRelease,false);
 console.log('Adjacent and parallel centerlines B',JSON.stringify(overlapReview));
 const beforeReceipt=await verifyBimCageNativeStraight(beforeNativeRequest,beforeNative,beforeNative.manifestSHA256);
 assert.equal(beforeReceipt.exportedStraightCount,2*section.patches.length);
 await assert.rejects(()=>verifyBimCageNativeStraight(nativeRequest,beforeNative,beforeNative.manifestSHA256),/Stale or changed native straight replay/);
 console.log('BIM native rotated box candidate evidence',JSON.stringify({boxBars:boxBars.length,nominalBoxMassKg:boxBars.reduce((s,b)=>s+b.massKg,0),beforeReceipt}));
 const native=await buildBimCageNativeStraight(nativeRequest),nativeSaved=JSON.parse(JSON.stringify(native));
 assert.equal(native.report.coverage.find(v=>v.memberId==='C0-0-1').status,'blocked-bim-host-section');assert.equal(native.report.coverage.find(v=>v.memberId==='BX1-0-2').status,'straight-candidates-only');
 assert.equal(native.report.bars.length,section.patches.length);assert.deepEqual(importBIMIFC(native.files['candidate-model.ifc']).project,JSON.parse(native.files['candidate-model.json']));
 const nativeReceipt=await verifyBimCageNativeStraight(nativeRequest,nativeSaved,native.manifestSHA256);assert.equal(nativeReceipt.exportedStraightCount,section.patches.length);assert.equal(nativeReceipt.sourceRevision,revised.revision);assert.equal(nativeReceipt.quantityRelease,false);
 const missingNative=structuredClone(nativeSaved);delete missingNative.files['native-straight-coverage.csv'];await assert.rejects(()=>verifyBimCageNativeStraight(nativeRequest,missingNative,native.manifestSHA256),/file mismatch/);
 const incompleteRequest={...nativeRequest,materials:[]},incomplete=await buildBimCageNativeStraight(incompleteRequest);assert.equal(incomplete.report.generatedProjectSHA256,null);assert.equal(incomplete.report.bars.length,0);assert.ok(!incomplete.files['candidate-model.ifc']);const incompleteReceipt=await verifyBimCageNativeStraight(incompleteRequest,incomplete,incomplete.manifestSHA256);assert.equal(incompleteReceipt.fileCount,2);assert.equal(incompleteReceipt.quantityRelease,false);
 console.log('BIM native partial reopen',JSON.stringify({nativeReceipt,incompleteReceipt,rejected:1}));
 console.log('BIM cage partial saved reference receipt',JSON.stringify({receipt,rejected:2,coverage:after.report.coverage.length}));
 console.log('BIM cage second building evidence',JSON.stringify({frameMembers:pkg.report.coverage.length,selected: selected.map(v=>({id:v.memberId,host:v.hostSection,nominalKg:v.nominalCageMassKg})),reaction:combination.report.independentWrenchAudits[0].reactionForceN[2],changed:after.report.coverage.filter(v=>['C0-0-1','BX1-0-2'].includes(v.memberId)).map(v=>({id:v.memberId,status:v.status,nominalKg:v.nominalCageMassKg})),revision:after.report.sourceRevision}));
});

import './rc-bim-proportional-screen.test.mjs';

import {runWholeBuildingStatic} from '../../dist/core/structural/whole-building-static.js';

test('whole-building static replay binds every floor and independently checks the axial series',async()=>{
  const fixture=await fourLevelBuilding(),project=fixture.workspace.project,packet=coupledBuildingPacket(fixture);
  const {report,reportSHA256,files}=await runWholeBuildingStatic(fixture.workspace,packet);
  assert.equal(report.status,'whole-static-candidate');
  assert.equal(report.projectSHA256,await hashJSON(project));
  assert.equal(report.packetSHA256,await hashJSON(packet));
  assert.equal(files['packet.json'],JSON.stringify(packet)+'\n','preserve source witness field order');
  assert.equal(reportSHA256,await hashJSON(JSON.parse(files['whole-static.json'])));
  const {reviewSHA256,...body}=JSON.parse(files['review.json']);
  assert.equal(reviewSHA256,report.reviewSHA256);
  assert.equal(reviewSHA256,await hashJSON(body));
  assert.deepEqual(report.gaps,[]);
  assert.equal(report.coverage.analysisObjects,41);
  assert.equal(report.floors.length,4);
  assert.equal(report.cases.length,2);
  for(const [i,c] of report.cases.entries()){
    near(c.reactionZN,16000+i*1000,1e-8);
    assert.equal(c.storeyCuts.length,4);
    assert.ok(c.storeyCuts.every(v=>v.status==='balanced'));
    assert.equal(c.columnResponses.length,16);
    assert.equal(c.footingReactions.length,4);
    assert.ok(c.footingReactions.every(v=>Math.max(v.relativeForceError,v.relativeMomentError)<=1e-8));
  }
  // Uniform plate pressures on four levels. Each column supports P per
  // floor above, including its own; the end displacement jump is N*H/(EA).
  for(const v of report.cases[0].columnResponses){
    const j=Number(v.upperNodeId[1]);
    near(v.shorteningM,(5-j)*P*H/(E*A),1e-8);
    assert.ok(v.horizontalDriftRatio<1e-12);
  }
  for(const f of report.cases[0].footingReactions)near(f.verticalN,4000,1e-8);
  for(const [name,n] of [['balance',2],['gaps',0],['column-response',32],['storey-cuts',8],['footing-reactions',8]])
    assert.equal(files[name+'.csv'].trim().split('\r\n').length,n+1);
  for(const k of ['wholeBuildingVerified','engineeringApproved','readyForConstruction'])assert.equal(report[k],false);
  // A receipt received as sorted JSON and a production workspace with
  // unrelated task metadata must produce the exact same structural bytes.
  const again=await runWholeBuildingStatic({...fixture.workspace,revision:5},JSON.parse(files['packet.json']));
  assert.deepEqual(again.files,files);
  await checkFourFloorDelivery(project,packet);
  const next=structuredClone(project);
  next.revision++;
  await assert.rejects(()=>runWholeBuildingStatic(next,packet),/Stale|变更/);
});

test('whole-building static pressure recovery follows signed overturning from eccentric lateral actions',async()=>{
  const fixture=await fourLevelBuilding(),packet=coupledBuildingPacket(fixture);
  const p=fixture.frame.nodes.find(n=>n.id==='N2_1').position;
  for(const c of packet.conditions.cases)c.loadCase.nodalLoads.push({nodeId:'N2_1',forces:[15,10,0],moments:[1,2,3]});
  const {report}=await runWholeBuildingStatic(fixture.workspace.project,packet);
  assert.equal(report.status,'whole-static-candidate');
  for(const [i,c] of report.cases.entries()){
    const total=16000+i*1000;
    let rz=0,mx=0,my=0;
    for(const f of c.footingReactions){
      const [x,y]=fixture.frame.nodes.find(n=>n.id===f.nodeId).position;
      rz+=f.verticalN;mx+=f.mxNm+y*f.verticalN;my+=f.myNm-x*f.verticalN;
    }
    near(rz,total,1e-8);
    near(mx,total+p[2]*10-1,1e-8);
    near(my,-total-p[2]*15-2,1e-8);
    assert.ok(c.columnResponses.some(v=>v.horizontalDriftRatio>1e-8));
  }
});

test('whole-building static keeps inventory, partial coverage and missing beam evidence out of full scope',async()=>{
  const fixture=await reviewedBoundWallsFixture(),packet=coupledBuildingPacket(fixture);
  const inventory=await runWholeBuildingStatic(fixture.workspace);
  assert.equal(inventory.report.status,'inventory');
  assert.equal(inventory.report.cases.length,0);
  assert.ok(inventory.report.gaps.some(g=>g.code==='review-required'));
  assert.equal(inventory.files['balance.csv'].trim().split('\r\n').length,1);
  const partial=await runWholeBuildingStatic(fixture.workspace,packet);
  assert.equal(partial.report.status,'selected-static');
  assert.equal(partial.report.cases.length,2);
  assert.ok(partial.report.gaps.some(v=>v.code==='unrepresented-object'&&v.objectId));
  await assert.rejects(()=>runWholeBuildingStatic(fixture.workspace,{conditions:packet.conditions}),/Complete reviewed/);
  const full=await fourLevelBuilding(),next=coupledBuildingPacket(full);
  next.review.auditInput.expectedBeams.pop();
  delete next.review.expectedAuditSHA256;
  const fresh=await buildBuildingReview(full.workspace,{review:next.review});
  next.conditions.expectedAuditSHA256=next.review.expectedAuditSHA256=fresh.connectivity.auditSHA256;
  const omitted=await runWholeBuildingStatic(full.workspace,next);
  assert.equal(omitted.report.coverage.unrepresentedLiveObjects,0);
  assert.equal(omitted.report.status,'selected-static');
  assert.deepEqual(omitted.report.gaps.map(g=>g.code),['unreviewed-beam-span']);
});

test('whole-building packet round-trips order-sensitive cross-level source witnesses',async()=>{
  const {workspace:{project}}=await fourLevelBuilding(),projectSHA256=await hashJSON(project);
  const level=project.levels[0];
  const frame={id:'origin',levelId:level.id,elevationM:level.elevation,sourceSHA256:'a'.repeat(64),
    frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
  const line=(id,y)=>({id,source:'generic test line',startM:[0,y],endM:[4,y]});
  const pair={id:'pair',frameId:frame.id,sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,
    axis:'X',sideA:[line('edge1',0)],sideB:[line('edge2',0.2)]};
  const packet={crossLevel:{projectSHA256,unmappedWallFaces:{projectSHA256,frames:[frame],pairs:[pair]}}};
  const first=await runWholeBuildingStatic(project,packet);
  assert.equal(JSON.parse(first.files['review.json']).crossLevelTransfer.sourceWallMappingProposals.length,1);
  const reopened=await runWholeBuildingStatic(project,JSON.parse(first.files['packet.json']));
  assert.equal(reopened.reportSHA256,first.reportSHA256);
  assert.equal(reopened.files['review.json'],first.files['review.json']);
});

test('whole-building RC attachments bind simultaneous actions, explicit cages and actual DXF bytes',async()=>{
  const fixture=await fourLevelBuilding();
  await checkCageDelivery(fixture.workspace.project,coupledBuildingPacket(fixture));
});

// Public synthetic candidates: preserve exact source and calculation witness at direct API entry.
for(const [name,make,run,sourceKey] of [
 ['plates',boundPlateFixture,runBimBoundMultiSurfacePlates,'plateSources'],
 ['frame-footings',boundFrameFootingFixture,runBimBoundFrameFootings,'footingSources'],
 ['authored-walls',boundWallsFixture,runBimBoundMultiSurfaceWalls,'wallSources']
])test(`direct BIM bound ${name} snapshot isolates editor revisions and missing provenance`,async()=>{
 const original=await make(),saved=structuredClone(original),baseline=await run(original);
 near(baseline.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),11000,1e-8);
 assert.equal(baseline.inputSHA256,await hashJSON(saved));
 const edit=structuredClone(original),pending=run(edit);
 edit.project.revision++;
 edit.staticRequest.model.plates[0].model.elements[0].pressurePa+=1000;
 edit[sourceKey][0].source='Public synthetic revised source';
 const during=await pending;
 assert.deepEqual(during,baseline,'late editor changes must not enter a direct bound calculation or its receipt');
 await assert.rejects(()=>run(edit),/Stale/);
 await rebindPlateFixture(edit);
 const revised=await run(edit);
 near(revised.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),15000,1e-8);
 assert.equal(revised.inputSHA256,await hashJSON(edit));
 assert.notEqual(revised.inputSHA256,baseline.inputSHA256);
 assert.notEqual(revised.modelSHA256,baseline.modelSHA256);
 const missing=structuredClone(original);missing[sourceKey]=[];
 const blocked=run(missing);missing[sourceKey]=structuredClone(original[sourceKey]);
 await assert.rejects(()=>blocked,/source coverage/i);
 assert.deepEqual(original,saved);
 console.log('direct BIM snapshot',name,baseline.sourceRevision,revised.sourceRevision,baseline.result.footings.reduce((s,f)=>s+f.centerReaction[0],0),revised.result.footings.reduce((s,f)=>s+f.centerReaction[0],0));
});

// WP-010: independent signed 3D equilibrium must reach the single-case report.
for(const scale of [1,1.5])test(`prepared building single-case 3D report equilibrium at scale ${scale}`,async()=>{
 const {runBimBuildingCalculationReport:run}=await import('../../dist/core/structural/bim-building-calculation-report.js');
 const q=await boundWallsFixture(),m=q.staticRequest.model,a=q.project.bim.authoring;
 if(scale!==1){
  const ids=new Set([...m.frame.members,...m.plates].map(v=>v.objectId)),local=p=>{p[0]*=scale;p[1]*=scale;};
  for(const e of q.project.bim.elements.filter(e=>ids.has(e.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}}
  for(const n of a.nodes){n.x*=scale;n.y*=scale;}a.openings[0].offset*=scale;a.openings[0].width*=scale;
  m.footings=[];q.project.revision++;
 }
 const input=await preparedBuildingInput(q),saved=structuredClone(input);
 // Nonzero horizontal force and applied couple, at R0 = (10,20,6) m.
 const applied=input.frame.loadCases[0].nodalLoads.find(n=>n.nodeId==='R0');applied.forces[0]=100;applied.moments[2]=50;const expectedInput=structuredClone(input);
 const out=await run(input),r=out.report,w=r.independentGlobalWrench;
 assert.equal(r.status,'candidate-solved',JSON.stringify(r.gaps));assert.ok(w,'single-case report missing independent 3D audit');
 const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
 const z=scale===1?11000:19750;
 close(w.appliedForceN[0],100);close(w.appliedForceN[1],0);close(w.appliedForceN[2],-z);
 close(w.reactionForceN[0],-100);close(w.reactionForceN[1],0);close(w.reactionForceN[2],z);
 // Gravity produces no Mz; explicit horizontal force at y=20 and 50 Nm couple.
 close(w.appliedMomentNm[2],-1950);close(w.reactionMomentNm[2],1950);
 assert.ok(Math.max(w.relativeForceError,w.relativeMomentError)<=1e-8);
 assert.equal(out.reportSHA256,await hashJSON(r));assert.deepEqual(JSON.parse(out.files['calculation-report.json']).independentGlobalWrench,w);
 assert.equal(r.engineeringApproved,false);assert.equal(r.wholeBuildingVerified,false);
 const edit=structuredClone(input);edit.project.revision++;edit.frame.loadCases[0].nodalLoads.find(n=>n.nodeId==='R0').forces[0]=200;
 await assert.rejects(()=>run(edit),/Stale/);edit.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(edit.project));
 const revised=await run(edit);close(revised.report.independentGlobalWrench.appliedForceN[0],200);close(revised.report.independentGlobalWrench.appliedMomentNm[2],-3950);assert.notEqual(revised.reportSHA256,out.reportSHA256);
 const missing=structuredClone(edit);missing.plates[0].parameters.cellLoads=[];const blocked=await run(missing);assert.equal(blocked.report.status,'blocked');assert.equal(blocked.report.independentGlobalWrench,null);assert.equal(blocked.report.analysisResult,null);
 assert.deepEqual(input,expectedInput);assert.deepEqual(input.project,saved.project);
 console.log('single-case 3D audit',JSON.stringify({scale,mapped:r.coverage.mapped.length,force:w.appliedForceN,moment:w.appliedMomentNm,relativeForceError:w.relativeForceError,relativeMomentError:w.relativeMomentError,revisedForce:revised.report.independentGlobalWrench.appliedForceN,revisedMoment:revised.report.independentGlobalWrench.appliedMomentNm}));
});

// Public synthetic regression of a single explicit load-condition change on the current BIM.
test('whole-building static replays one changed floor load without contaminating the independent combination',async()=>{
 for(const [make,area,baseN,halfN,status] of [[fourLevelBuilding,4,16000,17000,'whole-static-candidate'],[reviewedBoundWallsFixture,3,11000,11750,'selected-static']]){
  const fixture=await make(),project=fixture.workspace.project,packet=coupledBuildingPacket(fixture),original=structuredClone({project,packet});
  const before=await runWholeBuildingStatic(project,packet);
  const revised=structuredClone(packet),plate=revised.conditions.cases.find(c=>c.id==='Q').plates[1];
  // Pa, applied to the explicitly meshed floor only. Area is independently known from the fixtures (2x2, with/without a 1 m² void).
  for(const e of plate.model.elements)e.pressurePa+=600;
  const after=await runWholeBuildingStatic(project,revised),deltaN=600*area/2;
  assert.equal(before.report.status,status);assert.equal(after.report.status,status);
  assert.equal(before.report.projectSHA256,after.report.projectSHA256);assert.equal(before.report.sourceRevision,after.report.sourceRevision);
  assert.notEqual(before.report.packetSHA256,after.report.packetSHA256);assert.notEqual(before.reportSHA256,after.reportSHA256);
  assert.notEqual(before.report.combinationResultSHA256,after.report.combinationResultSHA256);
  near(before.report.cases[0].reactionZN,baseN);near(before.report.cases[1].reactionZN,halfN);
  near(after.report.cases[0].reactionZN,baseN);near(after.report.cases[1].reactionZN,halfN+deltaN);
  for(const c of after.report.cases)assert.ok(Math.max(c.relativeVerticalError,c.relativeForceError,c.relativeMomentError)<=1e-8);
  const a=before.report.cases[0],b=after.report.cases[0];
  assert.deepEqual(b.columnResponses,a.columnResponses);assert.deepEqual(b.footingReactions,a.footingReactions);
  assert.deepEqual(b.storeyCuts,a.storeyCuts);
  if(area===4){
   const prev=new Map(before.report.cases[1].columnResponses.map(v=>[v.memberId,v]));
   for(const v of after.report.cases[1].columnResponses){
    const diff=v.shorteningM-prev.get(v.memberId).shorteningM,affected=Number(v.upperNodeId[1])<=2;
    if(affected)near(diff,deltaN/4*H/(E*A),1e-8);else assert.ok(Math.abs(diff)<1e-12);
   }
   for(const v of after.report.cases[1].footingReactions){const old=before.report.cases[1].footingReactions.find(f=>f.footingId===v.footingId);near(v.verticalN-old.verticalN,deltaN/4,1e-8);}
  }
  assert.equal(after.report.engineeringApproved,false);assert.equal(after.report.wholeBuildingVerified,false);
  assert.equal(after.report.memberReview.quantityRelease,false);
  assert.deepEqual({project,packet},original);
  const replay=await runWholeBuildingStatic(project,JSON.parse(after.files['packet.json']));assert.deepEqual(replay.files,after.files);
  const wrong=structuredClone(project);wrong.revision++;await assert.rejects(()=>runWholeBuildingStatic(wrong,revised),/Stale|变更/);
  console.log('Whole building single-floor load change',JSON.stringify({areaM2:area,caseDeltaPa:600,baseN,halfBeforeN:before.report.cases[1].reactionZN,halfAfterN:after.report.cases[1].reactionZN,deltaN,status,coverage:after.report.coverage,forceError:after.report.cases[1].relativeForceError,momentError:after.report.cases[1].relativeMomentError,packetBefore:before.report.packetSHA256,packetAfter:after.report.packetSHA256}));
 }
});

import {replayReviewedOpeningRevision} from '../../dist/core/structural/opening-reviewed-replay.js';

// Explicit re-review of wall conditions on each source revision, never rebinding an old packet.
for(const scale of [1,1.5])test('reviewed opening revision remeshes current walls and replays all combinations, scale '+scale,async()=>{
 const q=await boundWallsFixture(),m=q.staticRequest.model,b=q.project.buildings[0],a=q.project.bim.authoring;
 const local=p=>{p[0]*=scale;p[1]*=scale;};
 for(const n of m.frame.nodes){n.position[0]=b.x+(n.position[0]-b.x)*scale;n.position[1]=b.y+(n.position[1]-b.y)*scale;}
 for(const p of m.plates)for(const n of p.model.nodes){n.xM=b.x+(n.xM-b.x)*scale;n.yM=b.y+(n.yM-b.y)*scale;}
 for(const f of m.footings){f.centerM[0]=b.x+(f.centerM[0]-b.x)*scale;f.centerM[1]=b.y+(f.centerM[1]-b.y)*scale;f.lengthM*=scale;f.widthM*=scale;}
 const ids=new Set([...m.frame.members,...m.plates,...m.footings].map(v=>v.objectId));
 for(const e of q.project.bim.elements.filter(v=>ids.has(v.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}else if(g.kind==='box'){g.x*=scale;g.y*=scale;g.width*=scale;g.depth*=scale;}}
 for(const n of a.nodes){n.x*=scale;n.y*=scale;}a.openings[0].offset*=scale;a.openings[0].width*=scale;
 for(const w of m.walls)w.model.lengthM*=scale;
 q.project=normalizeBuildingProject(q.project);await rebindPlateFixture(q);
 const revised=structuredClone(q);revised.project.revision++;revised.project.bim.authoring.openings[0].width=.5*scale;revised.project=normalizeBuildingProject(revised.project);await rebindPlateFixture(revised);
 const side=async raw=>{const f=await reviewedBoundWallsFixture(raw);return {project:f.workspace.project,expectedProjectSHA256:f.review.auditInput.expectedProjectSHA256,packet:coupledBuildingPacket(f)};};
 const before=await side(q),after=await side(revised),input={before,after,wallOpeningSources:[{objectId:'WALL0',openingSources:[{objectId:'AW-OPEN',source:src}]}]},saved=structuredClone(input);
 const result=await replayReviewedOpeningRevision(input);
 assert.deepEqual(input,saved);assert.equal(result.result.prepared.length,2);
 for(const w of result.result.prepared)near(w.areaM2,5.5*scale);
 for(const [i,n] of [4000+7000*scale**2,4000+7750*scale**2].entries()){
  near(result.before.report.cases[i].reactionZN,n,1e-8);near(result.after.report.cases[i].reactionZN,n,1e-8);
  assert.notEqual(result.before.report.cases[i].modelSHA256,result.after.report.cases[i].modelSHA256);
  const c=result.after.report.cases[i];assert.ok(Math.max(c.relativeVerticalError,c.relativeForceError,c.relativeMomentError)<1e-8);
 }
 const delta=JSON.parse(result.files['opening-member-action-delta.json']);
 assert.equal(await hashJSON(delta),result.result.memberActionDeltaSHA256);
 assert.equal(delta.beforeReportSHA256,result.before.reportSHA256);assert.equal(delta.afterReportSHA256,result.after.reportSHA256);
 assert.equal(delta.beforeProjectSHA256,before.expectedProjectSHA256);assert.equal(delta.afterProjectSHA256,after.expectedProjectSHA256);
 const old=JSON.parse(result.before.files['review.json']).coupled.combinations.results,next=JSON.parse(result.after.files['review.json']).coupled.combinations.results;
 let changed=0,maxForce=0,maxMoment=0;
 for(const c of delta.cases){
  assert.equal(c.comparableCase,true);assert.equal(c.members.length,16);
  for(const row of c.members){
   const a=old.find(v=>v.id===c.id).result.frameMembers.find(v=>v.objectId===row.objectId),b=next.find(v=>v.id===c.id).result.frameMembers.find(v=>v.objectId===row.objectId);
   assert.ok(row.beforeLevelId);assert.equal(row.beforeLevelId,row.afterLevelId);
   assert.equal(row.reason,null);assert.deepEqual(row.before,a.localEndForces);assert.deepEqual(row.after,b.localEndForces);
   assert.deepEqual(row.delta,b.localEndForces.map((v,i)=>v-a.localEndForces[i]));
   for(const [i,v] of row.delta.entries())if(i%6<3)maxForce=Math.max(maxForce,Math.abs(v));else maxMoment=Math.max(maxMoment,Math.abs(v));
   if(row.delta.some(v=>Math.abs(v)>1e-6))changed++;
  }
 }
 assert.ok(changed>0);assert.equal(delta.priorCoupledResultsReusable,false);
 const changedCase=structuredClone(input);changedCase.after.packet.conditions.combinations[1].factors[0].factor=.25;changedCase.after.packet.conditions.combinations[1].factors[1].factor=.75;
 const changedReplay=await replayReviewedOpeningRevision(changedCase),different=JSON.parse(changedReplay.files['opening-member-action-delta.json']);
 assert.ok(different.cases.find(c=>c.id==='Base').members.every(m=>m.reason===null));
 assert.ok(different.cases.find(c=>c.id==='Half').members.every(m=>m.delta===null&&m.reason==='combination-not-comparable'));
 assert.equal((await replayReviewedOpeningRevision(saved)).files['opening-member-action-delta.json'],result.files['opening-member-action-delta.json']);
 console.log('Opening member action delta',JSON.stringify({scale,compared:delta.cases.reduce((n,c)=>n+c.members.length,0),changed,maxForce,maxMoment}));
 assert.equal(result.result.quantityRelease,false);assert.equal(result.result.wholeBuildingVerified,false);
 assert.notEqual(result.before.reportSHA256,result.after.reportSHA256);
 assert.deepEqual((await runWholeBuildingStatic(after.project,JSON.parse(result.after.files['packet.json']))).files,result.after.files);
 await assert.rejects(()=>replayReviewedOpeningRevision({...input,after:{...after,packet:before.packet}}),/Current explicit/);
 await assert.rejects(()=>replayReviewedOpeningRevision({...input,wallOpeningSources:[]}),/coverage/);
 const off=structuredClone(input);off.after.project.bim.authoring.openings[0].width+=.01;await assert.rejects(()=>replayReviewedOpeningRevision(off),/Stale/);
 console.log('Opening reviewed replay',JSON.stringify({scale,areas:result.result.prepared.map(v=>v.areaM2),reactions:result.after.report.cases.map(c=>c.reactionZN),coverage:result.after.report.coverage,status:result.after.report.status,force:result.after.report.cases.map(c=>c.relativeForceError),moment:result.after.report.cases.map(c=>c.relativeMomentError)}));
});

import {runOpeningRevisionRcReview,runOpeningRevisionHoopReview,runOpeningRevisionCageReview} from '../../dist/core/structural/opening-rc-review.js';

// Current RC section trials after actual remeshing, not automatic design adoption.
for(const scale of [1,1.5])test('reviewed opening revision current RC trials, scale '+scale,async()=>{
 const q=await boundWallsFixture(),m=q.staticRequest.model,b=q.project.buildings[0],a=q.project.bim.authoring;
 const local=p=>{p[0]*=scale;p[1]*=scale;};
 for(const n of m.frame.nodes){n.position[0]=b.x+(n.position[0]-b.x)*scale;n.position[1]=b.y+(n.position[1]-b.y)*scale;}
 for(const p of m.plates)for(const n of p.model.nodes){n.xM=b.x+(n.xM-b.x)*scale;n.yM=b.y+(n.yM-b.y)*scale;}
 for(const f of m.footings){f.centerM[0]=b.x+(f.centerM[0]-b.x)*scale;f.centerM[1]=b.y+(f.centerM[1]-b.y)*scale;f.lengthM*=scale;f.widthM*=scale;}
 const ids=new Set([...m.frame.members,...m.plates,...m.footings].map(v=>v.objectId));
 for(const e of q.project.bim.elements.filter(v=>ids.has(v.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}else if(g.kind==='box'){g.x*=scale;g.y*=scale;g.width*=scale;g.depth*=scale;}}
 for(const n of a.nodes){n.x*=scale;n.y*=scale;}a.openings[0].offset*=scale;a.openings[0].width*=scale;
 for(const w of m.walls)w.model.lengthM*=scale;
 // Explicit consistent gross section moments; do not infer concrete or steel.
 for(const s of m.frame.sections){s.Iy=.4*.25**3/12;s.Iz=.25*.4**3/12;}
 q.project=normalizeBuildingProject(q.project);await rebindPlateFixture(q);
 const revised=structuredClone(q);revised.project.revision++;revised.project.bim.authoring.openings[0].width=.5*scale;revised.project=normalizeBuildingProject(revised.project);await rebindPlateFixture(revised);
 const side=async raw=>{const f=await reviewedBoundWallsFixture(raw);return {project:f.workspace.project,expectedProjectSHA256:f.review.auditInput.expectedProjectSHA256,packet:coupledBuildingPacket(f),frame:f.frame};};
 const {frame:oldFrame,...before}=await side(q),{frame,...after}=await side(revised);
 const input={before,after,wallOpeningSources:[{objectId:'WALL0',openingSources:[{objectId:'AW-OPEN',source:src}]}]};
 const replay=await replayReviewedOpeningRevision(input);
 const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:src}))};
 const members=frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
 const rcReview={expectedCombinationResultSHA256:replay.after.report.combinationResultSHA256,members};
 const saved=structuredClone({replay,rcReview,project:after.project});
 const out=await runOpeningRevisionRcReview(after.project,replay,rcReview);
 const r=JSON.parse(out.files['review.json']),book=r.calculationBook.rcBook;
 assert.equal(out.receiptSHA256,await hashJSON(out.receipt));assert.equal(out.receipt.rcBookSHA256,book.rcBookSHA256);
 assert.equal(book.replay.members.length,16);assert.equal(book.replay.unproven.length,0);
 assert.equal(out.receipt.combinationResultSHA256,replay.after.report.combinationResultSHA256);
 let count=0,maxResidual=0;
 for(const member of book.replay.members)for(const action of member.actions){
  const solved=r.coupled.combinations.results.find(c=>c.id===action.caseId).result.frameMembers.find(v=>v.id===member.memberId).localEndForces;
  const expected=action.station==='end-i'?[-solved[0],solved[1],solved[2],-solved[3],-solved[4],-solved[5]]:[solved[6],-solved[7],-solved[8],solved[9],solved[10],solved[11]];
  for(const [i,k] of ['N','Vy','Vz','T','My','Mz'].entries())assert.equal(action.frameActionsSI[k],expected[i]);
  assert.ok(action.sectionalCheck.witness);maxResidual=Math.max(maxResidual,action.sectionalCheck.maxScaledResidual);count++;
 }
 assert.equal(count,64);assert.ok(maxResidual<=1e-8);
 assert.equal(out.receipt.engineeringApproved,false);assert.equal(out.receipt.quantityRelease,false);
 assert.equal(book.coverage.filter(v=>v.status==='discrete-equilibrium-witnesses').length,16);
 assert.ok(out.files['rc-actions.csv']);assert.ok(out.files['rc-coverage.csv']);
 assert.deepEqual({replay,rcReview,project:after.project},saved);
 await assert.rejects(()=>runOpeningRevisionRcReview(before.project,replay,rcReview),/Stale|变更|match/);
 await assert.rejects(()=>runOpeningRevisionRcReview(after.project,replay,{...rcReview,expectedCombinationResultSHA256:replay.before.report.combinationResultSHA256}),/Stale opening RC/);
 const bad=structuredClone(replay);bad.result.afterReportSHA256='0'.repeat(64);await assert.rejects(()=>runOpeningRevisionRcReview(after.project,bad,rcReview),/receipt/);
 const partial=await runOpeningRevisionRcReview(after.project,replay,{...rcReview,members:members.slice(0,1)});
 const partialBook=JSON.parse(partial.files['review.json']).calculationBook.rcBook;
 assert.equal(partialBook.coverage.filter(v=>v.status==='missing-section-mapping').length,15);
 assert.equal(partial.receipt.quantityRelease,false);

 // Explicit nominal hoops based on the current RC trials. No transferred approvals.
 const hoopMembers=book.replay.members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,
  geometry:{diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:24,geometrySource:src,densitySource:src},
  steel:{yieldMPa:400,effectiveStressMPa:300,source:src},truss:{leverArmXmm:150,leverArmYmm:280,cotTheta:1,source:src},
  stations:{endCoverUm:20000,minimumClearGapUm:10000,firstCenterUm:30000,lastCenterUm:Math.round(m.lengthM*1e6)-30000,source:src},
  candidates:[{id:'P100',maximumPitchUm:100000,source:src},{id:'P200',maximumPitchUm:200000,source:src}]}));
 const hoopReview={expectedRcReceiptSHA256:out.receiptSHA256,expectedReplaySHA256:book.replaySHA256,members:hoopMembers};
 const hoopSaved=structuredClone(hoopReview),hoop=await runOpeningRevisionHoopReview(after.project,replay,rcReview,hoopReview);
 const hbook=JSON.parse(hoop.files['review.json']).calculationBook.rcBook,h=hbook.hoopCandidate;
 assert.equal(hoop.receiptSHA256,await hashJSON(hoop.receipt));assert.equal(hoop.receipt.openingRcReceiptSHA256,out.receiptSHA256);
 assert.equal(hoop.receipt.hoopResultSHA256,await hashJSON(h));assert.equal(hbook.replaySHA256,book.replaySHA256);
 assert.equal(hoop.receipt.quantityRelease,false);assert.equal(hoop.receipt.engineeringApproved,false);
 assert.equal(h.members.length,16);assert.ok(hoop.files['hoop-candidates.csv']);assert.ok(hoop.files['hoop-coverage.csv']);
 // Independent rounded-rectangle centerline and circular steel area; station count
 // from the explicit maximum pitch on the known synthetic member lengths.
 const ringLengthMm=2*(352+202-4*16)+2*Math.PI*16,ringMassKg=Math.PI*4**2*ringLengthMm*7850/1e9;
 let totalRings=0,totalMassKg=0;
 for(const m of h.members){
  const trial=book.replay.members.find(v=>v.memberId===m.memberId),lengthUm=Math.round(trial.lengthM*1e6);
  assert.equal(m.status,'conditional-nominal-candidate');assert.equal(m.screened.selectedCandidateId,'P200');
  assert.equal(m.rings.length,Math.ceil((lengthUm-60000)/200000)+1);
  assert.equal(m.rings[0].stationUm,30000);assert.equal(m.rings.at(-1).stationUm,lengthUm-30000);
  near(m.ring.centerlineLengthMm,ringLengthMm,1e-8);near(m.totalNominalMassKg,m.rings.length*ringMassKg,1e-8);
  totalRings+=m.rings.length;totalMassKg+=m.totalNominalMassKg;
 }
 near(totalMassKg,totalRings*ringMassKg,1e-8);
 assert.equal(hoop.files['hoop-candidates.csv'].trimEnd().split('\r\n').length,totalRings+1);
 const wrongReceipt={...hoopReview,expectedRcReceiptSHA256:'0'.repeat(64)};
 await assert.rejects(()=>runOpeningRevisionHoopReview(after.project,replay,rcReview,wrongReceipt),/Stale opening RC/);
 const wrongSection=structuredClone(hoopReview);wrongSection.members[0].sectionSHA256='0'.repeat(64);
 await assert.rejects(()=>runOpeningRevisionHoopReview(after.project,replay,rcReview,wrongSection),/Stale hoop host/);
 const partialHoop=await runOpeningRevisionHoopReview(after.project,replay,{...rcReview,members:members.slice(0,1)},
  {...hoopReview,expectedRcReceiptSHA256:partial.receiptSHA256,expectedReplaySHA256:partialBook.replaySHA256,members:hoopMembers.filter(m=>m.memberId===members[0].memberId),coverageMode:'selected-members-only'});
 const partialH=JSON.parse(partialHoop.files['review.json']).calculationBook.rcBook;
 assert.equal(partialH.hoopCandidate.omittedMemberIds.length,15);assert.equal(partialH.hoopCoverage.filter(v=>v.status==='missing-section-mapping').length,15);
 assert.equal(partialHoop.receipt.quantityRelease,false);
 assert.deepEqual(hoopReview,hoopSaved);assert.deepEqual({replay,rcReview,project:after.project},saved);
 assert.deepEqual((await runWholeBuildingStatic(after.project,JSON.parse(hoop.files['packet.json']))).files,hoop.current.files);
 console.log('Opening current hoop review',JSON.stringify({scale,totalRings,totalMassKg,ringLengthMm,ringMassKg,omitted:15,receiptSHA256:hoop.receiptSHA256}));
 // Select one explicitly assigned member. Nominal geometry and DXF are received
 // by the existing whole-building package; unassigned members remain missing.
 const selected=book.replay.members[0];
 const assignment={memberId:selected.memberId,objectId:selected.objectId,sectionSHA256:selected.sectionSHA256,
  bars:section.patches.map(p=>({id:p.id,xMm:p.xMm,yMm:p.yMm,diameterMm:24/Math.sqrt(Math.PI)})),
  geometry:{sideCoverMm:20,startCoverMm:20,endCoverMm:20,minimumGapMm:10,densityKgM3:7850,sides:24,geometrySource:src,densitySource:src,clearanceSource:src},minimumLinkGapMm:0};
 const cageReview={expectedHoopReceiptSHA256:hoop.receiptSHA256,assignments:[assignment]},cageSaved=structuredClone(cageReview);
 const cage=await runOpeningRevisionCageReview(after.project,replay,rcReview,hoopReview,cageReview);
 const summary=cage.current.report.memberReview.cages,row=summary.coverage.find(v=>v.memberId===selected.memberId);
 assert.equal(cage.receiptSHA256,await hashJSON(cage.receipt));assert.equal(cage.receipt.openingHoopReceiptSHA256,hoop.receiptSHA256);
 assert.equal(cage.receipt.cageManifestSHA256,summary.manifestSHA256);assert.equal(cage.receipt.quantityRelease,false);
 assert.equal(row.status,'nominal-cage-reference',JSON.stringify(row));assert.equal(summary.received,1);assert.equal(summary.unreceived,15);
 assert.equal(summary.referenceDXF,2);assert.equal(row.barCount,4);
 const reference=h.members.find(v=>v.memberId===selected.memberId);
 assert.equal(row.hoopCount,reference.rings.length);
 const expectedBarMass=4*144*(selected.lengthM*1000-40)*7850/1e9;
 near(row.nominalMassKg,expectedBarMass+reference.totalNominalMassKg,1e-8);
 const geo=JSON.parse(cage.files['cages/'+row.fileNames.find(n=>n.endsWith('/geometry.json'))]);
 near(geo.longitudinal.totalMassKg,expectedBarMass,1e-8);assert.deepEqual(geo.transverse.layout.stationsUm,reference.rings.map(v=>v.stationUm));
 for(const name of ['section.dxf','elevation.dxf'])assert.ok(cage.files['cages/'+row.fileNames.find(n=>n.endsWith('/'+name))].includes('BINDING SHA256 '+row.bindingSHA256));
 assert.ok(summary.coverage.filter(v=>v.memberId!==selected.memberId).every(v=>v.nominalMassKg===null));
 await assert.rejects(()=>runOpeningRevisionCageReview(after.project,replay,rcReview,hoopReview,{...cageReview,expectedHoopReceiptSHA256:'0'.repeat(64)}),/Stale opening hoop receipt/);
 await assert.rejects(()=>runOpeningRevisionCageReview(after.project,replay,rcReview,{...hoopReview,coverageMode:'selected-members-only'},cageReview),/complete reviewed hoop/);
 assert.deepEqual(cageReview,cageSaved);assert.deepEqual({replay,rcReview,project:after.project},saved);
 assert.deepEqual((await runWholeBuildingStatic(after.project,JSON.parse(cage.files['packet.json']))).files,cage.current.files);
 console.log('Opening current cage reference',JSON.stringify({scale,selected:selected.memberId,received:summary.received,unreceived:summary.unreceived,bars:row.barCount,rings:row.hoopCount,massKg:row.nominalMassKg,receiptSHA256:cage.receiptSHA256}));


 console.log('Opening current RC review',JSON.stringify({scale,members:book.replay.members.length,stations:count,maxResidual,missingPartial:15,coverage:out.current.report.coverage}));
});

for(const scale of [1,1.5])test('reviewed opening revision adds and removes authored openings, scale '+scale,async()=>{
 const q=await boundWallsFixture(),m=q.staticRequest.model,b=q.project.buildings[0],a=q.project.bim.authoring;
 const local=p=>{p[0]*=scale;p[1]*=scale;};
 for(const n of m.frame.nodes){n.position[0]=b.x+(n.position[0]-b.x)*scale;n.position[1]=b.y+(n.position[1]-b.y)*scale;}
 for(const p of m.plates)for(const n of p.model.nodes){n.xM=b.x+(n.xM-b.x)*scale;n.yM=b.y+(n.yM-b.y)*scale;}
 for(const f of m.footings){f.centerM[0]=b.x+(f.centerM[0]-b.x)*scale;f.centerM[1]=b.y+(f.centerM[1]-b.y)*scale;f.lengthM*=scale;f.widthM*=scale;}
 const ids=new Set([...m.frame.members,...m.plates,...m.footings].map(v=>v.objectId));
 for(const e of q.project.bim.elements.filter(v=>ids.has(v.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}else if(g.kind==='box'){g.x*=scale;g.y*=scale;g.width*=scale;g.depth*=scale;}}
 for(const n of a.nodes){n.x*=scale;n.y*=scale;}a.openings[0].offset*=scale;a.openings[0].width*=scale;
 for(const w of m.walls)w.model.lengthM*=scale;
 // Explicit section properties matching the RC trial; not inferred from BIM.
 for(const s of m.frame.sections){s.Iy=.4*.25**3/12;s.Iz=.25*.4**3/12;}
 q.project=normalizeBuildingProject(q.project);await rebindPlateFixture(q);
 const side=async raw=>{const f=await reviewedBoundWallsFixture(raw);return {project:f.workspace.project,expectedProjectSHA256:f.review.auditInput.expectedProjectSHA256,packet:coupledBuildingPacket(f)};};
 const closed=structuredClone(q);closed.project.revision++;closed.project.bim.authoring.openings=[];
 closed.project=normalizeBuildingProject(closed.project);await rebindPlateFixture(closed);
 const reopened=structuredClone(q);reopened.project.revision+=2;
 reopened.project=normalizeBuildingProject(reopened.project);await rebindPlateFixture(reopened);
 const before=await side(q),after=await side(closed),next=await side(reopened);
 const remove={before,after,wallOpeningSources:[{objectId:'WALL0',openingSources:[]}]},saved=structuredClone(remove);
 const r=await replayReviewedOpeningRevision(remove);assert.deepEqual(remove,saved);
 assert.equal(JSON.parse(r.files['opening-revision-impact.json']).openingChanges[0].change,'removed');
 assert.equal(r.result.prepared.length,2);for(const w of r.result.prepared)near(w.areaM2,6*scale);
 const closedSide={...after,packet:JSON.parse(r.after.files['packet.json'])};
 // Force current opening remesh from an explicitly provided closed-wall grid.
 for(const c of next.packet.conditions.cases)c.walls.find(w=>w.objectId==='WALL0').model=structuredClone(closedSide.packet.conditions.cases.find(v=>v.id===c.id).walls.find(w=>w.objectId==='WALL0').model);
 const add={before:closedSide,after:next,wallOpeningSources:[{objectId:'WALL0',openingSources:[{objectId:'AW-OPEN',source:src}]}]},savedAdd=structuredClone(add);
 const reopenedReplay=await replayReviewedOpeningRevision(add);assert.deepEqual(add,savedAdd);
 assert.equal(JSON.parse(reopenedReplay.files['opening-revision-impact.json']).openingChanges[0].change,'added');
 assert.equal(reopenedReplay.result.prepared.length,2);for(const w of reopenedReplay.result.prepared)near(w.areaM2,5*scale);
 for(const out of [r,reopenedReplay]){
  assert.equal(out.result.priorCoupledResultsReusable,false);assert.equal(out.result.engineeringApproved,false);assert.equal(out.result.wholeBuildingVerified,false);
  assert.notEqual(out.before.reportSHA256,out.after.reportSHA256);
  const actions=JSON.parse(out.files['opening-member-action-delta.json']);assert.ok(actions.cases.some(c=>c.members.some(m=>m.delta?.some(v=>Math.abs(v)>1e-6))));
  for(const [i,n] of [4000+7000*scale**2,4000+7750*scale**2].entries())for(const x of [out.before,out.after]){
   const c=x.report.cases[i];near(c.reactionZN,n,1e-8);assert.ok(Math.max(c.relativeVerticalError,c.relativeForceError,c.relativeMomentError)<1e-8);
  }
 }
 // Review all mapped frame members on each actual revised solve. Do not carry old RC results forward.
 const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:src}))};
 const reviews=[];
 for(const [project,replay] of [[after.project,r],[next.project,reopenedReplay]]){
  const current=JSON.parse(replay.after.files['review.json']).coupled;
  const frame=current.combinations.results[0].request.model.frame;
  const members=frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
  const rcReview={expectedCombinationResultSHA256:replay.after.report.combinationResultSHA256,members};
  const original=structuredClone({project,replay,rcReview});
  const rc=await runOpeningRevisionRcReview(project,replay,rcReview);
  const reviewed=JSON.parse(rc.files['review.json']),book=reviewed.calculationBook.rcBook;
  assert.equal(rc.receipt.openingReplaySHA256,replay.resultSHA256);assert.equal(rc.receipt.combinationResultSHA256,replay.after.report.combinationResultSHA256);
  assert.equal(book.replay.members.length,members.length);assert.equal(book.replay.unproven.length,0);
  let stations=0,maxResidual=0;
  for(const member of book.replay.members)for(const action of member.actions){
   const solved=current.combinations.results.find(c=>c.id===action.caseId).result.frameMembers.find(v=>v.id===member.memberId).localEndForces;
   const expected=action.station==='end-i'?[-solved[0],solved[1],solved[2],-solved[3],-solved[4],-solved[5]]:[solved[6],-solved[7],-solved[8],solved[9],solved[10],solved[11]];
   for(const [i,k] of ['N','Vy','Vz','T','My','Mz'].entries())assert.equal(action.frameActionsSI[k],expected[i]);
   assert.ok(action.sectionalCheck.witness);maxResidual=Math.max(maxResidual,action.sectionalCheck.maxScaledResidual);stations++;
  }
  assert.equal(stations,members.length*current.combinations.results.length*2);assert.ok(maxResidual<=1e-8);
  assert.equal(rc.receipt.engineeringApproved,false);assert.equal(rc.receipt.quantityRelease,false);
  assert.ok(rc.files['rc-actions.csv']);assert.ok(rc.files['rc-coverage.csv']);assert.deepEqual({project,replay,rcReview},original);
  reviews.push({rc,rcReview});
  console.log('Opening add/remove RC',JSON.stringify({scale,revision:rc.receipt.sourceRevision,members:members.length,stations,maxResidual,coverage:rc.current.report.coverage}));
 }
 await assert.rejects(()=>runOpeningRevisionRcReview(next.project,reopenedReplay,reviews[0].rcReview),/Stale opening RC/);
 // A current static result is not enough to authenticate a mismatched change receipt.
 const mismatched=structuredClone(reopenedReplay);mismatched.result.beforeReportSHA256=r.result.beforeReportSHA256;mismatched.resultSHA256=await hashJSON(mismatched.result);mismatched.files['opening-reviewed-replay.json']=canonicalJSON(mismatched.result)+'\n';
 await assert.rejects(()=>runOpeningRevisionRcReview(next.project,mismatched,reviews[1].rcReview),/opening replay (receipt|provenance)/i);
 const badImpact=structuredClone(reopenedReplay);badImpact.result.impactSHA256='0'.repeat(64);badImpact.resultSHA256=await hashJSON(badImpact.result);badImpact.files['opening-reviewed-replay.json']=canonicalJSON(badImpact.result)+'\n';
 await assert.rejects(()=>runOpeningRevisionRcReview(next.project,badImpact,reviews[1].rcReview),/opening replay (receipt|provenance)/i);
 const badDelta=structuredClone(reopenedReplay),d=JSON.parse(badDelta.files['opening-member-action-delta.json']);d.afterRevision++;badDelta.files['opening-member-action-delta.json']=JSON.stringify(d);
 await assert.rejects(()=>runOpeningRevisionRcReview(next.project,badDelta,reviews[1].rcReview),/opening replay (receipt|provenance)/i);
 await assert.rejects(()=>replayReviewedOpeningRevision({...remove,wallOpeningSources:[{objectId:'WALL0',openingSources:[{objectId:'AW-OPEN',source:src}]}]}),/opening source/);
 await assert.rejects(()=>replayReviewedOpeningRevision({...add,wallOpeningSources:[{objectId:'WALL0',openingSources:[]}]}),/opening source/);
 const stale=structuredClone(add);stale.after.expectedProjectSHA256=before.expectedProjectSHA256;await assert.rejects(()=>replayReviewedOpeningRevision(stale),/Current explicit/);
 const missing=structuredClone(remove);missing.before.packet.conditions.cases[0].walls=missing.before.packet.conditions.cases[0].walls.filter(w=>w.objectId!=='WALL0');await assert.rejects(()=>replayReviewedOpeningRevision(missing),/coverage/);
 console.log('Authored opening add/remove',JSON.stringify({scale,closedArea:r.result.prepared.map(w=>w.areaM2),reopenedArea:reopenedReplay.result.prepared.map(w=>w.areaM2),coverage:reopenedReplay.after.report.coverage,cases:[r,reopenedReplay].flatMap(o=>[o.before,o.after].flatMap(v=>v.report.cases.map(c=>({reaction:c.reactionZN,force:c.relativeForceError,moment:c.relativeMomentError,vertical:c.relativeVerticalError}))))}));
});

for(const scale of [1,1.5])test('reviewed opening action receiving, scale '+scale,async()=>{
 const q=await boundWallsFixture(),m=q.staticRequest.model,b=q.project.buildings[0],a=q.project.bim.authoring;
 const local=p=>{p[0]*=scale;p[1]*=scale;};
 for(const n of m.frame.nodes){n.position[0]=b.x+(n.position[0]-b.x)*scale;n.position[1]=b.y+(n.position[1]-b.y)*scale;}
 for(const p of m.plates)for(const n of p.model.nodes){n.xM=b.x+(n.xM-b.x)*scale;n.yM=b.y+(n.yM-b.y)*scale;}
 for(const f of m.footings){f.centerM[0]=b.x+(f.centerM[0]-b.x)*scale;f.centerM[1]=b.y+(f.centerM[1]-b.y)*scale;f.lengthM*=scale;f.widthM*=scale;}
 const ids=new Set([...m.frame.members,...m.plates,...m.footings].map(v=>v.objectId));
 for(const e of q.project.bim.elements.filter(v=>ids.has(v.id))){const g=e.geometry;if(g.kind==='segment'){local(g.start);local(g.end);}else if(g.kind==='extrusion'){g.profile.forEach(local);g.holes.forEach(h=>h.forEach(local));}else if(g.kind==='box'){g.x*=scale;g.y*=scale;g.width*=scale;g.depth*=scale;}}
 for(const n of a.nodes){n.x*=scale;n.y*=scale;}a.openings[0].offset*=scale;a.openings[0].width*=scale;
 for(const w of m.walls)w.model.lengthM*=scale;
 // Explicit consistent gross section moments; do not infer concrete or steel.
 for(const s of m.frame.sections){s.Iy=.4*.25**3/12;s.Iz=.25*.4**3/12;}
 q.project=normalizeBuildingProject(q.project);await rebindPlateFixture(q);
 const revised=structuredClone(q);revised.project.revision++;revised.project.bim.authoring.openings[0].width=.5*scale;revised.project=normalizeBuildingProject(revised.project);await rebindPlateFixture(revised);
 const side=async raw=>{const f=await reviewedBoundWallsFixture(raw);return {project:f.workspace.project,expectedProjectSHA256:f.review.auditInput.expectedProjectSHA256,packet:coupledBuildingPacket(f),frame:f.frame};};
 const {frame:oldFrame,...before}=await side(q),{frame,...after}=await side(revised);
 const input={before,after,wallOpeningSources:[{objectId:'WALL0',openingSources:[{objectId:'AW-OPEN',source:src}]}]};
 const replay=await replayReviewedOpeningRevision(input);
 const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:src}))};
 const members=frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
 const rcReview={expectedCombinationResultSHA256:replay.after.report.combinationResultSHA256,members:members.slice(0,1)};
 const valid=await runOpeningRevisionRcReview(after.project,replay,rcReview);
 assert.equal(valid.receipt.sourceRevision,after.project.revision);
 assert.equal(valid.receipt.quantityRelease,false);
 const d=JSON.parse(replay.files['opening-member-action-delta.json']);
 const m0=d.cases[0].members.find(v=>v.delta!==null);
 const oldForce=m0.delta[0];
 assert.equal(oldForce,m0.after[0]-m0.before[0]);
 m0.delta[0]+=123;
 const bad=structuredClone(replay);
 bad.files['opening-member-action-delta.json']=canonicalJSON(d)+'\n';
 bad.result.memberActionDeltaSHA256=await hashJSON(d);
 bad.resultSHA256=await hashJSON(bad.result);
 bad.files['opening-reviewed-replay.json']=canonicalJSON(bad.result)+'\n';
 await assert.rejects(()=>runOpeningRevisionRcReview(after.project,bad,rcReview),/opening action delta/i);
 for(const side of ['before','after']){
  const altered=structuredClone(replay),review=JSON.parse(altered[side].files['review.json']);
  review.coupled.combinations.results[0].result.frameMembers[0].localEndForces[0]+=123;
  altered[side].files['review.json']=canonicalJSON(review)+'\n';
  await assert.rejects(()=>runOpeningRevisionRcReview(after.project,altered,rcReview),/opening review body/i);
 }
 assert.equal(replay.resultSHA256,await hashJSON(replay.result));
 console.log('Opening action receiving',JSON.stringify({scale,cases:d.cases.length,members:d.cases.map(c=>c.members.length),originalDeltaN:oldForce,changedDeltaN:m0.delta[0],coverage:valid.current.report.coverage,maxBalance:Math.max(...replay.after.report.cases.flatMap(c=>[c.relativeVerticalError,c.relativeForceError,c.relativeMomentError]))}));
});


test('BIM building preparation locates missing frame conditions by object and replays corrected revisions',async()=>{
 const {runPreparedBimBuilding,preparedBimBuildingGapCSV}=await import('../../dist/core/structural/bim-building-model-input.js');
 const input=await preparedBuildingInput(await boundWallsFixture()),original=structuredClone(input);
 const before=await runPreparedBimBuilding(input);assert.equal(before.status,'candidate-solved');
 const next=structuredClone(input);next.project.revision++;next.project.bim.authoring.openings[0].width=.5;next.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(next.project));
 const bad=structuredClone(next),assignments=bad.frame.memberAssignments,first=assignments[0],second=assignments[1],node=bad.frame.nodeConditions.find(n=>n.id===first.from);
 first.materialId='MISSING-MATERIAL';second.sectionId='MISSING-SECTION';node.supportSource='';
 const missing=await runPreparedBimBuilding(bad);assert.equal(missing.status,'blocked');assert.equal(missing.result,null);
 const required=[['frame-member-condition',first.objectId,'material'],['frame-member-condition',second.objectId,'section'],...assignments.filter(a=>a.from===node.id||a.to===node.id).map(a=>['frame-node-condition',a.objectId,node.id])];
 for(const [category,objectId,token] of required)assert.ok(missing.gaps.some(g=>g.category===category&&g.objectId===objectId&&g.message.includes(token)),JSON.stringify({required,gaps:missing.gaps}));
 assert.ok(missing.prepared.some(v=>v.category==='wall'));assert.ok(preparedBimBuildingGapCSV(missing).includes(first.objectId));
 const density=structuredClone(next);delete density.frame.materials[0].density;const densityBlocked=await runPreparedBimBuilding(density);assert.equal(densityBlocked.result,null);const densityIds=density.frame.memberAssignments.filter(a=>a.materialId===density.frame.materials[0].id).map(a=>a.objectId);for(const objectId of densityIds)assert.ok(densityBlocked.gaps.some(g=>g.category==='frame-member-condition'&&g.objectId===objectId&&g.message.includes('density')));
 const stale=structuredClone(next);stale.expectedProjectSHA256=input.expectedProjectSHA256;await assert.rejects(()=>runPreparedBimBuilding(stale),/Stale/);
 const repaired=await runPreparedBimBuilding(next);assert.equal(repaired.status,'candidate-solved',JSON.stringify(repaired.gaps));assert.equal(repaired.prepared.length,before.prepared.length);assert.notEqual(repaired.staticRequest.expectedModelSHA256,before.staticRequest.expectedModelSHA256);
 for(const result of [before,repaired]){const s=result.result.result,e=s.execution;near(s.footings.reduce((sum,f)=>sum+f.centerReaction[0],0),11000,1e-8);assert.ok(Math.max(e.forceResidual,e.momentResidual,e.energyResidual,e.freeBackwardError)<=1e-8);}
 assert.deepEqual(input,original);console.log('BIM condition gaps',JSON.stringify({required:required.length,densityAffected:densityIds.length,localized:missing.gaps.filter(g=>g.objectId!==null),mapped:repaired.prepared.length,unmapped:repaired.unmapped.length,reactionN:repaired.result.result.footings.reduce((sum,f)=>sum+f.centerReaction[0],0),residual:repaired.result.result.execution.freeBackwardError}));
});
