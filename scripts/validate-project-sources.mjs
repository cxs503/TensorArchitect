/** Isolated, synthetic browser acceptance for project intake and photo workspaces.
 * Starts its own localhost origin, creates a fresh browser context, and never
 * touches production or existing browser data. Optional NATIVE_PLAYWRIGHT_ENTRY,
 * NATIVE_CHROMIUM_MODULE / NATIVE_CHROMIUM_PATH select an installed browser.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),dist=path.join(root,'dist');
const args=process.argv.slice(2);if(args.length&&!((args.length===2)&&args[0]==='--output'))throw new Error('Usage: node scripts/validate-project-sources.mjs [--output report.json]');
const output=path.resolve(root,args[1]??'docs/work-packages/WP-003/source-workspace-browser.json');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const sourcePaths=['dist/project-intake-ui.js','dist/photo-reconstruction-ui.js','dist/project-shell.js','dist/project-intake.html','dist/photo-reconstruction.html',
  'dist/core/project/browser-context.js','dist/core/platform-project.js','dist/core/project/platform-storage.js','dist/core/project/platform-schema.js',
  'dist/core/project-intake-storage.js','dist/core/project-intake-archive.js','dist/core/project-intake-restore.js','dist/core/project-dossier.js',
  'dist/core/photo-reconstruction.js','dist/core/photo-drawing-set.js','scripts/validate-project-sources.mjs'];
const sourceHashes=async()=>Object.fromEntries(await Promise.all(sourcePaths.map(async name=>[name,hash(await fs.readFile(path.join(root,name)))])));
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV1sAAAAASUVORK5CYII=','base64');
const fixtureTextA='PUBLIC SYNTHETIC INTAKE A. No client data or engineering acceptance.\n';
const fixtureTextB='PUBLIC SYNTHETIC INTAKE B. Different immutable original bytes.\n';
const report={format:'tensorarchitect-project-sources-browser-validation',schemaVersion:1,startedAt:new Date().toISOString(),status:'running',
  sourceRevision:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
  sourceDirty:Boolean(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim()),
  sourceVersion:JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8')).version,sourceHashes:await sourceHashes(),
  inputs:{classification:'Public synthetic browser fixtures only; no real project or customer files',
    originals:[{name:'synthetic-A.txt',bytes:Buffer.byteLength(fixtureTextA),sha256:hash(fixtureTextA)},{name:'synthetic-B.txt',bytes:Buffer.byteLength(fixtureTextB),sha256:hash(fixtureTextB)},
      {name:'synthetic-shared-pixel.png',bytes:png.length,sha256:hash(png)}]},checks:[],pageErrors:[],
  boundary:'Local Chromium project/source persistence acceptance only. No cloud writes, deployment, professional approval or complete multidisciplinary workflow claim.'};
const check=async(name,operation)=>{try{const detail=await operation();report.checks.push({name,passed:true,...(detail===undefined?{}:{detail})});}catch(error){report.checks.push({name,passed:false,error:error.message});throw error;}};
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml'};
const server=http.createServer(async(request,response)=>{
  try{
    const pathname=decodeURIComponent(new URL(request.url,'http://localhost').pathname);
    if(pathname==='/__seed'){response.writeHead(200,{'content-type':'text/html'});response.end('<!doctype html><html><body>Isolated synthetic fixture setup</body></html>');return;}
    if(pathname.startsWith('/api/')){response.writeHead(pathname==='/api/photo-reconstruction/status'?200:404,{'content-type':'application/json'});response.end(JSON.stringify({configured:false,reason:'Isolated synthetic acceptance; no remote execution configured.'}));return;}
    const file=path.resolve(dist,'.'+(pathname==='/'?'/index.html':pathname));
    if(!file.startsWith(dist+path.sep))throw new Error('Invalid path');
    const data=await fs.readFile(file);response.writeHead(200,{'content-type':types[path.extname(file)]??'application/octet-stream','cache-control':'no-store'});response.end(data);
  }catch{response.writeHead(404);response.end('Not found');}
});
let browser,context,origin,activePage;
const openPage=async()=>{const page=await context.newPage();activePage=page;page.on('pageerror',error=>report.pageErrors.push(error.message));page.on('dialog',dialog=>dialog.type()==='beforeunload'?dialog.dismiss():dialog.accept());return page;};
const goto=async(page,route,id)=>{await page.goto(origin+'/'+route+(id?'?platformProject='+encodeURIComponent(id):''),{waitUntil:'networkidle'});};
const workspace=async(page,id,kind)=>page.evaluate(async({id,kind})=>{const library=await(await import('/core/project/browser-context.js')).getPlatformLibrary();return library.getWorkspace(id,kind);},{id,kind});
// Await the actual IndexedDB result on each poll; an unresolved Promise is
// itself truthy and must never be accepted as the condition's result.
const waitAsync=async(page,predicate,arg)=>{const deadline=Date.now()+20000;while(Date.now()<deadline){if(await page.evaluate(predicate,arg))return;await page.waitForTimeout(50);}throw new Error('Timed out waiting for the actual asynchronous browser condition');};
const waitWorkspace=async(page,id,kind,expectedName)=>waitAsync(page,async({id,kind,expectedName})=>{const library=await(await import('/core/project/browser-context.js')).getPlatformLibrary(),saved=await library.getWorkspace(id,kind);return (saved?.payload.project?.name??saved?.payload.dossier?.name)===expectedName;},{id,kind,expectedName});
// Network idle does not mean IndexedDB snapshots and their original-file
// references have finished loading. Observe the actual restored UI before
// reading it or sending actions to its change handlers.
const waitPhotoWorkspace=(page,name)=>page.waitForFunction(name=>document.getElementById('photo-project-name')?.value===name
  && /^\d+ \/ \d+ 张已关联$/.test(document.getElementById('photo-evidence-count')?.textContent??''),name);
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;report.origin=origin;
  const {chromium}=await import(process.env.NATIVE_PLAYWRIGHT_ENTRY?pathToFileURL(process.env.NATIVE_PLAYWRIGHT_ENTRY).href:'playwright');
  const launch={headless:true,args:['--no-sandbox','--disable-dev-shm-usage']};
  if(process.env.NATIVE_CHROMIUM_MODULE){const {default:installed}=await import(pathToFileURL(process.env.NATIVE_CHROMIUM_MODULE).href);launch.executablePath=await installed.executablePath();launch.args=installed.args;}
  else if(process.env.NATIVE_CHROMIUM_PATH)launch.executablePath=process.env.NATIVE_CHROMIUM_PATH;
  else{try{await fs.access('/usr/bin/chromium');launch.executablePath='/usr/bin/chromium';}catch{}}
  browser=await chromium.launch(launch);report.browserVersion=await browser.version();
  context=await browser.newContext({viewport:{width:1360,height:1000},acceptDownloads:true,serviceWorkers:'block'});
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')||route.request().url().startsWith('blob:')?route.continue():route.abort());
  let page=await openPage();await goto(page,'__seed');
  const seeded=await page.evaluate(async({textA,textB,pixel})=>{
    const {getPlatformLibrary}=await import('/core/project/browser-context.js'),library=await getPlatformLibrary();
    const {createProjectDossier,addProjectDocument}=await import('/core/project-dossier.js');
    const {openProjectIntakeStorage,prepareIntakeFile}=await import('/core/project-intake-storage.js');
    const {createPhotoStairProject,normalizePhotoStairProject}=await import('/core/photo-reconstruction.js');
    const {normalizePhotoDrawingSettings}=await import('/core/photo-drawing-set.js');
    const store=await openProjectIntakeStorage(),projects=[];
    for(let index=0;index<3;index++)projects.push(await library.create({name:'合成工程 · 同名隔离',stage:'S0'}));
    const intake=[];
    for(const [label,text]of [['A',textA],['B',textB],['LEGACY','LEGACY MUST NEVER BECOME A SELECTED PROJECT']]){
      let dossier=createProjectDossier({id:'synthetic-intake-'+label,name:'合成资料 '+label});
      const prepared=await prepareIntakeFile(new File([text],'synthetic-'+label+'.txt',{type:'text/plain'}),{role:'design-brief',source:'Public synthetic browser acceptance'});
      dossier=addProjectDocument(dossier,{...prepared.metadata,id:'document-'+label});
      intake.push(await store.save({dossier,files:[{documentId:'document-'+label,bytes:prepared.bytes}],calculations:[],exchange:null,cad:null},{expectedRevision:0}));
    }
    localStorage.setItem('tensorarchitect-active-intake',intake[2].id);
    const pixelBytes=Uint8Array.from(atob(pixel),char=>char.charCodeAt(0));
    const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',pixelBytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
    const photos=[];
    for(let index=0;index<2;index++){
      const letter=index?'B':'A',photo=createPhotoStairProject();photo.id='synthetic-photo-'+letter;photo.name='合成照片 '+letter;photo.parameters.totalRise.value=index?4480:3920;
      photo.evidence=[{id:'SHARED-'+letter,fileName:'synthetic-shared-pixel.png',kind:'photo',description:'Public synthetic one-pixel fixture; no scene evidence',locationVerified:false,sha256:digest}];
      const value={project:normalizePhotoStairProject(photo),vision:null,drawingSettings:normalizePhotoDrawingSettings({issueDate:'2026-12-09'}),revisions:[]};photos.push(value);
      let owner=await library.get(projects[index].id);owner=await library.linkAlias(owner.id,{kind:'intake',scope:'local',id:intake[index].id},{expectedRevision:owner.revision});
      owner=await library.linkAlias(owner.id,{kind:'photo',scope:'local',id:photo.id},{expectedRevision:owner.revision});
      await library.saveWorkspace(owner.id,'photo',value,{expectedRevision:0});
    }
    const legacy={...photos[0],project:{...photos[0].project,id:'legacy-photo-sentinel',name:'LEGACY PHOTO MUST STAY SEPARATE'}};
    const legacyRaw=JSON.stringify(legacy);localStorage.setItem('tensorarchitect-photo-stair-workspace-v1',legacyRaw);
    const database=await new Promise((resolve,reject)=>{const r=indexedDB.open('tensorarchitect-photo-evidence-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('files',{keyPath:'sha256'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    await new Promise((resolve,reject)=>{const tx=database.transaction('files','readwrite');tx.objectStore('files').put({sha256:digest,fileName:'synthetic-shared-pixel.png',mime:'image/png',blob:new Blob([pixelBytes],{type:'image/png'})});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});database.close();store.close();
    return {ids:projects.map(p=>p.id),intakeIds:intake.map(row=>row.id),photos,legacyRaw,pixelSHA256:digest};
  },{textA:fixtureTextA,textB:fixtureTextB,pixel:png.toString('base64')});
  report.inputs.photoWorkspaceSHA256=seeded.photos.map(value=>hash(JSON.stringify(value)));
  const [a,b,c]=seeded.ids;

  await check('intake opens only the selected canonical source and keeps legacy active identity unchanged',async()=>{
    await goto(page,'project-intake.html',a);await page.waitForFunction(()=>document.getElementById('project-title').textContent==='合成资料 A');
    assert.equal(await page.locator('#project-picker').inputValue(),seeded.intakeIds[0]);
    assert.equal(await page.evaluate(()=>localStorage.getItem('tensorarchitect-active-intake')),seeded.intakeIds[2]);
    assert.match(await page.locator('#document-list').innerText(),/synthetic-A\.txt/);assert.doesNotMatch(await page.locator('#document-list').innerText(),/synthetic-B|LEGACY/);
  });
  await check('unsaved intake forms block project navigation and keep their exact input',async()=>{
    await page.locator('[data-tab="brief"]').click();await page.locator('#info-brief').fill('PUBLIC SYNTHETIC UNSAVED A');
    await page.locator('#platform-project-picker').selectOption(b);
    await page.waitForFunction(()=>!document.getElementById('platform-project-error').hidden);
    assert.equal(new URL(page.url()).searchParams.get('platformProject'),a);assert.equal(await page.locator('#info-brief').inputValue(),'PUBLIC SYNTHETIC UNSAVED A');
    assert.match(await page.locator('#platform-project-error').innerText(),/未提交/);
  });
  await check('intake saves a source-bound JSON snapshot while retaining the actual original bytes',async()=>{
    await page.locator('#brief-form button[type="submit"]').click();await waitWorkspace(page,a,'intake','合成资料 A');
    const saved=await workspace(page,a,'intake');assert.equal(saved.payload.intakeId,seeded.intakeIds[0]);assert.equal(saved.payload.dossier.brief,'PUBLIC SYNTHETIC UNSAVED A');
    assert.equal(saved.payload.originalFiles[0].sha256,hash(fixtureTextA));assert.equal(saved.payload.originalFiles[0].bytes,Buffer.byteLength(fixtureTextA));
    assert.equal(Object.hasOwn(saved.payload.originalFiles[0],'data'),false);
    const bytes=await page.evaluate(async id=>{const store=await(await import('/core/project-intake-storage.js')).openProjectIntakeStorage();try{return [...(await store.load(id)).files[0].bytes];}finally{store.close();}},seeded.intakeIds[0]);
    assert.equal(hash(Buffer.from(bytes)),hash(fixtureTextA));return {snapshotRevision:saved.revision,originalSHA256:hash(Buffer.from(bytes))};
  });
  await check('choosing an already owned intake source follows its identity with a full page navigation',async()=>{
    await page.evaluate(()=>{globalThis.__fullPageMarker='intake-A';});await page.locator('#project-picker').selectOption(seeded.intakeIds[1]);
    await page.waitForFunction(()=>!globalThis.__fullPageMarker&&document.getElementById('project-title')?.textContent==='合成资料 B');
    assert.equal(new URL(page.url()).searchParams.get('platformProject'),b);assert.equal((await workspace(page,b,'intake')).payload.intakeId,seeded.intakeIds[1]);
    assert.equal((await workspace(page,a,'intake')).payload.dossier.brief,'PUBLIC SYNTHETIC UNSAVED A');
  });
  await check('an empty canonical intake slot never restores the global singleton and can create its own source',async()=>{
    await goto(page,'project-intake.html',c);await page.waitForFunction(()=>document.getElementById('intake-notice').textContent.includes('尚未关联资料档案'));
    assert.equal(await page.locator('#project-workspace').isHidden(),true);await page.locator('#new-project-name').fill('合成资料 C');await page.locator('#project-create button[type="submit"]').click();
    await waitWorkspace(page,c,'intake','合成资料 C');const saved=await workspace(page,c,'intake');assert.notEqual(saved.payload.intakeId,seeded.intakeIds[2]);assert.equal(new URL(page.url()).searchParams.get('platformProject'),c);
  });
  await check('a competing intake snapshot cannot be overwritten and failed association blocks navigation',async()=>{
    await goto(page,'project-intake.html',a);await page.waitForFunction(()=>document.getElementById('project-title').textContent==='合成资料 A');
    const winner=await page.evaluate(async id=>{const l=await(await import('/core/project/browser-context.js')).getPlatformLibrary(),old=await l.getWorkspace(id,'intake');return l.saveWorkspace(id,'intake',{...old.payload,concurrentSentinel:'WINNER'},{expectedRevision:old.revision});},a);
    await page.locator('[data-tab="brief"]').click();await page.locator('#info-brief').fill('PUBLIC SYNTHETIC LOCAL EDIT RETAINED');await page.locator('#brief-form button[type="submit"]').click();
    await page.waitForFunction(()=>document.getElementById('intake-notice').classList.contains('error'));
    assert.equal(await page.locator('#info-brief').inputValue(),'PUBLIC SYNTHETIC LOCAL EDIT RETAINED');assert.equal((await workspace(page,a,'intake')).revision,winner.revision);
    assert.equal((await workspace(page,a,'intake')).payload.concurrentSentinel,'WINNER');
    const blocked=await page.evaluate(async()=>{try{await(await import('/core/project/browser-context.js')).prepareProjectNavigation('/index.html');return false;}catch{return true;}});assert.equal(blocked,true);
  });
  await page.close();page=await openPage();
  await check('photo opens per-project snapshots rather than the legacy singleton or another same-name project',async()=>{
    for(const [id,name]of [[a,'合成照片 A'],[b,'合成照片 B']]){await goto(page,'photo-reconstruction.html',id);await waitPhotoWorkspace(page,name);assert.equal(await page.evaluate(()=>localStorage.getItem('tensorarchitect-photo-stair-workspace-v1')),seeded.legacyRaw);}
  });
  await check('photo navigation waits for a pending real snapshot write and persisted data survives reload',async()=>{
    await goto(page,'photo-reconstruction.html',a);await waitPhotoWorkspace(page,'合成照片 A');
    await page.evaluate(async()=>{const library=await(await import('/core/project/browser-context.js')).getPlatformLibrary(),original=library.saveWorkspace;library.saveWorkspace=async(...args)=>{library.saveWorkspace=original;await new Promise(resolve=>{globalThis.__releaseSnapshot=resolve;});return original(...args);};});
    await page.locator('#photo-project-name').fill('合成照片 A · 已修改');await page.locator('#photo-project-name').press('Tab');await page.waitForFunction(()=>typeof globalThis.__releaseSnapshot==='function');
    const guard=page.evaluate(async()=>{await(await import('/core/project/browser-context.js')).prepareProjectNavigation('/index.html');globalThis.__guardFinished=true;});
    await page.waitForTimeout(50);assert.equal(await page.evaluate(()=>globalThis.__guardFinished===true),false);await page.evaluate(()=>globalThis.__releaseSnapshot());await guard;
    assert.equal((await workspace(page,a,'photo')).payload.project.name,'合成照片 A · 已修改');
    // Hold only the real stored photo snapshot's integrity-check completion on
    // the next load. Its native SHA-256 and IndexedDB bytes are unchanged. This
    // deterministically reproduces the CI state where HTTP is idle but the UI
    // still awaits local storage, without sleeps or longer acceptance timeouts.
    await page.addInitScript(({projectId})=>{
      const key='synthetic-photo-read-gate';
      if(sessionStorage.getItem(key)!==projectId)return;
      sessionStorage.removeItem(key);
      const nativeDigest=crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest=async(algorithm,data)=>{
        const result=await nativeDigest(algorithm,data);let value;
        try{value=JSON.parse(new TextDecoder().decode(data));}catch{return result;}
        if(value.format==='tensorarchitect-platform-workspace'&&value.projectId===projectId&&value.kind==='photo'){
          crypto.subtle.digest=nativeDigest;
          await new Promise(resolve=>{globalThis.__releasePhotoRead=resolve;});
        }
        return result;
      };
    },{projectId:a});
    await page.evaluate(id=>sessionStorage.setItem('synthetic-photo-read-gate',id),a);
    await page.reload({waitUntil:'networkidle'});
    await page.waitForFunction(()=>typeof globalThis.__releasePhotoRead==='function');
    const beforeReadCompleted={name:await page.locator('#photo-project-name').inputValue(),notice:await page.locator('#photo-notice').innerText()};
    assert.equal(beforeReadCompleted.name,'');assert.equal(beforeReadCompleted.notice,'正在准备工作台。');
    await page.evaluate(()=>globalThis.__releasePhotoRead());await waitPhotoWorkspace(page,'合成照片 A · 已修改');
    assert.equal(await page.locator('#photo-project-name').inputValue(),'合成照片 A · 已修改');
    assert.equal((await workspace(page,b,'photo')).payload.project.name,'合成照片 B');assert.equal(await page.evaluate(()=>localStorage.getItem('tensorarchitect-photo-stair-workspace-v1')),seeded.legacyRaw);
    return {pendingWriteWaited:true,actualStoredSnapshotReadDelayed:true,networkIdleBeforeSnapshotReadCompleted:beforeReadCompleted,restoredName:'合成照片 A · 已修改'};
  });
  await check('clearing one photo case preserves shared originals and other project/history references',async()=>{
    await page.locator('#photo-clear-files').click();await waitAsync(page,async id=>{const l=await(await import('/core/project/browser-context.js')).getPlatformLibrary();return (await l.getWorkspace(id,'photo')).payload.project.evidence.length===0;},a);
    assert.equal((await workspace(page,b,'photo')).payload.project.evidence[0].sha256,seeded.pixelSHA256);
    const original=await page.evaluate(async digest=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('tensorarchitect-photo-evidence-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{return await new Promise((resolve,reject)=>{const r=db.transaction('files','readonly').objectStore('files').get(digest);r.onsuccess=()=>resolve(r.result?.blob?.size??null);r.onerror=()=>reject(r.error);});}finally{db.close();}},seeded.pixelSHA256);
    assert.equal(original,png.length);const old=await page.evaluate(async id=>{const l=await(await import('/core/project/browser-context.js')).getPlatformLibrary();return l.getWorkspaceRevision(id,'photo',1);},a);assert.equal(old.payload.project.evidence[0].sha256,seeded.pixelSHA256);
  });
  await check('an empty canonical photo slot gets a unique clean draft and retains the legacy recovery copy',async()=>{
    await goto(page,'photo-reconstruction.html',c);await page.waitForFunction(()=>document.getElementById('photo-notice').textContent.includes('尚无照片案例'));
    assert.equal(await page.locator('#photo-evidence-count').innerText(),'0 / 0 张已关联');await page.locator('#photo-project-name').fill('合成照片 C · 独立');await page.locator('#photo-project-name').press('Tab');await waitWorkspace(page,c,'photo','合成照片 C · 独立');
    const value=(await workspace(page,c,'photo')).payload;assert.equal(value.project.evidence.length,0);assert.equal(value.revisions.length,0);assert.ok(!seeded.photos.some(p=>p.project.id===value.project.id));
    assert.equal(await page.evaluate(()=>localStorage.getItem('tensorarchitect-photo-stair-workspace-v1')),seeded.legacyRaw);
  });
  await check('photo archive restore follows the known source owner and reloads without merging current project data',async()=>{
    await goto(page,'photo-reconstruction.html',a);await waitPhotoWorkspace(page,'合成照片 A · 已修改');const before=(await workspace(page,a,'photo')).sha256;
    const imported={format:'tensorarchitect-photo-drawing-workspace',version:1,project:{...seeded.photos[1].project,name:'合成照片 B · 从图册恢复'},drawingSettings:seeded.photos[1].drawingSettings,revisions:[]};
    report.inputs.restoredPhotoWorkspaceSHA256=hash(JSON.stringify(imported));
    await page.locator('#photo-restore-project').setInputFiles({name:'public-synthetic-photo-B.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))});
    await page.locator('#photo-restore-preview').waitFor({state:'visible'});await page.evaluate(()=>{globalThis.__fullPageMarker='photo-A';});await page.locator('#photo-restore-commit').click();
    await page.waitForFunction(()=>!globalThis.__fullPageMarker&&document.getElementById('photo-project-name')?.value==='合成照片 B · 从图册恢复');
    await waitPhotoWorkspace(page,'合成照片 B · 从图册恢复');
    assert.equal(new URL(page.url()).searchParams.get('platformProject'),b);assert.equal((await workspace(page,a,'photo')).sha256,before);assert.equal((await workspace(page,b,'photo')).payload.project.id,seeded.photos[1].project.id);
  });
  await check('photo CAS conflict preserves the competing snapshot, current in-memory edit and original bytes',async()=>{
    const winner=await page.evaluate(async id=>{const l=await(await import('/core/project/browser-context.js')).getPlatformLibrary(),old=await l.getWorkspace(id,'photo');return l.saveWorkspace(id,'photo',{...old.payload,project:{...old.payload.project,name:'PUBLIC SYNTHETIC REMOTE WINNER'}},{expectedRevision:old.revision});},b);
    await page.locator('#photo-project-name').fill('PUBLIC SYNTHETIC LOCAL EDIT RETAINED');await page.locator('#photo-project-name').press('Tab');await page.waitForFunction(()=>document.getElementById('photo-notice').textContent.includes('保存失败'));
    assert.equal(await page.locator('#photo-project-name').inputValue(),'PUBLIC SYNTHETIC LOCAL EDIT RETAINED');const saved=await workspace(page,b,'photo');assert.equal(saved.revision,winner.revision);assert.equal(saved.payload.project.name,'PUBLIC SYNTHETIC REMOTE WINNER');
    const blocked=await page.evaluate(async()=>{try{await(await import('/core/project/browser-context.js')).prepareProjectNavigation('/index.html');return false;}catch{return true;}});assert.equal(blocked,true);
    assert.equal(await page.evaluate(()=>localStorage.getItem('tensorarchitect-photo-stair-workspace-v1')),seeded.legacyRaw);
  });
  await check('browser execution has no uncaught page errors and the inspected source bytes stayed fixed',async()=>{assert.deepEqual(report.pageErrors,[]);assert.deepEqual(await sourceHashes(),report.sourceHashes);});
  report.status='passed';
}catch(error){report.status='failed';report.error=error.stack??String(error);process.exitCode=1;try{report.failurePage=await activePage?.evaluate(()=>({url:location.href,intake:document.getElementById('intake-notice')?.textContent,photo:document.getElementById('photo-notice')?.textContent,shell:document.getElementById('platform-project-error')?.textContent}));}catch{}}
finally{
  await context?.close().catch(()=>{});await browser?.close().catch(()=>{});await new Promise(resolve=>server.close(resolve));
  report.finishedAt=new Date().toISOString();report.passed=report.checks.filter(c=>c.passed).length;report.failed=report.checks.filter(c=>!c.passed).length;
  const stamp=report.finishedAt.replace(/[:.]/g,'-');let target=output;
  if(report.status==='failed')target=output.replace(/\.json$/,'.failed-'+stamp+'.json');
  else{try{await fs.access(target);target=output.replace(/\.json$/,'.'+stamp+'.json');}catch{}}
  await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({status:report.status,passed:report.passed,failed:report.failed,browserVersion:report.browserVersion,report:path.relative(root,target),error:report.error?.split('\n')[0]}));
}
