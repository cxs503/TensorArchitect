import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {createHash} from 'node:crypto';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const [root,source,out]=process.argv.slice(2).map(n=>path.resolve(n));
await fs.mkdir(out,{recursive:true});
const headers={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
  try{const f=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!f.startsWith(root+path.sep))throw Error('Invalid path');const data=await fs.readFile(f);res.writeHead(200,{'Content-Type':headers[path.extname(f)]||'application/octet-stream'}).end(data);
  }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const hashes={},files=[];
for(const drawing of JSON.parse(await fs.readFile(path.join(source,'index.json')))){
  const name=drawing.name,buffer=await fs.readFile(path.join(source,name));
  hashes[name]=createHash('sha256').update(buffer).digest('hex');assert.equal(hashes[name],drawing.sha256);
  files.push({name,mimeType:'application/dxf',buffer});
}
try{
  const ctx=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'}),page=await ctx.newPage();
  await page.goto(origin+'/native-dwg.html');await page.locator('#dwg-input').setInputFiles(files);
  await page.waitForFunction(()=>!document.querySelector('#convert').disabled,{},{timeout:8000}).catch(async e=>{throw Error(await page.locator('#run-status').innerText()+' / '+await page.locator('#input-summary').innerText()+' / '+e);});
  // Click the same visible stop control a person uses immediately after the
  // first completed result. No conversion, result or file is injected.
  await page.evaluate(()=>{
    const rows=document.querySelector('#results'),observer=new MutationObserver(()=>{
      if([...rows.rows].some(r=>r.cells[1]?.textContent.includes('通过'))){
        observer.disconnect();document.getElementById('cancel').click();
      }
    });observer.observe(rows,{childList:true,subtree:true,characterData:true});
  });
  await page.locator('#convert').click();
  await page.waitForFunction(()=>!document.querySelector('#download').disabled,{},{timeout:60000});
  const status=await page.locator('#run-status').innerText(),rows=await page.locator('#results tr').allTextContents();assert.match(status,/已停止/);
  assert.equal(rows.length,4);assert.equal(rows.filter(row=>row.includes('通过')).length,1);assert.equal(rows.filter(row=>row.includes('取消')).length,3);
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#download').click()]);await download.saveAs(path.join(out,'cancelled-drawings.zip'));
  // A new batch explicitly converts all four drawings for independent comparison.
  await page.locator('#convert').click();await page.waitForFunction(()=>!document.querySelector('#download').disabled&&document.querySelector('#run-status').textContent.includes('处理完成'),{},{timeout:60000});
  const after=await page.locator('#run-status').innerText();assert.match(after,/4 张通过/);
  const [full]=await Promise.all([page.waitForEvent('download'),page.locator('#download').click()]);await full.saveAs(path.join(out,'complete-drawings.zip'));
  await fs.writeFile(path.join(out,'browser-receipt.json'),JSON.stringify({inputs:hashes,partialStatus:status,partialRows:rows,fullStatus:after,professionalAcceptance:false},null,2));
  console.log(status,after);
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
