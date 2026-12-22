import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {createDesignProduction,createProductionTask} from '../../dist/core/design-production.js';
import {createProductionController,rebindCurrentProductionModel} from '../../dist/design-production-ui.js';
import {sha256,utf8} from '../../dist/core/production-data.js';
const options={createdAt:'2026-12-22T06:00:00.000Z'};
for(const [use,floors,width,depth] of [['office',2,28,18],['retail',4,36,24]]){
 test('selective reviewed task rebind and actual recomputation: '+use,async()=>{
  const p=createBuildingProject({name:use,floorCount:floors,width,depth});p.id='synthetic-'+use;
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
  let reads=0;await assert.rejects(rebindCurrentProductionModel(c,{readSelection,loadProjectModel:async()=>++reads===1?record:{...record,revision:3},taskIds:['a']}),/保存版本已变化/);assert.deepEqual(c.session(),before);
  const result=await rebindCurrentProductionModel(c,{readSelection,loadProjectModel,taskIds:['a']});assert.equal(result.discarded,false);const after=c.session();assert.equal(after.workspace.tasks[0].projectKey,buildingProjectKey(model));assert.equal(after.workspace.tasks[0].basis.status,'provisional');assert.deepEqual(after.workspace.tasks.slice(1),before.workspace.tasks.slice(1));assert.deepEqual(after.workspace.reviews,before.workspace.reviews);assert.equal(c.state().report,null);
  const restored=createProductionController();restored.restore(JSON.parse(JSON.stringify(after)));const report=(await restored.run(options)).report;
  assert.equal(get(report,'a').status,'calculated');assert.equal(get(report,'b').status,'stale');assert.equal(get(report,'dependent').status,'blocked');assert.equal(get(report,'missing').status,'blocked');assert.equal(get(report,'pump').resultSHA256,get(initialReport,'pump').resultSHA256);assert.equal(report.reviews[0].status,'stale-record');
  const room=get(report,'a').result.results.rooms.find(r=>r.id===space.id);assert.ok(Math.abs(room.modelStructuralClearHeightM-(level.height-level.slabThickness+.1))<1e-9);assert.equal(room.occupants,null);
 });
}
