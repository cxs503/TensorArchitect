import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {openHost,read,save} from './host.mjs';
const [original,folder]=process.argv.slice(2).map(s=>path.resolve(s));
await fs.mkdir(folder,{recursive:true});await fs.copyFile(path.join(original,'tasks.sqlite'),path.join(folder,'tasks.sqlite'),1);
const h=await openHost(original,folder),{basis,asset,requirements,owner,store,proof}=h;
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');
const consumer=fileURLToPath(new URL('./consumer.mjs',import.meta.url));
async function worker(id,mode,tag,exitCode=0){
  const child=spawn(process.execPath,[consumer,original,folder,id,mode,tag],{stdio:['ignore','ignore','pipe']});
  let error='';child.stderr.on('data',bytes=>{error=(error+bytes).slice(-5000);});
  const status=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
  assert.equal(status,exitCode,tag+' '+error);return child.pid;
}
const count=async()=> (await store.getModule(owner,asset.id)).reuseCount;
const task=id=>store.get(owner,id);
const archive=async(label,t)=>{
  for(const format of ['report',...(t.scene?['json','svg','obj']:[])]){
    const response=await h.request('/tasks/'+t.id+'/artifacts/'+format+'?iteration=1&revision='+t.revision);
    assert.equal(response.status,200);const buf=Buffer.from(await response.arrayBuffer());
    await fs.writeFile(path.join(folder,label+(format==='report'?'-report.json':'.'+format)),buf);
  }
};
const text=await fs.readFile(path.join(original,'project-basis.json'),'utf8');
assert.deepEqual(JSON.parse(text),basis);
try {
  const initialCount=await count(),initialSize=(await store.list(owner)).length;
  const payload={title:'林肯公园，检查点恢复',brief:requirements.intent+' 本轮只执行方案 B，两条步道采用 2.40 米。',projectBasis:basis,idempotencyKey:'recovery-original-goal'};
  const lost=(await h.json('/tasks',payload)).task;
  const retry=(await h.json('/tasks',payload)).task;assert.equal(retry.id,lost.id);
  const changed=await h.request('/tasks',{...payload,brief:requirements.intent+' 本轮采用 1.50 米。'});assert.equal(changed.status,409);
  const uncertain=(await h.json('/tasks',{...payload,title:'林肯公园，未持久化模型回执',idempotencyKey:'recovery-uncommitted-response'})).task;
  // A provider response reaches the first process but no corresponding store
  // update runs. The other process dies just after the real response is saved.
  await worker(uncertain.id,'uncommitted-response','unknown-provider',73);
  const inFlight=await task(uncertain.id);assert.equal(inFlight.modelRuns[0].status,'running');
  const responseTime=Date.parse(inFlight.modelRuns[0].startedAt);
  const modelPid=await worker(lost.id,'model-checkpoint','model-checkpoint',73);
  const modelState=await task(lost.id);assert.equal(modelState.execution.modelResponse.kind,'select');
  assert.equal(modelState.modelRuns[0].status,'completed');assert.equal(modelState.budget.modelCalls,1);
  await save(path.join(folder,'committed-model-snapshot.json'),modelState);
  const submission={name:'Lincoln Park independent width check',description:'在原项目已验证的步道模块上独立复核选定宽度。',
    source:h.composed,inputSchema:{type:'object',properties:{evaluationWidthM:{type:'number',minimum:0.5,maximum:6}},required:['evaluationWidthM'],additionalProperties:false},
    input:{evaluationWidthM:2.4},testCases:[{name:'three metres',input:{evaluationWidthM:3}}],dependencyIds:[asset.id],requirements,
    projectBasis:basis,goalTaskId:lost.id,idempotencyKey:'recovery-dependent-module'};
  const missingDependency=await h.request('/modules',{...submission,dependencyIds:['mod_'+'0'.repeat(32)]});
  assert.equal(missingDependency.status,404);assert.equal((await store.list(owner)).length,initialSize+2);
  const adoption=(await h.json('/modules',submission)).task;
  const depPid=await worker(adoption.id,'finish','dependency-registration');
  const dependency=await task(adoption.id);assert.ok(dependency.module.id,JSON.stringify(dependency.error));
  assert.equal(dependency.module.dependencies[0].id,asset.id);assert.equal(dependency.module.dependencies[0].codeHash,asset.codeHash);
  assert.equal(dependency.module.createdBy.goalTaskId,lost.id);assert.equal(dependency.sceneHash,proof.submits[1].sceneHash);
  const comparison=(await h.json('/modules/'+dependency.module.id+'/run',{title:'冻结的依赖模块，方案 A',input:{evaluationWidthM:1.5},requirements,
    projectBasis:basis,idempotencyKey:'recovery-dependent-width-a'})).task;
  await worker(comparison.id,'finish','dependency-negative');
  const negative=await task(comparison.id);assert.equal(negative.analysis.counts.fail,1);
  assert.equal(negative.sceneHash,proof.submits[0].sceneHash);assert.equal(negative.status,'needs-review');
  const beforeResume=await task(lost.id);assert.equal(beforeResume.revision,modelState.revision);assert.equal(await count(),initialCount);
  const primary=worker(lost.id,'result-checkpoint','geometry-checkpoint',73);
  // Look for a real committed execution lease, then deliver the same queue
  // message to another process. The first process is still alive.
  const reservedPath=path.join(folder,'geometry-checkpoint/reserved.json'),deadline=Date.now()+60000;
  while(!await fs.stat(reservedPath).then(()=>true,()=>false)){
    if(Date.now()>deadline)throw Error('Original consumer did not reserve its operation');
    await new Promise(resolve=>setTimeout(resolve,75));
  }
  const reservation=await read(reservedPath);
  const competitorPid=await worker(lost.id,'one-step','concurrent-redelivery');
  const retained=await task(lost.id);assert.equal(retained.revision,reservation.revision);assert.equal(retained.execution.operation.id,reservation.operation);
  await fs.writeFile(path.join(folder,'geometry-checkpoint/release'),'continue');
  const resultPid=await primary;
  const geometry=await task(lost.id);assert.equal(geometry.execution.step,'deliver');assert.equal(geometry.sceneHash,proof.submits[1].sceneHash);
  assert.equal(await count(),initialCount+1);assert.equal(geometry.module.reuseCount,initialCount+1);
  assert.equal(geometry.modelRuns[0].id,modelState.modelRuns[0].id);assert.equal(geometry.modelRuns.length,1);
  await save(path.join(folder,'committed-geometry-snapshot.json'),geometry);
  const deliveryPid=await worker(lost.id,'finish','delivery');
  const final=await task(lost.id);assert.equal(final.execution.step,'done');assert.equal(final.sceneHash,geometry.sceneHash);
  assert.deepEqual(final.modelRuns,modelState.modelRuns);
  await worker(lost.id,'finish','terminal-retry');assert.equal((await task(lost.id)).revision,final.revision);assert.equal(await count(),initialCount+1);
  assert.equal((await store.getVersion(owner,lost.id,1)).sceneHash,final.sceneHash);
  await archive('recovered-B',final);await archive('independent-dependency',dependency);await archive('dependent-A',negative);
  const until=responseTime+90100;
  while(Date.now()<until)await new Promise(resolve=>setTimeout(resolve,Math.min(1000,until-Date.now())));
  await worker(uncertain.id,'finish','unknown-recovery');
  const unknown=await task(uncertain.id);assert.equal(unknown.error.code,'model_outcome_unknown');
  assert.equal(unknown.modelRuns[0].status,'interrupted');assert.equal(unknown.modelRuns[0].outcome,'unknown');
  assert.equal(unknown.modelRuns[0].usage??null,null);assert.equal(unknown.modelRuns.length,1);assert.equal(unknown.budget.modelCalls,1);
  await archive('unknown',unknown);
  const countLog=async(tag,name)=>fs.readFile(path.join(folder,tag,name),'utf8').then(data=>data.trim().split('\n').length,e=>{if(e.code==='ENOENT')return 0;throw e;});
  const calls={};
  for(const tag of ['unknown-provider','model-checkpoint','dependency-registration','dependency-negative','geometry-checkpoint','delivery','terminal-retry','unknown-recovery','concurrent-redelivery'])
    calls[tag]={model:await countLog(tag,'model-calls.jsonl'),module:await countLog(tag,'module-runs.jsonl')};
  assert.deepEqual(Object.values(calls).map(x=>x.model),[1,1,0,0,0,0,0,0,0]);
  assert.equal(calls['geometry-checkpoint'].module,1);assert.equal(calls.delivery.module,0);assert.equal(calls['concurrent-redelivery'].module,0);assert.equal(calls['terminal-retry'].module,0);
  const usage=(await read(path.join(folder,'model-checkpoint/inference-1.json'))).usage;
  assert.deepEqual(final.modelRuns[0].usage,usage);
  const independentReceipt=await read(path.join(folder,'unknown-provider/inference-1.json'));
  const history=(await h.json('/tasks')).tasks;assert.equal(history.length,initialSize+4);
  const receipt={projectBasis:basis,sourceTask:proof.originalGoal,originalRegistration:proof.registeredTask,taskId:lost.id,unknownTask:uncertain.id,
    dependencyRegistration:adoption.id,negativeTask:comparison.id,assetId:asset.id,moduleId:dependency.module.id,dependencySHA256:asset.codeHash,
    dependencyHash:dependency.execution.lastRun.dependencyHash,dependencyValidationInputs:dependency.module.validation.cases.length,
    missingDependencyHTTP:missingDependency.status,independentCompletedBeforeResume:dependency.updatedAt<=geometry.updatedAt,counts:{initial:initialCount,after:await count()},
    projectTasks:history.length,newTasks:4,processes:{modelPid,depPid,resultPid,deliveryPid,competitorPid},reservation,calls,modelUsage:usage,modelRequestId:final.modelRuns[0].requestId,
    unknown:{minimumLeaseMs:90000,observedMs:Date.parse(unknown.modelRuns[0].detectedAt)-responseTime,serviceUsage:null,providerUsage:independentReceipt.usage,
      providerRequestId:independentReceipt.id,serviceOutcome:unknown.modelRuns[0].outcome},providerInvoice:null,host:'local SQLite and workerd',
    results:{A:negative.sceneHash,B:final.sceneHash,orderedDependency:dependency.sceneHash},caseChecks:{A:negative.analysis.counts,B:final.analysis.counts},
    artifacts:Object.fromEntries(await Promise.all(['recovered-B.json','recovered-B.svg','recovered-B.obj','dependent-A.json','dependent-A.svg','dependent-A.obj'].map(async f=>[f,hash(await fs.readFile(path.join(folder,f)))])))};
  assert.equal(receipt.independentCompletedBeforeResume,true);await save(path.join(folder,'receipt.json'),receipt);
  console.log(JSON.stringify({newTasks:4,counts:receipt.counts,knownCalls:1,unknownCalls:1,unknownLeaseMs:receipt.unknown.observedMs,modelUsage:usage}));
} finally{h.db.close();}
