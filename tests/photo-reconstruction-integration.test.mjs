import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createSiteWorker} from '../server/site-worker.js';
import {createCloudflareModelGateway} from '../server/cloudflare-model.js';
import gateway from '../server/gateway-worker.js';
import {enforcePublicVisitorBudget} from '../server/public-visitor-budget.js';
import {openCdeD1} from './helpers/cde-storage.mjs';
import {executeAgentTool,getAgentTool} from '../dist/core/agent-tool-catalog.js';

const origin='https://architect.test';
const request=(pathname,body,headers={})=>new Request(origin+pathname,{method:body===undefined?'GET':'POST',headers:{origin,'content-type':'application/json',...headers},...(body===undefined?{}:{body})});

test('photo status reaches the real configured service without inference',async()=>{
  let calls=0;
  const site=createSiteWorker(async()=>null),runtime={AI:{run:async()=>{calls++;}},SKETCH_VISION_MODEL:'@cf/qwen/qwen3.8-27b'};
  const response=await site.fetch(request('/api/photo-reconstruction/status'),{DESIGN_GATEWAY:createCloudflareModelGateway(runtime)});
  assert.equal(response.status,200);const body=await response.json();assert.equal(body.configured,true);assert.equal(calls,0);
});

test('photo routes preserve auth, methods, origin and the separate multi-image body bound',async()=>{
  let calls=0,size=0;
  const site=createSiteWorker(async()=>null),env={DESIGN_GATEWAY:{fetch:async r=>{calls++;size=(await r.text()).length;return Response.json({fixture:true});}}};
  assert.equal((await site.fetch(request('/api/photo-reconstruction/recognize','{}',{origin:'https://elsewhere.test'}),env)).status,403);
  assert.equal((await site.fetch(request('/api/photo-reconstruction/recognize'),env)).status,405);
  assert.equal((await site.fetch(request('/api/photo-reconstruction/recognize','x'.repeat(4*1024*1024+1)),env)).status,413);
  assert.equal(calls,0);
  const response=await site.fetch(request('/api/photo-reconstruction/recognize','x'.repeat(2*1024*1024)),env);
  assert.equal(response.status,200);assert.equal(size,2*1024*1024);assert.equal(calls,1);
});

test('remote model gateway does not expose photo recognition without the existing service secret',async()=>{
  const env={DESIGN_SERVICE_TOKEN:'photo-gateway-fixture-secret-'.repeat(2)};
  assert.equal((await gateway.fetch(request('/api/photo-reconstruction/status'),env)).status,401);
  const response=await gateway.fetch(request('/api/photo-reconstruction/status',undefined,{authorization:'Bearer '+env.DESIGN_SERVICE_TOKEN}),env);
  assert.equal(response.status,200);assert.equal((await response.json()).configured,false);
});

test('photo inference consumes existing public compute quota; local tools and status do not fabricate a provider call',async t=>{
  const db=openCdeD1(':memory:',{migrate:false});t.after(()=>db.close());
  db.sqlite.exec(fs.readFileSync(new URL('../server/public-visitor-migrations.sql',import.meta.url),'utf8'));
  const headers={'oai-authenticated-user-id':'public-visitor:'+'a'.repeat(64),'cf-connecting-ip':'203.0.113.20'};
  const env={DB:db,PUBLIC_SESSION_SECRET:'photo-budget-fixture-secret-'.repeat(2)},now=()=>new Date('2026-12-08T02:00:00Z');
  assert.equal(await enforcePublicVisitorBudget(request('/api/photo-reconstruction/status',undefined,headers),env,{now}),null);
  assert.equal(db.sqlite.prepare('SELECT count(*) n FROM public_visitor_budget_reservations').get().n,0);
  assert.equal(await enforcePublicVisitorBudget(request('/api/photo-reconstruction/recognize','{}',headers),env,{now}),null);
  assert.equal(db.sqlite.prepare('SELECT amount FROM public_visitor_budget_usage WHERE bucket=? AND period=?').get('compute:global','2026-12-08').amount,1);
});

test('agent tools preserve assumed dimensions and execute the same geometry/drawing exporters',async()=>{
  const p=await executeAgentTool('photo.stair.create',{});
  assert.ok(Object.values(p.parameters).every(x=>x.status==='assumed'));
  const model=await executeAgentTool('photo.stair.mesh',{project:p});assert.equal(model.units,'mm');assert.ok(model.objects.length>100);
  const review=await executeAgentTool('photo.stair.review',p);assert.equal(review.constructionReady,false);
  assert.ok((await executeAgentTool('photo.stair.export.svg',{project:p,view:'plan'})).includes('<svg'));
  assert.ok((await executeAgentTool('photo.stair.export.dae',p)).includes('COLLADA'));
  assert.ok((await executeAgentTool('photo.stair.export.obj',p)).includes('\nv '));
  assert.ok((await executeAgentTool('photo.stair.export.dxf',p)).includes('$INSUNITS'));
  assert.equal(getAgentTool('photo.recognize').availability,'external-adapter');
  assert.equal((await executeAgentTool('photo.stair.export.rhino',p)).executed,false);
});
