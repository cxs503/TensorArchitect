/** Check the cross-discipline scenario in two real CTR source editions and restore the received dossier. */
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
let originalCount=0;
async function add(p,files,blurb){
  await tab(p,'files');await p.locator('#file-role').selectOption('other');await p.locator('#file-source').fill(blurb);
  await p.locator('#source-files').setInputFiles(files);
  await p.locator('#file-form button[type=submit]').click();
  originalCount+=files.length;
  await p.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,originalCount,{timeout:30000}).catch(async e=>{throw Error((await p.locator('#intake-notice').textContent())+' / '+e.message);});
}


const sourceProof=JSON.parse(await fs.readFile(path.join(source,'source-proof.json')));
const scenario=sourceProof.scenarioId;
const read=async name=>JSON.parse(await fs.readFile(path.join(out,name)));
const names=day=>['A020','A021'].map(sheet=>day+'-'+sheet+'.pdf');
const paths=files=>files.map(name=>path.join(source,name));
async function record(page,row,count){
  await tab(page,'plan');
  await page.locator('#review-task').selectOption(row.task);
  await page.locator('#review-kind').selectOption(row.task.startsWith('architecture.')?'drawing-check':'input-check');
  await page.locator('#review-outcome').selectOption('needs-information');
  await page.locator('#review-scenario').fill(scenario);await page.locator('#review-person').fill('CTR 消防设计资料技术核对');
  await page.locator('#review-evidence').fill(row.meaning);
  const ids=new Map(await page.locator('#review-documents option').evaluateAll(list=>list.map(o=>[o.textContent.split(' · ')[0],o.value])));
  const selected=[row.file,...(count>37?['jul15-A021.pdf','source-proof.json']:['jun18-A021.pdf'])];
  assert.ok(selected.every(name=>ids.has(name)));await page.locator('#review-documents').selectOption(selected.map(name=>ids.get(name)));
  const details=page.locator('#review-form details').filter({has:page.locator('#review-pdf-document')});
  if(!await details.evaluate(x=>x.open))await details.locator('summary').click();
  await page.locator('#review-pdf-document').selectOption(ids.get(row.file));await page.locator('#review-pdf-page').fill(String(row.page));
  await page.locator('#review-pdf-source').selectOption(row.annotationId?'annotation':'body');
  if(row.annotationId)await page.locator('#review-pdf-annotation').fill(row.annotationId);
  await page.locator('#review-pdf-quote').fill(row.quote);
  await page.locator('#review-form button[type=submit]').click();
  await cardCount(page,count).catch(async e=>{throw Error(row.task+' '+await page.locator('#intake-notice').textContent()+' / '+e.message);});
}
try{
 const page=await open(native,99);originalCount=99;
 await download(page,page.locator('#export-dossier'),'before.json');const prior=await read('before.json');assert.equal(prior.sourceRevision,102);assert.equal(prior.reviews.length,36);
 await add(page,paths(names('jun18')),'CTR · 六月十八日报审的 A020 和 A021。');
 await record(page,sourceProof.sourceCitations[0],37);
 await download(page,page.locator('#export-dossier'),'june.json');const first=await read('june.json');assert.equal(first.sourceRevision,104);
 await add(page,paths([...names('jul15'),'source-proof.json']),'CTR · 七月十五日修订的 A020/A021，八月致总包目录逐图摘要亦已核对。');
 for(const [i,row] of sourceProof.sourceCitations.slice(1).entries()){await record(page,row,38+i);console.log('checked',row.task);}
 await download(page,page.locator('#export-archive'),'project.zip');
 await download(page,page.locator('#export-dossier'),'dossier.json');const dossier=await read('dossier.json');
 assert.equal(dossier.id,prior.id);assert.equal(dossier.sourceRevision,107);assert.equal(dossier.documents.length,104);assert.equal(dossier.reviews.length,45);
 assert.deepEqual(dossier.documents.slice(0,99),prior.documents);assert.deepEqual(dossier.reviews.slice(0,36),prior.reviews);
 const reviews=dossier.reviews.slice(-9);assert.deepEqual(reviews.map(r=>r.sourceRevision),[104,...Array(8).fill(107)]);
 for(const [i,v] of reviews.entries()){const item=sourceProof.sourceCitations[i];assert.equal(v.scenarioId,scenario);assert.equal(v.taskId,item.task);assert.equal(v.pdfCitation.sha256,item.sha256);assert.equal(v.pdfCitation.page,item.page);assert.equal(v.pdfCitation.quote,item.quote);}
 await page.context().close();
 const rec=await open(path.join(out,'project.zip'),104);await download(rec,rec.locator('#export-dossier'),'received.json');assert.deepEqual(await read('received.json'),dossier);
 await tab(rec,'plan');const scope=rec.locator('#review-scenarios details').filter({hasText:scenario});assert.equal(await scope.count(),1);await scope.locator('summary').click();assert.equal(await scope.locator('li').count(),9);
 for(const row of reviews){
  await rec.evaluate(()=>{const node=document.querySelector('#intake-notice');window.citationReceived=false;const observer=new MutationObserver(()=>{if(node.textContent.includes('已核对原件 SHA-256')){window.citationReceived=true;observer.disconnect();}});observer.observe(node,{childList:true,subtree:true,characterData:true});});
  await rec.locator('[data-verify-citation="'+row.id+'"]').click();
  await rec.waitForFunction(({page,quote,annotation})=>{const s=document.querySelector('#intake-notice').textContent;return window.citationReceived&&s.includes('引文')&&s.includes('找到')&&(annotation?s.includes('批注 '+annotation):s.includes('第 '+page+' / '));},{page:row.pdfCitation.page,quote:row.pdfCitation.quote,annotation:row.pdfCitation.annotationId});
 }
 await tab(rec,'files');for(const name of [...names('jun18'),...names('jul15'),'source-proof.json']){
  const doc=dossier.documents.find(d=>d.originalName===name);
  await download(rec,rec.locator('[data-download-source="'+doc.id+'"]'),'readback/'+name);
  assert.equal(hash(await fs.readFile(path.join(out,'readback',name))),doc.sha256);
 }
 await download(rec,rec.locator('#export-review-report'),'audit.html');const html=await fs.readFile(path.join(out,'audit.html'),'utf8');
 assert.ok(html.includes('联审场景 '+scenario)&&html.includes('r104 · 历史')&&html.includes('r107 · 当前'));
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(out,'receipt.json'),JSON.stringify({dossierId:dossier.id,scenario,priorRevision:102,priorDocuments:99,priorReviews:36,
  revisions:[104,107],sourceRevision:dossier.sourceRevision,documents:dossier.documents.length,reviews:dossier.reviews.length,
  historicScenarioReviews:1,currentScenarioReviews:8,currentTaskIds:reviews.slice(1).map(r=>r.taskId),
  newAttachmentsRecovered:5,pdfCitationsReverified:9,reportGroupsRestored:true,freshBrowserLibrary:true,newProfessionalSignoff:false},null,2)+'\n');
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
