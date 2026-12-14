/** Exercise review entry, source changes, original downloads and cross-library receiving. */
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
  const sender=await restore(baseline,21);
  await tab(sender,'plan'); await cardCount(sender,9);
  await download(sender,sender.locator('#export-dossier'),'previous-dossier.json');
  const prior=JSON.parse(await fs.readFile(path.join(out,'previous-dossier.json')));
  assert.equal(prior.id,report.projectId);assert.equal(prior.sourceRevision,22);
  const attachments=[
    [report.originalFieldSheet.source,'SF-1 调试表，PDF 第 1 页、原纸第 46 页。'],
    [report.manual.file,'移交工作簿指向的五页侧墙风机安装与运维手册。'],
    [path.basename(source),'两版工作簿与 SF-1 原表的逐项技术核对。']
  ];
  await tab(sender,'files');
  for(const [i,[name,description]] of attachments.entries()){
    await sender.locator('#file-role').selectOption('other');await sender.locator('#file-source').fill(description);
    await sender.locator('#source-files').setInputFiles(path.join(path.dirname(source),name));
    await sender.locator('#file-form button[type=submit]').click();
    await sender.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,22+i);
  }
  const books=prior.documents.filter(d=>Object.values(report.editions).some(e=>e.fileSHA256===d.sha256));
  assert.equal(books.length,2);
  await tab(sender,'plan');
  const wording='SF-1 原表设计 3100 L/s，实测 3000 L/s，差额 −100 L/s（−3.23%）。125 Pa 为设计外静压。实测压力及转速标为 NA。设备曲线、支路阻力及允许偏差待补，当前保留实测值，联算工作点与全年用电待核。';
  await sender.locator('#review-task').selectOption('hvac.systems');await sender.locator('#review-kind').selectOption('input-check');
  await sender.locator('#review-outcome').selectOption('needs-information');await sender.locator('#review-person').fill(tester);
  await sender.locator('#review-evidence').fill(wording);
  const ids=await chooseFiles(sender,[...books.map(d=>d.originalName),...attachments.map(a=>a[0])]);
  await sender.locator('#review-form button[type=submit]').click();await cardCount(sender,10);
  await download(sender,sender.locator('#export-archive'),'received-project.zip');await sender.context().close();
  const receiver=await restore(path.join(out,'received-project.zip'),24);
  await receiver.reload();await tab(receiver,'plan');await cardCount(receiver,10);
  await download(receiver,receiver.locator('#export-review-report'),'receiver.html');
  await download(receiver,receiver.locator('#export-dossier'),'dossier.json');
  const dossier=JSON.parse(await fs.readFile(path.join(out,'dossier.json')));
  assert.equal(dossier.id,prior.id);assert.equal(dossier.sourceRevision,25);
  assert.deepEqual(dossier.documents.slice(0,21),prior.documents);assert.deepEqual(dossier.reviews.slice(0,9),prior.reviews);
  const review=dossier.reviews.at(-1);assert.equal(review.sourceRevision,25);assert.equal(review.outcome,'needs-information');
  assert.deepEqual(new Set(review.documentIds),new Set(ids));const card=receiver.locator('#review-list .review-card').filter({hasText:wording});
  const received=[];
  for(const id of review.documentIds){
    const file=dossier.documents.find(d=>d.id===id);
    const name=await download(receiver,card.locator('[data-review-download="'+id+'"]'),'received-'+id);
    const actual=hash(await fs.readFile(path.join(out,'received-'+id)));
    assert.equal(actual,file.sha256);received.push({name:file.originalName,downloadName:name,sha256:actual});
  }
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(out,'browser.json'),JSON.stringify({projectId:dossier.id,startingRevision:22,finalRevision:25,
    documents:dossier.documents.length,reviews:dossier.reviews.length,technicalOutcome:review.outcome,
    reviewIds:review.documentIds,received,sourceArchiveSHA256:hash(await fs.readFile(baseline)),
    finalArchiveSHA256:hash(await fs.readFile(path.join(out,'received-project.zip'))),professionalSignoff:false},null,2));
} finally {await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
