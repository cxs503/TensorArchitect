/** Receive the two local beam editions in the existing CTR dossier and independently recover both stages. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [root,model,roundtrip,out,native]=process.argv.slice(2).map(p=>path.resolve(p));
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


const input=path.join(out,'intake');
await fs.mkdir(input,{recursive:true});
const evidence=new Map();
async function attachment(name,src){
  const dst=path.join(input,name);await fs.copyFile(src,dst);
  evidence.set(name,hash(await fs.readFile(dst)));return dst;
}
async function stageFiles(phase){
  const mr=path.join(model,phase),br=path.join(roundtrip,phase+'-received');
  const refs={'workspace.json':path.join(br,'workspace.json'),'section.dxf':path.join(mr,'section.dxf'),'model.ifc':path.join(mr,'model.ifc'),
    'budget.csv':path.join(br,'budget.csv'),'structural-preview.json':path.join(mr,'structural-preview.json')};
  if(phase==='response')Object.assign(refs,{'source-detail.json':path.join(model,'model-receipt.json'),'independent.json':path.join(model,'independent.json'),'browser-check.json':path.join(roundtrip,'independent.json')});
  return Promise.all(Object.entries(refs).map(([name,src])=>attachment('b4-'+phase+'-'+name,src)));
}
async function review(page,task,kind,details,files,count,withCitation=false){
  await tab(page,'plan');await page.locator('#review-task').selectOption(task);
  await page.locator('#review-kind').selectOption(kind);await page.locator('#review-outcome').selectOption('needs-information');
  await page.locator('#review-person').fill('平台技术复测 · CTR B4 局部');
  await page.locator('#review-evidence').fill(details);
  const ids=new Map(await page.locator('#review-documents option').evaluateAll(list=>list.map(o=>[o.textContent.split(' · ')[0],o.value])));
  const names=['rfi-response.pdf',...files.map(f=>path.basename(f))];
  assert.ok(names.every(n=>ids.has(n)));await page.locator('#review-documents').selectOption(names.map(n=>ids.get(n)));
  if(withCitation){
    const d=page.locator('#review-form details').filter({has:page.locator('#review-pdf-document')});
    if(!await d.evaluate(x=>x.open))await d.locator('summary').click();
    await page.locator('#review-pdf-document').selectOption(ids.get('rfi-response.pdf'));await page.locator('#review-pdf-page').fill('1');
    await page.locator('#review-pdf-source').selectOption('annotation');await page.locator('#review-pdf-quote').fill('Holes can be cut at the following locations....');
    await page.locator('#review-pdf-annotation').fill('261R');
  }
  await page.locator('#review-form button[type=submit]').click();await cardCount(page,count);
}
const json=async file=>JSON.parse(await fs.readFile(path.join(out,file)));
try{
  const p=await open(native,86);originalCount=86;
  await download(p,p.locator('#export-dossier'),'before.json');
  const prior=await json('before.json');assert.equal(prior.sourceRevision,89);assert.equal(prior.reviews.length,33);
  const baseline=await stageFiles('baseline');
  await add(p,baseline,'B4 穿孔前技术对照模型，仅覆盖图示端部 45 英寸。');
  await review(p,'structure.members','calculation-check','局部对照梁可提取截面及轴线；整跨、支座及设计依据待补。',baseline,34);
  await download(p,p.locator('#export-dossier'),'baseline-dossier.json');
  const middle=await json('baseline-dossier.json');assert.equal(middle.sourceRevision,94);assert.equal(middle.reviews.at(-1).sourceRevision,94);
  const response=await stageFiles('response');
  await add(p,response,'RFI 1 答复第 1 页，按所示两处三英寸横孔复算，原件为既有项目档案的一部分。');
  await review(p,'cost.quantities','calculation-check','两处圆孔使 45 英寸局部净木材体积减少 0.001216249962 m³。两版工程量已重算，人工、现场施工量及原工程价格待核。',response,35);
  await review(p,'structure.members','drawing-check','孔位与原答复图示对照，剖面及 IFC 独立回读。开孔构件已排除于等截面杆件法；本次结构承载力复核、签发及接收待取得。',response,36,true);
  await download(p,p.locator('#export-archive'),'project.zip');await download(p,p.locator('#export-dossier'),'dossier.json');
  const d=await json('dossier.json');assert.equal(d.id,prior.id);assert.equal(d.sourceRevision,102);assert.equal(d.documents.length,99);
  assert.deepEqual(d.documents.slice(0,86),prior.documents);assert.deepEqual(d.reviews.slice(0,34),middle.reviews);
  assert.deepEqual(middle.reviews.slice(0,33),prior.reviews);assert.deepEqual(d.reviews.slice(-3).map(x=>x.sourceRevision),[94,102,102]);assert.equal(d.reviews.at(-1).pdfCitation.annotationId,'261R');
  await p.context().close();
  const rec=await open(path.join(out,'project.zip'),99);await download(rec,rec.locator('#export-dossier'),'received.json');
  assert.deepEqual(await json('received.json'),d);await tab(rec,'plan');
  const cite=d.reviews.at(-1);await rec.locator('[data-verify-citation="'+cite.id+'"]').click();
  await rec.waitForFunction(()=>document.querySelector('#intake-notice').textContent.includes('批注 261R中找到 1 处引文'));
  await tab(rec,'files');
  for(const [name,sha] of evidence){
    const doc=d.documents.find(x=>x.originalName===name);assert.equal(doc.sha256,sha);
    await download(rec,rec.locator('[data-download-source="'+doc.id+'"]'),'readback/'+name);
    assert.equal(hash(await fs.readFile(path.join(out,'readback',name))),sha);
  }
  await download(rec,rec.locator('#export-review-report'),'audit.html');assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(out,'receipt.json'),JSON.stringify({dossierId:d.id,sourceRevision:d.sourceRevision,
    stages:[{revision:94,documents:91,reviews:34},{revision:102,documents:99,reviews:36}],priorDocuments:86,priorReviews:33,
    previousReviewsPreserved:true,reverifiedAnnotation:'261R',newAttachmentsRecovered:evidence.size,
    reviewTasks:d.reviews.slice(-3).map(x=>({task:x.taskId,sourceRevision:x.sourceRevision,kind:x.kind,outcome:x.outcome})),
    freshBrowserLibrary:true,professionalSignoffForPlatformDeliverables:false},null,2)+'\n');
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
