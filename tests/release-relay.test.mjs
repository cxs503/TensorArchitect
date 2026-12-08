import test from 'node:test';
import assert from 'node:assert/strict';
import {createReleaseRelay} from '../server/release-relay-worker.js';
const sha='a'.repeat(40),ref='refs/heads/release/cloudflare-publish',now=1807185600000;
const enc=new TextEncoder(),hex=async bytes=>Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'fixture',alg:'RS256',use:'sig'};
async function token(overrides={},header={alg:'RS256',typ:'JWT',kid:'fixture'}) {
 const s=Math.floor(now/1000),claims={iss:'https://token.actions.githubusercontent.com',aud:'tensorarchitect-cloudflare-release',
 repository:'cxs503/TensorArchitect',repository_id:'1485040497',repository_owner_id:'31194764',repository_visibility:'public',event_name:'push',ref,sha,
 run_id:'123',workflow_ref:'cxs503/TensorArchitect/.github/workflows/verify.yml@'+ref,workflow_sha:sha,
 sub:'repo:cxs503@31194764/TensorArchitect@1485040497:ref:'+ref,iat:s,nbf:s,exp:s+300,...overrides};
 const a=Buffer.from(JSON.stringify(header)).toString('base64url'),b=Buffer.from(JSON.stringify(claims)).toString('base64url');
 return a+'.'+b+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,enc.encode(a+'.'+b))).toString('base64url');
}
function fixture(){
 const data=new Map(),writes=[];
 const kv={async get(k,type){const x=data.get(k);return x===undefined?null:type==='json'?JSON.parse(x):x;},async put(k,v,o){assert.equal(o.expirationTtl,3600);data.set(k,typeof v==='string'?v:new TextDecoder().decode(v));writes.push(k);}};
 const env={RELEASE_KV:kv,ENABLED_UNTIL:String(now+3600000),EXPECTED_SOURCE_SHA:sha,EXPECTED_REF:ref,EXPECTED_RUN_ID:'123',EXPECTED_MANIFEST_SHA256:'e'.repeat(64)};
 let fetches=0;const worker=createReleaseRelay({now:()=>now,fetchImpl:async url=>{fetches++;assert.equal(url,'https://token.actions.githubusercontent.com/.well-known/jwks');return Response.json({keys:[jwk]});}});
 const call=async(name,{body,identity,method='POST',changes={}}={})=>worker.fetch(new Request('https://relay.example/ci/'+sha+'/'+name,{method,headers:{authorization:'Bearer '+(identity??await token())},...(body===undefined?{}:{body:typeof body==='string'?body:JSON.stringify(body)})}),{...env,...changes});
 return {data,writes,env,call,fetches:()=>fetches};
}
async function manifest(){
 const source='export default {};',digest=await hex(enc.encode(source)),record={bytes:enc.encode(source).length,sha256:digest};
 return {source,body:{deploymentManifest:{deploymentProfile:'public',release:{sourceRevision:sha,applicationVersion:'0.18.0',releaseId:'fixture-release'},
 worker:record,assets:[{route:'/index.html',path:'assets/index.html',bytes:5,sha256:'b'.repeat(64),hash:'c'.repeat(32)}]},
 assetManifestSHA256:'d'.repeat(64),assetManifest:{manifest:{'/index.html':{hash:'c'.repeat(32),size:5}}},missionManifest:{applicationVersion:'0.18.0',worker:record}}};
}
test('relay rejects other repositories, refs, revisions, runs and unsigned algorithms without writes',async()=>{
 for(const change of [{repository:'attacker/repo'},{repository_id:'9'},{ref:'refs/heads/other'},{sha:'b'.repeat(40)},{run_id:'124'},{workflow_sha:'b'.repeat(40)},{aud:'other'},{event_name:'pull_request'},{exp:Math.floor(now/1000)-1},{sub:'repo:attacker/repo:ref:'+ref}]){
  const f=fixture();assert.equal((await f.call('manifest',{body:{},identity:await token(change)})).status,401);assert.equal(f.writes.length,0);assert.equal(f.fetches(),0);
 }
 const f=fixture();assert.equal((await f.call('manifest',{body:{},identity:await token({},{alg:'none',typ:'JWT',kid:'fixture'})})).status,401);
});
test('relay validates signed identity, stages immutable manifest and rejects different replay',async()=>{
 const f=fixture(),m=await manifest();f.env.EXPECTED_MANIFEST_SHA256=await hex(enc.encode(JSON.stringify(m.body)));const first=await f.call('manifest',{body:m.body});assert.equal(first.status,201);
 assert.equal((await f.call('manifest',{body:m.body})).status,200);
 assert.equal((await f.call('manifest',{body:{...m.body,unexpected:true}})).status,400);
 assert.equal(f.data.get(sha+':123:manifest:sha'),await hex(enc.encode(JSON.stringify(m.body))));
});
test('compiled Workers require an existing manifest and exact independent hash',async()=>{
 const f=fixture(),m=await manifest();f.env.EXPECTED_MANIFEST_SHA256=await hex(enc.encode(JSON.stringify(m.body)));assert.equal((await f.call('cloudflare-worker.js',{body:m.source})).status,409);
 await f.call('manifest',{body:m.body});
 assert.equal((await f.call('cloudflare-worker.js',{body:m.source+'changed'})).status,400);
 assert.equal((await f.call('cloudflare-worker.js',{body:m.source})).status,201);
 assert.equal((await f.call('mission-worker.js',{body:m.source})).status,201);
});
test('asset session is readable only by the exact authorized job and is never public',async()=>{
 const f=fixture();assert.equal((await f.call('session',{method:'GET'})).status,202);
 f.data.set(sha+':123:session',JSON.stringify({result:{jwt:'ephemeral-fixture'}}));
 assert.equal((await (await f.call('session',{method:'GET'})).json()).result.jwt,'ephemeral-fixture');
 assert.equal((await f.call('session',{method:'GET',identity:'forged'})).status,401);
 assert.equal((await f.call('session',{method:'POST'})).status,405);
});
test('closed authorization window and oversized input do not store data',async()=>{
 const f=fixture();assert.equal((await f.call('manifest',{body:{},changes:{ENABLED_UNTIL:String(now-1)}})).status,503);
 assert.equal((await f.call('manifest',{body:'x'.repeat(1024*1024+1)})).status,413);assert.equal(f.writes.length,0);
});
test('private source extensions, routes and mismatched manifests are rejected',async()=>{
 for(const route of ['/upload/a.pdf','/drawing.dwg','/.env','/server/worker.js','/../x']){
  const f=fixture(),m=await manifest();f.env.EXPECTED_MANIFEST_SHA256=await hex(enc.encode(JSON.stringify(m.body)));m.body.deploymentManifest.assets[0].route=route;
  m.body.deploymentManifest.assets[0].path='assets'+route;m.body.assetManifest.manifest={[route]:{hash:'c'.repeat(32),size:5}};
  f.env.EXPECTED_MANIFEST_SHA256=await hex(enc.encode(JSON.stringify(m.body)));
  assert.equal((await f.call('manifest',{body:m.body})).status,400);assert.equal(f.writes.length,0);
 }
});
test('completion stays bound to staged source and release identity',async()=>{
 const f=fixture(),m=await manifest();f.env.EXPECTED_MANIFEST_SHA256=await hex(enc.encode(JSON.stringify(m.body)));await f.call('manifest',{body:m.body});
 const value={jwt:'fixture.'.repeat(8),sourceRevision:sha,releaseId:'fixture-release',assetManifestSHA256:'d'.repeat(64)};
 assert.equal((await f.call('completion',{body:{...value,sourceRevision:'b'.repeat(40)}})).status,400);
 assert.equal((await f.call('completion',{body:value})).status,201);
});

test('manifest digest rejects changed data even when KV returns stale missing hashes',async()=>{
 const f=fixture(),m=await manifest();f.env.EXPECTED_MANIFEST_SHA256=await hex(enc.encode(JSON.stringify(m.body)));
 const original=f.env.RELEASE_KV.get;
 f.env.RELEASE_KV.get=async(k,type)=>k.endsWith(':sha')?null:original(k,type);
 assert.equal((await f.call('manifest',{body:m.body})).status,201);
 assert.equal((await f.call('manifest',{body:{...m.body,changed:true}})).status,400);
 assert.equal(JSON.parse(f.data.get(sha+':123:manifest')).changed,undefined);
});
test('worker bytes cannot use a stale manifest even if their own hash matches it',async()=>{
 const f=fixture(),m=await manifest();f.env.EXPECTED_MANIFEST_SHA256=await hex(enc.encode(JSON.stringify(m.body)));
 await f.call('manifest',{body:m.body});
 f.data.set(sha+':123:manifest',JSON.stringify({...m.body,stale:true}));
 assert.equal((await f.call('cloudflare-worker.js',{body:m.source})).status,400);
});

test('exact immutable repository and owner subject is required; legacy names are not accepted',async()=>{
 const positive=fixture(),m=await manifest();
 positive.env.EXPECTED_MANIFEST_SHA256=await hex(enc.encode(JSON.stringify(m.body)));
 assert.equal((await positive.call('manifest',{body:m.body,identity:await token()})).status,201);
 assert.ok(positive.writes.length>0);assert.equal(positive.fetches(),1);
 const mismatches=[
  {sub:'repo:cxs503/TensorArchitect:ref:'+ref},
  {repository_owner_id:'31194765'},
  {repository_owner_id:undefined},
  {sub:'repo:cxs503@31194765/TensorArchitect@1485040497:ref:'+ref},
  {sub:'repo:cxs503@31194764/TensorArchitect@1485040498:ref:'+ref},
  {sub:'repo:cxs503@31194764/TensorArchitect@1485040497:ref:refs/heads/main'},
 ];
 for(const change of mismatches){
  const f=fixture();f.env.EXPECTED_MANIFEST_SHA256=positive.env.EXPECTED_MANIFEST_SHA256;
  assert.equal((await f.call('manifest',{body:m.body,identity:await token(change)})).status,401);
  assert.equal(f.writes.length,0);assert.equal(f.fetches(),0);
 }
});
