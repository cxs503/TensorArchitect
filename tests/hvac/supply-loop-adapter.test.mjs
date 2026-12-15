import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {draftFanDuctLossEvidence} from '../../dist/core/project-tasks/fan-tree-production.js';
const S='Public synthetic design condition; not manufacturer or statutory data';
const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
const independent=(t,rh)=>{const p=supply.pressurePa,pv=rh*610.94*Math.exp(17.625*t/(243.04+t)),w=.621945*pv/(p-pv);return {w,v:287.055*(t+273.15)/(p-pv)};};
const air=independent(14,.65);
async function fixture(count=2,shared=false){
 const p=createBuildingProject({floorCount:2});p.schemaVersion=2;p.bim=emptyBimData();
 const level=p.levels[0],b=p.buildings[0],spaces=p.spaces.filter(s=>s.levelId===level.id&&s.kind==='office').slice(0,count);
 assert.equal(spaces.length,count);
 p.bim.systems=[{id:'SYS-AIR',name:'Synthetic supply',discipline:'mechanical',description:S}];
 const add=(id,category,geometry)=>p.bim.elements.push({id,name:id,category,levelId:level.id,typeId:null,materialId:null,systemId:'SYS-AIR',phase:'new',locked:false,description:S,classification:null,properties:[],geometry});
 const box=(x,y)=>({kind:'box',x,y,z:2,width:.4,depth:.4,height:.4,rotation:0});
 const segment=(id,start,end)=>add(id,'duct',{kind:'segment',start,end,section:'rectangle',width:.6,height:.4,wallThickness:.01});
 add('fan','equipment',box(.5,.5));const start=[.9,.7,2.2],junction=[1.5,.7,2.2];segment('trunk',start,junction);
 const world=q=>[q[0]+b.x,q[1]+b.y,q[2]+level.elevation];
 const ducts=[{id:'trunk',parentId:'fan',direction:'start-to-end',lossK:5,minFlowM3S:0,maxFlowM3S:10,source:S}],terminals=[],rooms=[];
 if(shared){segment('partial',junction,[2.5,.7,2.2]);ducts.push({...ducts[0],id:'partial',parentId:'trunk',lossK:8});}
 for(let i=0;i<count;i++){const s=spaces[i],x=s.x+s.width/2-.2,y=s.y+s.depth/2-.2,port=[x,y+.2,2.2];add('t'+i,'equipment',box(x,y));segment('d'+i,shared&&i<2?[2.5,.7,2.2]:junction,port);ducts.push({id:'d'+i,parentId:shared&&i<2?'partial':'trunk',direction:'start-to-end',lossK:i?2.5:10,minFlowM3S:0,maxFlowM3S:10,source:S});terminals.push({id:'t'+i,ductId:'d'+i,portM:world(port),portSource:S,lossK:i?7.5:30,minFlowM3S:0,maxFlowM3S:10,requiredFlowM3S:.1,source:S,limitSource:S});rooms.push({spaceId:s.id,terminalId:'t'+i,temperatureC:26,relativeHumidity:.55,sensibleW:1000+500*i,moistureKgS:.0003+.0002*i,minimumSupplyM3S:.08,stateSource:S,loadSource:S,minimumSupplySource:S,mappingSource:S});}
 const project=normalizeBuildingProject(p);
 const value={conditionId:'summer-01',conditionSource:S,supply:structuredClone(supply),rooms,fanInput:{project,expectedProjectSHA256:await hashJSON(project),systemId:'SYS-AIR',geometrySource:S,topologySource:S,fan:{objectId:'fan',portM:world(start),portSource:S,basis:'fixed-speed-common-total-pressure',densityKgM3:(1+air.w)/air.v,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:0},{flowM3S:6,totalPressurePa:0,totalEfficiency:.6}]},ducts,terminals}};
 const drafts=await draftFanDuctLossEvidence(value.fanInput);for(const d of ducts)d.lossEvidence={kind:'geometry-dependent',basisSHA256:drafts.find(x=>x.id===d.id).basisSHA256,reviewRecord:'Synthetic explicit evidence review; not project approval'};return value;
}
import test from 'node:test';
import {buildSupplyLoopAdapter as solve} from '../../dist/core/hvac/supply-loop-adapter.js';
import {writeFileSync,mkdirSync} from 'node:fs';
async function input(i=0,count=2,shared=false){
 const roomServiceInput=await fixture(count,shared),f=roomServiceInput.fanInput,p=structuredClone(f.project),template=p.bim.elements.find(e=>e.id==='fan');
 for(const id of ['rt','ra','rb',...(count===3?['rc']:[]),'coil','recirc','outside','exhaust'])p.bim.elements.push({...structuredClone(template),id,name:id,systemId:null});
 f.project=normalizeBuildingProject(p);f.expectedProjectSHA256=await hashJSON(f.project);
 f.fan.curve=[{flowM3S:0,totalPressurePa:30+i*2,totalEfficiency:.5},{flowM3S:5,totalPressurePa:0,totalEfficiency:.5}];
 const by=new Map(f.project.bim.elements.map(e=>[e.id,e]));
 const c=async(objectId,massK,v)=>({objectId,objectSHA256:await hashJSON(by.get(objectId)),lossK:massK/v**2,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:10,source:S});
 const vr=.87,vo=.90;
 return {roomServiceInput,loopInput:{expectedProjectSHA256:f.expectedProjectSHA256,topologySource:S,commonReturn:[await c('rt',3,vr)],internal:[await c('coil',4,.85)],recirculation:[await c('recirc',16,vr)],outdoor:[await c('outside',15,vo)],exhaust:[await c('exhaust',21,vr)],rooms:await Promise.all(roomServiceInput.rooms.map(async(r,j)=>({spaceId:r.spaceId,return:[await c(['ra','rb','rc'][j],j?9:4,vr)],minimumSupplyM3S:.1,maximumSupplyM3S:10,minimumOutdoorDryAirKgS:0,source:S})))}};
}
test('source transfer and independent coupled serial/parallel operating point',async()=>{let max=0;const near=(a,b)=>{max=Math.max(max,Math.abs(a-b)/Math.max(1,Math.abs(b)));assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)));};for(let i=0;i<12;i++){const x=await input(i),y=await solve(x),r=y.results,v=air.v,P=30+i*2,kA=40*v*v+4,kB=10*v*v+9,kRoom=1/(1/Math.sqrt(kA)+1/Math.sqrt(kB))**2,K=5*v*v+3+4+kRoom+5.76,slope=P*v/5,m=2*P/(slope+Math.sqrt(slope*slope+4*K*P));near(r.totalDryAirKgS,m);near(r.outdoorFraction,.4);near(r.roomRows[0].dryAirKgS,m*Math.sqrt(kRoom/kA));near(r.roomRows[1].dryAirKgS,m*Math.sqrt(kRoom/kB));near(r.fan.operatingPoint.fanTotalPressurePa,K*m*m);near(r.maxPressureResidualPa,0);assert.equal(r.supplyAdapter.coefficientReceipt.length,5);assert.equal(r.association.inputSHA256,await hashJSON(x));assert.deepEqual(r.supplyAdapter.commonSupplyIds,['trunk']);for(const c of r.supplyAdapter.coefficientReceipt){const z=[...x.roomServiceInput.fanInput.ducts,...x.roomServiceInput.fanInput.terminals].find(a=>a.id===c.objectId);near(c.lossK,z.lossK);assert.equal(c.conditionSHA256,await hashJSON(z));}assert.equal(y.readyForConstruction,false);if(i===0){console.log('nominal',JSON.stringify({status:y.status,flow:r.fan.operatingPoint.flowM3S,pressure:r.fan.operatingPoint.fanTotalPressurePa,rooms:r.roomRows,uncovered:r.uncoveredSpaceIds.length}));if(process.env.TA_SUPPLY_LOOP_OUTPUT){let d=process.env.TA_SUPPLY_LOOP_OUTPUT;mkdirSync(d,{recursive:true});writeFileSync(d+'/input.json',JSON.stringify(x,null,2));writeFileSync(d+'/result.json',JSON.stringify(y,null,2));}}}console.log('independent cases=12, coefficients=60, maxScaledError='+max);});
test('reject manual supply, stale source, disconnected port, duplicate and incomplete room maps; preserve inadequate service',async()=>{for(const change of [x=>x.loopInput.commonSupply=[],x=>x.loopInput.fan={},x=>x.loopInput.rooms[0].supply=[],x=>x.loopInput.expectedProjectSHA256='0'.repeat(64),x=>x.roomServiceInput.fanInput.terminals[0].portM[0]+=3,x=>x.loopInput.rooms[1].spaceId=x.loopInput.rooms[0].spaceId,x=>x.loopInput.rooms.pop()]){const x=await input();change(x);await assert.rejects(()=>solve(x));}const x=await input();x.loopInput.rooms[0].maximumSupplyM3S=.12;const y=await solve(x);assert.equal(y.status,'requires-correction');assert.ok(y.issues.some(i=>i.id.startsWith('service-')));});

import {buildRoomFanServiceDelivery} from '../../dist/core/hvac/room-fan-service-delivery.js';
test('valid three-room partial shared subtree is rejected specifically by the loop adapter, not by upstream geometry',async()=>{
 const x=await input(0,3,true),r=await buildRoomFanServiceDelivery(x.roomServiceInput);
 assert.equal(r.results.roomRows.length,3);
 const connections=r.results.fan.association.connections;
 assert.equal(connections.length,8); // five ducts and three terminals
 assert.ok(connections.every(c=>c.gapM<=.002));
 assert.deepEqual(connections.filter(c=>c.from==='partial').map(c=>c.to).sort(),['d0','d1']);
 assert.ok(connections.some(c=>c.from==='trunk'&&c.to==='d2'));
 assert.ok(r.results.fan.analysis.network.terminals.every(t=>t.flowM3S>0));
 console.log('partial upstream',JSON.stringify({status:r.status,connections,flows:r.results.fan.analysis.network.terminals.map(t=>t.flowM3S)}));
 await assert.rejects(()=>solve(x),{name:'RangeError',message:'partially shared supply subtrees unsupported'});
});
test('three independent room branches retain analytically checked flow split and supply floor',async()=>{
 const x=await input(0,3),y=await solve(x),r=y.results,v=air.v,reference=await buildRoomFanServiceDelivery(x.roomServiceInput);
 const k=[40*v*v+4,10*v*v+9,10*v*v+9],kRoom=1/k.reduce((s,z)=>s+1/Math.sqrt(z),0)**2,K=5*v*v+3+4+kRoom+5.76,slope=30*v/5,m=60/(slope+Math.sqrt(slope*slope+120*K));
 const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
 near(r.totalDryAirKgS,m);near(r.fan.operatingPoint.fanTotalPressurePa,K*m*m);near(r.outdoorFraction,.4);
 assert.equal(r.roomRows.length,3);assert.equal(r.supplyAdapter.coefficientReceipt.length,7);
 assert.deepEqual(r.supplyAdapter.commonSupplyIds,['trunk']);
 for(let i=0;i<3;i++){near(r.roomRows[i].dryAirKgS,m*Math.sqrt(kRoom/k[i]));assert.ok(r.roomRows[i].supplyFlowM3S>=reference.results.roomRows[i].effectiveRequiredFlowM3S);assert.equal(r.roomRows[i].servicePassed,true);}
 assert.equal(y.readyForConstruction,false);
 console.log('three-room star',JSON.stringify({status:y.status,flow:r.fan.operatingPoint.flowM3S,pressure:r.fan.operatingPoint.fanTotalPressurePa,rooms:r.roomRows}));
});
