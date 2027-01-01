import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile,mkdir} from 'node:fs/promises';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {listMepSystemDesignTools} from '../../dist/core/mep-system-design.js';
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
const file=(r,name)=>{const f=r.files.find(f=>f.name===name);assert.ok(f,name);return f.content;};
function checkServiceIndex(r){
 const m=JSON.parse(file(r,'room-mep-service-index.json'));
 assert.deepEqual(m.association,r.association);assert.equal(m.engineeringApproved,false);
 assert.equal(new Set(m.files.map(f=>f.name)).size,m.files.length);
 for(const f of m.files){assert.equal(f.projectSHA256,r.association.projectSHA256);assert.match(f.sourceInputSHA256,/^[a-f0-9]{64}$/);assert.equal(f.sha256,createHash('sha256').update(file(r,f.name)).digest('hex'));}
 return m;
}

for(const n of [2,4])test(`${n} levels: actual demand, pipe capacity, version and local failure`,async()=>{
 const x=await fixture(n),y=await run(x),c=y.conditions[0],count=x.project.spaces.length;
 assert.equal(c.coverage.expectedRooms,count);assert.equal(c.coverage.hvacCandidates,count);assert.equal(c.coverage.drainagePathsCalculated,count);
 c.roomRows.forEach((r,i)=>{near(r.sensibleW,720+8*i);near(r.drainageFlowM3s,.0001);near(r.drainagePath[0].capacityM3s,Math.PI*.2**2/8*(.2/4)**(2/3)*Math.sqrt(.01)/.013);assert.equal(r.fireStatus,'not-evaluated');});
 near(c.drainageBalanceResidualM3s,0);near(y.drainage.continuity.ledgers[0].totalOutletM3s,count*.0001);await verify(x,y);
 const mi=checkServiceIndex(y);assert.equal(file(y,'drainage-rooms.csv'),y.drainage.roomCSV);assert.equal(file(y,'drainage-nodes.csv'),y.drainage.nodeCSV);
 assert.equal(mi.files.find(f=>f.name==='drainage-nodes.csv').sourceInputSHA256,y.drainage.continuity.association.inputSHA256);
 const profiles=JSON.parse(file(y,'drainage-profile-index.json'));assert.equal(profiles.index.length,n);
 for(const d of profiles.index){assert.equal(d.plottedObjectIds.length,1);assert.ok(file(y,d.name).includes('AC10'));}
 const changedFile=structuredClone(y);changedFile.files.find(f=>f.name===profiles.index[0].name).content+='altered';await assert.rejects(verify(x,changedFile),/altered/);
 if(process.env.MEP_SERVICE_EXPORT_DIR){const dir=process.env.MEP_SERVICE_EXPORT_DIR+'/'+n;await mkdir(dir,{recursive:true});for(const f of y.files)await writeFile(dir+'/'+f.name,f.content);}
 console.log(JSON.stringify({levels:n,serviceFiles:mi.files.length,profiles:profiles.index.length}));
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

// Explicit fire comparison conditions share identity, not assumed operating simultaneity.
async function withFire(n){
 const x=await fixture(n),p=x.project,b=p.buildings[0],nodes=[{id:'FR',name:'Supply',kind:'reservoir',elevationM:0,headM:38,source:S}],positions=[{nodeId:'FR',buildingId:b.id,positionM:[b.x,b.y,0],source:S}],links=[],bindings=[],outlets=[],outletLevels=[],roomServices=[];
 p.bim.systems.push({id:'F',name:'Fire water',discipline:'plumbing',description:S});
 for(const [i,l] of p.levels.entries()){
  const r=p.spaces.find(v=>v.levelId===l.id),px=r.x+r.width/2,py=r.y+r.depth/2,z=l.elevation+2,nodeId='FN'+i,linkId='FL'+i,objectId='FP'+i,outletId='FO'+i;
  nodes.push({id:nodeId,name:nodeId,kind:'junction',elevationM:z,demandM3S:0,minimumPressurePa:0,maximumPressurePa:1e6,limitSource:S,emitter:null,source:S});
  positions.push({nodeId,buildingId:b.id,positionM:[b.x+px,b.y+py,z],source:S});
  links.push({id:linkId,name:linkId,kind:'pipe',from:'FR',to:nodeId,lengthM:99,diameterM:.1,roughnessM:0,minorLossCoefficient:0,maxVelocityMS:3,source:S});
  p.bim.elements.push({id:objectId,name:objectId,category:'pipe',levelId:l.id,systemId:'F',geometry:{kind:'segment',section:'circle',start:[0,0,-l.elevation],end:[px,py,2],diameter:.03,wallThickness:.005}});
  bindings.push({linkId,objectId,direction:'start-to-end',source:S});outlets.push({id:outletId,nodeId,emitter:{coefficientM3SPerHeadPower:.000005,exponent:.5,thresholdHeadM:0,source:S},minimumFlowM3S:.00001,minimumPressurePa:100000,limitSource:S});outletLevels.push({outletId,levelId:l.id,source:S});
  // Only a subset has a declared service. Others intentionally remain unresolved.
  roomServices.push({spaceId:r.id,applicability:'required',source:S,outletIds:[outletId]});
 }
 x.project=normalizeBuildingProject(p);x.expectedProjectSHA256=await hashJSON(x.project);
 x.fireConditions=[{conditionId:'base',conditionSource:S,routes:{systemId:'F',serviceSource:S,endpointToleranceM:1e-6,nodes:positions,links:bindings,reviewInput:{fireInput:{network:{basis:{source:S},fluid:{densityKgM3:1000,dynamicViscosityPaS:.02,gravityMS2:9.81,source:S},solver:{maximumIterations:150,flowToleranceM3S:1e-12,headToleranceM:1e-8},nodes,links},supply:{nodeId:'FR',availableUsableVolumeM3:200,maximumSupplyFlowM3S:.05,source:S},outlets,scenarios:[{id:'fire-all',activeOutletIds:outlets.map(o=>o.id),durationS:1800,source:S}]},outletLevels}},roomServices}];
 return x;
}
for(const n of [2,4])test(`${n} levels: real fire hydraulic coverage joins HVAC and drainage without assumed simultaneity`,async()=>{
 const x=await withFire(n),a=await run(x),c=a.conditions[0],count=x.project.spaces.length;
 assert.equal(c.coverage.hvacCandidates,count);assert.equal(c.coverage.drainagePathsCalculated,count);assert.equal(c.coverage.fireCheckedRooms,n);assert.equal(c.coverage.fireUnresolvedSpaceIds.length,count-n);assert.equal(c.coverage.unresolvedSpaceIds.length,count-n);assert.equal(c.fireSystemStatus,'requires-review');assert.equal(a.wholeBuildingMEPVerified,false);
 const selected=c.roomRows.filter(r=>r.fireStatus==='checked-given-inputs');
 const expected=[];
 for(const r of selected){const i=x.project.levels.findIndex(l=>l.id===r.levelId),l=x.project.levels[i],space=x.project.spaces.find(s=>s.id===r.spaceId),z=l.elevation+2,L=Math.hypot(space.x+space.width/2,space.y+space.depth/2,z),B=128*.02*L/(1000*9.81*Math.PI*.02**4),k=.000005,q=2*(38-z)/(B+Math.sqrt(B*B+4*(38-z)/k**2));near(r.fireChecks[0].scenarios[0].flowM3S,q);assert.ok(Math.abs(r.fireChecks[0].scenarios[0].pressurePa-(q/k)**2*9810)<.01);expected.push(q);}
 const mi=checkServiceIndex(a);for(const f of a.fire[0].receipt.files)assert.equal(file(a,'fire-1-'+f.name),f.content);assert.ok(mi.files.some(f=>f.scope==='fire-water'));
 await verify(x,a);
 const missing=structuredClone(x);missing.fireConditions[0].roomServices.shift();const m=(await run(missing)).conditions[0];assert.equal(m.coverage.fireCheckedRooms,n-1);assert.equal(m.coverage.fireUnresolvedSpaceIds.length,count-n+1);assert.deepEqual(m.roomRows.slice(1),c.roomRows.slice(1));
 const change=structuredClone(x);change.project.bim.elements.find(e=>e.id==='FP0').geometry.diameter=.025;change.project.revision++;change.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(change.project));const changed=(await run(change)).conditions[0];assert.ok(changed.roomRows[0].fireChecks[0].scenarios[0].flowM3S<selected[0].fireChecks[0].scenarios[0].flowM3S);assert.deepEqual(changed.roomRows.slice(1),c.roomRows.slice(1));await assert.rejects(verify(change,a),/stale/);
 const separate=structuredClone(x);separate.fireConditions[0].conditionId='fire-only';const sep=await run(separate);assert.equal(sep.conditions.length,2);assert.equal(sep.conditions[0].roomRows[0].fireStatus,'not-submitted');assert.equal(sep.conditions[1].roomRows[0].hvacStatus,'not-submitted');
 const duplicate=structuredClone(x);duplicate.fireConditions.push(duplicate.fireConditions[0]);await assert.rejects(run(duplicate),/duplicate fire condition/);
 const forged=structuredClone(a);forged.conditions[0].roomRows[0].fireChecks[0].scenarios[0].flowM3S=0;await assert.rejects(verify(x,forged),/altered/);
 console.log(JSON.stringify({levels:n,rooms:count,fireChecked:n,unresolved:count-n,flowM3s:selected.map(r=>r.fireChecks[0].scenarios[0].flowM3S),referenceM3s:expected,changedFlowM3s:changed.roomRows[0].fireChecks[0].scenarios[0].flowM3S,unchanged:count-1,missingChecked:m.coverage.fireCheckedRooms}));
});

const example=id=>structuredClone(listMepSystemDesignTools().find(t=>t.id===id).inputExample);
async function withNetwork(n){
 const x=await withFire(n),p=x.project;
 p.bim.systems.push({id:'NET',name:'Network',discipline:'electrical'},{id:'POWER',name:'Normal AC',discipline:'electrical'});
 const networkInput=example('intelligent.network-capacity'),[core,edge]=networkInput.switches;
 core.interSwitchPorts=n+1;edge.poeBudgetW=300;edge.uplinkCapacityMbps=1000;
 networkInput.switches=[core];networkInput.devices=[];
 networkInput.ups.ratedPowerW=5000;networkInput.ups.ratedVA=6000;networkInput.ups.batteryNominalWh=10000;networkInput.storage.usableCapacityTB=100;
 const add=(id,s,z,systemId='NET')=>p.bim.elements.push({id,name:id,category:'equipment',systemId,levelId:s.levelId,phase:'new',geometry:{kind:'box',x:s.x+s.width/2-.1,y:s.y+s.depth/2-.1,z,width:.2,depth:.2,height:.1,rotation:0}});
 const rooms=p.spaces.filter(s=>s.programId!==null);add(core.id,rooms[0],.3);add('UPS-AC',rooms[0],.9,'POWER');
 for(const l of p.levels){const s=rooms.find(r=>r.levelId===l.id),id='SW-'+l.id;networkInput.switches.push({...edge,id,parentSwitchId:core.id});add(id,s,.6);}
 const roomServices=p.spaces.map((s,i)=>{if(s.programId===null)return {spaceId:s.id,applicability:'not-applicable',source:S,endpointIds:[]};const id='EP-'+i;add(id,s,1.6);networkInput.devices.push({id,name:id,switchId:'SW-'+s.levelId,portCount:1,poweredPortCount:1,poeAllocationPerPortW:8+i%4,localInputPowerW:0,upstreamBandwidthMbps:3,recordingBitrateMbps:2,recordingFraction:.5,source:S});return {spaceId:s.id,applicability:'required',source:S,endpointIds:[id]};});
 const distributionInput=example('electrical.distribution-tree');distributionInput.source.phase=n===2?'single-phase':'three-phase-balanced';distributionInput.source.voltageV=n===2?230:400;distributionInput.circuits[1].loads=[{id:'UPS-AC-LOAD',name:'UPS AC',installedRealPowerW:0,coincidentFactor:1,powerFactor:.9,reactiveMode:'lagging',source:S}];distributionInput.circuits[2].loads[0].installedRealPowerW=1000;
 x.project=normalizeBuildingProject(p);x.expectedProjectSHA256=await hashJSON(x.project);
 x.networkConditions=[{conditionId:'base',conditionSource:S,systemId:'NET',systemSource:S,roomServices,networkInput,ups:{distributionInput,backgroundSource:S,binding:{upsEquipmentId:'UPS-AC',circuitId:'A',loadId:'UPS-AC-LOAD',incrementalAcEfficiency:.9,noLoadAcW:12,chargingAcW:80,source:S}}}];return x;
}
for(const n of [2,4])test(n+' levels: live network and normal UPS AC join the same room matrix',async()=>{
 const x=await withNetwork(n),a=await run(x),c=a.conditions[0],ni=x.networkConditions[0].networkInput,count=x.project.spaces.length;
 const required=x.networkConditions[0].roomServices.filter(r=>r.applicability==='required').length;
 assert.equal(c.coverage.expectedRooms,count);assert.equal(c.coverage.hvacCandidates,count);assert.equal(c.coverage.drainagePathsCalculated,count);assert.equal(c.coverage.fireCheckedRooms,n);assert.equal(c.coverage.networkMappedRooms,required);assert.equal(c.coverage.networkNotApplicable,count-required);assert.equal(c.coverage.networkUnresolvedSpaceIds.length,0);assert.equal(c.networkDeclaredCoverageComplete,true);
 const out=ni.switches.reduce((sum,s)=>sum+s.baseInputPowerW+ni.devices.filter(d=>d.switchId===s.id).reduce((v,d)=>v+d.poweredPortCount*d.poeAllocationPerPortW,0)/s.poeSupplyEfficiency,0),ac=out/.9+92;
 near(c.upsDuty.outputW,out);near(c.upsDuty.inputW,ac);near(a.network[0].ups.distribution.results.source.realPowerW,ac+1000);near(a.network[0].ups.distribution.results.circuits.find(v=>v.id==='A').currentA,ac/.9/(n===2?230:400*Math.sqrt(3)));
 assert.ok(c.roomRows.every(r=>r.powerStatus==='not-evaluated'));assert.equal(a.wholeBuildingMEPVerified,false);await verify(x,a);
 checkServiceIndex(a);const exportedNetwork=JSON.parse(file(a,'network-1-system.json')),exportedUps=JSON.parse(file(a,'network-1-ups-system.json'));
 assert.deepEqual(exportedNetwork.tables,a.network[0].receipt.network.tables);assert.deepEqual(exportedUps.diagrams,a.network[0].ups.distribution.diagrams);near(exportedUps.results.source.realPowerW,ac+1000);
 const target=x.networkConditions[0].roomServices.find(r=>r.applicability==='required'),changed=structuredClone(x);changed.networkConditions[0].networkInput.devices.find(d=>d.id===target.endpointIds[0]).poeAllocationPerPortW+=5;const b=(await run(changed)).conditions[0];
 near(b.upsDuty.inputW-ac,5/.8/.9);assert.deepEqual(b.roomRows.filter(r=>r.spaceId!==target.spaceId),c.roomRows.filter(r=>r.spaceId!==target.spaceId));await assert.rejects(verify(changed,a),/stale/);
 const missing=structuredClone(x);missing.networkConditions[0].roomServices=missing.networkConditions[0].roomServices.filter(r=>r.spaceId!==target.spaceId);const m=(await run(missing)).conditions[0];assert.equal(m.coverage.networkUnresolvedSpaceIds.length,1);assert.equal(m.upsSystemStatus,'blocked-network-coverage');assert.equal(m.upsDuty,null);assert.deepEqual(m.roomRows.filter(r=>r.spaceId!==target.spaceId),c.roomRows.filter(r=>r.spaceId!==target.spaceId));
 const low=structuredClone(x);low.networkConditions[0].networkInput.ups.batteryNominalWh=1;const l=(await run(low)).conditions[0];assert.equal(l.networkConditionalChecksPassed,false);assert.equal(l.upsDistributionCalculationScope,'declared-input-diagnostic-only');near(l.upsDuty.inputW,ac);assert.equal(l.coverage.networkUnresolvedSpaceIds.length,0);
 const separate=structuredClone(x);separate.networkConditions[0].conditionId='normal-ac';const sep=await run(separate);assert.equal(sep.conditions[0].roomRows[0].networkStatus,'not-submitted');assert.equal(sep.conditions[1].roomRows[0].fireStatus,'not-submitted');
 const duplicate=structuredClone(x);duplicate.networkConditions.push(duplicate.networkConditions[0]);await assert.rejects(run(duplicate),/duplicate network condition/);
 const forged=structuredClone(a);forged.conditions[0].upsDuty.inputW++;await assert.rejects(verify(x,forged),/altered/);
 console.log(JSON.stringify({levels:n,rooms:count,mapped:required,notApplicable:count-required,outputW:out,inputW:ac,changedInputW:b.upsDuty.inputW,missing:m.coverage.networkUnresolvedSpaceIds,unchanged:count-1}));
});

async function withPower(n){
 const x=await withNetwork(n),p=x.project;
 p.bim.systems.push({id:'ROOM-PWR',name:'Room electrical scenario',discipline:'electrical',description:S});
 const distributionInput=example('electrical.distribution-tree');
 distributionInput.source.phase=n===2?'single-phase':'three-phase-balanced';distributionInput.source.voltageV=n===2?230:400;
 for(const c of distributionInput.circuits)c.loads=[];
 const roomServices=p.spaces.map((s,i)=>{
  const equipmentId='EQ-PWR-'+i,loadId='LD-PWR-'+i;
  p.bim.elements.push({id:equipmentId,name:equipmentId,category:'equipment',systemId:'ROOM-PWR',levelId:s.levelId,phase:'new',geometry:{kind:'box',x:s.x+s.width/2-.1,y:s.y+s.depth/2-.1,z:.2,width:.2,depth:.2,height:.1,rotation:0}});
  distributionInput.circuits[1+i%2].loads.push({id:loadId,name:loadId,installedRealPowerW:100+10*i,coincidentFactor:.5,powerFactor:1,reactiveMode:'lagging',source:S});
  return {spaceId:s.id,applicability:'required',source:S,bindings:[{equipmentId,loadId,source:S}]};
 });
 x.project=normalizeBuildingProject(p);x.expectedProjectSHA256=await hashJSON(x.project);
 x.powerConditions=[{conditionId:'base',conditionSource:S,systemId:'ROOM-PWR',systemSource:S,roomServices,distributionInput,backgroundLoads:[]}];
 return x;
}
for(const n of [2,4])test(n+' levels: explicit room power load and distribution association joins existing matrix',async()=>{
 const x=await withPower(n),a=await run(x),c=a.conditions[0],count=x.project.spaces.length;
 const expected=50*count+2.5*count*(count-1);
 assert.equal(c.coverage.powerMappedRooms,count);assert.equal(c.coverage.powerUnresolvedSpaceIds.length,0);assert.equal(c.powerDeclaredCoverageComplete,true);
 near(c.roomRows.reduce((sum,r)=>sum+r.powerRealW,0),expected);
 near(a.power[0].receipt.distribution.results.source.realPowerW,expected);
 near(a.power[0].receipt.distribution.results.source.apparentPowerVA,expected);
 near(a.power[0].receipt.distribution.results.source.currentA,expected/(n===2?230:400*Math.sqrt(3)));
 assert.equal(a.wholeBuildingMEPVerified,false);await verify(x,a);
 const mi=checkServiceIndex(a),exportedPower=JSON.parse(file(a,'power-1-system.json'));assert.deepEqual(exportedPower.quantities,a.power[0].receipt.distribution.quantities);near(exportedPower.results.source.realPowerW,expected);
 console.log(JSON.stringify({levels:n,allServiceFiles:mi.files.length,allDeliveryFiles:a.files.length,roomPowerW:exportedPower.results.source.realPowerW}));
 const changed=structuredClone(x);changed.powerConditions[0].distributionInput.circuits[1].loads[0].installedRealPowerW+=20;
 const b=await run(changed),br=b.conditions[0].roomRows;
 near(b.power[0].receipt.distribution.results.source.realPowerW,expected+10);near(br[0].powerRealW,c.roomRows[0].powerRealW+10);
 assert.deepEqual(br.slice(1),c.roomRows.slice(1));await assert.rejects(verify(changed,a),/stale/);
 const missing=structuredClone(x);missing.powerConditions[0].roomServices.shift();
 const m=(await run(missing)).conditions[0];assert.equal(m.roomRows[0].powerStatus,'blocked');assert.equal(m.roomRows[0].powerRealW,null);assert.equal(m.powerDeclaredCoverageComplete,false);assert.equal(m.powerCalculationScope,'declared-input-diagnostic-only');assert.deepEqual(m.roomRows.slice(1),c.roomRows.slice(1));
 const moved=structuredClone(x),e=moved.project.bim.elements.find(v=>v.id==='EQ-PWR-0');e.geometry.x+=1000;moved.project.revision++;moved.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(moved.project));
 const z=(await run(moved)).conditions[0];assert.equal(z.roomRows[0].powerStatus,'blocked');assert.deepEqual(z.roomRows.slice(1),c.roomRows.slice(1));await assert.rejects(verify(moved,a),/stale/);
 const duplicate=structuredClone(x);duplicate.powerConditions[0].roomServices[1].bindings[0].loadId='LD-PWR-0';await assert.rejects(run(duplicate),/duplicate load/);
 const separated=structuredClone(x);separated.powerConditions[0].conditionId='room-power-only';const sep=await run(separated);assert.equal(sep.conditions[0].roomRows[0].powerStatus,'not-submitted');assert.equal(sep.conditions[1].roomRows[0].networkStatus,'not-submitted');
 const forged=structuredClone(a);forged.conditions[0].roomRows[0].powerRealW++;await assert.rejects(verify(x,forged),/altered/);
 console.log(JSON.stringify({levels:n,rooms:count,expectedW:expected,actualW:a.power[0].receipt.distribution.results.source.realPowerW,actualA:a.power[0].receipt.distribution.results.source.currentA,changedW:b.power[0].receipt.distribution.results.source.realPowerW,unaffected:count-1}));
});

import './room-opening-mep-coverage.test.mjs';

for(const n of [2,4])test(n+' levels: same-source declared service matrix and native budget review',async()=>{
 const x=await withPower(n),source=S,rate=20;
 const declared={D:{discipline:'plumbing',rate},F:{discipline:'fire',rate:35},NET:{discipline:'low-voltage',rate:70},POWER:{discipline:'electrical',rate:100},'ROOM-PWR':{discipline:'electrical',rate:55}};
 const items=x.project.bim.elements.filter(e=>e.id!=='EQ-PWR-0').map(e=>({objectId:e.id,discipline:declared[e.systemId].discipline,ownershipSource:source,measurementBasis:e.category==='pipe'?'synthetic centreline pipe body':'synthetic equipment count',unitRate:e.id==='P1'?null:declared[e.systemId].rate,priceSource:e.id==='P1'?'':source,priceDate:e.id==='P1'?null:'2027-01-01'}));
 const expectedCost=x.project.bim.elements.filter(e=>!['P1','EQ-PWR-0'].includes(e.id)).reduce((sum,e)=>sum+declared[e.systemId].rate*(e.category==='pipe'?Math.hypot(...e.geometry.start.map((v,i)=>v-e.geometry.end[i])):1),0);
 x.nativeBudgetConditions=[{conditionId:'base',items}];
 const original=await hashJSON(x),a=await run(x),c=a.conditions[0],q=a.nativeBudget;
 assert.equal(await hashJSON(x),original);assert.equal(q.association.projectSHA256,a.association.projectSHA256);assert.equal(q.association.sourceRevision,a.association.sourceRevision);
 const length=Math.hypot(10,.1);near(q.budget.knownCost,expectedCost);assert.equal(q.budget.totalCost,null);
 assert.equal(q.quantityRows.find(r=>r.objectId==='P1').cost,null);assert.deepEqual(q.quantityRows.filter(r=>r.issues.includes('missing-ownership')).map(r=>r.objectId),['EQ-PWR-0']);assert.equal(q.quantityRows.find(r=>r.objectId==='P0').discipline,'plumbing');assert.equal(q.quantityRows.find(r=>r.objectId==='FP0').discipline,'fire');
 assert.deepEqual(JSON.parse(file(a,'native-mep-budget-review.json')),q);assert.equal(file(a,'native-mep-budget-quantities.csv'),q.quantityCSV);
 const index=checkServiceIndex(a),entries=index.files.filter(v=>v.scope==='native-mep-budget-review');assert.equal(entries.length,2);assert.ok(entries.every(v=>v.sourceInputSHA256===q.association.inputSHA256&&v.conditionIds.length===1&&v.conditionIds[0]==='base'));
 assert.equal(a.wholeBuildingMEPVerified,false);assert.equal(q.engineeringApproved,false);assert.equal(c.coverage.powerMappedRooms,c.coverage.expectedRooms);assert.equal(c.coverage.drainagePathsCalculated,c.coverage.expectedRooms);assert.equal(c.coverage.fireCheckedRooms,n);assert.ok(c.coverage.networkMappedRooms>0);near(c.drainageBalanceResidualM3s,0);await verify(x,a);
 const {runRoomMepProductionTool,ROOM_MEP_TOOL}=await import('../../dist/core/project-tasks/room-mep-production.js');const tool=await runRoomMepProductionTool(ROOM_MEP_TOOL,x);assert.equal(tool.status,'requires-correction');assert.equal(tool.results.serviceFiles.find(f=>f.name==='native-mep-budget-review.json').content,file(a,'native-mep-budget-review.json'));assert.equal(tool.results.serviceFiles.find(f=>f.name==='native-mep-budget-quantities.csv').content,q.quantityCSV);
 const next=structuredClone(x),pipe=next.project.bim.elements.find(e=>e.id==='P0');pipe.geometry.end[0]+=2;next.drainage.topology.nodes.find(v=>v.nodeId==='O0').positionM[0]+=2;next.project.revision++;next.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(next.project));
 const b=await run(next),d=b.conditions[0],delta=rate*(Math.hypot(12,.1)-length);near(b.nativeBudget.budget.knownCost-q.budget.knownCost,delta);assert.equal(b.nativeBudget.budget.totalCost,null);
 const row=c.roomRows.find(r=>r.drainagePath.some(p=>p.objectId==='P0')),after=d.roomRows.find(r=>r.spaceId===row.spaceId);
 near(after.drainagePath[0].capacityM3s,row.drainagePath[0].capacityM3s*Math.sqrt(10/12));near(d.drainageBalanceResidualM3s,0);
 assert.deepEqual(d.roomRows.filter(r=>r.levelId!==row.levelId),c.roomRows.filter(r=>r.levelId!==row.levelId));
 assert.deepEqual(b.nativeBudget.quantityRows.filter(r=>r.objectId!=='P0'),q.quantityRows.filter(r=>r.objectId!=='P0'));
 await assert.rejects(verify(next,a),/stale/);await verify(next,b);checkServiceIndex(b);
 const missing=structuredClone(x);missing.nativeBudgetConditions[0].items.find(v=>v.objectId==='P0').unitRate=null;const m=await run(missing);assert.equal(m.nativeBudget.quantityRows.find(r=>r.objectId==='P0').cost,null);assert.deepEqual(m.conditions,a.conditions);near(m.nativeBudget.budget.knownCost,q.budget.knownCost-length*rate);
 const multi=structuredClone(x),alternative=structuredClone(multi.powerConditions[0]);alternative.conditionId='alternative';multi.powerConditions.push(alternative);multi.nativeBudgetConditions.push({conditionId:'alternative',items:structuredClone(items)});const repeated=await run(multi);near(repeated.nativeBudget.budget.knownCost,expectedCost);assert.equal(repeated.nativeBudget.quantityRows.length,q.quantityRows.length);assert.deepEqual(repeated.nativeBudget.quantityRows.find(v=>v.objectId==='P0').conditionIds,['base','alternative']);
 const conflict=structuredClone(multi);conflict.nativeBudgetConditions[1].items.find(v=>v.objectId==='P0').unitRate+=1;await assert.rejects(run(conflict),/conflicting ownership or rate/);
 const wrong=structuredClone(x);wrong.nativeBudgetConditions[0].conditionId='unrelated';await assert.rejects(run(wrong),/not in service matrix/);
 const bad=structuredClone(b);bad.files.find(v=>v.name==='native-mep-budget-review.json').content=file(a,'native-mep-budget-review.json');await assert.rejects(verify(next,bad),/altered/);
 assert.equal(await hashJSON(x),original);
 console.log(JSON.stringify({levels:n,rooms:c.coverage.expectedRooms,fire:c.coverage.fireCheckedRooms,network:c.coverage.networkMappedRooms,power:c.coverage.powerMappedRooms,inventory:q.quantityRows.length,unowned:q.quantityRows.filter(r=>r.issues.includes('missing-ownership')).length,knownCost:q.budget.knownCost,afterCost:b.nativeBudget.budget.knownCost,delta,unaffectedBudget:q.quantityRows.length-1,unaffectedRooms:c.roomRows.filter(r=>r.levelId!==row.levelId).length,capacityBefore:row.drainagePath[0].capacityM3s,capacityAfter:after.drainagePath[0].capacityM3s,totalCost:null,files:entries.length,drainageBalance:d.drainageBalanceResidualM3s}));
});


for(const [use,n,width,depth,oldRate,newRate] of [['residential',2,30,20,800,1250],['office',3,36,24,1700,2350]])test(`${use}: native equipment type quotation replay isolates stale price`,async()=>{
 const {buildNativeMepQuantityBudget:budget,verifyNativeMepQuantityBudget:verifyBudget}=await import('../../dist/core/plumbing/room-mep-quantity-budget.js');
 const p=createBuildingProject({name:'Synthetic '+use,floorCount:n,width,depth});p.brief.use=use;p.schemaVersion=2;p.bim=emptyBimData();
 p.bim.systems.push({id:'HV',name:'HVAC',discipline:'mechanical',description:S});
 p.bim.types.push({id:'small',name:'Synthetic small terminal',category:'equipment'},{id:'large',name:'Synthetic large terminal',category:'equipment'},{id:'other',name:'Unrelated terminal',category:'equipment'});
 for(const [i,l] of p.levels.entries())p.bim.elements.push({id:'E'+i,name:'Terminal '+i,category:'equipment',typeId:i===0?'small':'other',systemId:'HV',levelId:l.id,geometry:{kind:'box',x:2+i,y:2,z:2,width:.6+i*.1,depth:.35,height:.25,rotation:0}});
 const project=normalizeBuildingProject(p),pin=async(project,typeId)=>({typeId,typeSHA256:await hashJSON(project.bim.types.find(t=>t.id===typeId))});
 const items=[];for(const e of project.bim.elements)items.push({objectId:e.id,discipline:'hvac',ownershipSource:S,measurementBasis:'native device count',unitRate:e.id==='E0'?oldRate:300,priceSource:S,priceDate:'2027-01-01',equipmentTypePin:await pin(project,e.typeId)});
 const raw={project,expectedProjectSHA256:await hashJSON(project),conditions:[{conditionId:'summer',items},{conditionId:'winter',items:structuredClone(items)}]},snapshot=await hashJSON(raw),row=(r,id='E0')=>r.quantityRows.find(x=>x.objectId===id);
 const a=await budget(raw);assert.equal(a.budget.knownCost,oldRate+(n-1)*300);assert.equal(row(a).equipmentTypeReview.status,'matched');assert.equal(row(a).quantity,1);assert.equal(a.quantityRows.length,n);
 const edited=structuredClone(raw);edited.project.bim.elements[0].typeId='large';edited.project.bim.elements[0].geometry.width=.95;edited.project.revision++;edited.project=normalizeBuildingProject(edited.project);edited.expectedProjectSHA256=await hashJSON(edited.project);
 const b=await budget(edited);assert.equal(row(b).quantity,1);assert.equal(row(b).cost,null);assert.equal(row(b).unitRate,null);assert.equal(row(b).equipmentTypeReview.status,'stale');assert.ok(row(b).issues.includes('stale-equipment-type-quote'));assert.equal(b.budget.knownCost,(n-1)*300);assert.equal(b.budget.totalCost,null);assert.deepEqual(b.quantityRows.slice(1),a.quantityRows.slice(1));await assert.rejects(verifyBudget(edited,a),/stale or altered/);
 for(const c of edited.conditions){const v=c.items[0];v.equipmentTypePin=await pin(edited.project,'large');v.unitRate=newRate;}
 const c=await budget(edited);assert.equal(row(c).cost,newRate);assert.equal(row(c).equipmentTypeReview.status,'matched');assert.equal(c.budget.knownCost-a.budget.knownCost,newRate-oldRate);assert.deepEqual(c.quantityRows.slice(1),a.quantityRows.slice(1));assert.equal(c.budget.totalCost,null);await verifyBudget(edited,c);
 const changed=structuredClone(edited);changed.project.bim.types.find(t=>t.id==='large').description='Changed synthetic catalogue revision';changed.project.revision++;changed.project=normalizeBuildingProject(changed.project);changed.expectedProjectSHA256=await hashJSON(changed.project);const d=await budget(changed);assert.equal(row(d).cost,null);assert.equal(row(d).equipmentTypeReview.status,'stale');assert.equal(row(d).quantity,1);
 const missing=structuredClone(edited);for(const x of missing.conditions)x.items[0].unitRate=null;assert.equal(row(await budget(missing)).cost,null);
 const conflict=structuredClone(edited);conflict.conditions[1].items[0].equipmentTypePin=items[0].equipmentTypePin;await assert.rejects(budget(conflict),/conflicting ownership or rate/);
 const malformed=structuredClone(edited);malformed.conditions[0].items[0].equipmentTypePin.typeSHA256='bad';await assert.rejects(budget(malformed),/invalid equipment type digest/);
 assert.match(c.quantityCSV,/equipmentTypeStatus/);assert.equal(await hashJSON(raw),snapshot);
 console.log(JSON.stringify({use,levels:n,objects:n,oldCost:a.budget.knownCost,staleCost:b.budget.knownCost,newCost:c.budget.knownCost,delta:newRate-oldRate,unaffected:n-1,quantity:row(c).quantity,totalCost:null}));
});
