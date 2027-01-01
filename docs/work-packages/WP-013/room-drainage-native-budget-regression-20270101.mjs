import assert from 'node:assert/strict';
import {createBimProject} from '../../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {hashJSON,sha256} from '../../../dist/core/production-data.js';
import {buildRoomDrainageDemandHandoff} from '../../../dist/core/plumbing/room-drainage-demand-handoff.js';
import {buildRoomDrainageQuantityHandoff} from '../../../dist/core/plumbing/room-drainage-quantity-handoff.js';
import {buildRoomDrainageDrawingBudgetHandoff,verifyRoomDrainageDrawingBudgetHandoff} from '../../../dist/core/plumbing/room-drainage-drawing-budget.js';
import {inspectDrainageSegment} from '../../../dist/core/project-tasks/gravity-drainage-production.js';
const source='Explicit public synthetic input, not a standard';
async function fixture(use,delta=0,missing=false){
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
 const rooms=[...project.spaces,...(project.bim.authoring?.rooms??[])].map(r=>({spaceId:r.id,levelId:r.levelId,applicability:'not-applicable',nodeId:null,flowM3s:null,confirmed:true,source}));
 const drainageRaw={project,expectedProjectSHA256,sourceRevision:String(project.revision),topology:{source,nodes,pipes,endpointToleranceM:.001},conditions:['normal','peak'].map(conditionId=>({conditionId,conditionSource:source,rooms,otherInflows:otherInflows.map(v=>({...v,flowM3s:conditionId==='peak'?2*v.flowM3s:v.flowM3s})),hydraulics}))};
 const drainageReceipt=await buildRoomDrainageDemandHandoff(drainageRaw),quantityReceipt=await buildRoomDrainageQuantityHandoff(drainageRaw,drainageReceipt);
 const allowances=[];for(const object of project.bim.elements){if(missing&&object.id==='duct-review')continue;const level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level.buildingId),system=project.bim.systems.find(s=>s.id===object.systemId);allowances.push({objectId:object.id,objectContextSHA256:await hashJSON({object,level,building,system}),radialAllowanceM:0,source});}
 return {request:{kind:'room-drainage',raw:drainageRaw,drainageReceipt,quantityReceipt,currency:'CNY',rates},spaceInput:{project,expectedProjectSHA256,allowances},clearanceRequirements:[{pipeId:'pipe-0',otherId:'duct-review',minimumGapM:.15,source}],cuts:[{buildingId:project.buildings[0].id,axis:residential?'x':'y',positionM:residential?4:6}]};
}
import {buildNativeMepQuantityBudget,reconcileNativeMepMappedPipeBudget} from '../../../dist/core/plumbing/room-mep-quantity-budget.js';
for(const use of ['residential','office']){
 const cases=[];
 for(const change of [0,2]){
  const raw=await fixture(use,change),project=raw.request.raw.project,expectedProjectSHA256=await hashJSON(project);
  const items=project.bim.elements.filter(o=>['pipe','duct'].includes(o.category)).map(o=>({objectId:o.id,discipline:o.category==='pipe'?'plumbing':'hvac',ownershipSource:source,measurementBasis:o.category==='pipe'?'centreline metres, pipe body only':'centreline metres, duct body only',unitRate:o.id==='pipe-1'?null:o.category==='pipe'?20:13,priceSource:o.id==='pipe-1'?'':source,priceDate:o.id==='pipe-1'?null:'2027-01-01'}));
  const nativeRaw={project,expectedProjectSHA256,conditions:['normal','peak'].map(conditionId=>({conditionId,items}))};
  const native=await buildNativeMepQuantityBudget(nativeRaw),reconciled=await reconcileNativeMepMappedPipeBudget(nativeRaw,native,raw.request),draw=await buildRoomDrainageDrawingBudgetHandoff(raw);
  assert.equal(reconciled.reconciled.length,draw.physicalRows.length);assert.equal(reconciled.blocked.length,0);assert.equal(reconciled.budgetInput.items.length,items.length);assert.equal(reconciled.budget.totalCost,null);assert.equal(draw.coverage.totalCost,null);
  for(const row of draw.physicalRows){const p=reconciled.reconciled.find(x=>x.objectId===row.objectId);assert.equal(p.amount,row.amount);assert.equal(p.quantityM,row.quantityM);assert.equal(p.mappedObjectSHA256,row.objectSHA256);}
  const duct=project.bim.elements.find(o=>o.id==='duct-review'),g=duct.geometry;const ductLength=Math.hypot(...g.start.map((v,i)=>v-g.end[i]));assert.ok(Math.abs(reconciled.budget.knownCost-draw.coverage.knownCost-13*ductLength)<1e-8);
  for(const f of draw.fileIndex)assert.equal(f.sha256,await sha256(draw.files.find(x=>x.name===f.name).content));
  cases.push({nativeRaw,native,reconciled,draw});
 }
 const [a,b]=cases;await assert.rejects(reconcileNativeMepMappedPipeBudget(b.nativeRaw,a.native,(await fixture(use,2)).request),/stale|altered/);await assert.rejects(verifyRoomDrainageDrawingBudgetHandoff(await fixture(use,2),a.draw),/stale or altered/);
 const expected=20*(Math.hypot((use==='residential'?3:4)+2,.1)-Math.hypot(use==='residential'?3:4,.1)); const delta=b.reconciled.budget.knownCost-a.reconciled.budget.knownCost;assert.ok(Math.abs(delta-expected)<1e-8);for(const row of a.draw.physicalRows.slice(1))assert.deepEqual(b.draw.physicalRows.find(x=>x.objectId===row.objectId),row);
 console.log(JSON.stringify({use,pipeCount:b.draw.physicalRows.length,conditionRows:b.draw.coverage.conditionRows,uniqueCostItems:b.reconciled.budgetInput.items.length,knownBefore:a.reconciled.budget.knownCost,knownAfter:b.reconciled.budget.knownCost,delta,expected,staleBudgetAndDrawingRejected:true,wholeBuildingApproval:false}));
}
