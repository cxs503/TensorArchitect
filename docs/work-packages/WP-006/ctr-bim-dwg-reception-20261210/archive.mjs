/** Append the CTR wall-section CAD review to its original project and verify the cited downloads. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [root,baseline,source,out]=process.argv.slice(2).map(p=>path.resolve(p));
const report=JSON.parse(await fs.readFile(source));
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');
const server=http.createServer(async(req,res)=>{
  try{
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
const errors=[];const tester='TensorArchitect 原件技术核对';
async function restore(file,count){
  const ctx=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page=await ctx.newPage();page.setDefaultTimeout(100000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/project-intake.html');
  await page.waitForFunction(()=>document.querySelector('#intake-notice')?.textContent.includes('项目工具已就绪'));
  await page.locator('#archive-file').setInputFiles(file);
  await page.locator('#restore-commit:enabled').click();
  await page.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,count);
  await page.waitForFunction(()=>document.querySelector('#restore-preview').hidden && document.querySelector('#intake-notice').textContent.includes('恢复'));
  return page;
}
async function download(page,locator,name){
  const [dl]=await Promise.all([page.waitForEvent('download'),locator.click()]);
  await dl.saveAs(path.join(out,name));
  // Chromium rate-limits bursts of ten or more successive downloads.
  await new Promise(resolve=>setTimeout(resolve,150));
  return dl.suggestedFilename();
}
const tab=(page,name)=>page.locator('[data-tab="'+name+'"]').click();
const cardCount=(page,n)=>page.waitForFunction(n=>document.querySelectorAll('#review-list .review-card').length===n,n);
async function chooseFiles(page,names){
  const options=await page.locator('#review-documents option').evaluateAll(opts=>opts.map(o=>({text:o.textContent,id:o.value})));
  const ids=names.map(n=>{const matching=options.filter(o=>o.text.startsWith(n+' · '));assert.equal(matching.length,1);return matching[0].id;});
  await page.locator('#review-documents').selectOption(ids);
  return ids;
}
try {
  const sender=await restore(baseline,114);
  await tab(sender,'plan'); await cardCount(sender,64);
  await download(sender,sender.locator('#export-dossier'),'previous-dossier.json');
  const prior=JSON.parse(await fs.readFile(path.join(out,'previous-dossier.json')));
  assert.equal(prior.id,report.projectId);assert.equal(prior.sourceRevision,117);
  const attachments=report.attachments;
  await tab(sender,'files');
  for(const [i,[name,description]] of attachments.entries()){
    await sender.locator('#file-role').selectOption('other');await sender.locator('#file-source').fill(description);
    await sender.locator('#source-files').setInputFiles(path.join(path.dirname(source),name));
    await sender.locator('#file-form button[type=submit]').click();
    await sender.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,115+i);
  }
  const originals=report.references.map(ref=>{
    const doc=prior.documents.find(d=>d.id===ref.id);
    assert.equal(doc?.sha256,ref.sha256);assert.equal(doc.originalName,ref.name);return doc;
  });
  await tab(sender,'plan');
  const wording='CTR 坡道墙四版原生 DWG 回读，315 个图元及构件关联完整。W4 由 254 增至 304.8 mm，W5 为 203.2 mm。FreeCAD 当前导出路径丢失文字和毫米声明。已附保留单位的回存复核和 A3 图，责任专业接收意见待补。';
  await sender.locator('#review-task').selectOption('structure.members');await sender.locator('#review-kind').selectOption('cad-roundtrip');
  await sender.locator('#review-outcome').selectOption('needs-information');await sender.locator('#review-person').fill(tester);
  await sender.locator('#review-evidence').fill(wording);
  const ids=await chooseFiles(sender,[...originals.map(d=>d.originalName),...attachments.map(a=>a[0])]);
  await sender.locator('#review-form button[type=submit]').click();await cardCount(sender,65);
  await download(sender,sender.locator('#export-archive'),'received-project.zip');await sender.context().close();
  const receiver=await restore(path.join(out,'received-project.zip'),121);
  await receiver.reload();await tab(receiver,'plan');await cardCount(receiver,65);
  await download(receiver,receiver.locator('#export-review-report'),'receiver.html');
  await download(receiver,receiver.locator('#export-dossier'),'dossier.json');
  const dossier=JSON.parse(await fs.readFile(path.join(out,'dossier.json')));
  assert.equal(dossier.id,prior.id);assert.equal(dossier.sourceRevision,124);
  assert.deepEqual(dossier.documents.slice(0,114),prior.documents);assert.deepEqual(dossier.reviews.slice(0,64),prior.reviews);
  const review=dossier.reviews.at(-1);assert.equal(review.sourceRevision,124);assert.equal(review.outcome,'needs-information');
  assert.deepEqual(new Set(review.documentIds),new Set(ids));const card=receiver.locator('#review-list .review-card').filter({hasText:wording});
  const received=[];
  for(const id of review.documentIds){
    const file=dossier.documents.find(d=>d.id===id);
    const name=await download(receiver,card.locator('[data-review-download="'+id+'"]'),'received-'+id);
    const actual=hash(await fs.readFile(path.join(out,'received-'+id)));
    assert.equal(actual,file.sha256);
    if(attachments.some(([n])=>n===file.originalName))assert.equal(actual,hash(await fs.readFile(path.join(path.dirname(source),file.originalName))));received.push({name:file.originalName,downloadName:name,sha256:actual});
  }
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(out,'browser.json'),JSON.stringify({projectId:dossier.id,startingRevision:117,finalRevision:124,
    documents:dossier.documents.length,reviews:dossier.reviews.length,technicalOutcome:review.outcome,
    reviewIds:review.documentIds,received,sourceArchiveSHA256:hash(await fs.readFile(baseline)),
    finalArchiveSHA256:hash(await fs.readFile(path.join(out,'received-project.zip'))),professionalSignoff:false},null,2));
} finally {await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
