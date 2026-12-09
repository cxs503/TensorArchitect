#!/usr/bin/env node
/** Prepared WP-002 production smoke. Requires explicit --run and final release inputs.
 * Network: same-origin GET/HEAD only. Mutations and service-worker registration denied.
 * State: new Chromium process + fresh context; public synthetic local IndexedDB only.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const args=process.argv.slice(2);
const option=name=>{const index=args.indexOf(name);return index<0?null:args[index+1];};
if(args.includes('--help')){
  console.log('node /tmp/tensorarchitect-project-production-smoke.mjs --run --origin HTTPS_ORIGIN --version VERSION --source SOURCE_REVISION --assets-root FINAL_ASSETS_DIRECTORY --output REPORT_DIRECTORY');
  console.log('Optional env: ARCHITECT_PLAYWRIGHT_ENTRY, ARCHITECT_CHROMIUM_PATH, CHROMIUM_MODULE, HTTPS_PROXY. No network is accessed without --run.');
  process.exit(0);
}
if(!args.includes('--run'))throw new Error('Prepared only: --run and the final release inputs are required.');
for(const name of ['--origin','--version','--source','--assets-root','--output'])if(!option(name)||option(name).startsWith('--'))throw new Error('Missing '+name);
const target=new URL(option('--origin'));assert.equal(target.protocol,'https:','Production smoke expects an explicitly supplied HTTPS origin');
const origin=target.origin,expectedVersion=option('--version'),expectedSource=option('--source'),assetsRoot=path.resolve(option('--assets-root')),output=path.resolve(option('--output'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const assetNames=['index.html','project-shell.js','project-shell.css','core/project/browser-context.js','core/platform-project.js','core/project/platform-schema.js','core/project/platform-storage.js','core/building-library.js','engineering.html','engineering-ui.js','core/engineering-delivery.js','facade.html','studio.js'];
let expectedAssets;
const report={format:'tensorarchitect-project-production-smoke',schemaVersion:1,workPackage:'WP-002',startedAt:new Date().toISOString(),origin,expectedVersion,expectedSource,scope:'Deployed UI, local-only project continuity, and visible source-distribution links; public synthetic local inputs; no external model calls, cloud workspace saves, task submissions or professional verification',freshBrowserContext:true,modelInvoked:false,productionCloudWrites:0,professionalVerification:false,checks:[],pageErrors:[],dialogs:[],blockedMutations:[],blockedExternalRequests:[],requests:[]};
let browser,page,failed=false;
const moduleURL=value=>value.startsWith('/')?pathToFileURL(value).href:value;
async function check(name,fn){const started=Date.now();try{const details=await fn();report.checks.push({name,status:'passed',durationMs:Date.now()-started,...details});console.log(JSON.stringify({name,status:'passed'}));}catch(error){report.checks.push({name,status:'failed',durationMs:Date.now()-started,error:error.stack??String(error)});throw error;}}
function observePage(observed){
  observed.setDefaultTimeout(20000);observed.setDefaultNavigationTimeout(45000);
  observed.on('pageerror',error=>report.pageErrors.push({url:observed.url(),message:error.message}));
  observed.on('dialog',async dialog=>{report.dialogs.push({url:observed.url(),type:dialog.type(),message:dialog.message()});await dialog.dismiss();});
}
const projectId=()=>new URL(page.url()).searchParams.get('platformProject');
const displayName='公开合成 · WP-002 生产页面本机验证';
// Navigation milestones are only the start of readiness: the shell and each
// workspace restore asynchronously from IndexedDB after DOMContentLoaded.
async function shellReady(id,{overview=false}={}){
  await page.waitForFunction(({id,overview,name})=>{
    const links=[...document.querySelectorAll('[data-project-area]')];
    return new URL(location.href).searchParams.get('platformProject')===id&&
      document.getElementById('platform-project-picker')?.value===id&&
      document.getElementById('platform-project-error')?.hidden&&
      links.length===6&&links.every(link=>new URL(link.href).searchParams.get('platformProject')===id)&&
      (!overview||(document.getElementById('platform-project-overview')?.dataset.projectId===id&&
        document.getElementById('platform-overview-title')?.textContent===name));
  },{id,overview,name:displayName});
}
async function createProject(){
  const previous=projectId();await page.locator('#platform-project-new').click();await page.locator('#platform-project-name').fill(displayName);await page.locator('#platform-project-stage').selectOption('S2');await page.locator('#platform-project-create button[type="submit"]').click();
  await page.waitForURL(url=>url.pathname==='/index.html'&&!!url.searchParams.get('platformProject')&&url.searchParams.get('platformProject')!==previous,{waitUntil:'domcontentloaded'});
  const id=projectId();await shellReady(id,{overview:true});return id;
}
async function openEngineering(id,expected={}){
  await shellReady(id,{overview:true});
  await page.locator('[data-project-area="tasks"]').click();await page.waitForURL(url=>url.pathname==='/design-production.html'&&url.searchParams.get('platformProject')===id,{waitUntil:'domcontentloaded'});
  await shellReady(id);
  // The intermediary page has its own asynchronous canonical workspace load.
  // These synthetic projects have no production input or model attached.
  await page.waitForFunction(name=>document.getElementById('production-name')?.textContent===name&&
    document.getElementById('production-error')?.hidden&&
    !document.getElementById('production-notice')?.hidden&&
    (document.getElementById('production-notice')?.textContent??'').startsWith('已进入“'+name+'”。'),displayName);
  await page.locator('.project-tools-nav a').filter({hasText:'工程计算工作区'}).click();await page.waitForURL(url=>url.pathname==='/engineering.html'&&url.searchParams.get('platformProject')===id,{waitUntil:'domcontentloaded'});
  await engineeringReady(id,expected);
}
async function engineeringReady(id,{basis='',jobs='[]',snapshot=null}={}){
  await shellReady(id);
  await page.waitForFunction(({id,basis,jobs,revision,name})=>{
    const save=document.getElementById('engineering-save-status'),notice=document.getElementById('engineering-notice'),error=document.getElementById('engineering-error');
    return new URL(location.href).searchParams.get('platformProject')===id&&
      document.getElementById('platform-project-picker')?.value===id&&error?.hidden&&
      document.getElementById('engineering-basis-source')?.value===basis&&
      document.getElementById('engineering-jobs-json')?.value===jobs&&
      (revision===null?(!notice?.hidden&&(notice?.textContent??'').startsWith('已进入“'+name+'”工程工作区。')):
        save?.textContent==='已恢复本项目工程工作 · 修订 '+revision);
  },{id,basis,jobs,revision:snapshot?.revision??null,name:displayName});
  if(snapshot)await waitForSnapshot(id,{basis,jobs,revision:snapshot.revision,sha256:snapshot.sha256});
  else assert.equal(await localSnapshot(id),null,'A fresh project must have no inherited engineering snapshot');
}
async function saveEngineering(basis,jobs){
  const id=projectId(),previous=await localSnapshot(id);
  await page.locator('#engineering-basis-source').fill(basis);await page.locator('#engineering-jobs-json').fill(jobs);await page.locator('#engineering-save').click();
  // An old "saved" label is insufficient: require this exact draft in a newer
  // validated canonical snapshot before accepting the matching UI revision.
  const saved=await waitForSnapshot(id,{basis,jobs,afterRevision:previous?.revision??0});
  const expected={id,basis,jobs,revision:saved.revision};
  try{
    // State polling does not depend on compositor/requestAnimationFrame ticks.
    // The exact identity, content, revision, and error predicates stay unchanged.
    await page.waitForFunction(({id,basis,jobs,revision})=>
      new URL(location.href).searchParams.get('platformProject')===id&&
      document.getElementById('platform-project-picker')?.value===id&&
      document.getElementById('engineering-basis-source')?.value===basis&&
      document.getElementById('engineering-jobs-json')?.value===jobs&&
      document.getElementById('engineering-save-status')?.textContent==='已保存本项目工程工作 · 修订 '+revision+'，包含未应用的输入草稿。'&&
      document.getElementById('engineering-error')?.hidden,expected,{polling:100});
  }catch(error){
    report.saveWaitFailure=await page.evaluate(expected=>{
      const actual={id:new URL(location.href).searchParams.get('platformProject'),picker:document.getElementById('platform-project-picker')?.value,basis:document.getElementById('engineering-basis-source')?.value,jobs:document.getElementById('engineering-jobs-json')?.value,status:document.getElementById('engineering-save-status')?.textContent,errorHidden:document.getElementById('engineering-error')?.hidden};
      return {expected,actual,matches:{id:actual.id===expected.id,picker:actual.picker===expected.id,basis:actual.basis===expected.basis,jobs:actual.jobs===expected.jobs,status:actual.status==='已保存本项目工程工作 · 修订 '+expected.revision+'，包含未应用的输入草稿。',errorHidden:actual.errorHidden===true}};
    },expected);throw error;
  }
  return saved;
}
async function localSnapshot(id){return page.evaluate(async project=>{const {openPlatformProjectLibrary}=await import('/core/platform-project.js');const library=await openPlatformProjectLibrary();try{return await library.getWorkspace(project,'engineering');}finally{library.close();}},id);}
async function waitForSnapshot(id,expected){
  // This runtime can accept an async waitForFunction predicate's Promise before
  // its false result is resolved. Await each IndexedDB read outside that API,
  // so only an actual validated record, never a truthy Promise, ends the wait.
  const deadline=Date.now()+20000;
  while(Date.now()<deadline){
    const record=await page.evaluate(async({id,basis,jobs,revision,afterRevision,sha256})=>{
      const {openPlatformProjectLibrary}=await import('/core/platform-project.js'),library=await openPlatformProjectLibrary();
      try{
        const record=await library.getWorkspace(id,'engineering');
        if(!record||record.projectId!==id||record.kind!=='engineering'||
          record.payload?.draft?.basisSource!==basis||record.payload?.draft?.jobs!==jobs||
          (revision!==undefined&&record.revision!==revision)||
          (afterRevision!==undefined&&record.revision<=afterRevision)||
          (sha256!==undefined&&record.sha256!==sha256))return false;
        return record;
      }finally{library.close();}
    },{id,...expected});
    if(record){assert.ok(Number.isSafeInteger(record.revision)&&record.revision>0,'Snapshot wait must return an actual versioned record');return record;}
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  throw new Error('Timed out awaiting the actual engineering snapshot contents and revision for '+id);
}

try{
  expectedAssets=Object.fromEntries(assetNames.map(name=>{const bytes=fs.readFileSync(path.join(assetsRoot,name));return [name,{sha256:hash(bytes),bytes:bytes.length}];}));
  const {chromium}=await import(moduleURL(process.env.ARCHITECT_PLAYWRIGHT_ENTRY??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  const {default:runtime}=await import(moduleURL(process.env.CHROMIUM_MODULE??'/tmp/tensorarchitect-browser/node_modules/@sparticuz/chromium/build/index.js'));
  const launch={headless:true,executablePath:process.env.ARCHITECT_CHROMIUM_PATH??'/tmp/chromium',args:runtime.args};
  if(process.env.HTTPS_PROXY){const proxy=new URL(process.env.HTTPS_PROXY);launch.proxy={server:proxy.protocol+'//'+proxy.host};if(proxy.username)launch.proxy.username=decodeURIComponent(proxy.username);if(proxy.password)launch.proxy.password=decodeURIComponent(proxy.password);}
  browser=await chromium.launch(launch);report.browserVersion=browser.version();
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  // Safe in opaque sandbox iframes, unlike the injected navigator getter used
  // by some Playwright versions' serviceWorkers:block option.
  await context.addInitScript(()=>{try{const serviceWorker=navigator.serviceWorker;if(serviceWorker)Object.defineProperty(serviceWorker,'register',{value:()=>Promise.reject(new Error('Service-worker registration disabled by read-only smoke')),configurable:false});}catch{}});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),entry={method:request.method(),origin:url.origin,path:url.pathname};
    if(!['GET','HEAD'].includes(request.method())){report.blockedMutations.push(entry);return route.abort('blockedbyclient');}
    if(url.origin!==origin){report.blockedExternalRequests.push(entry);return route.abort('blockedbyclient');}
    report.requests.push(entry);return route.continue();
  });
  page=await context.newPage();observePage(page);
  await page.goto(origin+'/engineering.html',{waitUntil:'domcontentloaded'});await page.locator('#engineering-discipline-inputs input').first().waitFor();

  await check('Exact deployed release and application bytes match the final reviewed artifact',async()=>{
    const build=await page.evaluate(async()=>{const response=await fetch('/build-info.json',{cache:'no-store'});if(!response.ok)throw new Error('Build identity unavailable: '+response.status);return response.json();});
    assert.equal(build.version,expectedVersion);assert.equal(build.sourceRevision,expectedSource);
    const bytes=await page.evaluate(async names=>Promise.all(names.map(async name=>{const response=await fetch('/'+name,{cache:'no-store'});if(!response.ok)throw new Error(name+': HTTP '+response.status);const body=await response.arrayBuffer(),digest=await crypto.subtle.digest('SHA-256',body);return {name,sha256:Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,'0')).join(''),bytes:body.byteLength};})),assetNames);
    for(const row of bytes)assert.deepEqual({sha256:row.sha256,bytes:row.bytes},expectedAssets[row.name],row.name+' differs from final artifact');
    report.release={version:build.version,sourceRevision:build.sourceRevision,releaseId:build.releaseId,sourceContentSHA256:build.sourceContentSHA256};return {assets:bytes};
  });

  let first,second;
  await check('A project created through the UI keeps its ID in all six work-area links',async()=>{
    first=await createProject();
    await page.waitForFunction(id=>{const links=[...document.querySelectorAll('[data-project-area]')];return links.length===6&&links.every(link=>new URL(link.href).searchParams.get('platformProject')===id);},first);
    const links=await page.locator('[data-project-area]').evaluateAll(nodes=>nodes.map(node=>({area:node.dataset.projectArea,path:new URL(node.href).pathname,hash:new URL(node.href).hash,projectId:new URL(node.href).searchParams.get('platformProject')})));
    assert.deepEqual(links.map(link=>link.area),['overview','sources','model','tasks','review','delivery']);assert.ok(links.every(link=>link.projectId===first));return {projectId:first,links};
  });

  const basisA='公开合成本机草稿 A：只核验保存与恢复，不执行任何设计任务。',jobsA='[\n  {"id":"PUBLIC-SYNTHETIC-A", "input":';
  let savedA,workflowFailure=null;
  try{
  await check('Legacy engineering retains an unapplied invalid JSON draft across page navigation and refresh',async()=>{
    await openEngineering(first);const saved=savedA=await saveEngineering(basisA,jobsA);assert.equal(saved.payload.draft.basisSource,basisA);assert.equal(saved.payload.draft.jobs,jobsA);assert.equal(await page.locator('#engineering-export').isDisabled(),true);
    await page.locator('[data-project-area="overview"]').click();await page.waitForURL(url=>url.pathname==='/index.html'&&url.searchParams.get('platformProject')===first,{waitUntil:'domcontentloaded'});await openEngineering(first,{basis:basisA,jobs:jobsA,snapshot:saved});
    assert.equal(await page.locator('#engineering-basis-source').inputValue(),basisA);assert.equal(await page.locator('#engineering-jobs-json').inputValue(),jobsA);
    await page.reload({waitUntil:'domcontentloaded'});await engineeringReady(first,{basis:basisA,jobs:jobsA,snapshot:saved});assert.equal(projectId(),first);assert.equal(await page.locator('#engineering-basis-source').inputValue(),basisA);assert.equal(await page.locator('#engineering-jobs-json').inputValue(),jobsA);
    return {projectId:first,revision:saved.revision,sha256:saved.sha256,invalidJSONPreserved:true,calculationExecuted:false};
  });

  await check('A second project with the same display name has independent drafts and restores the first by ID',async()=>{
    second=await createProject();assert.notEqual(second,first);await openEngineering(second);
    assert.equal(await page.locator('#engineering-basis-source').inputValue(),'');assert.equal(await page.locator('#engineering-jobs-json').inputValue(),'[]');
    const basisB='公开合成本机草稿 B：与同名工程 A 隔离。',jobsB='[\n  {"id":"PUBLIC-SYNTHETIC-B", "input":';await saveEngineering(basisB,jobsB);
    const a=await localSnapshot(first),b=await localSnapshot(second);assert.equal(a.payload.draft.basisSource,basisA);assert.equal(a.payload.draft.jobs,jobsA);assert.equal(b.payload.draft.basisSource,basisB);assert.equal(b.payload.draft.jobs,jobsB);
    await page.locator('#platform-project-picker').selectOption(first);await page.waitForURL(url=>url.pathname==='/index.html'&&url.searchParams.get('platformProject')===first,{waitUntil:'domcontentloaded'});await openEngineering(first,{basis:basisA,jobs:jobsA,snapshot:savedA});
    assert.equal(await page.locator('#engineering-basis-source').inputValue(),basisA);assert.equal(await page.locator('#engineering-jobs-json').inputValue(),jobsA);
    const names=await page.locator('#platform-project-picker option').evaluateAll(nodes=>nodes.filter(node=>node.value).map(node=>({id:node.value,name:node.textContent})));
    assert.deepEqual(new Set(names.filter(row=>row.name===displayName).map(row=>row.id)),new Set([first,second]));return {firstProjectId:first,secondProjectId:second,sameName:displayName,firstRevision:a.revision,secondRevision:b.revision};
  });
  }catch(error){
    workflowFailure=error;
    report.workflowFailure={error:error.stack??String(error),url:page.url(),note:'Preserved failure; independent source-link and network-safety checks continue.'};
    if(!report.checks.some(row=>row.name==='A second project with the same display name has independent drafts and restores the first by ID'))report.checks.push({name:'A second project with the same display name has independent drafts and restores the first by ID',status:'not-run',reason:'Prior engineering continuity prerequisite failed.'});
  }

  await check('Visible source download entry lists the main ZIP, every vendor package, and restoration README from the final distribution',async()=>{
    const manifestName='TensorArchitect-v'+expectedVersion+'-source-distribution.json';
    const manifestBytes=fs.readFileSync(path.join(assetsRoot,'downloads',manifestName)),distribution=JSON.parse(manifestBytes.toString('utf8'));
    assert.equal(distribution.format,'tensorarchitect-source-distribution');assert.equal(distribution.schemaVersion,1);assert.equal(distribution.version,expectedVersion);
    assert.ok(Array.isArray(distribution.packages)&&distribution.packages.length>0);
    assert.equal(new Set(distribution.packages.map(row=>row.name)).size,distribution.packages.length,'Duplicate package names in final manifest');
    const source=distribution.packages.filter(row=>row.role==='source'),vendors=distribution.packages.filter(row=>row.role==='vendor');
    assert.equal(source.length,1);assert.equal(source[0].name,'TensorArchitect-v'+expectedVersion+'-source.zip');
    assert.equal(source.length+vendors.length,distribution.packages.length,'Unexpected source package role');
    for(const row of distribution.packages){assert.equal(path.basename(row.name),row.name);assert.match(row.sha256,/^[a-f0-9]{64}$/);assert.ok(Number.isSafeInteger(row.bytes)&&row.bytes>0);}
    assert.equal(distribution.readme,'TensorArchitect-v'+expectedVersion+'-source-README.txt');
    const readmeBytes=fs.readFileSync(path.join(assetsRoot,'downloads',distribution.readme));
    const href=name=>new URL('/downloads/'+name,origin).href;
    const mainURL=href(source[0].name),companionURLs=[...vendors.map(row=>href(row.name)),href(distribution.readme)];

    // Use the actual existing download entry, which lives in the facade's
    // Methods & Verification panel. No hidden DOM or manually inserted links.
    page=await context.newPage();observePage(page);
    await page.goto(origin+'/facade.html',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!!document.getElementById('project-name')?.value&&
      document.getElementById('save-status')?.textContent==='已保存到本机'&&
      document.getElementById('error-banner')?.hidden);
    await page.locator('.main-nav button[data-page="methods"]').click();
    await page.locator('#methods-page').waitFor({state:'visible'});
    await page.waitForFunction(({mainURL,companionURLs})=>{
      const panel=document.getElementById('methods-page');
      if(!panel||panel.hidden||!panel.getClientRects().length)return false;
      const primary=[...panel.querySelectorAll('a[href]')].filter(node=>node.href===mainURL&&node.getClientRects().length);
      return primary.length>0&&primary.every(node=>{
        const box=node.nextElementSibling;
        if(node.dataset.sourceDistribution!=='ready'||!box?.classList.contains('project-source-downloads')||!box.getClientRects().length)return false;
        const links=[...box.querySelectorAll('a[href]')].filter(link=>link.getClientRects().length&&getComputedStyle(link).visibility!=='hidden');
        return companionURLs.every(url=>links.some(link=>link.href===url));
      });
    },{mainURL,companionURLs});
    const visible=await page.locator('#methods-page').evaluate(panel=>[...panel.querySelectorAll('a[href]')]
      .filter(node=>/\/TensorArchitect-v[0-9A-Za-z._-]+-source\.zip$/.test(new URL(node.href).pathname)&&node.getClientRects().length)
      .map(node=>({href:node.href,text:node.textContent.trim(),download:node.hasAttribute('download'),enhanced:node.dataset.sourceDistribution,
        note:node.nextElementSibling?.textContent.trim(),links:[...node.nextElementSibling.querySelectorAll('a[href]')].map(link=>({href:link.href,text:link.textContent.trim(),download:link.hasAttribute('download'),visible:!!link.getClientRects().length&&getComputedStyle(link).visibility!=='hidden'}))})));
    assert.ok(visible.length>0,'No visible main source download entry');
    for(const entry of visible){
      assert.equal(entry.href,mainURL,'A visible main ZIP link points to another release');assert.equal(entry.enhanced,'ready');assert.ok(entry.text);
      assert.deepEqual(entry.links.map(link=>link.href).sort(),[...companionURLs].sort(),'Companion links do not exactly match the final manifest');
      assert.ok(entry.links.every(link=>link.visible&&link.text),'Every companion and README link must be visibly labelled');
      for(const vendor of vendors){const link=entry.links.find(link=>link.href===href(vendor.name));assert.equal(link.download,true);assert.ok(link.text.includes((vendor.bytes/1024/1024).toFixed(1)+' MiB'),'Vendor size differs from manifest: '+vendor.name);}
      assert.match(entry.note,/完整源码另需/);assert.ok(entry.links.find(link=>link.href===href(distribution.readme)).text.includes('恢复'));
    }
    // Only the small manifest and note are fetched for byte comparison. The
    // separate package download/restoration gate owns ZIP retrieval and hashes.
    const smallFiles=await page.evaluate(async urls=>Promise.all(urls.map(async url=>{
      const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw new Error(url+': HTTP '+response.status);
      const body=await response.arrayBuffer(),digest=await crypto.subtle.digest('SHA-256',body);
      return {url,bytes:body.byteLength,sha256:Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,'0')).join('')};
    })),[href(manifestName),href(distribution.readme)]);
    assert.deepEqual(smallFiles.map(({bytes,sha256})=>({bytes,sha256})),[manifestBytes,readmeBytes].map(bytes=>({bytes:bytes.length,sha256:hash(bytes)})));
    const packagePaths=new Set(distribution.packages.map(row=>new URL(href(row.name)).pathname));
    assert.equal(report.requests.filter(request=>request.method==='GET'&&packagePaths.has(request.path)).length,0,'Browser must not download source ZIPs in this smoke');
    return {scenario:'SCN-015',entryRoute:'/facade.html → click .main-nav [data-page="methods"] → visible #methods-page',pageURL:page.url(),
      artifactDistribution:{name:manifestName,sha256:hash(manifestBytes),packages:distribution.packages,readme:distribution.readme},visibleEntries:visible,smallFiles,
      sourceZIPsDownloaded:0,archiveRestorationTested:false,
      localInitialization:'Facade initializes its built-in public validation sample and local numeric preview; no calculation button, model service, cloud write, or task submission is invoked.'};
  });

  await check('No network mutations, model or task invocations, uncaught errors, or unsaved-input prompts occurred',async()=>{
    assert.deepEqual(report.blockedMutations,[]);assert.deepEqual(report.blockedExternalRequests,[]);assert.deepEqual(report.pageErrors,[]);assert.deepEqual(report.dialogs,[]);
    const readMethods=new Set(report.requests.map(request=>request.method));assert.ok([...readMethods].every(method=>['GET','HEAD'].includes(method)));
    return {productionCloudWrites:0,modelInvoked:false,taskSubmitted:false,readRequests:report.requests.length};
  });
  if(workflowFailure)throw workflowFailure;
  report.status='passed';
}catch(error){
  failed=true;report.status='failed';report.failure=error.stack??String(error);
  if(page)try{report.failurePage=await page.evaluate(()=>({url:location.href,title:document.title,
    engineering:{picker:document.getElementById('platform-project-picker')?.value,basis:document.getElementById('engineering-basis-source')?.value,jobs:document.getElementById('engineering-jobs-json')?.value,saveStatus:document.getElementById('engineering-save-status')?.textContent,errorHidden:document.getElementById('engineering-error')?.hidden},
    visibleErrors:[...document.querySelectorAll('[role="alert"]')].filter(node=>!node.hidden).map(node=>node.textContent),bodyExcerpt:document.body.innerText.slice(0,3500)}));}catch{}
}finally{
  report.finishedAt=new Date().toISOString();fs.mkdirSync(output,{recursive:true});const file=path.join(output,'project-continuity-live.json');
  if(fs.existsSync(file))fs.copyFileSync(file,path.join(output,'project-continuity-live.previous-'+Date.now()+'.json'));
  if(failed&&!fs.existsSync(path.join(output,'project-continuity-live.initial-failure.json')))fs.writeFileSync(path.join(output,'project-continuity-live.initial-failure.json'),JSON.stringify(report,null,2)+'\n');
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');await browser?.close();console.log(JSON.stringify({status:report.status,checks:report.checks.length,report:file}));if(failed)process.exitCode=1;
}
