import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createSiteWorker} from '../server/site-worker.js';
import {createCloudflareWorker} from '../server/cloudflare-worker.js';
import {createCloudflareModelGateway} from '../server/cloudflare-model.js';
import {openCdeD1} from './helpers/cde-storage.mjs';

const origin='https://sketch.example';
const post=(body,headers={})=>new Request(origin+'/api/sketch/recognize',{
  method:'POST',headers:{origin,'content-type':'application/json',...headers},body,
});

test('image intake has a bounded image-sized gateway budget without forwarding visitor credentials',async()=>{
  const calls=[];
  const app=createSiteWorker(async()=>null);
  const env={DESIGN_GATEWAY:{async fetch(request){
    calls.push({url:request.url,headers:Object.fromEntries(request.headers),bytes:(await request.arrayBuffer()).byteLength});
    return Response.json({candidate:{walls:[]},run:{executed:false}});
  }}};
  const body=JSON.stringify({image:{base64:'x'.repeat(300*1024)}});
  assert.equal((await app.fetch(post(body,{cookie:'private-cookie',authorization:'Bearer private-token'}),env)).status,200);
  assert.equal(calls[0].bytes,Buffer.byteLength(body));
  assert.deepEqual(calls[0].headers,{'content-type':'application/json'});
  assert.equal(calls[0].url,'https://design-gateway.internal/api/sketch/recognize');
  assert.equal((await app.fetch(post('x'.repeat(2*1024*1024+1)),env)).status,413);
  assert.equal((await app.fetch(post('{}',{origin:'https://other.example'}),env)).status,403);
  assert.equal(calls.length,1);
});

test('a configured text model does not imply configured image recognition',async()=>{
  let calls=0;
  const runtime={AI:{run:async()=>{calls++;throw new Error('Status must not run inference');}},DESIGN_PROVIDER:'cloudflare',DESIGN_MODEL:'@cf/meta/llama-3.3-70b-instruct-fp8-fast'};
  const app=createSiteWorker(async()=>null);
  const response=await app.fetch(new Request(origin+'/api/sketch/status'),{DESIGN_GATEWAY:createCloudflareModelGateway(runtime)});
  assert.equal(response.status,200);
  const status=await response.json();
  assert.equal(status.configured,false);
  assert.equal(calls,0);
});

test('public image recognition consumes the existing visitor compute allowance',async t=>{
  const DB=openCdeD1();t.after(()=>DB.close());
  DB.sqlite.exec(fs.readFileSync(new URL('../server/public-visitor-migrations.sql',import.meta.url),'utf8'));
  let calls=0;
  const worker=createCloudflareWorker({staticAssets:{},remoteWorldAssets:{}});
  const env={DB,PUBLIC_ACCESS_ENABLED:'true',PUBLIC_SESSION_SECRET:'sketch-public-test-secret-'.repeat(3),PUBLIC_DAILY_VISITOR_LIMIT:'1',
    DESIGN_GATEWAY:{async fetch(request){if(request.method==='POST')calls++;return Response.json({configured:false});}}};
  const make=(method,cookie)=>new Request(origin+'/api/sketch/'+(method==='GET'?'status':'recognize'),{
    method,headers:{origin,'cf-connecting-ip':'203.0.113.80',...(cookie?{cookie}:{}),...(method==='POST'?{'content-type':'application/json'}:{})},...(method==='POST'?{body:'{}'}:{}),
  });
  const bootstrap=await worker.fetch(make('GET'),env);
  assert.equal(bootstrap.status,200);
  const cookie=bootstrap.headers.get('set-cookie').split(';')[0];
  assert.equal((await worker.fetch(make('POST',cookie),env)).status,200);
  const denied=await worker.fetch(make('POST',cookie),env);
  assert.equal(denied.status,429);
  assert.equal((await denied.json()).error.code,'PUBLIC_COMPUTE_LIMIT');
  assert.equal(calls,1);
  assert.equal((await worker.fetch(make('GET',cookie),env)).status,200);
});
