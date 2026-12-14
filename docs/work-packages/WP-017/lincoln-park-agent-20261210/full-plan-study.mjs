import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {openCdeD1} from '../../../../tests/helpers/cde-storage.mjs';
import {createAgentStore} from '../../../../server/agent-store.js';
import {runAgentTaskStep} from '../../../../server/agent-runner.js';
import {executeAgentModule} from '../../../../server/agent-module-runtime.js';
import {createLocalAgentModuleExecutor} from '../../../../scripts/agent-module-local-worker.mjs';
import {localPlanningModel} from './local-inference.mjs';
const [received,original,out]=process.argv.slice(2).map(v=>path.resolve(v));
const read=async f=>JSON.parse(await fs.readFile(f));
await fs.mkdir(out,{recursive:true});
await fs.copyFile(path.join(received,'tasks.sqlite'),path.join(out,'tasks.sqlite'),1);
const basis=await read(path.join(received,'project-basis.json')),asset=await read(path.join(received,'verified-module.json'));
const dossier=await read(path.join(original,'received/final-dossier.json'));
const db=openCdeD1(path.join(out,'tasks.sqlite'),{migrate:false}),env={MISSION_DB:db},store=createAgentStore(env);
const owner='site:'+createHash('sha256').update(basis.projectId).digest('hex');
const callModel=localPlanningModel(out),localExecutor=createLocalAgentModuleExecutor({allowTrustedFixtures:true});
const executeModule=async(module,options)=>{
  assert.equal(module.source,asset.source,'Run only the reviewed municipal trail module');
  return executeAgentModule(module,{...options,localExecutor});
};
try {
  let {task}=await store.create(owner,{brief:dossier.brief+' 本轮执行方案 B，将这两段步道同时设为 2.40 米。',projectBasis:basis,idempotencyKey:'open-park-plan-with-library'});
  for(let i=0;i<5&&['queued','running'].includes(task.status);i++){
    if(task.execution.step==='develop')break;
    task=await runAgentTaskStep({id:task.id,ownerScope:owner},env,{store,callModel,executeModule});
  }
  await fs.writeFile(path.join(out,'full-plan-task.json'),JSON.stringify(task,null,2));
  console.log(JSON.stringify({status:task.status,step:task.execution.step,error:task.error,selected:task.module?.id,input:task.plan?.input}));
}finally{db.close();}
