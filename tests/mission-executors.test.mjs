import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {executeMissionRender,executeMissionTensor,missionExecutorConfiguration} from '../server/mission-executors.js';
const env={MISSION_BLENDER_URL:'https://renderer.example.com',MISSION_BLENDER_TOKEN:'secret-'.repeat(10)};
const candidate={id:'c1',sourceHash:'a'.repeat(64),project:{revision:3}},request={id:'job1',sourceHash:candidate.sourceHash,sourceRevision:3},mission={id:'m1'};
function valid(){const data=fs.readFileSync(new URL('../dist/assets/courtyard-blender-hero.jpg',import.meta.url));return {status:'completed',...request,jobId:request.id,execution:{engine:'Blender',version:'4.3.2',startedAt:'2026-12-07T00:00:00Z',completedAt:'2026-12-07T00:00:01Z',sourceHash:candidate.sourceHash,sourceRevision:3},artifacts:[{filename:'render.jpg',mime:'image/jpeg',sha256:createHash('sha256').update(data).digest('hex'),base64:data.toString('base64')}]};}
test('unconfigured and missing analysis remain explicit without external execution',async()=>{
  assert.equal(missionExecutorConfiguration({}).render.configured,false);
  assert.equal((await executeMissionRender({env:{},candidate,request,mission})).status,'unconfigured');
  const tensor=await executeMissionTensor({env:{MISSION_TENSOR_URL:'https://tensor.example.com',MISSION_TENSOR_TOKEN:env.MISSION_BLENDER_TOKEN},candidate,request,mission,fetchImpl:()=>{throw new Error('must not call');}});
  assert.equal(tensor.status,'blocked');assert.equal(tensor.execution,null);
});
test('executor accepts matching evidence only and forwards server credentials to one origin',async()=>{
  const result=await executeMissionRender({env,candidate,request,mission,fetchImpl:async(url,options)=>{assert.equal(url,'https://renderer.example.com/v1/render');assert.equal(options.redirect,'manual');assert.equal(options.headers['idempotency-key'],'job1');return Response.json(valid());}});
  assert.equal(result.status,'completed');assert.ok(result.artifacts[0].bytes instanceof Uint8Array);assert.equal(result.engineeringApproved,false);
  for(const corrupt of [v=>v.sourceRevision++,v=>v.sourceHash='b'.repeat(64),v=>v.execution.engine='WebGL',v=>v.artifacts[0].sha256='0'.repeat(64),v=>v.artifacts=[]]){
    const value=valid();corrupt(value);const bad=await executeMissionRender({env,candidate,request,mission,fetchImpl:async()=>Response.json(value)});assert.equal(bad.status,'failed');assert.equal(bad.artifacts.length,0);
  }
  const truncated=valid(),data=Buffer.from([255,216,255,217]);truncated.artifacts[0].base64=data.toString('base64');truncated.artifacts[0].sha256=createHash('sha256').update(data).digest('hex');assert.equal((await executeMissionRender({env,candidate,request,mission,fetchImpl:async()=>Response.json(truncated)})).status,'failed');
});
test('pending and redirected provider responses never masquerade as a completed render',async()=>{
  const pending=await executeMissionRender({env,candidate,request,mission,fetchImpl:async()=>Response.json({status:'pending',jobId:request.id,sourceHash:request.sourceHash,sourceRevision:3},{status:202})});assert.equal(pending.status,'pending');assert.equal(pending.execution,null);
  const redirect=await executeMissionRender({env,candidate,request,mission,fetchImpl:async()=>new Response(null,{status:307,headers:{location:'https://elsewhere.example'}})});assert.equal(redirect.status,'failed');
});
