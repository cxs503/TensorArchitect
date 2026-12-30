import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {canonicalJSON} from '../../dist/core/production-data.js';
import {listMepSystemDesignTools} from '../../dist/core/mep-system-design.js';
import {buildRoomNetworkCoverage as build,verifyRoomNetworkCoverage as verify} from '../../dist/core/intelligent/room-network-coverage.js';
const S='independent synthetic declarations only';
const digest=p=>createHash('sha256').update(canonicalJSON(normalizeBuildingProject(p))).digest('hex');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
// Both the specialist guard and the shared kernel must reject an undeclared parent.
const rejectsParent=(parent,index=0)=>e=>e?.message==='unknown parent switch'||
 (e?.code==='invalid_input'&&((e.path===`input.switches.${index}.parentSwitchId`&&e.message===`input.switches.${index}.parentSwitchId：上游交换机不存在：${parent}`)||
 (e.path==='input.switches'&&e.message===`input.switches：上游节点不存在：${parent}`)));
function fixture(n,w,d){
 const project=createBuildingProject({floorCount:n,width:w,depth:d});project.schemaVersion=2;project.bim=emptyBimData();
 project.bim.systems.push({id:'NET',name:'synthetic network',discipline:'electrical'});
 const networkInput=listMepSystemDesignTools().find(x=>x.id==='intelligent.network-capacity').inputExample;
 const [core,edge]=networkInput.switches;core.interSwitchPorts=n+1;edge.poeBudgetW=300;edge.uplinkCapacityMbps=1000;networkInput.switches=[core];networkInput.devices=[];
 networkInput.ups.ratedPowerW=5000;networkInput.ups.ratedVA=6000;networkInput.ups.batteryNominalWh=10000;networkInput.storage.usableCapacityTB=100;
 const add=(id,s,z)=>project.bim.elements.push({id,name:id,category:'equipment',systemId:'NET',levelId:s.levelId,phase:'new',geometry:{kind:'box',x:s.x+s.width/2-.1,y:s.y+s.depth/2-.1,z,width:.2,depth:.2,height:.1,rotation:0}});
 const byLevel=new Map();for(const s of project.spaces.filter(s=>s.programId!==null))if(!byLevel.has(s.levelId))byLevel.set(s.levelId,s);
 add(core.id,[...byLevel.values()][0],.3);
 for(const [level,s] of byLevel){const id='SW-'+level;networkInput.switches.push({...edge,id,parentSwitchId:core.id});add(id,s,.6);}
 const roomServices=project.spaces.map((s,i)=>{
  if(s.programId===null)return {spaceId:s.id,applicability:'not-applicable',source:S,endpointIds:[]};
  const id='EP-'+i;add(id,s,1.6);networkInput.devices.push({id,name:id,switchId:'SW-'+s.levelId,portCount:1,poweredPortCount:1,poeAllocationPerPortW:8+i%4,localInputPowerW:0,upstreamBandwidthMbps:3+i%3,recordingBitrateMbps:2,recordingFraction:.5,source:S});
  return {spaceId:s.id,applicability:'required',source:S,endpointIds:[id]};
 });return {project,expectedProjectSHA256:digest(project),systemId:'NET',systemSource:S,roomServices,networkInput};
}
for(const [n,w,d] of [[2,28,18],[4,34,22]])test('declared room network capacity, independent energy and change '+n+' floors',async()=>{
 const x=fixture(n,w,d),original=JSON.stringify(x),a=await build(x),req=x.roomServices.filter(r=>r.applicability==='required'),net=x.networkInput;
 assert.equal(a.coverage.totalRooms,x.project.spaces.length);assert.equal(a.coverage.mappedRooms,req.length);assert.equal(a.conditionalChecksPassed,true);assert.equal(a.wholeBuildingNetworkVerified,false);assert.equal(JSON.stringify(x),original);
 const watts=net.switches.reduce((sum,s)=>sum+s.baseInputPowerW+net.devices.filter(d=>d.switchId===s.id).reduce((v,d)=>v+d.poweredPortCount*d.poeAllocationPerPortW,0)/s.poeSupplyEfficiency,0);
 const mbps=net.devices.reduce((v,d)=>v+d.upstreamBandwidthMbps,0),storage=net.devices.reduce((v,d)=>v+d.recordingBitrateMbps*d.recordingFraction,0)*net.storage.retentionDays*86400*1e6/8/1e12*net.storage.overheadFactor;
 near(a.network.results.ups.loadPowerW,watts);near(a.network.results.ups.runtimeHours,net.ups.batteryNominalWh*net.ups.usableFraction/(watts/net.ups.inverterEfficiency+net.ups.idleInputPowerW));near(a.network.results.storage.requiredStorageTB,storage);near(a.network.results.switches.find(s=>s.id===net.switches[0].id).upstreamMbps,mbps);assert.deepEqual(await verify(x,a),a);
 const target=req[0],y=structuredClone(x);y.networkInput.devices[0].poeAllocationPerPortW+=5;const b=await build(y);near(b.network.results.ups.loadPowerW-watts,5/net.switches[1].poeSupplyEfficiency);assert.deepEqual(b.roomRows.filter(r=>r.spaceId!==target.spaceId),a.roomRows.filter(r=>r.spaceId!==target.spaceId));await assert.rejects(()=>verify(y,a),/stale or altered/);
 const missing=structuredClone(x);missing.roomServices=missing.roomServices.filter(r=>r.spaceId!==target.spaceId);const m=await build(missing);assert.equal(m.coverage.blockedRooms,1);assert.equal(m.coverage.mappedRooms,req.length-1);assert.equal(m.conditionalChecksPassed,false);assert.equal(m.networkCalculationScope,'declared-input-diagnostic-only');
 const removed=structuredClone(x);removed.project.bim.elements.find(e=>e.id===target.endpointIds[0]).phase='demolished';await assert.rejects(()=>build(removed),/stale project/);removed.expectedProjectSHA256=digest(removed.project);assert.equal((await build(removed)).coverage.blockedRooms,1);
 const badSwitch=structuredClone(x);badSwitch.project.bim.elements.find(e=>e.id===net.switches[1].id).phase='demolished';badSwitch.expectedProjectSHA256=digest(badSwitch.project);const q=await build(badSwitch);assert.deepEqual(q.coverage.missingSwitchIds,[net.switches[1].id]);assert.equal(q.coverage.blockedRooms,net.devices.filter(d=>d.switchId===net.switches[1].id).length);
 const moved=structuredClone(x);moved.project.bim.elements.find(e=>e.id===target.endpointIds[0]).geometry.x+=100;moved.expectedProjectSHA256=digest(moved.project);assert.equal((await build(moved)).coverage.blockedRooms,1);
 const alias=structuredClone(x);alias.networkInput.devices[0].id+=' ';await assert.rejects(()=>build(alias),/noncanonical network object ID/);
 const duplicate=structuredClone(x);duplicate.roomServices.find(r=>r.spaceId===req[1].spaceId).endpointIds=target.endpointIds;await assert.rejects(()=>build(duplicate),/unknown or duplicate endpoint/);
 const low=structuredClone(x);low.networkInput.switches[1].poeBudgetW=1;const f=await build(low);assert.equal(f.declaredCoverageComplete,true);assert.equal(f.conditionalChecksPassed,false);assert.equal(f.network.status,'requires-correction');
 // The kernel's virtual root (including its collision-avoidance suffix) is not a BIM switch.
 const orphan=structuredClone(x);orphan.networkInput.switches[0].parentSwitchId='SYSTEM-ROOT';await assert.rejects(()=>build(orphan),rejectsParent('SYSTEM-ROOT'));
 const ordinary=structuredClone(x);ordinary.networkInput.switches[0].parentSwitchId='ABSENT-UPSTREAM';await assert.rejects(()=>build(ordinary),rejectsParent('ABSENT-UPSTREAM'));
 const suffixed=structuredClone(x),oldRoot=suffixed.networkInput.switches[0].id;
 suffixed.networkInput.switches[0].id='SYSTEM-ROOT';suffixed.networkInput.switches[0].parentSwitchId='SYSTEM-ROOT-0';
 for(const sw of suffixed.networkInput.switches.slice(1))if(sw.parentSwitchId===oldRoot)sw.parentSwitchId='SYSTEM-ROOT';
 for(const d of suffixed.networkInput.devices)if(d.switchId===oldRoot)d.switchId='SYSTEM-ROOT';
 suffixed.project.bim.elements.find(e=>e.id===oldRoot).id='SYSTEM-ROOT';suffixed.expectedProjectSHA256=digest(suffixed.project);
 await assert.rejects(()=>build(suffixed),rejectsParent('SYSTEM-ROOT-0'));
 suffixed.networkInput.switches[0].parentSwitchId=null;assert.equal((await build(suffixed)).conditionalChecksPassed,true);
 const tamper=structuredClone(a);tamper.coverage.mappedRooms++;await assert.rejects(()=>verify(x,tamper),/stale or altered/);
 console.log(JSON.stringify({floors:n,rooms:a.coverage.totalRooms,mapped:a.coverage.mappedRooms,powerW:watts,afterPowerW:b.network.results.ups.loadPowerW,mbps,storageTB:storage,runtimeHours:a.network.results.ups.runtimeHours,afterRuntimeHours:b.network.results.ups.runtimeHours,blockedMissingSwitch:q.coverage.blockedRooms}));
});
