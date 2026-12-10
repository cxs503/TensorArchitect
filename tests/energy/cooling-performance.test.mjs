import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accountCoolingPerformance} from '../../dist/core/energy/cooling-performance.js';
import {calculateOperationalEnergy} from '../../dist/core/operational-energy.js';

const source='public synthetic analytic fixture';
const capacity=t=>20-.2*(t-20);
const cop=(t,p)=>4-.03*(t-20)+.8*p+.01*(t-20)*p;
const equipment={id:'C1',source,powerBoundary:'unit-running-electric-input',partLoadFractions:[.25,.6,1],temperatureRows:[20,30,40].map(t=>({ambientC:t,availableCoolingKW:capacity(t),cop:[.25,.6,1].map(p=>cop(t,p))}))};
const stamp=t=>new Date(t).toISOString();
function fixture(year,temperatures,loads) {
  const a=Date.UTC(year,0,1),n=temperatures.length,b=a+n*3600000;
  const steps=temperatures.map((_,i)=>({id:'s'+i,start:stamp(a+i*3600000),end:stamp(a+(i+1)*3600000),source,heatingDemandKW:0,coolingDemandKW:loads[i],heatingPerformanceRatio:null,coolingPerformanceRatio:null,performanceSource:source,electricLoadsKW:{fans:1,pumps:0,lighting:0,equipment:0,other:0},pvGenerationKW:0,gridCarbonKgCO2ePerKWh:.5,districtHeatCarbonKgCO2ePerKWh:0,carbonFactorSource:source}));
  return {equipment,accounting:{format:'tensorarchitect-operational-energy',schemaVersion:1,id:'synthetic',name:source,basis:{source},boundary:{floorAreaM2:100,areaSource:source,weatherKey:'w',weatherSource:source,useProfileKey:'u',useProfileSource:source,thermalServiceKey:'s',thermalServiceSource:source},period:{start:stamp(a),end:stamp(b)},systems:{heating:{carrier:'none',source},cooling:{carrier:'electricity',source},photovoltaic:{maximumExportKW:0,source}},steps},conditions:steps.map((s,i)=>({id:s.id,start:s.start,end:s.end,ambientC:temperatures[i],source}))};
}
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<=1e-10*Math.max(1,Math.abs(expected)),actual+' vs '+expected);
test('independent bilinear analytic capacity, COP, electric and heat balance',()=>{
  const temps=[20,23,29,30,34,40,26], fractions=[.25,.43,.7,1,.9,.6,0];
  const loads=temps.map((t,i)=>capacity(t)*fractions[i]),r=accountCoolingPerformance(fixture(2026,temps,loads));
  assert.equal(r.status,'calculated');assert.equal(r.allCoolingServed,true);
  r.steps.forEach((s,i)=>{near(s.capacityKW,capacity(temps[i]));near(s.deliveredCoolingKW,loads[i]);near(s.unmetCoolingKW,0);
    if(fractions[i]) near(s.effectiveCOP,cop(temps[i],fractions[i]));else assert.equal(s.effectiveCOP,null);
    const p=loads[i]/cop(temps[i],fractions[i]);near(s.electricInputKW,p);near(s.rejectedHeatKW,loads[i]+p);
  });
  assert.equal(r.ledger.coverage.periodStatus,'partial-period');
  assert.equal(r.engineeringApproved,false);
});
test('capacity, uncovered part load and temperature block entire ledger, preserve failures',()=>{
  const r=accountCoolingPerformance(fixture(2026,[25,25,25,41],[10,30,1,10]));
  assert.equal(r.ledger,null);assert.equal(r.status,'requires-correction');
  assert.deepEqual(r.steps.map(s=>s.status),['served','capacity-limited','part-load-not-covered','temperature-not-covered']);
  near(r.steps[1].deliveredCoolingKW,19);near(r.steps[1].unmetCoolingKW,11);
  assert.equal(r.steps[2].electricInputKW,null);assert.equal(r.steps[3].deliveredCoolingKW,null);
});
test('full normal and leap years, independent interval summation and original ledger',()=>{
  for(const [year,n] of [[2026,8760],[2024,8784]]) {
    const ts=Array.from({length:n},(_,i)=>[20,25,35,40][i%4]);
    const ps=ts.map((_,i)=>[0,.4,.8,1][i%4]),loads=ts.map((t,i)=>capacity(t)*ps[i]);
    const f=fixture(year,ts,loads);
    f.accounting.steps.forEach((s,i)=>{s.pvGenerationKW=i%3===0?2:0;});
    const r=accountCoolingPerformance(f),l=r.ledger,tot=l.results.totals;
    const electric=loads.map((q,i)=>q/cop(ts[i],ps[i])),grid=electric.map((p,i)=>Math.max(0,p+1-f.accounting.steps[i].pvGenerationKW));
    near(tot.deliveredCoolingKWh,loads.reduce((a,b)=>a+b,0));
    near(tot.coolingElectricityKWh,electric.reduce((a,b)=>a+b,0));near(tot.gridImportKWh,grid.reduce((a,b)=>a+b,0));near(tot.operationalKgCO2e,grid.reduce((a,b)=>a+b,0)*.5);
    near(l.results.balances.electricityResidualKWh,0);near(l.results.balances.photovoltaicResidualKWh,0);
    assert.equal(l.coverage.periodStatus,'annual');assert.equal(l.coverage.suppliedHours,n);
    assert.equal(l.results.steps.length,n);
    const manual=calculateOperationalEnergy({...f.accounting,steps:f.accounting.steps.map((s,i)=>({...s,coolingPerformanceRatio:cop(ts[i],ps[i]||.25)}))});
    near(manual.results.totals.gridImportKWh,tot.gridImportKWh);
  }
});
test('invalid input is not silently normalized or accepted',()=>{
  const bad=[
    f=>f.equipment={...f.equipment,source:''},
    f=>f.equipment={...f.equipment,powerBoundary:'unknown'},
    f=>f.equipment={...f.equipment,partLoadFractions:[.25,.25,1]},
    f=>f.equipment={...f.equipment,partLoadFractions:[.25,.6,.9]},
    f=>f.equipment={...f.equipment,temperatureRows:[equipment.temperatureRows[1],equipment.temperatureRows[0]]},
    f=>f.equipment={...f.equipment,temperatureRows:[{...equipment.temperatureRows[0],cop:[1,2]},equipment.temperatureRows[1]]},
    f=>f.equipment={...f.equipment,temperatureRows:[{...equipment.temperatureRows[0],cop:[1,0,2]},equipment.temperatureRows[1]]},
    f=>f.equipment={...f.equipment,temperatureRows:[{...equipment.temperatureRows[0],availableCoolingKW:Infinity},equipment.temperatureRows[1]]},
    f=>f.conditions[0].source='',
    f=>f.conditions[0].ambientC=NaN,
    f=>f.conditions[0].id='wrong',
    f=>f.conditions[0].end=f.conditions[0].start,
    f=>f.conditions=[],
    f=>f.accounting.steps[0].coolingPerformanceRatio=3,
    f=>f.accounting.steps[0].coolingDemandKW=-1,
    f=>f.accounting.steps[0].carbonFactorSource='',
    f=>f.accounting.systems.cooling.carrier='none',
    f=>f.accounting.steps[0].unknown=1
  ];
  for(const mutate of bad){const f=fixture(2026,[25],[10]);mutate(f);assert.throws(()=>accountCoolingPerformance(f));}
});
