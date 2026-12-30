import test from 'node:test';
import assert from 'node:assert/strict';
import {listMepSystemDesignTools} from '../../dist/core/mep-system-design.js';
import {runFireWaterScenarios} from '../../dist/core/fire/fire-water-scenarios.js';
const s='PUBLIC SYNTHETIC: independent mathematical reference, not a code limit';
const j=(id,demandM3S=0)=>({id,name:id,kind:'junction',elevationM:2,demandM3S,minimumPressurePa:0,maximumPressurePa:1e6,limitSource:s,emitter:null,source:s});
const link=(id,from,to,k)=>({id,name:id,kind:'resistance',from,to,coefficientHeadPerFlowPower:k,exponent:2,source:s});
const outlet=(id,nodeId,minimumFlowM3S=.002,minimumPressurePa=100000)=>({id,nodeId,emitter:{coefficientM3SPerHeadPower:.001,exponent:.5,thresholdHeadM:0,source:s},minimumFlowM3S,minimumPressurePa,limitSource:s});
const event=(id,activeOutletIds,durationS)=>({id,activeOutletIds,durationS,source:s});
const fixture=()=>({network:{basis:{source:s},fluid:{densityKgM3:1000,dynamicViscosityPaS:.001,gravityMS2:9.81,source:s},solver:{maximumIterations:150,flowToleranceM3S:1e-12,headToleranceM:1e-8},nodes:[{id:'R',name:'R',kind:'reservoir',elevationM:0,headM:38,source:s},j('A'),j('B')],links:[link('RA','R','A',200000),link('RB','R','B',200000),link('AB','A','B',300000)]},supply:{nodeId:'R',availableUsableVolumeM3:200,maximumSupplyFlowM3S:.05,source:s},outlets:[outlet('O1','A'),outlet('O2','B')],scenarios:[event('both',['O1','O2'],1800),event('one',['O1'],7200)]});
const close=(a,b,t)=>assert.ok(Math.abs(a-b)<=Math.min(t,1e-7*Math.max(1,Math.abs(b))),`${a} != ${b}`);
function massEnergy(r){const h=r.hydraulic.results;assert.ok(h.converged);assert.ok(Math.abs(h.globalContinuityResidualM3S)<=h.nodes.length*h.tolerances.flowToleranceM3S);assert.ok(h.continuityResidualM3S<=h.tolerances.flowToleranceM3S);assert.ok(h.energyResidualM<=h.tolerances.headToleranceM);}
function print(label,r,q,p,volume){const h=r.hydraulic.results;console.log(label,JSON.stringify({referenceQ:q,referenceP:p,referenceVolume:volume,actualQ:r.actualSupplyM3S,actualP:r.outletChecks[0].pressurePa,volume:r.requiredVolumeM3,continuity:h.continuityResidualM3S,energy:h.energyResidualM,globalMass:h.globalContinuityResidualM3S}));}
test('symmetric loop: independent analytic Q, pressure and storage; alternative events not added',()=>{
  const x=fixture(),original=JSON.stringify(x),got=runFireWaterScenarios(x),r=got.results[0];
  // Symmetry forces zero cross-link flow. H_R-z = (k+1/C^2)Q^2.
  const q=Math.sqrt(36/(200000+1e6)),p=1e6*q*q*9810;
  close(r.outletChecks[0].flowM3S,q,1e-9);close(r.outletChecks[1].flowM3S,q,1e-9);close(r.outletChecks[0].pressurePa/9810,p/9810,1e-6);close(r.hydraulic.results.links.find(x=>x.id==='AB').flowM3S,0,1e-9);close(r.requiredVolumeM3,2*q*1800,1e-5);massEnergy(r);massEnergy(got.results[1]);
  assert.equal(got.governingFlowScenarioId,'both');assert.equal(got.governingVolumeScenarioId,'one');assert.equal(got.maximumRequiredVolumeM3,got.results[1].requiredVolumeM3);assert.ok(got.maximumRequiredVolumeM3<r.requiredVolumeM3+got.results[1].requiredVolumeM3);assert.equal(got.status,'pass-given-inputs');assert.equal(JSON.stringify(x),original);
  print('loop',r,2*q,p,2*q*1800);console.log('alternative',JSON.stringify({flow:got.results[1].actualSupplyM3S,volume:got.maximumRequiredVolumeM3,continuity:got.results[1].hydraulic.results.continuityResidualM3S,energy:got.results[1].hydraulic.results.energyResidualM}));
});
function single(){const x=fixture();x.network.nodes=x.network.nodes.slice(0,2);x.network.links=x.network.links.slice(0,1);x.outlets=x.outlets.slice(0,1);x.scenarios=[event('one',['O1'],3600)];return x;}
const pump=max=>({id:'P',name:'P',kind:'pump',from:'R',to:'A',shutoffHeadM:10,coefficientMPerFlowSquared:200000,minimumFlowM3S:0,maximumFlowM3S:max,efficiency:.8,source:s});
test('independent scalar bisection: background demand and admissible pump; retain original out-of-range fixture',()=>{
  const x=single();x.network.nodes[1].demandM3S=.001;x.network.links=[pump(.00705)];
  // Independent scalar energy equation: (q-0.001)^2/C^2 + k*q^2 = 46.
  let lo=.001,hi=.02;for(let i=0;i<100;i++){const m=(lo+hi)/2;if(1e6*(m-.001)**2+200000*m*m>46)hi=m;else lo=m;}const q=(lo+hi)/2;
  const r=runFireWaterScenarios(x).results[0],p=1e6*(q-.001)**2*9810;
  close(r.actualSupplyM3S,q,1e-9);close(r.outletChecks[0].pressurePa/9810,p/9810,1e-6);close(r.requiredVolumeM3,q*3600,1e-5);massEnergy(r);assert.equal(r.status,'pass-given-inputs');assert.equal(r.hydraulic.results.links[0].pumpCurveAdmissible,true);
  print('pump',r,q,p,q*3600);
  // Original synthetic curve cut off at 6.5 L/s, below the mathematical point.
  x.network.links=[pump(.0065)];const bad=runFireWaterScenarios(x).results[0];close(bad.actualSupplyM3S,q,1e-9);assert.equal(bad.hydraulic.results.links[0].pumpCurveAdmissible,false);assert.equal(bad.status,'fail');
  console.log('retained pump failure',JSON.stringify({flow:bad.actualSupplyM3S,maximum:.0065,status:bad.status}));
});
test('insufficient pressure/flow cannot reduce storage floor; independent storage and supply failure',()=>{
  const x=single();x.outlets[0].minimumFlowM3S=.01;x.outlets[0].minimumPressurePa=500000;x.supply.availableUsableVolumeM3=25;x.supply.maximumSupplyFlowM3S=.008;
  const g=runFireWaterScenarios(x),r=g.results[0];massEnergy(r);assert.equal(g.status,'fail');assert.equal(r.outletChecks[0].flowCheck.status,'fail');assert.equal(r.outletChecks[0].pressureCheck.status,'fail');assert.ok(r.actualWithdrawalM3<r.minimumVolumeM3);close(r.minimumVolumeM3,36,1e-5);close(r.requiredVolumeM3,36,1e-5);assert.equal(r.storageCheck.status,'fail');assert.equal(r.supplyCheck.status,'fail');
  const y=single();y.supply.availableUsableVolumeM3=1;const v=runFireWaterScenarios(y).results[0];assert.equal(v.outletChecks[0].flowCheck.status,'pass');assert.equal(v.storageCheck.status,'fail');assert.equal(v.status,'fail');
  console.log('under-delivery',JSON.stringify({actualWithdrawal:r.actualWithdrawalM3,requiredVolume:r.requiredVolumeM3,availableVolume:x.supply.availableUsableVolumeM3}));
});
test('uncovered outlet, nonconverged and inadmissible pump never pass',()=>{
  const x=fixture();x.scenarios=[event('one',['O1'],3600)];const g=runFireWaterScenarios(x);assert.equal(g.status,'requires-review');assert.equal(g.untestedOutletIds.join(','),'O2');
  const y=single();y.network.solver.maximumIterations=1;const h=runFireWaterScenarios(y);assert.equal(h.status,'fail');assert.equal(h.results[0].hydraulic.results.converged,false);assert.equal(h.results[0].requiredVolumeM3,null);assert.equal(h.maximumRequiredVolumeM3,null);assert.equal(h.results[0].outletChecks[0].flowCheck,null);
  const z=single();z.network.links=[pump(.003)];const p=runFireWaterScenarios(z).results[0];assert.equal(p.hydraulic.results.links[0].pumpCurveAdmissible,false);assert.equal(p.status,'fail');assert.equal(p.hydraulic.engineeringApproved,false);
});
test('reject invalid or unsupported input rather than invent fire design parameters',()=>{
  const changes=[x=>x.scenarios=[],x=>x.scenarios[0].activeOutletIds=['unknown'],x=>x.scenarios[0].activeOutletIds=['O1','O1'],x=>x.scenarios[0].durationS=0,x=>x.scenarios[0].source='',x=>x.outlets[0].emitter.source='',x=>x.outlets[0].limitSource='',x=>x.outlets[0].minimumFlowM3S=NaN,x=>x.outlets[0].nodeId='R',x=>x.outlets[1].nodeId='A',x=>x.network.nodes[1].emitter=x.outlets[0].emitter,x=>x.network.nodes[2]={id:'B',name:'B',kind:'reservoir',elevationM:0,headM:38,source:s},x=>x.supply.nodeId='A',x=>x.supply.source='',x=>x.supply.availableUsableVolumeM3=-1,x=>x.scenarios.push({...x.scenarios[0]}),x=>x.outlets[0].emitter.exponent=0,x=>x.network.links[0].to='unknown'];
  for(const change of changes){const x=fixture();change(x);assert.throws(()=>runFireWaterScenarios(x));}
  const g=runFireWaterScenarios(fixture());assert.equal(g.regulatoryComplianceChecked,false);assert.equal(g.engineeringApproved,false);assert.equal(g.readyForConstruction,false);
});

test('mixed deficient and surplus fire outlets cannot offset the conservative capacity reserve',()=>{
  const x=fixture();x.scenarios=[event('both',['O1','O2'],1800)];x.outlets[0].minimumFlowM3S=.008;
  x.supply.availableUsableVolumeM3=22;x.supply.maximumSupplyFlowM3S=.012;
  const original=JSON.stringify(x),q=Math.sqrt(36/(200000+1e6)),required=.008+q;
  const r=runFireWaterScenarios(x).results[0];massEnergy(r);
  close(r.outletChecks[0].flowM3S,q,1e-9);close(r.outletChecks[1].flowM3S,q,1e-9);
  close(r.actualSupplyM3S,2*q,1e-9);close(r.minimumDemandM3S,.010,1e-9);
  close(r.outletShortfallReserveM3S,.008-q,1e-9);close(r.requiredSupplyM3S,required,1e-9);
  close(r.requiredVolumeM3,required*1800,1e-6);
  assert.equal(r.outletChecks[0].flowCheck.status,'fail');assert.equal(r.outletChecks[1].flowCheck.status,'pass');
  assert.equal(r.minimumSupplyCheck.status,'pass');assert.equal(r.minimumStorageCheck.status,'pass');
  assert.equal(r.supplyCheck.status,'fail');assert.equal(r.storageCheck.status,'fail');assert.equal(r.status,'fail');
  assert.equal(JSON.stringify(x),original);
  const met=fixture();met.scenarios=x.scenarios;const a=runFireWaterScenarios(met).results[0];
  close(a.outletShortfallReserveM3S,0,1e-12);close(a.requiredSupplyM3S,2*q,1e-9);assert.equal(a.status,'pass-given-inputs');
  x.outlets[1].minimumFlowM3S=.008;const d=runFireWaterScenarios(x).results[0];
  close(d.requiredSupplyM3S,.016,1e-9);close(d.outletShortfallReserveM3S,.016-2*q,1e-9);
  x.network.solver.maximumIterations=1;const n=runFireWaterScenarios(x).results[0];
  assert.equal(n.outletShortfallReserveM3S,null);assert.equal(n.requiredSupplyM3S,null);assert.equal(n.storageCheck,null);
  console.log('mixed outlet capacity',JSON.stringify({actual:r.actualSupplyM3S,minimum:r.minimumDemandM3S,reserve:r.outletShortfallReserveM3S,screen:r.requiredSupplyM3S,volume:r.requiredVolumeM3}));
});

const electricBinding=(linkId,wireToWaterEfficiency=.72,auxiliaryRunningW=20)=>({linkId,wireToWaterEfficiency,auxiliaryRunningW,source:s});
const electricBudget=(bindings,availableContinuousW=10000,availableEnergyWh=100000)=>({basis:'fixed-head-steady-running-pumps-only',bindings,availableContinuousW,availableEnergyWh,source:s});
test('one actual hydraulic pump: independent power, duration and scenario-selective energy failure',()=>{
 const x=single();x.network.nodes[1].demandM3S=.001;x.network.links=[pump(.00705)];
 x.scenarios=[event('short',['O1'],1800),event('long',['O1'],7200)];
 const baseline=runFireWaterScenarios(x);x.pumpElectrical=electricBudget([electricBinding('P')]);
 const original=JSON.stringify(x),r=runFireWaterScenarios(x);
 let lo=.001,hi=.02;for(let i=0;i<100;i++){const q=(lo+hi)/2;if(1e6*(q-.001)**2+200000*q*q>46)hi=q;else lo=q;}const q=(lo+hi)/2;
 const hydraulicW=9810*q*(10-200000*q*q),expectedW=hydraulicW/.72+20;
 for(const [i,row] of r.results.entries()){
  const d=row.pumpElectrical;assert.equal(row.hydraulicStatus,baseline.results[i].status);assert.equal(row.status,'pass-given-inputs');assert.deepEqual(row.hydraulic,baseline.results[i].hydraulic);
  close(d.pumpRows[0].hydraulicW,hydraulicW,1e-6);close(d.runningPowerW,expectedW,1e-6);close(d.runningEnergyWh,expectedW*row.scenario.durationS/3600,1e-6);close(d.pumpRows[0].balanceResidualW,0,1e-9);massEnergy(row);
 }
 x.pumpElectrical.availableEnergyWh=expectedW;
 const revised=runFireWaterScenarios(x);assert.equal(revised.results[0].status,'pass-given-inputs');assert.equal(revised.results[1].status,'fail');assert.equal(revised.results[1].pumpElectrical.eventEnergy,'fail');assert.deepEqual(revised.results[0].hydraulic,r.results[0].hydraulic);assert.equal(revised.results[0].pumpElectrical.runningPowerW,r.results[0].pumpElectrical.runningPowerW);assert.equal(revised.pumpElectricalCoverage.allHydraulicAndElectricalChecksPassed,false);
 assert.equal(JSON.stringify({...x,pumpElectrical:{...x.pumpElectrical,availableEnergyWh:100000}}),original);
 console.log('one actual pump electric',JSON.stringify({q,hydraulicW,expectedW,actualW:r.results[0].pumpElectrical.runningPowerW,shortWh:r.results[0].pumpElectrical.runningEnergyWh,longWh:r.results[1].pumpElectrical.runningEnergyWh,limitWh:expectedW,short:revised.results[0].status,long:revised.results[1].status}));
});
test('two parallel actual pump points: aggregate running boundary and missing/unsupported bindings',()=>{
 const x=fixture();x.network.links=[{...pump(.00705),id:'P1',name:'P1'},{...pump(.00705),id:'P2',name:'P2',to:'B'}];x.scenarios=[event('both',['O1','O2'],1800)];
 x.pumpElectrical=electricBudget([electricBinding('P1',.72,20),electricBinding('P2',.8,40)]);
 const original=JSON.stringify(x),r=runFireWaterScenarios(x).results[0],q=Math.sqrt(46/1200000),h=9810*q*(10-200000*q*q),expected=h/.72+20+h/.8+40;
 close(r.actualSupplyM3S,2*q,1e-9);close(r.pumpElectrical.runningPowerW,expected,1e-6);close(r.pumpElectrical.runningEnergyWh,expected/2,1e-6);assert.equal(r.status,'pass-given-inputs');massEnergy(r);
 const missing=JSON.parse(original);missing.pumpElectrical.bindings.pop();const m=runFireWaterScenarios(missing).results[0];assert.equal(m.pumpElectrical.status,'blocked');assert.equal(m.status,'requires-review');assert.equal(m.pumpElectrical.runningPowerW,null);assert.equal(m.pumpElectrical.runningEnergyWh,null);close(m.pumpElectrical.knownRunningPowerW,h/.72+20,1e-6);assert.equal(m.pumpElectrical.pumpRows[1].issue,'missing electrical binding');assert.deepEqual(m.hydraulic,r.hydraulic);
 const bad=JSON.parse(original);bad.network.links[1].maximumFlowM3S=.003;const b=runFireWaterScenarios(bad).results[0];assert.equal(b.status,'fail');assert.equal(b.pumpElectrical.runningPowerW,null);assert.equal(b.pumpElectrical.status,'blocked');
 for(const change of [y=>y.pumpElectrical.bindings.push(electricBinding('unknown')),y=>y.pumpElectrical.bindings.push(electricBinding('P1')),y=>y.pumpElectrical.bindings[0].wireToWaterEfficiency=0,y=>y.pumpElectrical.source='']){const y=JSON.parse(original);change(y);assert.throws(()=>runFireWaterScenarios(y));}
 assert.equal(JSON.stringify(x),original);assert.equal(r.pumpElectrical.installedSourceVerified,false);assert.equal(r.pumpElectrical.wholeBuildingElectricalVerified,false);
 console.log('parallel actual pumps electric',JSON.stringify({q,hydraulicWPerPump:h,expectedW:expected,actualW:r.pumpElectrical.runningPowerW,actualWh:r.pumpElectrical.runningEnergyWh,missingKnownW:m.pumpElectrical.knownRunningPowerW,missingTotal:m.pumpElectrical.runningPowerW,unsupported:b.status}));
});

function distributionFixture(scenarioId,links){
 const electrical=listMepSystemDesignTools().find(t=>t.id==='electrical.distribution-tree').inputExample;
 const bindings=links.map((linkId,i)=>{
  const c=electrical.circuits[i+1],l=c.loads[0];l.installedRealPowerW=0;l.coincidentFactor=1;l.powerFactor=.8;
  return {linkId,circuitId:c.id,loadId:l.id,source:s};
 });
 return {scenarioId,electrical,bindings,source:s};
}
test('actual hydraulic duty feeds dedicated distribution slots, independently checked current and source balance',()=>{
 for(const count of [1,2]){
  const x=count===1?single():fixture();
  x.network.links=count===1?[pump(.00705)]:[{...pump(.00705),id:'P1',name:'P1'},{...pump(.00705),id:'P2',name:'P2',to:'B'}];
  const ids=x.network.links.map(p=>p.id);
  x.scenarios=[event('short',x.outlets.map(o=>o.id),1800),event('long',x.outlets.map(o=>o.id),7200)];
  x.pumpElectrical=electricBudget(ids.map(k=>electricBinding(k)));
  x.pumpDistribution=x.scenarios.map(sc=>distributionFixture(sc.id,ids));
  const original=JSON.stringify(x),a=runFireWaterScenarios(x);
  const q=Math.sqrt(46/1200000),w=9810*q*(10-200000*q*q)/.72+20;
  for(const row of a.results){
   const d=row.pumpDistribution;assert.equal(d.status,'pass-given-inputs');assert.equal(row.status,'pass-given-inputs');
   close(row.pumpElectrical.runningPowerW,count*w,1e-6);
   close(d.sourceDemandW,d.backgroundDemandW+count*w,1e-6);close(d.sourceBalanceResidualW,0,1e-8);
   for(const m of d.pumpLoads){
    const c=d.distribution.results.circuits.find(c=>c.id===m.circuitId);
    close(c.currentA,w/.8/(Math.sqrt(3)*400),1e-8);
    const own=x.pumpDistribution[0].electrical.circuits.find(c=>c.id===m.circuitId);
    const drop=(w*own.cable.resistanceOhmPerKm+w*.75*own.cable.reactanceOhmPerKm)*own.cable.lengthM/1000/400;
    close(c.voltageDropV,drop,1e-8);
   }
   assert.equal(d.distribution.results.shortCircuitCalculated,false);massEnergy(row);
  }
  assert.equal(JSON.stringify(x),original);
  const y=JSON.parse(original);y.pumpDistribution[1].electrical.source.capacityVA=1;
  const b=runFireWaterScenarios(y);assert.equal(b.results[1].pumpDistribution.status,'fail');assert.equal(b.results[1].status,'fail');assert.deepEqual(b.results[0],a.results[0]);assert.deepEqual(b.results[1].hydraulic,a.results[1].hydraulic);
  const z=JSON.parse(original);z.pumpDistribution[1].bindings[0].loadId='foreign';
  const c=runFireWaterScenarios(z);assert.equal(c.results[1].pumpDistribution.status,'blocked');assert.equal(c.results[1].pumpDistribution.distribution,null);assert.equal(c.results[1].status,'requires-review');assert.deepEqual(c.results[0],a.results[0]);
  const m=JSON.parse(original);m.pumpElectrical.bindings.pop();const missing=runFireWaterScenarios(m);assert.equal(missing.results[0].pumpDistribution.status,'blocked');assert.equal(missing.results[0].pumpDistribution.distribution,null);
  const u=JSON.parse(original);u.pumpDistribution.pop();assert.equal(runFireWaterScenarios(u).results[1].pumpDistribution.status,'blocked');
  for(const change of [v=>v.pumpDistribution[0].electrical.circuits[1].loads[0].installedRealPowerW=10,v=>v.pumpDistribution[0].electrical.circuits[1].loads[0].coincidentFactor=.5,v=>v.pumpDistribution[0].bindings.push(v.pumpDistribution[0].bindings[0])]){
   const v=JSON.parse(original);change(v);assert.equal(runFireWaterScenarios(v).results[0].pumpDistribution.status,'blocked');
  }
  console.log('actual pump distribution',JSON.stringify({count,expectedPumpW:w,sourceDemandW:a.results[0].pumpDistribution.sourceDemandW,backgroundW:a.results[0].pumpDistribution.backgroundDemandW,currentA:a.results[0].pumpDistribution.distribution.results.circuits.find(c=>c.id==='A').currentA,failed:b.results[1].status,blocked:c.results[1].status}));
 }
});
