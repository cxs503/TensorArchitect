/** Edit both beam bores in the BIM inspector, then recalculate and receive both construction workspaces. */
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
 const [file]=await Promise.all([page.waitForEvent('download'),button.press('Enter')]).catch(async err=>{
   const error=await page.locator('#construction-error').allTextContents();
   throw Error(id+' / '+JSON.stringify(error)+' / '+err.message);
 });
 assert.equal(await file.failure(),null);
 await file.saveAs(path.join(out,name));
}
async function check(workspace,edition,folder){
 await fs.mkdir(path.join(out,folder),{recursive:true});
 const context=await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:1050},reducedMotion:'reduce'});
 await context.route('**/*',r=>{const u=r.request().url();if(!u.startsWith(origin))console.error('request',u.slice(0,180));return new URL(u).origin===origin?r.continue():r.abort();});
 const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 page.on('dialog',dialog=>dialog.accept());page.on('console',msg=>console.error('browser',msg.type(),msg.text().slice(0,450)));

 await page.goto(origin+'/construction.html');
 await page.waitForFunction(()=>document.querySelector('#construction-notice')?.textContent.includes('已载入本项目'));
 await page.locator('#restore-file').setInputFiles(workspace);
 await page.waitForFunction(()=>!document.querySelector('#run-review').disabled).catch(async e=>{throw Error(page.url()+' / '+await page.locator('#construction-error').textContent()+' / '+await page.locator('#construction-notice').textContent()+' / '+e.message)});
 await page.locator('[data-tab="engineering"]').click();
 await page.locator('#run-review').click();
 await page.waitForFunction(()=>document.querySelector('#construction-notice').textContent.includes('当前版本已生成')).catch(async e=>{throw Error(page.url()+' / '+await page.locator('#construction-error').textContent()+' / '+await page.locator('#construction-notice').textContent()+' / '+e.message)});
 await page.locator('[data-tab="drawings"]').click();assert.ok((await page.locator('#drawing-description').innerText()).length>0);
 await download(page,'download-budget',folder+'/budget.csv');await download(page,'download-package',folder+'/construction.zip');
 await download(page,'save-workspace',folder+'/workspace.json');
 const csv=await fs.readFile(path.join(out,folder,'budget.csv'),'utf8');assert.ok(csv.includes(edition.key));assert.ok(csv.includes('B4-WOOD'));
 const saved=JSON.parse(await fs.readFile(path.join(out,folder,'workspace.json'),'utf8'));assert.equal(saved.project.id,base.projectId);assert.equal(saved.project.revision,edition.revision);
 await context.close();
}
async function editGeometry(){
 const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block',viewport:{width:1550,height:1100}});
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const page=await context.newPage();page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/bim.html',{waitUntil:'domcontentloaded'});
 await page.locator('[data-select-object]').first().waitFor();
 await page.locator('#file-input').setInputFiles(path.join(source,'baseline','model.json'));
 await page.waitForFunction(()=>document.querySelector('#project-name').value.includes('B4 消防'));
 await page.locator('[data-select-object="B4-RFI1-DETAIL"]').click();
 const input=page.locator('#object-form [name="transverseBores"]'),save=page.locator('#object-form button[type="submit"]');
 const text=base.bores.map(b=>[b.id,b.station,b.offsetZ,b.diameter].join(', ')).join('\n');
 assert.equal(await input.inputValue(),'');await input.fill(text);await save.click();
 await page.waitForFunction(rev=>document.querySelector('#revision-label').textContent==='模型修订 '+rev,base.rows[1].revision);
 await download(page,'save-project','edited.json');
 const edited=JSON.parse(await fs.readFile(path.join(out,'edited.json')));assert.equal(edited.id,base.projectId);
 assert.deepEqual(edited.bim.elements[0].geometry.transverseBores,base.bores);
 await page.locator('#undo').click();assert.equal(await input.inputValue(),'');
 await page.locator('#redo').click();assert.equal(await input.inputValue(),text);
 await page.locator('[data-page="delivery"]').click();await download(page,'export-ifc','edited.ifc');
 await context.close();
 const receiver=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
 await receiver.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const r=await receiver.newPage();r.setDefaultTimeout(45000);r.on('pageerror',e=>errors.push(e.message));
 await r.goto(origin+'/bim.html');await r.locator('[data-select-object]').first().waitFor();
 await r.locator('#file-input').setInputFiles(path.join(out,'edited.json'));
 await r.waitForFunction(()=>document.querySelector('#project-name').value.includes('B4 消防'));
 await r.locator('[data-select-object="B4-RFI1-DETAIL"]').click();assert.equal(await r.locator('[name="transverseBores"]').inputValue(),text);
 await download(r,'save-project','reopened.json');
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(out,'reopened.json'))),edited);
 await receiver.close();
}
try{
 await editGeometry();
 for(const [i,tag] of ['baseline','response'].entries()){
  const folder=path.join(source,tag);
  await check(path.join(folder,'workspace.json'),base.rows[i],tag);
  await check(path.join(out,tag,'workspace.json'),base.rows[i],tag+'-received');
  assert.equal(await fs.readFile(path.join(out,tag,'budget.csv'),'utf8'),await fs.readFile(path.join(out,tag+'-received','budget.csv'),'utf8'));
 }
 assert.deepEqual(errors,[]);await fs.writeFile(path.join(out,'received.json'),JSON.stringify({projectId:base.projectId,secondLibrary:true,geometryInspector:true,undoRedo:true,editedFileRoundTrip:true,twoStageRecomputations:4,engineeringApproved:false},null,2));
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
