import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {IDBFactory} from 'fake-indexeddb';
import {createProjectDossier,updateProjectDossierInfo,addProjectReview,addProjectRequirement,addProjectStandard,addProjectDecision,addProjectReference,setProjectCondition,setActiveProjectModel} from '../dist/core/project-dossier.js';
import {openProjectIntakeStorage} from '../dist/core/project-intake-storage.js';
import {receiveProjectFiles} from '../dist/core/project-intake-flow.js';
import {createProjectIntakeArchive,readProjectIntakeArchive} from '../dist/core/project-intake-archive.js';
import {createProjectIntakeRestoreController} from '../dist/core/project-intake-restore.js';
import {listDesignCalculators,runDesignCalculation} from '../dist/core/design-calculations.js';
import {normalizeCadContract} from '../dist/core/cad-delivery.js';

async function fixture(t){
  const storage=await openProjectIntakeStorage({indexedDB:new IDBFactory()});t.after(()=>storage.close());
  let state={dossier:createProjectDossier({id:'restore-project',name:'恢复流程合成项目'}),files:[],calculations:[],exchange:null,cad:null};
  ({state}=await receiveProjectFiles(state,[new File(['保留东侧入口。\n这是恢复测试的合成资料。'],'brief.txt')],{role:'design-brief',source:'明确的测试输入'}));
  const tool=listDesignCalculators().find(c=>c.id==='hvac.ventilation-demand');
  assert.ok(tool);
  state.calculations=[{id:'calc-restore',sourceRevision:state.dossier.sourceRevision,createdAt:'2026-12-08T00:00:00.000Z',example:true,report:runDesignCalculation(tool.id,tool.inputExample)}];
  state.dossier=addProjectReview(state.dossier,{taskId:'intake.inventory',outcome:'needs-information',reviewer:'测试人',evidence:['合成输入，未做工程审核']});
  const archive=await createProjectIntakeArchive(state);
  return {storage,state,archive,controller:createProjectIntakeRestoreController({storage})};
}

test('full archive preview is read-only and restores actual bytes, recorded calculations and original identities atomically',async t=>{
  const f=await fixture(t),preview=await f.controller.inspect(f.archive.zip);
  assert.equal(preview.requiresReplacement,false);assert.equal(preview.incoming.attachedFiles,1);assert.equal(preview.incoming.calculations,1);
  assert.deepEqual(preview.changedSections,[],'No local project means no pairwise content comparison');
  assert.deepEqual(await f.storage.list(),[]);
  preview.incoming.name='Caller cannot mutate the incoming snapshot';
  const saved=await f.controller.commit();
  assert.equal(saved.id,f.state.dossier.id);assert.deepEqual(saved.dossier,f.state.dossier);
  assert.deepEqual(saved.files,f.state.files);assert.deepEqual(saved.calculations,f.state.calculations);assert.equal(saved.storageRevision,1);
  assert.deepEqual((await f.storage.load(saved.id)).files,f.state.files);
  await assert.rejects(f.controller.commit(),{code:'restore_not_prepared'});
});

test('same-project restore requires a distinct replacement choice and can export the actual prior state',async t=>{
  const f=await fixture(t),original=await f.storage.save(f.state);
  const changed={...f.state,dossier:updateProjectDossierInfo(f.state.dossier,{brief:'恢复包中的不同委托内容。'})};
  const newer=await createProjectIntakeArchive(changed),preview=await f.controller.inspect(newer.zip);
  assert.equal(preview.requiresReplacement,true);assert.equal(preview.existing.sourceRevision,original.dossier.sourceRevision);
  await assert.rejects(f.controller.commit(),{code:'restore_confirmation_required'});
  await assert.rejects(f.controller.commit({replaceExisting:'true'}),TypeError);
  assert.deepEqual(await f.storage.load(original.id),original);
  const backup=await f.controller.backup(),old=await readProjectIntakeArchive(backup.zip);
  assert.deepEqual(old.dossier,original.dossier);assert.deepEqual(old.files,original.files);
  const restored=await f.controller.commit({replaceExisting:true});
  assert.deepEqual(restored.dossier,changed.dossier);assert.equal(restored.storageRevision,2);
  assert.equal(restored.calculations[0].sourceRevision,original.dossier.sourceRevision);
  assert.ok(restored.calculations[0].sourceRevision<restored.dossier.sourceRevision,'Historical calculation must not be relabelled as current');
});

test('a concurrent browser update after preview cannot be overwritten by an explicitly approved stale restore',async t=>{
  const f=await fixture(t),original=await f.storage.save(f.state);
  await f.controller.inspect(f.archive.zip);
  const concurrent=await f.storage.save({...original,dossier:updateProjectDossierInfo(original.dossier,{location:'另一个页面刚保存的实际位置'})},{expectedRevision:1});
  await assert.rejects(f.controller.commit({replaceExisting:true}),{code:'revision_conflict'});
  assert.deepEqual(await f.storage.load(original.id),concurrent);
});

test('creation of the same ID after a new-project preview is treated as a conflict instead of an overwrite',async t=>{
  const f=await fixture(t);await f.controller.inspect(f.archive.zip);
  const concurrent=await f.storage.save({...f.state,dossier:updateProjectDossierInfo(f.state.dossier,{name:'并发建立的项目'})});
  await assert.rejects(f.controller.commit(),{code:'revision_conflict'});
  assert.deepEqual(await f.storage.load(concurrent.id),concurrent);
});

test('cancelled or corrupt archive inspections never leave a writable pending restore',async t=>{
  const f=await fixture(t);await f.controller.inspect(f.archive.zip);f.controller.cancel();
  await assert.rejects(f.controller.commit(),{code:'restore_not_prepared'});
  await f.controller.inspect(f.archive.zip);await assert.rejects(f.controller.inspect(new Uint8Array([1,2,3])));
  await assert.rejects(f.controller.commit(),{code:'restore_not_prepared'});assert.deepEqual(await f.storage.list(),[]);
});

test('cancellation while loading storage wins over a late asynchronous preview',async t=>{
  const f=await fixture(t);let ready,release;
  const entered=new Promise(resolve=>{ready=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const controller=createProjectIntakeRestoreController({storage:{...f.storage,load:async id=>{ready();await gate;return f.storage.load(id);}}});
  const inspection=controller.inspect(f.archive.zip);await entered;controller.cancel();release();
  await assert.rejects(inspection,{code:'restore_superseded'});await assert.rejects(controller.commit(),{code:'restore_not_prepared'});
  assert.deepEqual(await f.storage.list(),[]);
});

test('a failed save preserves the original project and the verified pending archive for a deliberate retry',async t=>{
  const f=await fixture(t),original=await f.storage.save(f.state);let fail=true;
  const controller=createProjectIntakeRestoreController({storage:{...f.storage,save:async(...args)=>{if(fail)throw new DOMException('Synthetic quota refusal','QuotaExceededError');return f.storage.save(...args);}}});
  await controller.inspect(f.archive.zip);await assert.rejects(controller.commit({replaceExisting:true}),{name:'QuotaExceededError'});
  assert.deepEqual(await f.storage.load(original.id),original);fail=false;
  const saved=await controller.commit({replaceExisting:true});assert.equal(saved.storageRevision,2);assert.deepEqual(saved.files,original.files);
});

test('a committing restore rejects replacement of its pending input and duplicate submissions',async t=>{
  const f=await fixture(t);let ready,release;
  const entered=new Promise(resolve=>{ready=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const controller=createProjectIntakeRestoreController({storage:{...f.storage,save:async(...args)=>{ready();await gate;return f.storage.save(...args);}}});
  await controller.inspect(f.archive.zip);const commit=controller.commit();await entered;
  await assert.rejects(controller.commit(),{code:'restore_busy'});await assert.rejects(controller.inspect(f.archive.zip),{code:'restore_busy'});
  assert.throws(()=>controller.cancel(),{code:'restore_busy'});release();
  assert.equal((await commit).storageRevision,1);assert.equal((await f.storage.list()).length,1);
});

test('same revisions and counts still expose every actual content section changed between two branches',async t=>{
  const f=await fixture(t);let baseline=f.state;
  const model=readFileSync(new URL('../examples/sketchup-exchange/courtyard-reference.json',import.meta.url));
  ({state:baseline}=await receiveProjectFiles(baseline,[new File([model],'model-a.json')],{role:'concept-model'}));
  const firstModel=baseline.dossier.activeModelDocumentId;
  // Give the other source a distinct model name so both registered originals remain explicit.
  const second=JSON.parse(model);second.name+=' · 第二来源';
  ({state:baseline}=await receiveProjectFiles(baseline,[new File([JSON.stringify(second)],'model-b.json')],{role:'concept-model'}));
  const secondModel=baseline.dossier.activeModelDocumentId;
  baseline.dossier=setActiveProjectModel(baseline.dossier,firstModel);baseline.exchange=JSON.parse(model);
  baseline.dossier=setProjectCondition(baseline.dossier,'project-location',{value:'原地区',source:'合成地区依据'});
  baseline.dossier=addProjectRequirement(baseline.dossier,{id:'requirement-content',text:'原需求正文',source:'合成任务书',disciplineIds:['architecture','structure']});
  baseline.dossier=addProjectStandard(baseline.dossier,{id:'standard-content',title:'原设计依据',source:'合成依据记录'});
  baseline.dossier=addProjectDecision(baseline.dossier,{id:'decision-content',title:'原设计决策',value:'原取值',source:'合成决策记录'});
  baseline.dossier=addProjectReference(baseline.dossier,{id:'reference-content',title:'原对标项目',source:'合成对标记录'});
  baseline.cad=normalizeCadContract({receiver:'原接收软件',source:'合成交付条件'});
  const saved=await f.storage.save(baseline),incoming=structuredClone(baseline);
  incoming.dossier.name+=' · 另一分支';incoming.dossier.brief+='\n不同的委托正文';incoming.dossier.location='不同项目地区';
  incoming.dossier.requiredDisciplines=incoming.dossier.requiredDisciplines.filter(id=>id!=='cost');
  incoming.dossier.conditions[0].value='不同项目条件';incoming.dossier.requirements[0].text='不同需求正文';
  incoming.dossier.standards[0].title='不同设计依据';incoming.dossier.decisions[0].value='不同决策值';
  incoming.dossier.reviews[0].notes='不同复核说明';incoming.dossier.references[0].title='不同对标项目';
  incoming.dossier.documents[0].notes='不同原件登记说明';incoming.dossier.activeModelDocumentId=secondModel;
  incoming.exchange=second;
  const originalReport=incoming.calculations[0].report,input=structuredClone(originalReport.input);input.occupants++;
  incoming.calculations[0].report=runDesignCalculation(originalReport.calculatorId,input);incoming.cad.receiver='不同接收软件';
  // This intentionally models independently edited branches with equal revision numbers.
  assert.equal(incoming.dossier.revision,saved.dossier.revision);assert.equal(incoming.dossier.sourceRevision,saved.dossier.sourceRevision);
  const preview=await f.controller.inspect((await createProjectIntakeArchive(incoming)).zip);
  for(const key of ['sourceRevision','dossierRevision','documents','requirements','calculations','attachedFiles','attachedBytes'])assert.equal(preview.incoming[key],preview.existing[key],key);
  assert.deepEqual(preview.changedSections.map(row=>row.key),['name','brief','location','disciplines','conditions','requirements','standards','decisions','reviews','references','documents','activeModel','calculations','exchange','cad']);
  assert.ok(preview.changedSections.every(row=>row.status==='changed'&&/[\u4e00-\u9fff]/.test(row.label)));
  assert.deepEqual(await f.storage.load(saved.id),saved,'Content preview never changes the local project');
  await assert.rejects(f.controller.commit(),{code:'restore_confirmation_required'});
});

test('object key order and unordered discipline/reference selections do not create false content differences',async t=>{
  const f=await fixture(t);let baseline=f.state;
  ({state:baseline}=await receiveProjectFiles(baseline,[new File(['第二份可核对资料'],'second.txt')],{role:'design-brief'}));
  baseline.dossier=addProjectRequirement(baseline.dossier,{id:'same-requirement',text:'同一条需求',source:'两个资料来源',disciplineIds:['architecture','structure'],documentIds:baseline.dossier.documents.map(doc=>doc.id)});
  baseline.cad=normalizeCadContract({receiver:'同一接收软件',source:'同一交付条件'});
  const reverseKeys=value=>Array.isArray(value)?value.map(reverseKeys):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reverseKeys(item)])):value;
  const reordered={...baseline,dossier:reverseKeys(baseline.dossier),calculations:reverseKeys(baseline.calculations),cad:reverseKeys(baseline.cad)};
  reordered.dossier.requiredDisciplines.reverse();reordered.dossier.requirements[0].disciplineIds.reverse();reordered.dossier.requirements[0].documentIds.reverse();
  await f.storage.save(reordered);
  const preview=await f.controller.inspect((await createProjectIntakeArchive(baseline)).zip);
  assert.equal(preview.requiresReplacement,true);assert.deepEqual(preview.changedSections,[]);assert.deepEqual(preview.documents.changed,[]);
});

test('ordered requirement and calculation history arrays retain their sequence in semantic comparison',async t=>{
  const f=await fixture(t),baseline=structuredClone(f.state);
  baseline.dossier=addProjectRequirement(baseline.dossier,{id:'first-requirement',text:'第一条需求',source:'合成资料'});
  baseline.dossier=addProjectRequirement(baseline.dossier,{id:'second-requirement',text:'第二条需求',source:'合成资料'});
  baseline.calculations.push({...structuredClone(baseline.calculations[0]),id:'second-calculation'});
  await f.storage.save(baseline);const incoming=structuredClone(baseline);
  incoming.dossier.requirements.reverse();incoming.calculations.reverse();
  const preview=await f.controller.inspect((await createProjectIntakeArchive(incoming)).zip);
  assert.deepEqual(preview.changedSections.map(row=>row.key),['requirements','calculations']);
  assert.equal(preview.incoming.sourceRevision,preview.existing.sourceRevision);assert.equal(preview.incoming.requirements,preview.existing.requirements);
});
