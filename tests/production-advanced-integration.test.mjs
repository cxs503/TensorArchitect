import {receiveStageDelivery} from '../dist/core/project-delivery/stage-receipt.js';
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

import {assembleStraightRebarCandidate} from '../dist/core/project-delivery/reinforcement-candidate.js';
import {importBIMIFC} from '../dist/core/bim-exchange.js';
import {listBimObjects} from '../dist/core/bim-model.js';
const REBAR_TOOL='structure.rc.detailing.straight';
function rebarCandidateWorkspace(){
 const project=createBimDemoProject({id:'SYNTHETIC-COORDINATED-REBAR'}),w=createDesignProduction({project}),t=createProductionTask(REBAR_TOOL,{taskId:'reference-bars',project:w.project,example:true});
 t.objectIds=[t.input.hostId];w.tasks=[t];return w;
}
test('current explicit straight bars enter an unadopted full-model IFC candidate with exact source/result provenance',async()=>{
 const w=rebarCandidateWorkspace(),before=structuredClone(w),model=normalizeBuildingProject(w.project),normalized=normalizeDesignProduction(w),baseline={format:'tensorarchitect-project-production-baseline',schemaVersion:1,scope:'project-stage-delivery',project:{id:'SYNTHETIC-PLATFORM',name:'Synthetic candidate index fixture',revision:1,sha256:await hashJSON({synthetic:true})},model:{documentId:'SYNTHETIC-DOCUMENT',revision:1,sha256:createHash('sha256').update(JSON.stringify(model)).digest('hex'),modelId:model.id,modelRevision:model.revision,projectKey:buildingProjectKey(model),included:true},production:{revision:1,sha256:await hashJSON({synthetic:true,normalized}),workspaceSHA256:await hashJSON(normalized)},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 const d=await createProductionDelivery(w,{createdAt:'2026-12-13T00:00:00+08:00',projectBaseline:baseline}),files=new Map(d.files.map(f=>[f.name,f.content])),stem='bim-and-coordination/reinforcement-candidate/',receipt=JSON.parse(files.get(stem+'source-receipt.json'));
 const stageReceipt=await receiveStageDelivery(d.bytes,{expectedSHA256:d.zipSHA256});
 assert.ok(stageReceipt.models.some(f=>f.role==='unadopted-reinforcement-coordination-candidate'&&f.sourceReceipt));

 assert.equal(d.deliveryIndex.models.find(f=>f.name===stem+'model.ifc').role,'unadopted-reinforcement-coordination-candidate');assert.equal(d.deliveryIndex.models.find(f=>f.name===stem+'model.ifc').sourceReceipt,stem+'source-receipt.json');assert.match(files.get('delivery-index.html'),/直筋整模协调候选，未采纳或回写原 BIM/);assert.equal(d.deliveryIndex.models.find(f=>f.name==='bim-and-coordination/model-and-coordination/model.ifc').role,'source-model-coordination');
 assert.deepEqual(w,before);assert.equal(d.report.tasks[0].status,'calculated');assert.equal(receipt.status,'reference-candidate-generated');assert.equal(receipt.modelAdopted,false);assert.equal(receipt.engineeringApproved,false);assert.equal(receipt.sourceProjectSHA256,await hashJSON(normalizeBuildingProject(w.project)));assert.equal(receipt.accepted[0].resultSHA256,d.report.tasks[0].resultSHA256);assert.equal(receipt.accepted[0].barIds.length,4);
 const base=importBIMIFC(files.get('bim-and-coordination/model-and-coordination/model.ifc')),candidate=importBIMIFC(files.get(stem+'model.ifc'));
 assert.equal(base.validation.status,'passed');assert.equal(candidate.validation.status,'passed');assert.equal(receipt.nativeIFCReadback.status,'passed');assert.equal(await hashJSON(candidate.project),receipt.candidateProjectSHA256);assert.equal(candidate.project.revision,w.project.revision+1);assert.deepEqual(base.project,normalizeBuildingProject(w.project));
 const bars=listBimObjects(candidate.project).filter(x=>x.category==='rebar');assert.equal(bars.length,4);assert.deepEqual(bars.map(x=>x.id).sort(),receipt.accepted[0].barIds.slice().sort());assert.equal((files.get(stem+'model.ifc').match(/=IFCREINFORCINGBAR\(/g)??[]).length,4);assert.equal((files.get('bim-and-coordination/model-and-coordination/model.ifc').match(/=IFCREINFORCINGBAR\(/g)??[]).length,0);
 assert.equal(listBimObjects(candidate.project).length,listBimObjects(w.project).length+4);for(const b of bars)assert.ok(Math.abs(b.quantities.netVolume-Math.PI*.01**2*21.37)<1e-10);
 const r=d.report.tasks[0].result.results;assert.ok(Math.abs(r.totalMassKg-4*Math.PI*.01**2*21.37*7850)<1e-9);assert.ok(files.get(stem+'quantities.csv').includes(bars[0].id));assert.ok(files.get('tasks/reference-bars/tables/straight-bars.csv').includes(bars[0].id));assert.ok(d.sheets.some(s=>s.taskId==='reference-bars'&&s.sourceReferences.some(x=>x.diagramId==='reinforcement-section')));
 for(const f of d.manifest.files)assert.equal(createHash('sha256').update(files.get(f.name)).digest('hex'),f.sha256);
});
test('no implicit host selection, stale model, failed task or duplicate host alternatives enter the coordination candidate',async()=>{
 const w=rebarCandidateWorkspace();let r=await runDesignProduction(w),c=await assembleStraightRebarCandidate(w,r);assert.equal(c.receipt.accepted.length,1);
 const old=structuredClone(w);old.tasks[0].objectIds=[];r=await runDesignProduction(old);c=await assembleStraightRebarCandidate(old,r);assert.equal(c.project,null);assert.equal(c.receipt.excluded[0].reason,'explicit-current-host-binding-required');
 const stale=structuredClone(w);stale.project.revision++;r=await runDesignProduction(stale);c=await assembleStraightRebarCandidate(stale,r);assert.equal(c.project,null);assert.equal(c.receipt.excluded[0].status,'stale');
 const failed=structuredClone(w);failed.tasks[0].input.calculation.momentDesignKNm=10000;r=await runDesignProduction(failed);c=await assembleStraightRebarCandidate(failed,r);assert.equal(c.project,null);assert.equal(c.receipt.excluded[0].status,'requires-correction');
 const alt=structuredClone(w.tasks[0]);alt.id='alternative';alt.input.layout.idPrefix='OTHER-BAR';w.tasks.push(alt);r=await runDesignProduction(w);c=await assembleStraightRebarCandidate(w,r);assert.equal(c.project,null);assert.equal(c.receipt.excluded.filter(x=>x.reason==='ambiguous-host-alternatives').length,2);
});
test('tampered additive result or wrong source cannot become a full-model reinforcement candidate',async()=>{
 const w=rebarCandidateWorkspace(),r=await runDesignProduction(w);r.tasks[0].result.results.generatedProject.name='tampered model';r.tasks[0].resultSHA256=await hashJSON({inputSHA256:r.tasks[0].inputSHA256,result:r.tasks[0].result});
 const c=await assembleStraightRebarCandidate(w,r);assert.equal(c.project,null);assert.equal(c.receipt.excluded[0].reason,'generated-model-not-exact-additive-replay');
 const original=await runDesignProduction(w);original.tasks[0].resultSHA256='0'.repeat(64);assert.equal((await assembleStraightRebarCandidate(w,original)).receipt.excluded[0].reason,'source-or-result-digest-mismatch');
 const changed=structuredClone(w);changed.name='new workspace';await assert.rejects(()=>assembleStraightRebarCandidate(changed,original),/来源已变化/);
});

test('distinct hosts compose once while colliding bar IDs reject all affected alternatives',async()=>{
 const w=rebarCandidateWorkspace(),t=structuredClone(w.tasks[0]),host=w.project.bim.elements.find(e=>e.category==='beam'&&e.id!==t.input.hostId);
 t.id='second-host';t.input.hostId=host.id;t.input.calculation.objectId=host.id;t.input.layout.idPrefix='SECOND-HOST-BAR';t.objectIds=[host.id];w.tasks.push(t);
 let r=await runDesignProduction(w),c=await assembleStraightRebarCandidate(w,r);assert.equal(c.receipt.accepted.length,2);assert.equal(c.project.revision,w.project.revision+1);assert.equal(c.project.bim.elements.filter(x=>x.category==='rebar').length,8);
 t.input.layout.idPrefix=w.tasks[0].input.layout.idPrefix;r=await runDesignProduction(w);c=await assembleStraightRebarCandidate(w,r);assert.equal(c.project,null);assert.equal(c.receipt.excluded.filter(x=>x.reason==='duplicate-generated-bar-id').length,2);
});

import {screenStraightRebarCandidate} from '../dist/core/project-delivery/reinforcement-candidate.js';
test('straight rebar envelope review covers cross-host and cross-level axes without adopting a model',async()=>{
 const w=rebarCandidateWorkspace(),r=await runDesignProduction(w),c=await assembleStraightRebarCandidate(w,r),p=structuredClone(c.project),seed=p.bim.elements.find(e=>e.category==='rebar');
 assert.equal(c.receipt.envelopeReview.selectedCount,4);assert.equal(c.receipt.envelopeReview.checkedPairs,6);assert.equal(c.receipt.envelopeReview.scopeClear,true);
 const l=p.levels.find(x=>x.id===seed.levelId),other=p.levels.find(x=>x.id!==l.id&&x.buildingId===l.buildingId);assert.ok(other);
 const bar=(id,levelId,start,end,hostId)=>{const b=structuredClone(seed);b.id=b.name=id;b.levelId=levelId;b.geometry.start=start;b.geometry.end=end;b.properties.find(x=>x.set==='TA_Reinforcement'&&x.name==='HostId').value=hostId;return b;};
 const hostA=seed.properties.find(x=>x.set==='TA_Reinforcement'&&x.name==='HostId').value,hostB=p.bim.elements.find(e=>e.category==='beam'&&e.id!==hostA).id;
 const A=bar('REVIEW-A',l.id,[0,0,0],[2,0,0],hostA),B=bar('REVIEW-B',other.id,[1,-1,l.elevation-other.elevation],[1,1,l.elevation-other.elevation],hostB),C=bar('REVIEW-C',l.id,[0,1,0],[2,1,0],hostA);
 p.bim.elements=p.bim.elements.filter(e=>e.category!=='rebar').concat(A,B,C);const before=structuredClone(p),screen=screenStraightRebarCandidate(p,[A.id]);
 assert.deepEqual(p,before);assert.equal(screen.pairCount,2);assert.equal(screen.checkedPairs,2);assert.equal(screen.issueCount,1);assert.equal(screen.scopeClear,false);assert.deepEqual(screen.issues[0].hostIds,[hostA,hostB]);assert.ok(screen.issues[0].axisDistanceM<1e-10);assert.ok(Math.abs(screen.issues[0].envelopeGapM+seed.geometry.diameter)<1e-10);assert.equal(screen.engineeringApproved,false);
 B.phase='demolished';assert.equal(screenStraightRebarCandidate(p,[A.id]).scopeClear,true);assert.throws(()=>screenStraightRebarCandidate(p,[B.id]),/missing/);assert.throws(()=>screenStraightRebarCandidate(p,[A.id,A.id]),/unique/);
 B.phase='existing';B.geometry.start[2]+=.03;B.geometry.end[2]+=.03;assert.equal(screenStraightRebarCandidate(p,[A.id]).scopeClear,true);
});

import {createBuildingProject} from '../dist/core/building-project.js';
import {emptyBimData} from '../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../dist/core/bim-authoring-commands.js';

async function roomWindowReviewFixture(width=2,reviewOnly=false){
 const p=createBuildingProject({floorCount:2});
 Object.assign(p,{id:'PUBLIC-SYNTHETIC-COURT',schemaVersion:2,program:[],spaces:[],walls:[],openings:[],bim:emptyBimData()});
 const a=p.bim.authoring=emptyAuthoringData(),levelId=p.levels[0].id;
 const xy=[[1,1],[8,1],[8,5],[1,5]];
 a.nodes=xy.map(([x,y],i)=>({id:'N'+i,buildingId:p.buildings[0].id,x,y}));
 const boundary=xy.map((_,i)=>{
   const wallId='W'+i;
   a.walls.push({id:wallId,startNodeId:'N'+i,endNodeId:'N'+((i+1)%4),levelId,kind:'external',thickness:.2,heightMode:'fixed',height:3});
   return {wallId};
 });
 a.rooms.push({id:'HALL',levelId,boundary});
 a.openings.push({id:'LIGHT',wallId:'W0',kind:'window',offset:1,width:2,height:1.2,sill:1});
 if(reviewOnly)p.bim.assignments.push({objectId:'LIGHT',phase:'new',properties:[{set:'TA_SourceCandidate',name:'SolverEligible',value:false,type:'boolean',unit:''}]});
 const initial=normalizeBuildingProject(p);
 const project=width===2?initial:applyAuthoringCommands(initial,[{op:'update',id:'LIGHT',collection:'openings',changes:{width}}],{expectedRevision:initial.revision});
 const raw=createDesignProduction({project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project});
 schedule.input={basis:{source:'Public synthetic test only'},units:'m',project:null,roomData:[],openingData:[]};
 schedule.spaceIds=['HALL'];schedule.objectIds=['LIGHT'];raw.tasks.push(schedule);
 const w=normalizeDesignProduction(raw);
 const request={expectedWorkspaceSHA256:await hashJSON(w),scheduleTaskId:'schedule',
   mechanical:{expectedProjectSHA256:await hashJSON(w.project),sourceRevision:'public test '+project.revision,rooms:[{spaceId:'HALL'}]}};
 return {w,request};
}

test('production room coordination ties one schedule to both live disciplines and the actual archive',async()=>{
 const [a,b]=await Promise.all([roomWindowReviewFixture(),roomWindowReviewFixture(2.5)]);
 const pending=createProductionDelivery(a.w,{roomCoordination:a.request});
 a.request.mechanical.rooms[0].spaceId='mutated-after-call';
 const first=await pending,second=await createProductionDelivery(b.w,{roomCoordination:b.request});
 for(const [result,width] of [[first,2],[second,2.5]]){
   const group=result.manifest.files.filter(f=>f.name.startsWith('room-coordination/'));
   assert.equal(group.length,7);
   for(const item of group){
     const content=result.files.find(f=>f.name===item.name).content;
     assert.equal(createHash('sha256').update(content).digest('hex'),item.sha256);
     assert(Buffer.from(result.bytes).includes(Buffer.from(item.name)));
   }
   const decoded=JSON.parse(result.files.find(f=>f.name==='room-coordination/index.json').content);
   assert.deepEqual(decoded,result.roomCoordination);
   assert.equal(decoded.workspaceSHA256,result.report.workspaceSHA256);
   assert.equal(decoded.scheduleResultSHA256,result.report.tasks[0].resultSHA256);
   assert.equal(decoded.structuralStage,'inventory');assert.equal(decoded.coverage.analysisObjects,0);
   const r=decoded.rooms[0];assert.equal(r.apertures[0].widthM,width);
   assert.equal(r.apertures[0].wallId,'W0');assert.equal(r.sensibleW,null);
   assert.equal(r.requiredFlowM3S,null);assert.equal(decoded.readyForConstruction,false);
   assert.equal(decoded.engineeringApproved,false);assert.equal(r.loadTransferVerified,false);
 }
 const [x,y]=[first,second].map(d=>d.roomCoordination.rooms[0]);
 assert.equal(x.areaM2,y.areaM2);
 assert.notEqual(x.mechanicalDependencySHA256,y.mechanicalDependencySHA256);
 assert.notEqual(x.apertures[0].hostDependencySHA256,y.apertures[0].hostDependencySHA256);
});
test('room coordination rejects stale and misbound evidence without upgrading review-only quantities',async()=>{
 const {w,request}=await roomWindowReviewFixture(2,true);
 const run=r=>createProductionDelivery(w,{roomCoordination:r});
 const changed=await roomWindowReviewFixture(2.5);
 await assert.rejects(run(changed.request),/stale workspace/);
 await assert.rejects(run({...request,scheduleTaskId:'other'}),/architecture.schedules/);
 await assert.rejects(run({...request,mechanical:changed.request.mechanical}),/stale project/);
 await assert.rejects(run({...request,mechanical:{...request.mechanical,project:changed.w.project}}));
 await assert.rejects(run({...request,structuralPacket:{roomLinks:[{projectSHA256:changed.request.mechanical.expectedProjectSHA256,
  roomId:'HALL',objectId:'LIGHT',role:'light',source:'test',status:'provisional'}]}}),/Stale room link/);
 request.mechanical.rooms[0].geometry={confirmed:true,source:'test'};
 await assert.rejects(run(request),/review-only geometry/);
});
test('room coordination does not promote missing source dimensions to editor defaults',async()=>{
 const {w,request}=await roomWindowReviewFixture();
 delete w.project.bim.authoring.openings[0].width;
 const current=normalizeBuildingProject(w.project);
 w.tasks[0].projectKey=buildingProjectKey(current);
 request.mechanical.expectedProjectSHA256=await hashJSON(current);
 request.expectedWorkspaceSHA256=await hashJSON(normalizeDesignProduction(w));
 await assert.rejects(createProductionDelivery(w,{roomCoordination:request}),/missing source dimensions/);
});

import './project-tasks/cross-service-production.test.mjs';

import './project-tasks/service-finish-shared-revision.test.mjs';

// Replay the real authored-ceiling fixture through the same project task and delivery entrypoint.
test('mixed maintenance production binds current model, isolates missing basis, rejects stale revisions and exports native evidence',async()=>{
 const {mkdtempSync,readFileSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{spawnSync}=await import('node:child_process');
 const {MIXED_MAINTENANCE_TOOL:tool,mixedMaintenanceRefs}=await import('../dist/core/project-tasks/mixed-maintenance-production.js');
 const dir=mkdtempSync(join(tmpdir(),'production-maintenance-'));
 try{
 const env={...process.env,AUTHORED_TERMINAL_OUT:dir};delete env.NODE_TEST_CONTEXT;
 const execution=spawnSync(process.execPath,['--test','tests/mep-layout/authored-ceiling-terminal.test.mjs'],{encoding:'utf8',env,maxBuffer:16*1024*1024});assert.equal(execution.status,0,execution.stdout+execution.stderr);
 const source='independent synthetic task evidence';
 for(const i of [0,1]){
  const raw=JSON.parse(readFileSync(join(dir,'clear','input.json'),'utf8')),p=raw.project,e=p.bim.elements.find(e=>e.id==='TERMINAL-'+i);
  raw.terminals=raw.terminals.filter(t=>t.equipmentId!==e.id);p.revision++;
  const l=p.levels.find(l=>l.id===e.levelId),b=p.buildings.find(b=>b.id===l.buildingId),w=Math.min(b.width/4,.6),d=Math.min(b.depth/4,.6),z=Math.min(l.height/3,.7),size=.2+.1*i,diameter=.1+.06*i,pz=z+size+diameter/2+.12;
  p.bim.systems.push({id:'MAINT-PIPE-SYS',name:source,discipline:'plumbing',description:source});p.bim.elements.push({...structuredClone(e),id:'MAINT-PIPE',name:source,category:'pipe',systemId:'MAINT-PIPE-SYS',geometry:{kind:'segment',section:'circle',start:[.75*w,1.5*d,pz],end:[2.25*w,1.5*d,pz],diameter,wallThickness:.005}});
  const project=normalizeBuildingProject(p),ws=createDesignProduction({project}),t=createProductionTask(tool,{taskId:'maint',project}),pump=createProductionTask('plumbing.pump-input-power',{taskId:'independent',example:true});
  t.input={...raw,project:null,selection:{levelId:e.levelId,issueId:'unbound-level-equipment',objectId:e.id},zone:{id:'MAINT',minLocalM:[w,d,z],maxLocalM:[2*w,2*d,z+size],requiredClearanceM:.05,source},obstacles:[{objectId:'MAINT-PIPE',geometrySource:source,wrappingM:.02,wrappingSource:source},{objectId:'DUCT-'+i,geometrySource:source,wrappingM:0,wrappingSource:source}]};
  const pin=async()=>{const digest=await hashJSON(normalizeBuildingProject(ws.project));t.input.finishOptions.expectedProjectSHA256=digest;t.input.finishOptions.expectedRevision=ws.project.revision;for(const pair of t.input.finishOptions.pairs)for(const room of pair.rooms){room.expectedProjectSHA256=digest;room.expectedRevision=ws.project.revision;}};
  await pin();Object.assign(t,mixedMaintenanceRefs(t.input));t.basis.source=source;ws.tasks=[t,pump];
  const initial=await runDesignProduction(ws),first=initial.tasks[0];assert.equal(first.status,'calculated',JSON.stringify(first.error));const report=first.result.results.report;assert.equal(report.selectedScopeClear,true);assert.equal(report.completeAccessVerified,false);assert.equal(report.engineeringApproved,false);assert.ok(Math.abs(report.checks.find(c=>c.kernel==='circular').evidence.capsule.marginM-.05)<1e-8);
  // Opt-in retains the native result; default and false remain identical.
  t.input.includeOrthographicViews=false;const legacy=(await runDesignProduction(ws)).tasks[0];assert.deepEqual(legacy.result,first.result);
  t.input.includeOrthographicViews=true;
  const projected=(await runDesignProduction(ws)).tasks[0];assert.deepEqual(projected.result.results.report,report);
  const viewFiles=projected.result.results.reviewFiles.filter(f=>f.name.endsWith('.dxf'));assert.equal(viewFiles.length,3);
  const viewIndex=JSON.parse(projected.result.results.reviewFiles.find(f=>f.name==='ceiling-maintenance-views.json').content);assert.equal(viewIndex.views.length,3);assert.equal(viewIndex.projectSHA256,report.projectSHA256);
  for(const view of viewIndex.views){assert.equal(view.segmentId,'DUCT-'+i);assert.equal(view.status,'clear-for-declared-envelope');assert.deepEqual(view.zoneMinMm,view.axes.map(a=>view.zoneWorldMinM[a]*1000));}
  const savedRefs=t.objectIds;t.objectIds=savedRefs.slice(1);assert.equal((await runDesignProduction(ws)).tasks[0].status,'blocked');t.objectIds=savedRefs;
  delete t.input.obstacles[1].wrappingSource;const partial=(await runDesignProduction(ws)).tasks[0];assert.equal(partial.status,'requires-correction',JSON.stringify(partial.error));assert.equal(partial.result.results.report.reviewedCount,1);assert.ok(!partial.result.results.reviewFiles.some(f=>f.name.endsWith('.dxf')));t.input.obstacles[1].wrappingSource=source;
  ws.project.revision++;const pipe=ws.project.bim.elements.find(e=>e.id==='MAINT-PIPE');pipe.geometry.start[2]-=.14;pipe.geometry.end[2]-=.14;
  assert.equal((await runDesignProduction(ws)).tasks[0].status,'stale');t.projectKey=buildingProjectKey(ws.project);assert.equal((await runDesignProduction(ws)).tasks[0].status,'blocked');await pin();
  const revised=await runDesignProduction(ws),next=revised.tasks[0];assert.equal(next.status,'requires-correction',JSON.stringify(next.error));assert.ok(Math.abs(next.result.results.report.checks.find(c=>c.kernel==='circular').evidence.capsule.marginM+.09)<1e-8);assert.deepEqual(next.result.results.report.checks.find(c=>c.kernel==='rectangular').evidence,report.checks.find(c=>c.kernel==='rectangular').evidence);assert.equal(revised.tasks[1].resultSHA256,initial.tasks[1].resultSHA256);
  const nextViews=next.result.results.reviewFiles.filter(f=>f.name.endsWith('.dxf'));assert.deepEqual(nextViews,viewFiles);
  const {receiveMixedMaintenanceProductionEvidence}=await import('../dist/core/project-tasks/mixed-maintenance-production.js');
  const {sha256}=await import('../dist/core/production-data.js');
  const altered=structuredClone(next.result.results.reviewFiles),drawing=altered.find(f=>f.name.endsWith('.dxf'));drawing.content=drawing.content.replace('MAINTENANCE REVIEW ONLY','ALTERED MAINTENANCE REVIEW');drawing.sha256=await sha256(drawing.content);
  await assert.rejects(receiveMixedMaintenanceProductionEvidence(next.input,altered),/orthographic replay mismatch/);
  await assert.rejects(receiveMixedMaintenanceProductionEvidence(next.input,altered.filter(f=>f.name!==drawing.name)),/orthographic replay mismatch/);
  const model=normalizeBuildingProject(ws.project),normalized=normalizeDesignProduction(ws),baseline={format:'tensorarchitect-project-production-baseline',schemaVersion:1,scope:'project-stage-delivery',project:{id:'SYNTHETIC-PLATFORM',name:'Synthetic maintenance receipt',revision:1,sha256:await hashJSON({synthetic:true})},model:{documentId:'SYNTHETIC-DOCUMENT',revision:1,sha256:createHash('sha256').update(JSON.stringify(model)).digest('hex'),modelId:model.id,modelRevision:model.revision,projectKey:buildingProjectKey(model),included:true},production:{revision:1,sha256:await hashJSON({synthetic:true,normalized}),workspaceSHA256:await hashJSON(normalized)},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
  const delivery=await createProductionDelivery(ws,{createdAt:'2026-12-27T00:00:00Z',projectBaseline:baseline});await assertMixedMaintenanceReceipt(delivery.bytes);const native=delivery.files.find(f=>f.name==='tasks/maint/maintenance-review/ceiling-mixed-maintenance-review.json');assert.ok(native);assert.equal(JSON.parse(native.content).selectedScopeClear,false);assert.equal(delivery.report.readyForConstruction,false);
  const missingWs=structuredClone(ws);delete missingWs.tasks[0].input.obstacles[0].wrappingSource;
  const missingBaseline=structuredClone(baseline),missingNormalized=normalizeDesignProduction(missingWs);
  missingBaseline.production.revision++;missingBaseline.production.workspaceSHA256=await hashJSON(missingNormalized);missingBaseline.production.sha256=await hashJSON({synthetic:true,normalized:missingNormalized});
  const missingDelivery=await createProductionDelivery(missingWs,{createdAt:'2026-12-27T00:01:00Z',projectBaseline:missingBaseline});
  const {reviewProductionDelivery}=await import('../dist/core/project/delivery-review.js');
  const missingReview=await reviewProductionDelivery(missingDelivery.bytes),missingTask=missingReview.tasks.find(t=>t.id==='maint'),missingFinding=missingTask.mixedMaintenanceFindings.findings.find(f=>f.objectId==='MAINT-PIPE');
  assert.equal(missingFinding.scope,'unreviewed');assert.equal(missingFinding.metric,null);assert.deepEqual(missingFinding.missing,['wrappingSource']);
  assert.equal(missingTask.mixedMaintenanceFindings.reviewedCount,1);assert.equal(missingReview.professionalSignoff,false);
 }
 }finally{rmSync(dir,{recursive:true,force:true});}
});

// Exercise coherent rehashing, not just a broken checksum. Frozen input is not live project approval.
async function assertMixedMaintenanceReceipt(bytes){
 const {readStageDeliveryMembers}=await import('../dist/core/project-intake-archive.js');
 const {createDesignArchive}=await import('../dist/core/bim-exchange.js');
 const {sha256,json}=await import('../dist/core/production-data.js');
 const {buildDrawingRegister}=await import('../dist/core/project-delivery/drawing-register.js');
 const original=await receiveStageDelivery(bytes),receipt=original.tasks.find(t=>t.id==='maint').mixedMaintenanceReceipt;
 assert.equal(receipt.nativeReplayVerified,true);assert.equal(receipt.inputScope,'frozen-delivery-task');assert.equal(receipt.liveWorkspaceVerified,false);assert.equal(receipt.engineeringApproved,false);
 const {reviewProductionDelivery}=await import('../dist/core/project/delivery-review.js');
 const review=await reviewProductionDelivery(bytes), row=review.tasks.find(t=>t.id==='maint');
 assert.deepEqual(row.mixedMaintenanceReceipt,receipt);
 assert.equal(row.mixedMaintenanceReceipt.selectedScopeClear,false);
 assert.equal(review.engineeringApproved,false);assert.equal(review.professionalSignoff,false);
 assert.equal(Object.isFrozen(row.mixedMaintenanceReceipt),true);
 assert.ok(!review.tasks.find(t=>t.id==='independent').mixedMaintenanceReceipt);
 assert.ok(!review.tasks.find(t=>t.id==='independent').mixedMaintenanceFindings);
 const details=row.mixedMaintenanceFindings, pipe=details.findings.find(f=>f.objectId==='MAINT-PIPE');
 assert.match(details.hostObjectId,/^TERMINAL-[01]$/);assert.match(details.levelId,/^L0[12]$/);
 assert.equal(details.zoneId,'MAINT');assert.equal(details.selectedCount,2);assert.equal(details.reviewedCount,2);
 assert.equal(details.liveWorkspaceVerified,false);assert.equal(details.engineeringApproved,false);
 assert.equal(pipe.scope,'reviewed');assert.equal(pipe.metric.kind,'conservative-capsule-margin');assert.ok(Math.abs(pipe.metric.valueM+.09)<1e-8);
 assert.equal(details.findings.find(f=>f.kind==='rectangular').metric.kind,'separating-axis-projection-gap');
 assert.equal(Object.isFrozen(details.findings),true);
 const source=await readStageDeliveryMembers(bytes),enc=s=>new TextEncoder().encode(s),read=(m,n)=>JSON.parse(new TextDecoder().decode(m.get(n)));
 const {maintenanceLocator,verifyMaintenanceLocator,locatorFragment,readLocatorFragment}=await import('../dist/core/project/maintenance-locator.js');
 const model=normalizeBuildingProject(read(source,'design-production.json').project),context={projectId:review.projectId,buildingDocumentId:review.modelDocumentId};
 const record={id:review.modelDocumentId,revision:review.modelRevision,sha256:createHash('sha256').update(JSON.stringify(model)).digest('hex'),project:model};
 const pin=maintenanceLocator(review,'maint','MAINT-PIPE');
 assert.deepEqual(readLocatorFragment(locatorFragment(pin)),pin);assert.equal(await verifyMaintenanceLocator(pin,context,record),'MAINT-PIPE');
 await assert.rejects(verifyMaintenanceLocator(pin,{...context,projectId:'foreign'},record),/不一致/);
 await assert.rejects(verifyMaintenanceLocator(pin,context,{...record,revision:record.revision+1}),/不一致/);
 const corrupt=structuredClone(record);corrupt.project.bim.elements.find(e=>e.id==='MAINT-PIPE').geometry.start[2]+=.01;
 await assert.rejects(verifyMaintenanceLocator(pin,context,corrupt),/不一致/);
 await assert.rejects(verifyMaintenanceLocator({...pin,objectId:'unknown'},context,record),/不一致/);
 await assert.rejects(verifyMaintenanceLocator({...pin,levelId:'unknown'},context,record),/不一致/);
 assert.throws(()=>readLocatorFragment(locatorFragment(pin)+'&objectId=other'),/不一致/);
 assert.throws(()=>maintenanceLocator(review,'independent','MAINT-PIPE'),/不一致/);

 for(const mode of ['knownSubtotal','task-approval']){
  const m=new Map(source),manifest=read(m,'manifest.json'),index=read(m,'delivery-index.json'),report=read(m,'production-report.json'),workspace=read(m,'design-production.json'),baseline=read(m,'project-baseline.json'),sheets=read(m,'drawing-index.json'),task=read(m,'tasks/maint/execution.json');
  const replace=async(n,s)=>{const bytes=enc(s);m.set(n,bytes);for(const f of [manifest.files,index.files]){const row=f.find(x=>x.name===n);if(row){row.bytes=bytes.length;row.sha256=await sha256(bytes)}}};
  if(mode==='knownSubtotal')task.result.results.upstream.knownSubtotal+=10000;
  else task.result.engineeringApproved=true;
  task.resultSHA256=await hashJSON({inputSHA256:task.inputSHA256,result:task.result});report.tasks[report.tasks.findIndex(t=>t.id===task.id)]=task;index.tasks.find(t=>t.id===task.id).resultSHA256=task.resultSHA256;
  await replace('tasks/maint/execution.json',json(task));await replace('production-report.json',json(report));await replace('tasks/maint/calculation-book.html',productionCalculationBook(task.toolId,task.input,task.result,{taskId:task.id,inputSHA256:task.inputSHA256,resultSHA256:task.resultSHA256,createdAt:report.createdAt,dataFiles:{input:'resolved-input.json',execution:'execution.json',tables:'tables-index.json'}}));
  index.drawingRegister=await buildDrawingRegister({workspace,baseline,report,sheets,contents:m});await replace('delivery-index.json',json(index));m.set('manifest.json',enc(json(manifest)));
  await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...m].map(([name,content])=>({name,content})))),/完整生产成果/);
 }
}
