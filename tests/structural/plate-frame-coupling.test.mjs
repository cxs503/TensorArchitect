import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleMeshMindlinPlate,solveMeshMindlinPlate} from '../../dist/core/structural/mesh-mindlin-plate.js';
import {solvePlateFrameCoupling} from '../../dist/core/structural/plate-frame-coupling.js';
const src='Public synthetic analytical fixture',E=30e9,A=.1,H=3,P=1000;
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t*Math.max(1e-12,Math.abs(b)),a+' != '+b);
function fixture(){
 const xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[];
 xy.forEach(([x,y],i)=>{nodes.push({id:'B'+i,position:[x,y,0],restraints:Array(6).fill(true)},{id:'T'+i,position:[x,y,H],restraints:Array(6).fill(false)});members.push({id:'C'+i,from:'B'+i,to:'T'+i,materialId:'M',sectionId:'S',localY:[1,0,0]})});
 return {format:'tensorarchitect-plate-frame-coupling',schemaVersion:1,elevationM:H,elevationSource:src,frame:{id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'L',source:src,nodalLoads:[]}]},plate:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:P,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({plateNodeId:'P'+i,frameNodeId:'T'+i,source:src}))};
}
test('three rigid Mindlin modes are null before assembly',()=>{
 const b=assembleMeshMindlinPlate(fixture().plate),modes=[b.nodes.flatMap(()=>[1,0,0]),b.nodes.flatMap(n=>[n.xM,1,0]),b.nodes.flatMap(n=>[n.yM,0,1])];
 for(const v of modes){const residual=Math.max(...b.K.map(row=>Math.abs(row.reduce((s,k,j)=>s+k*v[j],0))));const scale=Math.max(...b.K.map(row=>row.reduce((s,k)=>s+Math.abs(k),0)))*Math.max(...v.map(Math.abs));assert.ok(residual/scale<1e-10);console.log('rigid mode relative',residual/scale);}
});
test('positive-down and reverse pressure give signed independent four axial springs solution',()=>{
 for(const direction of [1,-1]){
  const p=fixture();p.plate.elements[0].pressurePa=direction*P;const r=solvePlateFrameCoupling(p),w=direction*P*H/(E*A);
  for(const n of r.frameNodes.filter(n=>n.id.startsWith('T')))near(n.displacement[2],-w);
  for(const n of r.plateNodes){near(n.deflectionM,w);near(n.globalUzM,-w);}
  near(r.plateElements[0].centerDeflectionM,w);near(r.plateElements[0].centerGlobalUzM,-w);
  for(const n of r.frameNodes.filter(n=>n.id.startsWith('B')))near(n.reaction[2],direction*P);
  for(const m of r.frameMembers){near(m.localEndForces[0],direction*P);near(m.localEndForces[6],-direction*P);}
  for(const c of r.connections){near(c.plateResidualInGlobalDofs[0],direction*P);near(c.frameResidualInGlobalDofs[0],-direction*P);}
  near(r.execution.frameEnergyJ,2*P*Math.abs(w));assert.ok(Math.abs(r.execution.plateEnergyJ)<1e-12);
  assert.ok(Math.max(r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual,r.execution.maxFreeBackwardError)<1e-8);assert.equal(r.engineeringApproved,false);
  console.log('signed analytic',direction,'local w',r.plateNodes.map(n=>n.deflectionM),'global uz',r.plateNodes.map(n=>n.globalUzM),'base Fz',r.frameNodes.filter(n=>n.id.startsWith('B')).map(n=>n.reaction[2]),'execution',r.execution);
 }
});
test('unchanged old mesh pressure, local DOFs and resultants match independently solved clamped plate',()=>{
 for(const direction of [1,-1]){
  const p=fixture(),n=3,id=(i,j)=>'G'+(j*(n+1)+i);
  p.plate.nodes=[];p.plate.elements=[];
  for(let j=0;j<=n;j++)for(let i=0;i<=n;i++)p.plate.nodes.push({id:id(i,j),xM:2*i/n,yM:2*j/n,fixed:Array(3).fill(i===0||j===0||i===n||j===n),supportSource:src});
  for(let j=0;j<n;j++)for(let i=0;i<n;i++)p.plate.elements.push({id:'E'+(j*n+i),nodeIds:[id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1)],pressurePa:direction*P*(1+.3*i-.2*j),source:src});
  p.connections=[id(0,0),id(n,0),id(n,n),id(0,n)].map((plateNodeId,i)=>({plateNodeId,frameNodeId:'T'+i,source:src}));
  for(const f of p.frame.nodes.filter(v=>v.id.startsWith('T')))f.restraints=[false,false,true,true,true,false];
  const old=solveMeshMindlinPlate(p.plate),r=solvePlateFrameCoupling(p),byFrame=new Map(r.frameNodes.map(v=>[v.id,v])),links=new Map(p.connections.map(v=>[v.plateNodeId,v.frameNodeId]));
  const error=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])))/Math.max(1e-12,...b.map(Math.abs));
  const d=error(r.plateNodes.map(v=>v.deflectionM),old.nodes.map(v=>v.deflectionM));
  const rot=error(r.plateNodes.flatMap(v=>v.slopeRotationRad),old.nodes.flatMap(v=>v.slopeRotationRad));
  const moment=error(r.plateElements.flatMap(v=>v.bendingMomentPerWidthNmPerM),old.elements.flatMap(v=>v.bendingMomentPerWidthNmPerM));
  const shear=error(r.plateElements.flatMap(v=>v.transverseShearPerWidthNPerM),old.elements.flatMap(v=>v.transverseShearPerWidthNPerM));
  const reactions=r.plateNodes.flatMap(v=>{if(!links.has(v.id))return v.reaction;const f=byFrame.get(links.get(v.id));return [-f.reaction[2],f.reaction[4],-f.reaction[3]]});
  const react=error(reactions,old.nodes.flatMap(v=>v.reaction));
  assert.ok(Math.max(d,rot,moment,shear,react)<1e-8);
  for(const v of r.plateNodes){assert.ok(Math.abs(v.globalUzM+v.deflectionM)<1e-14);assert.ok(Math.abs(v.globalRotationXYRad[0]+v.slopeRotationRad[1])<1e-14);assert.ok(Math.abs(v.globalRotationXYRad[1]-v.slopeRotationRad[0])<1e-14);if(!links.has(v.id)){assert.ok(Math.abs(v.globalReactionInPlateDofs[0]+v.reaction[0])<1e-12);assert.ok(Math.abs(v.globalReactionInPlateDofs[1]-v.reaction[1])<1e-12);assert.ok(Math.abs(v.globalReactionInPlateDofs[2]+v.reaction[2])<1e-12);}}
  assert.ok(direction*r.plateNodes.find(v=>v.id===id(1,1)).globalUzM<0);
  assert.ok(Math.max(r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual,r.execution.maxFreeBackwardError)<1e-8);
  console.log('old mesh comparison',direction,{d,rot,moment,shear,react},r.execution);
 }
});
test('asymmetric load transfers through shared rotations and preserves balance',()=>{
 const p=fixture();p.frame.loadCases[0].nodalLoads=[{nodeId:'T0',forces:[0,0,-P],moments:[500,0,0]}];const r=solvePlateFrameCoupling(p);
 assert.ok(r.plateNodes[0].deflectionM>r.plateNodes[2].deflectionM);assert.ok(Math.abs(r.plateElements[0].bendingMomentPerWidthNmPerM[0])+Math.abs(r.plateElements[0].bendingMomentPerWidthNmPerM[1])>1);
 for(const c of r.connections)for(let i=0;i<3;i++)assert.ok(Math.abs(c.plateResidualInGlobalDofs[i]+c.frameResidualInGlobalDofs[i])<1e-5);
 assert.ok(Math.max(r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual,r.execution.maxFreeBackwardError)<1e-8);console.log('asymmetric execution',r.execution);
});
test('rejects shifted, missing, duplicate, conflicting and unsupported inputs',()=>{
 for(const change of [p=>p.elevationM+=.01,p=>p.connections.pop(),p=>p.connections.push({...p.connections[0]}),p=>p.plate.nodes[0].fixed[0]=true,p=>p.plate.foundationModulusNPerM3=100,p=>p.frame.nodes.filter(n=>n.id.startsWith('B')).forEach(n=>n.restraints.fill(false)),p=>p.frame.loadCases[0].memberLoads=[{memberId:'C0',forcePerLength:[1,0,0]}],p=>p.connections[0].source='']){
  const p=fixture();change(p);assert.throws(()=>solvePlateFrameCoupling(p));
 }
});

import './wall-plate-frame.test.mjs';
