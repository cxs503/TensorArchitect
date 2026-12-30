import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {runPreparedBimBuildingCombinations} from '../../dist/core/structural/bim-building-load-combinations.js';
import {buildBimCombinationRcReference} from '../../dist/core/structural-detailing/rc-bim-combination-reference.js';
import {buildBimRcHoopReference} from '../../dist/core/structural-detailing/rc-bim-hoop-reference.js';
import {buildBimRcCageReference} from '../../dist/core/structural-detailing/rc-bim-cage-reference.js';
import {buildBimRcJointReference} from '../../dist/core/structural-detailing/rc-bim-joint-reference.js';
import {buildBimRcConnectionBatch} from '../../dist/core/structural-detailing/rc-bim-connection-batch.js';
import {reviewExplicitStraightAnchorage,reviewExplicitStraightLap,buildExplicitConnectionReceipt} from '../../dist/core/structural-detailing/rc-shared-joint-review.js';
const source='Public synthetic explicit conditions; no design approval';
// Independent synthetic grids, adapted from the existing joint reference regression.
async function input(nz,dx,dy){
 const p=createBimDemoProject({id:`SYNTHETIC-BATCH-${nz}`}), template=p.bim.elements.find(o=>o.category==='foundation'),level=p.levels[0], E=30e9,h=3,t=.15;
 const b=p.buildings[0];Object.assign(b,{x:0,y:0,width:3*dx,depth:3*dy});p.levels=Array.from({length:nz},(_,i)=>({...level,id:`L${i}`,name:`Synthetic level ${i}`,elevation:h*i,height:h+t,slabThickness:t}));
 p.spaces=[];p.walls=[];p.openings=[];p.bim.elements=[];p.bim.assignments=[];p.bim.authoring={schemaVersion:1,grids:[],nodes:[{id:'A',name:'A',buildingId:b.id,x:0,y:0},{id:'X',name:'X',buildingId:b.id,x:3*dx,y:0},{id:'Y',name:'Y',buildingId:b.id,x:0,y:3*dy}],walls:[],openings:[],rooms:[],slabs:[],constraints:[]};
 const memberAssignments=[],nodeConditions=[],nodalLoads=[],plates=[],walls=[],footings=[];const node=(x,y,z)=>`N${x}_${y}_${z}`,pos=(x,y,z)=>[dx*x,dy*y,h*z];
 function element(id,category,levelId,geometry){p.bim.elements.push({...structuredClone(template),id,name:id,category,typeId:'TYPE-'+category.toUpperCase(),levelId,geometry});}
 function member(id,a,c,levelId,z,category,localY){const local=q=>[q[0],q[1],q[2]-h*z];element(id,category,levelId,{kind:'segment',start:local(pos(...a)),end:local(pos(...c)),section:'rectangle',width:.4,height:.4,wallThickness:0});memberAssignments.push({id,objectId:id,from:node(...a),to:node(...c),orientation:'forward',connectionSource:source,materialId:'M',sectionId:'S',localY});}
 for(let z=0;z<=nz;z++)for(let y=0;y<4;y++)for(let x=0;x<4;x++){
  const id=node(x,y,z);nodeConditions.push({id,restraints:Array(6).fill(!z),supportSource:source});
  if(z){nodalLoads.push({nodeId:id,forces:[0,0,-10000],moments:[0,0,0]});member('C'+id,[x,y,z-1],[x,y,z],`L${z-1}`,z-1,'column',[1,0,0]);if(x)member('X'+id,[x-1,y,z],[x,y,z],`L${z-1}`,z-1,'beam',[0,0,1]);if(y)member('Y'+id,[x,y-1,z],[x,y,z],`L${z-1}`,z-1,'beam',[0,0,1]);}
  else {const objectId='BASE'+id;element(objectId,'foundation','L0',{kind:'box',x:x*dx-1,y:y*dy-1,z:-.5,width:2,depth:2,height:.5,rotation:0});footings.push({id:'F'+id,objectId,nodeId:id,subgradeModulusNPerM3:40e6,source,geometrySource:source,referencePlane:'top'});}
 }
 for(let z=1;z<=nz;z++){
  const objectId='SLAB'+z;element(objectId,'slab',`L${z-1}`,{kind:'extrusion',profile:[[0,0],[3*dx,0],[3*dx,3*dy],[0,3*dy]],holes:[],height:t,z:h-t/2});
  const connections=[],nodeConditions=[],cellLoads=[];
  for(let y=0;y<4;y++)for(let x=0;x<4;x++){const id=`N${x}:${y}`;nodeConditions.push({id,fixed:[false,false,false],supportSource:source});connections.push({surfaceNodeId:id,frameNodeId:node(x,y,z),source});if(x<3&&y<3)cellLoads.push({id:`E${x}:${y}`,pressurePa:2000,source});}
  plates.push({id:'P'+z,objectId,source,connections,parameters:{gridX:[0,1/3,2/3,1],gridY:[0,1/3,2/3,1],EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,sources:{geometry:source,material:source,foundation:source,shearCorrection:source},nodeConditions,cellLoads}});
  for(const axis of ['X','Y']){const objectId='W'+axis+z,nodes=[],connections=[];p.bim.authoring.walls.push({id:objectId,name:objectId,levelId:`L${z-1}`,startNodeId:'A',endNodeId:axis,thickness:t,heightMode:'fixed',height:h,materialId:'MAT-CONCRETE',kind:'internal'});for(let j=0;j<2;j++)for(let i=0;i<4;i++){const id=`W${i}:${j}`;nodes.push({id,fixed:[z===1&&j===0,z===1&&j===0],force:[0,0],supportSource:source,loadSource:source});connections.push({surfaceNodeId:id,frameNodeId:axis==='X'?node(i,0,z-1+j):node(0,i,z-1+j),source});}walls.push({id:objectId,objectId,source,connections,parameters:{subdivisionsU:3,subdivisionsV:1,EPa:E,nu:.2,sources:{geometry:source,material:source,mesh:source},nodes,openingSources:[]}});}
 }
 const project=normalizeBuildingProject(p);return {project,expectedProjectSHA256:await hashJSON(project),partialScopeSource:source,frame:{modelId:'GRID',basis:{source},memberAssignments,nodeConditions,materials:[{id:'M',E,G:12.5e9,source,density:2500}],sections:[{id:'S',A:.16,Iy:.0021333333333333334,Iz:.0021333333333333334,J:.0036,source}],loadCases:[{id:'G',source,nodalLoads}]},plates,walls,footings};
}
const arg=process.argv[2];assert.match(arg,/^--storeys=[23]$/);const nz=Number(arg.at(-1)),dx=nz===2?2.5:3,dy=nz===2?3.5:3;
const original=await input(nz,dx,dy),snapshot=structuredClone(original),evidence=[];let previous;
const keys=['nodeId','memberId','objectId','end','barId','caseId','caseModelSHA256','bindingSHA256','actionSHA256'];const identity=v=>Object.fromEntries(keys.map(k=>[k,v[k]]));
for(const opened of [false,true]){
 const start=performance.now();
 const g=structuredClone(original);if(opened){g.project.revision++;g.project.bim.elements.find(v=>v.id==='SLAB'+nz).geometry.holes=[[[dx,dy],[dx,2*dy],[2*dx,2*dy],[2*dx,dy]]];g.plates.at(-1).parameters.cellLoads=g.plates.at(-1).parameters.cellLoads.filter(v=>v.id!=='E1:1');g.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(g.project));}
 const q=structuredClone(g);q.frame.loadCases[0].id='Q';for(const n of q.frame.loadCases[0].nodalLoads)n.forces[2]=-3000;for(const p of q.plates)for(const e of p.parameters.cellLoads)e.pressurePa=500;
 const combinations=[[1,1],[1.2,1.5]].map(([a,b],i)=>({id:'C'+i,source,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}));
 const pack=await runPreparedBimBuildingCombinations({expectedProjectSHA256:g.expectedProjectSHA256,cases:[{id:'G',source,input:g},{id:'Q',source,input:q}],combinations});assert.equal(pack.report.status,'candidate-combinations-solved');
 const solvedAt=performance.now();
 const section={widthMm:400,depthMm:400,source,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source},patches:[-140,140].flatMap(x=>[-140,140].map(y=>({id:'P'+x+'_'+y,xMm:x,yMm:y,widthMm:20,depthMm:20,source})))};
 const members=g.frame.memberAssignments.filter(m=>/^[XY]N[123]_[0123]_1$/.test(m.id)).slice(0,12).map(m=>({memberId:m.id,objectId:m.objectId,materialId:m.materialId,sectionId:m.sectionId,sectionAxes:{x:'+y',y:'+z'},basis:source,section}));assert.equal(members.length,12);
 const referenceRequest={project:g.project,combinationReport:pack.report,expectedReportSHA256:pack.reportSHA256,members},reference=await buildBimCombinationRcReference(referenceRequest),sectionSHA256=await hashJSON(section);
 const lengthUm=new Map(members.map(m=>{const geo=g.project.bim.elements.find(o=>o.id===m.objectId).geometry;return [m.memberId,Math.round(Math.hypot(...geo.end.map((v,i)=>v-geo.start[i]))*1e6)];}));
 const hoopMembers=members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256,geometry:{diameterMm:10,coverMm:30,innerRadiusMm:20,densityKgM3:7850,surfaceChordToleranceMm:.5,radialSides:8,geometrySource:source,densitySource:source},steel:{yieldMPa:400,effectiveStressMPa:300,source},truss:{leverArmXmm:300,leverArmYmm:300,cotTheta:1,source},stations:{endCoverUm:30000,minimumClearGapUm:20000,firstCenterUm:50000,lastCenterUm:lengthUm.get(m.memberId)-50000,source},candidates:[{id:'P100',maximumPitchUm:100000,source}]}));
 const hoopRequest={referenceRequest,reference,expectedReferenceSHA256:reference.reportSHA256,hoopMembers},hoopReference=await buildBimRcHoopReference(hoopRequest);
 const assignments=hoopMembers.map(h=>({memberId:h.memberId,objectId:h.objectId,sectionSHA256,bars:section.patches.map(p=>({id:p.id,xMm:p.xMm,yMm:p.yMm,diameterMm:Math.sqrt(1600/Math.PI)})),geometry:{sideCoverMm:30,startCoverMm:40,endCoverMm:40,minimumGapMm:20,densityKgM3:7850,sides:8,geometrySource:source,densitySource:source,clearanceSource:source},minimumLinkGapMm:2}));
 const cageRequest={hoopRequest,hoopReference,expectedHoopSHA256:hoopReference.reportSHA256,assignments},cagePackage=await buildBimRcCageReference(cageRequest);
 const out=await buildBimRcJointReference({cageRequest,cagePackage,expectedManifestSHA256:cagePackage.manifestSHA256}),r=out.report;
 const jointAt=performance.now();
 const stress=r.barStressReferences.filter(v=>v.status==='nominal-bar-stress-reference');assert.ok(stress.length>128);
 const common={reviewSHA256:out.reviewSHA256,sourceRevision:r.sourceRevision,combinationResultSHA256:r.combinationResultSHA256,conditionsReviewed:true,demandSource:'Synthetic independently prescribed physical station force',geometrySource:source};const limits={bondMPa:2,steelMPa:400,minimumLengthMm:100,source};
 const requests=stress.map((v,i)=>({id:'anchor-'+i,mode:'anchorage',request:{...identity(v),...common,limits:i===1?null:limits,demandSignedN:10000,loadedStationMm:0,direction:1,concreteRangeMm:[0,i===0?10:300]}}));
 const findBar=v=>{const e=r.joints.find(j=>j.nodeId===v.nodeId).ends.find(e=>e.memberId===v.memberId&&e.end===v.end);return {e,b:e.bars.find(b=>b.barId===v.barId)};};
 let pair;for(const a of stress){for(const b of stress){if(a.nodeId!==b.nodeId||a.caseId!==b.caseId||a.memberId===b.memberId)continue;const A=findBar(a),B=findBar(b);const dot=A.e.direction.reduce((s,v,i)=>s+v*B.e.direction[i],0);const delta=B.b.pointMm.map((v,i)=>v-A.b.pointMm[i]);const d=delta.reduce((s,v,i)=>s+v*A.e.direction[i],0);const spacing=Math.hypot(...delta.map((v,i)=>v-d*A.e.direction[i]))-(a.diameterMm+b.diameterMm)/2;if(dot<-.999999&&spacing>1){pair=[a,b,spacing];break;}}if(pair)break;}
 assert.ok(pair,'opposite straight bars required');const [a,b,spacing]=pair;
 const lap={...common,barA:identity(a),barB:identity(b),concreteSource:source,spacingSource:source,limitsA:limits,limitsB:limits,demandSignedN:10000,concreteRangeMm:[-1000,1000],minimumClearSpacingMm:0,maximumClearSpacingMm:1000};requests.push({id:'lap-no-overlap',mode:'lap',request:lap},{id:'lap-missing',mode:'lap',request:{...lap,limitsB:null}});
 const batchArgs={report:r,expectedReviewSHA256:out.reviewSHA256,requests},batchStart=performance.now(),batch=await buildBimRcConnectionBatch(batchArgs),batchMs=performance.now()-batchStart,s=batch.summary;assert.equal(await hashJSON(s),batch.batchSHA256);assert.equal(s.counts.requested,requests.length);assert.equal(s.counts.screenFail,2);assert.equal(s.counts.blocked,2);assert.equal(s.counts.screenPass,stress.length-2);assert.ok(batch.receipts.length>1);assert.equal(s.members.length,g.frame.memberAssignments.length);assert.equal(s.joints.length,r.joints.length);assert.equal(s.bars.filter(v=>!v.requests.length).length,0);
 const entries=batch.receipts.flatMap(v=>v.receipt.entries);let maxLengthErrorMm=0;for(const [i,v] of stress.entries()){if(i===1)continue;const c=entries[i].result.screen.checks[0];const required=Math.max(100,10000/(Math.PI*v.diameterMm*2));maxLengthErrorMm=Math.max(maxLengthErrorMm,Math.abs(required-c.requiredLengthMm));assert.ok(Math.abs(required-c.requiredLengthMm)<1e-9);assert.equal(c.availableLengthMm,i===0?10:300);}
 // The public single-request path independently validates the entire report.
 for(const i of [0,2,stress.length-1,requests.length-2]){
  const item=requests[i],fn=item.mode==='anchorage'?reviewExplicitStraightAnchorage:reviewExplicitStraightLap;
  assert.deepEqual(entries[i].result,await fn({report:r,reviewSHA256:out.reviewSHA256,request:item.request}));
 }
 const bad=structuredClone(r);bad.sourceRevision++;
 await assert.rejects(()=>buildExplicitConnectionReceipt({report:bad,reviewSHA256:out.reviewSHA256,requests:[requests[0]]}),/Stale/);
 await assert.rejects(()=>reviewExplicitStraightAnchorage({report:bad,reviewSHA256:out.reviewSHA256,request:requests[0],verified:true}),/Stale/);
 const forgedHash=await hashJSON(bad);
 await assert.rejects(()=>buildExplicitConnectionReceipt({report:bad,reviewSHA256:forgedHash,requests:[requests[0]]}),/Mixed/);
 const lapResult=entries.at(-2).result.screen;assert.equal(lapResult.pass,false);assert.equal(lapResult.effectiveRangeMm,null);assert.ok(Math.abs(lapResult.clearSpacingMm-spacing)<1e-9);
 await assert.rejects(()=>buildBimRcConnectionBatch({...batchArgs,requests:[...requests,requests[0]]}),/duplicate/);if(previous)await assert.rejects(()=>buildBimRcConnectionBatch({...batchArgs,requests:previous}),/Mixed/);previous=requests;
 for(const k of ['engineeringApproved','readyForConstruction','quantityRelease','anchorageVerified','continuityVerified','wholeBuildingVerified'])assert.equal(s[k],false);
 const record={nz,opened,solveMs:Math.round(solvedAt-start),jointPipelineMs:Math.round(jointAt-solvedAt),batchMs:Math.round(batchMs),totalMs:Math.round(performance.now()-start),standaloneEqual:4,sourceNegative:3,frameMembers:s.members.length,mapped:members.length,joints:s.joints.length,missingJoints:s.joints.filter(j=>j.missingGeometry.length).length,stressRows:stress.length,receipts:batch.receipts.length,counts:s.counts,maxLengthErrorMm,lapClearSpacingMm:spacing,lapOverlapMm:0,batchSHA256:batch.batchSHA256};evidence.push(record);console.error(JSON.stringify(record));
}
assert.deepEqual(original,snapshot);console.log(JSON.stringify(evidence,null,2));
