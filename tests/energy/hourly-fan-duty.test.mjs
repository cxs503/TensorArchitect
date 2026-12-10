import test from 'node:test';
import assert from 'node:assert/strict';
import { accountHourlyFanDuty } from '../../dist/core/energy/hourly-fan-duty.js';
const src = 'public synthetic analytical fixture';
const mode = (id='run', a=100, b=20, k=15, offset=0, e=.5, drive=.8) => ({id, curveSource:src, curve:[{flowM3S:0,totalPressurePa:a,totalEfficiency:e},{flowM3S:a/b,totalPressurePa:0,totalEfficiency:e}],system:{offsetPa:offset,resistancePaPerM6S2:k,source:src},driveEfficiency:drive,driveSource:src});
const fixture = (year=2025) => ({basis:'single-fan-hourly-steady-mode-no-passive-off-flow',yearUTC:year,fanId:'synthetic fan',densityKgM3:1.2,densitySource:src,off:{electricPowerW:10,source:src},modes:[mode()],hours:Array.from({length:(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/3600000},(_,i)=>({hourIndex:i,modeId:i%2?'off':'run',minimumFlowM3S:i%2?0:1.9,source:src}))});
const err=(a,b)=>Math.abs(a-b)/Math.max(1,Math.abs(b));
let max=0;
const close=(a,b)=>{const e=err(a,b);max=Math.max(max,e);assert.ok(e<=1e-10,`${a} vs ${b}: ${e}`);};
test('full normal and leap UTC years, explicit off consumption and service',()=>{
  for(const year of [2025,2024]){
    const x=fixture(year), r=accountHourlyFanDuty(x), n=x.hours.length;
    assert.equal(r.hourCount,year===2024?8784:8760);assert.equal(r.knownHours,n);assert.equal(r.servedHours,n);
    assert.equal(r.hours[0].startUTC,`${year}-01-01T00:00:00.000Z`);assert.equal(r.hours.at(-1).startUTC,`${year}-12-31T23:00:00.000Z`);
    close(r.hours[0].flowM3S,2);close(r.hours[0].airPowerW,120);close(r.hours[0].shaftPowerW,240);close(r.hours[0].electricPowerW,300);
    close(r.serviceCompleteAnnualFanElectricKWh,n/2*.31);assert.equal(r.hours[1].electricPowerW,10);assert.equal(r.engineeringApproved,false);
    console.log(`year ${year}: ${r.serviceCompleteAnnualFanElectricKWh} kWh; ${n} hours`);
  }
});
test('250 independent quadratic roots and electric energy',()=>{
  const x=fixture(), refs=[]; x.modes=[];
  for(let i=0;i<250;i++){
    const a=100+i*.71,b=10+(i%17),k=5+(i%19),offset=i%13,e=.3+(i%20)*.02,drive=.55+(i%15)*.025;
    const id='mode-'+i; x.modes.push(mode(id,a,b,k,offset,e,drive));
    const q=2*(a-offset)/(b+Math.sqrt(b*b+4*k*(a-offset))),p=offset+k*q*q;
    refs.push({q,p,air:q*p,shaft:q*p/e,electric:q*p/e/drive});
  }
  x.hours=x.hours.map((h,i)=>({...h,modeId:'mode-'+(i%250),minimumFlowM3S:0}));
  const r=accountHourlyFanDuty(x);let independentEnergy=0;
  for(const h of r.hours){const ref=refs[h.hourIndex%250];close(h.flowM3S,ref.q);close(h.airPowerW,ref.air);close(h.shaftPowerW,ref.shaft);close(h.electricPowerW,ref.electric);independentEnergy+=ref.electric/1000;}
  close(r.serviceCompleteAnnualFanElectricKWh,independentEnergy);console.log(`250 independent mode references; max normalized error ${max}`);
});
test('unserved or uncovered hours block equal-service total, no zero-flow power inference',()=>{
  const x=fixture();x.hours[0].minimumFlowM3S=3;x.hours[1].minimumFlowM3S=1;
  let r=accountHourlyFanDuty(x);assert.equal(r.servedHours,8758);assert.equal(r.knownHours,8760);assert.equal(r.serviceCompleteAnnualFanElectricKWh,null);close(r.hours[0].shortfallM3S,1);
  x.modes.push(mode('uncovered',100,20,15,101),mode('zero',100,20,15,100));x.hours[2].modeId='uncovered';x.hours[3].modeId='zero';
  r=accountHourlyFanDuty(x);assert.equal(r.knownHours,8758);assert.equal(r.serviceCompleteAnnualFanElectricKWh,null);for(const i of [2,3]){assert.equal(r.hours[i].electricPowerW,null);assert.equal(r.hours[i].status,'unknown-operating-duty');}
});
test('invalid records, incomplete chronology and missing sources rejected',()=>{
  const bad=[x=>x.hours.pop(),x=>x.hours[0].hourIndex=1,x=>x.hours[0].modeId='missing',x=>x.hours[0].source='',x=>x.hours[0].minimumFlowM3S=-1,x=>x.yearUTC=2025.5,x=>x.yearUTC=2024,x=>x.basis='static',x=>x.off.electricPowerW=-1,x=>x.off.source='',x=>x.modes[0].driveEfficiency=0,x=>x.modes[0].driveSource='',x=>x.modes[0].curveSource='',x=>x.modes[0].system.source='',x=>x.modes.push(x.modes[0]),x=>x.modes[0].id='off',x=>delete x.hours[1],x=>x.hours[0].extra=true,x=>x.modes[0].curve[1].totalPressurePa=101,x=>Object.defineProperty(x.hours[0],'source',{get(){throw Error('getter invoked')},enumerable:true})];
  for(const mutate of bad){const x=fixture();mutate(x);assert.throws(()=>accountHourlyFanDuty(x),e=>e instanceof TypeError||e instanceof RangeError);}
  console.log(`${bad.length} invalid input cases rejected`);
});
