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
const names=Object.keys(report.sources);
const books=names.filter(n=>n.endsWith('.xlsx')), models=names.filter(n=>n.endsWith('.ifc'));
const field='V2-SD-09-FieldTestReport-AHU1.pdf', basis='V1-SD-05-BasisOfDesign-OCR.pdf', memo=path.basename(source);
const entries=[
  ['hvac.systems','input-check',[...books,...models,field,memo,'equipment-plan.pdf','equipment-plan.dxf'],'设备编号待核。两阶段 AHU-1 的构件 GUID 指向电气 IFC #1248，其出现对象的 Mark 为 AHU-2。电气 #1247 与暖通 #850 均标 AHU-1。检测报告第 1 页使用 AHU-1，不能据此确定实物与模型的对应。'],
  ['hvac.loads','calculation-check',[...books,field,memo],'设计参数待核。两阶段 AHU-1 外静压均为 900 kPa，总风量列为 12385/8850 L/s。按原单位配对计算的风量乘压差为 11.1465 或 7.965 MW。请提供工况及单位依据。保留检测表原值。'],
  ['energy.analysis','calculation-check',[basis,'clinic-design-basis-review.json'],'能耗比较口径待核。设计依据第 16–17 页的目标为 35,800 Btu/(ft²·年)，所选方案为 39,409，高出 10.08%。需核对建模边界、面积口径及逐时输入。']
];
async function chooseFiles(page,names){
  const options=await page.locator('#review-documents option').evaluateAll(opts=>opts.map(o=>({text:o.textContent,id:o.value})));
  const ids=names.map(n=>{const matching=options.filter(o=>o.text.startsWith(n+' · '));assert.equal(matching.length,1);return matching[0].id;});
  await page.locator('#review-documents').selectOption(ids);
  return ids;
}
try{
  const sender=await restore(baseline,14);
  await tab(sender,'plan');await sender.locator('#review-person').fill(tester);
  await sender.locator('#review-evidence').fill('保留旧草稿以核对真实资料换版。');await chooseFiles(sender,[field]);
  await tab(sender,'files');await sender.locator('#file-role').selectOption('other');
  await sender.locator('#file-source').fill('公开诊所原始工作簿、IFC 与测试扫描的逐项技术核对');
  await sender.locator('#source-files').setInputFiles([source,...['equipment-plan.pdf','equipment-plan.dxf'].map(n=>path.join(path.dirname(source),n))]);
  await sender.locator('#file-form button[type=submit]').click();
  await sender.waitForFunction(()=>document.querySelectorAll('#document-list [data-download-source]').length===17);
  await tab(sender,'plan');assert.ok(await sender.locator('#review-source-status').isVisible());
  await sender.locator('#review-form button[type=submit]').click();
  await sender.waitForFunction(()=>document.querySelector('#intake-notice').textContent.includes('版本已变化'));
  assert.equal(await sender.locator('#review-evidence').inputValue(),'保留旧草稿以核对真实资料换版。');
  await cardCount(sender,0);await sender.locator('#review-reset').click();
  const bound=[];
  for(const [task,kind,names,text] of entries){
    await sender.locator('#review-task').selectOption(task);await sender.locator('#review-kind').selectOption(kind);
    await sender.locator('#review-outcome').selectOption('needs-information');await sender.locator('#review-person').fill(tester);
    await sender.locator('#review-evidence').fill(text);bound.push(await chooseFiles(sender,names));
    await sender.locator('#review-form button[type=submit]').click();await cardCount(sender,bound.length);
  }
  await download(sender,sender.locator('#export-archive'),'received-project.zip');
  await download(sender,sender.locator('#export-review-report'),'sender.html');
  await sender.context().close();
  const receiver=await restore(path.join(out,'received-project.zip'),17);
  await receiver.reload();await tab(receiver,'plan');await cardCount(receiver,3);
  const downloaded=new Map();
  for(const [i,[task,kind,names,text]] of entries.entries()){
    const card=receiver.locator('#review-list .review-card').filter({hasText:text});
    assert.equal(await card.count(),1);
    const links=card.locator('[data-review-download]');
    assert.deepEqual(new Set(await links.evaluateAll(bs=>bs.map(b=>b.dataset.reviewDownload))),new Set(bound[i]));
    for(const id of bound[i]){
      if(downloaded.has(id))continue;
      const name=await download(receiver,card.locator('[data-review-download="'+id+'"]'),'received-'+id);
      const data=await fs.readFile(path.join(out,'received-'+id));downloaded.set(id,{id,name,sha256:hash(data),bytes:data.length});
    }
  }
  await download(receiver,receiver.locator('#export-review-report'),'receiver.html');
  await download(receiver,receiver.locator('#export-dossier'),'dossier.json');
  const d=JSON.parse(await fs.readFile(path.join(out,'dossier.json')));
  assert.equal(d.id,report.projectId);assert.equal(d.reviews.length,3);
  for(const [i,r] of d.reviews.entries()){
    assert.equal(r.sourceRevision,d.sourceRevision);assert.deepEqual(new Set(r.documentIds),new Set(bound[i]));
    assert.equal(r.taskId,entries[i][0]);assert.equal(r.evidence[0],entries[i][3]);assert.equal(r.outcome,'needs-information');
  }
  for(const doc of downloaded.values())assert.equal(d.documents.find(x=>x.id===doc.id).sha256,doc.sha256);
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(out,'browser.json'),JSON.stringify({browser:browser.version(),projectId:d.id,sourceRevision:d.sourceRevision,
    sourceFiles:d.documents.length,staleSubmissionRejected:true,staleDraftRetained:true,reopenedAfterRefresh:true,
    reviews:d.reviews,receivedOriginals:[...downloaded.values()],errors,professionalReceipt:false},null,2)+'\n');
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
