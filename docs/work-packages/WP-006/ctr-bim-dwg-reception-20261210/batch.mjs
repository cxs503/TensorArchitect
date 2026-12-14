import {exportBimDrawingDXF} from '../../../../dist/core/bim-drawings.js';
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
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const files=[],editions=[];
try{
  for(const edition of ['a','b','c','d']){
    const folder=path.join(source,edition);
    const stage=JSON.parse(await fs.readFile(path.join(folder,'stage.json')));
    const modelBytes=await fs.readFile(path.join(folder,'model.json')),model=JSON.parse(modelBytes);
    const view=JSON.parse(await fs.readFile(path.join(folder,'section-view.json')));
    assert.equal(hash(modelBytes),stage.files.find(f=>f.name==='model.json').sha256);
    const original=await fs.readFile(path.join(folder,'section.dxf'));
    assert.equal(hash(original),stage.files.find(f=>f.name==='section.dxf').sha256);
    const {kind,axis,levelId,position,preferredScale}=view.view;
    const drawing=exportBimDrawingDXF(model,{kind,axis,levelId,position,scale:preferredScale,title:view.title,objectIds:view.objects});
    assert.deepEqual(Buffer.from(drawing),original);assert.equal(model.id,stage.projectId);assert.equal(model.revision,stage.modelRevision);
    const name='CTR-'+edition.toUpperCase()+'-model-r'+model.revision+'.dxf';
    files.push({name,mimeType:'application/dxf',buffer:original});
    editions.push({edition,name,projectId:stage.projectId,sourceRevision:stage.dossierSourceRevision,modelRevision:stage.modelRevision,modelSHA256:hash(modelBytes),sourceSHA256:hash(original),viewId:view.id,sourceDocuments:stage.inputs});
  }
  const page=await browser.newPage({acceptDownloads:true,serviceWorkers:'block'});
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(origin+'/native-dwg.html');await page.locator('#dwg-input').setInputFiles(files);
  await page.locator('#convert:enabled').click({timeout:15000});
  await page.waitForFunction(()=>document.querySelector('#run-status')?.textContent.includes('处理完成'),{},{timeout:150000});
  const status=await page.locator('#run-status').innerText(),rows=await page.locator('#results tr').allTextContents();
  assert.match(status,/4 张通过，0 张未交付/,JSON.stringify(rows));assert.deepEqual(errors,[]);
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#download').click()]);
  const output=path.join(out,'CTR-native-DWG.zip');await download.saveAs(output);
  await fs.writeFile(path.join(out,'browser.json'),JSON.stringify({status,rows,editions,archiveSHA256:hash(await fs.readFile(output)),browser:browser.version(),professionalSignoff:false},null,2));
  console.log(status);
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
