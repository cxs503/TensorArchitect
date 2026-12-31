import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {deliverAuthoredFinishes as deliver,receiveAuthoredFinishes as receive} from '../../dist/core/interiors/authored-finish-delivery.js';
const source='synthetic explicit design and rates',rate=value=>({value,source,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
for(const c of [{use:'residential',w:3.6,v:4.4,d:4.2,t:.2,delta:.2},{use:'office',w:5.4,v:6.2,d:5.2,t:.24,delta:.4}]){
 let p=createBimProject({id:'SYNTHETIC-'+c.use,floorCount:2,width:28,depth:18,name:'Synthetic '+c.use});
 Object.assign(p,{spaces:[],walls:[],openings:[],program:[],designRuns:[],versions:[],brief:{use:c.use,intent:source,location:'synthetic'},provenance:{kind:'validation-example',reference:source,note:'selected room pairs',geometryReviewed:false}});
 const a=p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[],slabs:[],constraints:[]},t=c.t/2,x=[1,1+c.w+c.t,1+c.w+c.v+2*c.t],y=[1,1+c.d+c.t];
 for(const [i,l] of p.levels.entries()){
  const pre='L'+i+'-',n=(j,k)=>pre+'N'+j+k,w=j=>pre+'W'+j;
  for(let j=0;j<3;j++)for(let k=0;k<2;k++)a.nodes.push({id:n(j,k),buildingId:l.buildingId,x:x[j],y:y[k]});
  for(const [j,b,e] of [[0,[0,0],[1,0]],[1,[1,0],[2,0]],[2,[2,0],[2,1]],[3,[2,1],[1,1]],[4,[1,1],[0,1]],[5,[0,1],[0,0]],[6,[1,0],[1,1]]])a.walls.push({id:w(j),levelId:l.id,startNodeId:n(...b),endNodeId:n(...e),thickness:c.t,kind:j===6?'internal':'external'});
  a.openings.push({id:pre+'D',wallId:w(6),kind:'door',offset:1,width:.9,height:2.1,sill:0},{id:pre+'WIN',wallId:w(0),kind:'window',offset:1,width:1,height:1,sill:.9});
  for(let j=0;j<2;j++)a.rooms.push({id:pre+'R'+j,levelId:l.id,kind:c.use,profile:[[x[j]+t,y[0]+t],[x[j+1]-t,y[0]+t],[x[j+1]-t,y[1]-t],[x[j]+t,y[1]-t]],holes:[]});
 }
 p=normalizeBuildingProject(p);const original=JSON.stringify(p);
 async function options(model){
  const digest=await hashJSON(model),pairs=[];
  for(const [i,l] of model.levels.entries()){
   const pre='L'+i+'-',rooms=[];
   for(let j=0;j<2;j++){
    const o={expectedProjectSHA256:digest,expectedRevision:model.revision,spaceId:pre+'R'+j,selectionSource:source},b=await review(model,o);
    rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.6,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:model.bim.authoring.openings.filter(o=>o.wallId===s.wallId).map(o=>({openingId:o.id,depthM:{start:t,end:t,head:t,sill:o.kind==='window'?t:0},source}))})))});
   }
   pairs.push({openingId:pre+'D',rooms});
  }
  return {expectedProjectSHA256:digest,expectedRevision:model.revision,pairs};
 }
 const o=await options(p),before=await deliver(p,o),next=structuredClone(p);next.bim.authoring.openings.find(o=>o.id==='L1-WIN').width+=c.delta;next.revision++;
 const q=normalizeBuildingProject(next),o2=await options(q),after=await deliver(q,o2);
 assert.equal(before.schedule.selectedRooms.length,4);assert.equal(before.schedule.unselectedRoomIds.length,0);
 assert.ok(before.drawingLinks.rows.every(r=>r.roomRegister));assert.equal(before.schedule.rows.length,56);
 assert.ok(Math.abs(after.schedule.knownSubtotal-before.schedule.knownSubtotal-(-10*c.delta+30*c.t*c.delta))<1e-7);
 assert.deepEqual(before.schedule.rows.filter(r=>r.spaceId.startsWith('L0')),after.schedule.rows.filter(r=>r.spaceId.startsWith('L0')));
 assert.deepEqual(await receive(q,o2,after.files),after.receipt);
 await assert.rejects(deliver(q,o),/stale/);await assert.rejects(receive(q,o2,before.files),/mismatch/);
 const bad=structuredClone(after.files);bad.find(f=>f.name.endsWith('.dxf')).content+='\n';await assert.rejects(receive(q,o2,bad),/replay mismatch/);
 const subset=await deliver(q,{...o2,pairs:[o2.pairs[0]]});assert.equal(subset.schedule.selectedRooms.length,2);assert.equal(subset.schedule.unselectedRoomIds.length,2);assert.equal(subset.schedule.wholeProjectBudget,null);
 const matSpec=delivery=>{
  const rows=delivery.schedule.rows.filter(r=>r.role==='wall'&&['L0-W0','L1-W0'].includes(r.wallId));
  assert.equal(rows.length,2);
  const layers=[{materialId:'SYNTHETIC-BASE',description:'Synthetic base',source,thicknessMm:12},{materialId:'SYNTHETIC-FINISH',description:'Synthetic finish',source,thicknessMm:3.5}];
  return {specification:{schema:'reviewed-finish-material-input/v1',...Object.fromEntries(['projectId','projectRevision','projectSHA256','optionsSHA256','sourceBindingsSHA256'].map(k=>[k,delivery.schedule[k]])),entries:[...rows.map(r=>r.index),delivery.revealDevelopments.patches.find(p=>p.wallId==='L0-W0').scheduleRowIndex].map(scheduleRowIndex=>({scheduleRowIndex,status:'confirmed',source,layers}))},wallSections:rows.map(r=>({id:r.wallId,scheduleRowIndex:r.index,sM:2+c.delta/2,zFromM:1.1,zToM:1.6,source}))};
 };
 const m1=matSpec(before),m2=matSpec(after),b1=await deliver(p,o,m1),b2=await deliver(q,o2,m2);
 assert.equal(b1.materialDelivery.wallSections.sections.length,2);
 assert.equal(b2.materialDelivery.wallSections.sections.length,1);
 assert.equal(b2.materialDelivery.wallSections.blocked[0].id,'L1-W0');
 const s0=b1.materialDelivery.wallSections.sections.find(s=>s.id==='L0-W0');
 assert.ok(b1.materialDelivery.revealSections.sections.length>0);
 assert.deepEqual(b1.materialDelivery.revealSections.sections,b2.materialDelivery.revealSections.sections);
 assert.ok(b2.materialDelivery.revealSections.sections.every(s=>Math.abs(s.depthMm-t*1000)<1e-7&&s.totalThicknessMm===15.5));
 assert.equal(s0.totalThicknessMm,15.5);assert.ok(Math.abs(s0.lengthMm-500)<1e-8);
 assert.deepEqual(s0,b2.materialDelivery.wallSections.sections[0]);
 assert.equal(b1.files.find(f=>f.name===s0.name).content,b2.files.find(f=>f.name===s0.name).content);
 assert.deepEqual(await receive(q,o2,b2.files,m2),b2.receipt);
 await assert.rejects(deliver(q,o2,m1),/revision mismatch/);
 await assert.rejects(receive(q,o2,b1.files,m2),/mismatch/);
 await assert.rejects(receive(q,o2,b2.files),/mismatch/);
 const corrupt=structuredClone(b2.files);corrupt.find(f=>f.name===s0.name).content+='\n';await assert.rejects(receive(q,o2,corrupt,m2),/replay mismatch/);
 const missing=structuredClone(o2);missing.pairs[1].rooms[0].floor.rate=null;
 const unpriced=await deliver(q,missing),expectedLost=after.schedule.rows.find(r=>r.spaceId==='L1-R0'&&r.role==='floor').amount;
 assert.equal(unpriced.schedule.selectedScopeTotal,null);assert.equal(unpriced.schedule.rows.filter(r=>r.priceStatus==='unpriced').length,1);
 assert.ok(Math.abs(unpriced.schedule.knownSubtotal-after.schedule.knownSubtotal+expectedLost)<1e-7);
 assert.deepEqual(after.schedule.rows.filter(r=>r.spaceId.startsWith('L0')),unpriced.schedule.rows.filter(r=>r.spaceId.startsWith('L0')));
 assert.deepEqual(await receive(q,missing,unpriced.files),unpriced.receipt);
 // A price-only revision must invalidate the issued budget and bound material input,
 // without changing the underlying BIM, measured areas or construction geometry.
 const priceOnly=structuredClone(o2),priceIncrement=7.25;
 priceOnly.pairs[1].rooms[0].floor.rate=rate(40+priceIncrement);
 await assert.rejects(deliver(q,priceOnly,m2),/Material specification revision mismatch/);
 const repriced=await deliver(q,priceOnly),m3=matSpec(repriced),b3=await deliver(q,priceOnly,m3);
 const expectedPriceDelta=c.w*c.d*priceIncrement;
 assert.ok(Math.abs(b3.schedule.knownSubtotal-b2.schedule.knownSubtotal-expectedPriceDelta)<1e-7);
 assert.equal(b3.receipt.projectSHA256,b2.receipt.projectSHA256);
 assert.notEqual(b3.receipt.optionsSHA256,b2.receipt.optionsSHA256);
 assert.notEqual(b3.receipt.materialInputSHA256,b2.receipt.materialInputSHA256);
 assert.deepEqual(b3.schedule.rows.map(r=>[r.index,r.areaM2,r.sourceObjectIds]),b2.schedule.rows.map(r=>[r.index,r.areaM2,r.sourceObjectIds]));
 const geometry=b2.files.filter(f=>/\.(dxf|svg)$/.test(f.name));
 assert.ok(geometry.length>0);
 for(const f of geometry)assert.equal(b3.files.find(x=>x.name===f.name)?.content,f.content,f.name);
 await assert.rejects(receive(q,priceOnly,b2.files,m3),/mismatch/);
 assert.deepEqual(await receive(q,priceOnly,b3.files,m3),b3.receipt);
 console.log(JSON.stringify({use:c.use,priceOnlyDelta:b3.schedule.knownSubtotal-b2.schedule.knownSubtotal,expectedPriceDelta,unchangedGeometry:geometry.length,priceOnlyNegative:2}));
 assert.ok(b2.materialDelivery.schedule.missingSpecificationRows.length>0);
 console.log(JSON.stringify({materialBefore:b1.files.length,materialAfter:b2.files.length,revealSections:b2.materialDelivery.revealSections.sections.length,confirmed:b2.materialDelivery.schedule.rows.filter(r=>r.specificationStatus==='confirmed').length,missing:b2.materialDelivery.schedule.missingSpecificationRows.length,blocked:b2.materialDelivery.wallSections.blocked.length,unpriced:1,missingPriceLost:expectedLost,materialNegative:4}));
 assert.equal(JSON.stringify(p),original);
 console.log(JSON.stringify({use:c.use,rooms:4,rows:before.schedule.rows.length,files:after.files.length,delta:after.schedule.knownSubtotal-before.schedule.knownSubtotal,unselected:subset.schedule.unselectedRoomIds.length,negative:3}));
}
