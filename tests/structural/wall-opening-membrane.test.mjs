import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleRectangularWallMembrane} from '../../dist/core/structural/rectangular-wall-membrane.js';
import {assembleWallMembraneInertia} from '../../dist/core/structural/component-inertia.js';
import {solveWallPlateFrameCoupling} from '../../dist/core/structural/plate-frame-coupling.js';
import {solvePlaneStressCST} from '../../dist/core/structural-plane-stress.js';
import {solvePositiveDefinite} from '../../dist/core/bim-engineering-math.js';
const src='Public synthetic wall opening test',E=30e9,rho=2500,t=.1;
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const err=(a,b)=>Math.max(...a.map((x,i)=>Math.abs(x-b[i])))/Math.max(1e-30,...b.map(Math.abs));
function wall(n=6,axis='+X',originM=[0,0,0],loaded=true){
 const lo=n/3,hi=2*n/3,nodes=[];
 for(let j=0;j<=n;j++)for(let i=0;i<=n;i++)if(!(i>lo&&i<hi&&j>lo&&j<hi))nodes.push({id:'W'+i+':'+j,fixed:[j===0,j===0],force:[loaded&&j===n?1000/n*(i===0||i===n?.5:1):0,0],supportSource:src,loadSource:src});
 return {format:'tensorarchitect-grid-opening-wall-membrane',schemaVersion:1,originM,axis,lengthM:2,heightM:3,subdivisionsU:n,subdivisionsV:n,EPa:E,nu:.2,thicknessM:t,sources:{geometry:src,material:src,mesh:src},nodes,openings:[{i0:lo,i1:hi,j0:lo,j1:hi,source:src}]};
}
function solve(a){const free=a.nodes.flatMap((n,i)=>n.fixed.flatMap((fixed,d)=>fixed?[]:[2*i+d])),u=Array(a.nd).fill(0),v=solvePositiveDefinite(free.map(i=>free.map(j=>a.K[i][j])),free.map(i=>a.F[i]));free.forEach((j,i)=>u[j]=v[i]);return {u,reactions:a.K.map((row,i)=>dot(row,u)-a.F[i]),stress:a.elements.flatMap(e=>e.D.map(row=>dot(row,e.B.map(b=>dot(b,e.dof.map(i=>u[i]))))))};}
function reference(a){return solvePlaneStressCST(a.referenceModel);}
test('opening net area, mass, rigid modes and affine strain patch',()=>{
 const a=assembleRectangularWallMembrane(wall()),m=assembleWallMembraneInertia({model:wall(6,'+Y',[3,5,1],false),mass:{densityKgPerM3:rho,source:src}}),area=6*8/9;
 assert.equal(a.nodes.length,48);assert.equal(a.elements.length,64);assert.ok(!a.nodes.some(n=>n.id==='W3:3'));
 assert.ok(Math.abs(a.parameters.netAreaM2/area-1)<1e-10);assert.ok(Math.abs(m.physicalMassKg/(rho*t*area)-1)<1e-10);
 const maxRow=Math.max(...a.K.map(r=>r.reduce((s,x)=>s+Math.abs(x),0)));
 let rigid=0,patch=0;for(const v of [a.nodes.flatMap(()=>[1,0]),a.nodes.flatMap(()=>[0,1]),a.nodes.flatMap(n=>[-n.xy[1],n.xy[0]])])rigid=Math.max(rigid,Math.max(...a.K.map(r=>Math.abs(dot(r,v))))/(maxRow*Math.max(...v.map(Math.abs))));
 const v=a.nodes.flatMap(n=>[.001*n.xy[0]+.003*n.xy[1],-.002*n.xy[1]+.004*n.xy[0]]);for(const e of a.elements)patch=Math.max(patch,err(e.B.map(b=>dot(b,e.dof.map(i=>v[i]))),[.001,-.002,.007]));
 assert.ok(rigid<1e-10);assert.ok(patch<1e-8);console.log('opening area mass patch',JSON.stringify({area,mass:m.physicalMassKg,rigid,patch}));
});
test('opened wall independent retained CST and grid refinement',()=>{
 let max=0;const results=[];
 for(const n of [3,6,9]){const a=assembleRectangularWallMembrane(wall(n)),s=solve(a),r=reference(a);assert.ok(r.checks.passed);const d=err(s.u,r.nodes.flatMap(v=>v.displacement)),rr=err(s.reactions,r.nodes.flatMap(v=>v.reaction)),st=err(s.stress,r.elements.flatMap(v=>v.stress));max=Math.max(max,d,rr,st);assert.ok(max<1e-8);const top=a.nodes.map((x,i)=>({x,i})).filter(v=>v.x.xy[1]===3);results.push(top.reduce((z,v)=>z+s.u[2*v.i],0)/top.length);}
 const errors=results.slice(0,2).map(v=>Math.abs(v/results[2]-1));assert.ok(errors[1]<errors[0]);console.log('opening CST convergence',JSON.stringify({max,results,errors}));
});
function coupled(axis){
 const xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[],H=3,other=axis==='+X'?1:3;
 xy.forEach(([x,y],i)=>{nodes.push({id:'B'+i,position:[x,y,0],restraints:Array(6).fill(true)},{id:'T'+i,position:[x,y,H],restraints:Array(6).fill(false)});members.push({id:'C'+i,from:'B'+i,to:'T'+i,materialId:'M',sectionId:'S',localY:[1,0,0]});});
 return {format:'tensorarchitect-wall-plate-frame-coupling',schemaVersion:1,elevationM:H,elevationSource:src,frame:{id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A:.1,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'L',source:src,nodalLoads:[{nodeId:'T0',forces:[100,200,-500],moments:[0,0,0]}]}]},plate:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:t,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:100,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({plateNodeId:'P'+i,frameNodeId:'T'+i,source:src})),wall:wall(3,axis),wallConnections:[['W0:0','B0'],['W3:0','B'+other],['W0:3','T0'],['W3:3','T'+other]].map(([wallNodeId,frameNodeId])=>({wallNodeId,frameNodeId,source:src}))};
}
test('both wall axes couple opening mesh into shared static balance',()=>{
 for(const axis of ['+X','+Y']){const r=solveWallPlateFrameCoupling(coupled(axis)),x=r.execution;const residual=Math.max(x.forceResidual,x.momentResidual,x.energyResidual,x.maxFreeBackwardError);assert.ok(residual<1e-8);assert.ok(x.wallEnergyJ>0&&x.plateEnergyJ>0);assert.ok(Math.abs(r.wallParameters.netAreaM2-16/3)<1e-10);assert.equal(r.wallElements.length,16);assert.equal(r.engineeringApproved,false);console.log('opening coupled',JSON.stringify({axis,residual,wallEnergy:x.wallEnergyJ}));}
});
test('reject openings outside interior grid, touching/overlap, orphan/missing nodes and unsupported old format',()=>{
 for(const mutate of [p=>p.openings=[],p=>p.openings[0].i0=0,p=>p.openings[0].i1=6,p=>p.openings[0].j0=1.5,p=>p.openings[0].j1=2,p=>p.openings[0].source='',p=>p.openings.push({...p.openings[0]}),p=>p.openings.push({i0:1,i1:2,j0:1,j1:2,source:src}),p=>p.nodes.push({...p.nodes[0],id:'W3:3'}),p=>p.nodes.pop(),p=>p.format='tensorarchitect-rectangular-wall-membrane']){const p=wall();mutate(p);assert.throws(()=>assembleRectangularWallMembrane(p));}
 const p=coupled('+X');p.wallConnections[0].wallNodeId='W1:1';assert.throws(()=>solveWallPlateFrameCoupling(p));
});
