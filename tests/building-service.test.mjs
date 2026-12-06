import test from 'node:test';
import assert from 'node:assert/strict';
import { createBuildingProject, buildingProjectKey, applyBuildingAlternative, analyzeBuildingProject, saveBuildingVersion, BUILDING_PROJECT_VERSION } from '../dist/core/building-project.js';
import { handleBuildingRequest, executeBuildingProposal, createBuildingProposalSchema } from '../server/building-service.js';
import { createSiteWorker } from '../server/site-worker.js';
import gateway from '../server/gateway-worker.js';
import {createProjectForType} from '../dist/core/building-types.js';

// Provider fixtures test contracts. These responses are never recorded as real model execution.
const fixture = project => ({ summary: '针对空间任务书比较三种实际交通组织。', alternatives: Object.fromEntries(['horizontal','vertical','perimeter'].map((strategy,i)=>['A0'+(i+1),{
  name:['横向组织','纵向组织','沿边布房'][i],intent:'比较实际房间比例、走道面积与功能分配。',
  parameters:{strategy,corridorWidth:2.2+i*.2,programOrder:project.program.map(p=>p.id),roomWeights:Object.fromEntries(project.program.map((p,j)=>[p.id,.9+j*.1]))},
  appearance:{wall:'#e8e1d5',roof:'#5f706b',glazing:'#9fb8bc',accent:'#b56e4b'},tradeoffs:['布局不同会改变房间宽深比，需要结合功能深化。'],unverified:['楼梯预留、消防、结构和机电仍需专业深化。']
}])) });
const request=(path,body,extra={})=>new Request('https://model.example'+path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'content-type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
const response=(value,i=1)=>({id:'building-fixture-'+i,model:'@cf/meta/llama-3.3-70b-json',response:value,usage:{prompt_tokens:100,completion_tokens:200,total_tokens:300}});
const env=run=>({DESIGN_PROVIDER:'cloudflare',DESIGN_MODEL:'@cf/meta/llama-3.3-70b-instruct-fp8-fast',AI:{run}});
const input=()=>({project:createBuildingProject(),brief:'比较三套完整办公楼平面，满足空间数量，强调清楚的公共交通和温润的外观。'});

test('specialized typology inputs and pending professional tasks reach the model and survive execution',async()=>{
  const project=createProjectForType({typeId:'healthcare.rehabilitation'});let sent;
  const r=await handleBuildingRequest(request('/api/building/generate',{project,brief:'请根据康复建筑任务书比较空间组织，保留专业待核验要求。'}),env(async(model,body)=>{sent=body;return response(fixture(project));}));
  assert.equal(r.status,200);const output=await r.json(),context=JSON.parse(sent.messages[1].content);
  assert.equal(context.typeRequirements.profile.typeId,'healthcare.rehabilitation');assert.ok(context.typeRequirements.checks.some(c=>c.status==='pending'));assert.match(context.typeRequirements.brief,/康复/);
  for(const a of output.alternatives)assert.deepEqual(a.project.designProfile,project.designProfile);
});

test('building model connection reports configuration without inventing a successful model run',async()=>{
  const off=await(await handleBuildingRequest(request('/api/building/status'))).json();assert.equal(off.configured,false);
  let calls=0;const on=await(await handleBuildingRequest(request('/api/building/status'),env(()=>{calls++;}))).json();
  assert.equal(on.configured,true);assert.equal(on.capabilities.projectPlanning,true);assert.equal(calls,0);assert.equal(JSON.stringify(on).includes('secret'),false);
  assert.equal(on.kernelVersion,BUILDING_PROJECT_VERSION);assert.equal(on.capabilities.targetAreaExecution,true);assert.equal(on.capabilities.measuredDesignQuality,true);
  assert.equal((await handleBuildingRequest(request('/api/building/generate',input()))).status,503);
});

test('model-selected planning parameters execute into distinct full building geometry and measured quantities',async()=>{
  const payload=input(),before=structuredClone(payload.project);let sent;
  const out=await handleBuildingRequest(request('/api/building/generate',payload),env(async(model,body)=>{sent=body;return response(fixture(payload.project));}));
  assert.equal(out.status,200);const result=await out.json();assert.deepEqual(payload.project,before);assert.equal(result.alternatives.length,3);
  assert.equal(new Set(result.alternatives.map(a=>JSON.stringify(a.project.spaces))).size,3);
  for(const alternative of result.alternatives){
    assert.equal(alternative.source,'model-generated');assert.equal(alternative.baseKey,buildingProjectKey(before));
    assert.deepEqual(alternative.project.program,before.program);assert.deepEqual(alternative.project.constraints,before.constraints);
    assert.deepEqual(alternative.analysis,analyzeBuildingProject(alternative.project));
    assert.deepEqual(applyBuildingAlternative(before,alternative).spaces,alternative.project.spaces);
    assert.equal(alternative.analysis.summary.engineeringApproved,false);
    assert.equal(alternative.designQuality.status,'pass');assert.equal(alternative.designQuality.engineeringApproved,false);
    assert.ok(alternative.designQuality.maxAbsoluteRelativeDeviationPercent<=1);
  }
  assert.equal(result.kernelVersion,BUILDING_PROJECT_VERSION);assert.equal(result.run.kernelVersion,BUILDING_PROJECT_VERSION);
  assert.equal(result.run.repairs,0);assert.equal(result.run.role,'building-planner');assert.equal(result.run.usage.totalTokens,300);
  assert.match(result.run.inputHash,/^[0-9a-f]{64}$/);assert.match(result.run.outputHash,/^[0-9a-f]{64}$/);
  assert.equal(sent.max_tokens,4096);assert.equal(sent.response_format.type,'json_schema');
  const context=JSON.parse(sent.messages[1].content);assert.equal(context.project.versions,undefined);assert.equal(context.project.designRuns,undefined);
  const changed=structuredClone(before);changed.program[0].targetArea+=1;assert.throws(()=>applyBuildingAlternative(changed,result.alternatives[0]),/起点/);
});

test('building planning refuses locked geometry before any provider call',async()=>{
  const payload=input();payload.project.spaces[0].locked=true;let calls=0;
  const r=await handleBuildingRequest(request('/api/building/generate',payload),env(()=>{calls++;}));
  assert.equal(r.status,400);assert.match((await r.json()).error.message,/锁定/);assert.equal(calls,0);assert.equal(payload.project.spaces[0].locked,true);
});

test('provably impossible area demand is rejected before a model call without rewriting the brief',async()=>{
  const payload=input();payload.project.program[0].targetArea=2000;const before=structuredClone(payload);let calls=0;
  const r=await handleBuildingRequest(request('/api/building/generate',payload),env(()=>{calls++;}));
  assert.equal(r.status,400);assert.match((await r.json()).error.message,/几何上界/);assert.equal(calls,0);assert.deepEqual(payload,before);
});

test('one bounded model repair preserves real attempt count and rejects unsupported geometry edits',async()=>{
  const payload=input(),bad=fixture(payload.project);bad.alternatives.A02.parameters.corridorWidth=9;let calls=0;
  const r=await handleBuildingRequest(request('/api/building/generate',payload),env(async()=>response(++calls===1?bad:fixture(payload.project),calls)));
  assert.equal(r.status,200);const data=await r.json();assert.equal(calls,2);assert.equal(data.run.repairs,1);assert.equal(data.run.usage.totalTokens,600);
  const extra=fixture(payload.project);extra.alternatives.A01.project={constraints:{maxHeight:500}};
  assert.throws(()=>executeBuildingProposal(payload.project,extra),/未知字段/);
});

test('invalid model output fails after two attempts without falling back to a template or echoing raw completion',async()=>{
  const payload=input(),before=structuredClone(payload.project);let calls=0;
  const r=await handleBuildingRequest(request('/api/building/generate',payload),env(async()=>{calls++;return response('private-output-fragment');}));
  assert.equal(r.status,422);const body=await r.text();assert.equal(calls,2);assert.match(body,/building_validation/);assert.ok(!body.includes('private-output-fragment'));assert.deepEqual(payload.project,before);
});

test('schema and executor require complete bounded programme weights and different spatial strategies',()=>{
  const project=createBuildingProject(),schema=createBuildingProposalSchema(project);assert.deepEqual(schema.properties.alternatives.required,['A01','A02','A03']);
  for(const mutate of [p=>{p.alternatives.A01.parameters.programOrder.pop();},p=>{p.alternatives.A01.parameters.roomWeights[project.program[0].id]=NaN;},p=>{p.alternatives.A01.parameters.strategy='perimeter';},p=>{p.alternatives.A01.appearance.wall='url(https://invalid.example)';},p=>{delete p.alternatives.A01.parameters.roomWeights[project.program[0].id];}]){
    const p=fixture(project);mutate(p);assert.throws(()=>executeBuildingProposal(project,p));
  }
});

test('new building routes retain gateway authentication and same-origin proxy restrictions',async()=>{
  const secret='test-only-service-credential-'.repeat(3),e={...env(async()=>{throw new Error('not called');}),DESIGN_SERVICE_TOKEN:secret};
  assert.equal((await gateway.fetch(request('/api/building/status'),e)).status,401);
  assert.equal((await gateway.fetch(request('/api/building/status',undefined,{authorization:'Bearer '+secret}),e)).status,200);
  const calls=[],app=createSiteWorker(async()=>null,{fetchImpl:async(url,options)=>{calls.push({url,options});return Response.json({configured:true});}}),settings={DESIGN_GATEWAY_URL:'https://model.example',DESIGN_GATEWAY_TOKEN:secret};
  const incoming=(origin)=>new Request('https://site.example/api/building/generate',{method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer untrusted-browser-value'},body:'{}'});
  assert.equal((await app.fetch(incoming('https://unrelated.example'),settings)).status,403);assert.equal(calls.length,0);
  assert.equal((await app.fetch(incoming('https://site.example'),settings)).status,200);assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://model.example/api/building/generate');assert.equal(calls[0].options.headers.authorization,'Bearer '+secret);assert.equal(calls[0].options.redirect,'manual');
});

test('model candidates omit archived snapshots and adoption retains the editor history',()=>{
  let project=createBuildingProject();
  for(let i=0;i<12;i++) project=saveBuildingVersion(project,'历史版本 '+i);
  project.issues.push({id:'QA-I01',title:'待协调问题',discipline:'architecture',status:'open',note:'保留操作者记录',objectIds:[]});
  const before=structuredClone(project),result=executeBuildingProposal(project,fixture(project));
  assert.deepEqual(project,before);
  assert.ok(new TextEncoder().encode(JSON.stringify(result)).length<512*1024);
  for(const alternative of result.alternatives){
    assert.deepEqual(alternative.project.versions,[]);assert.deepEqual(alternative.project.issues,[]);assert.deepEqual(alternative.project.designRuns,[]);
    const adopted=applyBuildingAlternative(project,alternative);
    assert.deepEqual(adopted.versions,project.versions);assert.deepEqual(adopted.issues,project.issues);
    assert.equal(alternative.baseKey,buildingProjectKey(project));
  }
});

test('bounded building response budget carries 24-level candidates without expanding facade limits',async()=>{
  // This is a transport-budget fixture, with enough actual floor area for all
  // three strategies; the old fixture depended on shrinking requested rooms.
  const project=createBuildingProject({floorCount:12,width:30,depth:20});
  for(let i=12;i<24;i++) project.levels.push({...project.levels[0],id:'L'+(i+1),name:(i+1)+'层',elevation:i*3.6});
  project.program[0].count=96;project.program[1].count=24;project.program[2].count=24;
  const result=executeBuildingProposal(project,fixture(project)),body=JSON.stringify(result),bytes=new TextEncoder().encode(body).length;
  assert.ok(bytes>512*1024);assert.ok(bytes<2*1024*1024);
  const secret='test-only-service-credential-'.repeat(3),settings={DESIGN_GATEWAY_URL:'https://model.example',DESIGN_GATEWAY_TOKEN:secret};
  let returnedBody=body;
  const app=createSiteWorker(async()=>null,{fetchImpl:async()=>new Response(returnedBody,{headers:{'content-type':'application/json'}})});
  const incoming=path=>new Request('https://site.example'+path,{method:'POST',headers:{origin:'https://site.example','content-type':'application/json'},body:'{}'});
  assert.equal((await app.fetch(incoming('/api/building/generate'),settings)).status,200);
  assert.equal((await app.fetch(incoming('/api/design/generate'),settings)).status,502);
  returnedBody=' '.repeat(2*1024*1024+1);
  assert.equal((await app.fetch(incoming('/api/building/generate'),settings)).status,502);
});
