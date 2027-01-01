import assert from 'node:assert/strict';
import {createBimProject} from '../../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {hashJSON} from '../../../dist/core/production-data.js';
import {buildRoomDrainageDemandHandoff,verifyRoomDrainageDemandHandoff} from '../../../dist/core/plumbing/room-drainage-demand-handoff.js';
import {buildRoomDrainageQuantityHandoff,verifyRoomDrainageQuantityHandoff} from '../../../dist/core/plumbing/room-drainage-quantity-handoff.js';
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
const failures=[];
for(const [use,n] of [['residential',2],['office',4]]){
 const a=await fixture(use,n),b=await fixture(use,n,2),{raw,drainageReceipt:d,quantityReceipt:q}=a.request;
 const original=await hashJSON(a),results=[];
 async function test(name,fn){try{await fn();results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:String(e.message)});failures.push(use+': '+name);}}
 const good=async (invoke,mutate,expected)=>{const x=structuredClone(raw);const promise=invoke(x);mutate(x);assert.deepEqual(await promise,expected);};
 const invalid=async (invoke)=>{const x=structuredClone(raw);x.expectedProjectSHA256='0'.repeat(64);const promise=invoke(x);x.expectedProjectSHA256=raw.expectedProjectSHA256;await assert.rejects(promise,/stale project digest/);};
 const change=x=>{x.project.bim.elements.find(v=>v.id==='pipe-0').geometry.end[0]+=2;x.project.revision++;};
 for(const [label,invoke,expected] of [ ['verify demand',x=>verifyRoomDrainageDemandHandoff(x,d),d],['build quantity',x=>buildRoomDrainageQuantityHandoff(x,d),q],['verify quantity',x=>verifyRoomDrainageQuantityHandoff(x,d,q),q]]){
  await test(label+' valid input mutated',()=>good(invoke,change,expected));
  await test(label+' invalid input repaired',()=>invalid(invoke));
 }
 await test('invalid quantity receipt repaired',async()=>{const r=structuredClone(q);r.knownMappedLengthM+=1;const pending=verifyRoomDrainageQuantityHandoff(raw,d,r);r.knownMappedLengthM=q.knownMappedLengthM;await assert.rejects(pending,/stale or altered quantity/);});
 await test('valid quantity receipt mutated',async()=>{const r=structuredClone(q);const pending=verifyRoomDrainageQuantityHandoff(raw,d,r);r.knownMappedLengthM+=1;assert.deepEqual(await pending,q);});
 await test('old revision rejected',async()=>{await assert.rejects(verifyRoomDrainageDemandHandoff(b.request.raw,d),/stale or altered/);await assert.rejects(verifyRoomDrainageQuantityHandoff(b.request.raw,b.request.drainageReceipt,q),/stale or altered/);});
 await test('length and original unchanged',async()=>{assert.equal(await hashJSON(a),original);assert.ok(Math.abs(q.knownMappedLengthM-Array.from({length:n},(_,i)=>Math.hypot(3+i,.1)).reduce((s,v)=>s+v,0))<1e-10);assert.deepEqual(q.rows.slice(1),b.request.quantityReceipt.rows.slice(1));});
 console.log(JSON.stringify({use,n,results}));
}
assert.equal(failures.length,0,failures.join('; '));
