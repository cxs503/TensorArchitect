/** Independent Chromium acceptance with a fresh origin and public synthetic local data. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url)),dist=path.join(root,'dist');
const args=process.argv.slice(2);
if(args.length!==2||args[0]!=='--output')throw Error('Usage: node scripts/validate-project-facade.mjs --output receipt.json');
const target=path.resolve(args[1]), checks=[], failures=[], publicWrites=[];
const report={startedAt:new Date().toISOString(),scope:'Browser-local facade project drafts, public synthetic data',checks,failures,publicWrites,engineeringApproved:false};
const types={'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json'};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(req.method!=='GET'){publicWrites.push(req.method);res.writeHead(405).end();return;}
  if(url.pathname==='/seed'){res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Local fixtures</title>');return;}
  const file=path.resolve(dist,'.'+url.pathname);
  if(!file.startsWith(dist+path.sep)){res.writeHead(404).end();return;}
  try{const data=await readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]??'application/octet-stream'}).end(data);}
  catch{res.writeHead(404).end();}
});
let browser;
try{
  await new Promise((ok,bad)=>{server.once('error',bad);server.listen(0,'127.0.0.1',ok);});
  const origin='http://127.0.0.1:'+server.address().port;
  const entry=process.env.NATIVE_PLAYWRIGHT_ENTRY;
  const {chromium}=await import(entry?pathToFileURL(entry).href:'playwright');
  const launch={headless:true,executablePath:process.env.NATIVE_CHROMIUM_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']};
  if(process.env.NATIVE_CHROMIUM_MODULE){
    const {default:installed}=await import(pathToFileURL(process.env.NATIVE_CHROMIUM_MODULE).href);
    launch.executablePath=await installed.executablePath();
    launch.args=installed.args;
  }
  browser=await chromium.launch(launch);
  report.browser=browser.version();
  const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')||r.request().url().startsWith('blob:')?r.continue():r.abort());
  const open=async()=>{const p=await context.newPage();p.on('pageerror',err=>failures.push(err.message));return p;};
  const seed=await open();await seed.goto(origin+'/seed');
  const {a,b,raw,legacy}=await seed.evaluate(async()=>{
    const lib=await(await import('/core/project/browser-context.js')).getPlatformLibrary();
    const {createFacadeProject}=await import('/core/facade-io.js');
    const one=await lib.create({name:'合成同名项目'}),two=await lib.create({name:'合成同名项目'});
    const legacy=createFacadeProject();legacy.name='原先独立的合成立面';legacy.current.name=legacy.name;
    legacy.saved.push({id:'fixture-v1',name:'已存版本',scene:legacy.current,design:legacy.currentDesign,createdAt:legacy.updatedAt});
    const raw='  '+JSON.stringify(legacy,null,2)+'\n';
    localStorage.setItem('tensorarchitect.facade.project.v2',raw);
    return {a:one.id,b:two.id,raw,legacy};
  });
  async function snap(id){return seed.evaluate(async id=>(await(await import('/core/project/browser-context.js')).getPlatformLibrary()).getWorkspace(id,'facade'),id);}
  const url=id=>origin+'/facade.html?platformProject='+id;
  const one=await open(),two=await open();await Promise.all([one.goto(url(a)),two.goto(url(b))]);
  for(const p of [one,two]){await p.locator('#facade-example').waitFor();assert.equal(await p.locator('#main').isVisible(),false);}
  assert.equal(await snap(a),null);assert.equal(await snap(b),null);
  checks.push('Two same-name projects start empty without reading the old draft into either project.');
  await one.click('#facade-preview-old');await one.click('#facade-cancel-old');assert.equal(await snap(a),null);
  await one.click('#facade-preview-old');assert.match(await one.locator('#facade-restore-preview').textContent(),/1 个已存版本/);
  await one.click('#facade-apply-old');await one.waitForFunction(n=>document.getElementById('project-name').value===n,legacy.name);
  assert.equal((await snap(a)).payload.legacyOriginal,raw);
  assert.deepEqual((await snap(a)).payload.project.saved[0].scene,legacy.saved[0].scene);
  await one.click('#facade-preview-old');assert.equal(await one.locator('#facade-apply-old').isDisabled(),true);await one.click('#facade-cancel-old');
  assert.equal((await snap(a)).revision,1);
  const sourceDownload=one.waitForEvent('download');await one.click('#facade-export-bound');
  assert.equal(await readFile(await (await sourceDownload).path(),'utf8'),raw);
  checks.push('Preview/cancel leaves storage intact; explicit restoration preserves exact original text and a saved facade version; replay does not overwrite edits.');
  await two.click('#facade-example');await two.waitForFunction(()=>document.getElementById('save-status').textContent.includes('修订 1'));
  async function rename(p,name){await p.locator('#project-name').fill(name);await p.locator('#project-name').press('Tab');}
  await rename(two,'B · 立面');await two.waitForFunction(()=>document.getElementById('save-status').textContent.includes('修订 2'));
  assert.equal((await snap(b)).payload.project.name,'B · 立面');assert.equal((await snap(a)).payload.project.name,legacy.name);
  await Promise.all([one.reload(),two.reload()]);
  await one.waitForFunction(n=>document.getElementById('project-name').value===n,legacy.name);
  await two.waitForFunction(()=>document.getElementById('project-name').value==='B · 立面');
  checks.push('Independent project draft names and revisions survive a real browser reload without cross-adoption.');
  const stale=await open();await stale.goto(url(a));await stale.waitForFunction(n=>document.getElementById('project-name').value===n,legacy.name);
  await rename(one,'A · 新修订');await one.waitForFunction(()=>document.getElementById('save-status').textContent.includes('修订 2'));
  await rename(stale,'A · 冲突草稿');await stale.waitForFunction(()=>document.getElementById('save-status').textContent.includes('未保存'));
  const staleURL=stale.url();await stale.locator('a[data-project-list]').click();
  await stale.locator('#platform-project-error').waitFor();assert.equal(stale.url(),staleURL);
  assert.equal(await stale.locator('#project-name').inputValue(),'A · 冲突草稿');assert.equal((await snap(a)).payload.project.name,'A · 新修订');
  assert.equal((await snap(a)).payload.legacyOriginal,raw);
  assert.equal(await seed.evaluate(()=>localStorage.getItem('tensorarchitect.facade.project.v2')),raw);
  checks.push('A stale tab cannot overwrite the newer revision or leave through project navigation; its edited name and the unmodified legacy source remain available.');
  const backup=stale.waitForEvent('download');await stale.click('#project-export-btn');
  const download=await backup;assert.equal(JSON.parse(await readFile(await download.path(),'utf8')).name,'A · 冲突草稿');
  const direct=await open();await direct.goto(origin+'/facade.html');await direct.waitForFunction(n=>document.getElementById('project-name').value===n,legacy.name);
  assert.equal(await seed.evaluate(()=>localStorage.getItem('tensorarchitect.facade.project.v2')),raw);
  const preservedB=await snap(b);
  await two.click('#facade-preview-old');
  await seed.evaluate(()=>localStorage.setItem('tensorarchitect.facade.project.v2','{invalid raw'));
  await two.click('#facade-apply-old');
  await two.waitForFunction(()=>document.getElementById('facade-context-status').textContent.includes('重新预览'));
  assert.equal((await snap(b)).sha256,preservedB.sha256);
  await two.click('#facade-preview-old');
  assert.equal(await two.locator('#facade-restore-dialog').isVisible(),false);
  const brokenDownload=two.waitForEvent('download');await two.click('#facade-export-old');
  assert.equal(await readFile(await (await brokenDownload).path(),'utf8'),'{invalid raw');
  assert.equal((await snap(b)).revision,preservedB.revision);
  await seed.evaluate(raw=>localStorage.setItem('tensorarchitect.facade.project.v2',raw),raw);
  checks.push('A changed legacy source invalidates its preview, and malformed source text remains downloadable without overwriting either project.');
  await two.locator('#platform-project-picker').selectOption(a);
  await two.waitForURL(href=>href.pathname.endsWith('/index.html')&&href.searchParams.get('platformProject')===a);
  assert.equal((await snap(b)).revision,preservedB.revision);
  checks.push('The project picker permits a clean switch to the chosen same-name project and leaves the previous project revision intact.');
  const invalid=await open();await invalid.goto(url('missing-project'));await invalid.waitForFunction(()=>document.getElementById('facade-context-status').textContent.includes('不存在'));
  assert.equal(await invalid.locator('#main').isVisible(),false);
  checks.push('Conflicted edits can be backed up as JSON, the standalone legacy entrance remains usable, and an unknown project cannot open another draft.');
  assert.deepEqual(failures,[]);assert.deepEqual(publicWrites,[]);
  report.status='passed';
}catch(error){report.status='failed';report.error=error.stack;throw error;}
finally{
  report.finishedAt=new Date().toISOString();
  report.hashes=Object.fromEntries(await Promise.all(['dist/facade.html','dist/studio.js','dist/core/project-migration/facade-draft.js','scripts/validate-project-facade.mjs'].map(async n=>[n,createHash('sha256').update(await readFile(path.join(root,n))).digest('hex')])));
  await mkdir(path.dirname(target),{recursive:true});await writeFile(target,JSON.stringify(report,null,2)+'\n');
  await browser?.close();server.closeAllConnections();await new Promise(ok=>server.close(ok));
}
