import test from 'node:test';
import assert from 'node:assert/strict';
import './wall-plate-frame-modal.test.mjs';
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
