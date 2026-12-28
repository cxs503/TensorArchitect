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

// Replacing the model before rebind must not erase the original identity boundary.
for(const [use,floors,width,depth] of [['storage',1,38,22],['residential',3,32,21]]){
 test(`${use}: direct model attachment and file import preserve the original task lineage`,async()=>{
  const {attachProductionProjectModel,replaceProductionProjectModel}=await import('../../dist/design-production-ui.js');
  const p=createBuildingProject({name:use,floorCount:floors,width,depth});p.id='lineage-'+use;p.revision=3;p.brief.use=use;
  const initial=normalizeBuildingProject(p),space=initial.spaces[0],task=createProductionTask('architecture.schedules',{taskId:'schedule',project:initial,example:true});task.spaceIds=[space.id];
  const pump=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true}),missing=createProductionTask('plumbing.pump-input-power',{taskId:'missing',example:false});
  const w=createDesignProduction({project:initial});w.tasks=[task,pump,missing];const c=createProductionController();c.load(w);
  const get=(r,id)=>r.tasks.find(t=>t.id===id),report=(await c.run(options)).report,before=c.session();assert.equal(get(report,'schedule').status,'calculated');
  const next=structuredClone(initial);next.revision++;next.levels[0].slabThickness-=.05;const successor=normalizeBuildingProject(next);
  const receipt=async project=>{const raw=JSON.stringify(project);return {id:'doc-'+use,revision:8,project,sha256:await sha256(raw),bytes:utf8.encode(raw).length};};
  const cases=[[normalizeBuildingProject({...successor,id:'foreign-'+use}),/项目标识变化/],[normalizeBuildingProject({...initial,revision:2}),/模型修订已过期/],[normalizeBuildingProject({...successor,revision:3}),/同一模型修订内容冲突/]];
  for(const [candidate,pattern] of cases){const record=await receipt(candidate);assert.throws(()=>attachProductionProjectModel(c.state().workspace,record),pattern);assert.throws(()=>replaceProductionProjectModel(c,candidate),pattern);assert.deepEqual(c.session(),before);assert.deepEqual(c.state().report,report);}
  replaceProductionProjectModel(c,successor);const stale=(await c.run(options)).report;assert.equal(get(stale,'schedule').status,'stale');assert.equal(get(stale,'pump').resultSHA256,get(report,'pump').resultSHA256);assert.equal(get(stale,'missing').status,'blocked');
  c.rebind(['schedule']);const updated=(await c.run(options)).report;assert.equal(get(updated,'schedule').status,'calculated');assert.equal(get(updated,'pump').resultSHA256,get(report,'pump').resultSHA256);assert.equal(get(updated,'missing').status,'blocked');
  const room=get(updated,'schedule').result.results.rooms.find(r=>r.id===space.id);assert.ok(Math.abs(room.modelStructuralClearHeightM-(initial.levels[0].height-initial.levels[0].slabThickness+.05))<1e-9);
  assert.equal(initial.revision,3);assert.equal(before.workspace.project.levels[0].slabThickness,initial.levels[0].slabThickness);
 });
}

for(const [use,floors,width,depth] of [['impact-office',2,28,18],['impact-workshop',4,36,24]]){
 test(`${use}: read-only saved-model impact and actual downstream recompute`,async()=>{
  const p=createBuildingProject({name:use,floorCount:floors,width,depth});p.id=use;p.revision=2;
  const old=normalizeBuildingProject(p),space=old.spaces.find(s=>s.kind==='office'),other=old.spaces.find(s=>s.levelId!==space.levelId),w=createDesignProduction({project:old});
  const schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project:old,example:true});schedule.spaceIds=[space.id];
  const otherSchedule=createProductionTask('architecture.schedules',{taskId:'other-schedule',project:old,example:true});otherSchedule.spaceIds=[other.id];
  const pump=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true}),dependent=createProductionTask('plumbing.pump-input-power',{taskId:'dependent',example:true});dependent.dependsOn=['schedule'];
  const energy=createProductionTask('energy.building-thermal.account',{taskId:'energy',example:true});energy.bindings=[{targetPath:['accounting','steps','0','electricLoadsKW','pumps'],source:{kind:'task',id:'dependent',path:['results','results','electricalInputPowerW'],unit:'W'},targetUnit:'kW',conversion:'W-to-kW'}];
  const missing=createProductionTask('plumbing.pump-input-power',{taskId:'missing',example:false});w.tasks=[energy,otherSchedule,dependent,schedule,pump,missing];
  const c=createProductionController();c.load(w);const get=(r,id)=>r.tasks.find(t=>t.id===id),before=(await c.run(options)).report;assert.equal(get(before,'energy').status,'calculated');
  const start=c.session(),candidate=structuredClone(old);candidate.revision++;candidate.levels.find(l=>l.id===space.levelId).slabThickness-=.1;candidate.spaces.find(s=>s.id===space.id).kind='meeting';
  const model=normalizeBuildingProject(candidate),saved=async project=>{const raw=JSON.stringify(project);return {id:'doc-'+use,revision:4,project,sha256:await sha256(raw),bytes:utf8.encode(raw).length};};
  const receipt=await saved(model),readSelection=()=>({projectId:'platform-'+use,buildingDocumentId:receipt.id}),args={readSelection,loadProjectModel:async()=>receipt};
  const preview=await rebindCurrentProductionModel(c,{...args,previewOnly:true}),impact=preview.impact;
  assert.equal(impact.previousRevision,2);assert.equal(impact.currentRevision,3);assert.equal(impact.automaticReuseAllowed,false);assert.equal(impact.engineeringApproved,false);assert.ok(impact.changes.find(x=>x.id===space.id).fields.includes('source:spaces'));
  assert.deepEqual(get(impact,'schedule').changedRefs,[space.id]);assert.deepEqual(get(impact,'schedule').changedLevelRefs,[space.id]);assert.equal(get(impact,'other-schedule').versionStale,true);assert.deepEqual(get(impact,'other-schedule').changedRefs,[]);
  assert.deepEqual(get(impact,'dependent').upstreamStaleIds,['schedule']);assert.deepEqual(get(impact,'energy').upstreamStaleIds,['schedule']);assert.equal(get(impact,'pump').versionStale,false);assert.deepEqual(get(impact,'pump').upstreamStaleIds,[]);assert.deepEqual(c.session(),start);assert.deepEqual(c.state().report,before);
  const foreign=await saved(normalizeBuildingProject({...model,id:'foreign-'+use}));await assert.rejects(rebindCurrentProductionModel(c,{...args,loadProjectModel:async()=>foreign,previewOnly:true}),/项目标识变化/);
  let reads=0;await assert.rejects(rebindCurrentProductionModel(c,{...args,loadProjectModel:async()=>++reads===1?receipt:{...receipt,revision:5},previewOnly:true}),/保存版本已变化/);assert.deepEqual(c.session(),start);assert.deepEqual(c.state().report,before);
  const {productionModelImpact}=await import('../../dist/design-production-ui.js');const invalid=structuredClone(w);invalid.tasks.find(t=>t.id==='schedule').objectIds=['absent-object'];assert.deepEqual(get(productionModelImpact(invalid,model),'schedule').missingRefs,['absent-object']);
  await rebindCurrentProductionModel(c,{...args,taskIds:['schedule']});const after=(await c.run(options)).report;assert.equal(get(after,'schedule').status,'calculated');assert.equal(get(after,'energy').status,'calculated');assert.equal(get(after,'other-schedule').status,'stale');assert.equal(get(after,'missing').status,'blocked');assert.equal(get(after,'pump').resultSHA256,get(before,'pump').resultSHA256);
  const room=get(after,'schedule').result.results.rooms.find(r=>r.id===space.id),oldRoom=get(before,'schedule').result.results.rooms.find(r=>r.id===space.id);assert.ok(Math.abs(room.modelStructuralClearHeightM-oldRoom.modelStructuralClearHeightM-.1)<1e-9);assert.equal(room.occupants,null);
 });
}

// A bulk command is one transaction: missing references must not promote a stale task.
for(const [use,floors,width,depth] of [['bulk-office',2,32,20],['bulk-retail',4,40,24]]){
 test(`${use}: bulk rebind rejects removed room before changing any production state`,async()=>{
  const p=createBuildingProject({name:use,floorCount:floors,width,depth});p.id=use;p.revision=2;
  const old=normalizeBuildingProject(p),removed=old.spaces.find(s=>s.kind==='office'),other=old.spaces.find(s=>s.levelId!==removed.levelId),w=createDesignProduction({project:old});
  const schedule=(id,space)=>{const t=createProductionTask('architecture.schedules',{taskId:id,project:old,example:true});t.spaceIds=[space.id];return t;};
  const a=schedule('removed-room',removed),b=schedule('remaining-room',other),pump=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true}),dependent=createProductionTask('plumbing.pump-input-power',{taskId:'dependent',example:true});dependent.dependsOn=[a.id];w.tasks=[a,b,pump,dependent];
  const c=createProductionController();c.load(w);const get=(r,id)=>r.tasks.find(t=>t.id===id),before=(await c.run(options)).report;
  assert.equal(get(before,a.id).status,'calculated');assert.equal(get(before,dependent.id).status,'calculated');
  const prior=c.state(),session=c.session(),candidate=structuredClone(old);candidate.revision++;candidate.spaces.find(s=>s.id===removed.id).id='replacement-room';
  const model=normalizeBuildingProject(candidate),raw=JSON.stringify(model),record={id:'doc-'+use,revision:3,project:model,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
  const args={readSelection:()=>({projectId:'platform-'+use,buildingDocumentId:record.id}),loadProjectModel:async()=>record};
  const impact=(await rebindCurrentProductionModel(c,{...args,previewOnly:true})).impact;assert.deepEqual(get(impact,a.id).missingRefs,[removed.id]);
  await assert.rejects(rebindCurrentProductionModel(c,args),/引用无效/);assert.deepEqual(c.session(),session);assert.deepEqual(c.state(),prior);
  await rebindCurrentProductionModel(c,{...args,taskIds:[b.id]});const after=(await c.run(options)).report;
  assert.equal(get(after,b.id).status,'calculated');assert.equal(get(after,a.id).status,'stale');assert.equal(get(after,dependent.id).status,'blocked');assert.equal(get(after,pump.id).resultSHA256,get(before,pump.id).resultSHA256);
  const localPrior=c.state();assert.throws(()=>c.rebind(),/引用无效/);assert.deepEqual(c.state(),localPrior);
  c.edit(v=>v.tasks.find(t=>t.id===a.id).spaceIds=['replacement-room']);await rebindCurrentProductionModel(c,args);const recovered=(await c.run(options)).report;
  assert.equal(get(recovered,a.id).status,'calculated');assert.equal(get(recovered,dependent.id).status,'calculated');assert.equal(get(recovered,pump.id).resultSHA256,get(before,pump.id).resultSHA256);
 });
}

// Existing workbench action must not silently re-hash old finish conditions.
for(const [name,floors,width,depth,roomWidth,roomDepth] of [['finish-retail',1,32,24,6,4],['finish-office',3,45,28,9,5]])test(`${name}: prepare the same finish task on a saved successor, then independently remeasure and price`,async()=>{
 const {prepareCurrentHorizontalFinishTask}=await import('../../dist/design-production-ui.js');
 const p=createBuildingProject({name,floorCount:floors,width,depth});p.id=name;p.revision=2;
 p.spaces=[{...p.spaces[0],id:'room-a',name:'Selected room',x:2,y:2,width:roomWidth,depth:roomDepth},{...p.spaces.find(s=>s.levelId===p.levels.at(-1).id),id:'room-b',name:'Other room',x:width-7,y:depth-7,width:4,depth:4}];
 const old=normalizeBuildingProject(p),c=createProductionController();c.load(createDesignProduction({project:old}));
 const receipt=async(project,revision)=>({id:'document-'+name,revision,project,sha256:await sha256(JSON.stringify(project)),bytes:utf8.encode(JSON.stringify(project)).length});
 let stored=await receipt(old,1);const selection={projectId:'platform-'+name,buildingDocumentId:stored.id},args={readSelection:()=>selection,readCurrent:async()=>({projectId:selection.projectId,buildingRecord:stored})};
 const a=await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'room-a'}),b=await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'room-b'});assert.notEqual(a.taskId,b.taskId);
 const source='explicit synthetic verification, not actual approval',rate=value=>({value,source,region:'synthetic',date:'2026-12-23'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,exclusions:[],rate:rate(value)});
 function supply(w,id,floorRate){const t=w.tasks.find(t=>t.id===id);t.input.horizontalFinish.currency='CNY';t.input.horizontalFinish.selections=[{spaceId:t.spaceIds[0],floor:face(.05,floorRate),ceiling:face(2.7,100),requiredClearHeightM:2.5,clearHeightSource:source}];t.basis.source=source;}
 c.edit(w=>{supply(w,a.taskId,80);supply(w,b.taskId,80);w.tasks.push(createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true}));const d=createProductionTask('plumbing.pump-input-power',{taskId:'dependent',example:true});d.dependsOn=[a.taskId];w.tasks.push(d);});
 const get=(r,id)=>r.tasks.find(t=>t.id===id),r0=(await c.run(options)).report,prior=c.session();assert.equal(get(r0,a.taskId).status,'calculated',JSON.stringify(get(r0,a.taskId).error));assert.equal(get(r0,a.taskId).result.results.selectedScopeTotal,roomWidth*roomDepth*180);assert.equal(get(r0,b.taskId).status,'calculated');
 const noChange=await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'room-a',confirmReset:async()=>{assert.fail('same version must not reset');}});assert.equal(noChange.reset,false);assert.deepEqual(c.session(),prior);assert.deepEqual(c.state().report,r0);
 const next=structuredClone(old);next.revision++;next.spaces[0].width+=1;const revised=normalizeBuildingProject(next);stored=await receipt(revised,2);const priorState=c.state();
 const rejected=await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'room-a'});assert.equal(rejected.discarded,true);assert.deepEqual(c.state(),priorState);
 const bad={...stored,sha256:'0'.repeat(64)};await assert.rejects(prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'room-a',readCurrent:async()=>({projectId:selection.projectId,buildingRecord:bad})}),/摘要不符/);assert.deepEqual(c.state(),priorState);
 const foreign=await receipt(normalizeBuildingProject({...revised,id:'foreign-'+name}),2);await assert.rejects(prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'room-a',readCurrent:async()=>({projectId:selection.projectId,buildingRecord:foreign})}),/标识变化|标识、修订/);assert.deepEqual(c.state(),priorState);
 const later=normalizeBuildingProject({...revised,revision:4});await assert.rejects(prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'room-a',confirmReset:async()=>{stored=await receipt(later,3);return true;}}),/保存模型已变化/);assert.deepEqual(c.state(),priorState);
 stored=await receipt(revised,2);let history;const opened=await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'room-a',confirmReset:async diff=>{assert.equal(diff.taskId,a.taskId);history=JSON.parse(JSON.stringify(c.session()));return true;}});assert.equal(opened.reset,true);assert.equal(opened.taskId,a.taskId);assert.deepEqual(history,prior);
 assert.deepEqual(c.state().workspace.tasks.slice(1),prior.workspace.tasks.slice(1));assert.equal(c.state().workspace.tasks[0].input.horizontalFinish.selections[0].floor.offsetM,null);
 const pending=(await c.run(options)).report;assert.equal(get(pending,a.taskId).status,'blocked');assert.equal(get(pending,b.taskId).status,'stale');assert.equal(get(pending,'dependent').status,'blocked');assert.equal(get(pending,'pump').resultSHA256,get(r0,'pump').resultSHA256);
 c.edit(w=>supply(w,a.taskId,90));const r1=(await c.run(options)).report,finished=get(r1,a.taskId);assert.equal(finished.status,'calculated',JSON.stringify(finished.error));assert.equal(finished.result.results.selectedScopeTotal,(roomWidth+1)*roomDepth*190);assert.equal(get(r1,'dependent').status,'calculated');assert.equal(get(r1,'pump').resultSHA256,get(r0,'pump').resultSHA256);assert.notEqual(finished.resultSHA256,get(r0,a.taskId).resultSHA256);
 const d=await c.delivery(options);assert.equal(d.manifest.readyForConstruction,false);assert.ok(d.files.some(f=>f.name===`tasks/${a.taskId}/tables/horizontal-finish-quantities.csv`));assert.ok(d.sheets.some(s=>s.taskId===a.taskId&&s.dxf));assert.deepEqual(history,prior);
 console.log('finish revision evidence',JSON.stringify({name,floors,oldArea:roomWidth*roomDepth,newArea:(roomWidth+1)*roomDepth,oldCost:get(r0,a.taskId).result.results.selectedScopeTotal,newCost:finished.result.results.selectedScopeTotal,priorSnapshotUnchanged:true,otherTaskUnchanged:true,independentPumpUnchanged:true,stageDrawings:d.sheets.filter(s=>s.taskId===a.taskId).length}));
});

for(const [name,floors,width,depth] of [['review-office',2,28,18],['review-retail',4,36,24]]){
 test(name+': apply an exact impact preview once, preserving unselected bindings',async()=>{
  const initial=normalizeBuildingProject({...createBuildingProject({name,floorCount:floors,width,depth}),id:name,revision:2});
  const workspace=createDesignProduction({project:initial}),room=initial.spaces.find(s=>s.kind==='office');
  const schedule=id=>{
   const t=createProductionTask('architecture.schedules',{taskId:id,project:initial,example:true});
   t.spaceIds=[room.id];return t;
  };
  const disabled=schedule('disabled');disabled.enabled=false;
  const dependent=createProductionTask('plumbing.pump-input-power',{taskId:'dependent',example:true});
  dependent.dependsOn=['second'];
  workspace.tasks=[schedule('first'),schedule('second'),schedule('remaining'),disabled,dependent,
   createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];
  const c=createProductionController();c.load(workspace);
  const before=(await c.run(options)).report,session=c.session(),get=(report,id)=>report.tasks.find(t=>t.id===id);
  const next=structuredClone(initial);next.revision++;next.levels.find(l=>l.id===room.levelId).slabThickness-=.1;
  const snapshot=async project=>{
   const normalized=normalizeBuildingProject(project),raw=JSON.stringify(normalized);
   return {id:'doc-'+name,revision:4,project:normalized,bytes:utf8.encode(raw).length,sha256:await sha256(raw)};
  };
  const receipt=await snapshot(next),selection={projectId:'platform-'+name,buildingDocumentId:receipt.id};
  const args={readSelection:()=>selection,loadProjectModel:async()=>receipt};
  const preview=()=>rebindCurrentProductionModel(c,{...args,previewOnly:true});
  const apply=(reviewedPreview,overrides={})=>rebindCurrentProductionModel(c,{...args,reviewedPreview,taskIds:['first','second'],...overrides});
  const first=await preview();
  await assert.rejects(apply(structuredClone(first)),/预览/);
  get(first.impact,'disabled').enabled=true;
  for(const taskIds of [null,[],['first','first'],['first','disabled'],['first','pump'],['dependent'],['unknown']]){
   await assert.rejects(apply(first,{taskIds}),/任务/);
  }
  const elsewhere=createProductionController();elsewhere.load(workspace);await rebindCurrentProductionModel(elsewhere,{...args,previewOnly:true});
  await assert.rejects(rebindCurrentProductionModel(elsewhere,{...args,reviewedPreview:first,taskIds:['first']}),/预览/);
  await assert.rejects(apply(first,{readSelection:()=>({...selection,projectId:'switched'})}),/选择已变化/);
  // Two consistent reads of a later document must not authorize the old selection.
  const altered=structuredClone(next);altered.levels[0].slabThickness+=.01;
  const changed=await snapshot(altered),prior=await preview();prior.record.sha256=changed.sha256;
  await assert.rejects(apply(prior,{loadProjectModel:async()=>changed}),/预览后模型/);
  let n=0;
  await assert.rejects(apply(await preview(),{loadProjectModel:async()=>++n===1?receipt:changed}),/保存版本已变化/);
  assert.deepEqual(c.session(),session);assert.deepEqual(c.state().report,before);
  const stale=await preview();c.load(workspace);await assert.rejects(apply(stale),/预览/);
  const invalid=structuredClone(workspace);invalid.tasks[1].spaceIds=['deleted-space'];c.load(invalid);
  const invalidSession=c.session();await assert.rejects(apply(await preview()),/引用/);assert.deepEqual(c.session(),invalidSession);
  c.load(workspace);const fresh=await preview();assert.equal((await apply(fresh)).discarded,false);
  await assert.rejects(apply(fresh),/预览/);
  assert.equal(c.state().report,null);
  const report=(await c.run(options)).report;
  for(const id of ['first','second']){
   assert.equal(get(c.state().workspace,id).basis.status,'provisional');assert.equal(get(report,id).status,'calculated');
   const height=r=>get(r,id).result.results.rooms.find(s=>s.id===room.id).modelStructuralClearHeightM;
   assert.ok(Math.abs(height(report)-height(before)-.1)<1e-9);
  }
  assert.equal(get(report,'remaining').status,'stale');assert.equal(get(report,'dependent').status,'calculated');
  assert.equal(get(before,'pump').resultSHA256,get(report,'pump').resultSHA256);
 });
}

test('blank room schedule: task provenance is never silently treated as a calculation basis',async()=>{
 const {applyTaskSource}=await import('../../dist/project/model-impact-ui.js');
 const p=normalizeBuildingProject({...createBuildingProject({name:'source-office',floorCount:2,width:28,depth:18}),id:'source-office',revision:2});
 const w=createDesignProduction({project:p});
 w.tasks=['ready','later'].map(taskId=>createProductionTask('architecture.schedules',{taskId,project:p}));
 const c=createProductionController();c.load(w);assert.throws(()=>applyTaskSource(c,'ready'),/请先填写/);
 c.edit(v=>{v.tasks[0].basis.source='Synthetic office BIM R2';});
 const blank=(await c.run(options)).report;assert.equal(blank.tasks[0].status,'blocked');assert.match(blank.tasks[0].error.message,/basis.source/);
 const untouched=c.session().workspace.tasks[1];applyTaskSource(c,'ready');
 assert.equal(c.state().report,null);assert.equal(c.state().workspace.tasks[0].basis.status,'provisional');
 assert.deepEqual(c.session().workspace.tasks[1],untouched);
 const report=(await c.run(options)).report;
 assert.equal(report.tasks[0].status,'calculated');assert.equal(report.tasks[1].status,'blocked');
 assert.equal(report.tasks[0].input.basis.source,'Synthetic office BIM R2');
 c.edit(v=>{v.tasks[0].basis.source='Later note';});
 const before=c.session();assert.throws(()=>applyTaskSource(c,'ready'),/已有计算依据/);assert.deepEqual(c.session(),before);
 c.setJSON('task:later:input','{',()=>{});assert.throws(()=>applyTaskSource(c,'later'),/完成编辑/);assert.equal(c.state().invalidCount,1);
});

for(const [use,floors,width,depth] of [['office-building-impact',2,28,18],['workshop-building-impact',4,36,24]]){
 test(`${use}: parent building source changes identify only referenced objects in that building`,async()=>{
  const p=createBuildingProject({name:use,floorCount:floors,width,depth});p.id=use;p.revision=2;
  p.site.width=180;
  p.buildings.push({id:'SECOND',name:'Independent annex',x:100,y:12,width:15,depth:12,locked:false});
  p.levels.push({id:'ANNEX-L1',buildingId:'SECOND',name:'Annex level',elevation:0,height:4,slabThickness:.3,locked:false});
  p.spaces.push({id:'ANNEX-ROOM',name:'Annex space',levelId:'ANNEX-L1',programId:null,kind:'service',x:1,y:1,width:8,depth:6,locked:false});
  const initial=normalizeBuildingProject(p),space=initial.spaces[0],w=createDesignProduction({project:initial});
  const schedule=(id,ref)=>{const t=createProductionTask('architecture.schedules',{taskId:id,project:initial,example:true});t.spaceIds=[ref];return t;};
  w.tasks=[schedule('main',space.id),schedule('annex','ANNEX-ROOM'),createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];
  const c=createProductionController();c.load(w);const before=await c.run(options),prior=c.session();
  const next=structuredClone(initial);next.revision++;next.buildings[0].x+=.5;next.buildings[0].name+=' revised';
  const model=normalizeBuildingProject(next),raw=JSON.stringify(model),record={id:'doc-'+use,revision:3,project:model,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
  const args={readSelection:()=>({projectId:'platform-'+use,buildingDocumentId:record.id}),loadProjectModel:async()=>record};
  const preview=await rebindCurrentProductionModel(c,{...args,previewOnly:true}),impact=preview.impact,get=(r,id)=>r.tasks.find(t=>t.id===id);
  assert.ok(impact.changes.find(x=>x.id===initial.buildings[0].id)?.fields.includes('source:buildings'));
  assert.deepEqual(get(impact,'main').changedBuildingRefs,[space.id]);
  assert.deepEqual(get(impact,'annex').changedBuildingRefs,[]);
  assert.deepEqual(get(impact,'pump').changedBuildingRefs,[]);
  assert.equal(get(impact,'annex').versionStale,true);assert.equal(get(impact,'pump').versionStale,false);
  assert.deepEqual(c.session(),prior);assert.deepEqual(c.state().report,before.report);
  await rebindCurrentProductionModel(c,{...args,taskIds:['main'],reviewedPreview:preview});
  const after=(await c.run(options)).report;
  assert.equal(get(after,'main').status,'calculated');assert.equal(get(after,'annex').status,'stale');assert.equal(get(after,'pump').resultSHA256,get(before.report,'pump').resultSHA256);
 });
}


for(const [name,floors,profile,area,newProfile,newArea] of [
 ['polygon-picker-office',2,[[2,2],[10,2],[10,6],[7,6],[7,8],[2,8]],42,[[2,2],[10,2],[10,6],[7,6],[7,9],[2,9]],47],
 ['polygon-picker-storage',3,[[2,2],[14,2],[2,10]],48,[[2,2],[16,2],[2,10]],56]
])test(name+': current authored polygon room to real finish production',async()=>{
 const {createBimProject}=await import('../../dist/core/bim-model.js');
 const {emptyAuthoringData}=await import('../../dist/core/bim-authoring.js');
 const {prepareCurrentHorizontalFinishTask,currentHorizontalFinishRoomChoices}=await import('../../dist/design-production-ui.js');
 const p=createBimProject({id:name,name,floorCount:floors,width:32,depth:24});
 p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.elements=[];p.bim.assignments=[];p.bim.authoring=emptyAuthoringData();p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);
 const room=(id,levelId,points,phase='new')=>({id,name:id,levelId,kind:'office',profile:points,holes:[],boundary:[],typeId:null,materialId:null,phase,locked:false});
 p.bim.authoring.rooms=[room('R',p.levels[0].id,profile),room('S',p.levels.at(-1).id,[[2,2],[5,2],[5,5],[2,5]]),room('D',p.levels[0].id,[[20,2],[24,2],[20,5]],'demolished')];
 const model=normalizeBuildingProject(p),c=createProductionController();c.load(createDesignProduction({project:model}));
 const receipt=async(project,revision)=>({id:'document-'+name,revision,project,sha256:await sha256(JSON.stringify(project)),bytes:utf8.encode(JSON.stringify(project)).length});
 let stored=await receipt(model,1);const selection={projectId:'platform-'+name,buildingDocumentId:stored.id},args={readSelection:()=>selection,readCurrent:async()=>({projectId:selection.projectId,buildingRecord:stored})};
 const choices=currentHorizontalFinishRoomChoices(model);assert.equal(choices.find(r=>r.id==='R').geometryMode,'authored-polygon');assert.equal(choices.find(r=>r.id==='S').geometryMode,null);assert.ok(!choices.some(r=>r.id==='D'));
 await assert.rejects(prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'D'}),/不支持完成面/);
 const a=await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'R'}),b=await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'S'});
 const source='synthetic explicitly supplied rate and geometry basis',rate=value=>({value,source,region:'synthetic',date:'2026-12-28'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,exclusions:[],rate:rate(value)});
 function supply(w,id){const t=w.tasks.find(t=>t.id===id);t.input.horizontalFinish.currency='CNY';t.input.horizontalFinish.selections=[{spaceId:t.spaceIds[0],floor:face(.05,80),ceiling:face(2.7,100),requiredClearHeightM:2.5,clearHeightSource:source}];t.basis.source=source;}
 const get=(r,id)=>r.tasks.find(t=>t.id===id),near=(x,y)=>assert.ok(Math.abs(x-y)<1e-7,`${x} != ${y}`);
 c.edit(w=>{supply(w,a.taskId);supply(w,b.taskId);w.tasks.push(createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true}));});
 const r0=(await c.run(options)).report;assert.equal(get(r0,a.taskId).status,'calculated',JSON.stringify(get(r0,a.taskId).error));near(get(r0,a.taskId).result.results.selectedScopeTotal,area*180);assert.equal(get(r0,b.taskId).status,'calculated');
 const before=c.session();assert.equal((await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'R'})).reset,false);assert.deepEqual(c.session(),before);
 const next=structuredClone(model);next.revision++;next.bim.authoring.rooms.find(r=>r.id==='R').profile=newProfile;const revised=normalizeBuildingProject(next);stored=await receipt(revised,2);
 assert.equal((await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'R'})).discarded,true);assert.deepEqual(c.session(),before);
 const bad={...stored,sha256:'0'.repeat(64)};await assert.rejects(prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'R',readCurrent:async()=>({projectId:selection.projectId,buildingRecord:bad})}),/摘要不符/);
 const changed=await prepareCurrentHorizontalFinishTask(c,{...args,spaceId:'R',confirmReset:async()=>true});assert.equal(changed.taskId,a.taskId);assert.equal(changed.reset,true);assert.deepEqual(c.state().workspace.tasks.slice(1),before.workspace.tasks.slice(1));
 const pending=(await c.run(options)).report;assert.equal(get(pending,a.taskId).status,'blocked');assert.equal(get(pending,b.taskId).status,'stale');assert.equal(get(pending,'pump').resultSHA256,get(r0,'pump').resultSHA256);
 c.edit(w=>supply(w,a.taskId));const restored=createProductionController();restored.restore(JSON.parse(JSON.stringify(c.session())));const r1=(await restored.run(options)).report;assert.equal(get(r1,a.taskId).status,'calculated',JSON.stringify(get(r1,a.taskId).error));near(get(r1,a.taskId).result.results.selectedScopeTotal,newArea*180);assert.notEqual(get(r1,a.taskId).resultSHA256,get(r0,a.taskId).resultSHA256);
 const d=await restored.delivery(options);assert.equal(d.manifest.readyForConstruction,false);assert.ok(d.files.some(f=>f.name===`tasks/${a.taskId}/tables/horizontal-finish-quantities.csv`));assert.ok(d.sheets.some(s=>s.taskId===a.taskId&&s.dxf));
 console.log(JSON.stringify({name,area,newArea,oldCost:area*180,newCost:newArea*180,independentPumpUnchanged:true}));
});
