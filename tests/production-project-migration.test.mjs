import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {IDBFactory} from 'fake-indexeddb';
import {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction,createProductionDelivery} from '../dist/core/design-production.js';
import {previewEngineeringMigration,applyEngineeringMigration,rollbackEngineeringMigration,engineeringProjectSnapshotSource} from '../dist/core/project-migration/engineering-production.js';
import {readEngineeringSource,verifyEngineeringImports} from '../dist/core/project-migration/engineering-evidence.js';
import {createProductionController,createProductionProjectStore,attachProductionProjectModel,openProductionStore} from '../dist/design-production-ui.js';
import {openPlatformProjectLibrary} from '../dist/core/platform-project.js';
import {buildingProjectKey} from '../dist/core/building-project.js';
import {readBCFArchive} from '../dist/core/bim-exchange.js';

const time='2026-12-09T02:00:00.000Z',options={createdAt:time},sha=value=>createHash('sha256').update(value).digest('hex');
const legacy=()=>JSON.parse(fs.readFileSync(new URL('../dist/examples/engineering-workspace.json',import.meta.url),'utf8'));
const sourceText=value=>'\n'+JSON.stringify(value,null,3)+'\n\n';
function target(name='合成目标生产项目'){
 const w=createDesignProduction({name});w.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'existing-pump',example:true})];return w;
}
async function migrate(source=legacy(),before=createDesignProduction()){
 const raw=sourceText(source),preview=await previewEngineeringMigration(raw,{target:before,sourceName:'synthetic-legacy.json',...options});
 return {raw,preview,...await applyEngineeringMigration(before,preview)};
}

test('migration preview is read-only and retains original dossier, checks, provenance and unknown fields',async()=>{
 const source=legacy(),before=target(),original=structuredClone(before);
 source.extraFutureField={inputId:'retained-unknown',history:[{status:'failed',error:'synthetic failed result retained'}]};
 source.dossier??={format:'tensorarchitect-project-dossier',documents:[]};
 source.dossier.vendorExtension={opaque:'kept verbatim'};
 source.dossier.documents.push({id:'synthetic-external-original',filename:'synthetic-plan.dwg',sha256:'a'.repeat(64),bytes:123,extension:{original:'retained'}});
 source.design.basis={status:'confirmed',source:'公开合成历史来源，非真实工程依据',confirmedBy:'合成确认记录人'};
 const raw=sourceText(source),preview=await previewEngineeringMigration(raw,{target:before,sourceName:'synthetic-legacy.json',...options});
 assert.deepEqual(before,original);assert.equal(preview.status,'ready');
 assert.equal(preview.record.sourceText,raw);assert.equal(preview.sourceSHA256,sha(raw));
 const snapshot=readEngineeringSource(preview.record.sourceText);
 assert.deepEqual(snapshot,source);assert.deepEqual(snapshot.dossier.vendorExtension,{opaque:'kept verbatim'});
 assert.equal(preview.record.report.numericChecksCount,source.design.numericChecks.length);
 assert.equal(preview.record.report.dossierDocumentCount,source.dossier.documents.length);
 assert.ok(preview.record.report.retainedOnly.some(row=>row.path==='/extraFutureField'));
 assert.ok(preview.record.report.retainedOnly.some(row=>row.path==='/dossier'));
 assert.ok(preview.record.report.retainedOnly.some(row=>row.path==='/design/basis/confirmedBy'));
 for(const mapping of preview.record.report.mappedJobs){const task=preview.workspace.tasks.find(row=>row.id===mapping.taskId);assert.equal(task.basis.status,'provisional');assert.equal(task.basis.source,source.design.basis.source);assert.equal(task.projectKey,source.design.projectKey);}
 assert.equal(preview.record.report.currentResultsImported,false);
});

test('confirmed import merges without overwriting colliding task IDs and repeats without duplicating input',async()=>{
 const source=legacy(),before=target();before.tasks[0].id=source.design.jobs[0].id;
 const existing=structuredClone(before.tasks[0]),first=await migrate(source,before),mapping=first.record.report.mappedJobs[0];
 assert.notEqual(mapping.taskId,mapping.jobId);assert.deepEqual(first.workspace.tasks.find(row=>row.id===existing.id),existing);
 assert.equal(first.workspace.tasks.length,before.tasks.length+source.design.jobs.length);
 const changed=structuredClone(first.workspace);changed.tasks[0].input.totalHeadM=37;changed.revision++;
 const replay=await previewEngineeringMigration(first.raw,{target:changed,...options});assert.equal(replay.status,'already-imported');
 const reapplied=await applyEngineeringMigration(changed,replay);assert.equal(reapplied.status,'already-imported');assert.deepEqual(reapplied.workspace,changed);
 assert.deepEqual(before.tasks,[existing]);
});

test('unsupported job extensions are retained and disabled; unavailable tools do not disappear from the source',async()=>{
 const source=legacy();source.design.jobs[0].futureBinding={dependsOn:'unknown-task'};
 source.design.jobs.push({id:'future-task',toolId:'unsupported.future.solver',input:{original:42},objectIds:[],spaceIds:[]});
 const result=await migrate(source),first=result.record.report.mappedJobs.find(row=>row.sourceIndex===0);
 assert.equal(first.status,'created-disabled');assert.equal(result.workspace.tasks.find(row=>row.id===first.taskId).enabled,false);
 assert.ok(result.record.report.retainedOnly.some(row=>row.path==='/design/jobs/0/futureBinding'));
 assert.ok(result.record.report.retainedOnly.some(row=>row.path==='/design/jobs/'+(source.design.jobs.length-1)&&/不支持/.test(row.reason)));
 assert.deepEqual(readEngineeringSource(result.record.sourceText).design.jobs,source.design.jobs);
 const report=await runDesignProduction(result.workspace,options);assert.equal(report.tasks.find(row=>row.id===first.taskId).status,'disabled');
});

test('legacy failed results and numeric acceptance claims are historical; actual new runs stay separately identified',async()=>{
 const source=legacy();source.report={status:'failed',readyForConstruction:true,checks:[{passed:false,error:'retained failure'}]};
 const result=await migrate(source),controller=createProductionController();controller.load(result.workspace);
 assert.equal(controller.state().report,null);assert.equal(controller.state().canExport,false);
 assert.deepEqual(readEngineeringSource(controller.state().workspace.engineeringImports[0].sourceText).report,source.report);
 const report=(await controller.run(options)).report;
 assert.equal(report.engineeringApproved,false);assert.equal(report.readyForConstruction,false);
 assert.equal(report.summary.executedCount,source.design.jobs.length);
 assert.ok(report.issues.some(row=>row.kind==='legacy-numeric-checks'&&/未.*执行/.test(row.message)));
 assert.equal(result.record.report.numericChecksStatus,'retained-not-executed');
});

test('stale or tampered previews and malformed source preserve the whole existing controller state',async()=>{
 const before=target(),raw=sourceText(legacy()),preview=await previewEngineeringMigration(raw,{target:before,...options});
 const edited=structuredClone(before);edited.tasks[0].input.totalHeadM=35;
 await assert.rejects(applyEngineeringMigration(edited,preview),/已改变/);assert.equal(edited.tasks[0].input.totalHeadM,35);
 const tampered=structuredClone(preview);tampered.workspace.tasks[0].input.totalHeadM=999;
 await assert.rejects(applyEngineeringMigration(before,tampered),/预览内容已改变/);
 const c=createProductionController();c.load(before);await c.run(options);const snapshot=c.state();
 await assert.rejects(c.previewEngineering('{invalid'),/JSON/);assert.deepEqual(c.state(),snapshot);
 await assert.rejects(c.previewEngineering('{"format":"tensorarchitect-engineering-workspace","schemaVersion":1,"__proto__":{"polluted":true}}'),/危险/);
 assert.equal({}.polluted,undefined);assert.deepEqual(c.state(),snapshot);
 const badSession=c.session();badSession.workspace.name='must not load';badSession.editTexts={'unknown-field':{raw:'[]'}};
 assert.throws(()=>c.restore(badSession),/编辑字段不存在/);assert.deepEqual(c.state(),snapshot);
});

test('late preview and late confirmed migration cannot overwrite newer input',async()=>{
 const c=createProductionController();c.load(target());
 const reading=c.previewEngineering(sourceText(legacy()),options);c.edit(w=>w.name='newer local input');
 assert.equal((await reading).discarded,true);assert.equal(c.state().workspace.name,'newer local input');
 const ready=await c.previewEngineering(sourceText(legacy()),options),applying=c.applyEngineering(ready.preview);
 c.edit(w=>w.tasks[0].input.totalHeadM=33);await assert.rejects(applying,/输入已变化/);
 assert.equal(c.state().workspace.tasks.length,1);assert.equal(c.state().workspace.tasks[0].input.totalHeadM,33);
});

test('rollback restores prior input, keeps original evidence, refuses post-import edits and permits fresh reimport',async()=>{
 const before=target(),first=await migrate(legacy(),before),changed=structuredClone(first.workspace);changed.tasks[0].input.totalHeadM=38;
 await assert.rejects(rollbackEngineeringMigration(changed,first.record.id),/不能直接撤销/);assert.equal(changed.tasks[0].input.totalHeadM,38);
 const undone=await rollbackEngineeringMigration(first.workspace,first.record.id);
 assert.deepEqual(undone.workspace.tasks,before.tasks);assert.deepEqual(undone.workspace.sources,before.sources);
 assert.equal(undone.workspace.engineeringImports[0].status,'rolled-back');assert.equal(undone.workspace.engineeringImports[0].sourceText,first.raw);
 assert.equal((await rollbackEngineeringMigration(undone.workspace,first.record.id)).status,'already-rolled-back');
 const second=await migrate(legacy(),undone.workspace);assert.equal(second.status,'imported');assert.notEqual(second.record.id,first.record.id);
 assert.equal(second.workspace.engineeringImports.length,2);assert.equal(second.workspace.tasks.length,first.workspace.tasks.length);
});

test('successive migrations can be rolled back in reverse order without dropping earlier source history',async()=>{
 const before=target(),first=await migrate(legacy(),before),source2=legacy();source2.name='second synthetic source';
 const second=await migrate(source2,first.workspace),once=await rollbackEngineeringMigration(second.workspace,second.record.id),twice=await rollbackEngineeringMigration(once.workspace,first.record.id);
 assert.deepEqual(twice.workspace.tasks,before.tasks);assert.equal(twice.workspace.engineeringImports.length,2);
 assert.ok(twice.workspace.engineeringImports.every(row=>row.status==='rolled-back'));
});

test('source hashes fail closed before computation and unsupported schema leaves original input intact',async()=>{
 const result=await migrate(),changed=structuredClone(result.workspace);changed.engineeringImports[0].sourceText+=' ';
 await assert.rejects(verifyEngineeringImports(changed.engineeringImports),/摘要不匹配/);
 await assert.rejects(runDesignProduction(changed,options),/摘要不匹配/);
 const source=legacy();source.schemaVersion=999;await assert.rejects(previewEngineeringMigration(sourceText(source),{target:result.workspace,...options}),/版本/);
 assert.equal(result.workspace.engineeringImports[0].sourceText,result.raw);
});

test('a migration exceeding the unchanged production budget is blocked without truncating source or existing input',async()=>{
 const before=target(),source=legacy();
 before.parameters=[{id:'retained-large-input',label:'合成边界数据',discipline:'structure',kind:'json',unit:'fixture',value:'x'.repeat(5*1024*1024),status:'provisional',source:'合成保存边界测试',confirmedBy:'',note:''}];
 source.retainedLargeExtension='y'.repeat(7*1024*1024);
 const raw=JSON.stringify(source),preview=await previewEngineeringMigration(raw,{target:before,...options});
 assert.equal(preview.status,'blocked');assert.equal(preview.workspace,null);assert.equal(preview.record.sourceText,raw);
 assert.match(preview.errors.join(' '),/未删减/);await assert.rejects(applyEngineeringMigration(before,preview),/预览未通过/);
 assert.equal(before.parameters[0].value.length,5*1024*1024);assert.equal(before.tasks.length,1);
});

test('portable production delivery includes exact original bytes, dossier, checks and migration report with verified manifest hashes',async()=>{
 const result=await migrate(),delivery=await createProductionDelivery(result.workspace,options),files=await readBCFArchive(delivery.bytes),decode=new TextDecoder();
 const manifest=JSON.parse(decode.decode(files.get('manifest.json'))),originalName=[...files.keys()].find(name=>name.startsWith('legacy-engineering/')&&name.endsWith('/source-workspace.json'));
 assert.ok(originalName);assert.equal(decode.decode(files.get(originalName)),result.raw);assert.equal(sha(files.get(originalName)),result.record.sourceSHA256);
 const prefix=originalName.slice(0,originalName.lastIndexOf('/')+1);
 assert.deepEqual(JSON.parse(decode.decode(files.get(prefix+'numeric-checks.json'))),legacy().design.numericChecks);
 if(legacy().dossier)assert.deepEqual(JSON.parse(decode.decode(files.get(prefix+'dossier.json'))),legacy().dossier);
 const report=JSON.parse(decode.decode(files.get(prefix+'migration-report.json')));assert.equal(report.currentResultsImported,false);assert.equal(report.numericChecksStatus,'retained-not-executed');
 for(const entry of manifest.files.filter(row=>row.name.startsWith(prefix))){assert.equal(files.get(entry.name).length,entry.bytes);assert.equal(sha(files.get(entry.name)),entry.sha256);}
});

async function libraryFixture(t){const indexedDB=new IDBFactory(),library=await openPlatformProjectLibrary({indexedDB});t.after(()=>library.close());return {library,indexedDB};}
test('canonical engineering session migrates directly with its complete draft, immutable snapshot revision and hash',async t=>{
 const {library}=await libraryFixture(t),project=await library.create({name:'合成连续项目'});
 const session={format:'tensorarchitect-engineering-ui-session',schemaVersion:1,workspace:legacy(),draft:{jobs:'{unfinished task draft',numericChecks:'[unfinished check draft'},synthetic:true,originalImport:{name:'synthetic-original.json',text:sourceText(legacy())},modelSource:{documentId:'synthetic-model',revision:3,sha256:'a'.repeat(64)},futureSessionField:{failedReport:{passed:false}}};
 const record=await library.saveWorkspace(project.id,'engineering',session,{expectedRevision:0,source:{page:'engineering'}}),snapshot=await engineeringProjectSnapshotSource(record),raw=snapshot.sourceText;
 assert.equal(sha(raw),record.sha256);
 const preview=await previewEngineeringMigration(raw,{target:createDesignProduction(),sourceName:'本项目工程保存快照 第 1 版',sourceReference:{kind:'project-snapshot',projectId:project.id,revision:record.revision,sha256:record.sha256},...options});
 assert.equal(preview.status,'ready');assert.ok(preview.record.report.retainedOnly.some(row=>row.path==='/payload/draft'));
 assert.ok(preview.record.report.retainedOnly.some(row=>row.path==='/payload/futureSessionField'));
 assert.ok(preview.record.report.retainedOnly.some(row=>row.path==='/payload/originalImport'));
 assert.ok(preview.record.report.retainedOnly.some(row=>row.path==='/payload/modelSource'));
 assert.ok(preview.record.report.notes.some(note=>note.includes('不是原始上传文件')));
 const imported=await applyEngineeringMigration(createDesignProduction(),preview),retained=imported.workspace.engineeringImports[0];
 assert.deepEqual(JSON.parse(retained.sourceText).payload,session);assert.equal(JSON.parse(retained.sourceText).projectId,project.id);assert.deepEqual(retained.sourceReference,{kind:'project-snapshot',projectId:project.id,revision:1,sha256:record.sha256});
 assert.equal(imported.workspace.tasks.length,session.workspace.design.jobs.length);assert.equal(retained.report.numericChecksCount,session.workspace.design.numericChecks.length);
 assert.deepEqual((await library.getWorkspace(project.id,'engineering')).payload,session);
 const production=createProductionController();production.load(imported.workspace);
 await createProductionProjectStore(library,project.id).save(production.session());
 assert.equal((await library.getWorkspace(project.id,'production')).payload.workspace.engineeringImports[0].sourceText,raw);
 const wrongProject=structuredClone(imported.workspace);wrongProject.engineeringImports[0].sourceReference.projectId='unrelated-project';assert.throws(()=>normalizeDesignProduction(wrongProject),/身份或修订/);
 const wrongRevision=structuredClone(imported.workspace);wrongRevision.engineeringImports[0].sourceReference.revision=999;assert.throws(()=>normalizeDesignProduction(wrongRevision),/身份或修订/);
});
test('production snapshots stay isolated by canonical project, retain drafts and do not consume the old global slot',async t=>{
 const {library,indexedDB}=await libraryFixture(t),a=await library.create({name:'同名合成项目'}),b=await library.create({name:'同名合成项目'});
 const first=createProductionController(),second=createProductionController();first.load(target('A'));second.load(target('B'));
 first.setJSON('task:existing-pump:input','{unfinished',(w,v)=>w.tasks[0].input=v);
 const old=await openProductionStore(indexedDB);t.after(()=>old.close());await old.save(second.session());const oldSnapshot=await old.load();
 const storeA=createProductionProjectStore(library,a.id),storeB=createProductionProjectStore(library,b.id);
 assert.equal(await storeA.load(),null);assert.equal(await storeB.load(),null);await storeA.save(first.session());await storeB.save(second.session());
 const restored=createProductionController();restored.restore(await storeA.load());assert.equal(restored.state().workspace.name,'A');assert.equal(restored.state().invalidCount,1);assert.equal(restored.state().report,null);
 assert.equal((await storeB.load()).workspace.name,'B');assert.deepEqual(await old.load(),oldSnapshot);
 const aRecord=await library.getWorkspace(a.id,'production'),bRecord=await library.getWorkspace(b.id,'production');assert.notEqual(aRecord.projectId,bRecord.projectId);
});

test('project saves require the loaded baseline and concurrent or invalid saves cannot replace committed history',async t=>{
 const {library}=await libraryFixture(t),project=await library.create({name:'合成并发项目'}),c=createProductionController();c.load(target('original'));
 const first=createProductionProjectStore(library,project.id);await first.save(c.session());
 const blind=createProductionProjectStore(library,project.id);await assert.rejects(blind.save(c.session()),/先恢复/);
 const concurrent=createProductionProjectStore(library,project.id);await concurrent.load();
 c.edit(w=>w.name='newer committed');await first.save(c.session());
 const attempted=structuredClone(c.session());attempted.workspace.name='stale overwrite';await assert.rejects(concurrent.save(attempted),error=>error.code==='REVISION_CONFLICT');
 assert.equal((await library.getWorkspace(project.id,'production')).payload.workspace.name,'newer committed');
 const imported=await migrate(),invalid=structuredClone(c.session());invalid.workspace=imported.workspace;invalid.workspace.engineeringImports[0].sourceText+=' ';
 await assert.rejects(first.save(invalid),/摘要不匹配/);assert.equal((await library.getWorkspace(project.id,'production')).revision,2);
 assert.equal((await library.getWorkspaceRevision(project.id,'production',1)).payload.workspace.name,'original');
});

test('canonical BIM attachment preserves source identity and old task binding until explicit rebind',async()=>{
 const source=legacy(),record={id:'building-synthetic',revision:4,sha256:'b'.repeat(64),project:source.project},migrated=await migrate(source),before=structuredClone(migrated.workspace);
 record.project=structuredClone(record.project);record.project.revision++;
 const attached=attachProductionProjectModel(before,record,{projectId:'platform-synthetic'});
 assert.deepEqual(attached.tasks.map(row=>row.projectKey),before.tasks.map(row=>row.projectKey));
 assert.ok(attached.sources.some(row=>row.sha256===record.sha256&&row.version==='building-synthetic@4'&&row.note.includes('platform-synthetic')));
 const report=await runDesignProduction(attached,options);assert.ok(report.tasks.every(row=>row.status==='stale'));
 const c=createProductionController();c.load(attached);c.rebind();assert.ok(c.state().workspace.tasks.every(row=>row.projectKey===buildingProjectKey(record.project)));assert.equal(c.state().report,null);
 assert.deepEqual(migrated.workspace,before);
});
