import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const [repo,original,revised,out]=process.argv.slice(2),root=path.join(repo,'dist');
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const {readBCFArchive}=await import(pathToFileURL(path.join(root,'core/bim-exchange.js')));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
  try{
    const dest=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!dest.startsWith(root+path.sep))throw Error();
    res.writeHead(200,{'Content-Type':mime[path.extname(dest)]??'application/octet-stream'}).end(await fs.readFile(dest));
  }catch{res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port,errors=[];
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  const receipt={browser:browser.version(),versions:{},errors};
  for(const [v,dossier,document,expected] of [['A',path.join(original,'project-intake.zip'),path.join(original,'electrical-received.json'),25],
    ['B',path.join(revised,'revised-intake.zip'),path.join(revised,'revised-received.json'),24]]){
    const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:true});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();page.setDefaultTimeout(55000);
    const timer=setInterval(async()=>{try{console.log('screen',page.url(),await page.locator('#project-model-message,#error-banner,#save-status,#issue-filter').allTextContents());}catch{}},12000);
    page.once('close',()=>clearInterval(timer));page.on('pageerror',e=>errors.push(e.message));
    console.log(v,'recover intake');await page.goto(origin+'/project-intake.html');
    const wait=(selector,text)=>page.waitForFunction(([s,t])=>document.querySelector(s)?.textContent.includes(t),[selector,text]);
    await wait('#intake-notice','项目工具已就绪');
    await page.locator('#archive-file').setInputFiles(dossier);await page.locator('#restore-commit').click();
    await wait('#document-list',v==='A'?'Clinic_Electrical.ifc':'Clinic_Electrical-QA-B.ifc');
    const platform=new URL(page.url()).searchParams.get('platformProject');assert.ok(platform);
    await page.goto(origin+'/bim.html?platformProject='+encodeURIComponent(platform));
    console.log(v,'associate BIM');await page.locator('#project-model-file').setInputFiles(document);
    await page.waitForURL(u=>u.searchParams.has('project'));
    console.log(v,'document opened',page.url());
    await wait('#save-status','已保存');
    await page.waitForFunction(()=>typeof document.querySelector('[data-page="coordination"]')?.onclick==='function');
    await page.locator('[data-page="coordination"]').click();
    const model=JSON.parse(await fs.readFile(document)),issue=model.bim.issues.find(i=>i.id==='CLINIC-ELECTRICAL-CLASS');
    console.log(v,'coordination',await page.locator('#page-coordination').isVisible(),(await page.locator('#issue-list').textContent()).slice(0,100));await wait('#issue-list',issue.title);console.log(v,'issue rendered',await page.locator('#save-status').innerText());
    const pending=page.waitForEvent('download');await page.locator('[data-issue-drawing="'+issue.id+'"]').click();
    console.log(v,'export requested',await page.locator('#error-banner').textContent());const file=await pending;assert.equal(await file.failure(),null);
    const zip=path.join(out,'issue-'+v+'.zip');await file.saveAs(zip);
    const members=await readBCFArchive(new Uint8Array(await fs.readFile(zip)));
    assert.deepEqual([...members.keys()].sort(),['drawing-index.json','issue-plan.dxf','issue-plan.svg','object-register.html']);
    const folder=path.join(out,v);await fs.mkdir(folder,{recursive:true});
    for(const [name,bytes] of members)await fs.writeFile(path.join(folder,name),bytes);
    const index=JSON.parse(await fs.readFile(path.join(folder,'drawing-index.json')));
    assert.equal(index.projectRevision,model.revision);assert.equal(index.projectId,model.id);assert.equal(index.platformProjectId,platform);
    assert.ok(index.documentId&&Number.isInteger(index.savedDocumentRevision));assert.equal(index.issueModifiedAt,issue.modifiedAt);
    assert.deepEqual(index.objects.map(o=>o.objectId),issue.elementIds);assert.equal(index.objects.length,expected);
    const print=await context.newPage();await print.setContent('<style>@page{size:A3 landscape;margin:0}html,body{margin:0}svg{display:block}</style>'+await fs.readFile(path.join(folder,'issue-plan.svg'),'utf8'));
    assert.equal(await print.locator('line[data-role="projection"]').count()>0,true);
    await print.pdf({path:path.join(out,'issue-'+v+'.pdf'),preferCSSPageSize:true,printBackground:true});
    receipt.versions[v]={modelRevision:model.revision,project:model.id,platformProject:platform,issueId:issue.id,
      objects:expected,scale:index.scale,projectionLines:await print.locator('line[data-role="projection"]').count(),
      printedLabels:await print.locator('text[data-role="object-label"]').count(),sourceSHA256:index.sources[0].sha256};
    await context.close();
  }
  assert.deepEqual(errors,[]);await fs.writeFile(path.join(out,'browser.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(receipt);
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
