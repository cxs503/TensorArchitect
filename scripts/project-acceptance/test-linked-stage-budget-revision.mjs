import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction} from '../../dist/core/design-production.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {sha256,utf8,hashJSON} from '../../dist/core/production-data.js';
import {createLinkedArchitectureSchedule} from './linked-architecture-schedule.mjs';
import {createLinkedStageBudgetRevision} from './linked-stage-budget-revision.mjs';
const time='2026-12-28T00:00:00Z',digest=p=>sha256(JSON.stringify(p)),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
function fixture(name,width,depth,win,pipe){
 const p=createBimProject({id:name,name,width,depth,floorCount:1});p.brief.use=name;p.program=[];p.spaces=[];p.walls=[];p.openings=[];
 const levelId=p.levels[0].id;
 p.spaces.push({id:'R',name:'Room',kind:name,levelId,programId:null,x:1,y:2,width:6,depth:5,locked:false});
 p.walls.push({id:'W',name:'Wall',levelId,x1:1,y1:1.9,x2:7,y2:1.9,thickness:.2,height:3,kind:'external',locked:false});
 p.openings.push({id:'V',name:'Window',wallId:'W',kind:'window',offset:.5,width:win,height:1.2,sill:1,locked:false});
 p.bim.systems.push({id:'P',name:'Water',discipline:'plumbing',description:'synthetic'});
 p.bim.elements.push({id:'PIPE',name:'Pipe',category:'pipe',levelId,typeId:null,materialId:null,systemId:'P',phase:'new',locked:false,description:'synthetic',classification:null,properties:[],geometry:{kind:'segment',start:[.5,1,2],end:[.5+pipe,1,2],section:'circle',diameter:.08,wallThickness:.004}},{id:'COL',name:'Column',category:'column',levelId,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'synthetic',classification:null,properties:[],geometry:{kind:'box',x:1,y:2,z:0,width:.3,depth:.3,height:3,rotation:0}});
 return normalizeBuildingProject(p);
}
async function saved(p,reviews=[]){
 const w=createDesignProduction({project:p,name:p.name});w.tasks=[await createLinkedArchitectureSchedule(p,{expectedModelSHA256:await digest(p),taskId:'schedule',basis:{status:'provisional',source:'independent synthetic geometry'}}),createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];w.reviews=reviews;
 const workspace=normalizeDesignProduction(w),modelText=JSON.stringify(workspace.project),revision=p.revision;
 const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:p.id,name:p.name,stage:'design',revision,createdAt:time,updatedAt:time,aliases:[{kind:'building',id:'model',scope:'local'}]};
 const buildingRecord={id:'model',project:workspace.project,revision,sha256:await sha256(modelText),bytes:utf8.encode(modelText).length};
 const record={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:p.id,kind:'production',revision,createdAt:time,updatedAt:time,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}};
 const serialized=JSON.stringify(record),productionRecord={...record,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
 return {workspace,baseline:await captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord})};
}
for(const [name,width,depth,win,pipe] of [['residential',28,18,1.2,4],['office',32,20,1.8,7]])test(name,async()=>{
 const p=fixture(name,width,depth,win,pipe),original=JSON.stringify(p),a=await saved(p),oldRun=await runDesignProduction(a.workspace,{createdAt:time});
 const review={id:'test-review',taskId:'schedule',role:'checker',reviewer:'synthetic regression record',date:time,decision:'accepted',resultSHA256:oldRun.tasks.find(t=>t.id==='schedule').resultSHA256,note:'not professional acceptance'};
 const modified=structuredClone(p);modified.openings[0].width-=.2;modified.bim.elements.find(e=>e.id==='PIPE').geometry.end[0]-=.5;modified.revision++;const next=normalizeBuildingProject(modified),b=await saved(next,[review]);
 const item=(id,objectId,discipline,quantitySource,unit,unitRate)=>({id,name:id,objectIds:[objectId],discipline,quantitySource,unit,unitRate,currency:'CNY',kind:'material',factor:1,priceSource:'synthetic rate only',priceDate:'2026-12-28',measurementBasis:'native per-object geometry',scopeCode:id});
 const context={budget:{currency:'CNY',scope:'selected synthetic lines only',scopeDeclaredComplete:false,measurementMode:'raw',items:[item('window','V','architecture','area','m2',100),item('wall','W','architecture','netVolume','m3',200),item('pipe','PIPE','plumbing','length','m',50),item('column','COL','structure','netVolume','m3',300),item('unknown','PIPE','plumbing','netVolume','m3',null)]}};
 const opts={context,createdAt:time,scheduleTaskId:'schedule'},out=await createLinkedStageBudgetRevision(a,b,opts);
 near(out.link.before.windowLinks[0].areaM2,win*1.2);near(out.link.after.windowLinks[0].areaM2,(win-.2)*1.2);near(out.link.comparison.knownSubtotalDelta,-39.4);assert.equal(out.link.comparison.comparableSelectedDelta,null);assert.equal(out.link.comparison.wholeProjectBudget,null);
 for(const [side,version] of [['before',a],['after',b]]){
   const link=out.link[side],family=link.familyLinks;
   assert.equal(family.stageSHA256,link.stageSHA256);assert.equal(family.modelSHA256,version.baseline.model.sha256);assert.equal(family.workspaceSHA256,version.baseline.production.workspaceSHA256);
   assert.equal(family.summary.families,33);assert.equal(family.families.length,33);assert.equal(new Set(family.families.map(f=>f.id)).size,33);
   assert.ok(family.summary.missing>0);assert.equal(family.families.filter(f=>f.status==='missing').length,family.summary.missing);
   assert.equal(family.engineeringApproved,false);assert.equal(family.readyForConstruction,false);
   assert.deepEqual(family.rows.map(r=>r.rowId),link.geometryCosts.rows.map(r=>r.id));
   for(const row of family.rows)assert.deepEqual(row.objects.map(o=>o.id),link.geometryCosts.rows.find(r=>r.id===row.rowId).objectIds);
   const window=family.rows.find(r=>r.rowId==='window').objects[0];assert.equal(window.id,'V');assert.equal(window.linkStatus,'explicit-task-reference');
   assert.ok(window.taskReferences.some(t=>t.taskId==='schedule'&&t.resultSHA256===link.scheduleResultSHA256));
   const pipe=family.rows.find(r=>r.rowId==='pipe').objects[0];assert.equal(pipe.taskReferences.length,0);assert.notEqual(pipe.linkStatus,'explicit-task-reference');
 }
 assert.notEqual(out.link.before.familyLinks.stageSHA256,out.link.after.familyLinks.stageSHA256);
 assert.notEqual(out.link.before.ifcSHA256,out.link.after.ifcSHA256);assert.equal(out.link.after.reviewRecords[0].status,'stale-record');assert.equal(out.link.after.reviewRecords[0].resultSHA256,review.resultSHA256);assert.equal(out.after.stage.report.reviews[0].professionalSignoff,false);
 assert.equal(out.before.stage.report.tasks.find(t=>t.id==='pump').resultSHA256,out.after.stage.report.tasks.find(t=>t.id==='pump').resultSHA256);near(out.link.comparison.rows.find(r=>r.id==='column').delta,0);assert.equal(out.linkSHA256,await hashJSON(out.link));assert.equal(JSON.stringify(p),original);
 await assert.rejects(createLinkedStageBudgetRevision(a,{...b,baseline:a.baseline},opts),/基线|不同|改变|版本/);
 await assert.rejects(createLinkedStageBudgetRevision(a,a,opts),/Newer saved/);
 console.log(JSON.stringify({name,stageMembers:[out.before.stage.files.length,out.after.stage.files.length],constructionMembers:[out.link.before.constructionMembers,out.link.after.constructionMembers],window:[out.link.before.windowLinks[0].areaM2,out.link.after.windowLinks[0].areaM2],delta:out.link.comparison.knownSubtotalDelta,review:out.link.after.reviewRecords[0].status}));
});
