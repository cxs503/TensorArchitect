import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject} from '../../dist/core/building-project.js';
import {createDesignProduction,createProductionTask,normalizeDesignProduction,createProductionDelivery,runDesignProduction} from '../../dist/core/design-production.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {hashJSON,sha256,utf8,json} from '../../dist/core/production-data.js';
import {readStageDeliveryMembers,readStageDeliveryJSON} from '../../dist/core/project-intake-archive.js';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';

const at='2026-12-30T00:00:00.000Z',source='Explicit synthetic test conditions, not professional approval';
async function fixture(floors){
  const project=createBuildingProject({floorCount:floors}),input=createDesignProduction({project});
  const task=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true});
  task.bindings=[{targetPath:['totalHeadM'],source:{kind:'parameter',id:'head'},targetUnit:'m',conversion:'mm-to-m'}];
  input.parameters=[{id:'head',label:'Synthetic head',discipline:'plumbing',kind:'number',unit:'mm',value:10000*floors,status:'provisional',source,confirmedBy:'',note:'Explicit test only'}];
  const a=createProductionTask('structure.rc.rectangular-flexure',{taskId:'source-rc',example:true}),b=createProductionTask(a.toolId,{taskId:'consumer-rc',example:true});
  b.bindings=[{targetPath:['momentDesignKNm'],source:{kind:'task',id:a.id,path:['results','selected','capacityKNm'],unit:'kN·m'},targetUnit:'kN·m'}];
  const model=createProductionTask('architecture.schedules',{taskId:'model-schedule',project,example:true});
  input.tasks=[task,a,b,model];
  const workspace=normalizeDesignProduction(input),first=await runDesignProduction(workspace,{createdAt:at});
  assert.ok(first.tasks.every(t=>t.status==='calculated'),JSON.stringify(first.tasks.map(t=>[t.id,t.status,t.error])));
  const p=workspace.project,raw=JSON.stringify(p),buildingRecord={id:'doc',revision:1,project:p,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
  const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:'synthetic-'+floors,name:'Synthetic '+floors,stage:'design',revision:1,createdAt:at,updatedAt:at,aliases:[{kind:'building',id:'doc',scope:'local'}]};
  const record={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:platformProject.id,kind:'production',revision:1,createdAt:at,updatedAt:at,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}},text=JSON.stringify(record),productionRecord={...record,sha256:await sha256(text),bytes:utf8.encode(text).length};
  const baseline=await captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord});
  return {workspace,baseline,report:first,packet:await createProductionDelivery(workspace,{projectBaseline:baseline,createdAt:at})};
}
async function repack(original,mutate){
  const members=new Map(original),read=n=>readStageDeliveryJSON(members.get(n),n),index=read('delivery-index.json'),manifest=read('manifest.json'),report=read('production-report.json');
  const changed=mutate(report),write=async(n,v)=>{const bytes=utf8.encode(json(v));members.set(n,bytes);for(const list of [index.files,manifest.files]){const row=list.find(f=>f.name===n);if(row){row.bytes=bytes.length;row.sha256=await sha256(bytes);}}};
  if(changed)await write(index.tasks.find(t=>t.id===changed.id).execution,changed);
  await write('production-report.json',report);await write('delivery-index.json',index);members.set('manifest.json',utf8.encode(json(manifest)));
  return createDesignArchive([...members].map(([name,content])=>({name,content})));
}
for(const floors of [2,4])test('frozen bound parameter provenance '+floors+' floors',async()=>{
  const {workspace,report,packet}=await fixture(floors),original=await readStageDeliveryMembers(packet.bytes),digest=await hashJSON(workspace);
  const receipt=await receiveStageDelivery(packet.bytes,{expectedSHA256:packet.zipSHA256});assert.equal(receipt.professionalReceipt,false);
  const pump=r=>r.tasks.find(t=>t.id==='pump');assert.equal(pump(report).input.totalHeadM,10*floors);
  for(const change of [r=>{const t=pump(r);t.usedParameters[0].source='Unrelated superseded basis';return t;},r=>{const t=pump(r);t.usedParameters[0].status='confirmed';return t;},r=>{const t=pump(r);t.usedParameters[0].unit='m';return t;},r=>{const t=pump(r);t.usedParameters[0].conversion.factor=1;return t;},r=>{r.parameters[0].source='Unrelated superseded basis';return null;}]){
    const altered=await repack(original,change);
    await assert.rejects(receiveStageDelivery(altered),/参数|绑定/);
    await assert.rejects(receiveStageDelivery(altered,{expectedSHA256:packet.zipSHA256}),/SHA-256/);
  }
  assert.equal(await hashJSON(workspace),digest);console.log(JSON.stringify({floors,headM:pump(report).input.totalHeadM,variants:5,mode:'after'}));
});

// Source-only revision must invalidate the reviewed result even when the solver
// body is identical. The offline recipient must preserve unrelated opinions.
for(const floors of [2,4])test('basis-only change and renewed review '+floors+' floors',async()=>{
  const {workspace,report}=await fixture(floors),base=structuredClone(workspace);
  base.reviews=report.tasks.map(t=>({id:'review-'+t.id,taskId:t.id,role:'checker',reviewer:'Synthetic witness',date:at,decision:'accepted',resultSHA256:t.resultSHA256,note:source}));
  const digest=await hashJSON(base);
  async function issue(input,revision){
    const workspace=normalizeDesignProduction(input),p=workspace.project,raw=JSON.stringify(p),buildingRecord={id:'doc',revision:1,project:p,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
    const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:'synthetic-'+floors,name:'Synthetic '+floors,stage:'design',revision,createdAt:at,updatedAt:at,aliases:[{kind:'building',id:'doc',scope:'local'}]};
    const record={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:platformProject.id,kind:'production',revision,createdAt:at,updatedAt:at,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}},text=JSON.stringify(record),productionRecord={...record,sha256:await sha256(text),bytes:utf8.encode(text).length};
    const baseline=await captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord});
    const packet=await createProductionDelivery(workspace,{projectBaseline:baseline,createdAt:at}),receipt=await receiveStageDelivery(packet.bytes,{expectedSHA256:packet.zipSHA256});
    assert.equal(receipt.professionalReceipt,false);assert.equal(receipt.engineeringApproved,false);assert.deepEqual(receipt.reviews,packet.report.reviews);return {packet,receipt};
  }
  const a=await issue(base,1),next=structuredClone(base);next.parameters[0].source='Synthetic replacement basis B, numerical head unchanged';next.revision++;
  const b=await issue(next,2),task=(v,id)=>v.packet.report.tasks.find(t=>t.id===id),review=(v,id)=>v.receipt.reviews.find(r=>r.id===id);
  const before=task(a,'pump'),after=task(b,'pump');assert.deepEqual(after.result,before.result);assert.notEqual(after.inputSHA256,before.inputSHA256);assert.notEqual(after.resultSHA256,before.resultSHA256);
  assert.equal(review(a,'review-pump').status,'current-record');assert.equal(review(b,'review-pump').status,'stale-record');
  for(const id of ['source-rc','consumer-rc','model-schedule']){assert.equal(task(b,id).resultSHA256,task(a,id).resultSHA256);assert.equal(review(b,'review-'+id).status,'current-record');}
  await assert.rejects(()=>receiveStageDelivery(a.packet.bytes,{expectedSHA256:b.packet.zipSHA256}),/SHA-256/);
  const renewed=structuredClone(next);renewed.revision++;renewed.reviews.push({...renewed.reviews[0],id:'renewed-pump',resultSHA256:after.resultSHA256});const c=await issue(renewed,3);
  assert.equal(review(c,'review-pump').status,'stale-record');assert.equal(review(c,'renewed-pump').status,'current-record');assert.equal(review(c,'renewed-pump').professionalSignoff,false);
  const missing=structuredClone(renewed);missing.revision++;missing.parameters[0].status='missing';missing.parameters[0].value=null;const d=await issue(missing,4);
  assert.equal(task(d,'pump').status,'blocked');assert.equal(review(d,'renewed-pump').status,'stale-record');
  for(const id of ['source-rc','consumer-rc','model-schedule']){assert.equal(task(d,id).resultSHA256,task(a,id).resultSHA256);assert.equal(review(d,'review-'+id).status,'current-record');}
  assert.equal(await hashJSON(base),digest);
  console.log(JSON.stringify({floors,headM:before.input.totalHeadM,numericalOutputIdentical:true,sourceReviewInvalidated:true,unrelated:3,renewedReviewCurrent:true,missingIsolated:true,archives:[a,b,c,d].map(x=>x.packet.files.length)}));
});
