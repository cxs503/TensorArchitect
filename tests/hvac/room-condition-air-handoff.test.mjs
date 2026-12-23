import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {draftFanDuctLossEvidence} from '../../dist/core/project-tasks/fan-tree-production.js';
import {buildRoomConditionBatch} from '../../dist/core/hvac/room-condition-batch.js';
import {buildRoomConditionAirHandoff as solve,verifyRoomConditionAirHandoff as verify} from '../../dist/core/hvac/room-condition-air-handoff.js';
const S='Public synthetic assumptions only';
const state=(t,rh)=>{const p=rh*610.94*Math.exp(17.625*t/(243.04+t)),w=.621945*p/(101325-p);return {w,v:287.055*(t+273.15)/(101325-p),h:1006*t+w*(2501000+1860*t)};};
const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
const a=state(14,.65),b=state(26,.55),o=state(32,.6);
const near=(x,y)=>assert.ok(Math.abs(x-y)<=1e-8*Math.max(1,Math.abs(y)),`${x} != ${y}`);
async function fixture(floorCount=4){
 const p=createBuildingProject({floorCount});p.schemaVersion=2;p.bim=emptyBimData();const building=p.buildings[0],systemId='SYS-AIR',returnSystemId='SYS-RETURN';p.bim.systems=[systemId,returnSystemId].map(id=>({id,name:id,discipline:'mechanical',description:S}));
 const add=(id,category,geometry,levelId,sys=systemId)=>p.bim.elements.push({id,name:id,category,levelId,typeId:null,materialId:null,systemId:sys,phase:'new',locked:false,description:S,classification:null,properties:[],geometry});
 const box=(x,y)=>({kind:'box',x,y,z:2,width:.4,depth:.4,height:.4,rotation:0});
 const world=(p,l)=>[p[0]+building.x,p[1]+building.y,p[2]+l.elevation],ducts=[],terminals=[],rooms=[],rd=[],returns=[];
 const seg=(id,parentId,start,end,l,lossK)=>{add(id,'duct',{kind:'segment',start,end,section:'rectangle',width:.6,height:.4,wallThickness:.01},l.id);ducts.push({id,parentId,direction:'start-to-end',lossK,minFlowM3S:0,maxFlowM3S:10,source:S});};
 const ret=(id,downstreamId,start,end,l)=>{add(id,'duct',{kind:'segment',start,end,section:'rectangle',width:1,height:.6,wallThickness:.01},l.id,returnSystemId);rd.push({id,downstreamId,direction:'start-to-end',maximumVelocityMS:20,source:S});};
 const l0=p.levels[0],start=[.9,.7,2.2],j=[1.5,.7,2.2],rj=[1.5,1.7,2.2],rp=[.9,1.7,2.2];add('fan','equipment',box(.5,.5),l0.id);seg('trunk','fan',start,j,l0,5);add('collector','equipment',box(.5,1.5),l0.id,returnSystemId);ret('rt','collector',rj,rp,l0);
 for(const [i,l] of p.levels.entries()){
  const parent=i?'riser'+i:'trunk',rparent=i?'rr'+i:'rt';if(i){const prev=p.levels[i-1],dz=l.elevation-prev.elevation;seg(parent,i===1?'trunk':'riser'+(i-1),j,[j[0],j[1],j[2]+dz],prev,3);ret(rparent,i===1?'rt':'rr'+(i-1),rj,[rj[0],rj[1],rj[2]-dz],l);}
  for(const r of p.spaces.filter(r=>r.levelId===l.id)){
   const n=rooms.length,t='t'+n,d='d'+n,x=r.x+r.width/2-.2,y=r.y+r.depth/2-.2,port=[x,y+.2,2.2],rport=[x+.9,y+.2,2.2];add(t,'equipment',box(x,y),l.id);seg(d,parent,j,port,l,1000);terminals.push({id:t,ductId:d,portM:world(port,l),portSource:S,lossK:1000,minFlowM3S:0,maxFlowM3S:10,requiredFlowM3S:.01,source:S,limitSource:S});add('re'+n,'equipment',box(x+.5,y),l.id,returnSystemId);ret('rd'+n,rparent,rport,rj,l);returns.push({spaceId:r.id,objectId:'re'+n,ductId:'rd'+n,portM:world(rport,l),portSource:S,mappingSource:S});rooms.push({spaceId:r.id,terminalId:t,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'outside',conductanceWK:10,temperatureC:34,source:S}],internalSensibleW:100,moistureKgS:.00001,loadSource:S,minimumSupplyM3S:.01,minimumSupplySource:S,mappingSource:S});
  }
 }
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project),fanInput={project,expectedProjectSHA256,systemId,geometrySource:S,topologySource:S,fan:{objectId:'fan',portM:world(start,l0),portSource:S,basis:'fixed-speed-common-total-pressure',densityKgM3:(1+a.w)/a.v,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:.6},{flowM3S:10,totalPressurePa:100,totalEfficiency:.6}]},ducts,terminals};
 for(const e of await draftFanDuctLossEvidence(fanInput))ducts.find(d=>d.id===e.id).lossEvidence={kind:'external-prescription',basisSHA256:e.basisSHA256,reviewRecord:S};
 const batchInput={project,expectedProjectSHA256,conditions:['base','peak'].map(conditionId=>({conditionId,conditionSource:S,supply,rooms:rooms.map(r=>({...structuredClone(r),internalSensibleW:conditionId==='peak'?200:100}))}))};
 const airInput={returnRoute:{returnSystemId,collector:{objectId:'collector',portM:world(rp,l0),portSource:S},ducts:rd,returns,geometrySource:S},outdoor:{temperatureC:32,relativeHumidity:.6,source:S},outdoorFraction:.2,outdoorFractionSource:S,roomOutdoorLimits:rooms.map(r=>({spaceId:r.spaceId,minimumOutdoorDryAirKgS:.001,source:S})),minimumCoilTemperatureC:2,minimumCoilTemperatureSource:S,capacityCandidates:[{id:'capacity',fanObjectId:'fan',maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:S}]};
 return {fanHandoffInput:{batchInput,batchReceipt:await buildRoomConditionBatch(batchInput),fanConditions:['base','peak'].map(conditionId=>({conditionId,fanInput:structuredClone(fanInput)}))},airConditions:['base','peak'].map(conditionId=>({conditionId,airInput:structuredClone(airInput)}))};
}
test('four floors, same service, dry-air/water/energy independent checks',async()=>{
 const x=await fixture(),y=await solve(x);for(const c of y.conditions){assert.equal(c.status,'calculated',c.reason??JSON.stringify(c.airDelivery?.issues));const r=c.airDelivery.results,d=r.coilDuty;assert.equal(r.returnRooms.length,44);assert.equal(r.returnSegments.length,48);assert.equal(r.returnSegments.filter(s=>s.id.startsWith('rr')).length,3);assert.ok(r.boundaryChecks.every(v=>v.status==='pass-given-inputs'));const m=c.fanDelivery.results.fan.analysis.fan.operatingPoint.flowM3S/a.v;near(d.m,m);near(d.outdoorDryAirKgS,.2*m);near(d.mixedAir.humidityRatio,.2*o.w+.8*b.w);near(d.mixedAir.enthalpyJPerKgDryAir,.2*o.h+.8*b.h);near(d.coil.condensateKgS,m*(d.mixedAir.humidityRatio-a.w));near(d.coil.coolingW-d.coil.reheatW+d.coil.condensateKgS*4180*d.coil.coilTemperatureC,m*(d.mixedAir.enthalpyJPerKgDryAir-a.h));assert.equal(c.airDelivery.readyForConstruction,false);console.log(JSON.stringify({condition:c.conditionId,rooms:44,returnDucts:48,m,outdoor:d.outdoorDryAirKgS,coolingW:d.coil.coolingW,reheatW:d.coil.reheatW,condensateKgS:d.coil.condensateKgS}));}
});
test('missing air input and missing room isolate the affected condition',async()=>{
 const x=await fixture();x.airConditions.shift();let y=await solve(x);assert.equal(y.conditions[0].status,'blocked-air-input');assert.equal(y.conditions[0].fanStatus,'calculated');assert.equal(y.conditions[1].status,'calculated');delete x.fanHandoffInput.batchInput.conditions[0].rooms[0].boundaries;x.fanHandoffInput.batchReceipt=await buildRoomConditionBatch(x.fanHandoffInput.batchInput);y=await solve(x);assert.equal(y.conditions[0].status,'blocked-room-coverage');assert.equal(y.conditions[0].coverage.loadCalculated,43);assert.equal(y.conditions[1].status,'calculated');
});
test('revised outdoor fraction recomputes and old receipt is rejected; no cross-condition failure',async()=>{
 const x=await fixture(),y=await solve(x);x.airConditions[0].airInput.outdoorFraction=.3;const z=await solve(x);near(z.conditions[0].airDelivery.results.coilDuty.outdoorDryAirKgS,.3*z.conditions[0].airDelivery.results.coilDuty.m);assert.notEqual(z.association.airHandoffInputSHA256,y.association.airHandoffInputSHA256);await assert.rejects(()=>verify(x,y),/stale/);x.airConditions[0].airInput.roomOutdoorLimits.pop();const blocked=await solve(x);assert.equal(blocked.conditions[0].status,'blocked-air-input');assert.equal(blocked.conditions[1].status,'calculated');
});

// Continue the same four-floor fixture, preserving its partly shared risers.
import {buildRoomConditionReturnPressure as pressure,verifyRoomConditionReturnPressure as verifyPressure,buildRoomConditionReturnPressureSchedules as pressureSchedules} from '../../dist/core/hvac/room-condition-return-pressure.js';
async function pressureFixture(floorCount=4,speedRatio=null){
 const airHandoffInput=await fixture(floorCount);
 if(speedRatio!==null)Object.assign(airHandoffInput.fanHandoffInput.fanConditions[0],{fanSpeedRatio:speedRatio,fanSpeedSource:S});
 const y=await solve(airHandoffInput);
 for(const c of y.conditions)assert.equal(c.status,'calculated',c.reason??JSON.stringify(c.airDelivery?.issues));
 return {airHandoffInput,pressureConditions:y.conditions.map(c=>{const r=c.airDelivery.results,h=new Map(r.association.returnObjectHashes.map(x=>[x.objectId,x.sha256]));return {conditionId:c.conditionId,pressureInput:{returnInputSHA256:r.association.returnInputSHA256,ductConditions:r.returnSegments.map(s=>({id:s.id,objectSHA256:h.get(s.id),minFlowM3S:0,maxFlowM3S:10,darcyFactor:.02,localK:.3,source:S})),terminalConditions:r.returnRooms.map(s=>({id:s.objectId,objectSHA256:h.get(s.objectId),minFlowM3S:0,maxFlowM3S:10,resistancePaPerM6S2:100,source:S})),availablePressurePa:1000,pressureSource:S}};})};
}
test('same four-floor duty, independent return duct/path losses and editable schedules',async()=>{
 const x=await pressureFixture(),y=await pressure(x),rho=(1+b.w)/b.v,A=.98*.58,D=2*.98*.58/(.98+.58);
 for(const c of y.conditions){assert.equal(c.status,'calculated',c.reason??JSON.stringify(c.pressureDelivery?.issues));const p=c.pressureDelivery.results,byId=new Map(p.pressureSegments.map(s=>[s.id,s]));assert.equal(byId.size,48);assert.equal(p.pressurePaths.length,44);
  for(const s of p.pressureSegments){const g=x.airHandoffInput.fanHandoffInput.batchInput.project.bim.elements.find(e=>e.id===s.id).geometry,L=Math.hypot(...g.end.map((v,i)=>v-g.start[i])),q=p.pressurePaths.filter(t=>t.pathIds.includes(s.id)).reduce((sum,t)=>sum+t.returnFlowM3S,0);near(s.flowM3S,q);near(s.designLossPa,(.02*L/D+.3)*rho/2*(q/A)**2);}
  for(const t of p.pressurePaths)near(t.requiredPressurePa,100*t.returnFlowM3S**2+t.pathIds.reduce((sum,k)=>sum+byId.get(k).designLossPa,0));
  near(p.pressureBudget.criticalRequiredPressurePa,Math.max(...p.pressurePaths.map(t=>t.requiredPressurePa)));console.log('return pressure reference',JSON.stringify({condition:c.conditionId,paths:p.pressurePaths.length,ducts:byId.size,criticalPa:p.pressureBudget.criticalRequiredPressurePa,availablePa:p.pressureBudget.availablePressurePa}));
 }
 const tables=await pressureSchedules(x,y);assert.equal(tables.pathsCSV.trim().split('\r\n').length,89);assert.equal(tables.ductsCSV.trim().split('\r\n').length,97);assert.equal(tables.summaryCSV.trim().split('\r\n').length,3);assert.equal(tables.readyForConstruction,false);
});
test('pressure revision, insufficient suction and missing conditions stay isolated',async()=>{
 const x=await pressureFixture(),y=await pressure(x);x.pressureConditions[0].pressureInput.availablePressurePa=0;const z=await pressure(x);assert.equal(z.conditions[0].status,'requires-correction');assert.equal(z.conditions[1].status,'calculated');assert.ok(z.conditions[0].pressureDelivery.results.pressurePaths.every(t=>t.status==='not-demonstrated'));await assert.rejects(()=>verifyPressure(x,y),/stale/);
 x.pressureConditions[0].pressureInput.returnInputSHA256='stale';let w=await pressure(x);assert.equal(w.conditions[0].status,'blocked-pressure-input');assert.ok(w.conditions[0].airDelivery);assert.equal(w.conditions[1].status,'calculated');x.pressureConditions.shift();w=await pressure(x);assert.equal(w.conditions[0].status,'blocked-pressure-input');const tables=await pressureSchedules(x,w);assert.equal(tables.pathsCSV.trim().split('\r\n').length,89);assert.equal(tables.ductsCSV.trim().split('\r\n').length,49);assert.equal((tables.pathsCSV.match(/not-calculated/g)??[]).length,44);
});

test('air handoff snapshots the whole input before asynchronous calculation',async()=>{
 const x=await fixture(),original=structuredClone(x),expected=await solve(original);
 const pending=solve(x);x.airConditions[0].airInput.outdoorFraction=.3;
 const y=await pending;
 assert.equal(y.association.airHandoffInputSHA256,await hashJSON(original));
 assert.equal(await hashJSON(y),await hashJSON(expected));
 const z=await solve(x);assert.notEqual(z.association.airHandoffInputSHA256,y.association.airHandoffInputSHA256);
 for(const [r,fraction] of [[y,.2],[z,.3]]){const c=r.conditions[0],d=c.airDelivery.results.coilDuty;assert.equal(c.status,'calculated');assert.equal(c.airDelivery.results.returnRooms.length,44);assert.equal(c.airDelivery.results.returnSegments.length,48);near(d.outdoorDryAirKgS,fraction*d.m);near(d.mixedAir.humidityRatio,fraction*o.w+(1-fraction)*b.w);near(d.coil.condensateKgS,d.m*(d.mixedAir.humidityRatio-a.w));near(d.coil.coolingW-d.coil.reheatW+d.coil.condensateKgS*4180*d.coil.coilTemperatureC,d.m*(d.mixedAir.enthalpyJPerKgDryAir-a.h));console.log('air snapshot physical reference',JSON.stringify({fraction,dryAirKgS:d.m,outdoorDryAirKgS:d.outdoorDryAirKgS,coolingW:d.coil.coolingW,reheatW:d.coil.reheatW,condensateKgS:d.coil.condensateKgS}));}
 assert.equal(await hashJSON(y.conditions[1]),await hashJSON(z.conditions[1]));await assert.rejects(()=>verify(x,y),/stale/);
});
test('air receipt cannot be repaired by asynchronous caller mutation',async()=>{
 const x=await fixture(),valid=await solve(x),bad=structuredClone(valid);bad.association.airHandoffInputSHA256='tampered';
 const pending=verify(x,bad);bad.association.airHandoffInputSHA256=valid.association.airHandoffInputSHA256;
 await assert.rejects(()=>pending,/stale/);const accepted=await verify(x,valid);assert.equal(await hashJSON(accepted),await hashJSON(valid));
});

// WP-012: same current air-service replay drives a bounded cooling unit and resistance reheat.
import {buildRoomAirAnnualCoolingAccount as annualCool,verifyRoomAirAnnualCoolingAccount as verifyCool,buildRoomAirAnnualCoolingSchedules as coolSchedules} from '../../dist/core/energy/room-air-cooling-duty.js';
const coolingCOP=(t,p)=>4-.03*(t-20)+.8*p+.01*(t-20)*p;
async function coolingFixture(year=2028){
 const airHandoffInput=await fixture(),f=airHandoffInput.fanHandoffInput,p=structuredClone(f.batchInput.project),plantSystemId='SYS-COOLING';
 p.bim.systems.push({id:plantSystemId,name:plantSystemId,discipline:'mechanical',description:S});
 for(const [i,id] of ['cooler','reheater'].entries())p.bim.elements.push({id,name:id,category:'equipment',levelId:p.levels[0].id,typeId:null,materialId:null,systemId:plantSystemId,phase:'new',locked:false,description:S,classification:null,properties:[],geometry:{kind:'box',x:3+i,y:2,z:2,width:.4,depth:.4,height:.4,rotation:0}});
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project);Object.assign(f.batchInput,{project,expectedProjectSHA256});f.batchReceipt=await buildRoomConditionBatch(f.batchInput);
 for(const c of f.fanConditions)Object.assign(c.fanInput,{project,expectedProjectSHA256});
 airHandoffInput.airConditions[1].airInput.outdoorFraction=.3;
 const airHandoffReceipt=await solve(airHandoffInput);assert.ok(airHandoffReceipt.conditions.every(c=>c.status==='calculated'),JSON.stringify(airHandoffReceipt.conditions.map(c=>[c.status,c.reason,c.airDelivery?.issues])));
 const n=(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/3600000,partLoadFractions=[.1,.5,1];
 return {airHandoffInput,airHandoffReceipt,binding:{airSystemId:'SYS-AIR',fanObjectId:'fan',plantSystemId,coolingObjectId:'cooler',reheatObjectId:'reheater',boundary:'air-cooled-unit-running-input-plus-explicit-auxiliary-and-resistance-reheat-excludes-air-system-fans-and-space-heating',source:S},equipment:{id:'cooler',source:S,powerBoundary:'unit-running-electric-input',partLoadFractions,temperatureRows:[20,40].map(ambientC=>({ambientC,availableCoolingKW:220-(ambientC-20),cop:partLoadFractions.map(q=>coolingCOP(ambientC,q))}))},reheat:{objectId:'reheater',maximumUsefulKW:50,efficiency:.95,source:S},conditions:[{conditionId:'base',auxiliaryKW:.2,source:S},{conditionId:'peak',auxiliaryKW:.3,source:S}],yearUTC:year,scheduleSource:S,conditionIdsByHour:Array.from({length:n},(_,i)=>i<n/2?'base':'peak')};
}
test('four-floor coil loads drive 8784 UTC hours of compressor, reheat and explicit auxiliary electricity',async()=>{
 const x=await coolingFixture(),r=await annualCool(x),h=r.coverage.expectedHours/2;assert.equal(r.coverage.metHours,8784);assert.equal(r.association.projectSHA256,x.airHandoffReceipt.association.projectSHA256);assert.equal(r.association.coolingObjectId,'cooler');let total=0,comp=0,reheat=0;
 for(const [i,c] of r.conditions.entries()){
  const d=x.airHandoffReceipt.conditions[i].airDelivery.results.coilDuty,m=d.m,f=i?.3:.2;
  const q=d.coil.coolingW/1000,rh=d.coil.reheatW/1000,refCOP=coolingCOP(32,q/208);near(c.coolingDemandKW,q);near(c.reheatDemandKW,rh);near(c.condensateKgS,m*(f*o.w+(1-f)*b.w-a.w));near(c.performance.capacityKW,208);near(c.performance.effectiveCOP,refCOP);near(c.coolingElectricKW,q/refCOP);near(c.reheatElectricKW,rh/.95);near(c.totalElectricKW,q/refCOP+rh/.95+x.conditions[i].auxiliaryKW);comp+=h*q/refCOP;reheat+=h*rh/.95;total+=h*(q/refCOP+rh/.95+x.conditions[i].auxiliaryKW);
  console.log('cooling condition',JSON.stringify({condition:c.conditionId,rooms:c.coverage.expectedRooms,coolingKW:q,reheatKW:rh,condensateKgS:c.condensateKgS,cop:refCOP,compressorKW:c.coolingElectricKW,reheatElectricKW:c.reheatElectricKW,totalKW:c.totalElectricKW}));
 }
 near(r.totals.coolingElectricKWh.annualKWh,comp);near(r.totals.reheatElectricKWh.annualKWh,reheat);near(r.totals.totalElectricKWh.annualKWh,total);near(r.serviceQualifiedAnnualKWh,total);assert.equal(r.hourly.at(-1).hourUTC,'2028-12-31T23:00:00.000Z');const tables=await coolSchedules(x,r);assert.equal(tables.hourlyCSV.trim().split('\r\n').length,8785);assert.equal(tables.engineeringApproved,false);console.log('cooling annual reference',JSON.stringify({coverage:r.coverage,totals:r.totals,csvBytes:new TextEncoder().encode(tables.hourlyCSV).length}));
});
test('capacity-limited candidate keeps compressor electricity, unknown reheat, missing hour and stale replay',async()=>{
 const x=await coolingFixture(2027),r=await annualCool(x);for(const v of x.equipment.temperatureRows)v.availableCoolingKW=182-(v.ambientC-20);const z=await annualCool(x);assert.equal(z.coverage.metHours,4380);assert.equal(z.coverage.unmetHours,4380);near(z.conditions[1].performance.capacityKW,170);near(z.conditions[1].performance.unmetCoolingKW,z.conditions[1].coolingDemandKW-170);near(z.conditions[1].coolingElectricKW,170/coolingCOP(32,1));assert.equal(z.conditions[1].reheatElectricKW,null);assert.equal(z.totals.coolingElectricKWh.knownHours,8760);assert.equal(z.totals.totalElectricKWh.knownHours,4380);assert.equal(z.totals.totalElectricKWh.annualKWh,null);assert.equal(z.serviceQualifiedAnnualKWh,null);await assert.rejects(()=>verifyCool(x,r),/stale/);
 x.conditionIdsByHour[0]=null;x.conditions.shift();const m=await annualCool(x);assert.equal(m.totals.coolingElectricKWh.knownHours,8759);assert.equal(m.totals.totalElectricKWh.knownHours,0);assert.equal(m.totals.totalElectricKWh.knownSubtotalKWh,null);assert.equal(m.hourly[0].coolingElectricKWh,null);assert.equal(m.conditions[0].reason,'missing-auxiliary-duty');console.log('cooling negative reference',JSON.stringify({capacityLimited:z.coverage,totals:z.totals,missing:m.coverage,missingTotals:m.totals}));
 const bad=structuredClone(x);bad.binding.coolingObjectId='fan';await assert.rejects(()=>annualCool(bad),/distinct/);const wrong=structuredClone(x);wrong.airHandoffInput.airConditions[0].airInput.outdoorFraction=.3;await assert.rejects(()=>annualCool(wrong),/stale/);
});

// WP-012: one current fan/air receipt, heating plant and cooling/reheat ledger.
import {buildRoomHydronicHeatingHandoff} from '../../dist/core/energy/room-hydronic-heating-handoff.js';
import {buildRoomConditionAnnualFanAccount} from '../../dist/core/hvac/room-condition-fan-handoff.js';
import {accountRoomHeatingAnnualCarbon,buildRoomHeatingAnnualCarbonPackage,verifyRoomHeatingAnnualCarbonPackage} from '../../dist/core/energy/room-heating-annual-carbon.js';
async function allHVACFixture(year){
 const c=await coolingFixture(year),f=c.airHandoffInput.fanHandoffInput,p=structuredClone(f.batchInput.project),systemId='SYS-HEATING';
 p.bim.systems.push({id:systemId,name:systemId,discipline:'mechanical',description:S});
 for(const [i,id] of ['hcoil','hpump','hsource'].entries())p.bim.elements.push({id,name:id,category:'equipment',levelId:p.levels[0].id,typeId:null,materialId:null,systemId,phase:'new',locked:false,description:S,classification:null,properties:[],geometry:{kind:'box',x:5+i,y:2,z:1,width:.4,depth:.4,height:.4,rotation:0}});
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project);
 Object.assign(f.batchInput,{project,expectedProjectSHA256});f.batchReceipt=await buildRoomConditionBatch(f.batchInput);
 for(const v of f.fanConditions)Object.assign(v.fanInput,{project,expectedProjectSHA256});
 c.airHandoffReceipt=await solve(c.airHandoffInput);
 const fan={handoffInput:f,yearUTC:year,systemId:'SYS-AIR',fanObjectId:'fan',scheduleSource:S,conditionIdsByHour:[...c.conditionIdsByHour],driveConditions:['base','peak'].map(conditionId=>({conditionId,efficiency:.9,source:S}))};
 const rooms=project.spaces.map(r=>({spaceId:r.id,temperatureC:20,relativeHumidity:.5,stateSource:S,boundaries:[{id:'outside',conductanceWK:10,temperatureC:0,source:S}],internalSensibleW:0,moistureKgS:0,loadSource:S}));
 const batchInput={project,expectedProjectSHA256,conditions:[{conditionId:'heat',conditionSource:S,supply:null,rooms},{conditionId:'idle',conditionSource:S,supply:null,rooms:rooms.map(r=>({...structuredClone(r),boundaries:[{...r.boundaries[0],temperatureC:20}]}))}]};
 const plant={basis:'single-coil-regulated-loop-electric-heat-pump',coil:{airCpJKgK:1000,waterCpJKgK:4180,maxWaterMassFlowKgS:.8,uaWK:1500,airSource:S,waterSource:S,uaSource:S},fluid:{densityKgM3:998,source:S},pump:{network:{terminalDifferentialPa:20000,quadraticPaPerFlowSquared:2e10,source:S},equipment:{curve:[.000001,.002].map(flowM3S=>({flowM3S,maximumDifferentialPa:100000,wireToWaterEfficiencyAtRequiredDuty:.6})),curveSource:S,runningAuxiliaryW:2,offStandbyW:3,availableElectricW:500,electricSource:S}},heatPump:{source:S,powerBoundary:'running-unit-electric-excludes-external-auxiliary',ambientC:[-10,10],waterC:[40,60],fractions:[.05,1],grid:[-10,10].map(()=>[40,60].map(()=>({capacityKW:30,cop:[3,3]}))),offKW:.02,auxiliaryKW:.1,auxiliarySource:S},boundary:{basis:'net-additional-water-heat-after-pump-heat-disjoint-electric-boundaries',source:S}};
 const h={batchInput,batchReceipt:await buildRoomConditionBatch(batchInput),binding:{systemId,coilId:'hcoil',pumpId:'hpump',heatPumpId:'hsource',source:S,airBoundary:'steady-recirculation-only-no-air-side-loss'},plant,conditions:['heat','idle'].map(conditionId=>({conditionId,durationS:3600,supplyWaterC:50,ambientC:0,netAdditionalHeatW:conditionId==='heat'?100:0,source:S,additionalHeatSource:S,roomFlows:rooms.map(r=>({spaceId:r.spaceId,massFlowKgS:.02,source:S}))}))};
 const n=c.conditionIdsByHour.length,start=Date.UTC(year,0,1),stamp=i=>new Date(start+i*3600000).toISOString();
 const accounting={format:'tensorarchitect-operational-energy',schemaVersion:1,id:'joint-hvac',name:S,basis:{source:S},boundary:{floorAreaM2:2000,areaSource:S,weatherKey:'synthetic',weatherSource:S,useProfileKey:'synthetic',useProfileSource:S,thermalServiceKey:'synthetic',thermalServiceSource:S},period:{start:stamp(0),end:stamp(n)},systems:{heating:{carrier:'electricity',source:S},cooling:{carrier:'electricity',source:S},photovoltaic:{maximumExportKW:2,source:S}},steps:c.conditionIdsByHour.map((_,i)=>({id:'h'+i,start:stamp(i),end:stamp(i+1),source:S,heatingDemandKW:0,coolingDemandKW:0,heatingPerformanceRatio:1,coolingPerformanceRatio:1,performanceSource:S,electricLoadsKW:{fans:0,pumps:0,lighting:1,equipment:.75,other:.25},pvGenerationKW:i%2?80:10,gridCarbonKgCO2ePerKWh:.4,districtHeatCarbonKgCO2ePerKWh:0,carbonFactorSource:S}))};
 return {basis:'base-excludes-all-current-heating-pump-fan-cooling-reheat-and-auxiliary-electricity',boundarySource:S,expectedProjectSHA256,handoffInput:h,handoffReceipt:await buildRoomHydronicHeatingHandoff(h),yearUTC:year,scheduleSource:S,conditionIdsByHour:Array.from({length:n},(_,i)=>i%2?'idle':'heat'),accounting,fanDuty:{annualInput:fan,annualReceipt:await buildRoomConditionAnnualFanAccount(fan)},coolingDuty:{annualInput:c,annualReceipt:await annualCool(c)}};
}
test('one same-revision full HVAC ledger: cooling, reheat, heating, pump, fan and one PV allocation',async()=>{
 const x=await allHVACFixture(2028),r=await accountRoomHeatingAnnualCarbon(x),n=8784;assert.equal(r.summary.complete,true);assert.equal(r.summary.allAccountedCoolingServiceMet,true);assert.equal(r.summary.allAccountedFanCoolingConditionsAligned,true);assert.equal(r.summary.thermalServiceCouplingVerified,false);
 const sums={electricDemandKWh:0,gridImportKWh:0,pvSelfUseKWh:0,operationalKgCO2e:0,coolingElectricityKWh:0};
 for(const [i,v] of r.rows.entries()){
  const c=x.coolingDuty.annualInput.airHandoffReceipt.conditions[i<n/2?0:1].airDelivery.results.coilDuty,q=c.coil.coolingW/1000,ce=q/coolingCOP(32,q/208),re=c.coil.reheatW/950,aux=i<n/2?.2:.3;
  const hp=i%2?.02:8.9/3+.1,fan=x.fanDuty.annualReceipt.hourly[i].fanKWh,pump=x.handoffReceipt.conditions[i%2].duty.ledger.pumpElectricKWh;
  const demand=2+hp+pump+fan+ce+re+aux,pv=i%2?80:10,grid=Math.max(0,demand-pv);
  near(v.coolingElectricKWh,ce);near(v.reheatElectricKWh,re);near(v.coolingTotalKWh,ce+re+aux);near(v.heatPumpKWh,hp);near(v.fanKWh,fan);near(v.gridImportKWh,grid);near(v.operationalKgCO2e,grid*.4);
  sums.electricDemandKWh+=demand;sums.gridImportKWh+=grid;sums.pvSelfUseKWh+=Math.min(pv,demand);sums.operationalKgCO2e+=grid*.4;sums.coolingElectricityKWh+=ce;
 }
 for(const [k,v] of Object.entries(sums))near(r.summary.annualTotals[k],v);
 const p=await buildRoomHeatingAnnualCarbonPackage(x);assert.equal(p.files[0].content.trim().split('\r\n').length,n+1);assert.ok(p.files[0].content.includes('coolingAuxiliaryKWh'));assert.equal((await verifyRoomHeatingAnnualCarbonPackage({input:x,files:p.files})).fileCount,3);
 console.log('joint all HVAC',JSON.stringify({coverage:r.summary.coverage,cooling:r.summary.coolingCoverage,totals:sums,bytes:p.manifest.files.reduce((a,f)=>a+f.bytes,0)}));
});
test('capacity failure, mismatched condition, stale receipt and duplicate cooling retain only valid joint hours',async()=>{
 const x=await allHVACFixture(2027),c=x.coolingDuty.annualInput,n=8760;const original=await buildRoomHeatingAnnualCarbonPackage(x);
 for(const v of c.equipment.temperatureRows)v.availableCoolingKW=182-(v.ambientC-20);
 await assert.rejects(()=>accountRoomHeatingAnnualCarbon(x),/stale/);x.coolingDuty.annualReceipt=await annualCool(c);
 const f=x.fanDuty.annualInput;f.conditionIdsByHour[0]='peak';x.fanDuty.annualReceipt=await buildRoomConditionAnnualFanAccount(f);x.accounting.steps.splice(1,1);
 const r=await accountRoomHeatingAnnualCarbon(x);assert.equal(r.summary.coverage.accountedHours,n/2-2);assert.equal(r.summary.annualTotals,null);assert.equal(r.rows[0].ledgerIssues.includes('cooling-fan-hour-condition-differs'),true);assert.equal(r.rows[1].accounted,false);assert.equal(r.rows[n/2].coolingStatus,'unmet');assert.ok(r.rows[n/2].coolingElectricKWh>0);assert.equal(r.rows[n/2].reheatElectricKWh,null);assert.equal(r.rows[n/2].gridImportKWh,null);assert.equal(r.rows[2].accounted,true);
 await assert.rejects(()=>verifyRoomHeatingAnnualCarbonPackage({input:x,files:original.files}),/exact replay/);
 x.accounting.steps[0].coolingDemandKW=1;await assert.rejects(()=>accountRoomHeatingAnnualCarbon(x),/no double counting/);
 console.log('joint all HVAC negative',JSON.stringify({coverage:r.summary.coverage,cooling:r.summary.coolingCoverage,knownCooling:r.summary.coolingComponentTotals,annualTotals:r.summary.annualTotals}));
});


// WP-012 dynamic room/weather bridge: synthetic only, existing RC kernel reused.
{
 const {createBimProject}=await import('../../dist/core/bim-model.js');
 const {hashJSON}=await import('../../dist/core/production-data.js');
 const {buildRoomDynamicWeatherHandoff:run,verifyRoomDynamicWeatherHandoff:verify,buildRoomDynamicWeatherSchedules:schedules}=await import('../../dist/core/hvac/room-dynamic-weather-handoff.js');
 const source='explicit synthetic boundary and RC parameters';
 async function sample(hours=8784){
  const project=createBimProject({id:'synthetic-dynamic-rooms',floorCount:4}),selected=project.levels.map(l=>project.spaces.find(s=>s.levelId===l.id&&s.kind==='office'));
  const nodes=selected.map((s,i)=>({id:'zone-'+i,name:'Synthetic zone '+i,kind:'zone',floorAreaM2:s.width*s.depth,heatCapacityJPerK:360000,initialTemperatureC:20,source}));
  const at=i=>new Date(Date.UTC(2024,0,1)+i*3600000).toISOString();
  const steps=Array.from({length:hours},(_,i)=>({id:'hour-'+i,start:at(i),end:at(i+1),source,boundaryTemperatures:[],nodeGains:nodes.map(n=>({nodeId:n.id,internalSensibleW:0,absorbedSolarW:0,source})),airflowConditions:[],solarConditions:[],zoneControls:nodes.map(n=>({zoneId:n.id,heating:{setpointC:20,capacityW:3000},cooling:{setpointC:20,capacityW:3000},source}))}));
  return {project,expectedProjectSHA256:await hashJSON(project),thermalInput:{format:'tensorarchitect-building-thermal',schemaVersion:1,id:'synthetic-rc',name:'Four-level bounded RC subset',basis:{source,geometrySource:source,weatherSource:source,useProfileSource:source,envelopeSource:source,initialConditionsSource:source},period:{start:at(0),end:at(hours)},air:{densityKgM3:1.2,specificHeatJPerKgK:1006,source},solver:{maximumStepSeconds:3600,controlTemperatureToleranceC:1e-6,controlPowerToleranceW:1e-5,maxControlIterations:100,maxRefinements:2,temperatureToleranceC:0.02,energyAbsoluteToleranceKWh:0.001,energyRelativeTolerance:0.001},nodes,boundaries:[{id:'outside',name:'Outside',source}],conductances:nodes.map((n,i)=>({id:'ua-'+i,fromNodeId:n.id,toNodeId:null,boundaryId:'outside',conductanceWPerK:100,source})),airflows:[],solarApertures:[],steps},roomBindings:selected.map((s,i)=>({spaceId:s.id,zoneId:nodes[i].id,source})),weather:{boundaryId:'outside',source,records:steps.map((s,i)=>({hourUTC:s.start,temperatureC:i<hours/2?0:40}))}};
 }
 const near=(actual,expected,tol=1e-7)=>assert.ok(Math.abs(actual-expected)<=tol,`${actual} vs ${expected}`);
 test('dynamic weather drives four-level selected RC service for a full leap year',async()=>{
  const x=await sample(),r=await run(x);assert.equal(r.coverage.expectedRooms,44);assert.equal(r.coverage.boundRooms,4);assert.equal(r.coverage.usableHours,8784);assert.equal(r.coverage.usableRoomHours,35136);assert.equal(r.coverage.allRoomsCovered,false);assert.equal(r.coverage.completeSelectedPeriod,true);assert.equal(r.buildingEnergyVerified,false);assert.equal(r.hourly.length,35136);
  // Exact clamp at 20 C, UA=100 W/K and outside 0/40 C: 2 kW per zone.
  near(r.completeSelectedTotals.deliveredHeatingKWh,35136,1e-6);near(r.completeSelectedTotals.deliveredCoolingKWh,35136,1e-6);near(r.completeSelectedTotals.balanceResidualKWh,0,1e-6);assert.ok(r.hourly.every(z=>Math.abs(z.endTemperatureC-20)<1e-6));
  assert.equal(r.rooms.filter(z=>z.reason==='room-not-bound').length,40);
  const exported=await schedules(x,r);assert.equal(exported.hourlyCSV.trim().split('\n').length,35137);assert.equal(exported.roomCSV.trim().split('\n').length,45);
  console.log('WP012 dynamic annual',JSON.stringify({coverage:r.coverage,totals:r.completeSelectedTotals,maxResidualJ:r.numerical.maxSubstepBalanceResidualJ,acceptedStep:r.numerical.acceptedMaximumStepSeconds,exportedBytes:[new TextEncoder().encode(exported.hourlyCSV).length,new TextEncoder().encode(exported.roomCSV).length]}));
 });
 test('dynamic weather gaps preserve prefix and edits invalidate room schedules',async()=>{
  const x=await sample(8),r=await run(x);const exported=await schedules(x,r);assert.equal(exported.hourlyCSV.trim().split('\n').length,33);assert.equal(exported.roomCSV.trim().split('\n').length,45);
  const revised=structuredClone(x);revised.weather.records[0].temperatureC=-5;revised.weather.records[2].temperatureC=null;
  await assert.rejects(verify(revised,r),/stale or altered/);const g=await run(revised);assert.equal(g.coverage.weatherKnownHours,7);assert.equal(g.coverage.usableHours,2);assert.equal(g.completeSelectedTotals,null);near(g.knownSelectedTotals.deliveredHeatingKWh,18);assert.equal(g.hourly.length,8);
  const bad=structuredClone(x);bad.thermalInput.nodes[0].floorAreaM2+=1;await assert.rejects(run(bad),/zone area differs/);
  const stale=structuredClone(x);stale.project.revision++;await assert.rejects(run(stale),/stale project/);
  const inconsistent=structuredClone(x);inconsistent.thermalInput.steps[0].boundaryTemperatures=[{boundaryId:'outside',temperatureC:0}];await assert.rejects(run(inconsistent),/only by weather/);
  const tamper=structuredClone(r);tamper.hourly[0].heatingKWh=0;await assert.rejects(verify(x,tamper),/stale or altered/);
  // Free-running independent exact RC: T(t)=T_out+(T_initial-T_out)e^(-Gt/C).
  const free=await sample(1);free.weather.records[0].temperatureC=0;for(const c of free.thermalInput.steps[0].zoneControls){c.heating={setpointC:null,capacityW:0};c.cooling={setpointC:null,capacityW:0};}Object.assign(free.thermalInput.solver,{maximumStepSeconds:30,maxRefinements:3,temperatureToleranceC:0.04});
  const f=await run(free),reference=20*Math.exp(-1);assert.equal(f.coverage.usableHours,1);near(f.hourly[0].endTemperatureC,reference,0.04);
  console.log('WP012 dynamic negative',JSON.stringify({coverage:g.coverage,knownHeatingKWh:g.knownSelectedTotals.deliveredHeatingKWh,freeTemperature:f.hourly[0].endTemperatureC,reference,exportedBytes:[new TextEncoder().encode(exported.hourlyCSV).length,new TextEncoder().encode(exported.roomCSV).length]}));
 });
}


// WP-012 dedicated sensible terminal capacity feedback; independent synthetic validation.
{
 const {createBimDemoProject}=await import('../../dist/core/bim-model.js');
 const {hashJSON}=await import('../../dist/core/production-data.js');
 const {buildDynamicRoomCoolingService:run,verifyDynamicRoomCoolingService:verify,buildDynamicRoomCoolingSchedule:schedule}=await import('../../dist/core/energy/room-dynamic-cooling-service.js');
 const source='synthetic explicit room sensible capacity and RC boundary';
 async function fixture(hours=4){
  const project=createBimDemoProject({id:'synthetic-dynamic-terminal',floorCount:4}),selected=project.levels.map(l=>project.spaces.find(s=>s.levelId===l.id&&s.kind==='office'));
  const nodes=selected.map((s,i)=>({id:'zone-'+i,name:'Zone '+i,kind:'zone',floorAreaM2:s.width*s.depth,heatCapacityJPerK:360000,initialTemperatureC:20,source}));
  const at=i=>new Date(Date.UTC(2024,0,1)+i*3600000).toISOString();
  const steps=Array.from({length:hours},(_,i)=>({id:'hour-'+i,start:at(i),end:at(i+1),source,boundaryTemperatures:[],nodeGains:nodes.map(n=>({nodeId:n.id,internalSensibleW:0,absorbedSolarW:0,source})),airflowConditions:[],solarConditions:[],zoneControls:nodes.map(n=>({zoneId:n.id,heating:{setpointC:null,capacityW:0},cooling:{setpointC:20,capacityW:null},source}))}));
  const dynamicInput={project,expectedProjectSHA256:await hashJSON(project),thermalInput:{format:'tensorarchitect-building-thermal',schemaVersion:1,id:'synthetic-rc',name:'Four-level sensible terminal subset',basis:{source,geometrySource:source,weatherSource:source,useProfileSource:source,envelopeSource:source,initialConditionsSource:source},period:{start:at(0),end:at(hours)},air:{densityKgM3:1.2,specificHeatJPerKgK:1006,source},solver:{maximumStepSeconds:30,controlTemperatureToleranceC:1e-6,controlPowerToleranceW:1e-5,maxControlIterations:100,maxRefinements:3,temperatureToleranceC:0.04,energyAbsoluteToleranceKWh:0.001,energyRelativeTolerance:0.001},nodes,boundaries:[{id:'outside',name:'Outside',source}],conductances:nodes.map((n,i)=>({id:'ua-'+i,fromNodeId:n.id,toNodeId:null,boundaryId:'outside',conductanceWPerK:100,source})),airflows:[],solarApertures:[],steps},roomBindings:selected.map((s,i)=>({spaceId:s.id,zoneId:nodes[i].id,source})),weather:{boundaryId:'outside',source,records:steps.map(s=>({hourUTC:s.start,temperatureC:40}))}};
  const terminals=selected.map((s,i)=>{const e=project.bim.elements.find(v=>v.category==='equipment'&&v.levelId===s.levelId);return {zoneId:nodes[i].id,spaceId:s.id,systemId:e.systemId,boundary:'dedicated-room-sensible-only-running-input-no-latent-no-shared-plant',source,offKW:0.01,runningAuxiliaryKW:0.02,equipment:{id:e.id,source,powerBoundary:'unit-running-electric-input',partLoadFractions:[0.1,1],temperatureRows:[{ambientC:30,availableCoolingKW:3,cop:[4,4]},{ambientC:40,availableCoolingKW:3,cop:[4,4]}]}};});
  return {dynamicInput,terminals};
 }
 const near=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b}`);
 test('dynamic dedicated sensible terminal capacity affects actual RC temperature before power calculation',async()=>{
  const x=await fixture(),r=await run(x);assert.equal(r.thermalCoverage.expectedRooms,44);assert.equal(r.thermalCoverage.boundRooms,4);assert.equal(r.summary.allSelectedCoolingServiceMet,true);near(r.summary.completeSelectedElectricKWh,16*(2/4+0.02));assert.ok(r.hourly.every(h=>Math.abs(h.endTemperatureC-20)<1e-6));
  const changed=structuredClone(x);for(const b of changed.terminals)b.equipment.temperatureRows[1].availableCoolingKW=1;
  await assert.rejects(verify(changed,r),/stale or altered/);const g=await run(changed);assert.equal(g.summary.allSelectedCoolingServiceMet,false);near(g.summary.completeSelectedElectricKWh,16*(1/4+0.02));near(g.hourly[0].endTemperatureC,30-10*Math.exp(-1),0.04);assert.ok(g.hourly.every(h=>h.coolingUnmetHours>0));
  const exported=await schedule(changed,g);assert.equal(exported.hourlyCSV.trim().split('\n').length,17);assert.equal(g.buildingEnergyVerified,false);assert.equal(g.engineeringApproved,false);
  console.log('dynamic terminal service',JSON.stringify({base:r.summary,revised:g.summary,firstTemperature:g.hourly[0].endTemperatureC,analytic:30-10*Math.exp(-1),csvBytes:new TextEncoder().encode(exported.hourlyCSV).length}));
 });
 test('dynamic terminal unknown and invalid input never becomes complete electric energy',async()=>{
  const x=await fixture();x.dynamicInput.weather.records[2].temperatureC=null;const r=await run(x);assert.equal(r.summary.knownElectricRoomHours,8);assert.equal(r.summary.unknownElectricRoomHours,8);assert.equal(r.summary.completeSelectedElectricKWh,null);near(r.summary.knownElectricKWh,8*(2/4+0.02));
  const low=await fixture(1);for(const b of low.terminals)b.equipment.partLoadFractions=[0.9,1];const g=await run(low);assert.equal(g.summary.knownElectricRoomHours,0);assert.equal(g.summary.completeSelectedElectricKWh,null);assert.ok(g.hourly.every(h=>h.status==='part-load-not-covered'&&Math.abs(h.endTemperatureC-20)<1e-6));
  const uncovered=await fixture(1);uncovered.dynamicInput.weather.records[0].temperatureC=41;const u=await run(uncovered);assert.equal(u.thermalCoverage.weatherKnownHours,1);assert.equal(u.thermalCoverage.contiguousWeatherHours,1);assert.equal(u.thermalCoverage.usableHours,0);assert.equal(u.capacityBlock.reason,'enabled-terminal-temperature-not-covered');assert.equal(u.summary.knownElectricRoomHours,0);assert.equal(u.summary.completeSelectedElectricKWh,null);
  const bad=await fixture(1);bad.terminals[0].equipment.id=bad.terminals[1].equipment.id;await assert.rejects(run(bad),/same-level mechanical equipment|unique dedicated/);
  const off=await fixture(1);off.dynamicInput.weather.records[0].temperatureC=20;for(const c of off.dynamicInput.thermalInput.steps[0].zoneControls)c.cooling={setpointC:null,capacityW:0};const o=await run(off);near(o.summary.completeSelectedElectricKWh,0.04);
  const tampered=structuredClone(r);tampered.hourly[0].electricKWh=0;await assert.rejects(verify(x,tampered),/stale or altered/);
  console.log('dynamic terminal partial',JSON.stringify({gap:r.summary,low:g.summary,off:o.summary}));
 });

 test('dynamic enabled terminal capacity gap preserves only coupled state prefix and actual weather coverage',async()=>{
  const x=await fixture(),base=await run(x),changed=structuredClone(x);changed.dynamicInput.weather.records[2].temperatureC=41;
  const r=await run(changed);assert.equal(r.thermalCoverage.weatherKnownHours,4);assert.equal(r.thermalCoverage.contiguousWeatherHours,4);assert.equal(r.thermalCoverage.firstMissingWeatherHour,null);assert.equal(r.thermalCoverage.firstUnavailableServiceHour,changed.dynamicInput.weather.records[2].hourUTC);assert.equal(r.thermalCoverage.usableHours,2);assert.deepEqual(r.capacityBlock.zoneIds,changed.terminals.map(b=>b.zoneId));assert.equal(r.summary.knownElectricRoomHours,8);assert.equal(r.summary.unknownElectricRoomHours,8);near(r.summary.knownElectricKWh,4.16);assert.equal(r.summary.completeSelectedElectricKWh,null);assert.equal(r.summary.allSelectedCoolingServiceMet,false);assert.deepEqual(r.hourly,base.hourly.slice(0,8));
  await assert.rejects(verify(changed,base),/stale or altered/);const exported=await schedule(changed,r);assert.deepEqual(exported.capacityBlock,r.capacityBlock);assert.equal(exported.hourlyCSV.trim().split('\n').length,9);
  const off=structuredClone(changed);for(const control of off.dynamicInput.thermalInput.steps[2].zoneControls)control.cooling={setpointC:null,capacityW:0};const o=await run(off);assert.equal(o.capacityBlock,undefined);assert.equal(o.thermalCoverage.usableHours,4);assert.ok(o.hourly.slice(8,12).every(v=>v.status==='off'));near(o.hourly.slice(8,12).reduce((s,v)=>s+v.electricKWh,0),0.04);
  console.log('dynamic terminal capacity gap',JSON.stringify({capacityBlock:r.capacityBlock,coverage:r.thermalCoverage,summary:r.summary,disabledCoverage:o.thermalCoverage}));
 });
}

// WP-012 dedicated net sensible heat pump, using real room and dynamic solver interfaces.
{
 const {createBimDemoProject}=await import('../../dist/core/bim-model.js');
 const {hashJSON}=await import('../../dist/core/production-data.js');
 const {buildDynamicRoomHeatingService:run,verifyDynamicRoomHeatingService:verify,buildDynamicRoomHeatingSchedule:schedule}=await import('../../dist/core/energy/room-dynamic-heating-service.js');
 const source='synthetic explicit net heating capacity and RC boundary';
 async function fixture(hours=4){
  const project=createBimDemoProject({id:'synthetic-dynamic-heating',floorCount:4}),selected=project.levels.map(l=>project.spaces.find(s=>s.levelId===l.id&&s.kind==='office'));
  const nodes=selected.map((s,i)=>({id:'zone-'+i,name:'Zone '+i,kind:'zone',floorAreaM2:s.width*s.depth,heatCapacityJPerK:360000,initialTemperatureC:20,source}));
  const at=i=>new Date(Date.UTC(2024,0,1)+i*3600000).toISOString();
  const steps=Array.from({length:hours},(_,i)=>({id:'hour-'+i,start:at(i),end:at(i+1),source,boundaryTemperatures:[],nodeGains:nodes.map(n=>({nodeId:n.id,internalSensibleW:0,absorbedSolarW:0,source})),airflowConditions:[],solarConditions:[],zoneControls:nodes.map(n=>({zoneId:n.id,heating:{setpointC:20,capacityW:null},cooling:{setpointC:null,capacityW:0},source}))}));
  const dynamicInput={project,expectedProjectSHA256:await hashJSON(project),thermalInput:{format:'tensorarchitect-building-thermal',schemaVersion:1,id:'synthetic-rc-heating',name:'Four-level sensible heat pump subset',basis:{source,geometrySource:source,weatherSource:source,useProfileSource:source,envelopeSource:source,initialConditionsSource:source},period:{start:at(0),end:at(hours)},air:{densityKgM3:1.2,specificHeatJPerKgK:1006,source},solver:{maximumStepSeconds:30,controlTemperatureToleranceC:1e-6,controlPowerToleranceW:1e-5,maxControlIterations:100,maxRefinements:3,temperatureToleranceC:0.04,energyAbsoluteToleranceKWh:0.001,energyRelativeTolerance:0.001},nodes,boundaries:[{id:'outside',name:'Outside',source}],conductances:nodes.map((n,i)=>({id:'ua-'+i,fromNodeId:n.id,toNodeId:null,boundaryId:'outside',conductanceWPerK:100,source})),airflows:[],solarApertures:[],steps},roomBindings:selected.map((s,i)=>({spaceId:s.id,zoneId:nodes[i].id,source})),weather:{boundaryId:'outside',source,records:steps.map(s=>({hourUTC:s.start,temperatureC:0}))}};
  const terminals=selected.map((s,i)=>{const e=project.bim.elements.find(v=>v.category==='equipment'&&v.levelId===s.levelId);return {zoneId:nodes[i].id,spaceId:s.id,systemId:e.systemId,objectId:e.id,boundary:'dedicated-room-net-sensible-heat-pump-all-auxiliary-input',source,waterC:40,equipment:{source,powerBoundary:'running-unit-electric-excludes-external-auxiliary',ambientC:[0,10],waterC:[35,45],fractions:[0.1,1],grid:Array.from({length:2},()=>Array.from({length:2},()=>({capacityKW:3,cop:[3,3]}))),offKW:0.01,auxiliaryKW:0.02,auxiliarySource:source}};});
  return {dynamicInput,terminals};
 }
 const near=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b}`);
 test('dynamic dedicated heating capacity affects room state and actual electricity',async()=>{
  const x=await fixture(),r=await run(x);assert.equal(r.thermalCoverage.expectedRooms,44);assert.equal(r.thermalCoverage.boundRooms,4);assert.equal(r.summary.allSelectedHeatingServiceMet,true);near(r.summary.completeSelectedElectricKWh,16*(2/3+0.02));assert.ok(r.hourly.every(h=>Math.abs(h.endTemperatureC-20)<1e-6));
  const changed=structuredClone(x);for(const b of changed.terminals)for(const row of b.equipment.grid)for(const cell of row)cell.capacityKW=1;
  await assert.rejects(verify(changed,r),/stale or altered/);const g=await run(changed);assert.equal(g.summary.allSelectedHeatingServiceMet,false);near(g.summary.completeSelectedElectricKWh,16*(1/3+0.02));near(g.hourly[0].endTemperatureC,10+10*Math.exp(-1),0.04);assert.ok(g.hourly.every(h=>h.heatingUnmetHours>0));
  const exported=await schedule(changed,g);assert.equal(exported.hourlyCSV.trim().split('\n').length,17);assert.equal(g.buildingEnergyVerified,false);assert.equal(g.engineeringApproved,false);
  console.log('dynamic heating service',JSON.stringify({base:r.summary,revised:g.summary,firstTemperature:g.hourly[0].endTemperatureC,analytic:10+10*Math.exp(-1),csvBytes:new TextEncoder().encode(exported.hourlyCSV).length}));
 });
 test('dynamic heating gaps preserve state prefix and unknown electricity remains unknown',async()=>{
  const x=await fixture(),base=await run(x);x.dynamicInput.weather.records[2].temperatureC=-1;const r=await run(x);assert.equal(r.thermalCoverage.weatherKnownHours,4);assert.equal(r.thermalCoverage.usableHours,2);assert.equal(r.summary.knownElectricRoomHours,8);assert.equal(r.summary.completeSelectedElectricKWh,null);near(r.summary.knownElectricKWh,8*(2/3+0.02));assert.deepEqual(r.hourly,base.hourly.slice(0,8));
  const off=structuredClone(x);for(const c of off.dynamicInput.thermalInput.steps[2].zoneControls)c.heating={setpointC:null,capacityW:0};const o=await run(off);assert.equal(o.capacityBlock,undefined);assert.equal(o.thermalCoverage.usableHours,4);near(o.hourly.slice(8,12).reduce((s,h)=>s+h.electricKWh,0),0.04);
  const low=await fixture(1);for(const b of low.terminals)b.equipment.fractions=[0.9,1];const l=await run(low);assert.equal(l.summary.knownElectricRoomHours,0);assert.equal(l.summary.completeSelectedElectricKWh,null);assert.ok(l.hourly.every(h=>h.status==='part-load-not-covered'&&Math.abs(h.endTemperatureC-20)<1e-6));
  const bad=await fixture(1);bad.terminals[0].objectId=bad.terminals[1].objectId;await assert.rejects(run(bad),/same-level mechanical equipment|unique dedicated/);
  const tampered=structuredClone(r);tampered.hourly[0].electricKWh=0;await assert.rejects(verify(x,tampered),/stale or altered/);
  console.log('dynamic heating gap',JSON.stringify({coverage:r.thermalCoverage,block:r.capacityBlock,summary:r.summary,off:o.summary,low:l.summary}));
 });
}

// WP-012 one dynamic sensible state, distinct dedicated heating and cooling devices.
{
 const {createBimDemoProject}=await import('../../dist/core/bim-model.js');
 const {normalizeBuildingProject}=await import('../../dist/core/building-project.js');
 const {hashJSON}=await import('../../dist/core/production-data.js');
 const {buildDynamicRoomJointService:run,verifyDynamicRoomJointService:verify,buildDynamicRoomJointSchedule:schedule}=await import('../../dist/core/energy/room-dynamic-joint-service.js');
 const {buildDynamicRoomHeatingService:heat}=await import('../../dist/core/energy/room-dynamic-heating-service.js');
 const {buildDynamicRoomCoolingService:cool}=await import('../../dist/core/energy/room-dynamic-cooling-service.js');
 const source='synthetic distinct sensible terminal boundaries and RC inputs';
 async function fixture(){
  let project=createBimDemoProject({id:'synthetic-joint-sensible',floorCount:4});
  for(const e of project.bim.elements.filter(e=>e.category==='equipment'))project.bim.elements.push({...structuredClone(e),id:e.id+'-heat',geometry:{...e.geometry,x:e.geometry.x+2}});
  project=normalizeBuildingProject(project);
  const selected=project.levels.map(l=>project.spaces.find(s=>s.levelId===l.id&&s.kind==='office'));
  const nodes=selected.map((s,i)=>({id:'zone-'+i,name:'Zone '+i,kind:'zone',floorAreaM2:s.width*s.depth,heatCapacityJPerK:360000,initialTemperatureC:20,source}));
  const at=i=>new Date(Date.UTC(2024,0,1)+i*3600000).toISOString();
  const steps=Array.from({length:4},(_,i)=>({id:'hour-'+i,start:at(i),end:at(i+1),source,boundaryTemperatures:[],nodeGains:nodes.map(n=>({nodeId:n.id,internalSensibleW:0,absorbedSolarW:0,source})),airflowConditions:[],solarConditions:[],zoneControls:nodes.map(n=>({zoneId:n.id,heating:i%2?{setpointC:null,capacityW:0}:{setpointC:20,capacityW:null},cooling:i%2?{setpointC:20,capacityW:null}:{setpointC:null,capacityW:0},source}))}));
  const dynamicInput={project,expectedProjectSHA256:await hashJSON(project),thermalInput:{format:'tensorarchitect-building-thermal',schemaVersion:1,id:'synthetic-joint-rc',name:'Four-level joint sensible subset',basis:{source,geometrySource:source,weatherSource:source,useProfileSource:source,envelopeSource:source,initialConditionsSource:source},period:{start:at(0),end:at(4)},air:{densityKgM3:1.2,specificHeatJPerKgK:1006,source},solver:{maximumStepSeconds:30,controlTemperatureToleranceC:1e-6,controlPowerToleranceW:1e-5,maxControlIterations:100,maxRefinements:3,temperatureToleranceC:0.04,energyAbsoluteToleranceKWh:0.001,energyRelativeTolerance:0.001},nodes,boundaries:[{id:'outside',name:'Outside',source}],conductances:nodes.map((n,i)=>({id:'ua-'+i,fromNodeId:n.id,toNodeId:null,boundaryId:'outside',conductanceWPerK:100,source})),airflows:[],solarApertures:[],steps},roomBindings:selected.map((s,i)=>({spaceId:s.id,zoneId:nodes[i].id,source})),weather:{boundaryId:'outside',source,records:steps.map((s,i)=>({hourUTC:s.start,temperatureC:i%2?40:0}))}};
  const heatingTerminals=selected.map((s,i)=>{const e=project.bim.elements.find(v=>v.category==='equipment'&&v.levelId===s.levelId&&v.id.endsWith('-heat'));return {zoneId:nodes[i].id,spaceId:s.id,systemId:e.systemId,objectId:e.id,boundary:'dedicated-room-net-sensible-heat-pump-all-auxiliary-input',source,waterC:40,equipment:{source,powerBoundary:'running-unit-electric-excludes-external-auxiliary',ambientC:[0,10],waterC:[35,45],fractions:[0.1,1],grid:Array.from({length:2},()=>Array.from({length:2},()=>({capacityKW:3,cop:[3,3]}))),offKW:0.01,auxiliaryKW:0.02,auxiliarySource:source}};});
  const coolingTerminals=selected.map((s,i)=>{const e=project.bim.elements.find(v=>v.category==='equipment'&&v.levelId===s.levelId&&!v.id.endsWith('-heat'));return {zoneId:nodes[i].id,spaceId:s.id,systemId:e.systemId,boundary:'dedicated-room-sensible-only-running-input-no-latent-no-shared-plant',source,offKW:0.01,runningAuxiliaryKW:0.02,equipment:{id:e.id,source,powerBoundary:'unit-running-electric-input',partLoadFractions:[0.1,1],temperatureRows:[{ambientC:30,availableCoolingKW:3,cop:[4,4]},{ambientC:40,availableCoolingKW:3,cop:[4,4]}]}};});
  return {dynamicInput,heatingTerminals,coolingTerminals};
 }
 const near=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b}`);
 test('one dynamic sensible history uses both capacities and distinct electricity boundaries',async()=>{
  const x=await fixture(),r=await run(x);assert.equal(r.thermalCoverage.boundRooms,4);assert.equal(r.thermalCoverage.expectedRooms,44);assert.equal(r.summary.allSelectedSensibleServiceMet,true);near(r.summary.completeSelectedElectricKWh,8*(2/3+.03)+8*(2/4+.03));assert.ok(r.hourly.every(v=>Math.abs(v.endTemperatureC-20)<1e-6));
  const h=await heat({dynamicInput:x.dynamicInput,terminals:x.heatingTerminals}),c=await cool({dynamicInput:x.dynamicInput,terminals:x.coolingTerminals});near(h.summary.completeSelectedElectricKWh,r.summary.heating.completeSelectedElectricKWh);near(c.summary.completeSelectedElectricKWh,r.summary.cooling.completeSelectedElectricKWh);
  const changed=structuredClone(x);for(const t of changed.heatingTerminals)for(const row of t.equipment.grid)for(const p of row)p.capacityKW=1;for(const t of changed.coolingTerminals)for(const p of t.equipment.temperatureRows)p.availableCoolingKW=1;
  const g=await run(changed),t1=10+10*Math.exp(-1),cross=Math.log((40-t1)/20),t2=30-10*Math.exp(-(1-cross));near(g.hourly[0].endTemperatureC,t1,.04);near(g.hourly[4].endTemperatureC,t2,.04);assert.equal(g.summary.allSelectedSensibleServiceMet,false);assert.ok(g.hourly[0].heatingUnmetHours>0&&g.hourly[4].coolingUnmetHours>0);
  await assert.rejects(verify(changed,r),/stale or altered/);const p=await schedule(changed,g);assert.equal(p.hourlyCSV.trim().split('\n').length,17);assert.ok(p.hourlyCSV.includes('jointElectricKWh'));assert.equal(g.engineeringApproved,false);
  console.log('joint sensible',JSON.stringify({base:r.summary,revised:g.summary,firstTwo:[g.hourly[0].endTemperatureC,g.hourly[4].endTemperatureC],analytic:[t1,t2],csvBytes:new TextEncoder().encode(p.hourlyCSV).length}));
 });
 test('joint state blocks at earliest enabled capacity gap; unknown power and duplicate equipment remain distinct',async()=>{
  const x=await fixture(),base=await run(x);x.dynamicInput.weather.records[1].temperatureC=41;const g=await run(x);assert.equal(g.thermalCoverage.weatherKnownHours,4);assert.equal(g.thermalCoverage.usableHours,1);assert.equal(g.summary.knownJointElectricRoomHours,4);near(g.summary.knownJointElectricKWh,4*(2/3+.03));assert.equal(g.summary.completeSelectedElectricKWh,null);assert.deepEqual(g.hourly,base.hourly.slice(0,4));
  const low=await fixture();for(const t of low.coolingTerminals)t.equipment.partLoadFractions=[.9,1];const l=await run(low);assert.equal(l.thermalCoverage.usableHours,4);assert.equal(l.summary.knownJointElectricRoomHours,8);assert.equal(l.summary.heating.knownElectricRoomHours,16);assert.equal(l.summary.completeSelectedElectricKWh,null);assert.equal(l.summary.allSelectedSensibleServiceMet,true);
  const bad=await fixture();bad.heatingTerminals[0].objectId=bad.coolingTerminals[0].equipment.id;await assert.rejects(run(bad),/distinct heating and cooling equipment/);
  const tampered=structuredClone(base);tampered.hourly[0].jointElectricKWh=0;await assert.rejects(verify(await fixture(),tampered),/stale or altered/);
  console.log('joint gap',JSON.stringify({coverage:g.thermalCoverage,blocks:g.capacityBlocks,summary:g.summary,low:l.summary}));
 });
}

// WP-012 dynamic moisture on actual common sensible state, explicit isolated latent boundary.
{
 const {createBimDemoProject}=await import('../../dist/core/bim-model.js');
 const {normalizeBuildingProject}=await import('../../dist/core/building-project.js');
 const {hashJSON}=await import('../../dist/core/production-data.js');
 const {buildDynamicRoomMoistureService:run,verifyDynamicRoomMoistureService:verify,buildDynamicRoomMoistureSchedule:schedule}=await import('../../dist/core/hvac/room-dynamic-moisture-service.js');
 const source='synthetic dry-air mass, outdoor exchange and separate latent removal';
 async function fixture(){
  let project=createBimDemoProject({id:'synthetic-dynamic-moisture',floorCount:4});
  for(const e of project.bim.elements.filter(e=>e.category==='equipment'))for(const [suffix,offset] of [['-heat',2],['-latent',4]])project.bim.elements.push({...structuredClone(e),id:e.id+suffix,geometry:{...e.geometry,x:e.geometry.x+offset}});
  project=normalizeBuildingProject(project);
  const selected=project.levels.map(l=>project.spaces.find(s=>s.levelId===l.id&&s.kind==='office'));
  const nodes=selected.map((s,i)=>({id:'zone-'+i,name:'Zone '+i,kind:'zone',floorAreaM2:s.width*s.depth,heatCapacityJPerK:360000,initialTemperatureC:20,source}));
  const at=i=>new Date(Date.UTC(2024,0,1)+i*3600000).toISOString();
  const airflows=nodes.map(n=>({id:'vent-'+n.id,zoneId:n.id,boundaryId:'outside',source}));
  const steps=Array.from({length:4},(_,i)=>({id:'hour-'+i,start:at(i),end:at(i+1),source,boundaryTemperatures:[],nodeGains:nodes.map(n=>({nodeId:n.id,internalSensibleW:0,absorbedSolarW:0,source})),airflowConditions:airflows.map(a=>({airflowId:a.id,volumeFlowM3S:100/3600/1.2,sensibleRecoveryEffectiveness:0,source})),solarConditions:[],zoneControls:nodes.map(n=>({zoneId:n.id,heating:{setpointC:null,capacityW:0},cooling:{setpointC:null,capacityW:0},source}))}));
  const dynamicInput={project,expectedProjectSHA256:await hashJSON(project),thermalInput:{format:'tensorarchitect-building-thermal',schemaVersion:1,id:'synthetic-moisture-rc',name:'Four-level moisture subset',basis:{source,geometrySource:source,weatherSource:source,useProfileSource:source,envelopeSource:source,initialConditionsSource:source},period:{start:at(0),end:at(4)},air:{densityKgM3:1.2,specificHeatJPerKgK:1006,source},solver:{maximumStepSeconds:30,controlTemperatureToleranceC:1e-6,controlPowerToleranceW:1e-5,maxControlIterations:100,maxRefinements:3,temperatureToleranceC:0.04,energyAbsoluteToleranceKWh:0.001,energyRelativeTolerance:0.001},nodes,boundaries:[{id:'outside',name:'Outside',source}],conductances:nodes.map((n,i)=>({id:'ua-'+i,fromNodeId:n.id,toNodeId:null,boundaryId:'outside',conductanceWPerK:100,source})),airflows,solarApertures:[],steps},roomBindings:selected.map((s,i)=>({spaceId:s.id,zoneId:nodes[i].id,source})),weather:{boundaryId:'outside',source,records:steps.map(s=>({hourUTC:s.start,temperatureC:20}))}};
  const equip=(s,suffix)=>project.bim.elements.find(v=>v.category==='equipment'&&v.levelId===s.levelId&&(suffix?v.id.endsWith(suffix):!v.id.endsWith('-heat')&&!v.id.endsWith('-latent')));
  const heatingTerminals=selected.map((s,i)=>{const e=equip(s,'-heat');return {zoneId:nodes[i].id,spaceId:s.id,systemId:e.systemId,objectId:e.id,boundary:'dedicated-room-net-sensible-heat-pump-all-auxiliary-input',source,waterC:40,equipment:{source,powerBoundary:'running-unit-electric-excludes-external-auxiliary',ambientC:[0,10],waterC:[35,45],fractions:[0.1,1],grid:Array.from({length:2},()=>Array.from({length:2},()=>({capacityKW:3,cop:[3,3]}))),offKW:0.01,auxiliaryKW:0.02,auxiliarySource:source}};});
  const coolingTerminals=selected.map((s,i)=>{const e=equip(s,'');return {zoneId:nodes[i].id,spaceId:s.id,systemId:e.systemId,boundary:'dedicated-room-sensible-only-running-input-no-latent-no-shared-plant',source,offKW:0.01,runningAuxiliaryKW:0.02,equipment:{id:e.id,source,powerBoundary:'unit-running-electric-input',partLoadFractions:[0.1,1],temperatureRows:[{ambientC:30,availableCoolingKW:3,cop:[4,4]},{ambientC:40,availableCoolingKW:3,cop:[4,4]}]}};});
  const weather=steps.map(s=>({hourUTC:s.start,pressurePa:101325,relativeHumidity:.8,source}));
  const rooms=selected.map((s,i)=>({zoneId:nodes[i].id,spaceId:s.id,objectId:equip(s,'-latent').id,dryAirMassKg:100,initialHumidityRatio:.008,source,schedule:steps.map(t=>({hourUTC:t.start,generationKgH:.2,maxRemovalKgH:1,maxRH:.6,source}))}));
  return {jointInput:{dynamicInput,heatingTerminals,coolingTerminals},basis:'independent-latent-removal-zero-net-sensible-no-latent-recovery',source,dryAirDensityKgM3:1.2,weather,rooms};
 }
 const near=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b}`);
 const w=rh=>{const pv=rh*610.94*Math.exp(17.625*20/(243.04+20));return .621945*pv/(101325-pv);};
 test('dynamic moisture capacity, exact independent mass balance and edited receipt',async()=>{
  const x=await fixture(),r=await run(x),a=Math.exp(-1),target=w(.6),out=w(.8),q1=100*(out+.002+(.008-out-.002)*a-target)/(1-a),q2=100*(out+.002-target);
  assert.equal(r.coverage.expectedBuildingRooms,44);assert.equal(r.coverage.knownRoomHours,16);assert.equal(r.summary.allSelectedEndpointsMet,true);near(r.summary.completeSelectedCondensateKg,4*(q1+3*q2));assert.ok(r.summary.maxAbsResidualKg<1e-10);assert.equal(r.summary.combinedElectricKWh,null);
  const changed=structuredClone(x);for(const b of changed.rooms)for(const s of b.schedule)s.maxRemovalKgH=.1;
  const g=await run(changed),eq=out+.001;near(g.hourly[0].endHumidityRatio,eq+(.008-eq)*a);near(g.hourly[12].endHumidityRatio,eq+(.008-eq)*a**4);near(g.summary.completeSelectedCondensateKg,1.6);assert.equal(g.summary.allSelectedEndpointsMet,false);assert.equal(g.summary.knownUnmetEndpoints,16);await assert.rejects(verify(changed,r),/stale or altered/);
  const p=await schedule(changed,g);assert.equal(p.hourlyCSV.trim().split('\n').length,17);console.log('dynamic moisture',JSON.stringify({base:r.summary,revised:g.summary,first:g.hourly[0],last:g.hourly[12],reference:q1+3*q2,csvBytes:Buffer.byteLength(p.hourlyCSV)}));
 });
 test('moisture gap isolates room state; reject duplicate device and condensation',async()=>{
  const x=await fixture(),r=await run(x),changed=structuredClone(x);changed.rooms[0].schedule[1].generationKgH=null;const g=await run(changed);assert.equal(g.coverage.knownRoomHours,13);assert.equal(g.summary.completeSelectedCondensateKg,null);assert.equal(g.blocked[0].zoneId,x.rooms[0].zoneId);assert.deepEqual(g.hourly,r.hourly.filter(h=>h.zoneId!==x.rooms[0].zoneId||h.hourUTC===x.weather[0].hourUTC));
  const wet=structuredClone(x);wet.rooms[0].schedule[0].generationKgH=10;wet.rooms[0].schedule[0].maxRemovalKgH=0;const s=await run(wet);assert.equal(s.blocked[0].reason,'endpoint-condensation-not-modelled');assert.equal(s.coverage.knownRoomHours,12);
  const dry=structuredClone(x);for(const h of dry.jointInput.dynamicInput.thermalInput.steps)for(const f of h.airflowConditions)f.volumeFlowM3S=0;for(const w of dry.weather)w.relativeHumidity=null;const d=await run(dry);assert.equal(d.coverage.knownRoomHours,16);near(d.hourly[0].endHumidityRatio,w(.6));near(d.summary.completeSelectedCondensateKg,4*(.8+100*(.008-w(.6))));
  const bad=structuredClone(x);bad.rooms[0].objectId=bad.jointInput.coolingTerminals[0].equipment.id;await assert.rejects(run(bad),/unique same-level/);const tampered=structuredClone(r);tampered.hourly[0].condensateKg=0;await assert.rejects(verify(x,tampered),/stale or altered/);console.log('moisture gap',JSON.stringify({coverage:g.coverage,blocked:g.blocked,summary:g.summary,condensation:s.blocked,zeroAir:d.summary}));
 });
 // Same-source condensate drainage using the existing four-floor moisture fixture.
 const {buildRoomCondensateDrainageHandoff:drain,buildRoomCondensateDrainageSchedule:drainSchedule}=await import('../../dist/core/hvac/room-condensate-drainage-handoff.js');
 async function drainFixture(){
  const moistureInput=await fixture(),d=moistureInput.jointInput.dynamicInput,p=d.project,b=p.buildings[0],template=p.bim.elements.find(e=>e.category==='pipe');
  const positions={A0:[b.x+2,b.y+2,2.5],A1:[b.x+2,b.y+4,6.1],A2:[b.x+2,b.y+8,9.7],A3:[b.x+2,b.y+10,13.3],J0:[b.x+12,b.y+3,1.5],O0:[b.x+22,b.y+3,1.4],J1:[b.x+12,b.y+9,8.7],O1:[b.x+22,b.y+9,8.6]};
  const mk=(objectId,from,to,i)=>{const l=p.levels[i],local=k=>positions[k].map((v,j)=>v-[b.x,b.y,l.elevation][j]);p.bim.elements.push({...structuredClone(template),id:objectId,levelId:l.id,geometry:{kind:'segment',section:'circle',start:local(from),end:local(to),diameter:.06,wallThickness:.005}});return {objectId,from,to,direction:'start-to-end',geometrySource:source,serviceSource:source};};
  const pipes=[mk('CD0','A0','J0',0),mk('CD1','A1','J0',0),mk('CD2','A2','J1',2),mk('CD3','A3','J1',2),mk('CT0','J0','O0',0),mk('CT1','J1','O1',2)];
  d.project=normalizeBuildingProject(p);d.expectedProjectSHA256=await hashJSON(d.project);
  const topology={source,endpointToleranceM:1e-6,nodes:Object.entries(positions).map(([nodeId,positionM])=>({nodeId,positionM,buildingId:b.id,kind:nodeId.startsWith('O')?'outlet':'junction',source})),pipes};
  const bindings=moistureInput.rooms.map((r,i)=>({objectId:r.objectId,nodeId:'A'+i,source}));
  const conditions=moistureInput.weather.map((v,i)=>({conditionId:'C'+i,hourUTC:v.hourUTC,conditionSource:source,backgroundInflows:Object.keys(positions).map(nodeId=>({nodeId,flowM3s:nodeId==='J0'?.0001:0,source})),hydraulics:pipes.map(({objectId})=>({objectId,manningN:.013,roughnessSource:source,maxFillRatio:.5,fillLimitSource:source}))}));
  return {moistureInput,basis:'hour-mean-condensate-direct-gravity-demand-no-storage',densityKgM3:1000,densitySource:source,topology,bindings,conditions};
 }
 test('source-hour condensate drives actual BIM gravity capacity and edited diameter',async()=>{
  const x=await drainFixture(),r=await drain(x),a=Math.exp(-1),target=w(.6),out=w(.8),q1=100*(out+.002+(.008-out-.002)*a-target)/(1-a),q2=100*(out+.002-target),cap=Math.PI*.05**2/8*(.05/4)**(2/3)*Math.sqrt(.01)/.013;
  const pipe=(v,i,k)=>v.drainage.batch.conditions[i].rows.find(t=>t.objectId===k);
  assert.equal(r.coverage.knownDeviceHours,16);near(r.summary.completeSelectedCondensateKg,4*(q1+3*q2));near(pipe(r,0,'CT0').demandM3s,.0001+2*q1/3600000,1e-12);near(pipe(r,1,'CT1').demandM3s,2*q2/3600000,1e-12);near(pipe(r,0,'CT0').capacityM3s,cap,1e-12);assert.equal(pipe(r,0,'CT0').status,'solved');near(r.drainage.ledgers[0].globalDemandResidualM3s,0,1e-12);
  const changed=structuredClone(x),d=changed.moistureInput.jointInput.dynamicInput;d.project.bim.elements.find(e=>e.id==='CT0').geometry.diameter=.02;d.project=normalizeBuildingProject(d.project);d.expectedProjectSHA256=await hashJSON(d.project);const g=await drain(changed);
  assert.equal(pipe(g,0,'CT0').status,'capacity-exceeded');near(pipe(g,0,'CT0').capacityM3s,cap*(.01/.05)**(8/3),1e-12);assert.equal(pipe(g,0,'CT0').depthM,null);assert.equal(pipe(g,0,'CT1').status,'solved');await assert.rejects(drainSchedule(changed,r),/stale or altered/);
  const files=await drainSchedule(changed,g);assert.equal(files.sourceCSV.trim().split('\n').length,17);assert.equal(files.nodeCSV.trim().split('\n').length,33);console.log('condensate drainage',JSON.stringify({coverage:r.coverage,condensate:r.summary,firstTrunk:pipe(r,0,'CT0'),revisedTrunk:pipe(g,0,'CT0'),outlets:r.drainage.ledgers[0].outlets,referenceCap:cap,sourceBytes:Buffer.byteLength(files.sourceCSV),nodeBytes:Buffer.byteLength(files.nodeCSV)}));
 });
 test('missing moisture stops only dependent drainage; invalid connection and stale receipt rejected',async()=>{
  const x=await drainFixture(),r=await drain(x),gap=structuredClone(x);gap.moistureInput.rooms[0].schedule[1].generationKgH=null;const g=await drain(gap);
  assert.equal(g.coverage.knownDeviceHours,13);assert.equal(g.summary.completeSelectedCondensateKg,null);const row=(v,i,k)=>v.drainage.ledgers[i].pipes.find(t=>t.objectId===k);assert.equal(row(g,1,'CT0').designDemandM3s,null);assert.equal(row(g,1,'CD0').designDemandM3s,null);near(row(g,1,'CT1').designDemandM3s,row(r,1,'CT1').designDemandM3s,1e-12);assert.equal(g.drainage.ledgers[1].totalOutletM3s,null);
  const bad=structuredClone(x);bad.bindings[0].nodeId='A3';await assert.rejects(drain(bad),/same-level/);const missing=structuredClone(x);missing.conditions[0].backgroundInflows=missing.conditions[0].backgroundInflows.filter(n=>n.nodeId!=='J0');const v=await drain(missing);assert.equal(row(v,0,'CT0').designDemandM3s,null);assert.equal(v.coverage.knownDeviceHours,16);const tampered=structuredClone(r);tampered.sources[0].condensateKg=0;await assert.rejects(drainSchedule(x,tampered),/stale or altered/);console.log('drainage gap',JSON.stringify({coverage:g.coverage,summary:g.summary,dependent:row(g,1,'CT0'),independent:row(g,1,'CT1'),total:g.drainage.ledgers[1].totalOutletM3s}));
 });
 // WP-012 equivalent recirculation coil duty on actual source-hour moisture history.
 const {buildRoomDynamicLatentDuty:latent,buildRoomDynamicLatentDutySchedule:latentSchedule}=await import('../../dist/core/energy/room-dynamic-latent-duty.js');
 async function latentFixture(){
  const moistureInput=await fixture();return {moistureInput,basis:'hour-mean-equivalent-recirculation-at-end-room-temperature-electric-reheat',source,devices:moistureInput.rooms.map(r=>({objectId:r.objectId,source,dryAirKgS:.1,minimumCoilTemperatureC:0,maximumReheatKW:4,reheatEfficiency:.95,runningAuxiliaryKW:.02,offKW:.01,equipment:{id:r.objectId,source,powerBoundary:'unit-running-electric-input',partLoadFractions:[.01,1],temperatureRows:[{ambientC:10,availableCoolingKW:4,cop:[3,3]},{ambientC:30,availableCoolingKW:4,cop:[3,3]}]}}))};
 }
 test('equivalent latent coil closes independent water and enthalpy balance with electric reheat',async()=>{
  const x=await latentFixture(),r=await latent(x),h=r.hourly[0],a=Math.exp(-1),target=w(.6),out=w(.8),q1=100*(out+.002+(.008-out-.002)*a-target)/(1-a),q2=100*(out+.002-target),m=.1,wi=.008+(target-.008)*(1/(1-a)-1),wo=wi-q1/(3600*m);
  const pv=101325*wo/(.621945+wo),l=Math.log(pv/610.94),tc=243.04*l/(17.625-l),enthalpy=(t,w)=>1006*t+w*(2501000+1860*t),cool=m*(enthalpy(20,wi)-enthalpy(tc,wo))-q1/3600*4180*tc,reheat=m*(1006+1860*wo)*(20-tc);
  assert.equal(r.coverage.knownElectricRoomHours,16);near(h.meanHumidityRatio,wi);near(h.condensateCalculatedKg,q1);near(h.coilTemperatureC,tc,1e-7);near(h.coolingDemandKW,cool/1000);near(h.reheatDemandKW,reheat/1000);near(h.totalElectricKWh,cool/3000+reheat/950+.02);near(h.waterResidualKg,0);near(h.energyResidualW,0,1e-7);near(r.hourly.reduce((s,v)=>s+v.condensateCalculatedKg,0),4*(q1+3*q2));near(r.summary.combinedSelectedElectricKWh,r.summary.completeSelectedLatentElectricKWh+.32);assert.equal(r.summary.allSelectedMoistureEndpointsAndEquivalentDutyMet,true);
  const files=await latentSchedule(x,r);assert.equal(files.hourlyCSV.trim().split('\n').length,17);console.log('latent equivalent',JSON.stringify({coverage:r.coverage,summary:r.summary,first:h,reference:{q1,tc,coolingKW:cool/1000,reheatKW:reheat/1000},csvBytes:Buffer.byteLength(files.hourlyCSV)}));
 });
 test('latent duty capacity and missing evidence block totals without changing independent source histories',async()=>{
  const x=await latentFixture(),r=await latent(x),changed=structuredClone(x);for(const p of changed.devices[0].equipment.temperatureRows)p.availableCoolingKW=.1;const g=await latent(changed);assert.equal(g.coverage.unmetDutyRoomHours,4);assert.equal(g.coverage.knownElectricRoomHours,12);assert.equal(g.summary.completeSelectedLatentElectricKWh,null);assert.equal(g.summary.combinedSelectedElectricKWh,null);assert.ok(g.hourly.filter(v=>v.objectId===changed.devices[0].objectId).every(v=>v.totalElectricKWh===null&&v.reason==='cooling-capacity-limited'));assert.deepEqual(g.hourly.filter(v=>v.objectId!==changed.devices[0].objectId),r.hourly.filter(v=>v.objectId!==changed.devices[0].objectId));await assert.rejects(latentSchedule(changed,r),/stale or altered/);
  const gap=structuredClone(x);gap.moistureInput.rooms[0].schedule[1].generationKgH=null;const k=await latent(gap);assert.equal(k.coverage.knownElectricRoomHours,13);assert.equal(k.summary.combinedSelectedElectricKWh,null);const no=structuredClone(x);no.devices[0].reheatEfficiency=null;const u=await latent(no);assert.equal(u.coverage.knownElectricRoomHours,12);assert.equal(u.hourly[0].reason,'missing-reheat-or-auxiliary-condition');const low=structuredClone(x);low.devices[0].maximumReheatKW=0;const f=await latent(low);assert.equal(f.coverage.unmetDutyRoomHours,4);const bad=structuredClone(x);bad.devices[0].equipment.id='other';await assert.rejects(latent(bad),/identity mismatch/);console.log('latent gaps',JSON.stringify({capacity:g.coverage,capacitySummary:g.summary,gap:k.coverage,unknown:u.coverage,reheat:f.coverage}));
 });
 // WP-012 actual bounded equivalent coil delivery feeds the same room moisture state.
 const {buildDynamicRoomCoilFeedback:feedback,buildDynamicRoomCoilFeedbackSchedule:feedbackSchedule}=await import('../../dist/core/hvac/room-dynamic-moisture-service.js');
 async function feedbackFixture(){const x=await latentFixture();x.basis='hour-mean-neutral-coil-capacity-feedback-no-cycling';return x;}
 test('neutral coil capacity feeds forward actual humidity, actual condensate and energy',async()=>{
  const x=await feedbackFixture(),r=await feedback(x),a=Math.exp(-1),out=w(.8),target=w(.6),q1=100*(out+.002+(.008-out-.002)*a-target)/(1-a),q2=100*(out+.002-target);
  assert.equal(r.coverage.knownRoomHours,16);assert.equal(r.coverage.knownLatentElectricRoomHours,16);assert.equal(r.summary.allSelectedEndpointsMet,true);near(r.summary.completeSelectedCondensateKg,4*(q1+3*q2));near(r.summary.latentElectricKWh,26.189118324,1e-7);
  const changed=structuredClone(x);for(const p of changed.devices[0].equipment.temperatureRows)p.availableCoolingKW=.1;const g=await feedback(changed),affected=g.hourly.filter(h=>h.objectId===changed.devices[0].objectId),eq=out+.002;
  assert.equal(g.coverage.knownRoomHours,16);assert.equal(g.summary.knownUnmetEndpoints,4);near(affected[0].endHumidityRatio,eq+(.008-eq)*a);near(affected[3].endHumidityRatio,eq+(.008-eq)*a**4);assert.ok(affected.every(h=>h.condensateKg===0&&h.coil.totalElectricKWh===.01&&h.coil.status==='bounded-duty-limited'));near(g.summary.completeSelectedCondensateKg,3*(q1+3*q2));assert.deepEqual(g.hourly.filter(h=>h.objectId!==changed.devices[0].objectId),r.hourly.filter(h=>h.objectId!==changed.devices[0].objectId));
  const mid=structuredClone(x);for(const p of mid.devices[0].equipment.temperatureRows)p.availableCoolingKW=1.3;const m=await feedback(mid),h=m.hourly[0];assert.ok(h.condensateKg>0&&h.condensateKg<q1);assert.ok(h.coil.coolingKW<=1.3);near(h.endHumidityRatio,eq+(.008-eq)*a-h.condensateKg*(1-a)/100);near(h.balanceResidualKg,0);near(h.coil.waterResidualKg,0,1e-8);near(h.coil.energyResidualW,0,1e-7);near(h.coil.totalElectricKWh,h.coil.coolingKW/3+h.coil.reheatKW/.95+.02);
  await assert.rejects(feedbackSchedule(changed,r),/stale or altered/);const files=await feedbackSchedule(changed,g);assert.equal(files.hourlyCSV.trim().split('\n').length,17);console.log('coil feedback',JSON.stringify({base:r.summary,revised:g.summary,first:affected[0],last:affected[3],partial:h,csvBytes:Buffer.byteLength(files.hourlyCSV)}));
 });
 test('coil feedback isolates missing physical capacity from missing electricity',async()=>{
  const x=await feedbackFixture(),r=await feedback(x),gap=structuredClone(x);gap.devices[0].maximumReheatKW=null;const g=await feedback(gap);assert.equal(g.coverage.knownRoomHours,12);assert.equal(g.summary.completeSelectedCondensateKg,null);assert.equal(g.blocked[0].reason,'missing-coil-capacity-condition');assert.deepEqual(g.hourly,r.hourly.filter(h=>h.objectId!==gap.devices[0].objectId));
  const unknown=structuredClone(x);unknown.devices[0].reheatEfficiency=null;const u=await feedback(unknown);assert.equal(u.coverage.knownRoomHours,16);assert.equal(u.coverage.knownLatentElectricRoomHours,12);assert.equal(u.summary.latentElectricKWh,null);near(u.summary.completeSelectedCondensateKg,r.summary.completeSelectedCondensateKg);const missing=structuredClone(x);missing.moistureInput.rooms[0].schedule[1].generationKgH=null;const k=await feedback(missing);assert.equal(k.coverage.knownRoomHours,13);assert.equal(k.summary.completeSelectedCondensateKg,null);const tampered=structuredClone(r);tampered.hourly[0].condensateKg=0;await assert.rejects(feedbackSchedule(x,tampered),/stale or altered/);console.log('coil feedback gaps',JSON.stringify({physical:g.coverage,electric:u.coverage,source:k.coverage,blocked:g.blocked}));
 });
 // WP-012/013: only the capacity-constrained physical condensate enters the drain.
 const {buildRoomActualCoilCondensateDrainageHandoff:actualDrain,buildRoomActualCoilCondensateDrainageSchedule:actualDrainSchedule}=await import('../../dist/core/hvac/room-condensate-drainage-handoff.js');
 async function actualDrainFixture(){
  const {moistureInput,...rest}=await drainFixture(),coilInput=await feedbackFixture();
  coilInput.moistureInput=moistureInput;
  return {...rest,basis:'hour-mean-actual-neutral-coil-condensate-direct-gravity-no-storage',coilInput};
 }
 test('capacity-limited actual condensate, not requested removal, reaches the same BIM drainage network',async()=>{
  const x=await actualDrainFixture(),r=await actualDrain(x),a=Math.exp(-1),target=w(.6),out=w(.8),q1=100*(out+.002+(.008-out-.002)*a-target)/(1-a),q2=100*(out+.002-target);
  const pipe=(v,i,k)=>v.drainage.batch.conditions[i].rows.find(t=>t.objectId===k);
  assert.equal(r.association.sourceReceiptSchema,'tensorarchitect.dynamic-room-coil-feedback/1');assert.equal(r.coverage.knownDeviceHours,16);
  near(r.summary.completeSelectedCondensateKg,4*(q1+3*q2));near(pipe(r,0,'CT0').demandM3s,.0001+2*q1/3600000,1e-12);
  const low=structuredClone(x);for(const p of low.coilInput.devices[0].equipment.temperatureRows)p.availableCoolingKW=.1;
  const g=await actualDrain(low),affected=g.sources.filter(v=>v.objectId===low.coilInput.devices[0].objectId);
  assert.equal(g.coverage.knownDeviceHours,16);assert.ok(affected.every(v=>v.requiredRemovalKg>0&&v.condensateKg===0&&v.meanFlowM3s===0&&v.coilStatus==='bounded-duty-limited'));
  near(g.summary.completeSelectedCondensateKg,3*(q1+3*q2));near(pipe(g,0,'CT0').demandM3s,.0001+q1/3600000,1e-12);
  near(pipe(g,1,'CT1').demandM3s,pipe(r,1,'CT1').demandM3s,1e-12);
  near(g.drainage.ledgers[0].globalDemandResidualM3s,0,1e-12);
  const partial=structuredClone(x);for(const p of partial.coilInput.devices[0].equipment.temperatureRows)p.availableCoolingKW=1.3;
  const m=await actualDrain(partial),h=m.sources[0];assert.ok(h.condensateKg>0&&h.condensateKg<h.requiredRemovalKg);near(h.meanFlowM3s,h.condensateKg/3600000,1e-12);near(pipe(m,0,'CT0').demandM3s,.0001+(h.condensateKg+q1)/3600000,1e-12);
  await assert.rejects(actualDrainSchedule(low,r),/stale or altered/);
  const files=await actualDrainSchedule(low,g);assert.equal(files.sourceCSV.trim().split('\n').length,17);assert.equal(files.nodeCSV.trim().split('\n').length,33);assert.match(files.sourceCSV,/sourceReceiptSchema/);assert.match(files.sourceCSV,/requiredRemovalKg/);
  console.log('actual coil drainage',JSON.stringify({base:r.summary,revised:g.summary,partial:h,baseTrunk:pipe(r,0,'CT0').demandM3s,revisedTrunk:pipe(g,0,'CT0').demandM3s,independentTrunk:pipe(g,1,'CT1').demandM3s,sourceBytes:Buffer.byteLength(files.sourceCSV),nodeBytes:Buffer.byteLength(files.nodeCSV)}));
 });
 test('actual drainage separates missing physical capacity from electricity and rejects ideal receipt',async()=>{
  const x=await actualDrainFixture(),r=await actualDrain(x),p=(v,i,k)=>v.drainage.ledgers[i].pipes.find(t=>t.objectId===k);
  const gap=structuredClone(x);gap.coilInput.devices[0].maximumReheatKW=null;const g=await actualDrain(gap);
  assert.equal(g.coverage.knownDeviceHours,12);assert.equal(g.summary.completeSelectedCondensateKg,null);assert.equal(p(g,0,'CT0').designDemandM3s,null);near(p(g,0,'CT1').designDemandM3s,p(r,0,'CT1').designDemandM3s,1e-12);
  const electric=structuredClone(x);electric.coilInput.devices[0].reheatEfficiency=null;const e=await actualDrain(electric);assert.deepEqual(e.sources,r.sources);near(e.summary.completeSelectedCondensateKg,r.summary.completeSelectedCondensateKg);
  const ideal=await drainFixture(),idealReceipt=await drain(ideal);await assert.rejects(actualDrainSchedule(x,idealReceipt),/stale or altered/);await assert.rejects(actualDrain(ideal),/missing fields|未知字段/);
  const tampered=structuredClone(r);tampered.sources[0].condensateKg=0;await assert.rejects(actualDrainSchedule(x,tampered),/stale or altered/);
  console.log('actual coil drainage gaps',JSON.stringify({physical:g.coverage,electric:e.coverage,dependent:p(g,0,'CT0'),independent:p(g,0,'CT1')}));
 });

 // WP-012: actual capacity-constrained room electricity, without reconversion, in the operational ledger.
 const {accountRoomDynamicCoilEnergy:energy,buildRoomDynamicCoilEnergySchedule:energySchedule}=await import('../../dist/core/energy/room-dynamic-coil-energy-account.js');
 async function energyFixture(){
  const coilInput=await feedbackFixture(),d=coilInput.moistureInput.jointInput.dynamicInput,period=d.thermalInput.period;
  const accounting={format:'tensorarchitect-operational-energy',schemaVersion:1,id:'synthetic-coil-energy',name:'Selected rooms and disjoint lighting',basis:{source},boundary:{floorAreaM2:d.thermalInput.nodes.reduce((s,n)=>s+n.floorAreaM2,0),areaSource:source,weatherKey:'synthetic-weather',weatherSource:source,useProfileKey:'synthetic-use',useProfileSource:source,thermalServiceKey:'synthetic-selected-service',thermalServiceSource:source},period,systems:{heating:{carrier:'none',source},cooling:{carrier:'none',source},photovoltaic:{maximumExportKW:0,source}},steps:d.thermalInput.steps.map(s=>({id:s.id,start:s.start,end:s.end,source,heatingDemandKW:0,coolingDemandKW:0,heatingPerformanceRatio:null,coolingPerformanceRatio:null,performanceSource:source,electricLoadsKW:{fans:0,pumps:0,lighting:1,equipment:0,other:0},pvGenerationKW:.5,gridCarbonKgCO2ePerKWh:.6,districtHeatCarbonKgCO2ePerKWh:0,carbonFactorSource:source}))};
  return {basis:'selected-room-electricity-base-excludes-joined-devices-other-slot-reserved',source,expectedProjectSHA256:d.expectedProjectSHA256,coilInput,accounting};
 }
 test('dynamic coil energy ledger preserves actual device electricity, grid balance and humidity service',async()=>{
  const x=await energyFixture(),r=await energy(x),f=await feedback(x.coilInput),v=r.summary;
  assert.equal(v.expectedBuildingRooms,44);assert.equal(v.selectedRooms,4);assert.equal(v.accountedHours,4);assert.equal(v.knownDeviceRoomHours,16);assert.equal(v.completeCalendarYear,false);assert.equal(v.allSelectedHumidityEndpointsMet,true);
  near(v.completeSelectedDeviceElectricKWh,26.509118324,1e-7);near(v.completeSelectedDeviceElectricKWh,f.summary.combinedElectricKWh);near(v.completeSelectedGridImportKWh,v.completeSelectedDeviceElectricKWh+2);near(v.completeSelectedOperationalKgCO2e,.6*(v.completeSelectedDeviceElectricKWh+2));near(r.ledger.results.balances.electricityResidualKWh,0);near(r.ledger.results.totals.heatingElectricityKWh,0);near(r.ledger.results.totals.coolingElectricityKWh,0);near(r.ledger.results.totals.otherElectricityKWh,v.completeSelectedDeviceElectricKWh);
  const low=structuredClone(x);for(const p of low.coilInput.devices[0].equipment.temperatureRows)p.availableCoolingKW=.1;const g=await energy(low);assert.equal(g.summary.knownUnmetHumidityRoomHours,4);assert.equal(g.summary.allSelectedHumidityEndpointsMet,false);assert.ok(g.summary.completeSelectedDeviceElectricKWh<v.completeSelectedDeviceElectricKWh);near(g.summary.completeSelectedGridImportKWh,g.summary.completeSelectedDeviceElectricKWh+2);
  await assert.rejects(energySchedule(low,r),/stale or altered/);const files=await energySchedule(low,g);assert.equal(files.roomCSV.trim().split('\n').length,17);assert.equal(files.hourlyCSV.trim().split('\n').length,5);console.log('dynamic coil energy',JSON.stringify({base:v,revised:g.summary,first:r.hourly[0],balances:r.ledger.results.balances,roomBytes:Buffer.byteLength(files.roomCSV),hourBytes:Buffer.byteLength(files.hourlyCSV)}));
 });
 test('dynamic coil energy rejects overlap and stale sources, retains known component electricity and missing-hour coverage',async()=>{
  const x=await energyFixture(),r=await energy(x),gap=structuredClone(x);gap.coilInput.moistureInput.rooms[0].schedule[1].generationKgH=null;const g=await energy(gap);assert.equal(g.summary.accountedHours,1);assert.equal(g.summary.knownDeviceRoomHours,13);assert.equal(g.summary.completeSelectedGridImportKWh,null);assert.equal(g.summary.completeSelectedDeviceElectricKWh,null);near(g.summary.knownGridImportKWh,r.hourly[0].gridImportKWh);assert.equal(g.summary.unknownHumidityRoomHours,3);
  const e=structuredClone(x);e.coilInput.devices[0].reheatEfficiency=null;const u=await energy(e);assert.equal(u.summary.accountedHours,0);assert.equal(u.summary.unknownHumidityRoomHours,0);assert.equal(u.ledger,null);near(u.summary.knownComponentElectricKWh.heatingElectricKWh,.16);near(u.summary.knownComponentElectricKWh.coolingElectricKWh,.16);assert.equal(u.summary.knownDeviceRoomHours,12);
  const b=structuredClone(x);b.accounting.steps.splice(1,1);const z=await energy(b);assert.equal(z.summary.accountedHours,3);near(z.summary.completeSelectedDeviceElectricKWh,r.summary.completeSelectedDeviceElectricKWh);assert.equal(z.summary.completeSelectedOperationalKgCO2e,null);
  const bad=structuredClone(x);bad.accounting.steps[0].electricLoadsKW.other=1;await assert.rejects(energy(bad),/reserved/);const area=structuredClone(x);area.accounting.boundary.floorAreaM2++;await assert.rejects(energy(area),/area/);const tampered=structuredClone(r);tampered.roomRows[0].latentElectricKWh=0;await assert.rejects(energySchedule(x,tampered),/stale or altered/);console.log('dynamic coil energy gaps',JSON.stringify({physical:g.summary,electric:u.summary,base:z.summary}));
 });
 // WP-012 selected single-room leap-year replay; no time partition or state reset.
 test('dynamic coil energy selected room leap-year continuous replay',async()=>{
  const x=await energyFixture(),m=x.coilInput.moistureInput,j=m.jointInput,d=j.dynamicInput,t=d.thermalInput,N=8784,zone=t.nodes[0].id;
  t.nodes=t.nodes.slice(0,1);t.conductances=t.conductances.filter(v=>v.fromNodeId===zone);t.airflows=t.airflows.filter(v=>v.zoneId===zone);d.roomBindings=d.roomBindings.slice(0,1);j.heatingTerminals=j.heatingTerminals.slice(0,1);j.coolingTerminals=j.coolingTerminals.slice(0,1);m.rooms=m.rooms.slice(0,1);x.coilInput.devices=x.coilInput.devices.slice(0,1);
  const at=i=>new Date(Date.UTC(2024,0,1)+i*3600000).toISOString(),hours=fn=>Array.from({length:N},(_,i)=>fn(i));
  const step=t.steps[0],base=x.accounting.steps[0],humidity=m.weather[0],schedule=m.rooms[0].schedule[0];
  t.period={start:at(0),end:at(N)};t.solver.maximumStepSeconds=3600;
  t.steps=hours(i=>({...structuredClone(step),id:'hour-'+i,start:at(i),end:at(i+1),nodeGains:step.nodeGains.filter(v=>v.nodeId===zone),airflowConditions:step.airflowConditions.filter(v=>v.airflowId===t.airflows[0].id),zoneControls:step.zoneControls.filter(v=>v.zoneId===zone)}));
  d.weather.records=hours(i=>({hourUTC:at(i),temperatureC:20}));m.weather=hours(i=>({...humidity,hourUTC:at(i)}));m.rooms[0].schedule=hours(i=>({...schedule,hourUTC:at(i)}));
  x.accounting.period={...t.period};x.accounting.boundary.floorAreaM2=t.nodes[0].floorAreaM2;x.accounting.steps=hours(i=>({...structuredClone(base),id:'hour-'+i,start:at(i),end:at(i+1)}));
  const started=performance.now(),r=await energy(x),elapsed=performance.now()-started,v=r.summary;
  const a=Math.exp(-1),out=w(.8),target=w(.6),q1=100*(out+.002+(.008-out-.002)*a-target)/(1-a),q2=100*(out+.002-target);
  const electric=(start,end,q)=>{const wi=start+(end-start)*(1/(1-a)-1),wo=wi-q/360,pv=101325*wo/(.621945+wo),l=Math.log(pv/610.94),tc=243.04*l/(17.625-l),h=(t,w)=>1006*t+w*(2501000+1860*t);return (.1*(h(20,wi)-h(tc,wo))-q/3600*4180*tc)/3000+.1*(1006+1860*wo)*(20-tc)/950+.02+.02;};
  const reference=electric(.008,target,q1)+(N-1)*electric(target,target,q2);
  assert.equal(v.expectedBuildingRooms,44);assert.equal(v.selectedRooms,1);assert.equal(v.knownDeviceRoomHours,N);assert.equal(v.accountedHours,N);assert.equal(v.completeCalendarYear,true);assert.equal(v.allSelectedHumidityEndpointsMet,true);assert.equal(v.allSelectedSensibleServiceMet,true);assert.equal(v.buildingEnergyVerified,false);near(v.completeSelectedDeviceElectricKWh,reference,1e-5);near(v.completeSelectedGridImportKWh,reference+N*.5,1e-5);near(v.completeSelectedOperationalKgCO2e,.6*(reference+N*.5),1e-5);near(r.roomRows.reduce((s,h)=>s+h.condensateKg,0),q1+(N-1)*q2,1e-6);assert.equal(r.roomRows.at(-1).hourUTC,at(N-1));
  const files=await energySchedule(x,r);assert.equal(files.roomCSV.trim().split('\n').length,N+1);assert.equal(files.hourlyCSV.trim().split('\n').length,N+1);
  console.log('leap year coil ledger',JSON.stringify({elapsedMs:elapsed,inputBytes:Buffer.byteLength(JSON.stringify(x)),receiptBytes:Buffer.byteLength(JSON.stringify(r)),roomCSVBytes:Buffer.byteLength(files.roomCSV),hourlyCSVBytes:Buffer.byteLength(files.hourlyCSV),summary:v,reference,condensateKg:q1+(N-1)*q2}));
 });
}

test('return pressure snapshots inputs and receipt during asynchronous room recalculation',async t=>{
 for(const floorCount of [2,4]){
  const x=await pressureFixture(floorCount),original=structuredClone(x),baseline=await pressure(original);
  const pending=pressure(x);x.pressureConditions[0].pressureInput.availablePressurePa=0;
  const revised=await pressure(x),first=await pending;
  assert.deepEqual(first,baseline);assert.equal(first.association.pressureHandoffInputSHA256,await hashJSON(original));
  assert.equal(baseline.conditions[0].status,'calculated');assert.equal(revised.conditions[0].status,'requires-correction');assert.deepEqual(revised.conditions[1],baseline.conditions[1]);
  const p=baseline.conditions[0].pressureDelivery.results,byId=new Map(p.pressureSegments.map(s=>[s.id,s]));
  for(const path of p.pressurePaths)near(path.requiredPressurePa,100*path.returnFlowM3S**2+path.pathIds.reduce((sum,k)=>sum+byId.get(k).designLossPa,0));
  const expected=await pressureSchedules(original,baseline),bad=structuredClone(baseline);bad.association.pressureHandoffInputSHA256='tampered';
  const rejected=assert.rejects(pressureSchedules(original,bad),/stale or altered/);bad.association.pressureHandoffInputSHA256=baseline.association.pressureHandoffInputSHA256;await rejected;
  const mutable=structuredClone(baseline),files=pressureSchedules(original,mutable);mutable.association.pressureHandoffInputSHA256='tampered';assert.deepEqual(await files,expected);
  await assert.rejects(pressureSchedules(x,baseline),/stale or altered/);
  x.pressureConditions.shift();const missing=await pressure(x);assert.equal(missing.conditions[0].status,'blocked-pressure-input');assert.deepEqual(missing.conditions[1],baseline.conditions[1]);
  t.diagnostic(JSON.stringify({floorCount,paths:p.pressurePaths.length,ducts:byId.size,criticalPa:p.pressureBudget.criticalRequiredPressurePa,beforeAvailablePa:1000,afterAvailablePa:0,unchangedCondition:true,staleRejected:true,missingIsolated:true}));
 }
});

// WP-012: the explicit speed revision must propagate into the same air/return duty.
for(const floors of [2,4])test(`speed continuity ${floors} floors: affinity, heat/moisture, return pressure and stale receipt`,async()=>{
 const baseline=await pressureFixture(floors),y=await pressure(baseline),ratio=.9;
 const x=await pressureFixture(floors,ratio),z=await pressure(x),c=z.conditions[0],d=y.conditions[0];
 assert.equal(c.status,'calculated',c.reason);assert.equal(z.conditions[1].status,'calculated');
 const coil=c.airDelivery.results.coilDuty,old=d.airDelivery.results.coilDuty,p=c.pressureDelivery.results,prior=d.pressureDelivery.results;
 near(coil.m,ratio*old.m);near(coil.outdoorDryAirKgS,.2*coil.m);
 near(coil.coil.condensateKgS,coil.m*(coil.mixedAir.humidityRatio-a.w));
 near(coil.coil.coolingW-coil.coil.reheatW+coil.coil.condensateKgS*4180*coil.coil.coilTemperatureC,coil.m*(coil.mixedAir.enthalpyJPerKgDryAir-a.h));
 near(p.pressureBudget.criticalRequiredPressurePa,ratio**2*prior.pressureBudget.criticalRequiredPressurePa);
 for(const t of p.pressurePaths)near(t.requiredPressurePa,ratio**2*prior.pressurePaths.find(v=>v.spaceId===t.spaceId).requiredPressurePa);
 assert.equal(await hashJSON(z.conditions[1]),await hashJSON(y.conditions[1]));
 await assert.rejects(()=>verifyPressure(x,y),/stale/);
 const tables=await pressureSchedules(x,z);assert.equal(tables.association.pressureHandoffInputSHA256,await hashJSON(x));
 assert.equal(tables.pathsCSV.trim().split('\r\n').length,2*floors*11+1);assert.equal(tables.readyForConstruction,false);
 const wrong=structuredClone(x);wrong.pressureConditions[0].pressureInput.returnInputSHA256=baseline.pressureConditions[0].pressureInput.returnInputSHA256;
 const rejected=await pressure(wrong);assert.equal(rejected.conditions[0].status,'blocked-pressure-input');assert.equal(rejected.conditions[1].status,'calculated');
 const missing=structuredClone(x);delete missing.airHandoffInput.fanHandoffInput.fanConditions[0].fanSpeedSource;
 const blocked=await pressure(missing);assert.equal(blocked.conditions[0].status,'blocked-network-input');assert.equal(blocked.conditions[1].status,'calculated');
 console.log('speed continuity reference',JSON.stringify({floors,ratio,baselineDryAirKgS:old.m,revisedDryAirKgS:coil.m,baselineCriticalPa:prior.pressureBudget.criticalRequiredPressurePa,revisedCriticalPa:p.pressureBudget.criticalRequiredPressurePa,condensateKgS:coil.coil.condensateKgS,coolingW:coil.coil.coolingW,paths:p.pressurePaths.length}));
});
