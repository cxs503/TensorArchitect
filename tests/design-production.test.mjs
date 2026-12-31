import "./project-changes/selective-production-rebind.test.mjs";
import './project-tasks/dxf-footprint-review.test.mjs';
import './project-tasks/dxf-dimension-review.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {createDesignProduction,normalizeDesignProduction,createProductionTask,createProductionExample,runDesignProduction,createProductionDelivery,listProductionTools,prepareProductionTaskBatch,runProductionTaskBatch,PRODUCTION_TASK_BATCH_LIMIT} from '../dist/core/design-production.js';
import {createStructuralDesignExample} from '../dist/core/structural-design.js';
import {productionOutputUnit,productionInputUnit,runProductionTool} from '../dist/core/production-tools.js';
import {readBCFArchive} from '../dist/core/bim-exchange.js';

const time={createdAt:'2026-12-08T10:00:00.000Z'},encode=new TextEncoder(),decode=new TextDecoder();
const sha=value=>createHash('sha256').update(value).digest('hex');
const taskBy=(r,id)=>r.tasks.find(t=>t.id===id);
const near=(actual,expected,tolerance=1e-10)=>assert.ok(Math.abs(actual-expected)<=tolerance*Math.max(1,Math.abs(expected)),`${actual} != ${expected}`);
const fromTask=(targetPath,sourceId,path,unit)=>({targetPath,source:{kind:'task',id:sourceId,path,unit},targetUnit:unit});
const fromParameter=(targetPath,sourceId,unit)=>({targetPath,source:{kind:'parameter',id:sourceId},targetUnit:unit});
function rcTask(id){return createProductionTask('structure.rc.rectangular-flexure',{taskId:id,example:true});}
function parameter({id='moment',value=100,status='provisional',source='合成参数来源 A'}={}){return {id,label:'显式合成设计弯矩',discipline:'structure',kind:'number',unit:'kN·m',value,status,source,confirmedBy:'',note:'仅用于软件回归验证'};}
function linkedStructural(){
  const e=createStructuralDesignExample(),w=createDesignProduction({project:e.project,name:'合成结构依赖链（非实际工程）'});w.requiredDisciplines=['structure'];
  const build=createProductionTask('structure.model.from-bim',{taskId:'build-frame',project:e.project});build.input={...e.builderInput,project:null};build.objectIds=['SYNTH-COLUMN','SYNTH-BEAM'];build.basis={status:'provisional',source:'公开合成建模输入；非实际项目设计依据'};
  const solve=createProductionTask('structure.frame3d.combinations',{taskId:'solve-frame',project:e.project});solve.input={model:null,options:e.frameOptions};solve.objectIds=[...build.objectIds];solve.bindings=[fromTask(['model'],'build-frame',['results','model'],'frame3d-model')];solve.basis={...build.basis};
  const request=createProductionTask('structure.external.prepare',{taskId:'external-request',project:e.project});request.input={project:null,model:null,...e.externalRequestSettings};request.objectIds=[...build.objectIds];request.dependsOn=['solve-frame'];request.bindings.push(fromTask(['model'],'build-frame',['results','model'],'frame3d-model'));request.basis={...build.basis};
  w.tasks=[build,solve,request];return {workspace:normalizeDesignProduction(w),analyticCheck:e.analyticCheck};
}
function reviewed(w,report,taskId='rc'){
  w.reviews=[{id:'review-1',taskId,role:'checker',reviewer:'合成测试记录人',date:time.createdAt,decision:'accepted',resultSHA256:taskBy(report,taskId).resultSHA256,note:'软件验证记录，不是真实工程签章'}];return w;
}

test('empty production has no automatic examples, no calculation and no implied construction readiness',async()=>{
  const w=createDesignProduction(),r=await runDesignProduction(w,time);assert.equal(w.project,null);assert.deepEqual(w.tasks,[]);assert.equal(r.summary.calculatedCount,0);assert.equal(r.coverage.length,10);assert.ok(r.coverage.every(c=>c.calculatedCount===0&&c.readyForConstruction===false));
  for(const key of ['engineeringApproved','regulatoryComplianceChecked','readyForConstruction'])assert.equal(r[key],false);assert.equal(r.summary.professionalSignoff,false);
  const blank=rcTask('comparison'),fresh=createProductionTask(blank.toolId,{taskId:'blank'});assert.equal(fresh.input.momentDesignKNm,null);assert.equal(blank.input.momentDesignKNm,100);assert.notEqual(fresh.basis.source,blank.basis.source);
});

test('actual BIM -> analysis model -> frame wrapper -> external task runs in dependency order',async()=>{
  const {workspace:w,analyticCheck}=linkedStructural(),before=structuredClone(w),r=await runDesignProduction(w,time);
  assert.deepEqual(w,before);assert.deepEqual(r.tasks.map(t=>t.status),['prepared','calculated','awaiting-external']);assert.equal(r.summary.preparedCount,1);assert.equal(r.summary.calculatedCount,1);assert.equal(r.summary.waitingExternalCount,1);assert.equal(r.summary.importedCount,0);
  const model=taskBy(r,'build-frame').result.results.model,solve=taskBy(r,'solve-frame'),tip=solve.result.results.loadCases.find(c=>c.selection.id===analyticCheck.caseId).nodes.find(n=>n.id===analyticCheck.nodeId);
  assert.deepEqual(solve.input.model,model);analyticCheck.displacementM.forEach((v,i)=>near(tip.displacement[i],v));analyticCheck.rotationRad.forEach((v,i)=>near(tip.rotation[i],v));assert.equal(solve.association,'current-reference');
  assert.equal(solve.upstream[0].resultSHA256,taskBy(r,'build-frame').resultSHA256);assert.equal(solve.upstream[0].unit,'frame3d-model');
  const pending=taskBy(r,'external-request');assert.equal(pending.result.results.externalSolverExecuted,false);assert.equal(pending.result.results.task.project.sha256,model.sourceModelHash);assert.equal(pending.result.results.task.mapping.length,2);
  assert.ok(!r.coverage[0].missingConfiguredTools.includes('structure.model.from-bim'));assert.ok(!r.coverage[0].missingConfiguredTools.includes('structure.frame3d.combinations'));assert.equal(r.readyForConstruction,false);
});

test('dependency reordering preserves calculation results and output binding hashes',async()=>{
  const {workspace:w}=linkedStructural(),first=await runDesignProduction(w,time);w.tasks.reverse();const second=await runDesignProduction(w,time);
  assert.deepEqual(second.tasks.map(t=>t.id),['external-request','solve-frame','build-frame']);
  for(const id of ['build-frame','solve-frame','external-request']){assert.equal(taskBy(first,id).status,taskBy(second,id).status);assert.equal(taskBy(first,id).inputSHA256,taskBy(second,id).inputSHA256);assert.equal(taskBy(first,id).resultSHA256,taskBy(second,id).resultSHA256);}
});

test('external preparation does not satisfy a calculation dependency',async()=>{
  const {workspace:w}=linkedStructural(),next=rcTask('after-external');next.dependsOn=['external-request'];w.tasks.push(next);const r=await runDesignProduction(w,time);
  assert.equal(taskBy(r,'external-request').status,'awaiting-external');assert.equal(taskBy(r,'after-external').status,'blocked');assert.match(taskBy(r,'after-external').error.message,/没有当前可用结果/);assert.equal(r.summary.calculatedCount,1);
});

test('external importer may consume the prepared contract but still waits for actual response bytes',async()=>{
  const {workspace:w}=linkedStructural(),task=createProductionTask('structure.external.import',{taskId:'receive-external',project:w.project});
  task.bindings.push(fromTask(['task'],'external-request',['results','task'],'structural-external-task'),fromParameter(['response'],'external-response','structural-external-response'));task.input={project:null,task:null,response:null};
  w.parameters.push({id:'external-response',label:'实际外部软件响应及报告内容',discipline:'structure',kind:'json',unit:'structural-external-response',value:null,status:'missing',source:'',confirmedBy:'',note:'无实际求解器运行时保持缺失'});w.tasks.push(task);
  const r=await runDesignProduction(w,time),received=taskBy(r,'receive-external');assert.equal(received.status,'blocked');assert.match(received.error.message,/缺少参数/);assert.equal(received.result,null);assert.equal(r.summary.waitingExternalCount,1);assert.equal(r.summary.importedCount,0);
});

test('missing parameters and source documents block only their dependent tasks',async()=>{
  const w=createDesignProduction(),good=rcTask('independent'),pending=rcTask('needs-moment');pending.bindings=[fromParameter(['momentDesignKNm'],'moment','kN·m')];w.parameters=[parameter({value:null,status:'missing',source:''})];w.sources=[{id:'geotechnical',name:'后续待补勘察报告',format:'PDF',version:'',sha256:null,status:'pending',note:'缺项不阻断独立软件算例'}];w.tasks=[pending,good];
  const r=await runDesignProduction(w,time);assert.equal(taskBy(r,'needs-moment').status,'blocked');assert.equal(taskBy(r,'independent').status,'calculated');assert.equal(r.summary.missingParameterCount,1);assert.ok(r.issues.some(i=>i.kind==='missing-source'));
  w.parameters[0]=parameter();const completed=await runDesignProduction(w,time);assert.equal(taskBy(completed,'needs-moment').status,'calculated');assert.equal(completed.summary.calculatedCount,2);
});

test('review records become stale when only parameter provenance changes',async()=>{
  const w=createDesignProduction(),task=rcTask('rc');task.bindings=[fromParameter(['momentDesignKNm'],'moment','kN·m')];w.parameters=[parameter()];w.tasks=[task];const first=await runDesignProduction(w,time);reviewed(w,first);
  const current=await runDesignProduction(w,time);assert.equal(current.reviews[0].status,'current-record');assert.equal(current.reviews[0].identityVerified,false);assert.equal(current.reviews[0].professionalSignoff,false);
  w.parameters[0].source='修订后来源 B，数值保持相同';const revised=await runDesignProduction(w,time);assert.equal(revised.reviews[0].status,'stale-record');assert.notEqual(taskBy(first,'rc').inputSHA256,taskBy(revised,'rc').inputSHA256);assert.deepEqual(taskBy(first,'rc').result.results,taskBy(revised,'rc').result.results);
});

test('task basis and parameter confirmation changes invalidate the result identity and old review',async()=>{
  const w=createDesignProduction();w.tasks=[rcTask('rc')];const first=await runDesignProduction(w,time);reviewed(w,first);w.tasks[0].basis={status:'confirmed',source:'新的可追溯设计输入依据'};const revised=await runDesignProduction(w,time);assert.equal(revised.reviews[0].status,'stale-record');assert.notEqual(taskBy(first,'rc').resultSHA256,taskBy(revised,'rc').resultSHA256);
  w.tasks[0].bindings=[fromParameter(['momentDesignKNm'],'moment','kN·m')];w.parameters=[parameter()];const provisional=await runDesignProduction(w,time);reviewed(w,provisional);w.parameters[0].status='confirmed';w.parameters[0].confirmedBy='合成确认记录人';const confirmed=await runDesignProduction(w,time);assert.equal(confirmed.reviews[0].status,'stale-record');
});

test('an upstream evidence-only change propagates into the dependent result and review digest',async()=>{
  const w=createDesignProduction(),a=rcTask('source-rc'),b=rcTask('dependent-rc');b.bindings=[fromTask(['momentDesignKNm'],'source-rc',['results','selected','capacityKNm'],'kN·m')];w.tasks=[b,a];let first=await runDesignProduction(w,time);assert.equal(taskBy(first,'dependent-rc').status,'calculated');reviewed(w,first,'dependent-rc');
  a.basis.source='另一份合成来源；数值不变';const revised=await runDesignProduction(w,time);assert.equal(revised.reviews[0].status,'stale-record');assert.equal(taskBy(first,'dependent-rc').input.momentDesignKNm,taskBy(revised,'dependent-rc').input.momentDesignKNm);assert.notEqual(taskBy(first,'dependent-rc').inputSHA256,taskBy(revised,'dependent-rc').inputSHA256);
});

test('declared prerequisites without value bindings invalidate transitive review identity',async()=>{
  const w=createDesignProduction(),a=rcTask('source'),b=rcTask('dependent'),c=rcTask('transitive'),independent=rcTask('independent');b.dependsOn=['source'];c.dependsOn=['dependent'];w.tasks=[c,independent,b,a];
  const first=await runDesignProduction(w,time);reviewed(w,first,'transitive');assert.equal(taskBy(first,'transitive').status,'calculated');
  a.basis.source='changed synthetic source, unchanged numerical value';const second=await runDesignProduction(w,time);
  assert.equal(second.reviews[0].status,'stale-record');for(const id of ['source','dependent','transitive']){assert.notEqual(taskBy(first,id).resultSHA256,taskBy(second,id).resultSHA256);assert.deepEqual(taskBy(first,id).result,taskBy(second,id).result);}
  assert.equal(taskBy(first,'independent').resultSHA256,taskBy(second,'independent').resultSHA256);
  assert.deepEqual(taskBy(second,'dependent').upstream,[{taskId:'source',resultSHA256:taskBy(second,'source').resultSHA256,dependencyKind:'prerequisite'}]);
  const reordered=structuredClone(w);reordered.tasks.reverse();const third=await runDesignProduction(reordered,time);assert.equal(taskBy(second,'transitive').resultSHA256,taskBy(third,'transitive').resultSHA256);
  a.enabled=false;const blocked=await runDesignProduction(w,time);assert.equal(taskBy(blocked,'dependent').status,'blocked');assert.equal(taskBy(blocked,'transitive').status,'blocked');assert.equal(taskBy(blocked,'transitive').resultSHA256,null);assert.equal(taskBy(blocked,'independent').resultSHA256,taskBy(first,'independent').resultSHA256);
});

test('project change preserves bindings and makes all linked calculations stale without disabling independent work',async()=>{
  const {workspace:w}=linkedStructural();w.tasks.push(rcTask('independent'));const previousKeys=w.tasks.slice(0,3).map(t=>t.projectKey);w.project.bim.elements.find(e=>e.id==='SYNTH-BEAM').geometry.end[0]+=.1;
  assert.deepEqual(normalizeDesignProduction(w).tasks.slice(0,3).map(t=>t.projectKey),previousKeys);const r=await runDesignProduction(w,time);assert.ok(r.tasks.slice(0,3).every(t=>t.status==='stale'&&t.result===null));assert.equal(taskBy(r,'independent').status,'calculated');assert.equal(r.summary.staleCount,3);
});

test('failed sections do not become available to dependents and disabled work is never executed',async()=>{
  const w=createDesignProduction(),a=rcTask('fails'),b=rcTask('dependent'),disabled=rcTask('disabled');a.input.material.xiLimit=.01;b.dependsOn=['fails'];disabled.enabled=false;disabled.input={nonsense:true};w.tasks=[a,b,disabled];
  const r=await runDesignProduction(w,time);assert.equal(taskBy(r,'fails').status,'requires-correction');assert.equal(taskBy(r,'dependent').status,'blocked');assert.equal(taskBy(r,'disabled').status,'disabled');assert.equal(taskBy(r,'disabled').result,null);assert.equal(r.summary.calculatedCount,0);
});

test('dependency cycles, missing IDs and self references are rejected before execution',()=>{
  const w=createDesignProduction(),a=rcTask('a'),b=rcTask('b');a.dependsOn=['b'];b.dependsOn=['a'];w.tasks=[a,b];assert.throws(()=>normalizeDesignProduction(w),/环/);
  b.dependsOn=[];a.dependsOn=['missing'];assert.throws(()=>normalizeDesignProduction(w),/依赖无效/);a.dependsOn=['a'];assert.throws(()=>normalizeDesignProduction(w),/依赖无效/);
});

test('binding units are verified against both actual producer paths and consumer fields',async()=>{
  const w=createDesignProduction(),a=rcTask('producer'),b=rcTask('consumer');w.tasks=[a,b];
  b.bindings=[fromTask(['momentDesignKNm'],'producer',['results','selected','steelAreaMm2'],'kN·m')];let r=await runDesignProduction(w,time);assert.equal(taskBy(r,'consumer').status,'blocked');assert.match(taskBy(r,'consumer').error.message,/上游结果的实际单位/);
  b.bindings=[fromTask(['momentDesignKNm'],'producer',['results','selected','steelAreaMm2'],'mm²')];r=await runDesignProduction(w,time);assert.equal(taskBy(r,'consumer').status,'blocked');assert.match(taskBy(r,'consumer').error.message,/目标输入的实际单位/);
  b.bindings=[fromTask(['momentDesignKNm'],'producer',['inputs','momentDesignKNm'],'kN·m')];r=await runDesignProduction(w,time);assert.equal(taskBy(r,'consumer').status,'blocked');assert.match(taskBy(r,'consumer').error.message,/上游结果的实际单位/);
  assert.equal(productionOutputUnit(a.toolId,['results','candidates','0','steelAreaMm2']),'mm²');assert.equal(productionOutputUnit(a.toolId,['results','candidates','map','steelAreaMm2']),null);assert.equal(productionInputUnit(b.toolId,['material','fcDesignMPa']),'MPa');
});

test('unmapped paths, overlapping writes and sparse-array bindings cannot overwrite hidden state',async()=>{
  const w=createDesignProduction(),t=rcTask('target');w.parameters=[parameter()];w.tasks=[t];t.bindings=[fromParameter(['__proto__','polluted'],'moment','kN·m')];assert.throws(()=>normalizeDesignProduction(w),/路径/);assert.equal({}.polluted,undefined);
  t.bindings=[fromParameter(['material'],'moment','kN·m'),fromParameter(['material','fcDesignMPa'],'moment','kN·m')];assert.throws(()=>normalizeDesignProduction(w),/覆盖/);
  w.parameters[0].unit='mm';t.bindings=[fromParameter(['bars','diametersMm','99'],'moment','mm')];const r=await runDesignProduction(w,time);assert.equal(taskBy(r,'target').status,'blocked');assert.match(taskBy(r,'target').error.message,/稀疏数组/);
});

test('unknown results, approval booleans, accessors, cycles and nonfinite project JSON are not trusted',()=>{
  const w=createDesignProduction();w.tasks=[rcTask('rc')];const forged=structuredClone(w);forged.tasks[0].result={readyForConstruction:true};assert.throws(()=>normalizeDesignProduction(forged),/未知字段/);
  const approval=structuredClone(w);approval.readyForConstruction=true;assert.throws(()=>normalizeDesignProduction(approval),/未知字段/);
  const getter=structuredClone(w);let called=false;Object.defineProperty(getter.tasks[0].input,'momentDesignKNm',{enumerable:true,get(){called=true;return 100;}});assert.throws(()=>normalizeDesignProduction(getter),/访问器/);assert.equal(called,false);
  const cyclic=structuredClone(w);cyclic.tasks[0].input.circular=cyclic;assert.throws(()=>normalizeDesignProduction(cyclic),/无循环/);
  const inf=structuredClone(w);inf.tasks[0].input.momentDesignKNm=Infinity;assert.throws(()=>normalizeDesignProduction(inf),/非有限/);
  const sparse=structuredClone(w);sparse.tasks[0].input.bars.diametersMm=new Array(2);assert.throws(()=>normalizeDesignProduction(sparse),/稀疏/);
});

test('HTML report escapes project and trace text while preserving substantive results',async()=>{
  const w=createDesignProduction({name:'<script>unsafe()</script>'});w.tasks=[rcTask('rc')];w.tasks[0].basis.source='<img src=x onerror=unsafe()>';const r=await runDesignProduction(w,time);assert.doesNotMatch(r.html,/<script>|<img src=x/);assert.match(r.html,/&lt;script&gt;/);assert.match(r.html,/calculated/);assert.equal(r.readyForConstruction,false);
});

test('explicit full-discipline example runs twenty-eight real tools, with actual numerical oracles and visible scope gaps',async()=>{
  const w=createProductionExample(),r=await runDesignProduction(w,time);const tools=listProductionTools();assert.equal(tools.length,60);assert.equal(tools.filter(t=>t.id==='plumbing.room-mep-coverage.bim').length,1);assert.equal(tools.filter(t=>t.id==='interiors.mixed-maintenance.bim').length,1);assert.equal(tools.filter(t=>t.id==='hvac.cross-service-envelope.bim').length,1);assert.equal(tools.filter(t=>t.id==='structure.rc.biaxial-strain').length,1);assert.equal(tools.filter(t=>t.id==='structure.multi-surface.bim').length,1);assert.equal(tools.filter(t=>t.id==='hvac.room-air-system.bim').length,1);assert.equal(listProductionTools().filter(t=>t.id==='structure.rc.footing-biaxial.bim').length,1);assert.equal(listProductionTools().filter(t=>t.id==='interiors.finish-budget-options.bim').length,1);assert.equal(tools.filter(t=>t.id==='interiors.finish-material-variation.bim').length,1);assert.equal(tools.filter(t=>t.id==='fire.tank-pump-electric-npsh.bim').length,1);assert.equal(tools.filter(t=>t.id==='fire.parallel-tank-npsh.bim').length,1);assert.equal(tools.filter(t=>t.id==='plumbing.parallel-pump-duty.bim').length,1);assert.equal(tools.filter(t=>t.id==='interiors.ceiling-opening-equipment.bim').length,1);assert.equal(w.tasks.length,28);assert.equal(r.summary.calculatedCount,28);assert.equal(r.summary.blockedCount,0);assert.equal(r.summary.correctionCount,0);assert.equal(r.summary.disciplineCount,10);
  const energy=r.tasks.find(t=>t.toolId==='energy.operational.calculate').result.results;near(energy.results.totals.operationalKgCO2e,1.75);near(energy.results.totals.gridImportKWh,3.5);assert.equal(energy.results.eui.annualKWhM2,null);
  const frame=r.tasks.find(t=>t.toolId==='structure.frame3d.combinations').result.results;near(frame.loadCases.find(c=>c.selection.id==='P').nodes.find(n=>n.id==='B').displacement[2],.015);
  assert.ok(r.coverage.every(c=>c.remainingScope.length>0&&c.readyForConstruction===false));assert.equal(r.summary.professionalSignoff,false);assert.equal(r.readyForConstruction,false);
});

test('full actual delivery ZIP, all manifest hashes and source sheet traces agree',async()=>{
  const w=createProductionExample(),packet=await createProductionDelivery(w,time),files=await readBCFArchive(packet.bytes),manifest=JSON.parse(decode.decode(files.get('manifest.json')));
  assert.equal(sha(packet.bytes),packet.zipSHA256);assert.equal(files.size,packet.files.length);assert.equal(manifest.files.length,packet.files.length-1);assert.equal(manifest.readyForConstruction,false);assert.equal(manifest.engineeringApproved,false);assert.equal(manifest.summary.calculatedCount,28);
  for(const entry of manifest.files){const bytes=files.get(entry.name);assert.ok(bytes,entry.name);assert.equal(bytes.length,entry.bytes,entry.name);assert.equal(sha(bytes),entry.sha256,entry.name);}
  for(const f of packet.files){const bytes=typeof f.content==='string'?encode.encode(f.content):f.content;assert.equal(sha(bytes),sha(files.get(f.name)),f.name);}
  const index=JSON.parse(decode.decode(files.get('drawing-index.json')));assert.equal(index.length,manifest.drawingCount);assert.ok(index.length>20);assert.equal(new Set(index.map(s=>s.discipline)).size,10);
  for(const sheet of index){assert.match(sheet.sourceInputSHA256,/^[a-f0-9]{64}$/);assert.ok(files.has(sheet.dxf)&&files.has(sheet.svg));assert.ok(sheet.sourceReferences.length>0);assert.equal(sheet.engineeringApproved,false);assert.ok(sheet.primitiveCount>0);assert.match(decode.decode(files.get(sheet.dxf)),/\$INSUNITS\n70\n4\n/);}
  const ifc=[...files].find(([name])=>name.endsWith('.ifc'));assert.ok(ifc);assert.match(decode.decode(ifc[1]),/IFCBEAM|IFCCOLUMN/);
  const books=[...files.keys()].filter(p=>/^tasks\/[^/]+\/calculation-book\.html$/.test(p));assert.equal(books.length,28);assert.ok(files.has('missing-and-review.csv'));assert.ok(files.has('parameters.csv'));
  const actual=JSON.parse(decode.decode(files.get('production-report.json')));assert.equal(actual.workspaceSHA256,manifest.workspaceSHA256);assert.equal(actual.readyForConstruction,false);
});

test('linked structural fixture stays executable and contains no invented external response',async()=>{
  const filename=new URL('../examples/professional-design/linked-structural-production.json',import.meta.url),input=JSON.parse(fs.readFileSync(filename,'utf8')),r=await runDesignProduction(input,time);
  assert.deepEqual(r.tasks.map(t=>t.status),['prepared','calculated','awaiting-external']);assert.equal(r.summary.importedCount,0);assert.equal(input.tasks.some(t=>t.toolId==='structure.external.import'),false);assert.equal(r.summary.calculatedCount,1);assert.equal(r.readyForConstruction,false);
});


function sourceFootprintFixture(){
 return {basis:{source:'Synthetic source footprint; not a building design'},units:'m',project:null,roomData:[],openingData:[],sourceFootprint:{id:'SYN-R1',name:'Synthetic room',levelId:'L1',profile:[[0,0],[6,0],[6,4],[4,4],[4,2],[0,2]],holes:[[[.5,.5],[1.5,.5],[1.5,1.5],[.5,1.5]]],sourceId:'synthetic-footprint',sourceSHA256:'a'.repeat(64),boundaryHandles:['10','11','12','13'],labelHandles:['20'],annotationHandle:'21',annotationAreaM2:15,reviewStatus:'area-correlated'}};
}

function sourceFootprintWorkspace(){
 const w=createDesignProduction({name:'Synthetic planar-to-ventilation chain'});w.requiredDisciplines=['architecture','hvac'];
 w.sources=[{id:'synthetic-footprint',name:'Synthetic source',format:'JSON',version:'1',sha256:'a'.repeat(64),status:'received',note:'Synthetic regression only'}];
 const a=createProductionTask('architecture.schedules',{taskId:'planar-area'});a.input=sourceFootprintFixture();a.bindings=[];a.basis={status:'provisional',source:'Synthetic measured footprint'};
 const h=createProductionTask('hvac.ventilation-demand',{taskId:'fresh-air'});h.input={basis:{source:'Synthetic arithmetic input'},occupants:2,areaM2:null,personRateLSPerPerson:5,areaRateLSPerM2:.5,personRateSource:'Synthetic supplied rate',areaRateSource:'Synthetic supplied rate',combination:'sum'};h.basis={status:'provisional',source:'Synthetic arithmetic input'};h.bindings=[fromTask(['areaM2'],a.id,['results','rooms','0','areaM2'],'m²')];
 w.tasks=[a,h];return w;
}
test('source footprint actual production DAG binds recomputed area and records source revision',async()=>{
 const w=sourceFootprintWorkspace(),r=await runDesignProduction(w,time);
 assert.deepEqual(r.tasks.map(t=>t.status),['calculated','calculated']);
 const a=taskBy(r,'planar-area'),h=taskBy(r,'fresh-air');near(a.result.results.rooms[0].areaM2,15);near(h.input.areaM2,15);near(h.result.results.results.outdoorAirLS,17.5);assert.equal(h.upstream[0].resultSHA256,a.resultSHA256);assert.equal(r.readyForConstruction,false);
 w.sources[0].version='2';const next=await runDesignProduction(w,time);assert.notEqual(taskBy(next,'planar-area').inputSHA256,a.inputSHA256);assert.notEqual(taskBy(next,'fresh-air').inputSHA256,h.inputSHA256);
});
test('source footprint production DAG blocks mismatched, absent, pending or superseded sources and geometry conflict',async()=>{
 for(const change of [w=>w.sources[0].sha256='b'.repeat(64),w=>w.sources=[],w=>w.sources[0].status='pending',w=>w.sources[0].status='superseded',w=>w.tasks[0].basis.status='confirmed']){
  const w=sourceFootprintWorkspace();change(w);const r=await runDesignProduction(w,time);assert.deepEqual(r.tasks.map(t=>t.status),['blocked','blocked']);assert.equal(r.tasks[1].result,null);
 }
 const w=sourceFootprintWorkspace();w.tasks[0].input.sourceFootprint.annotationAreaM2=18;const r=await runDesignProduction(w,time);
 assert.deepEqual(r.tasks.map(t=>t.status),['requires-correction','blocked']);near(r.tasks[0].result.results.rooms[0].measuredAreaM2,15);assert.equal(r.tasks[0].result.results.rooms[0].areaM2,null);
});


test('bounded production batch executes a cross-catalog dependency with unchanged legacy digests and exact scope',async()=>{
 const w=createDesignProduction(),producer=rcTask('producer'),consumer=rcTask('consumer');
 consumer.bindings=[fromTask(['momentDesignKNm'],'producer',['results','selected','capacityKNm'],'kN·m')];
 const original={...w,tasks:[consumer,producer]},legacy=await runDesignProduction(original,time);reviewed(original,legacy,'consumer');
 const fillers=Array.from({length:63},(_,i)=>({...rcTask('unselected-'+i),enabled:false}));
 const catalog={...original,tasks:[consumer,...fillers,producer]},before=structuredClone(catalog);
 assert.throws(()=>normalizeDesignProduction(catalog),/超限/);
 const preview=await prepareProductionTaskBatch(catalog,['consumer']);assert.equal(preview.receipt.catalogTaskCount,65);assert.deepEqual(preview.receipt.selectedTaskIds,['consumer']);assert.deepEqual(preview.receipt.dependencyOnlyTaskIds,['producer']);assert.equal(preview.receipt.excludedTaskIds.length,63);assert.equal(preview.receipt.completeCatalogScope,false);
 const execution=await runProductionTaskBatch(catalog,['consumer'],{...time,expectedCatalogSHA256:preview.receipt.catalogSHA256,expectedSelectionSHA256:preview.receipt.selectionSHA256});
 assert.deepEqual(catalog,before);assert.deepEqual(execution.report.tasks,legacy.tasks);assert.equal(execution.report.reviews[0].status,'current-record');assert.equal(execution.receipt.workspaceSHA256,execution.report.workspaceSHA256);assert.match(execution.receipt.reportSHA256,/^[a-f0-9]{64}$/);assert.equal(execution.report.readyForConstruction,false);
 const changed=structuredClone(catalog);changed.tasks[1].title='Changed unselected task';await assert.rejects(runProductionTaskBatch(changed,['consumer'],{...time,expectedCatalogSHA256:preview.receipt.catalogSHA256,expectedSelectionSHA256:preview.receipt.selectionSHA256}),/已变更/);
 await assert.rejects(runProductionTaskBatch(catalog,['producer'],{...time,expectedCatalogSHA256:preview.receipt.catalogSHA256,expectedSelectionSHA256:preview.receipt.selectionSHA256}),/选择已变更/);
 const failed=structuredClone(catalog);failed.tasks.at(-1).enabled=false;const p=await prepareProductionTaskBatch(failed,['consumer']);const f=await runProductionTaskBatch(failed,['consumer'],{...time,expectedCatalogSHA256:p.receipt.catalogSHA256,expectedSelectionSHA256:p.receipt.selectionSHA256});assert.equal(taskBy(f.report,'consumer').status,'blocked');assert.equal(taskBy(f.report,'consumer').result,null);
});

test('bounded production batch refuses invalid unselected tasks, cycles, missing dependencies and oversize closures',async()=>{
 const w=createDesignProduction();w.tasks=Array.from({length:65},(_,i)=>rcTask('t-'+i));
 for(let i=1;i<w.tasks.length;i++)w.tasks[i].dependsOn=['t-'+(i-1)];
 assert.equal((await prepareProductionTaskBatch(w,['t-63'])).workspace.tasks.length,PRODUCTION_TASK_BATCH_LIMIT);
 await assert.rejects(prepareProductionTaskBatch(w,['t-64']),/闭包超过/);
 await assert.rejects(prepareProductionTaskBatch(w,['missing']),/不存在/);
 await assert.rejects(prepareProductionTaskBatch(w,['t-0','t-0']),/重复/);
 await assert.rejects(prepareProductionTaskBatch(w,[]),/至少/);
 const cycle=structuredClone(w);cycle.tasks[0].dependsOn=['t-64'];await assert.rejects(prepareProductionTaskBatch(cycle,['t-0']),/环/);
 const bad=structuredClone(w);bad.tasks[64].dependsOn=['missing'];await assert.rejects(prepareProductionTaskBatch(bad,['t-0']),/依赖无效/);
 const invalid=structuredClone(w);invalid.tasks[64].toolId='unknown-tool';await assert.rejects(prepareProductionTaskBatch(invalid,['t-0']),/尚未实现/);
 const dup=structuredClone(w);dup.tasks[64].id='t-0';await assert.rejects(prepareProductionTaskBatch(dup,['t-0']),/重复/);
 const over=structuredClone(w);over.tasks=Array.from({length:513},(_,i)=>rcTask('t-'+i));await assert.rejects(prepareProductionTaskBatch(over,['t-0']),/超限/);
});

const ventilationBindingFields=[['occupants',2,'人'],['areaM2',20,'m²'],['personRateLSPerPerson',5,'L/(s·人)'],['areaRateLSPerM2',.5,'L/(s·m²)'],['personRateSource','Synthetic person rate reference','text'],['areaRateSource','Synthetic area rate reference','text'],['combination','sum','text']];
const ventilationBindingTime={createdAt:'2026-12-19T00:00:00.000Z'};
function ventilationBindingExample(){const w=createDesignProduction();const t=createProductionTask('hvac.ventilation-demand',{taskId:'synthetic-vent'});t.input={basis:{source:'Independent synthetic arithmetic control'}};t.basis={status:'provisional',source:'Independent synthetic arithmetic control'};for(const [id,value,unit] of ventilationBindingFields){t.input[id]=null;t.bindings.push({targetPath:[id],source:{kind:'parameter',id},targetUnit:unit});w.parameters.push({id,label:id,discipline:'hvac',kind:typeof value==='number'?'number':'string',unit,value,status:'provisional',source:'Synthetic control; not a regulatory rate',confirmedBy:'',note:''});}w.tasks=[t];return w;}
test('ventilation explicit text parameter bindings preserve rule and sources, recompute and isolate missing evidence',async()=>{const w=ventilationBindingExample();for(const [id,,unit] of ventilationBindingFields)assert.equal(productionInputUnit('hvac.ventilation-demand',[id]),unit);let r=await runDesignProduction(w,ventilationBindingTime);assert.equal(r.tasks[0].status,'calculated',r.tasks[0].error?.message);assert.equal(r.tasks[0].result.results.results.outdoorAirLS,20);assert.equal(r.tasks[0].usedParameters.length,7);const old=r.tasks[0].resultSHA256;const changed=structuredClone(w);changed.revision++;changed.parameters.find(x=>x.id==='combination').value='maximum';r=await runDesignProduction(changed,ventilationBindingTime);assert.equal(r.tasks[0].result.results.results.outdoorAirLS,10);assert.notEqual(r.tasks[0].resultSHA256,old);for(const id of ['personRateSource','areaRateSource','combination']){const missing=structuredClone(w);const p=missing.parameters.find(x=>x.id===id);p.value=null;p.status='missing';p.source='';const v=await runDesignProduction(missing,ventilationBindingTime);assert.equal(v.tasks[0].status,'blocked');assert.match(v.tasks[0].error.message,/缺少参数/);assert.equal(v.tasks[0].result,null);}const wrong=structuredClone(w);wrong.parameters.find(x=>x.id==='combination').value='guess';r=await runDesignProduction(wrong,ventilationBindingTime);assert.notEqual(r.tasks[0].status,'calculated');assert.equal(r.tasks[0].result,null);const wrongUnit=structuredClone(w);wrongUnit.parameters.find(x=>x.id==='combination').unit='m';wrongUnit.tasks[0].bindings.find(x=>x.source.id==='combination').targetUnit='m';r=await runDesignProduction(wrongUnit,ventilationBindingTime);assert.equal(r.tasks[0].status,'blocked');assert.match(r.tasks[0].error.message,/单位/);assert.equal(r.engineeringApproved,false);});

const thermalBindingFields=[['indoorTemperatureC',24,'°C'],['envelope',[{id:'synthetic-wall',areaM2:10,uValueWPerM2K:2,adjacentTemperatureC:34,source:'Synthetic boundary'}],'json'],['gains',[{id:'solar',kind:'solar',sensibleW:100,source:'Synthetic gain'},{id:'internal',kind:'internal',sensibleW:200,source:'Synthetic gain'}],'json'],['outdoorAir',{flowM3S:.1,temperatureC:34,densityKgM3:1.2,specificHeatJPerKgK:1000,source:'Synthetic air'},'json']];
function thermalBindingExample(){const w=createDesignProduction();const t=createProductionTask('hvac.sensible-room-balance',{taskId:'synthetic-thermal'});t.input={basis:{source:'Independent synthetic arithmetic control'}};t.basis={status:'provisional',source:'Independent synthetic arithmetic control'};for(const [id,value,unit] of thermalBindingFields){t.input[id]=null;t.bindings.push({targetPath:[id],source:{kind:'parameter',id},targetUnit:unit});w.parameters.push({id,label:id,discipline:'hvac',kind:typeof value==='number'?'number':'json',unit,value,status:'provisional',source:'Synthetic control; not design conditions',confirmedBy:'',note:''});}w.tasks=[t];return w;}
test('whole thermal condition bindings require actual complete input, preserve sources and recompute',async()=>{const w=thermalBindingExample();for(const [id,,unit] of thermalBindingFields)assert.equal(productionInputUnit('hvac.sensible-room-balance',[id]),unit);let r=await runDesignProduction(w,time);assert.equal(r.tasks[0].status,'calculated',r.tasks[0].error?.message);const q=r.tasks[0].result.results.results;near(q.netSensibleW,1700);near(q.envelopeSensibleW,200);near(q.outdoorAir.sensibleW,1200);assert.equal(q.envelope[0].source,'Synthetic boundary');assert.equal(r.tasks[0].usedParameters.length,4);const old=r.tasks[0].resultSHA256;const changed=structuredClone(w);changed.revision++;changed.parameters.find(p=>p.id==='envelope').value[0].adjacentTemperatureC=14;r=await runDesignProduction(changed,time);assert.equal(r.tasks[0].status,'calculated');near(r.tasks[0].result.results.results.netSensibleW,1300);assert.notEqual(r.tasks[0].resultSHA256,old);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);});
test('whole thermal condition bindings isolate missing, malformed and mis-unit conditions',async()=>{for(const id of thermalBindingFields.map(f=>f[0])){const w=thermalBindingExample(),p=w.parameters.find(x=>x.id===id);p.value=null;p.status='missing';const r=await runDesignProduction(w,time);assert.equal(r.tasks[0].status,'blocked');assert.match(r.tasks[0].error.message,/缺少参数/);assert.equal(r.tasks[0].result,null);}for(const [id,value] of [['envelope',[]],['envelope',[{id:'a',areaM2:10,uValueWPerM2K:2,adjacentTemperatureC:34,source:''}]],['gains',{}],['outdoorAir',{flowM3S:0}],['outdoorAir',{...thermalBindingFields[3][1],densityKgM3:0}]]){const w=thermalBindingExample();w.parameters.find(p=>p.id===id).value=value;const r=await runDesignProduction(w,time);assert.notEqual(r.tasks[0].status,'calculated');assert.equal(r.tasks[0].result,null);}const wrong=thermalBindingExample();wrong.parameters.find(p=>p.id==='envelope').unit='m²';wrong.tasks[0].bindings.find(b=>b.source.id==='envelope').targetUnit='m²';const r=await runDesignProduction(wrong,time);assert.equal(r.tasks[0].status,'blocked');assert.match(r.tasks[0].error.message,/单位/);});

import {createBuildingProject,normalizeBuildingProject} from '../dist/core/building-project.js';
import {emptyBimData} from '../dist/core/bim-schema.js';
import {hashJSON} from '../dist/core/production-data.js';
const S='Public synthetic engineering assumptions';
async function roomMepFixture(n,width,depth){
 let p=createBuildingProject({floorCount:n,width,depth});p.schemaVersion=2;p.bim=emptyBimData();
 p.bim.systems.push({id:'D',name:'Drain',discipline:'plumbing',description:S});
 const b=p.buildings[0],nodes=[],pipes=[],hydraulics=[];
 for(const [i,l] of p.levels.entries()){
  const k='P'+i,a='A'+i,o='O'+i;
  p.bim.elements.push({id:k,name:k,systemId:'D',levelId:l.id,category:'pipe',geometry:{kind:'segment',section:'circle',start:[1,2,.2],end:[11,2,.1],diameter:.22,wallThickness:.01}});
  nodes.push({nodeId:a,buildingId:b.id,positionM:[b.x+1,b.y+2,l.elevation+.2],kind:'junction',source:S},{nodeId:o,buildingId:b.id,positionM:[b.x+11,b.y+2,l.elevation+.1],kind:'outlet',source:S});
  pipes.push({objectId:k,from:a,to:o,direction:'start-to-end',geometrySource:S,serviceSource:S});
  hydraulics.push({objectId:k,manningN:.013,roughnessSource:S,maxFillRatio:.5,fillLimitSource:S});
 }
 p=normalizeBuildingProject(p);
 const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
 const rooms=p.spaces.map((r,i)=>({spaceId:r.id,terminalId:'T'+i,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'outside',conductanceWK:40+i,temperatureC:34,source:S}],internalSensibleW:400,moistureKgS:.0003,loadSource:S,minimumSupplyM3S:.04,minimumSupplySource:S,mappingSource:S}));
 const drains=p.spaces.map(r=>({spaceId:r.id,levelId:r.levelId,applicability:'required',nodeId:'A'+p.levels.findIndex(l=>l.id===r.levelId),flowM3s:.0001,confirmed:true,source:S}));
 return {project:p,expectedProjectSHA256:await hashJSON(p),hvacConditions:[{conditionId:'base',conditionSource:S,supply,rooms}],drainage:{topology:{source:S,endpointToleranceM:1e-6,nodes,pipes},conditions:[{conditionId:'base',conditionSource:S,rooms:drains,otherInflows:nodes.map(n=>({nodeId:n.nodeId,flowM3s:0,confirmed:true,source:S})),hydraulics}]}};
}

for(const [n,width,depth] of [[2,28,18],[4,34,21]])test(`room MEP workbench ${n} floors: current binding and isolated re-run`,async()=>{
 const x=await roomMepFixture(n,width,depth),w=createDesignProduction({project:x.project}),t=createProductionTask('plumbing.room-mep-coverage.bim',{taskId:'room-mep',project:w.project});
 t.input={...x,project:null};w.tasks=[t];const a=await runDesignProduction(w,time),r=a.tasks[0];assert.equal(r.status,'requires-correction');const c=r.result.results.conditions[0],count=x.project.spaces.length;assert.equal(c.coverage.hvacCandidates,count);assert.equal(c.coverage.drainagePathsCalculated,count);assert.equal(r.result.tables[0].rows.length,count);assert.equal(r.result.engineeringApproved,false);
 for(const [i,row] of c.roomRows.entries())assert.ok(Math.abs(row.sensibleW-(720+8*i))<1e-9);
 w.reviews=[{id:'room-mep-review',taskId:t.id,role:'checker',reviewer:'Synthetic record',date:time.createdAt,decision:'accepted',resultSHA256:r.resultSHA256,note:'Not formal approval'}];
 const original=structuredClone(w),next=structuredClone(w);next.tasks[0].input.hvacConditions[0].rooms[0].internalSensibleW+=100;
 const z=await runDesignProduction(next,time);assert.equal(z.reviews[0].status,'stale-record');assert.equal(z.tasks[0].result.results.conditions[0].roomRows[0].sensibleW,c.roomRows[0].sensibleW+100);assert.deepEqual(z.tasks[0].result.results.conditions[0].roomRows.slice(1),c.roomRows.slice(1));assert.deepEqual(w,original);
 const bad=structuredClone(w);bad.tasks[0].spaceIds.pop();assert.equal((await runDesignProduction(bad,time)).tasks[0].status,'blocked');
 const stale=structuredClone(w);stale.tasks[0].input.expectedProjectSHA256='0'.repeat(64);assert.equal((await runDesignProduction(stale,time)).tasks[0].status,'blocked');
 const missing=structuredClone(w);delete missing.tasks[0].input.hvacConditions[0].rooms[0].boundaries;const m=await runDesignProduction(missing,time);assert.equal(m.tasks[0].result.results.conditions[0].roomRows[0].sensibleW,null);assert.deepEqual(m.tasks[0].result.results.conditions[0].roomRows.slice(1),c.roomRows.slice(1));
 console.log(JSON.stringify({n,count,base:c.coverage,unchanged:count-1}));
});

for(const [n,width,depth] of [[2,28,18],[1,34,21]])test(`room MEP service archive ${n} floors: power and native files`,async()=>{
 const {listMepSystemDesignTools}=await import('../dist/core/mep-system-design.js');
 const {buildingProjectKey}=await import('../dist/core/building-project.js');
 const {receiveStageDelivery}=await import('../dist/core/project-delivery/stage-receipt.js');
 const {buildRoomMepCoverage}=await import('../dist/core/plumbing/room-mep-coverage.js');
 const {readStageDeliveryMembers}=await import('../dist/core/project-intake-archive.js');
 const {createDesignArchive}=await import('../dist/core/bim-exchange.js');
 const {sha256,json}=await import('../dist/core/production-data.js');
 const x=await roomMepFixture(n,width,depth),p=x.project;
 p.bim.systems.push({id:'ROOM-PWR',name:'Room electrical scenario',discipline:'electrical',description:S});
 const distributionInput=structuredClone(listMepSystemDesignTools().find(t=>t.id==='electrical.distribution-tree').inputExample);
 distributionInput.source.phase=n===2?'single-phase':'three-phase-balanced';distributionInput.source.voltageV=n===2?230:400;
 for(const c of distributionInput.circuits)c.loads=[];
 const roomServices=p.spaces.map((r,i)=>{const equipmentId='EQ-PWR-'+i,loadId='LD-PWR-'+i;
  p.bim.elements.push({id:equipmentId,name:equipmentId,category:'equipment',systemId:'ROOM-PWR',levelId:r.levelId,phase:'new',geometry:{kind:'box',x:r.x+r.width/2-.1,y:r.y+r.depth/2-.1,z:.2,width:.2,depth:.2,height:.1,rotation:0}});
  distributionInput.circuits[1+i%2].loads.push({id:loadId,name:loadId,installedRealPowerW:100+10*i,coincidentFactor:.5,powerFactor:1,reactiveMode:'lagging',source:S});
  return {spaceId:r.id,applicability:'required',source:S,bindings:[{equipmentId,loadId,source:S}]};});
 x.project=normalizeBuildingProject(p);x.expectedProjectSHA256=await hashJSON(x.project);
 x.powerConditions=[{conditionId:'base',conditionSource:S,systemId:'ROOM-PWR',systemSource:S,roomServices,distributionInput,backgroundLoads:[]}];
 const w=createDesignProduction({project:x.project}),t=createProductionTask('plumbing.room-mep-coverage.bim',{taskId:'room-mep',project:w.project});
 assert.ok(Object.hasOwn(t.input,'powerConditions')&&Object.hasOwn(t.input,'openingConditions'));
 t.input={...x,project:null};w.tasks=[t];const a=await runDesignProduction(w,time),r=a.tasks[0];assert.equal(r.status,'requires-correction',r.error?.message);
 const c=r.result.results.conditions[0],count=p.spaces.length,expected=50*count+2.5*count*(count-1);
 assert.equal(c.coverage.powerMappedRooms,count);near(c.roomRows.reduce((v,r)=>v+r.powerRealW,0),expected);
 const native=await buildRoomMepCoverage(x),actual=r.result.results.serviceFiles;assert.equal(actual.length,native.files.length);
 for(const f of native.files)assert.deepEqual(actual.find(v=>v.name===f.name),{...f,sha256:await sha256(f.content)});
 const sys=JSON.parse(actual.find(f=>f.name==='power-1-system.json').content);near(sys.results.source.realPowerW,expected);near(sys.results.source.currentA,expected/(n===2?230:400*Math.sqrt(3)));
 assert.equal(r.result.tables[0].rows[0].powerRealW,50);
 const next=structuredClone(w);next.tasks[0].input.powerConditions[0].distributionInput.circuits[1].loads[0].installedRealPowerW+=20;
 w.reviews=[{id:'mep-review',taskId:t.id,role:'checker',reviewer:'Synthetic record',date:time.createdAt,decision:'accepted',resultSHA256:r.resultSHA256,note:'Not formal approval'}];next.reviews=structuredClone(w.reviews);
 const z=await runDesignProduction(next,time);assert.equal(z.reviews[0].status,'stale-record');assert.deepEqual(z.tasks[0].result.results.conditions[0].roomRows.slice(1),c.roomRows.slice(1));near(z.tasks[0].result.results.conditions[0].roomRows[0].powerRealW,60);
 const missing=structuredClone(w);missing.tasks[0].input.powerConditions[0].roomServices.shift();const m=(await runDesignProduction(missing,time)).tasks[0].result.results.conditions[0];assert.equal(m.roomRows[0].powerRealW,null);assert.deepEqual(m.roomRows.slice(1),c.roomRows.slice(1));
 const normalized=normalizeDesignProduction(w),model=normalized.project,baseline={format:'tensorarchitect-project-production-baseline',schemaVersion:1,scope:'project-stage-delivery',project:{id:'SYNTHETIC-PLATFORM',name:'Synthetic MEP archive',revision:1,sha256:await hashJSON({synthetic:true})},model:{documentId:'SYNTHETIC-DOCUMENT',revision:1,sha256:await sha256(JSON.stringify(model)),modelId:model.id,modelRevision:model.revision,projectKey:buildingProjectKey(model),included:true},production:{revision:1,sha256:await hashJSON({synthetic:true,normalized}),workspaceSHA256:await hashJSON(normalized)},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 const delivery=await createProductionDelivery(w,{...time,projectBaseline:baseline}),members=await readStageDeliveryMembers(delivery.bytes),stem='tasks/room-mep/room-mep-service/';
 for(const f of actual)assert.deepEqual(members.get(stem+f.name),encode.encode(f.content));
 const received=await receiveStageDelivery(delivery.bytes,{expectedSHA256:delivery.zipSHA256});assert.equal(received.engineeringApproved,false);
 // Coherently rehash an altered native file; reject despite a self-consistent outer directory.
 const manifest=JSON.parse(decode.decode(members.get('manifest.json'))),index=JSON.parse(decode.decode(members.get('delivery-index.json'))),target=stem+'power-1-system.json';
 const replace=async(name,value)=>{const bytes=encode.encode(value);members.set(name,bytes);for(const rows of [manifest.files,index.files]){const row=rows.find(f=>f.name===name);if(row){row.bytes=bytes.length;row.sha256=await sha256(bytes);}}};
 await replace(target,decode.decode(members.get(target))+' ');await replace('delivery-index.json',json(index));members.set('manifest.json',encode.encode(json(manifest)));
 await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...members].map(([name,content])=>({name,content})))),/房间机电专业文件复算不符/);
 console.log(JSON.stringify({n,count,powerW:expected,files:actual.length,dxf:actual.filter(f=>f.name.endsWith('.dxf')).length,archiveFiles:delivery.files.length,unchanged:count-1}));
});
