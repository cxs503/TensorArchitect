/** Real team-page requests over loopback, independent browser libraries, file-backed SQLite and object bytes. */
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import {once} from 'node:events';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCdeService,runCdeJob,CDE_LEASE_MS} from '../../../../server/cde-service.js';
import {listBimObjects} from '../../../../dist/core/bim-model.js';
import {openCdeD1,openFileR2} from '../../../../tests/helpers/cde-storage.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const [root,source,out]=process.argv.slice(2).map(p=>path.resolve(p));
await fs.mkdir(out,{recursive:true});
const filename=path.join(out,'team.sqlite');let db=openCdeD1(filename);
const bucket=await openFileR2(path.join(out,'objects')),sent=[],events=[],errors=[],servers=[];
const env=()=>({DB:db,BIM_BUCKET:bucket,BIM_JOBS:{async send(message){sent.push(message);}}});
const service=createCdeService({log:()=>{}});let withholdAcknowledgements=true,droppedConnection=false;
async function portal(user){
  const server=http.createServer(async(req,res)=>{
    try{
      const origin='http://127.0.0.1:'+server.address().port,url=new URL(req.url,origin);
      if(url.pathname.startsWith('/api/cde/')){
        // The local outer gateway has a fixed test identity for each listener.
        const buffers=[];for await(const chunk of req)buffers.push(chunk);
        const headers={'oai-authenticated-user-id':user,origin};
        if(req.headers['content-type'])headers['content-type']=req.headers['content-type'];
        const bytes=Buffer.concat(buffers);
        const response=await service.fetch(new Request(url,{method:req.method,headers,...(bytes.length?{body:bytes}:{})}),env());
        const data=Buffer.from(await response.arrayBuffer());const parsed=JSON.parse(data);
        events.push({user,method:req.method,route:url.pathname,status:response.status,jobId:parsed.job?.id,modelRevision:parsed.model?.revision,code:parsed.error?.code});
        if(withholdAcknowledgements&&user==='engineering-client-a'&&req.method==='POST'&&url.pathname.endsWith('/jobs')&&[200,202].includes(response.status)){
          if(!droppedConnection){droppedConnection=true;res.destroy();return;}
          res.writeHead(503,{'content-type':'application/json'}).end(JSON.stringify({error:{message:'本机验收网关尚未恢复回执。'}}));return;
        }
        res.writeHead(response.status,Object.fromEntries(response.headers)).end(data);return;
      }
      const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(root+path.sep))throw Error('Invalid asset');
      const data=await fs.readFile(file);res.writeHead(200,{'content-type':({'.js':'text/javascript','.css':'text/css','.html':'text/html','.wasm':'application/wasm','.json':'application/json'})[path.extname(file)]||'application/octet-stream'}).end(data);
    }catch{if(!res.headersSent&&!res.destroyed)res.writeHead(404).end();}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');servers.push(server);
  return 'http://127.0.0.1:'+server.address().port;
}
async function request(origin,route,method='GET',body){
  const response=await fetch(origin+'/api/cde'+route,{method,...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await response.json();return {status:response.status,data};
}
let browser;
async function pageFor(origin){
  const c=await browser.newContext({acceptDownloads:true,serviceWorkers:'block',viewport:{width:1536,height:1060}});
  await c.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const p=await c.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());await p.goto(origin+'/bim.html');return p;
}
const team=p=>p.locator('[data-page="cloud"]').click();
async function bind(p,wid,mid){
  await team(p);await p.locator('#cde-refresh').press('Enter');
  await p.locator('[data-cde-space="'+wid+'"]').click();const previous=p.url();await p.locator('[data-cde-model="'+mid+'"]').click();
  await p.waitForURL(url=>url.href!==previous&&url.searchParams.has('project'),{timeout:15000});await team(p);
  await p.waitForFunction(mid=>document.querySelector('#cde-current')?.textContent.includes(mid),mid,{timeout:6500}).catch(async e=>{throw Error('Binding '+mid+' / '+await p.locator('#cde-current').textContent()+' / '+await p.locator('#error-banner').textContent()+' / '+await p.locator('#toast').textContent()+' / '+e.message);});await team(p);
}
function worker(folder,wid,jid,mode){
  return fork(fileURLToPath(new URL('./consumer.mjs',import.meta.url)),[folder,wid,jid,mode],{stdio:['ignore','ignore','inherit','ipc']});
}
async function waitForEvents(predicate,timeout=20000){
  const end=Date.now()+timeout;while(!predicate()){if(Date.now()>end)throw Error('Timed out waiting for expected team event');await new Promise(resolve=>setTimeout(resolve,25));}
}
let held;
try{
  const oa=await portal('engineering-client-a'),ob=await portal('engineering-client-b');
  const model=JSON.parse(await fs.readFile(path.join(source,'baseline','model.json'))),sourceProof=JSON.parse(await fs.readFile(path.join(source,'model-receipt.json')));
  const allow=await request(oa,'/workspaces','POST',{name:'CTR B4 · 协同恢复验收'});assert.equal(allow.status,201);
  const wid=allow.data.workspace.id,base='/workspaces/'+wid;
  assert.equal((await request(oa,base+'/members','PUT',{userId:'engineering-client-b',role:'editor'})).status,200);
  const initial=await request(oa,base+'/models','POST',{name:model.name,project:model});assert.equal(initial.status,201);
  const mid=initial.data.model.id,mroute=base+'/models/'+mid,jroute=base+'/jobs';
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  const a=await pageFor(oa),b=await pageFor(ob);await Promise.all([bind(a,wid,mid),bind(b,wid,mid)]);
  await a.locator('#cde-job').press('Enter');await waitForEvents(()=>events.some(e=>e.user==='engineering-client-a'&&e.status===202&&e.jobId));
  const oldJob=events.find(e=>e.user==='engineering-client-a'&&e.jobId&&e.status===202).jobId;
  // A complete browser page reload discards in-memory request state.
  await a.context().setOffline(true);
  assert.equal(await a.evaluate(async()=>{try{await fetch('/api/cde/status',{cache:'no-store'});return false;}catch{return true;}}),true);
  await a.context().setOffline(false);await a.reload();await team(a);await a.waitForFunction(mid=>document.querySelector('#cde-current')?.textContent.includes(mid),mid);
  assert.ok(await a.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('tensorarchitect:cde:job:'))));
  withholdAcknowledgements=false;
  const replayPromise=a.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/jobs'));
  await a.locator('#cde-job').press('Enter');const replay=await replayPromise;
  assert.equal(replay.status(),200);assert.equal((await replay.json()).job.id,oldJob);assert.equal(sent.length,1);
  // Keep this worker alive only until its durable lease and source-read checkpoint become visible.
  held=worker(out,wid,oldJob,'hold');const [notice]=await once(held,'message');assert.ok(notice.claimed);
  const claimedAt=Date.now(),exited=once(held,'exit');held.kill('SIGTERM');await exited;held=null;
  const lease=db.sqlite.prepare('SELECT lease_until FROM cde_jobs WHERE id=?').get(oldJob).lease_until;
  assert.equal((await runCdeJob({workspaceId:wid,jobId:oldJob},env())).status,'lease-held');
  // Use the BIM inspector to apply the original two holes from the real RFI.
  await b.locator('[data-page="model"]').click();
  await b.locator('[data-select-object="B4-RFI1-DETAIL"]').click();const field=b.locator('#object-form [name="transverseBores"]');
  await field.fill(sourceProof.bores.map(x=>[x.id,x.station,x.offsetZ,x.diameter].join(', ')).join('\n'));
  await b.locator('#object-form button[type="submit"]').press('Enter');await team(b);
  const saved=b.waitForResponse(r=>r.url().endsWith(mroute)&&r.request().method()==='PUT');
  await b.locator('#cde-model-save button[type="submit"]').press('Enter');assert.equal((await saved).status(),200);
  const head=(await request(ob,mroute)).data;assert.equal(head.model.revision,2);const [beam]=listBimObjects(head.project);
  assert.equal(beam.id,'B4-RFI1-DETAIL');assert.equal(beam.geometry.transverseBores.length,2);assert.ok(Math.abs(beam.quantities.netVolume-sourceProof.rows[1].netM3)<1e-10);
  await team(a);const conflict=a.waitForResponse(r=>r.url().endsWith(mroute)&&r.request().method()==='PUT');
  await a.locator('#cde-model-save button[type="submit"]').press('Enter');assert.equal((await conflict).status(),409);
  assert.equal((await request(oa,mroute)).data.model.sha256,head.model.sha256);
  const fresh=b.waitForResponse(r=>r.url().endsWith('/jobs')&&r.request().method()==='POST');
  await b.locator('#cde-job').press('Enter');const newJob=(await (await fresh).json()).job.id;
  const newer=await runCdeJob({workspaceId:wid,jobId:newJob},env());assert.equal(newer.status,'completed');
  const extra=await request(ob,jroute,'POST',{kind:'bim-checks',modelId:mid,modelRevision:2,requestId:'cancel-separate-check'});assert.equal(extra.status,202);
  const cancel=await request(ob,jroute+'/'+extra.data.job.id+'/cancel','POST',{expectedRevision:extra.data.job.revision});assert.equal(cancel.data.job.status,'cancelled');
  assert.equal((await runCdeJob({workspaceId:wid,jobId:extra.data.job.id},env())).status,'cancelled');
  const newResult=(await request(ob,jroute+'/'+newJob+'/result')).data;assert.equal(newResult.job.currentModelVersion,true);assert.equal(newResult.result.inputSHA256,head.model.sha256);
  await fs.writeFile(path.join(out,'new-result.json'),JSON.stringify(newResult,null,2));
  await fs.writeFile(path.join(out,'checkpoint.json'),JSON.stringify({originalJobId:oldJob,leaseUntil:new Date(lease).toISOString(),latestInput:head.model.sha256,independentResultReady:true},null,2));
  console.log('Recovered client, preserved conflict and completed independent job; waiting for persisted worker lease.',new Date(lease).toISOString());
  db.close();db=openCdeD1(filename,{migrate:false});
  // The production lease is allowed to expire on the real wall clock.
  while(Date.now()<=lease)await new Promise(resolve=>setTimeout(resolve,Math.min(1000,lease-Date.now()+1)));
  const restarted=worker(out,wid,oldJob,'normal'),done=once(restarted,'exit'),[finished]=await once(restarted,'message');await done;
  assert.equal(finished.result.status,'completed');
  const oldResult=(await request(oa,jroute+'/'+oldJob+'/result')).data;
  assert.equal(oldResult.job.attempts,2);assert.equal(oldResult.job.currentModelVersion,false);assert.equal(oldResult.job.currentModelRevision,2);assert.equal(oldResult.result.inputSHA256,initial.data.model.sha256);
  await b.locator('#cde-refresh').press('Enter');await b.waitForFunction(()=>document.querySelector('#cde-jobs')?.textContent.includes('历史（当前 r2）'));
  const [download]=await Promise.all([b.waitForEvent('download'),b.locator('[data-cde-job="'+oldJob+'"][data-action="result"]').press('Enter')]);await download.saveAs(path.join(out,'historic-download.json'));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(out,'historic-download.json'))),oldResult);
  const counts=(await request(ob,base+'/audit')).data.events.filter(e=>e.action==='job.queued').length;assert.equal(counts,3);assert.deepEqual(errors,[]);
  const jobs=(await request(ob,jroute)).data.jobs;assert.equal(jobs.length,3);assert.equal(jobs.filter(x=>x.status==='completed').length,2);
  await fs.writeFile(path.join(out,'inputs.json'),JSON.stringify({modelId:mid,dossierId:model.id,baseSHA256:initial.data.model.sha256,updatedSHA256:head.model.sha256,netM3:beam.quantities.netVolume,cloudRevisions:[1,2]},null,2));
  await fs.writeFile(path.join(out,'receipt.json'),JSON.stringify({case:'CTR-B4',clientLibraries:2,sourceVersions:[1,2],lostAcknowledgementRecovered:true,replayReturnedOriginalId:true,concurrentStaleSaveHTTP:409,
    expectedLeaseMs:CDE_LEASE_MS,observedRecoveryMs:Date.now()-claimedAt,workerProcessRestarted:true,durableDatabaseReopened:true,oldJobAttempts:2,oldResultHistorical:true,
    jobsSubmitted:counts,queueMessages:sent.length,completedResults:2,cancelledJobs:1,independentJobCompletedDuringLease:true,productionProviderBillingVerified:false,professionalSignoff:false},null,2)+'\n');
}finally{await fs.writeFile(path.join(out,'requests.json'),JSON.stringify(events,null,2));if(held)held.kill();if(browser)await browser.close();for(const server of servers){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}db.close();}
