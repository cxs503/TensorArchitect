import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {createDesignProduction} from '../../dist/core/design-production.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {sha256, utf8} from '../../dist/core/production-data.js';
import {createProductionController} from '../../dist/design-production-ui.js';
import {createDrainageWorkflow} from '../../dist/project-drainage-workflow-ui.js';

const objectId = 'BIM-L01-pipe-1';
async function fixture() {
 const model = createBimDemoProject();
 const pipe = model.bim.elements.find(o => o.id === objectId);
 pipe.geometry = {kind:'segment', start:[2,8,2.7], end:[12,8,2.6], section:'circle', diameter:0.22, wallThickness:0.01};
 const project = normalizeBuildingProject(model);
 const bytes = JSON.stringify(project);
 const record = {id:'doc-a', revision:1, bytes:utf8.encode(bytes).length, sha256:await sha256(bytes), project};
 const records = {projectId:'project-a', selectedBuildingId:record.id, buildingRecord:record,
  platformProject:{format:'tensorarchitect-platform-project',schemaVersion:1,id:'project-a',revision:1,aliases:[{kind:'building',scope:'local',id:record.id}]}};
 const production = createProductionController();
 production.load(createDesignProduction({project}));
 return {records,production};
}

test('pipe selection is explicit, preserves current tasks, and keeps missing service inputs blank', async () => {
 const {records,production} = await fixture();
 const workflow = createDrainageWorkflow(production,async()=>records);
 const preview = await workflow.prepare();
 const selected = preview.candidates.find(c=>c.objectId===objectId);
 assert.ok(selected); assert.equal(selected.mode,'add');
 await assert.rejects(workflow.apply('unselected'),/有效管段/);
 await workflow.apply(objectId);
 const before = production.session(), task = before.workspace.tasks[0];
 assert.equal(task.input.direction,null);
 assert.equal(task.input.geometrySource,null);
 assert.equal(task.input.demandM3s,null);
 assert.equal((await production.run()).report.tasks[0].status,'blocked');
 await workflow.prepare(); assert.equal((await workflow.apply(objectId)).mode,'current');
 assert.deepEqual(production.session(),before);
});

test('project switching, concurrent changes, and invalid editors invalidate the selection without touching the task', async () => {
 const {records,production} = await fixture();
 let current = records, pending = null;
 const workflow = createDrainageWorkflow(production,async()=>{
  if(pending){const gate=pending; pending=null; await gate;}
  return structuredClone(current);
 });
 await workflow.prepare();
 current = {...records,projectId:'other', platformProject:{...records.platformProject,id:'other'}};
 await assert.rejects(workflow.apply(objectId),/工程、选定模型/);
 assert.equal(production.state().workspace.tasks.length,0);
 current = records; await workflow.prepare();
 let release; pending=new Promise(resolve=>release=resolve);
 const applying=workflow.apply(objectId);
 production.edit(workspace=>{workspace.name='independent edit';});
 release(); await assert.rejects(applying,/工作区已变化/);
 assert.equal(production.state().workspace.name,'independent edit');
 assert.equal(production.state().workspace.tasks.length,0);
 await workflow.prepare();
 production.setJSON('parameters','[',()=>{});
 await assert.rejects(workflow.apply(objectId),/工作区已变化/);
 assert.equal(production.state().invalidCount,1);
});

test('changing only the saved document byte revision also invalidates a captured preview', async () => {
 const {records,production} = await fixture();
 const workflow = createDrainageWorkflow(production,async()=>records);
 await workflow.prepare();
 records.buildingRecord.revision++;
 await assert.rejects(workflow.apply(objectId),/保存版本已改变/);
 assert.equal(production.state().workspace.tasks.length,0);
});

test('legacy task IDs survive explicit rebinding; multiple manual load cases require individual review', async () => {
 const {records,production}=await fixture();
 const workflow=createDrainageWorkflow(production,async()=>records);
 await workflow.prepare();
 await workflow.apply(objectId);
 production.edit(w=>{
  w.tasks[0].id='historical-drain';
  w.tasks[0].input.expectedProjectSHA256='3'.repeat(64);
  w.tasks[0].input.geometrySource='manually entered geometry source';
 });
 const {candidates}=await workflow.prepare();
 assert.equal(candidates.find(c=>c.objectId===objectId).mode,'update');
 await assert.rejects(workflow.apply(objectId),/请先核对/);
 const updated=await workflow.apply(objectId,true);
 assert.equal(updated.taskId,'historical-drain');
 const task=production.state().workspace.tasks[0];
 assert.equal(task.input.geometrySource,'manually entered geometry source');
 assert.equal(production.state().workspace.tasks.length,1);
 production.edit(w=>w.tasks.push({...structuredClone(task),id:'other-flow-case'}));
 assert.equal((await workflow.prepare()).candidates.find(c=>c.objectId===objectId).mode,'conflict');
 await assert.rejects(workflow.apply(objectId,true),/有效管段/);
 assert.equal(production.state().workspace.tasks.length,2);
});
