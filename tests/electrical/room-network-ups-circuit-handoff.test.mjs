import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {listMepSystemDesignTools} from '../../dist/core/mep-system-design.js';
import {buildRoomNetworkCoverage as net} from '../../dist/core/intelligent/room-network-coverage.js';
import {buildRoomNetworkUpsCircuitHandoff as build,verifyRoomNetworkUpsCircuitHandoff as verify} from '../../dist/core/electrical/room-network-ups-circuit-handoff.js';
const S='independent synthetic AC operating condition only';
const example=id=>listMepSystemDesignTools().find(t=>t.id===id).inputExample;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
async function fixture(n,w,d){
 const project=createBuildingProject({floorCount:n,width:w,depth:d});project.schemaVersion=2;project.bim=emptyBimData();
 project.bim.systems.push({id:'NET',name:'network',discipline:'electrical'},{id:'POWER',name:'AC supply',discipline:'electrical'});
 const networkInput=example('intelligent.network-capacity'),[core,edge]=networkInput.switches;core.interSwitchPorts=n+1;edge.poeBudgetW=300;edge.uplinkCapacityMbps=1000;networkInput.switches=[core];networkInput.devices=[];
 networkInput.ups.ratedPowerW=5000;networkInput.ups.ratedVA=6000;networkInput.ups.batteryNominalWh=10000;networkInput.storage.usableCapacityTB=100;
 const add=(id,s,z,systemId='NET')=>project.bim.elements.push({id,name:id,category:'equipment',systemId,levelId:s.levelId,phase:'new',geometry:{kind:'box',x:s.x+s.width/2-.1,y:s.y+s.depth/2-.1,z,width:.2,depth:.2,height:.1,rotation:0}});
 const rooms=project.spaces.filter(s=>s.programId!==null),first=rooms[0];add(core.id,first,.3);add('UPS-AC',first,.9,'POWER');
 for(const l of project.levels){const s=rooms.find(r=>r.levelId===l.id),id='SW-'+l.id;networkInput.switches.push({...edge,id,parentSwitchId:core.id});add(id,s,.6);}
 const roomServices=project.spaces.map((s,i)=>{if(s.programId===null)return {spaceId:s.id,applicability:'not-applicable',source:S,endpointIds:[]};const id='EP-'+i;add(id,s,1.6);networkInput.devices.push({id,name:id,switchId:'SW-'+s.levelId,portCount:1,poweredPortCount:1,poeAllocationPerPortW:8+i%4,localInputPowerW:0,upstreamBandwidthMbps:3,recordingBitrateMbps:2,recordingFraction:.5,source:S});return {spaceId:s.id,applicability:'required',source:S,endpointIds:[id]};});
 const expectedProjectSHA256=await hashJSON(normalizeBuildingProject(project)),ni={project,expectedProjectSHA256,systemId:'NET',systemSource:S,roomServices,networkInput};
 const distributionInput=example('electrical.distribution-tree');distributionInput.source.phase=n===2?'single-phase':'three-phase-balanced';distributionInput.source.voltageV=n===2?230:400;distributionInput.circuits[1].loads=[{id:'UPS-AC-LOAD',name:'UPS AC',installedRealPowerW:0,coincidentFactor:1,powerFactor:.9,reactiveMode:'lagging',source:S}];distributionInput.circuits[2].loads[0].installedRealPowerW=1000;
 return {networkInput:ni,networkReceipt:await net(ni),distributionInput,distributionProjectSHA256:expectedProjectSHA256,backgroundSource:S,binding:{upsEquipmentId:'UPS-AC',circuitId:'A',loadId:'UPS-AC-LOAD',incrementalAcEfficiency:.9,noLoadAcW:12,chargingAcW:80,source:S}};
}
for(const [n,w,d] of [[2,28,18],[4,34,22]])test('UPS normal AC handoff, independent power/VA/current and revision '+n+' floors',async()=>{
 const x=await fixture(n,w,d),original=JSON.stringify(x),a=await build(x),ni=x.networkInput.networkInput;
 const out=ni.switches.reduce((sum,s)=>sum+s.baseInputPowerW+ni.devices.filter(d=>d.switchId===s.id).reduce((v,d)=>v+d.poweredPortCount*d.poeAllocationPerPortW,0)/s.poeSupplyEfficiency,0),ac=out/.9+12+80;
 assert.equal(a.conditionalChecksPassed,true);near(a.duty.outputW,out);near(a.duty.inputW,ac);near(a.duty.inputVA,ac/.9);near(a.distribution.results.source.realPowerW,ac+1000);near(a.distribution.results.circuits.find(c=>c.id==='A').currentA,ac/.9/(n===2?230:400*Math.sqrt(3)));assert.equal(JSON.stringify(x),original);assert.deepEqual(await verify(x,a),a);
 const changed=structuredClone(x);changed.networkInput.networkInput.devices[0].poeAllocationPerPortW+=5;changed.networkReceipt=await net(changed.networkInput);const b=await build(changed);near(b.duty.inputW-ac,5/.8/.9);assert.deepEqual(b.distribution.results.circuits.find(c=>c.id==='B').realPowerW,a.distribution.results.circuits.find(c=>c.id==='B').realPowerW);await assert.rejects(()=>verify(changed,a),/stale or altered/);
 const missing=structuredClone(x);missing.networkInput.roomServices=missing.networkInput.roomServices.slice(1);missing.networkReceipt=await net(missing.networkInput);const m=await build(missing);assert.equal(m.status,'blocked-network-coverage');assert.equal(m.distribution,null);
 const mixed=structuredClone(x);mixed.distributionProjectSHA256='0'.repeat(64);await assert.rejects(()=>build(mixed),/mixed network/);
 const absent=structuredClone(x);delete absent.binding.chargingAcW;await assert.rejects(()=>build(absent),/charging AC W/);
 const occupied=structuredClone(x);occupied.distributionInput.circuits[1].loads[0].installedRealPowerW=1;await assert.rejects(()=>build(occupied),/zero load slot/);
 const duplicate=structuredClone(x);duplicate.distributionInput.circuits[2].loads[0].id=ni.devices[0].id;await assert.rejects(()=>build(duplicate),/duplicate downstream/);
 const removed=structuredClone(x);removed.networkInput.project.bim.elements.find(e=>e.id==='UPS-AC').phase='demolished';removed.networkInput.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(removed.networkInput.project));removed.distributionProjectSHA256=removed.networkInput.expectedProjectSHA256;removed.networkReceipt=await net(removed.networkInput);await assert.rejects(()=>build(removed),/distinct live/);
 const low=structuredClone(x);low.distributionInput.source.capacityVA=10;assert.equal((await build(low)).status,'requires-correction');
 for(const kind of ['storage','battery','missing+storage']){
  const z=structuredClone(x);if(kind==='battery')z.networkInput.networkInput.ups.batteryNominalWh=1;else z.networkInput.networkInput.storage.usableCapacityTB=.001;if(kind==='missing+storage')z.networkInput.roomServices=z.networkInput.roomServices.slice(1);z.networkReceipt=await net(z.networkInput);const r=await build(z);
  assert.equal(r.networkCapacityStatus,'requires-correction');assert.equal(r.conditionalChecksPassed,false);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
  if(kind==='missing+storage'){assert.equal(r.status,'blocked-network-coverage');assert.equal(r.duty,null);assert.equal(r.distribution,null);}else{assert.equal(r.status,'requires-correction');assert.equal(r.distributionCalculationScope,'declared-input-diagnostic-only');near(r.duty.inputW,ac);near(r.distribution.results.source.realPowerW,ac+1000);assert.match(r.files[0].content,/declared-input-diagnostic-only/);}
  await assert.rejects(()=>verify(z,a),/stale or altered/);assert.deepEqual(await verify(z,r),r);
 }
 const tampered=structuredClone(a);tampered.duty.inputW++;await assert.rejects(()=>verify(x,tampered),/stale or altered/);
 console.log(JSON.stringify({floors:n,rooms:x.networkReceipt.coverage.totalRooms,outputW:out,inputW:ac,afterInputW:b.duty.inputW,sourceW:a.distribution.results.source.realPowerW,currentA:a.distribution.results.circuits.find(c=>c.id==='A').currentA}));
});

for(const [n,w,d,use] of [[2,28,18,'residential'],[4,34,22,'office']])test('authored room geometry propagates through UPS AC handoff '+use,async()=>{
 const x=await fixture(n,w,d),ni=x.networkInput,p=ni.project;
 const target=ni.roomServices.find(r=>r.applicability==='required'),room=p.spaces.find(r=>r.id===target.spaceId),endpoint=p.bim.elements.find(e=>e.id===target.endpointIds[0]),g=endpoint.geometry;
 const initial=await build(x),roomId='AUTHORED-UPS-ROOM';
 if(use==='residential'){p.brief.use=use;p.id='synthetic-ups-residence';for(const s of [...p.spaces,...p.program])if(['office','meeting'].includes(s.kind)){s.kind='residential';s.name='Residential '+s.id;}}
 p.spaces=p.spaces.filter(r=>r.id!==room.id);
 p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[{id:roomId,name:'Independent authored room',levelId:room.levelId,kind:use==='residential'?'residential':room.kind,profile:[[room.x,room.y],[room.x+room.width,room.y],[room.x+room.width,room.y+room.depth],[room.x,room.y+room.depth]],holes:[]}],slabs:[],constraints:[]};
 target.spaceId=roomId;
 const refresh=async z=>{z.networkInput.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(z.networkInput.project));z.distributionProjectSHA256=z.networkInput.expectedProjectSHA256;z.networkReceipt=await net(z.networkInput);};
 await refresh(x);const original=JSON.stringify(x),a=await build(x),r=x.networkReceipt.roomRows.find(v=>v.spaceId===roomId);
 assert.equal(r.spaceSource,'native-authoring');assert.equal(r.status,'mapped-given-inputs');assert.equal(a.conditionalChecksPassed,true);assert.equal(x.networkReceipt.coverage.totalRooms,n===2?22:52);
 const out=ni.networkInput.switches.reduce((sum,s)=>sum+s.baseInputPowerW+ni.networkInput.devices.filter(d=>d.switchId===s.id).reduce((v,d)=>v+d.poweredPortCount*d.poeAllocationPerPortW,0)/s.poeSupplyEfficiency,0),ac=out/x.binding.incrementalAcEfficiency+x.binding.noLoadAcW+x.binding.chargingAcW;
 near(a.duty.inputW,ac);near(a.duty.inputW,initial.duty.inputW);near(a.distribution.results.source.realPowerW,ac+1000);near(a.distribution.results.circuits.find(c=>c.id==='A').currentA,ac/.9/(n===2?230:400*Math.sqrt(3)));
 assert.equal(JSON.stringify(x),original);await assert.rejects(()=>verify(x,initial),/stale or altered/);
 const y=structuredClone(x);y.networkInput.project.bim.authoring.rooms[0].holes=[[[g.x+.05,g.y+.05],[g.x+.15,g.y+.05],[g.x+.15,g.y+.15],[g.x+.05,g.y+.15]]];
 await assert.rejects(()=>build(y),/stale project/);await refresh(y);const b=await build(y);
 assert.equal(y.networkReceipt.coverage.blockedRooms,1);assert.equal(b.status,'blocked-network-coverage');assert.equal(b.duty,null);assert.equal(b.distribution,null);assert.equal(b.conditionalChecksPassed,false);assert.equal(b.readyForConstruction,false);
 assert.deepEqual(y.networkReceipt.roomRows.filter(v=>v.spaceId!==roomId),x.networkReceipt.roomRows.filter(v=>v.spaceId!==roomId));
 await assert.rejects(()=>verify(y,a),/stale or altered/);
 const mixed=structuredClone(y);mixed.distributionProjectSHA256=x.distributionProjectSHA256;await assert.rejects(()=>build(mixed),/mixed network/);
 const stale=structuredClone(y);stale.networkReceipt=x.networkReceipt;await assert.rejects(()=>build(stale),/stale or altered/);
 const repaired=structuredClone(y);repaired.networkInput.project.bim.authoring.rooms[0].holes=[];repaired.networkInput.networkInput.devices.find(d=>d.id===target.endpointIds[0]).poeAllocationPerPortW+=5;await refresh(repaired);
 const c=await build(repaired);assert.equal(c.conditionalChecksPassed,true);near(c.duty.inputW-ac,5/.8/.9);near(c.distribution.results.circuits.find(c=>c.id==='B').realPowerW,a.distribution.results.circuits.find(c=>c.id==='B').realPowerW);await assert.rejects(()=>verify(repaired,b),/stale or altered/);assert.deepEqual(await verify(repaired,c),c);
 console.log(JSON.stringify({use,floors:n,rooms:x.networkReceipt.coverage.totalRooms,blocked:y.networkReceipt.coverage.blockedRooms,unchangedRooms:x.networkReceipt.roomRows.length-1,outputW:out,inputW:ac,blockedStatus:b.status,repairedInputW:c.duty.inputW,currentA:a.distribution.results.circuits.find(c=>c.id==='A').currentA}));
});
