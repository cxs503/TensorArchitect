import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {runBimRectangularPlateAnalysis} from '../../dist/core/structural/bim-rectangular-plate.js';
import {solveRectangularMindlinPlate} from '../../dist/core/structural/rectangular-mindlin-plate.js';
const objectId='BIM-L01-foundation-1';
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),a+' != '+b);
const make=async(geometry={kind:'box',x:2,y:3,z:-.4,width:4,depth:3,height:.3,rotation:30})=>{
 const project=createBimDemoProject({id:'SYNTHETIC-PLATE-MAPPING'});
 project.bim.elements.find(o=>o.id===objectId).geometry=geometry;
 const normalized=normalizeBuildingProject(project);
 const edge=fixed=>({fixed,source:'Synthetic hard simply supported edge'});
 return {project:normalized,objectId,expectedProjectSHA256:await hashJSON(normalized),geometrySource:'Synthetic explicit plate solid geometry; no actual structural use claim',material:{EPa:30e9,nu:.2,shearCorrection:5/6,source:'Synthetic isotropic elastic constants',shearCorrectionSource:'Synthetic explicit shear correction'},mesh:{subdivisionsX:6,subdivisionsY:6},loading:{pressurePa:100,source:'Synthetic total uniform pressure'},foundation:{modulusNPerM3:2e7,source:'Synthetic bilateral Winkler modulus'},edgeRestraints:{left:edge([true,false,true]),right:edge([true,false,true]),bottom:edge([true,true,false]),top:edge([true,true,false])}};
};
test('explicit rotated BIM solid maps midpoint and all nodes to real world positions, with no inferred conditions',async()=>{
 const input=await make(),before=structuredClone(input),r=await runBimRectangularPlateAnalysis(input),a=r.association;
 assert.deepEqual(input,before);assert.equal(a.objectId,objectId);assert.equal(a.projectSHA256,input.expectedProjectSHA256);assert.match(a.objectSHA256,/^[a-f0-9]{64}$/);
 near(r.model.lengthM,4);near(r.model.widthM,3);near(r.model.thicknessM,.3);near(a.areaM2,12);near(a.volumeM3,3.6);near(r.analysis.execution.appliedForceN,1200);
 const building=input.project.buildings[0],level=input.project.levels[0],origin=[building.x+2,building.y+3,level.elevation-.25];
 origin.forEach((v,i)=>near(a.nodes[0].position[i],v));const last=a.nodes.at(-1).position;near(last[0],origin[0]+4*Math.cos(Math.PI/6)-3*Math.sin(Math.PI/6));near(last[1],origin[1]+4*Math.sin(Math.PI/6)+3*Math.cos(Math.PI/6));near(last[2],origin[2]);
 for(const n of a.nodes){const s=r.analysis.nodes.find(v=>v.id===n.id);near(n.deflectedPosition[2],n.position[2]-s.deflectionM);assert.equal(n.objectId,objectId);}
 assert.ok(a.elements.every(e=>e.objectId===objectId&&e.nodeIds.length===4));assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);assert.equal(a.geometrySourceVerified,false);
});
test('actual rectangular extrusion agrees with box; holes and nonrectangles reject',async()=>{
 const g={kind:'extrusion',profile:[[2,3],[6,3],[6,6],[2,6]],holes:[],z:-.4,height:.3},p=await make(g),q=await make({kind:'box',x:2,y:3,z:-.4,width:4,depth:3,height:.3,rotation:0});
 const a=await runBimRectangularPlateAnalysis(p),b=await runBimRectangularPlateAnalysis(q);
 near(a.analysis.nodes[24].deflectionM,b.analysis.nodes[24].deflectionM);near(a.association.volumeM3,b.association.volumeM3);
 const hole=await make({...g,holes:[[[3,4],[3.5,4],[3.5,4.5],[3,4.5]]]});await assert.rejects(()=>runBimRectangularPlateAnalysis(hole),/无洞/);
 const skew=await make({...g,profile:[[2,3],[6,3],[7,6],[2,6]]});await assert.rejects(()=>runBimRectangularPlateAnalysis(skew),/矩形/);
});
test('stale current source, demolished object, missing source or foundation cannot compute',async()=>{
 const p=await make();p.project.bim.elements.find(o=>o.id===objectId).geometry.width=5;await assert.rejects(()=>runBimRectangularPlateAnalysis(p),/SHA-256/);
 p.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(p.project));const r=await runBimRectangularPlateAnalysis(p);near(r.model.lengthM,5);
 const dead=await make();dead.project.bim.elements.find(o=>o.id===objectId).phase='demolished';dead.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(dead.project));await assert.rejects(()=>runBimRectangularPlateAnalysis(dead),/未拆除/);
 const missing=await make();missing.material.source='';await assert.rejects(()=>runBimRectangularPlateAnalysis(missing),/文本/);
 const noK=await make();noK.foundation.modulusNPerM3=null;await assert.rejects(()=>runBimRectangularPlateAnalysis(noK),/foundationModulus/);
 const derived=await make();derived.objectId='slab-L01';await assert.rejects(()=>runBimRectangularPlateAnalysis(derived),/派生板/);
});
test('independent center bending moment series, mesh convergence and load/axis symmetry',async()=>{
 const input=await make(),base=(await runBimRectangularPlateAnalysis(input)).model;
 const ref=(p,n)=>{const D=p.EPa*p.thicknessM**3/(12*(1-p.nu**2)),S=p.shearCorrection*p.EPa/(2*(1+p.nu))*p.thicknessM,M=[0,0];for(let i=1;i<=n;i+=2)for(let j=1;j<=n;j+=2){const x=i*Math.PI/p.lengthM,y=j*Math.PI/p.widthM,l=x*x+y*y,w=16*p.pressurePa/(Math.PI**2*i*j)*Math.sin(i*Math.PI/2)*Math.sin(j*Math.PI/2)/(D*l*l*S/(S+D*l)+p.foundationModulusNPerM3),a=S/(S+D*l);M[0]-=D*a*(x*x+p.nu*y*y)*w;M[1]-=D*a*(y*y+p.nu*x*x)*w;}return M};
 const rel=(a,b)=>Math.abs(a-b)/Math.max(1e-30,Math.abs(b));
 for(const [t,k] of [[.03,0],[.3,0],[.2,2e7]]){let p={...base,thicknessM:t,foundationModulusNPerM3:k},a=ref(p,201),b=ref(p,401),prev=[Infinity,Infinity];assert.ok(a.every((x,i)=>rel(x,b[i])<1e-5));for(const n of [5,9,11]){p={...p,subdivisionsX:n,subdivisionsY:n};const m=solveRectangularMindlinPlate(p).elements[(n*n-1)/2].bendingMomentPerWidthNmPerM,err=b.map((x,i)=>rel(m[i],x));assert.ok(err.every((x,i)=>x<prev[i]));prev=err;assert.ok(Math.abs(m[2])<1e-6);}assert.ok(prev.every(x=>x<.05));const pos=solveRectangularMindlinPlate(p),neg=solveRectangularMindlinPlate({...p,pressurePa:-p.pressurePa}),rot=solveRectangularMindlinPlate({...p,lengthM:p.widthM,widthM:p.lengthM});assert.ok(pos.nodes.every((x,i)=>Math.abs(x.deflectionM+neg.nodes[i].deflectionM)<1e-12));assert.ok(rel(pos.elements[60].bendingMomentPerWidthNmPerM[0],rot.elements[60].bendingMomentPerWidthNmPerM[1])<1e-8);assert.ok(rel(pos.elements[60].bendingMomentPerWidthNmPerM[1],rot.elements[60].bendingMomentPerWidthNmPerM[0])<1e-8);}
});
