import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createDesignProduction,createProductionTask,createProductionDelivery,normalizeDesignProduction,runDesignProduction} from '../../dist/core/design-production.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {readStageDeliveryMembers,readStageDeliveryJSON} from '../../dist/core/project-intake-archive.js';
import {sha256,utf8} from '../../dist/core/production-data.js';
import {createLinkedArchitectureSchedule} from './linked-architecture-schedule.mjs';
const time='2026-12-28T00:00:00Z',source='independent synthetic dimensions, no approval';
const digest=p=>sha256(JSON.stringify(p));
function fixture(name,use,rooms,win){
  const p=createBimProject({id:name,name,width:28,depth:18,floorCount:1});
  p.brief.use=use;p.program=[];p.spaces=[];p.walls=[];p.openings=[];
  let x=1;
  for(const [i,[w,d]] of rooms.entries()){
    const s='S'+i,h='W'+i;
    p.spaces.push({id:s,name:s,kind:use,levelId:p.levels[0].id,programId:null,x,y:2,width:w,depth:d,locked:false});
    p.walls.push({id:h,name:h,levelId:p.levels[0].id,x1:x,y1:1.9,x2:x+w,y2:1.9,thickness:.2,height:3,kind:'external',locked:false});
    p.openings.push({id:'V'+i,name:'V'+i,wallId:h,kind:'window',offset:.5,width:win,height:1.2,sill:1,locked:false});x+=w+1;
  }
  return normalizeBuildingProject(p);
}
async function task(p){return createLinkedArchitectureSchedule(p,{expectedModelSHA256:await digest(p),taskId:'schedule',basis:{status:'provisional',source}});}
async function produce(p,t,reviews=[]){
  const w=createDesignProduction({project:p,name:p.name});w.tasks=[t,createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];w.reviews=reviews;
  const workspace=normalizeDesignProduction(w),modelText=JSON.stringify(workspace.project),revision=p.revision;
  const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:p.id,name:p.name,stage:'design',revision,createdAt:time,updatedAt:time,aliases:[{kind:'building',id:'model',scope:'local'}]};
  const buildingRecord={id:'model',project:workspace.project,revision,sha256:await sha256(modelText),bytes:utf8.encode(modelText).length};
  const record={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:p.id,kind:'production',revision,createdAt:time,updatedAt:time,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}};
  const serialized=JSON.stringify(record),productionRecord={...record,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
  const baseline=await captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord});
  const packet=await createProductionDelivery(workspace,{projectBaseline:baseline,createdAt:time});
  const receipt=await receiveStageDelivery(packet.bytes,{expectedSHA256:packet.zipSHA256});
  assert.equal(receipt.drawingRegister.reconstructed,true);
  const members=await readStageDeliveryMembers(packet.bytes),index=readStageDeliveryJSON(members.get('delivery-index.json'),'delivery-index.json');
  const family=index.drawingRegister.disciplines.flatMap(d=>d.deliverables).find(f=>f.id==='architecture-geometry');
  assert.equal(family.status,'partial');assert.deepEqual(family.taskIds,['schedule']);
  assert.ok(members.has('tasks/schedule/tables/rooms.csv'));assert.ok(members.has('tasks/schedule/tables/openings.csv'));
  assert.ok(index.tasks.find(t=>t.id==='schedule').drawings.length>=2);
  return {packet,run:packet.report.tasks.find(t=>t.id==='schedule')};
}
for(const [name,use,rooms,win] of [['residence','residential',[[4,5],[3,4]],1.2],['office','office',[[6,5],[5,5],[4,4]],1.8]])test(name,async()=>{
  const p=fixture(name,use,rooms,win),initial=JSON.stringify(p),t=await task(p),a=await produce(p,t),r=a.run.result.results;
  assert.deepEqual(t.spaceIds,r.rooms.map(x=>x.id));assert.deepEqual(t.objectIds,r.openings.map(x=>x.id));
  assert.equal(r.totals.spaceAreaM2,rooms.reduce((s,[w,d])=>s+w*d,0));
  assert.ok(r.rooms.every(x=>x.occupants===null));assert.ok(r.openings.every(x=>x.code===null));
  for(const o of r.openings)assert.ok(Math.abs(o.openingAreaM2-win*1.2)<1e-9);
  const changed=structuredClone(p);changed.openings[0].width-=.2;changed.revision++;const next=normalizeBuildingProject(changed);
  await assert.rejects(createLinkedArchitectureSchedule(next,{expectedModelSHA256:await digest(p),taskId:'schedule',basis:t.basis}),/SHA256 mismatch/);
  await assert.rejects(createLinkedArchitectureSchedule(p,{expectedModelSHA256:await digest(p),taskId:'schedule',basis:t.basis,roomData:[{objectId:'foreign'}]}),/foreign/);
  const stale=createDesignProduction({project:next});stale.tasks=[t];assert.equal((await runDesignProduction(stale,{createdAt:time})).tasks[0].status,'stale');
  const review={id:'test-review',taskId:'schedule',role:'checker',reviewer:'synthetic regression record',date:time,decision:'accepted',resultSHA256:a.run.resultSHA256,note:'not professional acceptance'};
  const b=await produce(next,await task(next),[review]),s=b.run.result.results;
  assert.notEqual(a.run.resultSHA256,b.run.resultSHA256);assert.deepEqual(r.rooms,s.rooms);assert.deepEqual(r.openings.slice(1),s.openings.slice(1));
  assert.ok(Math.abs(s.openings[0].openingAreaM2-r.openings[0].openingAreaM2+.24)<1e-9);
  assert.equal(b.packet.report.reviews[0].status,'stale-record');assert.equal(b.packet.report.reviews[0].professionalSignoff,false);
  assert.equal(a.packet.report.tasks.find(t=>t.id==='pump').resultSHA256,b.packet.report.tasks.find(t=>t.id==='pump').resultSHA256);assert.equal(JSON.stringify(p),initial);
  console.log(name,JSON.stringify({rooms:r.rooms.length,openings:r.openings.length,area:r.totals.spaceAreaM2,openingBefore:r.openings[0].openingAreaM2,openingAfter:s.openings[0].openingAreaM2,oldReview:b.packet.report.reviews[0].status}));
});
