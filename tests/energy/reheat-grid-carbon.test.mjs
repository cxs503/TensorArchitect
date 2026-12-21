import test from 'node:test';
import assert from 'node:assert/strict';
import {compareReheatGridCarbon as solve} from '../../dist/core/energy/reheat-grid-carbon.js';
import {compareOperationalEnergy} from '../../dist/core/operational-energy.js';
const S='public synthetic input',time=(s)=>new Date(Date.UTC(2026,0,1)+s*1000).toISOString();
const step=(id,a,b)=>({id,start:time(a),end:time(b),source:S,heatingDemandKW:6,coolingDemandKW:30,heatingPerformanceRatio:3,coolingPerformanceRatio:3,performanceSource:S,electricLoadsKW:{fans:2,pumps:1,lighting:3,equipment:4,other:2},pvGenerationKW:30,gridCarbonKgCO2ePerKWh:.5,districtHeatCarbonKgCO2ePerKWh:.2,carbonFactorSource:S});
const sample=()=>{const steps=[step('a',0,3600),step('b',3600,5400)];steps[1].coolingDemandKW=0;steps[1].pvGenerationKW=0;return {basis:'base-ledger-excludes-reheat-thermal-and-electric-and-recovery-auxiliary',boundarySource:S,accounting:{format:'tensorarchitect-operational-energy',schemaVersion:1,id:'synthetic',name:S,basis:{source:S},boundary:{floorAreaM2:100,areaSource:S,weatherKey:'weather',weatherSource:S,useProfileKey:'usage',useProfileSource:S,thermalServiceKey:'service',thermalServiceSource:S},period:{start:steps[0].start,end:steps.at(-1).end},systems:{heating:{carrier:'electricity',source:S},cooling:{carrier:'electricity',source:S},photovoltaic:{maximumExportKW:5,source:S}},steps},heater:{efficiency:1,capacityKW:40,source:S},recovery:{recoverableFraction:.5,capacityKW:15,extraElectricKWPerRecoveredKW:.1,source:S},service:steps.map((s,i)=>({id:s.id,start:s.start,end:s.end,deliveredCoolingKW:s.coolingDemandKW,requiredReheatKW:i?5:20,source:S}))};};
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b)),`${a} != ${b}`);
// Independently construct the interval power/energy ledger from physical sums;
// never use either production kernel as the numerical reference.
function reference(x){const out=[{electricDemandKWh:0,gridImportKWh:0,pvSelfUseKWh:0,pvExportKWh:0,pvCurtailedKWh:0,grossPurchasedFinalEnergyKWh:0,operationalKgCO2e:0},{electricDemandKWh:0,gridImportKWh:0,pvSelfUseKWh:0,pvExportKWh:0,pvCurtailedKWh:0,grossPurchasedFinalEnergyKWh:0,operationalKgCO2e:0}];x.accounting.steps.forEach((s,i)=>{const h=(Date.parse(s.end)-Date.parse(s.start))/3600000,c=s.coolingDemandKW/s.coolingPerformanceRatio,heat=s.heatingDemandKW/s.heatingPerformanceRatio,q=x.service[i].requiredReheatKW;let recovered=q;for(const lim of [x.recovery.capacityKW,(s.coolingDemandKW+c)*x.recovery.recoverableFraction])if(lim<recovered)recovered=lim;const background=heat+c+Object.values(s.electricLoadsKW).reduce((a,b)=>a+b,0);[q/x.heater.efficiency,(q-recovered)/x.heater.efficiency+recovered*x.recovery.extraElectricKWPerRecoveredKW].forEach((p,j)=>{const demand=background+p,pv=s.pvGenerationKW,used=Math.min(pv,demand),grid=demand-used,exp=Math.min(pv-used,x.accounting.systems.photovoltaic.maximumExportKW);const row=out[j];row.electricDemandKWh+=demand*h;row.gridImportKWh+=grid*h;row.pvSelfUseKWh+=used*h;row.pvExportKWh+=exp*h;row.pvCurtailedKWh+=(pv-used-exp)*h;row.grossPurchasedFinalEnergyKWh+=grid*h;row.operationalKgCO2e+=grid*h*s.gridCarbonKgCO2ePerKWh;});});return out;}
test('same cooling and reheat service, cooling electricity counted once',()=>{const x=sample(),r=solve(x);assert.equal(r.status,'calculated');assert.equal(r.annualCoverage,false);assert.equal(r.annualBuildingEnergyVerified,false);close(r.baseline.results.totals.coolingElectricityKWh,10);close(r.recovery.results.totals.coolingElectricityKWh,10);close(r.metrics.electricDemandKWh.reduction,13.5);close(r.metrics.gridImportKWh.reduction,13.5);close(r.metrics.operationalKgCO2e.reduction,6.75);assert.throws(()=>compareOperationalEnergy(r.baseline.input,r.recovery.input),/不可通过降低/);assert.equal(r.baseline.input.steps[0].heatingDemandKW,6);assert.equal(x.accounting.steps[0].electricLoadsKW.other,2);});
test('128 independent interval references including PV and carbon',()=>{let maxEnergy=0,maxCarbon=0,maxBalance=0;for(let i=0;i<128;i++){const x=sample();x.heater.efficiency=.5+(i%11)*.05;x.recovery.recoverableFraction=(i%17)/16;x.recovery.capacityKW=i%31;x.recovery.extraElectricKWPerRecoveredKW=i%9*.25;x.accounting.steps[0].coolingDemandKW=x.service[0].deliveredCoolingKW=1+i%37;x.accounting.steps[0].coolingPerformanceRatio=1+i%7;x.service[0].requiredReheatKW=i%39;x.accounting.steps[0].pvGenerationKW=i%61;x.accounting.steps[1].pvGenerationKW=i%19;x.accounting.steps[0].gridCarbonKgCO2ePerKWh=i%12*.1;x.accounting.steps[1].gridCarbonKgCO2ePerKWh=i%5*.2;const r=solve(x),[a,b]=reference(x);for(const k of Object.keys(a)){close(r.metrics[k].baseline,a[k]);close(r.metrics[k].recovery,b[k]);close(r.metrics[k].reduction,a[k]-b[k]);const e=Math.max(Math.abs(r.metrics[k].baseline-a[k]),Math.abs(r.metrics[k].recovery-b[k]));if(k==='operationalKgCO2e')maxCarbon=Math.max(maxCarbon,e);else maxEnergy=Math.max(maxEnergy,e);}for(const v of [r.baseline,r.recovery])for(const n of Object.values(v.results.balances)){close(n,0);maxBalance=Math.max(maxBalance,Math.abs(n));}}console.log(JSON.stringify({cases:128,maxEnergy,maxCarbon,maxBalance}));});
test('PV can mask grid savings; negative electric saving retained',()=>{const x=sample();x.accounting.steps[0].pvGenerationKW=100;let r=solve(x);close(r.metrics.electricDemandKWh.reduction,13.5);close(r.metrics.gridImportKWh.reduction,0);close(r.metrics.operationalKgCO2e.reduction,0);assert.equal(r.baseline.results.carbon.exportCreditKgCO2e,0);x.accounting.steps[0].pvGenerationKW=0;x.recovery.extraElectricKWPerRecoveredKW=2;r=solve(x);assert.ok(r.metrics.electricDemandKWh.reduction<0);assert.ok(r.metrics.operationalKgCO2e.reduction<0);});
test('unserved, gaps and incomplete declared periods never aggregate',()=>{const x=sample();x.service[0].deliveredCoolingKW=29;let r=solve(x);assert.equal(r.status,'unserved');assert.equal(r.metrics,null);x.service[0].deliveredCoolingKW=30;x.heater.capacityKW=19;r=solve(x);assert.equal(r.metrics,null);x.heater.capacityKW=40;x.accounting.steps[1].start=x.service[1].start=time(3601);r=solve(x);assert.equal(r.status,'incomplete-time-coverage');assert.equal(r.metrics,null);x.accounting.steps[1].start=x.service[1].start=time(3600);x.accounting.period.end=time(5401);assert.equal(solve(x).metrics,null);});
test('calendar coverage 8760 and 8784 actual hourly intervals; no annualization',()=>{for(const year of [2026,2028]){const x=sample(),start=Date.UTC(year,0,1),end=Date.UTC(year+1,0,1),n=(end-start)/3600000;const stamp=i=>new Date(start+i*3600000).toISOString();x.accounting.steps=Array.from({length:n},(_,i)=>({...step('h'+i,0,3600),start:stamp(i),end:stamp(i+1)}));x.accounting.period={start:stamp(0),end:stamp(n)};x.service=x.accounting.steps.map(s=>({id:s.id,start:s.start,end:s.end,deliveredCoolingKW:30,requiredReheatKW:20,source:S}));const r=solve(x);assert.equal(r.annualCoverage,true);assert.equal(r.baseline.coverage.suppliedHours,year===2028?8784:8760);close(r.metrics.electricDemandKWh.reduction,13.5*n);assert.equal(r.annualBuildingEnergyVerified,false);}});
test('reject invalid provenance, time and service inputs',()=>{const ms=[x=>x.basis='unspecified',x=>x.boundarySource='',x=>x.service[0].id='wrong',x=>x.service[0].start=time(1),x=>x.service[0].source='',x=>x.service[0].deliveredCoolingKW=31,x=>x.service[0].requiredReheatKW=-1,x=>x.service[0].requiredReheatKW=Infinity,x=>x.service[0].extra=1,x=>delete x.service[0],x=>x.service.pop(),x=>x.accounting.steps[0].coolingPerformanceRatio=0,x=>x.recovery.recoverableFraction=2,x=>{x.accounting.period.start=x.accounting.steps[0].start=x.service[0].start='2026-01-01T00:00:00+00:00';}];for(const m of ms){const x=sample();m(x);assert.throws(()=>solve(x));}});

import {test as fanCarbonTest} from 'node:test';
import fanAssert from 'node:assert/strict';
import {createHash as fanHash} from 'node:crypto';
import {accountTerminalFanGridCarbon,buildTerminalFanCarbonPackage,verifyTerminalFanCarbonPackage} from '../../dist/core/energy/terminal-fan-grid-carbon.js';
const fanSource='public synthetic hourly fan and independent electricity boundary';
function fanCarbonFixture(year=2024){
 const start=Date.UTC(year,0,1),n=(Date.UTC(year+1,0,1)-start)/3600000,stamp=i=>new Date(start+i*3600000).toISOString();
 const duct=(id,parentId,lossK)=>({id,parentId,lossK,minFlowM3S:0,maxFlowM3S:1000,source:fanSource});
 const terminal=(id,ductId,lossK)=>({id,ductId,lossK,minFlowM3S:0,maxFlowM3S:1000,source:fanSource});
 const mode=(id,p)=>({id,curve:[{flowM3S:0,totalPressurePa:p,totalEfficiency:.5},{flowM3S:6,totalPressurePa:0,totalEfficiency:.5}],curveSource:fanSource,driveEfficiency:.8,driveSource:fanSource});
 return {basis:'base-ledger-excludes-target-fan-all-energy-uses',boundarySource:fanSource,selection:'optimized',fanInput:{basis:'single-fan-fixed-tree-hourly-no-passive-off-flow',yearUTC:year,fanId:'fan',densityKgM3:1.2,densitySource:fanSource,rootId:'root',ducts:[duct('trunk','root',5),duct('a','trunk',10),duct('b','trunk',2.5)],terminals:[terminal('ta','a',30),terminal('tb','b',7.5)],off:{electricPowerW:10,source:fanSource},modes:[mode('high',100),mode('low',30)],hours:Array.from({length:n},(_,hourIndex)=>({hourIndex,modeId:'high',requiredFlowsM3S:[[0,0],[.35,.7],[.8,1.6]][hourIndex%3],demandSource:fanSource}))},accounting:{format:'tensorarchitect-operational-energy',schemaVersion:1,id:'synthetic',name:fanSource,basis:{source:fanSource},boundary:{floorAreaM2:100,areaSource:fanSource,weatherKey:'weather',weatherSource:fanSource,useProfileKey:'usage',useProfileSource:fanSource,thermalServiceKey:'service',thermalServiceSource:fanSource},period:{start:stamp(0),end:stamp(n)},systems:{heating:{carrier:'electricity',source:fanSource},cooling:{carrier:'electricity',source:fanSource},photovoltaic:{maximumExportKW:1,source:fanSource}},steps:Array.from({length:n},(_,i)=>({id:'h'+i,start:stamp(i),end:stamp(i+1),source:fanSource,heatingDemandKW:6,coolingDemandKW:12,heatingPerformanceRatio:3,coolingPerformanceRatio:3,performanceSource:fanSource,electricLoadsKW:{fans:0,pumps:1,lighting:2,equipment:3,other:1},pvGenerationKW:i%3===0?20:i%3===1?13.2:0,gridCarbonKgCO2ePerKWh:[.2,.5,.8][i%3],districtHeatCarbonKgCO2ePerKWh:.1,carbonFactorSource:fanSource}))}};
}
const fanNear=(a,b)=>fanAssert.ok(Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(b)),`${a} != ${b}`);
fanCarbonTest('terminal fan actual electricity enters annual purchased energy and carbon once, independent reference',async t=>{
 const x=fanCarbonFixture();const k=85/9,kw=p=>{const q=2*p/(p/6+Math.sqrt((p/6)**2+4*k*p));return k*q**3/400;};
 const reference=[.01,kw(30),kw(100)],n=x.fanInput.hours.length;let grid=0,carbon=0,fan=0;
 for(let i=0;i<n;i++){const p=reference[i%3],s=x.accounting.steps[i],g=Math.max(13+p-s.pvGenerationKW,0);fan+=p;grid+=g;carbon+=g*s.gridCarbonKgCO2ePerKWh;}
 const r=await accountTerminalFanGridCarbon(x),a=r.summary.annualTotals;
 fanAssert.equal(r.summary.accountedHours,8784);fanAssert.equal(r.summary.annualServiceQualified,true);fanAssert.equal(r.summary.annualBuildingEnergyVerified,false);
 fanNear(a.fansElectricityKWh,fan);fanNear(a.electricDemandKWh,13*n+fan);fanNear(a.gridImportKWh,grid);fanNear(a.operationalKgCO2e,carbon);fanNear(r.ledger.results.balances.electricityResidualKWh,0);fanNear(r.ledger.results.balances.photovoltaicResidualKWh,0);
 const scheduled=await accountTerminalFanGridCarbon({...x,selection:'scheduled'});fanNear(scheduled.summary.annualTotals.fansElectricityKWh,kw(100)*n);
 t.diagnostic(JSON.stringify({hours:n,fan,grid,carbon,scheduledFan:scheduled.summary.annualTotals.fansElectricityKWh,scheduledGrid:scheduled.summary.annualTotals.gridImportKWh,scheduledCarbon:scheduled.summary.annualTotals.operationalKgCO2e}));
});
fanCarbonTest('unknown and missing hours are isolated; known unmet energy remains accounted',async t=>{
 const x=fanCarbonFixture(2025);x.fanInput.ducts[0].lossK=8;x.accounting.steps.splice(0,1);
 let r=await accountTerminalFanGridCarbon(x);fanAssert.equal(r.summary.missingBaseHours,1);fanAssert.equal(r.summary.unknownFanHours,2920);fanAssert.equal(r.summary.accountedHours,5839);fanAssert.equal(r.summary.annualTotals,null);fanAssert.equal(r.ledger.coverage.missingHours,2921);fanAssert.equal(r.rows[2].gridImportKWh,null);
 x.selection='scheduled';r=await accountTerminalFanGridCarbon(x);fanAssert.equal(r.summary.accountedHours,8759);fanAssert.equal(r.summary.unknownFanHours,0);fanAssert.equal(r.summary.serviceComplete,false);fanAssert.ok(r.rows[2].fanKWh>0);fanAssert.equal(r.rows[2].accounted,true);
 t.diagnostic(JSON.stringify({knownScheduledHours:r.summary.accountedHours,unmetHours:r.summary.unmetOrUnverifiedFanHours}));
});
fanCarbonTest('exclusive boundary, exact hour, mutation and receiving replay',async t=>{
 const x=fanCarbonFixture();x.accounting.steps[0].electricLoadsKW.fans=.1;await fanAssert.rejects(accountTerminalFanGridCarbon(x),/slot must be zero/);x.accounting.steps[0].electricLoadsKW.fans=0;
 x.accounting.steps[0].end=x.accounting.steps[0].start.replace('00:00:00','00:30:00');await fanAssert.rejects(accountTerminalFanGridCarbon(x),/exact UTC hourly/);x.accounting.steps[0].end=x.accounting.steps[1].start;
 const original=structuredClone(x),pending=buildTerminalFanCarbonPackage(x);x.fanInput.ducts[0].lossK=8;const p=await pending;
 fanAssert.equal((await verifyTerminalFanCarbonPackage({input:original,files:p.files})).status,'verified-exact-replay');
 for(const f of p.manifest.files){const data=p.files.find(v=>v.name===f.name).content;fanAssert.equal(f.bytes,Buffer.byteLength(data));fanAssert.equal(f.sha256,fanHash('sha256').update(data).digest('hex'));}
 await fanAssert.rejects(verifyTerminalFanCarbonPackage({input:x,files:p.files}),/differs/);
 const edited=structuredClone(p.files);edited[0].content+='edited';await fanAssert.rejects(verifyTerminalFanCarbonPackage({input:original,files:edited}),/differs/);
 await fanAssert.rejects(verifyTerminalFanCarbonPackage({input:original,files:[...p.files,p.files[0]]}),/重复/);
 await fanAssert.rejects(verifyTerminalFanCarbonPackage({input:original,files:p.files.slice(1)}),/differs/);
 const q=await buildTerminalFanCarbonPackage(x);fanAssert.equal((await verifyTerminalFanCarbonPackage({input:x,files:q.files})).fileCount,3);fanAssert.equal(JSON.parse(q.files[1].content).annualTotals,null);
 t.diagnostic(JSON.stringify({files:p.files.length,bytes:p.files.reduce((sum,f)=>sum+Buffer.byteLength(f.content),0),inputSHA256:p.manifest.inputSHA256,revisedSHA256:q.manifest.inputSHA256}));
});

import {accountTerminalFanFleetGridCarbon,buildTerminalFanFleetCarbonPackage,verifyTerminalFanFleetCarbonPackage} from '../../dist/core/energy/terminal-fan-grid-carbon.js';
function fleetFixture(year=2024){
 const x=fanCarbonFixture(year),b=structuredClone(x.fanInput);b.fanId='fan-b';b.off.electricPowerW=20;
 return {basis:'base-ledger-excludes-all-target-fans-all-energy-uses',boundarySource:fanSource,accounting:x.accounting,fans:[{equipmentId:'level-1-fan',bindingSource:fanSource,selection:'optimized',fanInput:x.fanInput},{equipmentId:'level-2-fan',bindingSource:fanSource,selection:'scheduled',fanInput:b}]};
}
fanCarbonTest('independent two-level fan duties share a single PV and grid allocation',async t=>{
 const x=fleetFixture(),k=85/9,kw=p=>{const q=2*p/(p/6+Math.sqrt((p/6)**2+4*k*p));return k*q**3/400;};
 let fan=0,grid=0,carbon=0;
 for(let i=0;i<x.accounting.steps.length;i++){const s=x.accounting.steps[i],p=[.01,kw(30),kw(100)][i%3]+kw(100),g=Math.max(13+p-s.pvGenerationKW,0);fan+=p;grid+=g;carbon+=g*s.gridCarbonKgCO2ePerKWh;}
 const r=await accountTerminalFanFleetGridCarbon(x),a=r.summary.annualTotals;
 fanAssert.equal(r.summary.accountedHours,8784);fanAssert.equal(r.summary.annualServiceQualified,true);fanAssert.equal(r.summary.annualBuildingEnergyVerified,false);
 fanNear(a.fansElectricityKWh,fan);fanNear(a.gridImportKWh,grid);fanNear(a.operationalKgCO2e,carbon);fanNear(r.ledger.results.balances.electricityResidualKWh,0);fanNear(r.ledger.results.balances.photovoltaicResidualKWh,0);
 fanNear(r.summary.members[0].knownKWh+r.summary.members[1].knownKWh,fan);
 const p=await buildTerminalFanFleetCarbonPackage(x);fanAssert.equal((await verifyTerminalFanFleetCarbonPackage({input:x,files:p.files})).fileCount,4);
 for(const f of p.manifest.files){const data=p.files.find(v=>v.name===f.name).content;fanAssert.equal(f.bytes,Buffer.byteLength(data));fanAssert.equal(f.sha256,fanHash('sha256').update(data).digest('hex'));}
 t.diagnostic(JSON.stringify({fan,grid,carbon,files:p.files.length,bytes:p.files.reduce((s,f)=>s+Buffer.byteLength(f.content),0)}));
});
fanCarbonTest('fleet revision preserves unaffected member duty, excludes unknown building intervals and rejects stale packages',async t=>{
 const x=fleetFixture(2025),original=structuredClone(x),pending=buildTerminalFanFleetCarbonPackage(x);
 x.fans[0].fanInput.ducts[0].lossK=8;x.accounting.steps.splice(0,1);
 const p=await pending,r=await accountTerminalFanFleetGridCarbon(x);
 fanAssert.equal(r.summary.accountedHours,5839);fanAssert.equal(r.summary.unknownFanHours,2920);fanAssert.equal(r.summary.missingBaseHours,1);fanAssert.equal(r.summary.annualTotals,null);
 fanAssert.equal(r.summary.members[1].knownHours,8760);fanAssert.equal(r.rows[2].fanKWh,null);fanAssert.ok(r.rows[2].knownFanKWh>0);fanAssert.deepEqual(r.rows[2].unknownEquipmentIds,['level-1-fan']);
 fanAssert.equal((await verifyTerminalFanFleetCarbonPackage({input:original,files:p.files})).fileCount,4);
 await fanAssert.rejects(verifyTerminalFanFleetCarbonPackage({input:x,files:p.files}),/differs/);
 const edited=structuredClone(p.files);edited[0].content+='edited';await fanAssert.rejects(verifyTerminalFanFleetCarbonPackage({input:original,files:edited}),/differs/);
 x.fans[0].selection='scheduled';const q=await accountTerminalFanFleetGridCarbon(x);fanAssert.equal(q.summary.accountedHours,8759);fanAssert.equal(q.summary.serviceComplete,false);fanAssert.ok(q.rows[2].accounted);
 const dup=structuredClone(x);dup.fans[1].equipmentId=dup.fans[0].equipmentId;await fanAssert.rejects(accountTerminalFanFleetGridCarbon(dup),/duplicate equipment ID/);
 dup.fans[1].equipmentId='another';dup.fans[1].fanInput.fanId=dup.fans[0].fanInput.fanId;await fanAssert.rejects(accountTerminalFanFleetGridCarbon(dup),/duplicate fan ID/);
 x.accounting.steps[0].electricLoadsKW.fans=.1;await fanAssert.rejects(accountTerminalFanFleetGridCarbon(x),/slot must be zero/);
 t.diagnostic(JSON.stringify({accounted:r.summary.accountedHours,unaffectedMemberHours:r.summary.members[1].knownHours,scheduledAccounted:q.summary.accountedHours}));
});

fanCarbonTest('fleet entirely unknown subtotal is not a known zero; explicit off zero is retained',async()=>{
 const x=fleetFixture(2025);x.fans[0].fanInput.off.electricPowerW=0;
 x.fans[0].fanInput.hours[2].requiredFlowsM3S=[1000,1000];
 x.fans[1].selection='optimized';
 for(const h of x.fans[1].fanInput.hours)h.requiredFlowsM3S=[1000,1000];
 const r=await accountTerminalFanFleetGridCarbon(x);
 fanAssert.equal(r.summary.unknownFanHours,8760);fanAssert.equal(r.summary.accountedHours,0);
 fanAssert.equal(r.summary.annualTotals,null);
 fanAssert.equal(r.rows[0].knownFanKWh,0);
 fanAssert.ok(r.rows[1].knownFanKWh>0);
 fanAssert.equal(r.rows[2].knownFanKWh,null);
 fanAssert.deepEqual(r.rows[2].unknownEquipmentIds,['level-1-fan','level-2-fan']);
 fanAssert.equal(r.summary.members[1].knownHours,0);
 fanAssert.equal(r.summary.members[1].knownKWh,null);
 fanAssert.ok(r.rows.every(v=>v.fanKWh===null&&v.gridImportKWh===null&&!v.accounted));
 const p=await buildTerminalFanFleetCarbonPackage(x);
 fanAssert.equal((await verifyTerminalFanFleetCarbonPackage({input:x,files:p.files})).fileCount,4);
});

fanCarbonTest('fan ledger provenance revisions reject mixed single and fleet hourly delivery files',async t=>{
 const cases=[
  {x:fanCarbonFixture(2025),build:buildTerminalFanCarbonPackage,verify:verifyTerminalFanCarbonPackage,solve:accountTerminalFanGridCarbon,fleet:false},
  {x:fleetFixture(2025),build:buildTerminalFanFleetCarbonPackage,verify:verifyTerminalFanFleetCarbonPackage,solve:accountTerminalFanFleetGridCarbon,fleet:true}
 ];
 for(const {x,build,verify,solve,fleet} of cases){
  const a=await build(x),y=structuredClone(x);y.accounting.steps[0].carbonFactorSource+='; revised evidence';
  const b=await build(y),sa=JSON.parse(a.files.find(f=>f.name==='summary.json').content),sb=JSON.parse(b.files.find(f=>f.name==='summary.json').content);
  fanAssert.notEqual(a.manifest.inputSHA256,b.manifest.inputSHA256);fanAssert.deepEqual(sa.annualTotals,sb.annualTotals);
  const k=85/9,kw=p=>{const q=2*p/(p/6+Math.sqrt((p/6)**2+4*k*p));return k*q**3/400;};
  let fan=0,grid=0,carbon=0;for(let i=0;i<x.accounting.steps.length;i++){const s=x.accounting.steps[i],p=[.01,kw(30),kw(100)][i%3]+(fleet?kw(100):0),g=Math.max(13+p-s.pvGenerationKW,0);fan+=p;grid+=g;carbon+=g*s.gridCarbonKgCO2ePerKWh;}
  fanNear(sa.annualTotals.fansElectricityKWh,fan);fanNear(sa.annualTotals.gridImportKWh,grid);fanNear(sa.annualTotals.operationalKgCO2e,carbon);
  const result=await solve(y);fanNear(result.ledger.results.balances.electricityResidualKWh,0);fanNear(result.ledger.results.balances.photovoltaicResidualKWh,0);
  const checks=[];
  for(const f of a.files.filter(f=>f.name.endsWith('.csv'))){
   const revised=b.files.find(v=>v.name===f.name),mixed=b.files.map(v=>v.name===f.name?f:v);let rejected=false;
   try{await verify({input:y,files:mixed});}catch(e){if(!/differs from exact replay/.test(e.message))throw e;rejected=true;}
   const lines=revised.content.trim().split('\r\n');checks.push({name:f.name,rejected,identical:f.content===revised.content,rows:lines.length-1});
  }
  t.diagnostic(JSON.stringify({fleet,hours:sa.accountedHours,fanKWh:sa.annualTotals.fansElectricityKWh,gridKWh:sa.annualTotals.gridImportKWh,carbonKgCO2e:sa.annualTotals.operationalKgCO2e,balances:result.ledger.results.balances,checks}));
  for(const c of checks){fanAssert.equal(c.rejected,true,'mixed revision '+c.name+' must be rejected');const lines=b.files.find(f=>f.name===c.name).content.trim().split('\r\n');fanAssert.equal(c.rows,c.name==='hourly-fan-duty.csv'?17520:8760);fanAssert.ok(lines[0].endsWith('"inputSHA256"'));fanAssert.ok(lines.slice(1).every(l=>l.endsWith('"'+b.manifest.inputSHA256+'"')));}
  fanAssert.equal((await verify({input:y,files:b.files})).fileCount,b.files.length);
 }
});
