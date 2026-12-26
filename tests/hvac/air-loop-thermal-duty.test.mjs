import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createBimProject} from '../../dist/core/bim-model.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {buildAirLoopThermalDuty as solve} from '../../dist/core/hvac/air-loop-thermal-duty.js';
import {writeFileSync,mkdirSync} from 'node:fs';
const S='Public synthetic conditions; not manufacturer data',p=101325;
const sat=t=>610.94*Math.exp(17.625*t/(243.04+t)),w=(t,r)=>.621945*r*sat(t)/(p-r*sat(t)),v=(t,w)=>287.055*(t+273.15)*(1+w/.621945)/p,h=(t,w)=>1006*t+w*(2501000+1860*t);
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)),`${a} vs ${b}`);
async function fixture(i=0){
 const project=createBimProject({id:'thermal-loop-demo'}),ids=['fan','coil','cs','cr','rec','oa','ex','s0','r0','s1','r1'];
 for(const id of ids)project.bim.elements.push({id,name:id,category:'equipment',levelId:'L01',typeId:null,materialId:null,systemId:null,phase:'new',locked:false,classification:null,properties:[],geometry:{kind:'box',x:.5,y:.5,z:2,width:.4,depth:.4,height:.4,rotation:0},description:S});
 const model=normalizeBuildingProject(project),by=new Map(model.bim.elements.map(e=>[e.id,e]));
 const supply={temperatureC:16,relativeHumidity:w(10,1)*p/(.621945+w(10,1))/sat(16),source:S},returnAir={temperatureC:25,relativeHumidity:.5,source:S},outdoor={temperatureC:32,relativeHumidity:.65,source:S};
 const ws=w(16,supply.relativeHumidity),wr=w(25,.5),wo=w(32,.65),f=.25+i*.05,wm=f*wo+(1-f)*wr,tm=(f*h(32,wo)+(1-f)*h(25,wr)-2501000*wm)/(1006+1860*wm),vs=v(16,ws),vr=v(25,wr),vo=v(32,wo),vm=v(tm,wm);
 const comp=async(id,k,vol)=>({objectId:id,objectSHA256:await hashJSON(by.get(id)),lossK:k/vol**2,specificVolumeM3PerKgDryAir:vol,minFlowM3S:0,maxFlowM3S:10,source:S});
 const g=async(...a)=>[await comp(...a)],rooms=[];
 for(let j=0;j<2;j++)rooms.push({spaceId:model.spaces[j].id,supply:await g('s'+j,2,vs),return:await g('r'+j,2,vr),minimumSupplyM3S:.01,maximumSupplyM3S:10,minimumOutdoorDryAirKgS:.001,source:S});
 const loopInput={project:model,expectedProjectSHA256:await hashJSON(model),topologySource:S,fan:{objectId:'fan',objectSHA256:await hashJSON(by.get('fan')),specificVolumeM3PerKgDryAir:vs,humidityRatio:ws,densityKgM3:(1+ws)/vs,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:30+i,totalEfficiency:.5},{flowM3S:10,totalPressurePa:0,totalEfficiency:.5}]},commonSupply:await g('cs',2,vs),commonReturn:await g('cr',3,vr),internal:await g('coil',4,vm),recirculation:await g('rec',1/(1-f)**2,vr),outdoor:await g('oa',.5/f**2,vo),exhaust:await g('ex',.5/f**2,vr),rooms};
 return {loopInput,pressurePa:p,pressureSource:S,supply,returnAir,outdoor,coil:{objectId:'coil',minimumTemperatureC:2,maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:S}};
}
test('12 independently calculated operating points and moist-air balances',async()=>{for(let i=0;i<12;i++){const x=await fixture(i),y=await solve(x),d=y.results.thermalDuty,f=.25+i*.05,vs=x.loopInput.fan.specificVolumeM3PerKgDryAir,P=30+i,slope=P*vs/10,m=2*P/(slope+Math.sqrt(slope*slope+44*P));assert.equal(y.status,'calculated',JSON.stringify(y.issues));near(d.totalDryAirKgS,m);near(d.outdoorFraction,f);const wm=f*w(32,.65)+(1-f)*w(25,.5),hm=f*h(32,w(32,.65))+(1-f)*h(25,w(25,.5)),wc=w(10,1);near(d.mixed.outlet.humidityRatio,wm);near(d.thermal.coilTemperatureC,10);near(d.thermal.coolingW,m*(hm-h(10,wc)-(wm-wc)*4180*10));near(d.thermal.reheatW,m*(1006+1860*wc)*6);near(d.thermal.condensateKgS,m*(wm-wc));assert.equal(y.engineeringApproved,false);assert.ok(y.results.uncoveredSpaceIds.length);if(i===2&&process.env.TA_THERMAL_OUTPUT){const dir=process.env.TA_THERMAL_OUTPUT;mkdirSync(dir,{recursive:true});writeFileSync(dir+'/input.json',JSON.stringify(x,null,2)+'\n');writeFileSync(dir+'/calculation.json',JSON.stringify(y,null,2)+'\n');for(const t of y.tables)writeFileSync(dir+'/'+t.id+'.csv',csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]));}}});
test('stale, mismatched state, capacity and service limitations remain explicit',async()=>{for(const change of [x=>x.loopInput.expectedProjectSHA256='0'.repeat(64),x=>x.supply.temperatureC=18,x=>x.coil.objectId='fan',x=>x.outdoor.source='']){const x=await fixture();change(x);await assert.rejects(()=>solve(x));}for(const change of [x=>x.coil.maximumCoolingW=0,x=>x.coil.minimumTemperatureC=15,x=>x.loopInput.rooms[0].minimumSupplyM3S=9,x=>x.loopInput.internal[0].specificVolumeM3PerKgDryAir=.7]){const x=await fixture();change(x);const y=await solve(x);assert.equal(y.status,'requires-correction');assert.equal(y.readyForConstruction,false);}});


// Direct production calls must own immutable inputs before the first asynchronous hash.
for(const i of [0,5])test('direct air loop and thermal duty isolate in-flight input changes '+i,async()=>{
 const {buildSingleFanAirLoop:airLoop}=await import('../../dist/core/hvac/single-fan-air-loop.js');
 const x=await fixture(i),original=structuredClone(x);
 const before=await solve(original),beforeLoop=await airLoop(original.loopInput);
 const pending=solve(x),pendingLoop=airLoop(x.loopInput);
 x.loopInput.fan.curve[0].totalPressurePa*=2;
 x.coil.maximumCoolingW=0;
 const old=await pending,oldLoop=await pendingLoop;
 const after=await solve(x),afterLoop=await airLoop(x.loopInput);
 assert.equal(old.results.association.inputSHA256,await hashJSON(original));
 assert.equal(oldLoop.results.association.inputSHA256,await hashJSON(original.loopInput));
 assert.deepEqual(old,before);assert.deepEqual(oldLoop,beforeLoop);
 assert.equal(after.results.association.inputSHA256,await hashJSON(x));
 assert.equal(afterLoop.results.association.inputSHA256,await hashJSON(x.loopInput));
 assert.notEqual(after.results.totalDryAirKgS,before.results.totalDryAirKgS);
 assert.equal(before.results.thermalDuty.capacityPassed,true);
 assert.equal(after.results.thermalDuty.capacityPassed,false);
 for(const [input,result] of [[original,before],[x,after]]){
  const P=input.loopInput.fan.curve[0].totalPressurePa,vs=input.loopInput.fan.specificVolumeM3PerKgDryAir,slope=P*vs/10,m=2*P/(slope+Math.sqrt(slope*slope+44*P));
  near(result.results.totalDryAirKgS,m);near(result.results.massResidualKgS,0);near(result.results.maxPressureResidualPa,0);
  assert.equal(result.readyForConstruction,false);
 }
 console.log('direct snapshot reference',JSON.stringify({i,beforeDryAirKgS:before.results.totalDryAirKgS,afterDryAirKgS:after.results.totalDryAirKgS,beforeCoolingW:before.results.thermalDuty.thermal.coolingW,afterCoolingW:after.results.thermalDuty.thermal.coolingW,beforeCapacityPassed:before.results.thermalDuty.capacityPassed,afterCapacityPassed:after.results.thermalDuty.capacityPassed}));
});
