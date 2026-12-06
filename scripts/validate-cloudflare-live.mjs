/** Real HTTPS acceptance. Requires an already-created isolated Worker, D1 and
 * Queue. No Cloudflare account credential is read. The ephemeral test token is
 * read only from the mode-0600 temporary file created by build-cloudflare-live.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBimProject,listBimObjects} from '../dist/core/bim-model.js';
import {normalizeBuildingProject,buildingProjectKey} from '../dist/core/building-project.js';
import {adoptBimAgentProposal} from '../dist/core/bim-agent.js';
import {buildingIFCRegistry} from '../dist/core/building-io.js';

const root=path.resolve(import.meta.dirname,'..'),directory=path.join(root,'artifacts/bim-cloudflare-live'),resources=JSON.parse(await fs.readFile(path.join(directory,'resources.json'),'utf8'));
const phase=process.argv[2]??'cde';if(!['cde','ai'].includes(phase))throw new Error('Use cde or ai phase');
if(!resources.workerName.startsWith('tensorarchitect-bim-acceptance-')||!resources.workerURL||resources.databaseId==='1494eb87-3acb-479a-a9c6-1e98c0a2f491')throw new Error('Isolated acceptance resource guard failed');
const tokenStat=await fs.stat(resources.tokenFile);if(tokenStat.mode&0o077)throw new Error('Temporary token file permissions must be private');
const token=(await fs.readFile(resources.tokenFile,'utf8')).trim();if(!/^[a-f0-9]{96}$/.test(token))throw new Error('Invalid private acceptance token');
const sha=value=>createHash('sha256').update(typeof value==='string'||value instanceof Uint8Array?value:JSON.stringify(value)).digest('hex');
const reportPath=path.join(root,'docs/bim-cloudflare-live-validation.json'),statePath=path.join(directory,'runtime-state.json');
let report;try{report=JSON.parse(await fs.readFile(reportPath,'utf8'));if(report.runId!==resources.runId)report=null;}catch{}
report??={format:'tensorarchitect-bim-cloudflare-live-validation',schemaVersion:1,runId:resources.runId,status:'running',startedAt:new Date().toISOString(),authentication:{mode:'ephemeral high-entropy isolated test token',fixedIdentity:'isolated-acceptance-fixed-owner',productionAccessLoginTested:false},resources:{accountId:resources.accountId,workerName:resources.workerName,workerURL:resources.workerURL,databaseId:resources.databaseId,databaseName:resources.databaseName,queueId:resources.queueId,queueName:resources.queueName,consumerId:resources.consumerId},migrations:resources.migrations,checks:[],httpEvidence:[],phases:{},cleanup:{status:'pending'},scope:{productionResourcesUsed:false,productionLoginTested:false,realCloudflareD1:true,realCloudflareQueueRequested:true,realWorkersAIRequested:true}};
if(report.phases[phase]?.status==='passed')throw new Error('Phase already passed; refusing to repeat live writes or model calls');
if(report.phases[phase]){report.previousPhaseAttempts??=[];report.previousPhaseAttempts.push({phase,...report.phases[phase]});}
report.deployments=resources.uploads.map(upload=>({executedAt:upload.executedAt,worker:upload.worker,bundleSHA256:upload.bundleSHA256,bundleBytes:upload.bundle.bytes,sourceHashes:upload.sourceHashes}));
report.sourceHashes={...resources.uploads.at(-1).sourceHashes,'scripts/validate-cloudflare-live.mjs':sha(await fs.readFile(new URL(import.meta.url)))};
const phaseStarted=new Date().toISOString();report.phases[phase]={status:'running',startedAt:phaseStarted,deployment:resources.uploads.at(-1).worker.deployment_id,bundleSHA256:resources.uploads.at(-1).bundleSHA256};
const persist=()=>fs.writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
async function request(route,{method='GET',data,authentication='valid',headers={},expected,timeoutMs=30000,record=true}={}){
  const h={origin:resources.workerURL,...headers};if(authentication==='valid')h.authorization='Bearer '+token;else if(authentication==='invalid')h.authorization='Bearer '+'0'.repeat(96);if(data!==undefined)h['content-type']='application/json';
  const started=Date.now(),response=await fetch(resources.workerURL+route,{method,headers:h,...(data===undefined?{}:{body:JSON.stringify(data)}),signal:AbortSignal.timeout(timeoutMs)}),raw=await response.text();let body;try{body=JSON.parse(raw);}catch{body={nonJsonResponse:raw.slice(0,1000)};}
  if(record)report.httpEvidence.push({phase,route,method,status:response.status,elapsedMs:Date.now()-started,cfRay:response.headers.get('cf-ray'),requestSHA256:data===undefined?null:sha(data),responseSHA256:sha(raw)});
  if(expected!==undefined)assert.equal(response.status,expected,route+': '+JSON.stringify(body).slice(0,1000));else assert.ok(response.ok,route+': '+response.status+' '+JSON.stringify(body).slice(0,1000));
  return {status:response.status,body};
}
function passed(name,details={}){report.checks.push({phase,name,status:'passed',...details});console.log(JSON.stringify({phase,check:name,status:'passed'}));}
function fixture(){
  const p=createBimProject({id:'LIVE-BIM-ISOLATED',name:'Cloudflare isolated BIM acceptance'});p.spaces=[];p.walls=[];p.openings=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);
  p.bim.materials=[{id:'LIVE-MATERIAL',name:'Acceptance concrete',color:'#b5b8b9',density:2400,unitCost:100,carbonFactor:.2}];
  const element=(id,category,geometry,locked)=>({id,name:id,category,levelId:'L01',materialId:'LIVE-MATERIAL',locked,geometry});
  p.bim.elements=[
    element('EQ-LIVE','equipment',{kind:'box',x:2,y:2,z:.5,width:1,depth:1,height:1,rotation:0},false),
    element('LOCKED-FOUNDATION','foundation',{kind:'box',x:8,y:8,z:0,width:1,depth:1,height:.5,rotation:0},true),
    element('LOCKED-COLUMN','column',{kind:'box',x:8.25,y:8.25,z:.25,width:.5,depth:.5,height:1,rotation:0},true)
  ];return normalizeBuildingProject(p);
}

try{
  if(phase==='cde'){
    await request('/__acceptance',{authentication:'missing',expected:401});await request('/api/cde/status',{authentication:'invalid',expected:401});await request('/api/bim/status',{authentication:'missing',expected:401});await request('/nonexistent',{authentication:'missing',expected:401});
    const marker=(await request('/__acceptance')).body;assert.equal(marker.runId,resources.runId);
    const status=(await request('/api/cde/status',{headers:{'oai-authenticated-user-id':'forged-identity'}})).body;assert.equal(status.userId,'isolated-acceptance-fixed-owner');assert.equal(status.storage,'d1-chunked');assert.equal(status.maxSnapshotBytes,4194304);assert.equal(status.available,true);assert.equal(status.queueConfigured,true);
    report.authentication.missingAndInvalidTokenDenied=true;report.authentication.forgedIdentityHeaderOverwritten=true;report.storage=status;passed('All tested paths deny missing/invalid token; forged identity cannot select a tenant');
    const workspace=(await request('/api/cde/workspaces',{method:'POST',data:{name:'Isolated real Cloudflare acceptance'},expected:201})).body.workspace,base='/api/cde/workspaces/'+workspace.id,original=fixture(),saved=(await request(base+'/models',{method:'POST',data:{project:original},expected:201})).body,route=base+'/models/'+saved.model.id;
    assert.equal(saved.model.sha256,sha(saved.project));assert.deepEqual((await request(route)).body.project,saved.project);await request('/api/cde/workspaces/nonexistent-space/models/'+saved.model.id,{expected:404});
    passed('Actual D1 immutable snapshot save/read matches complete SHA-256',{cloudRevision:saved.model.revision,bytes:saved.model.bytes,sha256:saved.model.sha256});
    const second=(await request(route,{method:'PUT',data:{project:{...saved.project,name:'Isolated revision two'},expectedRevision:1}})).body;assert.equal(second.model.revision,2);
    await request(route,{method:'PUT',data:{project:saved.project,expectedRevision:1},expected:409});
    const parallel=await Promise.all(['A','B'].map(name=>request(route,{method:'PUT',data:{project:{...saved.project,name:'Concurrent '+name},expectedRevision:2},record:false,expected:undefined}).then(value=>value).catch(error=>({error}))));
    // Re-read independently; one CAS commit must produce exactly revision three.
    const head=(await request(route)).body,versions=(await request(route+'/versions')).body.versions;assert.equal(head.model.revision,3);assert.equal(versions.length,3);
    const winners=parallel.filter(r=>r.status===200),conflicts=parallel.filter(r=>r.error&&/409/.test(r.error.message));assert.equal(winners.length,1);assert.equal(conflicts.length,1);
    const old=(await request(route+'/versions/1')).body;assert.deepEqual(old.project,saved.project);
    const restored=(await request(route,{method:'PUT',data:{project:old.project,expectedRevision:3}})).body;assert.equal(restored.model.revision,4);assert.deepEqual(restored.project,saved.project);assert.equal((await request(route+'/versions')).body.versions.length,4);
    passed('Real D1 CAS rejects stale and concurrent writes; original history restores as a new revision',{revisions:4,concurrentWinners:1,concurrentConflicts:1,restoredSourceRevision:1});
    const now=new Date().toISOString(),issue={id:'LIVE-ISSUE',title:'Acceptance coordination issue',status:'open',priority:'normal',discipline:'coordination',assignedTo:'',description:'Isolated real Cloudflare acceptance only',elementIds:['EQ-LIVE'],createdAt:now,modifiedAt:now,comments:[],viewpoint:null};
    const issueRoute=route+'/issues',firstIssue=(await request(issueRoute,{method:'POST',data:{issue,modelRevision:1},expected:201})).body.issue;assert.equal(firstIssue.modelRevision,1);
    const revisedIssue=(await request(issueRoute,{method:'POST',data:{issue:{...issue,title:'Acceptance issue revised',modifiedAt:new Date().toISOString()},modelRevision:1,expectedIssueRevision:1}})).body.issue;assert.equal(revisedIssue.revision,2);
    await request(issueRoute,{method:'POST',data:{issue:{...issue,title:'Stale issue edit'},modelRevision:1,expectedIssueRevision:1},expected:409});assert.equal((await request(issueRoute+'/LIVE-ISSUE/versions')).body.versions.length,2);
    passed('Version-pinned issue persists and rejects a lost-update CAS',{issueId:'LIVE-ISSUE',issueRevision:2,modelRevision:1,objectId:'EQ-LIVE',ifcGuid:buildingIFCRegistry(saved.project).find(r=>r.objectId==='EQ-LIVE').ifcGuid});
    const queued=(await request(base+'/jobs',{method:'POST',data:{kind:'bim-checks',modelId:saved.model.id,modelRevision:1},expected:202})).body;assert.equal(queued.executed,false);assert.equal(queued.job.dispatchState,'sent');
    let job=queued.job,last=job.status;console.log(JSON.stringify({phase,queueJobId:job.id,state:last}));const deadline=Date.now()+120000,observed=[{at:new Date().toISOString(),status:job.status}];
    while(!['completed','failed','cancelled'].includes(job.status)&&Date.now()<deadline){await new Promise(resolve=>setTimeout(resolve,2000));job=(await request(base+'/jobs/'+job.id,{record:false})).body.job;if(job.status!==last){last=job.status;observed.push({at:new Date().toISOString(),status:last});console.log(JSON.stringify({phase,queueJobId:job.id,state:last}));}}
    report.queue={jobId:job.id,initialState:queued.job.status,dispatchState:queued.job.dispatchState,observed,finalState:job.status,attempts:job.attempts};assert.equal(job.status,'completed','Actual queue did not complete: '+JSON.stringify(job));
    const result=(await request(base+'/jobs/'+job.id+'/result')).body;assert.equal(result.result.inputSHA256,saved.model.sha256);assert.equal(result.result.modelRevision,1);assert.equal(result.result.engineeringApproved,false);assert.ok(result.result.checks.summary.hardClashes>0);assert.equal(result.result.checks.summary.truncated,false);
    const audit=(await request(base+'/audit?limit=200')).body.events;for(const action of ['job.queued','job.started','job.completed'])assert.ok(audit.some(event=>event.action===action&&event.objectId===job.id),action);
    Object.assign(report.queue,{inputSHA256:result.result.inputSHA256,resultSHA256:sha(result.result),actualCheckSummary:result.result.checks.summary,auditActions:audit.filter(e=>e.objectId===job.id).map(e=>e.action)});passed('Actual Cloudflare push Queue consumes job and persists real checks pinned to source SHA',{jobId:job.id,attempts:job.attempts,summary:result.result.checks.summary});
    await fs.writeFile(statePath,JSON.stringify({workspaceId:workspace.id,modelId:saved.model.id,cloudRevision:4,project:restored.project,initialSHA256:saved.model.sha256,jobId:job.id},null,2)+'\n');
    await fs.writeFile(path.join(directory,'queue-result.json'),JSON.stringify(result,null,2)+'\n');report.cde={workspaceId:workspace.id,modelId:saved.model.id,revisions:4,initialSHA256:saved.model.sha256};
  }else{
    const state=JSON.parse(await fs.readFile(statePath,'utf8')),route='/api/cde/workspaces/'+state.workspaceId+'/models/'+state.modelId,current=(await request(route)).body,before=current.project,beforeText=JSON.stringify(before),target=before.bim.elements.find(e=>e.id==='EQ-LIVE'),modelStatus=(await request('/api/bim/status')).body;
    assert.equal(modelStatus.configured,true);assert.equal(modelStatus.provider,'cloudflare');assert.equal(modelStatus.model,resources.model);assert.equal(target.geometry.x,2);
    const brief='这是一次受控单构件调整。只修改现有设备 EQ-LIVE 的 geometry.x，从 2 改为 2.25 米。完整 geometry 必须是 {kind:\"box\",x:2.25,y:2,z:0.5,width:1,depth:1,height:1,rotation:0}。保持该设备名称、材料和其他属性以及项目其他所有对象完全不变。只使用一次 model 工具的 update elements 操作。不得新增、删除或隐藏对象，不得修改任何 locked 对象、规则、荷载、分析数据或检查阈值。';
    const responsePath=path.join(directory,'ai-response.json'),contextPath=path.join(directory,'ai-response-context.json');let response,cached=false;
    try{response=JSON.parse(await fs.readFile(responsePath,'utf8'));cached=true;}catch(error){if(error.code!=='ENOENT')throw error;}
    if(cached){
      const context=JSON.parse(await fs.readFile(contextPath,'utf8'));assert.equal(context.beforeSHA256,sha(before));assert.equal(context.bundleSHA256,resources.uploads.at(-1).bundleSHA256);assert.equal(context.responseSHA256,sha(response));
      console.log(JSON.stringify({phase,message:'Replaying the already captured provider response; no new model request'}));
    }else{
      assert.ok(report.httpEvidence.filter(e=>e.route==='/api/bim/agent'&&e.method==='POST').length<3,'At most three live orchestration calls are allowed');
      console.log(JSON.stringify({phase,model:resources.model,message:'Submitting real model orchestration; service allows at most three provider attempts'}));
      response=(await request('/api/bim/agent',{method:'POST',data:{project:before,brief},timeoutMs:150000})).body;
      // Capture immediately: subsequent assertion failures must never cause a
      // successful provider response to be discarded and called again.
      await fs.writeFile(responsePath,JSON.stringify(response,null,2)+'\n');
      await fs.writeFile(contextPath,JSON.stringify({beforeSHA256:sha(before),bundleSHA256:resources.uploads.at(-1).bundleSHA256,responseSHA256:sha(response),capturedAt:new Date().toISOString()},null,2)+'\n');
    }
    assert.equal(response.run.provider,'cloudflare');assert.equal(typeof response.run.model,'string');assert.ok(response.run.model.length>0);assert.ok(response.run.attempts>=1&&response.run.attempts<=3);assert.equal(response.run.executed,true);assert.equal(response.proposal.applicable,true);assert.equal(response.proposal.evidence.source,'deterministic-kernels');assert.equal(response.proposal.evidence.newHardClashes.length,0);
    for(const action of response.proposal.actions){assert.equal(action.tool,'model');assert.equal(action.arguments.op,'update');assert.equal(action.arguments.collection,'elements');assert.equal(action.arguments.id,'EQ-LIVE');assert.deepEqual(Object.keys(action.arguments.changes),['geometry']);}
    assert.equal(JSON.stringify(before),beforeText);const adopted=adoptBimAgentProposal(before,response.proposal),after=adopted.bim.elements.find(e=>e.id==='EQ-LIVE');assert.deepEqual(after.geometry,{...target.geometry,x:2.25});
    assert.deepEqual(adopted.site,before.site);assert.deepEqual(adopted.bim.settings,before.bim.settings);assert.deepEqual(adopted.bim.materials,before.bim.materials);for(const e of before.bim.elements.filter(e=>e.id!=='EQ-LIVE'))assert.deepEqual(adopted.bim.elements.find(v=>v.id===e.id),e);
    const beforeObject=listBimObjects(before).find(e=>e.id==='EQ-LIVE'),afterObject=listBimObjects(adopted).find(e=>e.id==='EQ-LIVE');assert.ok(Math.abs(afterObject.bounds.min[0]-beforeObject.bounds.min[0]-.25)<1e-9);assert.equal(afterObject.quantities.netVolume,beforeObject.quantities.netVolume);assert.equal(adopted.designRuns.at(-1).role,'bim-agent');
    const stored=(await request(route,{method:'PUT',data:{project:adopted,expectedRevision:current.model.revision}})).body;assert.equal(stored.model.revision,current.model.revision+1);const reloaded=(await request(route)).body;assert.deepEqual(reloaded.project,adopted);assert.equal(reloaded.model.sha256,sha(adopted));
    report.model={provider:response.run.provider,requestedModel:resources.model,reportedModel:response.run.model,providerAttempts:response.run.attempts,orchestrationRequests:report.httpEvidence.filter(e=>e.route==='/api/bim/agent'&&e.method==='POST').length,usage:response.run.usage,runId:response.run.id,startedAt:response.run.startedAt,completedAt:response.run.completedAt,toolActions:response.proposal.actions,proposalSource:response.proposal.evidence.source,applicable:response.proposal.applicable,newHardClashes:response.proposal.evidence.newHardClashes.length,beforeProjectKey:buildingProjectKey(before),afterProjectKey:buildingProjectKey(adopted),beforeNativeRevision:before.revision,afterNativeRevision:adopted.revision,beforeGeometry:target.geometry,afterGeometry:after.geometry,worldTranslation:[.25,0,0],volumeBefore:beforeObject.quantities.netVolume,volumeAfter:afterObject.quantities.netVolume,cloudRevision:stored.model.revision,cloudSHA256:stored.model.sha256,engineeringApproved:false};
    await fs.writeFile(path.join(directory,'ai-response.json'),JSON.stringify(response,null,2)+'\n');await fs.writeFile(path.join(directory,'ai-adopted-project.json'),JSON.stringify(adopted,null,2)+'\n');
    passed('Real Workers AI proposal executes production kernels, replays on adoption and persists actual changed geometry',{providerAttempts:response.run.attempts,objectId:'EQ-LIVE',xBefore:2,xAfter:2.25,cloudRevision:stored.model.revision});
  }
  report.phases[phase].status='passed';report.phases[phase].completedAt=new Date().toISOString();report.status=report.phases.cde?.status==='passed'&&report.phases.ai?.status==='passed'?'passed-pending-cleanup':'in-progress';await persist();console.log(JSON.stringify({phase,status:'passed',report:'docs/bim-cloudflare-live-validation.json'}));
}catch(error){report.phases[phase].status='failed';report.phases[phase].completedAt=new Date().toISOString();report.phases[phase].error={name:error.name,message:String(error.message).slice(0,1800)};report.status='failed';await persist();console.error(JSON.stringify({phase,status:'failed',error:report.phases[phase].error}));process.exitCode=1;}
