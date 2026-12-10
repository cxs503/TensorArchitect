/** Exercise review entry, source changes, original downloads and cross-library receiving. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [root,stages,source,out]=process.argv.slice(2).map(p=>path.resolve(p));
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
const issued=path.join(source,'issued.pdf'),issuedSHA=hash(await fs.readFile(issued));
const summary=[];
const criteria='复核条件：固定 1 m 墙带，使用历史表 28/32 的钢筋面积和筋轴位置。分别采用结论明确的图纸墙厚。参考轴力 0 kN。混凝土峰值 / 极限压应变 0.002 / 0.003、钢筋应变限值 0.025 是本次比较假设。';
try{
 for(const letter of ['a','d']){
  const stage=path.join(stages,letter),d=JSON.parse(await fs.readFile(path.join(stage,'dossier.json'))),model=JSON.parse(await fs.readFile(path.join(stage,'model.json')));
  const page=await open(path.join(stage,'received-project.zip'),d.documents.length);
  await page.waitForFunction(()=>!!new URL(location.href).searchParams.get('platformProject'));
  const platformProject=new URL(page.url()).searchParams.get('platformProject');
  const link=new URL('/bim.html',origin);link.searchParams.set('platformProject',platformProject);
  await page.goto(link.href);await page.locator('#project-model-file').setInputFiles(path.join(stage,'model.json'));
  await page.waitForFunction(n=>document.querySelector('#project-name')?.value===n,model.name);
  await page.locator('[data-page="engineering"]').first().click();
  await page.locator('[data-engineering-tab="structure"]').click();
  for(const wallId of ['W4','W5']){
   await page.locator('#eng-strip-wall').selectOption(wallId);
   const base=letter+'/'+wallId;
   await download(page,page.locator('[data-eng-action="strip-template"]'),base+'-template.json');
   const input=JSON.parse(await fs.readFile(path.join(out,base+'-template.json')));
   assert.equal(input.projectId,d.id);assert.equal(input.wallId,wallId);assert.equal(input.revision,model.revision);
   const sheet=wallId==='W4'?'28 (PDF p.94)':'32 (PDF p.100)';
   input.basis=criteria;input.sourceSHA256=issuedSHA;
   const s=input.section;
   s.source='CTR 2020-06-30 calculation report table '+sheet+'; displayed IFC/BIM wall thickness for this edition. Engineering compatibility of reinforcement in changed detail pending.';
   s.widthMm=1000;
   s.concrete={strengthMPa:4*6.894757293168,peakStrain:.002,ultimateStrain:.003,source:'CTR report sec.9.4.1 C4000; assumption for comparison: parabolic plateau, no tensile concrete, peak .002, limit .003.'};
   s.steel={yieldMPa:60*6.894757293168,modulusMPa:200000,ultimateStrain:.025,source:'CTR table 6: ASTM A615 Gr60, section table '+sheet+': Es 200 GPa. Assumed strain limit .025, no hardening.'};
   s.layers=['face-A','face-B'].map((id,i)=>({id,centerMm:i?s.depthMm-41:41,thicknessMm:12.7,areaMm2:506.5,source:'CTR table '+sheet+': total reported steel 10.13 cm2, symmetric halves, axes 4.1 cm from face. Equivalent bands use archived #4 diameter 12.7 mm.'}));
   await fs.writeFile(path.join(out,base+'-input.json'),JSON.stringify(input,null,2));
   await page.locator('#eng-strip-input').setInputFiles(path.join(out,base+'-input.json'));
   await page.locator('#eng-strip-source').setInputFiles(issued);
   await download(page,page.locator('[data-eng-action="strip-run"]'),base+'-result.json');
   const r=JSON.parse(await fs.readFile(path.join(out,base+'-result.json')));
   assert.equal(r.input.sourceSHA256,issuedSHA);assert.equal(r.cuts.length,1);assert.equal(r.cuts[0].axialKN,0);
   assert.equal(r.engineeringApproved,false);assert.equal(r.designDemandChecked,false);assert.deepEqual(r.input,input);
   summary.push({stage:letter,modelRevision:model.revision,projectId:d.id,wallId,depthMm:s.depthMm,inputSHA256:r.inputSHA256,positiveKNm:r.cuts[0].bounds.maxMomentKNm,negativeKNm:r.cuts[0].bounds.minMomentKNm});
  }
  if(letter==='d'){
   const intake=new URL('/project-intake.html',origin);intake.searchParams.set('platformProject',platformProject);
   await page.goto(intake.href);await page.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,d.documents.length);
   await tab(page,'files');await page.locator('#file-role').selectOption('other');
   await page.locator('#file-source').fill('OpeningDesign / CTR 2020-06-30 原始结构报审计算书及本版墙带截面技术记录。');
   await page.locator('#source-files').setInputFiles([issued,...['W4','W5'].map(w=>path.join(out,'d',w+'-result.json'))]);
   await page.locator('#file-form button[type=submit]').click();
   await page.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,d.documents.length+3);
   await tab(page,'plan');
   await page.locator('#review-task').selectOption('structure.members');await page.locator('#review-kind').selectOption('calculation-check');
   await page.locator('#review-outcome').selectOption('needs-information');await page.locator('#review-person').fill('TensorArchitect 计算书与图纸技术核对');
   const note='2020-06-30 计算书表 28 的东侧地下墙带厚 250 mm，S202 详图 3 下墙为 304.8 mm。已按模型修订 5 对两个墙带作截面比较。请责任专业确认适用墙段、配筋、工况内力及正式修订。';
   await page.locator('#review-evidence').fill(note);
   const names=['issued.pdf','W4-result.json','W5-result.json','aug04-S202.pdf','nov02-schedule.pdf'];
   const options=await page.locator('#review-documents option').evaluateAll(opts=>opts.map(o=>({text:o.textContent,id:o.value})));
   await page.locator('#review-documents').selectOption(names.map(n=>options.find(o=>o.text.startsWith(n+' · ')).id));
   await page.locator('#review-form button[type=submit]').click();
   await page.waitForFunction(n=>[...document.querySelectorAll('#review-list .review-card')].some(e=>e.textContent.includes(n)),note);
   await download(page,page.locator('#export-archive'),'received-project.zip');
   const receiver=await open(path.join(out,'received-project.zip'),d.documents.length+3);
   await tab(receiver,'plan');await cardCount(receiver,d.reviews.length+1);
   await download(receiver,receiver.locator('#export-dossier'),'dossier.json');
   await download(receiver,receiver.locator('#export-review-report'),'receiver.html');
   const received=JSON.parse(await fs.readFile(path.join(out,'dossier.json')));
   assert.equal(received.id,d.id);
   const current=received.reviews.filter(r=>r.sourceRevision===received.sourceRevision);
   assert.equal(current.length,1);assert.equal(current[0].documentIds.length,names.length);
   const card=receiver.locator('#review-list .review-card').filter({hasText:note});
   for(const id of current[0].documentIds){
    const doc=received.documents.find(v=>v.id===id);
    await download(receiver,card.locator('[data-review-download="'+id+'"]'),'originals/'+doc.originalName);
    assert.equal(hash(await fs.readFile(path.join(out,'originals',doc.originalName))),doc.sha256);
   }
   await receiver.context().close();
  }
  await page.context().close();
 }
 assert.deepEqual(errors,[]);await fs.writeFile(path.join(out,'browser.json'),JSON.stringify({summary,issuedSHA,browser:browser.version(),professionalReceipt:false},null,2));
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
