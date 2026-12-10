import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleMeshMindlinPlate} from '../../dist/core/structural/mesh-mindlin-plate.js';
import {solvePlateFrameCoupling} from '../../dist/core/structural/plate-frame-coupling.js';
const src='Public synthetic analytical fixture',E=30e9,A=.1,H=3,P=1000;
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t*Math.max(1e-12,Math.abs(b)),a+' != '+b);
function fixture(){
 const xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[];
 xy.forEach(([x,y],i)=>{nodes.push({id:'B'+i,position:[x,y,0],restraints:Array(6).fill(true)},{id:'T'+i,position:[x,y,H],restraints:Array(6).fill(false)});members.push({id:'C'+i,from:'B'+i,to:'T'+i,materialId:'M',sectionId:'S',localY:[1,0,0]})});
 return {format:'tensorarchitect-plate-frame-coupling',schemaVersion:1,elevationM:H,elevationSource:src,frame:{id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'L',source:src,nodalLoads:[]}]},plate:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:-P,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({plateNodeId:'P'+i,frameNodeId:'T'+i,source:src}))};
}
test('three rigid Mindlin modes are null before assembly',()=>{
 const b=assembleMeshMindlinPlate(fixture().plate),modes=[b.nodes.flatMap(()=>[1,0,0]),b.nodes.flatMap(n=>[n.xM,1,0]),b.nodes.flatMap(n=>[n.yM,0,1])];
 for(const v of modes){const residual=Math.max(...b.K.map(row=>Math.abs(row.reduce((s,k,j)=>s+k*v[j],0))));const scale=Math.max(...b.K.map(row=>row.reduce((s,k)=>s+Math.abs(k),0)))*Math.max(...v.map(Math.abs));assert.ok(residual/scale<1e-10);console.log('rigid mode relative',residual/scale);}
});
test('shared slab and columns give independent four axial springs solution',()=>{
 const r=solvePlateFrameCoupling(fixture()),u=-P*H/(E*A);
 for(const n of r.plateNodes)near(n.deflectionM,u);
 for(const n of r.frameNodes.filter(n=>n.id.startsWith('B')))near(n.reaction[2],P);
 for(const c of r.connections){near(c.plateResidualInGlobalDofs[0],P);near(c.frameResidualInGlobalDofs[0],-P);}
 near(r.execution.frameEnergyJ,2*P*Math.abs(u));assert.ok(Math.abs(r.execution.plateEnergyJ)<1e-12);
 assert.ok(Math.max(r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual,r.execution.maxFreeBackwardError)<1e-8);assert.equal(r.engineeringApproved,false);
 console.log('analytic displacement',u,'actual',r.plateNodes.map(n=>n.deflectionM),'execution',r.execution);
});
test('asymmetric load transfers through shared rotations and preserves balance',()=>{
 const p=fixture();p.frame.loadCases[0].nodalLoads=[{nodeId:'T0',forces:[0,0,-P],moments:[500,0,0]}];const r=solvePlateFrameCoupling(p);
 assert.ok(r.plateNodes[0].deflectionM<r.plateNodes[2].deflectionM);assert.ok(Math.abs(r.plateElements[0].bendingMomentPerWidthNmPerM[0])+Math.abs(r.plateElements[0].bendingMomentPerWidthNmPerM[1])>1);
 for(const c of r.connections)for(let i=0;i<3;i++)assert.ok(Math.abs(c.plateResidualInGlobalDofs[i]+c.frameResidualInGlobalDofs[i])<1e-5);
 assert.ok(Math.max(r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual,r.execution.maxFreeBackwardError)<1e-8);console.log('asymmetric execution',r.execution);
});
test('rejects shifted, missing, duplicate, conflicting and unsupported inputs',()=>{
 for(const change of [p=>p.elevationM+=.01,p=>p.connections.pop(),p=>p.connections.push({...p.connections[0]}),p=>p.plate.nodes[0].fixed[0]=true,p=>p.plate.foundationModulusNPerM3=100,p=>p.frame.nodes.filter(n=>n.id.startsWith('B')).forEach(n=>n.restraints.fill(false)),p=>p.frame.loadCases[0].memberLoads=[{memberId:'C0',forcePerLength:[1,0,0]}],p=>p.connections[0].source='']){
  const p=fixture();change(p);assert.throws(()=>solvePlateFrameCoupling(p));
 }
});
