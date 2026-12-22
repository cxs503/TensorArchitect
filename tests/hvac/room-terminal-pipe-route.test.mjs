import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildRoomOpeningDelivery} from '../../dist/core/hvac/room-opening-delivery.js';
import {buildRoomTerminalPipeRoute as solve,verifyRoomTerminalPipeRoute as verify,thermalRouteObjectSHA256 as context} from '../../dist/core/hvac/room-terminal-pipe-route.js';
const S='Independent public synthetic fixture';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
async function openingFixture({width=8,purpose='Synthetic gallery',occupants=6}={}){
 const p=createBuildingProject({floorCount:2});
 Object.assign(p,{id:'SYNTHETIC-GALLERY',schemaVersion:2,spaces:[],walls:[],openings:[],program:[],bim:emptyBimData()});
 p.site.northDegrees=20;
 p.bim.systems=[{id:'SYS',name:'Public test air',discipline:'mechanical'}];
 const a=p.bim.authoring=emptyAuthoringData(),rooms=[],basis={source:S,confirmed:true};
 const xy=[[1,1],[1+width,1],[1+width,6],[1,6]];
 a.nodes=xy.map(([x,y],i)=>({id:'N'+i,buildingId:p.buildings[0].id,x,y}));
 for(const {id:levelId} of p.levels){
  const spaceId=levelId+'-R',terminalId=levelId+'-T';
  const boundary=xy.map((_,i)=>{
   const wallId=levelId+'-W'+i;
   a.walls.push({id:wallId,startNodeId:'N'+i,endNodeId:'N'+((i+1)%4),levelId,kind:'external',thickness:.2,heightMode:'fixed',height:3});
   return {wallId};
  });
  a.rooms.push({id:spaceId,levelId,boundary});
  a.openings.push({id:levelId+'-G',wallId:boundary[0].wallId,kind:'window',anchor:'end',offset:2,width:2,height:1.5,sill:.8},
   {id:levelId+'-D',wallId:boundary[2].wallId,kind:'door',offset:2,width:1,height:2,sill:0});
  p.bim.elements.push({id:terminalId,name:terminalId,category:'equipment',levelId,systemId:'SYS',
   geometry:{kind:'box',x:5,y:3,z:2.4,width:.5,depth:.4,height:.25,rotation:30}});
  rooms.push({spaceId,geometry:{...basis},
   envelope:{...basis,components:[...boundary.map(e=>({objectId:e.wallId,uWM2K:.5})),
    {objectId:levelId+'-G',uWM2K:2,azimuthDeg:160,shgc:.4,irradianceWM2:350},
    {objectId:levelId+'-D',uWM2K:1.5}]},
   design:{...basis,temperatureC:25,relativeHumidity:.55,minimumSupplyM3S:.03,outdoorM3SPerPerson:.004,outdoorM3SPerM2:.0002},
   use:{...basis,purpose,occupants,sensibleWPerPerson:75,otherSensibleW:150,moistureKgSPerPerson:.00001,otherMoistureKgS:.00002},
   terminal:{...basis,objectId:terminalId,maximumFlowM3S:.13}});
 }
 const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
 const project=normalizeBuildingProject(p);
 return {project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-fixture-1',
  condition:{...basis,conditionId:'summer',period:'12:00-13:00 local',outdoorC:35,supply},rooms};
}

async function fixture(options){
 const x=await openingFixture(options),p=x.project;
 p.bim.systems.push({id:'PIPE',name:'Public test pipe',discipline:'plumbing'});
 for(const r of x.rooms){
  const level=p.levels.find(l=>r.spaceId===l.id+'-R'),L=level.id,b=p.buildings.find(b=>b.id===level.buildingId);
  const t=p.bim.elements.find(e=>e.id===L+'-T');t.geometry.rotation=0;
  p.bim.elements.push({id:L+'-P',name:'Remote source',category:'equipment',levelId:L,systemId:'SYS',geometry:{kind:'box',x:7,y:3,z:2.4,width:.5,depth:.4,height:.25,rotation:0}});
  for(const [i,y] of [3.1,3.3].entries())p.bim.elements.push({id:L+'-PIPE'+i,name:'Test pipe',category:'pipe',levelId:L,systemId:'PIPE',geometry:{kind:'segment',start:[5.5,y,2.525],end:[7,y,2.525],section:'circle',diameter:.04,wallThickness:.002}});
  r.thermalTerminal={confirmed:true,source:S,objectId:L+'-T',kind:'vrf-cooling',conditionId:x.condition.conditionId,period:x.condition.period,indoorC:r.design.temperatureC,outdoorC:x.condition.outdoorC,relativeHumidity:r.design.relativeHumidity,sensibleCapacityW:2000,moistureCapacityKgS:.0001};delete r.terminal;
 }
 x.project=normalizeBuildingProject(p);x.expectedProjectSHA256=await hashJSON(x.project);
 const calc=await buildRoomOpeningDelivery(x),routes=[];
 for(const r of calc.rooms){const L=r.levelId,level=x.project.levels.find(l=>l.id===L),b=x.project.buildings.find(b=>b.id===level.buildingId),z=level.elevation+2.525;
  for(const [i,role] of ['refrigerant-liquid','refrigerant-gas'].entries()){
   const y=b.y+[3.1,3.3][i],port=(x,n)=>({confirmed:true,source:S,pointM:[b.x+x,y,z],normalM:[n,0,0],diameterM:.036});
   routes.push({spaceId:r.spaceId,role,roomDependencySHA256:r.dependencySHA256,confirmed:true,source:S,remoteId:L+'-P',pipeSystemId:'PIPE',terminalContextSHA256:await context(x.project,L+'-T','equipment'),remoteContextSHA256:await context(x.project,L+'-P','equipment'),terminalPort:port(5.5,1),remotePort:port(7,-1),segments:[{objectId:L+'-PIPE'+i,contextSHA256:await context(x.project,L+'-PIPE'+i,'pipe'),direction:'start-to-end'}]});
  }
 }
 return {openingInput:x,routes};
}
test('room thermal duty to live pipe segments and ports, same-version quantities and revision isolation',async()=>{
 const x=await fixture(),a=await solve(x);assert.equal(a.coverage.expectedRoutes,4);assert.equal(a.coverage.candidateRoutes,4);
 for(const r of a.rows){near(r.lengthM,1.5);near(r.verticalSpanM,0);near(r.terminalPort.openingAreaM2,Math.PI*.018**2);near(r.remotePort.normalDot,1);}
 assert.equal(a.engineeringApproved,false);await verify(x,a);assert.deepEqual(JSON.parse(a.calculationJSON).rows,a.rows);
 const changed=structuredClone(x),p=applyAuthoringCommands(changed.openingInput.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 changed.openingInput.project=p;changed.openingInput.expectedProjectSHA256=await hashJSON(p);changed.openingInput.sourceRevision='public-fixture-2';
 const c=await solve(changed);assert.equal(c.coverage.candidateRoutes,2);assert.equal(c.rows[0].issues[0],'stale-room-duty');assert.deepEqual(c.rows.slice(2),a.rows.slice(2));await assert.rejects(verify(changed,a),/stale/);
 const fresh=await buildRoomOpeningDelivery(changed.openingInput);for(const r of changed.routes.slice(0,2))r.roomDependencySHA256=fresh.rooms[0].dependencySHA256;
 const d=await solve(changed);assert.equal(d.coverage.candidateRoutes,4);near(d.rows[0].lengthM,1.5);
 console.log('terminal route',JSON.stringify({before:a.coverage,stale:c.coverage,reconfirmed:d.coverage,lengthM:d.rows[0].lengthM,portAreaM2:d.rows[0].terminalPort.openingAreaM2,csvBytes:Buffer.byteLength(d.routeCSV)}));
});
test('missing or mismatched ports, pipe edits, duplicate segments and forged results',async()=>{
 const x=await fixture(),a=await solve(x);x.routes[0].terminalPort.confirmed=false;let b=await solve(x);assert.equal(b.rows[0].status,'requires-correction');assert.deepEqual(b.rows.slice(1),a.rows.slice(1));
 x.routes[0].terminalPort.confirmed=true;x.routes[0].remotePort.normalM=[1,0,0];b=await solve(x);assert.ok(b.rows[0].issues.includes('to:duct-normal-mismatch'));
 x.routes[0].remotePort.normalM=[-1,0,0];x.routes[0].remotePort.diameterM=.02;b=await solve(x);assert.ok(b.rows[0].issues.includes('to:clear-section-mismatch'));
 x.routes[0].remotePort.diameterM=.036;x.openingInput.project.bim.elements.find(e=>e.id==='L01-PIPE0').geometry.end[0]=6.9;x.openingInput.expectedProjectSHA256=await hashJSON(x.openingInput.project);
 b=await solve(x);assert.ok(b.rows[0].issues.includes('stale-pipe-context'));assert.deepEqual(b.rows.slice(1),a.rows.slice(1));
 x.routes[0].segments[0].contextSHA256=await context(x.openingInput.project,'L01-PIPE0','pipe');b=await solve(x);assert.ok(b.rows[0].issues.includes('to:endpoint-gap'));near(b.rows[0].lengthM,1.4);
 const forged=structuredClone(b);forged.rows[0].lengthM=0;await assert.rejects(verify(x,forged),/altered/);
 x.routes[1].segments=x.routes[0].segments;await assert.rejects(solve(x),/reused pipe/);
});
test('actual two-floor pipe chain and independent radiant water demand',async()=>{
 const x=await fixture(),o=x.openingInput,p=o.project,l=p.levels[0],upper=p.levels[1],rise=upper.elevation-l.elevation;
 // Replace one path by three actual BIM segments, with an independent upper-level remote equipment.
 const first=x.routes[0],pipe=p.bim.elements.find(e=>e.id==='L01-PIPE0');pipe.geometry.end=[6,3.1,2.525];
 p.bim.elements.push({id:'UP-V',name:'Synthetic riser',category:'pipe',levelId:l.id,systemId:'PIPE',geometry:{kind:'segment',start:[6,3.1,2.525],end:[6,3.1,2.525+rise],section:'circle',diameter:.04,wallThickness:.002}},
 {id:'UP-H',name:'Synthetic upper run',category:'pipe',levelId:upper.id,systemId:'PIPE',geometry:{kind:'segment',start:[6,3.1,2.525],end:[6.8,3.1,2.525],section:'circle',diameter:.04,wallThickness:.002}},
 {id:'UP-E',name:'Synthetic upper equipment',category:'equipment',levelId:upper.id,systemId:'SYS',geometry:{kind:'box',x:6.8,y:3,z:2.4,width:.5,depth:.4,height:.25,rotation:0}});
 o.project=normalizeBuildingProject(p);o.expectedProjectSHA256=await hashJSON(o.project);
 first.remoteId='UP-E';first.remoteContextSHA256=await context(o.project,'UP-E','equipment');first.remotePort.pointM=[first.remotePort.pointM[0]-.2,first.remotePort.pointM[1],first.remotePort.pointM[2]+rise];
 first.segments=await Promise.all(['L01-PIPE0','UP-V','UP-H'].map(async objectId=>({objectId,contextSHA256:await context(o.project,objectId,'pipe'),direction:'start-to-end'})));
 let a=await solve(x);assert.equal(a.rows[0].status,'candidate-centerline-port-fit');near(a.rows[0].lengthM,1.3+rise);near(a.rows[0].verticalSpanM,rise);assert.equal(a.rows[0].segments[2].levelId,upper.id);
 // A distinct segment cannot claim an already assigned physical port.
 const dup=structuredClone(x);dup.routes[1].terminalPort.pointM=dup.routes[0].terminalPort.pointM;await assert.rejects(solve(dup),/reused equipment port/);
 // The same adapter supports radiant supply/return, without asserting a hydraulic solution.
 const h=await fixture(),input=h.openingInput;input.condition.outdoorC=0;input.condition.conditionId='winter';
 for(const r of input.rooms){r.envelope.components[4].irradianceWM2=0;Object.assign(r.thermalTerminal,{kind:'radiant-heating',conditionId:'winter',outdoorC:0,water:{confirmed:true,source:S,supplyC:40,returnC:35,cpJKgK:4180,maximumMassFlowKgS:.08,lossW:100}});delete r.thermalTerminal.moistureCapacityKgS;}
 const duty=await buildRoomOpeningDelivery(input);
 for(const [i,r] of h.routes.entries()){r.role=i%2?'heating-return':'heating-supply';r.roomDependencySHA256=duty.rooms[Math.floor(i/2)].dependencySHA256;}
 const heat=await solve(h);assert.equal(heat.coverage.candidateRoutes,4);near(heat.rows[0].requiredWaterKgS,(537.5+100)/(4180*5));assert.equal(heat.engineeringApproved,false);
 console.log('terminal cross-level and heating',JSON.stringify({lengthM:a.rows[0].lengthM,riseM:a.rows[0].verticalSpanM,waterKgS:heat.rows[0].requiredWaterKgS}));
 const invalid=structuredClone(h);invalid.routes[0].remoteId='=1+1';const bad=await solve(invalid);assert.equal(bad.rows[0].status,'blocked');assert.ok(bad.routeCSV.includes("\"'=1+1\""));
});

import {buildRoomTerminalWaterDuty as waterDuty,verifyRoomTerminalWaterDuty as verifyWater} from '../../dist/core/hvac/room-terminal-water-duty.js';
async function waterFixture(options){
 const h=await fixture(options),input=h.openingInput;input.condition.outdoorC=0;input.condition.conditionId='winter';
 for(const r of input.rooms){r.envelope.components[4].irradianceWM2=0;Object.assign(r.thermalTerminal,{kind:'radiant-heating',conditionId:'winter',outdoorC:0,water:{confirmed:true,source:S,supplyC:40,returnC:35,cpJKgK:4180,maximumMassFlowKgS:.08,lossW:100}});delete r.thermalTerminal.moistureCapacityKgS;}
 const duty=await buildRoomOpeningDelivery(input);
 for(const [i,r] of h.routes.entries()){r.role=i%2?'heating-return':'heating-supply';r.roomDependencySHA256=duty.rooms[Math.floor(i/2)].dependencySHA256;}
 const receipt=await solve(h),pairs=[];
 for(const r of duty.rooms){const pair=receipt.rows.filter(v=>v.spaceId===r.spaceId);pairs.push({spaceId:r.spaceId,routePairSHA256:await hashJSON(pair),confirmed:true,source:S,fluid:{densityKgM3:1000,dynamicViscosityPaS:.001,source:S},segments:pair.flatMap(v=>v.segments.map(s=>({objectId:s.objectId,contextSHA256:s.contextSHA256,roughnessM:0,minorLossCoefficient:2,source:S}))),equipmentLossPa:1200,availableDifferentialPa:2000,massFlowKgS:pair[0].requiredWaterKgS});}
 return {routeInput:h,pairs};
}
test('live heating pipe pair prescribed-flow losses against independent laminar reference, revision replay and unaffected pair',async()=>{
 const x=await waterFixture(),a=await waterDuty(x);assert.equal(a.coverage.candidatePairs,2);assert.equal(a.coverage.calculatedPairs,2);
 const q=(537.5+100)/(4180*5)/1000,d=.036,v=q/(Math.PI*d*d/4),reference=2*(128*.001*1.5*q/(Math.PI*d**4)+2*1000*v*v/2);
 near(a.rows[0].flowM3S,q);near(a.rows[0].pipeLossPa,reference);near(a.rows[0].totalLossPa,reference+1200);near(a.rows[0].hydraulicPowerW,(reference+1200)*q);
 assert.ok(a.rows[0].segments.every(s=>s.regime==='laminar'));assert.equal(a.engineeringApproved,false);await verifyWater(x,a);assert.deepEqual(JSON.parse(a.calculationJSON).rows,a.rows);
 const revised=structuredClone(x),o=revised.routeInput.openingInput;o.project=applyAuthoringCommands(o.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);o.expectedProjectSHA256=await hashJSON(o.project);o.sourceRevision='public-fixture-2';
 let b=await waterDuty(revised);assert.equal(b.rows[0].issues[0],'incomplete-current-pipe-pair');assert.deepEqual(b.rows[1],a.rows[1]);await assert.rejects(verifyWater(revised,a),/stale/);
 const fresh=await buildRoomOpeningDelivery(o);for(const r of revised.routeInput.routes.slice(0,2))r.roomDependencySHA256=fresh.rooms[0].dependencySHA256;
 b=await waterDuty(revised);assert.equal(b.rows[0].issues[0],'stale-hydraulic-basis');assert.deepEqual(b.rows[1],a.rows[1]);
 const current=await solve(revised.routeInput);revised.pairs[0].routePairSHA256=await hashJSON(current.rows.slice(0,2));revised.pairs[0].massFlowKgS=current.rows[0].requiredWaterKgS;
 b=await waterDuty(revised);assert.equal(b.coverage.candidatePairs,2);assert.ok(b.rows[0].pipeLossPa>a.rows[0].pipeLossPa);assert.deepEqual(b.rows[1],a.rows[1]);
 console.log('water-duty',JSON.stringify({original:a.rows[0],reference,changed:{flowM3S:b.rows[0].flowM3S,pipeLossPa:b.rows[0].pipeLossPa,totalLossPa:b.rows[0].totalLossPa},csvBytes:Buffer.byteLength(b.waterCSV)}));
});
test('missing hydraulic evidence, insufficient pressure, zero explicit local loss and forged result',async()=>{
 const x=await waterFixture(),a=await waterDuty(x);delete x.pairs[0].segments[0].minorLossCoefficient;let b=await waterDuty(x);assert.equal(b.rows[0].status,'blocked');assert.equal(b.rows[0].totalLossPa,null);assert.deepEqual(b.rows[1],a.rows[1]);
 x.pairs[0].segments[0].minorLossCoefficient=0;b=await waterDuty(x);assert.equal(b.coverage.calculatedPairs,2);assert.ok(b.rows[0].pipeLossPa<a.rows[0].pipeLossPa);
 x.pairs[0].availableDifferentialPa=1000;b=await waterDuty(x);assert.equal(b.rows[0].status,'insufficient-pressure');assert.equal(b.coverage.candidatePairs,1);assert.deepEqual(b.rows[1],a.rows[1]);
 const forged=structuredClone(b);forged.rows[0].totalLossPa=0;await assert.rejects(verifyWater(x,forged),/altered/);
 x.pairs[0].massFlowKgS=0;b=await waterDuty(x);assert.equal(b.rows[0].issues[0],'inconsistent-specified-flow');assert.deepEqual(b.rows[1],a.rows[1]);
});

import {buildRoomTerminalPenetration as penetration,verifyRoomTerminalPenetration as verifyPenetration,slabContextSHA256} from '../../dist/core/hvac/room-terminal-penetration.js';
const rectangle=(x,y,X,Y)=>[[x,y],[X,y],[X,Y],[x,Y]];
async function penetrationFixture(){
 const x=await fixture(),o=x.openingInput,p=o.project,l=p.levels[0],upper=p.levels[1],rise=upper.elevation-l.elevation;
 const first=x.routes[0];p.bim.elements.find(e=>e.id==='L01-PIPE0').geometry.end=[6,3.1,2.525];
 p.bim.elements.push({id:'UP-V',name:'Synthetic riser',category:'pipe',levelId:l.id,systemId:'PIPE',geometry:{kind:'segment',start:[6,3.1,2.525],end:[6,3.1,2.525+rise],section:'circle',diameter:.04,wallThickness:.002}},
 {id:'UP-H',name:'Synthetic upper run',category:'pipe',levelId:upper.id,systemId:'PIPE',geometry:{kind:'segment',start:[6,3.1,2.525],end:[6.8,3.1,2.525],section:'circle',diameter:.04,wallThickness:.002}},
 {id:'UP-E',name:'Synthetic upper equipment',category:'equipment',levelId:upper.id,systemId:'SYS',geometry:{kind:'box',x:6.8,y:3,z:2.4,width:.5,depth:.4,height:.25,rotation:0}},
 {id:'SYN-SLAB',name:'Synthetic slab',category:'slab',levelId:upper.id,geometry:{kind:'extrusion',profile:rectangle(1,1,9,6),holes:[rectangle(5.94,3.04,6.06,3.16)],z:0,height:.2}});
 o.project=normalizeBuildingProject(p);o.expectedProjectSHA256=await hashJSON(o.project);
 first.remoteId='UP-E';first.remoteContextSHA256=await context(o.project,'UP-E','equipment');first.remotePort.pointM=[first.remotePort.pointM[0]-.2,first.remotePort.pointM[1],first.remotePort.pointM[2]+rise];
 first.segments=await Promise.all(['L01-PIPE0','UP-V','UP-H'].map(async objectId=>({objectId,contextSHA256:await context(o.project,objectId,'pipe'),direction:'start-to-end'})));
 const current=await solve(x);assert.equal(current.coverage.candidateRoutes,4);
 const inventories=await Promise.all(current.rows.map(async r=>({spaceId:r.spaceId,role:r.role,routeRowSHA256:await hashJSON(r),confirmed:true,source:S,crossings:[]})));
 inventories[0].crossings=[{pipeId:'UP-V',slabId:'SYN-SLAB',slabContextSHA256:await slabContextSHA256(o.project,'SYN-SLAB'),geometrySource:S,insulationM:.015,insulationSource:S,radialAllowanceM:.01,allowanceSource:S}];
 return {routeInput:x,inventories};
}
test('terminal penetration adapter uses normalized project, live route and independently checked aperture',async()=>{
 const x=await penetrationFixture(),a=await penetration(x),c=a.rows[0].crossings[0];
 assert.equal(a.coverage.expectedRoutes,4);assert.equal(a.coverage.calculatedCrossings,1);assert.equal(a.coverage.declaredClearRoutes,1);assert.equal(a.coverage.noDeclaredCrossingRoutes,3);
 near(c.candidateOpening.widthM,.04+2*(.015+.01));near(c.candidateOpening.depthM,.09);near(c.bestInstallationMarginM,(.12-.09)/2);
 assert.equal(c.status,'clear-for-declared-crossing');assert.equal(a.readyForConstruction,false);await verifyPenetration(x,a);assert.deepEqual(JSON.parse(a.calculationJSON).rows,a.rows);
 const missing=structuredClone(x);delete missing.inventories[0].crossings[0].insulationM;const m=await penetration(missing);assert.equal(m.rows[0].status,'incomplete');assert.deepEqual(m.rows.slice(1),a.rows.slice(1));
 missing.inventories.shift();assert.equal((await penetration(missing)).rows[0].status,'blocked');
 const forged=structuredClone(a);forged.rows[0].crossings[0].candidateOpening.widthM=0;await assert.rejects(verifyPenetration(x,forged),/altered/);
 console.log('penetration',JSON.stringify({coverage:a.coverage,widthM:c.candidateOpening.widthM,marginM:c.bestInstallationMarginM,csvBytes:Buffer.byteLength(a.penetrationCSV)}));
});
test('slab revision must normalize before hashing, stale host isolated, current narrow aperture rejected',async()=>{
 const x=await penetrationFixture(),a=await penetration(x),o=x.routeInput.openingInput;
 const edit=structuredClone(o.project);edit.bim.elements.find(e=>e.id==='SYN-SLAB').geometry.holes=[rectangle(5.975,3.075,6.025,3.125)];
 o.project=edit; // Same revision deliberately; hash normalized project, never raw edited geometry.
 await assert.rejects(penetration(x),/stale project digest/);
 o.project=normalizeBuildingProject(edit);o.expectedProjectSHA256=await hashJSON(o.project);
 const stale=await penetration(x);assert.equal(stale.rows[0].crossings[0].issue,'stale-slab-context');assert.deepEqual(stale.rows.slice(1),a.rows.slice(1));
 x.inventories[0].crossings[0].slabContextSHA256=await slabContextSHA256(o.project,'SYN-SLAB');const b=await penetration(x);
 assert.equal(b.rows[0].status,'requires-correction');assert.equal(b.rows[0].crossings[0].status,'insulation-not-contained');near(b.rows[0].crossings[0].bestInstallationMarginM,-.02);await assert.rejects(verifyPenetration(x,a),/stale/);await verifyPenetration(x,b);
 const changed=structuredClone(x),ci=changed.routeInput.openingInput;ci.project=applyAuthoringCommands(ci.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);ci.expectedProjectSHA256=await hashJSON(ci.project);
 const c=await penetration(changed);assert.equal(c.rows[0].issues[0],'route-not-current-candidate');assert.deepEqual(c.rows.slice(2),b.rows.slice(2));
 const duty=await buildRoomOpeningDelivery(ci);for(const r of changed.routeInput.routes.slice(0,2))r.roomDependencySHA256=duty.rooms[0].dependencySHA256;
 const staleRoute=await penetration(changed);assert.equal(staleRoute.rows[0].issues[0],'stale-route-inventory');
 console.log('penetration revision',JSON.stringify({stale:stale.rows[0].crossings[0].issue,current:b.rows[0].crossings[0].status,marginM:b.rows[0].crossings[0].bestInstallationMarginM,window:c.rows[0].issues[0]}));
});

import {buildRoomTerminalClearance as terminalClearance,verifyRoomTerminalClearance as verifyClearance,terminalClearanceHostSHA256} from '../../dist/core/hvac/room-terminal-clearance.js';
async function terminalClearanceFixture(){
 const routeInput=await fixture(),receipt=await solve(routeInput),p=routeInput.openingInput.project;
 const basis=async r=>({objectId:r.segments[0].objectId,routeRowSHA256:await hashJSON(r),contextSHA256:r.segments[0].contextSHA256,geometrySource:S,insulationM:.01,insulationSource:S});
 const b=await Promise.all(receipt.rows.map(basis));
 const zone={id:'PUBLIC-ACCESS',kind:'maintenance',hostId:receipt.rows[0].terminalId,levelId:receipt.rows[0].segments[0].levelId,minLocalM:[5.6,3.4,2.4],maxLocalM:[6.8,3.8,2.65],requiredClearanceM:.1,source:S};
 zone.hostContextSHA256=await terminalClearanceHostSHA256(p,zone.kind,zone.hostId);
 return {routeInput,checks:[{checkId:'ACCESS',kind:'pipe-zone',confirmed:true,source:S,pipes:[b[0]],zone},{checkId:'PAIR',kind:'pipe-pipe',confirmed:true,source:S,pipes:[b[0],b[1]],requiredClearanceM:.1},{checkId:'UPPER',kind:'pipe-pipe',confirmed:true,source:S,pipes:[b[2],b[3]],requiredClearanceM:.1}]};
}
test('terminal route clearance uses actual reserved zone and finite pipe pair distances',async()=>{
 const x=await terminalClearanceFixture(),r=await terminalClearance(x);
 assert.equal(r.coverage.calculatedChecks,3);assert.equal(r.coverage.clearChecks,3);assert.equal(r.coverage.expectedRoutes,4);
 near(r.rows[0].calculation.distanceM,.3);near(r.rows[0].calculation.marginM,.17);near(r.rows[1].calculation.distanceM,.2);near(r.rows[1].calculation.marginM,.04);
 const edit=structuredClone(x);edit.checks[0].zone.minLocalM[1]=3.12;const changed=await terminalClearance(edit);assert.equal(changed.rows[0].status,'envelope-conflict');near(changed.rows[0].calculation.envelopeGapM,-.01);assert.deepEqual(changed.rows.slice(1),r.rows.slice(1));
 assert.equal(r.readyForConstruction,false);await verifyClearance(x,r);await assert.rejects(verifyClearance(edit,r),/stale/);
 assert.deepEqual(JSON.parse(r.calculationJSON).rows,r.rows);assert.ok(r.clearanceCSV.includes('PUBLIC-ACCESS'));
 console.log('terminal clearance',JSON.stringify({coverage:r.coverage,accessMargin:r.rows[0].calculation.marginM,pairMargin:r.rows[1].calculation.marginM,conflictGap:changed.rows[0].calculation.envelopeGapM,csvBytes:Buffer.byteLength(r.clearanceCSV)}));
});
test('clearance evidence isolates missing insulation, stale room/host and undeclared routes',async()=>{
 const x=await terminalClearanceFixture(),a=await terminalClearance(x);
 const missing=structuredClone(x);delete missing.checks[0].pipes[0].insulationM;const m=await terminalClearance(missing);assert.equal(m.rows[0].status,'blocked');assert.equal(m.rows[1].status,'blocked');assert.deepEqual(m.rows[2],a.rows[2]);
 const inconsistent=JSON.parse(JSON.stringify(x));inconsistent.checks[0].pipes[0].insulationM=.02;const z=await terminalClearance(inconsistent);assert.equal(z.rows[0].issue,'inconsistent-shared-pipe-basis');assert.equal(z.rows[1].issue,'inconsistent-shared-pipe-basis');assert.deepEqual(z.rows[2],a.rows[2]);
 const empty=await terminalClearance({...x,checks:[]});assert.equal(empty.coverage.routesWithoutDeclaredChecks,4);assert.ok(empty.routeRows.every(r=>r.status==='no-declared-check'));
 const forged=structuredClone(x);forged.checks[0].zone.hostContextSHA256='0'.repeat(64);assert.equal((await terminalClearance(forged)).rows[0].issue,'stale-clearance-host');
 const changed=structuredClone(x),o=changed.routeInput.openingInput;o.project=applyAuthoringCommands(o.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);o.expectedProjectSHA256=await hashJSON(o.project);
 const stale=await terminalClearance(changed);assert.equal(stale.rows[0].issue,'pipe-route-not-current-candidate');assert.equal(stale.rows[1].status,'blocked');assert.deepEqual(stale.rows[2],a.rows[2]);
 const duty=await buildRoomOpeningDelivery(o);for(const r of changed.routeInput.routes.slice(0,2))r.roomDependencySHA256=duty.rooms[0].dependencySHA256;
 assert.equal((await terminalClearance(changed)).rows[0].issue,'stale-pipe-clearance-basis');await assert.rejects(verifyClearance(changed,a),/stale/);
 const receipt=await solve(changed.routeInput);for(const c of changed.checks.slice(0,2))for(const v of c.pipes){const r=receipt.rows.find(r=>r.segments.some(s=>s.objectId===v.objectId));v.routeRowSHA256=await hashJSON(r);}
 const rebound=await terminalClearance(changed);assert.equal(rebound.coverage.calculatedChecks,3);assert.deepEqual(rebound.rows[2],a.rows[2]);
 const duplicate=structuredClone(x);duplicate.checks.push({...duplicate.checks[1],checkId:'DUPLICATE'});await assert.rejects(terminalClearance(duplicate),/duplicate clearance check/);
});

import {buildRoomTerminalCondensateDuty,verifyRoomTerminalCondensateDuty,terminalCondensateConnectionSHA256} from '../../dist/core/hvac/room-terminal-condensate-duty.js';
async function terminalDrainFixture(options){
 const o=await openingFixture(options),p=o.project,topology={source:S,endpointToleranceM:1e-6,nodes:[],pipes:[]};
 p.bim.systems.push({id:'DRAIN',name:'Synthetic gravity drainage',discipline:'plumbing'});
 for(const r of o.rooms){
  const l=p.levels.find(v=>r.spaceId===v.id+'-R'),b=p.buildings.find(v=>v.id===l.buildingId),L=l.id;
  r.thermalTerminal={confirmed:true,source:S,objectId:r.terminal.objectId,kind:'vrf-cooling',conditionId:o.condition.conditionId,period:o.condition.period,indoorC:r.design.temperatureC,outdoorC:o.condition.outdoorC,relativeHumidity:r.design.relativeHumidity,sensibleCapacityW:2000,moistureCapacityKgS:.0002};delete r.terminal;
  p.bim.elements.push({id:L+'-DRAIN',name:'Synthetic drain',category:'pipe',levelId:L,systemId:'DRAIN',geometry:{kind:'segment',start:[5.5,3,2.5],end:[7.5,3,2.46],section:'circle',diameter:.032,wallThickness:.002}});
  topology.nodes.push({nodeId:L+'-J',buildingId:b.id,positionM:[b.x+5.5,b.y+3,l.elevation+2.5],kind:'junction',source:S},{nodeId:L+'-O',buildingId:b.id,positionM:[b.x+7.5,b.y+3,l.elevation+2.46],kind:'outlet',source:S});
  topology.pipes.push({objectId:L+'-DRAIN',from:L+'-J',to:L+'-O',direction:'start-to-end',geometrySource:S,serviceSource:S});
 }
 o.project=normalizeBuildingProject(p);o.expectedProjectSHA256=await hashJSON(o.project);
 const a=await buildRoomOpeningDelivery(o);
 return {openingInput:o,densityKgM3:1000,densitySource:S,topology,bindings:await Promise.all(a.rooms.map(async r=>({spaceId:r.spaceId,objectId:r.thermalTerminal.placement.objectId,roomDependencySHA256:r.dependencySHA256,nodeId:r.levelId+'-J',confirmed:true,connectionSource:S,connectionSHA256:await terminalCondensateConnectionSHA256(o.project,topology,r.levelId+'-J'),designCondensateKgS:.00012,rateSource:S}))),backgroundInflows:topology.nodes.map(n=>({nodeId:n.nodeId,flowM3s:0,source:S})),hydraulics:topology.pipes.map(p=>({objectId:p.objectId,manningN:.013,roughnessSource:S,maxFillRatio:.5,fillLimitSource:S}))};
}
test('room terminal sourced design condensate to actual BIM gravity routes and independent mass ledger',async()=>{
 const x=await terminalDrainFixture(),a=await buildRoomTerminalCondensateDuty(x),ledger=a.drainage.ledgers[0],q=.00012/1000;
 assert.equal(a.coverage.calculatedRooms,2);assert.equal(a.rows[0].status,'candidate-design-demand');near(a.rows[0].requiredRemovalKgS,.00008);
 assert.ok(Math.abs(ledger.totalOutletM3s-2*q)<1e-15);assert.ok(Math.abs(ledger.globalDemandResidualM3s)<1e-15);
 for(const p of ledger.pipes)assert.ok(Math.abs(p.designDemandM3s-q)<1e-15);
 const cap=Math.PI*.028**2/8*(.028/4)**(2/3)*Math.sqrt(.02)/.013;
 for(const r of a.drainage.batch.conditions[0].rows){assert.equal(r.status,'solved');assert.ok(Math.abs(r.capacityM3s-cap)<1e-12);}
 await verifyRoomTerminalCondensateDuty(x,a);assert.deepEqual(JSON.parse(a.calculationJSON).rows,a.rows);assert.ok(a.nodeCSV.includes('designThroughM3s'));
 const changed=structuredClone(x),o=changed.openingInput;o.project=normalizeBuildingProject(applyAuthoringCommands(o.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]));o.expectedProjectSHA256=await hashJSON(o.project);o.sourceRevision='public-fixture-2';
 const b=await buildRoomTerminalCondensateDuty(changed);assert.equal(b.rows[0].status,'blocked');assert.equal(b.drainage.ledgers[0].pipes[0].designDemandM3s,null);assert.deepEqual(b.rows[1],a.rows[1]);assert.equal(b.drainage.ledgers[0].pipes[1].designDemandM3s,q);await assert.rejects(verifyRoomTerminalCondensateDuty(changed,a),/stale/);
 changed.bindings[0].roomDependencySHA256=(await buildRoomOpeningDelivery(o)).rooms[0].dependencySHA256;const c=await buildRoomTerminalCondensateDuty(changed);assert.equal(c.coverage.calculatedRooms,2);
 console.log('terminal condensate',JSON.stringify({requiredKgS:a.rows[0].requiredRemovalKgS,designKgS:a.rows[0].designCondensateKgS,flowM3s:q,outletM3s:ledger.totalOutletM3s,residual:ledger.globalDemandResidualM3s,capacityM3s:cap,terminalCSVBytes:Buffer.byteLength(a.terminalCSV),nodeCSVBytes:Buffer.byteLength(a.nodeCSV),stale:b.coverage,rebound:c.coverage}));
});
test('terminal condensate unknown, confirmed zero, unmapped and forged evidence remain distinct',async()=>{
 const x=await terminalDrainFixture();x.bindings[0].designCondensateKgS=0;let a=await buildRoomTerminalCondensateDuty(x);assert.equal(a.rows[0].designFlowM3s,0);assert.equal(a.rows[0].status,'insufficient-design-rate');assert.equal(a.drainage.ledgers[0].pipes[0].designDemandM3s,null);
 x.bindings[0].confirmed=false;a=await buildRoomTerminalCondensateDuty(x);assert.equal(a.rows[0].designFlowM3s,null);assert.equal(a.drainage.ledgers[0].pipes[0].designDemandM3s,null);
 x.bindings.shift();a=await buildRoomTerminalCondensateDuty(x);assert.equal(a.drainage,null);assert.equal(a.coverage.calculatedRooms,1);const forged=structuredClone(a);forged.rows[1].designFlowM3s=0;await assert.rejects(verifyRoomTerminalCondensateDuty(x,forged),/altered/);
});
test('terminal drain geometry edits invalidate the connection independently of the room',async()=>{
 const x=await terminalDrainFixture(),a=await buildRoomTerminalCondensateDuty(x),o=x.openingInput;
 o.project.bim.elements.find(e=>e.id==='L01-DRAIN').geometry.end[2]=2.45;
 x.topology.nodes.find(n=>n.nodeId==='L01-O').positionM[2]=o.project.levels[0].elevation+2.45;
 o.project=normalizeBuildingProject(o.project);o.expectedProjectSHA256=await hashJSON(o.project);
 const b=await buildRoomTerminalCondensateDuty(x);assert.equal(b.rows[0].issue,'stale drain connection context');assert.deepEqual(b.rows[1],a.rows[1]);
 x.bindings[0].connectionSHA256=await terminalCondensateConnectionSHA256(o.project,x.topology,'L01-J');
 const c=await buildRoomTerminalCondensateDuty(x);assert.equal(c.coverage.calculatedRooms,2);assert.equal(c.drainage.batch.conditions[0].rows[0].status,'solved');assert.ok(c.drainage.batch.conditions[0].rows[0].capacityM3s>a.drainage.batch.conditions[0].rows[0].capacityM3s);
});

import {buildRoomTerminalInstallationDelivery as installation,verifyRoomTerminalInstallationDelivery as verifyInstallation} from '../../dist/core/hvac/room-terminal-installation-delivery.js';
import {createHash as installationHash} from 'node:crypto';
const installationReport=(r,name)=>JSON.parse(r.files.find(f=>f.name.endsWith('/'+name+'.json')).content);
test('terminal installation archive entries replay same-version heating, preserve failures and omitted checks',async()=>{
 const h=await waterFixture(),x={routeInput:h.routeInput,water:{pairs:h.pairs},penetration:{inventories:[]},clearance:{checks:[]}},a=await installation(x);
 const w=installationReport(a,'water'),q=(537.5+100)/(4180*5)/1000,d=.036,v=q/(Math.PI*d*d/4),reference=2*(128*.001*1.5*q/(Math.PI*d**4)+1000*v*v);
 near(w.rows[0].pipeLossPa,reference);assert.equal(w.coverage.candidatePairs,2);assert.equal(a.manifest.readyForConstruction,false);
 assert.equal(a.manifest.sections.find(s=>s.section==='condensate').status,'not-requested');
 assert.equal(installationReport(a,'clearance').coverage.routesWithoutDeclaredChecks,4);
 assert.equal(installationReport(a,'penetration').coverage.declaredClearRoutes,0);
 assert.equal(a.files.length,a.manifest.files.length+1);
 for(const f of a.manifest.files){const content=a.files.find(v=>v.name===f.name).content;assert.equal(Buffer.byteLength(content),f.bytes);assert.equal(installationHash('sha256').update(content).digest('hex'),f.sha256);}
 await verifyInstallation(x,a);const forged=structuredClone(a);forged.files[1].content+=' ';await assert.rejects(verifyInstallation(x,forged),/altered/);
 const changed=structuredClone(x),o=changed.routeInput.openingInput;o.project=applyAuthoringCommands(o.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);o.expectedProjectSHA256=await hashJSON(o.project);o.sourceRevision='public-fixture-installation-2';
 const b=await installation(changed),bw=installationReport(b,'water');assert.equal(bw.coverage.candidatePairs,1);assert.equal(bw.rows[0].status,'blocked');assert.deepEqual(bw.rows[1],w.rows[1]);await assert.rejects(verifyInstallation(changed,a),/stale/);
 const fresh=await buildRoomOpeningDelivery(o);for(const r of changed.routeInput.routes.slice(0,2))r.roomDependencySHA256=fresh.rooms[0].dependencySHA256;
 const current=await solve(changed.routeInput);changed.water.pairs[0].routePairSHA256=await hashJSON(current.rows.slice(0,2));changed.water.pairs[0].massFlowKgS=current.rows[0].requiredWaterKgS;
 const c=await installation(changed),cw=installationReport(c,'water');assert.equal(cw.coverage.candidatePairs,2);assert.ok(cw.rows[0].pipeLossPa>w.rows[0].pipeLossPa);assert.deepEqual(cw.rows[1],w.rows[1]);await verifyInstallation(changed,c);
 await assert.rejects(installation({...x,water:{...x.water,routeInput:h.routeInput}}),/未知字段/);
 console.log('installation delivery',JSON.stringify({files:a.files.length,bytes:a.manifest.files.reduce((n,f)=>n+f.bytes,0),sections:a.manifest.sections.map(s=>({section:s.section,status:s.status,coverage:s.coverage,rowStatusCounts:s.rowStatusCounts})),before:w.rows[0].totalLossPa,after:cw.rows[0].totalLossPa,stale:bw.rows[0].issues,independentPipeLossPa:reference}));
});

test('installation cross-section insulation basis: real crossing and clearance, conflict and missing/stale isolation',async()=>{
 const p=await penetrationFixture(),route=await solve(p.routeInput);
 const basis=async (objectId,insulationM)=>{const r=route.rows.find(r=>r.segments.some(s=>s.objectId===objectId)),s=r.segments.find(s=>s.objectId===objectId);return {objectId,routeRowSHA256:await hashJSON(r),contextSHA256:s.contextSHA256,geometrySource:S,insulationM,insulationSource:S};};
 const x={routeInput:p.routeInput,penetration:{inventories:p.inventories},clearance:{checks:[{checkId:'RISER-PAIR',kind:'pipe-pipe',confirmed:true,source:S,pipes:[await basis('UP-V',.015),await basis('L01-PIPE1',.015)],requiredClearanceM:.1},{checkId:'INDEPENDENT-PAIR',kind:'pipe-pipe',confirmed:true,source:S,pipes:[await basis('L02-PIPE0',.01),await basis('L02-PIPE1',.01)],requiredClearanceM:.1}]}};
 const get=(a)=>a.manifest.insulationReconciliation.rows.find(r=>r.pipeId==='UP-V');
 const a=await installation(x),pen=installationReport(a,'penetration'),clr=installationReport(a,'clearance');
 assert.equal(get(a).status,'matching-replayed-declarations');assert.equal(a.manifest.insulationReconciliation.coverage.matchingPipes,1);
 near(pen.rows[0].crossings[0].bestInstallationMarginM,(.12-(.04+2*(.015+.01)))/2);
 near(clr.rows[0].calculation.marginM,.2-(.04+2*.015)-.1);assert.equal(clr.rows[0].status,'clear-for-declared-envelope');
 const conflict=structuredClone(x);conflict.clearance.checks[0].pipes[0].insulationM=.01;
 const b=await installation(conflict);assert.equal(get(b).status,'conflicting-declarations');assert.equal(b.manifest.insulationReconciliation.coverage.conflictingPipes,1);
 for(const name of ['penetration','clearance']){const s=b.manifest.sections.find(v=>v.section===name);assert.equal(s.status,'replayed-with-conflicting-basis');assert.deepEqual(s.conflictingInsulationPipeIds,['UP-V']);}
 assert.deepEqual(installationReport(b,'clearance').rows[1],clr.rows[1]);assert.equal(b.manifest.readyForConstruction,false);
 const unknown=structuredClone(x);delete unknown.clearance.checks[0].pipes[0].insulationM;const c=await installation(unknown);assert.equal(get(c).status,'incomplete-replay');assert.equal(get(c).declarations[1].insulationM,null);
 const zero=structuredClone(x);zero.clearance.checks[0].pipes[0].insulationM=0;const z=await installation(zero);assert.equal(get(z).status,'conflicting-declarations');assert.equal(get(z).declarations[1].insulationM,0);
 const stale=structuredClone(x),o=stale.routeInput.openingInput;o.project=applyAuthoringCommands(o.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);o.expectedProjectSHA256=await hashJSON(o.project);o.sourceRevision='public-fixture-insulation-2';
 const d=await installation(stale);assert.equal(get(d).status,'incomplete-replay');assert.deepEqual(installationReport(d,'clearance').rows[1],clr.rows[1]);
 await verifyInstallation(x,a);await assert.rejects(verifyInstallation(conflict,a),/stale/);
 console.log('installation insulation reconciliation',JSON.stringify({matching:get(a).status,conflicting:get(b).status,unknown:get(c).status,zero:get(z).status,stale:get(d).status,crossingMarginM:pen.rows[0].crossings[0].bestInstallationMarginM,clearanceMarginM:clr.rows[0].calculation.marginM,independentUnchanged:true,coverage:a.manifest.insulationReconciliation.coverage}));
});

test('installation cooling archive: current crossing, clearance and gravity drainage together',async()=>{
 const p=await penetrationFixture(),o=p.routeInput.openingInput,model=o.project;
 const topology={source:S,endpointToleranceM:1e-6,nodes:[],pipes:[]};
 model.bim.systems.push({id:'DRAIN',name:'Synthetic gravity drainage',discipline:'plumbing'});
 for(const r of o.rooms){
  const l=model.levels.find(v=>r.spaceId===v.id+'-R'),b=model.buildings.find(v=>v.id===l.buildingId),L=l.id;
  model.bim.elements.push({id:L+'-DRAIN',name:'Synthetic drain',category:'pipe',levelId:L,systemId:'DRAIN',geometry:{kind:'segment',start:[5.5,3,2.5],end:[7.5,3,2.46],section:'circle',diameter:.032,wallThickness:.002}});
  topology.nodes.push({nodeId:L+'-J',buildingId:b.id,positionM:[b.x+5.5,b.y+3,l.elevation+2.5],kind:'junction',source:S},{nodeId:L+'-O',buildingId:b.id,positionM:[b.x+7.5,b.y+3,l.elevation+2.46],kind:'outlet',source:S});
  topology.pipes.push({objectId:L+'-DRAIN',from:L+'-J',to:L+'-O',direction:'start-to-end',geometrySource:S,serviceSource:S});
 }
 o.project=normalizeBuildingProject(model);o.expectedProjectSHA256=await hashJSON(o.project);
 const fresh=await buildRoomOpeningDelivery(o);
 for(const r of p.routeInput.routes)r.roomDependencySHA256=fresh.rooms.find(v=>v.spaceId===r.spaceId).dependencySHA256;
 const route=await solve(p.routeInput);
 for(const i of p.inventories)i.routeRowSHA256=await hashJSON(route.rows.find(r=>r.spaceId===i.spaceId&&r.role===i.role));
 const basis=async(objectId,insulationM)=>{const r=route.rows.find(r=>r.segments.some(s=>s.objectId===objectId)),s=r.segments.find(s=>s.objectId===objectId);return {objectId,routeRowSHA256:await hashJSON(r),contextSHA256:s.contextSHA256,geometrySource:S,insulationM,insulationSource:S};};
 const x={routeInput:p.routeInput,penetration:{inventories:p.inventories},clearance:{checks:[{checkId:'RISER-PAIR',kind:'pipe-pipe',confirmed:true,source:S,pipes:[await basis('UP-V',.015),await basis('L01-PIPE1',.015)],requiredClearanceM:.1},{checkId:'INDEPENDENT-PAIR',kind:'pipe-pipe',confirmed:true,source:S,pipes:[await basis('L02-PIPE0',.01),await basis('L02-PIPE1',.01)],requiredClearanceM:.1}]},condensate:{densityKgM3:1000,densitySource:S,topology,bindings:await Promise.all(fresh.rooms.map(async r=>({spaceId:r.spaceId,objectId:r.thermalTerminal.placement.objectId,roomDependencySHA256:r.dependencySHA256,nodeId:r.levelId+'-J',confirmed:true,connectionSource:S,connectionSHA256:await terminalCondensateConnectionSHA256(o.project,topology,r.levelId+'-J'),designCondensateKgS:.00012,rateSource:S}))),backgroundInflows:topology.nodes.map(n=>({nodeId:n.nodeId,flowM3s:0,source:S})),hydraulics:topology.pipes.map(p=>({objectId:p.objectId,manningN:.013,roughnessSource:S,maxFillRatio:.5,fillLimitSource:S}))}};
 const a=await installation(x),d=installationReport(a,'condensate'),pen=installationReport(a,'penetration'),clr=installationReport(a,'clearance');
 assert.equal(installationReport(a,'pipe-route').coverage.candidateRoutes,4);assert.equal(d.coverage.calculatedRooms,2);assert.equal(pen.coverage.declaredClearRoutes,1);assert.equal(clr.coverage.clearChecks,2);
 assert.equal(a.manifest.insulationReconciliation.coverage.matchingPipes,1);assert.equal(a.manifest.sections.find(s=>s.section==='water').status,'not-requested');assert.equal(a.manifest.readyForConstruction,false);
 near(pen.rows[0].crossings[0].bestInstallationMarginM,(.12-.09)/2);near(clr.rows[0].calculation.marginM,.2-.07-.1);
 const q=.00012/1000,cap=Math.PI*.028**2/8*(.028/4)**(2/3)*Math.sqrt(.02)/.013;
 assert.ok(Math.abs(d.drainage.ledgers[0].totalOutletM3s-2*q)<1e-15);assert.ok(Math.abs(d.drainage.ledgers[0].globalDemandResidualM3s)<1e-15);
 const batch=d.drainage.batch.conditions[0],drains=batch.rows.filter(r=>r.service==='gravity'),other=batch.rows.filter(r=>r.service===null);
 assert.equal(drains.length,2);for(const r of drains){assert.equal(r.status,'solved');assert.ok(Math.abs(r.capacityM3s-cap)<1e-12);}
 assert.equal(other.length,6);assert.ok(other.every(r=>r.status==='blocked-service'&&r.capacityM3s===null));
 // The synthetic fixture explicitly declares its six refrigerant pipes.
 // Absence of a declaration is not evidence of non-gravity service.
 const classified=structuredClone(x);
 classified.condensate.topology.otherServices=['L01-PIPE0','L01-PIPE1','L02-PIPE0','L02-PIPE1','UP-V','UP-H'].map(objectId=>({objectId,source:'Synthetic fixture refrigerant design declaration'}));
 const ca=await installation(classified),cr=installationReport(ca,'condensate'),cc=ca.manifest.sections.find(s=>s.section==='condensate').hydraulicCoverage[0];
 assert.equal(cc.coverage.excludedOther,6);assert.equal(cc.coverage.unknownService,0);assert.equal(cc.coverage.calculated,2);assert.deepEqual(cc.blockedPipeIds,[]);
 assert.deepEqual(cr.drainage.ledgers,d.drainage.ledgers);
 assert.deepEqual(cr.drainage.batch.conditions[0].rows.filter(r=>r.service==='gravity'),drains);
 assert.ok(cr.drainage.batch.conditions[0].rows.filter(r=>r.service==='other').every(r=>r.status==='excluded-other'&&r.capacityM3s===null&&r.serviceSource==='Synthetic fixture refrigerant design declaration'));
 await verifyInstallation(classified,ca);await assert.rejects(verifyInstallation(classified,a),/stale/);
 const partial=structuredClone(classified);partial.condensate.topology.otherServices.pop();
 const pc=(await installation(partial)).manifest.sections.find(s=>s.section==='condensate').hydraulicCoverage[0];assert.equal(pc.coverage.excludedOther,5);assert.deepEqual(pc.unknownServicePipeIds,['UP-H']);
 for(const invalid of [{objectId:'L01-DRAIN',source:S},{objectId:'UP-H',source:S},{objectId:'NOT-A-PIPE',source:S},{objectId:'UP-H',source:''}]){
  const bad=structuredClone(classified);if(!invalid.source)bad.condensate.topology.otherServices.pop();bad.condensate.topology.otherServices.push(invalid);
  await assert.rejects(installation(bad),/other service|unknown or duplicate pipe/);
 }
 console.log('explicit drainage service classification',JSON.stringify({before:6,after:cc.coverage.unknownService,excluded:cc.coverage.excludedOther,calculated:cc.coverage.calculated,partial:pc.unknownServicePipeIds,ledgerUnchanged:true}));
 const hc=a.manifest.sections.find(s=>s.section==='condensate').hydraulicCoverage[0];assert.equal(hc.coverage.calculated,2);assert.equal(hc.coverage.unknownService,6);assert.deepEqual(hc.unknownServicePipeIds,other.map(r=>r.objectId));assert.deepEqual(hc.blockedPipeIds,hc.unknownServicePipeIds);
 for(const name of ['condensate-pipes.csv','condensate-levels.csv'])assert.ok(a.files.some(f=>f.name.endsWith('/'+name)&&f.content.includes('blocked')));
 for(const f of a.manifest.files){const content=a.files.find(v=>v.name===f.name).content;assert.equal(Buffer.byteLength(content),f.bytes);assert.equal(installationHash('sha256').update(content).digest('hex'),f.sha256);}
 await verifyInstallation(x,a);
 const changed=structuredClone(x),co=changed.routeInput.openingInput;co.project=normalizeBuildingProject(applyAuthoringCommands(co.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]));co.expectedProjectSHA256=await hashJSON(co.project);co.sourceRevision='public-cooling-archive-2';
 const b=await installation(changed),bd=installationReport(b,'condensate'),bp=installationReport(b,'penetration'),bc=installationReport(b,'clearance');
 assert.equal(installationReport(b,'pipe-route').coverage.candidateRoutes,2);assert.equal(bd.coverage.calculatedRooms,1);assert.equal(bd.drainage.ledgers[0].pipes[0].designDemandM3s,null);assert.equal(bp.coverage.declaredClearRoutes,0);assert.equal(bc.coverage.clearChecks,1);
 assert.deepEqual(bd.rows[1],d.rows[1]);assert.deepEqual(bp.rows.slice(2),pen.rows.slice(2));assert.deepEqual(bc.rows[1],clr.rows[1]);await assert.rejects(verifyInstallation(changed,a),/stale/);
 const current=await buildRoomOpeningDelivery(co);for(const r of changed.routeInput.routes.slice(0,2))r.roomDependencySHA256=current.rooms[0].dependencySHA256;changed.condensate.bindings[0].roomDependencySHA256=current.rooms[0].dependencySHA256;
 const rr=await solve(changed.routeInput);for(const i of changed.penetration.inventories.slice(0,2))i.routeRowSHA256=await hashJSON(rr.rows.find(r=>r.spaceId===i.spaceId&&r.role===i.role));
 for(const v of changed.clearance.checks[0].pipes)v.routeRowSHA256=await hashJSON(rr.rows.find(r=>r.segments.some(s=>s.objectId===v.objectId)));
 const c=await installation(changed),cd=installationReport(c,'condensate');assert.equal(installationReport(c,'pipe-route').coverage.candidateRoutes,4);assert.equal(installationReport(c,'penetration').coverage.declaredClearRoutes,1);assert.equal(installationReport(c,'clearance').coverage.clearChecks,2);assert.equal(cd.coverage.calculatedRooms,2);assert.deepEqual(cd.rows[1],d.rows[1]);await verifyInstallation(changed,c);
 const unknown=structuredClone(x);unknown.condensate.bindings[0].confirmed=false;const ud=installationReport(await installation(unknown),'condensate');assert.equal(ud.rows[0].designFlowM3s,null);assert.equal(ud.drainage.ledgers[0].pipes[0].designDemandM3s,null);
 const zero=structuredClone(x);zero.condensate.bindings[0].designCondensateKgS=0;const zd=installationReport(await installation(zero),'condensate');assert.equal(zd.rows[0].designFlowM3s,0);assert.equal(zd.rows[0].status,'insufficient-design-rate');assert.equal(zd.drainage.ledgers[0].pipes[0].designDemandM3s,null);
 // One physical pipe cannot carry refrigerant and gravity condensate simultaneously.
 const conflict=structuredClone(classified),ci=conflict.routeInput.openingInput,ct=conflict.condensate.topology;
 delete conflict.penetration;delete conflict.clearance;
 const id='L02-PIPE0',pipe=ci.project.bim.elements.find(e=>e.id===id),level=ci.project.levels.find(l=>l.id===pipe.levelId),building=ci.project.buildings.find(b=>b.id===level.buildingId);
 pipe.geometry.end[2]-=.001;
 ci.project=normalizeBuildingProject(ci.project);ci.expectedProjectSHA256=await hashJSON(ci.project);
 const world=v=>v.map((n,i)=>n+[building.x,building.y,level.elevation][i]);
 const livePipe=ci.project.bim.elements.find(e=>e.id===id),routeClaim=conflict.routeInput.routes.find(r=>r.segments.some(s=>s.objectId===id));
 routeClaim.remotePort.pointM=world(livePipe.geometry.end);routeClaim.segments[0].contextSHA256=await context(ci.project,id,'pipe');
 ct.nodes.find(n=>n.nodeId==='L02-J').positionM=world(livePipe.geometry.start);
 ct.nodes.find(n=>n.nodeId==='L02-O').positionM=world(livePipe.geometry.end);
 ct.pipes.find(p=>p.objectId==='L02-DRAIN').objectId=id;
 ct.otherServices=ct.otherServices.filter(p=>p.objectId!==id);ct.otherServices.push({objectId:'L02-DRAIN',source:S});
 conflict.condensate.hydraulics.find(p=>p.objectId==='L02-DRAIN').objectId=id;
 const refreshed=await buildRoomOpeningDelivery(ci);
 for(const r of conflict.routeInput.routes)r.roomDependencySHA256=refreshed.rooms.find(v=>v.spaceId===r.spaceId).dependencySHA256;
 for(const b of conflict.condensate.bindings){b.roomDependencySHA256=refreshed.rooms.find(v=>v.spaceId===b.spaceId).dependencySHA256;b.connectionSHA256=await terminalCondensateConnectionSHA256(ci.project,ct,b.nodeId);}
 const mixed=await installation(conflict),mr=installationReport(mixed,'pipe-route'),md=installationReport(mixed,'condensate');
 const routeRow=mr.rows.find(r=>r.segments.some(s=>s.objectId===id)),drainRow=md.drainage.batch.conditions[0].rows.find(r=>r.objectId===id);
 assert.equal(routeRow.status,'candidate-centerline-port-fit');assert.equal(drainRow.status,'solved');
 const mixedCapacity=Math.PI*.036**2/8*(.036/4)**(2/3)*Math.sqrt(.001/1.5)/.013;assert.ok(Math.abs(drainRow.capacityM3s-mixedCapacity)<1e-12);
 assert.deepEqual(md.rows[0],cr.rows[0]);assert.deepEqual(md.drainage.batch.conditions[0].rows.find(r=>r.objectId==='L01-DRAIN'),drains.find(r=>r.objectId==='L01-DRAIN'));
 console.log('dual-service conflict',JSON.stringify({pipeId:id,routeStatus:routeRow.status,drainStatus:drainRow.status,drainCapacityM3s:drainRow.capacityM3s,sectionStatuses:mixed.manifest.sections.filter(s=>['pipe-route','condensate'].includes(s.section)).map(s=>s.status),reconciliation:mixed.manifest.serviceReconciliation??null}));
 assert.deepEqual(mixed.manifest.serviceReconciliation?.conflictingPipeIds,[id]);
 for(const section of mixed.manifest.sections.filter(s=>['pipe-route','condensate'].includes(s.section))){assert.equal(section.status,'replayed-with-conflicting-service');assert.deepEqual(section.conflictingServicePipeIds,[id]);}
 assert.deepEqual(ca.manifest.serviceReconciliation.conflictingPipeIds,[]);
 // A current crossing inventory and clearance check cannot promote a dual-service route.
 const coordinated=structuredClone(conflict);
 coordinated.penetration=structuredClone(classified.penetration);coordinated.clearance=structuredClone(classified.clearance);
 for(const i of coordinated.penetration.inventories)i.routeRowSHA256=await hashJSON(mr.rows.find(r=>r.spaceId===i.spaceId&&r.role===i.role));
 for(const check of coordinated.clearance.checks)for(const v of check.pipes){const row=mr.rows.find(r=>r.segments.some(s=>s.objectId===v.objectId));v.routeRowSHA256=await hashJSON(row);v.contextSHA256=row.segments.find(s=>s.objectId===v.objectId).contextSHA256;}
 const coordinatedArchive=await installation(coordinated),cp=installationReport(coordinatedArchive,'penetration'),cl=installationReport(coordinatedArchive,'clearance');
 const section=name=>coordinatedArchive.manifest.sections.find(s=>s.section===name);
 const affected=cl.rows.find(r=>r.pipeIds.includes(id));assert.equal(affected.status,'clear-for-declared-envelope');
 assert.deepEqual(cl.rows[0],clr.rows[0]);assert.deepEqual(cp.rows[0],pen.rows[0]);
 console.log('dependent service coordination',JSON.stringify({pipeId:id,clearanceMarginM:affected.calculation.marginM,crossingMarginM:cp.rows[0].crossings[0].bestInstallationMarginM,penetrationStatus:section('penetration').status,clearanceStatus:section('clearance').status,independentUnchanged:true}));
 for(const name of ['penetration','clearance']){assert.equal(section(name).status,'replayed-with-conflicting-service');assert.deepEqual(section(name).conflictingServicePipeIds,[id]);}
 assert.deepEqual(section('clearance').conflictingServiceCheckIds,[affected.checkId]);
 assert.equal(coordinatedArchive.manifest.readyForConstruction,false);await verifyInstallation(coordinated,coordinatedArchive);
 const staleConflict=structuredClone(conflict);staleConflict.routeInput.routes.find(r=>r.segments.some(s=>s.objectId===id)).roomDependencySHA256='0'.repeat(64);
 const staleArchive=await installation(staleConflict);assert.deepEqual(staleArchive.manifest.serviceReconciliation.conflictingPipeIds,[id]);assert.equal(staleArchive.manifest.serviceReconciliation.rows[0].routeStatus,'blocked');
 await verifyInstallation(conflict,mixed);await assert.rejects(verifyInstallation(conflict,ca),/stale/);
 console.log('cooling installation archive',JSON.stringify({files:a.files.length,manifestBytes:a.manifest.files.reduce((n,f)=>n+f.bytes,0),hashes:a.manifest.files.length,route:[4,2,4],crossings:[1,0,1],clearance:[2,1,2],condensate:[d.coverage.calculatedRooms,bd.coverage.calculatedRooms,cd.coverage.calculatedRooms],outletM3s:d.drainage.ledgers[0].totalOutletM3s,residualM3s:d.drainage.ledgers[0].globalDemandResidualM3s,capacityM3s:cap,hydraulicCoverage:hc.coverage,unknownServicePipeIds:hc.unknownServicePipeIds,crossingMarginM:pen.rows[0].crossings[0].bestInstallationMarginM,clearanceMarginM:clr.rows[0].calculation.marginM,unknown:ud.rows[0].designFlowM3s,zero:zd.rows[0].status}));
});

test('source symbol witnesses cannot stand in for current live pipe, terminal or port evidence',async()=>{
 const x=await fixture(),a=await solve(x);
 assert.equal(a.coverage.candidateRoutes,4);
 // Synthetic drawing witnesses only, deliberately matching the plan coordinates of a real pipe.
 // A drawing handle/path is not a BIM object ID or a reviewer confirmation.
 const witnesses=[
  {id:'SRC-L01-A',levelId:'L01',handlePath:['A1','B1'],endpointsM:[[5.5,3.1],[7,3.1]],candidateOnly:true},
  {id:'SRC-L02-A',levelId:'L02',handlePath:['A2','B1'],endpointsM:[[5.5,3.1],[7,3.1]],candidateOnly:true},
  {id:'SRC-L01-B',levelId:'L01',handlePath:['A3','B1'],endpointsM:[[5.5,3.1],[7,3.1]],candidateOnly:true},
  {id:'SRC-L01-TEXT',levelId:'L01',handlePath:['C1'],text:'DN40 / 2 kW',candidateOnly:true}
 ];
 assert.deepEqual(witnesses[0].endpointsM,witnesses[1].endpointsM);
 assert.deepEqual(witnesses[0].endpointsM,witnesses[2].endpointsM);
 assert.notDeepEqual(witnesses[0].handlePath,witnesses[2].handlePath);
 for(const w of witnesses){
  const bad=structuredClone(x);
  const s=bad.routes[0].segments[0];
  s.objectId=w.id;s.contextSHA256=await hashJSON(w);
  // Even a caller-provided confirmation cannot turn a non-existent live object into a pipe.
  await assert.rejects(context(bad.openingInput.project,w.id,'pipe'),/missing or invalid live pipe/);
  const b=await solve(bad);
  assert.equal(b.coverage.candidateRoutes,3);
  assert.equal(b.rows[0].status,'blocked');
  assert.match(b.rows[0].issues[0],/missing or invalid live pipe/);
  assert.equal(b.rows[0].lengthM,null);assert.deepEqual(b.rows[0].segments,[]);
  assert.equal(b.rows[0].terminalPort,null);assert.equal(b.rows[0].remotePort,null);
  assert.deepEqual(b.rows.slice(1),a.rows.slice(1));
  assert.equal(b.engineeringApproved,false);assert.equal(b.readyForConstruction,false);
  await verify(bad,b);await assert.rejects(verify(bad,a),/stale/);
 }
 const equipment=structuredClone(x);
 equipment.routes[0].remoteId=witnesses[0].id;
 equipment.routes[0].remoteContextSHA256=await hashJSON(witnesses[0]);
 const e=await solve(equipment);
 assert.equal(e.rows[0].status,'blocked');assert.match(e.rows[0].issues[0],/missing or invalid live equipment/);
 assert.deepEqual(e.rows.slice(1),a.rows.slice(1));
 // Text cannot override the live pipe dimensions through an unknown segment property.
 const dimension=structuredClone(x);dimension.routes[0].segments[0].diameterM=.04;
 const d=await solve(dimension);
 assert.equal(d.rows[0].status,'blocked');assert.match(d.rows[0].issues[0],/diameterM/);
 assert.equal(d.rows[0].lengthM,null);assert.deepEqual(d.rows.slice(1),a.rows.slice(1));
 // Geometry and a valid hash still do not replace a confirmed port.
 const port=structuredClone(x);port.routes[0].terminalPort.confirmed=false;
 port.routes[0].terminalPort.source='Synthetic unassociated dimension text DN40';
 const p=await solve(port);
 assert.equal(p.rows[0].status,'requires-correction');assert.ok(p.rows[0].issues.includes('missing-port:from'));
 assert.equal(p.rows[0].terminalPort,null);assert.deepEqual(p.rows.slice(1),a.rows.slice(1));
 const unconfirmed=structuredClone(x);unconfirmed.routes[0].confirmed=false;
 const u=await solve(unconfirmed);
 assert.equal(u.rows[0].status,'blocked');assert.deepEqual(u.rows[0].issues,['unconfirmed-route-source']);
 assert.deepEqual(u.rows.slice(1),a.rows.slice(1));
 // A different floor's actual segment is not interchangeable with the lower-floor route.
 const cross=structuredClone(x);cross.routes[0].segments=structuredClone(cross.routes[2].segments);
 await assert.rejects(solve(cross),/reused pipe segment/);
 // Positive control: independently confirmed live segments and ports, actual geometry.
 const again=await solve(x);assert.deepEqual(again,a);
 near(again.rows[0].lengthM,1.5);near(again.rows[0].segments[0].outerDiameterM,.04);
 near(again.rows[0].terminalPort.openingAreaM2,Math.PI*.018**2);
 console.log('source symbol witnesses',JSON.stringify({witnesses:witnesses.length,blockedNonLive:4,positiveRoutes:again.coverage.candidateRoutes,unconfirmedPort:p.rows[0].status,unconfirmedRoute:u.rows[0].status,independentLengthM:1.5,engineeringApproved:false}));
});

test('opposite sensible mode cannot authorize radiant water duty from distribution loss alone',async()=>{
 const original=await waterFixture(),initial=await waterDuty(original),o=original.routeInput.openingInput;
 const baseRoom=(await buildRoomOpeningDelivery(o)).rooms[0],baseNet=baseRoom.thermalTerminal.netSensibleW;
 near(baseNet,-537.5);
 const rebind=async x=>{
  const room=(await buildRoomOpeningDelivery(x.routeInput.openingInput)).rooms[0];
  for(const r of x.routeInput.routes.slice(0,2))r.roomDependencySHA256=room.dependencySHA256;
  const routes=await solve(x.routeInput);assert.equal(routes.coverage.candidateRoutes,4);
  x.pairs[0].routePairSHA256=await hashJSON(routes.rows.slice(0,2));
  return room.thermalTerminal;
 };
 // Winter design condition unchanged; one room's confirmed internal gains increase.
 const changed=structuredClone(original);changed.routeInput.openingInput.rooms[0].use.otherSensibleW+=1000;
 const wrong=await rebind(changed);near(wrong.netSensibleW,462.5);assert.equal(wrong.sensibleDemandW,0);
 assert.ok(wrong.issues.some(i=>i.code==='opposite-sensible-mode'));
 changed.pairs[0].massFlowKgS=100/(4180*5); // explicit, but not a valid active heating duty
 const result=await waterDuty(changed),archive=await installation({routeInput:changed.routeInput,water:{pairs:changed.pairs}});
 console.log('opposite mode water',JSON.stringify({netSensibleW:wrong.netSensibleW,requiredMassFlowKgS:wrong.water.requiredMassFlowKgS,status:result.rows[0].status,lossPa:result.rows[0].totalLossPa,unaffected:result.rows[1].totalLossPa}));
 assert.equal(wrong.water.requiredMassFlowKgS,null);assert.equal(result.rows[0].status,'blocked');assert.equal(result.rows[0].totalLossPa,null);
 assert.deepEqual(result.rows[1],initial.rows[1]);assert.deepEqual(installationReport(archive,'water').rows,result.rows);
 await assert.rejects(verifyWater(changed,initial),/stale/);
 // Exactly balanced sensible gains are a known zero demand, not an opposite mode.
 const balanced=structuredClone(original);balanced.routeInput.openingInput.rooms[0].use.otherSensibleW-=baseNet;
 balanced.routeInput.openingInput.rooms[0].thermalTerminal.water.lossW=0;
 const zero=await rebind(balanced);near(zero.netSensibleW,0);assert.equal(zero.sensibleDemandW,0);
 assert.ok(!zero.issues.some(i=>i.code==='opposite-sensible-mode'));assert.equal(zero.water.requiredMassFlowKgS,0);
 balanced.pairs[0].massFlowKgS=0;balanced.pairs[0].equipmentLossPa=0;
 const z=await waterDuty(balanced);assert.equal(z.rows[0].status,'candidate-prescribed-flow');assert.equal(z.rows[0].totalLossPa,0);assert.deepEqual(z.rows[1],initial.rows[1]);
 console.log('balanced zero water',JSON.stringify({netSensibleW:zero.netSensibleW,requiredMassFlowKgS:zero.water.requiredMassFlowKgS,status:z.rows[0].status,lossPa:z.rows[0].totalLossPa}));
});

// Two independent, parameterized public layouts. Explicit demand is not an installed-flow claim.
test('terminal condensate connection isolates project identity and downstream route revisions',async()=>{
 for(const options of [{width:8,purpose:'Synthetic gallery',occupants:6},{width:10,purpose:'Synthetic workshop',occupants:4}]){
  const x=await terminalDrainFixture(options),o=x.openingInput,p=o.project,l=p.levels[0],b=p.buildings.find(v=>v.id===l.buildingId),j=x.topology.nodes.find(n=>n.nodeId===l.id+'-O');
  // Append a second downstream carrier to only one of two independent paths.
  j.kind='junction';const outlet={...j,nodeId:l.id+'-OUT',kind:'outlet',positionM:[j.positionM[0]+1,j.positionM[1],j.positionM[2]-.02]};
  x.topology.nodes.push(outlet);x.topology.pipes.push({objectId:l.id+'-EXT',from:j.nodeId,to:outlet.nodeId,direction:'start-to-end',geometrySource:S,serviceSource:S});
  const local=n=>n.positionM.map((v,i)=>v-[b.x,b.y,l.elevation][i]);
  p.bim.elements.push({id:l.id+'-EXT',name:'Synthetic downstream pipe',category:'pipe',levelId:l.id,systemId:'DRAIN',geometry:{kind:'segment',start:local(j),end:local(outlet),section:'circle',diameter:.032,wallThickness:.002}});
  x.backgroundInflows.push({nodeId:outlet.nodeId,flowM3s:0,source:S});x.hydraulics.push({objectId:l.id+'-EXT',manningN:.013,roughnessSource:S,maxFillRatio:.5,fillLimitSource:S});
  o.project=normalizeBuildingProject(p);o.expectedProjectSHA256=await hashJSON(o.project);
  const refreshRooms=async raw=>{const a=await buildRoomOpeningDelivery(raw.openingInput);for(const binding of raw.bindings)binding.roomDependencySHA256=a.rooms.find(r=>r.spaceId===binding.spaceId).dependencySHA256;};
  const refreshConnections=async raw=>{for(const binding of raw.bindings)binding.connectionSHA256=await terminalCondensateConnectionSHA256(raw.openingInput.project,raw.topology,binding.nodeId);};
  await refreshRooms(x);await refreshConnections(x);const original=JSON.stringify(x),a=await buildRoomTerminalCondensateDuty(x);
  assert.equal(a.coverage.calculatedRooms,2);
  const copy=structuredClone(x);copy.openingInput.project.id+='-COPY';copy.openingInput.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(copy.openingInput.project));await refreshRooms(copy);
  const foreign=await buildRoomTerminalCondensateDuty(copy);
  assert.equal(foreign.coverage.calculatedRooms,0,'foreign project accepted old drain connections');
  await assert.rejects(verifyRoomTerminalCondensateDuty(copy,a),/stale/);
  const edit=structuredClone(x);edit.topology.nodes.find(n=>n.nodeId===outlet.nodeId).source='Independent reviewed downstream outlet';
  const changed=await buildRoomTerminalCondensateDuty(edit);
  assert.equal(changed.rows[0].issue,'stale drain connection context');assert.deepEqual(changed.rows[1],a.rows[1]);
  const geometry=structuredClone(x);geometry.openingInput.project.bim.elements.find(e=>e.id===l.id+'-EXT').geometry.diameter=.04;
  geometry.openingInput.project=normalizeBuildingProject(geometry.openingInput.project);geometry.openingInput.expectedProjectSHA256=await hashJSON(geometry.openingInput.project);await refreshRooms(geometry);
  const stale=await buildRoomTerminalCondensateDuty(geometry);assert.equal(stale.rows[0].issue,'stale drain connection context');assert.deepEqual(stale.rows[1],a.rows[1]);
  assert.equal(stale.drainage.ledgers[0].pipes.find(v=>v.objectId===l.id+'-EXT').designDemandM3s,null);
  await assert.rejects(verifyRoomTerminalCondensateDuty(geometry,a),/stale/);
  await refreshConnections(geometry);const fresh=await buildRoomTerminalCondensateDuty(geometry),ledger=fresh.drainage.ledgers[0],expected=2*.00012/1000;
  assert.equal(fresh.coverage.calculatedRooms,2);assert.ok(Math.abs(ledger.totalOutletM3s-expected)<1e-15);assert.ok(Math.abs(ledger.globalDemandResidualM3s)<1e-15);
  const unknown=structuredClone(geometry);unknown.bindings[0].confirmed=false;const blocked=await buildRoomTerminalCondensateDuty(unknown);assert.equal(blocked.rows[0].designFlowM3s,null);assert.deepEqual(blocked.rows[1],fresh.rows[1]);
  await verifyRoomTerminalCondensateDuty(geometry,fresh);assert.equal(JSON.stringify(x),original);
  console.log('condensate path revision',JSON.stringify({options,foreignAccepted:foreign.coverage.calculatedRooms,stale:stale.coverage.calculatedRooms,fresh:fresh.coverage.calculatedRooms,outletM3s:ledger.totalOutletM3s,residualM3s:ledger.globalDemandResidualM3s}));
 }
});

// Public synthetic model copies retain object IDs deliberately; source review is project-specific.
test('thermal routes and water duty reject foreign project evidence and isolate endpoint revisions',async()=>{
 for(const options of [{width:8,purpose:'Synthetic gallery',occupants:6},{width:10,purpose:'Synthetic workshop',occupants:4}]){
  for(const heating of [false,true]){
   const w=heating?await waterFixture(options):null,x=w?.routeInput??await fixture(options),a=await solve(x),original=JSON.stringify(x);
   assert.equal(a.coverage.candidateRoutes,4);
   const aw=heating?await waterDuty(w):null;
   const refreshRooms=async raw=>{const o=raw.openingInput;o.project=normalizeBuildingProject(o.project);o.expectedProjectSHA256=await hashJSON(o.project);const d=await buildRoomOpeningDelivery(o);for(const r of raw.routes)r.roomDependencySHA256=d.rooms.find(v=>v.spaceId===r.spaceId).dependencySHA256;};
   const refreshRoute=async(raw,r)=>{const p=raw.openingInput.project,L=raw.openingInput.rooms.find(v=>v.spaceId===r.spaceId).thermalTerminal.objectId;r.terminalContextSHA256=await context(p,L,'equipment');r.remoteContextSHA256=await context(p,r.remoteId,'equipment');for(const s of r.segments)s.contextSHA256=await context(p,s.objectId,'pipe');};
   const copy=structuredClone(x);copy.openingInput.project.id+='-COPY';await refreshRooms(copy);
   const foreign=await solve(copy);assert.equal(foreign.coverage.candidateRoutes,0,'foreign project accepted old thermal routes');await assert.rejects(verify(copy,a),/stale/);
   for(const r of copy.routes)await refreshRoute(copy,r);
   const fresh=await solve(copy);assert.equal(fresh.coverage.candidateRoutes,4);
   if(heating){const wc={...structuredClone(w),routeInput:copy},blocked=await waterDuty(wc);assert.equal(blocked.coverage.calculatedPairs,0);assert.ok(blocked.rows.every(r=>r.issues.includes('stale-hydraulic-basis')));await assert.rejects(verifyWater(wc,aw),/stale/);}
   const edit=structuredClone(x),ep=edit.openingInput.project.bim.elements.find(e=>e.id===edit.routes[0].remoteId);ep.geometry.height+=.05;await refreshRooms(edit);
   const stale=await solve(edit);assert.equal(stale.coverage.candidateRoutes,2);assert.equal(stale.rows[0].issues[0],'stale-equipment-context');assert.deepEqual(stale.rows.slice(2),a.rows.slice(2));
   for(const r of edit.routes.slice(0,2))await refreshRoute(edit,r);
   const current=await solve(edit);assert.equal(current.coverage.candidateRoutes,4);assert.notEqual(await hashJSON(current.rows[0]),await hashJSON(a.rows[0]));assert.deepEqual(current.rows.slice(2),a.rows.slice(2));near(current.rows[0].lengthM,a.rows[0].lengthM);
   let q=null,residual=null;
   if(heating){const we={...structuredClone(w),routeInput:edit},old=await waterDuty(we);assert.equal(old.rows[0].issues[0],'stale-hydraulic-basis');assert.deepEqual(old.rows[1],aw.rows[1]);we.pairs[0].routePairSHA256=await hashJSON(current.rows.slice(0,2));const result=await waterDuty(we);assert.equal(result.coverage.candidatePairs,2);q=result.rows[0].flowM3S;const d=.036,v=q/(Math.PI*d*d/4),reference=2*(128*.001*1.5*q/(Math.PI*d**4)+2*1000*v*v/2)+1200;residual=result.rows[0].totalLossPa-reference;near(residual,0);await verifyWater(we,result);}
   const missing=structuredClone(edit);missing.routes[0].confirmed=false;const blocked=await solve(missing);assert.equal(blocked.rows[0].status,'blocked');assert.deepEqual(blocked.rows.slice(1),current.rows.slice(1));await verify(edit,current);assert.equal(JSON.stringify(x),original);
   console.log('thermal route project revision',JSON.stringify({options,heating,foreign:foreign.coverage.candidateRoutes,stale:stale.coverage.candidateRoutes,fresh:current.coverage.candidateRoutes,lengthM:current.rows[0].lengthM,flowM3S:q,pressureReferenceResidualPa:residual}));
  }
 }
});

// Independent circular opening geometry; a distinct centre alone is not a distinct usable port.
test('overlapping same-face thermal ports block only dependent routes and water duty',async()=>{
 for(const options of [{width:8,purpose:'Synthetic gallery',occupants:6},{width:10,purpose:'Synthetic workshop',occupants:4}]){
  const w=await waterFixture(options),x=w.routeInput,original=JSON.stringify(x),a=await solve(x),aw=await waterDuty(w);
  assert.equal(a.coverage.candidateRoutes,4);assert.equal(aw.coverage.candidatePairs,2);
  const move=async gap=>{
   const raw=structuredClone(x),o=raw.openingInput,r=raw.routes[1],other=raw.routes[0],s=r.segments[0],e=o.project.bim.elements.find(v=>v.id===s.objectId),delta=other.terminalPort.pointM[1]+gap-r.terminalPort.pointM[1];
   for(const end of [e.geometry.start,e.geometry.end])end[1]+=delta;
   for(const port of [r.terminalPort,r.remotePort])port.pointM[1]+=delta;
   o.project=normalizeBuildingProject(o.project);o.expectedProjectSHA256=await hashJSON(o.project);
   const rooms=await buildRoomOpeningDelivery(o);for(const row of raw.routes)row.roomDependencySHA256=rooms.rooms.find(v=>v.spaceId===row.spaceId).dependencySHA256;
   s.contextSHA256=await context(o.project,s.objectId,'pipe');return raw;
  };
  const overlap=await move(.02),b=await solve(overlap),radius=overlap.routes[0].terminalPort.diameterM/2;
  const gap=Math.hypot(...overlap.routes[0].terminalPort.pointM.map((v,i)=>v-overlap.routes[1].terminalPort.pointM[i]));near(2*radius-gap,.016);
  assert.equal(b.coverage.candidateRoutes,2,'overlapping clear openings cannot both be usable');
  assert.ok(b.rows.slice(0,2).every(r=>r.status==='requires-correction'&&r.issues.includes('overlapping-equipment-port:terminal')&&r.issues.includes('overlapping-equipment-port:remote')));
  assert.deepEqual(b.rows.slice(2),a.rows.slice(2));await assert.rejects(verify(overlap,a),/stale/);
  const blocked=await waterDuty({...structuredClone(w),routeInput:overlap});assert.equal(blocked.coverage.candidatePairs,1);assert.equal(blocked.rows[0].issues[0],'incomplete-current-pipe-pair');assert.deepEqual(blocked.rows[1],aw.rows[1]);
  const tangent=await move(.036),t=await solve(tangent);assert.equal(t.coverage.candidateRoutes,4); // zero-area tangency is not an installation clearance claim
  const clear=await move(.06),c=await solve(clear);assert.equal(c.coverage.candidateRoutes,4);assert.deepEqual(c.rows.slice(2),a.rows.slice(2));
  const wc={...structuredClone(w),routeInput:clear};wc.pairs[0].routePairSHA256=await hashJSON(c.rows.slice(0,2));wc.pairs[0].segments.find(v=>v.objectId===clear.routes[1].segments[0].objectId).contextSHA256=clear.routes[1].segments[0].contextSHA256;
  const fresh=await waterDuty(wc);assert.equal(fresh.coverage.candidatePairs,2);near(fresh.rows[0].totalLossPa,aw.rows[0].totalLossPa);await verifyWater(wc,fresh);
  const missing=structuredClone(overlap);missing.routes[1].terminalPort.confirmed=false;missing.routes[1].remotePort.confirmed=false;const m=await solve(missing);assert.equal(m.coverage.candidateRoutes,3);assert.equal(m.rows[1].status,'requires-correction');assert.deepEqual(m.rows.slice(2),a.rows.slice(2));
  assert.equal(JSON.stringify(x),original);console.log('same-face aperture overlap',JSON.stringify({options,diameterM:2*radius,centerGapM:gap,overlapM:2*radius-gap,candidateRoutes:b.coverage.candidateRoutes,candidatePairs:blocked.coverage.candidatePairs,tangent:t.coverage.candidateRoutes,restored:c.coverage.candidateRoutes,lossPa:fresh.rows[0].totalLossPa}));
 }
});
