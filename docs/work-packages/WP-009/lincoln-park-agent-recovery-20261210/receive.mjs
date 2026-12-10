/** Exercise review entry, source changes, original downloads and cross-library receiving. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [root,original,service,out]=process.argv.slice(2).map(p=>path.resolve(p));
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
let originalCount=0;
async function add(p,files,blurb){
  await tab(p,'files');await p.locator('#file-role').selectOption('other');await p.locator('#file-source').fill(blurb);
  await p.locator('#source-files').setInputFiles(files);
  await p.locator('#file-form button[type=submit]').click();
  originalCount+=files.length;
  await p.waitForFunction(n=>document.querySelectorAll('#document-list [data-download-source]').length===n,originalCount,{timeout:30000}).catch(async e=>{throw Error((await p.locator('#intake-notice').textContent())+' / '+e.message);});
}


try {
  const prior=JSON.parse(await fs.readFile(path.join(original,'received-dossier.json')));
  originalCount=prior.documents.length;
  const page=await open(path.join(original,'received-project.zip'),originalCount);
  const peer=await page.context().newPage();await peer.goto(page.url());
  await peer.waitForFunction(expected=>document.querySelector('#info-brief')?.value===expected,prior.brief);
  const initial=prior.brief;
  const edited=initial+' 本轮收录执行器恢复记录，场地复测仍待责任人补交。';
  const conflicting=initial+' 独立复核草稿，须更新后核对。';
  for(const p of [page,peer]){await tab(p,'brief');assert.equal(await p.locator('#info-brief').inputValue(),initial);}
  await peer.locator('#info-brief').fill(conflicting);
  await page.locator('#info-brief').fill(edited);await page.locator('#brief-form button[type=submit]').click();
  await page.waitForFunction(()=>document.querySelector('#intake-notice')?.textContent.includes('保存')&&!document.querySelector('#info-brief').disabled);
  await peer.locator('#brief-form button[type=submit]').click();
  await peer.waitForFunction(()=>document.querySelector('#intake-notice')?.textContent.includes('未保存'));
  const conflict=await peer.locator('#intake-notice').textContent();
  assert.equal(await peer.locator('#info-brief').inputValue(),conflicting);
  await peer.reload();await peer.waitForFunction(v=>document.querySelector('#info-brief')?.value===v,edited);
  await peer.close();
  const names=['receipt.json','recovered-B-report.json','dependent-A-report.json','independent-dependency-report.json','unknown-report.json',
    'committed-model-snapshot.json','committed-geometry-snapshot.json','independent-check.json','cancelled-drawings.zip','complete-drawings.zip','cad-check.json','drawings-index.json'];
  const directory=path.join(out,'files');await fs.mkdir(directory,{recursive:true});
  for(const name of names)await fs.copyFile(path.join(service,name),path.join(directory,'恢复-'+name));
  await add(page,names.map(n=>path.join(directory,'恢复-'+n)),'同一公园原任务书的中断与恢复试验；各份历史几何和使用记录保留原版本。');
  await download(page,page.locator('#export-archive'),'received-project.zip');await page.context().close();
  const receiver=await open(path.join(out,'received-project.zip'),originalCount);
  await download(receiver,receiver.locator('#export-dossier'),'dossier.json');
  const d=JSON.parse(await fs.readFile(path.join(out,'dossier.json')));assert.equal(d.id,prior.id);assert.equal(d.brief,edited);assert.deepEqual(d.reviews,prior.reviews);
  for(const n of names){
    const doc=d.documents.find(item=>item.originalName==='恢复-'+n);assert.ok(doc);
    await tab(receiver,'files');await download(receiver,receiver.locator('[data-download-source="'+doc.id+'"]'),'received/'+n);
    assert.equal(hash(await fs.readFile(path.join(out,'received',n))),hash(await fs.readFile(path.join(service,n))));
  }
  const old=JSON.parse(await fs.readFile(path.join(out,'received/recovered-B-report.json')));
  assert.equal(old.projectBasis.briefSHA256,hash(initial));assert.notEqual(old.projectBasis.briefSHA256,hash(d.brief));
  const proof={dossierId:d.id,originalSource:old.projectBasis.sourceRevision,startingArchive:prior.sourceRevision,finalArchive:d.sourceRevision,
    documents:d.documents.length,persistedReviews:d.reviews.length,receivedFiles:names.length,oldBriefSHA256:hash(initial),currentBriefSHA256:hash(edited),
    staleClientConflict:conflict,reloadedCurrentText:true,archiveSHA256:hash(await fs.readFile(path.join(out,'received-project.zip'))),engineeringApproved:false};
  assert.deepEqual(errors,[]);await fs.writeFile(path.join(out,'receipt.json'),JSON.stringify(proof,null,2));console.log(JSON.stringify(proof));
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
