import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {IDBFactory} from 'fake-indexeddb';
import {createEngineeringController,parseEngineeringImport,openEngineeringWorkspaceStore,renderEngineeringResults,renderEngineeringCoverage,renderEngineeringChecks,ENGINEERING_UI_FORMAT,ENGINEERING_UI_MAX_BYTES} from '../dist/engineering-ui.js';

const clone=value=>structuredClone(value);
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const report=()=>({summary:{jobCount:1,calculatedCount:1,failedCount:0,numericPassed:1,missingDeliverableCount:9,readyForConstruction:false},jobs:[{id:'test-job',toolId:'fixture.numeric',status:'calculated',result:{value:2}}],coverage:[],checks:[],html:'<h1>Test report</h1>'});
function engine(overrides={}){
  return {
    createEngineeringWorkspace({project=null,dossier=null,name='Empty work'}={}){return {format:'tensorarchitect-engineering-workspace',schemaVersion:1,name,project:clone(project),dossier:clone(dossier),design:{id:'design',revision:1,projectKey:project?'project:'+project.revision:null,basis:{status:'provisional',source:'',confirmedBy:''},requiredDisciplines:['architecture','structure'],jobs:[],numericChecks:[]}};},
    normalizeEngineeringWorkspace(value){assert.equal(value.format,'tensorarchitect-engineering-workspace');const next=clone(value);delete next.report;delete next.readyForConstruction;return next;},
    async runEngineeringWorkspace(){return report();},
    async createEngineeringDelivery(){return {files:[{name:'report.json'}],bytes:new Uint8Array([80,75,3,4]),manifest:{},report:report()};},
    ...overrides
  };
}
const project={format:'tensorarchitect-building',id:'project-a',name:'User project',revision:2,levels:[],spaces:[]};

test('empty work contains no project, solver inputs, example or inferred confirmation',()=>{
  const state=createEngineeringController(engine()).state();
  assert.equal(state.workspace.project,null);assert.deepEqual(state.workspace.design.jobs,[]);assert.equal(state.workspace.design.basis.status,'provisional');assert.equal(state.report,null);assert.equal(state.synthetic,false);assert.equal(state.canExport,false);
});

test('input changes invalidate export immediately, including incomplete JSON',async()=>{
  const controller=createEngineeringController(engine());await controller.run();assert.equal(controller.state().canExport,true);
  controller.updateDraft({jobs:'[{'});assert.equal(controller.state().canExport,false);assert.equal(controller.state().report,null);assert.equal(controller.state().dirty,true);
  await assert.rejects(controller.delivery(),/输入已变化/);await assert.rejects(controller.run(),/有效 JSON/);assert.deepEqual(controller.state().workspace.design.jobs,[],'failed draft application must not replace normalized inputs');
});

test('late calculation is discarded when its inputs change during execution',async()=>{
  const pending=deferred(),controller=createEngineeringController(engine({runEngineeringWorkspace:()=>pending.promise}));
  const run=controller.run();assert.equal(controller.state().busy,true);controller.updateDraft({basisSource:'new design revision'});pending.resolve(report());
  assert.deepEqual(await run,{discarded:true});assert.equal(controller.state().busy,false);assert.equal(controller.state().report,null);assert.equal(controller.state().canExport,false);
});

test('oversized edits revoke previous results before size validation can fail',async()=>{
  const controller=createEngineeringController(engine());await controller.run();
  controller.updateDraft({jobs:' '.repeat(ENGINEERING_UI_MAX_BYTES)+'[]'});
  assert.equal(controller.state().canExport,false);assert.equal(controller.state().report,null);
  await assert.rejects(controller.run(),/16 MiB/);assert.equal(controller.state().canExport,false);
});

test('replacing a workspace prevents an older in-flight result from overwriting it',async()=>{
  const pending=deferred(),api=engine({runEngineeringWorkspace:()=>pending.promise}),controller=createEngineeringController(api);
  const old=controller.run();controller.load(api.createEngineeringWorkspace({project}));pending.resolve(report());assert.equal((await old).discarded,true);assert.equal(controller.state().workspace.project.id,'project-a');assert.equal(controller.state().report,null);
});

test('changing input while ZIP is being generated cancels delivery of stale bytes',async()=>{
  const pending=deferred(),controller=createEngineeringController(engine({createEngineeringDelivery:()=>pending.promise}));await controller.run();
  const delivery=controller.delivery();assert.equal(controller.state().exporting,true);controller.updateDraft({confirmedBy:'updated record'});pending.resolve({files:[],bytes:new Uint8Array([80,75]),manifest:{}});
  await assert.rejects(delivery,/取消旧版本导出/);assert.equal(controller.state().exporting,false);assert.equal(controller.state().canExport,false);
});

test('model import clears previous jobs; workspace import retains original binding until explicit rebind',()=>{
  const api=engine(),old=api.createEngineeringWorkspace({project});old.design.jobs=[{id:'old'}];old.design.projectKey='project:1';
  const next=parseEngineeringImport(JSON.stringify(project),old,api);assert.deepEqual(next.design.jobs,[]);assert.equal(next.design.projectKey,'project:2');
  const controller=createEngineeringController(api);controller.importText(JSON.stringify(old));assert.equal(controller.state().workspace.design.projectKey,'project:1');
  controller.rebind();assert.equal(controller.state().workspace.design.projectKey,'project:2');assert.equal(controller.state().workspace.design.basis.status,'provisional');assert.equal(controller.state().report,null);
  assert.throws(()=>parseEngineeringImport('{bad',old,api),/有效 JSON/);assert.throws(()=>parseEngineeringImport('{"format":"other"}',old,api),/请选择工程工作区/);
});

test('dossier import retains the selected model and resets its calculation inputs',()=>{
  const api=engine(),old=api.createEngineeringWorkspace({project});old.design.jobs=[{id:'old'}];
  const next=parseEngineeringImport(JSON.stringify({format:'tensorarchitect-project-dossier',id:'dossier',name:'Source record'}),old,api);
  assert.equal(next.project.id,'project-a');assert.equal(next.dossier.id,'dossier');assert.deepEqual(next.design.jobs,[]);assert.equal(next.design.basis.status,'provisional');
});

test('local restore retains unfinished input but never restores a previous pass or report',async()=>{
  const api=engine(),controller=createEngineeringController(api);await controller.run();controller.updateDraft({jobs:'[ unfinished'});
  const record=controller.session();record.report=report();record.workspace.report=report();record.workspace.readyForConstruction=true;
  const store=await openEngineeringWorkspaceStore({indexedDB:new IDBFactory(),name:'engineering-state-test'});await store.save(record);const saved=await store.load();store.close();
  const restored=createEngineeringController(api);restored.restore(saved);const state=restored.state();assert.equal(state.draft.jobs,'[ unfinished');assert.equal(state.dirty,true);assert.equal(state.report,null);assert.equal(state.canExport,false);assert.ok(!('report' in state.workspace));assert.equal(record.format,ENGINEERING_UI_FORMAT);
});

test('workspace download applies valid drafts and contains no derived result',async()=>{
  const controller=createEngineeringController(engine());controller.updateDraft({jobs:'[{"id":"changed","toolId":"fixture.numeric","input":{"n":7},"objectIds":[],"spaceIds":[]}]'});
  const parsed=JSON.parse(controller.serialize());assert.equal(parsed.design.jobs[0].input.n,7);assert.equal(parsed.design.revision,2);assert.ok(!('report' in parsed));assert.equal(controller.state().canExport,false);
});

test('displayed results escape source text and do not promote absent checks to full compliance',()=>{
  const api=engine(),r=report();r.jobs[0].id='<img src=x onerror=alert(1)>';r.jobs[0].error='<script>run()</script>';r.coverage=[{id:'x',label:'<unsafe>',status:'missing',objectCount:0,deliverables:[{title:'<svg>',status:'missing'}]}];r.checks=[{title:'<title>',status:'blocked',message:'<script>bad</script>'}];
  const html=renderEngineeringResults(r,api.createEngineeringWorkspace())+renderEngineeringCoverage(r)+renderEngineeringChecks(r);
  assert.doesNotMatch(html,/<script>|<img src=x|<unsafe>|<svg>/);assert.match(html,/&lt;script&gt;/);assert.match(html,/独立计算/);assert.match(renderEngineeringChecks({...r,checks:[]}),/不能据此认定完整合规/);
});

test('workspace page supplies explicit import, storage, sample, calculation and version-bound delivery actions',()=>{
  const html=fs.readFileSync(new URL('../dist/engineering.html',import.meta.url),'utf8'),ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
  assert.equal(new Set(ids).size,ids.length);
  for(const id of ['engineering-file','engineering-save','engineering-restore','engineering-example-load','engineering-jobs-json','engineering-run','engineering-coverage','engineering-issues','engineering-export','engineering-print','engineering-rebind'])assert.ok(ids.includes(id),id);
  assert.match(html,/合成验证算例/);assert.match(html,/不签发完整施工合规结论/);assert.match(html,/sandbox="allow-same-origin allow-modals"/);assert.doesNotMatch(html,/allow-scripts/);
});
