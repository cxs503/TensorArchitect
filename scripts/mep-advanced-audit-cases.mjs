import {listMepAdvancedTools,runMepAdvancedTool} from '../dist/core/mep-advanced-tools.js';

const WATER='plumbing.hydraulic-network',ELECTRICAL='electrical.short-circuit-coordination';
const example=id=>structuredClone(listMepAdvancedTools().find(v=>v.id===id).inputExample);
const source='SYNTHETIC-INDEPENDENT-VALIDATION: explicit artificial data, no project or standard coefficients';
const water=[];
function add(id,input,regime){water.push({id,input,actual:runMepAdvancedTool(WATER,input).results,regime});}
add('darcy-loop',example(WATER),'fully turbulent; implicit Colebrook versus EPANET approximation');
const two=example(WATER);two.nodes.push({id:'R2',name:'Second fixed head',kind:'reservoir',elevationM:0,headM:39.8,source});two.links.push({...two.links[0],id:'P5',from:'R2',to:'C',lengthM:150});add('two-reservoir-loop',two,'fully turbulent, two fixed heads');
// WNTR rejects exactly zero roughness even for a laminar D-W pipe; a positive
// value is supplied identically to both solvers. Poiseuille loss is independent
// of roughness, and the separate Node test also exercises a truly smooth pipe.
const laminar=example(WATER);laminar.nodes=laminar.nodes.slice(0,2);Object.assign(laminar.nodes[1],{elevationM:0,demandM3S:1e-6});laminar.links=[{...laminar.links[0],lengthM:100,diameterM:.02,roughnessM:.000001}];add('poiseuille-laminar',laminar,'laminar, independent Poiseuille physical law');
const pump=example(WATER);pump.nodes=pump.nodes.slice(0,3);pump.nodes[0].headM=10;pump.nodes[1].demandM3S=0;pump.nodes[2].demandM3S=.001;pump.nodes[2].emitter={coefficientM3SPerHeadPower:.0005,exponent:.5,thresholdHeadM:0,source};pump.links=[{id:'PU',name:'Quadratic pump',kind:'pump',from:'R',to:'A',shutoffHeadM:30,coefficientMPerFlowSquared:200000,minimumFlowM3S:0,maximumFlowM3S:.01,efficiency:.8,source},{...pump.links[1],lengthM:100}];add('pump-pipe-emitter',pump,'explicit quadratic pump and square-root outlet demand');
const emitted=example(WATER);emitted.nodes[2].emitter={coefficientM3SPerHeadPower:.0002,exponent:.5,thresholdHeadM:0,source};add('loop-emitter',emitted,'fully turbulent loop with pressure-driven outlet');
const multiloop=example(WATER);multiloop.links.push({...multiloop.links[1],id:'P5',from:'R',to:'B',lengthM:180});multiloop.links.push({...multiloop.links[2],id:'P6',from:'R',to:'C',lengthM:130});add('three-loops',multiloop,'three independent hydraulic cycles');

const electrical=[];
function addElectrical(id,input){electrical.push({id,input,actual:runMepAdvancedTool(ELECTRICAL,input).results});}
addElectrical('radial-complex-two-scenarios',example(ELECTRICAL));
const branched=example(ELECTRICAL);
for(let i=0;i<4;i++){
  const c=structuredClone(branched.circuits[1]);c.id='B'+i;c.name='Synthetic branch '+i;c.parentId=i<2?'MAIN':'B'+(i-2);c.impedance.resistanceOhm=.007*(i+1);c.impedance.reactanceOhm=.001*(i+1);c.protection.id='CB-B'+i;c.protection.curve.points.forEach(p=>{p.minimumOperatingTimeS=.01/(i+1);p.maximumClearingTimeS=.015/(i+1);});branched.circuits.push(c);
}
branched.circuits.reverse();addElectrical('branched-six-circuits',branched);
const stationary=example(ELECTRICAL);stationary.source.lineVoltageV=10*Math.sqrt(3);stationary.scenarios=[{...stationary.scenarios[0],voltageFactor:1,sourceResistanceOhm:.5,sourceReactanceOhm:0}];stationary.coordination.requiredMarginS=0;
stationary.circuits[0].impedance.resistanceOhm=.5;stationary.circuits[0].impedance.reactanceOhm=0;stationary.circuits[1].impedance.resistanceOhm=9;stationary.circuits[1].impedance.reactanceOhm=0;
stationary.circuits.forEach(c=>{c.resistanceFactors=c.resistanceFactors.slice(0,1);c.protection.maximumClearingTimeS=30;});
stationary.circuits[0].protection.curve.points=[{currentA:1,minimumOperatingTimeS:1,maximumClearingTimeS:1},{currentA:10,minimumOperatingTimeS:.01,maximumClearingTimeS:.01}];
stationary.circuits[1].protection.curve.points=[{currentA:1,minimumOperatingTimeS:.8,maximumClearingTimeS:.8},{currentA:10,minimumOperatingTimeS:.08,maximumClearingTimeS:.08}];
addElectrical('curve-interior-stationary-minimum',stationary);
process.stdout.write(JSON.stringify({format:'tensorarchitect-mep-advanced-independent-cases',schemaVersion:1,nodeVersion:process.version,water,electrical})+'\n');
