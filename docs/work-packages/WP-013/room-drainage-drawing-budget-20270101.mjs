import assert from 'node:assert/strict';
import {createBimProject} from '../../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {hashJSON,sha256} from '../../../dist/core/production-data.js';
import {buildRoomDrainageDemandHandoff} from '../../../dist/core/plumbing/room-drainage-demand-handoff.js';
import {buildRoomDrainageQuantityHandoff} from '../../../dist/core/plumbing/room-drainage-quantity-handoff.js';
import {buildRoomDrainageDrawingBudgetHandoff,verifyRoomDrainageDrawingBudgetHandoff} from '../../../dist/core/plumbing/room-drainage-drawing-budget.js';
import {inspectDrainageSegment} from '../../../dist/core/project-tasks/gravity-drainage-production.js';
const source='Explicit public synthetic input, not a standard';
async function fixture(use,delta=0,missing=false,blocked=false,unmapped=false){
 const residential=use==='residential',n=residential?2:4;
 const p=createBimProject({id:'synthetic-'+use,name:'Synthetic '+use,floorCount:n,width:residential?28:36,depth:residential?18:24});p.brief.use=use;
 p.bim.systems.push({id:'waste',name:'Waste',discipline:'plumbing',description:source},{id:'air',name:'Air',discipline:'mechanical',description:source});
 // Residential independent parallel branches; office has different lengths, diameters and orientation.
 for(const [i,l] of p.levels.entries()){
  const start=residential?[2,2,2]:[4,3,2.4],end=residential?[5+i+(i===0?delta:0),2,1.9]:[4,7+i+(i===0?delta:0),2.3];
  p.bim.elements.push({id:'pipe-'+i,name:'Pipe '+i,category:'pipe',levelId:l.id,systemId:'waste',geometry:{kind:'segment',section:'circle',start,end,diameter:residential?.1:.12,wallThickness:.005}});
  if(i===0)p.bim.elements.push({id:'duct-review',name:'Duct review',category:'duct',levelId:l.id,systemId:'air',geometry:{kind:'segment',section:'circle',start:residential?[4,1,2.1]:[3,6,2.5],end:residential?[4,3,2.1]:[5,6,2.5],diameter:.2,wallThickness:.001}});
 }
 if(delta)p.revision++;
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project),nodes=[],pipes=[],hydraulics=[],otherInflows=[],rates=[];
 for(const o of project.bim.elements.filter(o=>o.category==='pipe')){
  const g=inspectDrainageSegment(project,o),a=o.id+'-a',b=o.id+'-b';
  nodes.push({nodeId:a,buildingId:g.building.id,positionM:g.start,kind:'junction',source},{nodeId:b,buildingId:g.building.id,positionM:g.end,kind:'outlet',source});pipes.push({objectId:o.id,from:a,to:b,direction:'start-to-end',geometrySource:source,serviceSource:source});hydraulics.push({objectId:o.id,manningN:.012,roughnessSource:source,maxFillRatio:.5,fillLimitSource:source});otherInflows.push({nodeId:a,flowM3s:.0001,confirmed:true,source},{nodeId:b,flowM3s:0,confirmed:true,source});
  if(o.id!=='pipe-1')rates.push({objectId:o.id,objectSHA256:await hashJSON(o),unitRate:20,priceSource:source,priceDate:'2027-01-01'});
 }
 if(blocked)nodes.find(n=>n.nodeId==='pipe-0-b').positionM[0]+=.02;
 if(unmapped){
  for(const list of [pipes,hydraulics])list.splice(list.findIndex(v=>v.objectId==='pipe-1'),1);
  for(const list of [nodes,otherInflows])for(let i=list.length-1;i>=0;i--)if(list[i].nodeId.startsWith('pipe-1-'))list.splice(i,1);
 }
 const rooms=[...project.spaces,...(project.bim.authoring?.rooms??[])].map(r=>({spaceId:r.id,levelId:r.levelId,applicability:'not-applicable',nodeId:null,flowM3s:null,confirmed:true,source}));
 const drainageRaw={project,expectedProjectSHA256,sourceRevision:String(project.revision),topology:{source,nodes,pipes,endpointToleranceM:.001},conditions:['normal','peak'].map(conditionId=>({conditionId,conditionSource:source,rooms,otherInflows:otherInflows.map(v=>({...v,flowM3s:conditionId==='peak'?2*v.flowM3s:v.flowM3s})),hydraulics}))};
 const drainageReceipt=await buildRoomDrainageDemandHandoff(drainageRaw),quantityReceipt=await buildRoomDrainageQuantityHandoff(drainageRaw,drainageReceipt);
 const allowances=[];for(const object of project.bim.elements){if(missing&&object.id==='duct-review')continue;const level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level.buildingId),system=project.bim.systems.find(s=>s.id===object.systemId);allowances.push({objectId:object.id,objectContextSHA256:await hashJSON({object,level,building,system}),radialAllowanceM:0,source});}
 return {request:{kind:'room-drainage',raw:drainageRaw,drainageReceipt,quantityReceipt,currency:'CNY',rates},spaceInput:{project,expectedProjectSHA256,allowances},clearanceRequirements:[{pipeId:'pipe-0',otherId:'duct-review',minimumGapM:.15,source}],cuts:[{buildingId:project.buildings[0].id,axis:residential?'x':'y',positionM:residential?4:6}]};
}
for(const use of ['residential','office']){
 const a=await fixture(use),b=await fixture(use,2),orig=await hashJSON(a),n=use==='residential'?2:4,L=use==='residential'?3:4;
 const before=await buildRoomDrainageDrawingBudgetHandoff(a),after=await buildRoomDrainageDrawingBudgetHandoff(b);
 assert.equal(before.physicalRows.length,n);assert.equal(before.coverage.conditionRows,2*n);assert.equal(before.coverage.unpricedCount,1);assert.equal(before.coverage.totalCost,null);
 assert.equal(before.files.filter(f=>f.name.endsWith('.dxf')).length,after.files.filter(f=>f.name.endsWith('.dxf')).length);
 const costDelta=20*(Math.hypot(L+2,.1)-Math.hypot(L,.1));assert.ok(Math.abs(after.coverage.knownCost-before.coverage.knownCost-costDelta)<1e-8);
 for(const r of before.physicalRows.slice(1))assert.deepEqual(after.physicalRows.find(x=>x.objectId===r.objectId),r);
 const cap=(d,L)=>Math.PI*d*d/8*(d/4)**(2/3)*Math.sqrt(.1/L)/.012,d=use==='residential'?.09:.11;
 const capacities=[a,b].map(v=>v.request.drainageReceipt.continuity.batch.conditions[0].rows.find(r=>r.objectId==='pipe-0').capacityM3s);
 assert.ok(Math.abs(capacities[0]-cap(d,L))<1e-12);assert.ok(Math.abs(capacities[1]-cap(d,L+2))<1e-12);
 for(const x of [a,b])for(const c of x.request.drainageReceipt.continuity.ledgers)assert.ok(Math.abs(c.globalDemandResidualM3s)<1e-12);
 for(const f of after.fileIndex)assert.equal(f.sha256,await sha256(after.files.find(x=>x.name===f.name).content));
 await verifyRoomDrainageDrawingBudgetHandoff(b,after);await assert.rejects(()=>verifyRoomDrainageDrawingBudgetHandoff(b,before),/stale or altered/);
 const mixed=structuredClone(b);mixed.spaceInput=structuredClone(a.spaceInput);await assert.rejects(()=>buildRoomDrainageDrawingBudgetHandoff(mixed),/incompatible project associations/);
 const snapshot=structuredClone(b),pending=verifyRoomDrainageDrawingBudgetHandoff(snapshot,after);snapshot.cuts[0].positionM+=1;assert.deepEqual(await pending,after);
 const tampered=structuredClone(after);tampered.files.find(f=>f.name.endsWith('.dxf')).content+=' ';await assert.rejects(()=>verifyRoomDrainageDrawingBudgetHandoff(b,tampered),/stale or altered/);
 const missing=await buildRoomDrainageDrawingBudgetHandoff(await fixture(use,2,true));assert.ok(missing.physicalRows[0].clearanceStatuses.some(s=>s.startsWith('blocked')||s.startsWith('potential-bare')));assert.equal(missing.coverage.knownCost,after.coverage.knownCost);
 assert.equal(await hashJSON(a),orig);assert.equal(after.engineeringApproved,false);
 console.log(JSON.stringify({use,n,conditionRows:after.coverage.conditionRows,unpriced:after.coverage.unpricedCount,dxf:after.files.filter(f=>f.name.endsWith('.dxf')).length,files:after.files.length,knownBefore:before.coverage.knownCost,knownAfter:after.coverage.knownCost,capacityBefore:capacities[0],capacityAfter:capacities[1],unchanged:n-1,staleRejected:true,tamperedRejected:true,missingAllowanceIsolated:true}));
}

for(const use of ['residential','office']){
 const a=await fixture(use,0,false,true),r=await buildRoomDrainageDrawingBudgetHandoff(a);
 console.log(JSON.stringify({use,coverage:r.coverage,rows:r.physicalRows.map(v=>({id:v.objectId,status:v.status,quantityM:v.quantityM,unitRate:v.unitRate,amount:v.amount}))}));
 assert.deepEqual(r.coverage.blockedMappedPipeIds,['pipe-0']);
 assert.deepEqual(r.coverage.missingRatePipeIds,['pipe-1']);
 assert.equal(r.coverage.unpricedCount,2);
 assert.deepEqual(r.coverage.reviewOnlyPipeIds,[]);
 assert.deepEqual(r.physicalRows.find(v=>v.objectId==='pipe-0').quantityIssues,['topology-geometry-invalid']);
 assert.equal(r.physicalRows.find(v=>v.objectId==='pipe-0').unitRate,20);
 assert.equal(r.physicalRows.find(v=>v.objectId==='pipe-0').amount,null);
 const healthy=await buildRoomDrainageDrawingBudgetHandoff(await fixture(use));
 for(const v of r.physicalRows.filter(v=>v.objectId!=='pipe-0'))assert.deepEqual(v,healthy.physicalRows.find(x=>x.objectId===v.objectId));
 const L=use==='residential'?3:4;
 assert.ok(Math.abs(healthy.coverage.knownCost-r.coverage.knownCost-20*Math.hypot(L,.1))<1e-8);
 const tampered=structuredClone(r);tampered.coverage.blockedMappedPipeIds=[];await assert.rejects(()=>verifyRoomDrainageDrawingBudgetHandoff(a,tampered),/stale or altered/);
 await verifyRoomDrainageDrawingBudgetHandoff(a,r);
 console.log(JSON.stringify({use,blocked:r.coverage.blockedMappedPipeIds,missingRate:r.coverage.missingRatePipeIds,knownCost:r.coverage.knownCost,unrelated:r.physicalRows.length-1,blockedCostDelta:healthy.coverage.knownCost-r.coverage.knownCost,reviewOnly:r.coverage.reviewOnlyPipeIds,verified:true}));
}

for(const use of ['residential','office']){
 const a=await fixture(use,0,false,false,true),r=await buildRoomDrainageDrawingBudgetHandoff(a);
 assert.deepEqual(r.coverage.reviewOnlyPipeIds,['pipe-1']);
 assert.deepEqual(r.coverage.blockedMappedPipeIds,[]);
 assert.deepEqual(r.coverage.missingRatePipeIds,[]);
 assert.equal(r.coverage.reviewPipeCount,r.coverage.mappedPipeCount+1);
 assert.equal(r.coverage.totalCost,null);
 assert.ok(!r.physicalRows.some(v=>v.objectId==='pipe-1'));
 await verifyRoomDrainageDrawingBudgetHandoff(a,r);
 console.log(JSON.stringify({use,unmappedReview:r.coverage.reviewOnlyPipeIds,mapped:r.coverage.mappedPipeCount,review:r.coverage.reviewPipeCount,verified:true}));
}
