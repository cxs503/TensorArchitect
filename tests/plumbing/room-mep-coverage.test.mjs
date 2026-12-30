import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildRoomMepCoverage as run,verifyRoomMepCoverage as verify} from '../../dist/core/plumbing/room-mep-coverage.js';
const S='Public synthetic engineering assumptions';
async function fixture(n){
 let p=createBuildingProject({floorCount:n});p.schemaVersion=2;p.bim=emptyBimData();
 p.bim.systems.push({id:'D',name:'Drain',discipline:'plumbing',description:S});
 const b=p.buildings[0],nodes=[],pipes=[],hydraulics=[];
 for(const [i,l] of p.levels.entries()){
  const k='P'+i,a='A'+i,o='O'+i;
  p.bim.elements.push({id:k,name:k,systemId:'D',levelId:l.id,category:'pipe',geometry:{kind:'segment',section:'circle',start:[1,2,.2],end:[11,2,.1],diameter:.22,wallThickness:.01}});
  nodes.push({nodeId:a,buildingId:b.id,positionM:[b.x+1,b.y+2,l.elevation+.2],kind:'junction',source:S},{nodeId:o,buildingId:b.id,positionM:[b.x+11,b.y+2,l.elevation+.1],kind:'outlet',source:S});
  pipes.push({objectId:k,from:a,to:o,direction:'start-to-end',geometrySource:S,serviceSource:S});
  hydraulics.push({objectId:k,manningN:.013,roughnessSource:S,maxFillRatio:.5,fillLimitSource:S});
 }
 p=normalizeBuildingProject(p);
 const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
 const rooms=p.spaces.map((r,i)=>({spaceId:r.id,terminalId:'T'+i,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'outside',conductanceWK:40+i,temperatureC:34,source:S}],internalSensibleW:400,moistureKgS:.0003,loadSource:S,minimumSupplyM3S:.04,minimumSupplySource:S,mappingSource:S}));
 const drains=p.spaces.map(r=>({spaceId:r.id,levelId:r.levelId,applicability:'required',nodeId:'A'+p.levels.findIndex(l=>l.id===r.levelId),flowM3s:.0001,confirmed:true,source:S}));
 return {project:p,expectedProjectSHA256:await hashJSON(p),hvacConditions:[{conditionId:'base',conditionSource:S,supply,rooms}],drainage:{topology:{source:S,endpointToleranceM:1e-6,nodes,pipes},conditions:[{conditionId:'base',conditionSource:S,rooms:drains,otherInflows:nodes.map(n=>({nodeId:n.nodeId,flowM3s:0,confirmed:true,source:S})),hydraulics}]}};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
for(const n of [2,4])test(`${n} levels: actual demand, pipe capacity, version and local failure`,async()=>{
 const x=await fixture(n),y=await run(x),c=y.conditions[0],count=x.project.spaces.length;
 assert.equal(c.coverage.expectedRooms,count);assert.equal(c.coverage.hvacCandidates,count);assert.equal(c.coverage.drainagePathsCalculated,count);
 c.roomRows.forEach((r,i)=>{near(r.sensibleW,720+8*i);near(r.drainageFlowM3s,.0001);near(r.drainagePath[0].capacityM3s,Math.PI*.2**2/8*(.2/4)**(2/3)*Math.sqrt(.01)/.013);assert.equal(r.fireStatus,'not-evaluated');});
 near(c.drainageBalanceResidualM3s,0);near(y.drainage.continuity.ledgers[0].totalOutletM3s,count*.0001);await verify(x,y);
 const next=structuredClone(x);next.hvacConditions[0].rooms[0].internalSensibleW+=100;next.drainage.conditions[0].rooms[0].flowM3s=.1;
 const z=await run(next),r=z.conditions[0].roomRows;near(r[0].sensibleW-c.roomRows[0].sensibleW,100);assert.equal(r[0].drainageStatus,'path-capacity-exceeded');
 const unaffected=r.filter(v=>v.levelId!==r[0].levelId);assert.deepEqual(unaffected,c.roomRows.filter(v=>v.levelId!==r[0].levelId));await assert.rejects(verify(next,y),/stale/);
 const missing=structuredClone(x);delete missing.hvacConditions[0].rooms[0].boundaries;missing.drainage.conditions[0].rooms[0].flowM3s=null;
 const m=(await run(missing)).conditions[0];assert.equal(m.roomRows[0].sensibleW,null);assert.equal(m.roomRows[0].drainageFlowM3s,null);assert.equal(m.coverage.expectedRooms,count);assert.equal(m.drainageBalanceResidualM3s,null);assert.ok(m.roomRows.filter(v=>v.levelId!==r[0].levelId).every(v=>v.drainageStatus==='path-calculated'));
 const edited=structuredClone(x);edited.project.bim.elements[0].geometry.diameter=.12;edited.project.revision++;edited.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(edited.project));const e=(await run(edited)).conditions[0];near(e.roomRows[0].drainagePath[0].capacityM3s,c.roomRows[0].drainagePath[0].capacityM3s*.5**(8/3));assert.deepEqual(e.roomRows.filter(v=>v.levelId!==r[0].levelId),c.roomRows.filter(v=>v.levelId!==r[0].levelId));await assert.rejects(verify(edited,y),/stale/);
 const forged=structuredClone(y);forged.conditions[0].roomRows[0].sensibleW=0;await assert.rejects(verify(x,forged),/altered/);
 const revision=structuredClone(x);revision.project.revision++;await assert.rejects(run(revision),/stale project/);
 const absent=structuredClone(x);delete absent.drainage;const a=(await run(absent)).conditions[0];assert.equal(a.coverage.expectedRooms,count);assert.ok(a.roomRows.every(v=>v.drainageStatus==='not-submitted'));
 console.log(JSON.stringify({levels:n,rooms:count,base:c.coverage,outlet:y.drainage.continuity.ledgers[0].totalOutletM3s,capacity:c.roomRows[0].drainagePath[0].capacityM3s,after:z.conditions[0].coverage,missing:m.coverage}));
});
