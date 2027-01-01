import assert from 'node:assert/strict';
import {createBimProject} from '../../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {hashJSON} from '../../../dist/core/production-data.js';
import {buildRoomDrainageDemandHandoff} from '../../../dist/core/plumbing/room-drainage-demand-handoff.js';
import {buildRoomDrainageQuantityHandoff} from '../../../dist/core/plumbing/room-drainage-quantity-handoff.js';
import {buildNativeMepQuantityBudget,reconcileNativeMepMappedPipeBudget} from '../../../dist/core/plumbing/room-mep-quantity-budget.js';
import {inspectDrainageSegment} from '../../../dist/core/project-tasks/gravity-drainage-production.js';
const source='Synthetic explicit source';
async function fixture(use,n,extension=0){
 const p=createBimProject({id:'synthetic-'+use,name:'Synthetic '+use,floorCount:n,width:use==='residential'?28:36,depth:use==='residential'?18:24});p.brief.use=use;p.bim.systems.push({id:'waste',name:'Waste',discipline:'plumbing',description:source});
 for(const [i,l] of p.levels.entries())p.bim.elements.push({id:'pipe-'+i,name:'Pipe '+i,category:'pipe',levelId:l.id,systemId:'waste',geometry:{kind:'segment',section:'circle',start:[2,2,2],end:[5+i+(i===0?extension:0),2,1.9],diameter:.1,wallThickness:.005}});
 if(extension)p.revision++;
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project),nodes=[],pipes=[],hydraulics=[],otherInflows=[],items=[],rates=[];
 for(const o of project.bim.elements.filter(o=>o.category==='pipe')){
  const g=inspectDrainageSegment(project,o),a=o.id+'-a',b=o.id+'-b';
  nodes.push({nodeId:a,buildingId:g.building.id,positionM:g.start,kind:'junction',source},{nodeId:b,buildingId:g.building.id,positionM:g.end,kind:'outlet',source});pipes.push({objectId:o.id,from:a,to:b,direction:'start-to-end',geometrySource:source,serviceSource:source});hydraulics.push({objectId:o.id,manningN:.012,roughnessSource:source,maxFillRatio:.5,fillLimitSource:source});otherInflows.push({nodeId:a,flowM3s:.0001,confirmed:true,source},{nodeId:b,flowM3s:0,confirmed:true,source});
  const rate=o.id==='pipe-1'?null:20;items.push({objectId:o.id,discipline:'plumbing',ownershipSource:source,measurementBasis:'centreline metres, pipe body only',unitRate:rate,priceSource:rate===null?'':source,priceDate:rate===null?null:'2027-01-01'});if(rate!==null)rates.push({objectId:o.id,objectSHA256:await hashJSON(o),unitRate:rate,priceSource:source,priceDate:'2027-01-01'});
 }
 const rooms=[...project.spaces,...(project.bim.authoring?.rooms??[])].map(r=>({spaceId:r.id,levelId:r.levelId,applicability:'not-applicable',nodeId:null,flowM3s:null,confirmed:true,source}));
 const drainageRaw={project,expectedProjectSHA256,sourceRevision:String(project.revision),topology:{source,nodes,pipes,endpointToleranceM:.001},conditions:[{conditionId:'normal',conditionSource:source,rooms,otherInflows,hydraulics}]};
 const drainageReceipt=await buildRoomDrainageDemandHandoff(drainageRaw),quantityReceipt=await buildRoomDrainageQuantityHandoff(drainageRaw,drainageReceipt);
 const request={kind:'room-drainage',raw:drainageRaw,drainageReceipt,quantityReceipt,currency:'CNY',rates};const raw={project,expectedProjectSHA256,conditions:[{conditionId:'normal',items}]};
 return {raw,request};
}
for(const [use,n] of [['residential',2],['office',4]]){
 const a=await fixture(use,n),digest=await hashJSON(a),receipt=await buildNativeMepQuantityBudget(a.raw),merged=await reconcileNativeMepMappedPipeBudget(a.raw,receipt,a.request);
 assert.equal(merged.reconciled.length,n);assert.equal(merged.budget.rows.length,n);assert.equal(merged.budget.totalCost,null);assert.equal(merged.budget.knownCost,receipt.budget.knownCost);assert.equal(merged.budget.rows.filter(r=>r.cost===null).length,1);
 assert.ok(merged.budget.rows.every(r=>r.scopeCode==='mapped-pipe-body'));const ref=Array.from({length:n},(_,i)=>i===1?0:20*Math.hypot(3+i,.1)).reduce((a,b)=>a+b,0);assert.ok(Math.abs(merged.budget.knownCost-ref)<1e-7);
 const b=await fixture(use,n,2),newReceipt=await buildNativeMepQuantityBudget(b.raw),next=await reconcileNativeMepMappedPipeBudget(b.raw,newReceipt,b.request);assert.ok(Math.abs(next.budget.knownCost-ref-20*(Math.hypot(5,.1)-Math.hypot(3,.1)))<1e-7);
 for(const r of merged.reconciled.slice(1))assert.deepEqual(next.reconciled.find(q=>q.objectId===r.objectId),r);
 await assert.rejects(reconcileNativeMepMappedPipeBudget(b.raw,receipt,b.request),/stale or altered/);await assert.rejects(reconcileNativeMepMappedPipeBudget(b.raw,newReceipt,a.request),/foreign or stale/);
 const conflict=structuredClone(a.raw);conflict.conditions[0].items[0].unitRate=99;await assert.rejects(reconcileNativeMepMappedPipeBudget(conflict,await buildNativeMepQuantityBudget(conflict),a.request),/conflicting mapped pipe quantity or rate/);
 const owner=structuredClone(a.raw);owner.conditions[0].items[0].discipline='hvac';await assert.rejects(reconcileNativeMepMappedPipeBudget(owner,await buildNativeMepQuantityBudget(owner),a.request),/conflicting mapped pipe ownership/);
 assert.equal(await hashJSON(a),digest);console.log(JSON.stringify({use,n,knownCost:merged.budget.knownCost,revisedCost:next.budget.knownCost,unchanged:n-1,unpriced:1,duplicateRowsRemoved:n,staleRejected:true,conflictingRateRejected:true,conflictingOwnershipRejected:true}));
}

for(const [use,n] of [['residential',2],['office',4]]){
const a=await fixture(use,n),b=await fixture(use,n,2);
const v=[a,b].map(x=>x.request.drainageReceipt.continuity),rr=v.map(x=>x.batch.conditions[0].rows);
const expected=(L)=>((Math.PI*.09**2/8)*(.09/4)**(2/3)*Math.sqrt(.1/L))/.012;
for(const [j,rows] of rr.entries())for(const [i,row] of rows.entries()){assert.equal(row.status,'solved');assert.ok(Math.abs(row.capacityM3s-expected(3+i+(j===1&&i===0?2:0)))<1e-12);assert.ok(Math.abs(row.flowResidualM3s)<1e-10);}
for(const x of v)assert.ok(Math.abs(x.ledgers[0].globalDemandResidualM3s)<1e-12);
for(const [i,row] of rr[0].entries())if(i)assert.deepEqual(rr[1][i],row);
console.log(JSON.stringify({use,n,baselineCapacity:rr[0][0].capacityM3s,revisedCapacity:rr[1][0].capacityM3s,maxFlowResidual:Math.max(...rr.flat().map(r=>Math.abs(r.flowResidualM3s))),demandResiduals:v.map(x=>x.ledgers[0].globalDemandResidualM3s)}));
}

// Integration return: arguments are validated and captured at invocation, not after await.
for(const [use,n] of [['residential',2],['office',4]]){
 const a=await fixture(use,n),receipt=await buildNativeMepQuantityBudget(a.raw),baseline=await reconcileNativeMepMappedPipeBudget(a.raw,receipt,a.request);
 const verify=(await import('../../../dist/core/plumbing/room-mep-quantity-budget.js')).verifyNativeMepQuantityBudget;
 const bad=structuredClone(receipt);bad.budget.knownCost+=100;const badCheck=verify(a.raw,bad);bad.budget.knownCost=receipt.budget.knownCost;
 await assert.rejects(badCheck,/stale or altered/);
 const good=structuredClone(receipt),goodCheck=verify(a.raw,good);good.budget.knownCost+=100;assert.deepEqual(await goodCheck,receipt);
 const badRequest=structuredClone(a.request);badRequest.rates[0].unitRate=99;const badRun=reconcileNativeMepMappedPipeBudget(a.raw,receipt,badRequest);badRequest.rates[0].unitRate=20;
 await assert.rejects(badRun,/conflicting mapped pipe quantity or rate/);
 const goodRequest=structuredClone(a.request),goodRun=reconcileNativeMepMappedPipeBudget(a.raw,receipt,goodRequest);goodRequest.rates[0].unitRate=99;assert.deepEqual(await goodRun,baseline);
 const goodRaw=structuredClone(a.raw),rawRun=reconcileNativeMepMappedPipeBudget(goodRaw,receipt,a.request);goodRaw.project.revision++;assert.deepEqual(await rawRun,baseline);
 const badRaw=structuredClone(a.raw);badRaw.project.revision++;const rawReject=reconcileNativeMepMappedPipeBudget(badRaw,receipt,a.request);badRaw.project.revision--;await assert.rejects(rawReject,/stale project/);
 console.log(JSON.stringify({use,n,asyncSnapshotChecks:6,invalidAtCallRejected:3,validAtCallStable:3}));
}
