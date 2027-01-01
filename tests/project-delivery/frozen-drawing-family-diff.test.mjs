import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {sha256,utf8,hashJSON} from '../../dist/core/production-data.js';
import {createLinkedArchitectureSchedule} from '../../scripts/project-acceptance/linked-architecture-schedule.mjs';
import {reviewProductionDelivery,compareDeliveryReviews} from '../../dist/core/project/delivery-review.js';
const time='2026-12-28T00:00:00Z',digest=p=>sha256(JSON.stringify(p)),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
function fixture(name,width,depth,win,pipe,floors){
 const p=createBimProject({id:name,name,width,depth,floorCount:floors});p.brief.use=name;p.program=[];p.spaces=[];p.walls=[];p.openings=[];
 const levelId=p.levels[0].id;
 p.spaces.push({id:'R',name:'Room',kind:name,levelId,programId:null,x:1,y:2,width:6,depth:5,locked:false});
 p.walls.push({id:'W',name:'Wall',levelId,x1:1,y1:1.9,x2:7,y2:1.9,thickness:.2,height:3,kind:'external',locked:false});
 p.openings.push({id:'V',name:'Window',wallId:'W',kind:'window',offset:.5,width:win,height:1.2,sill:1,locked:false});
 p.bim.systems.push({id:'P',name:'Water',discipline:'plumbing',description:'synthetic'});
 p.bim.elements.push({id:'PIPE',name:'Pipe',category:'pipe',levelId,typeId:null,materialId:null,systemId:'P',phase:'new',locked:false,description:'synthetic',classification:null,properties:[],geometry:{kind:'segment',start:[.5,1,2],end:[.5+pipe,1,2],section:'circle',diameter:.08,wallThickness:.004}},{id:'COL',name:'Column',category:'column',levelId,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'synthetic',classification:null,properties:[],geometry:{kind:'box',x:1,y:2,z:0,width:.3,depth:.3,height:3,rotation:0}});
 for(const [i,level] of p.levels.entries())if(i>0)p.spaces.push({id:"upper-"+i,name:"Upper room "+i,kind:name,levelId:level.id,programId:null,x:1,y:2,width:6,depth:5,locked:false});
 return normalizeBuildingProject(p);
}
async function saved(p,reviews=[],selected=null){
 const w=createDesignProduction({project:p,name:p.name});w.tasks=[await createLinkedArchitectureSchedule(p,{expectedModelSHA256:await digest(p),taskId:'schedule',basis:{status:'provisional',source:'independent synthetic geometry'}}),createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];w.reviews=reviews;if(selected)w.requiredDisciplines=selected;
 const workspace=normalizeDesignProduction(w),modelText=JSON.stringify(workspace.project),revision=p.revision;
 const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:p.id,name:p.name,stage:'design',revision,createdAt:time,updatedAt:time,aliases:[{kind:'building',id:'model',scope:'local'}]};
 const buildingRecord={id:'model',project:workspace.project,revision,sha256:await sha256(modelText),bytes:utf8.encode(modelText).length};
 const record={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:p.id,kind:'production',revision,createdAt:time,updatedAt:time,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}};
 const serialized=JSON.stringify(record),productionRecord={...record,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
 return {workspace,baseline:await captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord})};
}
for(const [name,width,depth,win,pipe,floors] of [['residential',28,18,1.2,4,2],['office',32,20,1.8,7,4]])test('frozen drawing family comparison '+name,async()=>{
 const p=fixture(name,width,depth,win,pipe,floors),original=JSON.stringify(p),a=await saved(p);
 const old=await createProductionDelivery(a.workspace,{projectBaseline:a.baseline,createdAt:time});
 const oldReview=await reviewProductionDelivery(old.bytes,{expectedSHA256:old.zipSHA256});
 const modified=structuredClone(p);modified.openings[0].width-=.2;modified.revision++;
 const review={id:'test-review',taskId:'schedule',role:'checker',reviewer:'synthetic',date:time,decision:'accepted',resultSHA256:old.report.tasks.find(t=>t.id==='schedule').resultSHA256,note:'not signoff'};
 const b=await saved(normalizeBuildingProject(modified),[review],name==='office'?['architecture','plumbing']:null);
 const next=await createProductionDelivery(b.workspace,{projectBaseline:b.baseline,createdAt:time});
 const current=await reviewProductionDelivery(next.bytes,{expectedSHA256:next.zipSHA256});
 const difference=compareDeliveryReviews(oldReview,current),f=difference.drawingFamilyComparison;
 assert.equal(f.comparable,true);assert.equal(f.rows.length,33);assert.equal(f.engineeringApproved,false);
 assert.ok(f.rows.some(r=>r.change==='changed'&&r.before.tasks.some(t=>t.id==='schedule')&&r.after.tasks.some(t=>t.id==='schedule')));
 assert.ok(f.rows.some(r=>r.change==='unchanged'));
 assert.ok(f.rows.every(r=>[r.before,r.after].filter(Boolean).every(v=>v.tasks.every(t=>t.id!=='pump'))));
 assert.ok(difference.unchanged.includes('pump'));assert.equal(current.reviews[0].status,'stale-record');
 assert.equal(f.rows.some(r=>r.change==='scope-only-before'),name==='office');
 await assert.rejects(reviewProductionDelivery(old.bytes,{expectedSHA256:next.zipSHA256}));
 assert.equal(JSON.stringify(p),original);assert.equal(current.professionalSignoff,false);
 console.log(JSON.stringify({name,floors,rows:f.rows.length,changed:f.rows.filter(r=>r.change==='changed').length,unchanged:f.rows.filter(r=>r.change==='unchanged').length,scopeOnly:f.rows.filter(r=>r.change==='scope-only-before').length}));
});
