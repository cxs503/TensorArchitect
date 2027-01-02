import './hvac/equipment-port-fit.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {listMepSystemDesignTools,runMepSystemDesignTool,MEP_SYSTEM_DESIGN_LIMITS} from '../dist/core/mep-system-design.js';

const catalog=listMepSystemDesignTools();
const example=id=>structuredClone(catalog.find(x=>x.id===id).inputExample);
const run=(id,input=example(id))=>runMepSystemDesignTool(id,input);
const near=(a,b,t=1e-10)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const HVAC='hvac.room-load-series',ELEC='electrical.distribution-tree',NET='intelligent.network-capacity',WATER='plumbing.pressure-tree',FIRE='fire.cause-effect';
const invalid=(id,input)=>assert.throws(()=>run(id,input),e=>e.code==='invalid_input');

test('five descriptors run their explicit synthetic examples with detached input and no approval',()=>{
 assert.equal(catalog.length,5);assert.equal(new Set(catalog.map(x=>x.id)).size,5);
 for(const d of catalog){const before=structuredClone(d.inputExample),r=run(d.id,d.inputExample);assert.equal(r.status,'calculated',d.id);assert.deepEqual(d.inputExample,before);assert.deepEqual(r.input,before);assert.deepEqual(run(d.id,r.input).results,r.results);for(const k of ['engineeringApproved','regulatoryComplianceChecked','readyForConstruction','sourceEvidenceVerified'])assert.equal(r[k],false);assert.ok(r.tables.length>0);assert.ok(r.tables.every(t=>t.columns.length<=8));assert.ok(r.limitations.length>0);for(const diagram of r.diagrams){const ids=new Set(diagram.nodes.map(n=>n.id));assert.equal(ids.size,diagram.nodes.length);assert.ok(diagram.edges.every(e=>ids.has(e.from)&&ids.has(e.to)));}}
 catalog[0].inputExample.rooms[0].areaM2=999;assert.equal(listMepSystemDesignTools()[0].inputExample.rooms[0].areaM2,40);catalog[0].inputExample.rooms[0].areaM2=40;
 assert.throws(()=>run('toString',{}),e=>e.code==='unsupported_tool');
});

test('HVAC component, dry-air sensible and moisture balances have independent closed-form results',()=>{
 const r=run(HVAC).results,a=r.rooms[0].series[0],b=r.rooms[1].series[0];
 // 0.1 m³/s * 1.2 kgDA/m³ * 1000 J/(kgDA K) * 8 K = 960 W.
 // Latent: 0.12 kgDA/s * 2.5 MJ/kgWater * (0.012−0.008) = 1200 W.
 near(a.outdoorSensibleW,960);near(a.outdoorLatentW,1200);near(a.sensibleW,2260);near(a.latentW,1300);near(a.coolingW,3560);near(b.coolingW,2660);
 near(r.systems[0].peakCoolingW,6220);near(r.systems[0].noncoincidentCoolingW,6280);near(r.systems[0].coolingKWh,10.76);near(r.energyIntervals[0].coolingKW,6.22);near(r.energyIntervals[1].coolingKW,4.54);assert.equal(r.thermalModelExecuted,false);
});

test('HVAC system coincidence sums same time and never sums each room separate maximum',()=>{
 const x=example(HVAC);x.rooms.forEach(r=>r.series.forEach(s=>{s.outdoorAirM3S=0;s.envelopeSensibleW=0;s.solarSensibleW=0;s.internalLatentW=0;}));
 x.rooms[0].series[0].internalSensibleW=10000;x.rooms[0].series[1].internalSensibleW=0;x.rooms[1].series[0].internalSensibleW=0;x.rooms[1].series[1].internalSensibleW=12000;x.systems[0].coolingCapacityW=13000;
 const r=run(HVAC,x).results;near(r.systems[0].peakCoolingW,12000);near(r.systems[0].noncoincidentCoolingW,22000);near(r.systems[0].coolingKWh,22);assert.equal(r.systems[0].peakCoolingIntervalId,'H2');
});

test('HVAC opposite room heat/cool loads and latent humidification remain separate',()=>{
 const x=example(HVAC);for(const r of x.rooms)for(const s of r.series){s.outdoorAirM3S=0;s.envelopeSensibleW=0;s.solarSensibleW=0;s.internalLatentW=-200;}
 x.rooms[0].series.forEach(s=>s.internalSensibleW=-1000);x.rooms[1].series.forEach(s=>s.internalSensibleW=700);
 const r=run(HVAC,x).results;near(r.systems[0].series[0].heatingW,1000);near(r.systems[0].series[0].coolingW,700);near(r.systems[0].series[0].humidificationW,400);near(r.rooms[0].humidificationKWh,.4);
});

test('HVAC supplied equipment capacity is a numeric failure, never a suppressed overload',()=>{
 const x=example(HVAC);x.systems[0].coolingCapacityW=6000;const r=run(HVAC,x);assert.equal(r.status,'requires-correction');assert.equal(r.results.checks.find(c=>c.id==='SYS-1-cooling').status,'fail');assert.ok(r.issues.some(i=>i.id==='SYS-1-cooling'));
});

test('HVAC rejects missing, duplicate and cross-system interval references',()=>{
 for(const mutate of [x=>x.rooms[0].series.pop(),x=>x.rooms[0].series[1].intervalId='H1',x=>x.rooms[0].series[1].intervalId='H3',x=>x.rooms[0].systemId='unknown',x=>x.rooms[0].id='SYS-1']){const x=example(HVAC);mutate(x);invalid(HVAC,x);}
});

test('HVAC validates chronological intervals, civil dates and explicit units',()=>{
 for(const mutate of [x=>x.intervals[1].start=x.intervals[0].start,x=>x.intervals[0].end=x.intervals[0].start,x=>x.intervals[0].start='2026-02-30T09:00:00+08:00',x=>x.intervals[0].start='2026-07-01T09:00:00',x=>x.intervals[0].start='2026-07-01T09:00:00+15:00',x=>x.rooms[0].indoorHumidityRatio=-1,x=>x.air.dryAirDensityKgM3='1.2',x=>x.mode='steady-guessed-annual']){const x=example(HVAC);mutate(x);invalid(HVAC,x);}
});

test('HVAC complete per-room series may be out of order and are matched by interval ID',()=>{
 const x=example(HVAC),expected=run(HVAC).results;x.rooms[0].series.reverse();assert.deepEqual(run(HVAC,x).results,expected);
});

test('HVAC duration is real elapsed time, gaps are not filled or annualized',()=>{
 const x=example(HVAC);x.intervals[1].start='2026-07-02T10:00:00+08:00';x.intervals[1].end='2026-07-02T10:30:00+08:00';const r=run(HVAC,x).results;near(r.periodHours,1.5);near(r.systems[0].coolingKWh,6.22+4.54*.5);assert.equal(r.annualKWh,undefined);
});

test('electrical subtree power, balanced current and cumulative drop match hand arithmetic',()=>{
 const r=run(ELEC).results,m=r.circuits.find(c=>c.id==='MAIN'),a=r.circuits.find(c=>c.id==='A'),b=r.circuits.find(c=>c.id==='B');
 near(r.source.realPowerW,12000);near(m.currentA,12000/(Math.sqrt(3)*400));near(m.voltageDropV,12000*.05/400);near(a.voltageDropV,4000*.02/400);near(a.cumulativeVoltageDropV,1.7);near(b.cumulativeVoltageDropV,2.1);near(b.receivingVoltageV,397.9);assert.equal(r.shortCircuitCalculated,false);assert.equal(r.protectionCoordinationChecked,false);
});

test('electrical demand factor is applied once; signed reactive power cancels at a shared parent',()=>{
 const x=example(ELEC);x.circuits[1].loads[0].installedRealPowerW=8000;x.circuits[1].loads[0].coincidentFactor=.5;x.circuits[1].loads[0].powerFactor=.8;x.circuits[2].loads[0].installedRealPowerW=4000;x.circuits[2].loads[0].powerFactor=.8;x.circuits[2].loads[0].reactiveMode='leading';
 const r=run(ELEC,x).results;near(r.source.realPowerW,8000);near(r.source.reactivePowerVar,0);near(r.circuits.find(x=>x.id==='A').reactivePowerVar,3000);near(r.circuits.find(x=>x.id==='B').reactivePowerVar,-3000);near(r.source.apparentPowerVA,8000);
});

test('electrical single-phase includes equal outbound/return conductor drop',()=>{
 const x=example(ELEC);x.source.phase='single-phase';x.source.voltageV=230;const r=run(ELEC,x).results,m=r.circuits.find(c=>c.id==='MAIN');near(m.currentA,12000/230);near(m.voltageDropV,2*12000*.05/230);
});

test('electrical capacitive voltage rise uses signed Q and absolute deviation comparison',()=>{
 const x=example(ELEC);x.circuits=x.circuits.slice(0,2);x.circuits[1].loads[0].powerFactor=.5;x.circuits[1].loads[0].reactiveMode='leading';x.circuits[1].cable.resistanceOhmPerKm=0;x.circuits[1].cable.reactanceOhmPerKm=100;x.circuits[1].maxVoltageDeviationFraction=.001;const r=run(ELEC,x),a=r.results.circuits.find(c=>c.id==='A');assert.ok(a.voltageDropV<0);assert.ok(a.receivingVoltageV>400);assert.equal(r.status,'requires-correction');assert.equal(r.results.checks.find(c=>c.id==='A-voltage').status,'fail');
});

test('electrical ampacity correction and independently supplied protective values produce explicit failures',()=>{
 const x=example(ELEC),c=x.circuits[1];c.cable.correctionFactors=[{id:'a',factor:.8,source:'test'},{id:'b',factor:.5,source:'test'}];c.protection.breakingCapacityA=2000;c.protection.prospectiveShortCircuitA=3000;const r=run(ELEC,x),a=r.results.circuits.find(c=>c.id==='A');assert.equal(r.status,'requires-correction');near(a.ampacityA,16);assert.equal(r.results.checks.find(c=>c.id==='A-rating-cable').status,'fail');assert.equal(r.results.checks.find(c=>c.id==='A-overload').status,'fail');assert.equal(r.results.checks.find(c=>c.id==='A-breaking').status,'fail');
});

test('electrical accepts unordered tree data but rejects cycles, disconnected parents and duplicate loads',()=>{
 const expected=run(ELEC).results;const shuffled=example(ELEC);shuffled.circuits.reverse();const actual=run(ELEC,shuffled).results;near(actual.source.realPowerW,expected.source.realPowerW);for(const c of actual.circuits)near(c.cumulativeVoltageDropV,expected.circuits.find(x=>x.id===c.id).cumulativeVoltageDropV);
 for(const mutate of [x=>x.circuits[0].parentId='A',x=>x.circuits[1].parentId='MISSING',x=>x.circuits[2].id='A',x=>x.circuits[2].loads[0].id=x.circuits[1].loads[0].id,x=>x.circuits[0].id='SUPPLY',x=>x.source.phase='mixed-3p-1p']){const x=example(ELEC);mutate(x);invalid(ELEC,x);}
});

test('electrical zero loads return zero current/drop without nonfinite PF quantities',()=>{
 const x=example(ELEC);x.circuits.forEach(c=>c.loads=[]);const r=run(ELEC,x);assert.equal(r.status,'calculated');assert.ok(r.results.circuits.every(c=>c.currentA===0&&c.voltageDropV===0));
});

test('network PoE supply losses, storage decimal bytes and UPS energy have independent arithmetic',()=>{
 const r=run(NET).results,s=r.switches.find(x=>x.id==='SW-EDGE');near(s.poeAllocatedW,40);near(s.inputPowerW,20+40/.8);near(s.upstreamMbps,48);near(r.switches.find(x=>x.id==='SW-CORE').upstreamMbps,48);near(r.storage.requiredStorageTB,8e6*7*86400/8/1e12*1.1);near(r.ups.loadPowerW,100);near(r.ups.loadVA,125);near(r.ups.batteryDrawW,130);near(r.ups.runtimeHours,160/130);
});

test('network counts physical switch links separately from endpoint ports',()=>{
 const x=example(NET);x.switches[0].interSwitchPorts=1;const r=run(NET,x);assert.equal(r.results.switches.find(x=>x.id==='SW-CORE').interSwitchPortCount,2);assert.equal(r.results.checks.find(x=>x.id==='SW-CORE-network-ports').status,'fail');
});

test('network capacity failures identify port, PoE, single-port, upstream, storage and UPS bottlenecks',()=>{
 const x=example(NET);Object.assign(x.switches[1],{endpointPorts:1,poePorts:1,poePortLimitW:10,poeBudgetW:20,uplinkCapacityMbps:10});x.storage.usableCapacityTB=.1;Object.assign(x.ups,{ratedPowerW:80,ratedVA:100,requiredRuntimeHours:2});const r=run(NET,x);for(const id of ['SW-EDGE-ports','SW-EDGE-poe-ports','SW-EDGE-poe-budget','SW-EDGE-uplink','CAM-1-poe-port','AP-1-poe-port','storage-capacity','ups-watts','ups-va','ups-runtime'])assert.equal(r.results.checks.find(x=>x.id===id).status,'fail',id);
});

test('network local AC input is counted once and recording fraction changes storage only',()=>{
 const x=example(NET);x.devices[0].localInputPowerW=25;x.devices[0].recordingFraction=.25;const r=run(NET,x).results;near(r.ups.loadPowerW,125);near(r.storage.requiredStorageTB,.66528/4);near(r.switches.find(x=>x.id==='SW-CORE').upstreamMbps,48);
});

test('network rejects cycles, unknown switch references, duplicate IDs and incompatible PoE counts',()=>{
 for(const mutate of [x=>x.switches[0].parentSwitchId='SW-EDGE',x=>x.devices[0].switchId='UNKNOWN',x=>x.devices[0].id='SW-CORE',x=>x.devices[0].poweredPortCount=2,x=>x.devices[0].poweredPortCount=0,x=>x.switches[0].poePorts=9,x=>x.ups.inverterEfficiency=0]){const x=example(NET);mutate(x);invalid(NET,x);}
});

test('network parent references cannot alias the internal virtual root',()=>{
 const small=example(NET),large=example(NET);
 large.switches[0].id='SYSTEM-ROOT';large.switches[1].parentSwitchId='SYSTEM-ROOT';
 large.ups.batteryNominalWh=400; // explicit larger synthetic UPS, same required runtime
 large.switches.push({...large.switches[0],id:'SYSTEM-ROOT-0',name:'Declared second root',parentSwitchId:null},
  {...large.switches[1],id:'SECOND-EDGE',name:'Declared second branch',parentSwitchId:'SYSTEM-ROOT-0'});
 for(const [x,alias,expectedPower] of [[small,'SYSTEM-ROOT',100],[large,'SYSTEM-ROOT-0-0',150]]){
  const original=structuredClone(x),r=run(NET,x),ids=new Set(r.diagrams[0].nodes.map(n=>n.id));
  assert.equal(r.status,'calculated');near(r.results.ups.loadPowerW,expectedPower);
  assert.ok(r.diagrams[0].edges.every(e=>ids.has(e.from)&&ids.has(e.to)));
  assert.deepEqual(x,original);
  for(const parent of [alias,'MISSING','CAM-1']){
   const bad=structuredClone(x);bad.switches[0].parentSwitchId=parent;
   assert.throws(()=>run(NET,bad),e=>e.code==='invalid_input'&&e.path==='input.switches.0.parentSwitchId');
  }
  const cycle=structuredClone(x);cycle.switches[0].parentSwitchId=cycle.switches[1].id;invalid(NET,cycle);
 }
});

test('network idle zero power does not manufacture an infinite runtime or a passing runtime check',()=>{
 const x=example(NET);x.devices=[];x.switches.forEach(s=>s.baseInputPowerW=0);x.ups.idleInputPowerW=0;const r=run(NET,x);assert.equal(r.results.ups.runtimeHours,null);assert.ok(!r.results.checks.some(c=>c.id==='ups-runtime'));assert.ok(r.issues.some(i=>i.id==='zero-ups-demand'));
});

test('plumbing branch flows satisfy continuity, energy and independently substituted Colebrook equation',()=>{
 const r=run(WATER).results;near(r.sourceFlowM3S,.0005);near(r.totalDemandM3S,.0005);near(r.continuityResidualM3S,0);const n=example(WATER);for(const row of r.nodes){const input=n.nodes.find(v=>v.id===row.id),d=input.pipe.diameterM,v=row.flowM3S/(Math.PI*d*d/4),re=1000*v*d/.001;near(row.velocityMS,v);near(row.reynolds,re);near(1/Math.sqrt(row.frictionFactor)+2*Math.log10(2.51/(re*Math.sqrt(row.frictionFactor))),0,1e-8);const loss=row.frictionFactor*10/d*1000*v*v/2;near(row.lossPa,loss);const parent=r.nodes.find(v=>v.id===row.parentId)??n.source;near(row.pressurePa,parent.pressurePa+1000*9.81*(parent.elevationM-row.elevationM)-loss);}
});

test('plumbing laminar loss matches Hagen-Poiseuille without using the hydraulic module as oracle',()=>{
 const x=example(WATER);x.nodes=x.nodes.slice(0,1);x.nodes[0].demandM3S=1e-6;const r=run(WATER,x).results.nodes[0],expected=128*.001*10*1e-6/(Math.PI*.05**4);assert.equal(r.regime,'laminar');near(r.lossPa,expected);near(r.frictionFactor,64/r.reynolds);
});

test('plumbing zero demand retains hydrostatic pressure and zero pipe loss',()=>{
 const x=example(WATER);x.nodes.forEach(n=>n.demandM3S=0);const r=run(WATER,x).results;near(r.sourceFlowM3S,0);for(const n of r.nodes){near(n.lossPa,0);near(n.pressurePa,300000-1000*9.81*n.elevationM);assert.equal(n.frictionFactor,null);}
});

test('plumbing transition Reynolds range is exposed for review',()=>{
 const x=example(WATER);x.nodes=x.nodes.slice(0,1);x.nodes[0].demandM3S=3000*Math.PI*.05*.001/(4*1000);const r=run(WATER,x);near(r.results.nodes[0].reynolds,3000);assert.equal(r.results.nodes[0].regime,'transition-review');assert.equal(r.status,'requires-review');
});

test('plumbing static lift and minor loss produce explicit low-pressure/velocity failures',()=>{
 const x=example(WATER);x.nodes[2].elevationM=100;x.nodes[2].pipe.minorLossCoefficient=20;x.nodes[2].pipe.maxVelocityMS=.1;const r=run(WATER,x);assert.equal(r.status,'requires-correction');assert.ok(r.results.nodes.find(n=>n.id==='TAP-B').pressurePa<0);assert.equal(r.results.checks.find(x=>x.id==='TAP-B-min-pressure').status,'fail');assert.equal(r.results.checks.find(x=>x.id==='TAP-B-velocity').status,'fail');
});

test('plumbing rejects cyclic networks, invalid dimensions, roughness and pressure intervals',()=>{
 for(const mutate of [x=>x.nodes[0].parentId='TAP-B',x=>x.nodes[0].pipe.diameterM=0,x=>x.nodes[0].pipe.lengthM=0,x=>x.nodes[0].pipe.roughnessM=.01,x=>x.nodes[0].maxPressurePa=0,x=>x.nodes[0].demandM3S=-1,x=>x.fluid.dynamicViscosityPaS=0,x=>x.nodes[1].pipe.id=x.nodes[0].pipe.id]){const x=example(WATER);mutate(x);invalid(WATER,x);}
});

test('fire all, any and at-least logic is actually evaluated against scenarios',()=>{
 const x=example(FIRE);x.scenarios[0].activeSignalIds=['SMOKE-A'];let r=run(FIRE,x);assert.equal(r.results.scenarios[0].status,'fail');assert.equal(r.results.scenarios[0].outputs[0].state,'stopped');x.rules[0].condition.operator='any';r=run(FIRE,x);assert.equal(r.results.scenarios[0].status,'pass');x.rules[0].condition={operator:'at-least',signalIds:['SMOKE-A','SMOKE-B'],minActive:2};assert.equal(run(FIRE,x).results.scenarios[0].status,'fail');x.rules[0].condition.minActive=1;assert.equal(run(FIRE,x).results.scenarios[0].status,'pass');
});

test('fire late command fails and matching same-state commands use earliest response',()=>{
 const x=example(FIRE);x.rules[0].actions[0].delaySeconds=2;assert.equal(run(FIRE,x).results.scenarios[0].checks[0].reason,'late-command');x.rules.push({...structuredClone(x.rules[0]),id:'R2',actions:[{outputId:'FAN',state:'running',delaySeconds:.5}]});const r=run(FIRE,x);assert.equal(r.results.scenarios[0].status,'pass');near(r.results.scenarios[0].outputs[0].delaySeconds,.5);assert.equal(r.results.potentialConflicts.length,0);
});

test('fire opposite positive-logic commands are statically conflicting even if a chosen scenario hides one',()=>{
 const x=example(FIRE);x.signals.push({id:'MANUAL',name:'Manual',kind:'manual',zoneId:'ZONE-1',source:'test'});x.rules.push({id:'R2',name:'Opposite command',condition:{operator:'any',signalIds:['MANUAL']},actions:[{outputId:'FAN',state:'stopped',delaySeconds:0}],source:'test'});const r=run(FIRE,x);assert.equal(r.results.scenarios[0].status,'pass');assert.equal(r.status,'requires-correction');assert.equal(r.results.potentialConflicts.length,1);x.scenarios[0].activeSignalIds.push('MANUAL');const rr=run(FIRE,x);assert.equal(rr.results.scenarios[0].outputs[0].conflict,true);assert.equal(rr.results.scenarios[0].checks[0].reason,'conflicting-commands');
});

test('fire missing signal/output/state references are review issues and invalid rules are not executed',()=>{
 for(const mutate of [x=>x.rules[0].condition.signalIds[0]='MISSING',x=>x.rules[0].actions[0].outputId='MISSING',x=>x.rules[0].actions[0].state='INVALID']){const x=example(FIRE);mutate(x);const r=run(FIRE,x);assert.equal(r.status,'requires-correction');assert.deepEqual(r.results.invalidRuleIds,['R1']);assert.deepEqual(r.results.scenarios[0].triggeredRuleIds,[]);assert.ok(r.issues.some(i=>i.severity==='error'));}
});

test('fire unknown expected references and unknown active signals cannot pass a scenario',()=>{
 for(const mutate of [x=>x.scenarios[0].activeSignalIds.push('MISSING'),x=>x.scenarios[0].expectedOutputs[0].outputId='MISSING',x=>x.scenarios[0].expectedOutputs[0].state='INVALID']){const x=example(FIRE);mutate(x);assert.equal(run(FIRE,x).results.scenarios[0].status,'fail');}
});

test('fire empty scenarios/rules remain review and feedback is never claimed to be verified',()=>{
 const x=example(FIRE);x.rules=[];x.scenarios=[];const r=run(FIRE,x);assert.equal(r.status,'requires-review');assert.equal(r.results.feedbackVerified,false);assert.equal(r.results.statutoryLogicValidated,false);assert.ok(r.issues.some(i=>i.id==='no-rules'));assert.ok(r.issues.some(i=>i.id==='no-scenarios'));
});

test('fire rejects ambiguous duplicate commands, invalid k-of-n and ID collisions',()=>{
 for(const mutate of [x=>x.rules[0].actions.push({...x.rules[0].actions[0]}),x=>x.rules[0].condition={operator:'at-least',signalIds:['SMOKE-A'],minActive:2},x=>x.rules[0].condition.minActive=1,x=>x.rules[0].id='FAN',x=>x.outputs[0].safeState='not-in-states']){const x=example(FIRE);mutate(x);invalid(FIRE,x);}
});

for(const tool of [HVAC,ELEC,NET,WATER,FIRE])test(tool+' rejects accessors, sparse arrays, unsafe keys and forged approval fields',()=>{
 let x=example(tool),called=false;Object.defineProperty(x.basis,'note',{enumerable:true,get(){called=true;return 'bad';}});invalid(tool,x);assert.equal(called,false);
 x=example(tool);x.engineeringApproved=true;invalid(tool,x);
 x=example(tool);Object.defineProperty(x.basis,'__proto__',{value:'bad',enumerable:true});invalid(tool,x);
 x=example(tool);const key={ [HVAC]:'rooms',[ELEC]:'circuits',[NET]:'devices',[WATER]:'nodes',[FIRE]:'rules'}[tool];delete x[key][0];invalid(tool,x);
 x=example(tool);x.basis.note=Infinity;invalid(tool,x);
 x=example(tool);x.basis.note=x;invalid(tool,x);
});

test('input limits are enforced and tool outputs remain finite under valid bounded examples',()=>{
 assert.equal(MEP_SYSTEM_DESIGN_LIMITS.treeNodes,300);const x=example(ELEC);x.circuits=Array.from({length:301},(_,i)=>({...x.circuits[0],id:'C'+i,parentId:'SUPPLY'}));invalid(ELEC,x);
 const y=example(WATER);y.nodes[0].pipe.diameterM=Number.MIN_VALUE;assert.throws(()=>run(WATER,y),e=>e.code==='non_finite_result'||e.code==='invalid_input'||e instanceof RangeError);
});

for(const d of listMepSystemDesignTools())test(d.id+' output unit paths resolve to actual calculated numeric fields',()=>{
 const r=run(d.id),paths=Object.entries(d.outputUnits);assert.ok(paths.length>0);
 const resolve=(value,tokens)=>{if(!tokens.length)return[value];const [key,...rest]=tokens;if(key==='*'){assert.ok(Array.isArray(value));return value.flatMap(v=>resolve(v,rest));}assert.ok(value&&Object.prototype.hasOwnProperty.call(value,key),tokens.join('.'));return resolve(value[key],rest);};
 for(const [path,unit] of paths){assert.ok(path.startsWith('results.'));assert.ok(!path.includes('.checks.'));assert.ok(typeof unit==='string'&&unit.length>0);const values=resolve(r,path.split('.'));assert.ok(values.length>0,path);assert.ok(values.every(v=>v===null||typeof v==='number'&&Number.isFinite(v)),path);}
 const again=listMepSystemDesignTools().find(x=>x.id===d.id);d.outputUnits['results.fake']='m';assert.equal(again.outputUnits['results.fake'],undefined);
});

test('input path unit contracts cover actual target values and distinguish energy from head/current',()=>{
 const resolve=(v,parts)=>{if(!parts.length)return[v];const [k,...rest]=parts;if(v==null)return[];if(k==='*'){assert.ok(Array.isArray(v));return v.flatMap(x=>resolve(x,rest));}return Object.hasOwn(v,k)?resolve(v[k],rest):[];};
 for(const d of listMepSystemDesignTools()){assert.ok(Object.keys(d.inputPathUnits).length>0);for(const [path,unit] of Object.entries(d.inputPathUnits)){assert.ok(!path.startsWith('input.'));assert.equal(typeof unit,'string');const values=resolve(d.inputExample,path.split('.'));if(path!=='rules.*.condition.minActive')assert.ok(values.length>0,path);assert.ok(values.every(v=>typeof v==='number'&&Number.isFinite(v)),path);}}
 const byId=new Map(listMepSystemDesignTools().map(d=>[d.id,d]));assert.equal(byId.get(WATER).inputPathUnits['nodes.*.pipe.lengthM'],'m');assert.equal(byId.get(ELEC).inputPathUnits['circuits.*.protection.ratingA'],'A');assert.equal(byId.get(HVAC).outputUnits['results.rooms.*.coolingKWh'],'kWh');
});

// Run the independent moist-air kernel regressions in the standard root test gate.
import "./hvac/psychrometrics.test.mjs";

// Integration: include merged specialist regressions in the existing root gate.
import './electrical/asymmetric-faults.test.mjs';
import './fire/fire-water-scenarios.test.mjs';
import './fire/fire-water-model-pipes.test.mjs';
import './fire/fire-water-room-coverage-authored.test.mjs';
import './fire/staged-water-storage.test.mjs';

// Reviewed specialist suites participate in the normal regression gate.
import './hvac/smoke-airflow.test.mjs';
import './electrical/conductor-thermal-duty.test.mjs';
import './plumbing/hot-water-recirculation.test.mjs';

// Register the specialist fixed-flow supply-duct regression in the root gate.
import './hvac/supply-duct-balance.test.mjs';

// Register the specialist fixed-speed fan operating-point regression.
import './hvac/fan-system-operating-point.test.mjs';

// Integration: execute the reviewed specialist suite in the existing root regression gate.
import './hvac/pressure-driven-supply-tree.test.mjs';
import './plumbing/pump-suction-envelope.test.mjs';
import './fire/tank-pump-drawdown.test.mjs';
import './fire/tank-pump-npsh.test.mjs';

// Integration: run the bounded parallel pump duty regression in the existing root gate.
import './plumbing/parallel-pump-duty.test.mjs';

// Integration: register bounded identical parallel tank drawdown in the existing root gate.
import './fire/parallel-tank-drawdown.test.mjs';

// Integration: register staged pump switching in the existing root gate.
import './fire/staged-pump-switch.test.mjs';
import './fire/tank-pump-electric-duty.test.mjs';

// Integration: continuous parallel pump NPSH in the existing root gate.
import "./fire/parallel-tank-npsh.test.mjs";

// Integration: equal-service condenser heat recovery regression.
import "./energy/reheat-recovery-duty.test.mjs";

// Integration: closed-loop hydronic pump duty and standby energy regression.
import "./energy/hydronic-pump-duty.test.mjs";

// Integration: restore all seven suites identified by main CI 48897792646.
import './energy/heating-performance.test.mjs';
import './hvac/closed-expansion-vessel.test.mjs';
import './hvac/closed-loop-pressure-envelope.test.mjs';
import './hvac/cooling-coil-bypass.test.mjs';
import './hvac/hydronic-heating-coil.test.mjs';
import './hvac/sensible-heat-recovery.test.mjs';
import './hvac/supply-air-dehumidification-reheat.test.mjs';
import './energy/reheat-grid-carbon.test.mjs';
import './hvac/vessel-loop-coupling.test.mjs';
import './electrical/balanced-feeder-exact.test.mjs';
import './energy/hydronic-heating-system-duty.test.mjs';
import './electrical/radial-pq-network.test.mjs';
import './electrical/unbalanced-four-wire.test.mjs';
import './electrical/radial-tns-protection.test.mjs';

// Integration: execute the merged radial fault-path thermal duty suite in the existing root gate.
import './electrical/radial-thermal-duty.test.mjs';

// Integration: execute merged radial backup protection in the existing full root gate.
import './electrical/radial-backup-protection.test.mjs';

// Integration: register source-bound radial electrical route delivery in the existing MEP gate.
import './electrical/radial-route-delivery.test.mjs';
import './electrical/radial-backup-duty-delivery.test.mjs';
import './electrical/radial-load-route-delivery.test.mjs';

import './hvac/room-fan-service-delivery.test.mjs';

// Integration: execute the merged room airflow balancing regression in the full root gate.
import './hvac/room-fan-balance-delivery.test.mjs';

// Integration: register merged room coil service and return-air route suites in the existing full root gate.
import './hvac/room-fan-coil-delivery.test.mjs';
import './hvac/room-air-return-route.test.mjs';

// Integration: execute merged outdoor/exhaust route specialist in the existing full root gate.
import './hvac/outdoor-exhaust-route.test.mjs';

// Integration: execute the reviewed room return pressure specialist in the full root gate.
import './hvac/room-return-pressure.test.mjs';

// Integration: restore merged outdoor/exhaust pressure and register the single-fan air-loop specialist in the full root gate.
import './hvac/outdoor-exhaust-pressure.test.mjs';
import './hvac/single-fan-air-loop.test.mjs';

// Integration: register the source-bound return-loop adapter in the full MEP gate.
import './hvac/return-loop-adapter.test.mjs';

// Integration: register source-bound external-loop adapter in the full MEP gate.
import './hvac/external-loop-adapter.test.mjs';

// Integration: register source-bound supply-loop adapter in the full MEP gate.
import './hvac/supply-loop-adapter.test.mjs';

// Integration: register solved air-loop thermal-duty specialist in the full MEP gate.
import './hvac/air-loop-thermal-duty.test.mjs';

// Integration: register the same-source combined air-loop regression in the full MEP gate.
import './hvac/combined-air-loop.test.mjs';

// Integration: register source-derived combined pressure and thermal duty.
import './hvac/combined-air-thermal.test.mjs';

// WP-012: register the actual equipment interfaces and source-bound connector pressure budget.
import './hvac/air-loop-equipment-interface.test.mjs';
import './hvac/air-loop-connector-pressure.test.mjs';

// Integration: execute the four-floor room condition and revision gate in the existing MEP suite.
import './hvac/room-condition-batch.test.mjs';

// Integration: execute the same-version room-condition to BIM supply-network handoff in the existing MEP gate.
import './hvac/room-condition-fan-handoff.test.mjs';

import './hvac/room-condition-air-handoff.test.mjs';

// Integration: execute the merged explicit drainage continuity and profile regressions.
import './plumbing/drainage-flow-continuity.test.mjs';

// Integration: execute same-source drainage and cross-service coordination regressions.
import './plumbing/drainage-coordination-handoff.test.mjs';

// Integration: register the source-bound drainage review package in the full MEP gate.
import './plumbing/drainage-review-package.test.mjs';

// Integration: execute the physical fire-water review schedules in the full MEP gate.
import './fire/fire-water-review-schedule.test.mjs';

// Integration: execute the merged same-scene fire pump running-power handoff.
import './electrical/fire-pump-power-handoff.test.mjs';

// Integration: execute the source-bound fire pump drawing and receipt regressions.
import './electrical/fire-pump-system-drawings.test.mjs';

// Integration: execute explicit room terminal pipe route and prescribed-flow duty regressions.
import './hvac/room-terminal-pipe-route.test.mjs';

// Integration: execute the merged source-bound fan connector electrical handoff.
import './electrical/fan-connector-power-handoff.test.mjs';

// Integration: run declared room network coverage and stale receipt rejection in the MEP gate.
import './intelligent/room-network-coverage.test.mjs';

// Integration: execute same-version room network UPS AC circuit handoff in the MEP gate.
import './electrical/room-network-ups-circuit-handoff.test.mjs';
import './plumbing/room-mep-coverage.test.mjs';

// Integration: run both existing native MEP budget replays under the full MEP gate.
test('native MEP quantity budget and missing-rate/stale receipt regression',async()=>{
 await import('../docs/work-packages/WP-013/native-mep-quantity-budget-20270101.mjs');
});
test('native and mapped pipe budget reconciliation and hydraulic revision regression',async()=>{
 await import('../docs/work-packages/WP-013/native-mep-mapped-scope-20270101.mjs');
});

// Integration: retain same-source drainage drawing and native budget replay in the MEP gate.
test('drainage drawing budget and source-bound review regression',async()=>{
 await import('../docs/work-packages/WP-013/room-drainage-drawing-budget-20270101.mjs');
});
test('drainage drawing and native budget reconciliation regression',async()=>{
 await import('../docs/work-packages/WP-013/room-drainage-native-budget-regression-20270101.mjs');
});

// Integration: register the current room terminal capacity and explicit electrical-point regressions.
import './hvac/room-thermal-terminal-candidates.test.mjs';
import './hvac/room-terminal-type-change.test.mjs';
