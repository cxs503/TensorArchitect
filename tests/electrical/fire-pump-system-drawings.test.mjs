import test from 'node:test';
import {buildFirePumpSystemDrawings as build} from '../../dist/core/electrical/fire-pump-system-drawings.js';
import {runFirePumpPowerHandoff as run} from '../../dist/core/electrical/fire-pump-power-handoff.js';
import {fixture,reference} from './fire-pump-power-handoff.test.mjs';
const check=(v,m='assertion failed')=>{if(!v)throw new Error(m)};
const near=(a,b)=>check(Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(b)),a+' != '+b);
function entities(dxf){
 const a=dxf.trimEnd().split('\n'),out=[];let current=null,section=false;
 for(let i=0;i<a.length;i+=2){
  const k=a[i],v=a[i+1];
  if(k==='2'&&v==='ENTITIES'){section=true;continue;}
  if(!section)continue;
  if(k==='0'){if(current)out.push(current);current=null;if(v==='ENDSEC')break;current={type:v};}else if(current)current[k]=v;
 }return out;
}
test('four scenes: circuit topology, independent current and native DXF group codes',()=>{
 const x=fixture(),r=build(x);
 check(r.drawings.length===4&&r.files.length===8&&r.circuits.length===12&&r.commands.length===4);
 check(JSON.stringify(r.review)===JSON.stringify(run(x)));
 for(let i=0;i<4;i++){
  const d=r.drawings[i],rows=r.circuits.filter(z=>z.sceneId===d.sceneId),e=entities(r.files[i].content);
  check(d.powerEdges===3&&d.logicEdges===2);
  check(e.filter(z=>z.type==='LINE').length===5);
  for(const z of rows)check(e.some(t=>t.type==='LINE'&&Number(t[10])===z.parentXMm&&Number(t[20])===z.parentYMm&&Number(t[11])===z.xMm&&Number(t[21])===z.yMm));
  const pump=rows.find(z=>z.selectedPumpCircuit);near(pump.currentA,reference(x.scenes[i]).A);
  check(e.some(t=>t.type==='TEXT'&&t[1].includes('NOT FOR CONSTRUCTION')));
 }
 check(!r.sourceModelBound&&!r.feedbackVerified&&!r.readyForConstruction);
});
test('efficiency and capacity revision retains unchanged three drawings and marks failure',()=>{
 const x=fixture(),a=build(x);x.scenes[3].duty.electric.motorEfficiency=.6;x.scenes[3].electrical.source.capacityVA=1000;
 const b=build(x);for(let i=0;i<3;i++)check(a.files[i].content===b.files[i].content);
 check(b.drawings[3].status==='fail'&&a.files[3].content!==b.files[3].content);
 check(b.checks.some(z=>z.sceneId==='F4'&&z.checkId==='source-capacity'&&z.status==='fail'));
});
test('missing mapping does not draw fabricated electrical branches; independent other scenes remain',()=>{
 const x=fixture();x.scenes[0].mapping.loadId='missing';const r=build(x);
 check(r.drawings[0].powerEdges===0&&r.drawings[0].logicEdges===2);
 check(!r.circuits.some(z=>z.sceneId==='F1'));check(r.circuits.length===9);
 check(entities(r.files[0].content).filter(z=>z.type==='LINE').length===2);
 check(r.files[0].content.includes('ELECTRICAL CALCULATION UNKNOWN'));
});
test('late command retains calculated circuit and visible failed status; missing control only blocks affected scene',()=>{
 const x=fixture();x.scenes[1].control.rules[0].actions[0].delaySeconds=2;delete x.scenes[2].control;
 const r=build(x);check(r.drawings[1].status==='fail'&&r.drawings[1].powerEdges===3);
 check(r.commands.find(z=>z.sceneId==='F2').actualDelaySeconds===2);
 check(r.drawings[2].logicEdges===0&&r.drawings[2].powerEdges===3);
 check(r.files[2].content.includes('CONTROL CALCULATION UNKNOWN'));
 check(r.drawings[3].status==='pass-given-inputs');
});
