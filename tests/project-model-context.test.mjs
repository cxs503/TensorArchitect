import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory,IDBObjectStore} from 'fake-indexeddb';
import {openBuildingLibrary} from '../dist/core/building-library.js';
import {openPlatformProjectLibrary,readPlatformProjectContext} from '../dist/core/platform-project.js';
import {createBuildingProject,buildingProjectKey} from '../dist/core/building-project.js';
import {createConstructionWorkspace,attachConstructionProject,openConstructionWorkspaceStore} from '../dist/core/construction-session.js';
import {ConstructionProjectSession,readConstructionProject,connectConstructionProject,commitConstructionModel} from '../dist/construction-ui.js';
import {bootBimWorkbench} from '../dist/bim-ui.js';
import {bootBuildingWorkbench} from '../dist/building-ui.js';
import * as browserContext from '../dist/core/project/browser-context.js';

async function fixture(t){
  const indexedDB=new IDBFactory(),name='project-model-context';
  const building=await openBuildingLibrary({indexedDB,name}),platform=await openPlatformProjectLibrary({indexedDB,name});
  const legacy=await openConstructionWorkspaceStore({indexedDB,name:'legacy-construction'});
  t.after(()=>{building.close();platform.close();legacy.close();});
  const model=await building.create(createBuildingProject());
  const project=await platform.ensureProjectForAlias({kind:'building',id:model.id,scope:'local'},{name:'同名工程'});
  return {indexedDB,name,building,platform,legacy,model,project};
}
function inputFor(model,id='workspace-original'){
  const state=attachConstructionProject(createConstructionWorkspace({id}),model.project,{origin:'project',libraryDocumentId:model.id});
  state.source={kind:'project',name:'原工程.json',text:'逐字保留的原始输入\r\n'};
  state.geometry.name='同名工程';
  state.drafts={context:{notes:'未应用的工程条件',standards:'待选版本'},budget:{limit:'-',scope:'尚未完成的范围'},wall:{id:'wall-original',values:{'wall-x1':'-'}}};
  return state;
}
test('SCN-001 construction restores only the exact model workspace, migrates once and retains original bytes and drafts',async t=>{
  const f=await fixture(t),otherModel=await f.building.create(createBuildingProject());
  const original=await f.legacy.save(inputFor(f.model));
  const unrelated=inputFor(otherModel,'workspace-other');unrelated.drafts.context.notes='另一项目输入';await f.legacy.save(unrelated);
  const read=await readConstructionProject({project:f.project,platformLibrary:f.platform,legacyStore:f.legacy,modelRecord:f.model});
  assert.equal(read.workspace.id,original.id);assert.deepEqual(read.workspace.drafts,original.drafts);
  const project=await connectConstructionProject({workspace:read.workspace,platformLibrary:f.platform,projectId:f.project.id});
  assert.equal(project.id,f.project.id);
  const session=new ConstructionProjectSession(f.platform,project.id,read);
  await session.save(read.workspace);
  const changed=structuredClone(read.workspace);changed.brief='保存后继续的真实说明';await session.save(changed);
  const reopened=await readConstructionProject({project:await f.platform.get(project.id),platformLibrary:f.platform,legacyStore:f.legacy,modelRecord:f.model});
  assert.equal(reopened.workspace.brief,changed.brief);assert.equal(reopened.snapshot.revision,2);
  assert.deepEqual(reopened.workspace.drafts,original.drafts);
  assert.deepEqual(await f.legacy.get(original.id),original,'original source store is read-only during adoption');
  assert.equal((await f.platform.list()).length,1);
  assert.equal((await f.platform.workspaceRevisions(project.id,'construction')).length,2);
});
test('same-name projects and construction-only projects retain independent contexts without requiring a BIM model',async t=>{
  const {platform,project,model}=await fixture(t);
  const empty=await platform.create({name:project.name});
  const loaded=await readConstructionProject({project:empty,platformLibrary:platform});
  assert.equal(loaded.workspace.project,null);assert.equal(loaded.workspace.source,null);
  const attached=await connectConstructionProject({workspace:loaded.workspace,platformLibrary:platform,projectId:empty.id});
  const session=new ConstructionProjectSession(platform,attached.id,loaded);loaded.workspace.brief='尚未建模的任务说明';await session.save(loaded.workspace);
  assert.notEqual(attached.id,project.id);assert.equal(await platform.getWorkspace(project.id,'construction'),null);
  assert.equal((await readConstructionProject({project:await platform.get(empty.id),platformLibrary:platform})).workspace.brief,'尚未建模的任务说明');
  assert.equal((await platform.findByAlias({kind:'building',id:model.id,scope:'local'})).id,project.id);
});
test('ambiguous legacy workspaces and foreign model identities reject without importing a guessed document',async t=>{
  const f=await fixture(t);
  await f.legacy.save(inputFor(f.model,'legacy-a'));await f.legacy.save(inputFor(f.model,'legacy-b'));
  await assert.rejects(readConstructionProject({project:f.project,platformLibrary:f.platform,legacyStore:f.legacy,modelRecord:f.model}),/多份旧草图/);
  const foreign=await f.building.create(createBuildingProject());
  await assert.rejects(readConstructionProject({project:f.project,platformLibrary:f.platform,legacyStore:f.legacy,modelRecord:foreign}),error=>error.code==='PROJECT_MODEL_MISMATCH');
  assert.equal(await f.platform.getWorkspace(f.project.id,'construction'),null);
});
test('construction alias conflicts do not merge projects or change existing model aliases',async t=>{
  const f=await fixture(t),state=inputFor(f.model),first=await connectConstructionProject({workspace:state,platformLibrary:f.platform,projectId:f.project.id});
  const other=await f.platform.create({name:first.name});
  await assert.rejects(connectConstructionProject({workspace:state,platformLibrary:f.platform,projectId:other.id}),error=>error.code==='ALIAS_CONFLICT');
  const next={...state,id:'fresh-source'};
  await assert.rejects(connectConstructionProject({workspace:next,platformLibrary:f.platform,projectId:other.id}),error=>error.code==='ALIAS_CONFLICT');
  assert.equal(await f.platform.findByAlias({kind:'construction',id:next.id,scope:'local'}),null);
  assert.deepEqual((await f.platform.get(other.id)).aliases,[]);
});
test('two construction sessions use real CAS transactions and preserve the losing in-memory inputs',async t=>{
  const f=await fixture(t),state=inputFor(f.model),project=await connectConstructionProject({workspace:state,platformLibrary:f.platform,projectId:f.project.id});
  const source={workspaceId:state.id,legacyId:null,model:{id:f.model.id,revision:f.model.revision,key:buildingProjectKey(f.model.project)}};
  const a=new ConstructionProjectSession(f.platform,project.id,{source}),saved=await a.save(state);
  const another=await openPlatformProjectLibrary({indexedDB:f.indexedDB,name:f.name});t.after(()=>another.close());
  const b=new ConstructionProjectSession(another,project.id,{snapshot:saved,source});
  await a.save({...state,brief:'第一标签的修改'});
  await assert.rejects(b.save({...state,brief:'第二标签未保存的输入'}),error=>error.code==='REVISION_CONFLICT');
  assert.equal(b.pending.brief,'第二标签未保存的输入');assert.equal(b.revision,1);
  await assert.rejects(b.save({...state,brief:'继续输入仍保留'}),error=>error.code==='REVISION_CONFLICT');
  assert.equal(b.pending.brief,'继续输入仍保留');
  assert.equal((await f.platform.getWorkspace(project.id,'construction')).payload.brief,'第一标签的修改');
});
test('storage failure leaves the exact original legacy workspace and current immutable snapshot intact',async t=>{
  const f=await fixture(t),legacy=await f.legacy.save(inputFor(f.model));
  const project=await connectConstructionProject({workspace:legacy,platformLibrary:f.platform,projectId:f.project.id});
  const session=new ConstructionProjectSession(f.platform,project.id,{source:{workspaceId:legacy.id,legacyId:legacy.id,model:null}});
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(value,...args){if(this.name==='platformWorkspaces')throw new DOMException('Storage full','QuotaExceededError');return put.call(this,value,...args);};
  try{await assert.rejects(session.save({...legacy,brief:'尚未提交的修改'}));}finally{IDBObjectStore.prototype.put=put;}
  assert.equal(session.pending.brief,'尚未提交的修改');assert.equal(await f.platform.getWorkspace(project.id,'construction'),null);
  assert.deepEqual(await f.legacy.get(legacy.id),legacy);
  assert.deepEqual(await f.platform.workspaceRevisions(project.id,'construction'),[]);
});
test('corrupt source bytes are rejected before successful construction persistence',async t=>{
  const f=await fixture(t),state=inputFor(f.model);state.source={kind:'image',name:'损坏.png',originalDataURL:'data:image/png;base64,YWJj',originalSHA256:'a'.repeat(64)};
  const stored=await f.legacy.save(state);const project=await connectConstructionProject({workspace:stored,platformLibrary:f.platform,projectId:f.project.id});
  await assert.rejects(readConstructionProject({project,platformLibrary:f.platform,legacyStore:f.legacy,modelRecord:f.model}),/摘要不匹配/);
  assert.equal(await f.platform.getWorkspace(project.id,'construction'),null);
  assert.equal((await f.legacy.get(stored.id)).source.originalDataURL,state.source.originalDataURL);
});
test('continuing to BIM reuses the canonical document and advances its expected revision instead of creating duplicates',async t=>{
  const f=await fixture(t),state=inputFor(f.model),source={model:{id:f.model.id,revision:f.model.revision,key:buildingProjectKey(f.model.project)}};
  state.project.name='草图已确认修改';
  const updated=await commitConstructionModel({workspace:state,source,project:f.project,platformLibrary:f.platform,buildingLibrary:f.building});
  assert.equal(updated.id,f.model.id);assert.equal(updated.revision,2);assert.equal((await f.building.list()).length,1);
  assert.equal((await f.building.getRevision(f.model.id,1)).project.name,f.model.project.name);
  await assert.rejects(commitConstructionModel({workspace:state,source,project:f.project,platformLibrary:f.platform,buildingLibrary:f.building}),error=>error.code==='REVISION_CONFLICT');
  assert.equal((await f.building.get(f.model.id)).revision,2);
});
test('first construction model joins the selected project, and repeat BIM handoff does not create new identities',async t=>{
  const f=await fixture(t),workspace=attachConstructionProject(createConstructionWorkspace(),createBuildingProject(),{origin:'sketch'});
  const project=await connectConstructionProject({workspace,platformLibrary:f.platform});
  const record=await commitConstructionModel({workspace,source:{model:null},project,platformLibrary:f.platform,buildingLibrary:f.building});
  workspace.libraryDocumentId=record.id;
  const source={model:{id:record.id,revision:record.revision,key:buildingProjectKey(record.project)}};
  const again=await commitConstructionModel({workspace,source,project,platformLibrary:f.platform,buildingLibrary:f.building});
  assert.equal(again.id,record.id);assert.equal(again.revision,1);
  assert.equal((await f.platform.findByAlias({kind:'building',id:record.id,scope:'local'})).id,project.id);
  assert.equal((await f.platform.list()).length,2);assert.equal((await f.building.list()).length,2);
});
test('BIM round trip preserves engineering drafts, updates an unchanged baseline, and flags divergent geometry without overwriting it',async t=>{
  const f=await fixture(t),state=inputFor(f.model),project=await connectConstructionProject({workspace:state,platformLibrary:f.platform,projectId:f.project.id});
  const source={workspaceId:state.id,legacyId:null,model:{id:f.model.id,revision:f.model.revision,key:buildingProjectKey(f.model.project)}};
  const session=new ConstructionProjectSession(f.platform,project.id,{source});await session.save(state);
  const latest=await f.building.save(f.model.id,{...f.model.project,name:'BIM 新修订'},{expectedRevision:f.model.revision});
  const restored=await readConstructionProject({project,platformLibrary:f.platform,modelRecord:latest});
  assert.equal(restored.workspace.project.name,'BIM 新修订');assert.deepEqual(restored.workspace.drafts,state.drafts);assert.equal(restored.modelConflict,false);
  const local=structuredClone(state);local.project.name='草图本地未合并修改';await session.save(local);
  const conflict=await readConstructionProject({project,platformLibrary:f.platform,modelRecord:latest});
  assert.equal(conflict.modelConflict,true);assert.equal(conflict.workspace.project.name,local.project.name);
  assert.equal((await f.building.get(f.model.id)).project.name,'BIM 新修订');
});

test('building and BIM entrypoints stop before viewer creation for missing models and reject explicit foreign or invalid IDs',async t=>{
  const names=['document','location','history','localStorage','sessionStorage','indexedDB','CustomEvent'];
  const originals=new Map(names.map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]));
  const elements=new Map(),events=[],classes=new Set(),preferences=new Map();
  const element=id=>elements.get(id)??elements.set(id,{textContent:'',hidden:false,disabled:false,value:'',classList:{toggle(){},add(){}},dataset:{}}).get(id);
  const eventTarget=new EventTarget();
  Object.assign(globalThis,{indexedDB:new IDBFactory(),location:new URL('https://example.test/bim.html'),history:{state:null,replaceState(_state,_title,url){globalThis.location=new URL(url,globalThis.location);}},localStorage:{getItem:key=>preferences.get(key)??null,setItem:(key,value)=>preferences.set(key,value)},sessionStorage:{getItem:()=>null,setItem(){}},document:{getElementById:element,documentElement:{classList:{add:name=>classes.add(name)}},dispatchEvent(event){events.push(event);return eventTarget.dispatchEvent(event);}},CustomEvent:class extends Event{constructor(name,options={}){super(name,options);this.detail=options.detail;}}});
  const platform=await browserContext.getPlatformLibrary(),building=await openBuildingLibrary();
  t.after(()=>{platform.close();building.close();for(const [name,descriptor]of originals){if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];}});
  const modelA=await building.create(createBuildingProject()),modelB=await building.create(createBuildingProject());
  const project=await platform.ensureProjectForAlias({kind:'building',id:modelA.id,scope:'local'},{name:'同名工程'}),empty=await platform.create({name:'同名工程'});
  preferences.set('tensorarchitect-building-active-document-v1',modelB.id);
  const enter=url=>{globalThis.location=new URL(url,'https://example.test');};
  for(const [path,boot]of [['bim.html',()=>bootBimWorkbench(globalThis.document)],['building.html',bootBuildingWorkbench]]){
    enter('/'+path+'?platformProject='+empty.id);assert.equal((await boot()).needsModel,true);
    enter('/'+path+'?platformProject='+project.id+'&project='+modelB.id);assert.equal((await boot()).error.code,'PROJECT_MODEL_MISMATCH');
    enter('/'+path+'?project=missing-document');assert.equal((await boot()).error.code,'MODEL_NOT_FOUND');
    enter('/'+path+'?platformProject=bad%20id');assert.ok((await boot()).error);
  }
  assert.ok(classes.has('project-model-missing'));assert.equal((await building.list()).length,2,'no implicit template is created after explicit context errors');
  enter('/bim.html?project='+modelA.id);assert.equal((await browserContext.loadProjectModel()).id,modelA.id);
  const adopted=await browserContext.adoptLocalWorkspace('building',modelA.id,{name:modelA.project.name});assert.equal(adopted.id,project.id);
  assert.equal(readPlatformProjectContext().projectId,project.id);
  const independent=await browserContext.adoptLocalWorkspace('building',modelB.id,{name:modelA.project.name,preferCurrent:false,activate:false});assert.notEqual(independent.id,project.id);
  assert.equal(readPlatformProjectContext().projectId,project.id,'preparing another document does not switch the active URL');
  const modelC=await building.create(createBuildingProject());
  const multi=await platform.linkAlias(project.id,{kind:'building',id:modelC.id,scope:'local'},{expectedRevision:(await platform.get(project.id)).revision});
  enter('/bim.html?platformProject='+project.id+'&project='+modelA.id);
  browserContext.setProjectContext(multi);
  assert.equal((await browserContext.loadProjectModel()).id,modelA.id);
  assert.equal(new URL(browserContext.projectHref('./construction.html',multi),'https://example.test').searchParams.get('project'),modelA.id);
  enter('/bim.html?platformProject='+project.id);
  await assert.rejects(browserContext.loadProjectModel(),error=>error.code==='AMBIGUOUS_MODEL');
  let persisted=false;const unregister=browserContext.registerProjectNavigationGuard(async()=>{persisted=true;throw Object.assign(new Error('未应用的输入'),{code:'UNSAVED_PROJECT_WORK'});});
  await assert.rejects(browserContext.prepareProjectNavigation('/building.html'),error=>error.code==='UNSAVED_PROJECT_WORK');assert.equal(persisted,true);unregister();
  await browserContext.prepareProjectNavigation('/building.html');
});
