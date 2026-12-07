import test from 'node:test';
import assert from 'node:assert/strict';
import {createSiteWorker} from '../server/site-worker.js';
import {missionOwnerScope} from '../server/mission-site-proxy.js';
const env={MISSION_GATEWAY_URL:'https://missions.example.com',MISSION_GATEWAY_TOKEN:'mission-service-secret-'.repeat(3)};
const request=(path,options={})=>new Request('https://site.example.com'+path,options);
const headers={'content-type':'application/json',origin:'https://site.example.com','oai-authenticated-user-id':'owner-a'};
test('mission proxy isolates owners and replaces attacker service/scope headers',async()=>{
  const calls=[],worker=createSiteWorker(async()=>null,{fetchImpl:async(url,options)=>{calls.push({url,options});return Response.json({mission:{id:'mission-1'}});}});
  const response=await worker.fetch(request('/api/missions',{method:'POST',headers:{...headers,authorization:'Bearer browser-secret','x-mission-owner-scope':'owner-b'},body:'{}'}),env);
  assert.equal(response.status,200);assert.equal(calls.length,1);
  assert.equal(calls[0].options.headers.authorization,'Bearer '+env.MISSION_GATEWAY_TOKEN);
  assert.equal(calls[0].options.headers['x-mission-owner-scope'],await missionOwnerScope('owner-a'));
  assert.notEqual(await missionOwnerScope('owner-a'),await missionOwnerScope('owner-b'));
  assert.equal(calls[0].options.headers['oai-authenticated-user-id'],undefined);
  assert.equal((await worker.fetch(request('/api/missions',{method:'POST',headers:{origin:headers.origin,'content-type':'application/json'},body:'{}'}),env)).status,401);
  assert.equal((await worker.fetch(request('/api/missions/mission-1',{headers:{...headers,origin:'https://other.example'}}),env)).status,403);
  assert.equal(calls.length,1);
});
test('mission polling only forwards GET and binary artifacts have restrictive headers',async()=>{
  const calls=[],worker=createSiteWorker(async()=>null,{fetchImpl:async(url,options)=>{calls.push(options.method);return url.includes('/artifacts/')?new Response('<svg/>',{headers:{'content-type':'image/svg+xml','content-disposition':'attachment; filename="plan.svg"'}}):Response.json({mission:{state:'running'}});}});
  await worker.fetch(request('/api/missions/mission-1',{headers}),env);
  const artifact=await worker.fetch(request('/api/missions/mission-1/artifacts/plan',{headers}),env);
  assert.deepEqual(calls,['GET','GET']);assert.equal(artifact.headers.get('content-disposition'),'attachment; filename="plan.svg"');assert.match(artifact.headers.get('content-security-policy'),/sandbox/);
  assert.equal((await worker.fetch(request('/api/missions/mission-1/control',{headers}),env)).status,405);
  assert.equal((await worker.fetch(request('/api/missions/mission-1/artifacts/r1-c%3Aa-plan.svg',{headers}),env)).status,200);
  assert.equal((await worker.fetch(request('/api/missions/mission-1/artifacts/a%2Fb',{headers}),env)).status,404);
});
test('mission proxy refuses redirects, unbounded inputs and unsupported upstream MIME',async()=>{
  let calls=0,mode='redirect';const worker=createSiteWorker(async()=>null,{fetchImpl:async()=>{calls++;if(mode==='redirect')return new Response(null,{status:307,headers:{location:'https://other.example'}});return new Response('sensitive',{headers:{'content-type':'text/html'}});}});
  const result=await worker.fetch(request('/api/missions',{headers}),env);assert.equal(result.status,502);assert.equal(result.headers.get('location'),null);
  mode='html';assert.equal((await worker.fetch(request('/api/missions',{headers}),env)).status,502);
  assert.equal((await worker.fetch(request('/api/missions',{method:'POST',headers,body:'x'.repeat(2*1024*1024+1)}),env)).status,413);assert.equal(calls,2);
});
