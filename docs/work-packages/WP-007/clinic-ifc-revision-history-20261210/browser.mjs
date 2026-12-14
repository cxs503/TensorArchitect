import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const [repo,original,revised,out]=process.argv.slice(2),root=path.join(repo,'dist');
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const {createBCFArchive,readBCFArchive}=await import(pathToFileURL(path.join(root,'core/bim-exchange.js')));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
  try{
    const file=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!file.startsWith(root+path.sep))throw Error();
    const bytes=await fs.readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream'}).end(bytes);
  }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const read=name=>fs.readFile(path.join(out,name),'utf8').then(JSON.parse);
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:true});await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page=await ctx.newPage();page.setDefaultTimeout(65000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const wait=(selector,value)=>page.waitForFunction(([s,v])=>document.querySelector(s)?.textContent.includes(v),[selector,value]);
  const visit=key=>page.locator('[data-page="'+key+'"]').click();
  const ready=()=>page.waitForFunction(()=>typeof document.querySelector('[data-page="coordination"]')?.onclick==='function');
  const dl=async(sel,target)=>{const promise=page.waitForEvent('download');await page.locator(sel).click();const f=await promise;assert.equal(await f.failure(),null);await f.saveAs(path.join(out,target));};
  const snapshot=async name=>{await dl('#save-project',name);return read(name);};
  const issueId='CLINIC-ELECTRICAL-CLASS',issue=p=>p.bim.issues.find(i=>i.id===issueId),model=p=>p.bim.federation.models[0];
  const note='软件测试记录：在原项目登记电气核对意见，再核验换版后的引用。';
  const revisionFile=path.join(revised,'Clinic_Electrical-QA-B.ifc');
  const chooseRevision=async modelId=>{const chooser=page.waitForEvent('filechooser');await page.locator('[data-reference-action="revise"][data-model-id="'+modelId+'"]').click();await (await chooser).setFiles(revisionFile);};
  await page.goto(origin+'/project-intake.html');await wait('#intake-notice','项目工具已就绪');
  await page.locator('#archive-file').setInputFiles(path.join(revised,'revised-intake.zip'));await page.locator('#restore-commit').click();
  await wait('#document-list','Clinic_Electrical-QA-B.ifc');
  const platform=new URL(page.url()).searchParams.get('platformProject');
  await page.goto(origin+'/bim.html?platformProject='+encodeURIComponent(platform));await page.locator('#project-model-file').setInputFiles(path.join(original,'electrical-received.json'));
  await page.waitForURL(u=>u.searchParams.has('project'));await ready();await wait('#save-status','已保存');
  const docId=new URL(page.url()).searchParams.get('project');const input=JSON.parse(await fs.readFile(path.join(original,'electrical-received.json')));
  const aId=model(input).id;await visit('federation');await chooseRevision(aId);await wait('#reference-progress','等待核对');
  // An unrelated edit while the preview is open invalidates it before application.
  await visit('coordination');await wait('#issue-list',issue(input).title);
  const form=page.locator('[data-comment-issue="'+issueId+'"]');await form.locator('input').fill(note);await form.locator('button').click();await wait('#issue-list',note);await wait('#save-status','已保存');
  const before=await snapshot('model-A.json');
  await dl('[data-issue-drawing="'+issueId+'"]','drawing-A.zip');
  await visit('federation');assert.ok(await page.locator('#reference-revision-preview').isHidden());
  await chooseRevision(aId);await wait('#reference-progress','等待核对');await wait('#reference-revision-summary','类别变化 1');
  const preview=await page.locator('#reference-revision-summary').innerText();
  await page.locator('#reference-revision-apply').click();await wait('#reference-progress','已换入');
  assert.equal(await page.locator('[data-reference-action="receipt"]').count(),1);
  const after=await snapshot('model-B-before-review.json');
  const bId=model(after).id;assert.equal(after.id,before.id);assert.equal(after.revision,before.revision+1);
  assert.equal(after.bim.federation.models.length,1);assert.equal(issue(after).elementIds.length,25);
  assert.deepEqual(issue(after).comments,issue(before).comments);assert.equal(issue(after).modifiedAt,issue(before).modifiedAt);
  await dl('[data-reference-action="receipt"]','revision-receipt.json');
  const r=await read('revision-receipt.json');assert.equal(r.storage.documentId,docId);assert.equal(r.storage.platformProjectId,platform);
  assert.ok(r.storage.beforeDocumentRevision>0);assert.equal(r.storage.afterDocumentRevision,r.storage.beforeDocumentRevision+1);
  assert.equal(r.links.length,25);assert.equal(r.counts.commonGuids,2389);assert.equal(r.counts.classChanges,1);assert.equal(r.counts.stepChanges,1);
  await chooseRevision(bId);await wait('#reference-progress','摘要相同');assert.ok(await page.locator('#reference-revision-preview').isHidden());
  await page.reload();await ready();await visit('federation');await dl('[data-reference-action="receipt"]','after-reload.json');
  assert.deepEqual(await read('after-reload.json'),r);
  await visit('coordination');await dl('[data-issue-drawing="'+issueId+'"]','drawing-B-before-review.zip');
  // The new coordination opinion is explicitly simulated and dated relative to this local test review.
  const files=await readBCFArchive(new Uint8Array(await fs.readFile(path.join(revised,'review-B.bcfzip'))));
  const mark=[...files.keys()].find(s=>s.endsWith('/markup.bcf'));
  const stamp=new Date(Date.parse(issue(after).modifiedAt)+60000).toISOString();
  files.set(mark,new TextDecoder().decode(files.get(mark)).replace(/<ModifiedDate>[^<]+<\/ModifiedDate>/,'<ModifiedDate>'+stamp+'</ModifiedDate>'));
  await fs.writeFile(path.join(out,'QA-review.bcfzip'),createBCFArchive([...files].map(([name,content])=>({name,content}))));
  const receive=async(file,target)=>{await visit('delivery');await page.locator('#file-input').setInputFiles(file);await wait('#import-report',path.basename(file)+' · 导入完成');await dl('#download-bcf-receipt',target);};
  await receive(path.join(out,'QA-review.bcfzip'),'bcf-new.json');await visit('coordination');await wait('#issue-list','24 个设备待确认');
  await dl('[data-issue-drawing="'+issueId+'"]','drawing-B-after-review.zip');
  const final=await snapshot('model-B-after-review.json');assert.equal(issue(final).elementIds.length,24);assert.ok(issue(final).comments.some(c=>c.text===note));assert.equal(issue(final).status,'in-progress');
  await receive(path.join(original,'electrical-class.bcfzip'),'bcf-old.json');await wait('#import-report','较早的议题版本');await dl('#export-bcf','final.bcfzip');
  const stale=await read('bcf-old.json');assert.equal(stale.beforeRevision,final.revision);assert.equal(stale.beforeRevision,stale.afterRevision);
  await visit('federation');await dl('[data-reference-action="receipt"]','after-review.json');const lookup=await read('after-review.json');
  for(const field of ['beforeDocumentRevision','afterDocumentRevision','beforeDocumentSHA256','afterDocumentSHA256','documentId'])assert.equal(lookup.storage[field],r.storage[field]);
  // Restore the two immutable saved records from the existing history in the same browser document.
  async function restore(revision,name){
    await page.locator('#open-library').click();const selector='[data-restore-revision="'+revision+'"]';
    const previousSaved=Number((await page.locator('#save-status').innerText()).match(/修订\s*(\d+)/u)[1]);
    await page.locator(selector).click();
    await wait('#save-status','已保存到本机 · 修订 '+(previousSaved+1));return snapshot(name);
  }
  const recoveredA=await restore(r.storage.beforeDocumentRevision,'historical-A.json');assert.ok(recoveredA.revision>final.revision);assert.deepEqual(recoveredA,{...before,revision:recoveredA.revision});
  const recoveredB=await restore(lookup.storage.observedDocumentRevision,'recovered-final.json');assert.ok(recoveredB.revision>recoveredA.revision);assert.deepEqual(recoveredB,{...final,revision:recoveredB.revision});
  assert.equal(new URL(page.url()).searchParams.get('project'),docId);assert.equal(new URL(page.url()).searchParams.get('platformProject'),platform);assert.deepEqual(errors,[]);
  for(const name of ['A','B-before-review','B-after-review']){
    const bundle=await readBCFArchive(new Uint8Array(await fs.readFile(path.join(out,'drawing-'+name+'.zip'))));
    const svg=new TextDecoder().decode(bundle.get('issue-plan.svg'));
    const print=await ctx.newPage();
    await print.setContent('<style>@page{size:A3 landscape;margin:0}html,body{margin:0}svg{display:block}</style>'+svg);
    await print.pdf({path:path.join(out,'drawing-'+name+'.pdf'),preferCSSPageSize:true,printBackground:true});
    await print.close();
  }
  const report={browser:browser.version(),platformProject:platform,documentId:docId,projectId:final.id,preview,
    dossierArchive:'revised-intake.zip',oldModelRevision:before.revision,newModelRevision:after.revision,reviewedModelRevision:final.revision,
    restoredOldAsRevision:recoveredA.revision,restoredFinalAsRevision:recoveredB.revision,beforeStoreRevision:r.storage.beforeDocumentRevision,afterStoreRevision:r.storage.afterDocumentRevision,reviewedStoreRevision:lookup.storage.observedDocumentRevision,
    checked:['stale-preview-invalidated','preserved-existing-issue-and-note','unchanged-source-noop','persisted-revision-receipt','new-BCF-then-stale-BCF',
      'three-issue-drawings','restored-historical-A-and-reviewed-B-in-the-same-document'],errors,engineeringApproved:false};
  await fs.writeFile(path.join(out,'browser.json'),JSON.stringify(report,null,2)+'\n');console.log(report);
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
