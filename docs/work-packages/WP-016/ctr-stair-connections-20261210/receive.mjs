/** Add the three A503 editions to the ongoing CTR dossier, then re-open the archive in a fresh library. */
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


const proof=JSON.parse(await fs.readFile(path.join(source,'stair-proof.json')));
const read=async name=>JSON.parse(await fs.readFile(path.join(out,name)));
const extra=['issued-A462.pdf','issued-A463.pdf','may.md','july.md','site-photo.jpg','stair-proof.json','source-calculations.zip'];
const originalNames=[...proof.editions.map(([name])=>name),...extra];
const sourcePaths=names=>names.map(name=>path.join(source,name));
async function prepareReview(page,stage,names,note){
  await tab(page,'plan');
  await page.locator('#review-task').selectOption(stage===1?'structure.members':'architecture.details');
  await page.locator('#review-kind').selectOption(stage===1?'calculation-check':'drawing-check');
  await page.locator('#review-outcome').selectOption('needs-information');
  await page.locator('#review-scenario').fill(proof.scenarioId);
  await page.locator('#review-person').fill('CTR 楼梯原图技术复核');
  await page.locator('#review-evidence').fill(note);
  const ids=new Map(await page.locator('#review-documents option').evaluateAll(opts=>opts.map(o=>[o.textContent.split(' · ')[0],o.value])));
  assert.ok(names.every(name=>ids.has(name)));
  await page.locator('#review-documents').selectOption(names.map(n=>ids.get(n)));
  return ids;
}
async function issueReview(page,row,count){
  const notes=['送结构校审的 A503 保留未填规格。','原结构意见给出节点类型，现场成品尺寸仍待取得。','致总包 A503 给出每根立柱用钉数量，图面数值不证明实际安装及整改。'];
  const names=row.stage===2?[row.file,'stair-proof.json']:[row.file];
  const ids=await prepareReview(page,row.stage,names,row.detail+' · '+notes[row.stage]);
  const details=page.locator('#review-form details').filter({has:page.locator('#review-pdf-document')});
  if(!await details.evaluate(d=>d.open))await details.locator('summary').click();
  await page.locator('#review-pdf-document').selectOption(ids.get(row.file));
  await page.locator('#review-pdf-page').fill(String(row.page));
  await page.locator('#review-pdf-quote').fill(row.quote);
  const region=page.locator('#review-pdf-region');
  if(row.stage===1&&row.detail==='6D'){
    const wrong=proof.sourceCitations.find(v=>v.stage===1&&v.detail==='6C');
    await region.fill(wrong.region.join(','));
    await page.locator('#review-form button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelector('#intake-notice').textContent.includes('所选页内区域的文字层中未找到'));
    assert.equal(await page.locator('#review-list .review-card').count(),count-1);
  }
  await region.fill(row.region.join(','));
  await page.locator('#review-form button[type=submit]').click();
  await cardCount(page,count).catch(async err=>{throw Error(row.file+' '+row.detail+' '+await page.locator('#intake-notice').innerText()+' / '+err.message);});
}
try{
  const sender=await open(native,104);originalCount=104;
  await download(sender,sender.locator('#export-dossier'),'prior.json');
  const prior=await read('prior.json');
  assert.equal(prior.sourceRevision,107);assert.equal(prior.reviews.length,45);
  let count=45;
  const versions=[];
  for(const [index,[file]] of proof.editions.entries()){
    const names=index===2?[file,...extra]:[file];
    await add(sender,sourcePaths(names),['三月十五日送结构校审','三月十七日结构校审返回','三月十七日致总包版本、后续现场报告、计算与技术复核'][index]);
    for(const row of proof.sourceCitations.filter(v=>v.stage===index))await issueReview(sender,row,++count);
    await download(sender,sender.locator('#export-dossier'),'stage-'+index+'.json');
    versions.push((await read('stage-'+index+'.json')).sourceRevision);
  }
  await prepareReview(sender,1,['july.md','site-photo.jpg','may.md','source-calculations.zip','stair-proof.json'],
    '五月报告列出两种每根立柱的用钉要求。七月报告及对应照片记录部分楼梯斜梁吊件缺紧固件；具体吊件编号、整改复查和成品尺寸待补。');
  await sender.locator('#review-form button[type=submit]').click();await cardCount(sender,++count);
  await download(sender,sender.locator('#export-archive'),'project.zip');
  await download(sender,sender.locator('#export-dossier'),'dossier.json');
  const dossier=await read('dossier.json'),reviews=dossier.reviews.slice(45);
  assert.deepEqual(versions,[108,109,117]);assert.equal(dossier.sourceRevision,117);
  assert.deepEqual(dossier.documents.slice(0,104),prior.documents);assert.deepEqual(dossier.reviews.slice(0,45),prior.reviews);
  assert.equal(dossier.documents.length,114);assert.equal(dossier.reviews.length,64);assert.equal(dossier.id,prior.id);
  for(const [i,row] of proof.sourceCitations.entries()){
    const v=reviews[i];assert.equal(v.scenarioId,proof.scenarioId);assert.equal(v.sourceRevision,versions[row.stage]);
    assert.deepEqual(v.pdfCitation.region,row.region);assert.equal(v.pdfCitation.sha256,row.sha256);
    assert.equal(v.pdfCitation.quote,row.quote);assert.equal(v.pdfCitation.page,row.page);
  }
  await sender.context().close();
  const receiver=await open(path.join(out,'project.zip'),114);
  await download(receiver,receiver.locator('#export-dossier'),'received.json');assert.deepEqual(await read('received.json'),dossier);
  await tab(receiver,'plan');
  for(const row of reviews.filter(v=>v.pdfCitation)){
    await receiver.evaluate(()=>{document.querySelector('#intake-notice').textContent='';});
    await receiver.locator('[data-verify-citation="'+row.id+'"]').click();
    await receiver.waitForFunction(()=>document.querySelector('#intake-notice').textContent.includes('指定区域文字层中找到 1 处引文'));
  }
  await tab(receiver,'files');
  for(const name of originalNames){
    const doc=dossier.documents.find(d=>d.originalName===name);
    await download(receiver,receiver.locator('[data-download-source="'+doc.id+'"]'),'readback/'+name);
    assert.equal(hash(await fs.readFile(path.join(out,'readback',name))),hash(await fs.readFile(path.join(source,name))));
  }
  await download(receiver,receiver.locator('#export-review-report'),'audit.html');
  const html=await fs.readFile(path.join(out,'audit.html'),'utf8');
  for(const row of proof.sourceCitations)assert.ok(html.includes(row.region.join(', ')));
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(out,'receipt.json'),JSON.stringify({dossierId:dossier.id,priorRevision:107,sourceRevision:117,sourceRevisions:versions,
    documents:114,reviews:64,originalsRecovered:10,pdfRegionsVerified:18,fieldReportReviews:1,wrongRegionRejected:true,priorReviewsPreserved:45,
    browser:browser.version(),freshLibrary:true,newProfessionalAcceptance:false,siteRectificationVerified:false},null,2)+'\n');
  console.log('Recovered 114 originals, 64 reviews and 18 region-specific PDF citations.');
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
