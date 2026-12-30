import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {canonicalJSON} from '../../dist/core/production-data.js';
import {buildRoomDirectLighting,verifyRoomDirectLighting} from '../../dist/core/electrical/room-direct-lighting.js';
const S='independent synthetic direct-lighting inputs, not regulatory requirements';
const digest=p=>createHash('sha256').update(canonicalJSON(normalizeBuildingProject(p))).digest('hex');
function fixture(n,w,d){
 const project=createBuildingProject({floorCount:n,width:w,depth:d});project.schemaVersion=2;project.bim=emptyBimData();
 project.bim.systems.push({id:'LIGHT',name:'synthetic lighting',discipline:'electrical'});
 const roomServices=project.spaces.map((s,i)=>{
  if(s.programId===null)return {spaceId:s.id,applicability:'not-applicable',source:S,grid:null,limits:null,fixtures:[]};
  const objectId='LIGHT-'+i,connectedPowerW=20+i,cd=1200+i*10;
  project.bim.elements.push({id:objectId,name:objectId,category:'equipment',systemId:'LIGHT',levelId:s.levelId,phase:'new',geometry:{kind:'box',x:s.x+s.width/2-.1,y:s.y+s.depth/2-.1,z:2.8,width:.2,depth:.2,height:.1,rotation:0}});
  return {spaceId:s.id,applicability:'required',source:S,grid:{columns:3,rows:2,heightM:.8,source:S},limits:{minimumMeanLux:1,minimumPointLux:1,minimumUniformity:.01,source:S},fixtures:[{objectId,opticalBasis:'box-lower-face-center',source:S,axis:[0,0,-1],maintenanceFactor:.8,minimumDistanceM:.1,photometry:[{angleDeg:0,candela:cd},{angleDeg:180,candela:cd}],connectedPowerW,powerSource:S}]};
 });
 return {project,expectedProjectSHA256:digest(project),systemId:'LIGHT',systemSource:S,roomServices};
}
for(const [n,w,d] of [[2,28,18],[4,34,22]])test('BIM direct lighting, independent point formula and edit '+n+' floors',async()=>{
 const x=fixture(n,w,d),original=JSON.stringify(x),a=await buildRoomDirectLighting(x),required=x.roomServices.filter(s=>s.applicability==='required');
 assert.equal(a.coverage.totalRooms,x.project.spaces.length);assert.equal(a.coverage.checkedRooms,required.length);assert.equal(a.declaredCoverageComplete,true);assert.equal(a.wholeBuildingLightingVerified,false);assert.equal(JSON.stringify(x),original);
 let maxError=0,expectedPower=0;
 for(const r of a.roomRows.filter(r=>r.result)){
  const s=x.project.spaces.find(s=>s.id===r.spaceId),f=required.find(s=>s.spaceId===r.spaceId).fixtures[0];expectedPower+=f.connectedPowerW;
  for(let i=0;i<6;i++){const dx=((i%3+.5)/3-.5)*s.width,dy=((Math.floor(i/3)+.5)/2-.5)*s.depth;const exact=.8*f.photometry[0].candela*2/(dx*dx+dy*dy+4)**1.5;const err=Math.abs(r.result.rows[i].lux-exact);maxError=Math.max(maxError,err);assert.ok(err<1e-9);}
 }
 assert.equal(a.knownConnectedPowerW,expectedPower);assert.deepEqual(await verifyRoomDirectLighting(x,a),a);
 const first=required[0],y=structuredClone(x);y.project.bim.elements[0].geometry.z=2.4;
 await assert.rejects(()=>buildRoomDirectLighting(y),/stale project/);y.expectedProjectSHA256=digest(y.project);const b=await buildRoomDirectLighting(y);await assert.rejects(()=>verifyRoomDirectLighting(y,a),/stale or altered/);
 const before=a.roomRows.find(r=>r.spaceId===first.spaceId),after=b.roomRows.find(r=>r.spaceId===first.spaceId);assert.notEqual(after.result.meanLux,before.result.meanLux);assert.deepEqual(b.roomRows.filter(r=>r.spaceId!==first.spaceId),a.roomRows.filter(r=>r.spaceId!==first.spaceId));
 const missing=structuredClone(x);missing.roomServices=missing.roomServices.filter(r=>r.spaceId!==first.spaceId);const m=await buildRoomDirectLighting(missing);assert.equal(m.coverage.blockedRooms,1);assert.equal(m.coverage.checkedRooms,required.length-1);assert.equal(m.declaredCoverageComplete,false);assert.equal(m.knownConnectedPowerW,expectedPower-first.fixtures[0].connectedPowerW);assert.deepEqual(m.coverage.unassignedFixtureIds,[first.fixtures[0].objectId]);
 const bad=structuredClone(x);delete bad.roomServices.find(r=>r.spaceId===first.spaceId).fixtures[0].powerSource;assert.equal((await buildRoomDirectLighting(bad)).coverage.blockedRooms,1);
 const removed=structuredClone(x);removed.project.bim.elements[0].phase='demolished';removed.expectedProjectSHA256=digest(removed.project);assert.equal((await buildRoomDirectLighting(removed)).coverage.blockedRooms,1);
 const dup=structuredClone(x);dup.roomServices.find(r=>r.spaceId===required[1].spaceId).fixtures[0].objectId=first.fixtures[0].objectId;await assert.rejects(()=>buildRoomDirectLighting(dup),/duplicate lighting object/);
 const tampered=structuredClone(a);tampered.knownConnectedPowerW++;await assert.rejects(()=>verifyRoomDirectLighting(x,tampered),/stale or altered/);
 console.log(JSON.stringify({floors:n,total:a.coverage.totalRooms,required:required.length,checked:a.coverage.checkedRooms,points:required.length*6,maxErrorLux:maxError,knownConnectedPowerW:expectedPower,beforeMeanLux:before.result.meanLux,afterMeanLux:after.result.meanLux,missingBlocked:m.coverage.blockedRooms}));
});
