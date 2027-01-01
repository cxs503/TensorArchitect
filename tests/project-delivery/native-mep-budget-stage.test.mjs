import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,sha256,utf8} from '../../dist/core/production-data.js';
import {buildRoomDrainageDemandHandoff} from '../../dist/core/plumbing/room-drainage-demand-handoff.js';
import {buildRoomDrainageQuantityHandoff} from '../../dist/core/plumbing/room-drainage-quantity-handoff.js';
import {buildNativeMepQuantityBudget,reconcileNativeMepMappedPipeBudget} from '../../dist/core/plumbing/room-mep-quantity-budget.js';
import {inspectDrainageSegment} from '../../dist/core/project-tasks/gravity-drainage-production.js';
const source='Synthetic explicit source';
async function fixture(use,n,extension=0,coverage=false){
 const p=createBimProject({id:'synthetic-'+use,name:'Synthetic '+use,floorCount:n,width:use==='residential'?28:36,depth:use==='residential'?18:24});p.brief.use=use;p.bim.systems.push({id:'waste',name:'Waste',discipline:'plumbing',description:source});
 for(const [i,l] of p.levels.entries())p.bim.elements.push({id:'pipe-'+i,name:'Pipe '+i,category:'pipe',levelId:l.id,systemId:'waste',geometry:{kind:'segment',section:'circle',start:[2,2,2],end:[5+i+(i===0?extension:0),2,1.9],diameter:.1,wallThickness:.005}});
 p.bim.elements.push({id:'independent-duct',name:'Synthetic duct',category:'duct',levelId:p.levels[0].id,geometry:{kind:'segment',section:'rectangle',start:[2,5,2],end:[4,5,2],width:.2,height:.1,wallThickness:.005}});
 if(coverage)p.bim.elements.push({id:"unowned-duct",name:"Unowned duct",category:"duct",levelId:p.levels[0].id,geometry:{kind:"segment",section:"rectangle",start:[2,7,2],end:[5,7,2],width:.2,height:.1,wallThickness:.005}});
 if(extension)p.revision++;
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project),nodes=[],pipes=[],hydraulics=[],otherInflows=[],items=[],rates=[];
 for(const o of project.bim.elements.filter(o=>o.category==='pipe')){
  const g=inspectDrainageSegment(project,o),a=o.id+'-a',b=o.id+'-b';
  nodes.push({nodeId:a,buildingId:g.building.id,positionM:g.start,kind:'junction',source},{nodeId:b,buildingId:g.building.id,positionM:g.end,kind:'outlet',source});pipes.push({objectId:o.id,from:a,to:b,direction:'start-to-end',geometrySource:source,serviceSource:source});hydraulics.push({objectId:o.id,manningN:.012,roughnessSource:source,maxFillRatio:.5,fillLimitSource:source});otherInflows.push({nodeId:a,flowM3s:.0001,confirmed:true,source},{nodeId:b,flowM3s:0,confirmed:true,source});
  const rate=o.id==='pipe-1'?null:20;if(!coverage||o.id!=="pipe-1")items.push({objectId:o.id,discipline:'plumbing',ownershipSource:source,measurementBasis:'centreline metres, pipe body only',unitRate:rate,priceSource:rate===null?'':source,priceDate:rate===null?null:'2027-01-01'});if(rate!==null)rates.push({objectId:o.id,objectSHA256:await hashJSON(o),unitRate:rate,priceSource:source,priceDate:'2027-01-01'});
 }
 items.push({objectId:'independent-duct',discipline:'hvac',ownershipSource:source,measurementBasis:'centreline metres, duct body only',unitRate:coverage?null:13,priceSource:source,priceDate:'2027-01-01'});
 const rooms=[...project.spaces,...(project.bim.authoring?.rooms??[])].map(r=>({spaceId:r.id,levelId:r.levelId,applicability:'not-applicable',nodeId:null,flowM3s:null,confirmed:true,source}));
 const drainageRaw={project,expectedProjectSHA256,sourceRevision:String(project.revision),topology:{source,nodes,pipes,endpointToleranceM:.001},conditions:[{conditionId:'normal',conditionSource:source,rooms,otherInflows,hydraulics}]};
 const drainageReceipt=await buildRoomDrainageDemandHandoff(drainageRaw),quantityReceipt=await buildRoomDrainageQuantityHandoff(drainageRaw,drainageReceipt);
 const request={kind:'room-drainage',raw:drainageRaw,drainageReceipt,quantityReceipt,currency:'CNY',rates};const raw={project,expectedProjectSHA256,conditions:[{conditionId:'normal',items}]};
 return {raw,request};
}
import test from 'node:test';
import {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {previewMappedPipeStage} from '../../dist/design-production-ui.js';
import {readStageDeliveryMembers,readStageDeliveryJSON} from '../../dist/core/project-intake-archive.js';
const time='2027-01-01T00:00:00.000Z';
async function capture(workspace,report,revision){
 const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:'synthetic-stage',name:'synthetic stage',stage:'design',revision,createdAt:time,updatedAt:time,aliases:[{kind:'building',id:'doc',scope:'local'}]},modelText=JSON.stringify(workspace.project),buildingRecord={id:'doc',project:workspace.project,revision,sha256:await sha256(modelText),bytes:utf8.encode(modelText).length};
 const record={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:platformProject.id,kind:'production',revision,createdAt:time,updatedAt:time,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}},raw=JSON.stringify(record),productionRecord={...record,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
 return captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord});
}
for(const [use,n] of [['residential',2],['office',4]])test('native MEP stage '+use,async()=>{
 let previous;
 for(const extension of [0,2]){
  const a=await fixture(use,n,extension),w=createDesignProduction({project:a.raw.project});w.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'independent-pump',example:true})];
  const workspace=normalizeDesignProduction(w),report=await runDesignProduction(workspace,{createdAt:time}),state={workspace,report,canExport:true},asFile=v=>new File([JSON.stringify(v)],'drainage.json',{type:'application/json'});
  const request={...a.request,expectedWorkspaceSHA256:report.workspaceSHA256,nativeMepBudget:{raw:a.raw,receipt:await buildNativeMepQuantityBudget(a.raw)}};
  const original=await hashJSON(request),preview=await previewMappedPipeStage(asFile(request),state),b=preview.binding.nativeMepBudget;
  assert.equal(b.rowCount,n+1);assert.equal(b.mappedReconciledCount,n);assert.equal(b.unpricedCount,1);assert.equal(b.totalCost,null);assert.equal(b.engineeringApproved,false);assert.ok(Math.abs(b.knownSubtotal-preview.binding.knownCost-26)<1e-8);
  const bad=structuredClone(request);bad.nativeMepBudget.receipt.budget.knownCost+=100;await assert.rejects(previewMappedPipeStage(asFile(bad),state),/stale or altered/);
  if(previous){const old={...request,nativeMepBudget:previous.request.nativeMepBudget};await assert.rejects(previewMappedPipeStage(asFile(old),state),/source|stale|foreign/);assert.ok(Math.abs(b.knownSubtotal-previous.cost-20*(Math.hypot(5,.1)-Math.hypot(3,.1)))<1e-8);assert.equal(report.tasks[0].resultSHA256,previous.pump);}
  const baseline=await capture(workspace,report,extension?2:1),stage=await createProductionDelivery(workspace,{createdAt:time,projectBaseline:baseline,mappedPipeStage:request}),received=await receiveStageDelivery(stage.bytes,{expectedSHA256:stage.zipSHA256});
  assert.deepEqual(received.mappedPipeStage.nativeMepBudget,b);assert.equal(received.mappedPipeStage.reconstructed,true);
  const members=await readStageDeliveryMembers(stage.bytes),ledger=readStageDeliveryJSON(members.get('mapped-pipe-stage/native-mep-budget.json'),'native-mep-budget.json');assert.equal(await hashJSON(ledger),b.receiptSHA256);assert.ok(members.has('mapped-pipe-stage/native-mep-budget.csv'));assert.equal(await hashJSON(request),original);
  if(previous)for(const row of previous.rows.filter(r=>r.id!=='pipe-0')){const now=ledger.budget.rows.find(r=>r.id===row.id);assert.equal(now.cost,row.cost);assert.equal(now.calculatedQuantity,row.calculatedQuantity);}
  previous={request,cost:b.knownSubtotal,pump:report.tasks[0].resultSHA256,rows:ledger.budget.rows};console.log(JSON.stringify({use,n,extension,subtotal:b.knownSubtotal,mapped:b.mappedReconciledCount,rows:b.rowCount,unpriced:b.unpricedCount,files:members.size}));
 }
});

for(const [use,n] of [['residential',2],['office',4]])test('native MEP stage coverage '+use,async()=>{
 const a=await fixture(use,n,0,true),w=createDesignProduction({project:a.raw.project});w.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'independent-pump',example:true})];
 const workspace=normalizeDesignProduction(w),report=await runDesignProduction(workspace,{createdAt:time}),state={workspace,report,canExport:true},asFile=v=>new File([JSON.stringify(v)],'drainage.json',{type:'application/json'});
 const request={...a.request,expectedWorkspaceSHA256:report.workspaceSHA256,nativeMepBudget:{raw:a.raw,receipt:await buildNativeMepQuantityBudget(a.raw),coverageVersion:1}};
 const original=await hashJSON(request),preview=await previewMappedPipeStage(asFile(request),state),b=preview.binding.nativeMepBudget;
 assert.equal(b.coverage.inventoryCount,n+2);assert.equal(b.coverage.omittedCount,2);assert.equal(b.coverage.unpricedCount,1);assert.equal(b.coverage.pricedCount,n-1);assert.equal(b.coverage.blockedMappedCount,1);assert.equal(b.totalCost,null);
 const bad=structuredClone(request);bad.nativeMepBudget.coverageVersion=2;await assert.rejects(previewMappedPipeStage(asFile(bad),state),/coverage version/);
 const tampered=structuredClone(request);tampered.nativeMepBudget.receipt.quantityRows.find(r=>r.objectId==='unowned-duct').issues=[];await assert.rejects(previewMappedPipeStage(asFile(tampered),state),/stale or altered/);
 const baseline=await capture(workspace,report,1),stage=await createProductionDelivery(workspace,{createdAt:time,projectBaseline:baseline,mappedPipeStage:request}),received=await receiveStageDelivery(stage.bytes,{expectedSHA256:stage.zipSHA256});assert.deepEqual(received.mappedPipeStage.nativeMepBudget.coverage,b.coverage);
 const members=await readStageDeliveryMembers(stage.bytes),coverage=readStageDeliveryJSON(members.get('mapped-pipe-stage/native-mep-coverage.json'),'native-mep-coverage.json');assert.equal(await hashJSON(coverage),b.coverage.sha256);assert.ok(members.has('mapped-pipe-stage/native-mep-coverage.csv'));
 const unowned=coverage.rows.find(r=>r.objectId==='unowned-duct'),blocked=coverage.rows.find(r=>r.objectId==='pipe-1'),unpriced=coverage.rows.find(r=>r.objectId==='independent-duct');assert.equal(unowned.status,'omitted');assert.ok(unowned.issues.includes('missing-ownership'));assert.equal(blocked.status,'omitted');assert.ok(blocked.blockedMappedReason);assert.equal(unpriced.status,'unpriced');assert.equal(unpriced.cost,null);assert.equal(await hashJSON(request),original);
 const legacy=structuredClone(request);delete legacy.nativeMepBudget.coverageVersion;const previous=await previewMappedPipeStage(asFile(legacy),state);assert.equal(previous.binding.nativeMepBudget.coverage,undefined);assert.equal(previous.binding.nativeMepBudget.knownSubtotal,b.knownSubtotal);
 console.log(JSON.stringify({use,n,...b.coverage,knownSubtotal:b.knownSubtotal,files:members.size}));
});

for(const [use,n] of [['residential',2],['office',4]])test('native MEP coverage reissue '+use,async()=>{
 let before;
 for(const extension of [0,2]){
  const a=await fixture(use,n,extension,true),w=createDesignProduction({project:a.raw.project});w.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'independent-pump',example:true})];
  const workspace=normalizeDesignProduction(w),report=await runDesignProduction(workspace,{createdAt:time}),state={workspace,report,canExport:true},asFile=v=>new File([JSON.stringify(v)],'drainage.json',{type:'application/json'});
  const request={...a.request,expectedWorkspaceSHA256:report.workspaceSHA256,nativeMepBudget:{raw:a.raw,receipt:await buildNativeMepQuantityBudget(a.raw),coverageVersion:1}};
  const original=await hashJSON(request),preview=await previewMappedPipeStage(asFile(request),state),b=preview.binding.nativeMepBudget;
  const baseline=await capture(workspace,report,extension?2:1),stage=await createProductionDelivery(workspace,{createdAt:time,projectBaseline:baseline,mappedPipeStage:request}),received=await receiveStageDelivery(stage.bytes,{expectedSHA256:stage.zipSHA256});
  const members=await readStageDeliveryMembers(stage.bytes),coverage=readStageDeliveryJSON(members.get('mapped-pipe-stage/native-mep-coverage.json'),'native-mep-coverage.json');
  assert.equal(await hashJSON(coverage),b.coverage.sha256);assert.deepEqual(received.mappedPipeStage.nativeMepBudget.coverage,b.coverage);assert.equal(b.totalCost,null);assert.equal(b.coverage.inventoryCount,n+2);assert.equal(b.coverage.omittedCount,2);assert.equal(b.coverage.unpricedCount,1);assert.equal(b.coverage.pricedCount,n-1);
  const row=coverage.rows.find(r=>r.objectId==='pipe-0');assert.equal(row.status,'priced');assert.ok(Math.abs(row.quantity-Math.hypot(3+extension,.1))<1e-8);assert.ok(Math.abs(row.cost-20*Math.hypot(3+extension,.1))<1e-8);
  if(before){
   assert.notEqual(coverage.projectSHA256,before.coverage.projectSHA256);assert.notEqual(coverage.sourceRevision,before.coverage.sourceRevision);assert.notEqual(b.coverage.sha256,before.digest);
   assert.ok(Math.abs(b.knownSubtotal-before.subtotal-20*(Math.hypot(5,.1)-Math.hypot(3,.1)))<1e-8);
   assert.equal(report.tasks[0].resultSHA256,before.pump);
   const compare=r=>[r.objectId,r.status,r.unit,r.quantity,r.cost,r.unitRate,r.issues,r.blockedMappedReason];
   for(const old of before.coverage.rows.filter(r=>r.objectId!=='pipe-0'))assert.deepEqual(compare(coverage.rows.find(r=>r.objectId===old.objectId)),compare(old));
   await assert.rejects(previewMappedPipeStage(asFile({...request,nativeMepBudget:before.request.nativeMepBudget}),state),/source|stale|foreign/);
   await assert.rejects(receiveStageDelivery(before.bytes,{expectedSHA256:stage.zipSHA256}),/SHA-256/);
  }
  assert.equal(await hashJSON(request),original);
  before={coverage,digest:b.coverage.sha256,subtotal:b.knownSubtotal,pump:report.tasks[0].resultSHA256,request,bytes:stage.bytes};
  console.log(JSON.stringify({use,n,extension,subtotal:b.knownSubtotal,quantity:row.quantity,price:row.cost,unrelated:n+1,omitted:b.coverage.omittedCount,unpriced:b.coverage.unpricedCount,files:members.size}));
 }
});

for(const [use,n] of [['residential',2],['office',4]])test('native room and mapped budget share one receipt '+use,async()=>{
 let previous;
 for(const extension of [0,2]){
  const a=await fixture(use,n,extension),w=createDesignProduction({project:a.raw.project});
  const task=createProductionTask('plumbing.room-mep-coverage.bim',{taskId:'room-budget',project:w.project});
  task.input={project:null,expectedProjectSHA256:a.raw.expectedProjectSHA256,drainage:{topology:a.request.raw.topology,conditions:a.request.raw.conditions},nativeBudgetConditions:a.raw.conditions};
  w.tasks=[task,createProductionTask('plumbing.pump-input-power',{taskId:'independent-pump',example:true})];
  const workspace=normalizeDesignProduction(w),report=await runDesignProduction(workspace,{createdAt:time}),state={workspace,report,canExport:true},asFile=v=>new File([JSON.stringify(v)],'drainage.json',{type:'application/json'});
  const room=report.tasks.find(t=>t.id==='room-budget');assert.equal(room.status,'requires-correction',room.error?.message);
  const request={...a.request,expectedWorkspaceSHA256:report.workspaceSHA256,nativeMepBudget:{raw:a.raw,receipt:await buildNativeMepQuantityBudget(a.raw),roomBudgetTaskId:'room-budget'}};
  const original=await hashJSON(request),preview=await previewMappedPipeStage(asFile(request),state),b=preview.binding.nativeMepBudget;
  assert.equal(b.roomBudgetTask.taskId,'room-budget');assert.equal(b.roomBudgetTask.resultSHA256,room.resultSHA256);assert.equal(b.roomBudgetTask.additionalCost,null);assert.equal(b.rowCount,n+1);assert.equal(b.totalCost,null);assert.equal(b.unpricedCount,1);
  const expected=26+Array.from({length:n},(_,i)=>i===1?0:20*Math.hypot(3+i+(i===0?extension:0),.1)).reduce((x,y)=>x+y,0);
  assert.ok(Math.abs(b.knownSubtotal-expected)<1e-8);
  const different=structuredClone(request);different.nativeMepBudget.raw.conditions[0].items.find(r=>r.objectId==='independent-duct').unitRate=17;different.nativeMepBudget.receipt=await buildNativeMepQuantityBudget(different.nativeMepBudget.raw);
  await assert.rejects(previewMappedPipeStage(asFile(different),state),/room MEP and mapped budget source conflict/);
  const wrong=structuredClone(request);wrong.nativeMepBudget.roomBudgetTaskId='independent-pump';await assert.rejects(previewMappedPipeStage(asFile(wrong),state),/missing current room MEP budget task/);
  const baseline=await capture(workspace,report,extension?2:1),stage=await createProductionDelivery(workspace,{createdAt:time,projectBaseline:baseline,mappedPipeStage:request}),received=await receiveStageDelivery(stage.bytes,{expectedSHA256:stage.zipSHA256});
  assert.deepEqual(received.mappedPipeStage.nativeMepBudget,b);assert.equal(received.mappedPipeStage.reconstructed,true);
  const members=await readStageDeliveryMembers(stage.bytes),ledger=readStageDeliveryJSON(members.get('mapped-pipe-stage/native-mep-budget.json'),'native-mep-budget.json');assert.equal(await hashJSON(ledger),b.receiptSHA256);assert.equal(await hashJSON(request),original);
  if(previous){assert.ok(Math.abs(b.knownSubtotal-previous.subtotal-20*(Math.hypot(5,.1)-Math.hypot(3,.1)))<1e-8);assert.equal(report.tasks[1].resultSHA256,previous.pump);for(const row of previous.rows.filter(r=>r.id!=='pipe-0')){const now=ledger.budget.rows.find(r=>r.id===row.id);assert.equal(now.cost,row.cost);assert.equal(now.calculatedQuantity,row.calculatedQuantity);}await assert.rejects(receiveStageDelivery(previous.bytes,{expectedSHA256:stage.zipSHA256}),/SHA-256/);}
  previous={subtotal:b.knownSubtotal,pump:report.tasks[1].resultSHA256,rows:ledger.budget.rows,bytes:stage.bytes};console.log(JSON.stringify({use,n,extension,subtotal:b.knownSubtotal,rows:b.rowCount,unpriced:b.unpricedCount,files:members.size,additionalCost:b.roomBudgetTask.additionalCost}));
 }
});
