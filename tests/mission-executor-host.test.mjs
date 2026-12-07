import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {createBuildingProject} from '../dist/core/building-project.js';
import {serializeBuildingProject} from '../dist/core/building-io.js';
import {createMissionExecutorHost,executorJobKey,validateExecutorRequest,EXECUTOR_INPUT_LIMIT} from '../scripts/mission-executor-host.mjs';

const token='test-executor-token-'+ 'x'.repeat(40);
const hash=value=>createHash('sha256').update(value).digest('hex');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const gate=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function request(id='host-test-1',kind='render') {
  const project=createBuildingProject();
  project.designRuns=[{kind:'executor-field-order-fixture',z:{second:2,first:1},a:'portable metadata order is part of the serialized source'}];
  return {format:'tensorarchitect-executor-request',schemaVersion:1,kind,jobId:id,missionId:'mission-host-test',candidateId:'candidate-host-test',sourceHash:hash(serializeBuildingProject(project)),sourceRevision:project.revision,project,...(kind==='render'?{render:{engine:'CYCLES',width:320,height:200,samples:8,view:'courtyard',decorations:false}}:{analysisJob:{}})};
}
// Contract fixture only: these bytes are not a Blender render or production evidence.
function completion(input) {
  const bytes=Buffer.from([255,216,255,217]),timestamp='2026-12-07T00:00:00.000Z';
  return {status:'completed',jobId:input.jobId,sourceHash:input.sourceHash,sourceRevision:input.sourceRevision,execution:{engine:'Blender',version:'contract-test-fixture',startedAt:timestamp,completedAt:timestamp,sourceHash:input.sourceHash,sourceRevision:input.sourceRevision},artifacts:[{filename:'fixture.jpg',mime:'image/jpeg',sha256:hash(bytes),base64:bytes.toString('base64')}],engineeringApproved:false};
}
async function fixture(t,options={}) {
  const directory=options.directory||await fs.mkdtemp(path.join(os.tmpdir(),'tensorarchitect-executor-test-'));
  const logs=[],host=await createMissionExecutorHost({env:{MISSION_EXECUTOR_TOKEN:token,MISSION_EXECUTOR_DATA:directory,MISSION_EXECUTOR_HOST:'127.0.0.1',MISSION_EXECUTOR_PORT:'0'},logger:entry=>logs.push(entry),...options});
  const address=await host.listen(),origin='http://127.0.0.1:'+address.port;
  t.after(async()=>{await host.close();if(!options.directory) await fs.rm(directory,{recursive:true,force:true});});
  const post=async(body,headers={})=>{const response=await fetch(origin+'/v1/'+body.kind,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','idempotency-key':body.jobId,...headers},body:JSON.stringify(body)});return {status:response.status,value:await response.json()};};
  return {host,directory,origin,logs,post};
}
async function until(operation,predicate,timeout=3000) {
  const start=Date.now();for(;;){const value=await operation();if(predicate(value))return value;if(Date.now()-start>timeout)throw new Error('Timed out waiting for host state');await wait(15);}
}

test('HTTP host rejects authentication, job-key mismatch, executable fields and altered source before execution',async t=>{
  let executions=0;const {post,logs,origin}=await fixture(t,{executeRequest:async input=>{executions++;return completion(input);}}),input=request();
  assert.equal((await fetch(origin+'/health')).status,401);
  assert.equal((await post(input,{authorization:'Bearer incorrect'})).status,401);
  assert.equal((await post(input,{'idempotency-key':'different-job'})).status,400);
  assert.equal((await post({...input,script:'untrusted.py'})).status,400);
  assert.equal((await post({...input,sourceHash:'0'.repeat(64)})).status,422);
  assert.equal(executions,0);
  const logged=JSON.stringify(logs);assert.ok(!logged.includes(token));assert.ok(!logged.includes('authorization'));assert.ok(!logged.includes(JSON.stringify(input.project.brief)));
});

test('concurrent idempotent submissions run once, conflicting payloads return 409, and distinct jobs remain serial',async t=>{
  const first=gate(),second=gate(),calls=[];let live=0,maximum=0;
  const fixtureResult=await fixture(t,{executeRequest:async input=>{calls.push(input.jobId);live++;maximum=Math.max(maximum,live);await (input.jobId==='serial-a'?first.promise:second.promise);live--;return completion(input);}});
  const {post,host,directory}=fixtureResult,a=request('serial-a'),b=request('serial-b');
  t.after(()=>{first.resolve();second.resolve();});
  const submissions=await Promise.all([post(a),post({...a,render:{...a.render}}),post(a)]);
  assert.ok(submissions.every(value=>value.status===202&&value.value.status==='pending'));
  await until(async()=>calls.length,value=>value===1);
  assert.equal((await post({...a,render:{...a.render,width:321}})).status,409);
  assert.equal((await post(b)).status,202);await wait(30);assert.deepEqual(calls,['serial-a']);
  first.resolve();await until(async()=>calls.length,value=>value===2);second.resolve();
  const final=await until(()=>post(b),value=>value.value.status==='completed');assert.equal(final.status,200);assert.equal(maximum,1);
  assert.equal((await post(a)).value.status,'completed');assert.deepEqual(calls,['serial-a','serial-b']);
  const entries=await fs.readdir(path.join(directory,'jobs'));assert.deepEqual(entries.sort(),[executorJobKey(a.jobId),executorJobKey(b.jobId)].sort());
  const persisted=JSON.parse(await fs.readFile(path.join(directory,'jobs',executorJobKey(a.jobId),'request.json'),'utf8'));
  assert.equal(hash(serializeBuildingProject(persisted.project)),a.sourceHash);
  assert.deepEqual(Object.keys(persisted.project.designRuns[0]),Object.keys(a.project.designRuns[0]));
  await host.close();
  let replayExecutions=0;const replay=await fixture(t,{directory,executeRequest:async input=>{replayExecutions++;return completion(input);}});
  assert.equal((await replay.post(a)).value.status,'completed');assert.equal(replayExecutions,0);
});

test('the request byte limit covers declared and streamed chunked bodies',async t=>{
  const {origin,post}=await fixture(t,{executeRequest:async input=>completion(input)}),input=request('body-limit');
  const base=JSON.stringify(input),headers={authorization:'Bearer '+token,'content-type':'application/json','idempotency-key':input.jobId};
  const exact=base+' '.repeat(EXECUTOR_INPUT_LIMIT-Buffer.byteLength(base));
  const accepted=await fetch(origin+'/v1/render',{method:'POST',headers,body:exact});assert.equal(accepted.status,202);
  const tooLarge=await fetch(origin+'/v1/render',{method:'POST',headers,body:exact+' '});assert.equal(tooLarge.status,413);assert.equal((await tooLarge.json()).error.code,'input_too_large');
  const chunked=await new Promise((resolve,reject)=>{
    const outgoing=http.request(origin+'/v1/render',{method:'POST',headers},response=>{const parts=[];response.on('data',part=>parts.push(part));response.on('end',()=>resolve({status:response.statusCode,value:JSON.parse(Buffer.concat(parts))}));});
    outgoing.on('error',reject);outgoing.write(base);for(let i=0;i<34;i++)outgoing.write(' '.repeat(65536));outgoing.end();
  });
  assert.equal(chunked.status,413);assert.equal(chunked.value.error.code,'input_too_large');
  assert.equal((await until(()=>post(input),value=>value.value.status==='completed')).status,200);
});

test('restart marks persisted running work interrupted and never promotes an unconfirmed output or repeats execution',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'tensorarchitect-executor-restart-')),input=request('restart-running'),key=executorJobKey(input.jobId),jobDirectory=path.join(directory,'jobs',key);
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));await fs.mkdir(jobDirectory,{recursive:true,mode:0o700});
  const validation=validateExecutorRequest(input,'render',input.jobId),timestamp='2026-12-07T00:00:00.000Z';
  await fs.writeFile(path.join(jobDirectory,'request.json'),validation.serialized,{mode:0o600});
  await fs.writeFile(path.join(jobDirectory,'state.json'),JSON.stringify({format:'tensorarchitect-executor-job',version:1,jobId:input.jobId,kind:'render',sourceHash:input.sourceHash,sourceRevision:input.sourceRevision,requestHash:validation.requestHash,status:'running',createdAt:timestamp,startedAt:timestamp}),{mode:0o600});
  await fs.writeFile(path.join(jobDirectory,'result.json'),JSON.stringify(completion(input)),{mode:0o600});
  let calls=0;const {post}=await fixture(t,{directory,executeRequest:async value=>{calls++;return completion(value);}});
  const result=await post(input);assert.equal(result.status,200);assert.equal(result.value.status,'failed');assert.equal(result.value.code,'interrupted');assert.deepEqual(result.value.artifacts,[]);assert.equal(calls,0);
});

test('invalid completion identity fails closed and a missing Tensor checkout never reports a solve',async t=>{
  const wrong=await fixture(t,{executeRequest:async input=>({...completion(input),sourceHash:'a'.repeat(64)})}),input=request('invalid-completion');
  assert.equal((await wrong.post(input)).status,202);
  const failed=await until(()=>wrong.post(input),value=>value.value.status==='failed');assert.equal(failed.value.code,'output_identity');assert.deepEqual(failed.value.artifacts,[]);
  const actual=await fixture(t),tensor=request('tensor-unconfigured','tensor');
  assert.equal((await actual.post(tensor)).status,202);
  const blocked=await until(()=>actual.post(tensor),value=>value.value.status==='failed');assert.equal(blocked.value.code,'tensor_unconfigured');assert.deepEqual(blocked.value.artifacts,[]);
});

test('a live data-directory lock refuses a second host and corrupt persisted completion is not silently replayed',async t=>{
  const first=await fixture(t,{executeRequest:async input=>completion(input)}),input=request('persisted-corruption');
  await assert.rejects(createMissionExecutorHost({env:{MISSION_EXECUTOR_TOKEN:token,MISSION_EXECUTOR_DATA:first.directory},logger:()=>{}}),error=>error.code==='host_already_running');
  await first.post(input);await until(()=>first.post(input),value=>value.value.status==='completed');await first.host.close();
  await fs.writeFile(path.join(first.directory,'jobs',executorJobKey(input.jobId),'result.json'),'{}');
  let calls=0;const reopened=await fixture(t,{directory:first.directory,executeRequest:async value=>{calls++;return completion(value);}});
  const result=await reopened.post(input);assert.equal(result.value.status,'failed');assert.equal(result.value.code,'result_corrupt');assert.equal(calls,0);
});
