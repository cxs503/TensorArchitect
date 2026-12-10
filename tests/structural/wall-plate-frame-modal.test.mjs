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
