/** Recalculate and download both construction editions and repeat each in an independent browser library. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [root,source,out]=process.argv.slice(2).map(p=>path.resolve(p));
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
const base=JSON.parse(await fs.readFile(path.join(source,'model-receipt.json')));
async function download(page,id,name){
 const button=page.locator('#'+id);await button.scrollIntoViewIfNeeded();
 const pending=page.waitForEvent('download',{timeout:12000});await button.click();
 const event=await pending.catch(async err=>{throw Error(id+' / '+await page.locator('#construction-error').textContent()+' / '+err.message)});
 await event.saveAs(path.join(out,name));
}
async function check(workspace,edition,folder){
 await fs.mkdir(path.join(out,folder),{recursive:true});
 const context=await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:1050},reducedMotion:'reduce'});
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',dialog=>dialog.accept());
 await page.goto(origin+'/construction.html');
 await page.waitForFunction(()=>document.querySelector('#construction-notice')?.textContent.includes('已载入本项目'));
 await page.locator('#restore-file').setInputFiles(workspace);
 await page.waitForFunction(()=>!document.querySelector('#run-review').disabled).catch(async e=>{throw Error(page.url()+' / '+await page.locator('#construction-error').textContent()+' / '+await page.locator('#construction-notice').textContent()+' / '+e.message)});
 await page.locator('[data-tab="engineering"]').click();
 await page.locator('#run-review').click();
 await page.waitForFunction(()=>document.querySelector('#construction-notice').textContent.includes('当前版本已生成')).catch(async e=>{throw Error(page.url()+' / '+await page.locator('#construction-error').textContent()+' / '+await page.locator('#construction-notice').textContent()+' / '+e.message)});
 await page.locator('[data-tab="drawings"]').click();assert.match(await page.locator('#drawing-description').innerText(),/1 个预设视图/);
 await download(page,'download-budget',folder+'/budget.csv');await download(page,'download-package',folder+'/construction.zip');
 await download(page,'save-workspace',folder+'/workspace.json');
 const csv=await fs.readFile(path.join(out,folder,'budget.csv'),'utf8');assert.ok(csv.includes(edition.modelKey));assert.ok(csv.includes('CTR-SOUTH-LINTEL'));
 const saved=JSON.parse(await fs.readFile(path.join(out,folder,'workspace.json'),'utf8'));assert.equal(saved.project.id,base.projectId);assert.equal(saved.project.revision,edition.modelRevision);
 await context.close();
}
try{
 for(const [i,tag] of ['initial','revised'].entries()){
  const folder=path.join(source,tag);
  await check(path.join(folder,'stage.construction-workspace.json'),base.rows[i],tag);
  await check(path.join(out,tag,'workspace.json'),base.rows[i],tag+'-received');
  assert.equal(await fs.readFile(path.join(out,tag,'budget.csv'),'utf8'),await fs.readFile(path.join(out,tag+'-received','budget.csv'),'utf8'));
 }
 assert.deepEqual(errors,[]);await fs.writeFile(path.join(out,'received.json'),JSON.stringify({projectId:base.projectId,secondLibrary:true,twoStageRecomputations:4,engineeringApproved:false},null,2));
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
