#!/usr/bin/env node
/** Private, single-process Linux host for the fixed Blender / TensorFEM executors.
 * HTTP accepts JSON only. Job payloads never select commands, scripts or URLs.
 */
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {serializeBuildingProject} from '../dist/core/building-io.js';

const SCRIPT = fileURLToPath(import.meta.url), ROOT = path.resolve(path.dirname(SCRIPT),'..');
const RENDER_SCRIPT = path.join(ROOT,'scripts/run-mission-render.mjs');
const BLENDER_SCRIPT = path.join(ROOT,'scripts/blender/render_mission.py');
const TENSOR_SCRIPT = path.join(ROOT,'scripts/tensorfem-mission-executor.py');
export const EXECUTOR_INPUT_LIMIT = 2 * 1024 * 1024;
const OUTPUT_LIMIT = 8 * 1024 * 1024, ARTIFACT_TOTAL_LIMIT = 6 * 1024 * 1024;
const JOB_FORMAT = 'tensorarchitect-executor-job';
const sha256 = value => createHash('sha256').update(value).digest('hex');
export const executorJobKey = jobId => sha256(jobId);
const now = () => new Date().toISOString();
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
class HostError extends Error {
  constructor(code,message,status=400) { super(message); this.code=code; this.status=status; }
}
const fail = (code,message,status) => { throw new HostError(code,message,status); };
const identity = request => ({jobId:request.jobId,sourceHash:request.sourceHash,sourceRevision:request.sourceRevision});
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value);
function exactKeys(value,keys,label) {
  if (!isObject(value) || Object.keys(value).some(key => !keys.includes(key))) fail('invalid_request',label+'包含不支持的字段。');
}
function canonicalJSON(value,depth=0) {
  if (depth>100) fail('invalid_request','JSON 嵌套层数超过限制。');
  if (value===null || typeof value==='boolean' || typeof value==='string') return JSON.stringify(value);
  if (typeof value==='number') { if(!Number.isFinite(value)) fail('invalid_request','JSON 数值必须有限。'); return JSON.stringify(value); }
  if (Array.isArray(value)) return '['+value.map(item=>canonicalJSON(item,depth+1)).join(',')+']';
  if (isObject(value)) return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonicalJSON(value[key],depth+1)).join(',')+'}';
  fail('invalid_request','请求必须是普通 JSON。');
}
function integerSetting(value,fallback,min,max,name) {
  const output=value===undefined||value===''?fallback:Number(value);
  if(!Number.isSafeInteger(output)||output<min||output>max) fail('invalid_configuration',name+'配置无效。',500);
  return output;
}
export function executorHostConfiguration(env=process.env) {
  const token=env.MISSION_EXECUTOR_TOKEN;
  if(typeof token!=='string'||token.length<32||token.length>512||/[\r\n]/.test(token)) fail('invalid_configuration','MISSION_EXECUTOR_TOKEN 必须是 32–512 字符的服务端密钥。',500);
  const host=env.MISSION_EXECUTOR_HOST||'127.0.0.1';
  if(typeof host!=='string'||!host||host.length>253||/\s/.test(host)) fail('invalid_configuration','MISSION_EXECUTOR_HOST 配置无效。',500);
  return {
    token,host,port:integerSetting(env.MISSION_EXECUTOR_PORT,8788,0,65535,'MISSION_EXECUTOR_PORT'),
    dataDirectory:path.resolve(env.MISSION_EXECUTOR_DATA||'/tmp/tensorarchitect-executor'),
    maxQueued:integerSetting(env.MISSION_EXECUTOR_MAX_QUEUED,24,1,200,'MISSION_EXECUTOR_MAX_QUEUED'),
    renderTimeoutMs:integerSetting(env.MISSION_EXECUTOR_RENDER_TIMEOUT_MS,615000,1000,1200000,'MISSION_EXECUTOR_RENDER_TIMEOUT_MS'),
    tensorTimeoutMs:integerSetting(env.MISSION_EXECUTOR_TENSOR_TIMEOUT_MS,180000,1000,600000,'MISSION_EXECUTOR_TENSOR_TIMEOUT_MS'),
    blenderBin:env.BLENDER_BIN||'blender',pythonBin:env.PYTHON_BIN||'python3',
    tensorRoot:env.TENSORFEM_ROOT?path.resolve(env.TENSORFEM_ROOT):null
  };
}

export function validateExecutorRequest(request,kind,idempotencyKey) {
  exactKeys(request,['format','schemaVersion','kind','jobId','missionId','candidateId','sourceHash','sourceRevision','project','render','analysisJob'],'执行请求');
  if(request.format!=='tensorarchitect-executor-request'||request.schemaVersion!==1||request.kind!==kind||!['render','tensor'].includes(kind)) fail('invalid_request','执行请求类型或版本无效。');
  if(!safeId(request.jobId)||idempotencyKey!==request.jobId) fail('idempotency_required','Idempotency-Key 必须与有效 jobId 完全一致。');
  if(!safeId(request.missionId)||!safeId(request.candidateId)) fail('invalid_request','任务与候选标识无效。');
  if(!/^[a-f0-9]{64}$/.test(request.sourceHash)||!Number.isSafeInteger(request.sourceRevision)||request.sourceRevision<1) fail('invalid_request','模型摘要或修订号无效。');
  if(kind==='render') {
    if(request.analysisJob!==undefined) fail('invalid_request','渲染请求不能包含求解任务。');
    exactKeys(request.render||{},['engine','width','height','samples','view','decorations'],'渲染设置');
    const render=request.render||{};
    if(render.engine!==undefined&&render.engine!=='CYCLES'||render.view!==undefined&&render.view!=='courtyard'||render.decorations!==undefined&&render.decorations!==false) fail('invalid_request','仅支持固定 Cycles 模型渲染设置。');
    for(const [key,min,max] of [['width',320,1920],['height',200,1200],['samples',8,256]]) if(render[key]!==undefined&&(!Number.isInteger(render[key])||render[key]<min||render[key]>max)) fail('invalid_request','渲染尺寸或采样数超过限制。');
  } else if(request.render!==undefined||!isObject(request.analysisJob)) fail('invalid_request','Tensor 请求需要真实分析任务，不能包含渲染设置。');
  let canonicalProject;
  try { canonicalProject=serializeBuildingProject(request.project); }
  catch { fail('invalid_project','请求不包含有效的标准建筑项目。',422); }
  if(sha256(canonicalProject)!==request.sourceHash||JSON.parse(canonicalProject).revision!==request.sourceRevision) fail('source_mismatch','模型内容、摘要与修订号不一致。',422);
  // The request fingerprint ignores object-key order, but the executable
  // project must retain its original field order: portable history metadata is
  // intentionally preserved by serializeBuildingProject and is part of its SHA.
  const requestHash=sha256(canonicalJSON(request)),serialized=JSON.stringify(request);
  if(Buffer.byteLength(serialized)>EXECUTOR_INPUT_LIMIT) fail('input_too_large','执行请求超过 2 MiB。',413);
  return {requestHash,serialized};
}

async function atomicWrite(filename,data) {
  const temporary=filename+'.tmp-'+randomUUID();
  const file=await fs.open(temporary,'wx',0o600);
  try { await file.writeFile(data); await file.sync(); }
  finally { await file.close(); }
  try { await fs.rename(temporary,filename);await syncDirectory(path.dirname(filename)); }
  catch(error) { await fs.unlink(temporary).catch(()=>{}); throw error; }
}
async function syncDirectory(directory) {
  const handle=await fs.open(directory,'r');
  try { await handle.sync(); } finally { await handle.close(); }
}
const writeJSON=(filename,value)=>atomicWrite(filename,JSON.stringify(value)+'\n');
async function boundedFile(filename,maxBytes) {
  const stat=await fs.lstat(filename);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>maxBytes) fail('invalid_saved_file','执行记录文件无效。',500);
  const bytes=await fs.readFile(filename);
  if(bytes.length>maxBytes) fail('invalid_saved_file','执行记录文件超过限制。',500);
  return bytes;
}
async function readJSON(filename,maxBytes=OUTPUT_LIMIT) {
  const bytes=await boundedFile(filename,maxBytes);
  try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); }
  catch { fail('invalid_saved_file','执行记录无法解析。',500); }
}
async function readBody(request) {
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type']||'')) fail('json_required','请求必须使用 application/json。',415);
  if(request.headers['content-encoding']&&request.headers['content-encoding']!=='identity') fail('encoding_unsupported','不接受压缩请求体。',415);
  const declared=request.headers['content-length'];
  if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>EXECUTOR_INPUT_LIMIT)) fail('input_too_large','执行请求超过 2 MiB。',413);
  const parts=[];let total=0;
  await new Promise((resolve,reject)=>{
    const cleanup=()=>{request.removeListener('data',data);request.removeListener('end',end);request.removeListener('error',error);request.removeListener('aborted',aborted);};
    const data=part=>{total+=part.length;if(total>EXECUTOR_INPUT_LIMIT){cleanup();request.pause();reject(new HostError('input_too_large','执行请求超过 2 MiB。',413));return;}parts.push(part);};
    const end=()=>{cleanup();resolve();};
    const error=()=>{cleanup();reject(new HostError('request_interrupted','请求未完整接收。'));};
    const aborted=()=>error();
    request.on('data',data);request.once('end',end);request.once('error',error);request.once('aborted',aborted);
  });
  try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,total))); }
  catch { fail('invalid_json','请求不是有效的 UTF-8 JSON。'); }
}
function responseJSON(response,status,value) {
  const bytes=Buffer.from(JSON.stringify(value));
  response.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':bytes.length,'cache-control':'no-store','x-content-type-options':'nosniff'});
  response.end(bytes);
}
function authenticated(request,expectedHash) {
  const value=request.headers.authorization;
  if(typeof value!=='string'||!value.startsWith('Bearer ')||value.length>519) return false;
  return timingSafeEqual(createHash('sha256').update(value.slice(7)).digest(),expectedHash);
}

function validatedCompletion(result,request) {
  if(!isObject(result)||result.status!=='completed'||result.jobId!==request.jobId||result.sourceHash!==request.sourceHash||result.sourceRevision!==request.sourceRevision) fail('output_identity','执行结果未匹配当前输入版本。',502);
  const execution=result.execution;
  if(!execution||execution.engine!==(request.kind==='render'?'Blender':'TensorFEM')||typeof execution.version!=='string'||!execution.version||execution.sourceHash!==request.sourceHash||execution.sourceRevision!==request.sourceRevision||!Number.isFinite(Date.parse(execution.startedAt))||!Number.isFinite(Date.parse(execution.completedAt))||Date.parse(execution.completedAt)<Date.parse(execution.startedAt)) fail('output_evidence','执行结果缺少有效来源与完成证据。',502);
  if(request.kind==='tensor'&&(execution.executed!==true||!['solved','requires-review'].includes(result.result?.status)||result.result.sourceHash!==request.sourceHash||result.result.sourceRevision!==request.sourceRevision)) fail('output_evidence','Tensor 结果没有证明真实求解完成。',502);
  if(!Array.isArray(result.artifacts)||!result.artifacts.length||result.artifacts.length>6) fail('output_artifacts','执行结果缺少有效成果文件。',502);
  let total=0;
  for(const file of result.artifacts) {
    if(!file||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,150}$/.test(file.filename)||!['image/jpeg','image/png','application/json','application/octet-stream'].includes(file.mime)||!/^[a-f0-9]{64}$/.test(file.sha256)||typeof file.base64!=='string'||!file.base64.length||file.base64.length>6*1024*1024||file.base64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64)) fail('output_artifacts','成果元数据无效。',502);
    const bytes=Buffer.from(file.base64,'base64');total+=bytes.length;
    if(bytes.toString('base64')!==file.base64||sha256(bytes)!==file.sha256||total>ARTIFACT_TOTAL_LIMIT) fail('output_integrity','成果内容摘要或大小不符合要求。',502);
    if(file.mime==='image/jpeg'&&(bytes[0]!==255||bytes[1]!==216)||file.mime==='image/png'&&!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) fail('output_integrity','图像文件签名无效。',502);
  }
  if(request.kind==='render'&&!result.artifacts.some(file=>['image/jpeg','image/png'].includes(file.mime))) fail('output_artifacts','渲染执行没有生成图像。',502);
  const completed={...result,engineeringApproved:false};
  if(Buffer.byteLength(JSON.stringify(completed))>OUTPUT_LIMIT) fail('output_too_large','成果响应超过 8 MiB。',502);
  return completed;
}
function childEnvironment(config) {
  const env={};
  for(const key of ['PATH','HOME','LANG','LC_ALL','TMPDIR','TEMP','TZ','LD_LIBRARY_PATH','VIRTUAL_ENV']) if(process.env[key]!==undefined) env[key]=process.env[key];
  env.BLENDER_BIN=config.blenderBin;env.TENSORARCHITECT_NODE=process.execPath;env.PYTHONUNBUFFERED='1';
  return env;
}
async function linuxProcess(pid) {
  if(process.platform!=='linux') return null;
  try {
    const [raw,cmd,stat]=await Promise.all([fs.readFile('/proc/'+pid+'/stat','utf8'),fs.readFile('/proc/'+pid+'/cmdline'),fs.stat('/proc/'+pid)]);
    const fields=raw.slice(raw.lastIndexOf(')')+2).split(' ');
    return {pid:Number(pid),startTicks:fields[19],group:Number(fields[2]),args:cmd.toString('utf8').split('\0').filter(Boolean),uid:stat.uid};
  } catch { return null; }
}
function signalChild(child,signal='SIGTERM') {
  try { process.kill(process.platform==='linux'?-child.pid:child.pid,signal); }
  catch { try { child.kill(signal); } catch {} }
}
async function runFixedChild(command,args,{jobDirectory,config,signal,onProcess,timeoutMs}) {
  if(signal.aborted) fail('interrupted','执行已中断。',503);
  const logfile=await fs.open(path.join(jobDirectory,'process.log'),'a',0o600);
  let child,timer,killTimer,aborted=false,timedOut=false;
  const interrupt=()=>{aborted=true;if(child){signalChild(child);killTimer=setTimeout(()=>signalChild(child,'SIGKILL'),2000);killTimer.unref();}};
  try {
    child=spawn(command,args,{cwd:ROOT,env:childEnvironment(config),stdio:['ignore',logfile.fd,logfile.fd],shell:false,detached:process.platform==='linux'});
    const completed=new Promise((resolve,reject)=>{child.once('error',()=>reject(new HostError('executor_unavailable','固定执行器无法启动，请检查宿主机配置。',503)));child.once('close',(code,termination)=>resolve({code,termination}));});
    signal.addEventListener('abort',interrupt,{once:true});
    if(signal.aborted) interrupt();
    timer=setTimeout(()=>{timedOut=true;interrupt();},timeoutMs);timer.unref();
    const tracked=(async()=>{const identity=await linuxProcess(child.pid);await onProcess?.({pid:child.pid,startTicks:identity?.startTicks||null,script:args[0]});})();
    const [outcome]=await Promise.all([completed,tracked]);
    if(timedOut) fail('execution_timeout','实际执行超过时限，子进程已停止，未发布完成成果。',504);
    if(aborted) fail('interrupted','执行器进程正在停止；本次执行已中断。',503);
    return outcome;
  } catch(error) { if(child&&child.exitCode===null) signalChild(child,'SIGKILL');throw error; }
  finally { clearTimeout(timer);clearTimeout(killTimer);signal.removeEventListener('abort',interrupt);await logfile.close(); }
}
async function localExecution(request,jobDirectory,{config,signal,onProcess}) {
  const output=path.join(jobDirectory,'output');await fs.mkdir(output,{recursive:true,mode:0o700});
  if(request.kind==='render') {
    const child=await runFixedChild(process.execPath,[RENDER_SCRIPT,path.join(jobDirectory,'request.json'),output],{jobDirectory,config,signal,onProcess,timeoutMs:config.renderTimeoutMs});
    if(child.code!==0) fail('render_failed','Blender 执行未完成；宿主机已保留本次日志。',502);
    return readJSON(path.join(output,'executor-response.json'));
  }
  if(!config.tensorRoot) fail('tensor_unconfigured','宿主机尚未设置固定版本的 TENSORFEM_ROOT。',503);
  const jobPath=path.join(output,'analysis-job.json'),projectPath=path.join(output,'project.tensorarchitect-building.json'),resultPath=path.join(output,'tensor-result.json');
  await writeJSON(jobPath,request.analysisJob);await atomicWrite(projectPath,serializeBuildingProject(request.project));
  const child=await runFixedChild(config.pythonBin,[TENSOR_SCRIPT,'--tensorfem-root',config.tensorRoot,'--job',jobPath,'--project',projectPath,'--expected-source-hash',request.sourceHash,'--output',resultPath],{jobDirectory,config,signal,onProcess,timeoutMs:config.tensorTimeoutMs});
  let result;
  try { result=await readJSON(resultPath); }
  catch { fail('tensor_failed','TensorFEM 没有返回可读取的实际结果；宿主机已保留日志。',502); }
  if(child.code!==0||!['solved','requires-review'].includes(result.status)||result.execution?.executed!==true) return {status:'failed',...identity(request),code:result.status==='blocked'?'tensor_blocked':'tensor_failed',reason:result.status==='blocked'?'Tensor 输入或执行条件未满足，未形成已完成求解。':'Tensor 实际求解未成功，失败结果已保存。',execution:result.execution||null,result,artifacts:[],engineeringApproved:false};
  const evidence=Buffer.from(JSON.stringify(result.execution,null,2)+'\n');await atomicWrite(path.join(output,'tensor-evidence.json'),evidence);
  const resultBytes=await boundedFile(resultPath,ARTIFACT_TOTAL_LIMIT);
  const artifacts=[['tensor-result.json','TensorFEM 实际求解结果',resultBytes],['tensor-evidence.json','TensorFEM 执行证据',evidence]].map(([filename,name,bytes])=>({filename,name,mime:'application/json',sha256:sha256(bytes),base64:bytes.toString('base64')}));
  return {status:'completed',...identity(request),execution:result.execution,artifacts,result,engineeringApproved:false};
}

/** Stop only matching fixed-script children of this exact hashed job directory. */
async function stopRecoveredChildren(jobDirectory) {
  if(process.platform!=='linux') return;
  const uid=process.getuid?.(), entries=await fs.readdir('/proc').catch(()=>[]);
  const requestPath=path.join(jobDirectory,'request.json'),renderInput=path.join(jobDirectory,'output/render-input.json'),analysisPath=path.join(jobDirectory,'output/analysis-job.json');
  const matches=[];
  for(const id of entries.filter(value=>/^\d+$/.test(value))) {
    const value=await linuxProcess(id);if(!value||value.uid!==uid) continue;
    const args=value.args;
    if(args.includes(RENDER_SCRIPT)&&args.includes(requestPath)||args.includes(BLENDER_SCRIPT)&&args.includes(renderInput)||args.includes(TENSOR_SCRIPT)&&args.includes(analysisPath)) matches.push(value);
  }
  for(const value of matches) try { process.kill(value.group===value.pid?-value.pid:value.pid,'SIGTERM'); } catch {}
  if(matches.length) await pause(200);
  for(const value of matches) { const current=await linuxProcess(value.pid);if(current?.startTicks===value.startTicks) try { process.kill(current.group===current.pid?-current.pid:current.pid,'SIGKILL'); } catch {} }
}
async function acquireHostLock(directory) {
  const filename=path.join(directory,'host.lock'),launchId=randomUUID(),processIdentity=await linuxProcess(process.pid);
  const content={pid:process.pid,startTicks:processIdentity?.startTicks||null,launchId};
  for(let attempt=0;attempt<3;attempt++) {
    try { const file=await fs.open(filename,'wx',0o600);await file.writeFile(JSON.stringify(content));await file.sync();await file.close();return async()=>{try{const current=await readJSON(filename,4096);if(current.launchId===launchId) await fs.unlink(filename);}catch{}}; }
    catch(error) {
      if(error.code!=='EEXIST') throw error;
      const previous=await readJSON(filename,4096);let alive=false;
      try { process.kill(previous.pid,0);alive=true; } catch(error) { if(error.code==='EPERM') alive=true; }
      if(alive&&process.platform==='linux'&&previous.startTicks) { const current=await linuxProcess(previous.pid);alive=!!current&&current.startTicks===previous.startTicks; }
      if(alive) fail('host_already_running','此数据目录已有运行中的执行器；仅允许一个宿主进程。',503);
      const current=await readJSON(filename,4096);if(current.launchId===previous.launchId) await fs.unlink(filename).catch(()=>{});
    }
  }
  fail('host_lock_failed','无法取得执行器独占锁。',503);
}

/** executeRequest is an in-process test seam; production always uses the fixed local scripts. */
export async function createMissionExecutorHost({env=process.env,executeRequest=localExecution,logger=null}={}) {
  const config=executorHostConfiguration(env),tokenHash=createHash('sha256').update(config.token).digest();
  const log=(event,details={})=>{const entry={at:now(),event,...Object.fromEntries(Object.entries(details).filter(([key])=>['job','kind','status','code'].includes(key)))};try{logger?logger(entry):process.stdout.write(JSON.stringify(entry)+'\n');}catch{}};
  await fs.mkdir(config.dataDirectory,{recursive:true,mode:0o700});
  const dataStat=await fs.lstat(config.dataDirectory);
  if(!dataStat.isDirectory()||dataStat.isSymbolicLink()||(dataStat.mode&0o077)!==0) fail('private_directory_required','MISSION_EXECUTOR_DATA 必须是仅宿主用户可访问的私有目录（0700）。',500);
  const releaseLock=await acquireHostLock(config.dataDirectory),jobsDirectory=path.join(config.dataDirectory,'jobs');
  await fs.mkdir(jobsDirectory,{recursive:true,mode:0o700});
  const jobs=new Map(),queue=[];let active=null,closing=false,pumpScheduled=false,submissionTail=Promise.resolve();
  const persist=record=>writeJSON(path.join(record.directory,'state.json'),record.state);
  async function publicState(record) {
    if(['completed','failed'].includes(record.state.status)) {
      try {
        const bytes=await boundedFile(path.join(record.directory,'result.json'),OUTPUT_LIMIT);
        if(sha256(bytes)!==record.state.resultHash) throw new Error('hash');
        const value=JSON.parse(bytes);
        if(value.jobId!==record.state.jobId||value.sourceHash!==record.state.sourceHash||value.sourceRevision!==record.state.sourceRevision||value.status!==record.state.status) throw new Error('identity');
        if(value.status==='completed') validatedCompletion(value,{...identity(record.state),kind:record.state.kind});
        return value;
      } catch { await terminalFailure(record,'result_corrupt','已保存成果未通过内容校验；未自动重复执行。');return {status:'failed',...identity(record.state),code:'result_corrupt',reason:record.state.reason,artifacts:[],engineeringApproved:false}; }
    }
    return {status:'pending',jobId:record.state.jobId,sourceHash:record.state.sourceHash,sourceRevision:record.state.sourceRevision};
  }
  async function terminalFailure(record,code,reason,result=null) {
    const output={status:'failed',jobId:record.state.jobId,sourceHash:record.state.sourceHash,sourceRevision:record.state.sourceRevision,code,reason,artifacts:[],engineeringApproved:false,...(result?.execution?{execution:result.execution}:{}),...(result?.result?{result:result.result}:{})};
    const bytes=Buffer.from(JSON.stringify(output)+'\n');await atomicWrite(path.join(record.directory,'result.json'),bytes);
    const nextState={...record.state,status:'failed',code,reason,completedAt:now(),resultHash:sha256(bytes)};
    await writeJSON(path.join(record.directory,'state.json'),nextState);record.state=nextState;record.result=null;record.request=null;
    log('job.failed',{job:record.key.slice(0,12),kind:record.state.kind,status:'failed',code});
  }
  async function recover() {
    const entries=await fs.readdir(jobsDirectory,{withFileTypes:true});
    for(const entry of entries) {
      if(!entry.isDirectory()||!/^[a-f0-9]{64}$/.test(entry.name)) continue;
      const directory=path.join(jobsDirectory,entry.name);let state;
      try { state=await readJSON(path.join(directory,'state.json'),32768); }
      catch { log('job.unreadable',{job:entry.name.slice(0,12),code:'state_unreadable'});continue; }
      if(state.format!==JOB_FORMAT||state.version!==1||!safeId(state.jobId)||executorJobKey(state.jobId)!==entry.name||!['render','tensor'].includes(state.kind)||!/^[a-f0-9]{64}$/.test(state.requestHash)||!/^[a-f0-9]{64}$/.test(state.sourceHash)||!Number.isSafeInteger(state.sourceRevision)) { log('job.unreadable',{job:entry.name.slice(0,12),code:'state_invalid'});continue; }
      const record={key:entry.name,directory,state,request:null,result:null};jobs.set(entry.name,record);
      if(state.status==='running') { await stopRecoveredChildren(directory);await terminalFailure(record,'interrupted','宿主进程重启，之前执行的完成状态未获确认；未自动重复运行。');continue; }
      if(state.status==='completed'||state.status==='failed') {
        try {
          const bytes=await boundedFile(path.join(directory,'result.json'),OUTPUT_LIMIT);if(sha256(bytes)!==state.resultHash) throw new Error('hash');
          record.result=JSON.parse(bytes);if(record.result.jobId!==state.jobId||record.result.sourceHash!==state.sourceHash||record.result.sourceRevision!==state.sourceRevision||record.result.status!==state.status) throw new Error('identity');
          if(state.status==='completed') validatedCompletion(record.result,{jobId:state.jobId,sourceHash:state.sourceHash,sourceRevision:state.sourceRevision,kind:state.kind});
          record.result=null;
        } catch { await terminalFailure(record,'result_corrupt','已保存成果未通过内容校验；未自动重复执行。'); }
        continue;
      }
      if(state.status!=='queued') { await terminalFailure(record,'state_invalid','已有任务状态无法恢复；未自动执行。');continue; }
      try { record.request=await readJSON(path.join(directory,'request.json'),EXECUTOR_INPUT_LIMIT+1);const validation=validateExecutorRequest(record.request,state.kind,state.jobId);if(validation.requestHash!==state.requestHash) throw new Error('hash');queue.push(record); }
      catch { await terminalFailure(record,'request_corrupt','已保存请求未通过校验；未自动执行。'); }
    }
    queue.sort((a,b)=>a.state.createdAt.localeCompare(b.state.createdAt));
  }
  function schedulePump() { if(closing||active||pumpScheduled||!queue.length) return;pumpScheduled=true;setImmediate(()=>{pumpScheduled=false;void pump();}); }
  async function pump() {
    if(closing||active||!queue.length) return;
    const record=queue.shift(),controller=new AbortController();active={record,controller,promise:null};
    active.promise=(async()=>{
      try {
        record.state={...record.state,status:'running',startedAt:now()};await persist(record);
        log('job.started',{job:record.key.slice(0,12),kind:record.state.kind,status:'running'});
        const result=await executeRequest(record.request,record.directory,{config,signal:controller.signal,onProcess:async value=>{record.state.process=value;await persist(record);}});
        if(controller.signal.aborted||closing) fail('interrupted','执行器停止，完成结果未发布；未自动重复运行。',503);
        if(result?.status==='failed') { await terminalFailure(record,result.code||'execution_failed',result.reason||'实际执行未完成。',result);return; }
        const completed=validatedCompletion(result,record.request),bytes=Buffer.from(JSON.stringify(completed)+'\n');
        await atomicWrite(path.join(record.directory,'result.json'),bytes);
        const nextState={...record.state,status:'completed',completedAt:now(),resultHash:sha256(bytes)};
        await writeJSON(path.join(record.directory,'state.json'),nextState);record.state=nextState;record.request=null;record.result=null;
        log('job.completed',{job:record.key.slice(0,12),kind:record.state.kind,status:'completed'});
      } catch(error) {
        try { await terminalFailure(record,error instanceof HostError?error.code:'execution_failed',error instanceof HostError?error.message:'固定执行器未完成；宿主机已保留失败记录。'); }
        catch { closing=true;log('storage.failed',{job:record.key.slice(0,12),kind:record.state.kind,code:'state_write_failed'}); }
      }
    })();
    await active.promise;active=null;schedulePump();
  }
  async function submit(request,kind,key) {
    const validation=validateExecutorRequest(request,kind,key),jobKey=executorJobKey(request.jobId),existing=jobs.get(jobKey);
    if(existing) {
      if(existing.state.requestHash!==validation.requestHash) fail('idempotency_conflict','此 jobId 已用于不同的执行请求。',409);
      return {status:['queued','running'].includes(existing.state.status)?202:200,value:await publicState(existing)};
    }
    if(queue.length+(active?1:0)>=config.maxQueued) fail('queue_full','执行队列已满；请稍后用相同 jobId 重试。',503);
    const directory=path.join(jobsDirectory,jobKey);
    try { await fs.mkdir(directory,{mode:0o700});await syncDirectory(jobsDirectory); }
    catch(error) { if(error.code==='EEXIST') fail('job_state_unavailable','此 jobId 存在无法恢复的磁盘记录，未重复执行。',409);throw error; }
    const state={format:JOB_FORMAT,version:1,jobId:request.jobId,kind,sourceHash:request.sourceHash,sourceRevision:request.sourceRevision,requestHash:validation.requestHash,status:'queued',createdAt:now(),startedAt:null,completedAt:null};
    const record={key:jobKey,directory,state,request,result:null};
    await atomicWrite(path.join(directory,'request.json'),validation.serialized+'\n');await persist(record);
    jobs.set(jobKey,record);queue.push(record);log('job.queued',{job:jobKey.slice(0,12),kind,status:'queued'});schedulePump();
    return {status:202,value:await publicState(record)};
  }
  const server=http.createServer((request,response)=>{
    void (async()=>{
      if(!authenticated(request,tokenHash)) fail('unauthorized','执行器认证失败。',401);
      if(closing) fail('host_stopping','执行器正在停止，请稍后查询已有任务。',503);
      if(request.method==='GET'&&request.url==='/health') { responseJSON(response,200,{status:'ok',active:active?1:0,queued:queue.length});return; }
      const match=/^\/v1\/(render|tensor)$/.exec(request.url||'');
      if(!match) fail('not_found','未知执行接口。',404);
      if(request.method!=='POST') fail('method_not_allowed','请使用 POST 提交或查询幂等任务。',405);
      const value=await readBody(request),key=request.headers['idempotency-key'];
      const operation=submissionTail.then(()=>submit(value,match[1],key));submissionTail=operation.then(()=>{},()=>{});
      const result=await operation;responseJSON(response,result.status,result.value);
    })().catch(error=>{if(response.headersSent){response.destroy();return;}response.setHeader('connection','close');responseJSON(response,error instanceof HostError?error.status:500,{error:{code:error instanceof HostError?error.code:'host_error',message:error instanceof HostError?error.message:'执行器暂时无法处理请求；未返回完成状态。'}});});
  });
  server.requestTimeout=30000;server.headersTimeout=15000;server.keepAliveTimeout=5000;
  server.on('clientError',(_error,socket)=>{socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');});
  try { await recover(); }
  catch(error) { await releaseLock();throw error; }
  let closePromise;
  return {
    server,config,
    async listen() {
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(config.port,config.host,()=>{server.removeListener('error',reject);resolve();});});
      schedulePump();log('host.started',{status:'listening'});return server.address();
    },
    close() {
      if(closePromise) return closePromise;
      closePromise=(async()=>{
        closing=true;const serving=server.listening?new Promise(resolve=>server.close(resolve)):Promise.resolve();server.closeIdleConnections?.();
        await submissionTail;const current=active;if(current){current.controller.abort();await current.promise;}
        await serving;await releaseLock();log('host.stopped',{status:'stopped'});
      })();return closePromise;
    }
  };
}

if(process.argv[1]&&path.resolve(process.argv[1])===SCRIPT) {
  let host;
  try {
    host=await createMissionExecutorHost();await host.listen();
    const shutdown=()=>{void host.close().then(()=>{process.exitCode=0;});};
    process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);
  } catch(error) {
    process.stderr.write(JSON.stringify({event:'host.start_failed',code:error instanceof HostError?error.code:'host_error',message:error instanceof HostError?error.message:'无法启动执行器，请检查私有数据目录和宿主机配置。'})+'\n');
    await host?.close();process.exitCode=1;
  }
}
