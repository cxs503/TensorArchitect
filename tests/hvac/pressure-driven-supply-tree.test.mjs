import {test} from 'node:test';
import assert from 'node:assert/strict';
import {solvePressureDrivenSupplyTree as solve} from '../../dist/core/hvac/pressure-driven-supply-tree.js';
const duct=(id,parentId,lossK)=>({id,parentId,lossK,minFlowM3S:0,maxFlowM3S:1000,source:'synthetic duct coefficient and interval'});
const terminal=(id,ductId,lossK)=>({id,ductId,lossK,minFlowM3S:0,maxFlowM3S:1000,requiredFlowM3S:0,source:'synthetic outlet coefficient and interval',limitSource:'synthetic service'});
const fixture=()=>({rootId:'root',inletTotalPressurePa:90,pressureSource:'synthetic inlet',densityKgM3:1.2,densitySource:'synthetic air',ducts:[duct('trunk','root',5),duct('a','trunk',10),duct('b','trunk',2.5)],terminals:[terminal('ta','a',30),terminal('tb','b',7.5)]});
let maxError=0;
function near(a,b){const e=Math.abs(a-b)/Math.max(1,Math.abs(b));maxError=Math.max(e,maxError);assert.ok(e<=1e-10,`${a} != ${b}`);}
test('analytic asymmetric parallel branches with shared trunk',()=>{
  const r=solve(fixture());near(r.equivalentLossK,85/9);near(r.totalFlowM3S,Math.sqrt(90*9/85));near(r.terminals[1].flowM3S,2*r.terminals[0].flowM3S);near(r.ducts[0].outletTotalPressurePa,90*40/85);near(r.airPowerW,r.dissipationW);assert.equal(r.status,'pass-given-inputs');assert.equal(r.fanOperatingPointSolved,false);assert.equal(r.readyForConstruction,false);
});
test('250 independent manufactured node pressures and terminal flows, shuffled topology',()=>{
  let seed=710238;const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let i=0;i<250;i++){
    const x=fixture();x.inletTotalPressurePa=100+900*rnd();const topology=[['trunk','root'],['a','trunk'],['branch','trunk'],['b','branch'],['c','branch'],['d','root']];
    const p=new Map([['root',x.inletTotalPressurePa]]);for(const [key,parent] of topology)p.set(key,p.get(parent)*(.2+.7*rnd()));
    const q=new Map(['a','b','c','d'].map(key=>[key,.1+3*rnd()]));const leafFlows=new Map(q);
    for(const [key,parent] of [...topology].reverse())q.set(parent,(q.get(parent)??0)+q.get(key));
    x.ducts=topology.map(([key,parent])=>duct(key,parent,(p.get(parent)-p.get(key))/q.get(key)**2)).reverse();
    x.terminals=[...leafFlows].map(([key,flow])=>terminal('t'+key,key,p.get(key)/flow**2)).reverse();
    const r=solve(x);assert.equal(r.status,'pass-given-inputs');assert.ok(r.conserved);near(r.totalFlowM3S,q.get('root'));near(r.equivalentLossK,p.get('root')/q.get('root')**2);near(r.airPowerW,p.get('root')*q.get('root'));near(r.powerResidualW,0);near(r.maxNodeMassResidualKgS,0);near(r.maxPressureResidualPa,0);
    for(const d of r.ducts){near(d.flowM3S,q.get(d.id));near(d.outletTotalPressurePa,p.get(d.id));near(d.totalPressureLossPa,p.get(d.parentId)-p.get(d.id));}
    for(const t of r.terminals){near(t.flowM3S,leafFlows.get(t.ductId));near(t.totalPressureLossPa,p.get(t.ductId));}
  }
  console.log('250 manufactured references; max normalized error',maxError);
});
test('zero pressure, zero duct loss, service and coefficient limits',()=>{
  const x=fixture();x.inletTotalPressurePa=0;for(const d of x.ducts)d.lossK=0;const z=solve(x);near(z.totalFlowM3S,0);near(z.equivalentLossK,10/3);assert.equal(z.status,'pass-given-inputs');
  x.terminals[0].requiredFlowM3S=1;assert.equal(solve(x).status,'service-failure');x.terminals[0].minFlowM3S=.1;assert.equal(solve(x).status,'outside-coefficient-range');
  const y=fixture();y.ducts[0].maxFlowM3S=1;assert.equal(solve(y).status,'outside-coefficient-range');
  const w=fixture();w.ducts=[duct('trunk','root',0),duct('a','trunk',0),duct('b','trunk',0)];w.terminals[0].lossK=1e-6;w.terminals[1].lossK=1e10;w.inletTotalPressurePa=.001;const r=solve(w);assert.ok(r.conserved);near(r.terminals[0].flowM3S,Math.sqrt(.001/1e-6));near(r.terminals[1].flowM3S,Math.sqrt(.001/1e10));
});
test('invalid topology, coefficient, source and shape rejected',()=>{
  const mutations=[x=>x.ducts[0].parentId='missing',x=>x.ducts[0].parentId='a',x=>x.ducts[1].id='trunk',x=>x.terminals.pop(),x=>x.terminals[0].ductId='trunk',x=>x.terminals[1].ductId='a',x=>x.terminals[1].id='ta',x=>x.densityKgM3=NaN,x=>delete x.densitySource,x=>x.ducts[0].source='',x=>x.ducts[0].lossK=-1,x=>x.terminals[0].lossK=0,x=>x.inletTotalPressurePa=-1,x=>x.ducts[0].minFlowM3S=1001,x=>x.ducts[0].maxFlowM3S=-1,x=>x.ducts[0].extra=1,x=>delete x.ducts[1],x=>Object.defineProperty(x.ducts[0],'source',{get:()=> 'fake'}),x=>{x.ducts.forEach(d=>d.lossK=0);x.terminals.forEach(t=>t.lossK=1e-6);},x=>x.terminals[0].limitSource=''];
  for(const mutate of mutations){const x=fixture();mutate(x);assert.throws(()=>solve(x));}
});
