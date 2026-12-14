import fs from 'node:fs/promises';
import path from 'node:path';

/** An external agent can identify a missing project tool or call a verified module.
 * The module library and brief are the only sources of the decision. The host
 * checks every returned identifier and input before using a verified asset. */
export async function chooseModule(folder,stage,brief,library){
  const ids=library.map(module=>module.id);
  const schema={type:'object',additionalProperties:false,properties:{
    selectedModule:{type:'string',enum:['none',...ids]},widthM:{type:'number'},reason:{type:'string'}},
    required:['selectedModule','widthM','reason']};
  const request={model:'qwen2.5-1.5b-instruct-q4_k_m.gguf',messages:[
    {role:'system',content:'Select a verified module that can fulfill the current assignment. Return none if none matches. Extract the desired design width in metres from the current assignment. Give one short reason.'},
    {role:'user',content:JSON.stringify({brief,verifiedModules:library.map(({id,name,description,inputSchema})=>({id,name,description,inputSchema}))})}],
    temperature:0,seed:781,max_tokens:256,stream:false,response_format:{type:'json_schema',json_schema:{name:'project_tool_choice',strict:true,schema}}};
  const save=(suffix,data)=>fs.writeFile(path.join(folder,stage+'-'+suffix+'.json'),JSON.stringify(data,null,2));
  await save('request',request);
  const res=await fetch('http://127.0.0.1:18746/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal:AbortSignal.timeout(90000)});
  const raw=await res.json();await save('response',raw);
  if(!res.ok||raw.choices?.[0]?.finish_reason!=='stop')throw new Error('Incomplete module selection');
  const decision=JSON.parse(raw.choices[0].message.content);
  if(!['none',...ids].includes(decision.selectedModule)||!Number.isFinite(decision.widthM)) throw Error('Invalid module selection');
  return decision;
}
