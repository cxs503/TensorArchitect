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
if(process.argv.includes('--rc')){
 const {runGridRcReference}=await import('./grid-rc-reference.mjs');await runGridRcReference(input);
}else if(process.argv.includes('--combinations')){
const evidence=[];const factors=[[1,1],[1.2,1.5]];
for(const [nz,dx,dy] of [[2,2.5,3.5],[3,3,3]]){
 const original=await input(nz,dx,dy),snapshot=structuredClone(original),records=[];
 for(const opened of [false,true]){
  const g=structuredClone(original);
  if(opened){g.project.revision++;g.project.bim.elements.find(v=>v.id==='SLAB'+nz).geometry.holes=[[[dx,dy],[dx,2*dy],[2*dx,2*dy],[2*dx,dy]]];g.plates.at(-1).parameters.cellLoads=g.plates.at(-1).parameters.cellLoads.filter(v=>v.id!=='E1:1');g.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(g.project));}
  const q=structuredClone(g);q.frame.loadCases[0].id='Q';for(const n of q.frame.loadCases[0].nodalLoads)n.forces[2]=-3000;
  for(const p of q.plates)for(const e of p.parameters.cellLoads)e.pressurePa=500;
  const cases=[{id:'G',source:src,input:g},{id:'Q',source:src,input:q}];
  const req={expectedProjectSHA256:g.expectedProjectSHA256,cases,combinations:factors.map(([a,b],i)=>({id:`C${i}`,source:src,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}))};
  const raw=structuredClone(req),pack=await runPreparedBimBuildingCombinations(req),r=pack.report;assert.equal(r.status,'candidate-combinations-solved',JSON.stringify(r.gaps));assert.deepEqual(req,raw);assert.equal(r.engineeringApproved,false);assert.equal(r.wholeBuildingVerified,false);assert.equal(pack.reportSHA256,await hashJSON(JSON.parse(pack.files['combination-report.json'])));
  const actualPrimitive=await Promise.all(cases.map(c=>runPreparedBimBuilding(c.input)));const area=(nz*9-Number(opened))*dx*dy,expectedG=nz*16*10000+area*2000,expectedQ=nz*16*3000+area*500;
  const combinations=r.combinations.results.map((c,i)=>{const [a,b]=factors[i],expected=a*expectedG+b*expectedQ,actual=c.result.footings.reduce((sum,f)=>sum+f.centerReaction[0],0);assert.ok(Math.abs(actual-expected)<1e-6);const audit=r.independentWrenchAudits.find(v=>v.combinationId===c.id);assert.ok(Math.max(audit.relativeForceError,audit.relativeMomentError)<=1e-8);
   const m0=new Map(actualPrimitive[0].result.result.frameMembers.map(v=>[v.id,v])),m1=new Map(actualPrimitive[1].result.result.frameMembers.map(v=>[v.id,v]));let max=0,count=0;for(const m of c.result.frameMembers){for(let j=0;j<12;j++){const ref=a*m0.get(m.id).localEndForces[j]+b*m1.get(m.id).localEndForces[j];const err=Math.abs(m.localEndForces[j]-ref)/Math.max(1,Math.abs(ref));max=Math.max(max,err);count++;}}assert.ok(max<=1e-7,`superposition residual ${max}`);return {id:c.id,expectedN:expected,actualN:actual,forceError:audit.relativeForceError,momentError:audit.relativeMomentError,endActionComponents:count,maxSuperpositionError:max};});
  const expectedActionRows=[['projectSHA256','sourceRevision','combinationResultSHA256','combinationId','analysisModelSHA256','memberId','objectId','fromNodeId','toNodeId','localAxesJSON','Fx1N','Fy1N','Fz1N','Mx1Nm','My1Nm','Mz1Nm','Fx2N','Fy2N','Fz2N','Mx2Nm','My2Nm','Mz2Nm']];
  for(const c of r.combinations.results)for(const m of c.result.frameMembers)expectedActionRows.push([r.projectSHA256,r.sourceRevision,r.combinationResultSHA256,c.id,c.result.modelSHA256,m.id,m.objectId,m.from,m.to,JSON.stringify(m.localAxes),...m.localEndForces]);
  assert.equal(pack.files['frame-combination-actions.csv'],csv(expectedActionRows));
  assert.equal(expectedActionRows.length-1,2*nz*40);
  assert.ok(pack.files['frame-control-actions.csv'].includes(g.expectedProjectSHA256));records.push({opened,projectSHA256:g.expectedProjectSHA256,reportSHA256:pack.reportSHA256,combinations,coverage:r.primitiveCases[0].coverage.mapped.length,unmapped:r.primitiveCases[0].coverage.unmapped.length});
  if(opened){const bad=structuredClone(req);bad.cases[1].input.expectedProjectSHA256=original.expectedProjectSHA256;await assert.rejects(()=>runPreparedBimBuildingCombinations(bad),/Mixed BIM/);const missing=structuredClone(req);missing.combinations[0].factors.pop();await assert.rejects(()=>runPreparedBimBuildingCombinations(missing),/factor coverage/);}
 }
 for(let i=0;i<2;i++){const [a,b]=factors[i];assert.ok(Math.abs(records[0].combinations[i].actualN-records[1].combinations[i].actualN-dx*dy*(2000*a+500*b))<1e-6);}assert.deepEqual(original,snapshot);evidence.push({nz,dx,dy,records,negative:['mixed revision','missing factor'],thresholds:{forceN:1e-6,wrench:1e-8,actionSuperposition:1e-7}});
}
console.log(JSON.stringify(evidence,null,2));
}else{
const evidence=[];
for(const [nz,dx,dy] of [[2,2.5,3.5],[3,3,3]]){
 const q=await input(nz,dx,dy),saved=structuredClone(q),a=await runPreparedBimBuilding(q);
 assert.equal(a.status,'candidate-solved',JSON.stringify(a.gaps));assert.equal(a.prepared.length,nz*43+16);assert.equal(a.unmapped.length,nz);assert.ok(a.unmapped.every(o=>o.source==='base'));assert.equal(a.wholeBuildingVerified,false);
 const rev=structuredClone(q);rev.project.revision++;rev.project.bim.elements.find(v=>v.id==='SLAB'+nz).geometry.holes=[[[dx,dy],[dx,2*dy],[2*dx,2*dy],[2*dx,dy]]];rev.plates.at(-1).parameters.cellLoads=rev.plates.at(-1).parameters.cellLoads.filter(v=>v.id!=='E1:1');
 await assert.rejects(()=>runPreparedBimBuilding(rev),/Stale/);rev.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(rev.project));
 const b=await runPreparedBimBuilding(rev);assert.equal(b.status,'candidate-solved',JSON.stringify(b.gaps));assert.equal(b.prepared.length,a.prepared.length);assert.deepEqual(b.unmapped,a.unmapped);assert.notEqual(b.staticRequest.expectedModelSHA256,a.staticRequest.expectedModelSHA256);
 const am=new Map(a.prepared.map(v=>[v.objectId,v])),bm=new Map(b.prepared.map(v=>[v.objectId,v]));for(const [id,v] of am){if(id==='SLAB'+nz){assert.ok(Math.abs(v.areaM2-bm.get(id).areaM2-dx*dy)<1e-8);assert.notEqual(v.modelSHA256,bm.get(id).modelSHA256);}else assert.deepEqual(v,bm.get(id));}
 const expected=nz*(16*10000+9*dx*dy*2000),removed=dx*dy*2000;
 const checks=[];for(const [out,ref] of [[a,expected],[b,expected-removed]]){const s=out.result.result,actual=s.footings.reduce((sum,f)=>sum+f.centerReaction[0],0),e=s.execution,maxResidual=Math.max(e.freeBackwardError,e.forceResidual,e.momentResidual,e.energyResidual);assert.ok(Math.abs(actual-ref)<1e-6);assert.ok(maxResidual<=1e-8);assert.equal(out.engineeringApproved,false);checks.push({expectedN:ref,reactionN:actual,maxResidual});}
 const reports=[];for(const [v,run,ref] of [[q,a,expected],[rev,b,expected-removed]]){const pack=await runBimBuildingCalculationReport(v),r=pack.report;assert.equal(r.status,'candidate-solved');assert.equal(r.projectSHA256,run.projectSHA256);assert.equal(r.modelSHA256,run.staticRequest.expectedModelSHA256);assert.equal(r.sourceRevision,v.project.revision);assert.equal(r.wholeBuildingVerified,false);assert.ok(Math.abs(r.independentVerticalBalance.supportVerticalN-ref)<1e-6);assert.equal(pack.reportSHA256,await hashJSON(JSON.parse(pack.files['calculation-report.json'])));assert.ok(pack.files['frame-members.csv'].includes(r.modelSHA256));assert.ok(pack.files['frame-nodes.csv'].includes(r.modelSHA256));reports.push({revision:r.sourceRevision,reportSHA256:pack.reportSHA256,modelSHA256:r.modelSHA256,files:Object.keys(pack.files).sort()});}
 assert.notEqual(reports[0].reportSHA256,reports[1].reportSHA256);
 const f0=a.result.result.frameMembers,f1=b.result.result.frameMembers,base=f0.filter(v=>v.id.startsWith('C')&&v.id.endsWith('_1'));const changed=base.filter(v=>Math.abs(v.localEndForces[0]-f1.find(w=>w.id===v.id).localEndForces[0])>1e-6).length;assert.ok(changed>0);
 const bad=structuredClone(rev);bad.plates.at(-1).connections[0].frameNodeId='N0_0_0';const blocked=await runPreparedBimBuilding(bad);assert.equal(blocked.status,'blocked');assert.equal(blocked.result,null);
 const missing=structuredClone(rev);missing.plates.at(-1).parameters.cellLoads.pop();const blocked2=await runPreparedBimBuilding(missing);assert.equal(blocked2.status,'blocked');assert.equal(blocked2.result,null);assert.ok(blocked2.gaps.some(v=>v.objectId==='SLAB'+nz));
 const unsourced=structuredClone(rev);delete unsourced.partialScopeSource;const blocked3=await runPreparedBimBuilding(unsourced);assert.equal(blocked3.status,'blocked');assert.equal(blocked3.result,null);assert.ok(blocked3.gaps.some(v=>v.category==='coverage'));
 assert.deepEqual(q,saved);evidence.push({storeys:nz,dx,dy,frameMembers:q.frame.memberAssignments.length,frameNodes:q.frame.nodeConditions.length,plates:q.plates.length,walls:q.walls.length,footings:q.footings.length,mapped:a.prepared.length,unmapped:a.unmapped,changedBaseColumns:changed,removedAreaM2:dx*dy,checks,reports,negative:['stale hash','wrong floor tie','missing plate load','unapproved partial scope']});
}
console.log(JSON.stringify(evidence,null,2));
}
