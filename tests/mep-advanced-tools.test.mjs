import test from 'node:test';
import assert from 'node:assert/strict';
import {listMepAdvancedTools,runMepAdvancedTool} from '../dist/core/mep-advanced-tools.js';

const WATER='plumbing.hydraulic-network',ELECTRICAL='electrical.short-circuit-coordination';
const example=id=>structuredClone(listMepAdvancedTools().find(v=>v.id===id).inputExample);
const run=(id,input=example(id))=>runMepAdvancedTool(id,input);
const near=(a,b,t=1e-9)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const source='Synthetic analytical test, not engineering inputs';
const junction=(id,q=0)=>({id,name:id,kind:'junction',elevationM:0,demandM3S:q,minimumPressurePa:0,maximumPressurePa:1e7,limitSource:source,emitter:null,source});
const reservoir=(id,h)=>({id,name:id,kind:'reservoir',elevationM:0,headM:h,source});
const resistance=(id,from,to,r,n=2)=>({id,name:id,from,to,kind:'resistance',coefficientHeadPerFlowPower:r,exponent:n,source});
function simple(nodes,links){const x=example(WATER);x.nodes=nodes;x.links=links;x.solver.flowToleranceM3S=1e-13;return x;}
function curve(points){return {basis:'non-current-limiting-time-delay',points,source};}
const invalid=(id,x,code='invalid_input')=>assert.throws(()=>run(id,x),e=>e.code===code);

test('descriptors execute detached examples and preserve evidence/engineering approval boundaries',()=>{
  const descriptors=listMepAdvancedTools();assert.equal(descriptors.length,2);
  for(const d of descriptors){const before=structuredClone(d.inputExample),r=run(d.id,d.inputExample);assert.equal(r.status,'calculated');assert.deepEqual(d.inputExample,before);assert.deepEqual(r.input,before);assert.ok(r.tables.length>0);assert.ok(r.tables.every(t=>t.columns.length<=8));assert.ok(r.sources.length>=2);assert.ok(r.limitations.length>=3);for(const key of ['sourceEvidenceVerified','engineeringApproved','regulatoryComplianceChecked','readyForConstruction'])assert.equal(r[key],false);for(const diagram of r.diagrams){const ids=new Set(diagram.nodes.map(n=>n.id));assert.equal(ids.size,diagram.nodes.length);assert.ok(diagram.edges.every(e=>ids.has(e.from)&&ids.has(e.to)));}}
  descriptors[0].inputExample.nodes[0].headM=1;assert.equal(example(WATER).nodes[0].headM,40);
  assert.throws(()=>run('constructor',{}),e=>e.code==='unsupported_tool');
});

test('hydraulic loop closes mass, energy and global power balance; actual reverse flows are retained',()=>{
  const r=run(WATER).results;assert.equal(r.converged,true);assert.equal(r.hydraulicallyAdmissible,true);assert.equal(r.cycleRank,1);assert.equal(r.componentCount,1);
  near(r.totalBoundarySupplyM3S,.004,1e-12);assert.ok(r.continuityResidualM3S<1e-10);assert.ok(r.energyResidualM<1e-12);assert.ok(Math.abs(r.globalContinuityResidualM3S)<1e-10);assert.ok(Math.abs(r.energyBalanceResidualW)<1e-5);
  const edge=id=>r.links.find(v=>v.id===id);assert.ok(edge('P3').flowM3S<0);assert.ok(edge('P4').flowM3S<0);near(edge('P2').computedHeadLossM+edge('P3').computedHeadLossM+edge('P4').computedHeadLossM,0,1e-10);
});

test('parallel quadratic links have closed-form 2:1 split, including unequal resistance',()=>{
  const x=simple([reservoir('R',40),junction('A',.006)],[resistance('P1','R','A',1e6),resistance('P2','R','A',4e6)]),r=run(WATER,x).results;
  near(r.links[0].flowM3S,.004,1e-12);near(r.links[1].flowM3S,.002,1e-12);near(r.nodes[1].headM,24,1e-10);assert.equal(r.cycleRank,1);assert.equal(r.converged,true);
});

test('quadratic link orientation reversal changes signed flow but not the physical solution',()=>{
  const x=simple([reservoir('R',40),junction('A',.006)],[resistance('P1','R','A',1e6),resistance('P2','R','A',4e6)]),before=run(WATER,x).results;x.links[1].from='A';x.links[1].to='R';const after=run(WATER,x).results;near(after.nodes[1].headM,before.nodes[1].headM,1e-10);near(after.links[1].flowM3S,-before.links[1].flowM3S,1e-12);
});

test('two unequal fixed heads exchange water; lower boundary has negative supply',()=>{
  const x=simple([reservoir('R1',40),junction('A'),reservoir('R2',30)],[resistance('P1','R1','A',1e6),resistance('P2','A','R2',1e6)]),r=run(WATER,x).results;
  near(r.nodes[1].headM,35);near(r.links[0].flowM3S,Math.sqrt(5/1e6),1e-12);assert.ok(r.nodes[2].boundarySupplyM3S<0);near(r.totalBoundarySupplyM3S,0,1e-12);assert.equal(r.converged,true);
});

test('closed-form laminar Poiseuille loss is recovered without a Darcy-kernel oracle',()=>{
  const x=example(WATER);x.nodes=[reservoir('R',40),junction('A',1e-6)];x.links=[{...x.links[0],from:'R',to:'A',lengthM:10,diameterM:.05,roughnessM:0}];x.solver.flowToleranceM3S=1e-13;
  const r=run(WATER,x).results,expectedPa=128*.001*10*1e-6/(Math.PI*.05**4);assert.equal(r.links[0].regime,'laminar');near(r.links[0].computedHeadLossM*9810,expectedPa,1e-8);near(r.nodes[1].pressurePa,392400-expectedPa,1e-12);
});

test('no demand maintains hydrostatics without fictitious circulation or infinite friction',()=>{
  const x=example(WATER);x.nodes.filter(n=>n.kind==='junction').forEach(n=>n.demandM3S=0);const r=run(WATER,x).results;
  assert.equal(r.converged,true);near(r.totalBoundarySupplyM3S,0);assert.ok(r.links.every(l=>l.flowM3S===0&&l.frictionFactor===null));for(const n of r.nodes)near(n.pressurePa,(40-n.elevationM)*9810);
});

test('pressure-dependent outlet solves coupled square-root head demand, including threshold',()=>{
  const node=junction('A');node.emitter={coefficientM3SPerHeadPower:.001,exponent:.5,thresholdHeadM:3,source};
  const x=simple([reservoir('R',40),node],[resistance('P','R','A',100000)]),r=run(WATER,x).results,expectedH=(40+.3)/1.1,expectedQ=.001*Math.sqrt(expectedH-3);
  assert.equal(r.converged,true);near(r.nodes[1].headM,expectedH,1e-10);near(r.nodes[1].emitterFlowM3S,expectedQ,1e-12);near(r.links[0].flowM3S,expectedQ,1e-12);near(r.totalEmitterFlowM3S,expectedQ,1e-12);
});

test('pressure outlet below threshold closes; fixed demand remains explicit',()=>{
  const node=junction('A',.001);node.emitter={coefficientM3SPerHeadPower:.001,exponent:.5,thresholdHeadM:50,source};const r=run(WATER,simple([reservoir('R',40),node],[resistance('P','R','A',1000,1)])).results;
  near(r.nodes[1].headM,39);near(r.nodes[1].emitterFlowM3S,0);near(r.links[0].flowM3S,.001,1e-12);
});

test('explicit non-square-root emitter exponent is solved instead of silently assuming sprinklers',()=>{
  const node=junction('A');node.emitter={coefficientM3SPerHeadPower:.0001,exponent:1,thresholdHeadM:0,source};const r=run(WATER,simple([reservoir('R',40),node],[resistance('P','R','A',1000,1)])).results;
  near(r.nodes[1].headM,40/1.1);near(r.links[0].flowM3S,.004/1.1,1e-12);
});

test('explicit pump quadratic operating point and electric input power follow energy balance',()=>{
  const pump={id:'PU',name:'Pump',kind:'pump',from:'R',to:'A',shutoffHeadM:30,coefficientMPerFlowSquared:200000,minimumFlowM3S:0,maximumFlowM3S:.01,efficiency:.8,source};
  const r=run(WATER,simple([reservoir('R',10),junction('A',.002)],[pump])).results;
  assert.equal(r.converged,true);near(r.links[0].flowM3S,.002,1e-12);near(r.links[0].headGainM,29.2);near(r.nodes[1].headM,39.2);near(r.links[0].inputPowerW,9810*.002*29.2/.8,1e-9);assert.equal(r.links[0].pumpCurveAdmissible,true);assert.ok(Math.abs(r.energyBalanceResidualW)<1e-6);
});

test('a reversed pump mathematical solution is rejected as a physical operating point',()=>{
  const pump={id:'PU',name:'Pump',kind:'pump',from:'R1',to:'R2',shutoffHeadM:10,coefficientMPerFlowSquared:100000,minimumFlowM3S:0,maximumFlowM3S:.01,efficiency:.8,source};
  const r=run(WATER,simple([reservoir('R1',10),reservoir('R2',30)],[pump]));assert.equal(r.results.converged,true);assert.equal(r.results.hydraulicallyAdmissible,false);assert.equal(r.status,'requires-correction');assert.ok(r.results.links[0].flowM3S<0);assert.equal(r.results.links[0].pumpCurveAdmissible,false);assert.equal(r.results.links[0].inputPowerW,null);assert.ok(r.issues.some(i=>i.id==='PU-curve-domain'));
});

test('pump flow above published range cannot pass merely because equations converged',()=>{
  const pump={id:'PU',name:'Pump',kind:'pump',from:'R',to:'A',shutoffHeadM:30,coefficientMPerFlowSquared:200000,minimumFlowM3S:0,maximumFlowM3S:.001,efficiency:.8,source};
  const r=run(WATER,simple([reservoir('R',10),junction('A',.002)],[pump]));assert.equal(r.results.converged,true);assert.equal(r.results.hydraulicallyAdmissible,false);assert.equal(r.results.checks.find(c=>c.id==='PU-max-flow').status,'fail');
});

test('low service pressure is an explicit failure despite converged mass/energy',()=>{
  const x=example(WATER);x.nodes[2].elevationM=100;const r=run(WATER,x);assert.equal(r.results.converged,true);assert.equal(r.results.hydraulicallyAdmissible,false);assert.equal(r.status,'requires-correction');assert.equal(r.results.checks.find(v=>v.id==='B-min-pressure').status,'fail');
});

test('iteration limit retains diagnostic result and prevents a converged/approved state',()=>{
  const x=example(WATER);x.solver.maximumIterations=1;const r=run(WATER,x);assert.equal(r.status,'requires-correction');assert.equal(r.results.converged,false);assert.equal(r.results.hydraulicallyAdmissible,false);assert.equal(r.results.termination,'iteration-limit');assert.ok(r.issues.some(i=>i.id==='hydraulic-not-converged'));assert.ok(r.results.continuityResidualM3S>x.solver.flowToleranceM3S);
});

test('transition-flow correlation is explicitly flagged for review',()=>{
  const x=example(WATER);x.nodes=[reservoir('R',40),junction('A',3000*Math.PI*.05*.001/(4*1000))];x.links=[{...x.links[0],from:'R',to:'A',lengthM:10,diameterM:.05}];const r=run(WATER,x);assert.equal(r.results.converged,true);assert.equal(r.status,'requires-review');near(r.results.links[0].reynolds,3000,1e-7);assert.ok(r.issues.some(i=>i.id==='P1-transition'));
});

test('hydraulic input rejects unanchored components, disconnected/orphan nodes and aliases',()=>{
  const x=example(WATER);x.nodes=x.nodes.filter(n=>n.id!=='R');x.links=x.links.filter(l=>l.id!=='P1');invalid(WATER,x,'unanchored_network');
  for(const mutate of [x=>x.nodes.push(junction('ISOLATED')),x=>x.links[0].from='MISSING',x=>x.links[0].to=x.links[0].from,x=>x.nodes[1].id='R',x=>x.links[0].id='R',x=>x.nodes[1].demandM3S=-1,x=>x.links[0].diameterM=0,x=>x.links[0].roughnessM=1,x=>x.solver.maximumIterations=1.5,x=>x.solver.flowToleranceM3S=1]){const y=example(WATER);mutate(y);assert.throws(()=>run(WATER,y),e=>['invalid_input','unanchored_network'].includes(e.code));}
});

test('electrical closed-form complex series impedance, phase voltage and current direction',()=>{
  const x=example(ELECTRICAL),r=run(ELECTRICAL,x).results,v=400*1.05/Math.sqrt(3),resistance=.005+.004+.02,reactance=.015+.002+.004,expected=v/Math.hypot(resistance,reactance),actual=r.faults.find(f=>f.scenarioId==='S1'&&f.nodeId==='BRANCH');
  near(actual.currentA,expected);near(actual.resistanceOhm,resistance);near(actual.reactanceOhm,reactance);near(actual.currentRealA,v*resistance/(resistance**2+reactance**2));near(actual.currentImaginaryA,-v*reactance/(resistance**2+reactance**2));near(Math.hypot(actual.currentRealA,actual.currentImaginaryA),expected);assert.deepEqual(actual.pathCircuitIds,['MAIN','BRANCH']);assert.equal(r.selectivityCertified,false);
});

test('explicit warm-cable factor is applied once per branch and scenario',()=>{
  const r=run(ELECTRICAL).results,f=r.faults.find(f=>f.scenarioId==='S2'&&f.nodeId==='BRANCH');near(f.resistanceOhm,.008+(.004+.02)*1.2);near(f.reactanceOhm,.02+.002+.004);near(f.currentA,400*.95/Math.sqrt(3)/Math.hypot(.0368,.026));
});

test('breaking capacity is checked at protective device installation, not remote cable end',()=>{
  const x=example(ELECTRICAL);x.circuits[1].protection.breakingCapacityA=8000;const r=run(ELECTRICAL,x),duty=r.results.deviceDutyChecks.find(d=>d.scenarioId==='S1'&&d.deviceId==='CB-BRANCH'),end=r.results.faults.find(d=>d.scenarioId==='S1'&&d.nodeId==='BRANCH');assert.ok(end.currentA<8000);assert.ok(duty.actual>8000);assert.equal(duty.installationNodeId,'MAIN');assert.equal(duty.status,'fail');assert.equal(r.status,'requires-correction');assert.equal(r.results.allProvidedNumericChecksPassed,false);
});

test('two point time-current bands use log-log interpolation, not linear-current interpolation',()=>{
  const x=example(ELECTRICAL);x.circuits[1].protection.curve=curve([{currentA:100,minimumOperatingTimeS:10,maximumClearingTimeS:20},{currentA:100000,minimumOperatingTimeS:.01,maximumClearingTimeS:.02}]);const r=run(ELECTRICAL,x).results,c=r.clearingChecks.find(v=>v.scenarioId==='S1'&&v.circuitId==='BRANCH');near(c.minimumOperatingTimeS,1000/c.faultCurrentA);near(c.maximumClearingTimeS,2000/c.faultCurrentA);
});

test('curve extrapolation is forbidden and unknown coverage cannot pass',()=>{
  const x=example(ELECTRICAL);x.circuits[1].protection.curve.points[0].currentA=7000;const r=run(ELECTRICAL,x);assert.equal(r.status,'requires-review');assert.equal(r.results.allProvidedNumericChecksPassed,false);assert.ok(r.results.clearingChecks.some(v=>v.status==='not-covered'));assert.equal(r.results.pairChecks[0].status,'not-covered');assert.equal(r.results.pairChecks[0].minimumSeparationS,null);
});

test('manufacturer time intervals and specified delay margin yield numeric overlap failures',()=>{
  const x=example(ELECTRICAL);x.coordination.requiredMarginS=.4;const r=run(ELECTRICAL,x);near(r.results.pairChecks[0].minimumSeparationS,.39);near(r.results.pairChecks[0].marginAfterRequirementS,-.01);assert.equal(r.results.pairChecks[0].status,'fail');assert.equal(r.status,'requires-correction');
});

test('full curve comparison includes interior power-law stationary point, not only endpoints',()=>{
  const x=example(ELECTRICAL);
  // Set a fault interval [1, 10] A: one source with Vphase=10 V and series
  // real impedances 0.5 Ω (source), 0.5 Ω (main), 9 Ω (branch).
  x.source.lineVoltageV=10*Math.sqrt(3);x.scenarios=[{...x.scenarios[0],voltageFactor:1,sourceResistanceOhm:.5,sourceReactanceOhm:0}];
  x.circuits[0].impedance.resistanceOhm=.5;x.circuits[0].impedance.reactanceOhm=0;x.circuits[1].impedance.resistanceOhm=9;x.circuits[1].impedance.reactanceOhm=0;
  x.circuits.forEach(c=>{c.resistanceFactors=c.resistanceFactors.slice(0,1);c.protection.maximumClearingTimeS=30;});
  // Separation is 1/I² − 0.8/I, with its internal minimum at I=2.5 A.
  x.circuits[0].protection.curve=curve([{currentA:1,minimumOperatingTimeS:1,maximumClearingTimeS:1},{currentA:10,minimumOperatingTimeS:.01,maximumClearingTimeS:.01}]);
  x.circuits[1].protection.curve=curve([{currentA:1,minimumOperatingTimeS:.8,maximumClearingTimeS:.8},{currentA:10,minimumOperatingTimeS:.08,maximumClearingTimeS:.08}]);x.coordination.requiredMarginS=0;
  const pair=run(ELECTRICAL,x).results.pairChecks[0];near(pair.minimumCurrentA,1);near(pair.maximumCurrentA,10);near(pair.criticalCurrentA,2.5);near(pair.minimumSeparationS,-.16);assert.equal(pair.evaluatedCurrentCount,3);assert.equal(pair.status,'fail');
});

test('curve range includes downstream descendants and both supplied source conditions',()=>{
  const x=example(ELECTRICAL),child=structuredClone(x.circuits[1]);child.id='FINAL';child.name='Final';child.parentId='BRANCH';child.protection.id='CB-FINAL';child.protection.curve.points.forEach(p=>{p.minimumOperatingTimeS=.01;p.maximumClearingTimeS=.02;});child.impedance.resistanceOhm=1;x.circuits.push(child);
  const r=run(ELECTRICAL,x).results,pair=r.pairChecks.find(v=>v.downstreamDeviceId==='CB-BRANCH'),last=r.faults.filter(v=>v.nodeId==='FINAL');near(pair.minimumCurrentA,Math.min(...last.map(v=>v.currentA)));assert.ok(pair.minimumCurrentA<r.faultEnvelopes.find(v=>v.nodeId==='BRANCH').minimumCurrentA);
});

test('scenario and circuit ordering do not alter computed topology or fault current',()=>{
  const x=example(ELECTRICAL),before=run(ELECTRICAL,x).results;x.circuits.reverse();x.scenarios.reverse();const after=run(ELECTRICAL,x).results;for(const old of before.faults){const actual=after.faults.find(v=>v.scenarioId===old.scenarioId&&v.nodeId===old.nodeId);near(actual.currentA,old.currentA);assert.deepEqual(actual.pathCircuitIds,old.pathCircuitIds);}
});

test('missing scenarios, zero impedances, mesh/disconnected topology and non-monotone protection bands are rejected',()=>{
  const mutations=[x=>x.circuits[0].parentId='BRANCH',x=>x.circuits[1].parentId='MISSING',x=>x.scenarios[0].sourceResistanceOhm=x.scenarios[0].sourceReactanceOhm=0,x=>x.circuits[1].impedance.resistanceOhm=x.circuits[1].impedance.reactanceOhm=0,x=>x.circuits[1].resistanceFactors.pop(),x=>x.circuits[1].resistanceFactors[1].scenarioId='S1',x=>x.circuits[1].protection.curve.points[1].currentA=100,x=>x.circuits[1].protection.curve.points[1].minimumOperatingTimeS=100,x=>x.circuits[1].protection.curve.points[0].maximumClearingTimeS=0,x=>x.circuits[1].protection.curve.basis='assume-current-limiting-is-selective'];
  for(const mutate of mutations){const x=example(ELECTRICAL);mutate(x);invalid(ELECTRICAL,x);}
});

test('both tools reject sparse arrays, accessors, prototype pollution and non-finite inputs',()=>{
  for(const tool of [WATER,ELECTRICAL]) {
    const array=tool===WATER?'nodes':'circuits';let x=example(tool);delete x[array][0];invalid(tool,x);
    x=example(tool);Object.defineProperty(x,'trap',{get(){throw new Error('must not run');},enumerable:true});invalid(tool,x);
    x=example(tool);Object.defineProperty(x,'__proto__',{value:{injected:true},enumerable:true});invalid(tool,x);
    x=example(tool);x.extra=Infinity;invalid(tool,x);
  }
});

// Keep the specialist regression in the normal root test gate.
import './intelligent/poe-dc-link.test.mjs';

import './intelligent/optical-link-budget.test.mjs';
import './electrical/direct-illuminance.test.mjs';
import './electrical/tt-earth-loop.test.mjs';
import './electrical/tns-fault-envelope.test.mjs';
import './electrical/it-first-earth-fault.test.mjs';
import './electrical/protection-time-selectivity.test.mjs';
import './electrical/it-second-metallic-fault.test.mjs';

import './intelligent/ups-staged-autonomy.test.mjs';
