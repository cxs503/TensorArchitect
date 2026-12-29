import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {canonicalJSON} from '../../dist/core/production-data.js';
import {buildFireWaterBimRoutes} from '../../dist/core/fire/fire-water-bim-routes.js';
import {buildFireWaterReviewPackage,verifyFireWaterReviewPackage} from '../../dist/core/fire/fire-water-review-package.js';
const S='PUBLIC SYNTHETIC laminar verification fluid and declared branches; not a fire design basis';
const digest=p=>createHash('sha256').update(canonicalJSON(normalizeBuildingProject(p))).digest('hex');
const clone=structuredClone;
function fixture(floorCount,width,depth){
 const project=createBuildingProject({floorCount,width,depth,name:'Independent synthetic route benchmark'});project.schemaVersion=2;project.bim=emptyBimData();
 project.bim.systems.push({id:'F',name:'synthetic fire-water branches',discipline:'plumbing'});
 const building=project.buildings[0],levels=new Map(project.levels.map(l=>[l.id,l]));
 const spaces=project.spaces.filter(s=>s.programId!==null),headM=55,mu=.02,k=.000005,wall=.005,diameter=.03;
 const root=[building.x,building.y,0],network={basis:{source:S},fluid:{densityKgM3:1000,dynamicViscosityPaS:mu,gravityMS2:9.81,source:S},solver:{maximumIterations:150,flowToleranceM3S:1e-12,headToleranceM:1e-8},nodes:[{id:'R',name:'R',kind:'reservoir',elevationM:0,headM,source:S}],links:[]};
 const nodes=[{nodeId:'R',buildingId:building.id,positionM:root,source:S}],links=[],outlets=[],outletLevels=[],roomIndex=[];
 for(const [i,space] of spaces.entries()){
  const level=levels.get(space.levelId),z=level.elevation+2,pos=[building.x+space.x+space.width/2,building.y+space.y+space.depth/2,z],origin=[building.x,building.y,level.elevation];
  const id='N'+i,pid='P'+i,oid='O'+i,bid='BIM-'+pid;
  network.nodes.push({id,name:id,kind:'junction',elevationM:z,demandM3S:0,minimumPressurePa:0,maximumPressurePa:1e6,limitSource:S,emitter:null,source:S});
  network.links.push({id:pid,name:pid,kind:'pipe',from:'R',to:id,lengthM:99,diameterM:.1,roughnessM:.0001,minorLossCoefficient:0,maxVelocityMS:3,source:S});
  nodes.push({nodeId:id,buildingId:building.id,positionM:pos,source:S});links.push({linkId:pid,objectId:bid,direction:'start-to-end',source:S});
  project.bim.elements.push({id:bid,name:bid,category:'pipe',phase:'new',systemId:'F',levelId:level.id,geometry:{kind:'segment',section:'circle',start:root.map((v,j)=>v-origin[j]),end:pos.map((v,j)=>v-origin[j]),diameter,wallThickness:wall}});
  outlets.push({id:oid,nodeId:id,emitter:{coefficientM3SPerHeadPower:k,exponent:.5,thresholdHeadM:0,source:S},minimumFlowM3S:.00001,minimumPressurePa:100000,limitSource:S});outletLevels.push({outletId:oid,levelId:level.id,source:S});
  roomIndex.push({spaceId:space.id,levelId:level.id,outletId:oid,linkId:pid,objectId:bid,z,length:Math.hypot(...pos.map((v,j)=>v-root[j]))});
 }
 const reviewInput={fireInput:{network,supply:{nodeId:'R',availableUsableVolumeM3:200,maximumSupplyFlowM3S:.05,source:S},outlets,scenarios:[{id:'all',activeOutletIds:outlets.map(o=>o.id),durationS:1800,source:S},{id:'top',activeOutletIds:roomIndex.filter(x=>x.levelId===project.levels.at(-1).id).map(x=>x.outletId),durationS:3600,source:S}]},outletLevels};
 const routes={reviewInput,systemId:'F',serviceSource:S,endpointToleranceM:1e-6,nodes,links};
 return {input:{project,expectedProjectSHA256:digest(project),routes},roomIndex,spaceCount:project.spaces.length,headM,mu,k,wall,diameter};
}
function exact(f,row,d){const b=128*f.mu*row.length/(1000*9.81*Math.PI*d**4),h=f.headM-row.z;return 2*h/(b+Math.sqrt(b*b+4*h/f.k**2));}
for(const [n,w,d] of [[2,28,18],[4,34,22]])test('native multi-level mapped fire-water geometry '+n+' floors',async()=>{
 const f=fixture(n,w,d),x=f.input,original=JSON.stringify(x),a=await buildFireWaterBimRoutes(x);assert.equal(a.geometryComplete,true);assert.equal(a.routeRows.length,f.roomIndex.length);assert.equal(JSON.stringify(x),original);
 const outlet=(r,id)=>r.modelReview.outletRows.find(o=>o.scenarioId==='all'&&o.outletId===id);
 let maxError=0,sum=0;for(const row of f.roomIndex){const q=exact(f,row,f.diameter-2*f.wall),actual=outlet(a,row.outletId).flowM3S;maxError=Math.max(maxError,Math.abs(actual-q));sum+=q;assert.ok(Math.abs(actual-q)<1e-9);assert.ok(Math.abs(outlet(a,row.outletId).pressurePa-9810*(q/f.k)**2)<.1);}
 const all=a.modelReview.scenarioRows.find(s=>s.scenarioId==='all');assert.ok(Math.abs(all.actualSupplyM3S-sum)<1e-9);assert.ok(Math.abs(all.requiredVolumeM3-1800*sum)<1e-5);assert.ok(Math.abs(all.globalContinuityResidualM3S)<1e-10);assert.ok(all.energyResidualM<1e-8);
 const y=clone(x),last=f.roomIndex.at(-1);y.project.bim.elements.at(-1).geometry.diameter=.026;await assert.rejects(buildFireWaterBimRoutes(y),/stale project/);y.expectedProjectSHA256=digest(y.project);const b=await buildFireWaterBimRoutes(y);assert.ok(b.geometryComplete);assert.ok(Math.abs(outlet(b,last.outletId).flowM3S-exact(f,last,.016))<1e-9);assert.ok(outlet(b,last.outletId).flowM3S<outlet(a,last.outletId).flowM3S);for(const row of f.roomIndex.slice(0,-1))assert.ok(Math.abs(outlet(b,row.outletId).flowM3S-outlet(a,row.outletId).flowM3S)<1e-10);
 const oldPackageInput={...x,projections:['xy','xz']},newPackageInput={...y,projections:['xy','xz']};const oldPackage=await buildFireWaterReviewPackage(oldPackageInput),newPackage=await buildFireWaterReviewPackage(newPackageInput);const received=await verifyFireWaterReviewPackage({input:newPackageInput,files:newPackage.files});assert.ok(received.byteIdentityVerified);assert.equal(received.engineeringApproved,false);await assert.rejects(verifyFireWaterReviewPackage({input:newPackageInput,files:oldPackage.files}),/file mismatch/);
 const partial=clone(y);partial.routes.links.pop();const p=await buildFireWaterBimRoutes(partial);assert.equal(p.geometryComplete,false);assert.equal(p.modelReview,null);assert.ok(p.unmappedObjectIds.includes(last.objectId));assert.equal(p.routeRows.filter(r=>r.status==='mapped-straight-pipe').length,f.roomIndex.length-1);
 console.log(JSON.stringify({floorCount:n,scope:'declared program spaces only, no statutory room coverage or routed installation',totalSpaces:f.spaceCount,declaredSpaceCount:f.roomIndex.length,declaredLinkCount:a.routeRows.length,maxErrorM3S:maxError,flowSumM3S:all.actualSupplyM3S,massResidualM3S:all.globalContinuityResidualM3S,headResidualM:all.energyResidualM,topBeforeM3S:outlet(a,last.outletId).flowM3S,topAfterM3S:outlet(b,last.outletId).flowM3S,receivedFiles:received.fileCount,receivedBytes:received.byteCount,partialModelScenarioCount:p.modelReview?.scenarioRows.length??0}));
});

import './fire-water-room-coverage.test.mjs';
