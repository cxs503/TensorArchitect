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
