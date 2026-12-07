#!/usr/bin/env node
/** Machine-facing discovery and real calls to the reusable platform tools.
 * Generated code only runs through the explicit trusted-fixture workerd adapter.
 * This CLI never imports a module bundle into its own Node process.
 */
import {stat,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {listAgentTools,getAgentTool,executeAgentTool} from '../dist/core/agent-tool-catalog.js';
import {normalizeAgentScene,analyzeAgentScene} from '../dist/core/agent-scene.js';
import {validateAgentModuleInput,normalizeAgentRequirements,hashAgentValue} from '../server/agent-contract.js';
import {executeAgentModule} from '../server/agent-module-runtime.js';
import {createLocalAgentModuleExecutor} from './agent-module-local-worker.mjs';

const MAX_JSON_BYTES=2*1024*1024;
const fail=(code,message)=>Object.assign(new Error(message),{code});
const sha=text=>createHash('sha256').update(text).digest('hex');
const help={
  name:'tensorarchitect-agent-tools',version:1,format:'one JSON result on stdout; nonzero exit on failure',
  commands:[
    {command:'list [--query text]',purpose:'列举有版本、适用范围与证据的内置工具和外部适配器。'},
    {command:'inspect <tool-id>',purpose:'读取指定工具的能力、来源与验证边界。'},
    {command:'run <tool-id> [--input file|-] [--output file]',purpose:'实际调用内置工具；默认从 stdin 读取 JSON。导出工具可直接写出 SVG/OBJ/Python。'},
    {command:'run-module --bundle file --trusted-local [--input file|-] [--requirements file] [--output file]',purpose:'仅用于已审阅的本地 CI/dev 模块；新 workerd isolate 执行，随后重新检查本次场景。不会导入公网源码或采用旧通过结论。'},
  ],
  exitCodes:{0:'调用完成；unknown 仍须查看证据',1:'参数、输入、几何或运行错误',2:'本次真实几何检查存在 fail',3:'外部执行器未连接'},
};

function parse(argv){
  const positional=[],options={};
  for(let i=0;i<argv.length;i++){
    const token=argv[i];
    if(token.startsWith('--')){
      if(!['--query','--input','--output','--bundle','--requirements','--trusted-local','--help'].includes(token))throw fail('unknown_option','未知选项 '+token);
      if(Object.hasOwn(options,token))throw fail('duplicate_option','选项重复 '+token);
      if(['--trusted-local','--help'].includes(token))options[token]=true;
      else{const value=argv[++i];if(!value||value.startsWith('--'))throw fail('missing_option_value',token+' 需要值');options[token]=value;}
    }else positional.push(token);
  }
  const command=options['--help']?'help':positional.shift()??'help';
  const allowed={help:['--help'],list:['--query'],inspect:[],run:['--input','--output'],'run-module':['--bundle','--trusted-local','--input','--requirements','--output']}[command];
  if(!allowed)throw fail('unknown_command','未知命令 '+command+'；使用 help 查看 JSON 用法。');
  for(const key of Object.keys(options))if(!allowed.includes(key)&&command!=='help')throw fail('unexpected_option',command+' 不接受 '+key);
  const expectsId=['inspect','run'].includes(command);
  if(positional.length!==(expectsId?1:0))throw fail('invalid_arguments',expectsId?command+' 需要一个工具 ID。':command+' 不接受位置参数。');
  return {command,id:positional[0],options};
}

async function jsonInput(filename,label){
  let contents;
  if(filename===undefined||filename==='-'){
    if(process.stdin.isTTY)throw fail('input_required',label+'需要 --input file 或 JSON stdin。');
    const chunks=[];let bytes=0;
    for await(const chunk of process.stdin){bytes+=chunk.length;if(bytes>MAX_JSON_BYTES)throw fail('input_too_large',label+'超过 2 MiB。');chunks.push(chunk);}
    contents=Buffer.concat(chunks).toString('utf8');
  }else{
    if(/^[a-z][a-z0-9+.-]*:\/\//i.test(filename))throw fail('local_file_required',label+'只接受本地 JSON 文件，不下载或执行远端源码。');
    const info=await stat(filename);if(!info.isFile()||info.size>MAX_JSON_BYTES)throw fail('invalid_input_file',label+'必须是最多 2 MiB 的普通文件。');
    contents=await readFile(filename,'utf8');
  }
  if(!contents.trim())throw fail('input_required',label+'为空。');
  try{return JSON.parse(contents);}catch{throw fail('invalid_json',label+'不是有效 JSON。');}
}

async function saveOutput(filename,value){
  if(filename===undefined)return null;
  if(filename==='-'||/^[a-z][a-z0-9+.-]*:\/\//i.test(filename))throw fail('local_output_required','--output 需要明确的本地文件名。');
  const contents=typeof value==='string'?value:JSON.stringify(value,null,2)+'\n';
  await writeFile(filename,contents,{mode:0o600});
  return {path:path.resolve(filename),bytes:Buffer.byteLength(contents),sha256:sha(contents)};
}

export async function runAgentToolsCLI(argv=process.argv.slice(2)){
  const {command,id,options}=parse(argv);
  if(command==='help')return {value:{ok:true,...help},exitCode:0};
  if(command==='list')return {value:{ok:true,tools:listAgentTools(options['--query']??'')},exitCode:0};
  if(command==='inspect'){
    const tool=getAgentTool(id);if(!tool)throw fail('tool_not_found','未发现工具 '+id+'；请检索或开发所需能力。');
    return {value:{ok:true,tool},exitCode:0};
  }
  if(command==='run'){
    const tool=getAgentTool(id);if(!tool)throw fail('tool_not_found','未发现工具 '+id+'；请检索或开发所需能力。');
    if(tool.availability!=='builtin')return {value:{ok:false,executed:false,tool,status:'requires-executor',error:{code:'executor_unconfigured',message:'工具目录中的外部适配器尚未绑定本次执行服务；本 CLI 没有运行该计算。'}},exitCode:3};
    const input=await jsonInput(options['--input'],'工具输入'),result=await executeAgentTool(id,input);
    const artifact=await saveOutput(options['--output'],result),exitCode=result?.counts?.fail?2:0;
    return {value:{ok:exitCode===0,executed:true,tool:{id:tool.id,version:tool.version},...(artifact?{artifact}:{result}),engineeringApproved:false},exitCode};
  }
  if(options['--trusted-local']!==true)throw fail('local_fixture_opt_in','run-module 只用于已审阅的本地 CI/dev 样例，必须明确提供 --trusted-local；未知公网源码须使用部署的隔离执行通路。');
  if(!options['--bundle']||options['--bundle']==='-')throw fail('module_bundle_required','需要 --bundle file 指定已经保存并审阅的完整模块 JSON（含依赖源码）。');
  if(options['--requirements']==='-')throw fail('requirements_file_required','--requirements 需要本地 JSON 文件；stdin 保留给模块输入。');
  const bundle=await jsonInput(options['--bundle'],'模块 bundle'),input=await jsonInput(options['--input'],'模块输入');
  if(!bundle||typeof bundle!=='object'||Array.isArray(bundle)||typeof bundle.source!=='string'||!bundle.inputSchema)throw fail('module_bundle_invalid','模块 bundle 必须包含 source 和 inputSchema。');
  validateAgentModuleInput(input,bundle.inputSchema);
  const requirements=options['--requirements']?normalizeAgentRequirements(await jsonInput(options['--requirements'],'任务要求')):{intent:'本地可信模块的新输入检查',assumptions:[],criteria:[],manualChecks:['核对本次实际空间成果是否满足委托与专业要求。']};
  const localExecutor=createLocalAgentModuleExecutor({allowTrustedFixtures:true});
  const run=await executeAgentModule(bundle,{input,localExecutor});
  let scene,analysis;
  try{scene=normalizeAgentScene(run.output);analysis=analyzeAgentScene(scene,requirements);}catch(error){error.execution=run.execution;throw error;}
  const result={format:'tensorarchitect-agent-local-result',version:1,scene,sceneHash:await hashAgentValue(scene),requirements,analysis,execution:run.execution,inputSchemaHash:await hashAgentValue(bundle.inputSchema),
    priorValidation:{adopted:false,scope:'Saved evidence is historical. This receipt and analysis cover only this local input; no module-library promotion or engineering approval.'},engineeringApproved:false};
  const artifact=await saveOutput(options['--output'],result),exitCode=analysis.counts.fail?2:0;
  return {value:{ok:exitCode===0,executed:true,trust:'reviewed-local-fixture',...(artifact?{artifact,execution:run.execution,analysis:analysis.counts,sceneHash:result.sceneHash}:{result}),engineeringApproved:false},exitCode};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const {value,exitCode}=await runAgentToolsCLI();process.stdout.write(JSON.stringify(value,null,2)+'\n');process.exitCode=exitCode;}
  catch(error){process.stdout.write(JSON.stringify({ok:false,error:{code:error.code||'agent_tool_failed',message:String(error.message).slice(0,1200)},...(error.execution?{execution:error.execution}:{}),engineeringApproved:false},null,2)+'\n');process.exitCode=1;}
}
