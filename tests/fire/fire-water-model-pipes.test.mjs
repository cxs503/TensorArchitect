import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {engineeringGeometryFingerprint} from '../../dist/core/bim-engineering-math.js';
import {runFireWaterModelPipes} from '../../dist/core/fire/fire-water-model-pipes.js';
const S='PUBLIC SYNTHETIC, no actual project or normative data';
function pin(x){const p=normalizeBuildingProject(x.project);x.projectId=p.id;x.sourceRevision=p.revision;x.expectedGeometryHash=engineeringGeometryFingerprint(p,x.bindings.map(b=>b.objectId));return x;}
function fixture(n,L){
 const project=createBuildingProject({floorCount:n});project.schemaVersion=2;project.bim=emptyBimData();
 const level=project.levels[0],z=level.elevation;
 const j=id=>({id,name:id,kind:'junction',elevationM:z,demandM3S:0,minimumPressurePa:0,maximumPressurePa:1e6,limitSource:S,emitter:null,source:S});
 for(const [id,end] of [['PB',[L,0,0]],['PC',[0,L,0]]])project.bim.elements.push({id,name:id,category:'pipe',levelId:level.id,geometry:{kind:'segment',section:'circle',start:[0,0,0],end,diameter:.08,wallThickness:.002}});
 const bindings=['PB','PC'].map(id=>({linkId:id,objectId:id,reversed:false,confirmed:true,source:S}));
 const pipe=(id,to)=>({id,name:id,kind:'pipe',from:'A',to,roughnessM:.0001,minorLossCoefficient:1,maxVelocityMS:10,source:S});
 const fireWaterInput={network:{basis:{source:S},fluid:{densityKgM3:1000,dynamicViscosityPaS:.001,gravityMS2:9.81,source:S},solver:{maximumIterations:150,flowToleranceM3S:1e-11,headToleranceM:1e-8},nodes:[{id:'R',name:'R',kind:'reservoir',elevationM:z,headM:z+30,source:S},j('A'),j('B'),j('C')],links:[{id:'P',name:'P',kind:'pump',from:'R',to:'A',shutoffHeadM:10,coefficientMPerFlowSquared:30000,minimumFlowM3S:0,maximumFlowM3S:.016,efficiency:.8,source:S},pipe('PB','B'),pipe('PC','C')]},supply:{nodeId:'R',availableUsableVolumeM3:200,maximumSupplyFlowM3S:.05,source:S},outlets:['B','C'].map(id=>({id,nodeId:id,emitter:{coefficientM3SPerHeadPower:.0008,exponent:.5,thresholdHeadM:0,source:S},minimumFlowM3S:.001,minimumPressurePa:10000,limitSource:S})),scenarios:[{id:'both',activeOutletIds:['B','C'],durationS:1800,source:S}],pumpElectrical:{basis:'fixed-head-steady-running-pumps-only',bindings:[{linkId:'P',wireToWaterEfficiency:.72,auxiliaryRunningW:20,source:S}],availableContinuousW:1e5,availableEnergyWh:1e6,source:S}};
 return pin({project,bindings,fireWaterInput});
}
const close=(a,b,t)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
function reference(L,D){
 const loss=q=>{const v=4*q/(Math.PI*D*D),Re=1000*v*D/.001;let f=.025;for(let i=0;i<100;i++)f=1/(-2*Math.log10(.0001/D/3.7+2.51/(Re*Math.sqrt(f))))**2;return (f*L/D+1)*v*v/(2*9.81);};
 let lo=.001,hi=.007;for(let i=0;i<100;i++){const q=(lo+hi)/2;if((q/.0008)**2+loss(q)+30000*(2*q)**2>40)hi=q;else lo=q;}
 const q=(lo+hi)/2;return {q,w:9810*2*q*(10-30000*(2*q)**2)/.72+20};
}
for(const [n,L] of [[2,8],[4,16]])test(`native model geometry and actual flow, ${n} synthetic floors`,()=>{
 const x=fixture(n,L),original=JSON.stringify(x),a=runFireWaterModelPipes(x),ref=reference(L,.076);
 close(a.totalPipeLengthM,2*L,1e-9);close(a.pipeRows[0].innerDiameterM,.076,1e-12);
 close(a.scenarioRows[0].pipes[0].flowM3S,ref.q,1e-8);close(a.result.results[0].pumpElectrical.runningPowerW,ref.w,1e-4);
 assert.equal(a.result.results[0].hydraulic.results.converged,true);
 const y=JSON.parse(original);y.project.bim.elements[0].geometry.diameter=.06;y.project.revision++;
 assert.throws(()=>runFireWaterModelPipes(y),/stale project/);
 y.sourceRevision=y.project.revision;assert.throws(()=>runFireWaterModelPipes(y),/stale pipe geometry/);
 pin(y);const b=runFireWaterModelPipes(y);
 assert.ok(b.scenarioRows[0].pipes[0].flowM3S<a.scenarioRows[0].pipes[0].flowM3S);
 assert.deepEqual(b.pipeRows[1],a.pipeRows[1]);assert.notEqual(b.geometryHash,a.geometryHash);
 assert.equal(b.physicalConnectionsVerified,false);assert.equal(b.engineeringApproved,false);
 for(const [change,err] of [[v=>v.bindings.pop(),/unmapped/],[v=>v.project.bim.elements[0].phase='demolished',/inactive/],[v=>v.bindings[0].reversed=true,/coordinate mismatch/],[v=>v.fireWaterInput.network.links[1].lengthM=L,/duplicate pipe geometry/],[v=>v.fireWaterInput.network.nodes[2].elevationM+=1,/elevation mismatch/]]){
  const v=JSON.parse(original);change(v);assert.throws(()=>runFireWaterModelPipes(v),err);
 }
 assert.equal(JSON.stringify(x),original);
 console.log(JSON.stringify({n,L,referenceFlow:ref.q,actualFlow:a.scenarioRows[0].pipes[0].flowM3S,referenceW:ref.w,actualW:a.result.results[0].pumpElectrical.runningPowerW,changedFlow:b.scenarioRows[0].pipes[0].flowM3S,changedW:b.result.results[0].pumpElectrical.runningPowerW,massResidual:b.result.results[0].hydraulic.results.globalContinuityResidualM3S}));
});


for(const [n,L] of [[2,8],[4,16]])test('cross-building shared node '+n,()=>{
 const x=fixture(n,L),p=x.project,b=p.buildings[0],l=p.levels[0];
 p.site.width=100;
 p.buildings.push({...b,id:'B02',name:'Synthetic second building',x:b.x+b.width,width:20});
 p.levels.push({...l,id:'L-B02',buildingId:'B02'});
 p.bim.elements[0].geometry.start=[b.width,0,0];p.bim.elements[0].geometry.end=[b.width-L,0,0];
 p.bim.elements[1].levelId='L-B02';
 pin(x);
 assert.throws(()=>runFireWaterModelPipes(x),/cross-building pipe network unsupported/);
 console.log(JSON.stringify({n,L,sharedEndpointWorldX:b.x+b.width,buildings:p.buildings.length,expected:'cross-building pipe network unsupported'}));
});

import {buildFireWaterModelPipeHandoff,verifyFireWaterModelPipeHandoff} from '../../dist/core/fire/fire-water-model-pipes.js';
import {createHash} from 'node:crypto';
for(const [n,L] of [[2,8],[4,16]])test('model pipe review package and receiving replay '+n,async()=>{
 const modelInput=fixture(n,L),levelId=modelInput.project.levels[0].id;
 const raw={modelInput,outletLevels:['B','C'].map(outletId=>({outletId,levelId,source:S}))},original=JSON.stringify(raw);
 const a=await buildFireWaterModelPipeHandoff(raw),files=new Map(a.files.map(f=>[f.name,f]));
 assert.equal(a.files.length,8);assert.equal(a.totalPipeLengthM,2*L);assert.equal(a.pipeCount,2);
 for(const f of a.fileIndex){const content=files.get(f.name).content;assert.equal(f.bytes,Buffer.byteLength(content));assert.equal(f.sha256,createHash('sha256').update(content).digest('hex'));}
 const ref=reference(L,.076),duty=files.get('fire-model-pump-duty.csv').content.split('\r\n')[1].matchAll(/"((?:[^"]|"")*)"(?:,|$)/g);
 const values=Array.from(duty,m=>m[1].replace(/""/g,'"'));
 close(Number(values[14]),ref.w,1e-4);close(Number(values[15]),ref.w/2,1e-4);
 assert.equal((await verifyFireWaterModelPipeHandoff(raw,a.files)).byteIdentityVerified,true);
 const changed=structuredClone(raw);changed.modelInput.project.bim.elements[0].geometry.diameter=.06;changed.modelInput.project.revision++;pin(changed.modelInput);
 const b=await buildFireWaterModelPipeHandoff(changed);assert.notEqual(b.association.inputSHA256,a.association.inputSHA256);
 const pipeLines=f=>f.files.find(v=>v.name==='fire-model-pipes.csv').content.split('\r\n');
 assert.notEqual(pipeLines(a)[1],pipeLines(b)[1]);assert.equal(pipeLines(a)[2],pipeLines(b)[2]);
 await assert.rejects(verifyFireWaterModelPipeHandoff(changed,a.files),/file mismatch/);
 const tampered=structuredClone(a.files);tampered.find(f=>f.name==='fire-model-pump-duty.csv').content+='tampered';await assert.rejects(verifyFireWaterModelPipeHandoff(raw,tampered),/file mismatch/);
 const dutyChange=structuredClone(raw);dutyChange.modelInput.fireWaterInput.pumpElectrical.availableContinuousW=1;
 const d=await buildFireWaterModelPipeHandoff(dutyChange);assert.equal(d.status,'fail');assert.equal(d.association.geometryHash,a.association.geometryHash);assert.notEqual(d.association.inputSHA256,a.association.inputSHA256);await assert.rejects(verifyFireWaterModelPipeHandoff(dutyChange,a.files),/file mismatch/);
 const missing=structuredClone(raw);missing.outletLevels.pop();const m=await buildFireWaterModelPipeHandoff(missing);assert.deepEqual(m.missingLevelOutletIds,['C']);assert.equal(m.status,'requires-review');
 const foreign=structuredClone(raw);foreign.outletLevels[0].levelId='unknown-level';await assert.rejects(buildFireWaterModelPipeHandoff(foreign),/outside mapped building/);
 assert.equal(a.engineeringApproved,false);assert.equal(a.physicalConnectionsVerified,false);assert.equal(JSON.stringify(raw),original);
 console.log(JSON.stringify({n,L,files:a.files.length,hashedFiles:a.fileIndex.length,actualW:Number(values[14]),actualWh:Number(values[15]),totalPipeLengthM:a.totalPipeLengthM,changedInputHash:b.association.inputSHA256!==a.association.inputSHA256,missing:m.missingLevelOutletIds,capacityStatus:d.status}));
});

import {listMepSystemDesignTools} from '../../dist/core/mep-system-design.js';
function readDistributionCSV(handoff,name){
 const file=handoff.files.find(f=>f.name===name);assert.ok(file,name);
 const lines=file.content.trimEnd().split('\r\n').map(line=>Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g),m=>m[1].replace(/""/g,'"')));
 return lines.slice(1).map(row=>{assert.equal(row.length,lines[0].length);return Object.fromEntries(lines[0].map((k,i)=>[k,row[i]]));});
}
for(const [n,L] of [[2,8],[4,16]])test('model fire distribution review and independent replay '+n,async()=>{
 const modelInput=fixture(n,L),levelId=modelInput.project.levels[0].id;
 const raw={modelInput,outletLevels:['B','C'].map(outletId=>({outletId,levelId,source:S}))};
 const without=await buildFireWaterModelPipeHandoff(raw);assert.equal(without.files.length,8);
 const fire=modelInput.fireWaterInput;
 fire.scenarios.push({...fire.scenarios[0],id:'second',durationS:3600});
 const electrical=listMepSystemDesignTools().find(t=>t.id==='electrical.distribution-tree').inputExample;
 const c=electrical.circuits[1],l=c.loads[0];l.installedRealPowerW=0;l.coincidentFactor=1;l.powerFactor=.8;
 fire.pumpDistribution=fire.scenarios.map(s=>({scenarioId:s.id,electrical:structuredClone(electrical),bindings:[{linkId:'P',circuitId:c.id,loadId:l.id,source:S}],source:S}));
 const original=JSON.stringify(raw),a=await buildFireWaterModelPipeHandoff(raw),ref=reference(L,.076);
 assert.equal(a.files.length,12);assert.equal(a.fileIndex.length,11);
 const read=(h,k)=>readDistributionCSV(h,'fire-model-distribution-'+k+'.csv');
 const circuits=read(a,'circuits'),scenes=read(a,'scenes'),bindings=read(a,'bindings'),checks=read(a,'checks');
 assert.equal(circuits.length,6);assert.equal(checks.length,32);assert.equal(bindings.length,2);assert.equal(scenes.length,2);
 const first=circuits.find(r=>r.scenarioId==='both'&&r.circuitId===c.id),expectedCurrent=ref.w/(.8*Math.sqrt(3)*400),expectedDrop=(ref.w*c.cable.resistanceOhmPerKm+ref.w*.75*c.cable.reactanceOhmPerKm)*c.cable.lengthM/1000/400;
 close(Number(first.currentA),expectedCurrent,1e-8);close(Number(first.voltageDropV),expectedDrop,1e-8);
 close(Number(scenes[0].sourceDemandW),8000+ref.w,1e-6);close(Number(scenes[0].sourceBalanceResidualW),0,1e-8);close(Number(bindings[0].runningW),ref.w,1e-6);
 for(const f of a.fileIndex){const content=a.files.find(v=>v.name===f.name).content;assert.equal(f.sha256,createHash('sha256').update(content).digest('hex'));}
 assert.equal((await verifyFireWaterModelPipeHandoff(raw,a.files)).byteIdentityVerified,true);
 const failed=structuredClone(raw);failed.modelInput.fireWaterInput.pumpDistribution[1].electrical.source.capacityVA=1;
 const b=await buildFireWaterModelPipeHandoff(failed);assert.equal(b.status,'fail');assert.equal(read(b,'checks').find(r=>r.scenarioId==='second'&&r.checkId==='source-capacity').status,'fail');
 assert.deepEqual(read(b,'circuits').filter(r=>r.scenarioId==='both'),circuits.filter(r=>r.scenarioId==='both'));
 const blocked=structuredClone(raw);blocked.modelInput.fireWaterInput.pumpDistribution[1].bindings[0].loadId='foreign';
 const d=await buildFireWaterModelPipeHandoff(blocked),ds=read(d,'scenes').find(r=>r.scenarioId==='second');assert.equal(d.status,'requires-review');assert.equal(ds.distributionStatus,'blocked');assert.match(ds.issue,/binding/);assert.equal(ds.sourceDemandW,'');assert.equal(ds.circuitCount,'');
 for(const k of ['circuits','bindings','checks'])assert.equal(read(d,k).some(r=>r.scenarioId==='second'),false);
 await assert.rejects(verifyFireWaterModelPipeHandoff(blocked,a.files),/file mismatch/);
 const tampered=structuredClone(a.files);tampered.find(f=>f.name==='fire-model-distribution-circuits.csv').content+='tampered';await assert.rejects(verifyFireWaterModelPipeHandoff(raw,tampered),/file mismatch/);
 assert.equal(JSON.stringify(raw),original);assert.equal(a.engineeringApproved,false);assert.equal(a.readyForConstruction,false);
 console.log(JSON.stringify({n,L,files:a.files.length,checks:checks.length,circuits:circuits.length,pumpW:ref.w,sourceW:Number(scenes[0].sourceDemandW),currentA:Number(first.currentA),referenceCurrentA:expectedCurrent,dropV:Number(first.voltageDropV),referenceDropV:expectedDrop,failed:b.status,blocked:d.status}));
});
