import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {listMepSystemDesignTools} from '../../dist/core/mep-system-design.js';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {canonicalJSON,hashJSON} from '../../dist/core/production-data.js';
import {mapFirePumpSceneEquipment,buildFirePumpModelHandoff,verifyFirePumpModelHandoff} from '../../dist/core/electrical/fire-pump-model-handoff.js';
const S='public synthetic input, no statutory or project values';
const example=id=>listMepSystemDesignTools().find(x=>x.id===id).inputExample;
function fixture(n){
 const project=createBuildingProject({floorCount:n});project.schemaVersion=2;project.bim=emptyBimData();
 const scenes=Array.from({length:n},(_,i)=>{
  const id='F'+(i+1),electrical=example('electrical.distribution-tree'),control=example('fire.cause-effect');
  electrical.circuits[1].loads[0].installedRealPowerW=0;
  electrical.circuits[1].loads[0].powerFactor=.8;
  electrical.circuits[1].cable.reactanceOhmPerKm=.5;
  electrical.circuits[2].loads[0].installedRealPowerW=1000;
  control.outputs[0].id='PUMP';control.outputs[0].name='synthetic pump';
  control.rules[0].actions[0].outputId='PUMP';control.scenarios[0].id=id;control.scenarios[0].expectedOutputs[0].outputId='PUMP';
  const duty={drawdown:{basis:'atmospheric-prismatic-no-refill-quasi-steady',tank:{areaM2:10,initialLevelM:4,minimumLevelM:0,source:S},pump:{shutoffHeadM:14,coefficientMPerFlowSquared:500,minimumFlowM3S:0,maximumFlowM3S:.16,source:S},line:{suctionCoefficient:20,deliveryCoefficient:20,source:S},outlet:{elevationM:2+2*i,thresholdHeadM:1,coefficientMPerFlowSquared:100,minimumFlowM3S:.02,minimumPressureHeadM:1.1,source:S},durationS:120,durationSource:S},electric:{basis:'constant-efficiencies-running-only',densityKgM3:1000,gravityMS2:9.81,fluidSource:S,pumpEfficiency:.8,motorEfficiency:.9,efficiencySource:S,auxiliaryRunningW:50,auxiliarySource:S,availableContinuousW:1e5,availableEnergyWh:1e6,supplySource:S}};
  return {id,duty,electrical,control,mapping:{outputId:'PUMP',runningState:'running',circuitId:'A',loadId:'A-load',source:S}};
 });
 const bindings=scenes.map((s,i)=>{
  const ids=['pump','control','supply'].map(role=>role+'-'+s.id);
  for(const [j,k] of ids.entries())project.bim.elements.push({id:k,name:k,category:'equipment',levelId:project.levels[i].id,geometry:{kind:'segment',section:'circle',start:[1+j,1,0.2],end:[1+j,1,0.8],diameter:.2,wallThickness:0}});
  return {sceneId:s.id,pumpObjectId:ids[0],controllerObjectId:ids[1],sourceObjectId:ids[2],circuitId:s.mapping.circuitId,loadId:s.mapping.loadId,outputId:s.mapping.outputId,sourceId:s.electrical.source.id,confirmed:true,source:S};
 });
 return {project,dutyInput:{revisionId:'synthetic-r1',scenes},bindings,sourceRevision:'synthetic-model-r1'};
}
const digest=value=>createHash('sha256').update(canonicalJSON(value),'utf8').digest('hex');
for(const n of [2,4])test(`native WebCrypto receipt, ${n} synthetic floors`,async()=>{
 const x=fixture(n),p=normalizeBuildingProject(x.project);x.expectedProjectSHA256=digest(p);
 assert.equal(await hashJSON(p),x.expectedProjectSHA256);
 const original=JSON.stringify(x),a=await buildFirePumpModelHandoff(x);
 assert.equal(a.association.projectSHA256,digest(p));assert.equal(a.association.inputSHA256,digest(x));
 assert.equal(a.allDeclaredScenesMapped,true);assert.equal(a.sceneRows.length,n);
 assert.equal(a.wholeBuildingFireCoverageVerified,false);assert.equal(a.physicalConnectionsVerified,false);assert.equal(a.engineeringApproved,false);
 assert.equal(JSON.stringify(x),original);assert.deepEqual(await verifyFirePumpModelHandoff(x,a),a);
 const y=structuredClone(x);y.project.bim.elements[0].geometry.diameter=.3;
 await assert.rejects(()=>buildFirePumpModelHandoff(y),/stale project digest/);
 y.expectedProjectSHA256=digest(normalizeBuildingProject(y.project));y.dutyInput.scenes[0].duty.electric.motorEfficiency=.65;
 const b=await buildFirePumpModelHandoff(y);assert.ok(b.sceneRows[0].peakRunningW>a.sceneRows[0].peakRunningW);assert.deepEqual(a.sceneRows.slice(1),b.sceneRows.slice(1));
 await assert.rejects(()=>verifyFirePumpModelHandoff(y,a),/stale or altered/);
 const forged=structuredClone(b);forged.sceneRows[0].peakRunningW=0;await assert.rejects(()=>verifyFirePumpModelHandoff(y,forged),/stale or altered/);
 y.bindings.shift();const c=await buildFirePumpModelHandoff(y);assert.equal(c.sceneRows[0].status,'blocked');assert.equal(c.allDeclaredScenesMapped,false);assert.deepEqual(c.sceneRows.slice(1),b.sceneRows.slice(1));
 const z=structuredClone(x);z.project.bim.elements[0].phase='demolished';z.expectedProjectSHA256=digest(normalizeBuildingProject(z.project));
 const d=await buildFirePumpModelHandoff(z);assert.equal(d.sceneRows[0].status,'blocked');assert.ok(d.sceneRows[0].issues.includes('invalid-pumpObjectId'));assert.deepEqual(d.sceneRows.slice(1),a.sceneRows.slice(1));
 console.log(JSON.stringify({n,initialSHA:a.association.projectSHA256,changedSHA:b.association.projectSHA256,initialPeakW:a.sceneRows[0].peakRunningW,changedPeakW:b.sceneRows[0].peakRunningW,initialEnergyWh:a.sceneRows[0].runningEnergyWh,changedEnergyWh:b.sceneRows[0].runningEnergyWh,missingBinding:c.sceneRows[0].status,demolished:d.sceneRows[0].status}));
});

for(const n of [2,4])test(`native emergency register isolates mapped and missing source, ${n} synthetic floors`,async()=>{
 const x=fixture(n);
 const budget=s=>({basis:'full-event-constant-background-source-budget',sourceId:s.electrical.source.id,availableContinuousW:1e5,availableEnergyWh:1e6,additionalLossUpperBoundW:200,source:S,backgroundSource:S,lossSource:S});
 x.dutyInput.scenes[0].emergencySupply=budget(x.dutyInput.scenes[0]);
 x.dutyInput.scenes[1].emergencySupply={...budget(x.dutyInput.scenes[1]),sourceId:'wrong-source'};
 if(n===4)x.dutyInput.scenes[2].emergencySupply={...budget(x.dutyInput.scenes[2]),availableEnergyWh:0};
 x.expectedProjectSHA256=digest(normalizeBuildingProject(x.project));
 const original=JSON.stringify(x),a=await buildFirePumpModelHandoff(x),p=a.sceneRows[0].emergencyBudget;
 assert.equal(a.emergencyCoverage.requestedScenes,n===2?2:3);
 assert.equal(a.emergencyCoverage.passedScenes,1);
 assert.equal(a.emergencyCoverage.blockedScenes,1);
 assert.equal(a.emergencyCoverage.failedScenes,n===4?1:0);
 assert.equal(a.emergencyCoverage.notRequestedScenes,n===4?1:0);
 assert.equal(p.status,'pass-given-inputs');
 assert.ok(Math.abs(p.lowerW-(a.sceneRows[0].peakRunningW+1000))<1e-8);
 assert.ok(Math.abs(p.upperW-p.lowerW-200)<1e-8);
 assert.ok(Math.abs(p.lowerWh-a.sceneRows[0].runningEnergyWh-1000*120/3600)<1e-8);
 assert.ok(Math.abs(p.upperWh-p.lowerWh-200*120/3600)<1e-8);
 assert.equal(p.installedSourceVerified,false);
 assert.equal(a.sceneRows[1].emergencyBudget.status,'blocked-calculation');
 assert.equal(a.sceneRows[1].emergencyBudget.lowerWh,null);
 if(n===4){assert.equal(a.sceneRows[2].emergencyBudget.status,'fail');assert.equal(a.sceneRows[3].emergencyBudget.status,'not-requested');}
 assert.ok(a.sceneCSV.includes('"sourcePeakLowerW"')&&a.sceneCSV.includes('"blocked-calculation"'));
 assert.equal(JSON.stringify(x),original);await verifyFirePumpModelHandoff(x,a);
 const y=structuredClone(x);y.bindings.shift();const b=await buildFirePumpModelHandoff(y);
 assert.equal(b.sceneRows[0].emergencyBudget.status,'blocked-model-binding');
 assert.equal(b.sceneRows[0].emergencyBudget.calculationStatus,'pass-given-inputs');
 assert.equal(b.sceneRows[0].emergencyBudget.lowerW,p.lowerW);
 assert.deepEqual(b.sceneRows.slice(1),a.sceneRows.slice(1));
 assert.equal(b.emergencyCoverage.passedScenes,0);
 await assert.rejects(()=>verifyFirePumpModelHandoff(y,a),/stale or altered/);
 const z=structuredClone(x);z.dutyInput.scenes[0].emergencySupply.availableEnergyWh=0;
 const c=await buildFirePumpModelHandoff(z);assert.equal(c.sceneRows[0].emergencyBudget.status,'fail');
 assert.deepEqual(c.sceneRows.slice(1),a.sceneRows.slice(1));
 await assert.rejects(()=>verifyFirePumpModelHandoff(z,a),/stale or altered/);
});

for(const n of [2,4])test(`room scene applicability and revision, ${n} synthetic floors`,async()=>{
 const x=fixture(n);
 if(n===2){const p=createBuildingProject({floorCount:n,width:32,depth:20,name:'Independent synthetic residence'});p.schemaVersion=2;p.bim=x.project.bim;p.brief.use='residential';p.id='synthetic-fire-residence';p.buildings[0].name='Synthetic residence';for(const s of [...p.spaces,...p.program])if(['office','meeting'].includes(s.kind)){s.kind='residential';s.name='Residential '+s.id;}x.project=p;}
 const p=normalizeBuildingProject(x.project);x.expectedProjectSHA256=digest(p);
 const a0=await buildFirePumpModelHandoff(x);assert.equal(a0.roomSceneCoverage.coverage.blockedRooms,p.spaces.length);assert.equal(a0.roomSceneCoverage.declaredRoomSceneChecksComplete,false);
 x.roomServices=p.spaces.map(s=>({spaceId:s.id,applicability:'required',sceneIds:['F'+(p.levels.findIndex(l=>l.id===s.levelId)+1)],source:S,confirmed:true}));
 const target=x.roomServices[0].spaceId,other=x.roomServices[1].spaceId;
 x.roomServices[1]={spaceId:other,applicability:'not-applicable',sceneIds:[],source:S,confirmed:true};
 const original=JSON.stringify(x),a=await buildFirePumpModelHandoff(x),c=a.roomSceneCoverage;
 assert.equal(c.coverage.totalRooms,p.spaces.length);assert.equal(c.coverage.notApplicableRooms,1);assert.equal(c.coverage.requiredRooms,p.spaces.length-1);
 for(const row of c.roomRows.filter(r=>r.applicability==='required')){const s=a.sceneRows.find(s=>s.sceneId===row.sceneIds[0]);assert.equal(row.status,s.status==='pass-given-inputs'?'linked-scene-conditional':s.status);}
 assert.equal(c.physicalRoomFireCoverageVerified,false);assert.equal(a.wholeBuildingFireCoverageVerified,false);
 assert.ok(a.roomSceneCSV.includes('"spaceId"')&&a.roomSceneCSV.includes('"'+target+'"'));
 await verifyFirePumpModelHandoff(x,a);assert.equal(JSON.stringify(x),original);
 const y=structuredClone(x);y.roomServices[0].confirmed=false;
 const b=await buildFirePumpModelHandoff(y);assert.equal(b.roomSceneCoverage.roomRows[0].status,'blocked');assert.ok(b.roomSceneCoverage.roomRows[0].issues.includes('unconfirmed-applicability'));assert.deepEqual(b.roomSceneCoverage.roomRows.slice(1),c.roomRows.slice(1));
 await assert.rejects(()=>verifyFirePumpModelHandoff(y,a),/stale or altered/);
 const z=structuredClone(x);z.roomServices[0].sceneIds=['foreign-scene'];await assert.rejects(()=>buildFirePumpModelHandoff(z),/unknown or duplicate fire scene reference/);
 z.roomServices[0].sceneIds=[];const d=await buildFirePumpModelHandoff(z);assert.ok(d.roomSceneCoverage.roomRows[0].issues.includes('missing-required-scene'));
 z.roomServices.push(structuredClone(z.roomServices[0]));await assert.rejects(()=>buildFirePumpModelHandoff(z),/invalid or duplicate fire room declaration/);
 const q=structuredClone(x),first=q.dutyInput.scenes[0];first.emergencySupply={basis:'full-event-constant-background-source-budget',sourceId:first.electrical.source.id,availableContinuousW:1e5,availableEnergyWh:0,additionalLossUpperBoundW:200,source:S,backgroundSource:S,lossSource:S};
 const failed=await buildFirePumpModelHandoff(q);assert.equal(failed.sceneRows[0].status,'fail');
 const affected=c.roomRows.filter(r=>r.sceneIds.includes(first.id));assert.ok(affected.length>0);
 for(const old of c.roomRows){const current=failed.roomSceneCoverage.roomRows.find(r=>r.spaceId===old.spaceId);if(old.sceneIds.includes(first.id))assert.equal(current.status,'fail');else assert.deepEqual(current,old);}
 await assert.rejects(()=>verifyFirePumpModelHandoff(q,a),/stale or altered/);
 console.log(JSON.stringify({n,use:p.brief.use,coverage:c.coverage,missing:a0.roomSceneCoverage.coverage,affected:affected.length,unaffected:p.spaces.length-affected.length,revised:failed.roomSceneCoverage.coverage,peakW:a.sceneRows[0].peakRunningW,energyWh:a.sceneRows[0].runningEnergyWh}));
});

for(const n of [2,4])test(`native authored room association and cross-building refusal, ${n} synthetic floors`,async()=>{
 const x=fixture(n),p=x.project,first=p.spaces[0],lastLevel=p.levels.at(-1);
 const b=p.buildings[0],second={...b,id:'B02',name:'Synthetic independent building',x:b.x+b.width+6};
 p.site.width=second.x+second.width+12;p.buildings.push(second);lastLevel.buildingId=second.id;
 p.spaces=p.spaces.filter(s=>s.id!==first.id);
 const aId='AUTHORED-ROOM';
 p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[{id:aId,name:'Synthetic authored room',levelId:first.levelId,kind:first.kind,profile:[[first.x,first.y],[first.x+first.width,first.y],[first.x+first.width,first.y+first.depth],[first.x,first.y+first.depth]],holes:[]}],slabs:[],constraints:[]};
 const normalized=normalizeBuildingProject(p);x.expectedProjectSHA256=digest(normalized);
 const all=[...normalized.spaces,...normalized.bim.authoring.rooms];
 x.roomServices=all.map(s=>({spaceId:s.id,applicability:'required',sceneIds:['F'+(normalized.levels.findIndex(l=>l.id===s.levelId)+1)],source:S,confirmed:true}));
 const a=await buildFirePumpModelHandoff(x),ar=a.roomSceneCoverage.roomRows.find(s=>s.spaceId===aId);
 assert.equal(ar.spaceSource,'native-authoring');assert.equal(ar.status,'linked-scene-conditional');assert.equal(a.roomSceneCoverage.coverage.totalRooms,all.length);assert.equal(a.roomSceneCoverage.physicalRoomFireCoverageVerified,false);assert.ok(a.roomSceneCSV.includes('"spaceSource"'));
 await verifyFirePumpModelHandoff(x,a);
 const y=structuredClone(x);y.roomServices.find(s=>s.spaceId===aId).sceneIds=['F'+n];
 const c=await buildFirePumpModelHandoff(y),cr=c.roomSceneCoverage.roomRows.find(s=>s.spaceId===aId);
 assert.equal(cr.status,'blocked');assert.ok(cr.issues.includes('scene-building-or-binding-mismatch:F'+n));
 assert.deepEqual(c.roomSceneCoverage.roomRows.filter(s=>s.spaceId!==aId),a.roomSceneCoverage.roomRows.filter(s=>s.spaceId!==aId));
 await assert.rejects(()=>verifyFirePumpModelHandoff(y,a),/stale or altered/);
 const z=structuredClone(x);z.roomServices=z.roomServices.filter(s=>s.spaceId!==aId);
 const missing=await buildFirePumpModelHandoff(z);assert.equal(missing.roomSceneCoverage.roomRows.find(s=>s.spaceId===aId).status,'blocked');
 const demolished=structuredClone(z);demolished.project.bim.assignments.push({objectId:aId,phase:'demolished'});
 demolished.expectedProjectSHA256=digest(normalizeBuildingProject(demolished.project));
 const d=await buildFirePumpModelHandoff(demolished);assert.ok(d.roomSceneCoverage.coverage.excludedDemolishedSpaceIds.includes(aId));assert.equal(d.roomSceneCoverage.coverage.totalRooms,all.length-1);
});
