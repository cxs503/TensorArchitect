import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {canonicalJSON} from '../../dist/core/production-data.js';
import {listMepSystemDesignTools} from '../../dist/core/mep-system-design.js';
import {buildRoomDirectLighting} from '../../dist/core/electrical/room-direct-lighting.js';
import {buildRoomLightingCircuitHandoff as build,verifyRoomLightingCircuitHandoff as verify} from '../../dist/core/electrical/room-lighting-circuit-handoff.js';
const S='independent synthetic declared inputs, not regulatory or project data';
const digest=p=>createHash('sha256').update(canonicalJSON(normalizeBuildingProject(p))).digest('hex');
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(b)),`${a} != ${b}`);
async function fixture(n,w,d,phase){
 const project=createBuildingProject({floorCount:n,width:w,depth:d});project.schemaVersion=2;project.bim=emptyBimData();
 project.bim.systems.push({id:'LIGHT',name:'synthetic lighting',discipline:'electrical'});
 const bindings=[],roomServices=project.spaces.map((s,i)=>{
  if(s.programId===null)return {spaceId:s.id,applicability:'not-applicable',source:S,grid:null,limits:null,fixtures:[]};
  const objectId='LIGHT-'+i,connectedPowerW=20+i*2,circuitId=bindings.length%2?'B':'A';
  project.bim.elements.push({id:objectId,name:objectId,category:'equipment',systemId:'LIGHT',levelId:s.levelId,phase:'new',geometry:{kind:'box',x:s.x+s.width/2-.1,y:s.y+s.depth/2-.1,z:2.8,width:.2,depth:.2,height:.1,rotation:0}});
  bindings.push({spaceId:s.id,circuitId,loadId:'L-'+i,coincidentFactor:bindings.length%2?.5:.75,powerFactor:bindings.length%2?.9:.8,reactiveMode:bindings.length%2?'leading':'lagging',source:S});
  return {spaceId:s.id,applicability:'required',source:S,grid:{columns:3,rows:2,heightM:.8,source:S},limits:{minimumMeanLux:1,minimumPointLux:1,minimumUniformity:.01,source:S},fixtures:[{objectId,opticalBasis:'box-lower-face-center',source:S,axis:[0,0,-1],maintenanceFactor:.8,minimumDistanceM:.1,photometry:[{angleDeg:0,candela:1200},{angleDeg:180,candela:1200}],connectedPowerW,powerSource:S}]};
 });
 const lightingInput={project,expectedProjectSHA256:digest(project),systemId:'LIGHT',systemSource:S,roomServices};
 const distributionInput=listMepSystemDesignTools().find(x=>x.id==='electrical.distribution-tree').inputExample;
 distributionInput.source.phase=phase;distributionInput.source.voltageV=phase==='single-phase'?230:400;
 distributionInput.circuits[1].loads[0].installedRealPowerW=120;
 distributionInput.circuits[2].loads[0].installedRealPowerW=220;
 for(const c of distributionInput.circuits)c.cable.reactanceOhmPerKm=.4;
 return {lightingInput,lightingReceipt:await buildRoomDirectLighting(lightingInput),distributionInput,distributionProjectSHA256:lightingInput.expectedProjectSHA256,backgroundSource:S,bindings};
}
function independent(x){
 const v=x.distributionInput.source.voltageV,one=x.distributionInput.source.phase==='single-phase';
 const A={P:120,Q:0},B={P:220,Q:0};
 let watts=0;
 for(const b of x.bindings){const room=x.lightingInput.roomServices.find(r=>r.spaceId===b.spaceId),W=room.fixtures.reduce((a,f)=>a+f.connectedPowerW,0),P=W*b.coincidentFactor,Q=P*Math.tan(Math.acos(b.powerFactor))*(b.reactiveMode==='leading'?-1:1),r=b.circuitId==='A'?A:B;r.P+=P;r.Q+=Q;watts+=W;}
 const MAIN={P:A.P+B.P,Q:A.Q+B.Q},by={A,B,MAIN};
 for(const c of x.distributionInput.circuits){const r=by[c.id];r.I=Math.hypot(r.P,r.Q)/(v*(one?1:Math.sqrt(3)));r.drop=(one?2:1)*(r.P*c.cable.resistanceOhmPerKm+r.Q*c.cable.reactanceOhmPerKm)*c.cable.lengthM/(1000*v);}
 return {watts,by};
}
for(const [n,w,d,phase] of [[2,28,18,'single-phase'],[4,34,22,'three-phase-balanced']])test('room lighting to distribution; independent P/Q current and path drop '+n+' floors',async()=>{
 const x=await fixture(n,w,d,phase),original=JSON.stringify(x),a=await build(x),ref=independent(x);
 assert.equal(a.declaredCircuitCoverageComplete,true);assert.equal(a.conditionalChecksPassed,true);assert.equal(a.wholeBuildingElectricalVerified,false);assert.equal(a.summary.mappedRooms,x.bindings.length);assert.equal(a.summary.mappedConnectedPowerW,ref.watts);assert.equal(JSON.stringify(x),original);
 const row=(r,k)=>r.distribution.results.circuits.find(c=>c.id===k);
 for(const k of ['MAIN','A','B']){const r=row(a,k),b=ref.by[k];close(r.realPowerW,b.P);close(r.reactivePowerVar,b.Q);close(r.currentA,b.I);close(r.voltageDropV,b.drop);close(r.receivingVoltageV,x.distributionInput.source.voltageV-b.drop-(k==='MAIN'?0:ref.by.MAIN.drop));}
 close(a.distribution.results.source.realPowerW,ref.by.MAIN.P);close(a.distribution.results.source.reactivePowerVar,ref.by.MAIN.Q);assert.deepEqual(await verify(x,a),a);
 const y=structuredClone(x),target=y.bindings[0];y.lightingInput.roomServices.find(r=>r.spaceId===target.spaceId).fixtures[0].connectedPowerW+=80;
 await assert.rejects(()=>build(y),/stale or altered lighting receipt/);y.lightingReceipt=await buildRoomDirectLighting(y.lightingInput);const b=await build(y);await assert.rejects(()=>verify(y,a),/stale or altered lighting circuit receipt/);
 close(row(b,'A').realPowerW-row(a,'A').realPowerW,80*target.coincidentFactor);close(row(b,'MAIN').realPowerW-row(a,'MAIN').realPowerW,80*target.coincidentFactor);
 // Same local branch duty; the shared upstream voltage drop affects B's terminal voltage.
 close(row(b,'B').realPowerW,row(a,'B').realPowerW);close(row(b,'B').currentA,row(a,'B').currentA);assert.notEqual(row(b,'B').receivingVoltageV,row(a,'B').receivingVoltageV);
 assert.deepEqual(b.roomRows.filter(r=>r.spaceId!==target.spaceId),a.roomRows.filter(r=>r.spaceId!==target.spaceId));
 const missing=structuredClone(x);missing.bindings.shift();const m=await build(missing);assert.equal(m.diagnosticSubsetOnly,true);assert.equal(m.conditionalChecksPassed,false);assert.equal(m.summary.mappedRooms,x.bindings.length-1);assert.deepEqual(m.summary.blockedRoomIds,[target.spaceId]);
 const unknown=structuredClone(x);unknown.bindings[0].circuitId='NO';await assert.rejects(()=>build(unknown),/unknown lighting circuit/);
 const dup=structuredClone(x);dup.bindings[0].loadId='A-load';await assert.rejects(()=>build(dup),/duplicate lighting or background load ID/);
 const mix=structuredClone(x);mix.distributionProjectSHA256='0'.repeat(64);await assert.rejects(()=>build(mix),/mixed lighting and distribution/);
 const bad=structuredClone(x);delete bad.bindings[0].powerFactor;assert.equal((await build(bad)).conditionalChecksPassed,false);
 const low=structuredClone(x);low.distributionInput.circuits[1].protection.ratingA=.01;const fail=await build(low);assert.equal(fail.conditionalChecksPassed,false);assert.equal(fail.distribution.status,'requires-correction');
 const tampered=structuredClone(a);tampered.summary.mappedRealPowerW++;await assert.rejects(()=>verify(x,tampered),/stale or altered lighting circuit receipt/);
 const geom=structuredClone(x);geom.lightingInput.project.bim.elements[0].geometry.z=2.4;geom.lightingInput.expectedProjectSHA256=digest(geom.lightingInput.project);geom.lightingReceipt=await buildRoomDirectLighting(geom.lightingInput);await assert.rejects(()=>build(geom),/mixed lighting and distribution project versions/);geom.distributionProjectSHA256=geom.lightingInput.expectedProjectSHA256;const g=await build(geom);assert.deepEqual(g.distribution.results,a.distribution.results);await assert.rejects(()=>verify(geom,a),/stale or altered lighting circuit receipt/);
 console.log(JSON.stringify({floors:n,phase,totalRooms:a.roomRows.length,mappedRooms:a.summary.mappedRooms,mappedConnectedPowerW:a.summary.mappedConnectedPowerW,sourceP:a.distribution.results.source.realPowerW,sourceQ:a.distribution.results.source.reactivePowerVar,beforeA:row(a,'A').currentA,afterA:row(b,'A').currentA,beforeBVoltage:row(a,'B').receivingVoltageV,afterBVoltage:row(b,'B').receivingVoltageV,missing:m.summary.blockedRoomIds.length}));
});
