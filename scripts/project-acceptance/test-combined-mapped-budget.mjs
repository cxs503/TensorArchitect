import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildRoomDrainageDemandHandoff} from '../../dist/core/plumbing/room-drainage-demand-handoff.js';
import {buildRoomDrainageQuantityHandoff} from '../../dist/core/plumbing/room-drainage-quantity-handoff.js';
import {buildNativeMepQuantityBudget} from '../../dist/core/plumbing/room-mep-quantity-budget.js';
import {inspectDrainageSegment} from '../../dist/core/project-tasks/gravity-drainage-production.js';
import {collectCombinedNativeBudget} from './combined-native-budget-replay.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
const source='Synthetic explicit source',out=process.argv[2];
if(out)await mkdir(out,{recursive:true});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
async function fixture(use,n,extension=0){
 const p=createBimProject({id:'synthetic-'+use,name:'Synthetic '+use,floorCount:n,width:use==='residential'?28:36,depth:use==='residential'?18:24});p.brief.use=use;p.bim.systems.push({id:'waste',name:'Waste',discipline:'plumbing',description:source});
 for(const [i,l] of p.levels.entries())p.bim.elements.push({id:'pipe-'+i,name:'Pipe '+i,category:'pipe',levelId:l.id,systemId:'waste',geometry:{kind:'segment',section:'circle',start:[2,2,2],end:[5+i+(i===0?extension:0),2,1.9],diameter:.1,wallThickness:.005}});
 if(extension){p.revision++;p.walls[0].thickness-=.05;}
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project),nodes=[],pipes=[],hydraulics=[],otherInflows=[],items=[],rates=[];
 for(const o of project.bim.elements.filter(o=>o.category==='pipe')){
  const g=inspectDrainageSegment(project,o),a=o.id+'-a',b=o.id+'-b';
  nodes.push({nodeId:a,buildingId:g.building.id,positionM:g.start,kind:'junction',source},{nodeId:b,buildingId:g.building.id,positionM:g.end,kind:'outlet',source});pipes.push({objectId:o.id,from:a,to:b,direction:'start-to-end',geometrySource:source,serviceSource:source});hydraulics.push({objectId:o.id,manningN:.012,roughnessSource:source,maxFillRatio:.5,fillLimitSource:source});otherInflows.push({nodeId:a,flowM3s:.0001,confirmed:true,source},{nodeId:b,flowM3s:0,confirmed:true,source});
  const rate=o.id==='pipe-1'?null:20;items.push({objectId:o.id,discipline:'plumbing',ownershipSource:source,measurementBasis:'centreline metres, pipe body only',unitRate:rate,priceSource:rate===null?'':source,priceDate:rate===null?null:'2027-01-01'});if(rate!==null)rates.push({objectId:o.id,objectSHA256:await hashJSON(o),unitRate:rate,priceSource:source,priceDate:'2027-01-01'});
 }
 const rooms=[...project.spaces,...(project.bim.authoring?.rooms??[])].map(r=>({spaceId:r.id,levelId:r.levelId,applicability:'not-applicable',nodeId:null,flowM3s:null,confirmed:true,source}));
 const drainageRaw={project,expectedProjectSHA256,sourceRevision:String(project.revision),topology:{source,nodes,pipes,endpointToleranceM:.001},conditions:[{conditionId:'normal',conditionSource:source,rooms,otherInflows,hydraulics}]};
 const drainageReceipt=await buildRoomDrainageDemandHandoff(drainageRaw),quantityReceipt=await buildRoomDrainageQuantityHandoff(drainageRaw,drainageReceipt);
 const request={kind:'room-drainage',raw:drainageRaw,drainageReceipt,quantityReceipt,currency:'CNY',rates},raw={project,expectedProjectSHA256,conditions:[{conditionId:'normal',items}]};
 const receipt=await buildNativeMepQuantityBudget(raw),key=buildingProjectKey(project),wall=project.walls[0];
 const packet=(sourceId,items)=>({sourceId,projectId:project.id,projectRevision:project.revision,projectKey:key,items});
 const packets=[packet('architecture',project.walls.slice(0,2).map(w=>({id:w.id,name:w.id,objectIds:[w.id],scopeCode:'wall-net-volume',quantitySource:'netVolume',unit:'m3',unitRate:100,currency:'CNY',kind:'material',factor:1,discipline:'architecture',priceSource:source,priceDate:'2027-01-01',measurementBasis:'native geometry',sourceProjectKey:key}))),packet('coordination',[{...receipt.budgetInput.items[0],id:'duplicate-pipe'}])];
 const opts={currency:'CNY',requiredDisciplines:['architecture','structure','plumbing','hvac','electrical','fire','general','low-voltage']};
 return {raw,receipt,request,packets,opts,wall};
}
const run=x=>collectCombinedNativeBudget(x.raw,x.receipt,x.packets,x.opts,x.request);
for(const [use,n] of [['residential',2],['office',4]]){
 const a=await fixture(use,n),b=await fixture(use,n,2),digest=await hashJSON(a),before=await run(a),after=await run(b);
 assert.equal(before.mappedPipeReconciliation.reconciled.length,n);assert.equal(after.mappedPipeReconciliation.reconciled.length,n);assert.equal(after.rows.length,n+2);assert.equal(after.duplicateCount,1);assert.equal(after.totalCost,null);assert.equal(after.rows.filter(r=>r.cost===null).length,1);
 const wall=a.wall,area=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1)*wall.height-a.raw.project.openings.filter(o=>o.wallId===wall.id).reduce((s,o)=>s+o.width*o.height,0);
 near(after.knownCost-before.knownCost,-.05*area*100+20*(Math.hypot(5,.1)-Math.hypot(3,.1)));
 let unchanged=0;for(const r of after.rows){const old=before.rows.find(o=>o.scopeIdentity===r.scopeIdentity);if(![wall.id,'pipe-0'].includes(r.objectIds[0])){assert.equal(r.cost,old.cost);assert.equal(r.baseQuantity,old.baseQuantity);unchanged++;}}
 await assert.rejects(run({...b,request:a.request}));await assert.rejects(run({...b,receipt:a.receipt}));await assert.rejects(run({...b,packets:a.packets}));
 const bad=structuredClone(b);bad.request.rates[0].unitRate=99;await assert.rejects(run(bad));
 const alias=structuredClone(b);alias.packets[1].items[0].scopeCode='other';await assert.rejects(run(alias));
 const labour=structuredClone(b);labour.packets[1].items[0].kind='labor';await assert.rejects(run(labour));
 const snapshot=structuredClone(b);const pending=run(snapshot);snapshot.packets[0].items[0].unitRate=999;assert.deepEqual(await pending,after);
 const invalid=structuredClone(b);invalid.packets[0].projectRevision--;const reject=run(invalid);invalid.packets[0].projectRevision++;await assert.rejects(reject);
 const blocked=structuredClone(b);blocked.raw.conditions[0].items=blocked.raw.conditions[0].items.filter(r=>r.objectId!=='pipe-0');blocked.receipt=await buildNativeMepQuantityBudget(blocked.raw);await assert.rejects(run(blocked),/unresolved MEP ownership or scope/);blocked.packets=blocked.packets.slice(0,1);const partial=await run(blocked);assert.equal(partial.mappedPipeReconciliation.blocked.length,1);assert.ok(!partial.rows.some(r=>r.objectIds.includes('pipe-0')));assert.equal(partial.totalCost,null);
 const legacy=await collectCombinedNativeBudget(b.raw,b.receipt,b.packets,b.opts);assert.equal(legacy.knownCost,after.knownCost);assert.equal(legacy.rows.length,after.rows.length);
 // Full source evidence changes without a geometry-key change.
 const changed=structuredClone(b.raw.project);changed.provenance.reference+=' / changed source evidence';changed.provenance.geometryReviewed=!changed.provenance.geometryReviewed;
 const current=normalizeBuildingProject(changed),full=await hashJSON(current);assert.notEqual(full,b.raw.expectedProjectSHA256);assert.equal(buildingProjectKey(current),buildingProjectKey(b.raw.project));
 const raw={...b.raw,project:current,expectedProjectSHA256:full},receipt=await buildNativeMepQuantityBudget(raw);
 const strict={...b.opts,sourceBindingVersion:2},pinned=b.packets.map(p=>({...p,projectSHA256:b.raw.expectedProjectSHA256,sourceEvidence:source}));
 const mixed=await collectCombinedNativeBudget(raw,receipt,b.packets,b.opts);assert.equal(mixed.projectSHA256,full);assert.equal(mixed.reviewOnly,true);
 await assert.rejects(collectCombinedNativeBudget(raw,receipt,pinned,strict),/full project SHA/);
 await assert.rejects(collectCombinedNativeBudget(raw,receipt,b.packets,strict),/full project SHA/);
 const refreshed=pinned.map(p=>({...p,projectSHA256:full}));
 const fresh=await collectCombinedNativeBudget(raw,receipt,refreshed,strict);assert.equal(fresh.projectSHA256,full);assert.equal(fresh.sourceBindingVersion,2);assert.equal(fresh.knownCost,mixed.knownCost);assert.deepEqual(fresh.rows,mixed.rows);assert.equal(fresh.totalCost,null);assert.equal(fresh.reviewOnly,true);
 for(const [i,p] of refreshed.entries()){const e=fresh.externalPacketEvidence[i];assert.equal(e.sourceId,p.sourceId);assert.equal(e.projectSHA256,full);assert.equal(e.packetSHA256,await hashJSON(p));assert.equal(e.sourceEvidence,source);assert.deepEqual(e.priceEvidence,p.items.map(r=>({rowId:r.id,unitRate:r.unitRate??null,priceSource:r.priceSource??null,priceDate:r.priceDate??null})));}
 const missing=structuredClone(refreshed);delete missing[0].sourceEvidence;await assert.rejects(collectCombinedNativeBudget(raw,receipt,missing,strict),/source evidence/);
 await assert.rejects(collectCombinedNativeBudget(raw,receipt,refreshed,{...strict,sourceBindingVersion:3}),/source binding version/);
 const strictMapped=await collectCombinedNativeBudget(b.raw,b.receipt,pinned,strict,b.request);assert.deepEqual(strictMapped.rows,after.rows);assert.equal(strictMapped.knownCost,after.knownCost);
 const oldPinned=a.packets.map(p=>({...p,projectSHA256:a.raw.expectedProjectSHA256,sourceEvidence:source}));
 const strictBefore=await collectCombinedNativeBudget(a.raw,a.receipt,oldPinned,{...a.opts,sourceBindingVersion:2},a.request);
 assert.deepEqual(strictBefore.rows,before.rows);assert.equal(strictBefore.knownCost,before.knownCost);
 assert.equal(strictBefore.sourceBindingVersion,2);assert.notEqual(strictBefore.projectSHA256,strictMapped.projectSHA256);
 if(out)await writeFile(`${out}/${use}-strict.json`,JSON.stringify({fresh,strictMapped,strictBefore},null,2));
 console.log(JSON.stringify({use,strictRejects:4,legacyProvenanceRelabel:true,strictFresh:true,strictMapped:true,externalPackets:refreshed.length}));
 assert.equal(await hashJSON(a),digest);
 const summary={use,n,rows:after.rows.length,mapped:n,duplicateCount:after.duplicateCount,unchanged,unpriced:1,knownBefore:before.knownCost,knownAfter:after.knownCost,delta:after.knownCost-before.knownCost,negativeChecks:8,blockedExcluded:1,legacyStable:true,snapshotStable:true};
 if(out)await writeFile(`${out}/${use}.json`,JSON.stringify({summary,before,after},null,2));console.log(JSON.stringify(summary));
}
