import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {emptyBimData} from '../../../dist/core/bim-schema.js';
import {hashJSON} from '../../../dist/core/production-data.js';
import {buildRoomNetworkCoverage as build,verifyRoomNetworkCoverage as verify} from '../../../dist/core/intelligent/room-network-coverage.js';
const source='Independent synthetic declared values; not design parameters';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),`${a} vs ${b}`);
for(const [floorCount,width,depth] of [[1,26,18],[3,32,23]]){
 const project=createBuildingProject({floorCount,width,depth});project.schemaVersion=2;project.bim=emptyBimData();project.bim.systems.push({id:'NET-A',name:'Audit network',discipline:'electrical'});
 const networkInput={basis:{source},switches:[],devices:[],storage:{retentionDays:3,overheadFactor:1.2,usableCapacityTB:100,source},ups:{loadPowerFactor:.8,ratedPowerW:5000,ratedVA:10000,batteryNominalWh:2000,usableFraction:.75,inverterEfficiency:.9,idleInputPowerW:3,requiredRuntimeHours:1,source}};
 const roomServices=project.spaces.map(s=>({spaceId:s.id,applicability:'not-applicable',source,endpointIds:[]}));const rooms=project.levels.map(l=>project.spaces.find(s=>s.levelId===l.id&&s.programId!==null));
 const add=(id,s,z)=>project.bim.elements.push({id,name:id,category:'equipment',systemId:'NET-A',levelId:s.levelId,phase:'new',geometry:{kind:'box',x:s.x+s.width/2-.1,y:s.y+s.depth/2-.1,z,width:.2,depth:.2,height:.1,rotation:0}});
 const sw=(id,parentSwitchId,baseInputPowerW,poeSupplyEfficiency)=>({id,name:id,parentSwitchId,endpointPorts:8,interSwitchPorts:10,poePorts:8,poePortLimitW:60,poeBudgetW:300,uplinkCapacityMbps:1000,baseInputPowerW,poeSupplyEfficiency,source});
 networkInput.switches.push(sw('CORE',null,17,.9));add('CORE',rooms[0],.2);
 for(const [i,s] of rooms.entries()){
  const sid='EDGE-'+i;networkInput.switches.push(sw(sid,'CORE',11,.75));add(sid,s,.4);
  const row=roomServices.find(r=>r.spaceId===s.id);row.applicability='required';
  for(const [j,poe] of [9,18].entries()){
   const id=`END-${i}-${j}`;row.endpointIds.push(id);add(id,s,.8+j*.4);
   networkInput.devices.push({id,name:id,switchId:sid,portCount:1,poweredPortCount:1,poeAllocationPerPortW:poe,localInputPowerW:2,upstreamBandwidthMbps:4+j,recordingBitrateMbps:2+j,recordingFraction:.5,source});
  }
 }
 const x={project,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(project)),systemId:'NET-A',systemSource:source,roomServices,networkInput};const original=JSON.stringify(x);const a=await build(x);
 assert.equal(a.conditionalChecksPassed,true);assert.equal(a.coverage.mappedRooms,floorCount);assert.equal(a.wholeBuildingNetworkVerified,false);assert.equal(a.readyForConstruction,false);assert.equal(JSON.stringify(x),original);assert.deepEqual(await verify(x,a),a);
 // Independently: core 17 W, per floor 11 + 27/.75 + 4 = 51 W.
 const expected=17+51*floorCount;near(a.network.results.ups.loadPowerW,expected);near(a.network.results.ups.runtimeHours,1500/(expected/.9+3));near(a.network.results.storage.requiredStorageTB,2.5*floorCount*1e6*3*86400/8/1e12*1.2);near(a.network.results.switches.find(s=>s.id==='CORE').upstreamMbps,9*floorCount);
 const y=structuredClone(x);y.networkInput.devices[0].poeAllocationPerPortW+=3;const b=await build(y);near(b.network.results.ups.loadPowerW,expected+4);assert.deepEqual(b.roomRows.filter(r=>r.spaceId!==rooms[0].id),a.roomRows.filter(r=>r.spaceId!==rooms[0].id));await assert.rejects(()=>verify(y,a),/stale or altered/);
 const noCore=structuredClone(x);noCore.project.bim.elements.find(e=>e.id==='CORE').phase='demolished';await assert.rejects(()=>build(noCore),/stale project/);noCore.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(noCore.project));const c=await build(noCore);assert.equal(c.coverage.blockedRooms,floorCount);assert.equal(c.conditionalChecksPassed,false);assert.equal(c.network.status,'calculated');assert.equal(c.networkCalculationScope,'declared-input-diagnostic-only');
 const noEndpoint=structuredClone(x);noEndpoint.project.bim.elements.find(e=>e.id==='END-0-0').geometry.x+=100;noEndpoint.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(noEndpoint.project));const d=await build(noEndpoint);assert.equal(d.coverage.blockedRooms,1);assert.deepEqual(d.roomRows.filter(r=>r.spaceId!==rooms[0].id),a.roomRows.filter(r=>r.spaceId!==rooms[0].id));assert.equal(d.conditionalChecksPassed,false);
 const noSource=structuredClone(x);noSource.roomServices.find(r=>r.spaceId===rooms[0].id).source='';const e=await build(noSource);assert.equal(e.coverage.blockedRooms,1);assert.equal(e.conditionalChecksPassed,false);
 console.log(JSON.stringify({floorCount,totalRooms:a.coverage.totalRooms,required:a.coverage.requiredRooms,endpointCount:networkInput.devices.length,powerW:expected,changedPowerW:b.network.results.ups.loadPowerW,runtimeHours:a.network.results.ups.runtimeHours,storageTB:a.network.results.storage.requiredStorageTB,coreMissingBlocked:c.coverage.blockedRooms,endpointMovedBlocked:d.coverage.blockedRooms,missingSourceBlocked:e.coverage.blockedRooms}));
}
