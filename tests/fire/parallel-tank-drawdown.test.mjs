import test from 'node:test';
import assert from 'node:assert/strict';
import {solveParallelTankDrawdown as solve} from '../../dist/core/fire/parallel-tank-drawdown.js';
import {solveParallelPumpDuty} from '../../dist/core/plumbing/parallel-pump-duty.js';
const src='public synthetic';
const input=(n=2,extra={})=>({basis:'identical-parallel-prismatic-no-refill-fixed-combination',tank:{areaM2:10,initialLevelM:4,minimumLevelM:0,source:src},pumpType:{shutoffHeadM:20,coefficientMPerFlowSquared:800,minimumFlowM3S:0,maximumFlowM3S:.15,branchSuctionCoefficient:50,branchDeliveryCoefficient:150,curveSource:src,branchSource:src},pumps:[...Array.from({length:n},(_,i)=>({id:'p'+i,enabled:true,stateSource:src})),{id:'off',enabled:false,stateSource:src}],commonLine:{suctionCoefficient:100,deliveryCoefficient:200,source:src},outlet:{elevationM:8,thresholdHeadM:2,coefficientMPerFlowSquared:300,minimumFlowM3S:.05,minimumPressureHeadM:3,source:src},durationS:60,durationSource:src,...extra});
function close(a,b,t=1e-10){assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(a),Math.abs(b)),`${a} vs ${b}`);}
// Independent time integration with a steady multi-pump solver at each time point.
function steady(x,z){const p=x.pumpType,l=x.commonLine,o=x.outlet;return solveParallelPumpDuty({basis:'fixed-speed-parallel-quadratic-ideal-check-valves',pumps:x.pumps.map(y=>({...y,shutoffHeadM:p.shutoffHeadM,pumpCoefficient:p.coefficientMPerFlowSquared,branchCoefficient:p.branchSuctionCoefficient+p.branchDeliveryCoefficient,minimumFlowM3S:p.minimumFlowM3S,maximumFlowM3S:p.maximumFlowM3S,curveSource:p.curveSource,branchSource:p.branchSource})),system:{staticHeadM:o.elevationM+o.thresholdHeadM-z,coefficient:l.suctionCoefficient+l.deliveryCoefficient+o.coefficientMPerFlowSquared,source:src},minimumFlowM3S:o.minimumFlowM3S,minimumHeaderHeadM:0,dutySource:src}).operatingPoint;}
test('fixed combinations: independent parallel steady solver and RK4 time integration',()=>{
  let maxFlowError=0,maxVolumeError=0,maxMassResidual=0,cases=0;
  for(let i=0;i<128;i++){
    const n=1+i%8,x=input(n);x.tank.areaM2=10+i%7;x.tank.initialLevelM=2+i%4;x.durationS=10+i%41;x.commonLine.deliveryCoefficient=200+i*2;x.pumpType.branchDeliveryCoefficient=50+i%100;
    const r=solve(x);assert.equal(r.status,'pass-given-inputs');assert.equal(r.enabledPumpCount,n);
    const dt=x.durationS/24,A=x.tank.areaM2;let z=x.tank.initialLevelM;
    const f=h=>-steady(x,h).totalFlowM3S/A;
    for(let j=0;j<24;j++){const k1=f(z),k2=f(z+dt*k1/2),k3=f(z+dt*k2/2),k4=f(z+dt*k3);z+=dt*(k1+2*k2+2*k3+k4)/6;}
    close(r.finalLevelM,z,1e-8);const volume=A*(x.tank.initialLevelM-z);close(r.deliveredM3,volume,1e-8);
    maxVolumeError=Math.max(maxVolumeError,Math.abs(r.deliveredM3-volume)/Math.max(1,volume));maxMassResidual=Math.max(maxMassResidual,Math.abs(r.massResidualM3));
    for(const point of r.operatingPoints){const ref=steady(x,point.levelM);close(point.totalFlowM3S,ref.totalFlowM3S);maxFlowError=Math.max(maxFlowError,Math.abs(point.totalFlowM3S-ref.totalFlowM3S));for(let j=0;j<x.pumps.length;j++)close(point.pumps[j].flowM3S,ref.pumps[j].flowM3S);close(point.energyResidualM,0,1e-8);close(point.flowResidualM3S,0);}
    assert.equal(r.readyForConstruction,false);assert.equal(r.npshChecked,false);cases++;
  }
  console.log(JSON.stringify({cases,maxFlowError,maxVolumeError,maxMassResidual}));
});
test('volume and service failure, curve exclusion and exact boundary review',()=>{
  const x=input();const r=solve(x);assert.equal(r.status,'pass-given-inputs');
  assert.equal(solve({...x,outlet:{...x.outlet,minimumFlowM3S:r.minimumFlowM3S}}).status,'requires-review');
  const depleted=solve({...x,durationS:1000});assert.equal(depleted.status,'fail');assert.equal(depleted.boundary,'usable-volume-exhausted');close(depleted.deliveredM3,40);assert.equal(depleted.minimumFlowM3S,0);
  const empty=solve({...x,tank:{...x.tank,initialLevelM:0}});assert.equal(empty.status,'fail');assert.equal(empty.deliveredM3,0);assert.deepEqual(empty.operatingPoints,[]);
  const limited=solve({...x,pumpType:{...x.pumpType,maximumFlowM3S:.01}});assert.equal(limited.status,'fail');assert.deepEqual(limited.operatingPoints,[]);assert.equal(limited.deliveredM3,null);assert.equal(limited.finalLevelM,null);assert.ok(limited.outOfCurveDiagnostics.points.length>0);
  assert.equal(solve({...x,outlet:{...x.outlet,minimumPressureHeadM:50}}).status,'fail');
  assert.equal(solve({...x,pumpType:{...x.pumpType,minimumFlowM3S:.14}}).status,'fail');
});
test('no driving head leaves unused water and no valid operating point',()=>{
  const x=input();x.outlet.elevationM=30;const r=solve(x);assert.equal(r.status,'fail');assert.equal(r.boundary,'driving-head-exhausted');assert.equal(r.finalUsableM3,40);assert.equal(r.deliveredM3,0);assert.deepEqual(r.operatingPoints,[]);
});
test('invalid input and provenance rejected',()=>{
  const x=input();const invalid=[{basis:'other'},{pumps:[]},{pumps:Array(2)},{pumps:[x.pumps[0],x.pumps[0]]},{pumps:[x.pumps.at(-1)]},{pumps:[{...x.pumps[0],enabled:1}]},{pumps:[{...x.pumps[0],stateSource:''}]},{pumpType:{...x.pumpType,curveSource:''}},{pumpType:{...x.pumpType,branchSource:''}},{pumpType:{...x.pumpType,branchDeliveryCoefficient:-1}},{pumpType:{...x.pumpType,coefficientMPerFlowSquared:NaN}},{pumpType:{...x.pumpType,maximumFlowM3S:1}},{commonLine:{...x.commonLine,source:''}},{durationS:0}];for(const y of invalid)assert.throws(()=>solve({...x,...y}));
});
