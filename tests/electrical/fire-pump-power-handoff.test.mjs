import test from 'node:test';
import {runFirePumpPowerHandoff as run,firePumpPowerCSV as csv} from '../../dist/core/electrical/fire-pump-power-handoff.js';
import {listMepSystemDesignTools} from '../../dist/core/mep-system-design.js';
const S='public synthetic input, no statutory or project values';
const check=(v,m='assertion failed')=>{if(!v)throw new Error(m);};
const near=(a,b)=>check(Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(b)),a+' != '+b);
const example=id=>listMepSystemDesignTools().find(x=>x.id===id).inputExample;
export function fixture(){
 const scenes=Array.from({length:4},(_,i)=>{
  const id='F'+(i+1),electrical=example('electrical.distribution-tree'),control=example('fire.cause-effect');
  electrical.circuits[1].loads[0].installedRealPowerW=0;
  electrical.circuits[1].loads[0].powerFactor=.8;
  electrical.circuits[1].cable.reactanceOhmPerKm=.5;
  electrical.circuits[2].loads[0].installedRealPowerW=1000;
  control.outputs[0].id='PUMP';control.outputs[0].name='synthetic pump';
  control.rules[0].actions[0].outputId='PUMP';control.scenarios[0].id=id;control.scenarios[0].expectedOutputs[0].outputId='PUMP';
  const duty={drawdown:{basis:'atmospheric-prismatic-no-refill-quasi-steady',tank:{areaM2:10,initialLevelM:4,minimumLevelM:0,source:S},pump:{shutoffHeadM:14,coefficientMPerFlowSquared:500,minimumFlowM3S:0,maximumFlowM3S:.16,source:S},line:{suctionCoefficient:20,deliveryCoefficient:20,source:S},outlet:{elevationM:2+2*i,thresholdHeadM:1,coefficientMPerFlowSquared:100,minimumFlowM3S:.02,minimumPressureHeadM:1.1,source:S},durationS:120,durationSource:S},electric:{basis:'constant-efficiencies-running-only',densityKgM3:1000,gravityMS2:9.81,fluidSource:S,pumpEfficiency:.8,motorEfficiency:.9,efficiencySource:S,auxiliaryRunningW:50,auxiliarySource:S,availableContinuousW:1e5,availableEnergyWh:1e6,supplySource:S}};
  return {id,duty,electrical,control,mapping:{outputId:'PUMP',runningState:'running',circuitId:'A',loadId:'A-load',source:S}};
 });
 return {revisionId:'synthetic-r1',scenes};
}
export function reference(s){
 const d=s.duty.drawdown,e=s.duty.electric,R=d.pump.coefficientMPerFlowSquared+d.line.suctionCoefficient+d.line.deliveryCoefficient+d.outlet.coefficientMPerFlowSquared;
 const q0=Math.sqrt((d.tank.initialLevelM+d.pump.shutoffHeadM-d.outlet.elevationM-d.outlet.thresholdHeadM)/R);
 const q1=q0-d.durationS/(2*d.tank.areaM2*R);
 const q=Math.min(q0,Math.max(q1,Math.sqrt(d.pump.shutoffHeadM/(3*d.pump.coefficientMPerFlowSquared))));
 const W=e.densityKgM3*e.gravityMS2*q*(d.pump.shutoffHeadM-d.pump.coefficientMPerFlowSquared*q*q)/e.pumpEfficiency/e.motorEfficiency+e.auxiliaryRunningW;
 let sum=0;const n=1000;for(let i=0;i<=n;i++){const qi=q0-(q0-q1)*i/n,wi=e.densityKgM3*e.gravityMS2*qi*(d.pump.shutoffHeadM-d.pump.coefficientMPerFlowSquared*qi*qi)/e.pumpEfficiency/e.motorEfficiency+e.auxiliaryRunningW;sum+=(i===0||i===n?1:i%2?4:2)*wi;}
 const Wh=sum*d.durationS/(3*n*3600),Q=W*.75;
 return {W,Wh,A:W/.8/(Math.sqrt(3)*400),V:400-((W+1000)*.05+W*.02+Q*.01)/400};
}
test('four alternate floors: independent cubic peak, Simpson energy, balanced current and drop',()=>{
 const x=fixture(),r=run(x);check(r.coverage.complete===4);check(r.coverage.passed===4,JSON.stringify(r.rows.map(z=>[z.id,z.status,z.statuses,z.issues])));
 r.rows.forEach((z,i)=>{const p=reference(x.scenes[i]);near(z.peakRunningW,p.W);near(z.runningEnergyWh,p.Wh);near(z.circuitCurrentA,p.A);near(z.circuitReceivingVoltageV,p.V);check(z.command.commanded);});
 check(r.readyForConstruction===false&&r.feedbackVerified===false);check(x.scenes[0].electrical.circuits[1].loads[0].installedRealPowerW===0);
});
test('changed running power and low source capacity only affect selected scene',()=>{
 const x=fixture(),a=run(x);x.revisionId='synthetic-r2';x.scenes[3].duty.electric.motorEfficiency=.6;x.scenes[3].electrical.source.capacityVA=1000;
 const b=run(x);check(b.rows[3].peakRunningW>a.rows[3].peakRunningW);check(b.rows[3].status==='fail');check(b.rows[3].electrical.results.checks.find(c=>c.id==='source-capacity').status==='fail');for(let i=0;i<3;i++)near(a.rows[i].peakRunningW,b.rows[i].peakRunningW);
});
test('late alarm command does not hide required running electrical load',()=>{
 const x=fixture();x.scenes[1].control.rules[0].actions[0].delaySeconds=2;const r=run(x);check(r.rows[1].command.status==='fail');check(r.rows[1].status==='fail');check(r.rows[1].circuitCurrentA>0);check(r.coverage.passed===3);
});
test('missing load, duplicate existing load power and discounted coincidence block only their scenes',()=>{
 const x=fixture();x.scenes[0].mapping.loadId='missing';x.scenes[1].electrical.circuits[1].loads[0].installedRealPowerW=20;x.scenes[2].electrical.circuits[1].loads[0].coincidentFactor=.5;const r=run(x);
 for(let i=0;i<3;i++){check(r.rows[i].status==='blocked');check(r.rows[i].circuitCurrentA===null);check(r.rows[i].peakRunningW>0);}check(r.rows[3].status==='pass-given-inputs');check(r.coverage.complete===1);
});
test('wrong scene identity, missing duty and uncommanded safe state never pass',()=>{
 const x=fixture();x.scenes[0].control.scenarios[0].id='wrong';delete x.scenes[1].duty;x.scenes[2].control.outputs[0].safeState='running';x.scenes[2].control.scenarios[0].activeSignalIds=[];const r=run(x);
 check(r.rows[0].status==='blocked');check(r.rows[1].peakRunningW===null&&r.rows[1].circuitCurrentA===null);check(r.rows[2].command.commanded===false&&r.rows[2].status==='fail');check(r.rows[3].status==='pass-given-inputs');
});
test('CSV has four explicit scene rows and missing power is never zero',()=>{
 const x=fixture();delete x.scenes[0].duty;const r=run(x),s=csv(r);check(s.split('\n').length===6);check(s.includes('"F1","synthetic-r1","blocked",false,,,,,'));check(!s.includes('undefined'));
});


const emergency=(s,availableContinuousW,availableEnergyWh)=>({basis:'full-event-constant-background-source-budget',sourceId:s.electrical.source.id,availableContinuousW,availableEnergyWh,additionalLossUpperBoundW:200,source:S,backgroundSource:S,lossSource:S});
test('emergency source budget keeps whole-event simultaneous load and stated loss bounds separate',()=>{
 const x=fixture(),original=run(x),p=x.scenes.map(reference);
 x.scenes[0].emergencySupply=emergency(x.scenes[0],p[0].W+1400,p[0].Wh+50);
 x.scenes[1].emergencySupply=emergency(x.scenes[1],p[1].W+999,1e6);
 x.scenes[2].emergencySupply=emergency(x.scenes[2],p[2].W+1100,p[2].Wh+35);
 const r=run(x);
 for(let i=0;i<3;i++){const b=r.rows[i].emergencySupply;near(b.backgroundW,1000);near(b.lowerW,p[i].W+1000);near(b.upperW,p[i].W+1200);near(b.lowerWh,p[i].Wh+1000*120/3600);near(b.upperWh,p[i].Wh+1200*120/3600);near(r.rows[i].peakRunningW,original.rows[i].peakRunningW);}
 check(r.rows[0].status==='pass-given-inputs');check(r.rows[1].status==='fail');check(r.rows[2].status==='requires-review');
 check(r.rows[2].emergencySupply.eventEnergy==='requires-review');check(JSON.stringify(r.rows[3])===JSON.stringify(original.rows[3]));
 check(csv(r).includes('eventEnergyUpperWh')&&csv(r).includes('not-requested'));check(!r.rows[0].emergencySupply.installedSourceVerified&&!r.rows[0].emergencySupply.startTransferChecked);
});
test('emergency budget does not certify mismatched sources, discounted loads or interrupted pump service',()=>{
 const x=fixture(),a=run(x);for(const s of x.scenes.slice(0,3))s.emergencySupply=emergency(s,1e5,1e6);
 x.scenes[0].emergencySupply.sourceId='different-source';
 x.scenes[1].electrical.circuits[2].loads[0].coincidentFactor=.5;
 x.scenes[2].duty.drawdown.durationS=3600;
 const r=run(x);check(r.rows[0].status==='blocked'&&r.rows[0].emergencySupply===null);
 check(r.rows[1].status==='blocked'&&r.rows[1].emergencySupply===null);
 check(r.rows[2].status==='fail');check(r.rows[2].emergencySupply.lowerWh===null&&r.rows[2].emergencySupply.eventEnergy==='unknown');
 check(JSON.stringify(r.rows[3])===JSON.stringify(a.rows[3]));
 const y=fixture(),p=reference(y.scenes[0]);y.scenes[0].emergencySupply=emergency(y.scenes[0],1e5,p.Wh+30);
 const z=run(y);check(z.rows[0].emergencySupply.eventEnergy==='fail'&&z.rows[0].status==='fail');
});
