import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [repo,dir,phase]=process.argv.slice(2);
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const root=path.resolve(repo,'dist');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
  try {
    const file=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!file.startsWith(root+path.sep))throw Error('invalid path');
    const bytes=await fs.readFile(file);
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream'}).end(bytes);
  }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await context.newPage();page.setDefaultTimeout(150000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const waitText=(sel,s)=>page.waitForFunction(([sel,s])=>document.querySelector(sel)?.textContent.includes(s),[sel,s]);
  const download=async(button,file)=>{const wait=page.waitForEvent('download');await page.locator(button).click();const item=await wait;assert.equal(await item.failure(),null);await item.saveAs(path.join(dir,file));};
  const receipt={browser:browser.version(),phase};
  if(phase==='intake'){
    const ifcs=JSON.parse(await fs.readFile(path.join(dir,'sources.json'),'utf8')).map(s=>s.file);
    const names=[...ifcs,'2013-10-09-Clinic-Design-v14-WORKING-01.xlsx','2013-10-09-Clinic-Handover-v14.xlsx'];
    await page.goto(origin+'/project-intake.html');await waitText('#intake-notice','项目工具已就绪');
    await page.locator('#new-project-name').fill('诊所五专业 IFC 与 COBie 移交核对');
    await page.locator('#project-create button[type="submit"]').click();
    await page.waitForURL(url=>url.searchParams.has('platformProject'));
    await page.locator('#file-role').selectOption('other');await page.locator('#file-source').fill('BSI (2020), Medical-Dental Test Files');
    await page.locator('#source-files').setInputFiles(names.map(n=>path.join(dir,n)));
    await page.locator('#file-form button[type="submit"]').click();
    await waitText('#document-list',names.at(-1));
    receipt.project=new URL(page.url()).searchParams.get('platformProject');receipt.originals=await page.locator('[data-download-source]').count();assert.equal(receipt.originals,7);
    await page.reload();await waitText('#document-list',names.at(-1));assert.equal(await page.locator('[data-download-source]').count(),7);
    await download('#export-archive','project-intake.zip');
  }else if(phase==='electrical'){
    await page.goto(origin+'/bim.html');await page.locator('[data-page="federation"]').click();
    await page.locator('#reference-geometry-guids').fill(await fs.readFile(path.join(dir,'selection.txt'),'utf8'));
    await page.locator('#reference-file').setInputFiles(path.join(dir,'Clinic_Electrical.ifc'));
    await page.waitForFunction(()=>document.querySelector('#reference-progress')?.textContent.includes('已导入')||!document.querySelector('#error-banner').hidden);
    assert.match(await page.locator('#reference-progress').innerText(),/已导入/,await page.locator('#error-banner').innerText());
    await waitText('#save-status','已保存');const guid='3mlsJvN5541AmnAA2SD4t5';
    await page.locator('#page-federation [name="search"]').fill(guid);
    await waitText('#reference-elements',guid);await download('#save-project','electrical-project.json');
    receipt.modelDocument=new URL(page.url()).searchParams.get('project');
  }else if(phase==='receive'){
    await page.goto(origin+'/project-intake.html');await waitText('#intake-notice','项目工具已就绪');
    await page.locator('#archive-file').setInputFiles(path.join(dir,'project-intake.zip'));
    await page.locator('#restore-commit').click();
    await waitText('#document-list','Clinic_Electrical.ifc');
    const projectId=new URL(page.url()).searchParams.get('platformProject');assert.ok(projectId);
    await page.locator('#file-role').selectOption('other');await page.locator('#file-source').fill('工作台原件的 COBie / IFC 离线逐行复核');
    await page.locator('#source-files').setInputFiles(path.join(dir,'component-review.json'));
    await page.locator('#file-form button[type="submit"]').click();await waitText('#document-list','component-review.json');
    assert.equal(await page.locator('[data-download-source]').count(),8);
    await download('#export-archive','project-received.zip');
    await page.goto(origin+'/bim.html?platformProject='+encodeURIComponent(projectId));
    await page.locator('#project-model-file').setInputFiles(path.join(dir,'electrical-project.json'));
    await page.locator('[data-page="federation"]').click();
    await waitText('#reference-models','25 项');assert.equal(new URL(page.url()).searchParams.get('platformProject'),projectId);
    const guids=(await fs.readFile(path.join(dir,'selection.txt'),'utf8')).trim().split(/\s+/);
    for(const guid of guids){
      await page.locator('#page-federation [name="search"]').fill(guid);
      await waitText('#reference-elements',guid);
    }
    await page.locator('#file-input').setInputFiles(path.join(dir,'electrical-class.bcfzip'));
    await waitText('#import-report','electrical-class.bcfzip · 导入完成');
    await page.locator('[data-page="coordination"]').click();await waitText('#issue-list','核对电气清单中 25 个设备');
    await waitText('#save-status','已保存');
    await page.reload();await page.locator('[data-page="coordination"]').click();await waitText('#issue-list','核对电气清单中 25 个设备');
    assert.equal(new URL(page.url()).searchParams.get('platformProject'),projectId);
    await download('#save-project','electrical-received.json');
    const project=JSON.parse(await fs.readFile(path.join(dir,'electrical-received.json'),'utf8'));
    const [model]=project.bim.federation.models, issue=project.bim.issues.find(i=>i.title.includes('25 个设备'));
    assert.deepEqual(issue.elementIds.map(id=>model.elements.find(e=>('IFCREF:'+model.id+':'+e.expressId)===id)?.guid).sort(),guids.sort());
    assert.equal(issue.status,'open');
    receipt.project=projectId;receipt.products=model.elements.length;receipt.meshes=model.elements.filter(e=>e.mesh).length;
    receipt.deferred=model.elements.filter(e=>e.geometryStatus==='outside-selection').length;
    receipt.issueObjects=issue.elementIds.length;receipt.issueStatus=issue.status;
  }else throw Error('unknown phase');
  assert.deepEqual(errors,[]);receipt.errors=errors;
  await fs.writeFile(path.join(dir,phase+'-browser.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(receipt);
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
