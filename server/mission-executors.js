/** Version-bound adapters for independently hosted Blender / Tensor executors.
 * No local preview, exported job or provider assertion can become a completed
 * render without matching source identity and verified output bytes. */
import {createTensorSolverJob} from '../dist/core/bim-structural.js';
import {inspectMissionImage} from './mission-image-evidence.js';
import {validateMissionTensorResult} from './mission-tensor-result.js';
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',value)),n=>n.toString(16).padStart(2,'0')).join('');
function config(env,kind){
  const prefix=kind==='render'?'BLENDER':'TENSOR';
  const raw=env['MISSION_'+prefix+'_URL'],token=env['MISSION_'+prefix+'_TOKEN'];
  if(!raw||typeof token!=='string'||token.length<32)return null;
  try{const url=new URL(raw);if(url.protocol!=='https:'||url.username||url.password||url.hash||url.search||url.pathname!=='/')return null;return {origin:url.origin,token,provider:kind==='render'?'Blender':'TensorFEM'};}catch{return null;}
}
export function missionExecutorConfiguration(env={}){
  return Object.fromEntries(['render','tensor'].map(kind=>{const c=config(env,kind);return [kind,{configured:!!c,provider:c?.provider??null,reason:c?null:kind==='render'?'尚未配置持续运行的 Blender 执行服务；模型预览可用。':'尚未配置持续运行的 TensorFEM 执行服务；未提交外部求解。'}];}));
}
async function readBounded(response,max=8*1024*1024){
  if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||''))throw new Error('executor-format');
  const reader=response.body?.getReader();if(!reader)throw new Error('executor-empty');
  const chunks=[];let size=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw new Error('executor-limit');}chunks.push(value);}}finally{reader.releaseLock();}
  const output=new Uint8Array(size);let offset=0;for(const chunk of chunks){output.set(chunk,offset);offset+=chunk.length;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(output));
}
function base64Bytes(value){
  if(typeof value!=='string'||value.length>6*1024*1024||!value.length||value.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))throw new Error('artifact-base64');
  const decoded=atob(value);return Uint8Array.from(decoded,c=>c.charCodeAt(0));
}
const executionValid=(execution,kind)=>execution&&execution.engine===(kind==='render'?'Blender':'TensorFEM')&&typeof execution.version==='string'&&execution.version.length>0&&Number.isFinite(Date.parse(execution.startedAt))&&Number.isFinite(Date.parse(execution.completedAt))&&Date.parse(execution.completedAt)>=Date.parse(execution.startedAt)&&execution.sourceHash&&execution.sourceRevision!==undefined;
async function execute(kind,{env={},mission,candidate,request,store,fetchImpl=(...args)=>fetch(...args)}){
  const capability=missionExecutorConfiguration(env)[kind],provider=config(env,kind);
  const identity={jobId:request?.id,sourceHash:request?.sourceHash,sourceRevision:request?.sourceRevision};
  if(!provider)return {status:'unconfigured',provider:null,...identity,artifacts:[],execution:null,reason:capability.reason};
  if(!request?.id||!request.sourceHash||request.sourceHash!==candidate.sourceHash||request.sourceRevision!==candidate.project.revision)throw new Error('executor-source-mismatch');
  let analysisJob;
  if(kind==='tensor'){
    if(!candidate.project.bim?.engineering?.structure?.members?.length)return {status:'blocked',provider:'TensorFEM',...identity,artifacts:[],execution:null,reason:'当前候选没有经确认的结构分析模型、材料、支座和荷载；未自动编造求解输入。'};
    try{analysisJob=createTensorSolverJob(candidate.project);}catch(error){return {status:'blocked',provider:'TensorFEM',...identity,artifacts:[],execution:null,reason:error.message};}
  }
  const payload={format:'tensorarchitect-executor-request',schemaVersion:1,kind,jobId:request.id,missionId:mission.id,candidateId:candidate.id,sourceHash:request.sourceHash,sourceRevision:request.sourceRevision,project:candidate.project,...(analysisJob?{analysisJob}:{render:{engine:'CYCLES',width:1280,height:800,samples:64,view:'courtyard',decorations:false}})};
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),kind==='render'?120000:60000);
  try{
    const result=await fetchImpl(provider.origin+'/v1/'+kind,{method:'POST',redirect:'manual',signal:controller.signal,headers:{authorization:'Bearer '+provider.token,'content-type':'application/json','idempotency-key':request.id},body:JSON.stringify(payload)});
    if(result.status>=300&&result.status<400)throw new Error('executor-redirect');
    if(!result.ok)throw new Error('executor-status');
    const value=await readBounded(result);
    if(value.jobId!==request.id||value.sourceHash!==request.sourceHash||value.sourceRevision!==request.sourceRevision)throw new Error('executor-result-version');
    if(value.status==='pending')return {status:'pending',provider:provider.provider,...identity,artifacts:[],execution:null,reason:'执行器已接收此版本任务，计算尚未结束。'};
    if(value.status!=='completed'||!executionValid(value.execution,kind)||value.execution.sourceHash!==request.sourceHash||value.execution.sourceRevision!==request.sourceRevision||!Array.isArray(value.artifacts)||!value.artifacts.length||value.artifacts.length>6)throw new Error('executor-evidence');
    if(kind==='tensor')value.result=await validateMissionTensorResult(value.result,analysisJob,{sourceHash:request.sourceHash,sourceRevision:request.sourceRevision});
    const artifacts=[];let total=0;
    for(const file of value.artifacts){
      if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,150}$/.test(file.filename)||!['image/jpeg','image/png','application/json','application/octet-stream'].includes(file.mime)||!/^[a-f0-9]{64}$/.test(file.sha256))throw new Error('artifact-metadata');
      const data=base64Bytes(file.base64);total+=data.length;
      if(total>6*1024*1024||await hash(data)!==file.sha256)throw new Error('artifact-integrity');
      if(file.mime==='image/jpeg'||file.mime==='image/png')inspectMissionImage(data,file.mime);
      const artifact={name:typeof file.name==='string'?file.name.slice(0,120):file.filename,filename:file.filename,mime:file.mime,kind:kind==='render'?'render':'tensor-result',bytes:data,sha256:file.sha256};
      artifacts.push(store?.writeArtifact?await store.writeArtifact(mission,candidate,artifact):artifact);
    }
    if(kind==='render'&&!artifacts.some(a=>['image/jpeg','image/png'].includes(a.mime)))throw new Error('render-image-missing');
    return {status:'completed',provider:provider.provider,...identity,artifacts,execution:value.execution,engineeringApproved:false,...(value.result?{result:value.result}:{})};
  }catch{return {status:'failed',provider:provider.provider,...identity,artifacts:[],execution:null,reason:controller.signal.aborted?'外部执行请求超时；未接收可验证成果。':'外部执行服务未返回匹配当前版本的完整可信成果。'};}
  finally{clearTimeout(timer);}
}
export const executeMissionRender=args=>execute('render',args);
export const executeMissionTensor=args=>execute('tensor',args);
