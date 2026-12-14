/** Exercise review entry, source changes, original downloads and cross-library receiving. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [root,source,out,native]=process.argv.slice(2).map(p=>path.resolve(p));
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
const cardCount=(page,n)=>page.waitForFunction(n=>document.querySelectorAll('#review-list .review-card').length===n,n);
let originalCount=0,reviewCount=0;
async function add(p,files,blurb){
  await tab(p,'files');await p.locator('#file-role').selectOption('other');await p.locator('#file-source').fill(blurb);
  await p.locator('#source-files').setInputFiles(files);
  await p.locator('#file-form button[type=submit]').click();
  originalCount+=files.length;
  await p.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,originalCount,{timeout:30000}).catch(async e=>{throw Error((await p.locator('#intake-notice').textContent())+' / '+e.message);});
}


const allNames=['S211-before.pdf','sprinkler.pdf','rfi-response.pdf','S211-after.pdf','original-check.json'];
const original=JSON.parse(await fs.readFile(path.join(source,'original-check.json'),'utf8'));
const comments=[
  {task:'structure.members',quote:'Holes can be cut at the following locations....',details:'历史责任方就电梯前 B4 范围答复了消防开孔位置，几何图示为第一页 Stamp 批注。原图原件及两版 S211 已归档。平台未就开孔后的木梁承载力作出结论。'},
  {task:'fire.systems',quote:'4/24/2020',details:'RFI 提出消防喷淋管与 B4 的两处穿越。第一页的日期批注为 2020-04-24。FP.02 为整页图像；具体安装位置、竣工状况与消防系统性能仍待核实。'},
  {task:'coordination.model',quote:'Ryan Schultz and Luis C. Pérez Tato',details:'原答复人按 PDF 文字批注记载。历史专业答复转入本项目资料。平台本次成果的结构专业复核和接收人签认仍待取得。'}
];
async function cite(page,row,count){
  await tab(page,'plan');
  await page.locator('#review-task').selectOption(row.task);
  await page.locator('#review-kind').selectOption('input-check');
  await page.locator('#review-outcome').selectOption('needs-information');
  await page.locator('#review-person').fill('CTR 历史专业答复资料技术核对');
  await page.locator('#review-evidence').fill(row.details);
  const options=await page.locator('#review-documents option').evaluateAll(list=>list.map(o=>[o.textContent.split(' · ')[0],o.value]));
  const ids=new Map(options);await page.locator('#review-documents').selectOption(allNames.map(name=>ids.get(name)));
  const details=page.locator('#review-form details').filter({has:page.locator('#review-pdf-document')});
  if(!await details.evaluate(d=>d.open))await details.locator('summary').click();
  await page.locator('#review-pdf-document').selectOption(ids.get('rfi-response.pdf'));
  await page.locator('#review-pdf-page').fill('1');
  await page.locator('#review-pdf-source').selectOption('annotation');
  await page.locator('#review-pdf-quote').fill(row.quote);
  if(count===31){
    await page.locator('#review-pdf-annotation').fill('99999R');
    await page.locator('#review-form button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelector('#intake-notice').textContent.includes('批注中未找到'));
    await cardCount(page,30);
    await page.locator('#review-pdf-annotation').fill('');
  }
  await page.locator('#review-form button[type=submit]').click();await cardCount(page,count);
}
try{
  const p=await open(native,81);originalCount=81;
  await add(p,allNames.map(n=>path.join(source,n)),'CTR 电梯前 B4 木梁、消防原图、RFI 1 答复与技术核对。原件摘要已按固定项目历史核验。');
  for(const [i,row] of comments.entries()){await cite(p,row,31+i);console.log('verified',row.task);}
  await download(p,p.locator('#export-archive'),'project.zip');await download(p,p.locator('#export-dossier'),'dossier.json');
  const d=JSON.parse(await fs.readFile(path.join(out,'dossier.json')));
  assert.equal(d.documents.length,86);assert.equal(d.reviews.length,33);assert.equal(d.sourceRevision,89);
  const expectedNotes=original.annotations.filter(a=>a.type==='FreeText');
  for(const row of d.reviews.slice(-3)){
    const note=expectedNotes.find(a=>a.contents===row.pdfCitation.quote);
    assert.equal(row.pdfCitation.annotationId,note.number);
    assert.equal(row.sourceRevision,89);assert.equal(row.pdfCitation.page,1);
    assert.equal(row.pdfCitation.sha256,original.sources.find(s=>s.file==='rfi-response.pdf').sha256);
  }
  await p.context().close();
  const rec=await open(path.join(out,'project.zip'),86);
  await download(rec,rec.locator('#export-dossier'),'received.json');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(out,'received.json'))),d);
  await tab(rec,'plan');
  for(const row of d.reviews.slice(-3)){
    await rec.locator('[data-verify-citation="'+row.id+'"]').click();
    await rec.waitForFunction(id=>document.querySelector('#intake-notice').textContent.includes('批注 '+id+'中找到 1 处引文'),row.pdfCitation.annotationId);
  }
  await tab(rec,'files');
  for(const name of allNames){
    const doc=d.documents.find(row=>row.originalName===name);
    await download(rec,rec.locator('[data-download-source="'+doc.id+'"]'),'readback/'+name);
    assert.equal(hash(await fs.readFile(path.join(out,'readback',name))),doc.sha256);
  }
  await download(rec,rec.locator('#export-review-report'),'audit.html');
  const report=await fs.readFile(path.join(out,'audit.html'),'utf8');
  assert.ok(d.reviews.slice(-3).every(row=>report.includes('批注 '+row.pdfCitation.annotationId)));
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(out,'receipt.json'),JSON.stringify({dossierId:d.id,sourceRevision:d.sourceRevision,
    documents:d.documents.length,reviews:d.reviews.length,addedDocuments:allNames.length,recoveredSourceHashes:allNames.length,
    citations:d.reviews.slice(-3).map(row=>({task:row.taskId,outcome:row.outcome,...row.pdfCitation})),
    rejectedWrongAnnotation:true,freshBrowserLibrary:true,professionalSignoffForPlatformDeliverables:false},null,2)+'\n');
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
