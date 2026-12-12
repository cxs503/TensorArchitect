import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accountHourlyTerminalFanDuty as solve} from '../../dist/core/energy/hourly-terminal-fan-duty.js';
const duct=(id,parentId,lossK)=>({id,parentId,lossK,minFlowM3S:0,maxFlowM3S:1000,source:'synthetic duct'});
const terminal=(id,ductId,lossK)=>({id,ductId,lossK,minFlowM3S:0,maxFlowM3S:1000,source:'synthetic terminal'});
const mode=(id,p=100,q=6,e=.5,d=.8)=>({id,curve:[{flowM3S:0,totalPressurePa:p,totalEfficiency:e},{flowM3S:q,totalPressurePa:0,totalEfficiency:e}],curveSource:'synthetic fan',driveEfficiency:d,driveSource:'synthetic drive'});
function fixture(yearUTC=2025){return {basis:'single-fan-fixed-tree-hourly-no-passive-off-flow',yearUTC,fanId:'fan',densityKgM3:1.2,densitySource:'synthetic density',rootId:'root',ducts:[duct('trunk','root',5),duct('a','trunk',10),duct('b','trunk',2.5)],terminals:[terminal('ta','a',30),terminal('tb','b',7.5)],off:{electricPowerW:10,source:'synthetic off'},modes:[mode('on')],hours:Array.from({length:yearUTC===2024?8784:8760},(_,hourIndex)=>({hourIndex,modeId:hourIndex%2?'off':'on',requiredFlowsM3S:hourIndex%2?[0,0]:[.8,1.6],demandSource:'synthetic schedule'}))};}
let maxError=0;function near(a,b){const e=Math.abs(a-b)/Math.max(1,Math.abs(b));maxError=Math.max(maxError,e);assert.ok(e<=1e-10,`${a} != ${b}`);}
function reference(m){const p=m.curve[0].totalPressurePa,s=p/m.curve[1].flowM3S,k=85/9,q=2*p/(s+Math.sqrt(s*s+4*k*p));return {q,p:k*q*q,w:k*q**3/m.curve[0].totalEfficiency/m.driveEfficiency};}
test('full common and leap years with independent energy ledger and asymmetric terminals',()=>{
  for(const year of [2025,2024]){const x=fixture(year),r=solve(x),a=reference(x.modes[0]);assert.equal(r.rows.length,x.hours.length);assert.ok(r.serviceComplete);assert.equal(r.readyForConstruction,false);near(r.rows[0].deliveredFlowsM3S[0],a.q/3);near(r.rows[0].deliveredFlowsM3S[1],2*a.q/3);near(r.rows[0].electricPowerW,a.w);near(r.rows[1].electricPowerW,10);near(r.serviceCompleteAnnualEnergyKWh,(a.w+10)*x.hours.length/2000);console.log('annual',year,r.serviceCompleteAnnualEnergyKWh);}
});
test('250 independent analytic fan curves with actual per-terminal service and power',()=>{
  const x=fixture();let seed=7241;const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  x.modes=Array.from({length:250},(_,i)=>mode('m'+i,30+300*rnd(),2+8*rnd(),.2+.7*rnd(),.2+.7*rnd()));
  const refs=x.modes.map(reference);x.hours.forEach((h,i)=>{const j=i%250;h.modeId=x.modes[j].id;h.requiredFlowsM3S=[refs[j].q*.3,refs[j].q*.6];});
  const r=solve(x);assert.ok(r.serviceComplete);let expected=0;for(const [i,h] of r.rows.entries()){const a=refs[i%250];near(h.deliveredFlowsM3S[0],a.q/3);near(h.deliveredFlowsM3S[1],2*a.q/3);near(h.electricPowerW,a.w);expected+=a.w/1000;}near(r.annualEnergyKWh,expected);console.log('250 analytic cases; maximum normalized error',maxError);
});
test('total flow sufficient but one terminal unmet; off demand and unknown are not service complete',()=>{
  const x=fixture();x.hours[0].requiredFlowsM3S=[1,1];x.hours[1].requiredFlowsM3S=[0,.2];let r=solve(x);assert.ok(r.rows[0].deliveredFlowsM3S.reduce((a,b)=>a+b,0)>2);assert.equal(r.unmetHours,2);assert.equal(r.terminalSummary[0].unmetHours,1);assert.equal(r.terminalSummary[1].unmetHours,1);near(r.terminalSummary[1].knownDeficitM3,720);assert.equal(r.serviceCompleteAnnualEnergyKWh,null);assert.ok(r.annualEnergyKWh>0);
  x.modes[0].curve[1]={flowM3S:.1,totalPressurePa:99,totalEfficiency:.5};r=solve(x);assert.equal(r.unknownHours,4380);assert.equal(r.rows[0].deliveredFlowsM3S,null);assert.equal(r.annualEnergyKWh,null);near(r.knownEnergyKWh,43.8);assert.equal(r.serviceCompleteAnnualEnergyKWh,null);
  const y=fixture();y.ducts[0].maxFlowM3S=.1;r=solve(y);assert.equal(r.rows[0].modeStatus,'outside-coefficient-range');assert.equal(r.rows[0].energyKWh,null);
});
test('invalid schedule, shape, topology and provenance rejected',()=>{
  const mutations=[x=>x.hours.pop(),x=>x.yearUTC=2024,x=>x.yearUTC=2025.5,x=>x.hours[1].hourIndex=0,x=>x.hours[0].modeId='missing',x=>x.hours[0].requiredFlowsM3S.pop(),x=>x.hours[0].requiredFlowsM3S[0]=-1,x=>x.hours[0].demandSource='',x=>delete x.hours[0],x=>x.modes[0].id='off',x=>x.modes.push(x.modes[0]),x=>x.modes[0].driveEfficiency=0,x=>x.modes[0].driveSource='',x=>x.off.source='',x=>x.off.electricPowerW=-1,x=>x.terminals[0].source='',x=>x.ducts[0].parentId='missing',x=>x.densitySource='',x=>x.basis='passive-flow',x=>x.terminals[0].requiredFlowM3S=1];
  for(const mutate of mutations){const x=fixture();mutate(x);assert.throws(()=>solve(x));}
});
