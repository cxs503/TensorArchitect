import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildRoomConditionBatch as solve,verifyRoomConditionBatch as verify} from '../../dist/core/hvac/room-condition-batch.js';
const S='Public synthetic assumptions only';
async function fixture(){
 const project=normalizeBuildingProject(createBuildingProject({floorCount:4}));
 const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
 const rooms=project.spaces.map((r,i)=>({spaceId:r.id,terminalId:'synthetic-'+i,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'outside',conductanceWK:40+i,temperatureC:34,source:S},{id:'adjacent',conductanceWK:10,temperatureC:24,source:S}],internalSensibleW:400,moistureKgS:.0003,loadSource:S,minimumSupplyM3S:.04,minimumSupplySource:S,mappingSource:S}));
 return {project,expectedProjectSHA256:await hashJSON(project),conditions:[{conditionId:'base',conditionSource:S,supply,rooms},{conditionId:'peak',conditionSource:S,supply,rooms:rooms.map(r=>({...structuredClone(r),internalSensibleW:800}))}]};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const w=(t,rh)=>{const pv=rh*610.94*Math.exp(17.625*t/(243.04+t));return .621945*pv/(101325-pv);};
test('four floors, two conditions: independent load, dry-air demand, and coverage',async()=>{
 const x=await fixture(),y=await solve(x);assert.equal(y.conditions[0].levels.length,4);
 const ws=w(14,.65),wr=w(26,.55),v=287.055*(14+273.15)/(101325-.65*610.94*Math.exp(17.625*14/(243.04+14)));
 for(const [j,c] of y.conditions.entries()){
  let total=0;for(const [i,r] of c.roomRows.entries()){const sensible=(40+i)*8-20+400*(j+1),q=Math.max(.04,sensible*v/((1006+1860*ws)*12),.0003*v/(wr-ws));near(r.sensibleW,sensible);near(r.requiredFlowM3S,q);total+=q;}
  near(c.coverage.totalRequiredFlowM3S,total);assert.equal(c.coverage.expectedRooms,c.coverage.handoffReady);assert.equal(c.completeRoomServiceFields.rooms.length,x.project.spaces.length);
  console.log(JSON.stringify({condition:c.conditionId,coverage:c.coverage,levels:c.levels.length}));
 }
 assert.equal(y.engineeringApproved,false);await verify(x,y);
});
test('missing room, missing load, and missing mapping isolate failures without filling zeros',async()=>{
 const x=await fixture(),c=x.conditions[0],missing=c.rooms.pop().spaceId,load=c.rooms[0].spaceId,mapped=c.rooms[1].spaceId;delete c.rooms[0].boundaries;c.rooms[1].terminalId=null;
 const y=await solve(x),a=y.conditions[0],b=y.conditions[1];assert.equal(a.coverage.loadCalculated,x.project.spaces.length-2);assert.equal(a.coverage.airflowCalculated,x.project.spaces.length-2);assert.equal(a.coverage.handoffReady,x.project.spaces.length-3);assert.equal(a.coverage.totalRequiredFlowM3S,null);assert.equal(a.completeRoomServiceFields,null);assert.ok(a.roomRows.find(r=>r.spaceId===missing).issues.includes('missing:temperatureC'));assert.ok(a.roomRows.find(r=>r.spaceId===load).issues.includes('missing:boundaries'));assert.notEqual(a.roomRows.find(r=>r.spaceId===mapped).sensibleW,null);assert.equal(b.coverage.handoffReady,x.project.spaces.length);console.log(JSON.stringify({partial:a.coverage}));
});
test('invalid room values, heating case, duplicate and foreign room or terminal are rejected or isolated',async()=>{
 const x=await fixture();x.conditions[0].rooms[0].relativeHumidity=1.5;x.conditions[0].rooms[1].boundaries[0].temperatureC=-20;const a=(await solve(x)).conditions[0];assert.ok(a.roomRows[0].issues.includes('invalid:relativeHumidity'));assert.ok(a.roomRows[1].issues.includes('unsupported:cooling-drying-boundary'));assert.equal(a.roomRows[1].requiredFlowM3S,null);
 for(const m of [c=>c.rooms.push(c.rooms[0]),c=>c.rooms[0].spaceId='foreign',c=>c.rooms[0].terminalId=c.rooms[1].terminalId]){const y=await fixture();m(y.conditions[0]);await assert.rejects(()=>solve(y));}
});
test('load change, forged receipt and model revision invalidate old result',async()=>{
 const x=await fixture(),y=await solve(x);x.conditions[0].rooms[0].internalSensibleW+=100;await assert.rejects(()=>verify(x,y),/stale/);const z=await solve(x);near(z.conditions[0].roomRows[0].sensibleW-y.conditions[0].roomRows[0].sensibleW,100);const forged=structuredClone(z);forged.conditions[0].coverage.totalRequiredFlowM3S=0;await assert.rejects(()=>verify(x,forged),/altered/);x.project.name+=' changed';await assert.rejects(()=>solve(x),/stale project/);
});
import {buildRoomConditionSchedules as schedules} from '../../dist/core/hvac/room-condition-batch.js';
test('missing or invalid common supply preserves loads and independent conditions',async()=>{
 for(const mutate of [c=>delete c.supply,c=>c.supply={...c.supply,relativeHumidity:2},c=>delete c.supply.sources.pressurePa]){
  const x=await fixture();x.conditions[0].supply=structuredClone(x.conditions[0].supply);mutate(x.conditions[0]);const y=await solve(x),a=y.conditions[0],b=y.conditions[1];
  assert.equal(a.supply,null);assert.ok(a.conditionIssues.length);assert.equal(a.coverage.loadCalculated,44);near(a.coverage.knownSensibleSubtotalW,38368);assert.equal(a.coverage.airflowCalculated,0);assert.equal(a.coverage.knownFlowSubtotalM3S,null);assert.equal(a.coverage.totalRequiredFlowM3S,null);assert.equal(a.completeRoomServiceFields,null);assert.ok(a.roomRows.every(r=>r.requiredFlowM3S===null&&r.issues.includes(a.conditionIssues[0])));assert.equal(b.coverage.handoffReady,44);near(b.coverage.knownSensibleSubtotalW,55968);await verify(x,y);
 }
});
test('editable room and floor schedules keep unknown values blank and invalidate on revision',async()=>{
 const x=await fixture();delete x.conditions[0].supply;const y=await solve(x),s=await schedules(x,y);
 const parse=csv=>csv.trimStart().trimEnd().split('\r\n').map(line=>line.slice(1,-1).split('","'));
 const r=parse(s.roomCSV),l=parse(s.levelCSV);assert.equal(r.length,89);assert.equal(l.length,11);assert.equal(r[1][9],'');assert.equal(r[1][10],'false');assert.ok(r[1][11].includes('missing:supply'));assert.equal(l[5][10],'');assert.equal(l[5][11],'');assert.ok(l[5][13].includes('missing:supply'));assert.ok(r.slice(1).every(row=>row[0]===s.association.projectSHA256&&row[1]===s.association.inputSHA256));assert.equal(s.readyForConstruction,false);
 x.conditions[1].rooms[0].internalSensibleW+=100;await assert.rejects(()=>schedules(x,y),/stale/);const revised=await schedules(x,await solve(x));assert.notEqual(revised.association.inputSHA256,s.association.inputSHA256);const rr=parse(revised.roomCSV);near(Number(rr[45][7])-Number(r[45][7]),100);
 if(process.env.ROOM_CONDITION_SCHEDULE_OUTPUT_DIR){const {writeFile}=await import('node:fs/promises'),{join}=await import('node:path');await writeFile(join(process.env.ROOM_CONDITION_SCHEDULE_OUTPUT_DIR,'rooms.csv'),s.roomCSV);await writeFile(join(process.env.ROOM_CONDITION_SCHEDULE_OUTPUT_DIR,'levels.csv'),s.levelCSV);}
 console.log(JSON.stringify({roomRows:r.length-1,levelAndBuildingRows:l.length-1,blockedSupplyLoads:y.conditions[0].coverage.loadCalculated,blockedSupplyAirflow:y.conditions[0].coverage.airflowCalculated,independentPeakReady:y.conditions[1].coverage.handoffReady}));
});

test('room batch and receipt are frozen before asynchronous digest: caller edits cannot relabel results',async()=>{
 const x=await fixture(),original=structuredClone(x),expected=await solve(original),pending=solve(x);
 x.conditions[0].rooms[0].internalSensibleW+=500;
 x.conditions[1].rooms.pop();
 x.project.name+=' changed during calculation';
 const actual=await pending;assert.deepEqual(actual,expected);
 assert.equal(actual.association.inputSHA256,await hashJSON(original));
 await assert.rejects(verify(x,actual),/stale/);
 const receipt=structuredClone(expected),checking=verify(original,receipt);
 receipt.conditions[0].roomRows[0].sensibleW+=500;assert.deepEqual(await checking,expected);
 const forged=structuredClone(receipt),rejecting=verify(original,forged);
 forged.conditions[0].roomRows[0].sensibleW=expected.conditions[0].roomRows[0].sensibleW;
 await assert.rejects(rejecting,/stale or altered/);
});

import {emptyBimData} from '../../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {buildRoomOpeningDelivery as openingDelivery,verifyRoomOpeningDelivery as verifyOpening} from '../../dist/core/hvac/room-opening-delivery.js';

async function openingFixture(floorCount=2,width=8,depth=5){
 const p=createBuildingProject({floorCount});
 Object.assign(p,{id:'SYNTHETIC-GALLERY',schemaVersion:2,spaces:[],walls:[],openings:[],program:[],bim:emptyBimData()});
 p.site.northDegrees=20;
 p.bim.systems=[{id:'SYS',name:'Public test air',discipline:'mechanical'}];
 const a=p.bim.authoring=emptyAuthoringData(),rooms=[],basis={source:S,confirmed:true};
 const xy=[[1,1],[1+width,1],[1+width,1+depth],[1,1+depth]];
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
   use:{...basis,purpose:'Synthetic gallery',occupants:6,sensibleWPerPerson:75,otherSensibleW:150,moistureKgSPerPerson:.00001,otherMoistureKgS:.00002},
   terminal:{...basis,objectId:terminalId,maximumFlowM3S:.13}});
 }
 const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
 const project=normalizeBuildingProject(p);
 return {project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-fixture-1',
  condition:{...basis,conditionId:'summer',period:'12:00-13:00 local',outdoorC:35,supply},rooms};
}
test('authored opening drives two-level steady demand, actual terminal plan, service diagram and schedule',async()=>{
 const x=await openingFixture(),y=await openingDelivery(x),r=y.rooms[0];
 const ws=w(14,.65),v=287.055*(14+273.15)/(101325-.65*610.94*Math.exp(17.625*14/(243.04+14)));
 const sensible=((26*3-3-2)*.5+3*2+2*1.5)*10+3*.4*350+6*75+150;
 const q=Math.max(.03,sensible*v/((1006+1860*ws)*11),.00008*v/(w(25,.55)-ws));
 near(r.areaM2,7.8*4.8);near(r.sensibleW,sensible);near(r.requiredFlowM3S,q);near(r.moistureKgS,.00008);
 near(r.minimumOutdoorM3S,.024+7.8*4.8*.0002);near(r.windows[0].offsetM,4);near(r.windows[0].azimuthDeg,160);
 near(r.terminal.topElevationM,2.65);near(y.rooms[1].terminal.bottomElevationM,6);
 assert.equal(y.batchReceipt.conditions[0].coverage.handoffReady,2);
 await verify({project:x.project,...y.batchFields},y.batchReceipt);
 for(const [i,sheet] of y.sheets.entries()){
  const rr=y.rooms[i];
  assert.equal(rr.status,'candidate');
  for(const s of [sheet.planSVG,sheet.systemSVG,y.equipmentCSV,y.calculationJSON]){
   assert.ok(s.includes(rr.terminal.objectId)&&s.includes(y.association.inputSHA256));
  }
  assert.ok(sheet.planSVG.includes(rr.windows[0].openingId));
  assert.ok(sheet.systemSVG.includes(rr.terminal.systemId));
 }
 assert.deepEqual(JSON.parse(y.calculationJSON).rooms,y.rooms);
 const csv=y.equipmentCSV.trim().split('\r\n')[1].slice(1,-1).split('","');
 near(Number(csv[11]),sensible);near(Number(csv[10]),q);
 assert.equal(y.engineeringApproved,false);assert.equal(y.readyForConstruction,false);await verifyOpening(x,y);
 console.log('synthetic exterior condition',JSON.stringify({sensibleW:r.sensibleW,expectedW:sensible,flowM3S:r.requiredFlowM3S,expectedM3S:q,outdoorM3S:r.minimumOutdoorM3S}));
 if(process.env.ROOM_OPENING_OUTPUT_DIR){
  const {writeFile}=await import('node:fs/promises'),{join}=await import('node:path');
  for(const [name,data] of Object.entries({'input.json':JSON.stringify(x),'equipment.csv':y.equipmentCSV,'calculation.json':y.calculationJSON,'plan.svg':y.sheets[0].planSVG,'system.svg':y.sheets[0].systemSVG})){
   await writeFile(join(process.env.ROOM_OPENING_OUTPUT_DIR,name),data);
  }
 }
});
test('one window edit invalidates every old deliverable, leaves the unrelated room identical and blocks undersized terminal',async()=>{
 const x=await openingFixture(),saved=structuredClone(x),y=await openingDelivery(x);
 const revised=width=>applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width}}]);
 const mid=revised(3),small=await openingDelivery({...x,project:mid,expectedProjectSHA256:await hashJSON(mid)});
 near(small.rooms[0].sensibleW,1707.5);assert.equal(small.rooms[0].status,'candidate');
 assert.ok(small.rooms[0].requiredFlowM3S<.13);
 const project=revised(3.5);
 const z={...x,project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-fixture-2'};
 await assert.rejects(openingDelivery({...x,project}),/stale project/);
 await assert.rejects(verifyOpening(z,y),/stale/);
 const out=await openingDelivery(z),r=out.rooms[0];
 assert.deepEqual(x,saved);assert.deepEqual(out.rooms[1],y.rooms[1]);
 near(r.sensibleW-y.rooms[0].sensibleW,2.25*((2-.5)*10+.4*350));near(r.windows[0].offsetM,2.5);
 assert.ok(r.requiredFlowM3S>r.terminal.maximumFlowM3S);assert.ok(r.issues.some(v=>v.code==='insufficient-capacity'));
 assert.equal(out.batchReceipt.conditions[0].coverage.handoffReady,1);assert.equal(out.batchReceipt.conditions[0].completeRoomServiceFields,null);
 for(const key of ['equipmentCSV','calculationJSON','sheets']){
  assert.notDeepEqual(out[key],y[key]);
  await assert.rejects(verifyOpening(z,{...out,[key]:y[key]}),/altered/);
 }
 console.log('synthetic revision',JSON.stringify({sensibleW:r.sensibleW,flowM3S:r.requiredFlowM3S,issues:r.issues}));
});
test('provisional detached profile retains hosted geometry without guessing engineering conditions',async()=>{
 const {project}=await openingFixture(),room=project.bim.authoring.rooms[0];room.boundary=[];
 const p=normalizeBuildingProject(project);
 const x={project:p,expectedProjectSHA256:await hashJSON(p),sourceRevision:'unverified',rooms:[{spaceId:room.id,exteriorWallIds:['L01-W0']}]};
 const pending=openingDelivery(x);x.rooms[0].exteriorWallIds=[];
 const y=await pending,r=y.rooms[0];near(r.areaM2,37.44);near(r.windows[0].areaM2,3);
 assert.equal(r.geometryStatus,'provisional');assert.equal(r.windows[0].azimuthDeg,null);assert.equal(y.batchReceipt,null);
 for(const key of ['sensibleW','moistureKgS','requiredFlowM3S','minimumOutdoorM3S','terminal'])assert.equal(r[key],null);
 assert.ok(r.issues.some(v=>v.objectId==='L01-G'&&v.field==='uWM2K'));assert.deepEqual(y.coverage.unselectedSpaceIds,['L02-R']);
 assert.equal((await openingDelivery(x)).rooms[0].windows.length,0);
 x.rooms[0].exteriorWallIds=['L02-W0'];await assert.rejects(openingDelivery(x),/host/);
});
test('missing component, occupancy, supply, orientation and terminal placement block only dependent outputs',async()=>{
 for(const mutate of [r=>delete r.envelope.components[4].uWM2K,r=>r.envelope.components[4].azimuthDeg=340,
  r=>r.geometry.confirmed=false,r=>delete r.use.occupants,r=>r.envelope.confirmed=false]){
  const x=await openingFixture();mutate(x.rooms[0]);const y=await openingDelivery(x);
  assert.equal(y.rooms[0].sensibleW,null);assert.equal(y.rooms[0].requiredFlowM3S,null);assert.equal(y.rooms[1].status,'candidate');
  assert.equal(y.batchReceipt.conditions[0].coverage.totalRequiredFlowM3S,null);
 }
 const x=await openingFixture();delete x.condition.supply;
 const y=await openingDelivery(x);assert.ok(y.rooms.every(r=>r.sensibleW>0&&r.requiredFlowM3S===null));
 const z=await openingFixture();z.project.bim.elements[0].geometry.x=8.7;z.expectedProjectSHA256=await hashJSON(z.project);
 const a=await openingDelivery(z);
 assert.equal(a.rooms[0].terminal,null);assert.ok(a.rooms[0].requiredFlowM3S>0);assert.ok(a.rooms[0].issues.some(v=>v.code==='outside-room-or-height'));
 assert.equal(a.rooms[1].status,'candidate');
 z.rooms[0].envelope.components[0].objectId='L02-W0';await assert.rejects(openingDelivery(z),/foreign/);
});

import {draftFanDuctLossEvidence} from '../../dist/core/project-tasks/fan-tree-production.js';
import {buildRoomConditionFanHandoff as fanHandoff,buildRoomOpeningOutdoorAirHandoff,verifyRoomOpeningOutdoorAirHandoff,summarizeSolvedOutdoorAir} from '../../dist/core/hvac/room-condition-fan-handoff.js';

test('hosted window to registered fan network, independent operating point and insufficient delivered service after edit',async()=>{
 const x=await openingFixture(),p=x.project,[l0,l1]=p.levels,b=p.buildings[0];
 const ducts=[],terminals=[],world=([x,y,z],l)=>[x+b.x,y+b.y,z+l.elevation];
 const install=(id,category,level,geometry)=>p.bim.elements.push({id,name:id,category,levelId:level.id,geometry,systemId:'SYS'});
 const duct=(id,parentId,level,start,end,lossK)=>{
  install(id,'duct',level,{kind:'segment',start,end,section:'rectangle',width:.32,height:.24,wallThickness:.005});
  ducts.push({id,parentId,direction:'start-to-end',lossK,minFlowM3S:0,maxFlowM3S:1,source:S});
 };
 const fanPort=[2,3.2,2.525],junction=[3,3.2,2.525],outlet=[5,3.2,2.525];
 install('fan','equipment',l0,{kind:'box',x:1.5,y:3,z:2.4,width:.5,depth:.4,height:.25,rotation:0});
 duct('trunk','fan',l0,fanPort,junction,5);
 duct('riser','trunk',l0,junction,[3,3.2,2.525+l1.elevation-l0.elevation],3);
 for(const [i,l] of p.levels.entries()){
  const id=l.id+'-T',ductId=l.id+'-B';
  p.bim.elements.find(e=>e.id===id).geometry.rotation=0;
  duct(ductId,i?'riser':'trunk',l,junction,outlet,3500);
  terminals.push({id,ductId,portM:world(outlet,l),portSource:S,lossK:3500,minFlowM3S:0,maxFlowM3S:.13,requiredFlowM3S:.01,source:S,limitSource:S});
 }
 const pv=.65*610.94*Math.exp(17.625*14/(243.04+14)),v=287.055*287.15/(101325-pv);
 const fan={objectId:'fan',portM:world(fanPort,l0),portSource:S,basis:'fixed-speed-common-total-pressure',
  densityKgM3:(1+w(14,.65))/v,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:.6},{flowM3S:1,totalPressurePa:100,totalEfficiency:.6}]};
 async function run(project){
  const expectedProjectSHA256=await hashJSON(project);
  const receipt=await openingDelivery({...x,project,expectedProjectSHA256});
  const fanInput={project,expectedProjectSHA256,systemId:'SYS',geometrySource:S,topologySource:S,fan,ducts:structuredClone(ducts),terminals};
  for(const e of await draftFanDuctLossEvidence(fanInput))fanInput.ducts.find(d=>d.id===e.id).lossEvidence={kind:'external-prescription',basisSHA256:e.basisSHA256,reviewRecord:S};
  const input={openingInput:{...x,project,expectedProjectSHA256},fanInput,mixing:{confirmed:true,source:S,basis:'homogeneous-outdoor-fraction-at-supply-volume-demand-basis',openingInputSHA256:receipt.association.inputSHA256,fanInputSHA256:await hashJSON(fanInput),outdoorFraction:.25}};
  const outdoor=await buildRoomOpeningOutdoorAirHandoff(input);
  const {conditions:[result]}=outdoor.handoff;
  assert.equal(outdoor.coverage.outdoorAirDeliveryVerified,false);
  assert.equal(outdoor.coverage.expectedRooms,2);
  near(outdoor.coverage.fanBalance.residualM3S,0);
  for(const row of outdoor.coverage.roomRows){
   near(row.calculatedOutdoorM3S,.25*result.delivery.results.roomRows.find(v=>v.spaceId===row.spaceId).actualFlowM3S);
   near(row.minimumOutdoorM3S,.031488);
  }
  assert.equal(outdoor.coverage.shortfallRooms,2);
  assert.ok(outdoor.roomCSV.includes(outdoor.association.outdoorHandoffInputSHA256));
  const missing=await buildRoomOpeningOutdoorAirHandoff({...input,mixing:null});
  assert.equal(missing.coverage.totalOutdoorSupplyM3S,null);
  assert.equal(missing.coverage.unknownRooms,2);
  await assert.rejects(buildRoomOpeningOutdoorAirHandoff({...input,mixing:{...input.mixing,openingInputSHA256:'stale'}}),/stale/);
  assert.deepEqual(await verifyRoomOpeningOutdoorAirHandoff(input,outdoor),outdoor);
  return {...result,outdoorCoverage:outdoor.coverage,outdoorInput:input,outdoorReceipt:outdoor};
 }
 const project=normalizeBuildingProject(p),originalSHA256=await hashJSON(project),base=await run(project);
 assert.equal(base.status,'calculated',base.reason);
 const forged=structuredClone(base.outdoorReceipt);forged.coverage.roomRows[0].calculatedOutdoorM3S+=.01;
 await assert.rejects(verifyRoomOpeningOutdoorAirHandoff(base.outdoorInput,forged),/stale or altered/);
 const d=base.delivery.results,q=Math.sqrt(100/(5+1/(1/Math.sqrt(7000)+1/Math.sqrt(7003))**2));
 const q0=Math.sqrt((100-5*q*q)/7000);
 near(d.fan.analysis.fan.operatingPoint.flowM3S,q);
 near(d.roomRows[0].actualFlowM3S,q0);near(d.roomRows[1].actualFlowM3S,q-q0);
 near(d.fan.analysis.interfaceResiduals.maxNormalized,0);
 assert.ok(base.delivery.diagrams.some(g=>g.id==='fan-tree-xz'));
 assert.ok(base.delivery.tables.some(t=>t.id==='fan-tree-duct-loss-evidence'));
 const revised=applyAuthoringCommands(project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const next=await run(revised);
 assert.equal(next.status,'requires-correction',next.reason);
 const rows=next.delivery.results.roomRows;
 near(rows[0].actualFlowM3S,q0);assert.ok(rows[0].requiredFlowM3S>q0&&rows[0].requiredFlowM3S<.13);
 assert.equal(rows[0].status,'not-demonstrated');assert.equal(rows[1].status,'pass-given-inputs');
 await assert.rejects(verifyRoomOpeningOutdoorAirHandoff(next.outdoorInput,base.outdoorReceipt),/stale or altered/);
 assert.deepEqual(next.outdoorCoverage.roomRows[1],base.outdoorCoverage.roomRows[1]);
 assert.equal(await hashJSON(project),originalSHA256);
 const higherInput={...next.outdoorInput,mixing:{...next.outdoorInput.mixing,outdoorFraction:.4}};
 const higher=await buildRoomOpeningOutdoorAirHandoff(higherInput);
 assert.equal(higher.coverage.allRoomDemandMet,true);
 assert.equal(higher.networkStatus,'requires-correction');
 assert.equal(higher.coverage.outdoorAirDeliveryVerified,false);
 assert.equal(higher.engineeringApproved,false);assert.equal(higher.readyForConstruction,false);
 await assert.rejects(verifyRoomOpeningOutdoorAirHandoff(higherInput,next.outdoorReceipt),/stale or altered/);
 assert.deepEqual(await verifyRoomOpeningOutdoorAirHandoff(higherInput,higher),higher);
 console.log('synthetic supply network',JSON.stringify({flowM3S:q,actualM3S:q0,revisedDemandM3S:rows[0].requiredFlowM3S,status:next.status}));
});

test('source revision and opening dimensions govern batch replay and coordination reservations independently',async()=>{
 const x=await openingFixture();
 const c=x.rooms[0].terminal.coordination={source:S,confirmed:true,mountingLoadN:120,serviceClearanceM:.5,
  penetration:{wallId:'L01-W0',offsetM:3.6,bottomM:2,widthM:.2,heightM:.2}};
 const y=await openingDelivery(x),t=y.rooms[0].terminal;
 assert.deepEqual(t.penetration,c.penetration);assert.deepEqual(t.coordinationIssues,[]);
 assert.equal(t.mountingLoadN,120);assert.equal(t.serviceClearanceM,.5);
 assert.ok(y.equipmentCSV.includes('"120","0.5","L01-W0"'));
 const changed=await openingDelivery({...x,sourceRevision:'public-fixture-2'});
 await assert.rejects(verify({project:x.project,...changed.batchFields},y.batchReceipt),/stale/);
 const p=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const z=await openingDelivery({...x,project:p,expectedProjectSHA256:await hashJSON(p)});
 assert.equal(z.rooms[0].terminal.penetration,null);
 assert.ok(z.rooms[0].terminal.coordinationIssues.includes('overlapping-opening'));
 assert.ok(z.rooms[0].requiredFlowM3S>0);
 const raw=structuredClone(x.project);delete raw.bim.authoring.openings[0].width;
 const q=await openingDelivery({...x,project:raw,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(raw))});
 assert.equal(q.rooms[0].sensibleW,null);assert.equal(q.rooms[0].walls[0].areaM2,null);
 assert.ok(q.rooms[0].issues.some(i=>i.code==='missing-source-dimensions'));assert.equal(q.rooms[1].status,'candidate');
});

function naturalVentilationFixture(){
 const basis={confirmed:true,source:S},condition={conditionId:'summer',period:'12:00-13:00 local'};
 return {...basis,...condition,strategy:'natural',windows:[{openingId:'L01-G',geometry:{...basis,widthM:2,heightM:1.5,operableSashCount:2,clearAreaM2:1.2,openingLimitFraction:.65,effectiveOpeningMethod:'clear-area-times-opening-fraction'},operation:{...basis,...condition,openingFraction:.5}}],flow:{...basis,...condition,basis:'single-zone-wind-stack-screening',windSpeedMS:1.2,windEffectiveness:.4,dischargeCoefficient:.6,neutralHeightM:.5}};
}
test('natural window evidence drives same-version room sheets and equipment CSV, separate from fan supply',async()=>{
 const x=await openingFixture();x.rooms[0].ventilation=naturalVentilationFixture();
 const a=await openingDelivery(x),v=a.rooms[0].ventilation;
 const reference=Math.sqrt((.4*.6*1.2)**2+(.6*.6*Math.sqrt(9.80665*10/298.15))**2);
 near(v.effectiveOpeningAreaM2,.6);near(v.naturalFlowM3S,reference);near(v.minimumOutdoorM3S,.031488);
 assert.equal(v.operableSashCount,2);assert.equal(v.ventilationVerified,false);assert.equal(a.batchReceipt.conditions[0].coverage.handoffReady,1);
 assert.equal(a.batchFields.conditions[0].rooms[0].terminalId,null);assert.equal(a.rooms[1].status,'candidate');
 assert.equal(JSON.parse(a.calculationJSON).rooms[0].ventilation.naturalFlowM3S,v.naturalFlowM3S);
 for(const sheet of [a.sheets[0].planSVG,a.sheets[0].systemSVG])assert.ok(sheet.includes('Effective 0.6 m²')&&sheet.includes(a.association.inputSHA256));
 assert.ok(a.equipmentCSV.includes('"natural","2","1.2","0.6"'));await verifyOpening(x,a);
 const project=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const z={...structuredClone(x),project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-fixture-2'};
 const stale=await openingDelivery(z);assert.equal(stale.rooms[0].ventilation.effectiveOpeningAreaM2,null);
 assert.ok(stale.rooms[0].issues.some(i=>i.code==='stale-opening-dimensions'));assert.deepEqual(stale.rooms[1],a.rooms[1]);
 await assert.rejects(verifyOpening(z,a),/stale/);
 Object.assign(z.rooms[0].ventilation.windows[0].geometry,{widthM:3,clearAreaM2:1.8});
 const fresh=await openingDelivery(z);near(fresh.rooms[0].ventilation.effectiveOpeningAreaM2,.9);near(fresh.rooms[0].ventilation.naturalFlowM3S,reference*1.5);
 assert.deepEqual(fresh.rooms[1],a.rooms[1]);assert.notEqual(fresh.equipmentCSV,a.equipmentCSV);
 assert.notEqual(fresh.sheets[0].systemSVG,a.sheets[0].systemSVG);await verifyOpening(z,fresh);
 console.log('natural opening revision',JSON.stringify({initial:v.naturalFlowM3S,reference,revised:fresh.rooms[0].ventilation.naturalFlowM3S,stale:stale.rooms[0].ventilation.effectiveOpeningAreaM2,fanHandoffReady:a.batchReceipt.conditions[0].coverage.handoffReady}));
});
test('natural opening unknown, fixed, closed, missing weather and mechanical strategy remain distinct',async()=>{
 const x=await openingFixture();x.rooms[0].ventilation=naturalVentilationFixture();const run=async()=>{const y=await openingDelivery(x);return y.rooms[0].ventilation;};
 const req=x.rooms[0].ventilation;const source=structuredClone(req.windows[0]);
 req.windows=[];let v=await run();assert.equal(v.operableSashCount,null);assert.equal(v.effectiveOpeningAreaM2,null);assert.equal(v.naturalFlowM3S,null);
 req.windows=[structuredClone(source)];Object.assign(req.windows[0].geometry,{operableSashCount:0,clearAreaM2:0});delete req.windows[0].operation;
 v=await run();assert.equal(v.operableSashCount,0);assert.equal(v.effectiveOpeningAreaM2,0);assert.equal(v.naturalFlowM3S,0);
 req.windows=[structuredClone(source)];req.windows[0].operation.openingFraction=0;
 v=await run();assert.equal(v.operableSashCount,2);assert.equal(v.effectiveOpeningAreaM2,0);assert.equal(v.naturalFlowM3S,0);
 req.windows=[structuredClone(source)];req.flow=null;v=await run();near(v.effectiveOpeningAreaM2,.6);assert.equal(v.naturalFlowM3S,null);
 req.strategy='mechanical';v=await run();assert.equal(v.naturalFlowM3S,null);assert.equal((await openingDelivery(x)).batchReceipt.conditions[0].coverage.handoffReady,2);
 req.strategy='natural';req.confirmed=false;v=await run();assert.equal(v.strategy,null);assert.equal(v.naturalFlowM3S,null);assert.equal((await openingDelivery(x)).batchReceipt.conditions[0].coverage.handoffReady,1);
 req.confirmed=true;x.rooms[0].geometry.confirmed=false;v=await run();assert.equal(v.effectiveOpeningAreaM2,null);
 x.rooms[0].geometry.confirmed=true;req.windows[0].openingId='foreign';await assert.rejects(openingDelivery(x),/foreign or duplicate/);
});

import {createDesignProduction,createProductionTask,normalizeDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {createHash} from 'node:crypto';
test('actual roomCoordination archive contains same-revision natural ventilation and rejects mixed inputs',async()=>{
 const x=await openingFixture();x.rooms[0].ventilation=naturalVentilationFixture();
 async function workspace(input){
  const raw=createDesignProduction({project:input.project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project:input.project});
  schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};
  schedule.spaceIds=input.rooms.map(r=>r.spaceId);schedule.objectIds=input.project.bim.authoring.openings.map(o=>o.id);raw.tasks.push(schedule);
  const w=normalizeDesignProduction(raw),{project,...mechanical}=input;
  const request={expectedWorkspaceSHA256:await hashJSON(w),scheduleTaskId:'schedule',mechanical};
  return {w,request};
 }
 const base=await workspace(x),a=await createProductionDelivery(base.w,{roomCoordination:base.request});
 const project=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const revised={...structuredClone(x),project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-fixture-2'};
 Object.assign(revised.rooms[0].ventilation.windows[0].geometry,{widthM:3,clearAreaM2:1.8});
 const next=await workspace(revised),b=await createProductionDelivery(next.w,{roomCoordination:next.request});
 for(const [d,area] of [[a,.6],[b,.9]]){
  const f=name=>d.files.find(f=>f.name==='room-coordination/'+name).content;
  const calc=JSON.parse(f('mechanical.json'));near(calc.rooms[0].ventilation.effectiveOpeningAreaM2,area);
  assert.equal(calc.association.inputSHA256,d.roomCoordination.mechanicalInputSHA256);
  assert.equal(calc.association.projectSHA256,d.roomCoordination.projectSHA256);
  assert.ok(f('equipment.csv').includes('"natural","2"'));
  assert.ok(f('room-1/system.svg').includes('Effective '+area+' m²'));
  assert.equal(d.roomCoordination.engineeringApproved,false);
  for(const item of d.manifest.files.filter(f=>f.name.startsWith('room-coordination/'))){
   assert.equal(createHash('sha256').update(d.files.find(f=>f.name===item.name).content).digest('hex'),item.sha256);
  }
 }
 assert.notEqual(a.roomCoordination.rooms[0].mechanicalDependencySHA256,b.roomCoordination.rooms[0].mechanicalDependencySHA256);
 assert.equal(a.roomCoordination.rooms[1].mechanicalDependencySHA256,b.roomCoordination.rooms[1].mechanicalDependencySHA256);
 await assert.rejects(createProductionDelivery(next.w,{roomCoordination:base.request}),/stale workspace/);
 console.log('natural room archive',JSON.stringify({baseline:a.manifest.files.filter(f=>f.name.startsWith('room-coordination/')).length,revised:b.manifest.files.filter(f=>f.name.startsWith('room-coordination/')).length}));
});

function thermalFixture(x,kind){
 const r=x.rooms[0],{conditionId,period,outdoorC}=x.condition;
 r.thermalTerminal={confirmed:true,source:S,objectId:r.terminal.objectId,kind,conditionId,period,indoorC:r.design.temperatureC,outdoorC,relativeHumidity:r.design.relativeHumidity,sensibleCapacityW:1600,...(kind==='vrf-cooling'?{moistureCapacityKgS:.0001}:{water:{confirmed:true,source:S,supplyC:40,returnC:35,cpJKgK:4180,maximumMassFlowKgS:.08,lossW:100}})};
 delete r.terminal;
}
test('source-matched VRF room duty, window revision, independent room and same-version production archive',async()=>{
 const x=await openingFixture();thermalFixture(x,'vrf-cooling');x.rooms[0].ventilation=naturalVentilationFixture();
 const a=await openingDelivery(x),t=a.rooms[0].thermalTerminal;
 near(t.sensibleDemandW,1475);near(t.moistureDemandKgS,.00008);near(t.availableW,1600);assert.equal(t.status,'candidate-room-duty');assert.equal(t.placement.objectId,'L01-T');assert.equal(t.placement.maximumFlowM3S,null);assert.equal(a.batchFields.conditions[0].rooms[0].terminalId,null);
 const project=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const z={...structuredClone(x),project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-fixture-2'};
 const b=await openingDelivery(z),u=b.rooms[0].thermalTerminal;
 near(u.sensibleDemandW,1707.5);near(u.sensibleShortfallW,107.5);assert.equal(u.status,'incomplete');assert.deepEqual(b.rooms[1],a.rooms[1]);assert.equal(b.rooms[0].ventilation.effectiveOpeningAreaM2,null);
 await assert.rejects(verifyOpening(z,a),/stale/);await verifyOpening(z,b);
 for(const s of [b.sheets[0].planSVG,b.sheets[0].systemSVG])assert.ok(s.includes('vrf-cooling')&&s.includes('L01-T')&&s.includes(b.association.inputSHA256));
 assert.ok(b.equipmentCSV.includes('"vrf-cooling","L01-T","SYS","1707.5","1600"'));
 const raw=createDesignProduction({project:z.project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project:z.project});
 schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};schedule.spaceIds=z.rooms.map(r=>r.spaceId);schedule.objectIds=z.project.bim.authoring.openings.map(o=>o.id);raw.tasks.push(schedule);
 const work=normalizeDesignProduction(raw),{project:unused,...mechanical}=z;
 const archive=await createProductionDelivery(work,{roomCoordination:{expectedWorkspaceSHA256:await hashJSON(work),scheduleTaskId:'schedule',mechanical}});
 const f=name=>archive.files.find(f=>f.name==='room-coordination/'+name).content;
 near(JSON.parse(f('mechanical.json')).rooms[0].thermalTerminal.sensibleShortfallW,107.5);assert.ok(f('equipment.csv').includes('vrf-cooling'));assert.ok(f('room-1/system.svg').includes('vrf-cooling'));
 for(const item of archive.manifest.files.filter(f=>f.name.startsWith('room-coordination/')))assert.equal(createHash('sha256').update(archive.files.find(f=>f.name===item.name).content).digest('hex'),item.sha256);
 console.log('thermal VRF revision',JSON.stringify({before:t.sensibleDemandW,after:u.sensibleDemandW,shortfall:u.sensibleShortfallW,moisture:t.moistureDemandKgS,files:archive.manifest.files.filter(f=>f.name.startsWith('room-coordination/')).length}));
});
test('radiant room-side capacity and water duty, missing source and condition isolate independently',async()=>{
 const x=await openingFixture();x.condition.outdoorC=0;x.condition.conditionId='winter';x.rooms[0].envelope.components[4].irradianceWM2=0;thermalFixture(x,'radiant-heating');
 const a=await openingDelivery(x),r=a.rooms[0],t=r.thermalTerminal;
 const ua=r.walls.reduce((s,w)=>s+w.areaM2*.5,0)+3*2+2*1.5;
 near(t.sensibleDemandW,ua*25-600);near(t.water.waterCapacityW,.08*4180*5-100);near(t.water.requiredMassFlowKgS,(t.sensibleDemandW+100)/(4180*5));
 near(t.availableW,1572);assert.equal(t.status,'candidate-room-duty');assert.equal(t.installedServiceVerified,false);
 x.rooms[0].thermalTerminal.water.maximumMassFlowKgS=.01;const b=await openingDelivery(x),u=b.rooms[0].thermalTerminal;
 near(u.availableW,109);near(u.sensibleShortfallW,t.sensibleDemandW-109);assert.equal(u.status,'incomplete');assert.deepEqual(a.rooms[1],b.rooms[1]);
 x.rooms[0].thermalTerminal.water.confirmed=false;assert.equal((await openingDelivery(x)).rooms[0].thermalTerminal.availableW,null);
 x.rooms[0].thermalTerminal.outdoorC=10;const stale=(await openingDelivery(x)).rooms[0].thermalTerminal;assert.equal(stale.sensibleCapacityW,null);assert.equal(stale.availableW,null);
 console.log('thermal radiant duty',JSON.stringify({demand:t.sensibleDemandW,available:t.availableW,requiredMassFlowKgS:t.water.requiredMassFlowKgS,revisedAvailable:u.availableW,shortfall:u.sensibleShortfallW}));
});

test('conceptual ventilation remains traceable but grants no operative area or load credit; explicit direct exchange revises terminal duty',async()=>{
 const x=await openingFixture();thermalFixture(x,'vrf-cooling');x.rooms[0].ventilation=naturalVentilationFixture();
 const v=x.rooms[0].ventilation;v.confirmed=false;
 const a=await openingDelivery(x),av=a.rooms[0].ventilation;
 assert.equal(av.strategy,null);assert.equal(av.strategyEvidence.strategy,'natural');assert.equal(av.strategyEvidence.source,S);
 assert.equal(av.effectiveOpeningAreaM2,null);assert.equal(av.naturalFlowM3S,null);assert.equal(av.outdoorAirCreditM3S,null);assert.equal(av.thermalLoadCreditW,null);
 assert.equal(a.rooms[0].thermalTerminal.loadScope,'base-room-load-only');
 v.confirmed=true;
 v.directExchange={confirmed:true,source:S,conditionId:v.conditionId,period:v.period,basis:'untreated-direct-room-exchange-not-in-other-loads',dryAirKgS:.05,outdoorRelativeHumidity:.7,pressurePa:101325,indoorC:x.rooms[0].design.temperatureC,outdoorC:x.condition.outdoorC,indoorRelativeHumidity:x.rooms[0].design.relativeHumidity,windows:[{openingId:'L01-G',widthM:2,heightM:1.5,effectiveOpeningAreaM2:.6}]};
 const b=await openingDelivery(x),r=b.rooms[0],q=r.ventilation.directExchange;
 const w=(T,RH)=>{const p=RH*610.94*Math.exp(17.625*T/(243.04+T));return .621945*p/(101325-p);};
 const wo=w(x.condition.outdoorC,.7),wi=w(x.rooms[0].design.temperatureC,x.rooms[0].design.relativeHumidity);
 const s=.05*(1006+1860*wo)*(x.condition.outdoorC-x.rooms[0].design.temperatureC),m=.05*(wo-wi);
 near(q.sensibleW,s);near(q.moistureKgS,m);near(q.energyResidualW,0);near(q.moistureResidualKgS,0);
 near(r.thermalTerminal.sensibleDemandW,1475+s);near(r.thermalTerminal.moistureDemandKgS,Math.max(0,.00008+m));
 near(r.sensibleW,1475);assert.equal(r.thermalTerminal.loadScope,'base-plus-explicit-direct-outdoor-exchange');
 assert.deepEqual(a.rooms[1],b.rooms[1]);assert.ok(b.equipmentCSV.includes('base-plus-explicit-direct-outdoor-exchange'));assert.ok(b.sheets[0].systemSVG.includes('Direct outdoor exchange'));await verifyOpening(x,b);
 const raw=createDesignProduction({project:x.project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project:x.project});
 schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};schedule.spaceIds=x.rooms.map(r=>r.spaceId);schedule.objectIds=x.project.bim.authoring.openings.map(o=>o.id);raw.tasks.push(schedule);
 const work=normalizeDesignProduction(raw),{project:unused,...mechanical}=x;
 const archive=await createProductionDelivery(work,{roomCoordination:{expectedWorkspaceSHA256:await hashJSON(work),scheduleTaskId:'schedule',mechanical}});
 const f=name=>archive.files.find(f=>f.name==='room-coordination/'+name).content;
 near(JSON.parse(f('mechanical.json')).rooms[0].thermalTerminal.sensibleDemandW,1475+s);assert.ok(f('equipment.csv').includes('base-plus-explicit-direct-outdoor-exchange'));assert.ok(f('room-1/system.svg').includes('Direct outdoor exchange'));
 const files=archive.manifest.files.filter(f=>f.name.startsWith('room-coordination/'));
 for(const item of files)assert.equal(createHash('sha256').update(archive.files.find(f=>f.name===item.name).content).digest('hex'),item.sha256);
 console.log('direct exchange room archive',JSON.stringify({baseW:r.sensibleW,exchangeW:q.sensibleW,moistureKgS:q.moistureKgS,terminalW:r.thermalTerminal.sensibleDemandW,energyResidualW:q.energyResidualW,files:files.length}));
 const climate=structuredClone(x);climate.condition.outdoorC+=1;const changedClimate=await openingDelivery(climate);
 assert.equal(changedClimate.rooms[0].ventilation.directExchange.status,'blocked');assert.ok(changedClimate.rooms[0].issues.some(i=>i.code==='stale-or-missing-exchange-temperature-humidity'));assert.equal(changedClimate.rooms[0].thermalTerminal.sensibleDemandW,null);
 const project=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const next={...structuredClone(x),project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-fixture-2'};
 Object.assign(next.rooms[0].ventilation.windows[0].geometry,{widthM:3,clearAreaM2:1.8});
 const stale=await openingDelivery(next);assert.equal(stale.rooms[0].ventilation.directExchange.status,'blocked');assert.equal(stale.rooms[0].thermalTerminal.sensibleDemandW,null);near(stale.rooms[0].sensibleW,1707.5);
 assert.deepEqual(stale.rooms[1],b.rooms[1]);await assert.rejects(verifyOpening(next,b),/stale/);
 v.directExchange.period='other';const time=await openingDelivery(x);assert.equal(time.rooms[0].ventilation.directExchange.status,'blocked');assert.equal(time.rooms[0].thermalTerminal.sensibleDemandW,null);
});

test('provisional geometry revisions cannot become confirmed natural opening or room volume',async()=>{
 const x=await openingFixture();thermalFixture(x,'vrf-cooling');
 x.rooms[0].ventilation=naturalVentilationFixture();
 const v=x.rooms[0].ventilation;
 v.directExchange={confirmed:true,source:S,conditionId:v.conditionId,period:v.period,basis:'untreated-direct-room-exchange-not-in-other-loads',dryAirKgS:.05,outdoorRelativeHumidity:.7,pressurePa:101325,indoorC:x.rooms[0].design.temperatureC,outdoorC:x.condition.outdoorC,indoorRelativeHumidity:x.rooms[0].design.relativeHumidity,windows:[{openingId:'L01-G',widthM:2,heightM:1.5,effectiveOpeningAreaM2:.6}]};
 const approved=await openingDelivery(x),a=approved.rooms[0];
 const windStack=Math.hypot(.4*.6*1.2,.6*.6*Math.sqrt(2*9.80665*.5*10/298.15));
 near(a.ventilation.naturalFlowM3S,windStack);near(a.ventilation.effectiveOpeningAreaM2,.6);
 assert.equal(a.ventilation.directExchange.status,'candidate-direct-exchange');
 const draft=structuredClone(x);draft.rooms[0].geometry.confirmed=false;
 const changed=applyAuthoringCommands(draft.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const next={...draft,project:changed,expectedProjectSHA256:await hashJSON(changed),sourceRevision:'public-provisional-2'};
 // Even matching numerical sash dimensions and a fresh asserted flow witness cannot promote unapproved geometry.
 Object.assign(next.rooms[0].ventilation.windows[0].geometry,{widthM:3,clearAreaM2:1.8});
 Object.assign(next.rooms[0].ventilation.directExchange.windows[0],{widthM:3,effectiveOpeningAreaM2:.9});
 const pending=await openingDelivery(next),b=pending.rooms[0];
 assert.equal(b.geometryStatus,'provisional');near(b.areaM2,a.areaM2);assert.ok(b.clearHeightM>0);
 assert.equal(b.windows[0].widthM,3);
 for(const key of ['operableSashCount','clearAreaM2','effectiveOpeningAreaM2','naturalFlowM3S','outdoorAirCreditM3S','thermalLoadCreditW'])assert.equal(b.ventilation[key],null,key);
 assert.equal(b.ventilation.directExchange.status,'blocked');assert.equal(b.thermalTerminal.sensibleDemandW,null);
 assert.equal(b.minimumOutdoorM3S,null);assert.equal(b.sensibleW,null);assert.equal(b.requiredFlowM3S,null);
 // The adapter exposes geometric area and level clear height, NOT a confirmed volume/ACH.
 // Neither their product nor zero is an approved room-volume input; a downstream volume witness is still required.
 assert.equal(b.volumeM3??null,null);assert.equal(b.confirmedRoomVolumeM3??null,null);assert.equal(b.ventilation.airChangesPerHour??null,null);
 assert.deepEqual(pending.rooms[1],approved.rooms[1]);await assert.rejects(verifyOpening(next,approved),/stale/);await verifyOpening(next,pending);
 const raw=createDesignProduction({project:next.project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project:next.project});
 schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};schedule.spaceIds=next.rooms.map(r=>r.spaceId);schedule.objectIds=next.project.bim.authoring.openings.map(o=>o.id);raw.tasks.push(schedule);
 const work=normalizeDesignProduction(raw),{project:unused,...mechanical}=next;
 const archive=await createProductionDelivery(work,{roomCoordination:{expectedWorkspaceSHA256:await hashJSON(work),scheduleTaskId:'schedule',mechanical}});
 const f=name=>archive.files.find(f=>f.name==='room-coordination/'+name).content;
 const archived=JSON.parse(f('mechanical.json')).rooms[0];
 assert.equal(archived.geometryStatus,'provisional');assert.equal(archived.ventilation.effectiveOpeningAreaM2,null);assert.equal(archived.thermalTerminal.sensibleDemandW,null);
 assert.equal(archived.volumeM3??null,null);assert.equal(archived.confirmedRoomVolumeM3??null,null);
 assert.ok(f('room-1/system.svg').includes('Effective pending m²'));
 assert.equal(archive.roomCoordination.engineeringApproved,false);
 const files=archive.manifest.files.filter(f=>f.name.startsWith('room-coordination/'));
 for(const item of files)assert.equal(createHash('sha256').update(archive.files.find(f=>f.name===item.name).content).digest('hex'),item.sha256);
 const fresh=structuredClone(next);fresh.rooms[0].geometry.confirmed=true;
 const rebound=await openingDelivery(fresh),c=rebound.rooms[0];near(c.ventilation.effectiveOpeningAreaM2,.9);near(c.ventilation.naturalFlowM3S,windStack*1.5);
 assert.equal(c.ventilation.directExchange.status,'candidate-direct-exchange');assert.deepEqual(rebound.rooms[1],approved.rooms[1]);
 const fixed=structuredClone(fresh);const fv=fixed.rooms[0].ventilation;
 delete fv.directExchange;Object.assign(fv.windows[0].geometry,{operableSashCount:0,clearAreaM2:0});delete fv.windows[0].operation;
 const zero=(await openingDelivery(fixed)).rooms[0];assert.equal(zero.ventilation.effectiveOpeningAreaM2,0);assert.equal(zero.ventilation.naturalFlowM3S,0);
 console.log('provisional geometry replay',JSON.stringify({baselineAreaM2:a.ventilation.effectiveOpeningAreaM2,baselineFlowM3S:a.ventilation.naturalFlowM3S,reference:windStack,provisionalAreaM2:b.ventilation.effectiveOpeningAreaM2,provisionalFlowM3S:b.ventilation.naturalFlowM3S,provisionalRoomAreaM2:b.areaM2,provisionalClearHeightM:b.clearHeightM,confirmedVolumeM3:null,provisionalTerminalW:b.thermalTerminal.sensibleDemandW,archiveFiles:files.length,reboundAreaM2:c.ventilation.effectiveOpeningAreaM2,reboundFlowM3S:c.ventilation.naturalFlowM3S,confirmedFixedAreaM2:zero.ventilation.effectiveOpeningAreaM2,confirmedFixedFlowM3S:zero.ventilation.naturalFlowM3S}));
});

test('room coordination exports distinguish conceptual strategy, unknown credits and radiant water from known zero sash',async()=>{
 const x=await openingFixture();x.condition.outdoorC=0;x.condition.conditionId='winter';x.rooms[0].envelope.components[4].irradianceWM2=0;thermalFixture(x,'radiant-heating');
 const v=x.rooms[0].ventilation=naturalVentilationFixture();v.conditionId='winter';v.confirmed=false;v.windows[0].geometry.confirmed=false;v.windows[0].operation.conditionId='winter';v.flow.conditionId='winter';x.rooms[0].thermalTerminal.water.confirmed=false;
 async function replay(input){
  const raw=createDesignProduction({project:input.project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project:input.project});
  schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};schedule.spaceIds=input.rooms.map(r=>r.spaceId);schedule.objectIds=input.project.bim.authoring.openings.map(o=>o.id);raw.tasks.push(schedule);
  const work=normalizeDesignProduction(raw),{project:unused,...mechanical}=input;
  const archive=await createProductionDelivery(work,{roomCoordination:{expectedWorkspaceSHA256:await hashJSON(work),scheduleTaskId:'schedule',mechanical}});
  const f=name=>archive.files.find(f=>f.name==='room-coordination/'+name).content;
  const report=JSON.parse(f('mechanical.json')),index=JSON.parse(f('index.json'));
  const [header,...rows]=f('equipment.csv').trim().split('\r\n').map(line=>line.slice(1,-1).split('\",\"'));
  const record=Object.fromEntries(header.map((h,i)=>[h,rows[0][i]]));
  for(const item of archive.manifest.files.filter(f=>f.name.startsWith('room-coordination/')))assert.equal(createHash('sha256').update(archive.files.find(f=>f.name===item.name).content).digest('hex'),item.sha256);
  assert.equal(index.rooms[0].mechanicalDependencySHA256,report.rooms[0].dependencySHA256);assert.equal(index.engineeringApproved,false);
  return {report,index,record,plan:f('room-1/plan.svg'),system:f('room-1/system.svg')};
 }
 const a=await replay(x),r=a.report.rooms[0],rv=r.ventilation;
 assert.equal(rv.strategy,null);assert.equal(rv.strategyEvidence.strategy,'natural');assert.equal(rv.strategyEvidence.confirmed,false);
 for(const key of ['operableSashCount','effectiveOpeningAreaM2','naturalFlowM3S','outdoorAirCreditM3S','thermalLoadCreditW'])assert.equal(rv[key],null,key);
 assert.equal(r.thermalTerminal.water.requiredMassFlowKgS,null);
 for(const key of ['ventilationStrategy','operableSashCount','effectiveOpeningAreaM2','naturalScreeningM3S','outdoorAirCreditM3S','thermalLoadCreditW','thermalRequiredWaterKgS'])assert.equal(a.record[key],'',key);
 assert.equal(a.record.conceptualVentilationStrategy,'natural');assert.equal(a.record.conceptualVentilationConfirmed,'false');assert.equal(a.record.conceptualVentilationConditionMatches,'true');assert.equal(a.record.conceptualVentilationGeometryConfirmed,'true');assert.equal(a.record.ventilationVerified,'false');
 for(const sheet of [a.plan,a.system]){assert.ok(sheet.includes('Ventilation: pending'));assert.ok(sheet.includes('Concept: natural (unconfirmed)'));assert.ok(sheet.includes('Thermal credit pending W'));assert.ok(sheet.includes('Water duty pending kg/s'));}
 const stale=structuredClone(x);stale.rooms[0].ventilation.confirmed=true;stale.rooms[0].ventilation.period='other';stale.rooms[0].ventilation.windows[0].geometry.confirmed=true;
 const b=await replay(stale);assert.equal(b.record.ventilationStrategy,'');assert.equal(b.record.operableSashCount,'2');assert.equal(b.record.effectiveOpeningAreaM2,'');assert.equal(b.record.conceptualVentilationConfirmed,'true');assert.equal(b.record.conceptualVentilationConditionMatches,'false');assert.ok(b.system.includes('Concept: natural (condition mismatch)'));
 const fixed=structuredClone(stale),fv=fixed.rooms[0].ventilation;fv.period=x.condition.period;Object.assign(fv.windows[0].geometry,{operableSashCount:0,clearAreaM2:0});delete fv.windows[0].operation;fixed.rooms[0].thermalTerminal.water.confirmed=true;
 const c=await replay(fixed),ct=c.report.rooms[0].thermalTerminal;
 for(const key of ['operableSashCount','effectiveOpeningAreaM2','naturalScreeningM3S'])assert.equal(c.record[key],'0',key);
 for(const key of ['outdoorAirCreditM3S','thermalLoadCreditW'])assert.equal(c.record[key],'',key);
 near(Number(c.record.thermalRequiredWaterKgS),(ct.sensibleDemandW+100)/(4180*5));assert.ok(c.system.includes('Ventilation: natural (candidate)'));assert.ok(c.system.includes('Effective 0 m²'));
 assert.deepEqual(a.report.rooms[1],b.report.rooms[1]);assert.deepEqual(a.report.rooms[1],c.report.rooms[1]);assert.notEqual(a.index.rooms[0].mechanicalDependencySHA256,c.index.rooms[0].mechanicalDependencySHA256);
 console.log('ventilation export evidence',JSON.stringify({unknownSash:rv.operableSashCount,unknownWater:r.thermalTerminal.water.requiredMassFlowKgS,staleStrategy:b.report.rooms[0].ventilation.strategy,fixedArea:c.report.rooms[0].ventilation.effectiveOpeningAreaM2,fixedFlow:c.report.rooms[0].ventilation.naturalFlowM3S,thermalCredit:c.report.rooms[0].ventilation.thermalLoadCreditW,radiantDemandW:ct.sensibleDemandW,radiantWaterKgS:ct.water.requiredMassFlowKgS}));
});

test('repeated planar window type labels and width-only revision cannot authorize natural opening',async()=>{
 const x=await openingFixture();
 // Repeated scaled plan symbols are represented only as nominal hosted openings and a common type label.
 // No elevation, schedule approval or sash/operation witness is supplied by this label.
 const p=structuredClone(x.project),typeId='PLAN-WINDOW-LABEL';
 p.bim.types.push({id:typeId,name:'W-SYNTHETIC-PLAN',category:'window',description:'Nominal plan symbol only'});
 for(const o of p.bim.authoring.openings.filter(o=>o.kind==='window'))Object.assign(o,{name:'W-SYNTHETIC-PLAN',typeId});
 x.project=normalizeBuildingProject(p);x.expectedProjectSHA256=await hashJSON(x.project);
 for(const r of x.rooms){r.ventilation=naturalVentilationFixture();r.ventilation.windows=[];}
 x.rooms[0].geometry.confirmed=false;x.rooms[0].use.confirmed=false;x.rooms[0].ventilation.confirmed=false;
 const saved=structuredClone(x),a=await openingDelivery(x);
 const pending=r=>{for(const key of ['operableSashCount','clearAreaM2','effectiveOpeningAreaM2','naturalFlowM3S','outdoorAirCreditM3S','thermalLoadCreditW'])assert.equal(r.ventilation[key],null,key);assert.equal(r.ventilation.ventilationVerified,false);};
 pending(a.rooms[0]);pending(a.rooms[1]);near(a.rooms[0].windows[0].areaM2,2*1.5);
 assert.equal(a.rooms[0].minimumOutdoorM3S,null);assert.equal(a.rooms[0].internalW,null);
 const project=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const next={...x,project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-plan-symbol-width-only'};
 const b=await openingDelivery(next),r=b.rooms[0];near(r.windows[0].areaM2,3*1.5);near(r.windows[0].areaM2-a.rooms[0].windows[0].areaM2,1.5);
 pending(r);assert.equal(r.geometryStatus,'provisional');assert.equal(r.minimumOutdoorM3S,null);assert.equal(r.internalW,null);assert.equal(r.ventilation.strategy,null);
 assert.ok(r.issues.some(i=>i.field==='use.confirmed'&&i.code==='unconfirmed'));assert.deepEqual(b.rooms[1],a.rooms[1]);assert.deepEqual(x,saved);
 await assert.rejects(verifyOpening(next,a),/stale/);await verifyOpening(next,b);
 // Confirm exterior geometry and use separately: the repeated type still supplies no sash evidence.
 const reviewed=structuredClone(next),rr=reviewed.rooms[0];rr.geometry.confirmed=true;rr.use.confirmed=true;rr.ventilation.confirmed=true;
 const c=await openingDelivery(reviewed);pending(c.rooms[0]);near(c.rooms[0].minimumOutdoorM3S,6*.004+7.8*4.8*.0002);
 assert.ok(c.rooms[0].issues.some(i=>i.objectId==='L01-G'&&i.code==='unconfirmed-operable-sash'));
 // A source-confirmed fixed sash is a known zero, not a missing record or ventilation compliance.
 rr.ventilation.windows=[{openingId:'L01-G',geometry:{source:S,confirmed:true,widthM:3,heightM:1.5,operableSashCount:0,clearAreaM2:0}}];
 const d=await openingDelivery(reviewed),v=d.rooms[0].ventilation;
 for(const key of ['operableSashCount','clearAreaM2','effectiveOpeningAreaM2','naturalFlowM3S'])assert.equal(v[key],0,key);
 assert.equal(v.outdoorAirCreditM3S,null);assert.equal(v.thermalLoadCreditW,null);assert.equal(v.ventilationVerified,false);near(v.screeningShortfallM3S,c.rooms[0].minimumOutdoorM3S);
 assert.deepEqual(d.rooms[1],a.rooms[1]);await verifyOpening(reviewed,d);
 const raw=createDesignProduction({project:reviewed.project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project:reviewed.project});
 schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};schedule.spaceIds=reviewed.rooms.map(r=>r.spaceId);schedule.objectIds=reviewed.project.bim.authoring.openings.map(o=>o.id);raw.tasks.push(schedule);
 const work=normalizeDesignProduction(raw),{project:unused,...mechanical}=reviewed;
 const archive=await createProductionDelivery(work,{roomCoordination:{expectedWorkspaceSHA256:await hashJSON(work),scheduleTaskId:'schedule',mechanical}});
 const f=name=>archive.files.find(f=>f.name==='room-coordination/'+name).content,report=JSON.parse(f('mechanical.json'));
 assert.equal(report.rooms[0].ventilation.effectiveOpeningAreaM2,0);assert.equal(report.rooms[1].ventilation.effectiveOpeningAreaM2,null);
 const [header,...records]=f('equipment.csv').trim().split('\r\n').map(line=>line.slice(1,-1).split('\",\"'));
 const col=header.indexOf('effectiveOpeningAreaM2');assert.ok(col>=0);assert.equal(records[0][col],'0');assert.equal(records[1][col],'');
 assert.ok(f('room-1/system.svg').includes('Effective 0 m²'));assert.ok(f('room-2/system.svg').includes('Effective pending m²'));
 const files=archive.manifest.files.filter(f=>f.name.startsWith('room-coordination/'));for(const item of files)assert.equal(createHash('sha256').update(archive.files.find(f=>f.name===item.name).content).digest('hex'),item.sha256);
 assert.equal(archive.roomCoordination.engineeringApproved,false);
 console.log('plan symbol witness',JSON.stringify({nominalBeforeM2:a.rooms[0].windows[0].areaM2,nominalAfterM2:r.windows[0].areaM2,unconfirmedAfterM2:r.ventilation.effectiveOpeningAreaM2,reviewedButUnknownM2:c.rooms[0].ventilation.effectiveOpeningAreaM2,fixedM2:v.effectiveOpeningAreaM2,fixedFlowM3S:v.naturalFlowM3S,shortfallM3S:v.screeningShortfallM3S,otherRoomUnchanged:true,archiveFiles:files.length}));
});

test('confirmed sash limit and free-area method gate natural flow independently of mechanical rooms',async()=>{
 const x=await openingFixture();x.rooms[0].ventilation=naturalVentilationFixture();
 const baseline=await openingDelivery(x);near(baseline.rooms[0].ventilation.effectiveOpeningAreaM2,.6);
 const baseRequest=x.rooms[0].ventilation;
 for(const mutate of [
  r=>delete r.windows[0].geometry.openingLimitFraction,
  r=>delete r.windows[0].geometry.effectiveOpeningMethod,
  r=>r.windows[0].geometry.effectiveOpeningMethod='sash-angle',
  r=>r.windows[0].operation.openingFraction=.8
 ]){
  const input=structuredClone(x);mutate(input.rooms[0].ventilation);
  const result=await openingDelivery(input),v=result.rooms[0].ventilation;
  assert.equal(v.operableSashCount,2);near(v.clearAreaM2,1.2);
  assert.equal(v.effectiveOpeningAreaM2,null);assert.equal(v.naturalFlowM3S,null);
  assert.equal(v.outdoorAirCreditM3S,null);assert.deepEqual(result.rooms[1],baseline.rooms[1]);
  assert.equal(result.batchReceipt.conditions[0].coverage.handoffReady,1);
  await assert.rejects(verifyOpening(input,baseline),/stale/);
 }
 const project=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const revised={...structuredClone(x),project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-method-revision'};
 const g=revised.rooms[0].ventilation.windows[0].geometry;Object.assign(g,{widthM:3,clearAreaM2:1.8});delete g.effectiveOpeningMethod;
 const pending=await openingDelivery(revised);assert.equal(pending.rooms[0].ventilation.effectiveOpeningAreaM2,null);
 g.effectiveOpeningMethod=baseRequest.windows[0].geometry.effectiveOpeningMethod;
 const confirmed=await openingDelivery(revised);near(confirmed.rooms[0].ventilation.effectiveOpeningAreaM2,.9);
 assert.deepEqual(confirmed.rooms[1],baseline.rooms[1]);await verifyOpening(revised,confirmed);
});

test('current fixed sash operation conflict blocks effective opening without changing unrelated rooms',async()=>{
 const x=await openingFixture();x.rooms[0].ventilation=naturalVentilationFixture();
 const w=x.rooms[0].ventilation.windows[0],op=structuredClone(w.operation);
 Object.assign(w.geometry,{operableSashCount:0,clearAreaM2:0});delete w.operation;
 const fixed=await openingDelivery(x);
 assert.equal(fixed.rooms[0].ventilation.effectiveOpeningAreaM2,0);
 assert.equal(fixed.rooms[0].ventilation.naturalFlowM3S,0);
 for(const [operation,expected] of [
  [{...op,openingFraction:0},0],
  [{...op,openingFraction:.5},null],
  [{...op,openingFraction:1.2},null],
  [{...op,openingFraction:undefined},null],
  [{...op,conditionId:'STALE-PUBLIC-CONDITION',openingFraction:.5},0],
  [{...op,confirmed:false,openingFraction:.5},0]
 ]){
  const input=structuredClone(x);const candidate=JSON.parse(JSON.stringify(operation));input.rooms[0].ventilation.windows[0].operation=candidate;
  const receipt=await openingDelivery(input),v=receipt.rooms[0].ventilation;
  assert.equal(v.operableSashCount,0);assert.equal(v.clearAreaM2,0);
  assert.equal(v.effectiveOpeningAreaM2,expected);assert.equal(v.naturalFlowM3S,expected);
  assert.equal(v.issues.some(i=>i.code==='fixed-sash-operation-conflict'),expected===null);
  assert.equal(v.outdoorAirCreditM3S,null);assert.deepEqual(receipt.rooms[1],fixed.rooms[1]);
  await assert.rejects(verifyOpening(input,fixed),/stale/);await verifyOpening(input,receipt);
 }
});

test('positive operable sash count requires nonzero geometric clear area independently of current opening',async()=>{
 const x=await openingFixture();x.rooms[0].ventilation=naturalVentilationFixture();
 const valid=await openingDelivery(x);
 near(valid.rooms[0].ventilation.effectiveOpeningAreaM2,.6);
 for(const [name,mutate,expected] of [
  ['contradiction',w=>w.geometry.clearAreaM2=0,null],
  ['contradiction closed',w=>{w.geometry.clearAreaM2=0;w.operation.openingFraction=0;},null],
  ['closed',w=>w.operation.openingFraction=0,0],
  ['zero limit',w=>{w.geometry.openingLimitFraction=0;w.operation.openingFraction=0;},0],
  ['fixed',w=>{Object.assign(w.geometry,{operableSashCount:0,clearAreaM2:0});delete w.operation;},0]
 ]){
  const input=structuredClone(x);mutate(input.rooms[0].ventilation.windows[0]);
  const result=await openingDelivery(input),v=result.rooms[0].ventilation;
  assert.equal(v.effectiveOpeningAreaM2,expected,name);assert.equal(v.naturalFlowM3S,expected,name);
  assert.equal(v.issues.some(i=>i.objectId==='L01-G'&&i.field==='ventilation.clearAreaM2'&&i.code==='missing-or-invalid'),expected===null,name);
  assert.equal(v.outdoorAirCreditM3S,null);assert.equal(v.thermalLoadCreditW,null);assert.equal(v.ventilationVerified,false);
  assert.deepEqual(result.rooms[1],valid.rooms[1]);await assert.rejects(verifyOpening(input,valid),/stale/);await verifyOpening(input,result);
 }
});

test('confirmed zero direct exchange preserves cold-weather radiant duty without extending psychrometrics',async()=>{
 const x=await openingFixture();x.condition.outdoorC=-5;x.condition.conditionId='winter';x.rooms[0].envelope.components[4].irradianceWM2=0;thermalFixture(x,'radiant-heating');
 const v=x.rooms[0].ventilation=naturalVentilationFixture();v.conditionId='winter';v.windows[0].operation.conditionId='winter';v.windows[0].operation.openingFraction=0;v.flow.conditionId='winter';
 const base=await openingDelivery(x),baseline=base.rooms[0].thermalTerminal;
 v.directExchange={confirmed:true,source:S,conditionId:v.conditionId,period:v.period,basis:'untreated-direct-room-exchange-not-in-other-loads',dryAirKgS:0,outdoorRelativeHumidity:.7,pressurePa:101325,indoorC:x.rooms[0].design.temperatureC,outdoorC:x.condition.outdoorC,indoorRelativeHumidity:x.rooms[0].design.relativeHumidity,windows:[{openingId:'L01-G',widthM:2,heightM:1.5,effectiveOpeningAreaM2:0}]};
 const a=await openingDelivery(x),r=a.rooms[0],q=r.ventilation.directExchange,t=r.thermalTerminal;
 assert.equal(q.status,'candidate-direct-exchange');assert.equal(r.ventilation.effectiveOpeningAreaM2,0);assert.equal(r.ventilation.naturalFlowM3S,0);
 for(const k of ['dryAirKgS','sensibleW','moistureKgS','latentEnthalpyW','totalEnthalpyW','energyResidualW','moistureResidualKgS'])assert.equal(q[k],0,k);
 near(t.sensibleDemandW,765);near(t.sensibleDemandW,baseline.sensibleDemandW);near(t.water.requiredMassFlowKgS,(765+100)/(4180*5));assert.equal(t.loadScope,'base-plus-explicit-direct-outdoor-exchange');assert.equal(t.status,'candidate-room-duty');assert.deepEqual(a.rooms[1],base.rooms[1]);
 for(const mutate of [
  z=>z.rooms[0].ventilation.directExchange.confirmed=false,
  z=>z.rooms[0].ventilation.directExchange.outdoorRelativeHumidity=null,
  z=>z.rooms[0].ventilation.directExchange.windows[0].widthM=3,
  z=>z.rooms[0].ventilation.directExchange.period='stale',
  z=>z.rooms[0].ventilation.directExchange.dryAirKgS=.05,
  z=>{z.rooms[0].ventilation.windows[0].operation.openingFraction=.5;z.rooms[0].ventilation.directExchange.windows[0].effectiveOpeningAreaM2=.6;z.rooms[0].ventilation.directExchange.dryAirKgS=.05;}
 ]){
  const z=structuredClone(x);mutate(z);const b=await openingDelivery(z);
  assert.equal(b.rooms[0].ventilation.directExchange.status,'blocked');assert.equal(b.rooms[0].ventilation.directExchange.sensibleW,null);assert.equal(b.rooms[0].thermalTerminal.sensibleDemandW,null);assert.deepEqual(b.rooms[1],a.rooms[1]);
 }
 const project=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
 const next={...structuredClone(x),project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-cold-zero-revision'};
 Object.assign(next.rooms[0].ventilation.windows[0].geometry,{widthM:3,clearAreaM2:1.8});
 const stale=await openingDelivery(next);assert.equal(stale.rooms[0].ventilation.directExchange.status,'blocked');assert.equal(stale.rooms[0].thermalTerminal.sensibleDemandW,null);await assert.rejects(verifyOpening(next,a),/stale/);
 next.rooms[0].ventilation.directExchange.windows[0].widthM=3;
 const fresh=await openingDelivery(next),f=fresh.rooms[0];near(f.thermalTerminal.sensibleDemandW,832.5);near(f.thermalTerminal.water.requiredMassFlowKgS,(832.5+100)/(4180*5));assert.equal(f.ventilation.directExchange.sensibleW,0);assert.deepEqual(fresh.rooms[1],a.rooms[1]);await verifyOpening(next,fresh);
 const raw=createDesignProduction({project:next.project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project:next.project});
 schedule.input={basis:{source:S},units:'m',project:null,roomData:[],openingData:[]};schedule.spaceIds=next.rooms.map(r=>r.spaceId);schedule.objectIds=next.project.bim.authoring.openings.map(o=>o.id);raw.tasks.push(schedule);
 const work=normalizeDesignProduction(raw),{project:unused,...mechanical}=next;
 const archive=await createProductionDelivery(work,{roomCoordination:{expectedWorkspaceSHA256:await hashJSON(work),scheduleTaskId:'schedule',mechanical}});
 const file=name=>archive.files.find(f=>f.name==='room-coordination/'+name).content,report=JSON.parse(file('mechanical.json'));
 near(report.rooms[0].thermalTerminal.sensibleDemandW,832.5);assert.equal(report.rooms[0].ventilation.directExchange.sensibleW,0);assert.ok(file('equipment.csv').includes('base-plus-explicit-direct-outdoor-exchange'));assert.ok(file('room-1/system.svg').includes('Direct outdoor exchange'));
 const files=archive.manifest.files.filter(f=>f.name.startsWith('room-coordination/'));for(const item of files)assert.equal(createHash('sha256').update(archive.files.find(f=>f.name===item.name).content).digest('hex'),item.sha256);
 assert.equal(archive.roomCoordination.engineeringApproved,false);
 console.log('cold zero exchange',JSON.stringify({beforeDemandW:t.sensibleDemandW,afterDemandW:f.thermalTerminal.sensibleDemandW,beforeWaterKgS:t.water.requiredMassFlowKgS,afterWaterKgS:f.thermalTerminal.water.requiredMassFlowKgS,exchangeW:q.sensibleW,moistureKgS:q.moistureKgS,energyResidualW:q.energyResidualW,negativeCases:6,staleWindowBlocked:true,otherRoomUnchanged:true,archiveFiles:files.length}));
});

for(const [label,duty,moisture,phase,voltage,current,pf] of [['residential-duty',1250,.00004,'single-phase',230,.8,.85],['office-duty',3100,.00012,'balanced-three-phase',400,1.1,.9]])test('VRF electrical point numeric '+label,async()=>{
 const {assessThermalTerminal:assess}=await import('../../dist/core/hvac/room-thermal-terminal-service.js');
 const identity={projectId:'public-'+label,spaceId:'space'},condition={conditionId:'summer',period:'peak',outdoorC:35},design={temperatureC:25,relativeHumidity:.5},row={spaceId:'space',sensibleW:duty,moistureKgS:moisture},placement={objectId:'unit',systemId:'mechanical'},source='Independent synthetic simultaneous equipment point';
 const raw={confirmed:true,source,objectId:'unit',kind:'vrf-cooling',conditionId:'summer',period:'peak',indoorC:25,outdoorC:35,relativeHumidity:.5,sensibleCapacityW:duty+1000,moistureCapacityKgS:moisture+.0001};
 const t=assess(row,condition,design,raw,placement,identity);assert.equal(t.status,'candidate-room-duty');assert.ok(!Object.hasOwn(t,'electricalPoint'));
 const point={confirmed:true,source,scope:'vrf-indoor-terminal-only',...identity,objectId:'unit',systemId:'mechanical',conditionId:'summer',period:'peak',indoorC:25,outdoorC:35,relativeHumidity:.5,loadScope:t.loadScope,sensibleDemandW:duty,moistureDemandKgS:moisture,sensibleCapacityW:raw.sensibleCapacityW,moistureCapacityKgS:raw.moistureCapacityKgS,equipmentSource:source,phase,voltageV:voltage,currentA:current,powerFactor:pf};
 const run=(r,p=point,i=identity)=>assess(r,condition,design,{...raw,electricalPoint:p},placement,i);
 const first=run(row),e=first.electricalPoint,expected=(phase==='single-phase'?voltage:3*voltage/Math.sqrt(3))*current;
 assert.equal(e.status,'candidate-terminal-electrical-point');near(e.apparentVA,expected);near(e.activeW,expected*pf);assert.equal(e.protectionVerified,false);
 const revised={...row,sensibleW:duty+250};
 assert.equal(run(revised).electricalPoint.issue,'stale-or-mismatched-duty');assert.equal(run(revised).status,'candidate-room-duty');
 assert.equal(run(row,point,{...identity,projectId:'other'}).electricalPoint.issue,'foreign-equipment-or-project');
 for(const bad of [null,{...point,confirmed:false},{...point,period:'old'},{...point,powerFactor:1.1},{...point,currentA:null},{...point,voltageV:null},{...point,objectId:'other'}]){const x=run(row,bad);assert.equal(x.electricalPoint.status,'blocked');assert.equal(x.electricalPoint.activeW,null);assert.equal(x.status,'candidate-room-duty');}
 const newPoint={...point,sensibleDemandW:revised.sensibleW,currentA:current+.2},next=run(revised,newPoint).electricalPoint;
 near(next.activeW,expected/current*(current+.2)*pf);assert.equal(row.sensibleW,duty);
 console.log(JSON.stringify({terminalElectrical:{label,originalDemandW:duty,revisedDemandW:revised.sensibleW,originalVA:e.apparentVA,originalW:e.activeW,revisedW:next.activeW,staleBlocked:true,foreignBlocked:true}}));
});

test('VRF electrical point follows actual authored window revision and room equipment CSV',async()=>{
 const x=await openingFixture();thermalFixture(x,'vrf-cooling');x.rooms[0].ventilation=naturalVentilationFixture();
 const base=await openingDelivery(x),t=base.rooms[0].thermalTerminal,record=x.rooms[0].thermalTerminal;
 const point={confirmed:true,source:S,scope:'vrf-indoor-terminal-only',projectId:x.project.id,spaceId:x.rooms[0].spaceId,objectId:t.placement.objectId,systemId:t.placement.systemId,conditionId:record.conditionId,period:record.period,indoorC:record.indoorC,outdoorC:record.outdoorC,relativeHumidity:record.relativeHumidity,loadScope:t.loadScope,sensibleDemandW:t.sensibleDemandW,moistureDemandKgS:t.moistureDemandKgS,sensibleCapacityW:t.sensibleCapacityW,moistureCapacityKgS:t.moistureCapacityKgS,equipmentSource:t.source,phase:'single-phase',voltageV:230,currentA:.6,powerFactor:.8};
 record.electricalPoint=point;
 const a=await openingDelivery(x);near(a.rooms[0].thermalTerminal.electricalPoint.activeW,110.4);assert.ok(a.equipmentCSV.includes('terminalElectrical_activeW'));assert.deepEqual(a.rooms[1],base.rooms[1]);
 const project=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]),z={...structuredClone(x),project,expectedProjectSHA256:await hashJSON(project),sourceRevision:'public-electric-window-revision'};
 const old=await openingDelivery(z);assert.equal(old.rooms[0].thermalTerminal.electricalPoint.activeW,null);assert.equal(old.rooms[0].thermalTerminal.electricalPoint.issue,'thermal-service-not-ready');assert.deepEqual(old.rooms[1],a.rooms[1]);await assert.rejects(verifyOpening(z,a),/stale/);
 const updated=z.rooms[0].thermalTerminal;updated.sensibleCapacityW=2000;
 const pending=await openingDelivery(z);assert.equal(pending.rooms[0].thermalTerminal.electricalPoint.issue,'stale-or-mismatched-duty');
 Object.assign(updated.electricalPoint,{sensibleCapacityW:2000,sensibleDemandW:pending.rooms[0].thermalTerminal.sensibleDemandW,currentA:.9});
 const b=await openingDelivery(z);near(b.rooms[0].thermalTerminal.sensibleDemandW,1707.5);near(b.rooms[0].thermalTerminal.electricalPoint.activeW,165.6);
 assert.deepEqual(b.rooms[1],a.rooms[1]);await verifyOpening(z,b);assert.equal(x.project.bim.authoring.openings.find(o=>o.id==='L01-G').width,2);
 const report=JSON.parse(b.calculationJSON);near(report.rooms[0].thermalTerminal.electricalPoint.activeW,165.6);assert.equal(b.readyForConstruction,false);
});


test('outdoor-air demand coverage tracks active levels, missing inputs and current occupancy without claiming delivered ventilation',async()=>{
 for(const [purpose,occupants,personRate,areaRate] of [['Synthetic dwelling',3,.004,.0002],['Synthetic office',9,.006,.0003]]){
  const x=await openingFixture();
  for(const r of x.rooms){Object.assign(r.use,{purpose,occupants});Object.assign(r.design,{outdoorM3SPerPerson:personRate,outdoorM3SPerM2:areaRate});}
  x.rooms[0].ventilation=naturalVentilationFixture();
  const a=await openingDelivery(x),v=a.outdoorAirDemandCoverage;
  const demand=occupants*personRate+7.8*4.8*areaRate;
  assert.equal(v.activeRooms,2);assert.equal(v.knownDemandRooms,2);
  near(v.totalMinimumOutdoorM3S,2*demand);
  assert.equal(v.levels.length,2);for(const l of v.levels)near(l.totalMinimumOutdoorM3S,demand);
  assert.equal(v.outdoorAirDeliveryVerified,false);assert.equal(v.wholeBuildingMEPVerified,false);
  assert.deepEqual(JSON.parse(a.calculationJSON).outdoorAirDemandCoverage,v);
  assert.equal(v.roomRows[0].ventilationStrategy,'natural');
  assert.ok(v.roomRows[0].naturalScreeningM3S>0);
  const y=structuredClone(x);y.rooms[0].use.occupants+=1;
  const b=await openingDelivery(y);near(b.outdoorAirDemandCoverage.totalMinimumOutdoorM3S,2*demand+personRate);
  assert.deepEqual(b.outdoorAirDemandCoverage.roomRows[1],v.roomRows[1]);
  await assert.rejects(verifyOpening(y,a),/stale/);
  const changedProject=applyAuthoringCommands(x.project,[{op:'update',collection:'openings',id:'L01-G',changes:{width:3}}]);
  const z={...structuredClone(x),project:changedProject,expectedProjectSHA256:await hashJSON(changedProject),sourceRevision:'public-outdoor-demand-window-revision'};
  const window=await openingDelivery(z);near(window.outdoorAirDemandCoverage.totalMinimumOutdoorM3S,2*demand);
  assert.equal(window.outdoorAirDemandCoverage.roomRows[0].naturalScreeningM3S,null);
  assert.deepEqual(window.outdoorAirDemandCoverage.roomRows[1],v.roomRows[1]);
  await assert.rejects(verifyOpening(z,a),/stale/);
  const missing=structuredClone(x);missing.rooms[0].use.confirmed=false;
  const m=await openingDelivery(missing);assert.equal(m.outdoorAirDemandCoverage.totalMinimumOutdoorM3S,null);
  near(m.outdoorAirDemandCoverage.knownMinimumOutdoorSubtotalM3S,demand);
  assert.equal(m.outdoorAirDemandCoverage.roomRows[0].demandStatus,'missing-demand');
  const subset=structuredClone(x);subset.rooms.shift();
  const p=await openingDelivery(subset);assert.equal(p.outdoorAirDemandCoverage.totalMinimumOutdoorM3S,null);
  near(p.outdoorAirDemandCoverage.knownMinimumOutdoorSubtotalM3S,demand);
  assert.equal(p.outdoorAirDemandCoverage.roomRows[0].demandStatus,'unselected');
 }
});


test('outdoor air supply coverage is non-compensating and preserves unknown room flows',()=>{
 for(const [n,levels,q,d] of [[3,2,.08,.025],[12,3,.16,.055]]){
 const demand=Array.from({length:n},(_,i)=>({spaceId:'R'+i,levelId:'L'+(i%levels),minimumOutdoorM3S:d})),flow=demand.map(x=>({spaceId:x.spaceId,levelId:x.levelId,actualFlowM3S:q}));
 const a=summarizeSolvedOutdoorAir(demand,flow,.4,n*q);near(a.totalOutdoorSupplyM3S,n*q*.4);near(a.totalDemandM3S,n*d);assert.equal(a.allRoomDemandMet,true);
 const b=summarizeSolvedOutdoorAir(demand.map((x,i)=>i?x:{...x,minimumOutdoorM3S:q*.4+.01}),flow,.4,n*q);near(b.roomRows[0].shortfallM3S,.01);assert.equal(b.shortfallRooms,1);assert.deepEqual(b.roomRows.slice(1),a.roomRows.slice(1));assert.equal(b.allRoomDemandMet,false);
 const unknown=summarizeSolvedOutdoorAir(demand,flow,null,n*q);assert.equal(unknown.totalOutdoorSupplyM3S,null);assert.equal(unknown.unknownRooms,n);
 const partial=summarizeSolvedOutdoorAir(demand.map((x,i)=>i?x:{...x,minimumOutdoorM3S:null}),flow.slice(1),.4,n*q);assert.equal(partial.totalDemandM3S,null);assert.equal(partial.totalOutdoorSupplyM3S,null);assert.equal(partial.allRoomDemandMet,false);
 assert.throws(()=>summarizeSolvedOutdoorAir(demand,[...flow,flow[0]],.4,n*q),/duplicate/);assert.throws(()=>summarizeSolvedOutdoorAir(demand,flow,.4,n*q+.1),/balance/);assert.throws(()=>summarizeSolvedOutdoorAir(demand,flow,1.1,n*q),/fraction/);
 }
});

// Unresolved opening geometry must never authorize an apparently clear reservation.
for(const [floors,width,depth] of [[2,8,5],[3,12,7]])test(`reservation waits for source opening dimensions (${floors} levels)`,async()=>{
 const x=await openingFixture(floors,width,depth),sourceHash=await hashJSON(x);
 const offsetM=width-2-2+.2;
 x.rooms[0].terminal.coordination={source:S,confirmed:true,mountingLoadN:120,serviceClearanceM:.5,penetration:{wallId:'L01-W0',offsetM,bottomM:1,widthM:.2,heightM:.2}};
 const initial=await openingDelivery(x);assert.equal(initial.rooms[0].terminal.penetration,null);assert.ok(initial.rooms[0].terminal.coordinationIssues.includes('overlapping-opening'));
 const raw=structuredClone(x.project);delete raw.bim.authoring.openings.find(o=>o.id==='L01-G').width;
 const pending={...x,project:raw,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(raw)),sourceRevision:'synthetic-missing-opening-width'};
 const result=await openingDelivery(pending),r=result.rooms[0];
 assert.equal(r.sensibleW,null);assert.equal(r.terminal.penetration,null);assert.ok(r.terminal.coordinationIssues.includes('unresolved-host-opening-dimensions'));
 assert.deepEqual(result.rooms.slice(1),initial.rooms.slice(1));await assert.rejects(verifyOpening(pending,initial),/stale/);
 const repaired=structuredClone(raw);repaired.bim.authoring.openings.find(o=>o.id==='L01-G').width=1;
 const next={...pending,project:repaired,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(repaired)),sourceRevision:'synthetic-confirmed-opening-width'};
 const fresh=await openingDelivery(next);assert.deepEqual(fresh.rooms[0].terminal.penetration,x.rooms[0].terminal.coordination.penetration);
 assert.ok(Number.isFinite(fresh.rooms[0].sensibleW));assert.deepEqual(fresh.rooms.slice(1),initial.rooms.slice(1));await assert.rejects(verifyOpening(next,result),/stale/);await verifyOpening(next,fresh);
 // Missing geometry on a different wall may block the heat calculation, but not this reservation.
 const unrelated=structuredClone(repaired);delete unrelated.bim.authoring.openings.find(o=>o.id==='L01-D').width;
 const other=await openingDelivery({...next,project:unrelated,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(unrelated))});
 assert.deepEqual(other.rooms[0].terminal.penetration,fresh.rooms[0].terminal.penetration);assert.equal(other.rooms[0].sensibleW,null);
 const original=structuredClone(x);delete original.rooms[0].terminal.coordination;assert.equal(await hashJSON(original),sourceHash);
 console.log(JSON.stringify({floors,width,depth,initial:initial.rooms[0].terminal.coordinationIssues,pending:r.terminal.coordinationIssues,restored:fresh.rooms[0].terminal.penetration,unaffected:floors-1,sensibleW:fresh.rooms[0].sensibleW}));
});

// A defaulted window location cannot be used as evidence that a reservation is clear.
for(const [floors,width,depth] of [[2,8,5],[3,12,7]])test(`reservation waits for source opening placement (${floors} levels)`,async()=>{
 for(const field of ['offset','sill']){
  const x=await openingFixture(floors,width,depth);
  const request={wallId:'L01-W0',offsetM:width-4+.2,bottomM:field==='sill'?1.6:1,widthM:.2,heightM:.2};
  x.rooms[0].terminal.coordination={source:S,confirmed:true,mountingLoadN:120,serviceClearanceM:.5,penetration:request};
  const initial=await openingDelivery(x);
  assert.equal(initial.rooms[0].terminal.penetration,null);
  assert.ok(initial.rooms[0].terminal.coordinationIssues.includes('overlapping-opening'));
  const raw=structuredClone(x.project);
  delete raw.bim.authoring.openings.find(o=>o.id==='L01-G')[field];
  const rawHash=await hashJSON(raw);
  const pending={...x,project:raw,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(raw)),sourceRevision:'synthetic-missing-opening-'+field};
  const r=await openingDelivery(pending);
  assert.equal(r.rooms[0].terminal.penetration,null);
  assert.ok(r.rooms[0].terminal.coordinationIssues.includes('unresolved-host-opening-placement'));
  const pendingWindow=r.rooms[0].windows.find(o=>o.openingId==='L01-G');
  assert.equal(pendingWindow.placementStatus,'unresolved-source-placement');
  assert.equal(pendingWindow.segmentM,null);
  assert.equal(pendingWindow[field==='offset'?'offsetM':'sillM'],null);
  assert.equal(pendingWindow.areaM2,3);
  // Independent steady wall conduction + solar + internal gain; placement
  // changes neither sourced area nor the declared whole-window irradiance.
  const expectedW=((2*(width+depth)*3-3-2)*.5+3*2+2*1.5)*10+3*.4*350+6*75+150;
  near(r.rooms[0].sensibleW,expectedW);
  near(r.rooms[0].sensibleW,initial.rooms[0].sensibleW);
  assert.equal(r.rooms[0].status,'incomplete');
  assert.ok(r.rooms[0].issues.some(i=>i.objectId==='L01-G'&&i.code==='missing-source-placement'));
  assert.ok(!r.sheets[0].planSVG.includes('data-id="L01-G"'));
  assert.ok(r.sheets[0].planSVG.includes('Unlocated openings: 1'));
  assert.deepEqual(JSON.parse(r.calculationJSON).rooms[0].windows[0],pendingWindow);
  assert.deepEqual(r.rooms.slice(1),initial.rooms.slice(1));
  await assert.rejects(verifyOpening(pending,initial),/stale/);
  const repaired=structuredClone(raw);
  repaired.bim.authoring.openings.find(o=>o.id==='L01-G')[field]=0;
  const next={...pending,project:repaired,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(repaired)),sourceRevision:'synthetic-explicit-zero-'+field};
  const fresh=await openingDelivery(next);
  assert.deepEqual(fresh.rooms[0].terminal.penetration,request);
  assert.ok(Array.isArray(fresh.rooms[0].windows[0].segmentM));
  assert.ok(!fresh.rooms[0].windows[0].placementStatus);
  assert.ok(fresh.sheets[0].planSVG.includes('data-id="L01-G"'));
  assert.ok(!fresh.sheets[0].planSVG.includes('Unlocated openings:'));
  near(fresh.rooms[0].sensibleW,expectedW);
  assert.deepEqual(fresh.rooms.slice(1),initial.rooms.slice(1));
  await assert.rejects(verifyOpening(next,r),/stale/);
  await verifyOpening(next,fresh);
  assert.equal(await hashJSON(raw),rawHash);
 }
});
