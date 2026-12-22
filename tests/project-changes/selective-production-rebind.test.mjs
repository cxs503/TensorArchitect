import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {createDesignProduction,createProductionTask} from '../../dist/core/design-production.js';
import {createProductionController,rebindCurrentProductionModel} from '../../dist/design-production-ui.js';
import {sha256,utf8} from '../../dist/core/production-data.js';
const options={createdAt:'2026-12-22T06:00:00.000Z'};
for(const [use,floors,width,depth] of [['office',2,28,18],['retail',4,36,24]]){
 test('selective reviewed task rebind and actual recomputation: '+use,async()=>{
  const p=createBuildingProject({name:use,floorCount:floors,width,depth});p.id='synthetic-'+use;p.revision=2;
  const initial=normalizeBuildingProject(p),w=createDesignProduction({project:initial}),level=initial.levels[0],space=initial.spaces.find(s=>s.levelId===level.id&&s.kind==='office');
  const schedule=id=>{const t=createProductionTask('architecture.schedules',{taskId:id,project:initial,example:true});t.spaceIds=[space.id];return t;};
  const a=schedule('a'),b=schedule('b'),pump=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true}),dependent=createProductionTask('plumbing.pump-input-power',{taskId:'dependent',example:true}),missing=createProductionTask('plumbing.pump-input-power',{taskId:'missing',example:false});dependent.dependsOn=['b'];w.tasks=[a,b,pump,dependent,missing];
  const c=createProductionController();c.load(w);const initialReport=(await c.run(options)).report,get=(r,id)=>r.tasks.find(t=>t.id===id),old=get(initialReport,'a');assert.equal(old.status,'calculated');
  c.edit(v=>v.reviews.push({id:'review',taskId:'a',role:'checker',reviewer:'synthetic witness',date:options.createdAt,decision:'changes-requested',resultSHA256:old.resultSHA256,note:'check new slab'}));
  const next=structuredClone(initial);next.revision++;next.levels[0].slabThickness-=.1;const model=normalizeBuildingProject(next),raw=JSON.stringify(model),record={id:'document-'+use,revision:2,project:model,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
  const readSelection=()=>({projectId:'platform-'+use,buildingDocumentId:record.id}),loadProjectModel=async()=>record,before=c.session();
  for(const ids of [['pump'],['absent'],['a','a']]){await assert.rejects(rebindCurrentProductionModel(c,{readSelection,loadProjectModel,taskIds:ids}),/任务/);assert.deepEqual(c.session(),before);}
  const invalid=structuredClone(before);invalid.workspace.tasks[0].spaceIds=['missing-space'];c.restore(invalid);const unchanged=c.session();await assert.rejects(rebindCurrentProductionModel(c,{readSelection,loadProjectModel,taskIds:['a']}),/引用无效/);assert.deepEqual(c.session(),unchanged);c.restore(before);
  const foreign=normalizeBuildingProject({...model,id:'foreign-'+use}),otherRaw=JSON.stringify(foreign);await assert.rejects(rebindCurrentProductionModel(c,{readSelection,loadProjectModel:async()=>({...record,project:foreign,sha256:await sha256(otherRaw),bytes:utf8.encode(otherRaw).length}),taskIds:['a']}),/项目标识变化/);assert.deepEqual(c.session(),before);
  // Bulk rebind must enforce the same identity/version boundary as single-task rebind.
  const savedRecord=async project=>{const raw=JSON.stringify(project);return {...record,project,sha256:await sha256(raw),bytes:utf8.encode(raw).length};};
  const conflicting=normalizeBuildingProject({...model,revision:initial.revision});
  const older=normalizeBuildingProject({...initial,revision:initial.revision-1});
  const retainedReport=(await c.run(options)).report;assert.equal(get(retainedReport,'a').status,'calculated');assert.equal(c.state().canExport,true);
  for(const ids of [null,['a']])for(const [candidate,pattern] of [[foreign,/项目标识变化/],[older,/模型修订已过期/],[conflicting,/同一模型修订内容冲突/]]){
   const receipt=await savedRecord(candidate);const prior=c.state();await assert.rejects(rebindCurrentProductionModel(c,{readSelection,loadProjectModel:async()=>receipt,taskIds:ids}),pattern);assert.deepEqual(c.session(),before);assert.deepEqual(c.state().report,prior.report);assert.deepEqual(c.state().report,retainedReport);assert.equal(c.state().canExport,true);
  }
  let reads=0;await assert.rejects(rebindCurrentProductionModel(c,{readSelection,loadProjectModel:async()=>++reads===1?record:{...record,revision:3},taskIds:['a']}),/保存版本已变化/);assert.deepEqual(c.session(),before);
  const result=await rebindCurrentProductionModel(c,{readSelection,loadProjectModel,taskIds:['a']});assert.equal(result.discarded,false);const after=c.session();assert.equal(after.workspace.tasks[0].projectKey,buildingProjectKey(model));assert.equal(after.workspace.tasks[0].basis.status,'provisional');assert.deepEqual(after.workspace.tasks.slice(1),before.workspace.tasks.slice(1));assert.deepEqual(after.workspace.reviews,before.workspace.reviews);assert.equal(c.state().report,null);
  const restored=createProductionController();restored.restore(JSON.parse(JSON.stringify(after)));const report=(await restored.run(options)).report;
  assert.equal(get(report,'a').status,'calculated');assert.equal(get(report,'b').status,'stale');assert.equal(get(report,'dependent').status,'blocked');assert.equal(get(report,'missing').status,'blocked');assert.equal(get(report,'pump').resultSHA256,get(initialReport,'pump').resultSHA256);assert.equal(report.reviews[0].status,'stale-record');
  const room=get(report,'a').result.results.rooms.find(r=>r.id===space.id);assert.ok(Math.abs(room.modelStructuralClearHeightM-(level.height-level.slabThickness+.1))<1e-9);assert.equal(room.occupants,null);
  // Rebinding the remaining tasks to the same verified BIM revision is permitted.
  await rebindCurrentProductionModel(restored,{readSelection,loadProjectModel});const bulk=(await restored.run(options)).report;
  assert.equal(get(bulk,'b').status,'calculated');assert.equal(get(bulk,'dependent').status,'calculated');assert.equal(get(bulk,'missing').status,'blocked');assert.equal(get(bulk,'pump').resultSHA256,get(initialReport,'pump').resultSHA256);

 });
}

// A lost baseline must never be replaced by a different model with coincident object IDs.
for (const [use,floors,width,depth] of [['single-storey',1,42,20],['three-storey',3,29,17]]) {
 test(`${use}: missing original BIM does not authorize rebind of old task`,async()=>{
  const p=createBuildingProject({name:use,floorCount:floors,width,depth});p.id='origin-'+use;p.revision=2;
  const initial=normalizeBuildingProject(p),space=initial.spaces[0];
  const old=createProductionTask('architecture.schedules',{taskId:'old',project:initial,example:true});old.spaceIds=[space.id];
  const independent=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true});
  const foreign=normalizeBuildingProject({...initial,id:'other-'+use,revision:3}),raw=JSON.stringify(foreign),record={id:'doc-'+use,revision:4,project:foreign,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
  const args={readSelection:()=>({projectId:'platform-'+use,buildingDocumentId:record.id}),loadProjectModel:async()=>record};
  const c=createProductionController();const w=createDesignProduction();w.tasks=[old,independent];c.load(w);
  const report=(await c.run(options)).report;assert.equal(report.tasks.find(t=>t.id==='old').status,'stale');assert.equal(report.tasks.find(t=>t.id==='pump').status,'calculated');
  const before=c.session();
  for(const taskIds of [null,['old']]){await assert.rejects(rebindCurrentProductionModel(c,{...args,taskIds}),/原模型|来源模型/);assert.deepEqual(c.session(),before);assert.deepEqual(c.state().report,report);}
  // First-time, unbound tasks are still permitted to attach the selected model.
  const fresh=createDesignProduction();fresh.tasks=[{...old,projectKey:null},independent];c.load(fresh);
  await rebindCurrentProductionModel(c,{...args,taskIds:['old']});const after=(await c.run(options)).report;
  assert.equal(c.state().workspace.tasks[0].projectKey,buildingProjectKey(foreign));assert.equal(after.tasks.find(t=>t.id==='old').status,'calculated');assert.equal(after.tasks.find(t=>t.id==='pump').resultSHA256,report.tasks.find(t=>t.id==='pump').resultSHA256);
 });
 test(`${use}: invalid JSON editor blocks both rebind actions without mutation`,async()=>{
  const p=createBuildingProject({name:use,floorCount:floors,width,depth});p.id='edit-'+use;p.revision=2;const initial=normalizeBuildingProject(p);
  const task=createProductionTask('architecture.schedules',{taskId:'old',project:initial,example:true});const c=createProductionController();const w=createDesignProduction({project:initial});w.tasks=[task];c.load(w);
  c.setJSON('task:old:input','{',(v,x)=>v.tasks[0].input=x);assert.equal(c.state().invalidCount,1);const before=c.session(),state=c.state();
  const next=normalizeBuildingProject({...initial,revision:3}),raw=JSON.stringify(next),record={id:'doc-'+use,revision:4,project:next,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
  let reads=0;const args={readSelection:()=>({projectId:'platform-'+use,buildingDocumentId:record.id}),loadProjectModel:async()=>{reads++;return record;}};
  for(const taskIds of [null,['old']]){await assert.rejects(rebindCurrentProductionModel(c,{...args,taskIds}),/JSON/);assert.deepEqual(c.session(),before);assert.equal(c.state().generation,state.generation);}
  assert.equal(reads,0);
 });
}
