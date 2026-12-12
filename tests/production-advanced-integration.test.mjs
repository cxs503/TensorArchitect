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

import {createBimDemoProject} from '../dist/core/bim-model.js';
import {normalizeBuildingProject,buildingProjectKey} from '../dist/core/building-project.js';
import {hashJSON} from '../dist/core/production-data.js';
import {productionInputUnit,productionOutputUnit} from '../dist/core/production-tools.js';
import {createHash} from 'node:crypto';
const PLATE='structure.plate.rectangular',BIM_PLATE='structure.plate.bim';
async function plateWorkspace(){
 const project=createBimDemoProject({id:'SYNTHETIC-PRODUCTION-PLATE'});
 const objectId='BIM-L01-foundation-1';
 project.bim.elements.find(e=>e.id===objectId).geometry={kind:'box',x:2,y:3,z:-.4,width:4,depth:3,height:.15,rotation:30};
 const w=createDesignProduction({project:normalizeBuildingProject(project)}),a=createProductionTask(BIM_PLATE,{taskId:'bim-plate',project:w.project,example:true}),b=createProductionTask(PLATE,{taskId:'plate-check',example:true});
 const m=b.input.model;
 Object.assign(a.input,{objectId,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(w.project)),geometrySource:'Synthetic rectangular solid, no actual engineering approval',material:{EPa:m.EPa,nu:m.nu,shearCorrection:m.shearCorrection,source:m.sources.material,shearCorrectionSource:m.sources.shearCorrection},mesh:{subdivisionsX:m.subdivisionsX,subdivisionsY:m.subdivisionsY},loading:{pressurePa:m.pressurePa,source:m.sources.pressure},foundation:{modulusNPerM3:m.foundationModulusNPerM3,source:m.sources.foundation},edgeRestraints:structuredClone(m.edgeRestraints)});
 a.objectIds=[objectId];b.bindings=[{targetPath:['model'],source:{kind:'task',id:a.id,path:['results','model'],unit:'rectangular-mindlin-plate-model'},targetUnit:'rectangular-mindlin-plate-model'}];w.tasks=[b,a];return w;
}
test('plate task uses reviewed current BIM, typed model dependency, exact node/element results and report-only detailed tables',async()=>{
 const w=await plateWorkspace(),r=await runDesignProduction(w),[b,a]=r.tasks;
 assert.equal(a.status,'calculated',JSON.stringify(a.error));assert.equal(b.status,'calculated',JSON.stringify(b.error));
 assert.equal(a.result.results.association.objectId,w.tasks[1].objectIds[0]);assert.equal(a.result.results.association.projectSHA256,w.tasks[1].input.expectedProjectSHA256);
 assert.equal(b.upstream[0].resultSHA256,a.resultSHA256);assert.deepEqual(b.result.results.analysis,a.result.results.analysis);
 assert.equal(a.result.results.analysis.execution.appliedForceN,12000);assert.equal(a.result.results.analysis.nodes.length,25);assert.equal(a.result.diagrams[0].lines.length,40);
 assert.equal(a.result.tables.find(t=>t.id==='plate-world-nodes').rows.length,25);
 assert.equal(a.result.readyForConstruction,false);assert.equal(r.readyForConstruction,false);
 assert.equal(productionInputUnit(PLATE,['model']),'rectangular-mindlin-plate-model');assert.equal(productionOutputUnit(BIM_PLATE,['results','analysis','elements','0','bendingMomentPerWidthNmPerM','0']),'N·m/m');
});
test('plate task blocks absent project association, stale full SHA, unknown load and downstream; explicit rebind recomputes',async()=>{
 const w=await plateWorkspace(),first=await runDesignProduction(w);
 w.tasks[1].objectIds=[];let r=await runDesignProduction(w);assert.equal(r.tasks[1].status,'blocked');assert.equal(r.tasks[0].status,'blocked');
 w.tasks[1].objectIds=['BIM-L01-foundation-1'];w.project.bim.elements.find(e=>e.id===w.tasks[1].objectIds[0]).geometry.width=5;
 r=await runDesignProduction(w);assert.equal(r.tasks[1].status,'stale');assert.equal(r.tasks[0].status,'blocked');
 w.tasks[1].projectKey=buildingProjectKey(w.project);
 r=await runDesignProduction(w);assert.equal(r.tasks[1].status,'blocked');assert.match(r.tasks[1].error.message,/SHA-256/);
 w.tasks[1].input.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(w.project));r=await runDesignProduction(w);assert.equal(r.tasks[1].status,'calculated',JSON.stringify(r.tasks[1].error));assert.notEqual(r.tasks[1].resultSHA256,first.tasks[1].resultSHA256);assert.notEqual(r.tasks[0].resultSHA256,first.tasks[0].resultSHA256);
 w.tasks[1].input.loading.pressurePa=null;r=await runDesignProduction(w);assert.equal(r.tasks[1].status,'blocked');assert.equal(r.tasks[0].status,'blocked');
});
test('plate calculation book, actual editable mesh drawing and complete CSVs are included in current hashed delivery',async()=>{
 const w=await plateWorkspace(),d=await createProductionDelivery(w,{createdAt:'2026-12-10T00:00:00Z'}),f=new Map(d.files.map(x=>[x.name,x.content])),manifest=JSON.parse(f.get('manifest.json')),drawingIndex=JSON.parse(f.get('drawing-index.json'));
 assert.equal(manifest.summary.calculatedCount,2);assert.equal(manifest.readyForConstruction,false);
 for(const id of ['bim-plate','plate-check']){
  const stem='tasks/'+id,index=JSON.parse(f.get(stem+'/tables-index.json'));assert.equal(index.find(t=>t.id==='plate-elements').rowCount,16);assert.equal(index.find(t=>t.id==='plate-nodes').rowCount,25);assert.ok(f.get(stem+'/calculation-book.html').includes('plate'));assert.ok(f.get(stem+'/tables/plate-elements.csv').trim().split('\r\n').length===17);
  const mesh=drawingIndex.find(s=>s.taskId===id&&s.sourceReferences.some(x=>x.diagramId==='plate-analysis-mesh'));assert.ok(mesh);assert.equal(mesh.sourceReferences.find(x=>x.diagramId==='plate-analysis-mesh').sourceLineCount,40);assert.ok(f.get(mesh.dxf).includes('LINE'));
 }
 assert.ok(f.has('tasks/bim-plate/tables/plate-world-nodes.csv'));
 for(const m of manifest.files)assert.equal(createHash('sha256').update(f.get(m.name)).digest('hex'),m.sha256);
});

import {executeAgentTool,getAgentTool} from '../dist/core/agent-tool-catalog.js';
const MESH_PLATE='structure.plate.mesh';
test('explicit open-hole mesh uses the same Agent and production task, actual mesh CAD, full load data and hash-bound delivery',async()=>{
 const w=createDesignProduction(),a=createProductionTask(MESH_PLATE,{taskId:'open-plate',example:true}),b=createProductionTask(MESH_PLATE,{taskId:'repeat-plate',example:true});w.tasks=[b,a];b.bindings=[{targetPath:['model'],source:{kind:'task',id:a.id,path:['results','model'],unit:'mesh-mindlin-plate-model'},targetUnit:'mesh-mindlin-plate-model'}];
 const r=await runDesignProduction(w);assert.equal(r.tasks[1].status,'calculated',JSON.stringify(r.tasks[1].error));assert.equal(r.tasks[0].status,'calculated',JSON.stringify(r.tasks[0].error));assert.deepEqual(r.tasks[0].result.results.analysis,r.tasks[1].result.results.analysis);assert.equal(r.tasks[0].upstream[0].resultSHA256,r.tasks[1].resultSHA256);assert.ok(Math.abs(r.tasks[1].result.results.analysis.parameters.areaM2-8)<1e-10);assert.ok(Math.abs(r.tasks[1].result.results.analysis.execution.appliedForceN-8000)<1e-8);assert.equal(r.tasks[1].result.diagrams[0].lines.length,24);assert.equal(productionInputUnit(MESH_PLATE,['model']),'mesh-mindlin-plate-model');assert.ok(getAgentTool(MESH_PLATE));assert.deepEqual((await executeAgentTool(MESH_PLATE,a.input)).results.analysis,r.tasks[1].result.results.analysis);
 const d=await createProductionDelivery(w,{createdAt:'2026-12-10T00:00:00Z'}),files=new Map(d.files.map(f=>[f.name,f.content])),index=JSON.parse(files.get('tasks/open-plate/tables-index.json'));assert.equal(index.find(t=>t.id==='plate-element-loads').rowCount,8);assert.ok(files.get('tasks/open-plate/tables/plate-element-loads.csv').includes('Synthetic'));assert.ok(d.sheets.some(s=>s.taskId==='open-plate'&&s.sourceReferences.some(r=>r.diagramId==='plate-analysis-mesh'&&r.sourceLineCount===24)));for(const f of d.manifest.files)assert.equal(createHash('sha256').update(files.get(f.name)).digest('hex'),f.sha256);assert.equal(d.report.readyForConstruction,false);
 a.input.model.elements[0].pressurePa=null;const rejected=await runDesignProduction(w);assert.equal(rejected.tasks[1].status,'blocked');assert.equal(rejected.tasks[0].status,'blocked');
});

// Register nested professional and project regressions in the normal test gate.
import './plumbing/gravity-drainage.test.mjs';
import './project-tasks/gravity-drainage-production.test.mjs';
import './project-tasks/coupled-production.test.mjs';
import './project-tasks/drainage-workflow.test.mjs';

import './project-tasks/fan-tree-production.test.mjs';
import './plumbing/rainwater-orifice-storage.test.mjs';

import './plumbing/rainwater-detention.test.mjs';

import './project-tasks/tank-pump-production.test.mjs';

import './project-tasks/parallel-pump-production.test.mjs';
import './project-tasks/ceiling-opening-production.test.mjs';

import './project-tasks/finish-variation-production.test.mjs';

import './project-tasks/finish-budget-production.test.mjs';

import './project-tasks/footing-rc-production.test.mjs';

import './project-tasks/radial-load-production.test.mjs';
