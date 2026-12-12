import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const [dist,folder]=process.argv.slice(2).map(p=>path.resolve(p));
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const mime={'.html':'text/html','.wasm':'application/wasm','.js':'text/javascript','.json':'application/json','.css':'text/css'};
const server=http.createServer(async(req,res)=>{try{const p=path.resolve(dist,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(dist+'/'))throw Error();res.writeHead(200,{'Content-Type':mime[path.extname(p)]||'application/octet-stream'}).end(await fs.readFile(p));}catch{res.end();}});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
const results=[];
try{
 for(const version of ['r3','r4','received']){
  for(const name of ['production','cad-batch-001']){
   const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});const page=await context.newPage();
   await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
   const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/native-dwg.html');
   await page.locator('#dwg-input').setInputFiles(path.join(folder,version,name+'.zip'));await page.locator('#convert:enabled').click();
   await page.waitForFunction(()=>document.querySelector('#run-status')?.textContent.includes('处理完成'),{},{timeout:180000});
   const status=await page.locator('#run-status').innerText(),rows=await page.locator('#results tr').allTextContents();
   assert.match(status,/5 张通过，0 张未交付/,JSON.stringify(rows));assert.deepEqual(errors,[]);
   const [dl]=await Promise.all([page.waitForEvent('download'),page.locator('#download').click()]);
   await dl.saveAs(path.join(folder,version,name+'-DWG.zip'));results.push({version,name,status,rows});await context.close();
   await fs.writeFile(path.join(folder,'browser.json'),JSON.stringify({browser:browser.version(),results},null,2));
  }
 }
}finally{await browser.close();server.closeAllConnections();await new Promise(ok=>server.close(ok));}
