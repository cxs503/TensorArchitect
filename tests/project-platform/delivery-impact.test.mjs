import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {createProductionTask,createDesignProduction,normalizeDesignProduction,createProductionDelivery,runDesignProduction} from '../../dist/core/design-production.js';
import {reviewProductionDelivery,compareDeliveryReviews} from '../../dist/core/project/delivery-review.js';
import {sha256,hashJSON} from '../../dist/core/production-data.js';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';
const createdAt='2026-12-22T03:00:00.000Z';
for(const cfg of [{id:'synthetic-2-storey',floorCount:2,width:28,depth:18},{id:'synthetic-4-storey',floorCount:4,width:36,depth:24}]){
 await test('verified stage dependency impact: '+cfg.id, async()=>{
 let p=createBuildingProject({name:cfg.id,floorCount:cfg.floorCount,width:cfg.width,depth:cfg.depth});p.id=cfg.id; p=normalizeBuildingProject(p);
 const w=createDesignProduction({name:cfg.id,project:p});w.requiredDisciplines=['architecture','plumbing'];
 const level=p.levels[0], selected=p.spaces.find(s=>s.levelId===level.id&&s.kind==='office');
 const schedule=createProductionTask('architecture.schedules',{taskId:'room-schedule',project:p,example:true});schedule.spaceIds=[selected.id];
 const pump=createProductionTask('plumbing.pump-input-power',{taskId:'independent-pump',example:true});
 const downstream=createProductionTask('plumbing.pump-input-power',{taskId:'dependent-pump',example:true});downstream.dependsOn=[schedule.id];
 const missing=createProductionTask('plumbing.pump-input-power',{taskId:'missing-pump',example:false});w.tasks=[schedule,pump,downstream,missing];
 const initial=await runDesignProduction(w,{createdAt});const get=(r,id)=>r.tasks.find(t=>t.id===id);const a=get(initial,'room-schedule');assert.equal(a.status,'calculated');assert.equal(get(initial,'missing-pump').status,'blocked');
 w.reviews=[{id:'synthetic-check',taskId:schedule.id,role:'checker',reviewer:'Synthetic test witness',date:createdAt,decision:'changes-requested',resultSHA256:a.resultSHA256,note:'Confirm changed slab thickness'},{id:'synthetic-prerequisite-check',taskId:downstream.id,role:'checker',reviewer:'Synthetic test witness',date:createdAt,decision:'changes-requested',resultSHA256:get(initial,downstream.id).resultSHA256,note:'Review dependent calculation against its prerequisite'}];
 async function issue(revision){
  w.revision=revision;const workspace=normalizeDesignProduction(w),model=workspace.project;
  const record={format:'tensorarchitect-project-production-baseline',schemaVersion:1,scope:'project-stage-delivery',project:{id:cfg.id,name:cfg.id,revision,sha256:await hashJSON({id:cfg.id,revision})},model:{documentId:cfg.id+'-model',revision:model.revision,sha256:await sha256(JSON.stringify(model)),modelId:model.id,modelRevision:model.revision,projectKey:buildingProjectKey(model),included:true},production:{revision,sha256:await hashJSON({workspace,revision}),workspaceSHA256:await hashJSON(workspace)},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
  const packet=await createProductionDelivery(workspace,{createdAt,projectBaseline:record});return {packet,review:await reviewProductionDelivery(packet.bytes,{expectedProjectId:cfg.id,expectedSHA256:packet.zipSHA256})};
 }
 const before=await issue(1);assert.equal(before.review.changeRequestCount,2);
 const edited=structuredClone(p);edited.revision++;edited.levels.find(l=>l.id===level.id).slabThickness-=.1;w.project=normalizeBuildingProject(edited);
 const stale=await issue(2);assert.equal(get(stale.review,'room-schedule').status,'stale');assert.equal(get(stale.review,'dependent-pump').status,'blocked');assert.equal(stale.review.staleReviewCount,2);assert.equal(get(stale.review,'independent-pump').resultSHA256,get(before.review,'independent-pump').resultSHA256);
 w.tasks[0].projectKey=buildingProjectKey(w.project);const after=await issue(3);assert.equal(get(after.review,'room-schedule').status,'calculated');assert.equal(get(after.review,'dependent-pump').status,'calculated');assert.equal(get(after.review,'missing-pump').status,'blocked');assert.equal(get(after.review,'independent-pump').resultSHA256,get(before.review,'independent-pump').resultSHA256);assert.equal(after.review.staleReviewCount,2);assert.equal(after.review.changeRequestCount,0);
 const getRoom=packet=>packet.report.tasks.find(t=>t.id==='room-schedule').result.results.rooms.find(r=>r.id===selected.id);const oldRoom=getRoom(before.packet),newRoom=getRoom(after.packet);const expectedOld=level.height-level.slabThickness,expectedNew=level.height-level.slabThickness+.1;assert.ok(Math.abs(oldRoom.modelStructuralClearHeightM-expectedOld)<1e-9);assert.ok(Math.abs(newRoom.modelStructuralClearHeightM-expectedNew)<1e-9);assert.equal(newRoom.occupants,null);assert.equal(newRoom.areaM2,oldRoom.areaM2);
 const comparison=compareDeliveryReviews(before.review,after.review);assert.deepEqual(comparison.dependencyImpacts,[{taskId:'dependent-pump',upstreamChangedIds:['room-schedule'],digestUnchanged:false}]);assert.ok(comparison.changed.includes('room-schedule'));assert.ok(comparison.changed.includes('dependent-pump'));assert.notEqual(get(after.review,'dependent-pump').resultSHA256,get(before.review,'dependent-pump').resultSHA256);assert.deepEqual(get(after.packet.report,'dependent-pump').result,get(before.packet.report,'dependent-pump').result);assert.equal(get(after.review,'dependent-pump').prerequisiteEvidence,'verified');assert.ok(comparison.unchanged.includes('independent-pump'));assert.throws(()=>compareDeliveryReviews(after.review,before.review),/顺序/);await assert.rejects(reviewProductionDelivery(after.packet.bytes,{expectedProjectId:'foreign'}),/指定工程/);assert.equal(after.review.readyForConstruction,false);
 const reviewDelta=comparison.reviewChanges;
 assert.deepEqual(reviewDelta.map(r=>[r.id,r.change,r.previous.status,r.current.status]),[
  ['synthetic-check','status-changed','current-record','stale-record'],
  ['synthetic-prerequisite-check','status-changed','current-record','stale-record']]);
 assert.equal(reviewDelta[0].previous.resultSHA256,a.resultSHA256);
 assert.equal(reviewDelta[0].current.resultSHA256,a.resultSHA256);
 assert.equal(reviewDelta[0].current.professionalSignoff,false);
 // A new review is a separate record, not a resolution of an older request.
 w.reviews.push({id:'fresh-check',taskId:schedule.id,role:'checker',reviewer:'Synthetic test witness',date:createdAt,decision:'accepted',resultSHA256:get(after.packet.report,'room-schedule').resultSHA256,note:'Checked new dimensions'});
 w.reviews.find(r=>r.id==='synthetic-check').note='Edited historical note';
 w.reviews=w.reviews.filter(r=>r.id!=='synthetic-prerequisite-check');
 const amended=await issue(4), amendments=compareDeliveryReviews(after.review,amended.review);
 assert.deepEqual(amendments.changed,[]);
 assert.deepEqual(amendments.reviewChanges.map(r=>[r.id,r.change]),[
  ['fresh-check','added'],['synthetic-check','record-changed'],['synthetic-prerequisite-check','removed']]);
 assert.equal(amendments.reviewChanges[0].current.identityVerified,false);
 assert.equal(amendments.reviewChanges[1].previous.note,'Confirm changed slab thickness');
 assert.equal(amendments.reviewChanges[1].current.note,'Edited historical note');
 assert.equal(amendments.reviewChanges[2].current,null);
 assert.equal(amended.review.readyForConstruction,false);
 assert.equal(before.review.reviews[0].note,'Confirm changed slab thickness');
 assert.throws(()=>{amended.review.reviews[0].note='overwrite';},TypeError);

 // Change the actual prerequisite evidence and repair only the outer file digests.
 // The receiver must reject this cross-task inconsistency before accepting a task digest.
 const files=structuredClone(after.packet.files),manifest=structuredClone(after.packet.manifest);
 const execution=files.find(f=>f.name==='tasks/dependent-pump/execution.json'),reportFile=files.find(f=>f.name==='production-report.json'),indexFile=files.find(f=>f.name==='delivery-index.json');
 const task=JSON.parse(execution.content),report=JSON.parse(reportFile.content),index=JSON.parse(indexFile.content);
 const edge=task.upstream.find(row=>row.dependencyKind==='prerequisite');assert.equal(edge.resultSHA256,get(after.packet.report,'room-schedule').resultSHA256);
 edge.resultSHA256=get(before.packet.report,'room-schedule').resultSHA256;execution.content=JSON.stringify(task);report.tasks[report.tasks.findIndex(t=>t.id===task.id)]=task;reportFile.content=JSON.stringify(report);
 const update=async(list,file)=>Object.assign(list.find(x=>x.name===file.name),{bytes:Buffer.byteLength(file.content),sha256:await sha256(file.content)});
 for(const file of [execution,reportFile]){await update(index.files,file);await update(manifest.files,file);}indexFile.content=JSON.stringify(index);await update(manifest.files,indexFile);files.find(f=>f.name==='manifest.json').content=JSON.stringify(manifest);
 await assert.rejects(reviewProductionDelivery(createDesignArchive(files)),/前置任务证据/);
 });
}
