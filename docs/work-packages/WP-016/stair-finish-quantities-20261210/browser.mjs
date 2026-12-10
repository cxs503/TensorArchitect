/** Accept an existing historical index and a previously issued synthetic two-revision ZIP. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [historical,synthetic,destination]=process.argv.slice(2).map(v=>path.resolve(v));
const dist=path.resolve(import.meta.dirname,'../../../../dist');
const server=createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname.startsWith('/api/')){res.writeHead(200,{'Content-Type':'application/json'});res.end('{"configured":false}');return;}
  const file=path.resolve(dist,'.'+decodeURIComponent(pathname));
  if(!file.startsWith(dist+'/')){res.writeHead(404);res.end();return;}
  try{const body=await fs.readFile(file);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]??'application/octet-stream'});res.end(body);}
  catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const address='http://127.0.0.1:'+server.address().port+'/photo-reconstruction.html';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
async function ready(page){await page.waitForFunction(()=>document.querySelector('#photo-vision-state')?.textContent.includes('在线照片'));}
async function restore(file){
  const ctx=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});const page=await ctx.newPage();
  page.on('dialog',d=>d.accept());page.on('pageerror',err=>errors.push(err.message));
  await page.goto(address);await ready(page);await page.locator('#photo-restore-project').setInputFiles(file);
  await page.locator('#photo-restore-preview').waitFor();
  const nav=page.waitForEvent('load');await page.locator('#photo-restore-commit').click();await nav;await ready(page);
  return page;
}
async function download(page,selector,file){
  const pending=page.waitForEvent('download');await page.locator(selector).click();await (await pending).saveAs(file);
}
async function issue(page,folder){
  const out=path.join(destination,folder);await fs.mkdir(out,{recursive:true});
  await download(page,'#photo-download-takeoff',path.join(out,'takeoff.json'));
  await download(page,'[data-photo-export=obj]',path.join(out,'model.obj'));
  await download(page,'[data-photo-export=dxf]',path.join(out,'drawings.dxf'));
  await download(page,'#photo-download-workspace',path.join(out,'workspace.json'));
  await page.evaluate(()=>window.print=()=>{});await page.locator('#photo-print').click();
  assert.equal(await page.locator('#photo-print-pages section').count(),6);
  await page.pdf({path:path.join(out,'drawings.pdf'),preferCSSPageSize:true,printBackground:true});
  return JSON.parse(await fs.readFile(path.join(out,'takeoff.json')));
}
async function selectRevision(page,label){
  const value=await page.locator('#photo-revision-select option').evaluateAll((options,label)=>options.find(o=>o.textContent.startsWith(label+' ·')).value,label);
  await page.locator('#photo-revision-select').selectOption(value);await page.locator('#photo-restore-revision').click();
}
try{
  const actual=await restore(historical);
  assert.equal(await actual.locator('#photo-evidence-count').innerText(),'0 / 8 张已关联');
  await actual.locator('#photo-drawing-note').fill('依据历史观察索引出具暂定模型量，现场原件待补');
  const original=await issue(actual,'historical-index');
  assert.equal(original.totalAreaM2,16.5);assert.equal(original.projectId,'photo-stair-001');
  assert.ok(original.groups.every(g=>Object.values(g.basis).every(p=>p.status==='assumed')));
  await actual.context().close();
  const page=await restore(synthetic);await page.locator('.photo-revisions summary').click();
  const outputs=[];
  for(const label of ['R01','R02']){await selectRevision(page,label);outputs.push(await issue(page,label));}
  await page.locator('[data-photo-tab=parameters]').click();
  for(const [key,num] of [['riserCount1','15'],['riserCount2','16']])
    await page.locator('[data-parameter-key="'+key+'"] [data-field=value]').fill(num);
  const premature=[];const hear=d=>premature.push(d.suggestedFilename());page.on('download',hear);
  await page.locator('#photo-download-takeoff').click();
  await page.waitForFunction(()=>document.querySelector('#photo-notice').textContent.includes('未应用'));
  page.off('download',hear);assert.deepEqual(premature,[]);
  await page.locator('#photo-parameters-form button[type=submit]').click();
  await page.locator('#photo-drawing-note').fill('合成校验：第一跑 15 级，第二跑 16 级');
  outputs.push(await issue(page,'R03'));
  assert.deepEqual(outputs.map(q=>[q.revision,q.totalAreaM2]),[['R01',16.5],['R02',17.58],['R03',19.02]]);
  await page.reload();await ready(page);await page.locator('.photo-revisions summary').click();await selectRevision(page,'R01');
  const reissued=path.join(destination,'reopened-R01.json');
  await download(page,'#photo-download-takeoff',reissued);
  assert.deepEqual(await fs.readFile(reissued),await fs.readFile(path.join(destination,'R01/takeoff.json')));
  const stale=await page.context().newPage();await stale.goto(page.url());await ready(stale);
  await page.locator('#photo-drawing-note').fill('合成并发校验');await page.locator('#photo-build-drawings').click();
  await page.waitForFunction(()=>!document.querySelector('#photo-notice').textContent.includes('正在保存'));
  const conflicts=[];stale.on('download',d=>conflicts.push(d.suggestedFilename()));
  await stale.locator('#photo-download-takeoff').click();
  await stale.waitForFunction(()=>document.querySelector('#photo-notice').textContent.includes('面层工程量未导出'));
  assert.deepEqual(conflicts,[]);assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(destination,'browser.json'),JSON.stringify({browser:browser.version(),
    historicalModel:{caseId:original.projectId,observationRecords:8,sourceImages:0,measuredParameters:0,modelAreaM2:original.totalAreaM2},
    syntheticRevisions:outputs.map(q=>({revision:q.revision,id:q.sourceRevisionId,sha256:q.sourceSHA256,totalAreaM2:q.totalAreaM2})),
    sameIssueRestoredAfterReload:true,unappliedParametersBlocked:true,staleTabExportBlocked:true,pageErrors:errors,engineeringApproved:false},null,2)+'\n');
  console.log('Historical provisional takeoff and three synthetic issues reopened, exported and printed.');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
