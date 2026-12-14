/** Receive the prior seven-file source archive, issue the offline review and restore the result. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [baseline,om,output]=process.argv.slice(2).map(p=>path.resolve(p));
const root=path.resolve(import.meta.dirname,'../../../../dist');
await fs.mkdir(output,{recursive:true});
const server=http.createServer(async(req,res)=>{
  try{const name=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!name.startsWith(root+'/'))throw Error();
    const body=await fs.readFile(name);
    res.writeHead(200,{'Content-Type':({'.js':'text/javascript','.html':'text/html','.css':'text/css','.wasm':'application/wasm','.zip':'application/zip'})[path.extname(name)]??'application/octet-stream'}).end(body);
  }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port+'/project-intake.html';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
async function fresh(){
  const ctx=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  const page=await ctx.newPage();page.setDefaultTimeout(90000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url);await page.waitForFunction(()=>document.querySelector('#intake-notice')?.textContent.includes('项目工具已就绪'));return page;
}
async function download(page,selector,name){
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);await file.saveAs(path.join(output,name));
}
async function restore(page,file,count){
  await page.locator('#archive-file').setInputFiles(file);
  await page.locator('#restore-commit:enabled').waitFor();assert.equal(await page.locator('[data-download-source]').count(),0);
  await page.locator('#restore-commit').click();
  await page.waitForFunction(n=>document.querySelectorAll('[data-download-source]').length===n,count);
  await page.waitForFunction(()=>document.querySelector('#intake-notice')?.textContent.includes('恢复') && document.querySelector('#restore-preview').hidden);
}
try{
  const sender=await fresh();
  await download(sender,'#intake-empty a[href$="TensorArchitect-project-tools.zip"]','project-tools.zip');
  execFileSync(process.env.PYTHON||'python',['-B',path.join(import.meta.dirname,'prepare.py'),baseline,om,output],{stdio:'inherit'});
  await restore(sender,baseline,7);
  const incoming=['document-review.json','V2-SD-05-1stFloorHotWaterRiserDiagram.pdf','V2-SD-05-2ndFloorHotWaterRiserDiagram.pdf'];
  await sender.locator('#file-role').selectOption('other');
  await sender.locator('#file-source').fill('公开诊所运维资料与逐行原件技术核对');
  await sender.locator('#source-files').setInputFiles(incoming.map(n=>path.join(output,n)));
  await sender.locator('#file-form button[type=submit]').click();
  await sender.waitForFunction(()=>document.querySelectorAll('[data-download-source]').length===10);
  await download(sender,'#export-archive','received-project.zip');await sender.context().close();
  const receiver=await fresh();await restore(receiver,path.join(output,'received-project.zip'),10);
  await receiver.reload();await receiver.waitForFunction(()=>document.querySelectorAll('[data-download-source]').length===10);
  for(const name of incoming)assert.ok((await receiver.locator('#document-list').innerText()).includes(name));
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(output,'browser.json'),JSON.stringify({browser:browser.version(),baselineSourceFiles:7,
    receivedSourceFiles:10,secondLibraryRestored:true,reloaded:true,received:incoming,pageErrors:errors,professionalReceipt:false},null,2)+'\n');
  console.log('Restored ten original and derived project files in a fresh project library.');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
