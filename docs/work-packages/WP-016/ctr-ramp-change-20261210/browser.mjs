/** Exercise review entry, source changes, original downloads and cross-library receiving. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [root,evidenceRoot,out]=process.argv.slice(2).map(p=>path.resolve(p));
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
async function chooseFiles(page,names){
  const options=await page.locator('#review-documents option').evaluateAll(opts=>opts.map(o=>({text:o.textContent,id:o.value})));
  const ids=names.map(n=>{const matching=options.filter(o=>o.text.startsWith(n+' · '));assert.equal(matching.length,1);return matching[0].id;});
  await page.locator('#review-documents').selectOption(ids);
  return ids;
}
const cases=[
  {dir:'a',label:'11 月 2 日结构配筋表',files:['nov02-schedule.pdf','nov02-corbel.jpeg'],struct:['nov02-schedule.pdf','nov02-corbel.jpeg'],qto:['nov02-schedule.pdf'],
   input:'11 月 2 日结构方的配筋表列地下墙 W4 厚 10 英寸，上层墙 W5 厚 8 英寸。本次只复核各取一平方米的墙面，尚缺全长和洞口。',qty:'等面积取样 W4 为 0.2540 m³，W5 为 0.2032 m³。'},
  {dir:'b',label:'11 月 5 日变更决定与 11 月 7 日发给总包的 S202',files:['nov05-gc.png','nov05-struct.png','nov05-sketch.jpeg','nov07-S202.pdf','nov07-S202.dwg'],
   struct:['nov05-gc.png','nov05-struct.png','nov05-sketch.jpeg','nov07-S202.pdf','nov07-S202.dwg'],qto:['nov02-schedule.pdf','nov07-S202.dwg','nov07-S202.pdf'],
   input:'总包选择 12 英寸现浇下墙、8 英寸上墙，结构方回复取消该处牛腿。11 月 7 日 S202 详图 3 及原始 DWG 尺寸对象可相互复核。尚缺与本版一致的完整承载力计算和签收。',qty:'等面积取样 W4 为 0.3048 m³，较前版增加 0.0508 m³。W5 仍为 0.2032 m³。'},
  {dir:'c',label:'11 月 22 日发给总包的 S202 及项目议题归档',files:['nov22-S202.pdf','issue.json','comments.json'],
   struct:['nov05-gc.png','nov05-struct.png','nov07-S202.pdf','nov22-S202.pdf','comments.json'],qto:['nov02-schedule.pdf','nov07-S202.dwg','nov07-S202.pdf','nov22-S202.pdf'],
   input:'11 月 22 日 S202 的接点仍为 12 / 8 英寸。议题 79 后来关闭，最后的 OK 是对后续送审安排的回复。未取得针对本次重算的结构签发和项目接收回执。',qty:'重发图按原始图线测得与 11 月 7 日相同的厚度，两个单位墙面重算值不变。'}
];
cases.push({dir:'d',label:'2020 年 8 月 4 日向总包发图，含 7 月 15 日 S202 和 8 月 3 日签章目录',files:['aug04-S202.pdf','aug04-conditional.pdf','aug04-stamped-covers.pdf','rev1-geometry.py'],
 struct:['aug04-S202.pdf','aug04-conditional.pdf','aug04-stamped-covers.pdf','rev1-geometry.py','nov05-gc.png'],
 qto:['nov02-schedule.pdf','nov07-S202.dwg','nov22-S202.pdf','aug04-S202.pdf'],
 input:'州政府的条件批准函日期为 2020 年 8 月 3 日。带签名目录将 S202 列为 7 月 15 日版，原始剖面仍为 12 / 8 英寸。SHA-256 数字签名覆盖目录整份文件，当前证书已过期。另存的计算模型源文件将下墙输入写为 10 英寸并作米制取整，无法由此确认已按发出图纸完成结构验算。未取得本次平台重算的责任专业签认或实际收件回执。',
 qty:'7 月 15 日版图纸所示两段取样厚度仍为 12 / 8 英寸，归一化重算 W4 为 0.3048 m³，W5 为 0.2032 m³。'});
const {execFileSync}=await import('node:child_process');
try{
 const resume=process.argv.includes('--resume-c');
 let sender,count=0,projectId;
 if(resume){
   const d=JSON.parse(await fs.readFile(path.join(out,'c','dossier.json')));
   count=d.documents.length;projectId=d.id;sender=await open(path.join(out,'c','received-project.zip'),count);
 }else{
   sender=await open(null,0);
   await sender.locator('#new-project-name').fill('Cannery Trail Residences · 坡道墙设计变更 79');
   await sender.locator('#project-create button[type=submit]').click();
   await sender.waitForFunction(()=>!!document.querySelector('#project-picker')?.value);
 }
 for(const [i,stage] of cases.entries()){
  if(resume && i<3)continue;
  await tab(sender,'files');
  await sender.locator('#file-role').selectOption('other');
  await sender.locator('#file-source').fill('OpeningDesign / CTR 全体项目团队公开原件。'+stage.label);
  await sender.locator('#source-files').setInputFiles(stage.files.map(n=>path.join(evidenceRoot,'source',n)));
  await sender.locator('#file-form button[type=submit]').click();
  count+=stage.files.length;
  await sender.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,count);
  await tab(sender,'plan');
  await download(sender,sender.locator('#export-dossier'),stage.dir+'/dossier.json');
  const d=JSON.parse(await fs.readFile(path.join(out,stage.dir,'dossier.json')));
  projectId??=d.id;assert.equal(d.id,projectId);
  execFileSync(process.execPath,[path.join(import.meta.dirname,'model-stage.mjs'),root,evidenceRoot,path.join(out,stage.dir),...(i?[path.join(out,cases[i-1].dir)]:[])]);
  const report=JSON.parse(await fs.readFile(path.join(out,stage.dir,'stage.json')));
  assert.equal(report.dossierSourceRevision,d.sourceRevision);
  for(const [task,kind,names,note] of [
   ['structure.members','drawing-check',stage.struct,stage.input],
   ['cost.quantities','calculation-check',stage.qto,stage.qty+' 计量仅覆盖单位墙面。本次 TensorArchitect 模型修订 '+report.modelRevision+'，复算和剖面使用同版模型。工程总量及正式校审待补。']
  ]){
    await sender.locator('#review-task').selectOption(task);await sender.locator('#review-kind').selectOption(kind);
    await sender.locator('#review-outcome').selectOption('needs-information');
    await sender.locator('#review-person').fill('TensorArchitect 历史原件技术核对');
    await sender.locator('#review-evidence').fill(note);await chooseFiles(sender,names);
    await sender.locator('#review-form button[type=submit]').click();
    await sender.waitForFunction(n=>[...document.querySelectorAll('#review-list .review-card')].some(e=>e.textContent.includes(n)),note);
  }
  await download(sender,sender.locator('#export-archive'),stage.dir+'/received-project.zip');
  await sender.context().close();
  sender=await open(path.join(out,stage.dir,'received-project.zip'),count);
  await sender.reload(); await tab(sender,'plan'); await cardCount(sender,(i+1)*2);
  await download(sender,sender.locator('#export-review-report'),stage.dir+'/receiver.html');
  await download(sender,sender.locator('#export-dossier'),stage.dir+'/dossier.json');
  const restored=JSON.parse(await fs.readFile(path.join(out,stage.dir,'dossier.json')));
  assert.equal(restored.id,projectId);assert.equal(restored.sourceRevision,report.dossierSourceRevision);
  const current=restored.reviews.filter(r=>r.sourceRevision===restored.sourceRevision);
  assert.equal(current.length,2);
  const received=[];
  for(const id of new Set(current.flatMap(r=>r.documentIds))){
    const r=current.find(r=>r.documentIds.includes(id));
    const card=sender.locator('#review-list .review-card').filter({hasText:r.evidence[0]});
    const file=restored.documents.find(f=>f.id===id);
    await download(sender,card.locator('[data-review-download="'+id+'"]'),stage.dir+'/originals/'+file.originalName);
    const b=await fs.readFile(path.join(out,stage.dir,'originals',file.originalName));
    assert.equal(hash(b),file.sha256);received.push({id,name:file.originalName,sha256:hash(b),bytes:b.length});
  }
  await fs.writeFile(path.join(out,stage.dir,'browser.json'),JSON.stringify({projectId,sourceRevision:d.sourceRevision,modelRevision:report.modelRevision,current:current.length,
    historical:restored.reviews.length-current.length,sources:count,received,professionalReceipt:false,browser:browser.version()},null,2));
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
