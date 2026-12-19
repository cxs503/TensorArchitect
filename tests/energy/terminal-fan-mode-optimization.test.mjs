import {test} from 'node:test';
import assert from 'node:assert/strict';
import {optimizeHourlyTerminalFanModes as solve} from '../../dist/core/energy/terminal-fan-mode-optimization.js';
const duct=(id,parentId,lossK)=>({id,parentId,lossK,minFlowM3S:0,maxFlowM3S:1000,source:'synthetic duct'});
const terminal=(id,ductId,lossK)=>({id,ductId,lossK,minFlowM3S:0,maxFlowM3S:1000,source:'synthetic terminal'});
const mode=(id,p,q=6,e=.5,d=.8)=>({id,curve:[{flowM3S:0,totalPressurePa:p,totalEfficiency:e},{flowM3S:q,totalPressurePa:0,totalEfficiency:e}],curveSource:'synthetic fan',driveEfficiency:d,driveSource:'synthetic drive'});
function fixture(yearUTC=2025){return {basis:'single-fan-fixed-tree-hourly-no-passive-off-flow',yearUTC,fanId:'fan',densityKgM3:1.2,densitySource:'synthetic density',rootId:'root',ducts:[duct('trunk','root',5),duct('a','trunk',10),duct('b','trunk',2.5)],terminals:[terminal('ta','a',30),terminal('tb','b',7.5)],off:{electricPowerW:10,source:'synthetic off'},modes:[mode('high',100),mode('low',30)],hours:Array.from({length:yearUTC===2024?8784:8760},(_,hourIndex)=>({hourIndex,modeId:'high',requiredFlowsM3S:[[0,0],[.35,.7],[.8,1.6]][hourIndex%3],demandSource:'synthetic schedule'}))};}
const ref=m=>{const p=m.curve[0].totalPressurePa,s=p/m.curve[1].flowM3S,k=85/9,q=2*p/(s+Math.sqrt(s*s+4*k*p));return {id:m.id,q,w:k*q**3/m.curve[0].totalEfficiency/m.driveEfficiency};};
let maxError=0;function near(a,b){const e=Math.abs(a-b)/Math.max(1,Math.abs(b));maxError=Math.max(e,maxError);assert.ok(e<=1e-10,`${a} != ${b}`);}
test('full common/leap years select off, low, high and compare same service',()=>{
  for(const y of [2025,2024]){const x=fixture(y),r=solve(x),high=ref(x.modes[0]),low=ref(x.modes[1]),n=x.hours.length;
    assert.ok(r.serviceComplete&&r.optimalAmongAllSuppliedModes&&r.comparable);assert.equal(r.readyForConstruction,false);
    assert.deepEqual(r.rows.slice(0,3).map(h=>h.modeId),['off','low','high']);near(r.baselineAnnualEnergyKWh,n*high.w/1000);near(r.annualEnergyKWh,n/3*(10+low.w+high.w)/1000);near(r.savingsKWh,n/3*(2*high.w-10-low.w)/1000);
    console.log('year',y,'baseline',r.baselineAnnualEnergyKWh,'candidate',r.annualEnergyKWh,'savings',r.savingsKWh,'fraction',r.savingsFraction);
  }
});
test('250 independent analytic modes, brute force each of 8760 hours',()=>{
  const x=fixture();let seed=6491;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  x.modes=[mode('high',500,12,.5,.8),...Array.from({length:249},(_,i)=>mode('m'+i,20+300*rand(),2+8*rand(),.2+.7*rand(),.2+.7*rand()))];
  const refs=[{id:'off',q:0,w:10},...x.modes.map(ref)],hi=refs[1];
  for(const h of x.hours){const f=rand()*.9;h.requiredFlowsM3S=[hi.q*f/3,hi.q*rand()*.6];}
  const r=solve(x);assert.ok(r.optimalAmongAllSuppliedModes&&r.comparable);let sum=0;
  for(const [i,h] of r.rows.entries()){const req=x.hours[i].requiredFlowsM3S;let best=null;for(const m of refs){if(m.q/3>=req[0]&&m.q*2/3>=req[1]&&(!best||m.w<best.w))best=m;}
    assert.ok(best);assert.equal(h.modeId,best.id);near(h.electricPowerW,best.w);near(h.deliveredFlowsM3S[0],best.q/3);near(h.deliveredFlowsM3S[1],best.q*2/3);assert.deepEqual(h.requiredFlowsM3S,req);sum+=best.w/1000;}
  near(r.annualEnergyKWh,sum);near(r.savingsKWh,hi.w*x.hours.length/1000-sum);console.log('250 analytic modes; 8760 hourly brute force; maximum normalized error',maxError);
});
test('unmet baseline blocks comparison; unknown modes prevent full optimum; no feasible mode never passes',()=>{
  const x=fixture();x.hours[2].modeId='low';let r=solve(x);assert.ok(r.serviceComplete);assert.equal(r.baselineServiceComplete,false);assert.equal(r.savingsKWh,null);
  x.hours[2].modeId='high';x.modes.push({...mode('unknown',100),curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:.5},{flowM3S:.1,totalPressurePa:99,totalEfficiency:.5}]});r=solve(x);assert.ok(r.serviceComplete&&r.optimalAmongKnownModes&&r.comparable);assert.equal(r.optimalAmongAllSuppliedModes,false);assert.equal(r.unknownModes[0].modeId,'unknown');
  x.hours[0].requiredFlowsM3S=[100,100];r=solve(x);assert.equal(r.unknownHours,1);assert.equal(r.annualEnergyKWh,null);assert.equal(r.savingsKWh,null);assert.equal(r.rows[0].modeId,null);
  x.modes.pop();r=solve(x);assert.equal(r.infeasibleHours,1);assert.equal(r.unknownHours,0);assert.equal(r.optimalAmongKnownModes,false);
});
test('deterministic tie and zero baseline; invalid input stays rejected',()=>{
  const x=fixture();x.modes.push(mode('aaa',30));assert.equal(solve(x).rows[1].modeId,'aaa');x.off.electricPowerW=0;for(const h of x.hours){h.modeId='off';h.requiredFlowsM3S=[0,0];}let r=solve(x);assert.equal(r.annualEnergyKWh,0);assert.equal(r.savingsKWh,0);assert.equal(r.savingsFraction,null);
  for(const mutate of [x=>x.hours.pop(),x=>x.hours[0].demandSource='',x=>x.hours[0].requiredFlowsM3S[0]=-1,x=>x.hours[0].modeId='missing',x=>x.modes[0].driveEfficiency=0,x=>x.modes.push(x.modes[0]),x=>x.densitySource='',x=>x.terminals[0].source='']){const y=fixture();mutate(y);assert.throws(()=>solve(y));}
});

test('comparison report names the baseline, shows delivered and unmet supply, and keeps zero and withheld outcomes distinct',async t=>{
 const {compareTerminalFanSchedules}=await import('../../dist/core/energy/terminal-fan-comparison-evidence.js');
 const x=fixture(),report=(name='全年高档合成对照')=>compareTerminalFanSchedules({fanInput:x,baselineScheduleName:name,baselineScheduleSource:'Explicit synthetic operating schedule',scenarioSource:'Synthetic 8760-hour case; not site operating evidence'});
 const high=await report(),sum=s=>s.terminals.reduce((n,row)=>n+row.deliveredVolumeM3,0);
 near(high.baseline.energyKWh,8760*ref(x.modes[0]).w/1000); // anchored independently below
 near(high.candidate.energyKWh,2920*(10+ref(x.modes[0]).w+ref(x.modes[1]).w)/1000);
 assert.equal(high.identicalModeledTerminalDelivery,false);assert.equal(high.comparableOnMinimumRequestedSupply,true);
 assert.ok(sum(high.candidate)<sum(high.baseline));assert.equal(high.baseline.unmetOrUnverifiedHours,0);assert.equal(high.candidate.unmetOrUnverifiedHours,0);
 assert.equal(high.rowCSV.trim().split('\r\n').length,17521);assert.equal(high.energyCSV.trim().split('\r\n').length,8761);
 for(const h of x.hours)h.modeId=['off','low','high'][h.hourIndex%3];
 const scheduled=await report('已有分时运行表');assert.equal(scheduled.modeledDifferenceKWh,0);assert.equal(scheduled.identicalModeledTerminalDelivery,true);
 assert.notEqual(scheduled.baseline.scheduleSHA256,high.baseline.scheduleSHA256);assert.equal(scheduled.demandSHA256,high.demandSHA256);assert.equal(scheduled.systemInputSHA256,high.systemInputSHA256);
 x.ducts[0].lossK=8;const unmet=await report('已有分时运行表');assert.equal(unmet.modeledDifferenceKWh,null);assert.equal(unmet.candidate.unmetOrUnverifiedHours,2920);assert.notEqual(unmet.systemInputSHA256,high.systemInputSHA256);
 t.diagnostic(JSON.stringify({baselineKWh:high.baseline.energyKWh,optimizedKWh:high.candidate.energyKWh,baselineVolumeM3:sum(high.baseline),candidateVolumeM3:sum(high.candidate),scheduledDifferenceKWh:scheduled.modeledDifferenceKWh,unmetHours:unmet.candidate.unmetOrUnverifiedHours}));
});

test('annual comparison evidence freezes the exact schedule, demand and duct inputs before async hashing',async()=>{
 const {compareTerminalFanSchedules}=await import('../../dist/core/energy/terminal-fan-comparison-evidence.js');
 const input={fanInput:fixture(2024),baselineScheduleName:'Synthetic baseline',baselineScheduleSource:'Synthetic declared schedule',scenarioSource:'Synthetic leap year'};
 const expected=await compareTerminalFanSchedules(input);
 const pending=compareTerminalFanSchedules(input);
 input.fanInput.hours[0].modeId='off';input.fanInput.hours[1].requiredFlowsM3S=[.1,.2];input.fanInput.ducts[0].lossK=8;
 const actual=await pending;
 for(const k of ['demandSHA256','systemInputSHA256','rowCSV','energyCSV'])assert.equal(actual[k],expected[k]);
 assert.deepEqual(actual.baseline,expected.baseline);
 assert.deepEqual(actual.candidate,expected.candidate);
});

test('annual fan package replays editable full-year tables and rejects revised or tampered files',async t=>{
 const {buildTerminalFanReviewPackage,verifyTerminalFanReviewPackage}=await import('../../dist/core/energy/terminal-fan-comparison-evidence.js');
 const {createHash}=await import('node:crypto');
 const input={fanInput:fixture(2024),baselineScheduleName:'Synthetic baseline',baselineScheduleSource:'Synthetic declared schedule',scenarioSource:'Synthetic leap year'};
 const pkg=await buildTerminalFanReviewPackage(input),byName=new Map(pkg.files.map(f=>[f.name,f.content]));
 const summary=JSON.parse(byName.get('summary.json'));
 assert.equal(summary.hourCount,8784);assert.equal(summary.engineeringApproved,false);
 assert.equal(byName.get('terminal-hourly.csv').trim().split('\r\n').length,17569);assert.equal(byName.get('fan-hourly.csv').trim().split('\r\n').length,8785);
 near(summary.baseline.energyKWh,8784*ref(input.fanInput.modes[0]).w/1000);
 near(summary.candidate.energyKWh,2928*(10+ref(input.fanInput.modes[0]).w+ref(input.fanInput.modes[1]).w)/1000);
 for(const f of pkg.manifest.files){assert.equal(f.bytes,Buffer.byteLength(byName.get(f.name)));assert.equal(f.sha256,createHash('sha256').update(byName.get(f.name)).digest('hex'));}
 assert.equal((await verifyTerminalFanReviewPackage({input,files:pkg.files})).status,'verified-exact-replay');
 const edited=structuredClone(pkg.files),pending=verifyTerminalFanReviewPackage({input,files:edited});edited[0].content+='x';
 assert.equal((await pending).status,'verified-exact-replay');
 await assert.rejects(verifyTerminalFanReviewPackage({input,files:edited}));
 await assert.rejects(verifyTerminalFanReviewPackage({input,files:pkg.files.slice(1)}));
 await assert.rejects(verifyTerminalFanReviewPackage({input,files:[...pkg.files,pkg.files[0]]}));
 await assert.rejects(verifyTerminalFanReviewPackage({input,files:pkg.files.map((f,i)=>i?f:{...f,content:f.content+'x'})}));
 input.fanInput.ducts[0].lossK=8;await assert.rejects(verifyTerminalFanReviewPackage({input,files:pkg.files}));
 const revised=await buildTerminalFanReviewPackage(input),r=JSON.parse(revised.files.find(f=>f.name==='summary.json').content);
 assert.equal(r.modeledDifferenceKWh,null);assert.equal(r.candidate.unmetOrUnverifiedHours,2928);
 assert.equal((await verifyTerminalFanReviewPackage({input,files:revised.files})).status,'verified-exact-replay');
 t.diagnostic(JSON.stringify({year:2024,baselineKWh:summary.baseline.energyKWh,candidateKWh:summary.candidate.energyKWh,unmetAfterRevision:r.candidate.unmetOrUnverifiedHours,files:pkg.files.length,bytes:pkg.files.reduce((n,f)=>n+Buffer.byteLength(f.content),0)}));
});
