import fs from 'node:fs/promises';
import path from 'node:path';
import {openHost,save} from './host.mjs';
import {runAgentTaskStep} from '../../../../server/agent-runner.js';
import {localPlanningModel} from '../../WP-017/lincoln-park-agent-20261210/local-inference.mjs';
const [original,folder,id,mode,tag]=process.argv.slice(2);
const h=await openHost(original,folder), ref={ownerScope:h.owner,id};
const logs=path.join(folder,tag);await fs.mkdir(logs,{recursive:true});
async function interrupt(boundary){
  await save(path.join(logs,'interrupted.json'),{boundary,taskId:id,pid:process.pid,time:new Date().toISOString()});
  process.exit(73);
}
const realModel=localPlanningModel(logs);
const callModel=async(...args)=>{
  await fs.appendFile(path.join(logs,'model-calls.jsonl'),JSON.stringify({schema:args[1].schemaName,at:new Date().toISOString()})+'\n');
  const response=await realModel(...args);
  if(mode==='uncommitted-response')await interrupt('provider-returned-before-task-commit');
  return response;
};
const executeModule=async(module,options)=>{
  await fs.appendFile(path.join(logs,'module-runs.jsonl'),JSON.stringify({id:module.id,input:options.input,at:new Date().toISOString()})+'\n');
  return h.executeModule(module,options);
};
const realSave=h.store.save;
h.store.save=async(...args)=>{
  const task=await realSave(...args),event=args[1]?.type;
  if(mode==='result-checkpoint'&&event==='module.execution_started'){
    await save(path.join(logs,'reserved.json'),{revision:task.revision,operation:task.execution.operation.id});
    const until=Date.now()+60000;
    while(!await fs.stat(path.join(logs,'release')).then(()=>true,()=>false)){
      if(Date.now()>until)throw Error('Timed out waiting for the competing consumer.');
      await new Promise(resolve=>setTimeout(resolve,75));
    }
  }
  if((mode==='model-checkpoint'&&event==='model.completed')||(mode==='result-checkpoint'&&event==='module.reused'))await interrupt(event);
  return task;
};
if(mode==='legacy-split'){
  const previous=h.store.recordReuse.bind(h.store);
  h.store.recordReuse=async(...args)=>{await previous(...args);await interrupt('legacy-counter-updated-before-task-snapshot');};
}
try {
  for(let i=0;i<10;i++){
    const task=await runAgentTaskStep(ref,h.env,{store:h.store,callModel,executeModule});
    if(!['running','queued'].includes(task.status)||task.modelRuns.some(r=>r.status==='running')||mode==='one-step')break;
  }
} finally{h.db.close();}
