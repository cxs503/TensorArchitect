import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {canonicalJSON} from '../../dist/core/production-data.js';
import {buildFireWaterRoomCoverage,verifyFireWaterRoomCoverage} from '../../dist/core/fire/fire-water-room-coverage.js';
const S='independent synthetic room service declaration; no statutory applicability';
const digest=p=>createHash('sha256').update(canonicalJSON(normalizeBuildingProject(p))).digest('hex');
function fixture(n,w,d){
 const project=createBuildingProject({floorCount:n,width:w,depth:d});project.schemaVersion=2;project.bim=emptyBimData();
 const b=project.buildings[0],levels=new Map(project.levels.map(l=>[l.id,l]));
 project.bim.systems.push({id:'F',name:'synthetic fire water',discipline:'plumbing'});
 const network={basis:{source:S},fluid:{densityKgM3:1000,dynamicViscosityPaS:.02,gravityMS2:9.81,source:S},solver:{maximumIterations:150,flowToleranceM3S:1e-12,headToleranceM:1e-8},nodes:[{id:'R',name:'R',kind:'reservoir',elevationM:0,headM:55,source:S}],links:[]};
 const root=[b.x,b.y,0],nodes=[{nodeId:'R',buildingId:b.id,positionM:root,source:S}],links=[],outlets=[],outletLevels=[],roomServices=[];
 for(const [i,s] of project.spaces.entries()){
  const l=levels.get(s.levelId),required=s.programId!==null,oid='O'+i,nid='N'+i,pid='P'+i;
  roomServices.push({spaceId:s.id,applicability:required?'required':'not-applicable',source:S,outletIds:required?[oid]:[]});
  if(!required)continue;
  const pos=[b.x+s.x+s.width/2,b.y+s.y+s.depth/2,l.elevation+2],origin=[b.x,b.y,l.elevation];
  network.nodes.push({id:nid,name:nid,kind:'junction',elevationM:pos[2],demandM3S:0,minimumPressurePa:0,maximumPressurePa:1e6,limitSource:S,emitter:null,source:S});
  network.links.push({id:pid,name:pid,kind:'pipe',from:'R',to:nid,lengthM:99,diameterM:.1,roughnessM:.0001,minorLossCoefficient:0,maxVelocityMS:3,source:S});
  nodes.push({nodeId:nid,buildingId:b.id,positionM:pos,source:S});links.push({linkId:pid,objectId:pid,direction:'start-to-end',source:S});
  project.bim.elements.push({id:pid,name:pid,category:'pipe',phase:'new',systemId:'F',levelId:l.id,geometry:{kind:'segment',section:'circle',start:root.map((v,j)=>v-origin[j]),end:pos.map((v,j)=>v-origin[j]),diameter:.03,wallThickness:.005}});
  outlets.push({id:oid,nodeId:nid,emitter:{coefficientM3SPerHeadPower:.000005,exponent:.5,thresholdHeadM:0,source:S},minimumFlowM3S:.00001,minimumPressurePa:100000,limitSource:S});outletLevels.push({outletId:oid,levelId:l.id,source:S});
 }
 const fireInput={network,supply:{nodeId:'R',availableUsableVolumeM3:200,maximumSupplyFlowM3S:.05,source:S},outlets,scenarios:[{id:'all',activeOutletIds:outlets.map(o=>o.id),durationS:1800,source:S}]};
 return {project,expectedProjectSHA256:digest(project),routes:{reviewInput:{fireInput,outletLevels},systemId:'F',serviceSource:S,endpointToleranceM:1e-6,nodes,links},roomServices};
}
for(const [n,w,d] of [[2,28,18],[4,34,22]])test('explicit room fire-water coverage '+n+' floors',async()=>{
 const x=fixture(n,w,d),original=JSON.stringify(x),a=await buildFireWaterRoomCoverage(x),required=x.roomServices.filter(s=>s.applicability==='required');
 assert.equal(a.coverage.totalRooms,x.project.spaces.length);assert.equal(a.coverage.checkedRooms,required.length);assert.equal(a.declaredCoverageComplete,true);assert.equal(a.wholeBuildingFireCoverageVerified,false);assert.equal(JSON.stringify(x),original);
 assert.deepEqual(await verifyFireWaterRoomCoverage(x,a),a);
 const y=structuredClone(x),first=required[0];y.roomServices=y.roomServices.filter(s=>s.spaceId!==first.spaceId);const missing=await buildFireWaterRoomCoverage(y);
 assert.equal(missing.coverage.unknownRooms,1);assert.equal(missing.coverage.checkedRooms,required.length-1);assert.deepEqual(missing.coverage.unassignedOutletIds,first.outletIds);assert.equal(missing.declaredCoverageComplete,false);
 const z=structuredClone(x),other=required.find(s=>s.spaceId!==first.spaceId),u=z.roomServices.find(s=>s.spaceId===first.spaceId),v=z.roomServices.find(s=>s.spaceId===other.spaceId);[u.outletIds,v.outletIds]=[v.outletIds,u.outletIds];const wrong=await buildFireWaterRoomCoverage(z);assert.equal(wrong.coverage.blockedRooms,2);assert.equal(wrong.coverage.checkedRooms,required.length-2);
 const p=structuredClone(x);p.project.bim.elements[0].geometry.diameter=.026;await assert.rejects(()=>buildFireWaterRoomCoverage(p),/stale project/);p.expectedProjectSHA256=digest(p.project);const revised=await buildFireWaterRoomCoverage(p);assert.equal(revised.declaredCoverageComplete,true);await assert.rejects(()=>verifyFireWaterRoomCoverage(p,a),/stale or altered/);const prior=a.roomRows.find(r=>r.spaceId===first.spaceId),next=revised.roomRows.find(r=>r.spaceId===first.spaceId);assert.ok(next.checks[0].scenarios[0].flowM3S<prior.checks[0].scenarios[0].flowM3S);assert.deepEqual(revised.roomRows.filter(r=>r.spaceId!==first.spaceId),a.roomRows.filter(r=>r.spaceId!==first.spaceId));
 const q=structuredClone(x);q.routes.reviewInput.fireInput.scenarios[0].activeOutletIds.shift();const untested=await buildFireWaterRoomCoverage(q);assert.equal(untested.coverage.checkedRooms,required.length-1);assert.equal(untested.declaredCoverageComplete,false);
 const dup=structuredClone(x);dup.roomServices.find(s=>s.spaceId===other.spaceId).outletIds=first.outletIds;await assert.rejects(()=>buildFireWaterRoomCoverage(dup),/duplicate room outlet/);
 console.log(JSON.stringify({n,total:a.coverage.totalRooms,required:a.coverage.requiredRooms,excluded:a.coverage.notApplicableRooms,checked:a.coverage.checkedRooms,missing:missing.coverage.blockedRooms,wrong:wrong.coverage.blockedRooms,untested:untested.coverage.blockedRooms,revised:revised.coverage.checkedRooms,beforeFlowM3S:prior.checks[0].scenarios[0].flowM3S,afterFlowM3S:next.checks[0].scenarios[0].flowM3S}));
});
