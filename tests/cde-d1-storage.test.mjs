import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createD1BlobStore,createCdeStorage,hasD1BlobSchema,D1_BLOB_LIMITS,D1_BLOB_CHUNK_BYTES} from '../server/cde-d1-storage.js';
import {createCdeService,runCdeJob} from '../server/cde-service.js';
import {createBimDemoProject} from '../dist/core/bim-model.js';
import {openCdeD1,openFileR2} from './helpers/cde-storage.mjs';

const digest=data=>createHash('sha256').update(data).digest('hex');
const payload=(size,seed=1)=>Uint8Array.from({length:size},(_,i)=>(i*13+seed)%251);
const key=(data,workspace='W1',model='M1')=>'cde/'+workspace+'/models/'+model+'/'+digest(data)+'.json';
const immutable=()=>({onlyIf:new Headers({'if-none-match':'*'}),httpMetadata:{contentType:'application/json'},customMetadata:{fixture:'D1 actual bytes'}});
function fixture(t,options={}){
  const db=openCdeD1(':memory:',options);t.after(()=>db.close());
  for(const wid of ['W1','W2'])db.sqlite.prepare('INSERT INTO cde_workspaces VALUES(?,?,?,?,?)').run(wid,wid,'alice','2026-12-06','2026-12-06');
  return db;
}

test('D1 private store writes actual 4 MiB bytes in 64 bounded chunks and reads them exactly',async t=>{
  const db=fixture(t),store=createD1BlobStore(db),data=payload(D1_BLOB_LIMITS.maxSnapshotBytes),address=key(data);
  assert.equal(await hasD1BlobSchema(db),true);await store.put(address,data,immutable());const object=await store.get(address);
  assert.equal(object.size,data.length);assert.equal(digest(new Uint8Array(await object.arrayBuffer())),digest(data));
  assert.equal(db.sqlite.prepare('SELECT count(*) n FROM cde_blob_chunks').get().n,64);assert.equal(db.sqlite.prepare('SELECT max(bytes) n FROM cde_blob_chunks').get().n,D1_BLOB_CHUNK_BYTES);
  assert.ok(db.sqlite.prepare('SELECT max(length(body)) n FROM cde_blob_chunks').get().n<2000000);
  assert.equal(db.sqlite.prepare("SELECT reserved_bytes FROM cde_blob_usage WHERE scope='global'").get().reserved_bytes,data.length);
  assert.equal(await store.put(address,data,immutable()),null);assert.equal(db.sqlite.prepare("SELECT object_count FROM cde_blob_usage WHERE scope='global'").get().object_count,1);
});

test('D1 interrupted groups remain unreadable and same-hash retry resumes without duplicate quota growth',async t=>{
  const db=fixture(t),store=createD1BlobStore(db),data=payload(12*D1_BLOB_CHUNK_BYTES+13),address=key(data),original=db.batch.bind(db);let groups=0;
  db.batch=async statements=>{if(statements[0].sql.startsWith('INSERT OR IGNORE INTO cde_blob_chunks')&&++groups===2)throw new Error('Interrupted upload');return original(statements);};
  await assert.rejects(store.put(address,data,immutable()),/Interrupted upload/);assert.equal(await store.get(address),null);
  assert.equal(db.sqlite.prepare('SELECT state FROM cde_blob_objects').get().state,'uploading');assert.equal(db.sqlite.prepare('SELECT count(*) n FROM cde_blob_chunks').get().n,8);
  const reserved=db.sqlite.prepare("SELECT reserved_bytes FROM cde_blob_usage WHERE scope='global'").get().reserved_bytes;assert.equal(reserved,data.length);
  db.batch=original;await store.put(address,data,immutable());assert.equal(digest(new Uint8Array(await(await store.get(address)).arrayBuffer())),digest(data));assert.equal(db.sqlite.prepare("SELECT reserved_bytes FROM cde_blob_usage WHERE scope='global'").get().reserved_bytes,reserved);
  assert.equal(db.sqlite.prepare("SELECT object_count FROM cde_blob_daily_usage WHERE scope='global'").get().object_count,1);
});

test('D1 concurrent identical uploads are idempotent and different-hash capacity reservations are atomic',async t=>{
  const db=fixture(t),a=createD1BlobStore(db),b=createD1BlobStore(db),data=payload(10*D1_BLOB_CHUNK_BYTES+3),address=key(data);
  await Promise.all([a.put(address,data,immutable()),b.put(address,data,immutable())]);assert.equal(db.sqlite.prepare('SELECT count(*) n FROM cde_blob_objects').get().n,1);assert.equal(db.sqlite.prepare('SELECT count(*) n FROM cde_blob_chunks').get().n,11);assert.equal(db.sqlite.prepare("SELECT reserved_bytes FROM cde_blob_usage WHERE scope='global'").get().reserved_bytes,data.length);
  const limited=createD1BlobStore(db,{limits:{workspaceBytes:150000}}),one=payload(80000,2),two=payload(80000,3),results=await Promise.allSettled([limited.put(key(one,'W2'),one,immutable()),limited.put(key(two,'W2'),two,immutable())]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.code,'D1_STORAGE_QUOTA_EXCEEDED');assert.equal(db.sqlite.prepare("SELECT reserved_bytes,object_count FROM cde_blob_usage WHERE scope='workspace:W2'").get().reserved_bytes,80000);
});

test('D1 total, workspace, daily-byte and daily-object quotas reject growth without publishing partial data',async t=>{
  for(const [limit,value]of [['globalBytes',100],['workspaceBytes',100],['globalObjects',1],['workspaceObjects',1],['dailyGlobalBytes',100],['dailyWorkspaceBytes',100],['dailyGlobalObjects',1],['dailyWorkspaceObjects',1]]){
    const db=fixture(t),store=createD1BlobStore(db,{limits:{[limit]:value}}),one=payload(80,11),two=payload(80,12);await store.put(key(one),one,immutable());await assert.rejects(store.put(key(two),two,immutable()),e=>e.status===507&&e.code==='D1_STORAGE_QUOTA_EXCEEDED');assert.equal(await store.get(key(two)),null);assert.equal(db.sqlite.prepare('SELECT count(*) n FROM cde_blob_objects').get().n,1);
  }
  const db=fixture(t);let date='2026-12-06T12:00:00Z';const store=createD1BlobStore(db,{limits:{dailyWorkspaceBytes:100},now:()=>date}),a=payload(80,15),b=payload(80,16);await store.put(key(a),a,immutable());await assert.rejects(store.put(key(b),b,immutable()),e=>e.status===507);date='2026-12-07T00:00:00Z';await store.put(key(b),b,immutable());assert.equal(db.sqlite.prepare("SELECT reserved_bytes FROM cde_blob_usage WHERE scope='global'").get().reserved_bytes,160);
});

test('D1 validates size/address/hash, protects completed data and detects actual persisted-byte corruption',async t=>{
  const db=fixture(t),store=createD1BlobStore(db),data=payload(100),address=key(data);
  await assert.rejects(store.put(address,payload(100,2),immutable()),e=>e.code==='OBJECT_DIGEST_MISMATCH');await assert.rejects(store.put(address,data,{}),e=>e.code==='IMMUTABLE_PUT_REQUIRED');
  const tooLarge=new Uint8Array(D1_BLOB_LIMITS.maxSnapshotBytes+1);await assert.rejects(store.put(key(tooLarge),tooLarge,immutable()),e=>e.status===413);
  await assert.rejects(store.put('cde/../private/data.json',data,immutable()),e=>e.code==='OBJECT_KEY_INVALID');assert.equal(db.sqlite.prepare('SELECT count(*) n FROM cde_blob_objects').get().n,0);
  await store.put(address,data,immutable());assert.throws(()=>db.sqlite.exec("UPDATE cde_blob_objects SET state='uploading',committed_at=NULL"),/immutable/);assert.throws(()=>db.sqlite.exec('DELETE FROM cde_blob_objects'),/immutable/);assert.throws(()=>db.sqlite.exec("UPDATE cde_blob_chunks SET body='AAAA'"),/immutable/);assert.throws(()=>db.sqlite.exec('DELETE FROM cde_blob_chunks'),/immutable/);
  db.sqlite.exec('DROP TRIGGER cde_blob_chunk_no_update');const changed=data.slice();changed[0]^=1;db.sqlite.prepare('UPDATE cde_blob_chunks SET body=?').run(Buffer.from(changed).toString('base64'));await assert.rejects(store.get(address),e=>e.code==='OBJECT_INTEGRITY');
});

test('D1 reservation transaction rollback leaves no phantom counters or readable manifest',async t=>{
  const db=fixture(t),store=createD1BlobStore(db),data=payload(100);db.failBatchAt=6;await assert.rejects(store.put(key(data),data,immutable()),/Injected SQL failure/);assert.equal(db.sqlite.prepare('SELECT count(*) n FROM cde_blob_objects').get().n,0);assert.equal(db.sqlite.prepare('SELECT count(*) n FROM cde_blob_usage').get().n,0);assert.equal(await store.get(key(data)),null);
});

test('R2 expansion preserves historical D1 reads, prefers R2 new writes and does not hide R2 errors',async t=>{
  const db=fixture(t),old=payload(200),newer=payload(210),d1=createD1BlobStore(db);await d1.put(key(old),old,immutable());const r2=await openFileR2();t.after(()=>r2.destroy());const combined=createCdeStorage({DB:db,BIM_BUCKET:r2});
  assert.equal(combined.backend,'r2');assert.equal(combined.maxSnapshotBytes,16*1024*1024);assert.equal(digest(new Uint8Array(await(await combined.get(key(old))).arrayBuffer())),digest(old));await combined.put(key(newer),newer,immutable());assert.equal((await r2.files()).length,1);assert.equal(db.sqlite.prepare('SELECT count(*) n FROM cde_blob_objects').get().n,1);
  const broken=createCdeStorage({DB:db,BIM_BUCKET:{async get(){throw new Error('R2 offline');},async put(){throw new Error('R2 offline');}}});await assert.rejects(broken.get(key(old)),/R2 offline/);
  const legacy=fixture(t,{blobMigrate:false});assert.equal(await hasD1BlobSchema(legacy),false);assert.equal(await createCdeStorage({DB:legacy,BIM_BUCKET:r2}).get(key(payload(333))),null);
});

async function serviceFixture(t,{file=false,blobMigrate=true}={}){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'ta-cde-d1-')),filename=file?path.join(directory,'cde.sqlite'):':memory:';let db=openCdeD1(filename,{blobMigrate}),serial=0;
  const options={uuid:()=>String(++serial),now:()=>new Date().toISOString(),log:()=>{}},service=createCdeService(options),env={DB:db};
  t.after(async()=>{db.close();await fs.rm(directory,{recursive:true,force:true});});
  const call=async(route,{method='GET',data,user='alice'}={})=>{const headers={origin:'https://cde.test','oai-authenticated-user-id':user,...(data!==undefined?{'content-type':'application/json'}:{})},response=await service.fetch(new Request('https://cde.test/api/cde'+route,{method,headers,...(data===undefined?{}:{body:JSON.stringify(data)})}),env);return {status:response.status,data:await response.json()};};
  const workspace=async()=>{const r=await call('/workspaces',{method:'POST',data:{name:'D1 小模型验收'}});assert.equal(r.status,201);return r.data.workspace;};
  const model=async wid=>{const p=createBimDemoProject({id:'D1-ACCEPTANCE'}),r=await call('/workspaces/'+wid+'/models',{method:'POST',data:{project:p}});assert.equal(r.status,201,JSON.stringify(r.data));return r.data;};
  return {get db(){return db;},env,options,call,workspace,model,async reopen(){db.close();db=openCdeD1(filename,{migrate:false});env.DB=db;}};
}

test('D1-only actual service supports team RBAC, CAS history, real queued checks and SQLite reopen',async t=>{
  const f=await serviceFixture(t,{file:true}),status=await f.call('/status');assert.equal(status.data.available,true);assert.equal(status.data.storage,'d1-chunked');assert.equal(status.data.maxSnapshotBytes,4194304);assert.equal(status.data.queueConfigured,false);
  const w=await f.workspace(),saved=await f.model(w.id),base='/workspaces/'+w.id,route=base+'/models/'+saved.model.id;
  assert.equal((await f.call(route,{user:'outsider'})).status,404);await f.call(base+'/members',{method:'PUT',data:{userId:'viewer',role:'viewer'}});assert.equal((await f.call(route,{user:'viewer',method:'PUT',data:{project:saved.project,expectedRevision:1}})).status,403);
  const updates=['A','B'].map(name=>({...saved.project,name})),results=await Promise.all(updates.map(project=>f.call(route,{method:'PUT',data:{project,expectedRevision:1}})));assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal((await f.call(route+'/versions')).data.versions.length,2);assert.equal((await f.call(route+'/versions/1')).data.project.name,saved.project.name);
  const queued=(await f.call(base+'/jobs',{method:'POST',data:{kind:'bim-checks',modelId:saved.model.id,modelRevision:1}})).data;assert.equal(queued.job.status,'queued');assert.equal(queued.executed,false);assert.equal((await f.call(base+'/jobs/'+queued.job.id+'/result')).status,409);
  assert.equal((await runCdeJob({workspaceId:w.id,jobId:queued.job.id},f.env,f.options)).status,'completed');const result=(await f.call(base+'/jobs/'+queued.job.id+'/result')).data.result;assert.equal(result.inputSHA256,saved.model.sha256);assert.ok(result.checks.summary.hardClashes>0);
  const before=(await f.call(route)).data;await f.reopen();assert.deepEqual((await f.call(route)).data,before);assert.deepEqual((await f.call(base+'/jobs/'+queued.job.id+'/result')).data.result,result);assert.deepEqual(f.db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('D1 partial manifest publication cannot advance head and resumed save still checks role inside CAS',async t=>{
  const f=await serviceFixture(t),w=await f.workspace(),saved=await f.model(w.id),base='/workspaces/'+w.id,route=base+'/models/'+saved.model.id,original=f.db.batch.bind(f.db),next={...saved.project,name:'Interrupted'};
  f.db.batch=async statements=>{if(statements[0].sql.startsWith('UPDATE cde_blob_objects SET state'))throw new Error('Manifest commit failed');return original(statements);};
  assert.equal((await f.call(route,{method:'PUT',data:{project:next,expectedRevision:1}})).status,503);assert.equal((await f.call(route)).data.model.revision,1);assert.equal(f.db.sqlite.prepare("SELECT count(*) n FROM cde_blob_objects WHERE state='uploading'").get().n,1);
  f.db.batch=original;assert.equal((await f.call(route,{method:'PUT',data:{project:next,expectedRevision:1}})).status,200);assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM cde_blob_objects').get().n,2);
  await f.call(base+'/members',{method:'PUT',data:{userId:'editor',role:'editor'}});
  f.db.batch=async statements=>{if(statements[0].sql.startsWith('INSERT OR IGNORE INTO cde_blob_chunks'))f.db.sqlite.prepare("UPDATE cde_members SET role='viewer',revision=revision+1 WHERE workspace_id=? AND user_id='editor'").run(w.id);return original(statements);};
  assert.equal((await f.call(route,{method:'PUT',user:'editor',data:{project:{...next,name:'Revoked'},expectedRevision:2}})).status,409);assert.equal((await f.call(route)).data.model.revision,2);
});

test('D1 availability reports missing migration and oversized requests/results fail explicitly',async t=>{
  const legacy=await serviceFixture(t,{blobMigrate:false}),unavailable=await legacy.call('/status');assert.equal(unavailable.data.available,false);assert.deepEqual(unavailable.data.missing,['migration:0002_bim_d1_blobs']);
  const f=await serviceFixture(t),w=await f.workspace(),saved=await f.model(w.id),base='/workspaces/'+w.id;
  assert.equal((await f.call(base+'/models',{method:'POST',data:{project:{oversized:'x'.repeat(5*1024*1024)}}})).status,413);
  const job=(await f.call(base+'/jobs',{method:'POST',data:{kind:'bim-checks',modelId:saved.model.id,modelRevision:1}})).data.job;
  const run=await runCdeJob({workspaceId:w.id,jobId:job.id},f.env,{...f.options,compute:async()=>({large:'x'.repeat(4*1024*1024)})});assert.equal(run.status,'failed');assert.equal(run.errorCode,'RESULT_TOO_LARGE');const state=(await f.call(base+'/jobs/'+job.id)).data.job;assert.equal(state.errorCode,'RESULT_TOO_LARGE');assert.equal(state.resultAvailable,false);assert.equal((await f.call(base+'/jobs/'+job.id+'/result')).status,409);
});
