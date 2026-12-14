import fs from 'node:fs/promises';
import path from 'node:path';

/** A real loopback inference adapter for this engineering acceptance exercise. */
export function localPlanningModel(folder){
  let sequence=0;
  return async (_env,args)=>{
    if(!['agent_task_plan','agent_project_module_selection'].includes(args.schemaName))throw Error('Only the planning step is evaluated with this model.');
    const n=++sequence;
    const request={model:'qwen2.5-1.5b-instruct-q4_k_m.gguf',messages:args.messages,temperature:0.2,repeat_penalty:1.15,presence_penalty:0.45,seed:781,
      max_tokens:1800,stream:false,response_format:{type:'json_schema',json_schema:{name:args.schemaName,strict:true,schema:args.schema}}};
    await fs.writeFile(path.join(folder,'prompt-'+n+'.json'),JSON.stringify(request,null,2));
    const response=await fetch('http://127.0.0.1:18746/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(request),signal:AbortSignal.timeout(240000)});
    const raw=await response.json();
    await fs.writeFile(path.join(folder,'inference-'+n+'.json'),JSON.stringify(raw,null,2));
    if(!response.ok||raw.choices?.[0]?.finish_reason!=='stop')throw Error('Local planning inference incomplete: '+response.status+' '+String(raw.choices?.[0]?.finish_reason));
    return {content:raw.choices[0].message.content,provider:'llama.cpp-local',model:raw.model,requestId:raw.id,usage:raw.usage};
  };
}
