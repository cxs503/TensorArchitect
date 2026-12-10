import test,{before,beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {createBuildingProject} from '../dist/core/building-project.js';
import {openBuildingLibrary} from '../dist/core/building-library.js';
import {readPlatformProjectContext} from '../dist/core/platform-project.js';
import {getPlatformLibrary,currentProjectId,ensureProjectContext,setProjectContext,projectBuildingId,projectHref,loadProjectModel,registerProjectNavigationGuard,prepareProjectNavigation} from '../dist/core/project/browser-context.js';
import {contextualWorkbenchLink,currentProjectArea} from '../dist/project-shell.js';
import {createAgentHomeNavigationGuard} from '../dist/agent-ui.js';

// Real IndexedDB stores with a minimal browser location/event boundary. No HTTP
// task is started; these are software continuity tests, not browser acceptance.
const original=new Map(['indexedDB','location','history','document','localStorage','fetch'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
let library,building,projectA,projectB,modelA,modelA2,modelB,networkCalls=0;
const locationTo=path=>{globalThis.location=new URL(path,'https://tensorarchitect.test/');};
before(async()=>{
 globalThis.indexedDB=new IDBFactory();
 globalThis.fetch=async()=>{networkCalls++;throw new Error('Context navigation must not start a remote task');};
 library=await getPlatformLibrary();building=await openBuildingLibrary();
 modelA=await building.create(createBuildingProject({name:'合成模型 A'}));
 modelA2=await building.create(createBuildingProject({name:'合成模型 A2'}));
 modelB=await building.create(createBuildingProject({name:'合成模型 B'}));
 projectA=await library.create({name:'合成多模型项目 A'});
 projectA=await library.linkAlias(projectA.id,{kind:'building',scope:'local',id:modelA.id},{expectedRevision:projectA.revision});
 projectA=await library.linkAlias(projectA.id,{kind:'building',scope:'local',id:modelA2.id},{expectedRevision:projectA.revision});
 projectB=await library.create({name:'合成项目 B'});
 projectB=await library.linkAlias(projectB.id,{kind:'building',scope:'local',id:modelB.id},{expectedRevision:projectB.revision});
});
beforeEach(()=>{
 locationTo('/index.html');
 const values=new Map();globalThis.localStorage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
 globalThis.history={state:null,replaceState(state,_title,url){this.state=state;locationTo(url);}};
 globalThis.document=new EventTarget();
});
after(()=>{
 building?.close();library?.close();
 for(const [key,descriptor] of original){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
});

test('same canonical project keeps the explicitly selected model through save context and workbench links',async()=>{
 locationTo('/engineering.html?platformProject='+projectA.id+'&project='+modelA2.id+'#input');
 const saved=await ensureProjectContext({name:'must not create or rename',stage:'S4'});
 assert.equal(saved.id,projectA.id);assert.equal(saved.name,projectA.name);
 assert.deepEqual(readPlatformProjectContext(),{projectId:projectA.id,buildingDocumentId:modelA2.id});
 setProjectContext(projectA);
 for(const target of ['./bim.html','./design-production.html#production-review','./project-intake.html']){
  const href=contextualWorkbenchLink(target,projectA,location.href),url=new URL(href);
  assert.equal(url.searchParams.get('platformProject'),projectA.id);assert.equal(url.searchParams.get('project'),modelA2.id);
 }
 assert.equal(new URL(projectHref('./design-production.html',projectA),location).searchParams.get('project'),modelA2.id);
 const loaded=await loadProjectModel();assert.equal(loaded.id,modelA2.id);assert.equal(loaded.sha256,modelA2.sha256);assert.deepEqual(loaded.project,modelA2.project);
});

test('ambiguous or foreign model references fail instead of loading another model or generating a substitute',async()=>{
 locationTo('/engineering.html?platformProject='+projectA.id);
 await assert.rejects(loadProjectModel(),error=>error.code==='AMBIGUOUS_MODEL');
 assert.throws(()=>projectBuildingId(projectA,modelB.id),error=>error.code==='PROJECT_MODEL_MISMATCH');
 locationTo('/engineering.html?platformProject='+projectA.id+'&project='+modelB.id);
 const before=location.href;await assert.rejects(loadProjectModel(),error=>error.code==='PROJECT_MODEL_MISMATCH');assert.equal(location.href,before);
 const empty=await library.create({name:'尚无模型的合成项目'});locationTo('/design-production.html?platformProject='+empty.id);
 assert.equal(await loadProjectModel(),null);
});

test('explicit setters also reject a model owned by a different canonical project without altering the URL',()=>{
 locationTo('/engineering.html?platformProject='+projectA.id+'&project='+modelA.id);
 const before=location.href;
 assert.throws(()=>setProjectContext(projectA,{buildingDocumentId:modelB.id}),error=>error.code==='PROJECT_MODEL_MISMATCH');
 assert.equal(location.href,before);
 assert.throws(()=>projectHref('./bim.html',projectA,{buildingDocumentId:modelB.id}),error=>error.code==='PROJECT_MODEL_MISMATCH');
 assert.equal(location.href,before);
});

test('external URLs, downloads, APIs and non-workbench paths never receive project query parameters',()=>{
 locationTo('/design-production.html?platformProject='+projectA.id+'&project='+modelA.id);
 const targets=['https://other.test/bim.html','https://other.test/design-production.html?keep=1','./downloads/project.zip','./downloads/drawings.pdf','./core/building-project.js','./assets/render.png','/api/agent/tasks/example','/nested/bim.html','mailto:designer@example.test'];
 for(const href of targets)assert.equal(contextualWorkbenchLink(href,projectA,location.href),null,href);
 const originalURL=new URL('https://other.test/bim.html?original=true');assert.equal(contextualWorkbenchLink(originalURL,projectA,location.href),null);assert.equal(originalURL.href,'https://other.test/bim.html?original=true');
 assert.equal(currentProjectArea('/design-production.html#production-review'),'review');
 assert.equal(currentProjectArea('/design-production.html#production-delivery'),'delivery');
});

test('explicit project switch and project-list links do not inherit the current model identity',()=>{
 locationTo('/bim.html?platformProject='+projectA.id+'&project='+modelA2.id);
 const switchTo=new URL(projectHref('./index.html',projectB,{buildingDocumentId:null}),location);
 assert.equal(switchTo.searchParams.get('platformProject'),projectB.id);assert.equal(switchTo.searchParams.has('project'),false);
 const nextModel=new URL(projectHref('./bim.html',projectB),location);assert.equal(nextModel.searchParams.get('project'),modelB.id);
 const projectList=new URL(projectHref('./index.html',null),location);assert.equal(projectList.searchParams.has('platformProject'),false);assert.equal(projectList.searchParams.has('project'),false);
 assert.equal(currentProjectId(),projectA.id);
});

test('navigation waits for asynchronous guards before announcing departure and honors cancellation',async t=>{
 let release;const barrier=new Promise(resolve=>release=resolve),events=[];
 const unsubscribe=registerProjectNavigationGuard(async()=>{events.push('save-start');await barrier;events.push('save-end');});t.after(unsubscribe);
 document.addEventListener('tensorarchitect:project-before-navigate',event=>{events.push('before-navigate');assert.equal(event.detail.href,'./bim.html');});
 const moving=prepareProjectNavigation('./bim.html');await Promise.resolve();assert.deepEqual(events,['save-start']);release();await moving;
 assert.deepEqual(events,['save-start','save-end','before-navigate']);unsubscribe();
 document.addEventListener('tensorarchitect:project-before-navigate',event=>event.preventDefault(),{once:true});
 await assert.rejects(prepareProjectNavigation('./bim.html'),error=>error.code==='UNSAVED_PROJECT_WORK');
});

function draft(brief='先保存设计目标，再进入专业任务'){
 return {draft:{brief,title:'公开合成草稿项目',conditions:'条件待补，不填入项目参数',pending:null},taskRefs:[]};
}
function agentGuard(initial,{project=null,expectedRevision=0,onPersist=null}={}){
 let working=structuredClone(initial),bound=project,revision=expectedRevision,saved=JSON.stringify(initial),ensureCalls=0,saveCalls=0,busy=false;
 const guard=createAgentHomeNavigationGuard({
  isBusy:()=>busy,readPayload:()=>structuredClone(working),hasProject:()=>!!bound,
  ensureProject:async()=>{ensureCalls++;bound=await ensureProjectContext({name:working.draft.title||working.draft.brief||'设计项目',stage:'S1'});saved=null;return bound;},
  persist:async()=>{
   const captured=structuredClone(working),fingerprint=JSON.stringify(captured);
   if(bound){saveCalls++;const result=await library.saveWorkspace(bound.id,'agent',captured,{expectedRevision:revision,source:{kind:'agent-home-local-references'}});revision=result.revision;}
   saved=fingerprint;await onPersist?.({captured,working});
  },
  flush:()=>Promise.resolve(),readSavedFingerprint:()=>saved,
 });
 return {guard,working:()=>structuredClone(working),edit:fn=>fn(working),project:()=>bound,counts:()=>({ensureCalls,saveCalls}),setRevision:value=>revision=value,setBusy:value=>busy=value};
}

test('leaving an unassigned Agent goal creates a canonical project and saves its exact draft before navigation',async t=>{
 const before=(await library.list()).length,initial=draft(),agent=agentGuard(initial),unsubscribe=registerProjectNavigationGuard(agent.guard);t.after(unsubscribe);
 await prepareProjectNavigation('./design-production.html');
 const project=agent.project();assert.ok(project?.id);assert.equal(currentProjectId(),project.id);assert.equal((await library.list()).length,before+1);
 assert.deepEqual((await library.getWorkspace(project.id,'agent')).payload,initial);
 const next=new URL(projectHref('./design-production.html',project),location);assert.equal(next.searchParams.get('platformProject'),project.id);
 assert.equal((await library.getWorkspace(project.id,'agent')).revision,1);assert.equal(networkCalls,0);
});

test('empty Agent input does not create a project and repeated concurrent navigation does not create duplicate projects',async()=>{
 const before=(await library.list()).length,empty=agentGuard({draft:{brief:'  ',title:'',conditions:'',pending:null},taskRefs:[]});
 await empty.guard();assert.equal(empty.project(),null);assert.equal((await library.list()).length,before);
 const agent=agentGuard(draft());await Promise.all([agent.guard(),agent.guard()]);
 assert.equal((await library.list()).length,before+1);assert.deepEqual(agent.counts(),{ensureCalls:1,saveCalls:1});
 assert.equal((await library.getWorkspace(agent.project().id,'agent')).revision,1);
});

test('Agent navigation conflict preserves both committed history and the working draft and can retry the known revision',async()=>{
 const project=await library.create({name:'合成并发目标'}),initial=draft('已保存目标');setProjectContext(project);
 await library.saveWorkspace(project.id,'agent',initial,{expectedRevision:0});
 const modified=draft('新的未保存目标'),agent=agentGuard(modified,{project,expectedRevision:0});
 await assert.rejects(agent.guard(),error=>error.code==='REVISION_CONFLICT');
 assert.deepEqual(agent.working(),modified);assert.deepEqual((await library.getWorkspace(project.id,'agent')).payload,initial);assert.equal(currentProjectId(),project.id);
 agent.setRevision(1);await agent.guard();assert.deepEqual((await library.getWorkspace(project.id,'agent')).payload,modified);
 assert.deepEqual((await library.getWorkspaceRevision(project.id,'agent',1)).payload,initial);
});

test('new input during Agent saving or a pending task submission prevents leaving the current page',async()=>{
 const agent=agentGuard(draft('提交保存的旧文本'),{onPersist:({working})=>{working.draft.brief='保存期间继续输入的新文本';}});
 await assert.rejects(agent.guard(),/又有修改/);assert.equal(agent.working().draft.brief,'保存期间继续输入的新文本');
 assert.equal((await library.getWorkspace(agent.project().id,'agent')).payload.draft.brief,'提交保存的旧文本');
 const busy=agentGuard(draft());busy.setBusy(true);await assert.rejects(busy.guard(),/正在提交/);assert.deepEqual(busy.counts(),{ensureCalls:0,saveCalls:0});
});

import "./project-platform/workspace-navigation.test.mjs";
