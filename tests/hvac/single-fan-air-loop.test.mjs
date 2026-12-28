import test from 'node:test';
import assert from 'node:assert/strict';
import {returnFixture} from './room-air-return-route.test.mjs';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {writeFileSync,mkdirSync} from 'node:fs';
import {buildSingleFanAirLoop as solve} from '../../dist/core/hvac/single-fan-air-loop.js';
const S='Public synthetic explicit topology, air states and coefficients; not manufacturer data';
async function fixture(i=0){
 const {raw}=await returnFixture(),f=raw.roomServiceInput.fanInput,p=structuredClone(f.project),template=p.bim.elements.find(e=>e.id==='fan');
 for(const id of ['coil','recirc','outside','exhaust'])p.bim.elements.push({...structuredClone(template),id,name:id});
 const project=normalizeBuildingProject(p),by=new Map(project.bim.elements.map(x=>[x.id,x])),vs=.82,vr=.87,vo=.90;
 const component=async(objectId,massK,v)=>({objectId,objectSHA256:await hashJSON(by.get(objectId)),lossK:massK/v**2,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:2,source:S});
 const a=(...x)=>Promise.all(x.map(y=>component(...y))),P=30+i*2;
 const rooms=[];for(let j=0;j<2;j++){const k=j?9:4;rooms.push({spaceId:raw.returns[j].spaceId,supply:await a(['d'+j,k*.25,vs],['t'+j,k*.25,vs]),return:await a(['r-t'+j,k*.25,vr],['r-d'+j,k*.25,vr]),minimumSupplyM3S:.1,maximumSupplyM3S:1.5,minimumOutdoorDryAirKgS:.05,source:S});}
 return {project,expectedProjectSHA256:await hashJSON(project),topologySource:S,fan:{objectId:'fan',objectSHA256:await hashJSON(by.get('fan')),specificVolumeM3PerKgDryAir:vs,humidityRatio:.006,densityKgM3:1.006/vs,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:P,totalEfficiency:.5},{flowM3S:10,totalPressurePa:0,totalEfficiency:.5}]},commonSupply:await a(['trunk',2,vs]),commonReturn:await a(['r-trunk',3,vr]),internal:await a(['coil',4,.85]),recirculation:await a(['recirc',16,vr]),outdoor:await a(['outside',15,vo]),exhaust:await a(['exhaust',21,vr]),rooms};
}
test('independent closed-form pressure and dry-mass solution across 12 fan settings',async()=>{let max=0;const near=(a,b)=>{max=Math.max(max,Math.abs(a-b)/Math.max(1,Math.abs(b)));assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)));};for(let i=0;i<12;i++){const x=await fixture(i),y=await solve(x),r=y.results,P=30+i*2,K=2+3+4+1.44+5.76,slope=P*.82/10,m=2*P/(slope+Math.sqrt(slope*slope+4*K*P));assert.equal(y.status,'calculated');near(r.totalDryAirKgS,m);near(r.outdoorFraction,.4);near(r.outdoorDryAirKgS,.4*m);near(r.recirculatedDryAirKgS,.6*m);near(r.roomRows[0].dryAirKgS,.6*m);near(r.roomRows[1].dryAirKgS,.4*m);near(r.nodePressuresPa.collector,21*(.4*m)**2);near(r.nodePressuresPa.mixer,-15*(.4*m)**2);near(r.fan.operatingPoint.flowM3S,m*.82);near(r.fan.operatingPoint.fanTotalPressurePa,K*m*m);near(r.massResidualKgS,0);near(r.maxPressureResidualPa,0);assert.equal(r.components.length,14);assert.equal(y.readyForConstruction,false);assert.ok(r.uncoveredSpaceIds.length>0);}console.log('independent single fan',JSON.stringify({cases:12,maxScaledError:max}));});
test('stale references, incompatible states and incomplete topology reject; capacity failures retained',async()=>{const bad=[x=>x.expectedProjectSHA256='0'.repeat(64),x=>x.commonReturn[0].objectSHA256='0'.repeat(64),x=>x.exhaust[0].objectId=x.outdoor[0].objectId,x=>x.rooms[1].spaceId=x.rooms[0].spaceId,x=>x.internal=[],x=>x.recirculation[0].lossK=0,x=>x.fan.densityKgM3=1,x=>x.rooms[0].return[0].specificVolumeM3PerKgDryAir=.8,x=>x.outdoor[0].source=''];for(const f of bad){const x=await fixture();f(x);await assert.rejects(()=>solve(x));}const x=await fixture();x.rooms[0].minimumOutdoorDryAirKgS=1;assert.equal((await solve(x)).status,'requires-correction');x.rooms[0].minimumOutdoorDryAirKgS=.05;x.exhaust[0].maxFlowM3S=.01;assert.equal((await solve(x)).status,'requires-correction');console.log('negative cases',bad.length+2);});
test('same-model target-duty candidate, source identity and reference tables',async()=>{const x=await fixture(),vs=x.fan.specificVolumeM3PerKgDryAir,q=.215,m=q/vs,kA=4,kB=kA*(.105/.11)**2,kRoom=1/(1/Math.sqrt(kA)+1/Math.sqrt(kB))**2,K=2+3+4+kRoom+5.76,P=K*m*m;for(const d of [...x.rooms[1].supply,...x.rooms[1].return])d.lossK*=kB/9;x.rooms[0].maximumSupplyM3S=.106;x.rooms[1].maximumSupplyM3S=.111;x.rooms[1].minimumSupplyM3S=.100926;x.rooms.forEach(r=>r.minimumOutdoorDryAirKgS=.04);x.fan.curve=[{flowM3S:0,totalPressurePa:P+q,totalEfficiency:.5},{flowM3S:1,totalPressurePa:P+q-1,totalEfficiency:.5}];const y=await solve(x),r=y.results;assert.equal(y.status,'calculated');assert.equal(r.association.inputSHA256,await hashJSON(x));assert.equal(y.tables.length,2);assert.ok(Math.abs(r.fan.operatingPoint.flowM3S-q)<1e-10);assert.ok(Math.abs(r.roomRows[0].supplyFlowM3S-.105)<1e-10);assert.ok(Math.abs(r.roomRows[1].supplyFlowM3S-.11)<1e-10);console.log('nominal single fan',JSON.stringify({fan:r.fan.operatingPoint,rooms:r.roomRows,pressure:r.nodePressuresPa,outdoor:r.outdoorDryAirKgS,uncovered:r.uncoveredSpaceIds.length}));if(process.env.TA_AIR_LOOP_OUTPUT){const dir=process.env.TA_AIR_LOOP_OUTPUT;mkdirSync(dir,{recursive:true});writeFileSync(dir+'/input.json',JSON.stringify(x,null,2)+'\n');writeFileSync(dir+'/calculation.json',JSON.stringify(y,null,2)+'\n');for(const t of y.tables)writeFileSync(dir+'/'+t.id+'.csv',csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]));}});

import './paired-tree-pressure.test.mjs';

// Four public synthetic floors with different shared supply/return riser trees.
async function sharedFixture(floorCount=4){
 const {createBuildingProject}=await import('../../dist/core/building-project.js');
 const {emptyBimData}=await import('../../dist/core/bim-schema.js');
 const p=createBuildingProject({floorCount});p.schemaVersion=2;p.bim=emptyBimData();
 const sys='shared-air';p.bim.systems=[{id:sys,name:sys,discipline:'mechanical',description:S}];
 const vs=.82,vr=.87,vo=.90,coeff=new Map(),paths=[],reference=[];
 const add=(id,category,k,v)=>{p.bim.elements.push({id,name:id,category,levelId:p.levels[0].id,typeId:null,materialId:null,systemId:sys,phase:'new',locked:false,description:S,classification:null,properties:[],geometry:category==='duct'?{kind:'segment',start:[0,0,2],end:[1,0,2],section:'rectangle',width:.6,height:.4,wallThickness:.01}:{kind:'box',x:0,y:0,z:2,width:.4,depth:.4,height:.4,rotation:0}});coeff.set(id,{k,v});return id;};
 add('fan','equipment',0,vs);const cs=add('cs','duct',2,vs),cr=add('cr','duct',3,vr),coil=add('coil','equipment',4,.85),recirc=add('recirc','duct',16,vr),outside=add('outside','duct',15,vo),exhaust=add('exhaust','duct',21,vr);
 for(let j=1;j<floorCount;j++){add('S-riser-'+j,'duct',.5+j*.2,vs);add('R-riser-'+j,'duct',.6+j*.15,vr);}
 for(const [f,l] of p.levels.entries())for(const r of p.spaces.filter(r=>r.levelId===l.id)){
  const i=paths.length;paths.push({spaceId:r.id,supply:Array.from({length:f},(_,k)=>'S-riser-'+(k+1)),return:Array.from({length:floorCount-1-f},(_,k)=>'R-riser-'+(k+1)).reverse()});reference.push(.04+.0003*i);
 }
 const sharedFlows=new Map();for(const [i,r] of paths.entries())for(const id of [...r.supply,...r.return])sharedFlows.set(id,(sharedFlows.get(id)??0)+reference[i]);
 for(const [i,r] of paths.entries()){
  const loss=[...r.supply,...r.return].reduce((s,k)=>s+coeff.get(k).k*sharedFlows.get(k)**2,0),terminal=(80-loss)/reference[i]**2;
  r.supply.push(add('S-terminal-'+i,'equipment',terminal*.55,vs));r.return.unshift(add('R-terminal-'+i,'equipment',terminal*.45,vr));
 }
 const project=normalizeBuildingProject(p),by=new Map(project.bim.elements.map(e=>[e.id,e]));
 const component=async id=>{const {k,v}=coeff.get(id);return {objectId:id,objectSHA256:await hashJSON(by.get(id)),lossK:k/v**2,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:10,source:S};};
 const group=ids=>Promise.all(ids.map(component)),m=reference.reduce((s,x)=>s+x,0),q=m*vs,P=80+(2+3+4+5.76)*m*m;
 const rooms=await Promise.all(paths.map(async r=>({...r,supply:await group(r.supply),return:await group(r.return),minimumSupplyM3S:.01,maximumSupplyM3S:1,minimumOutdoorDryAirKgS:.001,source:S})));
 return {reference,raw:{sharedTree:true,project,expectedProjectSHA256:await hashJSON(project),topologySource:S,fan:{objectId:'fan',objectSHA256:await hashJSON(by.get('fan')),specificVolumeM3PerKgDryAir:vs,humidityRatio:.006,densityKgM3:1.006/vs,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:P+q,totalEfficiency:.5},{flowM3S:10,totalPressurePa:P+q-10,totalEfficiency:.5}]},commonSupply:await group([cs]),commonReturn:await group([cr]),internal:await group([coil]),recirculation:await group([recirc]),outdoor:await group([outside]),exhaust:await group([exhaust]),rooms}};
}
function independentShared(raw,y){
 assert.equal(y.status,'calculated',JSON.stringify(y.issues));const r=y.results,by=new Map(r.components.map(c=>[c.objectId,c])),mass=new Map(r.roomRows.map(c=>[c.spaceId,c.dryAirKgS])),flows=new Map();
 const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(b)),`${a} != ${b}`);
 for(const room of raw.rooms)for(const c of [...room.supply,...room.return])flows.set(c.objectId,(flows.get(c.objectId)??0)+mass.get(room.spaceId));
 for(const [id,m] of flows){const c=by.get(id);near(c.dryAirKgS,m);near(c.lossPa,c.lossK*(m*c.specificVolumeM3PerKgDryAir)**2);}
 for(const room of raw.rooms){let p=r.nodePressuresPa.supplyJ;for(const c of [...room.supply,...room.return]){const row=by.get(c.objectId);near(row.inletPressurePa,p);p-=row.lossPa;near(row.outletPressurePa,p);}near(p,r.nodePressuresPa.returnJ);}
 near(r.totalDryAirKgS,[...mass.values()].reduce((a,b)=>a+b,0));near(r.outdoorDryAirKgS,.4*r.totalDryAirKgS);near(r.exhaustDryAirKgS,r.outdoorDryAirKgS);near(r.recirculatedDryAirKgS,.6*r.totalDryAirKgS);near(r.fan.operatingPoint.fanTotalPressurePa,r.nodePressuresPa.fanOut-r.nodePressuresPa.fanIn);
 assert.equal(r.components.length,new Set(r.components.map(c=>c.objectId)).size);assert.equal(r.uncoveredSpaceIds.length,0);assert.equal(y.readyForConstruction,false);
 return r;
}
test('shared four-floor 44-room fan duty, pressure and dry mass from manufactured reference',async()=>{
 const {raw,reference}=await sharedFixture(),r=independentShared(raw,await solve(raw));assert.equal(r.roomRows.length,44);assert.equal(r.components.length,100);
 const error=Math.max(...r.roomRows.map((x,i)=>Math.abs(x.dryAirKgS-reference[i])));assert.ok(error<1e-9);assert.ok(r.conserved);console.log('shared fan manufactured',JSON.stringify({rooms:r.roomRows.length,components:r.components.length,totalDryAirKgS:r.totalDryAirKgS,flowM3S:r.fan.operatingPoint.flowM3S,pressurePa:r.fan.operatingPoint.fanTotalPressurePa,outdoorDryAirKgS:r.outdoorDryAirKgS,maxMassError:error,maxPressureResidualPa:r.maxPressureResidualPa}));
});
test('shared tree revision, repeated identity, stale BIM and unmet service',async()=>{
 const {raw}=await sharedFixture(),a=independentShared(raw,await solve(raw));for(const r of raw.rooms)for(const c of r.supply)if(c.objectId==='S-riser-2')c.lossK*=10;
 const b=independentShared(raw,await solve(raw));assert.ok(b.totalDryAirKgS<a.totalDryAirKgS);assert.notEqual(a.association.inputSHA256,b.association.inputSHA256);
 const inconsistent=structuredClone(raw);inconsistent.rooms.find(r=>r.supply.some(c=>c.objectId==='S-riser-2')).supply.find(c=>c.objectId==='S-riser-2').lossK*=2;await assert.rejects(()=>solve(inconsistent),/inconsistent shared component/);
 const stale=structuredClone(raw);stale.expectedProjectSHA256='0'.repeat(64);await assert.rejects(()=>solve(stale),/stale project/);
 const legacy=structuredClone(raw);delete legacy.sharedTree;await assert.rejects(()=>solve(legacy),/duplicate/);
 raw.rooms[0].minimumOutdoorDryAirKgS=1;assert.equal((await solve(raw)).status,'requires-correction');console.log('shared fan revision',JSON.stringify({before:a.totalDryAirKgS,after:b.totalDryAirKgS,maxPressureResidualPa:b.maxPressureResidualPa}));
});

import {buildRoomConditionBatch} from '../../dist/core/hvac/room-condition-batch.js';
import {psychrometricState} from '../../dist/core/hvac/psychrometrics.js';
import {buildRoomConditionPressureHandoff,buildRoomConditionPressureSchedules,verifyRoomConditionPressureHandoff} from '../../dist/core/hvac/room-condition-pressure-handoff.js';
test('four-floor pressure handoff binds actual duty to room loads, and isolates changed or missing condition',async()=>{
 const {raw:loop}=await sharedFixture(),supply={temperatureC:15,relativeHumidity:.6,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}},air=psychrometricState(supply),old=loop.fan.specificVolumeM3PerKgDryAir,vs=air.specificVolumeM3PerKgDryAir;
 for(const c of [...loop.commonSupply,...loop.rooms.flatMap(r=>r.supply)]){c.lossK*=old**2/vs**2;c.specificVolumeM3PerKgDryAir=vs;}
 loop.fan.specificVolumeM3PerKgDryAir=vs;loop.fan.humidityRatio=air.humidityRatio;loop.fan.densityKgM3=(1+air.humidityRatio)/vs;
 const rooms=loop.rooms.map(r=>({spaceId:r.spaceId,terminalId:r.supply.at(-1).objectId,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'wall',conductanceWK:10,temperatureC:30,source:S}],internalSensibleW:100,moistureKgS:.00001,loadSource:S,minimumSupplyM3S:0,minimumSupplySource:S,mappingSource:S}));
 const good={conditionId:'base',conditionSource:S,supply,rooms},bad=structuredClone(good),missing=structuredClone(good),mismatch=structuredClone(good);
 bad.conditionId='higher-load';bad.rooms[0].internalSensibleW=30000;missing.conditionId='missing';delete missing.rooms[0].boundaries;mismatch.conditionId='wrong-state';
 const wrong=structuredClone(loop);wrong.fan.humidityRatio+=.001;
 const batchInput={project:loop.project,expectedProjectSHA256:loop.expectedProjectSHA256,conditions:[good,bad,missing,mismatch]},batchReceipt=await buildRoomConditionBatch(batchInput);
 const input={batchInput,batchReceipt,loopConditions:[{conditionId:'base',loopInput:loop},{conditionId:'higher-load',loopInput:loop},{conditionId:'missing',loopInput:loop},{conditionId:'wrong-state',loopInput:wrong}]};
 const y=await buildRoomConditionPressureHandoff(input),[a,b,c,d]=y.conditions;
 assert.equal(a.status,'calculated',JSON.stringify(a.delivery?.issues));assert.equal(a.servicePassedRooms,44);assert.equal(a.roomRows.length,44);
 const rawDuty=await solve(loop);for(const row of a.roomRows){const q=rawDuty.results.roomRows.find(v=>v.spaceId===row.spaceId);assert.ok(Math.abs(q.supplyFlowM3S-row.actualFlowM3S)<1e-10);assert.ok(Math.abs(row.sensibleCapacityW-q.dryAirKgS*(1006+1860*air.humidityRatio)*11)<1e-9);}
 assert.equal(b.status,'requires-correction');assert.equal(b.servicePassedRooms,43);assert.equal(b.roomRows[0].demandPassed,false);assert.equal(b.actualFlowM3S,a.actualFlowM3S);
 assert.equal(c.status,'blocked-room-coverage');assert.equal(c.coverage.loadCalculated,43);assert.equal(c.actualFlowM3S,null);assert.equal(d.status,'blocked-loop-input');assert.match(d.reason,/supply air state/);
 const schedule=await buildRoomConditionPressureSchedules(input,y);assert.equal(schedule.roomCSV.split('\r\n').length,178);assert.equal(schedule.readyForConstruction,false);
 const revised=structuredClone(input);revised.batchInput.conditions[0].rooms[0].internalSensibleW+=1;await assert.rejects(()=>buildRoomConditionPressureHandoff(revised),/stale/);
 const forged=structuredClone(y);forged.conditions[0].roomRows[0].actualFlowM3S+=.1;await assert.rejects(()=>verifyRoomConditionPressureHandoff(input,forged),/stale or altered/);
 const wrongTerminal=structuredClone(input);wrongTerminal.loopConditions[0].loopInput.rooms[0].supply.at(-1).objectId='not-the-terminal';assert.equal((await buildRoomConditionPressureHandoff(wrongTerminal)).conditions[0].status,'blocked-loop-input');
 console.log('four-floor room pressure handoff',JSON.stringify({rooms:a.roomRows.length,actualFlowM3S:a.actualFlowM3S,basePassed:a.servicePassedRooms,revisionPassed:b.servicePassedRooms,missingCalculated:c.coverage.loadCalculated}));
});

import {solvePairedTreePressure} from '../../dist/core/hvac/paired-tree-pressure.js';
import {bindRoomPressureCondition,evaluateRoomPressureService} from '../../dist/core/hvac/room-condition-pressure-handoff.js';
// Independent manufactured pressure solution feeding actual room service calculations.
// This verifies the numerical subchain, not a fan or BIM operating point.
function pressureServiceReference(){
 const require=(v,l)=>{if(!v)throw new Error(l);},near=(a,b,t)=>require(Math.abs(a-b)<=t,'independent reference mismatch');
 const source='public synthetic pressure and load reference',s=psychrometricState({temperatureC:15,relativeHumidity:.6,pressurePa:101325,sources:{temperatureC:source,relativeHumidity:source,pressurePa:source}});
 const desired=Array.from({length:44},(_,i)=>.04+.0003*i),paths=[],edges=[];
 const edge=(id,side,massK)=>({id,side,massK,minDryAirKgS:0,maxDryAirKgS:10,source});
 for(let k=1;k<=3;k++){edges.push(edge('s-riser-'+k,'supply',.6+k*.2),edge('r-riser-'+k,'return',.8+k*.1));}
 for(let i=0;i<44;i++){const f=Math.floor(i/11);paths.push({spaceId:'room-'+i,supplyPath:Array.from({length:f},(_,k)=>'s-riser-'+(k+1)),returnPath:Array.from({length:3-f},(_,k)=>'r-riser-'+(k+1)),minimumDryAirKgS:.01,source});}
 for(const [i,p] of paths.entries()){
  let sharedLoss=0;
  for(const k of [...p.supplyPath,...p.returnPath]){const m=paths.reduce((a,q,j)=>a+([...q.supplyPath,...q.returnPath].includes(k)?desired[j]:0),0);sharedLoss+=edges.find(e=>e.id===k).massK*m*m;}
  const k=(80-sharedLoss)/desired[i]**2;edges.push(edge('terminal-'+i,'supply',.55*k),edge('return-terminal-'+i,'return',.45*k));p.supplyPath.push('terminal-'+i);p.returnPath.push('return-terminal-'+i);
 }
 const input={pressurePa:80,pressureSource:source,edges,rooms:paths},ref=solvePairedTreePressure(input);
 require(ref.conserved&&ref.status==='pass-given-inputs','pressure subsolver failed');require(ref.edgeRows.length===94,'unexpected edge count');
 let maxMassError=0;for(const [i,r] of ref.roomRows.entries()){maxMassError=Math.max(maxMassError,Math.abs(r.dryAirKgS-desired[i]));near(r.dryAirKgS,desired[i],1e-9);}
 const candidateRows=paths.map((p,i)=>({spaceId:p.spaceId,terminalId:'terminal-'+i,temperatureC:26,relativeHumidity:.55,stateSource:source}));
 const roomRows=paths.map((p,i)=>({spaceId:p.spaceId,levelId:'floor-'+Math.floor(i/11),requiredFlowM3S:.02,sensibleW:140,moistureKgS:.00001,issues:[]}));
 const c={completeRoomServiceFields:{},supply:s,candidateRows,roomRows},loop={expectedProjectSHA256:'synthetic-reference',fan:{specificVolumeM3PerKgDryAir:s.specificVolumeM3PerKgDryAir,humidityRatio:s.humidityRatio},rooms:paths.map(p=>({spaceId:p.spaceId,supply:p.supplyPath.map(objectId=>({objectId}))}))};
 bindRoomPressureCondition(c,loop,'synthetic-reference');
 const delivery=result=>({conserved:result.conserved,allProjectRoomObjectsMapped:true,roomRows:result.roomRows.map(v=>({...v,supplyFlowM3S:v.dryAirKgS*s.specificVolumeM3PerKgDryAir,outdoorDryAirKgS:.4*v.dryAirKgS}))});
 const a=evaluateRoomPressureService(c,delivery(ref));require(a.every(x=>x.servicePassed),'baseline room service');
 for(const [i,v] of a.entries())near(v.sensibleCapacityW,desired[i]*(1006+1860*s.humidityRatio)*11,1e-7);
 const revised=JSON.parse(JSON.stringify(input));revised.edges.find(e=>e.id==='s-riser-2').massK*=10;
 const rr=solvePairedTreePressure(revised);require(rr.conserved&&rr.totalDryAirKgS<ref.totalDryAirKgS,'resistance revision not solved');const b=evaluateRoomPressureService(c,delivery(rr));
 require(b.some((v,i)=>Math.abs(v.actualFlowM3S-a[i].actualFlowM3S)>1e-6),'revision did not propagate');
 const loadRevision=JSON.parse(JSON.stringify(c));loadRevision.roomRows[0].sensibleW=30000;
 const d=evaluateRoomPressureService(loadRevision,delivery(rr));require(d.filter(v=>v.servicePassed).length===43&&d[0].actualFlowM3S===b[0].actualFlowM3S,'unmet room load not isolated');
 return {rooms:a.length,edges:ref.edgeRows.length,maxMassError,baseMassKgS:ref.totalDryAirKgS,revisedMassKgS:rr.totalDryAirKgS,baseMaxResidualPa:ref.maxPressureResidualPa,revisedMaxResidualPa:rr.maxPressureResidualPa,basePassed:a.filter(v=>v.servicePassed).length,revisedLoadPassed:d.filter(v=>v.servicePassed).length};
}
test('actual radial pressure subsolver propagates manufactured four-floor revision into room service',()=>{console.log('radial room-service reference',JSON.stringify(pressureServiceReference()));});

import {mixMoistAir} from '../../dist/core/hvac/psychrometrics.js';
import {buildRoomConditionPressureThermalHandoff,buildRoomConditionPressureThermalSchedules,verifyRoomConditionPressureThermalHandoff} from '../../dist/core/hvac/room-condition-pressure-handoff.js';
test('four-floor solved pressure duty feeds ideal coil and isolates thermal capacity and missing data',async()=>{
 const {raw:loop}=await sharedFixture(),pressurePa=101325,src={temperatureC:S,relativeHumidity:S,pressurePa:S},supply={temperatureC:15,relativeHumidity:.6,pressurePa,sources:src},sa=psychrometricState(supply),ret=psychrometricState({temperatureC:26,relativeHumidity:.55,pressurePa,sources:src}),outdoor={temperatureC:34,relativeHumidity:.65,source:S},oa=psychrometricState({temperatureC:34,relativeHumidity:.65,pressurePa,sources:src});
 const stream=(a,m)=>({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,dryAirKgS:m,sources:{temperatureC:S,relativeHumidity:S,dryAirKgS:S}}),mixed=mixMoistAir({pressurePa,sources:{pressurePa:S},streams:[stream(oa,.4),stream(ret,.6)]}).outlet;
 const rebase=(group,v)=>{for(const c of group){c.lossK*=c.specificVolumeM3PerKgDryAir**2/v**2;c.specificVolumeM3PerKgDryAir=v;}};
 rebase([...loop.commonSupply,...loop.rooms.flatMap(r=>r.supply)],sa.specificVolumeM3PerKgDryAir);rebase([...loop.commonReturn,...loop.rooms.flatMap(r=>r.return),...loop.recirculation,...loop.exhaust],ret.specificVolumeM3PerKgDryAir);rebase(loop.outdoor,oa.specificVolumeM3PerKgDryAir);rebase(loop.internal,mixed.specificVolumeM3PerKgDryAir);
 Object.assign(loop.fan,{specificVolumeM3PerKgDryAir:sa.specificVolumeM3PerKgDryAir,humidityRatio:sa.humidityRatio,densityKgM3:(1+sa.humidityRatio)/sa.specificVolumeM3PerKgDryAir});
 const rooms=loop.rooms.map(r=>({spaceId:r.spaceId,terminalId:r.supply.at(-1).objectId,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'wall',conductanceWK:10,temperatureC:30,source:S}],internalSensibleW:100,moistureKgS:.00001,loadSource:S,minimumSupplyM3S:0,minimumSupplySource:S,mappingSource:S}));
 const names=['base','small-coil','missing-thermal','missing-room','changed-resistance'],conditions=names.map(conditionId=>({conditionId,conditionSource:S,supply,rooms:structuredClone(rooms)}));delete conditions[3].rooms[0].boundaries;
 const changed=structuredClone(loop);for(const r of changed.rooms)for(const c of r.supply)if(c.objectId==='S-riser-2')c.lossK*=10;
 const batchInput={project:loop.project,expectedProjectSHA256:loop.expectedProjectSHA256,conditions},batchReceipt=await buildRoomConditionBatch(batchInput),pressureInput={batchInput,batchReceipt,loopConditions:names.map(conditionId=>({conditionId,loopInput:conditionId==='changed-resistance'?changed:loop}))},pressureReceipt=await buildRoomConditionPressureHandoff(pressureInput);
 const coil={objectId:'coil',minimumTemperatureC:0,maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:S},thermalConditions=names.filter(n=>n!=='missing-thermal').map(conditionId=>({conditionId,outdoor,coil:conditionId==='small-coil'?{...coil,maximumCoolingW:1}:coil})),input={pressureInput,pressureReceipt,thermalConditions};
 const y=await buildRoomConditionPressureThermalHandoff(input),[a,b,c,d,e]=y.conditions;
 assert.equal(a.status,'calculated',JSON.stringify(a.thermalDelivery?.issues??a.reason));assert.equal(a.servicePassedRooms,44);assert.equal(b.status,'requires-correction');assert.equal(b.thermalDelivery.results.thermalDuty.capacityPassed,false);assert.equal(c.status,'blocked-thermal-input');assert.equal(c.servicePassedRooms,44);assert.equal(d.status,'blocked-pressure');assert.equal(d.coverage.loadCalculated,43);assert.equal(e.status,'calculated');
 const duty=a.thermalDelivery.results.thermalDuty,t=duty.thermal,m=duty.totalDryAirKgS,mo=duty.outdoorDryAirKgS,mr=m-mo,near=(x,z)=>assert.ok(Math.abs(x-z)<=1e-8*Math.max(1,Math.abs(z)),`${x} != ${z}`);
 near(m,pressureReceipt.conditions[0].delivery.results.totalDryAirKgS);near(mo,.4*m);near(mixed.humidityRatio,(mo*oa.humidityRatio+mr*ret.humidityRatio)/m);near(t.condensateKgS,mo*oa.humidityRatio+mr*ret.humidityRatio-m*t.supply.humidityRatio);near(t.coolingW-t.reheatW+t.condensateEnthalpyW,mo*oa.enthalpyJPerKgDryAir+mr*ret.enthalpyJPerKgDryAir-m*t.supply.enthalpyJPerKgDryAir);
 const revised=e.thermalDelivery.results.thermalDuty;assert.ok(revised.totalDryAirKgS<m);assert.ok(revised.thermal.coolingW<t.coolingW);near(revised.thermal.coolingW/t.coolingW,revised.totalDryAirKgS/m);
 const system=await buildRoomConditionSystemSchedules(input,y);
 assert.equal(system.tables.summary.rowCount,5);assert.equal(system.tables.rooms.rowCount,220);
 assert.equal(system.tables.components.rowCount,400);assert.equal(system.tables.devices.rowCount,360);
 assert.equal(system.tables.paths.rowCount,1248); // 4 solved conditions, each 44*(3 risers+2 terminals+2 trunks)+4 other path references
 const alteredSystem=structuredClone(y);alteredSystem.conditions[0].thermalDelivery.results.thermalDuty.thermal.coolingW+=1;
 await assert.rejects(()=>buildRoomConditionSystemSchedules(input,alteredSystem),/stale or altered/);
 if(process.env.TA_SYSTEM_SCHEDULE_OUTPUT){const dir=process.env.TA_SYSTEM_SCHEDULE_OUTPUT;mkdirSync(dir,{recursive:true});for(const [name,table] of Object.entries(system.tables))writeFileSync(dir+'/'+name+'.csv',table.csv);}
 const schedule=await buildRoomConditionPressureThermalSchedules(input,y);assert.equal(schedule.thermalCSV.split('\r\n').length,7);assert.equal(schedule.readyForConstruction,false);
 const forged=structuredClone(y);forged.conditions[0].thermalDelivery.results.thermalDuty.thermal.coolingW+=1;await assert.rejects(()=>verifyRoomConditionPressureThermalHandoff(input,forged),/stale or altered/);
 const badState=structuredClone(input);badState.thermalConditions[0].outdoor={...badState.thermalConditions[0].outdoor,temperatureC:36};const bad=await buildRoomConditionPressureThermalHandoff(badState);assert.equal(bad.conditions[0].status,'blocked-thermal-input');assert.equal(bad.conditions[0].servicePassedRooms,44);assert.equal(bad.conditions[4].status,'calculated');
 if(process.env.TA_PRESSURE_THERMAL_OUTPUT){const dir=process.env.TA_PRESSURE_THERMAL_OUTPUT;mkdirSync(dir,{recursive:true});writeFileSync(dir+'/thermal.csv',schedule.thermalCSV);}
 console.log('four-floor pressure thermal duty',JSON.stringify({rooms:a.servicePassedRooms,massKgS:m,outdoorKgS:mo,coolingW:t.coolingW,reheatW:t.reheatW,condensateKgS:t.condensateKgS,energyResidualW:t.energyResidualW,waterResidualKgS:t.waterResidualKgS,revisedMassKgS:revised.totalDryAirKgS,revisedCoolingW:revised.thermal.coolingW,statuses:y.conditions.map(v=>v.status)}));
});

import {buildRoomConditionSystemSchedules,projectVerifiedRoomSystemSchedules} from '../../dist/core/hvac/room-condition-system-schedules.js';
function scheduleProjectionReference(project){
 const ref=(objectId)=>({objectId,objectSHA256:'synthetic-'+objectId});
 const groups={commonSupply:[ref('s')],commonReturn:[ref('r')],internal:[ref('coil')],recirculation:[ref('mix')],outdoor:[ref('oa')],exhaust:[ref('ea')]};
 const rooms=Array.from({length:44},(_,i)=>({spaceId:'room-'+i,supply:[ref('s'+i)],return:[ref('r'+i)]}));
 const all=[...Object.values(groups).flat(),...rooms.flatMap(r=>[...r.supply,...r.return])];
 const loop={...groups,rooms,fan:{...ref('fan'),curveSource:'public synthetic reference'},project:{bim:{elements:[...all,ref('fan')].map(x=>({id:x.objectId,category:['coil','fan'].includes(x.objectId)?'equipment':'duct'}))}}};
 const association={projectSHA256:'synthetic-model',pressureHandoffInputSHA256:'synthetic-pressure'},ta={...association,pressureThermalInputSHA256:'synthetic-thermal'};
 // Manufactured prescribed-flow data, independent arithmetic: each room mass 0.05,
 // shared trunk 2.2 kg/s, external 0.88 kg/s; not a production pressure solver test.
 const m=44*.05,componentRows=all.map(x=>{const mass=['s','r','coil'].includes(x.objectId)?m:x.objectId==='mix'?.6*m:['oa','ea'].includes(x.objectId)?.4*m:.05;const q=.8*mass,k=2;return {...x,path:'synthetic',lossK:k,specificVolumeM3PerKgDryAir:.8,dryAirKgS:mass,flowM3S:q,inletPressurePa:20,outletPressurePa:20-k*q*q,lossPa:k*q*q,withinRange:true,source:'public synthetic prescribed flow'};});
 const rows=rooms.map((r,i)=>({spaceId:r.spaceId,levelId:'floor-'+Math.floor(i/11),sensibleW:100,actualFlowM3S:.04,actualDryAirKgS:.05,servicePassed:true,issues:[]}));
 const p={conditionId:'base',status:'calculated',coverage:{loadCalculated:44},roomRows:rows,servicePassedRooms:44,actualFlowM3S:m*.8,delivery:{results:{conserved:true,components:componentRows,totalDryAirKgS:m,outdoorDryAirKgS:.4*m,fan:{operatingPoint:{flowM3S:m*.8,fanTotalPressurePa:100,shaftPowerW:m*.8*100/.5}}}}};
 const missing={...p,conditionId:'missing',status:'blocked-room-coverage',coverage:{loadCalculated:43},roomRows:rows.map(({actualFlowM3S,actualDryAirKgS,servicePassed,...v})=>v),servicePassedRooms:null,actualFlowM3S:null,delivery:null};
 const t={conditionId:'base',pressureStatus:p.status,status:'calculated',thermalDelivery:{results:{thermalDuty:{coilObjectId:'coil',capacityPassed:true,thermal:{coolingW:10000,reheatW:1000,condensateKgS:.01}}}}};
 const tm={conditionId:'missing',pressureStatus:missing.status,status:'blocked-pressure'};
 const input={loopConditions:[{conditionId:'base',loopInput:loop}]},pressure={association,conditions:[p,missing]},thermal={association:ta,conditions:[t,tm]};
 const result=project(input,pressure,thermal);
 const check=(v,msg)=>{if(!v)throw new Error(msg);};
 check(result.tables.summary.rowCount===2,'condition coverage');
 check(result.tables.rooms.rowCount===88,'room coverage');
 check(result.tables.components.rowCount===94,'unique pressure component count');
 check(result.tables.devices.rowCount===2,'only fan and coil are equipment');
 check(result.tables.paths.rowCount===180,'ordered path memberships');
 check(!result.tables.components.csv.includes('"missing"'),'blocked condition leaked components');
 check(result.tables.rooms.csv.includes('"missing"'),'missing rooms lost');
 check(result.tables.paths.csv.includes('"supply","room-0","1","s"'),'common supply first');
 check(result.tables.paths.csv.includes('"return","room-0","2","r"'),'common return last');
 check(result.tables.devices.csv.includes('"352.00000000000006"')||result.tables.devices.csv.includes('"352"')||result.tables.devices.csv.includes(String(m*.8*100/.5)),'fan shaft power absent');
 const altered=JSON.parse(JSON.stringify(thermal));altered.association.projectSHA256='old';
 let rejected=false;try{project(input,pressure,altered);}catch(e){rejected=/revision/.test(e.message);}check(rejected,'stale revision accepted');
 const dup=JSON.parse(JSON.stringify(pressure));dup.conditions[0].delivery.results.components.push(dup.conditions[0].delivery.results.components[0]);
 rejected=false;try{project(input,dup,thermal);}catch(e){rejected=/duplicate/.test(e.message);}check(rejected,'duplicate component accepted');
 return result;
}
test('schedule projection preserves coverage and ordered references without double-counting',()=>{scheduleProjectionReference(projectVerifiedRoomSystemSchedules);});

import {measureScheduleDuct} from '../../dist/core/hvac/room-condition-system-schedules.js';
function ductGeometryReference(measure,projectSchedules){
 const p={levels:[{id:'L03',buildingId:'B',elevation:7}],buildings:[{id:'B',x:100,y:-20}]};
 const e={id:'duct-a',category:'duct',levelId:'L03',systemId:'supply',geometry:{kind:'segment',section:'rectangle',start:[1,2,3],end:[4,6,15],width:.4,height:.3,wallThickness:.01}};
 const c={objectId:e.id,objectSHA256:'synthetic-geometry-reference',path:'supply-tree'};
 const near=(a,b)=>{if(!Number.isFinite(a)||Math.abs(a-b)>1e-12*Math.max(1,Math.abs(b)))throw Error(a+' != '+b);};
 const eq=(a,b)=>{if(a!==b)throw Error(a+' != '+b);};
 const r=measure(p,e,c);eq(r.geometryStatus,'straight-segment-reference');near(r.lengthM,13);near(r.innerAreaM2,.38*.28);near(r.grossOuterLateralAreaM2,18.2);near(r.startXM,101);near(r.startYM,-18);near(r.startZM,10);near(r.endZM,22);
 const revised=JSON.parse(JSON.stringify(e));revised.geometry.end=[1,2,8];revised.geometry.section='circle';revised.geometry.diameter=.2;const q=measure(p,revised,{...c,objectSHA256:'synthetic-revised'});
 near(q.lengthM,5);near(q.innerAreaM2,Math.PI*.09**2);near(q.grossOuterLateralAreaM2,Math.PI);eq(q.objectSHA256,'synthetic-revised');eq(q.outerWidthM,undefined);
 const invalid=JSON.parse(JSON.stringify(revised));invalid.geometry.wallThickness=.11;const u=measure(p,invalid,c);eq(u.geometryStatus,'unmeasured');eq(u.lengthM,undefined);eq(measure({...p,levels:[]},e,c).geometryStatus,'unmeasured');
 const a={projectSHA256:'public-synthetic',pressureHandoffInputSHA256:'base'},prefix={...a,pressureThermalInputSHA256:'thermal'};
 const ref={objectId:e.id,objectSHA256:c.objectSHA256},fan={objectId:'fan',objectSHA256:'synthetic-fan',curveSource:'public synthetic'};
 const loop={project:{...p,bim:{elements:[e,{id:'fan',category:'equipment'}]}},fan,rooms:[{spaceId:'synthetic-room',supply:[],return:[]}],commonSupply:[ref],commonReturn:[],internal:[],recirculation:[],outdoor:[],exhaust:[]};
 const pressure={association:a,conditions:[{conditionId:'base',status:'calculated',coverage:{loadCalculated:0},roomRows:[],actualFlowM3S:1,delivery:{results:{conserved:true,components:[{...c,lossK:2,flowM3S:1}],fan:{operatingPoint:{flowM3S:1}}}}},{conditionId:'missing',status:'blocked-loop-input',coverage:{loadCalculated:0},roomRows:[],actualFlowM3S:null}]};
 const thermal={association:prefix,conditions:pressure.conditions.map(x=>({conditionId:x.conditionId,pressureStatus:x.status,status:'blocked-thermal-input'}))};
 const output=projectSchedules({loopConditions:[{conditionId:'base',loopInput:loop}]},pressure,thermal);
 eq(output.tables.ductGeometry.rowCount,1);if(output.tables.ductGeometry.csv.includes('"missing"'))throw Error('blocked condition geometry emitted');
 return {rectangular:r,circular:q,invalid:u.reason,table:output.tables.ductGeometry.csv,rows:output.tables.ductGeometry.rowCount};
}
test('same-revision straight duct geometry: translated endpoints, quantities, revision and missing dimensions',()=>{const r=ductGeometryReference(measureScheduleDuct,projectVerifiedRoomSystemSchedules);console.log('duct geometry reference',JSON.stringify({...r,table:undefined}));});

import {buildSharedTreeEquipmentInterfaces} from '../../dist/core/hvac/air-loop-equipment-interface.js';
async function sharedConnectorFixture(floorCount=4){
 const {raw}=await sharedFixture(floorCount),p=structuredClone(raw.project),l=p.levels[0],b=p.buildings.find(v=>v.id===l.buildingId),origin=[b.x,b.y,l.elevation];
 const roles=['cr','exhaust','recirc','outside','mixer','coil','fan'],by=new Map(p.bim.elements.map(v=>[v.id,v]));
 const template=by.get('fan');p.bim.elements.push({...structuredClone(template),id:'mixer',name:'mixer'});by.set('mixer',p.bim.elements.at(-1));
 for(const [i,k] of roles.entries()){const e=by.get(k);e.category='equipment';e.geometry={kind:'box',x:2*i,y:0,z:0,width:1,depth:1,height:1,rotation:0};}
 const pairs=[['collector-exhaust','cr','exhaust'],['collector-recirc','cr','recirc'],['recirc-mixer','recirc','mixer'],['outdoor-mixer','outside','mixer'],['mixer-coil','mixer','coil'],['coil-fan','coil','fan']],connections=[];
 for(const [j,[id,u,v]] of pairs.entries()){
  const center=j===3?.7:.1*(j+1),a=[2*roles.indexOf(u)+1,center,.5],z=[2*roles.indexOf(v),center,.5],objectId='ahu-connector-'+j;
  p.bim.elements.push({...structuredClone(template),id:objectId,name:objectId,category:'duct',geometry:{kind:'segment',start:a,end:z,section:'rectangle',width:.3,height:.2,wallThickness:.01}});
  connections.push({id,from:{pointM:a.map((v,i)=>v+origin[i]),source:S},to:{pointM:z.map((v,i)=>v+origin[i]),source:S},ducts:[{objectId,objectContextSHA256:'pending',direction:'start-to-end',source:S}]});
 }
 raw.project=normalizeBuildingProject(p);raw.expectedProjectSHA256=await hashJSON(raw.project);
 const elements=new Map(raw.project.bim.elements.map(v=>[v.id,v]));
 for(const group of [raw.commonReturn,raw.exhaust,raw.outdoor,raw.recirculation,raw.internal,[raw.fan]])for(const c of group)c.objectSHA256=await hashJSON(elements.get(c.objectId));
 for(const c of connections){const d=c.ducts[0],object=elements.get(d.objectId),level=raw.project.levels.find(v=>v.id===object.levelId),building=raw.project.buildings.find(v=>v.id===level.buildingId),system=raw.project.bim.systems.find(v=>v.id===object.systemId);d.objectContextSHA256=await hashJSON({object,level,building,system});}
 const input={loopInput:raw,mixerObjectId:'mixer',connections},y=await buildSharedTreeEquipmentInterfaces(input);
 assert.equal(y.idealPressureConserved,true);assert.equal(y.geometry.allCenterlinesConnected,true);assert.equal(y.geometry.pressureComplete,false);assert.equal(y.readyForConstruction,false);
 for(const [i,c] of y.geometry.interfaces.entries()){assert.ok(Math.abs(c.lengthM-Math.abs(connections[i].to.pointM[0]-connections[i].from.pointM[0]))<1e-10);assert.ok(Math.abs(c.segments[0].innerAreaM2-.0504)<1e-12);}

 // Source-bound physical clear aperture diagnostic: the original first path lies too close to the box edge.
 const ports=y.geometry.interfaces.flatMap(c=>['from','to'].map(side=>{
  const objectId=side==='from'?c.fromObjectId:c.toObjectId,s=side==='from'?c.segments[0]:c.segments.at(-1);
  return {interfaceId:c.id,side,objectContextSHA256:y.geometry.equipment.find(e=>e.objectId===objectId).objectContextSHA256,ductContextSHA256:s.contextSHA256,opening:{section:'rectangle',widthM:.28,heightM:.18,normalM:[side==='from'?1:-1,0,0],widthAxisM:[0,1,0],ductWidthAxisM:[0,1,0],source:S}};
 }));
 const portInput={interfaceInput:input,interfaceInputSHA256:await hashJSON(input),ports};
 return {raw,l,pairs,connections,input,y,portInput};
}
test('shared-tree six AHU centerlines use actual loop endpoint roles and current geometry',async()=>{
 const {raw,l,pairs,connections,input,y,portInput}=await sharedConnectorFixture(),portFit=await buildSharedTreePortFit(portInput);
 assert.equal(portFit.coverage.expectedPorts,12);assert.equal(portFit.coverage.fitCount,10);assert.equal(portFit.coverage.requiresCorrection,2);assert.equal(portFit.readyForConstruction,false);
 assert.ok(portFit.rows[0].issues.includes('opening-outside-face'));assert.ok(Math.abs(portFit.rows[0].openingAreaM2-.0504)<1e-12);
 const revisedPort=structuredClone(portInput);revisedPort.ports[2].opening.widthM=.4;assert.equal((await buildSharedTreePortFit(revisedPort)).coverage.fitCount,9);
 const missingPort=structuredClone(portInput);missingPort.ports.pop();assert.equal((await buildSharedTreePortFit(missingPort)).coverage.blocked,1);
 const stalePort=structuredClone(portInput);stalePort.ports[2].objectContextSHA256='stale';assert.equal((await buildSharedTreePortFit(stalePort)).coverage.blocked,1);
 const portTable=await buildSharedTreePortFitSchedule(portInput,portFit);assert.equal(portTable.rowCount,12);
 const forgedPort=structuredClone(portFit);forgedPort.rows[0].status='clear-opening-fit';await assert.rejects(()=>buildSharedTreePortFitSchedule(portInput,forgedPort),/stale or altered/);
 // Verify all twelve physical endpoint rows against independent rectangular references.
 assert.equal(new Set(portFit.rows.map(r=>r.interfaceId+':'+r.side)).size,12);
 for(const [i,row] of portFit.rows.entries()){
  const j=Math.floor(i/2),side=i%2===0?'from':'to',center=j===3?.7:.1*(j+1),clearance=Math.min(center,1-center)-.14;
  assert.equal(row.interfaceId,pairs[j][0]);assert.equal(row.side,side);
  assert.equal(row.objectId,pairs[j][side==='from'?1:2]);assert.equal(row.ductObjectId,'ahu-connector-'+j);
  assert.ok(Math.abs(row.ductAreaM2-.28*.18)<1e-12);
  assert.ok(Math.abs(row.openingAreaM2-.28*.18)<1e-12);
  assert.ok(Math.abs(row.minFaceEdgeClearanceM-clearance)<1e-12);
  assert.ok(Math.abs(row.normalDot-1)<1e-12);
 }
 const duplicatePort=structuredClone(portInput);duplicatePort.ports[11]=structuredClone(duplicatePort.ports[0]);
 await assert.rejects(()=>buildSharedTreePortFit(duplicatePort),/unknown or duplicate port record/);
 const unknownPort=structuredClone(portInput);unknownPort.ports[11].interfaceId='unknown-interface';
 await assert.rejects(()=>buildSharedTreePortFit(unknownPort),/unknown or duplicate port record/);

 // Actual BIM revision, not merely an invented stale hash: change one connector wall
 // thickness, rebind its object context and recompute the unchanged ideal loop.
 const revisedBim=structuredClone(portInput),revisedLoop=revisedBim.interfaceInput.loopInput;
 const changedId='ahu-connector-2',revisedObject=revisedLoop.project.bim.elements.find(e=>e.id===changedId);
 revisedObject.geometry.wallThickness=.02;
 revisedLoop.project=normalizeBuildingProject(revisedLoop.project);
 revisedLoop.expectedProjectSHA256=await hashJSON(revisedLoop.project);
 const changedObject=revisedLoop.project.bim.elements.find(e=>e.id===changedId);
 const changedLevel=revisedLoop.project.levels.find(e=>e.id===changedObject.levelId);
 const changedBuilding=revisedLoop.project.buildings.find(e=>e.id===changedLevel.buildingId);
 const changedSystem=revisedLoop.project.bim.systems.find(e=>e.id===changedObject.systemId);
 const changedContext=await hashJSON({object:changedObject,level:changedLevel,building:changedBuilding,system:changedSystem});
 revisedBim.interfaceInput.connections[2].ducts[0].objectContextSHA256=changedContext;
 await assert.rejects(()=>buildSharedTreePortFit(revisedBim),/stale port fit interface input/);
 revisedBim.interfaceInputSHA256=await hashJSON(revisedBim.interfaceInput);
 const staleBim=await buildSharedTreePortFit(revisedBim);
 assert.equal(staleBim.association.projectSHA256,revisedLoop.expectedProjectSHA256);
 assert.notEqual(staleBim.association.projectSHA256,portFit.association.projectSHA256);
 assert.equal(staleBim.coverage.blocked,2);assert.equal(staleBim.coverage.fitCount,8);
 assert.deepEqual(staleBim.rows.filter(r=>r.status==='blocked-stale-port').map(r=>[r.interfaceId,r.side]),[['recirc-mixer','from'],['recirc-mixer','to']]);
 for(const [i,row] of staleBim.rows.entries())if(row.ductObjectId!==changedId)assert.deepEqual(row,portFit.rows[i]);
 // Refresh context alone: old aperture dimensions still do not fit the new net section.
 const rebindOnly=structuredClone(revisedBim);
 for(const p of rebindOnly.ports.filter(p=>p.interfaceId==='recirc-mixer'))p.ductContextSHA256=changedContext;
 const mismatch=await buildSharedTreePortFit(rebindOnly);
 assert.equal(mismatch.coverage.blocked,0);assert.equal(mismatch.coverage.requiresCorrection,4);
 assert.ok(mismatch.rows.filter(r=>r.ductObjectId===changedId).every(r=>r.issues.includes('clear-section-mismatch')));
 // New explicit synthetic aperture dimensions; do not change any other endpoint.
 for(const p of rebindOnly.ports.filter(p=>p.interfaceId==='recirc-mixer')){p.opening.widthM=.26;p.opening.heightM=.16;}
 const recalculated=await buildSharedTreePortFit(rebindOnly);
 assert.equal(recalculated.coverage.fitCount,10);assert.equal(recalculated.coverage.requiresCorrection,2);
 assert.notEqual(recalculated.association.portFitInputSHA256,portFit.association.portFitInputSHA256);
 for(const [i,row] of recalculated.rows.entries()){
  if(row.ductObjectId===changedId){
   assert.equal(row.status,'clear-opening-fit');assert.ok(Math.abs(row.ductAreaM2-.26*.16)<1e-12);
   assert.ok(Math.abs(row.openingAreaM2-.26*.16)<1e-12);assert.ok(Math.abs(row.minFaceEdgeClearanceM-.17)<1e-12);
  }else assert.deepEqual(row,portFit.rows[i]);
 }
 await assert.rejects(()=>buildSharedTreePortFitSchedule(rebindOnly,portFit),/stale or altered port fit receipt/);
 const revisedSchedule=await buildSharedTreePortFitSchedule(rebindOnly,recalculated);
 assert.equal(revisedSchedule.rowCount,12);assert.equal(revisedSchedule.readyForConstruction,false);
 assert.ok(revisedSchedule.csv.includes(recalculated.association.projectSHA256));
 assert.ok(revisedSchedule.csv.includes(recalculated.association.portFitInputSHA256));
 assert.ok(!revisedSchedule.csv.includes(portFit.association.portFitInputSHA256));
 console.log('shared-tree port revision reference',JSON.stringify({baseline:portFit.coverage,stale:staleBim.coverage,rebindOnly:mismatch.coverage,recalculated:recalculated.coverage,oldArea:.28*.18,newArea:.26*.16,unchangedRows:10}));
 const clearanceInput={portFitInput:portInput,portFitInputSHA256:await hashJSON(portInput),clearances:y.geometry.equipment.map(e=>({objectId:e.objectId,objectContextSHA256:e.objectContextSHA256,marginsM:[.2,.2,.2,.2,.2,.2],source:S}))};
 const clear=await buildSharedTreeEquipmentClearance(clearanceInput);
 assert.equal(clear.coverage.expectedEquipment,7);assert.equal(clear.coverage.bodyPairChecks,21);assert.equal(clear.coverage.clearanceChecked,7);assert.equal(clear.coverage.maintenanceConflictEquipment,0);assert.equal(clear.portCoverage.fitCount,10);assert.equal(clear.readyForConstruction,false);
 const clearanceRevision=structuredClone(clearanceInput);clearanceRevision.clearances[0].marginsM[1]=1.25;
 const conflict=await buildSharedTreeEquipmentClearance(clearanceRevision);assert.equal(conflict.coverage.maintenanceConflictEquipment,1);assert.ok(conflict.rows[0].maintenanceConflicts.includes('exhaust'));assert.notEqual(conflict.association.clearanceInputSHA256,clear.association.clearanceInputSHA256);
 const missingClearance=structuredClone(clearanceInput);missingClearance.clearances.pop();assert.equal((await buildSharedTreeEquipmentClearance(missingClearance)).coverage.blocked,1);
 const invalidClearance=structuredClone(clearanceInput);delete invalidClearance.clearances[0].marginsM;assert.equal((await buildSharedTreeEquipmentClearance(invalidClearance)).coverage.blocked,1);
 const staleClearance=structuredClone(clearanceInput);staleClearance.clearances[0].objectContextSHA256='stale';assert.equal((await buildSharedTreeEquipmentClearance(staleClearance)).coverage.blocked,1);
 assert.equal((await buildSharedTreeEquipmentClearanceSchedule(clearanceInput,clear)).rowCount,7);
 const alteredClearance=structuredClone(clear);alteredClearance.rows[0].status='approved';await assert.rejects(()=>buildSharedTreeEquipmentClearanceSchedule(clearanceInput,alteredClearance),/stale or altered/);

 const ductInput={clearanceInput,clearanceInputSHA256:await hashJSON(clearanceInput),insulation:[]};
 const ductClear=await buildSharedTreeDuctEquipmentClearance(ductInput);
 const ductCount=raw.project.bim.elements.filter(e=>e.category==='duct'&&e.phase!=='demolished'&&raw.project.levels.find(v=>v.id===e.levelId).buildingId===l.buildingId).length;
 assert.equal(ductClear.coverage.expectedPairs,7*ductCount);assert.equal(ductClear.coverage.insulationBlockedPairs,7*ductCount);assert.equal(ductClear.readyForConstruction,false);
 const crossing=ductClear.rows.find(v=>v.ductObjectId==='ahu-connector-1'&&v.equipmentObjectId==='exhaust');
 assert.equal(crossing.declaredEndpointPair,false);assert.equal(crossing.bareBodyStatus,'potential-contact-or-overlap');assert.equal(crossing.bodyStatus,'blocked-missing-insulation');
 assert.ok(ductClear.rows.some(v=>v.declaredEndpointPair&&v.bareBodyStatus==='potential-contact-or-overlap'));
 const insulationRevision=structuredClone(ductInput);insulationRevision.insulation=[{objectId:crossing.ductObjectId,objectContextSHA256:crossing.ductContextSHA256,thicknessM:.1,source:S}];
 const insulated=await buildSharedTreeDuctEquipmentClearance(insulationRevision);
 assert.equal(insulated.coverage.insulationBlockedPairs,7*(ductCount-1));assert.notEqual(insulated.association.ductClearanceInputSHA256,ductClear.association.ductClearanceInputSHA256);
 assert.ok(insulated.rows.filter(v=>v.ductObjectId===crossing.ductObjectId).every(v=>v.boundKind==='insulated-conservative-bound'));
 const staleInsulation=structuredClone(insulationRevision);staleInsulation.insulation[0].objectContextSHA256='stale';
 assert.equal((await buildSharedTreeDuctEquipmentClearance(staleInsulation)).coverage.insulationBlockedPairs,7*ductCount);
 const ductSchedule=await buildSharedTreeDuctEquipmentClearanceSchedule(ductInput,ductClear);assert.equal(ductSchedule.rowCount,7*ductCount);
 const alteredDuct=structuredClone(ductClear);alteredDuct.rows[0].bodyStatus='approved';await assert.rejects(()=>buildSharedTreeDuctEquipmentClearanceSchedule(ductInput,alteredDuct),/stale or altered/);
 console.log('duct equipment coordination',JSON.stringify(ductClear.coverage));
 const missing=structuredClone(input);missing.connections.pop();assert.equal((await buildSharedTreeEquipmentInterfaces(missing)).geometry.allCenterlinesConnected,false);
 const stale=structuredClone(input);stale.connections[0].ducts[0].objectContextSHA256='stale';await assert.rejects(()=>buildSharedTreeEquipmentInterfaces(stale),/stale connector/);
 const reverse=structuredClone(input);reverse.connections[0].ducts[0].direction='end-to-start';assert.equal((await buildSharedTreeEquipmentInterfaces(reverse)).geometry.allCenterlinesConnected,false);

 // Bind real thermal states to the same shared-tree geometry, keeping each original mass resistance.
 const state=(temperatureC,relativeHumidity)=>({temperatureC,relativeHumidity,source:S});
 const pressurePa=101325,supply=state(15,.6),returnAir=state(26,.55),outdoor=state(34,.65);
 const moist=a=>psychrometricState({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,pressurePa,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}});
 const set=(group,a)=>{const v=moist(a).specificVolumeM3PerKgDryAir;for(const c of group){c.lossK*=c.specificVolumeM3PerKgDryAir**2/v**2;c.specificVolumeM3PerKgDryAir=v;}};
 set([...raw.commonSupply,...raw.rooms.flatMap(r=>r.supply)],supply);
 set([...raw.commonReturn,...raw.rooms.flatMap(r=>r.return),...raw.recirculation,...raw.exhaust],returnAir);
 set(raw.outdoor,outdoor);const sa=moist(supply);raw.fan.specificVolumeM3PerKgDryAir=sa.specificVolumeM3PerKgDryAir;raw.fan.humidityRatio=sa.humidityRatio;raw.fan.densityKgM3=(1+sa.humidityRatio)/sa.specificVolumeM3PerKgDryAir;
 const ductConditions=connections.flatMap(c=>c.ducts.map(d=>({objectId:d.objectId,objectContextSHA256:d.objectContextSHA256,darcyFactor:.02,localK:.1,minimumFlowM3S:0,maximumFlowM3S:10,maximumVelocityMS:100,source:S})));
 const request={interfaceInput:input,interfaceInputSHA256:await hashJSON(input),ductConditions,pressurePa,pressureSource:S,supply,returnAir,outdoor,coil:{objectId:'coil',minimumTemperatureC:0,maximumCoolingW:1e7,maximumReheatW:1e7,maximumCondensateKgS:10,source:S}};
 const a=await buildSharedTreeConnectorThermal(request),r=a.results,budget=r.connectorPressure;
 const snapshotInput=structuredClone(request),snapshotPending=buildSharedTreeConnectorThermal(snapshotInput);
 snapshotInput.ductConditions[0].localK+=10;snapshotInput.coil.maximumCoolingW=0;
 assert.deepEqual(await snapshotPending,a);
 const snapshotChanged=await buildSharedTreeConnectorThermal(snapshotInput);
 assert.notEqual(snapshotChanged.results.outdoorFraction,r.outdoorFraction);assert.equal(snapshotChanged.results.thermalDuty.capacityPassed,false);
 assert.equal(snapshotChanged.results.association.inputSHA256,await hashJSON(snapshotInput));
 console.log('shared-tree snapshot',JSON.stringify({rooms:r.roomRows.length,before:r.totalDryAirKgS,after:snapshotChanged.results.totalDryAirKgS,coolingBefore:r.thermalDuty.thermal.coolingW,coolingAfter:snapshotChanged.results.thermalDuty.thermal.coolingW}));
 assert.equal(r.roomRows.length,44);assert.ok(r.conserved);assert.ok(budget.pressureBudgetCalculated);assert.equal(budget.rows.length,6);assert.ok(r.thermalDuty?.balanced);assert.ok(r.thermalDuty?.capacityPassed);assert.equal(a.readyForConstruction,false);
 const near=(x,z)=>assert.ok(Math.abs(x-z)<=1e-8*Math.max(1,Math.abs(z)),x+' != '+z);
 for(const q of budget.rows){const m=['collector-exhaust','outdoor-mixer'].includes(q.interfaceId)?r.outdoorDryAirKgS:['collector-recirc','recirc-mixer'].includes(q.interfaceId)?r.recirculatedDryAirKgS:r.totalDryAirKgS;
  near(q.dryAirKgS,m);near(q.lossK,(.02*q.lengthM/q.hydraulicDiameterM+.1)*q.moistDensityKgM3/(2*.0504**2));near(q.lossPa,q.lossK*q.flowM3S**2);
  assert.equal(r.components.filter(v=>v.objectId===q.objectId).length,1);
 }
 near(r.thermalDuty.totalDryAirKgS,r.totalDryAirKgS);near(r.thermalDuty.outdoorDryAirKgS,r.outdoorDryAirKgS);
 const revision=structuredClone(request);revision.ductConditions[0].localK+=10;
 const z=await buildSharedTreeConnectorThermal(revision);assert.ok(z.results.conserved);assert.notEqual(z.results.outdoorFraction,r.outdoorFraction);assert.notEqual(z.results.thermalDuty.thermal.coolingW,r.thermalDuty.thermal.coolingW);
 const absent=structuredClone(request);absent.ductConditions.pop();await assert.rejects(()=>buildSharedTreeConnectorThermal(absent),/missing or stale connector condition/);
 const staleLoss=structuredClone(request);staleLoss.ductConditions[0].objectContextSHA256='stale';await assert.rejects(()=>buildSharedTreeConnectorThermal(staleLoss),/missing or stale connector condition/);
 const duplicate=structuredClone(request);duplicate.ductConditions.push(duplicate.ductConditions[0]);await assert.rejects(()=>buildSharedTreeConnectorThermal(duplicate),/duplicate connector condition/);
 const staleInterface=structuredClone(request);staleInterface.interfaceInputSHA256='stale';await assert.rejects(()=>buildSharedTreeConnectorThermal(staleInterface),/stale interface input/);

 // Actual duct geometry revision drives connector pressure, fan duty and thermal duty.
 const pressureRevision=structuredClone(request),pressureLoop=pressureRevision.interfaceInput.loopInput;
 const pressureDuct=pressureLoop.project.bim.elements.find(e=>e.id==='ahu-connector-2');
 pressureDuct.geometry.wallThickness=.02;
 pressureLoop.project=normalizeBuildingProject(pressureLoop.project);pressureLoop.expectedProjectSHA256=await hashJSON(pressureLoop.project);
 const pdObject=pressureLoop.project.bim.elements.find(e=>e.id===pressureDuct.id),pdLevel=pressureLoop.project.levels.find(e=>e.id===pdObject.levelId),pdBuilding=pressureLoop.project.buildings.find(e=>e.id===pdLevel.buildingId),pdSystem=pressureLoop.project.bim.systems.find(e=>e.id===pdObject.systemId);
 const pdContext=await hashJSON({object:pdObject,level:pdLevel,building:pdBuilding,system:pdSystem});
 pressureRevision.interfaceInput.connections[2].ducts[0].objectContextSHA256=pdContext;
 await assert.rejects(()=>buildSharedTreeConnectorThermal(pressureRevision),/stale interface input/);
 pressureRevision.interfaceInputSHA256=await hashJSON(pressureRevision.interfaceInput);
 await assert.rejects(()=>buildSharedTreeConnectorThermal(pressureRevision),/missing or stale connector condition/);
 pressureRevision.ductConditions.find(c=>c.objectId===pdObject.id).objectContextSHA256=pdContext;
 const pressureRecomputed=await buildSharedTreeConnectorThermal(pressureRevision),pr=pressureRecomputed.results;
 assert.ok(pr.conserved);assert.ok(pr.thermalDuty.balanced);assert.equal(pr.roomRows.length,44);
 assert.equal(pr.connectorPressure.rows.length,6);assert.equal(pressureRecomputed.readyForConstruction,false);
 const prRow=pr.connectorPressure.rows.find(c=>c.objectId===pdObject.id),oldRow=budget.rows.find(c=>c.objectId===pdObject.id);
 near(prRow.innerAreaM2,.26*.16);near(prRow.hydraulicDiameterM,2*.26*.16/(.26+.16));
 near(prRow.lossK,(.02*prRow.lengthM/prRow.hydraulicDiameterM+.1)*prRow.moistDensityKgM3/(2*(.26*.16)**2));
 near(prRow.lossPa,prRow.lossK*prRow.flowM3S**2);assert.ok(prRow.lossK>oldRow.lossK);
 assert.ok(pr.outdoorFraction>r.outdoorFraction);
 assert.notEqual(pr.fan.operatingPoint.flowM3S,r.fan.operatingPoint.flowM3S);
 assert.notEqual(pr.thermalDuty.thermal.coolingW,r.thermalDuty.thermal.coolingW);
 near(pr.roomRows.reduce((sum,row)=>sum+row.dryAirKgS,0),pr.totalDryAirKgS);
 assert.equal(pr.association.projectSHA256,pressureLoop.expectedProjectSHA256);
 assert.notEqual(pr.association.projectSHA256,r.association.projectSHA256);
 assert.notEqual(pr.association.inputSHA256,r.association.inputSHA256);
 const roomInput=raw.rooms.map(x=>({spaceId:x.spaceId,terminalId:x.supply.at(-1).objectId,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'wall',conductanceWK:10,temperatureC:30,source:S}],internalSensibleW:100,moistureKgS:.00001,loadSource:S,minimumSupplyM3S:0,minimumSupplySource:S,mappingSource:S}));
 const good={conditionId:'base',conditionSource:S,supply:{temperatureC:15,relativeHumidity:.6,pressurePa,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}},rooms:roomInput};
 const high=structuredClone(good);high.conditionId='higher-load';high.rooms[0].internalSensibleW=30000;
 const missingRoom=structuredClone(good);missingRoom.conditionId='missing-room';delete missingRoom.rooms[0].boundaries;
 const changed={...structuredClone(good),conditionId:'connector-revision'},wrongState={...structuredClone(good),conditionId:'wrong-state'},missingConnector={...structuredClone(good),conditionId:'missing-connector'};
 const batchInput={project:raw.project,expectedProjectSHA256:raw.expectedProjectSHA256,conditions:[good,high,missingRoom,changed,wrongState,missingConnector]},batchReceipt=await buildRoomConditionBatch(batchInput);
 const wrongRequest=structuredClone(request);wrongRequest.returnAir.temperatureC+=1;
 const handoffInput={batchInput,batchReceipt,connectorConditions:[{conditionId:'base',request},{conditionId:'higher-load',request},{conditionId:'connector-revision',request:revision},{conditionId:'wrong-state',request:wrongRequest}]};
 const handoff=await buildRoomConditionConnectorHandoff(handoffInput),[baseService,highService,missingService,changedService,wrongService,absentService]=handoff.conditions;
 assert.equal(baseService.status,'requires-correction');assert.equal(baseService.servicePassedRooms,44);assert.equal(highService.servicePassedRooms,43);assert.equal(highService.roomRows[0].servicePassed,false);
 assert.equal(missingService.status,'blocked-room-coverage');assert.equal(missingService.coverage.loadCalculated,43);assert.equal(missingService.actualFlowM3S,null);
 assert.equal(wrongService.status,'blocked-connector-input');assert.match(wrongService.reason,/air states/);assert.equal(absentService.status,'blocked-connector-input');
 for(const [c,d] of [[baseService,r],[changedService,z.results]]){near(c.actualFlowM3S,d.fan.operatingPoint.flowM3S);for(const v of c.roomRows){const q=d.roomRows.find(w=>w.spaceId===v.spaceId);near(v.actualDryAirKgS,q.dryAirKgS);near(v.sensibleCapacityW,q.dryAirKgS*(1006+1860*sa.humidityRatio)*11);}}
 assert.notEqual(baseService.actualFlowM3S,changedService.actualFlowM3S);assert.notEqual(baseService.requestSHA256,changedService.requestSHA256);
 const output=await buildRoomConditionConnectorSchedules(handoffInput,handoff);assert.equal(output.tables.summary.rowCount,6);assert.equal(output.tables.rooms.rowCount,264);assert.equal(output.tables.connectors.rowCount,18);assert.equal(output.readyForConstruction,false);assert.ok(!output.tables.connectors.csv.includes('"missing-room"'));

 // The revised building is a new receipt lineage; keep the old result immutable.
 const revisedBatchInput={project:pressureLoop.project,expectedProjectSHA256:pressureLoop.expectedProjectSHA256,conditions:[structuredClone(good)]};
 const revisedBatchReceipt=await buildRoomConditionBatch(revisedBatchInput);
 const revisedHandoffInput={batchInput:revisedBatchInput,batchReceipt:revisedBatchReceipt,connectorConditions:[{conditionId:'base',request:pressureRevision}]};
 const oldVersionInput={...revisedHandoffInput,connectorConditions:[{conditionId:'base',request}]};
 const oldVersionResult=await buildRoomConditionConnectorHandoff(oldVersionInput);
 assert.equal(oldVersionResult.conditions[0].status,'blocked-connector-input');
 assert.equal(oldVersionResult.conditions[0].actualFlowM3S,null);
 assert.equal(oldVersionResult.conditions[0].coverage.loadCalculated,44);
 const revisedHandoff=await buildRoomConditionConnectorHandoff(revisedHandoffInput),revisedService=revisedHandoff.conditions[0];
 assert.equal(revisedService.roomRows.length,44);
 near(revisedService.actualFlowM3S,pr.fan.operatingPoint.flowM3S);
 for(const v of revisedService.roomRows){const q=pr.roomRows.find(w=>w.spaceId===v.spaceId);near(v.actualDryAirKgS,q.dryAirKgS);}
 await assert.rejects(()=>buildRoomConditionConnectorSchedules(revisedHandoffInput,handoff),/stale or altered/);
 const revisedOutput=await buildRoomConditionConnectorSchedules(revisedHandoffInput,revisedHandoff);
 assert.equal(revisedOutput.tables.summary.rowCount,1);assert.equal(revisedOutput.tables.rooms.rowCount,44);assert.equal(revisedOutput.tables.connectors.rowCount,6);
 for(const t of Object.values(revisedOutput.tables)){assert.ok(t.csv.includes(pr.association.projectSHA256));assert.ok(!t.csv.includes(r.association.projectSHA256));}
 assert.equal(revisedOutput.readyForConstruction,false);
 console.log('geometry-pressure-thermal revision',JSON.stringify({before:{area:oldRow.innerAreaM2,k:oldRow.lossK,loss:oldRow.lossPa,flow:r.fan.operatingPoint.flowM3S,outdoor:r.outdoorFraction,cooling:r.thermalDuty.thermal.coolingW},after:{area:prRow.innerAreaM2,k:prRow.lossK,loss:prRow.lossPa,flow:pr.fan.operatingPoint.flowM3S,outdoor:pr.outdoorFraction,cooling:pr.thermalDuty.thermal.coolingW},rooms:revisedOutput.tables.rooms.rowCount,connectors:revisedOutput.tables.connectors.rowCount}));
 const forged=structuredClone(handoff);forged.conditions[0].roomRows[0].actualFlowM3S+=.1;await assert.rejects(()=>verifyRoomConditionConnectorHandoff(handoffInput,forged),/stale or altered/);
 console.log('connector room service',JSON.stringify({rooms:baseService.roomRows.length,basePassed:baseService.servicePassedRooms,highPassed:highService.servicePassedRooms,missingCalculated:missingService.coverage.loadCalculated,baseFlowM3S:baseService.actualFlowM3S,revisedFlowM3S:changedService.actualFlowM3S,baseCoolingW:r.thermalDuty.thermal.coolingW,revisedCoolingW:z.results.thermalDuty.thermal.coolingW,rows:Object.fromEntries(Object.entries(output.tables).map(([k,v])=>[k,v.rowCount]))}));
 console.log('shared connector thermal',JSON.stringify({rooms:r.roomRows.length,connectors:budget.rows.length,totalDryAirKgS:r.totalDryAirKgS,outdoorFraction:r.outdoorFraction,coolingW:r.thermalDuty.thermal.coolingW,revisedOutdoorFraction:z.results.outdoorFraction,revisedCoolingW:z.results.thermalDuty.thermal.coolingW}));

});

import {buildSharedTreeConnectorThermal} from '../../dist/core/hvac/air-loop-connector-pressure.js';

import {buildRoomConditionConnectorHandoff,buildRoomConditionConnectorSchedules,verifyRoomConditionConnectorHandoff} from '../../dist/core/hvac/room-condition-connector-handoff.js';

import {buildSharedTreePortFit,buildSharedTreePortFitSchedule} from '../../dist/core/hvac/equipment-port-fit.js';

import {equipmentBox,boxOverlap,buildSharedTreeEquipmentClearance,buildSharedTreeEquipmentClearanceSchedule} from '../../dist/core/hvac/equipment-clearance.js';
function reference(box,overlap){
 const g={kind:'box',x:0,y:0,z:0,width:1,depth:1,height:1,rotation:0},a=box(g,[10,20,3]),b=box({...g,x:2},[10,20,3]);
 const results={
  gap:overlap(a,b),
  exactTouch:overlap(box(g,[10,20,3],[0,1,0,0,0,0]),b),
  marginConflict:overlap(box(g,[10,20,3],[0,1.25,0,0,0,0]),b),
  verticalGap:overlap(a,box(g,[10,20,4.2])),
  verticalConflict:overlap(box(g,[10,20,3],[0,0,0,0,0,.5]),box(g,[10,20,4.2])),
  rotatedConflict:overlap(box(g,[0,0,0],[0,0,0,0,0,0]),box({...g,rotation:90,x:1.5,y:.5},[0,0,0])),
  rotatedSeparated:overlap(box(g,[0,0,0]),box({...g,width:2,depth:.2,rotation:45,x:1.5,y:0},[0,0,0])),
  rotatedMargin:box({...g,rotation:90},[10,20,3],[0,1,0,0,0,0])
 };
 const check=(ok,label)=>{if(!ok)throw Error(label);},near=(x,y)=>Math.abs(x-y)<1e-10;
 check(!results.gap.intersects&&near(results.gap.minimumAxisOverlapM,-1),'gap');
 check(!results.exactTouch.intersects&&near(results.exactTouch.minimumAxisOverlapM,0),'touch');
 check(results.marginConflict.intersects&&near(results.marginConflict.minimumAxisOverlapM,.25),'margin');
 check(!results.verticalGap.intersects&&near(results.verticalGap.minimumAxisOverlapM,-.2),'vertical gap');
 check(results.verticalConflict.intersects&&near(results.verticalConflict.minimumAxisOverlapM,.3),'vertical collision');
 check(results.rotatedConflict.intersects&&near(results.rotatedConflict.minimumAxisOverlapM,.5),'rotation');
 check(!results.rotatedSeparated.intersects,'rotated separation');
 check(near(results.rotatedMargin.center[0],9.5)&&near(results.rotatedMargin.center[1],21)&&near(results.rotatedMargin.half[0],1),'local rotated margin');
 let rejected=false;try{box(g,[0,0,0],[0,0,0,-1,0,0]);}catch(e){rejected=e instanceof RangeError;}check(rejected,'invalid margin');
 return results;
}
test('equipment maintenance envelope analytic reference, rotation and cross-level separation',()=>{reference(equipmentBox,boxOverlap);});

import {ductOuterBound,compareDuctBound,buildSharedTreeDuctEquipmentClearance,buildSharedTreeDuctEquipmentClearanceSchedule} from '../../dist/core/hvac/duct-equipment-clearance.js';
function ductBoundReference(bound,compare,box){
 const g={kind:'segment',start:[0,0,0],end:[4,0,0],section:'circle',diameter:.2},origin=[10,20,3],equipment={kind:'box',x:1,y:.2,z:-.1,width:1,depth:1,height:.2,rotation:0},body=box(equipment,origin);
 const near=(a,b)=>Math.abs(a-b)<1e-10,check=(v,k)=>{if(!v)throw Error(k);};
 const bare=bound(g,origin,0),insulated=bound(g,origin,.15),vertical=bound({...g,end:[0,0,4]},origin,0),diagonal=bound({...g,end:[4,4,0],section:'rectangle',width:.6,height:.8},origin,0);
 const result={bare:compare(bare,body),insulated:compare(insulated,body),vertical:vertical.lo,diagonal:diagonal.lo,touch:compare(bound(g,origin,.1),body),maintenance:compare(bare,box(equipment,origin,[0,0,.15,0,0,0]))};
 check(near(bare.lo[0],10)&&near(bare.hi[0],14)&&near(bare.lo[1],19.9)&&near(bare.hi[2],3.1),'bare bounding coordinates');
 check(result.bare.status==='separated-outer-bound'&&near(result.bare.minimumAxisOverlapM,-.1),'bare separation');
 check(result.insulated.status==='potential-contact-or-overlap'&&near(result.insulated.minimumAxisOverlapM,.05),'insulation revision');
 check(result.touch.status==='potential-contact-or-overlap'&&near(result.touch.minimumAxisOverlapM,0),'touch retained');
 check(result.maintenance.status==='potential-contact-or-overlap'&&near(result.maintenance.minimumAxisOverlapM,.05),'maintenance');
 check(near(vertical.lo[2],3)&&near(vertical.hi[2],7)&&near(vertical.lo[0],9.9),'vertical');
 check(near(diagonal.lo[0],10-Math.sqrt(.125))&&near(diagonal.lo[1],20-Math.sqrt(.125))&&near(diagonal.lo[2],2.5),'diagonal conservative roll');
 let rejected=0;for(const x of [{...g,end:g.start},{...g,diameter:0}])try{bound(x,origin,0);}catch(e){if(e instanceof RangeError)rejected++;}
 try{bound(g,origin,undefined);}catch(e){if(e instanceof RangeError)rejected++;}
 check(rejected===3,'negative inputs');
 return result;
}
test('duct outer bounds: analytic separation, contact, insulation revision, cross-level and invalid dimensions',()=>{ductBoundReference(ductOuterBound,compareDuctBound,equipmentBox);});

// Actual six-connector/12-port production path; independent 2- and 4-storey layouts.
test('shared AHU same-face apertures reject overlap, retain independent fits and replay revisions',async()=>{
 for(const [floorCount,shape,tangent] of [[2,'rectangle',.28],[4,'mixed',.24],[4,'circle',.2]]){
  const {portInput}=await sharedConnectorFixture(floorCount),original=JSON.stringify(portInput);
  const make=async gap=>{
   const x=structuredClone(portInput),loop=x.interfaceInput.loopInput,p=loop.project;
   for(const j of [2,3]){
    const c=x.interfaceInput.connections[j],d=c.ducts[0],e=p.bim.elements.find(v=>v.id===d.objectId),g=e.geometry;
    if(j===3){const delta=.3+gap-g.start[1];g.start[1]+=delta;g.end[1]+=delta;c.from.pointM[1]+=delta;c.to.pointM[1]+=delta;}
    if(shape==='circle'||(shape==='mixed'&&j===3)){
     g.section='circle';g.diameter=.22;delete g.width;delete g.height;
     for(const v of x.ports.filter(v=>v.interfaceId===c.id))v.opening={section:'circle',diameterM:.2,normalM:v.opening.normalM,source:S};
    }
   }
   loop.project=normalizeBuildingProject(p);loop.expectedProjectSHA256=await hashJSON(loop.project);
   for(const j of [2,3]){
    const c=x.interfaceInput.connections[j],d=c.ducts[0],object=loop.project.bim.elements.find(v=>v.id===d.objectId),level=loop.project.levels.find(v=>v.id===object.levelId),building=loop.project.buildings.find(v=>v.id===level.buildingId),system=loop.project.bim.systems.find(v=>v.id===object.systemId);
    d.objectContextSHA256=await hashJSON({object,level,building,system});for(const v of x.ports.filter(v=>v.interfaceId===c.id))v.ductContextSHA256=d.objectContextSHA256;
   }
   x.interfaceInputSHA256=await hashJSON(x.interfaceInput);return x;
  };
  const clear=await make(.4),a=await buildSharedTreePortFit(clear);assert.equal(a.coverage.fitCount,10);
  const overlap=await make(.15),b=await buildSharedTreePortFit(overlap);
  assert.equal(b.coverage.fitCount,8,'overlapping clear openings must not both pass');
  const affected=b.rows.filter(v=>v.issues.includes('overlapping-equipment-opening'));
  assert.deepEqual(affected.map(v=>[v.interfaceId,v.side]),[['recirc-mixer','to'],['outdoor-mixer','to']]);
  for(const [i,row] of b.rows.entries())if(!affected.includes(row)&&row.interfaceId!=='outdoor-mixer')assert.deepEqual(row,a.rows[i]);
  const touch=await make(tangent),c=await buildSharedTreePortFit(touch);assert.equal(c.coverage.fitCount,10);
  const missing=structuredClone(overlap);missing.ports=missing.ports.filter(v=>!(v.interfaceId==='outdoor-mixer'&&v.side==='to'));
  const m=await buildSharedTreePortFit(missing);assert.equal(m.coverage.blocked,1);assert.equal(m.coverage.fitCount,9);
  await assert.rejects(()=>buildSharedTreePortFitSchedule(overlap,a),/stale or altered/);
  const schedule=await buildSharedTreePortFitSchedule(overlap,b);assert.equal(schedule.rowCount,12);assert.ok(schedule.csv.includes('overlapping-equipment-opening'));
  assert.deepEqual(await buildSharedTreePortFit(clear),a);assert.equal(JSON.stringify(portInput),original);
  console.log('shared aperture overlap',JSON.stringify({floorCount,rooms:clear.interfaceInput.loopInput.rooms.length,shape,gapM:.15,tangentM:tangent,clear:a.coverage.fitCount,overlap:b.coverage.fitCount,touch:c.coverage.fitCount,missing:m.coverage.fitCount,affected:affected.map(v=>v.interfaceId+':'+v.side)}));
 }
});


// Carry actual source-bound port checks into existing equipment and duct coordination outputs.
test('shared AHU coordination retains object-local port issues, missing evidence and revision isolation',async()=>{
 for(const floorCount of [2,4]){
  const {portInput,y}=await sharedConnectorFixture(floorCount),original=JSON.stringify(portInput);
  const make=async(portFitInput)=>{
   const clearanceInput={portFitInput,portFitInputSHA256:await hashJSON(portFitInput),clearances:y.geometry.equipment.map(e=>({objectId:e.objectId,objectContextSHA256:e.objectContextSHA256,marginsM:[.2,.2,.2,.2,.2,.2],source:S}))};
   const ductInput={clearanceInput,clearanceInputSHA256:await hashJSON(clearanceInput),insulation:[]};
   return {clearanceInput,ductInput,ports:await buildSharedTreePortFit(portFitInput),equipment:await buildSharedTreeEquipmentClearance(clearanceInput),ducts:await buildSharedTreeDuctEquipmentClearance(ductInput)};
  };
  const baseline=await make(portInput),changed=structuredClone(portInput),loop=changed.interfaceInput.loopInput,p=loop.project,c=changed.interfaceInput.connections[3],d=c.ducts[0],g=p.bim.elements.find(e=>e.id===d.objectId).geometry;
  const delta=.45-g.start[1];g.start[1]+=delta;g.end[1]+=delta;c.from.pointM[1]+=delta;c.to.pointM[1]+=delta;
  p.revision++;loop.project=normalizeBuildingProject(p);loop.expectedProjectSHA256=await hashJSON(loop.project);
  const object=loop.project.bim.elements.find(e=>e.id===d.objectId),level=loop.project.levels.find(e=>e.id===object.levelId),building=loop.project.buildings.find(e=>e.id===level.buildingId),system=loop.project.bim.systems.find(e=>e.id===object.systemId);
  d.objectContextSHA256=await hashJSON({object,level,building,system});for(const v of changed.ports.filter(v=>v.interfaceId===c.id))v.ductContextSHA256=d.objectContextSHA256;
  changed.interfaceInputSHA256=await hashJSON(changed.interfaceInput);
  const revision=await make(changed),missing=structuredClone(changed);missing.ports=missing.ports.filter(v=>!(v.interfaceId==='outdoor-mixer'&&v.side==='to'));const partial=await make(missing);
  const project=r=>({interfaceId:r.interfaceId,side:r.side,ductObjectId:r.ductObjectId,status:r.status,issues:r.issues,openingAreaM2:r.openingAreaM2,ductAreaM2:r.ductAreaM2,minFaceEdgeClearanceM:r.minFaceEdgeClearanceM,normalDot:r.normalDot,source:r.source});
  for(const v of [baseline,revision,partial]){
   for(const row of v.equipment.rows)assert.deepEqual(row.portChecks,v.ports.rows.filter(p=>p.objectId===row.objectId).map(project));
   for(const row of v.ducts.rows)assert.deepEqual(row.portChecks,v.ports.rows.filter(p=>p.objectId===row.equipmentObjectId&&p.ductObjectId===row.ductObjectId).map(project));
   assert.equal(v.equipment.rows.flatMap(r=>r.portChecks).length,12);assert.equal(v.ducts.rows.flatMap(r=>r.portChecks).length,12);
   assert.equal(v.equipment.readyForConstruction,false);assert.equal(v.ducts.readyForConstruction,false);
   // Verify the enriched receipts against independent aperture dimensions, not only the port-fit producer.
   for(const r of v.equipment.rows.flatMap(row=>row.portChecks)){
    if(v===partial&&r.interfaceId==='outdoor-mixer'&&r.side==='to'){
     assert.equal(r.status,'blocked-missing-port');
     for(const key of ['openingAreaM2','ductAreaM2','minFaceEdgeClearanceM','normalDot','source'])assert.equal(r[key],null);
     continue;
    }
    const j=Number(r.ductObjectId.split('-').at(-1)),center=j===3?(v===baseline?.7:.45):.1*(j+1);
    assert.ok(Math.abs(r.openingAreaM2-.28*.18)<1e-12);
    assert.ok(Math.abs(r.ductAreaM2-(.3-2*.01)*(.2-2*.01))<1e-12);
    assert.ok(Math.abs(r.minFaceEdgeClearanceM-(Math.min(center,1-center)-.14))<1e-12);
    assert.ok(Math.abs(r.normalDot-1)<1e-12);assert.equal(r.source,S);
   }
  }
  const mixer=v=>v.equipment.rows.find(r=>r.objectId==='mixer'),pair=v=>v.ducts.rows.find(r=>r.equipmentObjectId==='mixer'&&r.ductObjectId==='ahu-connector-3');
  assert.equal(mixer(baseline).portChecks.filter(r=>r.status==='clear-opening-fit').length,3);
  assert.equal(mixer(revision).portChecks.filter(r=>r.issues.includes('overlapping-equipment-opening')).length,2);
  assert.equal(pair(revision).portChecks[0].status,'requires-correction');assert.equal(pair(partial).portChecks[0].status,'blocked-missing-port');
  assert.deepEqual(revision.equipment.rows.find(r=>r.objectId==='fan'),baseline.equipment.rows.find(r=>r.objectId==='fan'));
  assert.deepEqual(revision.ducts.rows.find(r=>r.equipmentObjectId==='fan'&&r.ductObjectId==='ahu-connector-5'),baseline.ducts.rows.find(r=>r.equipmentObjectId==='fan'&&r.ductObjectId==='ahu-connector-5'));
  await assert.rejects(()=>buildSharedTreeEquipmentClearanceSchedule(revision.clearanceInput,baseline.equipment),/stale or altered/);
  await assert.rejects(()=>buildSharedTreeDuctEquipmentClearanceSchedule(revision.ductInput,baseline.ducts),/stale or altered/);
  const ec=await buildSharedTreeEquipmentClearanceSchedule(revision.clearanceInput,revision.equipment),dc=await buildSharedTreeDuctEquipmentClearanceSchedule(partial.ductInput,partial.ducts);
  assert.ok(ec.csv.includes('portChecks')&&ec.csv.includes('overlapping-equipment-opening'));assert.ok(dc.csv.includes('portChecks')&&dc.csv.includes('blocked-missing-port'));
  assert.equal(JSON.stringify(portInput),original);
  console.log('AHU coordination port handoff',JSON.stringify({floorCount,rooms:loop.rooms.length,expectedPorts:12,baselineFit:baseline.ports.coverage.fitCount,revisedFit:revision.ports.coverage.fitCount,missingFit:partial.ports.coverage.fitCount,missingBlocked:partial.ports.coverage.blocked,equipmentRows:ec.rowCount,ductPairRows:dc.rowCount,unchangedFan:true,staleSchedulesRejected:2}));
 }
});

test('duct clearance blocks unconfirmed insulation while retaining bare diagnostics',async()=>{
 for(const floorCount of [2,4]){
  const {portInput,y}=await sharedConnectorFixture(floorCount);
  const clearanceInput={portFitInput:portInput,portFitInputSHA256:await hashJSON(portInput),clearances:y.geometry.equipment.map(e=>({objectId:e.objectId,objectContextSHA256:e.objectContextSHA256,marginsM:[.2,.2,.2,.2,.2,.2],source:S}))};
  const raw={clearanceInput,clearanceInputSHA256:await hashJSON(clearanceInput),insulation:[]},original=JSON.stringify(raw);
  const base=await buildSharedTreeDuctEquipmentClearance(raw),target=base.rows.find(r=>r.boundKind==='bare-conservative-bound'&&r.equipmentObjectId==='exhaust');
  assert.ok(target);assert.equal(base.coverage.bodyCompared,0);assert.equal(base.coverage.maintenanceCompared,0);
  assert.ok(base.rows.every(r=>r.bodyStatus==='blocked-missing-insulation'&&r.maintenanceStatus==='blocked-missing-insulation'&&r.bodyAxisOverlapM===null&&r.maintenanceAxisOverlapM===null));
  assert.ok(base.rows.some(r=>r.bareBodyStatus==='separated-outer-bound'));assert.ok(base.rows.some(r=>r.bareBodyStatus==='potential-contact-or-overlap'));
  const run=async(thicknessM,objectContextSHA256=target.ductContextSHA256,source=S)=>{const input={...raw,insulation:[{objectId:target.ductObjectId,objectContextSHA256,thicknessM,source}]};return {input,receipt:await buildSharedTreeDuctEquipmentClearance(input)};};
  const zero=await run(0),thick=await run(.15),stale=await run(.15,'stale'),invalid=await run(-.01),noSource=await run(.15,target.ductContextSHA256,'');
  const selected=r=>r.rows.filter(v=>v.ductObjectId===target.ductObjectId),other=r=>r.rows.filter(v=>v.ductObjectId!==target.ductObjectId);
  for(const v of [zero,thick]){assert.equal(v.receipt.coverage.bodyCompared,7);assert.equal(v.receipt.coverage.maintenanceCompared,7);assert.ok(selected(v.receipt).every(r=>r.insulationStatus==='explicit-insulation'));assert.deepEqual(other(v.receipt),other(base));}
  for(const [v,status] of [[stale,'blocked-stale-insulation'],[invalid,'blocked-invalid-insulation'],[noSource,'blocked-invalid-insulation']]){assert.equal(v.receipt.coverage.bodyCompared,0);assert.ok(selected(v.receipt).every(r=>r.bodyStatus===status&&r.maintenanceStatus===status));assert.deepEqual(other(v.receipt),other(base));}
  for(const r of selected(zero.receipt)){assert.equal(r.bodyStatus,r.bareBodyStatus);assert.equal(r.bodyAxisOverlapM,r.bareBodyAxisOverlapM);}
  for(const [i,r] of selected(thick.receipt).entries()){assert.ok(r.bodyAxisOverlapM>=selected(zero.receipt)[i].bodyAxisOverlapM-1e-10);}
  await assert.rejects(()=>buildSharedTreeDuctEquipmentClearanceSchedule(thick.input,zero.receipt),/stale or altered/);
  const table=await buildSharedTreeDuctEquipmentClearanceSchedule(raw,base);assert.ok(table.csv.includes('bareBodyStatus')&&table.csv.includes('blocked-missing-insulation'));assert.equal(JSON.stringify(raw),original);
  console.log('insulation evidence isolation',JSON.stringify({floorCount,rooms:portInput.interfaceInput.loopInput.rooms.length,pairs:base.coverage.expectedPairs,missingCompared:base.coverage.bodyCompared,zeroCompared:zero.receipt.coverage.bodyCompared,thickCompared:thick.receipt.coverage.bodyCompared,staleCompared:stale.receipt.coverage.bodyCompared,invalidCompared:invalid.receipt.coverage.bodyCompared,barePotential:base.rows.filter(r=>r.bareBodyStatus==='potential-contact-or-overlap').length,staleScheduleRejected:true}));
 }
});

import './connector-schedule.test.mjs';

// Two explicitly disjoint mechanical systems in a single BIM, at different building scales.
import * as zoned from '../../dist/core/hvac/room-condition-pressure-handoff.js';
async function zonedPressureFixture(floors){
 const {raw:seed}=await sharedFixture(floors),p=structuredClone(seed.project),original=new Map(p.bim.elements.map(e=>[e.id,e]));
 const supply={temperatureC:15,relativeHumidity:.6,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}},air=psychrometricState(supply),vs=air.specificVolumeM3PerKgDryAir;
 const groups=['commonSupply','commonReturn','internal','recirculation','outdoor','exhaust'];
 p.bim.elements=[];p.bim.systems=['zone-A','zone-B'].map(id=>({id,name:id,discipline:'mechanical',description:S}));
 const systems=[],roomInputs=[],reference=[];
 for(const [i,sys] of p.bim.systems.entries()){
  const loop=structuredClone(seed);delete loop.sharedTree;
  const selected=seed.rooms.filter(r=>{const floor=p.levels.findIndex(l=>l.id===p.spaces.find(s=>s.id===r.spaceId).levelId);return (floor< floors/2?0:1)===i;});
  loop.rooms=structuredClone(selected);const used=new Map();
  const rename=c=>{const old=c.objectId;if(!used.has(old)){const e=structuredClone(original.get(old));e.id=sys.id+'-'+old;e.name=e.id;e.systemId=sys.id;p.bim.elements.push(e);used.set(old,e.id);}c.objectId=used.get(old);};
  rename(loop.fan);loop.fan.specificVolumeM3PerKgDryAir=vs;loop.fan.humidityRatio=air.humidityRatio;loop.fan.densityKgM3=(1+air.humidityRatio)/vs;
  const P=110+i*30,slope=2+i,eta=.5+i*.1,Kbranch=50000+i*10000;
  loop.fan.curve=[{flowM3S:0,totalPressurePa:P,totalEfficiency:eta},{flowM3S:10,totalPressurePa:P-10*slope,totalEfficiency:eta}];
  for(const g of groups)for(const c of loop[g]){if(g==='commonSupply'){c.lossK*=c.specificVolumeM3PerKgDryAir**2/vs**2;c.specificVolumeM3PerKgDryAir=vs;}rename(c);}
  for(const r of loop.rooms){r.supply=[r.supply.at(-1)];r.return=[r.return[0]];r.supply[0].specificVolumeM3PerKgDryAir=vs;r.supply[0].lossK=.55*Kbranch/vs**2;r.return[0].lossK=.45*Kbranch/r.return[0].specificVolumeM3PerKgDryAir**2;for(const c of [...r.supply,...r.return])rename(c);r.minimumSupplyM3S=.001;r.minimumOutdoorDryAirKgS=0;
   roomInputs.push({spaceId:r.spaceId,terminalId:r.supply[0].objectId,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'wall',conductanceWK:10,temperatureC:30,source:S}],internalSensibleW:100,moistureKgS:.00001,loadSource:S,minimumSupplyM3S:0,minimumSupplySource:S,mappingSource:S});}
  const K=2+3+4+5.76+Kbranch/loop.rooms.length**2,m=2*P/(slope*vs+Math.sqrt((slope*vs)**2+4*K*P));
  reference.push({mass:m,flow:m*vs,pressure:K*m*m,shaftW:m*vs*K*m*m/eta});
  systems.push({systemId:sys.id,spaceIds:loop.rooms.map(r=>r.spaceId),source:S,loopInput:loop});
 }
 const project=normalizeBuildingProject(p),digest=await hashJSON(project),by=new Map(project.bim.elements.map(e=>[e.id,e]));
 for(const {loopInput:l} of systems){l.project=project;l.expectedProjectSHA256=digest;for(const c of [l.fan,...groups.flatMap(g=>l[g]),...l.rooms.flatMap(r=>[...r.supply,...r.return])])c.objectSHA256=await hashJSON(by.get(c.objectId));}
 const batchInput={project,expectedProjectSHA256:digest,conditions:[{conditionId:'base',conditionSource:S,supply,rooms:roomInputs}]};
 return {raw:{batchInput,batchReceipt:await buildRoomConditionBatch(batchInput),systemConditions:[{conditionId:'base',systems}]},reference};
}
for(const floors of [2,4])test('explicit disjoint zoned pressure '+floors+' floors',async()=>{
 const {raw,reference}=await zonedPressureFixture(floors),run=zoned.buildRoomConditionZonedPressureHandoff,verify=zoned.verifyRoomConditionZonedPressureHandoff;
 const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
 const r=await run(raw),c=r.conditions[0];assert.equal(c.coverage.expectedRooms,floors*11);assert.equal(c.coverage.calculatedRooms,floors*11);assert.equal(c.coverage.servicePassedRooms,floors*11);assert.equal(c.completeRoomPressureCoverage,true);assert.equal(c.completeRoomService,true);assert.equal(r.engineeringApproved,false);
 for(const [i,z] of c.systems.entries()){const q=z.delivery.results,ref=reference[i];assert.equal(z.status,'calculated');assert.equal(q.allProjectRoomObjectsMapped,false);near(q.totalDryAirKgS,ref.mass);near(z.actualFlowM3S,ref.flow);near(q.fan.operatingPoint.fanTotalPressurePa,ref.pressure);near(q.fan.operatingPoint.shaftPowerW,ref.shaftW);near(q.massResidualKgS,0);near(q.maxPressureResidualPa,0);near(z.roomRows.reduce((s,x)=>s+x.actualDryAirKgS,0),ref.mass);}
 near(c.knownSupplyM3S,reference[0].flow+reference[1].flow);near(c.completeSupplyM3S,c.knownSupplyM3S);await verify(raw,r);
 const gap=structuredClone(raw),missing=gap.systemConditions[0].systems[0].spaceIds[0];delete gap.batchInput.conditions[0].rooms.find(x=>x.spaceId===missing).boundaries;gap.batchReceipt=await buildRoomConditionBatch(gap.batchInput);const g=(await run(gap)).conditions[0];assert.equal(g.systems[0].status,'blocked-room-coverage');assert.deepEqual(g.systems[0].missingSpaceIds,[missing]);assert.deepEqual(g.systems[1],c.systems[1]);assert.equal(g.coverage.calculatedRooms,floors*11/2);assert.equal(g.completeSupplyM3S,null);near(g.knownSupplyM3S,reference[1].flow);await assert.rejects(verify(gap,r),/stale or altered/);
 const changed=structuredClone(raw);changed.systemConditions[0].systems[0].loopInput.fan.curve.forEach(v=>v.totalPressurePa+=20);const ch=(await run(changed)).conditions[0];assert.ok(ch.systems[0].actualFlowM3S>c.systems[0].actualFlowM3S);assert.deepEqual(ch.systems[1],c.systems[1]);await assert.rejects(verify(changed,r),/stale or altered/);
 const unassigned=structuredClone(raw);unassigned.systemConditions[0].systems.pop();const u=(await run(unassigned)).conditions[0];assert.equal(u.coverage.unassignedSpaceIds.length,floors*11/2);assert.equal(u.completeSupplyM3S,null);near(u.knownSupplyM3S,reference[0].flow);
 const overlap=structuredClone(raw);overlap.systemConditions[0].systems[1].spaceIds.push(overlap.systemConditions[0].systems[0].spaceIds[0]);await assert.rejects(run(overlap),/duplicate or unknown scoped room/);
 const cross=structuredClone(raw),z=cross.systemConditions[0].systems;z[1].loopInput.fan=structuredClone(z[0].loopInput.fan);const cr=(await run(cross)).conditions[0];assert.equal(cr.systems[1].status,'blocked-loop-input');assert.match(cr.systems[1].reason,/system membership/);assert.deepEqual(cr.systems[0],c.systems[0]);assert.equal(cr.completeSupplyM3S,null);
 const stale=structuredClone(raw);stale.systemConditions[0].systems[0].loopInput.expectedProjectSHA256='0'.repeat(64);const st=(await run(stale)).conditions[0];assert.equal(st.systems[0].status,'blocked-loop-input');assert.deepEqual(st.systems[1],c.systems[1]);
 const forged=structuredClone(r);forged.conditions[0].completeSupplyM3S=0;await assert.rejects(verify(raw,forged),/stale or altered/);
 console.log(JSON.stringify({zonedPressure:{floors,rooms:c.coverage.expectedRooms,reference,actual:c.systems.map(z=>({flow:z.actualFlowM3S,mass:z.delivery.results.totalDryAirKgS,shaftW:z.delivery.results.fan.operatingPoint.shaftPowerW,massResidual:z.delivery.results.massResidualKgS,pressureResidual:z.delivery.results.maxPressureResidualPa})),total:c.completeSupplyM3S,gapKnown:g.knownSupplyM3S,gapCalculated:g.coverage.calculatedRooms,changedFlow:ch.systems[0].actualFlowM3S}}));
});

for(const floors of [2,4])test('replayed zoned pressure schedules '+floors+' floors',async()=>{
 const {raw,reference}=await zonedPressureFixture(floors),run=zoned.buildRoomConditionZonedPressureHandoff,schedule=zoned.buildRoomConditionZonedPressureSchedules;
 const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
 // The fixture has no embedded newlines or quotes. Read the emitted CSV independently.
 const read=s=>{const lines=s.replace(/^\uFEFF/,'').trimEnd().split('\r\n').map(l=>l.slice(1,-1).split('\",\"'));return lines.slice(1).map(row=>Object.fromEntries(lines[0].map((k,i)=>[k,row[i]])));};
 const receipt=await run(raw),base=await schedule(raw,receipt),rooms=read(base.roomCSV),systems=read(base.systemCSV),summary=read(base.conditionCSV)[0];
 assert.equal(rooms.length,floors*11);assert.equal(new Set(rooms.map(r=>r.spaceId)).size,rooms.length);assert.equal(systems.length,2);assert.equal(base.engineeringApproved,false);
 for(const [i,s] of systems.entries()){near(Number(s.actualFlowM3S),reference[i].flow);near(Number(s.shaftPowerW),reference[i].shaftW);near(rooms.filter(r=>r.systemId===s.systemId).reduce((n,r)=>n+Number(r.actualFlowM3S),0),reference[i].flow);assert.equal(s.projectSHA256,receipt.association.projectSHA256);assert.equal(s.zonedPressureInputSHA256,receipt.association.zonedPressureInputSHA256);assert.ok(s.loopInputSHA256);}
 near(Number(summary.completeSupplyM3S),reference[0].flow+reference[1].flow);assert.equal(summary.calculatedRooms,String(floors*11));
 const gap=structuredClone(raw),missing=gap.systemConditions[0].systems[0].spaceIds[0];delete gap.batchInput.conditions[0].rooms.find(x=>x.spaceId===missing).boundaries;gap.batchReceipt=await buildRoomConditionBatch(gap.batchInput);const gr=await run(gap),g=await schedule(gap,gr),gs=read(g.systemCSV),grooms=read(g.roomCSV),gc=read(g.conditionCSV)[0];
 assert.equal(grooms.length,rooms.length);assert.equal(gs[0].actualFlowM3S,'');assert.equal(gs[0].shaftPowerW,'');assert.equal(grooms.find(r=>r.spaceId===missing).actualFlowM3S,'');assert.match(grooms.find(r=>r.spaceId===missing).issues,/missing:boundaries/);assert.equal(gc.completeSupplyM3S,'');near(Number(gc.knownSupplyM3S),reference[1].flow);near(Number(gs[1].actualFlowM3S),reference[1].flow);await assert.rejects(schedule(gap,receipt),/stale or altered/);
 const unassigned=structuredClone(raw);unassigned.systemConditions[0].systems.pop();const u=await schedule(unassigned,await run(unassigned)),ur=read(u.roomCSV);assert.equal(ur.length,rooms.length);assert.equal(ur.filter(r=>r.status==='unassigned-system'&&r.systemId===''&&r.actualFlowM3S==='').length,floors*11/2);assert.equal(read(u.conditionCSV)[0].completeSupplyM3S,'');
 const revised=structuredClone(raw);revised.systemConditions[0].systems[0].loopInput.fan.curve.forEach(v=>v.totalPressurePa+=20);const rr=await run(revised),rev=await schedule(revised,rr),rs=read(rev.systemCSV);assert.ok(Number(rs[0].actualFlowM3S)>Number(systems[0].actualFlowM3S));near(Number(rs[1].actualFlowM3S),Number(systems[1].actualFlowM3S));assert.notEqual(rs[0].loopInputSHA256,systems[0].loopInputSHA256);assert.equal(rs[1].loopInputSHA256,systems[1].loopInputSHA256);await assert.rejects(schedule(revised,receipt),/stale or altered/);
 console.log(JSON.stringify({zonedSchedules:{floors,roomRows:rooms.length,systemRows:systems.length,completeSupplyM3S:Number(summary.completeSupplyM3S),gapKnownM3S:Number(gc.knownSupplyM3S),gapComplete:gc.completeSupplyM3S,unassignedRows:ur.filter(r=>r.status==='unassigned-system').length,revisedFlowM3S:Number(rs[0].actualFlowM3S),unchangedFlowM3S:Number(rs[1].actualFlowM3S)}}));
});

for(const floors of [2,4])test('zoned pressure thermal '+floors+' floors',async()=>{
 const {raw:p,reference}=await zonedPressureFixture(floors),pressurePa=101325,src={temperatureC:S,relativeHumidity:S,pressurePa:S},extensions=[],airStates=[];
 const supply=psychrometricState(p.batchInput.conditions[0].supply);
 for(const [i,z] of p.systemConditions[0].systems.entries()){
  const l=z.loopInput,outdoor={temperatureC:34,relativeHumidity:.65,source:S},oa=psychrometricState({temperatureC:outdoor.temperatureC,relativeHumidity:outdoor.relativeHumidity,pressurePa,sources:src}),ret=psychrometricState({temperatureC:26+i,relativeHumidity:.55,pressurePa,sources:src});
  for(const row of p.batchInput.conditions[0].rooms.filter(v=>z.spaceIds.includes(v.spaceId)))row.temperatureC=26+i;
  const stream=(a,m)=>({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,dryAirKgS:m,sources:{temperatureC:S,relativeHumidity:S,dryAirKgS:S}}),mixed=mixMoistAir({pressurePa,sources:{pressurePa:S},streams:[stream(oa,.4),stream(ret,.6)]}).outlet;
  const rebase=(g,v)=>{for(const c of g){c.lossK*=c.specificVolumeM3PerKgDryAir**2/v**2;c.specificVolumeM3PerKgDryAir=v;}};
  rebase([...l.commonReturn,...l.recirculation,...l.exhaust,...l.rooms.flatMap(r=>r.return)],ret.specificVolumeM3PerKgDryAir);rebase(l.outdoor,oa.specificVolumeM3PerKgDryAir);rebase(l.internal,mixed.specificVolumeM3PerKgDryAir);
  extensions.push({systemId:z.systemId,outdoor,coil:{objectId:l.internal[0].objectId,minimumTemperatureC:0,maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:S}});airStates.push({oa,ret});
 }
 p.batchReceipt=await buildRoomConditionBatch(p.batchInput);
 const input={pressureInput:p,pressureReceipt:await zoned.buildRoomConditionZonedPressureHandoff(p),thermalConditions:[{conditionId:'base',systems:extensions}]},run=zoned.buildRoomConditionZonedPressureThermalHandoff,verify=zoned.verifyRoomConditionZonedPressureThermalHandoff;
 const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(b)),`${a} != ${b}`);
 const y=await run(input),c=y.conditions[0];assert.equal(c.completeRoomThermalCoverage,true,JSON.stringify(c.systems.map(z=>[z.status,z.reason,z.thermalDelivery?.issues])));assert.equal(c.completeRoomService,true);assert.equal(c.coverage.thermalCalculatedRooms,floors*11);assert.equal(y.engineeringApproved,false);
 for(const [i,z] of c.systems.entries()){
  const d=z.thermalDelivery.results.thermalDuty,t=d.thermal,m=reference[i].mass,{oa,ret}=airStates[i];near(d.totalDryAirKgS,m);near(d.outdoorDryAirKgS,.4*m);near(t.condensateKgS,m*(.4*oa.humidityRatio+.6*ret.humidityRatio-supply.humidityRatio));near(t.coolingW-t.reheatW+t.condensateEnthalpyW,m*(.4*oa.enthalpyJPerKgDryAir+.6*ret.enthalpyJPerKgDryAir-supply.enthalpyJPerKgDryAir));near(t.energyResidualW,0);near(t.waterResidualKgS,0);assert.equal(d.capacityPassed,true);
 }
 for(const k of ['coolingW','reheatW','condensateKgS'])near(c.completeDuty[k],c.systems.reduce((n,z)=>n+z.thermalDelivery.results.thermalDuty.thermal[k],0));await verify(input,y);
 const missing=structuredClone(input);missing.thermalConditions[0].systems.shift();const g=(await run(missing)).conditions[0];assert.equal(g.systems[0].status,'blocked-thermal-input');assert.deepEqual(g.systems[1],c.systems[1]);assert.equal(g.completeDuty,null);near(g.knownDuty.coolingW,c.systems[1].thermalDelivery.results.thermalDuty.thermal.coolingW);assert.equal(g.coverage.thermalCalculatedRooms,floors*11/2);await assert.rejects(verify(missing,y),/stale or altered/);
 const revised=structuredClone(input);revised.thermalConditions[0].systems[0].coil.maximumCoolingW=1;const ch=(await run(revised)).conditions[0];assert.equal(ch.systems[0].status,'requires-correction');assert.equal(ch.systems[0].thermalDelivery.results.thermalDuty.capacityPassed,false);assert.equal(ch.completeRoomService,false);assert.deepEqual(ch.systems[1],c.systems[1]);near(ch.completeDuty.coolingW,c.completeDuty.coolingW);await assert.rejects(verify(revised,y),/stale or altered/);
 const cross=structuredClone(input);cross.thermalConditions[0].systems[0].coil.objectId=extensions[1].coil.objectId;const cr=(await run(cross)).conditions[0];assert.equal(cr.systems[0].status,'blocked-thermal-input');assert.deepEqual(cr.systems[1],c.systems[1]);assert.equal(cr.completeDuty,null);
 const forged=structuredClone(y);forged.conditions[0].knownDuty.coolingW+=1;await assert.rejects(verify(input,forged),/stale or altered/);
 const duplicate=structuredClone(input);duplicate.thermalConditions[0].systems.push(extensions[0]);await assert.rejects(run(duplicate),/duplicate or unknown/);
 console.log(JSON.stringify({zonedThermal:{floors,rooms:c.coverage.expectedRooms,duty:c.completeDuty,gapKnown:g.knownDuty,gapRooms:g.coverage.thermalCalculatedRooms,systems:c.systems.map(z=>{const d=z.thermalDelivery.results.thermalDuty;return {massKgS:d.totalDryAirKgS,coolingW:d.thermal.coolingW,reheatW:d.thermal.reheatW,condensateKgS:d.thermal.condensateKgS,energyResidualW:d.thermal.energyResidualW,waterResidualKgS:d.thermal.waterResidualKgS};})}}));
});

// BEGIN shared cooling regression
for(const floors of [2,4])test('zoned shared cooling '+floors+' floors',async()=>{
 const {createBuildingProject,normalizeBuildingProject}=await import('../../dist/core/building-project.js'),{emptyBimData}=await import('../../dist/core/bim-schema.js'),{hashJSON}=await import('../../dist/core/production-data.js');
 const {psychrometricState,mixMoistAir}=await import('../../dist/core/hvac/psychrometrics.js'),{buildRoomConditionBatch}=await import('../../dist/core/hvac/room-condition-batch.js');
 const {buildRoomConditionZonedPressureHandoff:pressure,buildRoomConditionZonedPressureThermalHandoff:thermal}=await import('../../dist/core/hvac/room-condition-pressure-handoff.js');
 const {buildZonedSharedCooling:run,verifyZonedSharedCooling:verify}=await import('../../dist/core/energy/zoned-shared-cooling.js');
 const src='Independent synthetic design assumptions; not certified equipment',sources={temperatureC:src,relativeHumidity:src,pressurePa:src},p=createBuildingProject({floorCount:floors});p.schemaVersion=2;p.bim=emptyBimData();
 const nz=floors===2?2:3,zoneIds=Array.from({length:nz},(_,i)=>'zone-'+i),plantIds=floors===2?['plant-A']:['plant-A','plant-B'];
 p.bim.systems=[...zoneIds,...plantIds].map(id=>({id,name:id,discipline:'mechanical',description:src}));
 const add=(id,systemId,category,properties=[])=>{p.bim.elements.push({id,name:id,category,levelId:p.levels[0].id,typeId:null,materialId:null,systemId,phase:'new',locked:false,description:src,classification:null,properties,geometry:category==='duct'?{kind:'segment',start:[0,0,2],end:[1,0,2],section:'rectangle',width:.6,height:.4,wallThickness:.01}:{kind:'box',x:0,y:0,z:2,width:.4,depth:.4,height:.4,rotation:0}});return id;};
 for(const k of plantIds)add(k+'-unit',k,'equipment');
 const supply={temperatureC:15,relativeHumidity:.6,pressurePa:101325,sources},air=psychrometricState(supply),outdoor={temperatureC:34,relativeHumidity:.65,source:src},oa=psychrometricState({...supply,temperatureC:34,relativeHumidity:.65});
 const systems=[],ext=[],roomInputs=[],ref=[];
 for(const [i,k] of zoneIds.entries()){
  const water=plantIds[i===2?1:0],ret=psychrometricState({...supply,temperatureC:26+i,relativeHumidity:.55}),stream=(v,m)=>({temperatureC:v.temperatureC,relativeHumidity:v.relativeHumidity,dryAirKgS:m,sources:{temperatureC:src,relativeHumidity:src,dryAirKgS:src}}),mix=mixMoistAir({pressurePa:101325,sources:{pressurePa:src},streams:[stream(oa,.4),stream(ret,.6)]}).outlet;
  const component=(name,loss,v,cat='duct',props=[])=>({objectId:add(k+'-'+name,k,cat,props),lossK:loss/v**2,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:10,source:src});
  const vs=air.specificVolumeM3PerKgDryAir,vr=ret.specificVolumeM3PerKgDryAir,vo=oa.specificVolumeM3PerKgDryAir,P=110+30*i,slope=2+i,Kb=50000+10000*i;
  const l={topologySource:src,fan:{objectId:add(k+'-fan',k,'equipment'),specificVolumeM3PerKgDryAir:vs,humidityRatio:air.humidityRatio,densityKgM3:(1+air.humidityRatio)/vs,densitySource:src,curveSource:src,curve:[{flowM3S:0,totalPressurePa:P,totalEfficiency:.5},{flowM3S:10,totalPressurePa:P-10*slope,totalEfficiency:.5}]},commonSupply:[component('cs',2,vs)],commonReturn:[component('cr',3,vr)],internal:[component('coil',4,mix.specificVolumeM3PerKgDryAir,'equipment',[{set:'TensorArchitectChilledWater',name:'SystemId',type:'text',value:water,unit:''}])],recirculation:[component('recirc',16,vr)],outdoor:[component('outside',15,vo)],exhaust:[component('exhaust',21,vr)],rooms:[]};
  const selected=p.spaces.filter(s=>Math.min(nz-1,Math.floor(p.levels.findIndex(v=>v.id===s.levelId)*nz/floors))===i);
  for(const [j,s] of selected.entries()){
   const t=component('terminal-'+j,.55*Kb,vs,'equipment'),r=component('return-'+j,.45*Kb,vr,'equipment');l.rooms.push({spaceId:s.id,supply:[t],return:[r],minimumSupplyM3S:.001,maximumSupplyM3S:1,minimumOutdoorDryAirKgS:0,source:src});
   roomInputs.push({spaceId:s.id,terminalId:t.objectId,temperatureC:26+i,relativeHumidity:.55,stateSource:src,boundaries:[{id:'wall',conductanceWK:10,temperatureC:30,source:src}],internalSensibleW:100,moistureKgS:.00001,loadSource:src,minimumSupplyM3S:0,minimumSupplySource:src,mappingSource:src});
  }
  const K=2+3+4+5.76+Kb/l.rooms.length**2,m=2*P/(slope*vs+Math.sqrt((slope*vs)**2+4*K*P));ref.push({m,ret});
  systems.push({systemId:k,spaceIds:selected.map(s=>s.id),source:src,loopInput:l});ext.push({systemId:k,outdoor,coil:{objectId:l.internal[0].objectId,minimumTemperatureC:0,maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:src}});
 }
 const project=normalizeBuildingProject(p),digest=await hashJSON(project),by=new Map(project.bim.elements.map(e=>[e.id,e]));
 for(const {loopInput:l} of systems){l.project=project;l.expectedProjectSHA256=digest;for(const c of [l.fan,...['commonSupply','commonReturn','internal','recirculation','outdoor','exhaust'].flatMap(k=>l[k]),...l.rooms.flatMap(r=>[...r.supply,...r.return])])c.objectSHA256=await hashJSON(by.get(c.objectId));}
 const batchInput={project,expectedProjectSHA256:digest,conditions:[{conditionId:'base',conditionSource:src,supply,rooms:roomInputs}]},pressureInput={batchInput,batchReceipt:await buildRoomConditionBatch(batchInput),systemConditions:[{conditionId:'base',systems}]},raw={pressureInput,pressureReceipt:await pressure(pressureInput),thermalConditions:[{conditionId:'base',systems:ext}]},receipt=await thermal(raw);
 assert.equal(receipt.conditions[0].completeRoomService,true,JSON.stringify(receipt.conditions[0].systems.map(z=>[z.status,z.reason,z.thermalDelivery?.issues])));
 const plants=[];for(const k of plantIds){const unit=k+'-unit',coils=[];for(const e of project.bim.elements.filter(e=>e.properties.some(p=>p.value===k)))coils.push({airSystemId:e.systemId,coilObjectId:e.id,coilObjectSHA256:await hashJSON(e)});
  plants.push({systemId:k,equipmentObjectSHA256:await hashJSON(by.get(unit)),equipment:{id:unit,source:src,powerBoundary:'unit-running-electric-input',partLoadFractions:[.05,1],temperatureRows:[{ambientC:20,availableCoolingKW:120,cop:[4,4]},{ambientC:40,availableCoolingKW:100,cop:[3,3]}]},source:src,boundary:'unit-running-electric-input-excludes-fans-pumps-reheat-plus-explicit-separate-auxiliary',coils});}
 const basis={projectSHA256:digest,sourceRevision:project.revision,thermalReceiptSHA256:await hashJSON(receipt),plants,conditions:[{conditionId:'base',plants:plantIds.map(systemId=>({systemId,ambientC:30,auxiliaryKW:.2,source:src}))}]};
 const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(b)),`${a} != ${b}`),first=await run(raw,receipt,basis),c=first.conditions[0];
 assert.equal(c.completeService,true);assert.equal(first.engineeringApproved,false);
 for(const z of receipt.conditions[0].systems){const i=zoneIds.indexOf(z.systemId),d=z.thermalDelivery.results.thermalDuty,t=d.thermal,{m,ret}=ref[i];near(d.totalDryAirKgS,m);near(t.coolingW-t.reheatW+t.condensateEnthalpyW,m*(.4*oa.enthalpyJPerKgDryAir+.6*ret.enthalpyJPerKgDryAir-air.enthalpyJPerKgDryAir));}
 for(const v of c.plants){const q=v.coils.reduce((s,x)=>s+receipt.conditions[0].systems.find(z=>z.systemId===x.airSystemId).thermalDelivery.results.thermalDuty.thermal.coolingW/1000,0);near(v.completeCoolingKW,q);near(v.performance.capacityKW,110);near(v.totalElectricKW,q/3.5+.2);near(v.energyResidualKW,0);}
 near(c.completeElectricKW,c.plants.reduce((n,v)=>n+v.totalElectricKW,0));assert.ok(first.plantCSV.includes('completeCoolingKW'));await verify(raw,receipt,basis,first);
 const gap=structuredClone(raw);gap.thermalConditions[0].systems.shift();const gr=await thermal(gap),gb={...basis,thermalReceiptSHA256:await hashJSON(gr)},g=(await run(gap,gr,gb)).conditions[0];assert.equal(g.plants[0].completeCoolingKW,null);assert.equal(g.plants[0].totalElectricKW,null);assert.ok(g.plants[0].knownCoolingKW>0);assert.equal(g.completeElectricKW,null);if(plantIds.length>1)assert.deepEqual(g.plants[1],c.plants[1]);await assert.rejects(verify(gap,gr,gb,first),/stale or altered/);
 const low=structuredClone(basis);for(const row of low.plants[0].equipment.temperatureRows)row.availableCoolingKW=1;const lim=(await run(raw,receipt,low)).conditions[0];assert.equal(lim.plants[0].status,'capacity-limited');near(lim.plants[0].performance.deliveredCoolingKW,1);assert.equal(lim.completeService,false);if(plantIds.length>1)assert.deepEqual(lim.plants[1],c.plants[1]);
 const omitted=structuredClone(basis);omitted.plants[0].coils.pop();await assert.rejects(run(raw,receipt,omitted),/all active modeled coil links/);const stale=structuredClone(basis);stale.plants[0].coils[0].coilObjectSHA256='0'.repeat(64);await assert.rejects(run(raw,receipt,stale),/stale plant coil/);const forged=structuredClone(first);forged.conditions[0].completeElectricKW=0;await assert.rejects(verify(raw,receipt,basis,forged),/stale or altered/);
 console.log(JSON.stringify({zonedSharedCooling:{floors,rooms:p.spaces.length,plants:c.plants.map(v=>({systemId:v.systemId,coils:v.coils.length,coolingKW:v.completeCoolingKW,electricKW:v.totalElectricKW,residualKW:v.energyResidualKW})),gapKnownCoolingKW:g.plants[0].knownCoolingKW,gapKnownElectricKW:g.knownElectricKW,limitedUnmetKW:lim.plants[0].performance.unmetCoolingKW}}));
});
// END shared cooling regression

// BEGIN shared hydronics regression
{
const {solveSharedCoilWaterNetwork:solve}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
const src='Independent synthetic network; explicit equivalent losses';
const fluid={densityKgM3:1000,cpJKgK:4180,temperatureRiseK:5,gravityMS2:9.81,source:src};
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-10*Math.max(1e-6,Math.abs(b)),`${a} != ${b}`);
for(const count of [2,4])test('zoned shared hydronics parallel network '+count+' coils',()=>{
 const coils=Array.from({length:count},(_,i)=>({coilObjectId:'coil-'+i,coolingKW:i===count-1?18:12}));
 const branches=coils.map((c,i)=>({coilObjectId:c.coilObjectId,coefficient:i===count-1?4e6:1e6,source:src}));
 const pumps=Array.from({length:count/2},(_,i)=>({id:'pump-'+i,enabled:true,shutoffHeadM:12,pumpCoefficient:2e5,branchCoefficient:1e5,minimumFlowM3S:0,maximumFlowM3S:.007,curveSource:src,branchSource:src,stateSource:src}));
 const network={basis:'closed-fixed-open-parallel-quadratic',commonCoefficient:2e5,branches,pumps,source:src};
 const expectedK=1e6/(count-.5)**2, Q=Math.sqrt(12/(2e5+expectedK+3e5/pumps.length**2)), r=solve(coils,fluid,network);
 near(r.pumpResult.operatingPoint.totalFlowM3S,Q);near(r.branchHeaderHeadM,expectedK*Q**2);near(r.commonHeadM,2e5*Q**2);near(r.massResidualM3S,0);
 for(const [i,c] of r.coils.entries()){near(c.actualFlowM3S,Q*(i===count-1?.5:1)/(count-.5));near(c.requiredFlowM3S,c.coolingKW/20900);assert.ok(Math.abs(c.designResidualW)<1e-8);assert.ok(Math.abs(c.headResidualM)<1e-10);}
 near(r.hydraulicPowerW,9810*Q*(12-2e5*(Q/pumps.length)**2));assert.equal(r.status,count===2?'candidate-water-duty':'requires-correction');assert.equal(r.coils.at(-1).flowSatisfied,count===2);assert.ok(Q>r.completeRequiredFlowM3S);
 const revised=structuredClone(coils);revised.at(-1).coolingKW=80;const bad=solve(revised,fluid,network);assert.equal(bad.status,'requires-correction');assert.equal(bad.coils.at(-1).flowSatisfied,false);near(bad.coils[0].actualFlowM3S,r.coils[0].actualFlowM3S);
 const gap=structuredClone(coils);gap[0].coolingKW=null;const partial=solve(gap,fluid,network);assert.equal(partial.completeRequiredFlowM3S,null);assert.equal(partial.pumpResult,null);near(partial.knownRequiredFlowM3S,r.completeRequiredFlowM3S-r.coils[0].requiredFlowM3S);
 const absent=solve(coils,fluid,{...network,branches:branches.slice(1)});assert.equal(absent.status,'blocked-branch-inventory');assert.equal(absent.pumpResult,null);near(absent.completeRequiredFlowM3S,r.completeRequiredFlowM3S);
 assert.equal(solve(coils,fluid,null).status,'blocked-network');assert.equal(solve(coils.map(c=>({...c,coolingKW:0})),fluid,network).status,'no-design-demand');assert.throws(()=>solve(coils,fluid,{...network,branches:[...branches,branches[0]]}),/foreign or duplicate/);
 console.log(JSON.stringify({coils:count,pumps:pumps.length,requiredLPS:r.completeRequiredFlowM3S*1000,actualLPS:Q*1000,branchLPS:r.coils.map(c=>c.actualFlowM3S*1000),headM:r.pumpResult.operatingPoint.headerHeadM,powerW:r.hydraulicPowerW,massResidual:r.massResidualM3S,partialLPS:partial.knownRequiredFlowM3S*1000,limit:bad.status}));
});
}
// END shared hydronics regression

// BEGIN shared hydronics BIM replay
for(const floors of [2,4])test('zoned shared hydronics BIM replay '+floors+' floors',async()=>{
 const {createBuildingProject,normalizeBuildingProject}=await import('../../dist/core/building-project.js'),{emptyBimData}=await import('../../dist/core/bim-schema.js'),{hashJSON}=await import('../../dist/core/production-data.js');
 const {psychrometricState,mixMoistAir}=await import('../../dist/core/hvac/psychrometrics.js'),{buildRoomConditionBatch}=await import('../../dist/core/hvac/room-condition-batch.js');
 const {buildRoomConditionZonedPressureHandoff:pressure,buildRoomConditionZonedPressureThermalHandoff:thermal}=await import('../../dist/core/hvac/room-condition-pressure-handoff.js');
 const {buildZonedSharedCooling:run,verifyZonedSharedCooling:verify}=await import('../../dist/core/energy/zoned-shared-cooling.js');
 const src='Independent synthetic design assumptions; not certified equipment',sources={temperatureC:src,relativeHumidity:src,pressurePa:src},p=createBuildingProject({floorCount:floors});p.schemaVersion=2;p.bim=emptyBimData();
 const nz=floors===2?2:3,zoneIds=Array.from({length:nz},(_,i)=>'zone-'+i),plantIds=floors===2?['plant-A']:['plant-A','plant-B'];
 p.bim.systems=[...zoneIds,...plantIds].map(id=>({id,name:id,discipline:'mechanical',description:src}));
 const add=(id,systemId,category,properties=[])=>{p.bim.elements.push({id,name:id,category,levelId:p.levels[0].id,typeId:null,materialId:null,systemId,phase:'new',locked:false,description:src,classification:null,properties,geometry:category==='duct'?{kind:'segment',start:[0,0,2],end:[1,0,2],section:'rectangle',width:.6,height:.4,wallThickness:.01}:{kind:'box',x:0,y:0,z:2,width:.4,depth:.4,height:.4,rotation:0}});return id;};
 for(const k of plantIds){add(k+'-unit',k,'equipment');add(k+'-pump',k,'equipment');}
 const supply={temperatureC:15,relativeHumidity:.6,pressurePa:101325,sources},air=psychrometricState(supply),outdoor={temperatureC:34,relativeHumidity:.65,source:src},oa=psychrometricState({...supply,temperatureC:34,relativeHumidity:.65});
 const systems=[],ext=[],roomInputs=[],ref=[];
 for(const [i,k] of zoneIds.entries()){
  const water=plantIds[i===2?1:0],ret=psychrometricState({...supply,temperatureC:26+i,relativeHumidity:.55}),stream=(v,m)=>({temperatureC:v.temperatureC,relativeHumidity:v.relativeHumidity,dryAirKgS:m,sources:{temperatureC:src,relativeHumidity:src,dryAirKgS:src}}),mix=mixMoistAir({pressurePa:101325,sources:{pressurePa:src},streams:[stream(oa,.4),stream(ret,.6)]}).outlet;
  const component=(name,loss,v,cat='duct',props=[])=>({objectId:add(k+'-'+name,k,cat,props),lossK:loss/v**2,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:10,source:src});
  const vs=air.specificVolumeM3PerKgDryAir,vr=ret.specificVolumeM3PerKgDryAir,vo=oa.specificVolumeM3PerKgDryAir,P=110+30*i,slope=2+i,Kb=50000+10000*i;
  const l={topologySource:src,fan:{objectId:add(k+'-fan',k,'equipment'),specificVolumeM3PerKgDryAir:vs,humidityRatio:air.humidityRatio,densityKgM3:(1+air.humidityRatio)/vs,densitySource:src,curveSource:src,curve:[{flowM3S:0,totalPressurePa:P,totalEfficiency:.5},{flowM3S:10,totalPressurePa:P-10*slope,totalEfficiency:.5}]},commonSupply:[component('cs',2,vs)],commonReturn:[component('cr',3,vr)],internal:[component('coil',4,mix.specificVolumeM3PerKgDryAir,'equipment',[{set:'TensorArchitectChilledWater',name:'SystemId',type:'text',value:water,unit:''}])],recirculation:[component('recirc',16,vr)],outdoor:[component('outside',15,vo)],exhaust:[component('exhaust',21,vr)],rooms:[]};
  const selected=p.spaces.filter(s=>Math.min(nz-1,Math.floor(p.levels.findIndex(v=>v.id===s.levelId)*nz/floors))===i);
  for(const [j,s] of selected.entries()){
   const t=component('terminal-'+j,.55*Kb,vs,'equipment'),r=component('return-'+j,.45*Kb,vr,'equipment');l.rooms.push({spaceId:s.id,supply:[t],return:[r],minimumSupplyM3S:.001,maximumSupplyM3S:1,minimumOutdoorDryAirKgS:0,source:src});
   roomInputs.push({spaceId:s.id,terminalId:t.objectId,temperatureC:26+i,relativeHumidity:.55,stateSource:src,boundaries:[{id:'wall',conductanceWK:10,temperatureC:30,source:src}],internalSensibleW:100,moistureKgS:.00001,loadSource:src,minimumSupplyM3S:0,minimumSupplySource:src,mappingSource:src});
  }
  const K=2+3+4+5.76+Kb/l.rooms.length**2,m=2*P/(slope*vs+Math.sqrt((slope*vs)**2+4*K*P));ref.push({m,ret});
  systems.push({systemId:k,spaceIds:selected.map(s=>s.id),source:src,loopInput:l});ext.push({systemId:k,outdoor,coil:{objectId:l.internal[0].objectId,minimumTemperatureC:0,maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:src}});
 }
 // Keep native discipline validation: pipe systems are plumbing, explicitly linked to a mechanical plant.
 for(const plant of plantIds)p.bim.systems.push({id:plant+'-water',name:plant+'-water',discipline:'plumbing',description:src});
 for(const [i,k] of zoneIds.entries()){
  const plant=plantIds[i===2?1:0],pid=add(k+'-water-pipe',plant+'-water','pipe',[{set:'TensorArchitectChilledWater',name:'SystemId',type:'text',value:plant,unit:''}]);
  p.bim.elements.find(e=>e.id===pid).geometry={kind:'segment',section:'circle',start:[0,i,2],end:[floors*5,i,2],diameter:.08,wallThickness:.004};
 }
 const unlinkedId=add('unlinked-water-pipe',plantIds[0]+'-water','pipe');
 p.bim.elements.find(e=>e.id===unlinkedId).geometry=structuredClone(p.bim.elements.find(e=>e.id===zoneIds[0]+'-water-pipe').geometry);
 let previous=null;
 for(const factor of [1,2]){
 const input=structuredClone(p);
 if(factor===2){input.revision++;input.bim.elements.find(e=>e.id===zoneIds[0]+'-water-pipe').geometry.end[0]*=2;}
 const project=normalizeBuildingProject(input),digest=await hashJSON(project),by=new Map(project.bim.elements.map(e=>[e.id,e])),replaySystems=structuredClone(systems);
 for(const {loopInput:l} of replaySystems){l.project=project;l.expectedProjectSHA256=digest;for(const c of [l.fan,...['commonSupply','commonReturn','internal','recirculation','outdoor','exhaust'].flatMap(k=>l[k]),...l.rooms.flatMap(r=>[...r.supply,...r.return])])c.objectSHA256=await hashJSON(by.get(c.objectId));}
 const batchInput={project,expectedProjectSHA256:digest,conditions:[{conditionId:'base',conditionSource:src,supply,rooms:roomInputs}]},pressureInput={batchInput,batchReceipt:await buildRoomConditionBatch(batchInput),systemConditions:[{conditionId:'base',systems:replaySystems}]},raw={pressureInput,pressureReceipt:await pressure(pressureInput),thermalConditions:[{conditionId:'base',systems:ext}]},receipt=await thermal(raw);
 assert.equal(receipt.conditions[0].completeRoomService,true,JSON.stringify(receipt.conditions[0].systems.map(z=>[z.status,z.reason,z.thermalDelivery?.issues])));
 const plants=[];for(const k of plantIds){const unit=k+'-unit',coils=[];for(const e of project.bim.elements.filter(e=>e.category==='equipment'&&e.properties.some(p=>p.set==='TensorArchitectChilledWater'&&p.name==='SystemId'&&p.value===k)))coils.push({airSystemId:e.systemId,coilObjectId:e.id,coilObjectSHA256:await hashJSON(e)});
  plants.push({systemId:k,equipmentObjectSHA256:await hashJSON(by.get(unit)),equipment:{id:unit,source:src,powerBoundary:'unit-running-electric-input',partLoadFractions:[.05,1],temperatureRows:[{ambientC:20,availableCoolingKW:120,cop:[4,4]},{ambientC:40,availableCoolingKW:100,cop:[3,3]}]},source:src,boundary:'unit-running-electric-input-excludes-fans-pumps-reheat-plus-explicit-separate-auxiliary',coils});}
 const basis={projectSHA256:digest,sourceRevision:project.revision,thermalReceiptSHA256:await hashJSON(receipt),plants,conditions:[{conditionId:'base',plants:plantIds.map(systemId=>({systemId,ambientC:30,auxiliaryKW:.2,source:src}))}]};
 const {buildZonedSharedHydronics:water,verifyZonedSharedHydronics:check}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
 const cool=await run(raw,receipt,basis),fluid={densityKgM3:1000,cpJKgK:4180,temperatureRiseK:5,gravityMS2:9.81,source:src},waterPlants=[];
 for(const plant of plants){const systemId=plant.systemId,pumpId=systemId+'-pump';waterPlants.push({systemId,fluid,network:{basis:'closed-fixed-open-parallel-quadratic',commonCoefficient:1e5,branches:plant.coils.map(c=>({coilObjectId:c.coilObjectId,coefficient:1e6,source:src})),pumps:[{objectSHA256:await hashJSON(by.get(pumpId)),curve:{id:pumpId,enabled:true,shutoffHeadM:15,pumpCoefficient:2e5,branchCoefficient:1e5,minimumFlowM3S:0,maximumFlowM3S:.008,curveSource:src,branchSource:src,stateSource:src}}],source:src}});}
 const hb={projectSHA256:digest,sourceRevision:project.revision,coolingReceiptSHA256:await hashJSON(cool),conditions:[{conditionId:'base',plants:waterPlants}]};
 const h=await water(raw,receipt,basis,cool,hb),c=h.conditions[0],near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-9*Math.max(1e-6,Math.abs(b)),`${a} != ${b}`);
 assert.equal(c.completeService,true);assert.equal(h.engineeringApproved,false);assert.ok(h.coilCSV.includes('actualFlowM3S'));
 for(const plant of c.plants){const w=plant.water,N=w.coils.length,Q=Math.sqrt(15/(4e5+1e6/N**2));near(w.pumpResult.operatingPoint.totalFlowM3S,Q);for(const coil of w.coils){near(coil.actualFlowM3S,Q/N);near(coil.requiredFlowM3S,coil.coolingKW/20900);}near(w.massResidualM3S,0);}
 await check(raw,receipt,basis,cool,hb,h);
 const gap=structuredClone(hb);gap.conditions[0].plants[0].network=null;const g=(await water(raw,receipt,basis,cool,gap)).conditions[0];assert.equal(g.plants[0].status,'blocked-network');assert.equal(g.completeService,false);near(g.plants[0].water.completeRequiredFlowM3S,c.plants[0].water.completeRequiredFlowM3S);if(plantIds.length>1)assert.deepEqual(g.plants[1],c.plants[1]);await assert.rejects(check(raw,receipt,basis,cool,gap,h),/stale or altered/);
 const stale=structuredClone(hb);stale.conditions[0].plants[0].network.pumps[0].objectSHA256='0'.repeat(64);const blocked=(await water(raw,receipt,basis,cool,stale)).conditions[0];assert.equal(blocked.plants[0].status,'blocked-water-input');near(blocked.plants[0].water.completeRequiredFlowM3S,c.plants[0].water.completeRequiredFlowM3S);const mixed={...hb,coolingReceiptSHA256:'0'.repeat(64)};await assert.rejects(water(raw,receipt,basis,cool,mixed),/stale hydronic/);
 const forged=structuredClone(h);forged.conditions[0].knownHydraulicW=0;await assert.rejects(check(raw,receipt,basis,cool,hb,forged),/stale or altered/);
 // Pipe-loss revision on the existing closed branches. Only the external
 // hydraulic basis changes. No new BIM geometry or inferred pipe sizing.
 for (const weight of [2, 300]) {
  const revision=structuredClone(hb);
  const pipe=revision.conditions[0].plants[0].network.branches[0];
  pipe.coefficient=1e6*weight**2;
  pipe.source='Synthetic branch resistance revision '+weight+' (m per (m3/s)^2)';
  const revised=await water(raw,receipt,basis,cool,revision);
  const result=revised.conditions[0], first=result.plants[0].water;
  // Equal head with two parallel paths implies q_other = weight * q_changed.
  // Pump 15 - 2e5 Q², inlet and return series losses 2e5 Q².
  assert.equal(first.coils.length,2);
  const low=Math.sqrt(15/(4e5*(1+weight)**2+1e6*weight**2));
  const Q=low*(1+weight);
  near(first.pumpResult.operatingPoint.totalFlowM3S,Q);
  near(first.hydraulicPowerW,9810*Q*(15-2e5*Q**2));
  near(first.massResidualM3S,0);
  for(const coil of first.coils){
   const expected=coil.coilObjectId===pipe.coilObjectId?low:low*weight;
   near(coil.actualFlowM3S,expected);
   near(coil.branchHeadM,1e6*(low*weight)**2);
   assert.equal(coil.flowSatisfied,expected>=coil.requiredFlowM3S);
  }
  near(first.completeRequiredFlowM3S,c.plants[0].water.completeRequiredFlowM3S);
  // The four-floor first coil serves twice as many rooms. At weight 2,
  // only that larger system loses service, despite excess aggregate flow.
  const served=floors===2 && weight===2;
  assert.equal(result.completeService,served);
  assert.equal(first.status,served?'candidate-water-duty':'requires-correction');
  assert.equal(Q>first.completeRequiredFlowM3S,weight===2||floors===2);
  if(!served){
   assert.deepEqual(first.coils.filter(v=>!v.flowSatisfied).map(v=>v.coilObjectId),[pipe.coilObjectId]);
  }
  assert.deepEqual(result.plants.slice(1),c.plants.slice(1));
  assert.equal(revised.association.coolingReceiptSHA256,h.association.coolingReceiptSHA256);
  assert.notEqual(revised.association.hydronicBasisSHA256,h.association.hydronicBasisSHA256);
  assert.ok(revised.coilCSV.includes(revised.association.hydronicBasisSHA256));
  assert.ok(!revised.coilCSV.includes(h.association.hydronicBasisSHA256));
  await assert.rejects(check(raw,receipt,basis,cool,revision,h),/stale or altered/);
  await check(raw,receipt,basis,cool,revision,revised);
  console.log(JSON.stringify({pipeRevision:{floors,rooms:p.spaces.length,coefficient:pipe.coefficient,totalLPS:Q*1000,requiredLPS:first.completeRequiredFlowM3S*1000,branchLPS:low*1000,powerW:first.hydraulicPowerW,complete:result.completeService}}));
 }
 const geo=structuredClone(hb);
 for(const plant of geo.conditions[0].plants)for(let i=0;i<plant.network.branches.length;i++){
  const old=plant.network.branches[i],zone=old.coilObjectId.replace(/-coil$/,''),pipe=by.get(zone+'-water-pipe');
  plant.network.branches[i]={coilObjectId:old.coilObjectId,remainingCoefficient:1e6,source:src,pipeSegments:[{objectId:pipe.id,objectSHA256:await hashJSON(pipe),frictionFactor:.02,minorLossK:1,source:src}]};
 }
 const gh=await water(raw,receipt,basis,cool,geo);
 const D=.072,A=Math.PI*D**2/4,coef=L=>(.02*L/D+1)/(2*9.81*A*A),C=coef(floors*5);
 for(const plant of gh.conditions[0].plants){
  const lens=plant.water.coils.map(c=>floors*5*(c.coilObjectId===zoneIds[0]+'-coil'?factor:1)),ks=lens.map(L=>1e6+coef(L)),conductance=ks.reduce((n,k)=>n+1/Math.sqrt(k),0),K=1/conductance**2,Q=Math.sqrt(15/(4e5+K));
  near(plant.water.pumpResult.operatingPoint.totalFlowM3S,Q);near(plant.water.massResidualM3S,0);
  for(const [i,row] of plant.geometryEvidence.entries()){near(row.coefficient,ks[i]);near(row.segments[0].lengthM,lens[i]);assert.equal(row.segments[0].pipeSystemId,plant.systemId+'-water');near(plant.water.coils[i].actualFlowM3S,Q/Math.sqrt(ks[i])/conductance);}
 }
 const takeoff=gh.pipeQuantity;
 assert.equal(takeoff.objects.length,zoneIds.length);
 assert.equal(takeoff.wholeNetworkQuantityComplete,false);assert.equal(takeoff.price,null);
 near(takeoff.knownLengthM,(zoneIds.length-1+factor)*floors*5);
 near(takeoff.knownWallVolumeM3,Math.PI*(.08**2-.072**2)/4*takeoff.knownLengthM);
 near(takeoff.knownExternalLateralAreaM2,Math.PI*.08*takeoff.knownLengthM);
 assert.ok(gh.pipeQuantityCSV.includes(digest));assert.ok(gh.pipeQuantityCSV.includes('wallVolumeM3'));
 assert.ok(takeoff.objects.every(v=>v.objectId!==unlinkedId));
 if(previous){const before=previous.h.pipeQuantity;near(takeoff.knownLengthM-before.knownLengthM,floors*5);assert.deepEqual(takeoff.objects.filter(v=>v.objectId!==zoneIds[0]+'-water-pipe'),before.objects.filter(v=>v.objectId!==zoneIds[0]+'-water-pipe'));}
 await check(raw,receipt,basis,cool,geo,gh);
 const {buildMappedHydronicPenetration:penetration,verifyMappedHydronicPenetration:verifyPenetration}=await import('../../dist/core/energy/mapped-hydronic-penetration.js');
 const review=await penetration(raw,receipt,basis,cool,geo,gh,[]);
 assert.equal(review.rows.length,takeoff.objects.length);
 assert.ok(review.rows.every(r=>r.issue==='missing-confirmed-crossing-inventory'));
 assert.ok(review.penetrationCSV.includes(digest));
 await verifyPenetration(raw,receipt,basis,cool,geo,gh,[],review);
 const forgedReview=structuredClone(review);forgedReview.rows[0].status='declared-crossings-clear';
 await assert.rejects(verifyPenetration(raw,receipt,basis,cool,geo,gh,[],forgedReview),/stale or altered/);

 await assert.rejects(check(raw,receipt,basis,cool,geo,h),/stale or altered/);
 const invalid=structuredClone(geo);invalid.conditions[0].plants[0].network.branches[0].pipeSegments[0].objectSHA256='0'.repeat(64);
 const ig=(await water(raw,receipt,basis,cool,invalid)).conditions[0];assert.equal(ig.plants[0].status,'blocked-water-input');assert.deepEqual(ig.plants.slice(1),gh.conditions[0].plants.slice(1));
 const dup=structuredClone(geo),bs=dup.conditions[0].plants[0].network.branches;bs[1].pipeSegments=structuredClone(bs[0].pipeSegments);
 assert.equal((await water(raw,receipt,basis,cool,dup)).conditions[0].plants[0].status,'blocked-water-input');
 const unlinked=structuredClone(geo),slot=unlinked.conditions[0].plants[0].network.branches[0].pipeSegments[0];
 slot.objectId=unlinkedId;slot.objectSHA256=await hashJSON(by.get(unlinkedId));
 const unlinkedResult=(await water(raw,receipt,basis,cool,unlinked)).conditions[0];assert.equal(unlinkedResult.plants[0].status,'blocked-water-input');assert.match(unlinkedResult.plants[0].reason,/unlinked/);assert.deepEqual(unlinkedResult.plants.slice(1),gh.conditions[0].plants.slice(1));
 if(plantIds.length>1){const wrong=structuredClone(geo);wrong.conditions[0].plants[0].network.branches[0].pipeSegments=structuredClone(wrong.conditions[0].plants[1].network.branches[0].pipeSegments);const result=(await water(raw,receipt,basis,cool,wrong)).conditions[0];assert.equal(result.plants[0].status,'blocked-water-input');assert.deepEqual(result.plants[1],gh.conditions[0].plants[1]);}
 if(previous){assert.notEqual(gh.association.projectSHA256,previous.h.association.projectSHA256);assert.deepEqual(gh.conditions[0].plants.slice(1),previous.h.conditions[0].plants.slice(1));await assert.rejects(check(raw,receipt,basis,cool,geo,previous.h),/stale or altered/);await assert.rejects(water(raw,receipt,basis,cool,previous.basis),/stale hydronic binding/);assert.equal(p.bim.elements.find(e=>e.id===zoneIds[0]+'-water-pipe').geometry.end[0],floors*5);}
 previous={h:gh,basis:geo};
 console.log(JSON.stringify({geometryReplay:{floors,factor,pipeCoefficient:C,plants:gh.conditions[0].plants.map(v=>({systemId:v.systemId,flowM3S:v.water.pumpResult.operatingPoint.totalFlowM3S,branchFlowM3S:v.water.coils.map(c=>c.actualFlowM3S),massResidualM3S:v.water.massResidualM3S}))}}));
 console.log(JSON.stringify({zonedHydronicReplay:{floors,rooms:p.spaces.length,plants:c.plants.map(v=>({systemId:v.systemId,demandLPS:v.water.completeRequiredFlowM3S*1000,actualLPS:v.water.pumpResult.operatingPoint.totalFlowM3S*1000,powerW:v.water.hydraulicPowerW,coils:v.water.coils.length})),gapStatus:g.plants[0].status,blockedStatus:blocked.plants[0].status}}));
 }
});
// END shared hydronics BIM replay

// BEGIN shared hydronics balancing regression
{
const {solveSharedCoilWaterNetwork:solve}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
const src='Independent synthetic steady design conditions';
const expect=(v,m)=>{if(!v)throw new Error(m);};
const near=(a,b)=>expect(Number.isFinite(a)&&Math.abs(a-b)<=1e-9*Math.max(1e-9,Math.abs(b)),a+' != '+b);
for(const n of [2,4])test('zoned shared hydronics balancing '+n+' coils',()=>{
 const fluid={densityKgM3:1000,cpJKgK:4180,temperatureRiseK:5,gravityMS2:9.81,source:src};
 const coils=Array.from({length:n},(_,i)=>({coilObjectId:'coil-'+i,coolingKW:i===n-1?18:12}));
 const branches=coils.map((c,i)=>({coilObjectId:c.coilObjectId,coefficient:i===n-1?4e6:1e6,source:src}));
 const pumps=Array.from({length:n/2},(_,i)=>({id:'pump-'+i,enabled:true,shutoffHeadM:12,pumpCoefficient:2e5,branchCoefficient:1e5,minimumFlowM3S:0,maximumFlowM3S:.007,curveSource:src,branchSource:src,stateSource:src}));
 const fixed={basis:'closed-fixed-open-parallel-quadratic',commonCoefficient:2e5,branches,pumps,source:src};
 const control={minimumSpeedRatio:.2,maximumSpeedRatio:1,valves:coils.map(c=>({coilObjectId:c.coilObjectId,maximumAddedCoefficient:2e7,source:src})),source:src};
 const network={...fixed,basis:'closed-balanced-parallel-quadratic-common-speed',control};
 const prior=solve(coils,fluid,fixed),r=solve(coils,fluid,network);
 const qs=coils.map(c=>c.coolingKW/20900),Q=qs.reduce((a,b)=>a+b,0),Hbranch=4e6*qs.at(-1)**2,H=Hbranch+2e5*Q**2,pq=Q/pumps.length,s=Math.sqrt((H+3e5*pq**2)/12),power=9810*Q*(H+1e5*pq**2);
 expect(r.status==='candidate-water-duty',r.status);near(r.control.speedRatio,s);near(r.branchHeaderHeadM,Hbranch);near(r.pumpResult.operatingPoint.headerHeadM,H);near(r.hydraulicPowerW,power);
 for(let i=0;i<n;i++){near(r.coils[i].actualFlowM3S,qs[i]);near(r.control.valves[i].addedCoefficient,Hbranch/qs[i]**2-branches[i].coefficient);expect(r.coils[i].flowSatisfied,'coil under/over flow');}
 expect(Math.abs(r.massResidualM3S)<1e-12,'mass balance');expect(r.hydraulicPowerW<prior.hydraulicPowerW,'power reduction');
 const noValve=structuredClone(network);noValve.control.valves[0].maximumAddedCoefficient=0;expect(solve(coils,fluid,noValve).status==='valve-range-limited','valve limit');
 const speed=structuredClone(network);speed.control.maximumSpeedRatio=.25;expect(solve(coils,fluid,speed).status==='speed-range-limited','speed limit');
 const missing=structuredClone(network);missing.control.valves.pop();expect(solve(coils,fluid,missing).status==='blocked-valve-inventory','inventory');
 const gap=structuredClone(coils);gap[0].coolingKW=null;expect(solve(gap,fluid,network).completeRequiredFlowM3S===null,'missing duty');
 const zero=structuredClone(coils);zero[0].coolingKW=0;expect(solve(zero,fluid,network).status==='blocked-zero-coil-target','zero target');
 const revised=structuredClone(coils);revised[0].coolingKW=13;const next=solve(revised,fluid,network);expect(next.status==='candidate-water-duty',next.status);near(next.coils[0].actualFlowM3S,13/20900);near(next.coils.at(-1).actualFlowM3S,qs.at(-1));expect(next.control.speedRatio!==s,'revision');
 console.log(JSON.stringify({balancing:{coils:n,pumps:pumps.length,fixedFlowLPS:prior.pumpResult.operatingPoint.totalFlowM3S*1000,balancedFlowLPS:r.pumpResult.operatingPoint.totalFlowM3S*1000,branchFlowLPS:r.coils.map(c=>c.actualFlowM3S*1000),speedRatio:r.control.speedRatio,headM:H,baselinePowerW:prior.hydraulicPowerW,balancedPowerW:r.hydraulicPowerW,massResidual:r.massResidualM3S,revisedSpeedRatio:next.control.speedRatio}}));
});
}
// END shared hydronics balancing regression

 // BEGIN shared hydronics electric regression
{
const {solveSharedCoilWaterNetwork:solve,accountSharedHydronicPumpPower:account}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
const src='Independent synthetic pump point evidence';
for(const n of [2,4])test('zoned shared hydronics electric '+n+' coils',()=>{
 const fluid={densityKgM3:1000,cpJKgK:4180,temperatureRiseK:5,gravityMS2:9.81,source:src};
 const coils=Array.from({length:n},(_,i)=>({coilObjectId:'coil-'+i,coolingKW:i===n-1?18:12}));
 const branches=coils.map((c,i)=>({coilObjectId:c.coilObjectId,coefficient:i===n-1?4e6:1e6,source:src}));
 const pumps=Array.from({length:n/2+1},(_,i)=>({id:'pump-'+i,enabled:i<n/2,shutoffHeadM:12,pumpCoefficient:2e5,branchCoefficient:1e5,minimumFlowM3S:0,maximumFlowM3S:.007,curveSource:src,branchSource:src,stateSource:src}));
 const fixed={basis:'closed-fixed-open-parallel-quadratic',commonCoefficient:2e5,branches,pumps,source:src};
 const control={minimumSpeedRatio:.2,maximumSpeedRatio:1,valves:coils.map(c=>({coilObjectId:c.coilObjectId,maximumAddedCoefficient:2e7,source:src})),source:src};
 const balanced={...fixed,basis:'closed-balanced-parallel-quadratic-common-speed',control};
 const modeled=pumps.map((curve,i)=>({curve,objectSHA256:String(i+1).repeat(64)}));
 const evidence=w=>w.pumpResult.operatingPoint.pumps.map((p,i)=>({pumpId:p.id,objectSHA256:modeled[i].objectSHA256,mode:p.enabled?'conducting':'disabled-standby',speedRatio:p.enabled?(w.control?.speedRatio??1):0,flowM3S:p.flowM3S,headM:p.pumpHeadM,wireToWaterEfficiency:p.enabled?.65:null,auxiliaryW:p.enabled?8:2,availableElectricW:2000,source:src}));
 const near=(a,b)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)),a+' != '+b);
 const original=solve(coils,fluid,fixed),w=solve(coils,fluid,balanced),e=evidence(w),a=account(w,fluid,modeled,e);
 assert.equal(w.status,'candidate-water-duty');assert.equal(a.status,'candidate-electric-duty');
 const qs=coils.map(c=>c.coolingKW/20900),Q=qs.reduce((a,b)=>a+b,0),H=4e6*qs.at(-1)**2+2e5*Q**2,pq=Q/(n/2),hyd=9810*Q*(H+1e5*pq**2);
 near(a.completeElectricW,hyd/.65+8*(n/2)+2);near(a.balanceResidualW,0);near(a.pumps.at(-1).electricW,2);
 const prior=account(original,fluid,modeled,evidence(original));near(prior.completeElectricW,original.hydraulicPowerW/.65+8*(n/2)+2);
 const stale=structuredClone(e);stale[0].speedRatio=1;const gap=account(w,fluid,modeled,stale);assert.equal(gap.completeElectricW,null);assert.equal(gap.status,'blocked-electric-input');near(gap.knownElectricW,a.completeElectricW-a.pumps[0].electricW);
 const missing=account(w,fluid,modeled,e.slice(0,-1));assert.equal(missing.completeElectricW,null);near(missing.knownElectricW,a.completeElectricW-2);
 const cap=structuredClone(e);cap[0].availableElectricW=1;assert.equal(account(w,fluid,modeled,cap).status,'requires-correction');
 const wrong=structuredClone(e);wrong[0].objectSHA256='0'.repeat(64);assert.equal(account(w,fluid,modeled,wrong).completeElectricW,null);
 assert.throws(()=>account(w,fluid,modeled,[...e,e[0]]),/duplicate/);
 const changed=structuredClone(coils);changed[0].coolingKW=13;const next=solve(changed,fluid,balanced);assert.equal(account(next,fluid,modeled,e).completeElectricW,null);
 console.log(JSON.stringify({sharedHydronicElectric:{coils:n,activePumps:n/2,disabledPumps:1,speedRatio:w.control.speedRatio,hydraulicW:w.hydraulicPowerW,electricW:a.completeElectricW,fixedElectricW:prior.completeElectricW,partialW:gap.knownElectricW,balanceW:a.balanceResidualW}}));
});
}
// END shared hydronics electric regression

{
const {prepareSharedPlantHourlyAccounting:prepare,solveSharedCoilWaterNetwork:solve,accountSharedHydronicPumpPower:account,calculateSharedPlantHourlyLedger:runLedger}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
const {evaluateCoolingPerformancePoint:point}=await import('../../dist/core/energy/cooling-performance.js');
for(const count of [1,2])test('zoned shared plant hourly '+count+' plants',()=>{
 const src='Independent synthetic plant hourly conditions',fluid={densityKgM3:1000,cpJKgK:4180,temperatureRiseK:5,gravityMS2:9.81,source:src};
 const inventory=[],plantRows=[],powerRows=[],expected=[];
 for(let j=0;j<count;j++){
  const systemId='plant-'+j,pumpId='pump-'+j,demand=24+12*j;
  const equipment={id:systemId,source:src,powerBoundary:'unit-running-electric-input',partLoadFractions:[.1,1],temperatureRows:[{ambientC:20,availableCoolingKW:60,cop:[4,4]},{ambientC:40,availableCoolingKW:60,cop:[4,4]}]};
  const performance=point({equipment,demandKW:demand,ambientC:30});
  const coils=[0,1].map(i=>({coilObjectId:'coil-'+j+'-'+i,coolingKW:demand/2}));
  const curve={id:pumpId,enabled:true,shutoffHeadM:12,pumpCoefficient:2e5,branchCoefficient:1e5,minimumFlowM3S:0,maximumFlowM3S:.007,curveSource:src,branchSource:src,stateSource:src};
  const branches=coils.map(c=>({coilObjectId:c.coilObjectId,coefficient:1e6,source:src}));
  const network={basis:'closed-balanced-parallel-quadratic-common-speed',commonCoefficient:2e5,branches,pumps:[curve],source:src,control:{minimumSpeedRatio:.2,maximumSpeedRatio:1,valves:coils.map(c=>({coilObjectId:c.coilObjectId,maximumAddedCoefficient:2e7,source:src})),source:src}};
  const w=solve(coils,fluid,network),p=w.pumpResult.operatingPoint.pumps[0],digest=String(j+1).repeat(64);
  assert.equal(w.status,'candidate-water-duty');
  const power=account(w,fluid,[{curve,objectSHA256:digest}],[{pumpId,objectSHA256:digest,mode:'conducting',speedRatio:w.control.speedRatio,flowM3S:p.flowM3S,headM:p.pumpHeadM,wireToWaterEfficiency:.65,auxiliaryW:8,availableElectricW:2000,source:src}]);
  assert.equal(power.status,'candidate-electric-duty');
  plantRows.push({systemId,performance,totalElectricKW:performance.electricInputKW+.2,status:'candidate-coincident-duty'});
  powerRows.push({systemId,power,status:power.status});
  inventory.push({systemId,pumpIds:[pumpId]});
  const Q=demand/20900,head=1e6*(Q/2)**2+2e5*Q**2;
  expected.push({cool:demand/4+.2,pump:(9810*Q*(head+1e5*Q**2)/.65+8)/1000,demand});
 }
 const sum=k=>expected.reduce((n,r)=>n+r[k],0),c={conditions:[{conditionId:'duty',plants:plantRows,completeElectricKW:sum('cool'),completeService:true}]},e={conditions:[{conditionId:'duty',plants:powerRows,completeElectricW:sum('pump')*1000,completeService:true}]};
 const instant=i=>new Date(Date.UTC(2026,0,1,i)).toISOString();
 const accounting={format:'tensorarchitect-operational-energy',schemaVersion:1,id:'synthetic',name:src,basis:{source:src},boundary:{floorAreaM2:100*count,areaSource:src,weatherKey:'test',weatherSource:src,useProfileKey:'test',useProfileSource:src,thermalServiceKey:'test',thermalServiceSource:src},period:{start:instant(0),end:instant(4)},systems:{heating:{carrier:'none',source:src},cooling:{carrier:'electricity',source:src},photovoltaic:{maximumExportKW:0,source:src}},steps:Array.from({length:4},(_,i)=>({id:'hour-'+i,start:instant(i),end:instant(i+1),source:src,heatingDemandKW:0,coolingDemandKW:null,heatingPerformanceRatio:null,coolingPerformanceRatio:null,performanceSource:src,electricLoadsKW:{fans:.5,pumps:null,lighting:0,equipment:0,other:0},pvGenerationKW:0,gridCarbonKgCO2ePerKWh:.5,districtHeatCarbonKgCO2ePerKWh:0,carbonFactorSource:src}))};
 const bindings=accounting.steps.map(s=>({stepId:s.id,conditionId:'duty',source:src})),near=(a,b)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),a+' != '+b);
 const full=prepare(c,e,accounting,bindings,inventory);
 assert.equal(full.ledgerReady,true);near(full.knownCoolingKWh,4*sum('cool'));near(full.knownPumpKWh,4*sum('pump'));near(full.completePlantKWh,4*(sum('cool')+sum('pump')));
 near(full.preparedAccounting.steps[0].coolingDemandKW/full.preparedAccounting.steps[0].coolingPerformanceRatio,sum('cool'));near(full.preparedAccounting.steps[0].electricLoadsKW.pumps,sum('pump'));

 const ledger=runLedger(full),totals=ledger.results.totals;
 near(totals.coolingElectricityKWh,4*sum('cool'));near(totals.pumpsElectricityKWh,4*sum('pump'));
 near(totals.fansElectricityKWh,2);near(totals.electricDemandKWh,4*(sum('cool')+sum('pump')+.5));near(totals.operationalKgCO2e,totals.electricDemandKWh*.5);
 assert.equal(ledger.coverage.periodStatus,'partial-period');assert.equal(ledger.results.eui.annualKWhM2,null);
 const pv=structuredClone(accounting),duty=sum('cool')+sum('pump')+.5;
 pv.systems.photovoltaic.maximumExportKW=1;
 const generation=[0,duty/2,duty+2,duty+5],factors=[.4,.6,.8,1];
 pv.steps.forEach((s,i)=>{s.pvGenerationKW=generation[i];s.gridCarbonKgCO2ePerKWh=factors[i];});
 const pvPrepared=prepare(c,e,pv,bindings,inventory),pvLedger=runLedger(pvPrepared),pt=pvLedger.results.totals;
 near(pt.gridImportKWh,1.5*duty);near(pt.pvSelfUseKWh,2.5*duty);near(pt.pvExportKWh,2);near(pt.pvCurtailedKWh,5);near(pt.operationalKgCO2e,duty*.4+duty/2*.6);
 near(pvLedger.results.balances.electricityResidualKWh,0);near(pvLedger.results.balances.photovoltaicResidualKWh,0);
 const changed=structuredClone(pvPrepared);changed.preparedAccounting.steps[0].electricLoadsKW.pumps+=1;assert.throws(()=>runLedger(changed),/reconciliation/);
 const shifted=structuredClone(pvPrepared);shifted.hourly[0].hourUTC=instant(1);assert.throws(()=>runLedger(shifted),/interval mismatch/);
 console.log(JSON.stringify({sharedPlantLedger:{plants:count,hours:4,coolingKWh:pt.coolingElectricityKWh,pumpKWh:pt.pumpsElectricityKWh,fanKWh:pt.fansElectricityKWh,electricDemandKWh:pt.electricDemandKWh,gridImportKWh:pt.gridImportKWh,pvSelfUseKWh:pt.pvSelfUseKWh,pvExportKWh:pt.pvExportKWh,pvCurtailedKWh:pt.pvCurtailedKWh,carbonKgCO2e:pt.operationalKgCO2e,electricResidualKWh:pvLedger.results.balances.electricityResidualKWh,pvResidualKWh:pvLedger.results.balances.photovoltaicResidualKWh}}));
 const gap=prepare(c,e,accounting,bindings.slice(0,3),inventory);assert.equal(gap.ledgerReady,false);assert.equal(runLedger(gap),null);assert.equal(gap.completePlantKWh,null);near(gap.knownPlantKWh,3*(sum('cool')+sum('pump')));
 const missing=structuredClone(e);missing.conditions[0].plants[0].power.pumps=[];missing.conditions[0].plants[0].power.completeElectricW=null;missing.conditions[0].plants[0].power.knownElectricW=null;missing.conditions[0].completeElectricW=null;const partial=prepare(c,missing,accounting,bindings,inventory);assert.equal(partial.ledgerReady,false);near(partial.knownCoolingKWh,full.knownCoolingKWh);
 const unserved=structuredClone(c);unserved.conditions[0].completeService=false;const bad=prepare(unserved,e,accounting,bindings,inventory);assert.equal(bad.completePowerPeriod,true);assert.equal(bad.ledgerReady,false);
 const prefill=structuredClone(accounting);prefill.steps[0].electricLoadsKW.pumps=0;assert.throws(()=>prepare(c,e,prefill,bindings,inventory),/placeholder/);
 assert.throws(()=>prepare(c,e,accounting,[...bindings,bindings[0]],inventory),/duplicate/);
 const shortened=structuredClone(accounting);shortened.steps.pop();const timeGap=prepare(c,e,shortened,bindings.slice(0,3),inventory);assert.equal(timeGap.missingHours.length,1);assert.equal(timeGap.ledgerReady,false);
 console.log(JSON.stringify({sharedPlantHourly:{plants:count,hours:4,coolingKWh:full.knownCoolingKWh,pumpKWh:full.knownPumpKWh,plantKWh:full.completePlantKWh,missingHourKnownKWh:gap.knownPlantKWh}}));
});
}


for(const [label,L,D,w] of [['residential synthetic',12,.05,.003],['office synthetic',36,.08,.004]])test('BIM circular pipe loss '+label,async()=>{
 const {circularPipeHeadCoefficient:calc}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
 const g={kind:'segment',section:'circle',start:[0,0,0],end:[0,L,0],diameter:D+2*w,wallThickness:w};
 const f=.024,k=2,gravity=9.81,near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(b)),a+' != '+b);
 const a=calc(g,f,k,gravity),v=1.2,Q=v*Math.PI*D**2/4;
 near(a.coefficient*Q**2,(f*L/D+k)*v*v/(2*gravity));near(a.lengthM,L);near(a.insideDiameterM,D);
 const changed={...g,end:[0,2*L,0]},b=calc(changed,f,k,gravity);
 near((b.coefficient-a.coefficient)*Q**2,f*L/D*v*v/(2*gravity));
 assert.throws(()=>calc({...g,wallThickness:0},f,k,gravity));
 assert.throws(()=>calc({...g,end:g.start},f,k,gravity));
 assert.throws(()=>calc(g,null,k,gravity));
 console.log(JSON.stringify({bimCircularPipe:{label,lengthM:L,diameterM:D,coefficient:a.coefficient,revisedCoefficient:b.coefficient,headM:a.coefficient*Q**2}}));
});

for(const [label,L,d,w] of [['residential scale',12,.056,.003],['office scale',36,.088,.004]])test('mapped pipe quantity '+label,async()=>{
 const {circularPipeHeadCoefficient:calc,summarizeMappedPipeQuantities:sum}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
 const g={kind:'segment',section:'circle',start:[0,0,0],end:[0,0,L],diameter:d,wallThickness:w},q=calc(g,.024,2,9.81),D=d-2*w;
 const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10*Math.max(1,Math.abs(b)),a+' != '+b);
 near(q.wallVolumeM3,Math.PI*(d*d-D*D)*L/4);near(q.externalLateralAreaM2,Math.PI*d*L);
 const segment={objectId:'pipe-A',objectSHA256:'a'.repeat(64),pipeSystemId:'water-A',...q};
 const plant={systemId:'plant-A',status:'candidate-water-duty',water:{coils:[{}]},geometryEvidence:[{coilObjectId:'coil-A',segments:[segment]}]};
 const conditions=[{conditionId:'winter',plants:[plant]},{conditionId:'summer',plants:[plant]}];
 const r=sum(conditions);assert.equal(r.objects.length,1);near(r.knownLengthM,L);assert.deepEqual(r.objects[0].conditionIds,['summer','winter']);assert.equal(r.wholeNetworkQuantityComplete,false);
 const revised=calc({...g,end:[0,0,2*L]},.024,2,9.81);near(revised.wallVolumeM3,2*q.wallVolumeM3);
 const blocked=sum([{conditionId:'winter',plants:[{systemId:'plant-A',status:'blocked-water-input',water:{coils:[{}]}}]}]);assert.equal(blocked.knownLengthM,null);assert.equal(blocked.coverage[0].mappedCoils,0);
 const foreign={...plant,systemId:'plant-B'};const conflict=sum([...conditions,{conditionId:'other',plants:[foreign]}]);assert.deepEqual(conflict.conflictingObjectIds,['pipe-A']);assert.equal(conflict.knownLengthM,null);
});

for(const [label,d,hole,ins,allow] of [['residential',.08,.18,.02,.01],['office',.12,.24,.025,.015]])test('mapped hydronic penetration '+label,async()=>{
 const {assessMappedHydronicPenetration:assess,mappedHydronicContextSHA256:context}=await import('../../dist/core/energy/mapped-hydronic-penetration.js');
 const {circularPipeHeadCoefficient:calc,summarizeMappedPipeQuantities:sum}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
 const src='Public independent synthetic vertical pipe crossing; explicit geometric allowances only';
 const rect=(x,y,w)=>[[x-w/2,y-w/2],[x+w/2,y-w/2],[x+w/2,y+w/2],[x-w/2,y+w/2]];
 const pipe=(i)=>({id:'pipe-'+i,category:'pipe',phase:'new',levelId:'L',systemId:'water',geometry:{kind:'segment',section:'circle',start:[2+i*3,2,-1],end:[2+i*3,2,1],diameter:d,wallThickness:.004}});
 const slab=(i)=>({id:'slab-'+i,category:'slab',phase:'new',levelId:'L',geometry:{kind:'extrusion',profile:rect(2+i*3,2,2),holes:[rect(2+i*3,2,hole)],z:0,height:.2}});
 const p={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'synthetic-'+label,revision:1,buildings:[{id:'B',x:10,y:20}],levels:[{id:'L',buildingId:'B',elevation:3}],bim:{systems:[{id:'water',discipline:'plumbing'}],elements:[pipe(0),pipe(1),slab(0),slab(1)],assignments:[]}};
 const hyd=async project=>{const segments=await Promise.all(project.bim.elements.filter(e=>e.category==='pipe').map(async e=>({objectId:e.id,objectSHA256:await hashJSON(e),pipeSystemId:'water',...calc(e.geometry,.02,0,9.81)})));return {association:{projectSHA256:await hashJSON(project),sourceRevision:project.revision},pipeQuantity:sum([{conditionId:'design',plants:[{systemId:'plant',status:'candidate-water-duty',water:{coils:[{},{}]},geometryEvidence:segments.map((s,i)=>({coilObjectId:'coil-'+i,segments:[s]}))}]}])};};
 const inv=async(project,i)=>({pipeId:'pipe-'+i,pipeContextSHA256:await context(project,'pipe-'+i,'pipe'),confirmed:true,source:src,crossings:[{slabId:'slab-'+i,slabContextSHA256:await context(project,'slab-'+i,'slab'),geometrySource:src,insulationM:ins,insulationSource:src,radialAllowanceM:allow,allowanceSource:src}]});
 const h=await hyd(p),inventory=await Promise.all([0,1].map(i=>inv(p,i))),prior=await assess(p,h,inventory),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+' != '+b);
 assert.equal(prior.coverage.calculatedCrossings,2);assert.equal(prior.rows[0].status,'declared-crossings-clear');
 near(prior.rows[0].crossings[0].candidateOpening.widthM,d+2*(ins+allow));near(prior.rows[0].crossings[0].bestInstallationMarginM,(hole-d-2*(ins+allow))/2);
 const next=structuredClone(p);next.revision++;next.bim.elements[0].geometry.diameter=d+.06;
 const h2=await hyd(next),stale=await assess(next,h2,inventory);assert.equal(stale.rows[0].issue,'stale-pipe-context');assert.deepEqual(stale.rows[1],prior.rows[1]);
 const revised=await assess(next,h2,[await inv(next,0),inventory[1]]);assert.equal(revised.rows[0].status,'requires-correction');near(revised.rows[0].crossings[0].candidateOpening.widthM,d+.06+2*(ins+allow));near(revised.rows[0].crossings[0].bestInstallationMarginM,(hole-d-.06-2*(ins+allow))/2);assert.deepEqual(revised.rows[1],prior.rows[1]);assert.equal(p.bim.elements[0].geometry.diameter,d);
 const missing=await assess(next,h2,[inventory[1]]);assert.equal(missing.rows[0].issue,'missing-confirmed-crossing-inventory');assert.deepEqual(missing.rows[1],prior.rows[1]);
 const badSlab=await inv(next,0);badSlab.crossings[0].slabContextSHA256='0'.repeat(64);assert.equal((await assess(next,h2,[badSlab,inventory[1]])).rows[0].status,'incomplete');
 await assert.rejects(assess(next,h,inventory),/mixed hydronic project/);await assert.rejects(assess(p,h,[...inventory,inventory[0]]),/duplicate/);assert.equal(revised.readyForConstruction,false);
 console.log(JSON.stringify({mappedHydronicPenetration:{label,beforeWidthM:prior.rows[0].crossings[0].candidateOpening.widthM,beforeMarginM:prior.rows[0].crossings[0].bestInstallationMarginM,afterWidthM:revised.rows[0].crossings[0].candidateOpening.widthM,afterMarginM:revised.rows[0].crossings[0].bestInstallationMarginM,independentUnchanged:true}}));
});

for(const [label,d,h,ins,allow,oblique] of [['residential',.08,.09,.02,.01,false],['office',.12,.12,.025,.015,true]])test('mapped hydronic corridor clearance geometry '+label,async()=>{
 const {evaluateMappedPipeCorridor:calc}=await import('../../dist/core/energy/mapped-hydronic-clearance.js');
 const g={kind:'segment',section:'circle',start:[0,0,0],end:[3,oblique?4:0,0],diameter:d,wallThickness:.004},origin=[10,20,3],box={minM:[9,19,3-h],maxM:[14,25,3+h]},r=d/2+ins+allow;
 const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+' != '+b);
 const a=calc(g,origin,box,ins,allow),b=calc({...g,diameter:d+.06},origin,box,ins,allow);
 assert.equal(a.status,'fits-declared-corridor');assert.equal(b.status,'requires-correction');near(a.minimumMarginM,h-r);near(b.minimumMarginM,h-r-.03);
 near(a.lengthM,oblique?5:3);near(a.requiredEnvelope.minM[0],10-(oblique?.8:0)*r);near(a.requiredEnvelope.minM[1],20-(oblique?.6:1)*r);
 const boundary=calc(g,origin,{minM:[9,19,3-r],maxM:[14,25,3+r]},ins,allow);assert.equal(boundary.status,'boundary-review');
 assert.throws(()=>calc({...g,end:g.start},origin,box,ins,allow));assert.throws(()=>calc(g,origin,box,null,allow));assert.throws(()=>calc({...g,wallThickness:d/2},origin,box,ins,allow));assert.equal(g.diameter,d);
 console.log(JSON.stringify({mappedHydronicClearance:{label,beforeMarginM:a.minimumMarginM,afterMarginM:b.minimumMarginM,lengthM:a.lengthM}}));
});

test('mapped hydronic corridor clearance revision isolation',async()=>{
 const {assessMappedHydronicClearance:assess}=await import('../../dist/core/energy/mapped-hydronic-clearance.js');
 const {mappedHydronicContextSHA256:context}=await import('../../dist/core/energy/mapped-hydronic-penetration.js');
 const {circularPipeHeadCoefficient:loss,summarizeMappedPipeQuantities:sum}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
 const src='Independent public synthetic explicit corridor',pipe=i=>({id:'pipe-'+i,category:'pipe',phase:'new',levelId:'L',systemId:'water',geometry:{kind:'segment',section:'circle',start:[0,i*6,0],end:[3,i*6,0],diameter:.08,wallThickness:.004}});
 const p={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'synthetic-corridor',revision:1,buildings:[{id:'B',x:10,y:20}],levels:[{id:'L',buildingId:'B',elevation:3}],bim:{systems:[{id:'water',discipline:'plumbing'}],elements:[pipe(0),pipe(1)],assignments:[]}};
 const hyd=async project=>{const segments=await Promise.all(project.bim.elements.map(async e=>({objectId:e.id,objectSHA256:await hashJSON(e),pipeSystemId:'water',...loss(e.geometry,.02,0,9.81)})));return {association:{projectSHA256:await hashJSON(project),sourceRevision:project.revision},pipeQuantity:sum([{conditionId:'design',plants:[{systemId:'plant',status:'candidate-water-duty',water:{coils:[{},{}]},geometryEvidence:segments.map((s,i)=>({coilObjectId:'coil-'+i,segments:[s]}))}]}])};};
 const inv=async(project,i)=>({pipeId:'pipe-'+i,pipeContextSHA256:await context(project,'pipe-'+i,'pipe'),confirmed:true,corridor:{minM:[9,19+i*6,2.91],maxM:[14,25+i*6,3.09]},corridorSource:src,insulationM:.02,insulationSource:src,radialAllowanceM:.01,allowanceSource:src});
 const h=await hyd(p),inventory=await Promise.all([0,1].map(i=>inv(p,i))),prior=await assess(p,h,inventory);
 assert.equal(prior.coverage.calculatedPipes,2);assert.equal(prior.rows[0].status,'fits-declared-corridor');
 const next=structuredClone(p);next.revision++;next.bim.elements[0].geometry.diameter=.14;
 const h2=await hyd(next),stale=await assess(next,h2,inventory);assert.equal(stale.rows[0].issue,'stale-pipe-context');assert.deepEqual(stale.rows[1],prior.rows[1]);
 const revised=await assess(next,h2,[await inv(next,0),inventory[1]]);assert.equal(revised.rows[0].status,'requires-correction');assert.deepEqual(revised.rows[1],prior.rows[1]);assert.equal(p.bim.elements[0].geometry.diameter,.08);
 const missing=await assess(next,h2,[inventory[1]]);assert.equal(missing.rows[0].issue,'missing-confirmed-corridor');assert.deepEqual(missing.rows[1],prior.rows[1]);
 const bad=await inv(next,0);bad.corridorSource='';assert.equal((await assess(next,h2,[bad,inventory[1]])).rows[0].status,'blocked');
 await assert.rejects(assess(next,h,inventory),/mixed hydronic project/);await assert.rejects(assess(p,h,[...inventory,inventory[0]]),/duplicate/);
 assert.equal(revised.readyForConstruction,false);assert.equal(revised.coverage.wholeNetworkClearanceComplete,false);
});

for(const [label,d,L,z] of [['residential-scale',.08,3,3],['office-scale',.12,5,4]])test('mapped hydronic project context '+label,async()=>{
 const {mappedHydronicContextSHA256:context,assessMappedHydronicPenetration:penetration}=await import('../../dist/core/energy/mapped-hydronic-penetration.js');
 const {assessMappedHydronicClearance:clearance}=await import('../../dist/core/energy/mapped-hydronic-clearance.js');
 const {circularPipeHeadCoefficient:loss,summarizeMappedPipeQuantities:sum}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
 const src='Independent public synthetic confirmed inventory';
 const pipe=i=>({id:'pipe-'+i,category:'pipe',phase:'new',levelId:'L',systemId:'water',geometry:{kind:'segment',section:'circle',start:[0,i*6,0],end:[L,i*6,0],diameter:d,wallThickness:.004}});
 const p={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'synthetic-'+label,revision:1,buildings:[{id:'B',x:10,y:20}],levels:[{id:'L',buildingId:'B',elevation:z}],bim:{systems:[{id:'water',discipline:'plumbing'}],elements:[pipe(0),pipe(1),{id:'slab',category:'slab',phase:'new',levelId:'L',geometry:{kind:'extrusion',profile:[[0,0],[1,0],[1,1],[0,1]],z:0,height:.2}}],assignments:[]}};
 const targets=[['pipe-0','pipe'],['pipe-1','pipe'],['slab','slab']],dig=x=>Promise.all(targets.map(([i,c])=>context(x,i,c)));
 const legacy=async x=>Promise.all(targets.map(([i])=>hashJSON({object:x.bim.elements.find(e=>e.id===i),level:x.levels[0],building:x.buildings[0],assignment:null})));
 const current=await dig(p),foreign=structuredClone(p);foreign.id+='-copy';foreign.revision++;
 assert.deepEqual(await legacy(p),await legacy(foreign));
 assert.ok((await dig(foreign)).every((v,i)=>v!==current[i]));
 assert.ok((await legacy(p)).every((v,i)=>v!==current[i]));
 const revision=structuredClone(p);revision.revision++;assert.deepEqual(await dig(revision),current);
 const changed=structuredClone(revision);changed.bim.elements[0].geometry.diameter+=.06;
 const updated=await dig(changed);assert.notEqual(updated[0],current[0]);assert.deepEqual(updated.slice(1),current.slice(1));
 const hyd=async project=>{const segments=await Promise.all(project.bim.elements.filter(e=>e.category==='pipe').map(async e=>({objectId:e.id,objectSHA256:await hashJSON(e),pipeSystemId:'water',...loss(e.geometry,.02,0,9.81)})));return {association:{projectSHA256:await hashJSON(project),sourceRevision:project.revision},pipeQuantity:sum([{conditionId:'design',plants:[{systemId:'plant',status:'candidate-water-duty',water:{coils:[{},{}]},geometryEvidence:segments.map((s,i)=>({coilObjectId:'coil-'+i,segments:[s]}))}]}])};};
 const invC=await Promise.all([0,1].map(async i=>({pipeId:'pipe-'+i,pipeContextSHA256:current[i],confirmed:true,corridor:{minM:[9,19+i*6,z-1],maxM:[11+L,21+i*6,z+1]},corridorSource:src,insulationM:.02,insulationSource:src,radialAllowanceM:.01,allowanceSource:src})));
 const invP=[0,1].map(i=>({pipeId:'pipe-'+i,pipeContextSHA256:current[i],confirmed:true,source:src,crossings:[]}));
 const beforeC=await clearance(p,await hyd(p),invC),beforeP=await penetration(p,await hyd(p),invP);
 assert.equal(beforeC.coverage.calculatedPipes,2);assert.ok(beforeP.rows.every(v=>v.status==='no-declared-crossing'));
 for(const [assess,inv,before] of [[clearance,invC,beforeC],[penetration,invP,beforeP]]){
  const foreignResult=await assess(foreign,await hyd(foreign),inv);assert.ok(foreignResult.rows.every(v=>v.issue==='stale-pipe-context'));
  const same=await assess(revision,await hyd(revision),inv);assert.deepEqual(same.rows,before.rows);
  const after=await assess(changed,await hyd(changed),inv);assert.equal(after.rows[0].issue,'stale-pipe-context');assert.deepEqual(after.rows[1],before.rows[1]);
  const old=structuredClone(inv),legacyHashes=await legacy(p);old.forEach((v,i)=>v.pipeContextSHA256=legacyHashes[i]);
  assert.ok((await assess(p,await hyd(p),old)).rows.every(v=>v.issue==='stale-pipe-context'));
 }
 assert.equal(p.bim.elements[0].geometry.diameter,d);
 console.log(JSON.stringify({mappedHydronicProjectContext:{label,foreignRejected:3,unchangedRevision:3,unrelatedUnchanged:2,legacyRejected:true}}));
});
