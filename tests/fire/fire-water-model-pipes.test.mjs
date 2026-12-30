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
