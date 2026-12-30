import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {runPreparedBimBuildingCombinations} from '../../dist/core/structural/bim-building-load-combinations.js';
import {buildBimCombinationRcReference} from '../../dist/core/structural-detailing/rc-bim-combination-reference.js';
import {buildBimRcSpanShearTorsion} from '../../dist/core/structural-detailing/rc-bim-span-shear-torsion.js';
const src='Independent public synthetic trial; no engineering approval';
async function input(nz,dx,dy){
 const p=createBimDemoProject({id:`SYNTHETIC-SHEAR-${nz}`}),template=p.bim.elements.find(o=>o.category==='foundation'),level=p.levels[0],E=30e9,h=3,t=.15;
 const b=p.buildings[0];Object.assign(b,{x:0,y:0,width:3*dx,depth:3*dy});p.levels=Array.from({length:nz},(_,i)=>({...level,id:`L${i}`,name:`Synthetic level ${i}`,elevation:h*i,height:h+t,slabThickness:t}));
 p.spaces=[];p.walls=[];p.openings=[];p.bim.elements=[];p.bim.assignments=[];p.bim.authoring={schemaVersion:1,grids:[],nodes:[{id:'A',name:'A',buildingId:b.id,x:0,y:0},{id:'X',name:'X',buildingId:b.id,x:3*dx,y:0},{id:'Y',name:'Y',buildingId:b.id,x:0,y:3*dy}],walls:[],openings:[],rooms:[],slabs:[],constraints:[]};
 const memberAssignments=[],nodeConditions=[],nodalLoads=[],plates=[],walls=[],footings=[];const node=(x,y,z)=>`N${x}_${y}_${z}`,pos=(x,y,z)=>[dx*x,dy*y,h*z];
 function element(id,category,levelId,geometry){p.bim.elements.push({...structuredClone(template),id,name:id,category,typeId:'TYPE-'+category.toUpperCase(),levelId,geometry});}
 function member(id,a,c,levelId,z,category,localY){const local=q=>[q[0],q[1],q[2]-h*z];element(id,category,levelId,{kind:'segment',start:local(pos(...a)),end:local(pos(...c)),section:'rectangle',width:.4,height:.4,wallThickness:0});memberAssignments.push({id,objectId:id,from:node(...a),to:node(...c),orientation:'forward',connectionSource:src,materialId:'M',sectionId:'S',localY});}
 for(let z=0;z<=nz;z++)for(let y=0;y<4;y++)for(let x=0;x<4;x++){
  const id=node(x,y,z);nodeConditions.push({id,restraints:Array(6).fill(!z),supportSource:src});
  if(z){nodalLoads.push({nodeId:id,forces:[700,-400,-10000],moments:[100,0,200]});member('C'+id,[x,y,z-1],[x,y,z],`L${z-1}`,z-1,'column',[1,0,0]);if(x)member('X'+id,[x-1,y,z],[x,y,z],`L${z-1}`,z-1,'beam',[0,0,1]);if(y)member('Y'+id,[x,y-1,z],[x,y,z],`L${z-1}`,z-1,'beam',[0,0,1]);}
  else {const objectId='BASE'+id;element(objectId,'foundation','L0',{kind:'box',x:x*dx-1,y:y*dy-1,z:-.5,width:2,depth:2,height:.5,rotation:0});footings.push({id:'F'+id,objectId,nodeId:id,subgradeModulusNPerM3:40e6,source:src,geometrySource:src,referencePlane:'top'});}
 }
 for(let z=1;z<=nz;z++){
  const objectId='SLAB'+z;element(objectId,'slab',`L${z-1}`,{kind:'extrusion',profile:[[0,0],[3*dx,0],[3*dx,3*dy],[0,3*dy]],holes:[],height:t,z:h-t/2});
  const connections=[],nodeConditions=[],cellLoads=[];
  for(let y=0;y<4;y++)for(let x=0;x<4;x++){const id=`N${x}:${y}`;nodeConditions.push({id,fixed:[false,false,false],supportSource:src});connections.push({surfaceNodeId:id,frameNodeId:node(x,y,z),source:src});if(x<3&&y<3)cellLoads.push({id:`E${x}:${y}`,pressurePa:2000,source:src});}
  plates.push({id:'P'+z,objectId,source:src,connections,parameters:{gridX:[0,1/3,2/3,1],gridY:[0,1/3,2/3,1],EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,sources:{geometry:src,material:src,foundation:src,shearCorrection:src},nodeConditions,cellLoads}});
  for(const axis of ['X','Y']){const objectId='W'+axis+z,nodes=[],connections=[];p.bim.authoring.walls.push({id:objectId,name:objectId,levelId:`L${z-1}`,startNodeId:'A',endNodeId:axis,thickness:t,heightMode:'fixed',height:h,materialId:'MAT-CONCRETE',kind:'internal'});for(let j=0;j<2;j++)for(let i=0;i<4;i++){const id=`W${i}:${j}`;nodes.push({id,fixed:[z===1&&j===0,z===1&&j===0],force:[0,0],supportSource:src,loadSource:src});connections.push({surfaceNodeId:id,frameNodeId:axis==='X'?node(i,0,z-1+j):node(0,i,z-1+j),source:src});}walls.push({id:objectId,objectId,source:src,connections,parameters:{subdivisionsU:3,subdivisionsV:1,EPa:E,nu:.2,sources:{geometry:src,material:src,mesh:src},nodes,openingSources:[]}});}
 }
 const project=normalizeBuildingProject(p);
 return {project,expectedProjectSHA256:await hashJSON(project),partialScopeSource:'Synthetic explicit grid; derived base slab objects remain unverified',frame:{modelId:'GRID',basis:{source:src},memberAssignments,nodeConditions,materials:[{id:'M',E,G:12.5e9,source:src,density:2500}],sections:[{id:'S',A:.16,Iy:.0021333333333333334,Iz:.0021333333333333334,J:.0036,source:src}],loadCases:[{id:'G',source:src,nodalLoads}]},plates,walls,footings};
}
const args=process.argv.slice(2);assert.ok(args.length===1&&/^--storeys=[23]$/.test(args[0]));const nz=Number(args[0].at(-1)),dx=nz===2?2.5:3,dy=nz===2?3.5:3;
const original=await input(nz,dx,dy),snapshot=structuredClone(original),evidence=[];let previous;
for(const opened of [false,true]){
 const g=structuredClone(original);
 if(opened){g.project.revision++;g.project.bim.elements.find(v=>v.id==='SLAB'+nz).geometry.holes=[[[dx,dy],[dx,2*dy],[2*dx,2*dy],[2*dx,dy]]];g.plates.at(-1).parameters.cellLoads=g.plates.at(-1).parameters.cellLoads.filter(v=>v.id!=='E1:1');g.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(g.project));}
 const q=structuredClone(g);q.frame.loadCases[0].id='Q';for(const n of q.frame.loadCases[0].nodalLoads){n.forces=[-200,300,-3000];n.moments=[0,50,-50];}for(const p of q.plates)for(const e of p.parameters.cellLoads)e.pressurePa=500;
 const combinations=[[1,1],[1.2,1.5]].map(([a,b],i)=>({id:'C'+i,source:src,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}));
 const pack=await runPreparedBimBuildingCombinations({expectedProjectSHA256:g.expectedProjectSHA256,cases:[{id:'G',source:src,input:g},{id:'Q',source:src,input:q}],combinations});assert.equal(pack.report.status,'candidate-combinations-solved');
 const section={widthMm:400,depthMm:400,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[-140,140].flatMap(x=>[-140,140].map(y=>({id:'P'+x+'_'+y,xMm:x,yMm:y,widthMm:20,depthMm:20,source:src})))};
 const members=g.frame.memberAssignments.map(m=>({memberId:m.id,objectId:m.objectId,materialId:m.materialId,sectionId:m.sectionId,sectionAxes:{x:'+y',y:'+z'},basis:src,section}));
 const request={project:g.project,combinationReport:pack.report,expectedReportSHA256:pack.reportSHA256,members};
 const reference=await buildBimCombinationRcReference(request),sectionSHA256=await hashJSON(section);
 const resistances=members.slice(0,-1).map((m,i)=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256,rule:'signed-linear-interaction',source:src,...Object.fromEntries(['Vy','Vz','T'].map((k,j)=>[k,{positive:i===0?1:100000*(j+1),negative:i===0?2:80000*(j+1),source:src}]))}));
 const raw={referenceRequest:request,expectedReferenceSHA256:reference.reportSHA256,resistances};
 if(previous)await assert.rejects(()=>buildBimRcSpanShearTorsion({...raw,referenceRequest:{...request,combinationReport:previous.report,expectedReportSHA256:previous.reportSHA256}}),/Stale/);
 else {const bad=structuredClone(raw);bad.resistances[0].objectId='WRONG';await assert.rejects(()=>buildBimRcSpanShearTorsion(bad),/host or section/);}
 const out=await buildBimRcSpanShearTorsion(raw),r=out.report;assert.equal(r.checks.length,members.length-1);assert.equal(r.coverage.filter(c=>c.shearTorsionStatus==='missing-explicit-resistance').length,1);assert.equal(await hashJSON(r),out.reportSHA256);
 let maxDiff=0,maxUtil=0,nonzero=0,failed=0;
 for(const m of r.checks){
  let worst=0;const resistance=resistances.find(v=>v.memberId===m.memberId);
  for(const c of pack.report.combinations.results){const e=c.result.frameMembers.find(v=>v.id===m.memberId).localEndForces;
   for(let j=0;j<=20;j++){const f=j/20,v=[(1-f)*e[1]-f*e[7],(1-f)*e[2]-f*e[8],-(1-f)*e[3]+f*e[9]];let u=0;for(const [k,i] of [['Vy',0],['Vz',1],['T',2]]){u+=v[i]>=0?v[i]/resistance[k].positive:-v[i]/resistance[k].negative;if(Math.abs(v[i])>1e-6)nonzero++;}worst=Math.max(worst,u);}
  }
  maxDiff=Math.max(maxDiff,Math.abs(worst-m.maxUtilization));assert.ok(Math.abs(worst-m.maxUtilization)<=1e-10*Math.max(1,worst));assert.equal(m.shearTorsionStatus,worst<=1?'within-supplied-rule':'requires-correction');if(worst>1)failed++;maxUtil=Math.max(maxUtil,worst);
 }
 assert.ok(failed>0&&nonzero>0);for(const k of ['wholeBuildingVerified','fullLengthVerified','engineeringApproved','regulatoryComplianceChecked','readyForConstruction','quantityRelease'])assert.equal(r[k],false);
 previous=pack;const row={nz,opened,memberCount:members.length,checked:r.checks.length,missing:1,failed,actionCount:r.checks.reduce((n,v)=>n+v.actions.length,0),nonzero,maxDiff,maxUtil,sourceRevision:r.sourceRevision,reportSHA256:out.reportSHA256};evidence.push(row);console.error(JSON.stringify(row));
}
assert.deepEqual(original,snapshot);console.log(JSON.stringify(evidence,null,2));
