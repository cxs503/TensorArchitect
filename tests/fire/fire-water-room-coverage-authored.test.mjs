import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildFireWaterRoomCoverage as build,verifyFireWaterRoomCoverage as verify} from '../../dist/core/fire/fire-water-room-coverage.js';
const S='Independent synthetic water service; not statutory design';
const near=(a,b,t=1e-9)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
async function fixture(floorCount,kind,width){
 const p=createBuildingProject({floorCount});Object.assign(p,{id:'SYNTH-'+kind,schemaVersion:2,spaces:[],walls:[],openings:[],program:[],bim:emptyBimData()});
 p.bim.authoring=emptyAuthoringData();p.bim.systems=[{id:'F',name:'Synthetic fire water',discipline:'plumbing'}];
 const b=p.buildings[0],nodes=[{id:'R',name:'Supply',kind:'reservoir',elevationM:0,headM:38,source:S}],positions=[{nodeId:'R',buildingId:b.id,positionM:[b.x,b.y,0],source:S}],links=[],bindings=[],outlets=[],outletLevels=[],roomServices=[];
 for(const [i,l] of p.levels.entries()){
  const roomId='ROOM-'+i,nodeId='N'+i,linkId='P'+i,objectId='PIPE'+i,outletId='O'+i,z=l.elevation+2;
  // Independent concave profiles; a service void must not be counted as room area.
  p.bim.authoring.rooms.push({id:roomId,levelId:l.id,kind,profile:[[1,1],[width/2,1],[width/2,4],[5,4],[5,8],[1,8]],holes:[[[2,4],[4,4],[4,6],[2,6]]]});
  nodes.push({id:nodeId,name:nodeId,kind:'junction',elevationM:z,demandM3S:0,minimumPressurePa:0,maximumPressurePa:1e6,limitSource:S,emitter:null,source:S});
  positions.push({nodeId,buildingId:b.id,positionM:[b.x+3,b.y+3,z],source:S});
  links.push({id:linkId,name:linkId,kind:'pipe',from:'R',to:nodeId,lengthM:99,diameterM:.1,roughnessM:0,minorLossCoefficient:0,maxVelocityMS:3,source:S});
  p.bim.elements.push({id:objectId,name:objectId,category:'pipe',levelId:l.id,systemId:'F',geometry:{kind:'segment',section:'circle',start:[0,0,-l.elevation],end:[3,3,2],diameter:.03,wallThickness:.005}});
  bindings.push({linkId,objectId,direction:'start-to-end',source:S});outlets.push({id:outletId,nodeId,emitter:{coefficientM3SPerHeadPower:.000005,exponent:.5,thresholdHeadM:0,source:S},minimumFlowM3S:.00001,minimumPressurePa:100000,limitSource:S});outletLevels.push({outletId,levelId:l.id,source:S});roomServices.push({spaceId:roomId,applicability:'required',source:S,outletIds:[outletId]});
 }
 const project=normalizeBuildingProject(p);
 return {project,expectedProjectSHA256:await hashJSON(project),routes:{systemId:'F',serviceSource:S,endpointToleranceM:1e-6,nodes:positions,links:bindings,reviewInput:{fireInput:{network:{basis:{source:S},fluid:{densityKgM3:1000,dynamicViscosityPaS:.02,gravityMS2:9.81,source:S},solver:{maximumIterations:150,flowToleranceM3S:1e-12,headToleranceM:1e-8},nodes,links},supply:{nodeId:'R',availableUsableVolumeM3:200,maximumSupplyFlowM3S:.05,source:S},outlets,scenarios:[{id:'all',activeOutletIds:outlets.map(o=>o.id),durationS:1800,source:S}]},outletLevels}},roomServices};
}
const refresh=async x=>{x.project=normalizeBuildingProject(x.project);x.expectedProjectSHA256=await hashJSON(x.project);};
for(const [floors,kind,width] of [[2,'residential',16],[4,'office',28]])test(`${kind}: authored service inventory, analytic flow, hole edit and receipt replay`,async()=>{
 const x=await fixture(floors,kind,width),a=await build(x);assert.equal(a.coverage.totalRooms,floors);assert.equal(a.coverage.checkedRooms,floors);assert.equal(a.declaredCoverageComplete,true);assert.equal(a.wholeBuildingFireCoverageVerified,false);await verify(x,a);
 for(const [i,r] of a.roomRows.entries()){
  const z=x.project.levels[i].elevation+2,L=Math.hypot(3,3,z),B=128*.02*L/(1000*9.81*Math.PI*.02**4),k=.000005,q=2*(38-z)/(B+Math.sqrt(B*B+4*(38-z)/k**2));
  near(r.checks[0].scenarios[0].flowM3S,q);near(r.checks[0].scenarios[0].pressurePa,(q/k)**2*9810,.01);
 }
 const missing=structuredClone(x);missing.roomServices.shift();const m=await build(missing);assert.equal(m.coverage.totalRooms,floors);assert.equal(m.coverage.blockedRooms,1);assert.equal(m.declaredCoverageComplete,false);assert.deepEqual(m.roomRows.slice(1),a.roomRows.slice(1));
 const changed=structuredClone(x);changed.project.bim.authoring.rooms[0].holes=[[[2,2],[4,2],[4,4],[2,4]]];changed.project.revision++;await refresh(changed);const c=await build(changed);assert.equal(c.roomRows[0].status,'blocked');assert.ok(c.roomRows[0].issues.includes('outlet-outside-room:O0'));assert.equal(c.roomRows[0].checks[0].calculated,true);assert.deepEqual(c.roomRows.slice(1),a.roomRows.slice(1));await assert.rejects(verify(changed,a),/stale/);
 const boundary=structuredClone(x);boundary.project.bim.authoring.rooms[0].holes=[[[3,2],[4,2],[4,4],[3,4]]];await refresh(boundary);assert.equal((await build(boundary)).roomRows[0].checks[0].inside,false);
 const demolished=structuredClone(x);demolished.project.bim.authoring.rooms[0].phase='demolished';await refresh(demolished);await assert.rejects(build(demolished),/invalid or duplicate room/);demolished.roomServices.shift();assert.equal((await build(demolished)).coverage.totalRooms,floors-1);
 const forged=structuredClone(a);forged.coverage.checkedRooms=999;const pending=verify(x,forged);forged.coverage.checkedRooms=floors;await assert.rejects(pending,/stale/);
 console.log(JSON.stringify({kind,floors,flowsLps:a.roomRows.map(r=>r.checks[0].scenarios[0].flowM3S*1000),checked:a.coverage.checkedRooms,afterHole:c.coverage.checkedRooms,unchanged:floors-1}));
});
