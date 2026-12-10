/** Exercise review entry, source changes, original downloads and cross-library receiving. */
import assert from 'node:assert/strict';
import {openCdeD1} from '../../../../tests/helpers/cde-storage.mjs';
import {handleAgentRequest} from '../../../../server/agent-service.js';
import {createHash,randomBytes} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [root,original,out]=process.argv.slice(2).map(p=>path.resolve(p));
const withOpenGoals=process.argv[5]==='open-goal';
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');
const token=randomBytes(32).toString('hex');
let taskStore,ownerScope;
const server=http.createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/agent/')&&taskStore&&req.method==='GET'){
      const response=await handleAgentRequest(new Request('http://localhost'+req.url,{headers:{Authorization:'Bearer '+token,'X-Mission-Owner-Scope':ownerScope}}),{MISSION_DB:taskStore,MISSION_SERVICE_TOKEN:token});
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
    }
    const file=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!file.startsWith(root+path.sep))throw Error('invalid path');
    const data=await fs.readFile(file);
    res.writeHead(200,{'Content-Type':({'.js':'text/javascript','.html':'text/html','.css':'text/css','.wasm':'application/wasm','.zip':'application/zip'})[path.extname(file)]||'application/octet-stream'}).end(data);
  }catch{res.writeHead(404).end();}
});
await fs.mkdir(out,{recursive:true});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
async function open(file,count){
  const ctx=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page=await ctx.newPage();page.setDefaultTimeout(100000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/project-intake.html');
  await page.waitForFunction(()=>document.querySelector('#intake-notice')?.textContent.includes('项目工具已就绪'));
  if(!file)return page;
  await page.locator('#archive-file').setInputFiles(file);
  await page.locator('#restore-commit:enabled').click();
  await page.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,count);
  await page.waitForFunction(()=>document.querySelector('#restore-preview').hidden && document.querySelector('#intake-notice').textContent.includes('恢复'));
  return page;
}
async function download(page,locator,name){
  await fs.mkdir(path.dirname(path.join(out,name)),{recursive:true});
  const [dl]=await Promise.all([page.waitForEvent('download'),locator.click()]);
  await dl.saveAs(path.join(out,name));
  // Chromium rate-limits bursts of ten or more successive downloads.
  await new Promise(resolve=>setTimeout(resolve,150));
  return dl.suggestedFilename();
}
const tab=(page,name)=>page.locator('[data-tab="'+name+'"]').click();
let originalCount=0;
async function add(p,files,blurb){
  await tab(p,'files');await p.locator('#file-role').selectOption('other');await p.locator('#file-source').fill(blurb);
  await p.locator('#source-files').setInputFiles(files);
  await p.locator('#file-form button[type=submit]').click();
  originalCount+=files.length;
  await p.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,originalCount,{timeout:30000}).catch(async e=>{throw Error((await p.locator('#intake-notice').textContent())+' / '+e.message);});
}


const {execFileSync}=await import('node:child_process');
const {fileURLToPath}=await import('node:url');
try {
  const prior=JSON.parse(await fs.readFile(path.join(original,'received/final-dossier.json')));
  originalCount=prior.documents.length;
  const p=await open(path.join(original,'received-project.zip'),originalCount);
  const platform=new URL(p.url()).searchParams.get('platformProject');assert.ok(platform);
  const agent=await p.context().newPage();
  await agent.goto(origin+'/index.html?platformProject='+encodeURIComponent(platform)+'#agent-commission');
  const label=agent.locator('#agent-intake-brief-source');await label.waitFor();
  assert.match(await label.textContent(),new RegExp('r'+prior.sourceRevision+' '));
  assert.equal(await agent.locator('#agent-brief').inputValue(),prior.brief);
  const edited=prior.brief+' 本轮执行方案 B，将这两段步道同时设为 2.40 米。';
  await agent.locator('#agent-brief').fill(edited);
  const readDraft=async id=>{const m=await import('/core/project/browser-context.js');return (await(await m.getPlatformLibrary()).getWorkspace(id,'agent'))?.payload?.draft;};
  await agent.waitForFunction(async ({id,brief})=>{const m=await import('/core/project/browser-context.js');return (await(await m.getPlatformLibrary()).getWorkspace(id,'agent'))?.payload?.draft?.brief===brief;},{id:platform,brief:edited});
  const {projectBasis}=await agent.evaluate(readDraft,platform);
  assert.deepEqual(projectBasis,{projectId:platform,dossierId:prior.id,sourceRevision:prior.sourceRevision,briefSHA256:hash(prior.brief)});
  await fs.writeFile(path.join(out,'project-basis.json'),JSON.stringify(projectBasis,null,2));
  await agent.reload();await agent.waitForFunction(value=>document.getElementById('agent-brief')?.value===value,edited);
  assert.deepEqual((await agent.evaluate(readDraft,platform)).projectBasis,projectBasis);
  await agent.locator('[data-prompt]').first().click();
  await agent.waitForFunction(async id=>{const m=await import('/core/project/browser-context.js');return !(await(await m.getPlatformLibrary()).getWorkspace(id,'agent')).payload.draft.projectBasis;},platform);
  await agent.locator('#agent-brief').fill(edited);await agent.close();
  execFileSync(process.execPath,[fileURLToPath(new URL('./service-study.mjs',import.meta.url)),original,out,...(withOpenGoals?['open-goal']:[])],{stdio:'inherit',timeout:360000});
  taskStore=openCdeD1(path.join(out,'tasks.sqlite'),{migrate:false});ownerScope='site:'+hash(platform);
  const history=await p.context().newPage();await history.goto(origin+'/index.html?platformProject='+encodeURIComponent(platform)+'#agent-commission');
  const taskIds=JSON.parse(await fs.readFile(path.join(out,'service-task-history.json'))).map(t=>t.id).sort();
  await history.waitForFunction(n=>document.querySelectorAll('#agent-tasks .task-card').length===n,taskIds.length);
  const hrefs=await history.locator('#agent-tasks .task-card').evaluateAll(cards=>cards.map(card=>card.href));
  for(const id of taskIds)assert.ok(hrefs.some(href=>href.includes(id)&&href.includes(platform)));
  const serviceReceipt=JSON.parse(await fs.readFile(path.join(out,'service-receipt.json')));
  await history.goto(hrefs.find(href=>href.includes(serviceReceipt.submits[0].id)));
  await history.waitForFunction(sha=>document.querySelector('#task-brief')?.textContent.includes(sha),projectBasis.briefSHA256);
  assert.ok((await history.locator('#task-brief').textContent()).includes(prior.id+' · r'+prior.sourceRevision));
  await history.close();
  const names=['service-receipt.json','service-task-history.json','verified-module.json','project-basis.json','empty-library-response.json','verified-library-response.json','A-report.json','B-report.json','A.json','B.json','A.svg','B.svg','A.obj','B.obj'];
  if(await fs.stat(path.join(out,'model-selected-B-report.json')).then(()=>true,()=>false))names.push('model-selected-B-report.json');
  if(withOpenGoals){
    names.push('original-goal-gap.json','empty-library-request.json','verified-library-request.json');
    const shared=[];
    for(const label of ['A','B']){
      for(const suffix of ['-report.json','.json','-request.json','-response.json'])names.push('open-goal-'+label+suffix);
      const task=serviceReceipt.openGoals.find(task=>task.label===label);
      for(const extension of ['svg','obj']){
        const original=label+'.'+extension,generated='open-goal-'+original;
        const digest=hash(await fs.readFile(path.join(out,generated)));
        assert.equal(digest,hash(await fs.readFile(path.join(out,original))));
        shared.push({taskId:task.id,format:extension,download:generated,archivedFile:'agent-'+original,sha256:digest});
      }
    }
    await fs.writeFile(path.join(out,'shared-drawings.json'),JSON.stringify(shared,null,2));
    names.push('shared-drawings.json');
  }
  await fs.mkdir(path.join(out,'attachments'),{recursive:true});
  for(const name of names)await fs.copyFile(path.join(out,name),path.join(out,'attachments','agent-'+name));
  await add(p,names.map(name=>path.join(out,'attachments','agent-'+name)),'林肯公园同一任务书的模块执行与校验，保留不达标的 A 和达到方案宽度的 B。');
  await download(p,p.locator('#export-archive'),'received-project.zip');await p.context().close();
  const received=await open(path.join(out,'received-project.zip'),originalCount);
  await download(received,received.locator('#export-dossier'),'received-dossier.json');
  const d=JSON.parse(await fs.readFile(path.join(out,'received-dossier.json')));
  assert.equal(d.id,prior.id);assert.equal(d.brief,prior.brief);assert.deepEqual(d.reviews,prior.reviews);
  assert.equal(d.documents.length,originalCount);
  for(const name of names){
    const doc=d.documents.find(item=>item.originalName==='agent-'+name);assert.ok(doc);
    await tab(received,'files');await download(received,received.locator('[data-download-source="'+doc.id+'"]'),'received/'+name);
    assert.equal(hash(await fs.readFile(path.join(out,'received',name))),hash(await fs.readFile(path.join(out,name))));
  }
  assert.deepEqual(errors,[]);
  const receipt={originalDossier:d.id,sourceRevision:prior.sourceRevision,finalRevision:d.sourceRevision,documents:d.documents.length,
    reviews:d.reviews.length,originalFiles:prior.documents.length,visibleProjectTasks:taskIds.length,detailSourceVerified:true,downloadedAndHashVerified:names.length,linkedDraftAfterReload:true,
    independentSampleClearedSource:true,archiveSHA256:hash(await fs.readFile(path.join(out,'received-project.zip'))),professionalAcceptance:false};
  await fs.writeFile(path.join(out,'browser-receipt.json'),JSON.stringify(receipt,null,2));console.log(receipt);
} finally{taskStore?.close();await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
