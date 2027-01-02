import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {createProductionSheets,exportProductionSheetDXF} from '../../dist/core/production-drawings.js';
import {buildRadialLoadRouteDelivery as solve} from '../../dist/core/electrical/radial-load-route-delivery.js';
const S='public synthetic assumptions',rng=(min,max=min)=>({min,max}),loop=(r,R=r,x=0,X=x)=>({resistanceMOhm:rng(r,R),reactanceMOhm:rng(x,X),source:S});
const dev=(id,t)=>({id,basis:'non-current-limiting-monotone-time-bounds',source:S,breakingCapacityMA:10000000,points:[{currentMA:100000,minimumOperationUS:t,maximumClearingUS:t+10000},{currentMA:10000000,minimumOperationUS:t-10000,maximumClearingUS:t}]});
const edge=(id,from,to,r,t)=>({id,from,to,phaseLoop:loop(r,r+5,2,3),peLoop:loop(r,r+5,1,2),device:dev('d'+id,t)});
const fault=nodeId=>({nodeId,faultLoop:loop(0,10),maximumClearingUS:500000,source:S});
const equipment=(id,levelId,x,y,z)=>({id,name:id,category:'equipment',systemId:'EL',levelId,geometry:{kind:'box',x,y,z,width:1,depth:1,height:1,rotation:0}});
const tray=(id,levelId,start,end)=>({id,name:id,category:'cabletray',systemId:'EL',levelId,geometry:{kind:'segment',section:'rectangle',width:.2,height:.1,start,end,wallThickness:.002}});
async function sample(){
 const p=createBuildingProject({floorCount:2});p.schemaVersion=2;p.bim=emptyBimData();p.bim.systems.push({id:'EL',name:'Synthetic radial',discipline:'electrical',description:S});
 // Building origin (12,12), L02 elevation 3.6. First carrier horizontal 4 m; second branch riser 3.6 m and horizontal 2 m.
 p.bim.elements.push(equipment('panel','L01',0,0,1),equipment('eq-a','L01',5,0,1),equipment('eq-b','L02',8,0,1),tray('tray-a','L01',[1,.5,1.5],[5,.5,1.5]),tray('tray-b1','L01',[6,.5,1.5],[6,.5,5.1]),tray('tray-b2','L02',[8,.5,1.5],[6,.5,1.5]));
 const network={basis:'radial-tns-a-pe-unloaded',sending:{id:'s',voltageMV:rng(220000,240000),loop:loop(20,30,10,15),source:S},branches:[edge('1','s','a',20,300000),edge('2','a','b',40,180000)],scenarios:['a','b'].map(fault),marginUS:30000,marginSource:S};
 const conductor={sectionMilliMM2:25000,kMilli:100000,maximumAdiabaticUS:1000000,source:S};
 return {project:p,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(p)),systemId:'EL',geometrySource:S,topologySource:S,protectionInput:{basis:'single-primary-stuck-closed-independent-upstream',network,sourceDevice:dev('main',600000),backupScenarios:['a','b'].map(nodeId=>({nodeId,maximumClearingUS:700000,source:S}))},thermalInput:{conductors:network.branches.map(b=>({branchId:b.id,phase:{...conductor},pe:{...conductor}})),rmsFactorPermille:1000,rmsFactorSource:S},nodes:[{nodeId:'s',objectId:'panel',deviceId:'main',source:S},{nodeId:'a',objectId:'eq-a',deviceId:'d1',source:S},{nodeId:'b',objectId:'eq-b',deviceId:'d2',source:S}],routes:[{branchId:'1',fromPortM:[13,12.5,1.5],toPortM:[17,12.5,1.5],portSource:S,segments:[{objectId:'tray-a',direction:'start-to-end'}],phaseLengthM:4.5,peLengthM:4.5,lengthSource:S,impedanceBindingSource:S},{branchId:'2',fromPortM:[18,12.5,1.5],toPortM:[20,12.5,5.1],portSource:S,segments:[{objectId:'tray-b1',direction:'start-to-end'},{objectId:'tray-b2',direction:'end-to-start'}],phaseLengthM:6,peLengthM:6,lengthSource:S,impedanceBindingSource:S}]};
}

async function input(){
 const routeInput=await sample();
 const normalInput={basis:'balanced-three-phase-radial-constant-pq',sending:{id:'s',lineVoltageV:400,maximumApparentVA:30000,source:S},nodes:[{id:'a',realPowerW:5000,reactivePowerVar:0,minimumLineVoltageV:380,maximumLineVoltageV:420,source:S},{id:'b',realPowerW:7000,reactivePowerVar:0,minimumLineVoltageV:380,maximumLineVoltageV:420,source:S}],branches:routeInput.protectionInput.network.branches.map(b=>({id:b.id,from:b.from,to:b.to,resistanceOhmPerPhase:b.phaseLoop.resistanceMOhm.min/1000,reactanceOhmPerPhase:b.phaseLoop.reactanceMOhm.min/1000,maximumLineCurrentA:40,source:S}))};
 const ratings={source:{deviceId:'main',maximumContinuousA:50,source:S},branches:routeInput.routes.map(r=>({branchId:r.branchId,deviceId:'d'+r.branchId,phaseSectionMM2:25,ampacityA:45,ampacitySource:S,deviceContinuousA:40,deviceSource:S}))};
 return {routeInput,normalInput,ratings};
}
test('same-object normal load, backup duty, schedules and reference DXF',async()=>{
 const x=await input(),y=await solve(x),r=y.results;
 assert.equal(r.normal.status,'pass-given-inputs');assert.equal(r.duty.allDeclaredChecksPassed,false);assert.equal(r.allDeclaredChecksPassed,false);assert.equal(y.status,'requires-correction');
 assert.equal(r.branchRows[1].toObjectId,'eq-b');assert.equal(r.branchRows[1].phaseLengthM,6);assert.equal(r.loadRows[0].objectId,'eq-a');assert.equal(r.sourceRow.objectId,'panel');
 assert.ok(r.normal.solution.maxNormalizedResidual<1e-9);assert.ok(Math.abs(r.sourceRow.realPowerW-12000-r.sourceRow.realLossW)<1e-7);
 assert.equal(y.tables.find(t=>t.id==='radial-backup-duty').rows.length,6);assert.equal(r.association.inputSHA256,await hashJSON(x));assert.equal(r.association.routeInputSHA256,await hashJSON(x.routeInput));
 const sheets=createProductionSheets(y,{projectName:x.routeInput.project.name,discipline:'electrical',taskId:'synthetic-load-route',revision:1,inputSHA256:r.association.inputSHA256});
 const geo=sheets.find(s=>s.sourceReferences.some(v=>v.diagramId==='radial-route-xz'));assert.ok(geo);const dxf=exportProductionSheetDXF(geo);assert.ok(dxf.includes('TA_GEOMETRY'));assert.equal(y.readyForConstruction,false);
 console.log('nominal',JSON.stringify({source:r.sourceRow,loads:r.loadRows,branches:r.branchRows,backup:r.duty.rows.map(a=>({node:a.nodeId,branch:a.branchId,role:a.role,status:a.status,utilization:a.utilization})),sheets:sheets.length}));
});
test('32 independent real resistive single feeder quadratic solutions',async()=>{
 let maxV=0,maxA=0,maxLoss=0;
 for(let i=0;i<32;i++){
 const x=await input(),p=1000+i*250;x.normalInput.nodes[0].realPowerW=p;x.normalInput.nodes[1].realPowerW=0;
 x.normalInput.branches[0].reactanceOhmPerPhase=0;x.routeInput.protectionInput.network.branches[0].phaseLoop.reactanceMOhm=rng(0,3);
 const y=await solve(x),V=(400+Math.sqrt(400**2-4*.02*p))/2,I=p/(Math.sqrt(3)*V);
 const v=y.results.loadRows[0].lineVoltageV,b=y.results.branchRows[0];maxV=Math.max(maxV,Math.abs(v-V));maxA=Math.max(maxA,Math.abs(b.lineCurrentA-I));maxLoss=Math.max(maxLoss,Math.abs(b.realLossW-3*I*I*.02));assert.ok(Math.abs(v-V)<1e-8);assert.ok(Math.abs(b.lineCurrentA-I)<1e-8);assert.ok(Math.abs(b.realLossW-3*I*I*.02)<1e-8);
 }console.log('reference',JSON.stringify({cases:32,maxV,maxA,maxLoss}));
});
test('inconsistent topology, voltage, impedance and rating bindings reject',async()=>{
 const bad=[x=>x.normalInput.sending.id='z',x=>x.normalInput.sending.lineVoltageV=500,x=>x.normalInput.nodes[1].id='z',x=>{x.normalInput.branches[1].to='z';x.normalInput.nodes[1].id='z';},x=>x.normalInput.branches[1].from='s',x=>x.normalInput.branches[0].resistanceOhmPerPhase=.2,x=>x.normalInput.branches[0].maximumLineCurrentA=41,x=>x.ratings.branches[0].phaseSectionMM2=35,x=>x.ratings.branches[0].deviceId='d2',x=>x.ratings.branches.pop(),x=>x.ratings.source.deviceId='d1',x=>x.ratings.branches[0].ampacitySource='',x=>x.ratings.branches.push({...x.ratings.branches[0]})];
 for(const m of bad){const x=await input();m(x);await assert.rejects(()=>solve(x));}console.log('invalid',bad.length);
});
test('rating, voltage and capacity failures and candidate thermal change retained',async()=>{
 const x=await input();x.ratings.branches[0].ampacityA=1;x.normalInput.branches[0].maximumLineCurrentA=1;const a=await solve(x);assert.equal(a.results.branchRows[0].currentStatus,'fail');assert.equal(a.results.allDeclaredChecksPassed,false);
 const y=await input();y.ratings.source.maximumContinuousA=1;y.normalInput.sending.maximumApparentVA=100;const b=await solve(y);assert.equal(b.results.sourceRow.sourceStatus,'fail');assert.equal(b.results.normal.solution.capacity.status,'fail');
 const z=await input();z.normalInput.nodes[0].minimumLineVoltageV=400;const c=await solve(z);assert.equal(c.results.loadRows[0].voltageStatus,'fail');assert.equal(c.readyForConstruction,false);
 const w=await input();for(const d of w.routeInput.thermalInput.conductors)for(const role of ['phase','pe'])d[role].sectionMilliMM2=35000;for(const d of w.ratings.branches)d.phaseSectionMM2=35;const q=await solve(w);assert.equal(q.results.allDeclaredChecksPassed,true);assert.equal(q.status,'requires-correction');
});

import {buildRadialRouteDelivery as solveRoute} from '../../dist/core/electrical/radial-route-delivery.js';
test('radial route owns one model and route snapshot across async digest',async()=>{
 const x=await sample(),original=structuredClone(x),expected=await solveRoute(original);
 const pending=solveRoute(x);
 x.project.bim.elements.find(e=>e.id==='eq-b').geometry.x=9;
 x.routes[1].phaseLengthM=9;
 const r=await pending;
 assert.equal(r.results.association.inputSHA256,await hashJSON(original));
 assert.equal(r.results.routes[1].phaseLengthM,6);
 assert.deepEqual(r,expected);
 await assert.rejects(()=>solveRoute(x),/stale project digest/);
});
test('normal and fault calculation own one input snapshot across async route validation',async()=>{
 const x=await input(),original=structuredClone(x),expected=await solve(original);
 const pending=solve(x);
 x.normalInput.nodes[1].realPowerW=9000;
 x.ratings.source.maximumContinuousA=1;
 x.routeInput.routes[1].phaseLengthM=9;
 const y=await pending;
 assert.equal(y.results.association.inputSHA256,await hashJSON(original));
 assert.equal(y.results.association.routeInputSHA256,await hashJSON(original.routeInput));
 assert.equal(y.results.loadRows[1].realPowerW,7000);
 assert.deepEqual(y,expected);
});
test('cross-floor model revision recomputes route, demand, protection and editable sheet from current inputs',async()=>{
 const x=await input(),a=await solve(x),r=structuredClone(x),ri=r.routeInput;
 ri.project.bim.elements.find(e=>e.id==='eq-b').geometry.x=9;
 ri.project.bim.elements.find(e=>e.id==='tray-b2').geometry.start[0]=9;
 ri.routes[1].toPortM[0]=21;ri.routes[1].phaseLengthM=7;ri.routes[1].peLengthM=7;
 ri.protectionInput.network.branches[1].phaseLoop.resistanceMOhm=rng(50,55);
 r.normalInput.branches[1].resistanceOhmPerPhase=.05;
 r.normalInput.nodes[1].realPowerW=9000;
 await assert.rejects(()=>solve(r),/stale project digest/);
 ri.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(ri.project));
 const b=await solve(r),ar=a.results,br=b.results;
 assert.notEqual(br.association.projectSHA256,ar.association.projectSHA256);
 assert.notEqual(br.association.inputSHA256,ar.association.inputSHA256);
 assert.equal(br.association.inputSHA256,await hashJSON(r));
 assert.ok(Math.abs(br.routes[1].lengthM-6.6)<1e-9);
 assert.equal(br.branchRows[1].phaseLengthM,7);
 assert.equal(br.loadRows[1].realPowerW,9000);
 assert.ok(br.branchRows[1].lineCurrentA>ar.branchRows[1].lineCurrentA);
 assert.ok(br.loadRows[1].lineVoltageV<ar.loadRows[1].lineVoltageV);
 assert.ok(Math.abs(br.sourceRow.realPowerW-14000-br.sourceRow.realLossW)<1e-7);
 assert.equal(b.tables.find(t=>t.id==='radial-load-branches').rows[1].lineCurrentA,br.branchRows[1].lineCurrentA);
 const dxf=y=>exportProductionSheetDXF(createProductionSheets(y,{projectName:ri.project.name,discipline:'electrical',taskId:'synthetic-load-route',revision:1,inputSHA256:y.results.association.inputSHA256}).find(s=>s.sourceReferences.some(v=>v.diagramId==='radial-route-xz')));
 assert.notEqual(dxf(a),dxf(b));assert.ok(dxf(b).includes('TA_GEOMETRY'));
 assert.equal(b.readyForConstruction,false);assert.equal(b.engineeringApproved,false);
 console.log('radial snapshot revision',JSON.stringify({before:{lengthM:ar.routes[1].lengthM,currentA:ar.branchRows[1].lineCurrentA,voltageV:ar.loadRows[1].lineVoltageV,lossW:ar.sourceRow.realLossW},after:{lengthM:br.routes[1].lengthM,currentA:br.branchRows[1].lineCurrentA,voltageV:br.loadRows[1].lineVoltageV,lossW:br.sourceRow.realLossW},balanceW:br.sourceRow.realPowerW-14000-br.sourceRow.realLossW,protectionRows:br.duty.rows.length,dxfChanged:true,approved:b.engineeringApproved}));
});

import {fixture as pumpFixture,reference as pumpReference} from './fire-pump-power-handoff.test.mjs';
import {buildFirePumpRadialReview as pumpReview,verifyFirePumpRadialReview as pumpReceive} from '../../dist/core/electrical/fire-pump-radial-review.js';
async function pumpRadialFixture(){
 const radialInput=await input(),pumpInput=pumpFixture();
 radialInput.normalInput.nodes[1].realPowerW=0;
 return {radialInput,pumpInput,bindings:pumpInput.scenes.map(s=>({sceneId:s.id,outputId:'PUMP',nodeId:'b',objectId:'eq-b',source:S}))};
}
test('pump running load, declared control and actual cross-level radial review use one model',async()=>{
 const x=await pumpRadialFixture(),r=await pumpReview(x);
 assert.equal(r.coverage.radialCalculated,4);assert.equal(r.projectSHA256,x.radialInput.routeInput.expectedProjectSHA256);
 for(const [i,row] of r.rows.entries()){
  const p=pumpReference(x.pumpInput.scenes[i]);assert.ok(Math.abs(row.peakRunningW-p.W)<1e-8);assert.ok(Math.abs(row.runningEnergyWh-p.Wh)<1e-8);
  assert.ok(Math.abs(row.reactivePowerVar-.75*p.W)<1e-8);
  assert.ok(Math.abs(row.branchCurrentA-Math.hypot(p.W,.75*p.W)/(Math.sqrt(3)*row.lineVoltageV))<1e-8);
  assert.ok(r.files.some(f=>f.name.startsWith('scene-'+(i+1)+'/')&&f.name.endsWith('.dxf')));
  assert.equal(row.objectId,'eq-b');assert.equal(row.commandStatus,'pass-given-inputs');
 }
 const v=await pumpReceive({input:x,files:r.files});assert.ok(v.byteIdentityVerified&&!v.engineeringApproved);assert.equal(v.fileCount,r.files.length);
 console.log('pump-radial',JSON.stringify({rows:r.rows,files:v.fileCount,bytes:v.byteCount}));
});
test('missing mapping, wrong object and late command never masquerade as complete linkage',async()=>{
 const x=await pumpRadialFixture();x.bindings.pop();x.bindings[0].objectId='eq-a';x.pumpInput.scenes[1].control.rules[0].actions[0].delaySeconds=2;
 const r=await pumpReview(x);assert.equal(r.coverage.radialCalculated,2);assert.equal(r.rows[0].status,'blocked');assert.equal(r.rows[1].status,'fail');assert.ok(r.rows[1].branchCurrentA>0);assert.equal(r.rows[3].status,'blocked');assert.ok(r.rows[2].branchCurrentA>0);
 assert.ok(!r.files.some(f=>f.name.startsWith('scene-1/')));assert.ok(r.files.some(f=>f.name.startsWith('scene-2/')));
 const dup=await pumpRadialFixture();dup.bindings[1]=structuredClone(dup.bindings[0]);await assert.rejects(()=>pumpReview(dup),/duplicate/);
});
test('pump efficiency and actual upper equipment route revision invalidate old editable deliverables',async()=>{
 const x=await pumpRadialFixture(),a=await pumpReview(x),r=structuredClone(x),ri=r.radialInput.routeInput;
 r.pumpInput.scenes[3].duty.electric.motorEfficiency=.6;
 ri.project.bim.elements.find(e=>e.id==='eq-b').geometry.x=9;ri.project.bim.elements.find(e=>e.id==='tray-b2').geometry.start[0]=9;
 ri.routes[1].toPortM[0]=21;ri.routes[1].phaseLengthM=7;ri.routes[1].peLengthM=7;ri.protectionInput.network.branches[1].phaseLoop.resistanceMOhm=rng(50,55);r.radialInput.normalInput.branches[1].resistanceOhmPerPhase=.05;
 await assert.rejects(()=>pumpReview(r),/stale project digest/);ri.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(ri.project));
 const b=await pumpReview(r);assert.equal(b.coverage.radialCalculated,4);assert.notEqual(a.projectSHA256,b.projectSHA256);assert.ok(b.rows[3].peakRunningW>a.rows[3].peakRunningW);assert.ok(b.rows[3].branchCurrentA>a.rows[3].branchCurrentA);
 for(let i=0;i<3;i++)assert.equal(a.rows[i].peakRunningW,b.rows[i].peakRunningW);
 await assert.rejects(()=>pumpReceive({input:r,files:a.files}),/file mismatch/);
 const tampered=structuredClone(b.files);tampered.find(f=>f.name.endsWith('.dxf')).content+=' ';await assert.rejects(()=>pumpReceive({input:r,files:tampered}),/file mismatch/);
 const pending=pumpReview(r);r.pumpInput.scenes[3].duty.electric.motorEfficiency=.9;assert.equal((await pending).inputSHA256,b.inputSHA256);
 console.log('pump-radial-revision',JSON.stringify({before:a.rows[3],after:b.rows[3],files:b.files.length}));
});
test('improved declared conductor screen and a nonzero pump slot remain distinct from approval',async()=>{
 const x=await pumpRadialFixture(),a=await pumpReview(x);assert.ok(a.rows.every(r=>r.radialChecksPassed===false&&r.status==='fail'));
 for(const d of x.radialInput.routeInput.thermalInput.conductors)for(const role of ['phase','pe'])d[role].sectionMilliMM2=35000;
 for(const d of x.radialInput.ratings.branches)d.phaseSectionMM2=35;
 const b=await pumpReview(x);assert.ok(b.rows.every(r=>r.radialChecksPassed===true&&r.status==='requires-review'));assert.equal(b.readyForConstruction,false);
 await assert.rejects(()=>pumpReceive({input:x,files:b.files.slice(1)}),/file mismatch/);
 await assert.rejects(()=>pumpReceive({input:x,files:[...b.files,b.files[0]]}));
 x.radialInput.normalInput.nodes[1].realPowerW=1;const c=await pumpReview(x);assert.equal(c.coverage.radialCalculated,0);assert.ok(c.rows.every(r=>r.status==='blocked'&&r.reason.includes('zero PQ')));
});

import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {buildRoomOpeningDelivery} from '../../dist/core/hvac/room-opening-delivery.js';
import {buildRoomTerminalElectricalDuty,verifyRoomTerminalElectricalDuty,terminalElectricalConnectionSHA256} from '../../dist/core/electrical/room-terminal-electrical-duty.js';
async function terminalElectricalFixture({purpose='Synthetic gallery',roomWidth=8,occupants=6}={}){
 const radialInput=await input(),p=radialInput.routeInput.project;
 Object.assign(p,{spaces:[],walls:[],openings:[],program:[]});p.site.northDegrees=20;
 p.bim.systems.push({id:'MECH',name:'Synthetic HVAC',discipline:'mechanical'});
 const a=p.bim.authoring=emptyAuthoringData(),xy=[[1,1],[1+roomWidth,1],[1+roomWidth,6],[1,6]],basis={source:S,confirmed:true},rooms=[];
 a.nodes=xy.map(([x,y],i)=>({id:'N'+i,buildingId:p.buildings[0].id,x,y}));
 for(const {id:levelId} of p.levels){
  const spaceId=levelId+'-R',objectId=levelId+'-T',boundary=xy.map((_,i)=>{
   const wallId=levelId+'-W'+i;a.walls.push({id:wallId,startNodeId:'N'+i,endNodeId:'N'+((i+1)%4),levelId,kind:'external',thickness:.2,heightMode:'fixed',height:3});return {wallId};});
  a.rooms.push({id:spaceId,levelId,boundary});a.openings.push({id:levelId+'-G',wallId:boundary[0].wallId,kind:'window',anchor:'end',offset:2,width:2,height:1.5,sill:.8});
  p.bim.elements.push({...equipment(objectId,levelId,5,3,2.4),systemId:'MECH',geometry:{kind:'box',x:5,y:3,z:2.4,width:.5,depth:.4,height:.25,rotation:30}});
  rooms.push({spaceId,geometry:basis,envelope:{...basis,components:[...boundary.map(e=>({objectId:e.wallId,uWM2K:.5})),{objectId:levelId+'-G',uWM2K:2,azimuthDeg:160,shgc:.4,irradianceWM2:350}]},design:{...basis,temperatureC:25,relativeHumidity:.55,minimumSupplyM3S:.03,outdoorM3SPerPerson:.004,outdoorM3SPerM2:.0002},use:{...basis,purpose,occupants,sensibleWPerPerson:75,otherSensibleW:150,moistureKgSPerPerson:.00001,otherMoistureKgS:.00002},thermalTerminal:{...basis,objectId,kind:'vrf-cooling',conditionId:'summer',period:'12:00-13:00 local',indoorC:25,outdoorC:35,relativeHumidity:.55,sensibleCapacityW:2000,moistureCapacityKgS:.0001}});
 }
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project);Object.assign(radialInput.routeInput,{project,expectedProjectSHA256});
 const openingInput={project,expectedProjectSHA256,sourceRevision:'public-fixture',condition:{...basis,conditionId:'summer',period:'12:00-13:00 local',outdoorC:35,supply:{temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}}},rooms};
 const opening=await buildRoomOpeningDelivery(openingInput),bindings=await Promise.all(opening.rooms.map(async (r,i)=>({spaceId:r.spaceId,objectId:r.thermalTerminal.placement.objectId,roomDependencySHA256:r.dependencySHA256,nodeId:['a','b'][i],electricalObjectId:['eq-a','eq-b'][i],confirmed:true,connectionSource:S,electricalConnectionSHA256:await terminalElectricalConnectionSHA256(project,radialInput.routeInput,['a','b'][i]),powerSource:S,realPowerW:[5000,7000][i],reactivePowerVar:0})));
 return {openingInput,radialInput,bindings,backgroundLoads:['a','b'].map(nodeId=>({nodeId,realPowerW:0,reactivePowerVar:0,source:S,excludesTerminal:true}))};
}
test('room terminal duty binds distinct current BIM connection objects to the existing full radial review',async()=>{
 const x=await terminalElectricalFixture(),y=await buildRoomTerminalElectricalDuty(x),r=y.radial.results;
 assert.equal(y.coverage.calculatedRooms,2);assert.ok(y.ledger.every(v=>v.status==='matched'));assert.equal(r.normal.status,'pass-given-inputs');assert.equal(r.allDeclaredChecksPassed,false);
 assert.ok(Math.abs(r.sourceRow.realPowerW-12000-r.sourceRow.realLossW)<1e-7);assert.equal(y.readyForConstruction,false);assert.ok(y.terminalCSV.includes('L01-T'));await verifyRoomTerminalElectricalDuty(x,y);
 console.log('terminal electrical',JSON.stringify({rows:y.rows,ledger:y.ledger,source:r.sourceRow,branches:r.branchRows,protection:r.allDeclaredChecksPassed,CSVBytes:Buffer.byteLength(y.terminalCSV)}));
});
test('terminal electrical window revision invalidates old binding, preserves unrelated room, and recomputes revised radial load',async()=>{
 const x=await terminalElectricalFixture(),y=await buildRoomTerminalElectricalDuty(x),project=normalizeBuildingProject(applyAuthoringCommands(x.openingInput.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}])),digest=await hashJSON(project);
 x.openingInput.project=project;x.openingInput.expectedProjectSHA256=digest;
 await assert.rejects(()=>buildRoomTerminalElectricalDuty(x),/mixed project/);
 Object.assign(x.radialInput.routeInput,{project,expectedProjectSHA256:digest});
 const stale=await buildRoomTerminalElectricalDuty(x);assert.equal(stale.radial,null);assert.equal(stale.rows[0].status,'blocked');assert.deepEqual(stale.rows[1],y.rows[1]);
 const o=await buildRoomOpeningDelivery(x.openingInput);x.bindings[0].roomDependencySHA256=o.rooms[0].dependencySHA256;x.bindings[0].realPowerW=6000;
 assert.equal((await buildRoomTerminalElectricalDuty(x)).ledger[0].status,'load-mismatch');x.radialInput.normalInput.nodes[0].realPowerW=6000;
 const z=await buildRoomTerminalElectricalDuty(x);assert.ok(z.radial);assert.deepEqual(z.rows[1],y.rows[1]);assert.ok(Math.abs(z.radial.results.sourceRow.realPowerW-13000-z.radial.results.sourceRow.realLossW)<1e-7);
 await assert.rejects(()=>verifyRoomTerminalElectricalDuty(x,y),/stale/);await assert.rejects(()=>verifyRoomTerminalElectricalDuty(x,{...z,terminalCSV:y.terminalCSV}),/altered/);
 x.bindings[0].realPowerW=null;const missing=await buildRoomTerminalElectricalDuty(x);assert.equal(missing.radial,null);assert.equal(missing.rows[0].realPowerW,null);assert.deepEqual(missing.rows[1],z.rows[1]);
 console.log('terminal electrical revision',JSON.stringify({before:y.rows[0],after:z.rows[0],source:z.radial.results.sourceRow,branches:z.radial.results.branchRows}));
});

test('terminal electrical connection changes, ambiguous background and zero duty are isolated',async()=>{
 const x=await terminalElectricalFixture(),y=await buildRoomTerminalElectricalDuty(x);
 x.radialInput.routeInput.routes[0].phaseLengthM=5;const stale=await buildRoomTerminalElectricalDuty(x);assert.equal(stale.rows[0].status,'blocked');assert.deepEqual(stale.rows[1],y.rows[1]);assert.equal(stale.radial,null);
 x.bindings[0].electricalConnectionSHA256=await terminalElectricalConnectionSHA256(x.openingInput.project,x.radialInput.routeInput,'a');
 x.backgroundLoads[0].excludesTerminal=false;const ambiguous=await buildRoomTerminalElectricalDuty(x);assert.equal(ambiguous.ledger[0].status,'blocked');assert.equal(ambiguous.radial,null);
 x.backgroundLoads[0].excludesTerminal=true;x.bindings[0].realPowerW=0;x.radialInput.normalInput.nodes[0].realPowerW=0;
 const zero=await buildRoomTerminalElectricalDuty(x);assert.equal(zero.rows[0].realPowerW,0);assert.ok(zero.radial);assert.equal(zero.ledger[0].status,'matched');
 x.bindings[0].electricalObjectId='eq-b';await assert.rejects(()=>buildRoomTerminalElectricalDuty(x),/mapping/);
});

import {buildRoomTerminalElectricalDelivery,verifyRoomTerminalElectricalDelivery} from '../../dist/core/electrical/room-terminal-electrical-duty.js';
import {createHash} from 'node:crypto';
test('terminal electrical archive preserves failed protection and invalidates revised room dependencies',async()=>{
 const x=await terminalElectricalFixture(),a=await buildRoomTerminalElectricalDelivery(x),prefix='room-coordination/terminal-electrical/';
 const file=(a,n)=>a.files.find(f=>f.name===prefix+n),report=a=>JSON.parse(file(a,'electrical-duty.json').content);
 const verifyHashes=a=>{assert.equal(a.files.length,a.manifest.files.length+1);for(const entry of a.manifest.files){const f=a.files.find(v=>v.name===entry.name);assert.ok(f);assert.equal(f.mime,entry.mime);assert.equal(Buffer.byteLength(f.content),entry.bytes);assert.equal(createHash('sha256').update(f.content).digest('hex'),entry.sha256);}};
 const ar=report(a).radial.results;
 assert.equal(a.manifest.status,'replayed-checks-not-demonstrated');assert.equal(a.manifest.normalStatus,'pass-given-inputs');assert.equal(a.manifest.allDeclaredChecksPassed,false);assert.equal(a.manifest.backupDutyStatus,'incomplete-or-not-demonstrated');
 assert.ok(Math.abs(ar.sourceRow.realPowerW-12000-ar.sourceRow.realLossW)<1e-7);
 assert.ok(file(a,'tables/radial-backup-duty.csv').content.includes('not-demonstrated-by-rectangle'));assert.ok(a.files.some(f=>f.name.endsWith('.dxf')&&f.content.includes('TA_GEOMETRY')));
 verifyHashes(a);await verifyRoomTerminalElectricalDelivery(x,a);
 const stronger=structuredClone(x);for(const d of stronger.radialInput.routeInput.thermalInput.conductors)for(const role of ['phase','pe'])d[role].sectionMilliMM2=35000;for(const d of stronger.radialInput.ratings.branches)d.phaseSectionMM2=35;
 const good=await buildRoomTerminalElectricalDelivery(stronger);assert.equal(good.manifest.status,'replayed-checks-passed-not-approved');assert.equal(good.manifest.allDeclaredChecksPassed,true);assert.equal(good.manifest.readyForConstruction,false);verifyHashes(good);
 const project=normalizeBuildingProject(applyAuthoringCommands(x.openingInput.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}])),digest=await hashJSON(project);
 x.openingInput.project=project;x.openingInput.expectedProjectSHA256=digest;await assert.rejects(()=>buildRoomTerminalElectricalDelivery(x),/mixed project/);
 Object.assign(x.radialInput.routeInput,{project,expectedProjectSHA256:digest});const blocked=await buildRoomTerminalElectricalDelivery(x);assert.equal(blocked.manifest.status,'blocked-network');assert.equal(blocked.manifest.normalStatus,null);assert.equal(blocked.manifest.allDeclaredChecksPassed,null);assert.deepEqual(blocked.manifest.blockedSpaceIds,['L01-R']);assert.deepEqual(blocked.manifest.unmatchedNodeIds,['a']);assert.equal(report(blocked).radial,null);assert.deepEqual(report(blocked).rows[1],report(a).rows[1]);assert.ok(!blocked.files.some(f=>f.name.includes('/tables/')||f.name.endsWith('.dxf')));verifyHashes(blocked);
 const o=await buildRoomOpeningDelivery(x.openingInput);x.bindings[0].roomDependencySHA256=o.rooms[0].dependencySHA256;x.bindings[0].realPowerW=6000;x.radialInput.normalInput.nodes[0].realPowerW=6000;
 const b=await buildRoomTerminalElectricalDelivery(x),br=report(b).radial.results;assert.ok(Math.abs(br.sourceRow.realPowerW-13000-br.sourceRow.realLossW)<1e-7);assert.deepEqual(report(b).rows[1],report(a).rows[1]);assert.notEqual(file(a,'electrical-duty.json').content,file(b,'electrical-duty.json').content);verifyHashes(b);await verifyRoomTerminalElectricalDelivery(x,b);
 await assert.rejects(()=>verifyRoomTerminalElectricalDelivery(x,a),/stale or altered/);const tampered=structuredClone(b);tampered.files.find(f=>f.name.endsWith('.dxf')).content+=' ';await assert.rejects(()=>verifyRoomTerminalElectricalDelivery(x,tampered),/stale or altered/);await assert.rejects(()=>verifyRoomTerminalElectricalDelivery(x,{...b,files:b.files.slice(1)}),/stale or altered/);
 console.log('electrical archive',JSON.stringify({before:{status:a.manifest.status,normal:a.manifest.normalStatus,backup:a.manifest.backupDutyStatus,files:a.files.length,bytes:a.manifest.files.reduce((n,f)=>n+f.bytes,0),powerW:ar.sourceRow.realPowerW,lossW:ar.sourceRow.realLossW,balanceW:ar.sourceRow.realPowerW-12000-ar.sourceRow.realLossW},stronger:{status:good.manifest.status,approved:good.manifest.engineeringApproved},blocked:{status:blocked.manifest.status,files:blocked.files.length,spaces:blocked.manifest.blockedSpaceIds,nodes:blocked.manifest.unmatchedNodeIds},after:{status:b.manifest.status,files:b.files.length,bytes:b.manifest.files.reduce((n,f)=>n+f.bytes,0),powerW:br.sourceRow.realPowerW,lossW:br.sourceRow.realLossW,balanceW:br.sourceRow.realPowerW-13000-br.sourceRow.realLossW},hashesVerified:true,staleAndTamperRejected:true}));
});

test('fresh room digest cannot authorize unknown thermal duty for electrical archive',async()=>{
 const original=await terminalElectricalFixture(),base=await buildRoomTerminalElectricalDuty(original);
 assert.ok(base.radial);
 const x=structuredClone(original);x.openingInput.rooms[0].use.confirmed=false;
 const fresh=await buildRoomOpeningDelivery(x.openingInput);x.bindings[0].roomDependencySHA256=fresh.rooms[0].dependencySHA256;
 assert.equal(fresh.rooms[0].thermalTerminal.sensibleDemandW,null);
 const blocked=await buildRoomTerminalElectricalDuty(x),archive=await buildRoomTerminalElectricalDelivery(x);
 assert.equal(blocked.radial,null);assert.equal(blocked.rows[0].realPowerW,null);assert.equal(blocked.rows[0].issue,'unknown room thermal demand');
 assert.deepEqual(blocked.rows[1],base.rows[1]);assert.equal(blocked.ledger[0].status,'blocked');assert.equal(blocked.ledger[1].status,'matched');
 assert.equal(archive.manifest.status,'blocked-network');
 const prefix='room-coordination/terminal-electrical/';
 const members=['input.json','electrical-duty.json','terminal.csv','room-service-coverage.csv','load-ledger.csv','tables-index.json','index.json'];
 assert.deepEqual(archive.files.map(f=>f.name).sort(),members.map(n=>prefix+n).sort());
 assert.deepEqual(archive.manifest.files.map(f=>f.name).sort(),members.filter(n=>n!=='index.json').map(n=>prefix+n).sort());
 const service=archive.files.find(f=>f.name===prefix+'room-service-coverage.csv');
 const serviceEntry=archive.manifest.files.find(f=>f.name===service.name);
 assert.equal(service.mime,'text/csv');assert.equal(serviceEntry.mime,service.mime);
 assert.equal(serviceEntry.bytes,Buffer.byteLength(service.content));
 assert.equal(serviceEntry.sha256,createHash('sha256').update(service.content).digest('hex'));
 assert.ok(service.content.includes(archive.manifest.association.projectSHA256));
 assert.ok(service.content.includes(archive.manifest.association.electricalInputSHA256));
 assert.ok(service.content.includes('incomplete-terminal-duty'));
 assert.equal(archive.manifest.roomServiceCoverage.coverageRows.find(r=>r.spaceId===blocked.rows[0].spaceId).scopeStatus,'incomplete-terminal-duty');
 assert.equal(archive.manifest.roomServiceCoverage.wholeBuildingMEPVerified,false);
 assert.ok(!archive.files.some(f=>f.name.includes('/tables/')||f.name.endsWith('.dxf')));
 await verifyRoomTerminalElectricalDelivery(x,archive);
 const zero=structuredClone(original);zero.bindings[0].realPowerW=zero.radialInput.normalInput.nodes[0].realPowerW=0;
 const z=await buildRoomTerminalElectricalDuty(zero);assert.ok(z.radial);assert.equal(z.rows[0].realPowerW,0);
});

test('scoped radial coverage separates local names, missing terminals and declared ports',async()=>{
 const {buildRadialRouteCoverage:cover,verifyRadialRouteCoverage:verify}=await import('../../dist/core/electrical/radial-route-delivery.js');
 const a=await sample(),p=a.project;
 // Place both pairs of terminals within distinct synthetic office spaces on two levels.
 for(const e of p.bim.elements){if(e.geometry.kind==='box')e.geometry.y+=1;else for(const k of ['start','end'])e.geometry[k][1]+=1;}
 for(const r of a.routes){r.fromPortM[1]+=1;r.toPortM[1]+=1;}
 const b=structuredClone(a);
 p.bim.systems.push({...p.bim.systems[0],id:'EL2',name:'Independent synthetic radial'});
 for(const old of [...p.bim.elements]){
  const e=structuredClone(old);e.id+='-other';e.name=e.id;e.systemId='EL2';
  if(e.geometry.kind==='box')e.geometry.x+=10;else for(const k of ['start','end'])e.geometry[k][0]+=10;
  p.bim.elements.push(e);
 }
 // Explicit collinear continuation, not a new fitting or physical port.
 const first=p.bim.elements.find(e=>e.id==='tray-a'),continuation=structuredClone(first);
 continuation.id='tray-a-cont';continuation.name=continuation.id;continuation.geometry.start=[3,1.5,1.5];first.geometry.end=[3,1.5,1.5];p.bim.elements.push(continuation);
 a.routes[0].segments.push({objectId:continuation.id,direction:'start-to-end'});
 b.systemId='EL2';for(const n of b.nodes)n.objectId+='-other';
 for(const r of b.routes){r.fromPortM[0]+=10;r.toPortM[0]+=10;for(const s of r.segments)s.objectId+='-other';}
 const roomIds=['eq-a','eq-b','eq-a-other','eq-b-other'].map(id=>{const e=p.bim.elements.find(e=>e.id===id),g=e.geometry;return p.spaces.find(s=>s.levelId===e.levelId&&s.kind==='office'&&g.x>=s.x&&g.x+g.width<=s.x+s.width&&g.y>=s.y&&g.y+g.depth<=s.y+s.depth)?.id;});
 assert.ok(roomIds.every(Boolean));assert.equal(new Set(roomIds).size,4);
 const bind=async()=>{for(const r of [a,b]){r.project=structuredClone(p);r.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(p));}};
 await bind();const old=await cover([a,b]);assert.equal(old.localNodeIdCollisions.length,3);assert.ok(old.localNodeIdCollisions.every(c=>c.bindings.length===2));
 assert.ok(old.scopes.every(s=>s.logicalTreeValidated&&s.routeStatus==='declared-route-replayed'));
 assert.equal(old.scopes[0].routeGeometry[0].lengthM,4);assert.equal(old.scopes[0].routeGeometry[0].segments.length,2);
 assert.ok(old.scopes.flatMap(s=>s.equipment).every(e=>!e.physicalPortVerified&&!e.dutyConfirmed&&e.normalPowerW===null));
 const missing=structuredClone(b.routes.pop());const gap=await cover([a,b]);assert.equal(gap.scopes[1].routeStatus,'blocked');assert.deepEqual(gap.scopes[1].missingBranchIds,['2']);assert.deepEqual(gap.scopes[1].unroutedEquipmentIds,['eq-b-other']);assert.deepEqual(gap.scopes[0],old.scopes[0]);assert.equal(gap.scopes[1].routeGeometry,null);await assert.rejects(()=>verify([a,b],old),/stale/);
 b.routes.push(missing);p.bim.elements.find(e=>e.id==='tray-a-other').geometry.end[0]+=.02;await bind();const moved=await cover([a,b]);assert.match(moved.scopes[1].routeError,/disconnected route/);assert.deepEqual(moved.scopes[0],old.scopes[0]);assert.equal(moved.scopes[1].routeGeometry,null);assert.equal(moved.physicalCollisionChecked,false);await assert.rejects(()=>verify([a,b],old),/stale/);
 p.bim.elements.push(equipment('extra-unbound','L02',9,3,1));p.bim.elements.at(-1).systemId='EL2';await bind();const extra=await cover([a,b]);assert.deepEqual(extra.scopes[1].unroutedEquipmentIds,['extra-unbound']);
 const stale=structuredClone(b);stale.expectedProjectSHA256='0'.repeat(64);await assert.rejects(()=>cover([a,stale]),/stale/);await assert.rejects(()=>cover([a,a]),/duplicate/);
 assert.deepEqual(await verify([a,b],extra),extra);assert.equal(extra.readyForConstruction,false);
 console.log('scoped-route-coverage',JSON.stringify({roomCount:roomIds.length,collisionNames:old.localNodeIdCollisions.map(x=>x.nodeId),collinearLengthM:old.scopes[0].routeGeometry[0].lengthM,missing:gap.scopes[1].unroutedEquipmentIds,displacedError:moved.scopes[1].routeError,extra:extra.scopes[1].unroutedEquipmentIds}));
});

test('terminal electrical connection binds adjacent endpoint geometry and identity, not unrelated room',async()=>{
 const original=await terminalElectricalFixture(),before=await buildRoomTerminalElectricalDuty(original),archive=await buildRoomTerminalElectricalDelivery(original);
 assert.ok(before.radial);const x=structuredClone(original),ri=x.radialInput.routeInput;
 // Resize the adjacent source panel while keeping its incident port on the same side.
 const edited=structuredClone(x.openingInput.project);edited.bim.elements.find(e=>e.id==='panel').geometry.height=1.2;
 const project=normalizeBuildingProject(edited),digest=await hashJSON(project);
 Object.assign(x.openingInput,{project,expectedProjectSHA256:digest});Object.assign(ri,{project,expectedProjectSHA256:digest});
 const opening=await buildRoomOpeningDelivery(x.openingInput);
 assert.deepEqual(opening.rooms.map(r=>r.dependencySHA256),x.bindings.map(b=>b.roomDependencySHA256));
 const hashes=await Promise.all(['a','b'].map(n=>terminalElectricalConnectionSHA256(project,ri,n)));
 const stale=await buildRoomTerminalElectricalDuty(x);
 console.log('adjacent endpoint revision',JSON.stringify({baselineCalculated:before.coverage.calculatedRooms,staleCalculated:stale.coverage.calculatedRooms,oldHashRetained:hashes[0]===x.bindings[0].electricalConnectionSHA256,unaffectedHashRetained:hashes[1]===x.bindings[1].electricalConnectionSHA256,staleIssue:stale.rows[0].issue}));
 assert.notEqual(hashes[0],x.bindings[0].electricalConnectionSHA256);assert.equal(hashes[1],x.bindings[1].electricalConnectionSHA256);
 assert.equal(stale.rows[0].issue,'stale electrical connection context');assert.deepEqual(stale.rows[1],before.rows[1]);assert.equal(stale.radial,null);
 const blocked=await buildRoomTerminalElectricalDelivery(x);assert.equal(blocked.manifest.status,'blocked-network');assert.ok(!blocked.files.some(f=>f.name.endsWith('.dxf')));
 x.bindings[0].electricalConnectionSHA256=hashes[0];const current=await buildRoomTerminalElectricalDuty(x),next=await buildRoomTerminalElectricalDelivery(x);
 assert.ok(current.radial);assert.deepEqual(current.rows[1],before.rows[1]);assert.equal(current.coverage.calculatedRooms,2);
 const balance=current.radial.results.sourceRow.realPowerW-12000-current.radial.results.sourceRow.realLossW;assert.ok(Math.abs(balance)<1e-7);
 await verifyRoomTerminalElectricalDelivery(x,next);await assert.rejects(()=>verifyRoomTerminalElectricalDelivery(x,archive),/stale or altered/);
 // Reassigning the adjacent endpoint's declared device binding also invalidates only the incident witness.
 const reidentified=structuredClone(ri);reidentified.nodes[0].deviceId='other-source';
 assert.notEqual(await terminalElectricalConnectionSHA256(project,reidentified,'a'),hashes[0]);assert.equal(await terminalElectricalConnectionSHA256(project,reidentified,'b'),hashes[1]);
 // Missing endpoint binding must not produce a usable connection fingerprint.
 const missing=structuredClone(ri);missing.nodes.shift();await assert.rejects(()=>terminalElectricalConnectionSHA256(project,missing,'a'),/missing live electrical connection context/);
 assert.equal(original.openingInput.project.bim.elements.find(e=>e.id==='panel').geometry.height,1);
 console.log('adjacent endpoint revalidated',JSON.stringify({calculated:current.coverage.calculatedRooms,powerBalanceW:balance,files:next.files.length,blockedFiles:blocked.files.length,oldDeliveryRejected:true}));
});

for(const variant of [{purpose:'Synthetic gallery',roomWidth:8,occupants:6},{purpose:'Synthetic workshop',roomWidth:10,occupants:4}]){
 test('terminal connection rejects foreign project witnesses: '+variant.purpose,async()=>{
  const original=await terminalElectricalFixture(variant),initial=await buildRoomTerminalElectricalDuty(original),archive=await buildRoomTerminalElectricalDelivery(original);
  assert.ok(initial.radial);const x=structuredClone(original),ri=x.radialInput.routeInput;
  const rebind=async project=>{const expectedProjectSHA256=await hashJSON(project);Object.assign(x.openingInput,{project,expectedProjectSHA256});Object.assign(ri,{project,expectedProjectSHA256});const opening=await buildRoomOpeningDelivery(x.openingInput);for(const [i,b] of x.bindings.entries())b.roomDependencySHA256=opening.rooms[i].dependencySHA256;};
  // A same-project revision with unchanged incident geometry must not invalidate local witnesses.
  const revision=normalizeBuildingProject({...x.openingInput.project,revision:x.openingInput.project.revision+1});await rebind(revision);
  assert.deepEqual(await Promise.all(x.bindings.map(b=>terminalElectricalConnectionSHA256(revision,ri,b.nodeId))),x.bindings.map(b=>b.electricalConnectionSHA256));
  assert.ok((await buildRoomTerminalElectricalDuty(x)).radial);
  // Copy the exact object IDs and geometry into another BIM project, and explicitly refresh only room evidence.
  const foreign=normalizeBuildingProject({...revision,id:'foreign-connection-project'});await rebind(foreign);
  const hashes=await Promise.all(x.bindings.map(b=>terminalElectricalConnectionSHA256(foreign,ri,b.nodeId))),stale=await buildRoomTerminalElectricalDuty(x);
  console.log('foreign-project connection',JSON.stringify({purpose:variant.purpose,roomWidthM:variant.roomWidth,occupants:variant.occupants,calculated:stale.coverage.calculatedRooms,oldHashesRetained:hashes.filter((h,i)=>h===x.bindings[i].electricalConnectionSHA256).length,issues:stale.rows.map(r=>r.issue)}));
  assert.ok(hashes.every((h,i)=>h!==x.bindings[i].electricalConnectionSHA256));assert.equal(stale.coverage.calculatedRooms,0);assert.equal(stale.radial,null);
  const blocked=await buildRoomTerminalElectricalDelivery(x);assert.equal(blocked.manifest.status,'blocked-network');assert.ok(!blocked.files.some(f=>f.name.endsWith('.dxf')));
  // Synthetic explicit reconfirmation of electrical evidence; never auto-issue on project copy.
  for(const [i,b] of x.bindings.entries())b.electricalConnectionSHA256=hashes[i];
  const next=await buildRoomTerminalElectricalDelivery(x),current=await buildRoomTerminalElectricalDuty(x);assert.ok(current.radial);assert.equal(current.coverage.calculatedRooms,2);
  const balance=current.radial.results.sourceRow.realPowerW-12000-current.radial.results.sourceRow.realLossW;assert.ok(Math.abs(balance)<1e-7);assert.equal(next.manifest.engineeringApproved,false);
  await verifyRoomTerminalElectricalDelivery(x,next);await assert.rejects(()=>verifyRoomTerminalElectricalDelivery(x,archive),/stale or altered/);
  console.log('foreign-project revalidated',JSON.stringify({purpose:variant.purpose,calculated:current.coverage.calculatedRooms,powerBalanceW:balance,blockedFiles:blocked.files.length,candidateFiles:next.files.length,oldArchiveRejected:true}));
 });
}


import {reconcileRoomPointPQ,assessRoomPointOperatingEnvelope} from '../../dist/core/electrical/room-terminal-electrical-duty.js';
for(const [label,current] of [['residential-scale',.5],['office-scale',1.2]])test('terminal point PQ independent numeric '+label,()=>{
 const apparentVA=Math.sqrt(3)*400*current,activeW=.8*apparentVA,reactivePowerVar=.6*apparentVA;
 const point={status:'candidate-terminal-electrical-point',phase:'balanced-three-phase',apparentVA,activeW,source:S};
 const binding={realPowerW:activeW,reactivePowerVar,pointPQBasis:'balanced-sinusoidal-constant-pq',pointPQSource:S};
 const r=reconcileRoomPointPQ(point,binding);assert.ok(Math.abs(Math.sqrt(activeW**2+reactivePowerVar**2)-r.apparentVA)<1e-10);
 assert.equal(r.declaredReactiveVar,reactivePowerVar);
 for(const [p,b] of [[{...point,status:'blocked'},binding],[{...point,phase:'single-phase'},binding],[point,{...binding,pointPQBasis:null}],[point,{...binding,pointPQSource:''}],[point,{...binding,realPowerW:activeW+1}],[point,{...binding,reactivePowerVar:reactivePowerVar+1}],[point,{...binding,reactivePowerVar:-reactivePowerVar}],[undefined,binding],[point,{...binding,reactivePowerVar:null}]])assert.throws(()=>reconcileRoomPointPQ(p,b),RangeError);
 assert.equal(reconcileRoomPointPQ(undefined,{realPowerW:1,reactivePowerVar:0}),null);
});
for(const [variant,current] of [[{purpose:'Synthetic residence',roomWidth:6,occupants:2},.5],[{purpose:'Synthetic office',roomWidth:8,occupants:4},1.2]])test('terminal point PQ authored window and radial ledger '+variant.purpose,async()=>{
 const x=await terminalElectricalFixture(variant),record=x.openingInput.rooms[0].thermalTerminal,b=x.bindings[0],node=x.radialInput.normalInput.nodes[0];
 record.sensibleCapacityW=5000;record.moistureCapacityKgS=.001;
 const oldProject=structuredClone(x.openingInput.project);
 const refresh=async amperes=>{
  const opening=await buildRoomOpeningDelivery(x.openingInput),r=opening.rooms[0],t=r.thermalTerminal;
  assert.equal(t.status,'candidate-room-duty');
  record.electricalPoint={confirmed:true,source:S,scope:'vrf-indoor-terminal-only',projectId:x.openingInput.project.id,spaceId:r.spaceId,objectId:t.placement.objectId,systemId:t.placement.systemId,conditionId:record.conditionId,period:record.period,indoorC:record.indoorC,outdoorC:record.outdoorC,relativeHumidity:record.relativeHumidity,loadScope:t.loadScope,sensibleDemandW:t.sensibleDemandW,moistureDemandKgS:t.moistureDemandKgS,sensibleCapacityW:t.sensibleCapacityW,moistureCapacityKgS:t.moistureCapacityKgS,equipmentSource:t.source,phase:'balanced-three-phase',voltageV:400,currentA:amperes,powerFactor:.8};
  const SVA=Math.sqrt(3)*400*amperes;
  Object.assign(b,{roomDependencySHA256:(await buildRoomOpeningDelivery(x.openingInput)).rooms[0].dependencySHA256,realPowerW:.8*SVA,reactivePowerVar:.6*SVA,pointPQBasis:'balanced-sinusoidal-constant-pq',pointPQSource:S});
  Object.assign(node,{realPowerW:b.realPowerW,reactivePowerVar:b.reactivePowerVar});
 };
 await refresh(current);
 const missingEnvelope=await buildRoomTerminalElectricalDuty(x);assert.ok(missingEnvelope.radial);assert.equal(missingEnvelope.rows[0].operatingEnvelopeCheck.status,'blocked');assert.equal((await buildRoomTerminalElectricalDelivery(x)).manifest.allDeclaredChecksPassed,false);
 const roomForEnvelope=(await buildRoomOpeningDelivery(x.openingInput)).rooms[0];
 b.operatingEnvelope={confirmed:true,source:S,minimumLineVoltageV:380,maximumLineVoltageV:420,maximumContinuousOperatingCurrentA:current+.5,equipmentContext:{projectId:x.openingInput.project.id,spaceId:roomForEnvelope.spaceId,objectId:roomForEnvelope.thermalTerminal.placement.objectId,systemId:roomForEnvelope.thermalTerminal.placement.systemId,equipmentSource:roomForEnvelope.thermalTerminal.source}};
 const a=await buildRoomTerminalElectricalDuty(x);assert.ok(a.radial);assert.equal(a.rows[0].operatingEnvelopeCheck.status,'pass');assert.equal(a.rows[0].pointReconciliation.activeW,b.realPowerW);assert.ok(a.terminalCSV.includes('pointPQ_apparentVA'));
 const originalRow=structuredClone(a.rows[1]);const source=a.radial.results.sourceRow;
 assert.ok(Math.abs(source.realPowerW-b.realPowerW-x.bindings[1].realPowerW-source.realLossW)<1e-7);
 const p=normalizeBuildingProject(applyAuthoringCommands(x.openingInput.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:2.2}}])),digest=await hashJSON(p);
 Object.assign(x.openingInput,{project:p,expectedProjectSHA256:digest});Object.assign(x.radialInput.routeInput,{project:p,expectedProjectSHA256:digest});
 // Refresh outer room digest only: stale embedded electrical operating point must still block.
 b.roomDependencySHA256=(await buildRoomOpeningDelivery(x.openingInput)).rooms[0].dependencySHA256;
 const stale=await buildRoomTerminalElectricalDuty(x);assert.equal(stale.radial,null);assert.match(stale.rows[0].issue,/point is blocked or stale/);assert.deepEqual(stale.rows[1],originalRow);
 await refresh(current+.1);const revised=await buildRoomTerminalElectricalDuty(x);assert.ok(revised.radial);assert.ok(revised.rows[0].realPowerW>a.rows[0].realPowerW);assert.deepEqual(revised.rows[1],originalRow);
 const op=revised.rows[0].operatingEnvelopeCheck;assert.equal(op.status,'pass');assert.ok(Math.abs(op.terminalOperatingCurrentA-400*(current+.1)/op.nodeVoltageV)<1e-12);
 const previousEnvelope=structuredClone(b.operatingEnvelope);
 b.operatingEnvelope.equipmentContext.equipmentSource='unrelated-equipment-source';
 const foreignEnvelope=await buildRoomTerminalElectricalDuty(x);assert.ok(foreignEnvelope.radial);assert.equal(foreignEnvelope.rows[0].operatingEnvelopeCheck.issue,'missing-or-stale-equipment-envelope-context');assert.deepEqual(foreignEnvelope.rows[1],originalRow);assert.equal((await buildRoomTerminalElectricalDelivery(x)).manifest.allDeclaredChecksPassed,false);
 b.operatingEnvelope=structuredClone(previousEnvelope);b.operatingEnvelope.maximumContinuousOperatingCurrentA=current+.1;
 const exceeded=await buildRoomTerminalElectricalDuty(x);assert.ok(exceeded.radial);assert.equal(exceeded.rows[0].operatingEnvelopeCheck.status,'fail');assert.deepEqual(exceeded.rows[1],originalRow);assert.equal((await buildRoomTerminalElectricalDelivery(x)).manifest.allDeclaredChecksPassed,false);b.operatingEnvelope=previousEnvelope;
 const nextSource=revised.radial.results.sourceRow;assert.ok(Math.abs(nextSource.realPowerW-b.realPowerW-x.bindings[1].realPowerW-nextSource.realLossW)<1e-7);
 await assert.rejects(()=>verifyRoomTerminalElectricalDuty(x,a),/stale/);assert.equal(oldProject.bim.authoring.openings.find(o=>o.id==='L01-G').width,2);
 b.reactivePowerVar+=1;node.reactivePowerVar+=1;const mismatched=await buildRoomTerminalElectricalDuty(x);assert.equal(mismatched.radial,null);assert.match(mismatched.rows[0].issue,/inconsistent/);assert.deepEqual(mismatched.rows[1],originalRow);
 console.log('point PQ window',JSON.stringify({purpose:variant.purpose,before:a.rows[0],after:revised.rows[0],source:nextSource}));
});

for(const [label,iref,vnode] of [['residential-scale',.6,399.631],['office-scale',1.3,399.610]])test('terminal operating envelope independent '+label,()=>{
 const p={status:'candidate-terminal-electrical-point',phase:'balanced-three-phase',voltageV:400,currentA:iref,apparentVA:Math.sqrt(3)*400*iref};
 const ctx={projectId:label,spaceId:'room',objectId:'terminal',systemId:'hvac',equipmentSource:S};
 const env={confirmed:true,source:S,minimumLineVoltageV:380,maximumLineVoltageV:420,maximumContinuousOperatingCurrentA:iref*1.1,equipmentContext:{...ctx}};
 const a=assessRoomPointOperatingEnvelope(p,env,vnode,ctx),independent=400*iref/vnode;assert.equal(a.status,'pass');assert.ok(Math.abs(a.terminalOperatingCurrentA-independent)<1e-12);
 for(const [point,e,v,expected] of [[p,undefined,vnode,'blocked'],[p,{...env,confirmed:false},vnode,'blocked'],[p,{...env,source:''},vnode,'blocked'],[p,{...env,maximumLineVoltageV:380},vnode,'blocked'],[p,{...env,maximumContinuousOperatingCurrentA:0},vnode,'blocked'],[p,env,null,'blocked'],[{...p,phase:'single-phase'},env,vnode,'blocked'],[{...p,apparentVA:0},env,vnode,'blocked'],[p,{...env,minimumLineVoltageV:399.9},vnode,'fail'],[p,{...env,maximumContinuousOperatingCurrentA:iref},vnode,'fail'],[p,env,380,'requires-review'],[p,{...env,maximumContinuousOperatingCurrentA:independent},vnode,'requires-review']])assert.equal(assessRoomPointOperatingEnvelope(point,e,v,ctx).status,expected);
 for(const key of Object.keys(ctx))assert.equal(assessRoomPointOperatingEnvelope(p,{...env,equipmentContext:{...ctx,[key]:'foreign'}},vnode,ctx).issue,'missing-or-stale-equipment-envelope-context');
 assert.equal(assessRoomPointOperatingEnvelope(p,{...env,equipmentContext:undefined},vnode,ctx).issue,'missing-or-stale-equipment-envelope-context');
 assert.equal(assessRoomPointOperatingEnvelope(p,env,vnode,undefined).issue,'missing-or-stale-equipment-envelope-context');
});

import {summarizeTerminalServiceCoverage} from '../../dist/core/electrical/room-terminal-electrical-duty.js';
for(const [name,n] of [['residential-scale',3],['office-scale',12]])test('terminal service coverage independent '+name,()=>{
 const rows=Array.from({length:n},(_,i)=>({spaceId:`R${i}`,thermalStatus:'candidate-room-duty',status:'candidate-declared-duty'}));
 const good=summarizeTerminalServiceCoverage(rows,[],[]);assert.equal(good.activeRooms,n);assert.equal(good.candidateTerminalRooms,n);assert.equal(good.allActiveRoomsHaveCandidateTerminalDuty,true);assert.equal(good.wholeBuildingMEPVerified,false);
 const failed=structuredClone(rows);failed[0].thermalStatus='incomplete';const bad=summarizeTerminalServiceCoverage(failed,[],[]);assert.equal(bad.candidateTerminalRooms,n-1);assert.deepEqual(bad.incompleteTerminalSpaceIds,['R0']);assert.equal(bad.allSelectedTerminalDutiesCandidate,false);assert.deepEqual(failed.slice(1),rows.slice(1));
 const partial=summarizeTerminalServiceCoverage(rows.slice(0,-1),[`R${n-1}`],['UNASSESSED']);assert.equal(partial.activeRooms,n+1);assert.equal(partial.allSelectedTerminalDutiesCandidate,true);assert.equal(partial.allActiveRoomsHaveCandidateTerminalDuty,false);assert.deepEqual(partial.selectedWithoutTerminalSpaceIds,['UNASSESSED']);
 failed[0]={...rows[0],operatingEnvelopeCheck:{status:'requires-review'}};assert.equal(summarizeTerminalServiceCoverage(failed,[],[]).allSelectedTerminalDutiesCandidate,false);failed[0]={...rows[0],status:'blocked'};assert.equal(summarizeTerminalServiceCoverage(failed,[],[]).allSelectedTerminalDutiesCandidate,false);assert.equal(summarizeTerminalServiceCoverage([],[],[]).allActiveRoomsHaveCandidateTerminalDuty,false);
});
for(const variant of [{purpose:'Synthetic residence',roomWidth:6,occupants:2},{purpose:'Synthetic office',roomWidth:8,occupants:4}])test('terminal service coverage capacity and omission '+variant.purpose,async()=>{
 const x=await terminalElectricalFixture(variant);
 for(const d of x.radialInput.routeInput.thermalInput.conductors)for(const role of ['phase','pe'])d[role].sectionMilliMM2=35000;
 for(const d of x.radialInput.ratings.branches)d.phaseSectionMM2=35;
 const good=await buildRoomTerminalElectricalDelivery(x),before=await buildRoomTerminalElectricalDuty(x);
 assert.equal(good.manifest.roomServiceCoverage.allActiveRoomsHaveCandidateTerminalDuty,true);
 const coverageFile=good.files.find(f=>f.name.endsWith('/room-service-coverage.csv'));
 assert.ok(coverageFile);assert.ok(coverageFile.content.includes(good.manifest.association.projectSHA256));
 assert.ok(good.manifest.files.some(f=>f.name===coverageFile.name&&f.sha256));
 assert.equal(good.manifest.allDeclaredChecksPassed,true);
 x.openingInput.rooms[0].thermalTerminal.sensibleCapacityW=100;
 const opening=await buildRoomOpeningDelivery(x.openingInput);
 assert.equal(opening.rooms[0].thermalTerminal.status,'incomplete');
 x.bindings[0].roomDependencySHA256=opening.rooms[0].dependencySHA256;
 const short=await buildRoomTerminalElectricalDuty(x),archive=await buildRoomTerminalElectricalDelivery(x);
 assert.ok(short.radial);assert.equal(short.radial.results.allDeclaredChecksPassed,true);
 assert.equal(archive.manifest.allDeclaredChecksPassed,false);
 assert.deepEqual(short.roomServiceCoverage.incompleteTerminalSpaceIds,[opening.rooms[0].spaceId]);
 assert.deepEqual(short.rows[1],before.rows[1]);
 await assert.rejects(()=>verifyRoomTerminalElectricalDelivery(x,good),/stale or altered/);
 x.openingInput.rooms.shift();const removed=x.bindings.shift();
 Object.assign(x.backgroundLoads.find(b=>b.nodeId===removed.nodeId),{realPowerW:removed.realPowerW,reactivePowerVar:removed.reactivePowerVar});
 const partial=await buildRoomTerminalElectricalDuty(x);
 assert.ok(partial.radial);assert.equal(partial.roomServiceCoverage.activeRooms,2);
 assert.deepEqual(partial.roomServiceCoverage.unselectedSpaceIds,[removed.spaceId]);
 assert.equal(partial.roomServiceCoverage.allActiveRoomsHaveCandidateTerminalDuty,false);
 assert.equal(partial.roomServiceCoverage.wholeBuildingMEPVerified,false);
 const partialArchive=await buildRoomTerminalElectricalDelivery(x);
 const partialCSV=partialArchive.files.find(f=>f.name.endsWith('/room-service-coverage.csv'));
 assert.ok(partialCSV.content.includes(removed.spaceId));assert.ok(partialCSV.content.includes('unselected'));
 assert.equal(partialArchive.manifest.roomServiceCoverage.coverageRows.length,2);
});

for(const [purpose,n] of [['residential',3],['office',12]])test('terminal service coverage ledger partition '+purpose,()=>{
 const rows=Array.from({length:n},(_,i)=>({spaceId:'R'+i,thermalStatus:'candidate-room-duty',status:'candidate-declared-duty'}));
 const result=summarizeTerminalServiceCoverage(rows.slice(0,n-2),['R'+(n-2)],['R'+(n-1)],n);
 assert.equal(result.coverageRows.length,n);
 assert.equal(result.coverageRows.filter(r=>r.scopeStatus==='candidate-terminal-duty').length,n-2);
 assert.deepEqual(result.coverageRows.slice(-2).map(r=>r.scopeStatus),['unselected','terminal-applicability-unconfirmed']);
 assert.equal(result.coverageRows.at(-1).electricalStatus,null);
 assert.throws(()=>summarizeTerminalServiceCoverage(rows,['R0'],[],n+1),/duplicate/);
 assert.throws(()=>summarizeTerminalServiceCoverage(rows,[],[],n+1),/inventory mismatch/);
 assert.throws(()=>summarizeTerminalServiceCoverage(rows,[],[''],n+1),/identity/);
 const changed=structuredClone(rows);changed[0].thermalStatus='incomplete';
 const before=summarizeTerminalServiceCoverage(rows,[],[],n),after=summarizeTerminalServiceCoverage(changed,[],[],n);
 assert.equal(after.coverageRows[0].scopeStatus,'incomplete-terminal-duty');
 assert.deepEqual(before.coverageRows.slice(1),after.coverageRows.slice(1));
});

for(const [variant,updatedP,updatedQ] of [[{purpose:'Synthetic residence',roomWidth:6,occupants:2},5600,300],[{purpose:'Synthetic office',roomWidth:9,occupants:5},6400,700]])test('opt-in current terminal load ledger recompute '+variant.purpose,async()=>{
 const x=await terminalElectricalFixture(variant),before=await buildRoomTerminalElectricalDuty(x),oldArchive=await buildRoomTerminalElectricalDelivery(x);
 const original=structuredClone(x),project=normalizeBuildingProject(applyAuthoringCommands(x.openingInput.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:2.2}}])),digest=await hashJSON(project);
 Object.assign(x.openingInput,{project,expectedProjectSHA256:digest});Object.assign(x.radialInput.routeInput,{project,expectedProjectSHA256:digest});
 const stale=await buildRoomTerminalElectricalDuty({...x,recomputeMappedNormalLoads:true});assert.equal(stale.radial,null);assert.equal(stale.rows[0].status,'blocked');
 const o=await buildRoomOpeningDelivery(x.openingInput);Object.assign(x.bindings[0],{roomDependencySHA256:o.rooms[0].dependencySHA256,realPowerW:updatedP,reactivePowerVar:updatedQ});
 assert.equal((await buildRoomTerminalElectricalDuty(x)).ledger[0].status,'load-mismatch');
 x.recomputeMappedNormalLoads=true;const inputCopy=structuredClone(x),r=await buildRoomTerminalElectricalDuty(x),archive=await buildRoomTerminalElectricalDelivery(x);
 assert.ok(r.radial);assert.equal(r.ledger[0].status,'recomputed');assert.deepEqual(r.normalLoadReplay.recomputedNodeIds,['a']);assert.deepEqual(r.rows[1],before.rows[1]);assert.deepEqual(x,inputCopy);
 const rr=r.radial.results;assert.equal(rr.loadRows[0].realPowerW,updatedP);assert.equal(rr.loadRows[0].reactivePowerVar,updatedQ);assert.equal(rr.loadRows[1].realPowerW,7000);
 const sol=rr.normal.solution,pResidual=sol.sendingRealPowerW-updatedP-7000-sol.realLossW,qResidual=sol.sendingReactivePowerVar-updatedQ-sol.reactiveAbsorptionVar;
 assert.ok(Math.abs(pResidual)<1e-7);assert.ok(Math.abs(qResidual)<1e-7);assert.equal(r.normalLoadReplay.resolvedInputSHA256,rr.association.inputSHA256);
 assert.deepEqual(archive.manifest.normalLoadReplay,r.normalLoadReplay);assert.deepEqual(archive.manifest.unmatchedNodeIds,[]);assert.equal(archive.manifest.engineeringApproved,false);
 await verifyRoomTerminalElectricalDelivery(x,archive);await assert.rejects(()=>verifyRoomTerminalElectricalDelivery(x,oldArchive),/stale or altered/);
 const changed=structuredClone(archive);changed.manifest.normalLoadReplay.resolvedInputSHA256='0'.repeat(64);await assert.rejects(()=>verifyRoomTerminalElectricalDelivery(x,changed),/altered/);
 const missing=structuredClone(x);missing.backgroundLoads[0].realPowerW=null;const m=await buildRoomTerminalElectricalDuty(missing);assert.equal(m.radial,null);assert.equal(m.ledger[0].status,'blocked');assert.deepEqual(m.rows[1],before.rows[1]);
 assert.equal(original.openingInput.project.bim.authoring.openings.find(o=>o.id==='L01-G').width,2);
 console.log('mapped load recompute',JSON.stringify({purpose:variant.purpose,beforeW:before.rows[0].realPowerW,afterW:updatedP,afterVar:updatedQ,unchangedW:rr.loadRows[1].realPowerW,pResidual,qResidual,sourceW:sol.sendingRealPowerW,sourceVar:sol.sendingReactivePowerVar,files:archive.files.length,recomputed:r.normalLoadReplay.recomputedNodeIds}));
});

test('candidate model identity is required even when catalogue source is shared',()=>{
 const ctx={projectId:'synthetic',spaceId:'room',objectId:'terminal',systemId:'hvac',equipmentSource:S,candidateId:'larger'};
 const p={status:'candidate-terminal-electrical-point',phase:'balanced-three-phase',candidateId:'larger',voltageV:400,currentA:1,apparentVA:Math.sqrt(3)*400};
 const env={confirmed:true,source:S,minimumLineVoltageV:380,maximumLineVoltageV:420,maximumContinuousOperatingCurrentA:2,equipmentContext:ctx};
 const old={...ctx,candidateId:'smaller'},legacy={...ctx};delete legacy.candidateId;
 assert.equal(assessRoomPointOperatingEnvelope(p,{...env,equipmentContext:old},399,ctx).issue,'missing-or-stale-equipment-envelope-context');
 assert.equal(assessRoomPointOperatingEnvelope(p,{...env,equipmentContext:legacy},399,ctx).issue,'missing-or-stale-equipment-envelope-context');
 assert.equal(assessRoomPointOperatingEnvelope(p,{...env,equipmentContext:legacy},399,legacy).issue,'missing-or-stale-equipment-envelope-context');
 assert.equal(assessRoomPointOperatingEnvelope({...p,candidateId:'smaller'},env,399,ctx).issue,'missing-or-stale-equipment-envelope-context');
 const a=assessRoomPointOperatingEnvelope(p,env,399,ctx);assert.equal(a.status,'pass');assert.equal(a.equipmentContext.candidateId,'larger');assert.ok(Math.abs(a.terminalOperatingCurrentA-400/399)<1e-12);
});
