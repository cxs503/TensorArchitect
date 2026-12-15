import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,recordSyntheticDuctLossEvidence} from './room-fan-service-delivery.test.mjs';
import {buildRoomFanBalanceDelivery as solve} from '../../dist/core/hvac/room-fan-balance-delivery.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {createProductionSheets,productionSheetFiles} from '../../dist/core/production-drawings.js';
const S='Public synthetic adjustable terminal and same fan settings';
const setting=(id,p)=>({id,fanObjectId:'fan',curveSource:S,curve:[{flowM3S:0,totalPressurePa:p,totalEfficiency:.5},{flowM3S:1,totalPressurePa:p,totalEfficiency:.5}]});
async function input(){const roomServiceInput=await fixture();return {roomServiceInput,targets:[.105,.11].map((q,i)=>({terminalId:'t'+i,targetFlowM3S:q,maximumFlowM3S:q*1.05,targetSource:S,maxAddedLossK:300,minAdjustmentFlowM3S:0,maxAdjustmentFlowM3S:1,adjustmentSource:S})),fanSettings:[setting('high',2),setting('low',1),setting('insufficient',.1)]};}
let maxError=0;
function near(a,b){const e=Math.abs(a-b)/Math.max(1e-12,Math.abs(b));maxError=Math.max(maxError,e);assert.ok(e<=1e-9,a+' != '+b);}
test('16 independent two-leaf balances, pressure and shaft power, replay and finite selection',async()=>{
 for(let i=0;i<16;i++){const x=await input(),a=.105+i*.0005,b=.11+i*.0004,q=a+b;for(const [j,t] of x.targets.entries()){t.targetFlowM3S=j?b:a;t.maximumFlowM3S=t.targetFlowM3S*1.05;}
  const y=await solve(x),r=y.results;assert.equal(y.status,'calculated');assert.equal(r.selected.settingId,'low');assert.equal(r.trials[2].status,'not-demonstrated');
  const common=5*q*q,la=common+40*a*a,lb=common+10*b*b;
  near(r.minimumUnadjustedPressurePa,Math.max(la,lb));near(r.trials[1].adjustments[0].addedLossK,(1-la)/(a*a));near(r.trials[1].adjustments[1].addedLossK,(1-lb)/(b*b));
  near(r.trials[1].actualRows[0].actualFlowM3S,a);near(r.trials[1].actualRows[1].actualFlowM3S,b);near(r.trials[1].shaftPowerW,2*q);near(r.trials[0].shaftPowerW,4*q);
  assert.equal(r.selected.delivery.association.projectSHA256,r.original.association.projectSHA256);assert.equal(r.uncoveredSpaceIds.length,20);assert.equal(y.readyForConstruction,false);
 }
 console.log('balance-independent',JSON.stringify({networks:16,rooms:32,maxRelativeError:maxError}));
});
test('negative trials retain insufficient pressure, curve coverage, adjustment and duct validity failures',async()=>{
 let x=await input();x.fanSettings=[setting('insufficient',.1)];let y=await solve(x);assert.equal(y.status,'requires-correction');assert.equal(y.results.selected,null);assert.ok(y.results.trials[0].reasons.includes('insufficient-fan-pressure'));
 x=await input();x.fanSettings=[setting('narrow',1)];x.fanSettings[0].curve[1].flowM3S=.1;y=await solve(x);assert.ok(y.results.trials[0].reasons.includes('target-outside-fan-curve'));
 x=await input();x.targets[0].maxAddedLossK=0;y=await solve(x);assert.equal(y.results.selected,null);assert.ok(y.results.trials[1].reasons.includes('terminal-adjustment-or-range:t0'));
 x=await input();x.targets[0].minAdjustmentFlowM3S=.2;y=await solve(x);assert.equal(y.results.selected,null);
 x=await input();x.roomServiceInput.fanInput.ducts[0].minFlowM3S=.3;await recordSyntheticDuctLossEvidence(x.roomServiceInput.fanInput,['trunk']);y=await solve(x);assert.ok(y.results.trials[1].reasons.includes('duct-flow-outside-range:trunk'));assert.equal(y.results.selected,null);
});
test('binding, source and candidate validation',async()=>{
 const bad=[x=>x.targets.pop(),x=>x.targets[0].terminalId='t1',x=>x.targets[0].terminalId='unknown',x=>x.targets[0].targetFlowM3S=.01,x=>x.targets[0].maximumFlowM3S=.01,x=>x.targets[0].targetSource='',x=>x.targets[0].adjustmentSource='',x=>x.targets[0].maxAddedLossK=-1,x=>x.fanSettings[0].fanObjectId='other',x=>x.fanSettings[0].curveSource='',x=>x.fanSettings[1].id=x.fanSettings[0].id,x=>x.fanSettings[0].curve[1].totalPressurePa=3,x=>x.roomServiceInput.fanInput.expectedProjectSHA256='0'.repeat(64)];
 for(const m of bad){const x=await input();m(x);await assert.rejects(()=>solve(x));}console.log('balance-invalid',bad.length);
});
test('same-model tables, actual reference sheets, setting change invalidates identity',async()=>{
 const x=await input(),y=await solve(x);assert.equal(y.results.association.inputSHA256,await hashJSON(x));
 const sheets=createProductionSheets(y,{projectName:'Synthetic fan balance',discipline:'hvac',taskId:'room-balance',revision:1,inputSHA256:y.results.association.inputSHA256}),files=productionSheetFiles(sheets);
 assert.ok(files.some(f=>f.name.endsWith('.dxf')&&f.content.includes('LINE')));
 const t=y.tables.find(t=>t.id==='room-fan-balance-adjustments'),tableCSV=csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]);assert.ok(tableCSV.includes('addedLossK'));
 const old=y.results.original.fan.analysis.fan.operatingPoint,p=y.results.selected.delivery.fan.analysis.fan.operatingPoint;
 console.log('balance-nominal',JSON.stringify({original:{flow:old.flowM3S,pressure:old.fanTotalPressurePa,shaft:old.shaftPowerW},selected:{flow:p.flowM3S,pressure:p.fanTotalPressurePa,shaft:p.shaftPowerW},adjustments:y.results.trials[1].adjustments,actual:y.results.trials[1].actualRows,sheets:sheets.length,files:files.length,uncovered:y.results.uncoveredSpaceIds.length}));
 x.fanSettings[1].curve[0].totalPressurePa=1.1;const z=await solve(x);assert.notEqual(z.results.association.inputSHA256,y.results.association.inputSHA256);
});
