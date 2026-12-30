import {buildBimRcSpanProportional} from '../../dist/core/structural-detailing/rc-bim-span-proportional.js';
import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {runPreparedBimBuilding} from '../../dist/core/structural/bim-building-model-input.js';
import {runBimBuildingCalculationReport} from '../../dist/core/structural/bim-building-calculation-report.js';
import {runPreparedBimBuildingCombinations} from '../../dist/core/structural/bim-building-load-combinations.js';
const src='Public synthetic explicit grid conditions; not design approval';
async function input(nz,dx,dy){
 const p=createBimDemoProject({id:`SYNTHETIC-GRID-${nz}`}), template=p.bim.elements.find(o=>o.category==='foundation'),level=p.levels[0], E=30e9, h=3, t=.15;
 const b=p.buildings[0];Object.assign(b,{x:0,y:0,width:3*dx,depth:3*dy});p.levels=Array.from({length:nz},(_,i)=>({...level,id:`L${i}`,name:`Synthetic level ${i}`,elevation:h*i,height:h+t,slabThickness:t}));
 p.spaces=[];p.walls=[];p.openings=[];p.bim.elements=[];p.bim.assignments=[];p.bim.authoring={schemaVersion:1,grids:[],nodes:[{id:'A',name:'A',buildingId:b.id,x:0,y:0},{id:'X',name:'X',buildingId:b.id,x:3*dx,y:0},{id:'Y',name:'Y',buildingId:b.id,x:0,y:3*dy}],walls:[],openings:[],rooms:[],slabs:[],constraints:[]};
 const memberAssignments=[],nodeConditions=[],nodalLoads=[],plates=[],walls=[],footings=[];const node=(x,y,z)=>`N${x}_${y}_${z}`, pos=(x,y,z)=>[dx*x,dy*y,h*z];
 function element(id,category,levelId,geometry){p.bim.elements.push({...structuredClone(template),id,name:id,category,typeId:'TYPE-'+category.toUpperCase(),levelId,geometry});}
 function member(id,a,c,levelId,z,category,localY){const local=q=>[q[0],q[1],q[2]-h*z];element(id,category,levelId,{kind:'segment',start:local(pos(...a)),end:local(pos(...c)),section:'rectangle',width:.4,height:.4,wallThickness:0});memberAssignments.push({id,objectId:id,from:node(...a),to:node(...c),orientation:'forward',connectionSource:src,materialId:'M',sectionId:'S',localY});}
 for(let z=0;z<=nz;z++)for(let y=0;y<4;y++)for(let x=0;x<4;x++){
  const id=node(x,y,z);nodeConditions.push({id,restraints:Array(6).fill(!z),supportSource:src});
  if(z){nodalLoads.push({nodeId:id,forces:[0,0,-10000],moments:[0,0,0]});member('C'+id,[x,y,z-1],[x,y,z],`L${z-1}`,z-1,'column',[1,0,0]);if(x)member('X'+id,[x-1,y,z],[x,y,z],`L${z-1}`,z-1,'beam',[0,0,1]);if(y)member('Y'+id,[x,y-1,z],[x,y,z],`L${z-1}`,z-1,'beam',[0,0,1]);}
  else {const objectId='BASE'+id; element(objectId,'foundation','L0',{kind:'box',x:x*dx-1,y:y*dy-1,z:-.5,width:2,depth:2,height:.5,rotation:0});footings.push({id:'F'+id,objectId,nodeId:id,subgradeModulusNPerM3:40e6,source:src,geometrySource:src,referencePlane:'top'});}
 }
 for(let z=1;z<=nz;z++){
  const objectId='SLAB'+z; element(objectId,'slab',`L${z-1}`,{kind:'extrusion',profile:[[0,0],[3*dx,0],[3*dx,3*dy],[0,3*dy]],holes:[],height:t,z:h-t/2});
  const connections=[],nodeConditions=[],cellLoads=[];
  for(let y=0;y<4;y++)for(let x=0;x<4;x++){const id=`N${x}:${y}`;nodeConditions.push({id,fixed:[false,false,false],supportSource:src});connections.push({surfaceNodeId:id,frameNodeId:node(x,y,z),source:src});if(x<3&&y<3)cellLoads.push({id:`E${x}:${y}`,pressurePa:2000,source:src});}
  plates.push({id:'P'+z,objectId,source:src,connections,parameters:{gridX:[0,1/3,2/3,1],gridY:[0,1/3,2/3,1],EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,sources:{geometry:src,material:src,foundation:src,shearCorrection:src},nodeConditions,cellLoads}});
  for(const axis of ['X','Y']){const objectId='W'+axis+z,nodes=[],connections=[];p.bim.authoring.walls.push({id:objectId,name:objectId,levelId:`L${z-1}`,startNodeId:'A',endNodeId:axis,thickness:t,heightMode:'fixed',height:h,materialId:'MAT-CONCRETE',kind:'internal'});for(let j=0;j<2;j++)for(let i=0;i<4;i++){const id=`W${i}:${j}`;nodes.push({id,fixed:[z===1&&j===0,z===1&&j===0],force:[0,0],supportSource:src,loadSource:src});connections.push({surfaceNodeId:id,frameNodeId:axis==='X'?node(i,0,z-1+j):node(0,i,z-1+j),source:src});}walls.push({id:objectId,objectId,source:src,connections,parameters:{subdivisionsU:3,subdivisionsV:1,EPa:E,nu:.2,sources:{geometry:src,material:src,mesh:src},nodes,openingSources:[]}});}
 }
 const project=normalizeBuildingProject(p);
 return {project,expectedProjectSHA256:await hashJSON(project),partialScopeSource:'Synthetic grid explicitly mapped; derived base slab objects remain unverified',frame:{modelId:'GRID',basis:{source:src},memberAssignments,nodeConditions,materials:[{id:'M',E,G:12.5e9,source:src,density:2500}],sections:[{id:'S',A:.16,Iy:.0021333333333333334,Iz:.0021333333333333334,J:.0036,source:src}],loadCases:[{id:'G',source:src,nodalLoads}]},plates,walls,footings};
}
import {buildBimCombinationRcSpanReference} from '../../dist/core/structural-detailing/rc-bim-span-reference.js';
// Synthetic fixture copied from prepared-bim-grid-replay.mjs at fixed baseline.
const source='Public synthetic RC trial only; not a code design';
const keys=['N','Vy','Vz','T','My','Mz'];
const selectors=process.argv.slice(2);
assert.ok(selectors.length===1&&/^--storeys=[23]$/.test(selectors[0]));
const nz=Number(selectors[0].at(-1)),dx=nz===2?2.5:3,dy=nz===2?3.5:3;
const original=await input(nz,dx,dy),snapshot=structuredClone(original),evidence=[];
let previous;
for(const opened of [false,true]){
 const g=structuredClone(original);
 if(opened){g.project.revision++;g.project.bim.elements.find(v=>v.id==='SLAB'+nz).geometry.holes=[[[dx,dy],[dx,2*dy],[2*dx,2*dy],[2*dx,dy]]];g.plates.at(-1).parameters.cellLoads=g.plates.at(-1).parameters.cellLoads.filter(v=>v.id!=='E1:1');g.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(g.project));}
 const q=structuredClone(g);q.frame.loadCases[0].id='Q';for(const n of q.frame.loadCases[0].nodalLoads)n.forces[2]=-3000;for(const p of q.plates)for(const e of p.parameters.cellLoads)e.pressurePa=500;
 const combinations=[[1,1],[1.2,1.5]].map(([a,b],i)=>({id:'C'+i,source,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}));
 const pack=await runPreparedBimBuildingCombinations({expectedProjectSHA256:g.expectedProjectSHA256,cases:[{id:'G',source,input:g},{id:'Q',source,input:q}],combinations});
 assert.equal(pack.report.status,'candidate-combinations-solved');
 const section={widthMm:400,depthMm:400,source,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source},patches:[-140,140].flatMap(x=>[-140,140].map(y=>({id:'P'+x+'_'+y,xMm:x,yMm:y,widthMm:20,depthMm:20,source})))};
 const members=g.frame.memberAssignments.filter(m=>['CN1_1_1','XN1_1_1','YN1_1_1'].includes(m.id)).map(m=>({memberId:m.id,objectId:m.objectId,materialId:m.materialId,sectionId:m.sectionId,sectionAxes:{x:'+y',y:'+z'},basis:source,section}));
 const request={project:g.project,combinationReport:pack.report,expectedReportSHA256:pack.reportSHA256,members};
 const fractions=[.25,.75],factors=[1,1.25];
 const span=await buildBimCombinationRcSpanReference(request,fractions);
 const raw={referenceRequest:request,fractions,expectedSpanSHA256:span.reportSHA256,factors,factorSource:source};
 if(previous)await assert.rejects(()=>buildBimRcSpanProportional({...raw,expectedSpanSHA256:previous}),/Stale/);
 else await assert.rejects(()=>buildBimRcSpanProportional({...raw,factors:[1,1]}),/increasing/);
 const out=await buildBimRcSpanProportional(raw),r=out.report;
 assert.equal(await hashJSON(r),out.reportSHA256);assert.equal(members.length,3);assert.equal(r.actions.length,12);assert.equal(r.coverage.filter(c=>c.trialCount>0).length,3);assert.equal(r.coverage.length,g.frame.memberAssignments.length);
 let maxDiff=0,maxResidual=0,witnesses=0,excluded=0,unknown=0,zero=0;
 for(const a of r.actions){const c=pack.report.combinations.results.find(v=>v.id===a.caseId),e=c.result.frameMembers.find(v=>v.id===a.memberId).localEndForces,f=a.fraction;
  const N=(1-f)*(-e[0])+f*e[6],My=(1-f)*(-e[4])+f*e[10],Mz=(1-f)*(-e[5])+f*e[11];
  for(const t of a.trials){const expected=[-N/1000,-My/1000,Mz/1000].map(v=>v*t.factor);for(const [i,k] of ['axialKN','momentXKNm','momentYKNm'].entries()){const err=Math.abs(t.demand[k]-expected[i])/Math.max(1,Math.abs(expected[i]));maxDiff=Math.max(maxDiff,err);assert.ok(err<2e-6);}
   if(t.status==='admissible-equilibrium-witness'){witnesses++;maxResidual=Math.max(maxResidual,t.result.maxScaledResidual);assert.ok(t.result.maxScaledResidual<=1e-8);}else if(t.status==='excluded-by-necessary-bound')excluded++;else if(t.status==='equilibrium-not-demonstrated')unknown++;else if(t.status==='zero-demand-no-ray')zero++;
  }
 }
 for(const k of ['wholeBuildingVerified','fullLengthVerified','engineeringApproved','regulatoryComplianceChecked','readyForConstruction','quantityRelease'])assert.equal(r[k],false);
 assert.equal(witnesses+excluded+unknown+zero,r.actions.reduce((n,a)=>n+a.trials.length,0));assert.ok(witnesses>0);previous=span.reportSHA256;
 const row={nz,opened,wholeFrameMembers:g.frame.memberAssignments.length,selected:members.length,actions:r.actions.length,witnesses,excluded,unknown,zero,maxDiff,maxResidual,spanSHA256:previous,reportSHA256:out.reportSHA256};evidence.push(row);console.error(JSON.stringify(row));
}
assert.deepEqual(original,snapshot);console.log(JSON.stringify(evidence,null,2));
