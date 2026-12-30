import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {emptyBimData} from '../../../dist/core/bim-schema.js';
import {hashJSON} from '../../../dist/core/production-data.js';
import {listMepSystemDesignTools} from '../../../dist/core/mep-system-design.js';
import {buildRoomMepCoverage as run,verifyRoomMepCoverage as verify} from '../../../dist/core/plumbing/room-mep-coverage.js';
const S='Independent synthetic normal AC assumptions';
const example=id=>structuredClone(listMepSystemDesignTools().find(t=>t.id===id).inputExample);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
async function fixture(n,w,d){
 const p=createBuildingProject({floorCount:n,width:w,depth:d});p.schemaVersion=2;p.bim=emptyBimData();
 p.bim.systems.push({id:'NET',name:'Network',discipline:'electrical'},{id:'POWER',name:'Normal AC',discipline:'electrical'});
 const networkInput=example('intelligent.network-capacity'),[core,edge]=networkInput.switches;
 core.interSwitchPorts=n+1;edge.poeBudgetW=300;edge.uplinkCapacityMbps=1000;networkInput.switches=[core];networkInput.devices=[];
 networkInput.ups.ratedPowerW=5000;networkInput.ups.ratedVA=6000;networkInput.ups.batteryNominalWh=10000;networkInput.storage.usableCapacityTB=100;
 const add=(id,s,z,systemId='NET')=>p.bim.elements.push({id,name:id,category:'equipment',systemId,levelId:s.levelId,phase:'new',geometry:{kind:'box',x:s.x+s.width/2-.1,y:s.y+s.depth/2-.1,z,width:.2,depth:.2,height:.1,rotation:0}});
 const rooms=p.spaces.filter(s=>s.programId!==null);add(core.id,rooms[0],.3);add('UPS-AC',rooms[0],.9,'POWER');
 for(const l of p.levels){const s=rooms.find(r=>r.levelId===l.id),id='SW-'+l.id;networkInput.switches.push({...edge,id,parentSwitchId:core.id});add(id,s,.6);}
 const roomServices=p.spaces.map((s,i)=>{if(s.programId===null)return {spaceId:s.id,applicability:'not-applicable',source:S,endpointIds:[]};const id='EP-'+i;add(id,s,1.6);networkInput.devices.push({id,name:id,switchId:'SW-'+s.levelId,portCount:1,poweredPortCount:1,poeAllocationPerPortW:8+i%4,localInputPowerW:0,upstreamBandwidthMbps:3,recordingBitrateMbps:2,recordingFraction:.5,source:S});return {spaceId:s.id,applicability:'required',source:S,endpointIds:[id]};});
 const distributionInput=example('electrical.distribution-tree');distributionInput.source.phase=n===2?'single-phase':'three-phase-balanced';distributionInput.source.voltageV=n===2?230:400;distributionInput.circuits[1].loads=[{id:'UPS-AC-LOAD',name:'UPS AC',installedRealPowerW:0,coincidentFactor:1,powerFactor:.9,reactiveMode:'lagging',source:S}];distributionInput.circuits[2].loads[0].installedRealPowerW=1000;
 return {project:normalizeBuildingProject(p),expectedProjectSHA256:await hashJSON(normalizeBuildingProject(p)),networkConditions:[{conditionId:'base',conditionSource:S,systemId:'NET',systemSource:S,roomServices,networkInput,ups:{distributionInput,backgroundSource:S,binding:{upsEquipmentId:'UPS-AC',circuitId:'A',loadId:'UPS-AC-LOAD',incrementalAcEfficiency:.9,noLoadAcW:12,chargingAcW:80,source:S}}}]};
}
for(const [n,w,d] of [[2,28,18],[4,34,22]])test(n+' levels: actual network and UPS power',async()=>{
 const x=await fixture(n,w,d),a=await run(x),c=a.conditions[0],ni=x.networkConditions[0].networkInput,count=x.project.spaces.length;
 const required=x.networkConditions[0].roomServices.filter(r=>r.applicability==='required').length;
 assert.equal(c.coverage.expectedRooms,count);assert.equal(c.coverage.networkMappedRooms,required);assert.equal(c.coverage.networkNotApplicable,count-required);assert.equal(c.coverage.networkUnresolvedSpaceIds.length,0);assert.equal(c.networkDeclaredCoverageComplete,true);
 const out=ni.switches.reduce((sum,s)=>sum+s.baseInputPowerW+ni.devices.filter(d=>d.switchId===s.id).reduce((v,d)=>v+d.poweredPortCount*d.poeAllocationPerPortW,0)/s.poeSupplyEfficiency,0),ac=out/.9+92;
 near(c.upsDuty.outputW,out);near(c.upsDuty.inputW,ac);near(a.network[0].ups.distribution.results.source.realPowerW,ac+1000);near(a.network[0].ups.distribution.results.circuits.find(v=>v.id==='A').currentA,ac/.9/(n===2?230:400*Math.sqrt(3)));
 assert.ok(c.roomRows.every(r=>r.powerStatus==='not-evaluated'));assert.equal(a.wholeBuildingMEPVerified,false);await verify(x,a);
 const target=x.networkConditions[0].roomServices.find(r=>r.applicability==='required'),changed=structuredClone(x);changed.networkConditions[0].networkInput.devices.find(d=>d.id===target.endpointIds[0]).poeAllocationPerPortW+=5;const b=(await run(changed)).conditions[0];
 near(b.upsDuty.inputW-ac,5/.8/.9);assert.deepEqual(b.roomRows.filter(r=>r.spaceId!==target.spaceId),c.roomRows.filter(r=>r.spaceId!==target.spaceId));await assert.rejects(verify(changed,a),/stale/);
 const missing=structuredClone(x);missing.networkConditions[0].roomServices=missing.networkConditions[0].roomServices.filter(r=>r.spaceId!==target.spaceId);const m=(await run(missing)).conditions[0];assert.equal(m.coverage.networkUnresolvedSpaceIds.length,1);assert.equal(m.upsSystemStatus,'blocked-network-coverage');assert.equal(m.upsDuty,null);assert.deepEqual(m.roomRows.filter(r=>r.spaceId!==target.spaceId),c.roomRows.filter(r=>r.spaceId!==target.spaceId));
 const low=structuredClone(x);low.networkConditions[0].networkInput.ups.batteryNominalWh=1;const l=(await run(low)).conditions[0];assert.equal(l.networkConditionalChecksPassed,false);assert.equal(l.upsDistributionCalculationScope,'declared-input-diagnostic-only');near(l.upsDuty.inputW,ac);
 const duplicate=structuredClone(x);duplicate.networkConditions.push(duplicate.networkConditions[0]);await assert.rejects(run(duplicate),/duplicate network condition/);
 const forged=structuredClone(a);forged.conditions[0].upsDuty.inputW++;await assert.rejects(verify(x,forged),/altered/);
 console.log(JSON.stringify({levels:n,rooms:count,mapped:required,notApplicable:count-required,outputW:out,inputW:ac,changedInputW:b.upsDuty.inputW,missing:m.coverage.networkUnresolvedSpaceIds,unchanged:count-1,currentA:a.network[0].ups.distribution.results.circuits.find(v=>v.id==='A').currentA}));
});
