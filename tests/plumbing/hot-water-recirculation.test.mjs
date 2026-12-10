import test from 'node:test';
import assert from 'node:assert/strict';
import {solveHotWaterRecirculation as solve} from '../../dist/core/plumbing/hot-water-recirculation.js';
const src='SYNTHETIC-TEST';
const s=(id,uaWk,drawKgS=0,ambientC=20)=>({id,source:src,uaWk,drawKgS,ambientC,minDeliveryC:40});
const b=(id,uaWk,ambientC=20)=>({id,source:src,uaWk,ambientC});
const model=()=>({source:src,specificHeatJkgK:4000,supplyC:60,makeupC:10,returnKgS:.1,heaterCapacityW:1e6,minReturnC:40,supplySegments:[s('a',100,.2)],returnSegments:[b('r',60)]});
const near=(x,y)=>assert.ok(Math.abs(x-y)<=1e-10*Math.max(1,Math.abs(y)),`${x} != ${y}`);
const balance=r=>{near(r.massResidualKgS,0);near(r.energyResidualW,0);};
test('independent closed-form draw and cold makeup',()=>{
  const r=solve(model()),a=20+40*Math.exp(-100/1200),z=20+(a-20)*Math.exp(-60/400);
  near(r.rows[0].outletC,a);near(r.returnC,z);near(r.heaterW,400*(60-z)+800*50);
  near(r.distributionHeatLossW,1200*(60-a)+400*(a-z));near(r.drawHeatW,800*(a-10));near(r.mixedHeaterInletC,(z+20)/3);balance(r);assert.equal(r.status,'calculated');
});
test('pure recirculation and zero-UA invariants',()=>{
  const m=model();m.supplySegments=[s('a',100)];const r=solve(m);near(r.returnC,20+40*Math.exp(-160/400));near(r.heaterW,r.distributionHeatLossW);near(r.makeupKgS,0);balance(r);
  m.supplySegments=[s('a',0,.2)];m.returnSegments=[b('r',0)];const z=solve(m);near(z.returnC,60);near(z.heaterW,40000);near(z.distributionHeatLossW,0);balance(z);
});
test('multiple draw segments and independently evaluated series temperatures',()=>{
  const m=model();m.supplySegments=[s('a',80,.15,22),s('b',130,.05,25),s('c',60,0,18)];m.returnSegments=[b('r',50,15),b('q',25,22)];
  const r=solve(m);let temp=60;let i=0;for(const [ua,amb,flow] of [[80,22,.3],[130,25,.15],[60,18,.1],[50,15,.1],[25,22,.1]]){temp=amb+(temp-amb)*Math.exp(-ua/(4000*flow));near(r.rows[i].outletC,temp);near(r.rows[i++].flowKgS,flow);}near(r.heaterW,400*(60-temp)+40000);balance(r);
});
test('temperature and capacity failures, signed heat gain and unsupported cooling',()=>{
  const m=model();m.minReturnC=59;m.heaterCapacityW=1;m.supplySegments[0].minDeliveryC=59;const r=solve(m);assert.equal(r.status,'requires-correction');assert.equal(r.checks.filter(c=>!c.pass).length,3);balance(r);
  m.supplySegments=[s('a',100,0,80)];m.returnSegments=[b('r',60,80)];const z=solve(m);assert.ok(z.heaterW<0&&z.distributionHeatLossW<0);assert.equal(z.status,'requires-correction');balance(z);
});
test('missing provenance, invalid domain and unsupported topology reject',()=>{
  for(const edit of [m=>delete m.source,m=>delete m.supplySegments[0].source,m=>m.returnKgS=0,m=>m.returnKgS=NaN,m=>m.specificHeatJkgK=Infinity,m=>m.makeupC=70,m=>m.supplyC=-1,m=>m.heaterCapacityW=-1,m=>m.minReturnC=101,m=>m.supplySegments=[],m=>m.returnSegments=[],m=>m.supplySegments[0].uaWk=-1,m=>m.supplySegments[0].drawKgS=-1,m=>delete m.supplySegments[0].minDeliveryC,m=>m.returnSegments[0].drawKgS=0,m=>m.returnSegments[0].id='a',m=>m.returnSegments[0].ambientC=Infinity]){const m=model();edit(m);assert.throws(()=>solve(m));}
});
