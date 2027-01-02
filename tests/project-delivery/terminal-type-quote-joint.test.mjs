import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildRoomOpeningDelivery,verifyRoomOpeningDelivery} from '../../dist/core/hvac/room-opening-delivery.js';
import {previewRoomTerminalTypeChange} from '../../dist/core/hvac/room-terminal-type-change.js';
import {buildNativeMepQuantityBudget as budget,verifyNativeMepQuantityBudget as verifyBudget} from '../../dist/core/plumbing/room-mep-quantity-budget.js';
const S='Synthetic supplied conditions only; no engineering approval',basis={source:S,confirmed:true};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const pin=async(p,typeId)=>({typeId,typeSHA256:await hashJSON(p.bim.types.find(t=>t.id===typeId))});
const projectInput=async(raw,p)=>({...raw,project:p,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(p))});
// Independent 2-storey residential / 4-storey office geometry, different widths, window edits and rates.
for(const f of [{use:'residential',floors:2,w:7,d:5,people:3,delta:.6,oldRate:960,newRate:1430},{use:'office',floors:4,w:11,d:7,people:9,delta:1.1,oldRate:1820,newRate:2640}])test(`${f.use}: native window -> terminal type -> source-pinned quote`,async()=>{
 const {use,floors,w,d,people,delta,oldRate,newRate}=f;
 const p=createBuildingProject({name:'Synthetic '+use,floorCount:floors,width:32,depth:25});
 Object.assign(p,{id:'synthetic-joint-'+use,schemaVersion:2,spaces:[],walls:[],openings:[],program:[],bim:emptyBimData()});p.brief.use=use;
 p.bim.systems=[{id:'SYS',name:'Synthetic air',discipline:'mechanical'}];
 p.bim.types=[{id:'small-type',name:'Small',category:'equipment'},{id:'large-type',name:'Large',category:'equipment'}];
 const a=p.bim.authoring=emptyAuthoringData(),rooms=[],xy=[[1,1],[1+w,1],[1+w,1+d],[1,1+d]];
 a.nodes=xy.map(([x,y],i)=>({id:'N'+i,buildingId:p.buildings[0].id,x,y}));
 for(const {id:levelId} of p.levels){
  const spaceId=levelId+'-R',objectId=levelId+'-T',boundary=xy.map((_,i)=>{const wallId=levelId+'-W'+i;a.walls.push({id:wallId,startNodeId:'N'+i,endNodeId:'N'+((i+1)%4),levelId,kind:'external',thickness:.2,heightMode:'fixed',height:3});return {wallId};});
  a.rooms.push({id:spaceId,levelId,boundary});a.openings.push({id:levelId+'-G',wallId:boundary[0].wallId,kind:'window',offset:1.5,width:1.8,height:1.3,sill:.9});
  p.bim.elements.push({id:objectId,name:objectId,category:'equipment',typeId:'small-type',levelId,systemId:'SYS',geometry:{kind:'box',x:4,y:3,z:2.2,width:.5,depth:.4,height:.25,rotation:0}});
  rooms.push({spaceId,geometry:{...basis},envelope:{...basis,components:[...boundary.map(e=>({objectId:e.wallId,uWM2K:.5})),{objectId:levelId+'-G',uWM2K:2,azimuthDeg:180,shgc:.4,irradianceWM2:350}]},design:{...basis,temperatureC:25,relativeHumidity:.55,minimumSupplyM3S:.03,outdoorM3SPerPerson:.004,outdoorM3SPerM2:.0002},use:{...basis,purpose:use,occupants:people,sensibleWPerPerson:75,otherSensibleW:150,moistureKgSPerPerson:.00001,otherMoistureKgS:.00002},terminal:{...basis,objectId,maximumFlowM3S:.13}});
 }
 const project=normalizeBuildingProject(p),supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}},condition={...basis,conditionId:'summer',period:'peak',outdoorC:35,supply};
 const raw={project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'r1',condition,rooms};
 const baseline=await buildRoomOpeningDelivery(raw),load=baseline.rooms[0].sensibleW,moisture=baseline.rooms[0].moistureKgS;
 const reference=((2*(w+d)*3-1.8*1.3)*.5+1.8*1.3*2)*10+1.8*1.3*.4*350+people*75+150;
 near(load,reference);
 const r=raw.rooms[0],objectId=r.terminal.objectId,at={conditionId:'summer',period:'peak',indoorC:25,outdoorC:35,relativeHumidity:.55};delete r.terminal;
 const deltaW=delta*1.3*((2-.5)*10+.4*350);
 const small={id:'small',...basis,...at,sensibleCapacityW:load+1,moistureCapacityKgS:moisture},large={...small,id:'large',sensibleCapacityW:load+deltaW+30};
 r.thermalTerminal={...basis,...at,objectId,kind:'vrf-cooling',capacityCandidates:[small,large],coordination:{...basis,mountingLoadN:200,serviceClearanceM:.4}};
 const oldInputSHA=await hashJSON(raw),before=await buildRoomOpeningDelivery(raw);assert.equal(before.rooms[0].thermalTerminal.capacitySelection.selectedId,'small');
 const items=[];for(const e of project.bim.elements)items.push({objectId:e.id,discipline:'hvac',ownershipSource:S,measurementBasis:'native device count',unitRate:e.id===objectId?oldRate:300,priceSource:S,priceDate:'2027-01-02',equipmentTypePin:await pin(project,e.typeId)});
 // Repeated conditions must not duplicate the same physical equipment.
 const quoteInput={project,expectedProjectSHA256:await hashJSON(project),conditions:[{conditionId:'summer',items},{conditionId:'winter',items:structuredClone(items)}]};
 const oldQuote=await budget(quoteInput);assert.equal(oldQuote.quantityRows.length,floors);assert.equal(oldQuote.budget.knownCost,oldRate+300*(floors-1));
 const edited=applyAuthoringCommands(project,[{op:'update',collection:'openings',id:p.levels[0].id+'-G',changes:{width:1.8+delta}}]);
 const changed={...(await projectInput(structuredClone(raw),edited)),sourceRevision:'r2'};
 const current=await buildRoomOpeningDelivery(changed);near(current.rooms[0].sensibleW-load,deltaW);assert.equal(current.rooms[0].thermalTerminal.capacitySelection.selectedId,'large');
 const mapping={...basis,spaceId:r.spaceId,objectId,candidateId:'large',candidateSHA256:await hashJSON(large),...(await pin(edited,'large-type')),dimensionsM:{width:.9,depth:.5,height:.3},nextSourceRevision:'r3'};
 const out=await previewRoomTerminalTypeChange(changed,current,mapping);
 assert.equal(out.input.project.bim.elements.find(e=>e.id===objectId).typeId,'large-type');assert.equal(out.coordinationNeedsRenewal,true);
 assert.equal(out.result.rooms[0].thermalTerminal.placement.mountingLoadN,null);assert.deepEqual(out.result.rooms.slice(1),current.rooms.slice(1));
 await assert.rejects(verifyRoomOpeningDelivery(out.input,current),/stale/);
 await assert.rejects(previewRoomTerminalTypeChange(changed,current,{...mapping,confirmed:false}));
 const repricedInput=await projectInput(structuredClone(quoteInput),out.input.project);
 const stale=await budget(repricedInput),row=(result)=>result.quantityRows.find(x=>x.objectId===objectId);
 assert.equal(stale.association.projectSHA256,out.result.association.projectSHA256);
 assert.equal(row(stale).quantity,1);assert.equal(row(stale).cost,null);assert.equal(row(stale).equipmentTypeReview.status,'stale');assert.equal(stale.budget.knownCost,300*(floors-1));
 const unchanged=(result)=>result.quantityRows.filter(x=>x.objectId!==objectId);assert.deepEqual(unchanged(stale),unchanged(oldQuote));
 await assert.rejects(verifyBudget(repricedInput,oldQuote),/stale or altered/);
 await assert.rejects(budget({...repricedInput,expectedProjectSHA256:quoteInput.expectedProjectSHA256}),/stale project/);
 for(const c of repricedInput.conditions){const v=c.items.find(x=>x.objectId===objectId);v.equipmentTypePin=out.currentTypePin;v.unitRate=newRate;}
 const fresh=await budget(repricedInput);assert.equal(row(fresh).cost,newRate);assert.equal(row(fresh).equipmentTypeReview.status,'matched');assert.equal(fresh.budget.knownCost-oldQuote.budget.knownCost,newRate-oldRate);assert.deepEqual(unchanged(fresh),unchanged(oldQuote));
 await verifyBudget(repricedInput,fresh);assert.equal(fresh.budget.totalCost,null);assert.equal(fresh.engineeringApproved,false);
 const missing=structuredClone(repricedInput);for(const c of missing.conditions)c.items.find(x=>x.objectId===objectId).unitRate=null;const missingQuote=await budget(missing);assert.equal(row(missingQuote).cost,null);assert.deepEqual(unchanged(missingQuote),unchanged(oldQuote));
 assert.equal(await hashJSON(raw),oldInputSHA);assert.equal(out.readyForConstruction,false);
 console.log(JSON.stringify({use,floors,oldLoadW:load,newLoadW:current.rooms[0].sensibleW,loadDeltaW:deltaW,selected:out.candidateId,type:out.currentTypePin.typeId,previousSubtotal:oldQuote.budget.knownCost,staleSubtotal:stale.budget.knownCost,newSubtotal:fresh.budget.knownCost,priceDelta:newRate-oldRate,unaffected:floors-1,wholeBudget:fresh.budget.totalCost}));
});
