import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction,createProductionDelivery} from '../dist/core/design-production.js';
import {convertProductionBinding} from '../dist/core/production-unit-conversion.js';
import {createProductionSheets} from '../dist/core/production-drawings.js';
import {productionCalculationBook} from '../dist/core/production-tools.js';

test('pump power is explicitly converted W to kW before the dynamic thermal energy account',async()=>{
 const w=createDesignProduction(),pump=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true}),energy=createProductionTask('energy.building-thermal.account',{taskId:'energy',example:true});
 energy.bindings=[{targetPath:['accounting','steps','0','electricLoadsKW','pumps'],source:{kind:'task',id:'pump',path:['results','results','electricalInputPowerW'],unit:'W'},targetUnit:'kW',conversion:'W-to-kW'}];w.tasks=[energy,pump];
 const r=await runDesignProduction(w),a=r.tasks.find(t=>t.id==='pump'),b=r.tasks.find(t=>t.id==='energy');
 assert.equal(a.status,'calculated');assert.equal(b.status,'calculated',JSON.stringify(b.error));assert.equal(b.input.accounting.steps[0].electricLoadsKW.pumps,a.result.results.results.electricalInputPowerW/1000);
 assert.deepEqual(b.upstream[0].conversion,{id:'W-to-kW',fromUnit:'W',toUnit:'kW',factor:.001});assert.equal(b.upstream[0].resultSHA256,a.resultSHA256);assert.equal(b.upstream[0].unitCompatibility,'tool-result-path-verified-explicit-conversion');
 delete energy.bindings[0].conversion;assert.throws(()=>normalizeDesignProduction(w),/单位/);
});
test('explicit conversion does not let a caller relabel the actual source dimension or inject a free factor',async()=>{
 assert.throws(()=>convertProductionBinding(12,'m','kW','W-to-kW'),/单位/);assert.throws(()=>convertProductionBinding('12','W','kW','W-to-kW'),/数值/);
 const w=createDesignProduction(),a=createProductionTask('plumbing.pump-input-power',{taskId:'a',example:true}),b=createProductionTask('energy.building-thermal.account',{taskId:'b',example:true});
 b.bindings=[{targetPath:['accounting','steps','0','electricLoadsKW','pumps'],source:{kind:'task',id:'a',path:['results','results','electricalInputPowerW'],unit:'kW'},targetUnit:'kW'}];w.tasks=[a,b];const r=await runDesignProduction(w);assert.equal(r.tasks[1].status,'blocked');assert.match(r.tasks[1].error.message,/实际单位/);
 b.bindings[0].conversion={factor:.001};assert.throws(()=>normalizeDesignProduction(w),/单位/);
});
test('a report-only time series preserves every CSV row and declares its drawing policy in the package',async()=>{
 const w=createDesignProduction(),t=createProductionTask('hvac.building-thermal.simulate',{taskId:'thermal',example:true});w.tasks=[t];const d=await createProductionDelivery(w,{createdAt:'2026-12-08T00:00:00Z'});
 const index=JSON.parse(d.files.find(f=>f.name==='tasks/thermal/tables-index.json').content),series=index.find(x=>x.id==='thermal-period-series'),f=d.files.find(f=>f.name==='tasks/thermal/'+series.file);
 assert.equal(series.rowCount,3);assert.equal(series.drawingPolicy,'report-only');assert.ok(series.drawingReason);assert.equal(f.content.trim().split('\r\n').length,4);
 assert.ok(!d.sheets.some(s=>s.sourceReferences.some(r=>r.tableId==='thermal-period-series')));assert.ok(d.sheets.some(s=>s.sourceReferences.some(r=>r.tableId==='thermal-balance-summary')));
 const modified=structuredClone(d.report.tasks[0].result);delete modified.tables.find(t=>t.id==='thermal-period-series').drawingReason;
 assert.throws(()=>createProductionSheets(modified,{projectName:'Synthetic',discipline:'hvac',taskId:'thermal',revision:1,inputSHA256:'a'.repeat(64)}),/说明/);
});
test('large calculation books link complete same-task data instead of copying huge raw JSON a second time',()=>{
 const input={text:'X'.repeat(1100000)},result={results:{computed:true},tables:[],issues:[],limitations:[]};
 const html=productionCalculationBook('hvac.building-thermal.simulate',input,result,{taskId:'large',inputSHA256:'a'.repeat(64),resultSHA256:'b'.repeat(64),createdAt:'2026-12-08T00:00:00Z',dataFiles:{input:'resolved-input.json',execution:'execution.json',tables:'tables-index.json'}});
 assert.ok(html.length<10000);for(const f of ['resolved-input.json','execution.json','tables-index.json'])assert.ok(html.includes('href="'+f+'"'));assert.ok(html.includes('b'.repeat(64)));assert.ok(html.includes('没有截断或抽样'));
});
test('a non-converged hydraulic result retains residuals but cannot feed downstream energy',async()=>{
 const w=createDesignProduction(),a=createProductionTask('plumbing.hydraulic-network',{taskId:'network',example:true}),b=createProductionTask('energy.building-thermal.account',{taskId:'energy',example:true});a.input.solver.maximumIterations=1;b.dependsOn=['network'];w.tasks=[a,b];
 const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'requires-correction');assert.ok(r.tasks[0].resultSHA256);assert.equal(r.tasks[0].result.results.converged,false);assert.ok(r.tasks[0].result.results.iterationHistory.length);assert.equal(r.tasks[1].status,'blocked');
});
