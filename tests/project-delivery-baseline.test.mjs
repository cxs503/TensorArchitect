import './project-delivery/frozen-drawing-family-diff.test.mjs';
import './project-delivery/surface-footing-stage.test.mjs';
import './project-delivery/room-mep-opening-archive.test.mjs';
import './project-delivery/task-binding-receipt.test.mjs';
import '../scripts/project-acceptance/test-slab-penetration-drawing.mjs';
import '../scripts/project-acceptance/test-slab-opening-candidate.mjs';
import '../scripts/project-acceptance/test-slab-opening-finish.mjs';
import './project-delivery/slab-opening-workbench.test.mjs';
import './project-delivery/combined-budget-full-replay.test.mjs';
import './project-delivery/native-cross-discipline-budget.test.mjs';
import './project-delivery/mapped-pipe-stage.test.mjs';
import './project-delivery/current-finish-archive.test.mjs';
import './project-delivery/drawing-register.test.mjs';
import './structural-detailing/rc-shared-joint-review.test.mjs';
import {reviewProductionDelivery,compareDeliveryReviews} from '../dist/core/project/delivery-review.js';
import {createWholeBuildingReview} from '../dist/project/whole-building-ui.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {IDBFactory} from 'fake-indexeddb';
import * as production from '../dist/core/design-production.js';
import {createBuildingProject,buildingProjectKey} from '../dist/core/building-project.js';
import {openBuildingLibrary} from '../dist/core/building-library.js';
import {openPlatformProjectLibrary} from '../dist/core/platform-project.js';
import {createDesignArchive, readBCFArchive} from '../dist/core/bim-exchange.js';
import {createProductionController,createProductionProjectStore,attachProductionProjectModel,rebindCurrentProductionModel,exportCurrentProjectProduction} from '../dist/design-production-ui.js';
import {captureProductionBaseline,validateProductionBaseline,assertProductionBaselineCurrent,createProductionDeliveryIndex,productionDeliveryIndexHTML} from '../dist/core/project-delivery/production-baseline.js';

import {receiveStageDelivery} from '../dist/core/project-delivery/stage-receipt.js';

const options={createdAt:'2026-12-09T08:00:00.000Z'},sha=value=>createHash('sha256').update(value).digest('hex'),decode=new TextDecoder();
async function fixture(t,{withModel=true}={}){
 const indexedDB=new IDBFactory(),building=await openBuildingLibrary({indexedDB}),platform=await openPlatformProjectLibrary({indexedDB});
 t.after(()=>{building.close();platform.close();});
 const model=withModel?await building.create(createBuildingProject()):null;
 const project=model?await platform.ensureProjectForAlias({kind:'building',id:model.id,scope:'local'},{name:'交付关联验证'}):await platform.create({name:'独立任务阶段成果'});
 let workspace=production.createDesignProduction({name:project.name});
 if(model)workspace=attachProductionProjectModel(workspace,model,{projectId:project.id});
 workspace.tasks=[production.createProductionTask('plumbing.pump-input-power',{taskId:'pump',project:model?.project??null,example:true})];
 const controller=createProductionController();controller.load(workspace);await controller.run(options);
 const store=createProductionProjectStore(platform,project.id);await store.load();await store.save(controller.session());
 const f={indexedDB,building,platform,model,project,store,controller,selectedBuildingId:model?.id??null};
 f.readCurrent=async()=>({platformProject:await platform.get(project.id),selectedBuildingId:f.selectedBuildingId,buildingRecord:f.selectedBuildingId?await building.get(f.selectedBuildingId):null,productionRecord:await platform.getWorkspace(project.id,'production')});
 f.saveCurrent=()=>store.save(f.controller.session());
 f.baseline=async()=>captureProductionBaseline({...await f.readCurrent(),workspace:f.controller.state().workspace});
 f.export=()=>exportCurrentProjectProduction(f.controller,{readCurrent:f.readCurrent,saveCurrent:f.saveCurrent,options});
 return f;
}

test('project delivery freezes actual library revisions and exposes only files actually generated in that export',async t=>{
 const f=await fixture(t),packet=await f.export(),archive=await readBCFArchive(packet.bytes),baseline=JSON.parse(decode.decode(archive.get('project-baseline.json'))),index=JSON.parse(decode.decode(archive.get('delivery-index.json')));
 assert.equal(baseline.project.id,f.project.id);assert.equal(baseline.model.documentId,f.model.id);assert.equal(baseline.model.sha256,f.model.sha256);assert.equal(baseline.production.revision,2);
 assert.equal(baseline.production.sha256,(await f.platform.getWorkspace(f.project.id,'production')).sha256);
 assert.equal(baseline.production.workspaceSHA256,packet.report.workspaceSHA256);
 assert.equal(packet.manifest.projectBaseline.sha256,sha(archive.get('project-baseline.json')));
 assert.equal(index.baselineSHA256,packet.manifest.projectBaseline.sha256,'index and manifest identify the same actual baseline file bytes');
 assert.equal(index.tasks.length,1);assert.equal(index.tasks[0].status,'calculated');assert.equal(index.tasks[0].resultUse,'stage-result');assert.ok(index.tasks[0].drawings.length>0);
 assert.ok(index.models.some(model=>model.name.endsWith('.ifc')));assert.ok(index.models.every(model=>model.role==='source-model-coordination'));
 assert.equal(index.cad.conversionPerformed,false);assert.equal(index.readyForConstruction,false);assert.equal(index.engineeringApproved,false);
 for(const file of index.files){assert.ok(archive.has(file.name),file.name);assert.equal(sha(archive.get(file.name)),file.sha256);assert.equal(archive.get(file.name).length,file.bytes);}
 for(const file of packet.manifest.files){assert.ok(archive.has(file.name));assert.equal(sha(archive.get(file.name)),file.sha256);}
 for(const task of index.tasks){assert.ok(archive.has(task.execution));assert.ok(archive.has(task.calculationBook));for(const drawing of task.drawings){assert.ok(archive.has(drawing.dxf));assert.ok(archive.has(drawing.svg));}}
 assert.match(decode.decode(archive.get('delivery-index.html')),/交付关联验证/);
 assert.equal((await f.building.get(f.model.id)).revision,1,'export never changes the source model');
});

test('full model content SHA catches provenance-only changes excluded from the calculation model key',async t=>{
 const f=await fixture(t),changed=structuredClone(f.model.project);changed.provenance.note+='；新增资料来源说明';
 assert.equal(buildingProjectKey(changed),buildingProjectKey(f.model.project));
 await f.building.save(f.model.id,changed,{expectedRevision:1});
 await assert.rejects(f.export(),error=>error.code==='STALE_PROJECT_MODEL');
 assert.equal(f.controller.state().workspace.project.provenance.note,f.model.project.provenance.note,'old input is retained, never silently replaced');
 assert.equal((await f.platform.getWorkspace(f.project.id,'production')).payload.workspace.project.provenance.note,f.model.project.provenance.note);
});

test('foreign or ambiguous models cannot be accepted by matching names or model content',async t=>{
 const f=await fixture(t),other=await f.building.create(f.model.project),records=await f.readCurrent();
 await assert.rejects(captureProductionBaseline({...records,workspace:f.controller.state().workspace,buildingRecord:other}),error=>error.code==='PROJECT_MODEL_MISMATCH');
 await assert.rejects(captureProductionBaseline({...records,workspace:f.controller.state().workspace,selectedBuildingId:other.id,buildingRecord:other}),error=>error.code==='PROJECT_MODEL_MISMATCH');
 await f.platform.linkAlias(f.project.id,{kind:'building',id:other.id,scope:'local'},{expectedRevision:f.project.revision});
 await assert.rejects(captureProductionBaseline({...await f.readCurrent(),workspace:f.controller.state().workspace,selectedBuildingId:null}),error=>error.code==='AMBIGUOUS_MODEL');
});

test('a different selected document in the same project invalidates the baseline even when model bytes are identical',async t=>{
 const f=await fixture(t),other=await f.building.create(f.model.project);
 await f.platform.linkAlias(f.project.id,{kind:'building',id:other.id,scope:'local'},{expectedRevision:f.project.revision});
 const baseline=await f.baseline();f.selectedBuildingId=other.id;
 assert.equal(other.sha256,f.model.sha256);
 await assert.rejects(assertProductionBaselineCurrent(baseline,{...await f.readCurrent(),workspace:f.controller.state().workspace}),error=>error.code==='DELIVERY_BASELINE_CHANGED');
});

test('editing any saved input, source, parameter or review scope invalidates the production baseline',async t=>{
 const f=await fixture(t),baseline=await f.baseline(),original=f.controller.state().workspace;
 for(const change of [
  w=>w.tasks[0].input.totalHeadM=27,
  w=>w.sources[0].note+=' updated source evidence',
  w=>w.requiredDisciplines=['plumbing'],
  w=>w.parameters.push({id:'basis',label:'设计来源',discipline:'plumbing',kind:'number',unit:'m',value:20,status:'provisional',source:'当前试验来源',confirmedBy:'',note:''}),
  w=>w.reviews.push({id:'review',taskId:'pump',role:'checker',reviewer:'软件测试记录人',date:options.createdAt,decision:'changes-requested',resultSHA256:'a'.repeat(64),note:'待补依据'}),
 ]){const edited=structuredClone(original);change(edited);await assert.rejects(validateProductionBaseline(edited,baseline),error=>error.code==='STALE_PRODUCTION_BASELINE');}
 assert.deepEqual(f.controller.state().workspace,original);
});

test('corrupt stored bytes, foreign production snapshots and unfinished drafts fail before file generation',async t=>{
 const f=await fixture(t),records=await f.readCurrent(),workspace=f.controller.state().workspace;
 const corrupt=structuredClone(records.productionRecord);corrupt.payload.workspace.name='tampered';
 await assert.rejects(captureProductionBaseline({...records,workspace,productionRecord:corrupt}),error=>error.code==='CORRUPT_PRODUCTION_SNAPSHOT');
 await assert.rejects(captureProductionBaseline({...records,workspace,productionRecord:{...records.productionRecord,projectId:'another-project'}}),error=>error.code==='PROJECT_WORKSPACE_MISMATCH');
 await assert.rejects(captureProductionBaseline({...records,workspace,buildingRecord:{...records.buildingRecord,sha256:'a'.repeat(64)}}),error=>error.code==='CORRUPT_MODEL_SNAPSHOT');
 f.controller.setJSON('task:pump:input','{unfinished',(w,value)=>w.tasks[0].input=value);await f.saveCurrent();
 await assert.rejects(f.baseline(),error=>error.code==='UNFINISHED_PRODUCTION');
 assert.equal(f.controller.state().invalidCount,1);
});

test('baseline rejects approval flags, unknown fields and forged model or workspace digests at the exporter boundary',async t=>{
 const f=await fixture(t),baseline=await f.baseline(),workspace=f.controller.state().workspace;
 for(const change of [b=>b.engineeringApproved=true,b=>b.readyForConstruction=true,b=>b.scope='construction-approved',b=>b.professionalSignoff=true,b=>b.model.sha256='a'.repeat(64),b=>b.production.workspaceSHA256='a'.repeat(64)]){
  const forged=structuredClone(baseline);change(forged);await assert.rejects(production.createProductionDelivery(workspace,{...options,projectBaseline:forged}));
 }
 const accessor=structuredClone(baseline);let invoked=false;Object.defineProperty(accessor,'readyForConstruction',{enumerable:true,get(){invoked=true;return false;}});
 await assert.rejects(validateProductionBaseline(workspace,accessor),/访问器/);assert.equal(invoked,false);
});

test('missing and failed tasks remain visible in a stage package without blocking unrelated calculated work',async t=>{
 const f=await fixture(t);
 f.controller.edit(w=>{w.tasks.push(production.createProductionTask('plumbing.pump-input-power',{taskId:'missing-pump'}));const failed=production.createProductionTask('structure.rc.rectangular-flexure',{taskId:'failed-member',example:true});failed.input.material.xiLimit=.01;w.tasks.push(failed);});
 await f.controller.run(options);const packet=await f.export(),index=packet.deliveryIndex;
 assert.equal(index.tasks.find(task=>task.id==='pump').status,'calculated');
 const missing=index.tasks.find(task=>task.id==='missing-pump');assert.equal(missing.status,'blocked');assert.equal(missing.calculationBook,null);assert.equal(missing.drawings.length,0);assert.equal(missing.resultUse,'diagnostic-or-pending');
 const failed=index.tasks.find(task=>task.id==='failed-member');assert.equal(failed.status,'requires-correction');assert.ok(failed.calculationBook);assert.equal(failed.resultUse,'diagnostic-or-pending');
 assert.ok(index.issues.length);assert.equal(index.readyForConstruction,false);
});

test('post-generation model changes prevent a result from being returned for download',async t=>{
 const f=await fixture(t),workspace=f.controller.state().workspace;
 f.controller=createProductionController({...production,createProductionDelivery:async(...args)=>{const packet=await production.createProductionDelivery(...args);const changed=structuredClone(f.model.project);changed.name+=' 新版';await f.building.save(f.model.id,changed,{expectedRevision:1});return packet;}});
 f.controller.load(workspace);await f.controller.run(options);
 await assert.rejects(f.export(),error=>error.code==='STALE_PROJECT_MODEL');
 assert.equal(f.controller.state().workspace.project.name,f.model.project.name);assert.equal(f.controller.state().exporting,false);
});

test('same-content concurrent production saves still change immutable revision and cancel the pending download',async t=>{
 const f=await fixture(t),workspace=f.controller.state().workspace;
 f.controller=createProductionController({...production,createProductionDelivery:async(...args)=>{const packet=await production.createProductionDelivery(...args);const another=createProductionProjectStore(f.platform,f.project.id);const session=await another.load();await another.save(session);return packet;}});
 f.controller.load(workspace);await f.controller.run(options);
 await assert.rejects(f.export(),error=>error.code==='DELIVERY_BASELINE_CHANGED');
 assert.equal((await f.platform.getWorkspace(f.project.id,'production')).revision,3);
 await assert.rejects(f.saveCurrent(),error=>error.code==='REVISION_CONFLICT','losing session cannot overwrite the newer input');
});

test('edits while final project snapshots are being checked never release the former generated package',async t=>{
 const f=await fixture(t);let reads=0;
 const readCurrent=async()=>{const result=await f.readCurrent();if(++reads===2)f.controller.edit(w=>w.name='交付核对中新增输入');return result;};
 await assert.rejects(exportCurrentProjectProduction(f.controller,{saveCurrent:f.saveCurrent,readCurrent,options}),/输入已变化/);
 assert.equal(f.controller.state().workspace.name,'交付核对中新增输入');assert.equal(f.controller.state().canExport,false);
});

test('explicitly rebinding and recalculating delivers the new source while retaining previous library versions',async t=>{
 const f=await fixture(t),changed=structuredClone(f.model.project);changed.name+=' 修订后';
 // Saving a library document increments its storage revision, not its engineering revision.
 const conflict=await f.building.save(f.model.id,changed,{expectedRevision:1});
 assert.equal(conflict.revision,2);assert.equal(conflict.project.revision,f.model.project.revision);
 const args={readSelection:()=>({projectId:f.project.id,buildingDocumentId:f.model.id}),loadProjectModel:()=>f.building.get(f.model.id)};
 const prior=f.controller.state(),session=f.controller.session();
 for(const taskIds of [null,['pump']]){
  await assert.rejects(rebindCurrentProductionModel(f.controller,{...args,taskIds}),/同一模型修订内容冲突/);
  assert.deepEqual(f.controller.session(),session);assert.deepEqual(f.controller.state(),prior);
 }
 // The actual building editor advances engineering revision for an ordinary design/name edit.
 changed.revision=f.model.project.revision+1;
 const next=await f.building.save(f.model.id,changed,{expectedRevision:2});
 assert.equal(next.project.revision,changed.revision);assert.equal(next.revision,3);
 const rebound=await rebindCurrentProductionModel(f.controller,args);assert.equal(rebound.discarded,false);
 await f.controller.run(options);
 const packet=await f.export();assert.equal(packet.projectBaseline.model.revision,3);assert.equal(packet.projectBaseline.model.sha256,next.sha256);assert.equal(packet.report.tasks[0].status,'calculated');
 assert.equal((await f.building.getRevision(f.model.id,1)).project.name,f.model.project.name);
 assert.equal((await f.building.getRevision(f.model.id,2)).sha256,conflict.sha256);
});

test('legacy independent exports are unchanged; bound independent work records that no BIM is included',async t=>{
 const f=await fixture(t,{withModel:false}),workspace=f.controller.state().workspace,legacy=await production.createProductionDelivery(workspace,options),bound=await f.export();
 assert.equal(legacy.projectBaseline,undefined);assert.ok(!legacy.files.some(file=>file.name==='project-baseline.json'));
 assert.equal(bound.projectBaseline.model,null);assert.equal(bound.deliveryIndex.models.length,0);assert.equal(bound.deliveryIndex.tasks[0].status,'calculated');
 for(const file of legacy.files.filter(file=>file.name!=='manifest.json')){const actual=bound.files.find(row=>row.name===file.name);assert.ok(actual);assert.deepEqual(actual.content,file.content,'existing source bytes preserved: '+file.name);}
 assert.equal(bound.files.length,legacy.files.length+3);
});

test('a project with a saved model may still export independent tasks without pretending to include its BIM',async t=>{
 const f=await fixture(t),workspace=production.createDesignProduction({name:f.project.name});workspace.tasks=[production.createProductionTask('plumbing.pump-input-power',{taskId:'independent',example:true})];f.controller.load(workspace);await f.controller.run(options);
 const packet=await f.export();assert.equal(packet.projectBaseline.model.documentId,f.model.id);assert.equal(packet.projectBaseline.model.included,false);assert.equal(packet.deliveryIndex.models.length,0);assert.equal(packet.report.tasks[0].association,'independent');
});

test('delivery index refuses nonexistent calculation books and escapes labels without making page-relative download links',async t=>{
 const f=await fixture(t,{withModel:false});f.controller.edit(w=>w.tasks[0].title='<img src=x onerror=alert(1)>');await f.controller.run(options);const packet=await f.export();
 const files=packet.files.filter(file=>!file.name.endsWith('/calculation-book.html')&&!file.name.startsWith('delivery-index.')&&file.name!=='manifest.json');
 await assert.rejects(createProductionDeliveryIndex({baseline:packet.projectBaseline,report:packet.report,sheets:packet.sheets,files,cadBatches:packet.cadBatches}),error=>error.code==='MISSING_DELIVERY_FILE');
 const inline=productionDeliveryIndexHTML(packet.deliveryIndex,{links:false});assert.doesNotMatch(inline,/<img|<a\b/);assert.match(inline,/&lt;img/);
});

test('stage delivery preserves competing and historical opinions and requests action only for current changes', async t => {
 const f = await fixture(t, {withModel: false});
 const resultSHA256 = f.controller.state().report.tasks[0].resultSHA256;
 const common = {taskId: 'pump', role: 'checker', reviewer: '复核人 <A>', date: options.createdAt, resultSHA256};
 const reviews = [
  {...common, id: 'old', resultSHA256: '0'.repeat(64), decision: 'changes-requested', note: '退回旧版'},
  {...common, id: 'fix', decision: 'changes-requested', note: '检查 <管径>, "20"\n见图二'},
  {...common, id: 'other', decision: 'accepted', note: '另一位的同版意见'},
  {...common, id: 'fix-two', decision: 'changes-requested', note: '=仅作为文字'},
 ];
 f.controller.edit(w => { w.reviews = reviews; });
 await f.controller.run(options);
 const packet = await f.export(), archive = await readBCFArchive(packet.bytes);
 const read = name => decode.decode(archive.get(name));
 const index = JSON.parse(read('delivery-index.json')), report = JSON.parse(read('production-report.json'));
 assert.deepEqual(index.reviews, report.reviews);
 assert.deepEqual(index.reviews.map(r => r.status), ['stale-record', 'current-record', 'current-record', 'current-record']);
 assert.deepEqual(index.issues.filter(i => i.kind === 'review-change-request').map(i => i.reviewId), ['fix', 'fix-two']);
 assert.equal(new Set(index.issues.filter(i => i.reviewId).map(i => i.id)).size, 2);
 assert.ok(index.reviews.every(r => r.professionalSignoff === false && r.identityVerified === false));
 assert.equal(index.engineeringApproved, false);
 assert.equal(index.readyForConstruction, false);
 assert.equal(index.tasks[0].resultSHA256, resultSHA256);
 for (const html of [read('delivery-index.html'), productionDeliveryIndexHTML(index, {links: false})]) {
  assert.match(html, /本版校审意见/);
  assert.match(html, /要求修改 2 条/);
  assert.match(html, /另一位的同版意见/);
  assert.match(html, /<details><summary>历史校审意见（1）<\/summary>[^]*退回旧版[^]*<\/details>/);
  assert.match(html, /检查 &lt;管径&gt;, &quot;20&quot;/);
  assert.doesNotMatch(html, /复核人 <A>/);
 }
 const csv = read('missing-and-review.csv');
 assert.match(csv, /"类型","专业","任务","参数","内容"/);
 assert.match(csv, /"review-change-request","plumbing","pump","","检查 <管径>, ""20""\n见图二","fix"/);
 assert.match(csv, /"historical-review","plumbing","pump","","退回旧版","old"/);
 assert.match(csv, /"current-review","plumbing","pump","","另一位的同版意见","other"/);
 assert.match(csv, /"'=仅作为文字"/);
 assert.equal(csv.split('"fix-two"').length - 1, 1);
 assert.ok(csv.includes(resultSHA256));
 const legacy = {...index}; delete legacy.reviews;
 assert.match(productionDeliveryIndexHTML(legacy), /production-report\.json/);
});

test('empty current review list remains explicit in an exported stage index', async t => {
 const f = await fixture(t, {withModel: false});
 const packet = await f.export();
 assert.deepEqual(packet.deliveryIndex.reviews, []);
 assert.match(productionDeliveryIndexHTML(packet.deliveryIndex), /本版暂无校审记录/);
});

test('the stage receiver matches the issued bytes, preserves a no-model delivery, and distinguishes an unchecked sender',async t=>{
 const f=await fixture(t,{withModel:false}),packet=await f.export();
 const receipt=await receiveStageDelivery(packet.bytes,{expectedSHA256:packet.zipSHA256.toUpperCase()});
 assert.equal(receipt.archiveSHA256,packet.zipSHA256);assert.equal(receipt.project.id,f.project.id);
 assert.equal(receipt.model,null);assert.equal(receipt.verification,'matched-issued-archive');
 assert.equal(receipt.tasks[0].resultSHA256,packet.report.tasks[0].resultSHA256);
 assert.equal(receipt.tasks[0].drawings.length,packet.sheets.length);assert.equal(receipt.professionalReceipt,false);
 assert.equal((await receiveStageDelivery(packet.bytes)).verification,'package-internally-consistent');
 await assert.rejects(receiveStageDelivery(packet.bytes,{expectedSHA256:'0'.repeat(64)}),/发布方/);
 f.controller.edit(w=>{w.tasks[0].enabled=false;});await f.controller.run(options);
 const changed=await f.export(),inactive=await receiveStageDelivery(changed.bytes,{expectedSHA256:changed.zipSHA256});
 assert.equal(inactive.tasks[0].status,'disabled');assert.equal(inactive.tasks[0].calculationBook,null);
 await assert.rejects(receiveStageDelivery(changed.bytes,{expectedSHA256:packet.zipSHA256}),/发布方/);
});

test('the receiver reads sheet and calculation input marks even when file inventories describe mixed revisions',async t=>{
 const f=await fixture(t),first=await f.export();
 f.controller.edit(w=>{w.tasks[0].input.totalHeadM+=1;});await f.controller.run(options);
 const second=await f.export(),actual=await receiveStageDelivery(second.bytes);
 assert.notEqual(first.report.tasks[0].inputSHA256,actual.tasks[0].inputSHA256);
 const sheet=actual.tasks[0].drawings[0],book=actual.tasks[0].calculationBook;
 for(const [file,message] of [[sheet.svg,/SVG/],[sheet.dxf,/DXF/],[book,/计算书/]]){
  const old=await readBCFArchive(first.bytes),mixed=await readBCFArchive(second.bytes);
  mixed.set(file.name,old.get(file.name));
  const index=JSON.parse(decode.decode(mixed.get('delivery-index.json')));
  const manifest=JSON.parse(decode.decode(mixed.get('manifest.json')));
  function update(rows,name){const entry=rows.find(f=>f.name===name);entry.bytes=mixed.get(name).length;entry.sha256=sha(mixed.get(name));}
  function write(name,value){mixed.set(name,new TextEncoder().encode(JSON.stringify(value,null,2)+'\n'));}
  update(index.files,file.name);write('delivery-index.json',index);
  update(manifest.files,file.name);update(manifest.files,'delivery-index.json');write('manifest.json',manifest);
  const zipped=createDesignArchive([...mixed].map(([name,content])=>({name,content})));
  await assert.rejects(receiveStageDelivery(zipped),message);
 }
});

test('whole-building inventory attaches to its saved model only, without an implicit solve',async t=>{
 const f=await fixture(t),read=async()=>({...await f.readCurrent(),projectId:f.project.id});
 const review=createWholeBuildingReview(f.controller,read),preview=await review.prepare();
 assert.equal(preview.report.status,'inventory');
 assert.equal(preview.report.cases.length,0);
 const attachment=review.capture();
 const exported=await exportCurrentProjectProduction(f.controller,{readCurrent:f.readCurrent,saveCurrent:f.saveCurrent,options:attachment.options});
 attachment.check(exported.projectBaseline);
 const receipt=await receiveStageDelivery(exported.bytes);
 const withAttachment=await reviewProductionDelivery(exported.bytes);
 const noAttachment=await production.createProductionDelivery(f.controller.state().workspace,{projectBaseline:exported.projectBaseline});
 const without=await reviewProductionDelivery(noAttachment.bytes);
 assert.equal(compareDeliveryReviews(withAttachment,without).wholeBuildingChange,'removed');
 assert.equal(compareDeliveryReviews(without,withAttachment).wholeBuildingChange,'added');
 assert.equal(compareDeliveryReviews(withAttachment,withAttachment).wholeBuildingChange,'unchanged');
 assert.equal(receipt.wholeBuilding.status,'inventory');
 assert.equal(receipt.wholeBuilding.caseCount,0);
 assert.ok(receipt.wholeBuilding.gapCount>0);
 assert.equal(receipt.wholeBuilding.wholeBuildingVerified,false);
 const changed=structuredClone(exported.projectBaseline);changed.model.revision++;
 assert.throws(()=>attachment.check(changed),/预览/);
 review.clear();
 assert.throws(()=>attachment.check(exported.projectBaseline),/失效/);
 assert.deepEqual(review.capture().options,{});
 await review.prepare();
 f.controller.edit(w=>w.name+=' V2');
 assert.throws(()=>review.capture(),/失效/);
});

test('same-byte document resave cancels an in-flight structural preview',async t=>{
 const f=await fixture(t);
 let n=0;
 const read=async()=>{
  if(++n===2)await f.building.save(f.model.id,f.model.project,{expectedRevision:1});
  return {...await f.readCurrent(),projectId:f.project.id};
 };
 const review=createWholeBuildingReview(f.controller,read);
 await assert.rejects(review.prepare(),/复算期间/);
 assert.deepEqual(review.capture().options,{});
});

test('frozen CAD transport rejects rehashed mixed-version batches and altered batch registers',async t=>{
 const f=await fixture(t,{withModel:false}),first=await f.export();
 f.controller.edit(w=>{w.tasks[0].input.totalHeadM+=1;});await f.controller.run(options);
 const second=await f.export(),actual=await receiveStageDelivery(second.bytes,{expectedSHA256:second.zipSHA256});
 const original=await readBCFArchive(second.bytes),older=await readBCFArchive(first.bytes);
 const read=(m,name)=>JSON.parse(decode.decode(m.get(name))),encode=x=>new TextEncoder().encode(JSON.stringify(x,null,2)+'\n');
 const batchIndex=read(original,'cad-batches/index.json'),batch=batchIndex.batches[0].name;
 assert.notEqual(sha(original.get(batch)),sha(older.get(batch)));
 assert.deepEqual(actual.cadTransport,{reconstructed:true,batchCount:batchIndex.batchCount,packagedDrawingCount:batchIndex.packagedDrawingCount,unconvertibleDrawingCount:batchIndex.unconvertibleDrawingCount,conversionPerformed:false,nativeInspectionPerformed:false});
 for(const variant of ['mixed-batch','index','issues']){
  const mixed=new Map(original),index=read(mixed,'delivery-index.json'),manifest=read(mixed,'manifest.json');
  const name=variant==='mixed-batch'?batch:variant==='index'?'cad-batches/index.json':'cad-batches/issues.json';
  if(variant==='mixed-batch')mixed.set(name,older.get(name));
  else if(variant==='index'){const wrong=structuredClone(batchIndex);wrong.batches[0].drawingIds[0]='unrelated-sheet';mixed.set(name,encode(wrong));}
  else mixed.set(name,encode([{id:'fake-issue',severity:'error'}]));
  const update=(rows,path)=>{const row=rows.find(f=>f.name===path);row.bytes=mixed.get(path).length;row.sha256=sha(mixed.get(path));};
  update(index.files,name);mixed.set('delivery-index.json',encode(index));update(manifest.files,name);update(manifest.files,'delivery-index.json');mixed.set('manifest.json',encode(manifest));
  const altered=createDesignArchive([...mixed].map(([name,content])=>({name,content})));
  await assert.rejects(receiveStageDelivery(altered),/CAD 分包/);
  await assert.rejects(receiveStageDelivery(altered,{expectedSHA256:second.zipSHA256}),/发布方/);
 }
 assert.equal((await receiveStageDelivery(first.bytes,{expectedSHA256:first.zipSHA256})).cadTransport.reconstructed,true);
});

import './project-delivery/native-mep-budget-stage.test.mjs';

import './project-delivery/terminal-type-quote-joint.test.mjs';
